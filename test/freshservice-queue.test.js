"use strict";

const fs = require("fs");
const path = require("path");
const fsApi = require("../plugins/freshservice/main");

// Placeholder only — never a real key.
const FAKE_KEY = "test-key-not-real";
const MIN = 60 * 1000;
const at = (minutes) => new Date(Date.now() + minutes * MIN).toISOString();

describe("freshservice my-queue-tickets", () => {
  let handlers;
  let realFetch;
  let settings;
  const jsonResponse = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body });

  // The account's open tickets, and which urgency each has.
  let tickets;
  let urgent;
  let calls;
  let fail;

  beforeEach(() => {
    realFetch = global.fetch;
    settings = { fsApiEnabled: true, fsApiDomain: "acme.freshservice.com", fsApiKeyEncrypted: "enc:" + FAKE_KEY };
    handlers = {};
    fsApi.init({
      handle: (name, fn) => { handlers[name] = fn; },
      on: () => {},
      getSettings: () => settings,
      encryptCredential: (v) => "enc:" + v,
      decryptCredential: (v) => v.replace(/^enc:/, ""),
      registerSettingsTransformer: () => {},
      log: () => {},
    });
    tickets = [1, 2, 3].map((id) => ({ id, subject: "T" + id, status: 2, priority: 2, updated_at: at(-5), created_at: at(-50), due_by: at(600) }));
    urgent = { 1: 3, 2: 2, 3: 1 };
    calls = [];
    fail = () => null;
    global.fetch = jest.fn(async (url, init) => {
      const u = decodeURIComponent(url);
      if (u.includes("/agents/me")) return jsonResponse({ agent: { id: 9 } });
      if (u.includes("/ticket_form_fields")) return jsonResponse({});
      if (u.includes("/tickets/filter")) {
        calls.push(u.slice(u.indexOf("query=") + 6));
        const failed = fail(u);
        if (failed) return failed;
        const level = /urgency:(\d)/.exec(u);
        const list = level ? tickets.filter((t) => urgent[t.id] === Number(level[1])) : tickets;
        const page = Number(/page=(\d+)/.exec(u)[1]);
        return jsonResponse({ tickets: list.slice((page - 1) * 30, page * 30), total: list.length });
      }
      const one = /\/tickets\/(\d+)\?include=stats$/.exec(u);
      if (one) {
        calls.push("stats " + one[1]);
        return jsonResponse({ ticket: Object.assign({}, tickets[one[1] - 1], { stats: { first_responded_at: at(-1) } }) });
      }
      if (init && init.method === "PUT") return jsonResponse({ ticket: tickets[0] });
      return jsonResponse({}, 404);
    });
  });
  afterEach(() => { global.fetch = realFetch; });

  const queue = (data) => handlers["my-queue-tickets"](data || {});
  const urgencies = (res) => res.tickets.map((t) => t.urgencyLevel);
  const OPEN = "(status:2 OR status:3 OR status:>6)";

  test("three reads for one page: the list, then urgency 3 and 2", async () => {
    const res = await queue();
    expect(calls).toEqual([
      "\"agent_id:9 AND " + OPEN + "\"&page=1",
      "\"agent_id:9 AND urgency:3 AND " + OPEN + "\"&page=1",
      "\"agent_id:9 AND urgency:2 AND " + OPEN + "\"&page=1",
    ]);
    expect(urgencies(res)).toEqual([3, 2, 1]);
    expect(res).toMatchObject({ account: "acme.freshservice.com", complete: true, warnings: [] });
    expect(res.tickets[0]).toMatchObject({ id: 1, status: "Open", onHold: false, priorityLevel: 2, urgencyLabel: "High", snippet: "" });
  });

  test("pages through more than 30", async () => {
    tickets = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, status: 2, due_by: at(600) }));
    urgent = {};
    const res = await queue();
    expect(calls).toHaveLength(4);
    expect(res.tickets).toHaveLength(40);
    expect(urgencies(res).every((u) => u === 1)).toBe(true);
  });

  test("urgency in the list itself needs no more reads", async () => {
    tickets.forEach((t) => { t.urgency = 3; t.description_text = "  Printer\n\n on   fire " + "x".repeat(400); });
    const res = await queue();
    expect(calls).toHaveLength(1);
    expect(urgencies(res)).toEqual([3, 3, 3]);
    expect(res.tickets[0].snippet.startsWith("Printer on fire xxx")).toBe(true);
    expect(res.tickets[0].snippet).toHaveLength(300);
  });

  test("a failed urgency read leaves the unknown ones unknown, and says so", async () => {
    fail = (u) => (u.includes("urgency:2") ? jsonResponse({}, 500) : null);
    const res = await queue();
    expect(urgencies(res)).toEqual([3, null, null]);
    expect(res.warnings).toEqual(["Urgency couldn't be read, so tickets are ranked by priority."]);
  });

  test("a cut short urgency read does the same", async () => {
    tickets = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, status: 2 }));
    urgent = Object.fromEntries(tickets.map((t) => [t.id, 3]));
    const res = await queue();
    expect(res.complete).toBe(false);
    expect(res.tickets).toHaveLength(150);
    expect(res.warnings).toContain("Urgency couldn't be read, so tickets are ranked by priority.");
    expect(res.warnings).toContain("Showing the first 150 of your 200 open tickets.");
  });

  test("a refused status is retried with the urgency clause and the accepted list", async () => {
    fail = (u) => (u.includes("status:>") ? jsonResponse({ errors: [{ field: "status", message: "It should be one of these values: '2,3,4,5'" }] }, 400) : null);
    const res = await queue();
    expect(res.error).toBeUndefined();
    expect(calls).toHaveLength(4);
    expect(calls[2]).toBe("\"agent_id:9 AND urgency:3 AND (status:2 OR status:3)\"&page=1");
  });

  test("first responses are read for tickets due within the hour or escalated, 10 at most", async () => {
    tickets = Array.from({ length: 14 }, (_, i) => ({ id: i + 1, status: 2, fr_due_by: at(20 + i), updated_at: at(-5) }));
    tickets[12].fr_due_by = at(500);
    tickets[13].fr_due_by = at(-500);
    tickets[13].fr_escalated = true;
    const res = await queue();
    const stats = calls.filter((c) => c.startsWith("stats"));
    expect(stats).toHaveLength(10);
    expect(stats[0]).toBe("stats 14");
    expect(stats).not.toContain("stats 13");
    expect(res.tickets[0].responded).toBe(true);
  });

  test("uses a list read moments ago unless forced, and reads again after an update", async () => {
    const lists = () => calls.filter((c) => c.startsWith("\"agent_id:9 AND (")).length;
    await handlers["my-sla-tickets"]({});
    await queue();
    expect(lists()).toBe(1);
    await queue({ force: true });
    expect(lists()).toBe(2);
    const done = await handlers["update-ticket"]({ ticketId: "1", host: "acme.freshservice.com", changes: { status: 3 } });
    expect(done.ok).toBe(true);
    await queue();
    expect(lists()).toBe(3);
  });

  test("my-sla-tickets always reads fresh, and its tickets aren't changed by the queue", async () => {
    await queue();
    const res = await handlers["my-sla-tickets"]({});
    expect(calls.filter((c) => c.startsWith("\"agent_id:9 AND ("))).toHaveLength(2);
    expect(Object.keys(res.tickets[0])).not.toContain("urgencyLevel");
  });

  test("urgencies read moments ago aren't read again", async () => {
    await queue();
    await queue();
    expect(calls).toHaveLength(3);
    await queue({ force: true });
    expect(calls).toHaveLength(6);
  });

  test("a list that shifted between pages isn't called complete", async () => {
    tickets = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, status: 2 }));
    urgent = {};
    fail = (u) => (u.includes("page=2") ? jsonResponse({ tickets: tickets.slice(30), total: 39 }) : null);
    expect((await queue()).complete).toBe(false);
  });

  test("passes on a missing API key", async () => {
    settings.fsApiKeyEncrypted = "";
    expect((await queue()).skipped).toBe(true);
  });

  test("the adapter part links tickets and passes force", async () => {
    let adapter = null;
    const sent = [];
    global.window = {
      pluginAPI: {
        sites: { register: (a) => { adapter = a; return a; }, list: () => [] },
        getSettings: () => ({ fsApiDomain: "acme.freshservice.com" }),
        events: { on: () => {} },
        browser: { getTabs: () => [] },
        invoke: async (id, action, data) => {
          sent.push([action, data]);
          return { tickets: [{ id: 7 }], domain: "acme.freshservice.com", account: "acme.freshservice.com", complete: true, warnings: [] };
        },
      },
    };
    try { new Function(fs.readFileSync(path.join(__dirname, "../plugins/freshservice/renderer.js"), "utf-8"))(); } finally { delete global.window; }
    const out = await adapter.ticketQueue.listMine({ force: true });
    expect(sent[0]).toEqual(["my-queue-tickets", { force: true }]);
    expect(out).toMatchObject({ account: "acme.freshservice.com", complete: true });
    expect(out.tickets[0]).toMatchObject({ id: "7", label: "#7", url: "https://acme.freshservice.com/a/tickets/7" });
    expect(adapter.ticketQueue.refForUrl("https://acme.freshservice.com/a/tickets/42")).toMatchObject({ id: "42" });
  });
});
