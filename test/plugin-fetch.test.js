"use strict";

const { createPluginFetch, validateRequest, PLUGIN_SESSION_PARTITION } = require("../src/main/plugin-fetch");

function setup(overrides = {}) {
  const netFetch = jest.fn(async () => ({ status: 200 }));
  const session = { id: "plugin-session" };
  const getSession = jest.fn(() => session);
  const pluginFetch = createPluginFetch(Object.assign({ netFetch, getSession, logger: { warn: () => {} } }, overrides));
  return { netFetch, getSession, session, pluginFetch };
}

describe("plugin api.fetch checks", () => {
  test.each([
    "file:///C:/x", "data:text/plain,hi", "javascript:alert(1)", "ftp://x.test/", "not a url", "https://user:pw@x.test/",
  ])("refuses %s", async (url) => {
    const { pluginFetch, netFetch } = setup();
    await expect(pluginFetch("p", url)).rejects.toBeInstanceOf(TypeError);
    expect(netFetch).not.toHaveBeenCalled();
  });

  test("refuses an address over 8 KB", () => {
    expect(() => validateRequest("https://x.test/" + "a".repeat(9000))).toThrow(/too long/);
  });

  test("accepts a URL object and defaults to GET, same-origin redirects and a 60 s timeout", async () => {
    const { pluginFetch, netFetch } = setup();
    await pluginFetch("p", new URL("https://x.test/a?b=1"));
    expect(netFetch).toHaveBeenCalledWith("https://x.test/a?b=1", expect.objectContaining({
      method: "GET", redirect: "same-origin", timeoutMs: 60000, maxBytes: 64 * 1024 * 1024,
    }));
  });

  test("method allow-list, upper-cased", () => {
    expect(validateRequest("https://x.test/", { method: "post", body: "x" }).options.method).toBe("POST");
    expect(() => validateRequest("https://x.test/", { method: "TRACE" })).toThrow(/Unsupported method/);
    expect(() => validateRequest("https://x.test/", { method: "CONNECT" })).toThrow();
  });

  test("forbidden headers, bad names and line breaks are refused", () => {
    for (const name of ["Host", "cookie", "Content-Length", "Transfer-Encoding", "Proxy-Authorization", "connection"]) {
      expect(() => validateRequest("https://x.test/", { headers: { [name]: "x" } })).toThrow(/can't be set/);
    }
    expect(() => validateRequest("https://x.test/", { headers: { "bad name": "x" } })).toThrow(/Invalid header name/);
    expect(() => validateRequest("https://x.test/", { headers: { "X-A": "a\r\nX-B: b" } })).toThrow(/line breaks/);
    const many = {};
    for (let i = 0; i < 51; i++) many["X-" + i] = "v";
    expect(() => validateRequest("https://x.test/", { headers: many })).toThrow(/Too many/);
  });

  test("headers can be an object, pairs or a Headers", () => {
    expect(validateRequest("https://x.test/", { headers: { A: 1 } }).options.headers).toEqual({ A: "1" });
    expect(validateRequest("https://x.test/", { headers: [["A", "b"]] }).options.headers).toEqual({ A: "b" });
    expect(validateRequest("https://x.test/", { headers: new Headers({ a: "b" }) }).options.headers).toEqual({ a: "b" });
  });

  test("bodies: strings, buffers, ArrayBuffer and URLSearchParams; none for GET", () => {
    expect(validateRequest("https://x.test/", { method: "POST", body: "a" }).options.body).toBe("a");
    expect(validateRequest("https://x.test/", { method: "POST", body: new URLSearchParams({ a: "1" }) }).options.body).toBe("a=1");
    expect(Buffer.isBuffer(validateRequest("https://x.test/", { method: "POST", body: new ArrayBuffer(2) }).options.body)).toBe(true);
    expect(() => validateRequest("https://x.test/", { body: "a" })).toThrow(/can't have a body/);
    expect(() => validateRequest("https://x.test/", { method: "POST", body: { a: 1 } })).toThrow(/body must be/);
  });

  test("redirect modes: same-origin by default, follow and error allowed, manual refused", () => {
    expect(validateRequest("https://x.test/", {}).options.redirect).toBe("same-origin");
    expect(validateRequest("https://x.test/", { redirect: "follow" }).options.redirect).toBe("follow");
    expect(validateRequest("https://x.test/", { redirect: "error" }).options.redirect).toBe("error");
    expect(() => validateRequest("https://x.test/", { redirect: "manual" })).toThrow();
  });

  test("a default timeout applies only without a signal; limits are checked", () => {
    const signal = new AbortController().signal;
    expect(validateRequest("https://x.test/", { signal }).options.timeoutMs).toBe(0);
    expect(validateRequest("https://x.test/", { signal, timeoutMs: 5000 }).options.timeoutMs).toBe(5000);
    expect(() => validateRequest("https://x.test/", { timeoutMs: 0 })).toThrow();
    expect(() => validateRequest("https://x.test/", { timeoutMs: 700000 })).toThrow();
    expect(() => validateRequest("https://x.test/", { signal: {} })).toThrow(/AbortSignal/);
  });

  test("maxBytes is capped at 64 MB", () => {
    expect(validateRequest("https://x.test/", { maxBytes: 1000 }).options.maxBytes).toBe(1000);
    expect(validateRequest("https://x.test/", { maxBytes: 1e12 }).options.maxBytes).toBe(64 * 1024 * 1024);
  });

  test("unknown options such as credentials, mode and cache are ignored", () => {
    expect(() => validateRequest("https://x.test/", { credentials: "omit", mode: "cors", cache: "no-store" })).not.toThrow();
  });
});

describe("plugin api.fetch behaviour", () => {
  test("rejects (never throws) before the app is ready", async () => {
    const { pluginFetch, netFetch } = setup({ isReady: () => false });
    await expect(pluginFetch("p", "https://x.test/")).rejects.toThrow(/isn't ready/);
    expect(netFetch).not.toHaveBeenCalled();
  });

  test("gets the session once and passes it to net-fetch", async () => {
    const { pluginFetch, netFetch, getSession, session } = setup();
    await pluginFetch("p", "https://x.test/a");
    await pluginFetch("p", "https://x.test/b");
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(netFetch.mock.calls[1][1].session).toBe(session);
  });

  test("the session is in memory (no persist: prefix)", () => {
    expect(PLUGIN_SESSION_PARTITION).not.toMatch(/^persist:/);
  });

  test("logs a failure with the plugin id and passes the error on", async () => {
    const warn = jest.fn();
    const netFetch = jest.fn(async () => { throw new Error("boom"); });
    const pluginFetch = createPluginFetch({ netFetch, getSession: () => ({}), logger: { warn } });
    await expect(pluginFetch("my-plugin", "https://x.test/")).rejects.toThrow("boom");
    expect(warn.mock.calls[0][0]).toContain("[Plugin:my-plugin]");
  });
});
