"use strict";

// A small fetch built on Electron's net.request, for main-process network calls:
// the plugin directory downloads (main.js) and plugins' API calls (api.fetch,
// through plugin-fetch.js). Like net.fetch it goes through Chromium's network
// stack, so it uses the Windows proxy settings (PAC/WPAD included) and
// certificate store, the same as the tabs. Node's own fetch does neither.
//
// Why not net.fetch: in Electron 42 net.fetch builds its Response inside the
// request's "response" event without a try/catch. When the answer has a status
// outside 200-599 (seen behind some proxies), `new Response()` throws a
// RangeError there, which is an uncaught exception in the main process (the
// "A JavaScript error occurred in the main process" dialog) and the fetch
// promise never settles. Newer Electron catches it; this keeps every failure
// inside the returned promise instead, so callers can show and log it.
//
// The result has the parts of a fetch Response the callers use: status, ok,
// statusText, url, headers (get/has/forEach), body (a web ReadableStream, or
// null), arrayBuffer(), text() and json().
// Options: method, headers, body (string/Buffer/Uint8Array), session, redirect
// ("follow" by default, "same-origin", "error" or "manual"), signal, timeoutMs,
// maxBytes. "manual" follows nothing: a redirect comes back as an answer with
// its status and redirectUrl (no headers or body).
// Only GET and HEAD are retried: repeating a POST could duplicate a write.

const { Readable } = require("stream");

const NULL_BODY_STATUS = new Set([204, 205, 304]);
const DEFAULT_TIMEOUT_MS = 60 * 1000;
const RETRY_DELAY_MS = 750;
const RETRY_METHODS = new Set(["GET", "HEAD"]);

class NetFetchError extends Error {
  constructor(message, { retryable = false } = {}) {
    super(message);
    this.name = "NetFetchError";
    this.retryable = retryable;
  }
}

// Plain words for Chromium's "net::ERR_..." errors. The callers put their own
// "Could not reach X: " in front.
function describeNetError(code) {
  const c = String(code || "");
  if (c === "ERR_INTERNET_DISCONNECTED") return "This computer is offline";
  if (c === "ERR_NAME_NOT_RESOLVED") return "The server's name couldn't be found";
  if (c.startsWith("ERR_PROXY_") || c === "ERR_TUNNEL_CONNECTION_FAILED") return "The network proxy didn't let the request through";
  if (c.startsWith("ERR_CERT_")) return "The server's certificate isn't trusted on this computer";
  if (["ERR_CONNECTION_REFUSED", "ERR_CONNECTION_RESET", "ERR_CONNECTION_CLOSED", "ERR_TIMED_OUT", "ERR_CONNECTION_TIMED_OUT"].includes(c)) {
    return "The connection to the server failed";
  }
  return null;
}

// Gives a Chromium error a code and, when known, a plain message. The original
// stays as err.cause.
function wrapNetError(err) {
  const e = err instanceof Error ? err : new NetFetchError(String(err));
  const m = /net::(ERR_[A-Z0-9_]+)/.exec(String(e.message || ""));
  if (!m) return e;
  const wrapped = new NetFetchError(describeNetError(m[1]) || e.message, { retryable: e.retryable === true });
  wrapped.code = m[1];
  wrapped.cause = e;
  return wrapped;
}

function makeHeaders(raw) {
  const map = new Map();
  for (const [k, v] of Object.entries(raw || {})) {
    if (v == null) continue;
    map.set(String(k).toLowerCase(), Array.isArray(v) ? v.join(", ") : String(v));
  }
  return {
    get: (name) => (map.has(String(name).toLowerCase()) ? map.get(String(name).toLowerCase()) : null),
    has: (name) => map.has(String(name).toLowerCase()),
    forEach: (fn) => map.forEach((v, k) => fn(v, k)),
  };
}

function toWebStream(resp) {
  if (resp && typeof resp.pipe === "function" && typeof Readable.toWeb === "function") {
    try { return Readable.toWeb(resp); } catch { /* fall through to arrayBuffer */ }
  }
  return null;
}

