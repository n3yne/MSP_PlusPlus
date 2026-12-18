"use strict";

// The Time Tracker's "Sync timers with Freshservice timers", run through the
// real renderer with a stand-in plugin API and site adapter (test/page-dom.js
// gives it a document). The site's timer calls are recorded, not sent.

const fs = require("fs");
const path = require("path");
const { makePage, el, Event } = require("./page-dom");

const SOURCE = fs.readFileSync(path.join(__dirname, "../plugins/time-tracker/renderer.js"), "utf-8");

function record(id) {
  return { ticket: "INC-" + id, id: id, kind: "ticket", label: "#" + id };
}

function webviewFor(id) {
  return {
    rec: record(id),
    executeJavaScript: async function () { return this.rec; },
    getURL: () => "https://acme.freshservice.com/a/tickets/" + id,
    getTitle: () => "Ticket " + id,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

// opts: { settings, store, timer: { get, start, stop }, log }
function load(opts) {
  const o = opts || {};
  const page = makePage();
  const listeners = {};
  const saves = [];
  const sent = [];
  const flashes = [];
  const calls = [];
  const stops = [];
  const settings = Object.assign({
    timeTrackerRoundTo: 1, timeTrackerOneAtATime: true, timeTrackerAutoStart: false, timeTrackerBillable: true,
    timeTrackerSiteTimers: true, timeTrackerPickUpSiteTimers: true,
  }, o.settings);
  const timer = {
    name: "Freshservice",
    get: jest.fn(async (ctx) => { calls.push(["get", ctx.record.id]); return o.timer && o.timer.get ? o.timer.get(ctx) : { ok: true, mine: null, others: 0 }; }),
    start: jest.fn(async (ctx) => { calls.push(["start", ctx.record.id, ctx.entryId]); return o.timer && o.timer.start ? o.timer.start(ctx) : { ok: true, entryId: ctx.entryId || "900" + ctx.record.id, adopted: false, resumed: !!ctx.entryId, elapsedMs: 0 }; }),
    stop: jest.fn(async (ctx) => { calls.push(["stop", ctx.record.id, ctx.entryId]); stops.push(ctx.minutes); return o.timer && o.timer.stop ? o.timer.stop(ctx) : { ok: true }; }),
  };
  const logFn = jest.fn(async (ctx) => (o.log ? o.log(ctx) : { ok: true, message: "Logged." }));
  const site = { id: "freshservice", name: "Freshservice", shortName: "FS", recordScript: "x", timeEntry: { label: "Log in Freshservice", billable: true, log: logFn, timer } };
  const tabs = [{ id: 1, webview: webviewFor("42") }, { id: 2, webview: webviewFor("43") }];
  let active = tabs[0];
  const panelEl = el("div");
  page.body.appendChild(panelEl);
  const windowListeners = {};
  const api = {
    getSettings: () => settings,
    power: o.power ? { supported: true } : undefined,
    events: { on: (name, fn) => { listeners[name] = fn; } },
    invoke: async (plugin, action, data) => {
      if (action === "load") return o.store || { timers: [], log: [], savedAt: 0 };
      if (action === "save") { saves.push(JSON.parse(JSON.stringify(data))); return { ok: true }; }
      return {};
    },
    send: (plugin, action, data) => { sent.push([action, data]); },
    sites: {
      get: (id) => (id === "freshservice" ? site : null),
      forWebview: () => site,
      forUrl: () => site,
      onRegistered: () => {},
    },
    browser: {
      getActiveTab: () => active,
      getTabs: () => tabs,
      newTab: () => {},
    },
    ui: {
      addSidePanelTab: () => ({ element: panelEl, onShow: () => {}, isActive: () => true, activate: () => {} }),
      notify: (n) => flashes.push(n),
      confirm: async () => true,
    },
  };
  let focused = !!o.focused;
  page.document.hasFocus = () => focused;
  const window = { pluginAPI: api, addEventListener: (name, fn) => { windowListeners[name] = fn; } };
  new Function("window", "document", "navigator", "module", SOURCE)(window, page.document, { clipboard: { writeText: async () => {} } }, undefined);
  return {
    setFocus: (v) => { focused = v; },
    api, page, panel: panelEl, timer, stops, logFn, calls, saves, sent, listeners, windowListeners,
    activate: (i) => { active = tabs[i]; listeners["tab:activated"](); },
    lastSave: () => saves[saves.length - 1],
    button: (label) => panelEl.querySelectorAll("button").find((b) => b.textContent.trim() === label),
  };
}

// A saved timer for ticket 42, paused, with some time on it.
function timerRow(extra) {
  return Object.assign({
    id: "t1", key: "INC-42", siteId: "freshservice", siteName: "Freshservice", recordId: "42", kind: "ticket", label: "#42",
    title: "Ticket 42", url: "https://acme.freshservice.com/a/tickets/42", accumulatedMs: 0, runningSince: null,
    createdAt: "2026-11-01T10:00:00.000Z", note: "", billable: true, loggedAt: null, loggedMinutes: 0, remoteEntryId: "", remoteRunning: false,
  }, extra);
}

async function settle(ms) {
  await jest.advanceTimersByTimeAsync(ms == null ? 1000 : ms);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-12-02T10:00:00Z"));
});
afterEach(() => { jest.useRealTimers(); });

describe("time-tracker site timer sync", () => {
  test("Start starts the site timer, Pause stops it, and the entry is remembered", async () => {
    const t = load();
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls).toContainEqual(["start", "42", undefined]);
    let saved = t.lastSave().timers[0];
    expect(saved).toMatchObject({ key: "INC-42", remoteEntryId: "90042", remoteRunning: true });
    expect(t.panel.textContent).toContain("Freshservice timer running");

    t.button("Pause").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls).toContainEqual(["stop", "42", "90042"]);
    saved = t.lastSave().timers[0];
    expect(saved).toMatchObject({ remoteEntryId: "90042", remoteRunning: false });

    // Resuming starts the same entry again.
    t.button("Resume").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls[t.calls.length - 1]).toEqual(["start", "42", "90042"]);
  });

  test("with sync off nothing reaches the site", async () => {
    const t = load({ settings: { timeTrackerSiteTimers: false } });
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle();
    t.button("Pause").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls).toEqual([]);
  });

  test("starting another ticket's timer stops the first one's site timer", async () => {
    const t = load();
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle();
    t.activate(1);
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls).toEqual(expect.arrayContaining([["start", "42", undefined], ["stop", "42", "90042"], ["start", "43", undefined]]));
    const byKey = Object.fromEntries(t.lastSave().timers.map((x) => [x.key, x]));
    expect(byKey["INC-42"].remoteRunning).toBe(false);
    expect(byKey["INC-43"].remoteRunning).toBe(true);
  });

  test("a site timer that doesn't start leaves the timer running here and says why", async () => {
    const t = load({ timer: { start: () => ({ error: "Freshservice API rate limit reached (429)." }) } });
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle();
    const saved = t.lastSave().timers[0];
    expect(saved.runningSince).toBeGreaterThan(0);
    expect(saved.remoteRunning).toBe(false);
    expect(t.panel.textContent).toContain("didn't start: Freshservice API rate limit reached (429).");
  });

  test("opening a ticket picks up a site timer already running, at the site's time", async () => {
    const t = load({ timer: { get: () => ({ ok: true, mine: { id: "555", running: true, elapsedMs: 20 * 60000 }, others: 1 }) } });
    await settle();
    expect(t.calls).toEqual([["get", "42"]]);
    const saved = t.lastSave().timers[0];
    expect(saved).toMatchObject({ key: "INC-42", remoteEntryId: "555", remoteRunning: true });
    expect(saved.runningSince).toBeGreaterThan(0);
    expect(saved.accumulatedMs).toBeGreaterThanOrEqual(20 * 60000 - 2000);
    expect(t.panel.textContent).toContain("Picked up your Freshservice timer");
    expect(t.panel.textContent).toContain("Another agent has a Freshservice timer running on this ticket.");
    // Not started again in the site: it was already running there.
    expect(t.calls.filter((c) => c[0] === "start")).toEqual([]);
  });

  test("the lookup isn't repeated within a minute, and is skipped with pick-up off", async () => {
    const t = load();
    await settle();
    t.activate(1);
    await settle();
    t.activate(0);
    await settle();
    expect(t.calls.filter((c) => c[0] === "get")).toEqual([["get", "42"], ["get", "43"]]);
    await settle(61000);
    t.activate(1);
    await settle();
    expect(t.calls.filter((c) => c[0] === "get")).toHaveLength(3);

    const off = load({ settings: { timeTrackerPickUpSiteTimers: false } });
    await settle();
    expect(off.calls).toEqual([]);
  });

  test("a timer running here and in the site isn't looked up again", async () => {
    const t = load({ timer: { get: (ctx) => ({ ok: true, mine: ctx.record.id === "42" ? { id: "555", running: true, elapsedMs: 0 } : null, others: 0 }) } });
    await settle();
    t.activate(1);
    await settle(61000);
    t.activate(0);
    await settle();
    expect(t.calls.filter((c) => c[0] === "get" && c[1] === "42")).toHaveLength(1);
  });

  test("a site timer that wasn't stopped is forgotten once the site says it isn't running", async () => {
    // Paused here but the stop didn't reach the site: opening asks again.
    const s2 = load({ timer: { get: () => ({ ok: true, mine: null, others: 0 }), stop: () => ({ error: "offline" }) } });
    await settle();
    s2.button("Start").dispatchEvent(new Event("click"));
    await settle();
    s2.button("Pause").dispatchEvent(new Event("click"));
    await settle();
    expect(s2.lastSave().timers[0].remoteRunning).toBe(true);
    expect(s2.panel.textContent).toContain("may still be running: offline");
    s2.activate(1);
    await settle(61000);
    s2.activate(0);
    await settle();
    expect(s2.lastSave().timers[0].remoteRunning).toBe(false);
  });

  test("a site timer left running by a crash is stopped when MSP++ starts", async () => {
    const now = Date.now();
    const t = load({
      store: { savedAt: now, log: [], timers: [{ id: "a", key: "INC-42", siteId: "freshservice", recordId: "42", kind: "ticket", label: "#42", url: "https://acme.freshservice.com/a/tickets/42", accumulatedMs: 60000, runningSince: null, remoteEntryId: "77", remoteRunning: true }] },
    });
    await settle();
    expect(t.calls[0]).toEqual(["stop", "42", "77"]);
    expect(t.lastSave().timers[0].remoteRunning).toBe(false);
  });

  test("Mark logged stops a site timer left running (sync turned off meanwhile) and forgets it", async () => {
    const t = load({ store: { timers: [timerRow({ remoteEntryId: "77", remoteRunning: true, accumulatedMs: 3 * 60000 })], log: [], savedAt: 0 }, settings: { timeTrackerSiteTimers: false } });
    await settle();
    t.button("Log to Ticket").dispatchEvent(new Event("click"));
    t.button("Mark logged").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls).toContainEqual(["stop", "42", "77"]);
    expect(t.lastSave().timers[0]).toMatchObject({ remoteEntryId: "", remoteRunning: false });
  });

  test("closing MSP++ asks the site to stop running timers", async () => {
    const t = load();
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle();
    t.windowListeners.beforeunload();
    expect(t.calls[t.calls.length - 1]).toEqual(["stop", "42", "90042"]);
    const [action, data] = t.sent[t.sent.length - 1];
    expect(action).toBe("save-sync");
    // Kept, so the next start stops it if this request didn't get there.
    expect(data.timers[0]).toMatchObject({ runningSince: null, remoteRunning: true });
  });

  describe("watching the open ticket", () => {
    test("picks up a site timer started in the ticket without leaving the tab", async () => {
      let mine = null;
      const t = load({ focused: true, timer: { get: async () => ({ ok: true, mine, others: 0 }) } });
      await settle(1000);
      t.activate(0);
      await settle(6000);
      expect(t.saves.length ? t.lastSave().timers.length : 0).toBe(0);
      mine = { id: "777", elapsedMs: 120000 };
      await settle(31000);
      const saved = t.lastSave().timers[0];
      expect(saved).toMatchObject({ key: "INC-42", remoteEntryId: "777", remoteRunning: true });
      expect(saved.runningSince).toBeTruthy();
    });

    test("pauses when the site timer is stopped in the ticket", async () => {
      let mine = { id: "777", elapsedMs: 0 };
      const t = load({ focused: true, timer: { get: async () => ({ ok: true, mine, others: 0 }) } });
      await settle(1000);
      t.activate(0);
      await settle(6000);
      mine = null;
      await settle(31000);
      expect(t.lastSave().timers[0]).toMatchObject({ runningSince: null, remoteRunning: false });
    });

    test("does not look while MSP++ is not focused", async () => {
      const t = load({ focused: false });
      await settle(1000);
      t.activate(0);
      await settle(90000);
      // Only the look when the ticket was opened.
      expect(t.calls.filter((c) => c[0] === "get").length).toBe(1);
    });
  });

  test("Pause stops a site timer that was started in the ticket after the MSP++ timer", async () => {
    let mine = null;
    const t = load({ timer: { get: async () => ({ ok: true, mine, others: 0 }), start: async () => ({ ok: false, error: "x" }) } });
    await settle();
    t.activate(0);
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle();
    mine = { id: "555", elapsedMs: 0 };
    t.button("Pause").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls).toContainEqual(["stop", "42", "555"]);
  });

  describe("an earlier day's time", () => {
    // jest's fake clock is 2026-12-02 10:00Z; the 30th is two days before in any time zone.
    const yesterday = { accumulatedMs: 30 * 60000, remoteEntryId: "8001", remoteRunning: false, lastActiveAt: "2026-11-30T15:00:00.000Z" };

    test("a timer last used on an earlier day starts again from zero, on a new site entry", async () => {
      const t = load({
        store: { timers: [timerRow(yesterday)], log: [], savedAt: 0 },
        timer: { start: () => ({ ok: true, entryId: "9100", adopted: false, resumed: false, elapsedMs: 0 }) },
      });
      await settle();
      t.button("Resume").dispatchEvent(new Event("click"));
      await settle();
      expect(t.lastSave().timers[0]).toMatchObject({ accumulatedMs: 0, remoteEntryId: "9100", remoteRunning: true });
      expect(t.calls).toContainEqual(["start", "42", undefined]); // the old entry isn't asked for
      expect(t.panel.querySelector(".tmr-clock-big").textContent).toMatch(/^0:00:0[0-2]$/);
    });

    test("an older saved timer (no last-used day) drops its time when the site starts a new entry instead of resuming the old one", async () => {
      const legacy = Object.assign({}, yesterday); delete legacy.lastActiveAt;
      const t = load({
        store: { timers: [timerRow(legacy)], log: [], savedAt: 0 },
        timer: { start: () => ({ ok: true, entryId: "9101", adopted: false, resumed: false, elapsedMs: 0 }) },
      });
      await settle();
      t.button("Resume").dispatchEvent(new Event("click"));
      await settle();
      expect(t.lastSave().timers[0]).toMatchObject({ accumulatedMs: 0, remoteEntryId: "9101" });
    });

    test("resuming the same day's entry keeps the time", async () => {
      const t = load({ store: { timers: [timerRow({ accumulatedMs: 30 * 60000, remoteEntryId: "8002", lastActiveAt: new Date().toISOString() })], log: [], savedAt: 0 } });
      await settle();
      t.button("Resume").dispatchEvent(new Event("click"));
      await settle();
      expect(t.lastSave().timers[0]).toMatchObject({ remoteEntryId: "8002" });
      expect(t.lastSave().timers[0].accumulatedMs).toBeGreaterThanOrEqual(30 * 60000);
    });

    test("opening a ticket that has today's site timer doesn't add an earlier day's local time to it", async () => {
      const t = load({
        store: { timers: [timerRow(yesterday)], log: [], savedAt: 0 },
        timer: { get: () => ({ ok: true, mine: { id: "555", running: true, elapsedMs: 5 * 60000 }, others: 0 }) },
      });
      await settle();
      const saved = t.lastSave().timers[0];
      expect(saved.remoteEntryId).toBe("555");
      expect(saved.accumulatedMs).toBeLessThan(6 * 60000);
    });
  });

  describe("with sync on the plugin's timers count as logged", () => {
    test("there's no log button, on the open ticket or in the list", async () => {
      const t = load({ store: { timers: [timerRow({ accumulatedMs: 10 * 60000 })], log: [], savedAt: 0 } });
      await settle();
      const labels = t.panel.querySelectorAll("button").map((b) => b.textContent.trim());
      expect(labels.filter((l) => /^Log/.test(l))).toEqual([]);
      expect(t.panel.textContent).not.toContain("Mark logged");
    });

    test("the unlogged total leaves synced timers out", async () => {
      const t = load({ store: { timers: [timerRow({ accumulatedMs: 10 * 60000 })], log: [], savedAt: 0 } });
      await settle();
      expect(t.panel.querySelector(".tmr-total").textContent).toBe("0:00:00");
    });

    test("pausing adds the time to the daily summary once, as sent to the site", async () => {
      const t = load();
      await settle();
      t.button("Start").dispatchEvent(new Event("click"));
      await settle(5 * 60000);
      t.button("Pause").dispatchEvent(new Event("click"));
      await settle();
      let saved = t.lastSave();
      expect(saved.log).toHaveLength(1);
      expect(saved.log[0]).toMatchObject({ minutes: 5, how: "site", key: "INC-42" });
      expect(saved.timers[0].loggedAt).toBeTruthy();
      t.button("Resume").dispatchEvent(new Event("click"));
      await settle(3 * 60000);
      t.button("Pause").dispatchEvent(new Event("click"));
      await settle();
      saved = t.lastSave();
      expect(saved.log.map((e) => e.minutes)).toEqual([5, 3]);
    });

    test("a sleep pause adds the time up to the sleep to the daily summary and sends it with the stop", async () => {
      const t = load({ power: true });
      await settle();
      t.button("Start").dispatchEvent(new Event("click"));
      await settle(10 * 60000);
      t.listeners["power:suspend"]({ at: Date.now() - 4 * 60000 });
      await settle();
      const saved = t.lastSave();
      expect(saved.log).toHaveLength(1);
      expect(saved.log[0]).toMatchObject({ minutes: 6, how: "site", key: "INC-42" });
      expect(saved.timers[0]).toMatchObject({ runningSince: null, syncedMinutes: 6, remoteRunning: false });
      expect(t.stops).toEqual([6]);
    });

    test("the heartbeat waits for the suspend event so it doesn't pause early", async () => {
      const t = load({ power: true });
      await settle();
      t.button("Start").dispatchEvent(new Event("click"));
      await settle(60000);
      // The PC slept 1 hour: the next heartbeat sees the gap, then the event arrives with the real time.
      jest.setSystemTime(Date.now() + 3600000);
      await settle(30000);
      t.listeners["power:suspend"]({ at: Date.now() - 3600000 + 15000 });
      await settle(6000);
      expect(t.stops).toHaveLength(1);
      expect(t.lastSave().log[0].minutes).toBe(2);
    });

    test("with power events but no suspend event, the heartbeat still pauses after the wait", async () => {
      const t = load({ power: true });
      await settle();
      t.button("Start").dispatchEvent(new Event("click"));
      await settle(60000);
      jest.setSystemTime(Date.now() + 3600000);
      await settle(30000);
      expect(t.stops).toHaveLength(0);
      await settle(6000);
      expect(t.stops).toHaveLength(1);
      expect(t.lastSave().timers[0].runningSince).toBe(null);
    });

    test("a timer started during the heartbeat's wait is not paused", async () => {
      const t = load({ power: true });
      await settle();
      t.button("Start").dispatchEvent(new Event("click"));
      await settle(60000);
      jest.setSystemTime(Date.now() + 3600000);
      await settle(30000);
      t.button("Pause").dispatchEvent(new Event("click"));
      await settle(1000);
      t.button("Resume").dispatchEvent(new Event("click"));
      await settle(6000);
      expect(t.lastSave().timers[0].runningSince).toBeTruthy();
    });

    test("with sync off the log button shows, as Log to Ticket", async () => {
      const t = load({ settings: { timeTrackerSiteTimers: false }, store: { timers: [timerRow({ accumulatedMs: 10 * 60000 })], log: [], savedAt: 0 } });
      await settle();
      const labels = t.panel.querySelectorAll("button").map((b) => b.textContent.trim());
      expect(labels.filter((l) => /^Log/.test(l))).toEqual(["Log to Ticket", "Log to Ticket"]);
      expect(t.panel.querySelector(".tmr-total").textContent).toBe("0:10:00");
    });
  });
});
