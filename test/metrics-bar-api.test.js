"use strict";

// The Metrics Bar's main process part: stored keys, and the calls it makes.

const plugin = require("../plugins/metrics-bar/main");

// Placeholder only — never a real key.
const FAKE_KEY = "test-key-not-real";

const metric = (id, path) => ({
  id, label: id, path, pick: "total", mode: "value", sumField: "",
  decimals: 0, prefix: "", suffix: "", clickUrl: "", weeklyTarget: "", resetsWeekly: false,
});
const connection = (over) => Object.assign({
  id: "ac-1", name: "Phone", baseUrl: "https://api.example.com/v1", auth: { type: "bearer" },
  intervalMinutes: 30, metrics: [metric("m1", "/stats")],
}, over);

function response(status, body, headers = {}) {
  return { status, ok: status < 300, headers: { get: (n) => headers[n] || null }, json: async () => body };
}

function setup(over) {
  let settings = { metricsApiConnections: [connection()] };
  Object.assign(settings, over);
  const handlers = {};
  let transform;
  let canEncrypt = true;
  const fetch = jest.fn(async () => response(200, { total: 7 }));
  plugin.init({
    getSettings: () => settings,
    registerSettingsTransformer: (fn) => { transform = fn; },
    handle: (name, fn) => { handlers[name] = fn; },
    encryptCredential: async (s) => (canEncrypt ? "enc:" + s : null),
    decryptCredential: async (s) => s.slice(4),
    fetch,
  });
  const save = async (patch) => { settings = await transform(Object.assign({}, settings, patch)); return settings; };
  return {
    fetch, handlers, save,
    settings: () => settings,
    change: (patch) => { Object.assign(settings, patch); },
    noEncryption: () => { canEncrypt = false; },
    saveKey: (id, secret) => save({ metricsApiKey: JSON.stringify({ [id]: secret }) }),
    read: (manual) => handlers["api-read"]({ connectionId: "ac-1", vars: {}, manual }),
  };
}

beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 11, 24, 9, 0) }));
afterEach(() => jest.useRealTimers());

describe("metrics bar API keys", () => {
  test("are stored encrypted, tied to the server, and removed again", async () => {
    const t = setup({ metricsApiConnections: [connection(), connection({ id: "ac-2", metrics: [] })] });
    await t.saveKey("ac-1", FAKE_KEY);
    await t.saveKey("ac-2", "other");
    expect(t.settings().metricsApiKey).toBeUndefined();
    const keys = JSON.parse(t.settings().metricsApiKeyEncrypted);
    expect(keys["ac-1"]).toEqual({ secret: "enc:" + FAKE_KEY, origin: "https://api.example.com", savedAt: Date.now() });
    expect(t.settings().metricsApiKeyHosts["ac-1"]).toEqual({ origin: "https://api.example.com", savedAt: Date.now() });
    await t.saveKey("ac-1", null);
    expect(Object.keys(t.settings().metricsApiKeyHosts)).toEqual(["ac-2"]);
  });

  test("stay in the payload when they can't be encrypted, so the app refuses the save", async () => {
    const t = setup();
    t.noEncryption();
    await t.saveKey("ac-1", FAKE_KEY);
    expect(t.settings().metricsApiKey).toBeDefined();
    expect(t.settings().metricsApiKeyEncrypted).toBeUndefined();
  });

  test("are not sent without one, or after the server changes", async () => {
    const t = setup();
    expect(await t.read()).toMatchObject({ requested: false, error: "Enter the API key in Settings" });
    await t.saveKey("ac-1", FAKE_KEY);
    t.change({ metricsApiConnections: [connection({ baseUrl: "https://evil.example" })] });
    expect((await t.read()).error).toMatch(/entered for api\.example\.com/);
    expect(t.fetch).not.toHaveBeenCalled();
  });

  test("never appear in what is returned", async () => {
    const t = setup();
    await t.saveKey("ac-1", FAKE_KEY);
    t.fetch.mockImplementation(async (url, init) => { throw new Error("failed " + init.headers.Authorization); });
    const result = await t.read();
    expect(JSON.stringify(result)).not.toContain(FAKE_KEY);
  });

  test("a sign-in type from a newer version makes no call", async () => {
    const t = setup({ metricsApiConnections: [connection({ auth: { type: "something-newer" } })] });
    expect((await t.read(true)).error).toBe("Needs a newer Metrics Bar");
    expect(t.fetch).not.toHaveBeenCalled();
  });
});

test("a key is never stored for a server that isn't https", async () => {
  const t = setup({ metricsApiConnections: [connection({ baseUrl: "http://intranet", auth: { type: "none" } })] });
  await t.saveKey("ac-1", FAKE_KEY);
  expect(t.settings().metricsApiKeyEncrypted).toBeUndefined();
});

