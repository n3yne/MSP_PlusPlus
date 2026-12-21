"use strict";

// "Copilot (website)" provider: uses a chat website, Microsoft Copilot Chat by
// default, signed in inside MSP++, instead of an API. No app registration or
// API key is needed; free Copilot Chat comes with a Microsoft work account.
//
// The site opens in a small "Copilot" window of its own (a bar at the top, the
// site below it in its own saved session). For each request MSP++ loads a new
// chat, types the prompt into the site's message box and then either:
//   - one-click (default): waits for the user to press Send and click
//     "Use this reply", which reads the reply back, or
//   - hands-off ("Send automatically", experimental, off by default): presses
//     Send itself in a hidden window and reads the reply when it stops changing.
// When MSP++ can't find the message box or the reply (for example after the
// site is redesigned), it falls back to copy and paste: the prompt goes on the
// clipboard, and "Use this reply" reads the selected text or the clipboard.
//
// Microsoft's terms forbid automated extraction from its AI services, which is
// why one-click is the default and every prompt is one the user asked for.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PARTITION = "persist:msp-copilot-web";
const BAR_HEIGHT = 46;
const ACTION_PREFIX = "https://msp-copilot.invalid/";
const PAGE_LOAD_TIMEOUT_MS = 45000;
const ONE_CLICK_TIMEOUT_MS = 15 * 60 * 1000;
const AUTO_REPLY_TIMEOUT_MS = 3 * 60 * 1000;
const POLL_MS = 700;
// The reply counts as finished once its text hasn't changed for this long and
// no "Stop" button is showing.
const STABLE_MS = 2500;
// Files and pictures given to the site: how many, how big, and how long to wait for them to upload.
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const UPLOAD_WAIT_MS = 30000;
const ATTACH_TRY_WAIT_MS = 4000;

// Where each site lives and how long a prompt it takes. Copilot's limits are
// what its message box accepts today; a longer request is trimmed by the caller
// or refused with a clear message.
const SITES = {
  "copilot-work": {
    label: "Microsoft Copilot (work account)",
    // m365.cloud.microsoft/chat now redirects here.
    url: "https://copilot.cloud.microsoft/chat",
    maxPromptChars: 16000,
  },
  "copilot-consumer": {
    label: "Microsoft Copilot (copilot.microsoft.com)",
    url: "https://copilot.microsoft.com/",
    maxPromptChars: 10000,
  },
  custom: {
    label: "Other chat site",
    url: "",
    maxPromptChars: 30000,
  },
};

// How to find things on the page. Copilot-specific selectors come first, then
// generic ones that fit most chat sites. These are best guesses at the live
// pages and are the part most likely to need updating after a redesign; the
// copy-and-paste fallback keeps things working meanwhile.
const SELECTORS = {
  input: [
    // Microsoft 365 Copilot Chat's input (Fluent AI "BebopLiteChatInput", seen 2026-11-19).
    ".fai-BebopLiteChatInput [contenteditable=\"true\"]",
    ".fai-BebopLiteChatInput textarea",
    "#m365-chat-editor-target-element",
    "textarea#userInput",
    "[data-testid=\"chat-input\"] [contenteditable=\"true\"]",
    "#prompt-textarea",
    "[contenteditable=\"true\"][role=\"textbox\"]",
    "textarea",
    "div[contenteditable=\"true\"]",
  ],
  send: [
    // Confirmed on Microsoft 365 Copilot Chat 2026-11-19. The same button turns
    // into Stop while a reply is being written.
    "button.fai-SendButton[aria-label=\"Send\"]",
    "button[data-testid=\"submit-button\"]",
    "button[data-testid=\"send-button\"]",
    "button[aria-label=\"Send\"]",
    "button[title=\"Send\"]",
    "button[type=\"submit\"]",
  ],
  // Files and pictures waiting in the message box (best guesses; "Page details" lists
  // what the page really has so these can be fixed from a bug report).
  attachment: [
    ".fai-AttachmentItem",
    "[data-testid*=\"attachment\" i]",
    "[class*=\"fai-Attachment\"]",
    "[class*=\"attachment\" i]",
    "[class*=\"file-chip\" i]",
  ],
  // Signs an upload is still going.
  uploading: [
    "[role=\"progressbar\"]",
    "[aria-busy=\"true\"]",
    "[class*=\"uploading\" i]",
  ],
  reply: [
    ".fai-CopilotMessage",
    "[data-testid=\"copilot-message-reply-div\"]",
    "[data-testid=\"markdown-reply\"]",
    "[data-content=\"ai-message\"]",
    "[data-message-author-role=\"assistant\"]",
    "[data-author=\"bot\"]",
    "[class*=\"ai-message\"]",
    "[class*=\"assistant-message\"]",
  ],
};

// Cleans the files a caller wants uploaded: up to MAX_FILES of { name, mediaType, data
// (base64) }, each at most MAX_FILE_BYTES, with a safe, unique file name. Throws a
// readable error for anything else.
function cleanFiles(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > MAX_FILES) throw new Error("Up to " + MAX_FILES + " files can be sent to Copilot.");
  const seen = new Set();
  return list.map(function (f, i) {
    if (!f || typeof f.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.data) || !f.data.length) throw new Error("A file couldn't be read.");
    if (Math.floor(f.data.length * 3 / 4) > MAX_FILE_BYTES) throw new Error("A file is over 10 MB.");
    let name = String(f.name || "file").replace(/[^\w .()-]/g, "_").trim().substring(0, 120) || "file";
    if (seen.has(name.toLowerCase())) name = (i + 1) + "-" + name;
    seen.add(name.toLowerCase());
    const mediaType = /^[\w.+-]+\/[\w.+-]+$/.test(String(f.mediaType || "")) ? String(f.mediaType) : "application/octet-stream";
    return { name, mediaType, data: f.data };
  });
}

function siteFor(settings) {
  const key = settings && SITES[settings.aiWebSite] ? settings.aiWebSite : "copilot-work";
  const site = Object.assign({ key }, SITES[key]);
  if (key === "custom") site.url = normalizeSiteUrl(settings && settings.aiWebUrl) || "";
  return site;
}

