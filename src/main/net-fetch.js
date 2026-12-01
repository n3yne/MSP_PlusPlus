"use strict";

// A small fetch built on Electron's net.request, for main-process downloads
// (the plugin directory index and plugin packages). Like net.fetch it goes
// through the system proxy settings, the same as the tabs.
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
// statusText, headers.get(), body (a web ReadableStream, or null) and
// arrayBuffer(). GET only; redirects are followed.

const { Readable } = require("stream");

const NULL_BODY_STATUS = new Set([204, 205, 304]);
const DEFAULT_TIMEOUT_MS = 60 * 1000;
const RETRY_DELAY_MS = 750;

class NetFetchError extends Error {
  constructor(message, { retryable = false } = {}) {
    super(message);
    this.name = "NetFetchError";
    this.retryable = retryable;
  }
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

function readAll(resp) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    resp.on("data", (c) => chunks.push(Buffer.from(c)));
    resp.on("end", () => resolve(Buffer.concat(chunks)));
    resp.on("error", reject);
    resp.on("aborted", () => reject(new NetFetchError("The download was cut off")));
  });
}

// One attempt. Never throws synchronously and never lets an exception escape
// from an event handler: everything ends in resolve or reject.
function requestOnce(netRequest, url, { headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    let timer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };
    const fail = (err, retryable) => {
      const e = err instanceof Error ? err : new NetFetchError(String(err));
      if (retryable && e.retryable === undefined) e.retryable = true;
      finish(reject, e);
    };
    try {
      req = netRequest({ method: "GET", url, redirect: "follow" });
      for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          try { req.abort(); } catch { /* already done */ }
          fail(new NetFetchError("The server didn't answer in time", { retryable: false }));
        }, timeoutMs);
      }
      req.on("response", (resp) => {
        try {
          const status = Number(resp && resp.statusCode);
          if (!Number.isInteger(status) || status < 200 || status > 599) {
            try { req.abort(); } catch { /* ignore */ }
            fail(new NetFetchError(`The server sent an unexpected answer (status ${resp && resp.statusCode})`, { retryable: true }));
            return;
          }
          const hasBody = !NULL_BODY_STATUS.has(status);
          const body = hasBody ? toWebStream(resp) : null;
          let bodyUsed = false;
          if (body && typeof body.cancel === "function") {
            // A stream nobody reads: make sure a cancel doesn't leave the request open.
            const origCancel = body.cancel.bind(body);
            body.cancel = (reason) => {
              try { req.abort(); } catch { /* ignore */ }
              return origCancel(reason);
            };
          }
          finish(resolve, {
            status,
            ok: status >= 200 && status < 300,
            statusText: (resp && resp.statusMessage) || "",
            url,
            headers: makeHeaders(resp && resp.headers),
            get body() { return body; },
            async arrayBuffer() {
              if (!hasBody) return new ArrayBuffer(0);
              if (bodyUsed) throw new TypeError("Body already read");
              bodyUsed = true;
              if (body) {
                const chunks = [];
                const reader = body.getReader();
                for (;;) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  chunks.push(Buffer.from(value));
                }
                const buf = Buffer.concat(chunks);
                return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
              }
              const buf = await readAll(resp);
              return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
            },
            async text() { return Buffer.from(await this.arrayBuffer()).toString("utf8"); },
          });
        } catch (err) {
          try { req.abort(); } catch { /* ignore */ }
          fail(err, true);
        }
      });
      req.on("error", (err) => fail(err, true));
      req.on("abort", () => fail(new NetFetchError("The request was cancelled")));
      req.end();
    } catch (err) {
      try { if (req) req.abort(); } catch { /* ignore */ }
      fail(err, false);
    }
  });
}

// netRequest: electron.net.request (or a stand-in in tests).
// Returns fetch(url, { headers, timeoutMs }) that retries once, after a short
// pause, when the request failed before any usable answer came back.
function createNetFetch(netRequest, { retries = 1, retryDelayMs = RETRY_DELAY_MS, logger = console } = {}) {
  if (typeof netRequest !== "function") throw new TypeError("createNetFetch needs a request function");
  return async function netFetch(url, opts = {}) {
    let attempt = 0;
    for (;;) {
      try {
        return await requestOnce(netRequest, String(url), opts);
      } catch (err) {
        if (attempt >= retries || !(err && err.retryable)) throw err;
        attempt += 1;
        try { logger.warn("[net] " + (err.message || err) + "; trying again: " + url); } catch { /* ignore */ }
        await new Promise((r) => setTimeout(r, retryDelayMs));
      }
    }
  };
}

module.exports = { createNetFetch, NetFetchError };
