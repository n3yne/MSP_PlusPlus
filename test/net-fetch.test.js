"use strict";

const { EventEmitter } = require("events");
const { Readable } = require("stream");
const { createNetFetch } = require("../src/main/net-fetch");

// A stand-in for electron.net.request. `script` gets the fake request after
// end() and decides what happens (answer, error, nothing).
function fakeNet(script) {
  const calls = [];
  const request = (options) => {
    const req = new EventEmitter();
    req.options = options;
    req.headers = {};
    req.aborted = false;
    req.setHeader = (k, v) => { req.headers[k] = v; };
    req.abort = () => { req.aborted = true; };
    req.end = () => { setImmediate(() => script(req, calls.length)); };
    calls.push(req);
    return req;
  };
  return { request, calls };
}

function answer(req, statusCode, body = "", headers = {}) {
  const resp = Readable.from(body ? [Buffer.from(body)] : []);
  resp.statusCode = statusCode;
  resp.statusMessage = "";
  resp.headers = headers;
  req.emit("response", resp);
}

const quiet = { warn: () => {} };

describe("net-fetch", () => {
  test("returns status, headers and body for a normal answer", async () => {
    const net = fakeNet((req) => answer(req, 200, '{"plugins":[]}', { etag: ['"abc"'], "Content-Length": "14" }));
    const fetch = createNetFetch(net.request, { logger: quiet });
    const resp = await fetch("https://example.test/index.json", { headers: { "If-None-Match": '"old"' } });
    expect(resp.status).toBe(200);
    expect(resp.ok).toBe(true);
    expect(resp.headers.get("ETag")).toBe('"abc"');
    expect(resp.headers.get("content-length")).toBe("14");
    expect(Buffer.from(await resp.arrayBuffer()).toString()).toBe('{"plugins":[]}');
    expect(net.calls[0].headers["If-None-Match"]).toBe('"old"');
    expect(net.calls[0].options).toMatchObject({ method: "GET", url: "https://example.test/index.json", redirect: "follow" });
  });

  test("a 304 has no body and isn't an error", async () => {
    const net = fakeNet((req) => answer(req, 304));
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/i");
    expect(resp.status).toBe(304);
    expect(resp.body).toBeNull();
  });

  test("error statuses come back as responses, not exceptions", async () => {
    const net = fakeNet((req) => answer(req, 404, "nope"));
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/i");
    expect(resp.status).toBe(404);
    expect(resp.ok).toBe(false);
  });

  // The crash Sean hit: Electron 42's net.fetch threw a RangeError out of the
  // "response" event for a status outside 200-599, killing nothing but showing
  // the main-process error dialog and leaving the fetch hanging.
  test.each([0, 101, 103, 600, undefined])("an out-of-range status (%p) rejects, retries once, and throws nothing uncaught", async (status) => {
    const uncaught = [];
    const onUncaught = (e) => uncaught.push(e);
    process.on("uncaughtException", onUncaught);
    try {
      const net = fakeNet((req) => answer(req, status));
      const fetch = createNetFetch(net.request, { logger: quiet, retryDelayMs: 1 });
      await expect(fetch("https://example.test/i")).rejects.toThrow(/unexpected answer/);
      expect(net.calls).toHaveLength(2);
      expect(net.calls.every((r) => r.aborted)).toBe(true);
      await new Promise((r) => setImmediate(r));
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  test("a bad answer followed by a good one succeeds on the retry", async () => {
    const net = fakeNet((req, n) => (n === 1 ? answer(req, 0) : answer(req, 200, "ok")));
    const resp = await createNetFetch(net.request, { logger: quiet, retryDelayMs: 1 })("https://example.test/i");
    expect(resp.status).toBe(200);
    expect(net.calls).toHaveLength(2);
  });

  test("a network error rejects after one retry", async () => {
    const net = fakeNet((req) => req.emit("error", new Error("net::ERR_PROXY_CONNECTION_FAILED")));
    const fetch = createNetFetch(net.request, { logger: quiet, retryDelayMs: 1 });
    await expect(fetch("https://example.test/i")).rejects.toThrow("ERR_PROXY_CONNECTION_FAILED");
    expect(net.calls).toHaveLength(2);
  });

  test("a request that never answers times out and is aborted", async () => {
    const net = fakeNet(() => {});
    const fetch = createNetFetch(net.request, { logger: quiet, retryDelayMs: 1 });
    await expect(fetch("https://example.test/i", { timeoutMs: 20 })).rejects.toThrow(/didn't answer/);
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0].aborted).toBe(true);
  });

  test("a request function that throws rejects instead of throwing", async () => {
    const fetch = createNetFetch(() => { throw new Error("bad url"); }, { logger: quiet });
    await expect(fetch("https://example.test/i")).rejects.toThrow("bad url");
  });
});

describe("plugin directory with net-fetch", () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const PluginDirectory = require("../src/plugin-system/plugin-directory");

  test("Check Now with an odd answer shows an error instead of crashing", async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "msp-netfetch-"));
    const net = fakeNet((req) => answer(req, 0));
    const warnings = [];
    const dir = PluginDirectory.createPluginDirectory({
      userData,
      appVersion: "0.8.13",
      fetchImpl: createNetFetch(net.request, { logger: quiet, retryDelayMs: 1 }),
      logger: { warn: (...a) => warnings.push(a.join(" ")), log: () => {}, error: () => {} },
    });
    const state = await dir.refresh();
    expect(state.error).toMatch(/unexpected answer/);
    expect(warnings.join("\n")).toMatch(/Index fetch failed/);
    fs.rmSync(userData, { recursive: true, force: true });
  });
});
