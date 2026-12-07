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
  const settings = Object.assign({
    timeTrackerRoundTo: 1, timeTrackerOneAtATime: true, timeTrackerAutoStart: false, timeTrackerBillable: true,
    timeTrackerSiteTimers: true, timeTrackerPickUpSiteTimers: true,
  }, o.settings);
  const timer = {
    name: "Freshservice",
    get: jest.fn(async (ctx) => { calls.push(["get", ctx.record.id]); return o.timer && o.timer.get ? o.timer.get(ctx) : { ok: true, mine: null, others: 0 }; }),
    start: jest.fn(async (ctx) => { calls.push(["start", ctx.record.id, ctx.entryId]); return o.timer && o.timer.start ? o.timer.start(ctx) : { ok: true, entryId: "900" + ctx.record.id, adopted: false, elapsedMs: 0 }; }),
    stop: jest.fn(async (ctx) => { calls.push(["stop", ctx.record.id, ctx.entryId]); return o.timer && o.timer.stop ? o.timer.stop(ctx) : { ok: true }; }),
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
    api, page, panel: panelEl, timer, logFn, calls, saves, sent, listeners, windowListeners,
    activate: (i) => { active = tabs[i]; listeners["tab:activated"](); },
    lastSave: () => saves[saves.length - 1],
    button: (label) => panelEl.querySelectorAll("button").find((b) => b.textContent.trim() === label),
  };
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

  test("Log finishes the site timer's entry and forgets it", async () => {
    const t = load();
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle(5 * 60000);
    t.button("Log time…").dispatchEvent(new Event("click"));
    t.button("Log in Freshservice").dispatchEvent(new Event("click"));
    await settle();
    expect(t.logFn).toHaveBeenCalledTimes(1);
    expect(t.logFn.mock.calls[0][0]).toMatchObject({ entryId: "90042", timerRunning: true, minutes: 5 });
    const saved = t.lastSave().timers[0];
    expect(saved).toMatchObject({ remoteEntryId: "", remoteRunning: false, accumulatedMs: 0, runningSince: null });
    // The site timer was finished by the log, not stopped separately.
    expect(t.calls.filter((c) => c[0] === "stop")).toEqual([]);
  });

  test("Mark logged stops the site timer and forgets it", async () => {
    const t = load();
    await settle();
    t.button("Start").dispatchEvent(new Event("click"));
    await settle(3 * 60000);
    t.button("Log time…").dispatchEvent(new Event("click"));
    t.button("Mark logged").dispatchEvent(new Event("click"));
    await settle();
    expect(t.calls).toContainEqual(["stop", "42", "90042"]);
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
});
