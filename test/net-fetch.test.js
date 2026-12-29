"use strict";

const { EventEmitter } = require("events");
const { Readable } = require("stream");
const { createNetFetch, describeNetError } = require("../src/main/net-fetch");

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
    req.written = [];
    req.write = (b) => { req.written.push(Buffer.from(b).toString()); };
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

  test("manual redirects come back with the address, nothing is followed", async () => {
    const net = fakeNet((req) => req.emit("redirect", 301, "HEAD", "https://other.test/x", {}));
    const cleared = jest.spyOn(global, "clearTimeout");
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/i", { method: "HEAD", redirect: "manual" });
    expect(cleared).toHaveBeenCalled();
    cleared.mockRestore();
    expect(resp).toMatchObject({ status: 301, redirectUrl: "https://other.test/x", body: null });
    expect(net.calls[0].options.redirect).toBe("manual");
    expect(net.calls[0].aborted).toBe(true);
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
    await expect(fetch("https://example.test/i")).rejects.toMatchObject({
      code: "ERR_PROXY_CONNECTION_FAILED",
      message: "The network proxy didn't let the request through",
    });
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

describe("net-fetch for plugin API calls", () => {
  const fastNet = (script) => fakeNet(script);
  const make = (net) => createNetFetch(net.request, { logger: quiet, retryDelayMs: 1 });

  test("POST passes the method and writes the body", async () => {
    const net = fastNet((req) => answer(req, 201, '{"id":1}'));
    const resp = await make(net)("https://example.test/api", { method: "POST", body: '{"a":1}' });
    expect(net.calls[0].options.method).toBe("POST");
    expect(net.calls[0].written).toEqual(['{"a":1}']);
    expect(await resp.json()).toEqual({ id: 1 });
  });

  test("a POST is not retried after a network error, a GET still is", async () => {
    const net = fastNet((req) => req.emit("error", new Error("net::ERR_CONNECTION_RESET")));
    await expect(make(net)("https://example.test/api", { method: "POST", body: "x" })).rejects.toThrow(/connection to the server failed/);
    expect(net.calls).toHaveLength(1);
    const net2 = fastNet((req) => req.emit("error", new Error("net::ERR_CONNECTION_RESET")));
    await expect(make(net2)("https://example.test/api")).rejects.toThrow();
    expect(net2.calls).toHaveLength(2);
  });

  test("an aborted signal rejects with its reason; an already-aborted one never starts a request", async () => {
    const net = fastNet(() => {});
    const ctl = new AbortController();
    const p = make(net)("https://example.test/api", { signal: ctl.signal, timeoutMs: 0 });
    setImmediate(() => ctl.abort());
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(net.calls[0].aborted).toBe(true);
    const net2 = fastNet(() => {});
    await expect(make(net2)("https://example.test/api", { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
    expect(net2.calls).toHaveLength(0);
  });

  test("AbortSignal.timeout rejects as a TimeoutError", async () => {
    const net = fastNet(() => {});
    await expect(make(net)("https://example.test/api", { signal: AbortSignal.timeout(15), timeoutMs: 0 })).rejects.toMatchObject({ name: "TimeoutError" });
  });

  test("timeoutMs rejects with an error named TimeoutError", async () => {
    const net = fastNet(() => {});
    await expect(make(net)("https://example.test/api", { timeoutMs: 15 })).rejects.toMatchObject({ name: "TimeoutError" });
  });

  test("same-origin follows a redirect on the same site and refuses another site", async () => {
    let followed = 0;
    const net = fastNet((req) => {
      req.followRedirect = () => { followed += 1; answer(req, 200, "ok"); };
      req.emit("redirect", 302, "GET", "https://example.test/other");
    });
    const resp = await make(net)("https://example.test/api", { redirect: "same-origin" });
    expect(resp.status).toBe(200);
    expect(followed).toBe(1);
    expect(net.calls[0].options.redirect).toBe("manual");

    const net2 = fastNet((req) => {
      req.followRedirect = () => { followed += 10; };
      req.emit("redirect", 302, "GET", "https://elsewhere.test/x");
    });
    await expect(make(net2)("https://example.test/api", { redirect: "same-origin" })).rejects.toThrow(/another address \(elsewhere\.test\)/);
    expect(net2.calls[0].aborted).toBe(true);
    expect(followed).toBe(1);
  });

  test('redirect "error" refuses every redirect', async () => {
    const net = fastNet((req) => {
      req.followRedirect = () => {};
      req.emit("redirect", 302, "GET", "https://example.test/x");
    });
    await expect(make(net)("https://example.test/api", { redirect: "error" })).rejects.toThrow(/somewhere else/);
    expect(net.calls[0].aborted).toBe(true);
  });

  test("maxBytes cuts off a large answer", async () => {
    const net = fastNet((req) => answer(req, 200, "x".repeat(100)));
    const resp = await make(net)("https://example.test/api", { maxBytes: 10 });
    await expect(resp.arrayBuffer()).rejects.toThrow(/too large/);
  });

  test("json() parses, and invalid JSON rejects with a SyntaxError", async () => {
    const good = await make(fastNet((req) => answer(req, 200, '{"a":[1]}')))("https://example.test/api");
    expect(await good.json()).toEqual({ a: [1] });
    const bad = await make(fastNet((req) => answer(req, 200, "<html>")))("https://example.test/api");
    await expect(bad.json()).rejects.toBeInstanceOf(SyntaxError);
  });

  test("a login challenge is answered with no credentials so a 401 doesn't hang", async () => {
    let answered = null;
    const net = fastNet((req) => {
      req.emit("login", { isProxy: false }, (...args) => { answered = args; });
      answer(req, 401, "no");
    });
    const resp = await make(net)("https://example.test/api");
    expect(answered).toEqual([]);
    expect(resp.status).toBe(401);
  });

  test("Chromium errors get a code and a plain message, and keep the original as cause", async () => {
    const net = fastNet((req) => req.emit("error", new Error("net::ERR_CERT_AUTHORITY_INVALID")));
    await expect(make(net)("https://example.test/api")).rejects.toMatchObject({
      code: "ERR_CERT_AUTHORITY_INVALID",
      message: "The server's certificate isn't trusted on this computer",
      cause: expect.objectContaining({ message: "net::ERR_CERT_AUTHORITY_INVALID" }),
    });
    expect(describeNetError("ERR_NAME_NOT_RESOLVED")).toMatch(/name couldn't be found/);
    expect(describeNetError("ERR_SOMETHING_NEW")).toBeNull();
  });

  test("no cookies from the session are sent, and the session is passed through", async () => {
    const session = { name: "s" };
    const net = fastNet((req) => answer(req, 200, "ok"));
    await make(net)("https://example.test/api", { session });
    expect(net.calls[0].options).toMatchObject({ useSessionCookies: false, session });
  });

  test("the retry log line has no query string", async () => {
    const warnings = [];
    const net = fastNet((req, n) => (n === 1 ? req.emit("error", new Error("net::ERR_CONNECTION_RESET")) : answer(req, 200, "ok")));
    await createNetFetch(net.request, { logger: { warn: (m) => warnings.push(m) }, retryDelayMs: 1 })("https://example.test/search?email=a@b.test");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("https://example.test/search");
    expect(warnings[0]).not.toContain("email");
  });
});

describe("net-fetch body timeouts", () => {
  // One chunk, then the answer stalls: the stream never ends.
  function stalled(req) {
    const resp = new Readable({ read() {} });
    resp.push(Buffer.from("partial"));
    resp.statusCode = 200;
    resp.statusMessage = "";
    resp.headers = {};
    req.emit("response", resp);
  }

  test("a stalled body rejects with TimeoutError when the signal times out", async () => {
    const net = fakeNet(stalled);
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/api", { signal: AbortSignal.timeout(30), timeoutMs: 0 });
    await expect(resp.text()).rejects.toMatchObject({ name: "TimeoutError" });
    expect(net.calls[0].aborted).toBe(true);
  });

  test("a stalled body rejects when timeoutMs passes", async () => {
    const net = fakeNet(stalled);
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/api", { timeoutMs: 30 });
    await expect(resp.json()).rejects.toMatchObject({ name: "TimeoutError" });
  });

  test("a timeout that fires before the body is read still fails the later read", async () => {
    const net = fakeNet(stalled);
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/api", { timeoutMs: 20 });
    await new Promise((r) => setTimeout(r, 60));
    await expect(resp.text()).rejects.toMatchObject({ name: "TimeoutError" });
  });

  test("a body read in time clears the timer", async () => {
    const net = fakeNet((req) => answer(req, 200, "ok"));
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/api", { timeoutMs: 50 });
    expect(await resp.text()).toBe("ok");
    await new Promise((r) => setTimeout(r, 80));
    expect(net.calls[0].aborted).toBe(false);
  });

  test("url is the address answered after a same-origin redirect", async () => {
    const net = fakeNet((req) => {
      req.followRedirect = () => answer(req, 200, "ok");
      req.emit("redirect", 302, "GET", "https://example.test/moved");
    });
    const resp = await createNetFetch(net.request, { logger: quiet })("https://example.test/api", { redirect: "same-origin" });
    expect(resp.url).toBe("https://example.test/moved");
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
