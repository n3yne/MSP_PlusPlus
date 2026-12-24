"use strict";

// What each plugin adds to Export Settings (its transfer.js), and that it only
// registers on an app that applies it at the next start.

const fs = require("fs");
const os = require("os");
const path = require("path");

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

const plugin = (id, file) => require(`../plugins/${id}/${file || "transfer"}`);

describe("registration", () => {
  const ids = ["time-tracker", "follow-ups", "recent-tickets", "ai-assistant", "tree-tabs", "ticket-notifications"];

  // Runs the plugin's init and returns what it registered.
  function register(id, transferAtStart) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-transfer-"));
    let registered = null;
    const api = {
      transferAtStart,
      registerTransferData: (o) => { registered = o; },
      getDataPath: () => dir,
      getSettings: () => ({}),
      handle: () => {},
      onMessage: () => {},
      log: () => {},
    };
    plugin(id, "main").init(api);
    return registered;
  }

  test.each(ids)("%s registers only when the app applies it at start", (id) => {
    expect(register(id, undefined)).toBeNull();
    const o = register(id, true);
    expect(o.applyAtStart).toBe(true);
    expect(o.onByDefault).toBe(id !== "ai-assistant");
  });

  test.each(ids)("%s: an empty PC exports, imports its own export and refuses junk", async (id) => {
    const o = register(id, true);
    const data = await o.exportData();
    expect(data.version).toBe(1);
    expect(await o.importData(JSON.parse(JSON.stringify(data)))).toEqual(expect.any(String));
    await expect((async () => o.importData(null))()).rejects.toThrow();
    await expect((async () => o.importData({ version: 2 }))()).rejects.toThrow(/newer/);
  });
});

describe("Time Tracker", () => {
  const { exportData, merge } = plugin("time-tracker");
  const { sanitizeStore } = plugin("time-tracker", "main");
  const timer = (over) => Object.assign({ id: "t1", siteId: "fs", key: "SR-1", accumulatedMs: 60000, createdAt: ago(DAY) }, over);
  const empty = () => sanitizeStore(null);

  test("a running, synced timer travels paused and keeps its time entry", () => {
    const store = sanitizeStore({ timers: [timer({ runningSince: NOW - 30000, remoteEntryId: "55", remoteRunning: true })] });
    const [t] = exportData(store, NOW).timers;
    expect(t).toMatchObject({ accumulatedMs: 90000, runningSince: null, remoteRunning: false, remoteEntryId: "55" });
  });

  test("an edited file can't leave a timer running on the site", () => {
    const { store } = merge(empty(), { version: 1, timers: [timer({ remoteEntryId: "55", remoteRunning: true })], log: [] }, sanitizeStore, NOW);
    expect(store.timers[0]).toMatchObject({ remoteRunning: false, runningSince: null });
  });

  test("a running timer here isn't counted on to the time of the import", () => {
    const here = sanitizeStore({ timers: [timer({ runningSince: NOW - DAY })], savedAt: NOW - DAY / 2 });
    expect(merge(here, { version: 1, timers: [], log: [] }, sanitizeStore, NOW).store.savedAt).toBe(NOW - DAY / 2);
  });

  test("this PC's timer wins, and importing twice adds nothing", () => {
    const here = sanitizeStore({ timers: [timer({ id: "mine", accumulatedMs: 1000 })] });
    const file = {
      version: 1,
      timers: [timer({}), timer({ id: "t2", key: "SR-2" })],
      log: [{ id: "l1", key: "SR-1", at: new Date(Date.now() - DAY).toISOString(), minutes: 15 }],
    };
    const first = merge(here, file, sanitizeStore, NOW);
    expect(first.store.timers.map((t) => [t.id, t.accumulatedMs])).toEqual([["mine", 1000], ["t2", 60000]]);
    expect(first.message).toBe("Timers and time log: added 1 timer and 1 time log entry. 1 timer kept as already on this PC.");
    const second = merge(first.store, file, sanitizeStore, NOW);
    expect(second.store.timers).toHaveLength(2);
    expect(second.store.log).toHaveLength(1);
  });
});

describe("Follow-up Reminders", () => {
  const { merge } = plugin("follow-ups");
  const { sanitizeStore } = plugin("follow-ups", "main");
  const reminder = (id, key, dueAt) => ({ id, siteId: "fs", key, url: "https://x.freshservice.com/" + key, dueAt });

  test("overdue reminders arrive as fired, later ones don't", () => {
    const { store } = merge(sanitizeStore(null), {
      version: 1, reminders: [reminder("a", "1", ago(DAY)), reminder("b", "2", ago(-DAY))],
    }, sanitizeStore, NOW);
    expect(store.reminders.map((r) => r.firedAt)).toEqual([new Date(NOW).toISOString(), null]);
  });

  test("a ticket with a reminder here keeps it", () => {
    const here = sanitizeStore({ reminders: [reminder("mine", "1", ago(-DAY))] });
    const out = merge(here, { version: 1, reminders: [reminder("a", "1", ago(DAY))] }, sanitizeStore, NOW);
    expect(out.store).toEqual(here);
    expect(out.message).toBe("Follow-up reminders: nothing new to add.");
  });
});

