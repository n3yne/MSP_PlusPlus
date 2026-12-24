"use strict";

// The Metrics Bar's OAuth client sign-in: tokens, the client secret and the
// NinjaOne choice.

const plugin = require("../plugins/metrics-bar/main");
const rest = require("../plugins/metrics-bar/rest");

// Placeholders only — never real credentials.
const SECRET = "test-secret-not-real";
const HOST = "https://app.ninjarmm.com";

const metric = (id, path, over) => Object.assign({
  id, label: id, path, pick: "", mode: "count", sumField: "",
  decimals: 0, prefix: "", suffix: "", clickUrl: "", weeklyTarget: "", resetsWeekly: false,
}, over);
const auth = (over) => Object.assign({
  type: "oauth", preset: "ninjaone", region: "app", tokenUrl: HOST + "/ws/oauth/token",
  clientId: "test-client", scope: "monitoring",
}, over);
const connection = (over) => Object.assign({
  id: "ac-1", name: "NinjaOne", baseUrl: HOST + "/v2", auth: auth(), intervalMinutes: 30,
  metrics: [metric("m1", "/alerts"), metric("m2", "/devices?pageSize=2")],
}, over);

const response = (status, body, headers = {}) =>
  ({ status, ok: status >= 200 && status < 300, headers: { get: (n) => headers[n] || null }, json: async () => body });

async function setup(over, saveSecret = true) {
  let settings = { metricsApiConnections: [connection(over)] };
  const handlers = {};
  let transform;
  let issued = 0;
  const server = {
    token: async () => response(200, { access_token: "token-" + (++issued), expires_in: 3600 }),
    api: async () => response(200, [1, 2]),
  };
  const fetch = jest.fn(async (url, init) => (init.method === "POST" ? server.token(url, init) : server.api(url, init)));
  plugin.init({
    getSettings: () => settings,
    registerSettingsTransformer: (fn) => { transform = fn; },
    handle: (name, fn) => { handlers[name] = fn; },
    encryptCredential: async (s) => "enc:" + s,
    decryptCredential: async (s) => s.slice(4),
    fetch,
  });
  // The saved secret is for the addresses in over.
  if (saveSecret) {
    settings = await transform(Object.assign({}, settings, { metricsApiKey: JSON.stringify({ "ac-1": SECRET }) }));
  }
  const posts = () => fetch.mock.calls.filter((c) => c[1].method === "POST");
  const gets = () => fetch.mock.calls.filter((c) => c[1].method === "GET");
  return {
    fetch, server, posts, gets,
    transform: (next) => transform(next),
    settings: () => settings,
    change: (patch) => { settings.metricsApiConnections = [connection(patch)]; },
    read: (manual) => handlers["api-read"]({ connectionId: "ac-1", vars: {}, manual }),
    test: (path) => handlers["api-test"]({ connectionId: "ac-1", path, vars: {} }),
  };
}

beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 11, 24, 9, 0) }));
afterEach(() => jest.useRealTimers());

test("one token serves every read until shortly before it expires", async () => {
  const t = await setup();
  const result = await t.read();
  expect(result.results).toEqual({ m1: { value: "2" }, m2: { value: "2+" } });
  expect(t.posts()).toHaveLength(1);
  const [url, init] = t.posts()[0];
  expect(url).toBe(HOST + "/ws/oauth/token");
  expect(init.redirect).toBe("error");
  expect(Object.fromEntries(new URLSearchParams(init.body))).toEqual({
    grant_type: "client_credentials", client_id: "test-client", client_secret: SECRET, scope: "monitoring",
  });
  for (const [, get] of t.gets()) expect(get.headers.Authorization).toBe("Bearer token-1");
  expect(t.gets()[0][1].maxBytes).toBe(5 * 1024 * 1024);

  jest.advanceTimersByTime(58 * 60 * 1000);
  await t.read();
  expect(t.posts()).toHaveLength(1);
  jest.advanceTimersByTime(2 * 60 * 1000);
  await t.read(true);
  expect(t.posts()).toHaveLength(2);
});

test("reads at the same time share one token request", async () => {
  const t = await setup();
  await Promise.all([t.read(), t.test("/alerts")]);
  expect(t.posts()).toHaveLength(1);
});

test("a refused token is replaced once, then the timed reads stop", async () => {
  const t = await setup();
  let first = true;
  t.server.api = async () => { const status = first ? 401 : 200; first = false; return response(status, [1]); };
  expect((await t.read()).results.m1).toEqual({ value: "1" });
  expect(t.posts()).toHaveLength(2);

  t.server.api = async () => response(401, null);
  jest.advanceTimersByTime(2 * 60 * 1000);
  expect((await t.read()).results.m1.error).toMatch(/401/);
  const calls = t.fetch.mock.calls.length;
  jest.advanceTimersByTime(60 * 60 * 1000);
  expect((await t.read()).error).toMatch(/401.*Refresh/);
  expect(t.fetch).toHaveBeenCalledTimes(calls);
});

test.each([
  [{ error: "invalid_client" }, /invalid_client.*Client credentials/],
  [{ error: "client app does not exist" }, /Check that the Region/],
  [{ error: SECRET }, /refused \(400\)/],
])("a bad sign-in stops the timed reads and shows only the error code: %j", async (body, message) => {
  const t = await setup();
  t.server.token = async () => response(400, Object.assign({ error_description: "private detail" }, body));
  const result = await t.read();
  expect(result.results.m1.error).toMatch(message);
  expect(result.results.m2.error).toMatch(message);
  expect(JSON.stringify(result)).not.toMatch(/private detail|test-secret/);
  jest.advanceTimersByTime(60 * 60 * 1000);
  expect((await t.read()).error).toMatch(message);
  expect(t.fetch).toHaveBeenCalledTimes(1);
});

