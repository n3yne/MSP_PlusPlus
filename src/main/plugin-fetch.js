"use strict";

// api.fetch for plugins (app 0.9.0+): the plugin-facing wrapper around net-fetch.js.
// It checks the arguments, applies safe defaults and sends the request through
// Chromium's network stack on a dedicated in-memory session, so a plugin's API
// calls use the Windows proxy (PAC/WPAD included) and certificate store like the
// tabs do, and never carry the tabs' cookies. Node's own fetch does neither.
//
// This is not a sandbox: plugins run in Node and can still call fetch() or
// require("https"). api.fetch is the supported, proxy-aware route.

const PLUGIN_SESSION_PARTITION = "msp-plugin-api"; // no "persist:" prefix: in memory only

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const FORBIDDEN_HEADERS = new Set([
  "host", "cookie", "cookie2", "content-length", "connection", "transfer-encoding",
  "keep-alive", "upgrade", "te", "trailer", "proxy-authorization", "proxy-connection",
]);
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const MAX_URL_LENGTH = 8 * 1024;
const MAX_HEADERS = 50;
const MAX_BODY_BYTES = 100 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60 * 1000;
const MAX_TIMEOUT_MS = 600 * 1000;
const REDIRECT_MODES = new Set(["same-origin", "follow", "error"]);

function normalizeHeaders(headers) {
  const out = {};
  let pairs;
  if (headers == null) return out;
  if (Array.isArray(headers)) pairs = headers;
  else if (typeof headers.forEach === "function" && typeof headers.get === "function") {
    pairs = [];
    headers.forEach((v, k) => pairs.push([k, v]));
  } else if (typeof headers === "object") pairs = Object.entries(headers);
  else throw new TypeError("headers must be an object");
  if (pairs.length > MAX_HEADERS) throw new TypeError("Too many headers");
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError("Each header needs a name and a value");
    const name = String(pair[0]);
    const value = String(pair[1]);
    if (!HEADER_NAME.test(name)) throw new TypeError("Invalid header name: " + name.slice(0, 40));
    if (FORBIDDEN_HEADERS.has(name.toLowerCase())) throw new TypeError("The " + name + " header can't be set");
    if (/[\r\n]/.test(value)) throw new TypeError("Header values can't contain line breaks");
    out[name] = value;
  }
  return out;
}

function normalizeBody(body, method) {
  if (body === undefined || body === null) return undefined;
  if (method === "GET" || method === "HEAD") throw new TypeError(method + " requests can't have a body");
  let out;
  if (typeof body === "string") out = body;
  else if (Buffer.isBuffer(body) || body instanceof Uint8Array) out = body;
  else if (body instanceof ArrayBuffer) out = Buffer.from(body);
  else if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) out = body.toString();
  else throw new TypeError("body must be a string, Buffer, Uint8Array, ArrayBuffer or URLSearchParams");
  const size = typeof out === "string" ? Buffer.byteLength(out) : out.length;
  if (size > MAX_BODY_BYTES) throw new TypeError("The request body is too large");
  return out;
}

// Returns the options to hand to net-fetch, or throws a TypeError.
function validateRequest(url, init) {
  const opts = init == null ? {} : init;
  if (typeof opts !== "object") throw new TypeError("init must be an object");
  let parsed;
  try {
    const text = url instanceof URL ? url.href : String(url);
    if (text.length > MAX_URL_LENGTH) throw new TypeError("The address is too long");
    parsed = new URL(text);
  } catch (err) {
    if (err instanceof TypeError && /too long/.test(err.message)) throw err;
    throw new TypeError("Not a valid address", { cause: err });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new TypeError("Only http and https addresses can be fetched");
  if (parsed.username || parsed.password) throw new TypeError("The address can't contain a user name or password");
  const method = String(opts.method || "GET").toUpperCase();
  if (!METHODS.has(method)) throw new TypeError("Unsupported method: " + method.slice(0, 20));
  const redirect = opts.redirect === undefined ? "same-origin" : opts.redirect;
  if (!REDIRECT_MODES.has(redirect)) throw new TypeError('redirect must be "same-origin", "follow" or "error"');
  let signal;
  if (opts.signal != null) {
    if (typeof opts.signal.addEventListener !== "function") throw new TypeError("signal must be an AbortSignal");
    signal = opts.signal;
  }
  let timeoutMs;
  if (opts.timeoutMs !== undefined) {
    timeoutMs = Number(opts.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) throw new TypeError("timeoutMs must be between 1 and 600000");
  } else {
    // With a signal the signal decides; without one the request can't hang forever.
    timeoutMs = signal ? 0 : DEFAULT_TIMEOUT_MS;
  }
  let maxBytes = MAX_RESPONSE_BYTES;
  if (opts.maxBytes !== undefined) {
    maxBytes = Number(opts.maxBytes);
    if (!Number.isFinite(maxBytes) || maxBytes < 1) throw new TypeError("maxBytes must be a positive number");
    maxBytes = Math.min(maxBytes, MAX_RESPONSE_BYTES);
  }
  return {
    url: parsed.href,
    options: {
      method,
      headers: normalizeHeaders(opts.headers),
      body: normalizeBody(opts.body, method),
      redirect,
      signal,
      timeoutMs,
      maxBytes,
    },
  };
}

// netFetch: createNetFetch(...). getSession: () => the dedicated session.
// isReady: () => true once Electron's app is ready (sessions need it).
function createPluginFetch({ netFetch, getSession, isReady = () => true, logger = console } = {}) {
  if (typeof netFetch !== "function") throw new TypeError("createPluginFetch needs netFetch");
  let session = null;
  // Always returns a promise: argument mistakes reject instead of throwing.
  return async function pluginFetch(pluginId, url, init) {
    const checked = validateRequest(url, init);
    if (!isReady()) throw new Error("The app isn't ready to make network requests yet");
    if (!session && typeof getSession === "function") session = getSession();
    try {
      return await netFetch(checked.url, Object.assign({}, checked.options, session ? { session } : {}));
    } catch (err) {
      try { logger.warn("[Plugin:" + pluginId + "] api.fetch failed: " + (err && err.message ? err.message : err)); } catch { /* ignore */ }
      throw err;
    }
  };
}

module.exports = { createPluginFetch, validateRequest, PLUGIN_SESSION_PARTITION };
