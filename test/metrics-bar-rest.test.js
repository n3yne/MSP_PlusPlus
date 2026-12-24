"use strict";

const rest = require("../plugins/metrics-bar/rest");

const metric = (over) => Object.assign({
  id: "am-1", label: "Calls", path: "/stats", pick: "data.total", mode: "value", sumField: "",
  decimals: 0, prefix: "", suffix: "", clickUrl: "", weeklyTarget: "", resetsWeekly: false,
}, over);
const connection = (over) => Object.assign({
  id: "ac-1", name: "Phone", baseUrl: "https://api.example.com/v1", auth: { type: "bearer" },
  intervalMinutes: 30, metrics: [metric()],
}, over);

describe("metrics bar REST: reading values", () => {
  const data = {
    data: { total: 12.6, "odd name": "x", on: false, rows: [{ name: "Ann", n: 2 }, { name: "Sean", n: "3.5" }] },
  };

  test("follows dots, indexes, quoted names and [field=value]", () => {
    expect(rest.readPath(data, "data.total")).toBe(12.6);
    expect(rest.readPath(data, "data.rows[1].n")).toBe("3.5");
    expect(rest.readPath(data, "data[\"odd name\"]")).toBe("x");
    expect(rest.readPath(data, "data.rows[name=Sean].n")).toBe("3.5");
    expect(rest.readPath(data, "data.rows[name=\"Ann\"].n")).toBe(2);
    expect(rest.readPath(data, "")).toBe(data);
  });

  test("finds nothing for a missing path or anything not in the answer itself", () => {
    for (const path of ["data.nope", "__proto__", "data.constructor", "data.rows.map", "data.rows[name=Zed]", "data.["]) {
      expect(rest.readPath(data, path)).toBeUndefined();
    }
  });

  test("shows a value, a count or a sum", () => {
    expect(rest.metricValue(data, metric())).toEqual({ value: "13" });
    expect(rest.metricValue(data, metric({ decimals: 1, prefix: "$" }))).toEqual({ value: "$12.6" });
    expect(rest.metricValue(data, metric({ pick: "data.on" }))).toEqual({ value: "No" });
    expect(rest.metricValue(data, metric({ pick: "data.rows", mode: "count" }), true)).toEqual({ value: "2+" });
    expect(rest.metricValue(data, metric({ pick: "data.rows", mode: "sum", sumField: "n", decimals: 1 })))
      .toEqual({ value: "5.5" });
  });

  test("a missing value, a group or a list is an error, not 0", () => {
    expect(rest.metricValue(data, metric({ pick: "data.nope" })).error).toMatch(/wasn't in the answer/);
    expect(rest.metricValue(data, metric({ pick: "data.rows" })).error).toMatch(/group or a list/);
    expect(rest.metricValue(data, metric({ pick: "data", mode: "count" })).error).toMatch(/isn't a list/);
    expect(rest.metricValue(data, metric({ pick: "data.rows", mode: "sum", sumField: "name" })).error).toMatch(/no number/);
  });

  test("lists the values with paths that read them back", () => {
    const { rows, truncated } = rest.listValues(data);
    expect(truncated).toBe(false);
    for (const row of rows) expect(rest.readPath(data, row.path)).toBeDefined();
    expect(rows).toContainEqual({ path: "data.rows", kind: "list", text: "2 items" });
    const many = rest.listValues(Object.fromEntries(Array.from({ length: 400 }, (_, i) => ["k" + i, i])));
    expect(many.rows).toHaveLength(rest.MAX_TEST_ROWS);
    expect(many.truncated).toBe(true);
  });
});

describe("metrics bar REST: requests", () => {
  test("joins the address and fills in the dates", () => {
    expect(rest.buildUrl("https://api.example.com/v1/", "stats?from={weekStart}", { weekStart: "2026-12-21" }))
      .toEqual({ url: "https://api.example.com/v1/stats?from=2026-12-21" });
    expect(rest.buildUrl("https://api.example.com/v1?org=1", "?a=2", {}))
      .toEqual({ url: "https://api.example.com/v1?org=1&a=2" });
    expect(rest.buildUrl("https://x.example/v1?tenant=5", "/stats", {}))
      .toEqual({ url: "https://x.example/v1/stats?tenant=5" });
    expect(rest.buildUrl("https://x.example/v1?tenant=5", "stats?a=1", {}))
      .toEqual({ url: "https://x.example/v1/stats?a=1&tenant=5" });
    expect(rest.buildUrl("https://api.example.com", "/x?d={today}", { today: "soon" }).error).toBeDefined();
  });

  test("a path can't leave the server", () => {
    for (const path of ["//evil.com/x", "\\\\evil.com", "@evil.com", "https://evil.com"]) {
      const built = rest.buildUrl("https://api.example.com", path, {});
      expect(new URL(built.url).origin).toBe("https://api.example.com");
    }
  });

  test("adds each sign-in type", () => {
    const url = "https://api.example.com/x";
    expect(rest.signRequest(url, { type: "none" }, "").headers).toEqual({ Accept: "application/json" });
    expect(rest.signRequest(url, { type: "bearer" }, "k").headers.Authorization).toBe("Bearer k");
    expect(rest.signRequest(url, { type: "header" }, "k").headers["X-API-Key"]).toBe("k");
    expect(rest.signRequest(url, { type: "basic", username: "me" }, "pw").headers.Authorization)
      .toBe("Basic " + Buffer.from("me:pw").toString("base64"));
    expect(rest.signRequest(url + "?a=1", { type: "query", name: "apikey" }, "a b").url).toBe(url + "?a=1&apikey=a%20b");
  });

  test("reads Retry-After as seconds or a date", () => {
    const now = Date.parse("2026-12-24T10:00:00Z");
    expect(rest.retryAfterMs("120", now)).toBe(120000);
    expect(rest.retryAfterMs("Thu, 24 Dec 2026 10:05:00 GMT", now)).toBe(300000);
    expect(rest.retryAfterMs(null, now)).toBe(15 * 60 * 1000);
    expect(rest.retryAfterMs("999999999", now)).toBe(24 * 60 * 60 * 1000);
  });

  test("spots a next page", () => {
    expect(rest.hasNextPage("<https://x/?page=2>; rel=\"next\"")).toBe(true);
    expect(rest.hasNextPage("<https://x/?page=1>; rel=\"prev\"")).toBe(false);
    expect(rest.hasNextPage(null)).toBe(false);
  });
});

describe("metrics bar REST: checking settings", () => {
  const error = (over) => rest.connectionError(connection(over));

  test("accepts a new, empty connection and a full one", () => {
    expect(error()).toBeNull();
    expect(error({ name: "", baseUrl: "", auth: { type: "none" }, metrics: [] })).toBeNull();
  });

  test("keys go over https only, and never sit in an address", () => {
    expect(error({ baseUrl: "http://api.example.com" })).toMatch(/https/);
    expect(error({ baseUrl: "http://intranet", auth: { type: "none" } })).toBeNull();
    expect(error({ baseUrl: "https://me:pw@api.example.com" })).toMatch(/password/);
    expect(error({ baseUrl: "https://api.example.com?api_key=abc" })).toMatch(/looks like a key/);
    expect(error({ metrics: [metric({ path: "/x?Token=abc" })] })).toMatch(/looks like a key/);
    for (const name of ["api-key", "x-api-key", "subscription-key", "auth_token", "apiToken", "client_secret"]) {
      expect(rest.keyParameter("/x?" + name + "=abc")).toBe(name);
    }
    expect(rest.keyParameter("/x?code=" + "a".repeat(40))).toBe("code");
    expect(rest.keyParameter("/x?code=US")).toBeNull();
  });

  test("keeps a sign-in type from a newer version, so going back doesn't reset the list", () => {
    const newer = connection({ auth: { type: "something-newer", clientId: "abc", tokenUrl: "https://x" } });
    expect(rest.connectionsError([newer])).toBeNull();
    expect(rest.needsNewerVersion(newer)).toBe(true);
    expect(rest.needsNewerVersion(connection())).toBe(false);
    expect(error({ auth: { type: "x".repeat(21) } })).not.toBeNull();
  });

  test("enforces the limits", () => {
    expect(error({ intervalMinutes: 5 })).not.toBeNull();
    expect(error({ metrics: Array.from({ length: 11 }, (_, i) => metric({ id: "m" + i })) })).not.toBeNull();
    expect(error({ metrics: [metric({ suffix: "k2" })] })).not.toBeNull();
    expect(error({ auth: { type: "header", name: "Cookie" } })).not.toBeNull();
    expect(rest.connectionsError(Array.from({ length: 6 }, (_, i) => connection({ id: "a" + i, metrics: [] })))).not.toBeNull();
    expect(rest.connectionsError([connection(), connection()])).toMatch(/same id/);
  });
});