test("NinjaOne's 404 for an unknown client app points at the region and ID", async () => {
  const t = await setup();
  t.server.token = async () => response(404, null);
  expect((await t.read()).results.m1.error).toMatch(/client app \(404\).*Region.*Client ID/);
  jest.advanceTimersByTime(60 * 60 * 1000);
  expect((await t.read()).error).toMatch(/Refresh/);
  expect(t.fetch).toHaveBeenCalledTimes(1);
});

test("a token server that fails or is busy is left alone", async () => {
  const t = await setup();
  t.server.token = async () => response(503, null);
  await t.read();
  jest.advanceTimersByTime(10 * 60 * 1000);
  expect((await t.read()).error).toMatch(/answered 503; trying again/);
  expect(t.fetch).toHaveBeenCalledTimes(1);
  t.server.token = async () => response(429, null, { "retry-after": "600" });
  expect((await t.read(true)).results.m1.error).toMatch(/too many requests/);
  expect((await t.read(true)).error).toMatch(/too many requests/);
  expect(t.fetch).toHaveBeenCalledTimes(2);
  expect(t.gets()).toHaveLength(0);
});

test("a 403 from NinjaOne names the missing scope", async () => {
  const t = await setup();
  t.server.api = async () => response(403, null);
  expect((await t.read()).results.m1.error).toMatch(/may be missing the Monitoring scope/);
  expect(t.posts()).toHaveLength(1);
});

test("after a 403, Refresh asks for a new token, which may have new scopes", async () => {
  const t = await setup();
  t.server.api = async (url, init) => response(init.headers.Authorization === "Bearer token-1" ? 403 : 200, [1]);
  await t.read();
  jest.advanceTimersByTime(5 * 60 * 1000);
  expect((await t.read(true)).results.m1).toEqual({ value: "1" });
  expect(t.posts()).toHaveLength(2);
});

test("a replacement token that gets a 403 is dropped too", async () => {
  const t = await setup();
  const status = { "Bearer token-1": 401, "Bearer token-2": 403 };
  t.server.api = async (url, init) => response(status[init.headers.Authorization] || 200, [1]);
  await t.read();
  jest.advanceTimersByTime(5 * 60 * 1000);
  expect((await t.read(true)).results.m1).toEqual({ value: "1" });
  expect(t.posts()).toHaveLength(3);
});

test("removing the last key forgets its token", async () => {
  const t = await setup();
  await t.read();
  // The app takes the key and the Remove flag out before the plugin sees them.
  await t.transform({ metricsApiConnections: t.settings().metricsApiConnections });
  await t.read(true);
  jest.advanceTimersByTime(2 * 60 * 1000);
  await t.read(true);
  expect(t.posts()).toHaveLength(2);
});

test("a very short-lived token still serves one read", async () => {
  const t = await setup();
  t.server.token = async () => response(200, { access_token: "short", expires_in: 30 });
  await t.read();
  expect(t.posts()).toHaveLength(1);
});

test("a read that sends nothing because the token server is busy isn't counted as asked", async () => {
  const other = "https://login.example/token";
  const t = await setup({ auth: auth({ preset: "other", tokenUrl: other }) });
  t.server.token = async () => response(429, null, { "retry-after": "600" });
  expect((await t.read()).requested).toBe(true);
  expect((await t.read(true)).requested).toBe(false);
  expect(t.fetch).toHaveBeenCalledTimes(1);
});

test("the token is never returned, even in a network error", async () => {
  const t = await setup();
  t.server.api = async (url, init) => { throw new Error("failed with " + init.headers.Authorization); };
  expect(JSON.stringify(await t.read())).not.toContain("token-1");
});

test("the secret is tied to both servers and to this kind of sign-in", async () => {
  const t = await setup();
  expect(t.settings().metricsApiKeyHosts["ac-1"]).toMatchObject({ origin: HOST, tokenOrigin: HOST });
  for (const patch of [
    { auth: auth({ tokenUrl: "https://evil.example/token" }) },
    { baseUrl: "https://evil.example/v2" },
    { auth: { type: "bearer" } },
  ]) {
    t.change(patch);
    expect((await t.read(true)).error).toMatch(/again in Settings/);
  }
  expect(t.fetch).not.toHaveBeenCalled();
});

test("a new client ID asks for a new token", async () => {
  const t = await setup();
  await t.read();
  t.change({ auth: auth({ clientId: "another" }) });
  jest.advanceTimersByTime(2 * 60 * 1000);
  await t.read();
  expect(t.posts()).toHaveLength(2);
});

test("nothing is sent while a field or the secret is missing", async () => {
  const none = await setup(undefined, false);
  expect((await none.read()).error).toBe("Enter the client secret in Settings");
  none.change({ auth: auth({ clientId: "" }) });
  expect((await none.read()).error).toMatch(/client ID/);
  expect(none.fetch).not.toHaveBeenCalled();
});

test("checks the token address, and knows NinjaOne's regions", () => {
  const error = (over) => rest.connectionError(connection({ auth: auth(over) }));
  expect(error({})).toBeNull();
  expect(error({ tokenUrl: "" })).toBeNull();
  for (const tokenUrl of ["http://a.example/t", "https://u:p@a.example/t", "https://a.example/t?x=1", "https://a.example/t#x"]) {
    expect(error({ tokenUrl })).not.toBeNull();
  }
  expect(error({ scope: "s".repeat(301) })).not.toBeNull();
  expect(rest.ninjaOne("eu")).toEqual({
    baseUrl: "https://eu.ninjarmm.com/v2", tokenUrl: "https://eu.ninjarmm.com/ws/oauth/token", scope: "monitoring",
  });
});