// Returns the https URL as typed (trimmed), or null if it isn't an https URL.
function normalizeSiteUrl(raw) {
  try {
    const url = new URL(String(raw || "").trim());
    if (url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

// A prompt on one line: blank lines become " | ", other line breaks spaces.
function flattenPrompt(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]*\n[ \t]*\n\s*/g, " | ")
    .replace(/[ \t]*\n[ \t]*/g, " ")
    .trim();
}

// How long the prompt reads back from the message box (whitespace collapsed).
function promptLength(text) {
  return String(text || "").replace(/\s+/g, " ").trim().length;
}

function isHttps(url) {
  try { return new URL(url).protocol === "https:"; } catch { return false; }
}

// ===================== In-page script =====================

// Runs inside the chat site's page (webContents.executeJavaScript). Kept free of
// outside references so it can be serialised with toString().
//   "probe": what's on the page: message box, reply count, last reply, busy
//   "focus": focuses the message box and selects its contents, so typed text replaces them
//   "send":  clicks the Send button
//   "selection": the text the user has selected
//   "insert":  types `arg` into the message box from inside the page
//   "paste":   pastes `arg` into the message box (a synthetic paste event), which
//              keeps line breaks without the site treating them as Enter
//   "enter":   presses Enter in the message box (sites that send on Enter)
//   "diagnose": a summary of the page's structure (no message text) for bug reports
//   "attach-paste" / "attach-input" / "attach-drop": give the page files (arg: [{ name,
//              mediaType, data (base64) }]) the way a person would: pasting them into the
//              message box, choosing them in the upload dialog, or dropping them on it.
//              The files are built inside the page, so nothing touches the disk.
//   "attach-open": clicks the page's attach / upload button, which makes a file input appear
/* global document, window, location, KeyboardEvent, DataTransfer, ClipboardEvent, DragEvent */
function pageAction(action, sel, arg) {
  function shown(el) {
    return !!el && el.getClientRects().length > 0;
  }
  function firstShown(selectors) {
    for (const s of selectors) {
      let list;
      try { list = document.querySelectorAll(s); } catch { continue; }
      for (const el of list) if (shown(el) && !el.disabled && !el.readOnly) return el;
    }
    return null;
  }
  function labelOf(el) {
    return ((el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "")).toLowerCase();
  }
  function buttons() {
    return Array.from(document.querySelectorAll("button")).filter(shown);
  }
  function inputText(el) {
    if (!el) return "";
    return String(el.value !== undefined && (el.tagName === "TEXTAREA" || el.tagName === "INPUT") ? el.value : el.innerText || "");
  }
  function copyButtons() {
    return buttons().filter(function (b) {
      const label = labelOf(b);
      return /\bcopy\b/.test(label) && !/\blink\b|\bcode\b/.test(label);
    });
  }
  // The message a Copy button belongs to: its highest ancestor that holds no
  // other Copy button and not the message box.
  function blockOf(btn, input) {
    let block = null;
    for (let n = btn.parentElement; n && n !== document.body; n = n.parentElement) {
      if (input && n.contains(input)) break;
      const copies = Array.from(n.querySelectorAll("button")).filter(function (b) {
        return shown(b) && /\bcopy\b/.test(labelOf(b)) && !/\blink\b|\bcode\b/.test(labelOf(b));
      });
      if (copies.length > 1) break;
      block = n;
    }
    return block;
  }
  // The replies found by the first reply selector that matches anything, so
  // two selectors never count the same message twice. When none matches (the
  // site was redesigned), each message's Copy button stands in for it.
  function replies(input) {
    for (const s of sel.reply) {
      let list;
      try { list = Array.from(document.querySelectorAll(s)).filter(shown); } catch { continue; }
      if (list.length) return list;
    }
    const blocks = [];
    for (const b of copyButtons()) {
      const block = blockOf(b, input);
      if (block && blocks.indexOf(block) < 0) blocks.push(block);
    }
    return blocks;
  }
  function describe(el) {
    const parts = [el.tagName.toLowerCase()];
    ["id", "role", "aria-label", "title", "data-testid", "data-test-id", "contenteditable", "type", "placeholder"].forEach(function (a) {
      const v = el.getAttribute(a);
      if (v) parts.push(a + "=" + JSON.stringify(String(v).slice(0, 60)));
    });
    const cls = String(el.getAttribute("class") || "").trim();
    if (cls) parts.push("class=" + JSON.stringify(cls.slice(0, 80)));
    if (el.disabled) parts.push("disabled");
    if (!shown(el)) parts.push("hidden");
    return parts.join(" ");
  }

  // The reply as Markdown: links (web addresses only), bold, italics, code,
  // headings, lists, quotes and tables, so whoever shows it can keep them.
  // Buttons, pictures and anything hidden (including screen-reader-only labels,
  // which are 1px boxes) are left out.
  function toMarkdown(root) {
    const SKIP = { BUTTON: 1, SVG: 1, svg: 1, STYLE: 1, SCRIPT: 1, NOSCRIPT: 1, TEMPLATE: 1, IMG: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1 };
    const BLOCK = { P: 1, DIV: 1, SECTION: 1, ARTICLE: 1, UL: 1, OL: 1, TABLE: 1, BLOCKQUOTE: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, HR: 1, PRE: 1 };
    function invisible(n) {
      if (!shown(n)) return true;
      const r = n.getBoundingClientRect ? n.getBoundingClientRect() : null;
      return !!r && r.width <= 1 && r.height <= 1;
    }
    function webUrl(a) {
      const raw = a.getAttribute("href") || "";
      let u;
      try { u = new URL(raw, typeof location !== "undefined" ? location.href : undefined); } catch { return ""; }
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
    }
    function kids(n) {
      if (!n.childNodes || !n.childNodes.length) return String(n.textContent || "");
      let out = "";
      for (const c of n.childNodes) out += walk(c);
      return out;
    }
    function inline(t) { return t.replace(/\s+/g, " ").trim(); }
    function walk(n) {
      if (n.nodeType === 3) return String(n.textContent || "").replace(/\s+/g, " ");
      if (n.nodeType !== 1 || SKIP[n.tagName] || invisible(n)) return "";
      const tag = n.tagName;
      if (tag === "BR") return "\n";
      if (tag === "HR") return "\n\n---\n\n";
      if (tag === "PRE") return "\n\n```\n" + String(n.textContent || "").replace(/\n+$/, "") + "\n```\n\n";
      if (tag === "CODE") { const t = String(n.textContent || ""); return t ? "`" + t.replace(/`/g, "'") + "`" : ""; }
      if (tag === "STRONG" || tag === "B") { const t = inline(kids(n)); return t ? "**" + t + "**" : ""; }
      if (tag === "EM" || tag === "I") { const t = inline(kids(n)); return t ? "*" + t + "*" : ""; }
      if (tag === "DEL" || tag === "S") { const t = inline(kids(n)); return t ? "~~" + t + "~~" : ""; }
      if (tag === "A") {
        const t = inline(kids(n)).replace(/[[\]]/g, "");
        const url = webUrl(n);
        if (!url) return t;
        return "[" + (t || url) + "](" + url.replace(/\)/g, "%29").replace(/\s/g, "%20") + ")";
      }
      if (/^H[1-6]$/.test(tag)) { const t = inline(kids(n)); return t ? "\n\n" + "#".repeat(Number(tag[1])) + " " + t + "\n\n" : ""; }
      if (tag === "LI") {
        const parent = n.parentElement;
        let marker = "- ";
        if (parent && parent.tagName === "OL") marker = Array.from(parent.children).indexOf(n) + 1 + ". ";
        return "\n" + marker + kids(n).trim().replace(/\n+/g, "\n  ");
      }
      if (tag === "BLOCKQUOTE") return "\n\n" + kids(n).trim().split("\n").map(function (l) { return "> " + l; }).join("\n") + "\n\n";
      if (tag === "TABLE") {
        const rows = Array.from(n.querySelectorAll("tr")).filter(shown).map(function (tr) {
          return Array.from(tr.children).filter(function (c) { return c.tagName === "TD" || c.tagName === "TH"; })
            .map(function (c) { return inline(kids(c)).replace(/\|/g, "\\|"); });
        }).filter(function (r) { return r.length; });
        if (!rows.length) return "";
        const width = Math.max.apply(null, rows.map(function (r) { return r.length; }));
        const line = function (r) { while (r.length < width) r.push(""); return "| " + r.join(" | ") + " |"; };
        const out = [line(rows[0]), "|" + " --- |".repeat(width)].concat(rows.slice(1).map(line));
        return "\n\n" + out.join("\n") + "\n\n";
      }
      const body = kids(n);
      return BLOCK[tag] ? "\n\n" + body + "\n\n" : body;
    }
    return walk(root).replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+(?![-\d])/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function attachmentEls() {
    for (const s of sel.attachment || []) {
      let list;
      try { list = Array.from(document.querySelectorAll(s)).filter(shown); } catch { continue; }
      if (list.length) return list;
    }
    return [];
  }
  function attachButtons() {
    return buttons().filter(function (b) {
      return !b.disabled && /attach|upload|add (a )?(file|content|image|picture|photo)|add files|\bfiles?\b/.test(labelOf(b));
    });
  }
  function makeTransfer(files) {
    const dt = new DataTransfer();
    for (const f of files) {
      const bin = atob(String(f.data));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      dt.items.add(new File([bytes], String(f.name), { type: String(f.mediaType || "application/octet-stream") }));
    }
    return dt;
  }
  function filesApi() {
    return typeof DataTransfer === "function" && typeof File === "function" && typeof atob === "function";
  }

  if (action === "attach-paste") {
    const input = firstShown(sel.input);
    if (!input || !filesApi() || typeof ClipboardEvent !== "function" || !Array.isArray(arg)) return false;
    input.focus();
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: makeTransfer(arg), bubbles: true, cancelable: true }));
    return true;
  }

  if (action === "attach-open") {
    const btn = attachButtons()[0];
    if (!btn) return false;
    btn.click();
    return true;
  }

  if (action === "attach-input") {
    if (!filesApi() || !Array.isArray(arg)) return false;
    const target = Array.from(document.querySelectorAll("input[type=file]")).find(function (i) { return !i.disabled; });
    if (!target) return false;
    target.files = makeTransfer(arg).files;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  if (action === "attach-drop") {
    const input = firstShown(sel.input);
    if (!input || !filesApi() || typeof DragEvent !== "function" || !Array.isArray(arg)) return false;
    const zone = (input.closest && (input.closest("form") || input.closest("[role=group]"))) || input.parentElement || input;
    const dt = makeTransfer(arg);
    ["dragenter", "dragover", "drop"].forEach(function (type) {
      zone.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    return true;
  }

  if (action === "probe") {
    const input = firstShown(sel.input);
    const list = replies(input);
    const lastEl = list.length ? list[list.length - 1] : null;
    const last = lastEl ? String(lastEl.innerText || "").trim() : "";
    let markdown = "";
    if (lastEl && arg === "markdown") {
      try { markdown = toMarkdown(lastEl); } catch { markdown = ""; }
    }
    const busy = buttons().some(function (b) { return /\bstop\b/.test(labelOf(b)); });
    const uploading = (sel.uploading || []).some(function (s) {
      try { return Array.from(document.querySelectorAll(s)).some(shown); } catch { return false; }
    });
    return {
      hasInput: !!input, inputLength: inputText(input).trim().length, replyCount: list.length, lastReply: last, lastMarkdown: markdown, busy,
      attachmentCount: attachmentEls().length, uploading,
    };
  }

  if (action === "insert") {
    const input = firstShown(sel.input);
    if (!input) return false;
    input.focus();
    const isField = input.tagName === "TEXTAREA" || input.tagName === "INPUT";
    if (isField) input.setSelectionRange(0, String(input.value).length); else document.execCommand("selectAll");
    if (document.execCommand("insertText", false, String(arg))) return true;
    if (!isField) return false;
    // React keeps its own copy of a field's value: set it the way typing does.
    const proto = Object.getPrototypeOf(input);
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(input, String(arg)); else input.value = String(arg);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }

  if (action === "paste") {
    const input = firstShown(sel.input);
    if (!input || typeof DataTransfer !== "function" || typeof ClipboardEvent !== "function") return false;
    input.focus();
    const isField = input.tagName === "TEXTAREA" || input.tagName === "INPUT";
    if (isField) input.setSelectionRange(0, String(input.value).length); else document.execCommand("selectAll");
    const data = new DataTransfer();
    data.setData("text/plain", String(arg));
    const evt = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    input.dispatchEvent(evt);
    // A plain textarea ignores a synthetic paste: put the text in the way typing does.
    if (!evt.defaultPrevented && isField) {
      const proto = Object.getPrototypeOf(input);
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(input, String(arg)); else input.value = String(arg);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return true;
  }

  if (action === "enter") {
    const input = firstShown(sel.input);
    if (!input) return false;
    input.focus();
    ["keydown", "keypress", "keyup"].forEach(function (type) {
      input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    });
    return true;
  }

  if (action === "diagnose") {
    const out = { page: location.host + location.pathname, frames: [], input: {}, reply: {}, send: {}, attachment: {}, editors: [], buttons: [], testIds: [], fileInputs: [], attachButtons: [] };
    document.querySelectorAll("iframe").forEach(function (f) {
      let host;
      try { host = new URL(f.getAttribute("src") || "", location.href).host; } catch { host = "?"; }
      out.frames.push(host + (shown(f) ? "" : " (hidden)"));
    });
    document.querySelectorAll("input[type=file]").forEach(function (f) { if (out.fileInputs.length < 10) out.fileInputs.push(describe(f) + " accept=" + JSON.stringify(String(f.getAttribute("accept") || "").slice(0, 80))); });
    attachButtons().forEach(function (b) { if (out.attachButtons.length < 10) out.attachButtons.push(describe(b)); });
    ["input", "send", "reply", "attachment"].forEach(function (group) {
      sel[group].forEach(function (s) {
        let list = [];
        try { list = Array.from(document.querySelectorAll(s)); } catch { /* bad selector */ }
        if (list.length) out[group][s] = list.length + " (" + list.filter(shown).length + " shown)";
      });
    });
    document.querySelectorAll("textarea, input[type=text], [contenteditable=true], [role=textbox]").forEach(function (e) {
      if (out.editors.length < 15) out.editors.push(describe(e));
    });
    buttons().forEach(function (b) { if (out.buttons.length < 60) out.buttons.push(describe(b)); });
    const ids = {};
    document.querySelectorAll("[data-testid], [data-test-id]").forEach(function (e) {
      const id = e.getAttribute("data-testid") || e.getAttribute("data-test-id");
      ids[id] = (ids[id] || 0) + 1;
    });
    out.testIds = Object.keys(ids).slice(0, 150).map(function (k) { return k + " x" + ids[k]; });
    const p = replies(firstShown(sel.input));
    out.repliesFound = p.length;
    out.copyButtons = copyButtons().length;
    return out;
  }

  if (action === "focus") {
    const input = firstShown(sel.input);
    if (!input) return false;
    input.focus();
    if (typeof input.setSelectionRange === "function" && input.value !== undefined) {
      input.setSelectionRange(0, String(input.value).length);
    } else {
      document.execCommand("selectAll");
    }
    return true;
  }

  if (action === "send") {
    let btn = firstShown(sel.send);
    if (!btn) {
      btn = buttons().find(function (b) {
        const label = labelOf(b);
        return !b.disabled && /\bsend\b|\bsubmit\b/.test(label) && !/\bstop\b/.test(label);
      }) || null;
    }
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  }

  if (action === "selection") {
    const s = window.getSelection && window.getSelection();
    return s && typeof s.toString === "function" ? String(s.toString()).trim() : "";
  }

  return null;
}

function pageScript(action, arg) {
  return "(" + pageAction.toString() + ")(" + JSON.stringify(action) + ", " + JSON.stringify(SELECTORS) +
    ", " + JSON.stringify(arg === undefined ? null : arg) + ")";
}

// Chat sites put a screen-reader label such as "Copilot said:" at the top of
// each reply, and reading the page's text picks it up with the reply. Removes
// one such label from the start of the text: the assistant's name (optionally
// "Microsoft" / "Microsoft 365" first), then a "said"/"says"/"wrote"-style verb
// in English or another common Copilot language (or no verb), then a colon.
// Only a known verb is taken, so a reply that really starts "Copilot can help:"
// keeps its words.
const SPEAKER_VERBS = [
  "said", "says", "wrote", "writes", "replied", "replies", "responded", "answered",
  "a dit", "dit", "a répondu", "a écrit", // French
  "sagte", "sagt", "schrieb", "hat gesagt", "antwortete", // German
  "dijo", "dice", "respondió", "escribió", // Spanish
  "disse", "diz", "respondeu", "ha detto", "ha scritto", // Portuguese, Italian
  "zei", "zegt", "schreef", // Dutch
  "sa", "sade", "skrev", "svarade", "svarte", "sagde", // Scandinavian
  "sanoi", "powiedział", "napisał", "odpověděl", "řekl", "napsal", // Finnish, Polish, Czech
  "dedi", "yazdı", "сказал", "ответил", "написал", // Turkish, Russian
];
const SPEAKER_NAMES = "(?:microsoft\\s+(?:365\\s+)?)?(?:copilot|chatgpt|gemini|claude|assistant)";
const SPEAKER_LABEL = new RegExp(
  // In Markdown the label can also be a heading or in bold: "## Copilot said:", "**Copilot said:**".
  "^\\s*(?:#{1,6}\\s+)?(?:\\*\\*|__|\\*|_)?" + SPEAKER_NAMES + "(?:\\s+(?:" +
    SPEAKER_VERBS.map((v) => v.replace(/\s+/g, "\\s+")).join("|") +
  "))?\\s*[:：](?:\\*\\*|__|\\*|_)?\\s*",
  "iu");

function stripSpeakerLabel(text) {
  const t = String(text || "");
  const m = SPEAKER_LABEL.exec(t);
  return m ? t.slice(m[0].length) : t;
}

// True when `text` is just the prompt echoed back (the user's own message).
function isPromptEcho(text, prompt) {
  // Compare with whitespace collapsed: the prompt may have gone in pasted or flattened.
  const t = String(text || "").replace(/\s+/g, " ").trim();
  const p = String(prompt || "").replace(/\s+/g, " ").trim();
  if (!t || !p) return false;
  return t === p || (p.length > 40 && t.startsWith(p.slice(0, 40)));
}

// True once a new reply has appeared since `base` and finished: text present,
// no Stop button, and the same text as the previous probe for STABLE_MS.
function replyFinished(base, probe, stableSince, now) {
  if (!probe || probe.busy) return false;
  const isNew = probe.replyCount > base.replyCount ||
    (probe.replyCount === base.replyCount && probe.replyCount > 0 && probe.lastReply !== base.lastReply);
  if (!isNew || !probe.lastReply) return false;
  return stableSince !== null && now - stableSince >= STABLE_MS;
}

// Picks the text "Use this reply" hands back: what the user selected, else the
// newest reply found on the page, else the clipboard if it changed since the
// request started (the user clicked the site's Copy button). The prompt itself
// is never taken as a reply. Clipboard text must look like a sentence (some
// whitespace, more than a few characters), so a password copied from the
// Password Vault while waiting is never taken as the AI's reply.
function looksLikeReply(text) {
  const t = String(text || "").trim();
  return t.length >= 16 && /\s/.test(t);
}

// The text of the newest reply in a probe: its Markdown when the page script
// made some (the caller asked for formatting), else its plain text, without
// the "Copilot said:" label either way.
function replyText(probe) {
  const md = probe && typeof probe.lastMarkdown === "string" ? stripSpeakerLabel(probe.lastMarkdown).trim() : "";
  return md || stripSpeakerLabel(probe && probe.lastReply).trim();
}

function pickReply({ selection, probe, base, clipboard, clipboardAtStart, prompt }) {
  const notPrompt = (t) => t && t.trim() && !isPromptEcho(t, prompt);
  const clean = (t) => stripSpeakerLabel(t).trim();
  if (notPrompt(selection) && clean(selection)) return clean(selection);
  if (probe && probe.lastReply && (probe.replyCount > base.replyCount || probe.lastReply !== base.lastReply) &&
      notPrompt(probe.lastReply) && clean(probe.lastReply)) {
    return replyText(probe);
  }
  if (notPrompt(clipboard) && clipboard !== clipboardAtStart && looksLikeReply(clean(clipboard))) return clean(clipboard);
  return "";
}

// ===================== Window and requests =====================

function createCopilotWeb(api, deps) {
  const electron = (deps && deps.electron) || require("electron");
  const now = (deps && deps.now) || Date.now;
  const sleep = (deps && deps.sleep) || ((ms) => new Promise((r) => setTimeout(r, ms)));

  let win = null;
  let view = null;
  let pending = null;      // the request waiting on the window
  let openChat = null;     // { siteUrl, chatId } of the chat in the window, for options.chatId
  let closeWatchSet = false;
  const stagedDirs = new Set();  // folders of files left for the user to drag in (fallback), deleted afterwards
  let quitWatchSet = false;

  function chromeUserAgent() {
    return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
      process.versions.chrome + " Safari/537.36";
  }

  function alive() {
    return !!(win && !win.isDestroyed() && view && !view.webContents.isDestroyed());
  }

  // Our window must not keep the app running once every other window is closed
  // (the app quits on window-all-closed), so it closes with the last of them.
  function watchOtherWindows() {
    if (closeWatchSet || !electron.app || !electron.app.on) return;
    closeWatchSet = true;
    const check = () => {
      if (!win || win.isDestroyed()) return;
      const others = electron.BrowserWindow.getAllWindows()
        .filter((w) => w !== win && !w.isDestroyed() && (!w.getParentWindow || w.getParentWindow() !== win));
      if (!others.length) win.destroy();
    };
    const watch = (w) => { if (w !== win) w.on("closed", () => setTimeout(check, 0)); };
    electron.BrowserWindow.getAllWindows().forEach(watch);
    electron.app.on("browser-window-created", (e, w) => watch(w));
    electron.app.on("before-quit", () => { if (win && !win.isDestroyed()) win.destroy(); });
  }

  function layout() {
    if (!alive()) return;
    const [w, h] = win.getContentSize();
    view.setBounds({ x: 0, y: BAR_HEIGHT, width: w, height: Math.max(0, h - BAR_HEIGHT) });
  }

  // Microsoft sign-in can open pop-ups; they share this session and close with the window.
  function popupHandler({ url }) {
    return isHttps(url)
      ? {
        action: "allow",
        overrideBrowserWindowOptions: {
          parent: win,
          autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      }
      : { action: "deny" };
  }

  function guardPopup(child) {
    const wc = child && child.webContents;
    if (!wc) return;
    wc.setWindowOpenHandler(popupHandler);
    wc.on("will-navigate", (event, url) => { if (!isHttps(url)) event.preventDefault(); });
    wc.on("will-redirect", (event, url) => { if (!isHttps(url)) event.preventDefault(); });
    wc.on("did-create-window", guardPopup);
  }

  function ensureWindow() {
    if (alive()) return;
    const { BrowserWindow, WebContentsView, session } = electron;
    const ses = session.fromPartition(PARTITION);
    ses.setUserAgent(chromeUserAgent());
    // The site may copy to the clipboard; nothing else (camera, location...).
    ses.setPermissionRequestHandler((wc, permission, cb) => cb(permission === "clipboard-sanitized-write"));

    win = new BrowserWindow({
      width: 560,
      height: 820,
      minWidth: 380,
      minHeight: 400,
      show: false,
      title: "Copilot - MSP++",
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    // The bar is a local page. Its buttons are links to ACTION_PREFIX, caught here,
    // so the bar needs no preload or IPC.
    win.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (typeof url === "string" && url.startsWith(ACTION_PREFIX)) onBarAction(url.slice(ACTION_PREFIX.length));
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.loadFile(path.join(__dirname, "copilot-bar.html")).catch(() => {});

    view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // Hands-off mode runs hidden; keep timers and rendering going.
        backgroundThrottling: false,
      },
    });
    win.contentView.addChildView(view);
    view.webContents.setUserAgent(chromeUserAgent());
    view.webContents.setWindowOpenHandler(popupHandler);
    view.webContents.on("will-navigate", (event, url) => { if (!isHttps(url)) event.preventDefault(); });
    // Pop-ups get the same rules as the page: https only, and their own pop-ups too.
    view.webContents.on("did-create-window", guardPopup);

    win.on("resize", layout);
    win.on("closed", () => {
      win = null;
      view = null;
      finishPending(new Error("Cancelled: the Copilot window was closed."));
    });
    layout();
    watchOtherWindows();
  }

  function setBar(state) {
    if (!win || win.isDestroyed()) return;
    const run = () => win.webContents.executeJavaScript("window.setBar && window.setBar(" + JSON.stringify(state) + ")").catch(() => {});
    if (win.webContents.isLoading()) win.webContents.once("did-finish-load", run); else run();
  }

  function show() {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  async function page(action, arg) {
    if (!alive()) return null;
    try {
      return await view.webContents.executeJavaScript(pageScript(action, arg));
    } catch {
      return null;
    }
  }

  // Loads the site (a fresh chat every time, so one ticket's details never carry
  // into the next request) and waits until the message box shows up.
  async function loadSite(site, timeoutMs) {
    view.webContents.loadURL(site.url).catch(() => { /* redirects to sign-in abort the first load */ });
    const deadline = now() + timeoutMs;
    while (now() < deadline) {
      if (!alive()) return false;
      await sleep(POLL_MS);
      const p = await page("probe");
      if (p && p.hasInput) return true;
    }
    return false;
  }

  function finishPending(err, text) {
    const p = pending;
    if (!p) return;
    pending = null;
    if (p.timer) clearTimeout(p.timer);
    if (p.stagedDir) removeStaged(p.stagedDir);
    if (err) p.reject(err); else p.resolve(text);
  }

  // Files left for the user to drag in are normally deleted when the request ends
  // or the app quits; after a crash or forced shutdown they would stay. So the
  // whole folder is cleared when this starts.
  function clearLeftoverStaged() {
    try {
      fs.rmSync(path.join(electron.app.getPath("userData"), "ai-attachments"), { recursive: true, force: true });
    } catch { /* nothing there, or in use */ }
  }
  clearLeftoverStaged();

  function removeStaged(dir) {
    stagedDirs.delete(dir);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* already gone */ }
  }

  // Fallback when Copilot's page didn't take the files: a single picture goes on the
  // clipboard (paste it with Ctrl+V); the files are written to a temporary folder to
  // drag in, shown with the bar's "Show files" button, and deleted when the request
  // ends. Returns true if the files are there for the user.
  function stageForUser(req, files, typed) {
    try {
      const root = path.join(electron.app.getPath("userData"), "ai-attachments");
      fs.rmSync(root, { recursive: true, force: true });
      const dir = path.join(root, crypto.randomBytes(6).toString("hex"));
      fs.mkdirSync(dir, { recursive: true });
      const written = files.map((f) => {
        const file = path.join(dir, f.name);
        fs.writeFileSync(file, Buffer.from(f.data, "base64"));
        return file;
      });
      req.stagedDir = dir;
      req.stagedFirst = written[0];
      stagedDirs.add(dir);
      if (!quitWatchSet && electron.app && electron.app.on) {
        quitWatchSet = true;
        electron.app.on("before-quit", () => { Array.from(stagedDirs).forEach(removeStaged); });
      }
      if (typed && files.length === 1 && /^image\//.test(files[0].mediaType) && electron.nativeImage && electron.clipboard.writeImage) {
        const img = electron.nativeImage.createFromBuffer(Buffer.from(files[0].data, "base64"));
        if (img && !img.isEmpty()) { electron.clipboard.writeImage(img); req.imageOnClipboard = true; }
      }
      return true;
    } catch (err) {
      api.log("Copilot website: couldn't leave the files for you:", err && err.message ? err.message : String(err));
      return false;
    }
  }

  // Gives the page the files and waits for them to show up and finish uploading.
  // Tries pasting them into the message box, then the page's file input (opening
  // its attach button first when there is none), then dropping them on the box.
  // → { ok: true } or { ok: false, reason }.
  async function attachFiles(files) {
    const before = (await page("probe")) || {};
    const base = before.attachmentCount || 0;
    const arrived = async () => {
      for (let waited = 0; waited < ATTACH_TRY_WAIT_MS; waited += 500) {
        await sleep(500);
        const p = await page("probe");
        if (p && p.attachmentCount > base) return true;
      }
      return false;
    };
    const techniques = [
      async () => page("attach-paste", files),
      async () => {
        if (await page("attach-input", files)) return true;
        if (!(await page("attach-open"))) return false;
        await sleep(600);
        return page("attach-input", files);
      },
      async () => page("attach-drop", files),
    ];
    let took = false;
    for (const run of techniques) {
      if (!alive()) break;
      if ((await run()) && (await arrived())) { took = true; break; }
    }
    if (!took) {
      await diagnose("Copilot didn't take the files");
      return { ok: false, reason: "Copilot didn't take the files." };
    }
    const deadline = now() + UPLOAD_WAIT_MS;
    for (;;) {
      const p = await page("probe");
      if (p && !p.uploading) return { ok: true };
      if (now() >= deadline) break;
      await sleep(POLL_MS);
    }
    await diagnose("files still uploading");
    return { ok: false, reason: "Copilot is still uploading the files." };
  }

  // Types the prompt into the message box. Returns true if the box now holds it.
  // Typing through Electron needs the window to have focus, which a hidden
  // hands-off window doesn't, so it falls back to typing from inside the page.
  //
  // Hands-off mode types through the Chrome DevTools protocol instead: its
  // input events reach a page in a hidden window like real typing, and focus
  // emulation makes the page act as if its window had focus. Copilot's editor
  // (Lexical) only takes text that arrives that way; text put into the box
  // from inside the page shows up but Send ignores it.
  // Puts the prompt in the message box. Typing a line break there counts as
  // pressing Enter on chat sites (Copilot sends the first line on its own), so
  // the prompt is pasted, which keeps its lines. If the site ignores the paste,
  // the prompt is typed with its line breaks turned into spaces.
  async function typePrompt(prompt, hidden) {
    if (!(await page("focus"))) return false;
    const want = promptLength(prompt);
    let p;
    if (await page("paste", prompt)) {
      await sleep(300);
      p = await page("probe");
      if (p && p.inputLength >= want * 0.8) return true;
    }
    const flat = flattenPrompt(prompt);
    if (p && p.inputLength > 0 && !(await page("focus"))) return false; // select a partial paste so it's replaced
    if (hidden && (await devtools("Input.insertText", { text: flat }))) {
      await sleep(300);
      p = await page("probe");
      if (p && p.inputLength > 0) return true;
    }
    view.webContents.insertText(flat);
    await sleep(200);
    p = await page("probe");
    if (p && p.inputLength > 0) return true;
    await page("insert", flat);
    await sleep(300);
    p = await page("probe");
    return !!(p && p.inputLength > 0);
  }

  // Waits a few seconds for signs a message went: the box emptied, a Stop
  // button, or a new message on the page.
  async function wentThrough(before) {
    for (let i = 0; i < 6; i++) {
      await sleep(500);
      const p = await page("probe");
      if (!p) continue;
      if (p.busy || p.inputLength === 0 || p.replyCount !== before.replyCount || p.lastReply !== before.lastReply) return true;
    }
    return false;
  }

  // Clicks Send, or presses Enter if that didn't work. Returns true once sent.
  async function sendPrompt() {
    const before = (await page("probe")) || { replyCount: 0, lastReply: "" };
    if ((await page("send")) && (await wentThrough(before))) return true;
    if ((await page("focus")) && (await pressEnter()) && (await wentThrough(before))) return true;
    if ((await page("enter")) && (await wentThrough(before))) return true;
    return false;
  }

  async function pressEnter() {
    const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
    return (await devtools("Input.dispatchKeyEvent", Object.assign({ type: "keyDown", text: "\r" }, key))) &&
      devtools("Input.dispatchKeyEvent", Object.assign({ type: "keyUp" }, key));
  }

  // Sends one DevTools protocol command to the chat page, attaching first
  // (with focus emulation on). Returns false if that isn't possible.
  async function devtools(method, params) {
    const dbg = alive() && view.webContents.debugger;
    if (!dbg) return false;
    try {
      if (!dbg.isAttached()) {
        dbg.attach("1.3");
        await dbg.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
      }
      await dbg.sendCommand(method, params || {});
      return true;
    } catch (e) {
      api.log("Copilot website: " + method + " failed:", e && e.message ? e.message : String(e));
      return false;
    }
  }

  // Logs what's on the page (structure only, no message text) when hands-off
  // fails, and returns it for "Copy page details".
  async function diagnose(stage) {
    const d = await page("diagnose");
    if (d) api.log("Copilot website: " + stage + ". Page details: " + JSON.stringify(d));
    return d;
  }

  function copyPrompt(prompt) {
    try { swallowRejection(electron.clipboard.writeText(prompt)); } catch { /* clipboard unavailable */ }
  }

  // Electron 44 and later return promises from the clipboard; older ones return values.
  function swallowRejection(r) { if (r && typeof r.catch === "function") r.catch(() => {}); }

  async function readClipboard() {
    try { return (await electron.clipboard.readText()) || ""; } catch { return ""; }
  }

  // Waits for a new reply to finish and returns its text, or "" on timeout.
  async function waitForReply(req, timeoutMs) {
    const deadline = now() + timeoutMs;
    let lastText = null;
    let stableSince = null;
    while (now() < deadline && pending === req) {
      await sleep(POLL_MS);
      const p = await page("probe", req.markdown ? "markdown" : undefined);
      if (!p) continue;
      if (p.lastReply !== lastText) { lastText = p.lastReply; stableSince = now(); }
      if (isPromptEcho(p.lastReply, req.prompt)) continue;
      // A reply that so far holds only the "Copilot said:" label isn't one yet.
      if (!stripSpeakerLabel(p.lastReply).trim()) continue;
      if (replyFinished(req.base, p, stableSince, now())) return replyText(p);
    }
    return "";
  }

  function oneClickBar(req, fallback) {
    req.fallback = fallback;
    setBar(fallback
      ? {
        mode: "fallback",
        text: "Couldn't fill in the message box. The request is on your clipboard: click the message box, " +
          "paste (Ctrl+V), press Send, then click Use this reply.",
      }
      : { mode: "waiting", text: "Check the request, press Send in Copilot, then click Use this reply once it has finished." });
  }

  async function onBarAction(action) {
    const req = pending;
    if (action === "cancel") {
      finishPending(new Error("Cancelled in the Copilot window."));
      if (win && !win.isDestroyed()) win.hide();
      return;
    }
    if (action === "hide") {
      if (win && !win.isDestroyed()) win.hide();
      return;
    }
    if (!req) return;
    if (action === "details") {
      const d = await diagnose("page details requested");
      if (d) {
        try { swallowRejection(electron.clipboard.writeText(JSON.stringify(d, null, 1))); } catch { /* clipboard unavailable */ }
      }
      setBar({
        mode: req.fallback ? "fallback" : "waiting",
        text: d ? "Page details copied (layout only, no messages). Paste them to whoever is fixing MSP++." : "Couldn't read the page.",
      });
      return;
    }
    if (action === "files") {
      if (req.stagedFirst && electron.shell && electron.shell.showItemInFolder) electron.shell.showItemInFolder(req.stagedFirst);
      return;
    }
    if (action === "copy") {
      copyPrompt(req.prompt);
      setBar({ mode: req.fallback ? "fallback" : "waiting", text: "Request copied. Paste it into Copilot (Ctrl+V) if it isn't there already." });
      return;
    }
    if (action === "use") {
      const text = pickReply({
        selection: await page("selection"),
        probe: await page("probe", req.markdown ? "markdown" : undefined),
        base: req.base,
        clipboard: await readClipboard(),
        clipboardAtStart: req.clipboardAtStart,
        prompt: req.prompt,
      });
      if (!text) {
        setBar({
          mode: req.fallback ? "fallback" : "waiting",
          text: "Couldn't find a reply yet. Wait for Copilot to finish, or select the reply (or click its Copy button), then click Use this reply again.",
        });
        return;
      }
      finishPending(null, text);
      setBar({ mode: "idle", text: "Reply sent to MSP++." });
      if (win && !win.isDestroyed()) win.hide();
      if (req.returnTo && !req.returnTo.isDestroyed()) req.returnTo.focus();
    }
  }

  // The parts of a long request, one after another in the same Copilot chat
  // (hands-off only). Each part but the last is answered with a short
  // acknowledgement; only the last reply is the answer. Returns once the
  // request is finished, failed or cancelled.
  async function sendParts(req, site, chatId, parts, ready, report, files) {
    const n = parts.length;
    const fail = async (message) => {
      openChat = null;
      await diagnose(message);
      if (pending !== req) return;
      setBar({ mode: "fallback", text: message });
      show();
      finishPending(new Error(message));
    };
    // → { text } | { lost: true } | { failed: index } | null when cancelled.
    const run = async () => {
      let replies = 0;
      for (let i = 0; i < n; i++) {
        if (pending !== req) return null;
        // Files go with part 1, so Copilot holds them for the whole sequence.
        if (i === 0 && files && files.length) {
          setBar({ mode: "working", text: "Giving Copilot the " + (files.length === 1 ? "file" : "files") + "…" });
          const attached = await attachFiles(files);
          if (pending !== req) return null;
          if (!attached.ok) return { attachFailed: attached.reason };
        }
        const p = await page("probe");
        if (i > 0 && !(p && p.hasInput && p.replyCount >= replies)) return { lost: true };
        req.base = p || req.base;
        req.prompt = parts[i];
        setBar({ mode: "working", text: n > 1 ? "Sending part " + (i + 1) + " of " + n + " to Copilot…" : "Sending…" });
        const typed = await typePrompt(parts[i], true);
        if (pending !== req) return null;
        if (!typed || !(await sendPrompt())) return { failed: i };
        setBar({
          mode: "working",
          text: i < n - 1 ? "Part " + (i + 1) + " of " + n + " sent, waiting for Copilot to confirm…" : "Last part sent. Waiting for the answer…",
        });
        const text = await waitForReply(req, AUTO_REPLY_TIMEOUT_MS);
        if (pending !== req) return null;
        if (!text) return { failed: i };
        if (i < n - 1) report.partReplies.push({ part: i + 1, text });
        else return { text };
        replies = ((await page("probe")) || { replyCount: replies }).replyCount;
      }
      return null;
    };
    let attempt = 0;
    for (;;) {
      if (!ready) {
        await fail("Copilot didn't load (are you signed in?). Sign in in the Copilot window and try again.");
        return;
      }
      openChat = chatId ? { siteUrl: site.url, chatId } : null;
      const out = await run();
      if (pending !== req) { openChat = null; return; }
      if (out && out.text) {
        finishPending(null, out.text);
        setBar({ mode: "idle", text: "Reply sent to MSP++." });
        return;
      }
      if (out && out.attachFailed) {
        await fail(out.attachFailed + " Try again, or ask without the files.");
        return;
      }
      if (out && out.lost) {
        if (attempt++ === 0) {
          // Start again from part 1 in a new chat.
          report.partReplies = [];
          report.continued = false;
          openChat = null;
          ready = await loadSite(site, PAGE_LOAD_TIMEOUT_MS);
          if (pending !== req) return;
          continue;
        }
        await fail("Copilot lost the earlier parts. Try again, or ask a narrower question.");
        return;
      }
      const k = out && typeof out.failed === "number" ? out.failed + 1 : n;
      await fail(k < n
        ? "Copilot didn't confirm part " + k + " of " + n + ". Try again, or ask a narrower question."
        : "Copilot didn't answer after the last part (" + n + " of " + n + "). Try again, or ask a narrower question.");
      return;
    }
  }

  // Runs one prompt through the site, in a new chat. With options.chatId (a
  // caller's conversation id), a later request with the same id continues that
  // chat while it's still the one open in the window, instead of opening
  // another; any other request opens a new chat as before.
  //
  // `prompt` may be an array of parts for a request longer than the site takes
  // in one message (hands-off mode only): every part but the last is sent and
  // answered in turn in the same Copilot chat, and the last part's reply is
  // returned. options.report, when given, is filled in: { continued } (the
  // request went into the chat that was already open) and { partReplies } (the
  // replies to the earlier parts, for the caller's raw chat).
  async function chat(prompt, settings, options) {
    const site = siteFor(settings);
    if (!site.url) throw new Error("Enter the chat site's address in Settings → AI Features.");
    const parts = (Array.isArray(prompt) ? prompt : [prompt]).map(String);
    const multi = parts.length > 1;
    prompt = parts[parts.length - 1];
    for (const part of parts) {
      if (part.length > site.maxPromptChars) {
        throw new Error(`This request is ${part.length.toLocaleString("en-US")} characters, more than ${site.label} accepts ` +
          `(${site.maxPromptChars.toLocaleString("en-US")}). Shorten the notes and try again.`);
      }
    }
    const files = cleanFiles(options && options.attachments);
    const report = options && options.report && typeof options.report === "object" ? options.report : {};
    report.partReplies = [];
    report.continued = false;
    // A newer request replaces one still waiting in the window.
    finishPending(new Error("Replaced by a newer AI request."));

    const autoSend = settings && settings.aiWebAutoSend === true;
    if (multi && !autoSend) throw new Error("Sending a request in parts needs Send automatically turned on in Settings → AI Features.");
    const returnTo = electron.BrowserWindow.getFocusedWindow && electron.BrowserWindow.getFocusedWindow();
    applyDeviceSso(settings);
    ensureWindow();

    let resolve;
    let reject;
    const done = new Promise((res, rej) => { resolve = res; reject = rej; });
    const req = {
      prompt, resolve, reject, returnTo, base: { replyCount: 0, lastReply: "" }, clipboardAtStart: await readClipboard(), fallback: false,
      // options.format "markdown": hand back the reply's links and formatting as Markdown.
      markdown: !!(options && options.format === "markdown"),
    };
    pending = req;
    req.timer = setTimeout(() => {
      if (pending === req) finishPending(new Error("Copilot didn't reply in time. Try again."));
    }, autoSend ? PAGE_LOAD_TIMEOUT_MS + parts.length * AUTO_REPLY_TIMEOUT_MS + 30000 + (files.length ? ATTACH_TRY_WAIT_MS * 3 + UPLOAD_WAIT_MS : 0) : ONE_CLICK_TIMEOUT_MS);
    if (req.timer && req.timer.unref) req.timer.unref();

    const chatId = options && typeof options.chatId === "string" && /^[\w-]{1,64}$/.test(options.chatId) ? options.chatId : "";
    const continuing = !!(chatId && alive() && openChat && openChat.siteUrl === site.url && openChat.chatId === chatId);
    report.continued = continuing;
    setBar({ mode: "working", text: continuing ? "Continuing the chat…" : "Opening a new chat…" });
    if (!autoSend) show();

    (async () => {
      let ready = false;
      if (continuing) {
        const p = await page("probe");
        ready = !!(p && p.hasInput);
      }
      if (!ready) {
        openChat = null;
        ready = await loadSite(site, PAGE_LOAD_TIMEOUT_MS);
      }
      openChat = ready && chatId ? { siteUrl: site.url, chatId } : null;
      if (pending !== req) return;
      if (multi) {
        await sendParts(req, site, chatId, parts, ready, report, files);
        return;
      }
      if (ready) {
        req.base = (await page("probe")) || req.base;
      }
      // Files go in before the prompt is typed, and Send waits until they have uploaded.
      let attachFailed = "";
      if (ready && files.length) {
        setBar({ mode: "working", text: "Giving Copilot the " + (files.length === 1 ? "file" : "files") + "…" });
        const attached = await attachFiles(files);
        if (pending !== req) return;
        if (!attached.ok) attachFailed = attached.reason;
        if (attached.ok) req.base = (await page("probe")) || req.base;
      }
      const typed = ready && (await typePrompt(prompt, autoSend));
      if (pending !== req) return;

      if (autoSend && !typed) await diagnose(ready ? "couldn't type the request" : "message box not found");
      if (attachFailed) {
        // Don't send without the files: leave the request in the box and let the user add them.
        const left = stageForUser(req, files, typed);
        if (!typed) copyPrompt(prompt);
        oneClickBar(req, !typed);
        setBar({
          mode: typed ? "waiting" : "fallback",
          text: attachFailed + (left
            ? (req.imageOnClipboard ? " The picture is on your clipboard: click the message box and paste it (Ctrl+V), " : " Drag the files in (Show files), ") +
              "then press Send" + (typed ? "" : " (paste the request first, it's on your clipboard)") + ", then click Use this reply."
            : " Add them yourself, then press Send, then click Use this reply."),
          files: left && !req.imageOnClipboard,
        });
        show();
        return;
      }
      const sent = autoSend && typed && (await sendPrompt());
      if (autoSend && typed && !sent) await diagnose("couldn't send");
      if (sent) {
        setBar({ mode: "working", text: "Sent automatically. Waiting for the reply…" });
        const text = await waitForReply(req, AUTO_REPLY_TIMEOUT_MS);
        if (pending !== req) return;
        if (text) {
          finishPending(null, text);
          setBar({ mode: "idle", text: "Reply sent to MSP++." });
          return;
        }
        // Couldn't read the reply: hand over to the user instead of failing.
        await diagnose("couldn't read the reply");
        oneClickBar(req, false);
        setBar({ mode: "waiting", text: "Couldn't read the reply automatically. When Copilot has finished, click Use this reply." });
        show();
        return;
      }

      if (!typed) copyPrompt(prompt);
      oneClickBar(req, !typed);
      if (autoSend) {
        // Hands-off couldn't send (signed out, or the page changed): finish here.
        setBar({
          mode: typed ? "waiting" : "fallback",
          text: (ready ? "Couldn't send automatically. " : "Copilot didn't load (are you signed in?). Sign in if asked, then ") +
            (typed ? "Press Send, then click Use this reply." : "paste the request from your clipboard (Ctrl+V), press Send, then click Use this reply."),
        });
        show();
      }
    })().catch((err) => {
      api.log("Copilot website request failed:", err && err.message ? err.message : String(err));
      // Half a sequence of parts can't be finished by hand: fail instead of the clipboard fallback.
      if (multi && pending === req) { openChat = null; finishPending(err instanceof Error ? err : new Error(String(err))); return; }
      if (pending === req) {
        copyPrompt(prompt);
        oneClickBar(req, true);
        show();
      }
    });

    return done;
  }

  // Windows device sign-on (app 0.8.6+, api.windowsSso): Windows' proof that
  // this PC is registered with the organisation goes to Microsoft's sign-in
  // page in this session, as Edge does, so a "compliant device" Conditional
  // Access policy lets sign-in through. On by default; it does nothing on a PC
  // that isn't registered, or on older MSP++ versions. From MSP++ 0.8.10 the
  // switch is Settings > General (windowsDeviceSignOn, for the whole app);
  // older versions use this plugin's own aiWebDeviceSso.
  // Only for the built-in Microsoft Copilot sites: an "Other chat site" page in
  // this session could otherwise start Microsoft sign-ins that carry the proof.
  function applyDeviceSso(settings) {
    if (!api.windowsSso) return false;
    const s = settings || {};
    const wanted = typeof s.windowsDeviceSignOn === "boolean" ? s.windowsDeviceSignOn : s.aiWebDeviceSso !== false;
    const on = wanted && siteFor(settings).key !== "custom";
    try {
      return api.windowsSso.setForPartition(PARTITION, on);
    } catch (err) {
      api.log("Windows device sign-on unavailable:", err && err.message ? err.message : String(err));
      return false;
    }
  }

  // Whether this MSP++ has device sign-on, and whether this PC has a proof to send.
  async function deviceSsoStatus() {
    if (!api.windowsSso) return { supported: false, available: false };
    try {
      return { supported: true, available: !!(await api.windowsSso.isAvailable()) };
    } catch {
      return { supported: true, available: false };
    }
  }

  // Opens the site so the user can sign in.
  function open(settings) {
    const site = siteFor(settings);
    if (!site.url) return { error: "Enter the chat site's address first." };
    applyDeviceSso(settings);
    ensureWindow();
    if (!pending) setBar({ mode: "idle", text: "Sign in here if asked. MSP++ keeps you signed in. Close this window when you're done." });
    openChat = null;
    view.webContents.loadURL(site.url).catch(() => {});
    show();
    return { ok: true };
  }

  // Forgets the site's sign-in (cookies and storage of the Copilot session).
  async function signOut() {
    openChat = null;
    finishPending(new Error("Signed out of the chat site."));
    if (win && !win.isDestroyed()) win.destroy();
    try {
      await electron.session.fromPartition(PARTITION).clearStorageData();
    } catch (err) {
      api.log("Could not clear the chat site's session:", err.message);
    }
    return { ok: true };
  }

  return { chat, open, signOut, siteFor, applyDeviceSso, deviceSsoStatus, _onBarAction: onBarAction, _pending: () => pending };
}

module.exports = {
  createCopilotWeb,
  siteFor,
  normalizeSiteUrl,
  pageAction,
  pageScript,
  replyFinished,
  pickReply,
  cleanFiles,
  replyText,
  stripSpeakerLabel,
  isPromptEcho,
  flattenPrompt,
  promptLength,
  SITES,
  SELECTORS,
  PARTITION,
  STABLE_MS,
};