describe("Recent Tickets", () => {
  const { merge } = plugin("recent-tickets");
  const { sanitizeStore } = plugin("recent-tickets", "main");
  const entry = (key, viewedAt, over) => Object.assign({ siteId: "fs", key, url: "https://x/" + key, viewedAt, views: 1 }, over);

  test("merges views and pins, and drops the oldest unpinned over the limit", () => {
    const here = sanitizeStore({ entries: [entry("1", ago(3 * DAY), { views: 5 })] });
    const file = { version: 1, entries: [entry("1", ago(DAY), { pinned: true, views: 2 }), entry("2", ago(9 * DAY), { pinned: true }),
      entry("3", ago(2 * DAY)), entry("4", ago(8 * DAY))] };
    const { store } = merge(here, file, sanitizeStore, 3);
    expect(store.entries.map((e) => e.key)).toEqual(["1", "3", "2"]);
    expect(store.entries[0]).toMatchObject({ pinned: true, views: 5, viewedAt: ago(DAY) });
    expect(merge(store, file, sanitizeStore, 3).store).toEqual(store);
  });
});

describe("AI Assistant", () => {
  const { merge } = plugin("ai-assistant");
  const lib = plugin("ai-assistant", "renderer");
  const chat = (n, over) => Object.assign({
    id: "aa-" + n, title: "c" + n, createdAt: ago(40 * DAY), updatedAt: ago(40 * DAY), messages: [{ role: "user", text: "hi" }],
  }, over);
  const empty = () => lib.sanitizeStore(null);

  test("open chats past the tabs go to History, and old closed ones are dated now", () => {
    const chats = [];
    for (let n = 0; n < 8; n++) chats.push(chat(n));
    const here = lib.sanitizeStore({ chats: [chat("mine")] });
    chats.push(chat("old", { closedAt: ago(40 * DAY) }));
    const { store } = merge(here, { version: 1, chats }, lib, 7, NOW);
    expect(store.chats.filter((c) => !c.closedAt)).toHaveLength(lib.MAX_OPEN_CHATS);
    expect(lib.pruneStore(store, 7, NOW).chats).toHaveLength(10);
    expect(merge(store, { version: 1, chats }, lib, 7, NOW).store).toEqual(store);
  });

  test("with closed chats not kept, they're left out and said so", () => {
    const out = merge(empty(), { version: 1, chats: [chat("x", { closedAt: ago(DAY) })] }, lib, 0, NOW);
    expect(out.store.chats).toHaveLength(0);
    expect(out.message).toMatch(/Keep closed chats/);
  });
});

describe("Tree Style Tabs", () => {
  const { merge } = plugin("tree-tabs");
  const main = plugin("tree-tabs", "main");
  const tab = (depth, url) => ({ kind: "tab", depth, name: "", url, index: 0 });
  const group = { kind: "group", depth: 0, name: "Work" };
  const run = (here, entries) => merge(here, { version: 1, entries }, main._isValidState, main._cleanState);

  test("the imported tree is used only when this PC's is flat", () => {
    const flat = main._cleanState({ version: 1, entries: [tab(0, "https://a/")] });
    expect(run(flat, [group, tab(1, "https://b/")]).state.entries).toHaveLength(2);
    expect(run(null, [group]).state.entries).toHaveLength(1);
    const arranged = main._cleanState({ version: 1, entries: [group] });
    expect(run(arranged, [group, tab(1, "https://b/")]).state).toBeNull();
    expect(run(flat, [tab(0, "https://b/")]).state).toBeNull();
    expect(() => run(null, [{ kind: "nope" }])).toThrow();
  });
});

describe("Ticket Notifications", () => {
  const { merge } = plugin("ticket-notifications");
  const { cleanState } = plugin("ticket-notifications", "main");
  const run = (here, state) => merge(here, { version: 1, state }, cleanState, NOW);

  test("joins the seen replies of the same agent, never checking from the future", () => {
    const out = run({ agentId: 1, lastCheck: NOW - DAY, seen: [1, 2] }, { agentId: 1, lastCheck: NOW + DAY, seen: [2, 3] });
    expect(out.state).toEqual({ agentId: 1, lastCheck: NOW, seen: [1, 2, 3] });
    expect(run(out.state, { agentId: 1, lastCheck: NOW, seen: [3] }).state).toBeNull();
  });

  test("another agent's are left alone", () => {
    expect(run({ agentId: 1, lastCheck: NOW, seen: [] }, { agentId: 2, lastCheck: NOW, seen: [5] }).state).toBeNull();
  });
});
