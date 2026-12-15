"use strict";

// Tool calling ("function calling") for other plugins, such as the AI Assistant.
//
// A caller sends a provider-neutral conversation:
//   system:   string
//   messages: [{ role: "user", text, images?: [{ mediaType, data (base64), name }] }
//              { role: "assistant", text, toolCalls: [{ id, name, arguments }] }
//              { role: "tool", id, name, content }]
//   tools:    [{ name, description, parameters (JSON schema) }]
//   toolChoice: "auto" (default) or "none" (answer now, no more lookups)
// and gets back { text, toolCalls: [{ id, name, arguments }] }.
//
// This file turns that into each provider's request and reads the reply. It
// only describes tools: running them is up to the caller, so AI Features never
// touches the data the tools reach.

const TOOL_PROVIDERS = ["azure", "openai", "anthropic"];

const MAX_TOOLS = 25;
const MAX_MESSAGES = 80;
const MAX_REQUEST_CHARS = 150000;
// Pictures (vision): png, jpeg, gif and webp as base64, up to 10 per request
// (Azure OpenAI's limit), 4 MB each after the caller shrinks them, 20 MB in all.
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGES = 10;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGES_TOTAL_BYTES = 20 * 1024 * 1024;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+=*$/;
const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
const MAX_TOOL_CALL_ID_CHARS = 100;

function supportsTools(provider) {
  return TOOL_PROVIDERS.includes(provider);
}

// Bytes in a base64 string (without decoding it).
function base64Bytes(data) {
  const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - pad;
}

// Checks the pictures on one user message. Returns { images, bytes } or { error }.
function checkImages(list) {
  const images = [];
  let bytes = 0;
  for (const im of list) {
    if (!im || typeof im !== "object" || !IMAGE_TYPES.includes(im.mediaType)) return { error: "A picture has a type the AI can't read (use PNG, JPEG, GIF or WEBP)." };
    const data = typeof im.data === "string" ? im.data : "";
    if (!data || base64Bytes(data) > MAX_IMAGE_BYTES) return { error: "A picture is empty or over 4 MB." };
    if (!BASE64_PATTERN.test(data)) return { error: "A picture isn't valid base64 data." };
    bytes += base64Bytes(data);
    images.push({ mediaType: im.mediaType, data, name: String(im.name || "picture").substring(0, 120) });
  }
  return { images, bytes };
}

// Checks and copies what a plugin sent, or returns { error }.
function checkRequest(data) {
  const d = data && typeof data === "object" ? data : {};
  const system = typeof d.system === "string" ? d.system : "";
  const tools = Array.isArray(d.tools) ? d.tools : [];
  const messages = Array.isArray(d.messages) ? d.messages : [];
  if (!messages.length) return { error: "Nothing to send to the AI." };
  if (tools.length > MAX_TOOLS) return { error: "Too many tools for one request." };
  if (messages.length > MAX_MESSAGES) return { error: "The conversation is too long. Start a new chat." };

  const cleanTools = [];
  for (const t of tools) {
    if (!t || typeof t !== "object" || !TOOL_NAME_PATTERN.test(String(t.name || ""))) return { error: "A tool has an invalid name." };
    const parameters = t.parameters && typeof t.parameters === "object" ? t.parameters : { type: "object", properties: {} };
    cleanTools.push({ name: t.name, description: String(t.description || "").substring(0, 2000), parameters });
  }

  const cleanMessages = [];
  let imageCount = 0;
  let imageBytes = 0;
  for (const m of messages) {
    if (!m || typeof m !== "object") return { error: "A message is invalid." };
    if (m.role === "user") {
      const msg = { role: "user", text: String(m.text || "") };
      if (Array.isArray(m.images) && m.images.length) {
        imageCount += m.images.length;
        if (imageCount > MAX_IMAGES) return { error: "Too many pictures for one request (up to " + MAX_IMAGES + ")." };
        const checked = checkImages(m.images);
        if (checked.error) return checked;
        imageBytes += checked.bytes;
        if (imageBytes > MAX_IMAGES_TOTAL_BYTES) return { error: "The pictures are too big to send in one request (20 MB)." };
        msg.images = checked.images;
      }
      cleanMessages.push(msg);
    } else if (m.role === "assistant") {
      const calls = Array.isArray(m.toolCalls) ? m.toolCalls : [];
      const cleanCalls = [];
      for (const c of calls) {
        if (!c || !TOOL_NAME_PATTERN.test(String(c.name || ""))) return { error: "A tool call has an invalid name." };
        const id = String(c.id || "").substring(0, MAX_TOOL_CALL_ID_CHARS);
        if (!id) return { error: "A tool call has no id." };
        const args = c.arguments && typeof c.arguments === "object" && !Array.isArray(c.arguments) ? c.arguments : {};
        cleanCalls.push({ id, name: c.name, arguments: args });
      }
      cleanMessages.push({ role: "assistant", text: String(m.text || ""), toolCalls: cleanCalls });
    } else if (m.role === "tool") {
      const id = String(m.id || "").substring(0, MAX_TOOL_CALL_ID_CHARS);
      if (!id) return { error: "A tool result has no id." };
      cleanMessages.push({ role: "tool", id, name: String(m.name || ""), content: String(m.content || "") });
    } else {
      return { error: "A message has an unknown role." };
    }
  }

  // Picture bytes don't count against the text limit.
  const textOnly = cleanMessages.map((m) => (m.images ? { role: m.role, text: m.text } : m));
  const size = system.length + JSON.stringify(textOnly).length + JSON.stringify(cleanTools).length;
  if (size > MAX_REQUEST_CHARS) return { error: "The request is too large to send to the AI. Start a new chat." };
  return {
    system,
    messages: cleanMessages,
    tools: cleanTools,
    toolChoice: d.toolChoice === "none" ? "none" : "auto",
  };
}

