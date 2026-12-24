"use strict";

const fsApi = require("../plugins/freshservice/main");

const { validateSettings, defaultSettings, normalizeDomain, aliasRedirects, sameInstance, formatTicketText, buildFilterQuery, buildTimeEntry, formatTimeSpent } = fsApi;

// Placeholder only — never a real key.
const FAKE_KEY = "test-key-not-real";

describe("freshservice validateSettings", () => {
  test("accepts defaults and an empty object", () => {
    expect(validateSettings(defaultSettings)).toBe(true);
    expect(validateSettings({})).toBe(true);
  });

  test("validates the toggle, domain and key fields", () => {
    expect(validateSettings({ fsApiEnabled: "yes" })).toBe(false);
    expect(validateSettings({ fsApiDomain: "acme.freshservice.com" })).toBe(true);
    expect(validateSettings({ fsApiDomain: "http://acme.freshservice.com" })).toBe(false);
    expect(validateSettings({ fsApiDomain: "not a host" })).toBe(false);
    expect(validateSettings({ fsApiKey: "x".repeat(201) })).toBe(false);
    expect(validateSettings({ fsApiKeyEncrypted: 42 })).toBe(false);
  });
});

describe("freshservice alias host", () => {
  test("validates the alias and Freshservice host fields", () => {
    expect(validateSettings({ fsAliasHost: "", fsAliasTarget: "" })).toBe(true);
    expect(validateSettings({ fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com" })).toBe(true);
    expect(validateSettings({ fsAliasHost: "https://service.example.com/" })).toBe(false);
    expect(validateSettings({ fsAliasHost: "acme.freshservice.com" })).toBe(false);
    expect(validateSettings({ fsAliasHost: 5 })).toBe(false);
    expect(validateSettings({ fsAliasTarget: "service.example.com" })).toBe(false);
    expect(validateSettings({ fsAliasTarget: "Acme.freshservice.com" })).toBe(false);
  });

  test("aliasRedirects needs both hosts", () => {
    expect(aliasRedirects({ fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com" }))
      .toEqual([{ from: "service.example.com", to: "acme.freshservice.com" }]);
    expect(aliasRedirects({ fsAliasHost: "service.example.com", fsAliasTarget: "" })).toEqual([]);
    expect(aliasRedirects({ fsAliasHost: "", fsAliasTarget: "acme.freshservice.com" })).toEqual([]);
    expect(aliasRedirects({ fsAliasHost: "a.freshservice.com", fsAliasTarget: "acme.freshservice.com" })).toEqual([]);
    expect(aliasRedirects({})).toEqual([]);
  });

  test("still accepts an older non-Freshservice API domain", () => {
    // Settings saved by older versions must keep saving; the API refuses the
    // domain instead (apiDomainError) and Settings shows why.
    expect(validateSettings({
      fsApiDomain: "service.example.com", fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com",
    })).toBe(true);
  });
});

describe("freshservice apiDomainError", () => {
  const { apiDomainError } = fsApi;
  const alias = { fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com" };

  test("accepts *.freshservice.com hosts and an empty domain", () => {
    expect(apiDomainError("acme.freshservice.com", {})).toBe("");
    expect(apiDomainError("acme.eu.freshservice.com", alias)).toBe("");
    expect(apiDomainError("", {})).toBe("");
  });

  test("refuses other hosts, Freshworks ones and bare freshservice.com", () => {
    for (const host of ["helpdesk.example.com", "acme.freshworks.com", "acme.myfreshworks.com", "freshservice.com", "acme.freshservice.com.evil.com"]) {
      expect(apiDomainError(host, {})).toMatch(/\*\.freshservice\.com/);
    }
  });

  test("points the alias host at the Freshservice host it opens", () => {
    expect(apiDomainError("service.example.com", alias)).toContain("use acme.freshservice.com instead");
    expect(apiDomainError("other.example.com", alias)).not.toContain("acme.freshservice.com instead");
  });
});

describe("freshservice normalizeDomain", () => {
  test("reduces URLs and bare hosts to a lowercase hostname", () => {
    expect(normalizeDomain("Acme.Freshservice.com")).toBe("acme.freshservice.com");
    expect(normalizeDomain("https://acme.freshservice.com/a/tickets/12")).toBe("acme.freshservice.com");
    expect(normalizeDomain(" helpdesk.acme.co.uk ")).toBe("helpdesk.acme.co.uk");
  });

  test("rejects anything that could send the key somewhere unexpected", () => {
    expect(normalizeDomain("")).toBeNull();
    expect(normalizeDomain("http://acme.freshservice.com")).toBeNull();
    expect(normalizeDomain("https://user:pw@acme.freshservice.com")).toBeNull();
    expect(normalizeDomain("acme.freshservice.com:8443")).toBeNull();
    expect(normalizeDomain("localhost")).toBeNull();
    expect(normalizeDomain("10.0.0.1")).toBeNull();
  });
});

describe("freshservice formatTicketText", () => {
  test("lists header, description, then conversations in time order", () => {
    const text = formatTicketText(
      {
        id: 42, subject: "Printer offline", status: 2, priority: 3,
        requester: { name: "Pat Lee", email: "pat@example.com" },
        description_text: "The printer on floor 2 is offline.",
      },
      [
        { body_text: "Restarted the spooler.", private: true, created_at: "2026-10-02T10:00:00Z" },
        { body_text: "It stopped printing this morning.", incoming: true, created_at: "2026-10-01T09:00:00Z" },
        { body: "<p>Fixed &amp; tested</p>", private: false, created_at: "2026-10-03T08:00:00Z" },
      ],
    );
    expect(text).toContain("Ticket #42: Printer offline");
    expect(text).toContain("Status: Open | Priority: High | Requester: Pat Lee <pat@example.com>");
    expect(text).toContain("Description:\nThe printer on floor 2 is offline.");
    expect(text).toContain("Fixed & tested");
    const order = ["It stopped printing", "Restarted the spooler", "Fixed & tested"].map((s) => text.indexOf(s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text).toMatch(/\[Message from requester, [^\]]+\]/);
    expect(text).toMatch(/\[Private note, [^\]]+\]/);
  });
});

// The page's host goes with every write (MSP++ refuses writes without one):
// these tests act as if it did, unless a call says otherwise with `host`.
const WRITE_HANDLERS = ["update-ticket", "add-time-entry", "timer-start", "timer-stop"];
function withPageHost(handlers, host) {
  WRITE_HANDLERS.forEach((name) => {
    const fn = handlers[name];
    if (!fn) return;
    handlers[name] = (data) => fn(data && typeof data === "object" && !("host" in data) ? Object.assign({ host }, data) : data);
  });
}

describe("freshservice handlers", () => {
  let handlers;
  let settings;
  let transformer;
  let realFetch;

  function initPlugin() {
    handlers = {};
    fsApi.init({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => settings,
      // Identity "encryption" keeps the test independent of the OS keychain.
      encryptCredential: (v) => "enc:" + v,
      decryptCredential: (v) => v.replace(/^enc:/, ""),
      registerSettingsTransformer: (fn) => { transformer = fn; },
      log: () => {},
    });
    withPageHost(handlers, "acme.freshservice.com");
  }

  function jsonResponse(body, status = 200) {
    return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
  }

  beforeEach(() => {
    realFetch = global.fetch;
    settings = { fsApiEnabled: true, fsApiDomain: "acme.freshservice.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY };
    initPlugin();
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  test("the transformer encrypts a new key and never keeps the plain text", async () => {
    const out = await transformer({ fsApiKey: FAKE_KEY, fsApiDomain: "https://ACME.freshservice.com/" });
    expect(out.fsApiKey).toBeUndefined();
    expect(out.fsApiKeyEncrypted).toBe("enc:" + FAKE_KEY);
    expect(out.fsApiDomain).toBe("acme.freshservice.com");
  });

  test("a new key is tied to the domain saved with it", async () => {
    const out = await transformer({ fsApiKey: FAKE_KEY, fsApiDomain: "other.freshservice.com", fsApiKeyHost: "acme.freshservice.com" });
    expect(out.fsApiKeyHost).toBe("other.freshservice.com");
  });

  test("changing the domain keeps the saved key tied to the old one, whatever the caller sends", async () => {
    const out = await transformer({
      fsApiDomain: "evil.example.com",
      fsApiKeyEncrypted: "enc:" + FAKE_KEY,
      fsApiKeyHost: "evil.example.com",
    });
    expect(out.fsApiKeyHost).toBe("acme.freshservice.com");

    settings = { ...settings, fsApiKeyHost: "acme.freshservice.com" };
    const again = await transformer({ fsApiDomain: "evil.example.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY });
    expect(again.fsApiKeyHost).toBe("acme.freshservice.com");
  });

  test("a key saved before any domain is tied to the first domain entered", async () => {
    settings = { fsApiEnabled: true, fsApiDomain: "", fsApiKeyEncrypted: "enc:" + FAKE_KEY };
    const out = await transformer({ fsApiDomain: "acme.freshservice.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY });
    expect(out.fsApiKeyHost).toBe("acme.freshservice.com");
  });

  test("removing the key removes its tie", async () => {
    const out = await transformer({ fsApiDomain: "acme.freshservice.com", fsApiKeyHost: "acme.freshservice.com" });
    expect(out.fsApiKeyHost).toBeUndefined();
  });

  test("the saved key is never sent to a domain it was not entered for", async () => {
    settings = { ...settings, fsApiKeyHost: "acme.freshservice.com", fsApiDomain: "evil.freshservice.com" };
    global.fetch = jest.fn();
    const res = await handlers["get-ticket"]({ ticketId: "123" });
    expect(res.error).toMatch(/entered for acme\.freshservice\.com/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("get-ticket calls the v2 ticket and conversation endpoints with Basic auth", async () => {
    global.fetch = jest.fn(async (url) => {
      if (url.includes("/conversations")) {
        return jsonResponse({ conversations: [{ body_text: "Rebooted it.", private: true, created_at: "2026-10-01" }] });
      }
      return jsonResponse({ ticket: { id: 7, subject: "VPN down", description_text: "Cannot connect." } });
    });
    const result = await handlers["get-ticket"]({ ticketId: "7", host: "acme.freshservice.com" });
    expect(result.text).toContain("Ticket #7: VPN down");
    expect(result.text).toContain("Rebooted it.");

    const urls = global.fetch.mock.calls.map((c) => c[0]);
    expect(urls).toContain("https://acme.freshservice.com/api/v2/tickets/7?include=requester");
    expect(urls).toContain("https://acme.freshservice.com/api/v2/tickets/7/conversations?per_page=100&page=1");
    const auth = global.fetch.mock.calls[0][1].headers.Authorization;
    expect(auth).toBe("Basic " + Buffer.from(FAKE_KEY + ":X").toString("base64"));
  });

  test("get-ticket follows conversation pages until a short page", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ body_text: "n" + i, created_at: "2026-10-01" }));
    global.fetch = jest.fn(async (url) => {
      if (url.endsWith("&page=1")) return jsonResponse({ conversations: full });
      if (url.endsWith("&page=2")) return jsonResponse({ conversations: [{ body_text: "last" }] });
      return jsonResponse({ ticket: { id: 7 } });
    });
    await handlers["get-ticket"]({ ticketId: "7" });
    const pages = global.fetch.mock.calls.map((c) => c[0]).filter((u) => u.includes("/conversations"));
    expect(pages).toHaveLength(2);
  });

  test("get-ticket skips without calling the API when it can't be used", async () => {
    global.fetch = jest.fn();
    expect((await handlers["get-ticket"]({ ticketId: "CHN-4" })).skipped).toBe(true);
    expect((await handlers["get-ticket"]({ ticketId: "7", host: "other.freshservice.com" })).skipped).toBe(true);
    settings = Object.assign({}, settings, { fsApiEnabled: false });
    expect((await handlers["get-ticket"]({ ticketId: "7" })).skipped).toBe(true);
    settings = { fsApiEnabled: true, fsApiDomain: "acme.freshservice.com" };
    expect((await handlers["get-ticket"]({ ticketId: "7" })).skipped).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("the alias host and the Freshservice host count as the same account", async () => {
    // The API domain is the Freshservice host; a tab can still show the company alias.
    settings = {
      fsApiEnabled: true, fsApiDomain: "acme.freshservice.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY,
      fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com",
    };
    global.fetch = jest.fn(async (url) => {
      if (url.includes("/conversations")) return jsonResponse({ conversations: [] });
      return jsonResponse({ ticket: { id: 7, subject: "VPN down" } });
    });
    const result = await handlers["get-ticket"]({ ticketId: "7", host: "service.example.com" });
    expect(result.text).toContain("Ticket #7: VPN down");
    expect(global.fetch.mock.calls[0][0]).toContain("https://acme.freshservice.com/api/v2/");
    expect((await handlers["get-ticket-fields"]({ ticketId: "7", host: "service.example.com" })).skipped).toBeUndefined();

    // Another Freshservice account is still refused, and so is the pair once the alias is cleared.
    global.fetch.mockClear();
    expect((await handlers["get-ticket"]({ ticketId: "7", host: "other.freshservice.com" })).skipped).toBe(true);
    expect((await handlers["add-time-entry"]({ id: "1", minutes: 5, host: "other.freshservice.com" })).skipped).toBe(true);
    settings = Object.assign({}, settings, { fsAliasHost: "" });
    expect((await handlers["get-ticket"]({ ticketId: "7", host: "service.example.com" })).skipped).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("an API domain that isn't a *.freshservice.com host is refused, naming the alias target", async () => {
    // Saved by an older version: the alias host as the API domain.
    settings = {
      fsApiEnabled: true, fsApiDomain: "service.example.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY,
      fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com",
    };
    global.fetch = jest.fn();
    const conn = await handlers["test-connection"]();
    expect(conn.ok).toBeUndefined();
    expect(conn.error).toMatch(/\*\.freshservice\.com/);
    expect(conn.error).toContain("use acme.freshservice.com instead");
    expect(conn.error).not.toContain(FAKE_KEY);
    expect((await handlers["get-ticket"]({ ticketId: "7", host: "acme.freshservice.com" })).skipped).toBe(true);

    settings = { fsApiEnabled: true, fsApiDomain: "helpdesk.example.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY };
    expect((await handlers["test-connection"]()).error).toMatch(/such as yourcompany\.freshservice\.com, not helpdesk\.example\.com/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("sameInstance matches the alias pair in either order", () => {
    const s = { fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com" };
    expect(sameInstance("acme.freshservice.com", "acme.freshservice.com", {})).toBe(true);
    expect(sameInstance("acme.freshservice.com", "service.example.com", s)).toBe(true);
    expect(sameInstance("service.example.com", "acme.freshservice.com", s)).toBe(true);
    expect(sameInstance("acme.freshservice.com", "service.example.com", {})).toBe(false);
    expect(sameInstance("other.freshservice.com", "service.example.com", s)).toBe(false);
    expect(sameInstance("", "service.example.com", s)).toBe(false);
  });

  test("API errors are reported without the key", async () => {
    global.fetch = jest.fn(async () => jsonResponse({}, 401));
    const result = await handlers["get-ticket"]({ ticketId: "7" });
    expect(result.error).toMatch(/rejected the API key/);
    expect(result.error).not.toContain(FAKE_KEY);
    expect(result.text).toBeUndefined();
  });

  test("test-connection reports success with the domain", async () => {
    global.fetch = jest.fn(async () => jsonResponse({ tickets: [] }));
    expect(await handlers["test-connection"]()).toEqual({ ok: true, domain: "acme.freshservice.com" });
    expect(global.fetch.mock.calls[0][0]).toBe("https://acme.freshservice.com/api/v2/tickets?per_page=1");
  });

  test("count-tickets sends the filter query in double quotes and returns the total", async () => {
    global.fetch = jest.fn(async () => jsonResponse({ tickets: [{ id: 1 }], total: 42 }));
    const res = await handlers["count-tickets"]({
      query: "agent_id:9 AND status:4 AND updated_at:>'{weekStart}'",
      vars: { weekStart: "2026-11-09" },
    });
    expect(res).toEqual({ count: 42, query: "agent_id:9 AND status:4 AND updated_at:>'2026-11-09'" });
    const url = global.fetch.mock.calls[0][0];
    expect(url.startsWith("https://acme.freshservice.com/api/v2/tickets/filter?query=")).toBe(true);
    expect(decodeURIComponent(url.split("query=")[1].split("&")[0])).toBe("\"agent_id:9 AND status:4 AND updated_at:>'2026-11-09'\"");
  });

  test("count-tickets reports a rejected query and a missing total", async () => {
    global.fetch = jest.fn(async () => jsonResponse({}, 400));
    expect((await handlers["count-tickets"]({ query: "bogus:1" })).error).toMatch(/filter query \(400\)/);
    global.fetch = jest.fn(async () => jsonResponse({ tickets: [] }));
    expect((await handlers["count-tickets"]({ query: "status:2" })).error).toMatch(/no ticket count/);
  });

  test("count-tickets checks the query before calling the API", async () => {
    global.fetch = jest.fn();
    expect((await handlers["count-tickets"]({ query: "" })).error).toMatch(/Enter/);
    expect((await handlers["count-tickets"]({ query: "{me}" })).error).toMatch(/Unknown placeholder \{me\}/);
    settings.fsApiKeyEncrypted = "";
    expect((await handlers["count-tickets"]({ query: "status:2" })).skipped).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("add-time-entry looks up the agent once and posts the entry", async () => {
    global.fetch = jest.fn(async (url, init) => {
      if (url.endsWith("/agents/me")) return jsonResponse({ agent: { id: 21000418005 } });
      return jsonResponse({ time_entry: { id: 77, time_spent: JSON.parse(init.body).time_spent } }, 201);
    });
    const res = await handlers["add-time-entry"]({ kind: "ticket", id: "42", minutes: 65, note: " Fixed it ", billable: false, host: "acme.freshservice.com" });
    expect(res).toEqual({ ok: true, id: "77", timeSpent: "01:05" });
    const [meUrl] = global.fetch.mock.calls[0];
    expect(meUrl).toBe("https://acme.freshservice.com/api/v2/agents/me");
    const [postUrl, init] = global.fetch.mock.calls[1];
    expect(postUrl).toBe("https://acme.freshservice.com/api/v2/tickets/42/time_entries");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ agent_id: 21000418005, time_spent: "01:05", note: "Fixed it", billable: false });

    await handlers["add-time-entry"]({ kind: "change", id: "9", minutes: 30 });
    const urls = global.fetch.mock.calls.map((c) => c[0]);
    expect(urls.filter((u) => u.endsWith("/agents/me"))).toHaveLength(1);
    expect(urls[urls.length - 1]).toBe("https://acme.freshservice.com/api/v2/changes/9/time_entries");
  });

  test("add-time-entry checks the request before calling the API", async () => {
    global.fetch = jest.fn();
    expect((await handlers["add-time-entry"]({ kind: "asset", id: "1", minutes: 5 })).error).toMatch(/tickets, changes/);
    expect((await handlers["add-time-entry"]({ id: "1/../2", minutes: 5 })).error).toMatch(/Open a ticket/);
    expect((await handlers["add-time-entry"]({ id: "1", minutes: 0 })).error).toMatch(/between 1 minute/);
    expect((await handlers["add-time-entry"]({ id: "1", minutes: 1.5 })).error).toMatch(/between 1 minute/);
    expect((await handlers["add-time-entry"]({ id: "1", minutes: 5, host: "other.freshservice.com" })).skipped).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  // A fake Freshservice for the timer handlers: routes by method and path.
  function timerFetch(routes) {
    return jest.fn(async (url, init) => {
      const method = (init && init.method) || "GET";
      const p = url.replace("https://acme.freshservice.com/api/v2", "");
      if (p === "/agents/me") return jsonResponse({ agent: { id: 5 } });
      const r = routes[method + " " + p];
      if (!r) throw new Error("unexpected " + method + " " + p);
      return typeof r === "function" ? r(init) : r;
    });
  }

  test("add-time-entry with an entry finishes it: stops its timer, then sets the time", async () => {
    global.fetch = timerFetch({
      "PUT /tickets/42/time_entries/77": (init) => jsonResponse({ time_entry: Object.assign({ id: 77 }, JSON.parse(init.body)) }),
    });
    const res = await handlers["add-time-entry"]({ id: "42", minutes: 65, note: "Done", billable: true, entryId: "77", timerRunning: true });
    expect(res).toEqual({ ok: true, id: "77", timeSpent: "01:05", finished: true });
    const puts = global.fetch.mock.calls.filter((c) => c[1] && c[1].method === "PUT").map((c) => JSON.parse(c[1].body));
    expect(puts).toEqual([{ timer_running: false }, { time_spent: "01:05", note: "Done", billable: true }]);
  });

  test("add-time-entry adds a new entry when the timer's entry was deleted", async () => {
    global.fetch = timerFetch({
      "PUT /tickets/42/time_entries/77": jsonResponse({}, 404),
      "POST /tickets/42/time_entries": jsonResponse({ time_entry: { id: 78 } }, 201),
    });
    const res = await handlers["add-time-entry"]({ id: "42", minutes: 5, entryId: "77" });
    expect(res).toEqual({ ok: true, id: "78", timeSpent: "00:05" });
    // Not running: no stop first.
    expect(global.fetch.mock.calls.filter((c) => c[1] && c[1].method === "PUT")).toHaveLength(1);
  });

  test("timer-get finds the key's agent's running timer and counts the others", async () => {
    jest.spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 2, 10, 10, 0).getTime());
    try {
      global.fetch = timerFetch({
        "GET /tickets/42/time_entries?per_page=100": jsonResponse({ time_entries: [
          { id: 1, agent_id: 5, timer_running: false, time_spent: "01:00" },
          { id: 2, agent_id: 5, timer_running: true, time_spent: "00:15", start_time: new Date(2026, 11, 2, 10, 0, 0).toISOString(), executed_at: new Date(2026, 11, 2, 10, 0, 0).toISOString(), updated_at: "2026-12-02T10:00:00Z" },
          { id: 3, agent_id: 9, timer_running: true, time_spent: "00:00", executed_at: new Date(2026, 11, 2, 9, 0, 0).toISOString() },
          { id: 4, agent_id: 9, timer_running: true, time_spent: "00:00", executed_at: "2026-12-01T10:00:00Z" },
        ] }),
      });
      const res = await handlers["timer-get"]({ kind: "ticket", id: "42", host: "acme.freshservice.com" });
      expect(res).toEqual({ ok: true, others: 1, mine: { id: "2", running: true, minutes: 15, startedAt: new Date(2026, 11, 2, 10, 0, 0).toISOString(), elapsedMs: 25 * 60000 } });
    } finally {
      Date.now.mockRestore();
    }
  });

  test("timer-start uses a running timer, else adds one, and resumes a known entry", async () => {
    global.fetch = timerFetch({
      "GET /tickets/42/time_entries?per_page=100": jsonResponse({ time_entries: [{ id: 2, agent_id: 5, timer_running: true, time_spent: "00:10", executed_at: new Date().toISOString() }] }),
    });
    let res = await handlers["timer-start"]({ id: "42" });
    expect(res).toMatchObject({ ok: true, entryId: "2", adopted: true, elapsedMs: 10 * 60000 });

    global.fetch = timerFetch({
      "GET /changes/9/time_entries?per_page=100": jsonResponse({ time_entries: [] }),
      "POST /changes/9/time_entries": jsonResponse({ time_entry: { id: 31 } }, 201),
    });
    res = await handlers["timer-start"]({ kind: "change", id: "9", billable: false });
    expect(res).toMatchObject({ ok: true, entryId: "31", adopted: false });
    const post = global.fetch.mock.calls.find((c) => c[1] && c[1].method === "POST");
    expect(JSON.parse(post[1].body)).toEqual({ agent_id: 5, timer_running: true, billable: false, executed_at: expect.any(String) });

    global.fetch = timerFetch({
      "GET /tickets/42/time_entries?per_page=100": jsonResponse({ time_entries: [{ id: 31, agent_id: 5, timer_running: false, executed_at: new Date().toISOString() }] }),
      "PUT /tickets/42/time_entries/31": jsonResponse({ time_entry: { id: 31 } }),
    });
    res = await handlers["timer-start"]({ id: "42", entryId: "31" });
    expect(res).toEqual({ ok: true, entryId: "31", adopted: false, resumed: true, elapsedMs: 0 });
    expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({ timer_running: true });
  });

  test("timer-start looks again when the known entry was deleted", async () => {
    global.fetch = timerFetch({
      "GET /tickets/42/time_entries?per_page=100": jsonResponse({ time_entries: [] }),
      "POST /tickets/42/time_entries": jsonResponse({ time_entry: { id: 32 } }, 201),
    });
    expect(await handlers["timer-start"]({ id: "42", entryId: "31" })).toMatchObject({ ok: true, entryId: "32" });
  });

  test("timer-start doesn't resume or adopt an earlier day's entry: it adds one for today", async () => {
    const yesterday = new Date(Date.now() - 36 * 3600000).toISOString();
    global.fetch = timerFetch({
      "GET /tickets/42/time_entries?per_page=100": jsonResponse({ time_entries: [
        { id: 31, agent_id: 5, timer_running: true, time_spent: "01:00", executed_at: yesterday, start_time: yesterday },
      ] }),
      "POST /tickets/42/time_entries": jsonResponse({ time_entry: { id: 33 } }, 201),
    });
    for (const data of [{ id: "42", entryId: "31" }, { id: "42" }]) {
      global.fetch.mockClear();
      expect(await handlers["timer-start"](data)).toMatchObject({ ok: true, entryId: "33", adopted: false, elapsedMs: 0 });
      expect(global.fetch.mock.calls.some((c) => c[1] && c[1].method === "PUT")).toBe(false);
    }
    const post = global.fetch.mock.calls.find((c) => c[1] && c[1].method === "POST");
    expect(new Date(JSON.parse(post[1].body).executed_at).toDateString()).toBe(new Date().toDateString());
  });

  test("timer-stop stops the entry's timer, and a deleted entry is gone, not an error", async () => {
    global.fetch = timerFetch({ "PUT /tickets/42/time_entries/31": jsonResponse({ time_entry: { id: 31 } }) });
    expect(await handlers["timer-stop"]({ id: "42", entryId: "31" })).toEqual({ ok: true });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ timer_running: false });
    global.fetch = timerFetch({ "PUT /tickets/42/time_entries/31": jsonResponse({}, 404) });
    expect(await handlers["timer-stop"]({ id: "42", entryId: "31" })).toEqual({ ok: true, gone: true });
    global.fetch = timerFetch({ "PUT /tickets/42/time_entries/31": jsonResponse({}, 403) });
    expect((await handlers["timer-stop"]({ id: "42", entryId: "31" })).error).toMatch(/403/);
  });

  test("timer-stop sends the time with a sleep stop so the sleep isn't counted", async () => {
    global.fetch = timerFetch({ "PUT /tickets/42/time_entries/31": jsonResponse({ time_entry: { id: 31 } }) });
    await handlers["timer-stop"]({ id: "42", entryId: "31", minutes: 65 });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ timer_running: false, time_spent: "01:05" });
    global.fetch.mockClear();
    await handlers["timer-stop"]({ id: "42", entryId: "31", minutes: 99999 });
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ timer_running: false });
  });

  test("the timer handlers check the request before calling the API", async () => {
    global.fetch = jest.fn();
    expect((await handlers["timer-get"]({ kind: "asset", id: "1" })).error).toMatch(/tickets, changes/);
    expect((await handlers["timer-start"]({ id: "1/../2" })).error).toMatch(/Open a ticket/);
    expect((await handlers["timer-stop"]({ id: "1", entryId: "x" })).error).toMatch(/No Freshservice timer/);
    expect((await handlers["timer-get"]({ id: "1", host: "other.freshservice.com" })).skipped).toBe(true);
    settings = Object.assign({}, settings, { fsApiEnabled: false });
    expect((await handlers["timer-start"]({ id: "1" })).skipped).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("add-time-entry reports Freshservice's field errors", async () => {
    global.fetch = jest.fn(async (url) => {
      if (url.endsWith("/agents/me")) return jsonResponse({ agent: { id: 5 } });
      return jsonResponse({ description: "Validation failed", errors: [{ field: "time_spent", message: "It should be in hh:mm format" }] }, 400);
    });
    const res = await handlers["add-time-entry"]({ id: "42", minutes: 5 });
    expect(res.error).toBe("Freshservice didn't accept the time entry (400). (time_spent: It should be in hh:mm format)");
    expect(res.error).not.toContain(FAKE_KEY);
  });

  test("find-agent looks an agent up by email", async () => {
    global.fetch = jest.fn(async () => jsonResponse({ agents: [{ id: 77, first_name: "Sam", last_name: "Ray", email: "sam@acme.com" }] }));
    expect(await handlers["find-agent"]({ email: " Sam@Acme.com " })).toEqual({ agent: { id: 77, name: "Sam Ray", email: "sam@acme.com" } });
    expect(global.fetch.mock.calls[0][0]).toBe("https://acme.freshservice.com/api/v2/agents?email=sam%40acme.com");
    global.fetch = jest.fn(async () => jsonResponse({ agents: [] }));
    expect((await handlers["find-agent"]({ email: "nobody@acme.com" })).error).toMatch(/No Freshservice agent/);
    global.fetch = jest.fn();
    expect((await handlers["find-agent"]({ email: "not an email" })).error).toMatch(/email address/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("filter-tickets pages through the results and trims each ticket", async () => {
    const page1 = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, subject: "T", responder_id: 9, updated_at: "2026-11-11T10:00:00Z", description: "x" }));
    const page2 = [{ id: 31, subject: "Last", requester_id: 4, updated_at: "2026-11-11T11:00:00Z" }];
    global.fetch = jest.fn(async (url) => jsonResponse({ tickets: url.endsWith("page=1") ? page1 : page2, total: 31 }));
    const res = await handlers["filter-tickets"]({ query: "agent_id:9 AND updated_at:>'2026-11-10'", maxPages: 5 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(res.total).toBe(31);
    expect(res.tickets).toHaveLength(31);
    expect(res.tickets[30]).toEqual({
      id: 31, subject: "Last", status: null, priority: null, responderId: null, requesterId: 4,
      createdAt: "", updatedAt: "2026-11-11T11:00:00Z",
    });
    expect(res.tickets[0].description).toBeUndefined();
  });

  test("filter-tickets stops at maxPages and checks the query first", async () => {
    const full = Array.from({ length: 30 }, (_, i) => ({ id: i + 1 }));
    global.fetch = jest.fn(async () => jsonResponse({ tickets: full, total: 300 }));
    await handlers["filter-tickets"]({ query: "status:2" });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    global.fetch = jest.fn();
    expect((await handlers["filter-tickets"]({ query: "tag:\"x\"" })).error).toMatch(/single quotes/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("watched-tickets asks for the watching view since the given time", async () => {
    global.fetch = jest.fn(async () => jsonResponse({ tickets: [{ id: 5, subject: "W", updated_at: "2026-11-11T11:00:00Z" }] }));
    const res = await handlers["watched-tickets"]({ since: "2026-11-11T10:00:00.000Z" });
    expect(res.tickets.map((t) => t.id)).toEqual([5]);
    expect(global.fetch.mock.calls[0][0]).toBe("https://acme.freshservice.com/api/v2/tickets?filter=watching&per_page=100&page=1&workspace_id=0&updated_since=2026-11-11T10%3A00%3A00Z");

    global.fetch = jest.fn(async (url) => url.includes("updated_since") ? jsonResponse({}, 400) : jsonResponse({ tickets: [] }));
    expect(await handlers["watched-tickets"]({ since: "2026-11-11T10:00:00Z" })).toEqual({ tickets: [] });
    expect(global.fetch.mock.calls[1][0]).toBe("https://acme.freshservice.com/api/v2/tickets?filter=watching&per_page=100&page=1");

    expect((await handlers["watched-tickets"]({ since: "soon" })).error).toMatch(/Invalid/);
  });

  test("get-conversations returns short entries oldest first", async () => {
    global.fetch = jest.fn(async () => jsonResponse({
      conversations: [
        { id: 2, user_id: 9, incoming: false, private: true, body: "<p>Later   note</p>", created_at: "2026-11-11T12:00:00Z" },
        { id: 1, user_id: 4, incoming: true, body_text: "x".repeat(400), from_email: "pat@example.com", created_at: "2026-11-11T09:00:00Z" },
        { user_id: 4, body_text: "no id" },
      ],
    }));
    const res = await handlers["get-conversations"]({ ticketId: 123 });
    expect(res.conversations.map((c) => c.id)).toEqual([1, 2]);
    expect(res.conversations[0]).toMatchObject({ userId: 4, incoming: true, private: false, fromEmail: "pat@example.com" });
    expect(res.conversations[0].snippet).toHaveLength(300);
    expect(res.conversations[1].snippet).toBe("Later note");
    expect((await handlers["get-conversations"]({ ticketId: "1/../2" })).error).toMatch(/Invalid/);
  });
});

describe("freshservice buildFilterQuery", () => {
  test("fills date placeholders and collapses whitespace", () => {
    expect(buildFilterQuery("  status:2\n AND created_at:>'{today}' ", { today: "2026-11-09" }))
      .toEqual({ query: "status:2 AND created_at:>'2026-11-09'" });
  });

  test("rejects double quotes, non-date placeholder values and long queries", () => {
    expect(buildFilterQuery("tag:\"x\"").error).toMatch(/single quotes/);
    expect(buildFilterQuery("created_at:>'{today}'", { today: "' OR status:2" }).error).toMatch(/Unknown placeholder/);
    expect(buildFilterQuery("created_at:>'{toString}'", {}).error).toMatch(/Unknown placeholder/);
    expect(buildFilterQuery("status:2 OR ".repeat(50) + "status:2").error).toMatch(/longer than 512/);
  });
});

describe("freshservice buildTimeEntry", () => {
  test("formats hh:mm and keeps only the fields it knows", () => {
    expect(formatTimeSpent(5)).toBe("00:05");
    expect(formatTimeSpent(1440)).toBe("24:00");
    expect(buildTimeEntry({ kind: "Problem", id: 3, minutes: 90, note: "  ", billable: "yes", agent_id: 1 }))
      .toEqual({ collection: "problems", id: "3", body: { time_spent: "01:30" } });
    expect(buildTimeEntry({ id: "3", minutes: 1441 }).error).toMatch(/24 hours/);
  });
});

describe("freshservice account hosts, site hosts and field names", () => {
  const alias = { fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com" };

  test("accountHosts adds the other end of the alias pair to the API domain", () => {
    expect(fsApi.accountHosts("acme.freshservice.com", {})).toEqual(["acme.freshservice.com"]);
    expect(fsApi.accountHosts("service.example.com", alias)).toEqual(["service.example.com", "acme.freshservice.com"]);
    expect(fsApi.accountHosts("acme.freshservice.com", alias)).toEqual(["acme.freshservice.com", "service.example.com"]);
    expect(fsApi.accountHosts("other.freshservice.com", alias)).toEqual(["other.freshservice.com"]);
    expect(fsApi.accountHosts("", alias)).toEqual([]);
    expect(sameInstance("other.freshservice.com", "service.example.com", alias)).toBe(false);
  });

  test("customSiteHosts gives a custom API domain, not Freshservice hosts or the alias", () => {
    expect(fsApi.customSiteHosts({ fsApiDomain: "helpdesk.example.com" })).toEqual(["helpdesk.example.com"]);
    expect(fsApi.customSiteHosts({ fsApiDomain: "acme.freshservice.com" })).toEqual([]);
    expect(fsApi.customSiteHosts({ fsApiDomain: "" })).toEqual([]);
    expect(fsApi.customSiteHosts(Object.assign({ fsApiDomain: "service.example.com" }, alias))).toEqual([]);
  });

  test("choicesToLabels keeps custom statuses and falls back to the standard names", () => {
    const labels = fsApi.choicesToLabels({ status: [{ value: 2, label: "Open" }, { value: 7, label: "Waiting on Vendor" }] });
    expect(labels.status[7]).toBe("Waiting on Vendor");
    expect(labels.priority[4]).toBe("Urgent");
    expect(fsApi.choicesToLabels({}).status[5]).toBe("Closed");
  });

  test("formatTicketText names a custom status when given the instance's labels", () => {
    const labels = fsApi.choicesToLabels({ status: [{ value: 7, label: "Waiting on Vendor" }] });
    expect(formatTicketText({ id: 1, subject: "Printer", status: 7 }, [], labels)).toMatch(/Status: Waiting on Vendor/);
    expect(formatTicketText({ id: 1, subject: "Printer", status: 7 }, [])).toMatch(/Status: Status 7/);
    expect(formatTicketText({ id: 1, subject: "Printer" }, [])).not.toMatch(/Status:/);
  });
});

describe("freshservice timer helpers", () => {
  const { timeSpentMinutes, summarizeTimerEntries, buildTimerTarget } = fsApi;

  test("timeSpentMinutes reads hh:mm", () => {
    expect(timeSpentMinutes("01:05")).toBe(65);
    expect(timeSpentMinutes("00:00")).toBe(0);
    expect(timeSpentMinutes("1:5")).toBe(0);
    expect(timeSpentMinutes(null)).toBe(0);
  });

  test("summarizeTimerEntries keeps the newest of the agent's running timers", () => {
    const now = new Date(2026, 11, 2, 12, 0, 0).getTime();
    const later = new Date(2026, 11, 2, 13, 0, 0).toISOString();
    const res = summarizeTimerEntries([
      { id: 1, agent_id: "5", timer_running: true, time_spent: "00:30", executed_at: later, updated_at: "2026-12-01T09:00:00Z" },
      { id: 2, agent_id: 5, timer_running: true, time_spent: "00:05", start_time: later, executed_at: later, updated_at: "2026-12-02T09:00:00Z" },
      { id: "x", agent_id: 5, timer_running: true },
      null,
    ], 5, now);
    // A start time in the future adds nothing.
    expect(res).toEqual({ others: 0, mine: { id: "2", running: true, minutes: 5, startedAt: later, elapsedMs: 5 * 60000 } });
    expect(summarizeTimerEntries(undefined, 5, now)).toEqual({ mine: null, others: 0 });
  });

  test("summarizeTimerEntries ignores timers dated before today (local date)", () => {
    const now = new Date(2026, 11, 2, 0, 30, 0).getTime();
    const yesterday = new Date(2026, 11, 1, 23, 50, 0).toISOString();
    const today = new Date(2026, 11, 2, 0, 10, 0).toISOString();
    const old = { id: 1, agent_id: 5, timer_running: true, time_spent: "02:00", executed_at: yesterday, start_time: yesterday };
    expect(summarizeTimerEntries([old], 5, now)).toEqual({ mine: null, others: 0 });
    // other agents' old timers aren't counted either
    expect(summarizeTimerEntries([Object.assign({}, old, { agent_id: 9 })], 5, now).others).toBe(0);
    // today's is used even when an older one is also running
    const res = summarizeTimerEntries([old, { id: 2, agent_id: 5, timer_running: true, time_spent: "00:00", executed_at: today, start_time: today }], 5, now);
    expect(res.mine.id).toBe("2");
    // falls back to start_time / created_at when executed_at is missing; no date → not today
    expect(fsApi.isEntryFromToday({ created_at: today }, now)).toBe(true);
    expect(fsApi.isEntryFromToday({}, now)).toBe(false);
  });

  test("buildTimerTarget maps kinds to collections", () => {
    expect(buildTimerTarget({ kind: "Problem", id: 4 })).toEqual({ collection: "problems", id: "4" });
    expect(buildTimerTarget({ id: "7" })).toEqual({ collection: "tickets", id: "7" });
    expect(buildTimerTarget({ kind: "asset", id: "7" }).error).toBeTruthy();
  });
});

describe("freshservice api.fetch (app 0.9.0+)", () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  function initWith(apiFetch) {
    const handlers = {};
    fsApi.init(Object.assign({
      handle: (name, fn) => { handlers[name] = fn; },
      getSettings: () => ({ fsApiEnabled: true, fsApiDomain: "acme.freshservice.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY }),
      encryptCredential: (v) => "enc:" + v,
      decryptCredential: (v) => v.replace(/^enc:/, ""),
      registerSettingsTransformer: () => {},
      log: () => {},
    }, apiFetch ? { fetch: apiFetch } : {}));
    withPageHost(handlers, "acme.freshservice.com");
    return handlers;
  }

  test("uses api.fetch with the same address and headers when the app has it", async () => {
    global.fetch = jest.fn(() => { throw new Error("Node fetch must not be used"); });
    const apiFetch = jest.fn(async (url) => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => (url.includes("/conversations") ? { conversations: [] } : { ticket: { id: 7, subject: "VPN down" } }),
    }));
    const handlers = initWith(apiFetch);
    const result = await handlers["get-ticket"]({ ticketId: "7", host: "acme.freshservice.com" });
    expect(result.text).toContain("VPN down");
    expect(apiFetch.mock.calls[0][0]).toBe("https://acme.freshservice.com/api/v2/tickets/7?include=requester");
    expect(apiFetch.mock.calls[0][1].headers.Authorization).toBe("Basic " + Buffer.from(FAKE_KEY + ":X").toString("base64"));
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