describe("metrics bar API calls", () => {
  const open = () => setup({ metricsApiConnections: [connection({ auth: { type: "none" } })] });

  test("shares one GET between metrics with the same address, and reuses a fresh answer", async () => {
    const t = setup({
      metricsApiConnections: [connection({ auth: { type: "none" }, metrics: [metric("m1", "/stats"), metric("m2", "/stats")] })],
    });
    const result = await t.read();
    expect(result).toEqual({ requested: true, results: { m1: { value: "7" }, m2: { value: "7" } } });
    await t.read(true);
    expect(t.fetch).toHaveBeenCalledTimes(1);
    expect(t.fetch.mock.calls[0][1]).toMatchObject({ method: "GET", maxBytes: 2 * 1024 * 1024 });
    jest.advanceTimersByTime(61000);
    await t.read(true);
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  test("429 pauses the server, and Refresh doesn't override it", async () => {
    const t = open();
    t.fetch.mockImplementation(async () => response(429, null, { "retry-after": "600" }));
    expect((await t.read()).results.m1.error).toMatch(/too many requests/);
    expect((await t.read(true)).requested).toBe(false);
    expect((await t.handlers["api-test"]({ connectionId: "ac-1", path: "/x", vars: {} })).error).toMatch(/too many/);
    expect(t.fetch).toHaveBeenCalledTimes(1);
  });

  test("401 stops the timed reads until the connection changes or Refresh", async () => {
    const t = open();
    t.fetch.mockImplementation(async () => response(401, null));
    await t.read();
    jest.advanceTimersByTime(60 * 60 * 1000);
    expect((await t.read()).error).toMatch(/refused the sign-in/);
    expect(t.fetch).toHaveBeenCalledTimes(1);
    await t.read(true);
    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  test("after a server error the wait doubles, and success resets it", async () => {
    const t = open();
    t.fetch.mockImplementation(async () => response(503, null));
    await t.read();
    jest.advanceTimersByTime(30 * 60 * 1000);
    await t.read();
    jest.advanceTimersByTime(30 * 60 * 1000);
    expect((await t.read()).error).toMatch(/answered 503; trying again at/);
    jest.advanceTimersByTime(30 * 60 * 1000);
    t.fetch.mockImplementation(async () => response(200, { total: 1 }));
    expect((await t.read()).results.m1.value).toBe("1");
    expect(t.fetch).toHaveBeenCalledTimes(3);
  });

  const answerBy = (t, table) => t.fetch.mockImplementation(async (url) => {
    const status = table(url);
    return response(status, { total: 1 });
  });
  const calls = (t, part) => t.fetch.mock.calls.filter((c) => c[0].includes(part)).length;

  test("one connection's server error doesn't pause another on the same server", async () => {
    const t = setup({
      metricsApiConnections: [
        connection({ auth: { type: "none" }, intervalMinutes: 240, metrics: [metric("m1", "/bad")] }),
        connection({ id: "ac-2", auth: { type: "none" }, intervalMinutes: 15, metrics: [metric("m2", "/good")] }),
      ],
    });
    answerBy(t, (url) => (url.includes("/bad") ? 500 : 200));
    await t.read();
    const other = await t.handlers["api-read"]({ connectionId: "ac-2", vars: {} });
    expect(other.results.m2).toEqual({ value: "1" });
  });

  test("an address that works keeps being read while another one waits", async () => {
    const t = setup({
      metricsApiConnections: [connection({ auth: { type: "none" }, metrics: [metric("m1", "/bad"), metric("m2", "/good")] })],
    });
    answerBy(t, (url) => (url.includes("/bad") ? 500 : 200));
    for (let i = 0; i < 4; i++) {
      await t.read();
      jest.advanceTimersByTime(30 * 60 * 1000);
    }
    expect(calls(t, "/good")).toBe(4);
    expect(calls(t, "/bad")).toBe(3); // minutes 0 and 30, then 90
  });

  test("correcting a wrong address is read at once", async () => {
    const t = setup({ metricsApiConnections: [connection({ auth: { type: "none" }, metrics: [metric("m1", "/bad")] })] });
    answerBy(t, (url) => (url.includes("/bad") ? 500 : 200));
    await t.read();
    t.change({ metricsApiConnections: [connection({ auth: { type: "none" }, metrics: [metric("m1", "/good")] })] });
    expect((await t.read()).results.m1).toEqual({ value: "1" });
  });

  test("only an unreachable server, or a second time-out, stops the other addresses", async () => {
    const metrics = [metric("m1", "/a"), metric("m2", "/b"), metric("m3", "/c")];
    const pass = async (fail) => {
      const t = setup({ metricsApiConnections: [connection({ auth: { type: "none" }, metrics })] });
      t.fetch.mockImplementation(async (url) => {
        const err = fail(url);
        if (err) throw err;
        return response(200, { total: 1 });
      });
      const { results } = await t.read();
      return { calls: t.fetch.mock.calls.length, results };
    };
    const error = (props) => Object.assign(new Error("failed"), { name: "NetFetchError" }, props);

    const redirected = await pass((url) => (url.endsWith("/a") ? error() : null));
    expect(redirected.results.m2).toEqual({ value: "1" });
    expect((await pass(() => error({ code: "ERR_CONNECTION_REFUSED" }))).calls).toBe(1);
    expect((await pass(() => error({ name: "TimeoutError" }))).calls).toBe(2);
  });

  test("a metric with nothing filled in makes no call", async () => {
    const blank = Object.assign(metric("m1", ""), { pick: "" });
    const t = setup({ metricsApiConnections: [connection({ auth: { type: "none" }, metrics: [blank] })] });
    expect(await t.read(true)).toEqual({ requested: false, results: {} });
    expect(t.fetch).not.toHaveBeenCalled();
  });

  test("keeps the app's reason when the answer can't be read, and counts a time-out as a failure", async () => {
    const t = open();
    const failing = (name, message) => async () => Object.assign(response(200), {
      json: async () => { throw Object.assign(new Error(message), { name }); },
    });
    t.fetch.mockImplementation(failing("NetFetchError", "The answer was too large"));
    expect((await t.read()).results.m1.error).toBe("The answer was too large");
    t.fetch.mockImplementation(failing("TimeoutError", "The server didn't answer in time"));
    await t.read();
    expect((await t.read()).error).toMatch(/didn't answer in time; trying again/);
  });

  test("Test lists the values, at most once every 2 seconds", async () => {
    const t = open();
    const test = () => t.handlers["api-test"]({ connectionId: "ac-1", path: "/stats", vars: {} });
    expect((await test()).rows).toEqual([{ path: "total", kind: "number", text: "7" }]);
    expect((await test()).error).toMatch(/Wait a moment/);
  });
});