// Parses tool call arguments, which OpenAI-style APIs send as a JSON string.
function parseArguments(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// ===== OpenAI / Azure OpenAI (Chat Completions) =====

function toOpenAiBody(req, model) {
  const messages = [];
  if (req.system) messages.push({ role: "system", content: req.system });
  for (const m of req.messages) {
    if (m.role === "user") {
      messages.push({
        role: "user",
        content: m.images
          ? [{ type: "text", text: m.text }].concat(m.images.map((im) => ({
            type: "image_url",
            image_url: { url: "data:" + im.mediaType + ";base64," + im.data, detail: "auto" },
          })))
          : m.text,
      });
    } else if (m.role === "assistant") {
      const msg = { role: "assistant", content: m.text || null };
      if (m.toolCalls.length) {
        msg.tool_calls = m.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: JSON.stringify(c.arguments) },
        }));
      }
      messages.push(msg);
    } else {
      messages.push({ role: "tool", tool_call_id: m.id, content: m.content });
    }
  }
  const body = { model, messages };
  if (req.tools.length) {
    body.tools = req.tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
    body.tool_choice = req.toolChoice;
  }
  return body;
}

function fromOpenAiResponse(json) {
  const msg = json && json.choices && json.choices[0] && json.choices[0].message;
  if (!msg) return { text: "", toolCalls: [] };
  const toolCalls = (Array.isArray(msg.tool_calls) ? msg.tool_calls : [])
    .filter((c) => c && c.function && TOOL_NAME_PATTERN.test(String(c.function.name || "")))
    .map((c, i) => ({
      id: String(c.id || "call_" + i).substring(0, MAX_TOOL_CALL_ID_CHARS),
      name: c.function.name,
      arguments: parseArguments(c.function.arguments),
    }));
  return { text: typeof msg.content === "string" ? msg.content : "", toolCalls };
}

// ===== Anthropic (Messages) =====

function toAnthropicBody(req, model) {
  const messages = [];
  for (const m of req.messages) {
    if (m.role === "user") {
      // Pictures go before the text, as Anthropic recommends.
      messages.push({
        role: "user",
        content: m.images
          ? m.images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mediaType, data: im.data } }))
            .concat([{ type: "text", text: m.text }])
          : m.text,
      });
    } else if (m.role === "assistant") {
      const content = [];
      if (m.text) content.push({ type: "text", text: m.text });
      for (const c of m.toolCalls) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.arguments });
      messages.push({ role: "assistant", content: content.length ? content : [{ type: "text", text: "(no reply)" }] });
    } else {
      // Tool results go in a user turn; consecutive results share one turn.
      const block = { type: "tool_result", tool_use_id: m.id, content: m.content };
      const last = messages[messages.length - 1];
      if (last && last.role === "user" && Array.isArray(last.content) && last.content.every((b) => b.type === "tool_result")) {
        last.content.push(block);
      } else {
        messages.push({ role: "user", content: [block] });
      }
    }
  }
  const body = { model, max_tokens: 4096, messages };
  if (req.system) body.system = req.system;
  if (req.tools.length) {
    body.tools = req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    body.tool_choice = { type: req.toolChoice };
  }
  return body;
}

function fromAnthropicResponse(json) {
  const blocks = json && Array.isArray(json.content) ? json.content : [];
  const text = blocks.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
  const toolCalls = blocks
    .filter((b) => b && b.type === "tool_use" && TOOL_NAME_PATTERN.test(String(b.name || "")))
    .map((b, i) => ({
      id: String(b.id || "toolu_" + i).substring(0, MAX_TOOL_CALL_ID_CHARS),
      name: b.name,
      arguments: parseArguments(b.input),
    }));
  return { text, toolCalls };
}

// A friendlier message when a provider refuses a request that holds pictures
// because the model can't read them (a 400 that talks about images), or "".
function visionError(label, status, body, req) {
  const hasImages = !!(req && Array.isArray(req.messages) && req.messages.some((m) => m.images));
  if (!hasImages || status !== 400 || !/image|vision/i.test(String(body || ""))) return "";
  const what = label === "Azure OpenAI" ? "This Azure OpenAI deployment" : "This " + label + " model";
  return what + " can't read pictures. Use a vision model such as gpt-4.1, or remove the picture.";
}

module.exports = {
  IMAGE_TYPES,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  visionError,
  TOOL_PROVIDERS,
  supportsTools,
  checkRequest,
  parseArguments,
  toOpenAiBody,
  fromOpenAiResponse,
  toAnthropicBody,
  fromAnthropicResponse,
};