function tooLarge() {
  return new NetFetchError("The answer was too large");
}

function readAll(resp, maxBytes, abort) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    resp.on("data", (c) => {
      const buf = Buffer.from(c);
      total += buf.length;
      if (total > maxBytes) {
        abort();
        reject(tooLarge());
        return;
      }
      chunks.push(buf);
    });
    resp.on("end", () => resolve(Buffer.concat(chunks)));
    resp.on("error", reject);
    resp.on("aborted", () => reject(new NetFetchError("The download was cut off")));
  });
}

function toBuffer(body) {
  if (body == null) return null;
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return Buffer.from(String(body), "utf8");
}

function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}

// A URL without its query or fragment, for logs (queries can hold emails and search text).
function loggableUrl(url) {
  try {
    const u = new URL(String(url));
    return u.origin + u.pathname;
  } catch {
    return "(address)";
  }
}

// One attempt. Never throws synchronously and never lets an exception escape
// from an event handler: everything ends in resolve or reject.
function requestOnce(netRequest, url, opts = {}) {
  const {
    method = "GET", headers = {}, body, session, redirect = "follow", signal,
    timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = Infinity,
  } = opts;
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    let timer = null;
    let onAbort = null;
    const abortReq = () => { try { if (req) req.abort(); } catch { /* already done */ } };
    // The timer and the signal listener stay active after the headers arrive:
    // reading the body is still bound by timeoutMs/signal, so a stalled answer
    // can't hang forever. cleanup() runs when the request is over.
    let finalUrl = url; // the address answered, after same-origin redirects
    let bodyReject = null;
    let bodyError = null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (fn === reject) cleanup();
      fn(value);
    };
    // The timer or signal fired. Before the answer starts that rejects the
    // fetch; after, it aborts the request and rejects the pending body read
    // ourselves (an aborted request doesn't reliably error the stream).
    const interrupt = (err) => {
      abortReq();
      if (!settled) { finish(reject, err); return; }
      cleanup();
      bodyError = bodyError || err;
      if (bodyReject) bodyReject(bodyError);
    };
    const fail = (err, retryable) => {
      const e = err instanceof Error ? err : new NetFetchError(String(err));
      if (retryable && e.retryable === undefined) e.retryable = true;
      finish(reject, wrapNetError(e));
    };
    if (signal && signal.aborted) {
      reject(signal.reason || new NetFetchError("The request was cancelled"));
      return;
    }
    try {
      const reqOptions = { method, url, redirect: redirect === "follow" ? "follow" : "manual", useSessionCookies: false };
      if (session) reqOptions.session = session;
      req = netRequest(reqOptions);
      for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
      if (signal) {
        onAbort = () => interrupt(signal.reason || new NetFetchError("The request was cancelled"));
        signal.addEventListener("abort", onAbort, { once: true });
      }
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          const e = new NetFetchError("The server didn't answer in time", { retryable: false });
          e.name = "TimeoutError";
          interrupt(e);
        }, timeoutMs);
        if (typeof timer.unref === "function") timer.unref(); // an unread body mustn't keep the process alive
      }
      if (redirect !== "follow") {
        req.on("redirect", (statusCode, redirMethod, redirectUrl) => {
          if (redirect === "manual") {
            finish(resolve, {
              status: statusCode, ok: false, statusText: "", url, redirectUrl,
              headers: makeHeaders(), body: null,
            });
            cleanup();
            abortReq();
            return;
          }
          if (redirect === "same-origin" && sameOrigin(url, redirectUrl)) {
            finalUrl = redirectUrl;
            try { req.followRedirect(); } catch (err) { fail(err); }
            return;
          }
          abortReq();
          let host = "another address";
          try { host = new URL(redirectUrl).host; } catch { /* keep generic */ }
          fail(new NetFetchError(redirect === "error"
            ? "The server tried to send the request somewhere else"
            : "The server sent the request to another address (" + host + ")"));
        });
      }
      // A 401 (or a proxy's 407) must come back as an answer, not wait for a
      // user name and password nobody can type here.
      req.on("login", (authInfo, callback) => {
        try { callback(); } catch { /* ignore */ }
      });
      req.on("response", (resp) => {
        try {
          const status = Number(resp && resp.statusCode);
          if (!Number.isInteger(status) || status < 200 || status > 599) {
            abortReq();
            fail(new NetFetchError(`The server sent an unexpected answer (status ${resp && resp.statusCode})`, { retryable: true }));
            return;
          }
          const hasBody = !NULL_BODY_STATUS.has(status) && method !== "HEAD";
          const webBody = hasBody ? toWebStream(resp) : null;
          let bodyUsed = false;
          const bodyAborted = new Promise((_, rej) => { bodyReject = rej; });
          bodyAborted.catch(() => {});
          if (!hasBody) cleanup();
          if (webBody && typeof webBody.cancel === "function") {
            // A stream nobody reads: make sure a cancel doesn't leave the request open.
            const origCancel = webBody.cancel.bind(webBody);
            webBody.cancel = (reason) => {
              cleanup();
              abortReq();
              return origCancel(reason);
            };
          }
          const toArrayBuffer = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
          finish(resolve, {
            status,
            ok: status >= 200 && status < 300,
            statusText: (resp && resp.statusMessage) || "",
            url: finalUrl,
            headers: makeHeaders(resp && resp.headers),
            get body() { return webBody; },
            async arrayBuffer() {
              if (!hasBody) return new ArrayBuffer(0);
              if (bodyUsed) throw new TypeError("Body already read");
              bodyUsed = true;
              if (bodyError) throw bodyError;
              try {
                return await Promise.race([readBody(), bodyAborted]);
              } finally {
                cleanup();
              }
            },
            async text() { return Buffer.from(await this.arrayBuffer()).toString("utf8"); },
            async json() { return JSON.parse(await this.text()); },
          });
          async function readBody() {
            if (webBody) {
              const chunks = [];
              let total = 0;
              const reader = webBody.getReader();
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.length;
                if (total > maxBytes) {
                  abortReq();
                  try { await reader.cancel(); } catch { /* ignore */ }
                  throw tooLarge();
                }
                chunks.push(Buffer.from(value));
              }
              return toArrayBuffer(Buffer.concat(chunks));
            }
            return toArrayBuffer(await readAll(resp, maxBytes, abortReq));
          }
        } catch (err) {
          abortReq();
          fail(err, true);
        }
      });
      req.on("error", (err) => fail(err, true));
      req.on("abort", () => fail(new NetFetchError("The request was cancelled")));
      const payload = toBuffer(body);
      if (payload && payload.length) req.write(payload);
      req.end();
    } catch (err) {
      abortReq();
      fail(err, false);
    }
  });
}

// netRequest: electron.net.request (or a stand-in in tests).
// Returns fetch(url, options) that retries once, after a short pause, when a
// GET or HEAD request failed before any usable answer came back.
function createNetFetch(netRequest, { retries = 1, retryDelayMs = RETRY_DELAY_MS, logger = console } = {}) {
  if (typeof netRequest !== "function") throw new TypeError("createNetFetch needs a request function");
  return async function netFetch(url, opts = {}) {
    const method = String(opts.method || "GET").toUpperCase();
    const maxRetries = RETRY_METHODS.has(method) ? retries : 0;
    let attempt = 0;
    for (;;) {
      try {
        return await requestOnce(netRequest, String(url), Object.assign({}, opts, { method }));
      } catch (err) {
        if (attempt >= maxRetries || !(err && err.retryable)) throw err;
        attempt += 1;
        try { logger.warn("[net] " + (err.message || err) + "; trying again: " + loggableUrl(url)); } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, retryDelayMs));
      }
    }
  };
}

module.exports = { createNetFetch, NetFetchError, describeNetError };
