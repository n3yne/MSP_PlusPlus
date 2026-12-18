"use strict";

const tt = require("../plugins/time-tracker/renderer");
const ttMain = require("../plugins/time-tracker/main");

describe("time-tracker list order", () => {
  test("runningFirst puts running timers on top and keeps the rest in order", () => {
    const a = { id: "a", runningSince: null }, b = { id: "b", runningSince: 5 }, c = { id: "c", runningSince: null }, d = { id: "d", runningSince: 9 };
    expect(tt.runningFirst([a, b, c, d]).map((t) => t.id)).toEqual(["b", "d", "a", "c"]);
    expect(tt.runningFirst([])).toEqual([]);
  });
});

describe("time-tracker list filters", () => {
  const mk = (id, key, run) => ({ id, siteId: "s", key, runningSince: run ? 5 : null });
  const list = [mk("a", "1", false), mk("b", "2", true), mk("c", "1", true)];
  const open = { siteId: "s", key: "1" };
  const ids = (l) => l.map((t) => t.id);
  test("no filters keeps everything", () => {
    expect(ids(tt.filterTimers(list, {}, open))).toEqual(["a", "b", "c"]);
  });
  test("runningOnly, currentOnly and both", () => {
    expect(ids(tt.filterTimers(list, { runningOnly: true }, open))).toEqual(["b", "c"]);
    expect(ids(tt.filterTimers(list, { currentOnly: true }, open))).toEqual(["a", "c"]);
    expect(ids(tt.filterTimers(list, { runningOnly: true, currentOnly: true }, open))).toEqual(["c"]);
  });
  test("currentOnly with no ticket open shows none", () => {
    expect(tt.filterTimers(list, { currentOnly: true }, null)).toEqual([]);
  });
});

describe("time-tracker clock helpers", () => {
  test("elapsedMs adds the running stretch", () => {
    expect(tt.elapsedMs({ accumulatedMs: 1000, runningSince: null }, 5000)).toBe(1000);
    expect(tt.elapsedMs({ accumulatedMs: 1000, runningSince: 2000 }, 5000)).toBe(4000);
    expect(tt.elapsedMs(null, 5000)).toBe(0);
  });

  test("roundMinutes goes up to the next minute, then the next step", () => {
    expect(tt.roundMinutes(0, 15)).toBe(0);
    expect(tt.roundMinutes(20 * 1000, 1)).toBe(1);
    expect(tt.roundMinutes(61 * 1000, 1)).toBe(2);
    expect(tt.roundMinutes(16 * 60000, 15)).toBe(30);
    expect(tt.roundMinutes(15 * 60000, 15)).toBe(15);
    expect(tt.roundMinutes(7 * 60000, 6)).toBe(12);
  });

  test("formats clocks, h:mm and decimal hours", () => {
    expect(tt.formatClock(3725000)).toBe("1:02:05");
    expect(tt.formatClock(0)).toBe("0:00:00");
    expect(tt.formatHM(65)).toBe("1:05");
    expect(tt.formatHM(5)).toBe("0:05");
    expect(tt.decimalHours(65)).toBe("1.08");
    expect(tt.decimalHours(90)).toBe("1.50");
  });

  test("parseDuration reads the usual ways of writing a time", () => {
    expect(tt.parseDuration("1:05")).toBe(65);
    expect(tt.parseDuration("0:45")).toBe(45);
    expect(tt.parseDuration("1h 5m")).toBe(65);
    expect(tt.parseDuration("90m")).toBe(90);
    expect(tt.parseDuration("1.5h")).toBe(90);
    expect(tt.parseDuration("2 hours")).toBe(120);
    expect(tt.parseDuration("1.5")).toBe(90);
    expect(tt.parseDuration("45")).toBe(45);
    expect(tt.parseDuration("")).toBeNull();
    expect(tt.parseDuration("soon")).toBeNull();
    expect(tt.parseDuration("1:75")).toBeNull();
  });
});

describe("time-tracker timer actions", () => {
  test("starting one timer pauses the others when one-at-a-time is on", () => {
    const a = { accumulatedMs: 0, runningSince: 1000 };
    const b = { accumulatedMs: 0, runningSince: null };
    const list = [a, b];
    tt.startTimer(list, b, 4000, true);
    expect(a).toEqual({ accumulatedMs: 3000, runningSince: null });
    expect(b.runningSince).toBe(4000);
  });

  test("timers can run side by side when one-at-a-time is off", () => {
    const a = { accumulatedMs: 0, runningSince: 1000 };
    const b = { accumulatedMs: 0, runningSince: null };
    tt.startTimer([a, b], b, 4000, false);
    expect(a.runningSince).toBe(1000);
    expect(b.runningSince).toBe(4000);
  });

  test("adjustTimer moves a running timer and never goes below zero", () => {
    const t = { accumulatedMs: 60000, runningSince: 0 + 1000 };
    tt.adjustTimer(t, 5, 61000);
    expect(t.accumulatedMs).toBe(60000 + 60000 + 5 * 60000);
    expect(t.runningSince).toBe(61000);
    const s = { accumulatedMs: 60000, runningSince: null };
    tt.adjustTimer(s, -5, 0);
    expect(s).toEqual({ accumulatedMs: 0, runningSince: null });
  });

  test("resumeAfterCrash counts up to the last save and pauses", () => {
    const list = [{ accumulatedMs: 1000, runningSince: 10000 }, { accumulatedMs: 5, runningSince: null }];
    tt.resumeAfterCrash(list, 70000, 999999);
    expect(list[0]).toEqual({ accumulatedMs: 61000, runningSince: null });
    expect(list[1]).toEqual({ accumulatedMs: 5, runningSince: null });
  });

  test("pruneTimers drops empty timers before ones with time on them", () => {
    const list = [
      { id: "a", accumulatedMs: 5, runningSince: null },
      { id: "b", accumulatedMs: 0, runningSince: null },
      { id: "c", accumulatedMs: 9, runningSince: null },
      { id: "d", accumulatedMs: 0, runningSince: null },
    ];
    expect(tt.pruneTimers(list, 2).map((t) => t.id)).toEqual(["a", "c"]);
    expect(tt.pruneTimers(list, 10)).toBe(list);
  });

  test("pruneTimers never drops a timer with time on it", () => {
    const list = [
      { id: "a", accumulatedMs: 5, runningSince: null },
      { id: "b", accumulatedMs: 0, runningSince: 100 },
      { id: "c", accumulatedMs: 9, runningSince: null },
    ];
    expect(tt.pruneTimers(list, 2).map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  test("pickTimerWebview only takes a tab on the timer's own host", () => {
    const timer = { siteId: "freshservice", url: "https://sandbox.freshservice.com/a/tickets/123" };
    const live = { webview: "live", siteId: "freshservice", url: "https://acme.freshservice.com/a/tickets/9" };
    const sandbox = { webview: "sandbox", siteId: "freshservice", url: "https://sandbox.freshservice.com/a/tickets/123" };
    expect(tt.pickTimerWebview(timer, [live])).toBeNull();
    expect(tt.pickTimerWebview(timer, [live, sandbox])).toBe("sandbox");
    expect(tt.pickTimerWebview({ siteId: "freshservice", url: "" }, [live])).toBe("live");
  });

  test("sleepGapMs spots a heartbeat that came back much too late", () => {
    expect(tt.sleepGapMs(0, 30000, 30000, 300000)).toBe(0);
    expect(tt.sleepGapMs(0, 90000, 30000, 300000)).toBe(0);
    expect(tt.sleepGapMs(0, 30000 + 3600000, 30000, 300000)).toBe(3600000);
  });

  test("pauseForSleep pauses running timers as of the sleep time, never before they started", () => {
    const a = { runningSince: 1000, accumulatedMs: 500 };
    const b = { runningSince: 9000, accumulatedMs: 0 };
    const c = { runningSince: null, accumulatedMs: 70 };
    const paused = tt.pauseForSleep([a, b, c], 5000);
    expect(paused).toEqual([a, b]);
    expect(a).toEqual({ runningSince: null, accumulatedMs: 4500 });
    expect(b).toEqual({ runningSince: null, accumulatedMs: 0 });
    expect(c.accumulatedMs).toBe(70);
  });

  test("pauseForSleep with onlyStartedBy leaves timers started after that time running", () => {
    const a = { runningSince: 1000, accumulatedMs: 0 };
    const b = { runningSince: 9000, accumulatedMs: 0 };
    expect(tt.pauseForSleep([a, b], 5000, 5000)).toEqual([a]);
    expect(b.runningSince).toBe(9000);
  });

  test("buildCopyText has the time, ticket, title and note", () => {
    const t = { siteName: "FS", label: "ticket #123", key: "123", title: "Printer offline" };
    expect(tt.buildCopyText(t, 65, " Restarted the spooler ")).toBe("1:05 (1.08 h) — FS · ticket #123: Printer offline\nRestarted the spooler");
    expect(tt.sameRecord({ siteId: "x", key: "1" }, { siteId: "x", key: "1" })).toBe(true);
    expect(tt.sameRecord({ siteId: "x", key: "1" }, { siteId: "y", key: "1" })).toBe(false);
  });
});

describe("time-tracker main", () => {
  test("validateSettings checks each setting", () => {
    expect(ttMain.validateSettings(ttMain.defaultSettings)).toBe(true);
    expect(ttMain.validateSettings({ timeTrackerRoundTo: 15 })).toBe(true);
    expect(ttMain.validateSettings({ timeTrackerRoundTo: 7 })).toBe(false);
    expect(ttMain.validateSettings({ timeTrackerAutoStart: "yes" })).toBe(false);
    expect(ttMain.defaultSettings.timeTrackerPauseOnSleep).toBe(true);
    expect(ttMain.validateSettings({ timeTrackerPauseOnSleep: false })).toBe(true);
    expect(ttMain.validateSettings({ timeTrackerPauseOnSleep: 0 })).toBe(false);
  });

  test("sanitizeStore cleans timers and drops duplicates", () => {
    const store = ttMain.sanitizeStore({
      savedAt: 123,
      timers: [
        { id: "a", key: "123", siteId: "freshservice", recordId: "123", url: "javascript:alert(1)", accumulatedMs: -5, runningSince: "x", billable: false },
        { id: "b", key: "123", siteId: "freshservice" },
        { id: "a", key: "CW-9", siteId: "connectwise-manage" },
        { id: "c", key: "CW-9", siteId: "connectwise-manage", recordId: "9; drop", accumulatedMs: 1e15, note: "n".repeat(5000) },
        { key: "no-id" },
        "junk",
      ],
    });
    expect(store.savedAt).toBe(123);
    expect(store.timers.map((t) => t.id)).toEqual(["a", "c"]);
    expect(store.timers[0]).toEqual(expect.objectContaining({ url: "", accumulatedMs: 0, runningSince: null, billable: false }));
    expect(store.timers[1].recordId).toBe("");
    expect(store.timers[1].accumulatedMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(store.timers[1].note.length).toBe(4000);
  });

  test("the site timer settings and fields are checked", () => {
    expect(ttMain.defaultSettings.timeTrackerSiteTimers).toBe(false);
    expect(ttMain.defaultSettings.timeTrackerPickUpSiteTimers).toBe(true);
    expect(ttMain.validateSettings({ timeTrackerSiteTimers: true, timeTrackerPickUpSiteTimers: false })).toBe(true);
    expect(ttMain.validateSettings({ timeTrackerSiteTimers: "on" })).toBe(false);
    const t = (x) => ttMain.sanitizeTimer(Object.assign({ id: "a", key: "1" }, x));
    expect(t({ remoteEntryId: "77", remoteRunning: true })).toMatchObject({ remoteEntryId: "77", remoteRunning: true });
    expect(t({ remoteEntryId: 77, remoteRunning: "yes" })).toMatchObject({ remoteEntryId: "77", remoteRunning: false });
    expect(t({ remoteEntryId: "7/../8", remoteRunning: true })).toMatchObject({ remoteEntryId: "", remoteRunning: false });
    expect(t({})).toMatchObject({ remoteEntryId: "", remoteRunning: false });
  });

  test("sanitizeStore caps the number of timers", () => {
    const timers = Array.from({ length: 250 }, (_, i) => ({ id: "t" + i, key: String(i), siteId: "s" }));
    expect(ttMain.sanitizeStore({ timers }).timers).toHaveLength(ttMain.MAX_TIMERS);
    expect(ttMain.sanitizeStore(null)).toEqual({ version: 1, savedAt: 0, timers: [], log: [] });
  });

  test("sanitizeStore keeps timers with unlogged time past the cap", () => {
    const timers = Array.from({ length: 250 }, (_, i) => ({ id: "t" + i, key: String(i), siteId: "s", accumulatedMs: i < 230 ? 60000 : 0 }));
    const kept = ttMain.sanitizeStore({ timers }).timers;
    expect(kept).toHaveLength(230);
    expect(kept.every((t) => t.accumulatedMs > 0)).toBe(true);
  });
});

describe("time-tracker daily summary", () => {
  const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).toISOString();
  const entry = (over) => Object.assign({
    id: "l" + Math.random().toString(36).slice(2), at: at(2026, 11, 12, 9, 0), siteId: "freshservice", siteName: "FS",
    key: "INC-1", label: "INC-1", title: "Printer", url: "https://x.freshservice.com/a/tickets/1", minutes: 15, how: "site", note: "",
  }, over);

  test("dayKey and shiftDay use local calendar days", () => {
    expect(tt.dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(tt.shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(tt.shiftDay("2026-12-31", 1)).toBe("2027-01-01");
  });

  test("makeLogEntry copies the ticket from the timer", () => {
    const e = tt.makeLogEntry({ siteId: "cw", siteName: "CW", key: "CW-5", label: "CW-5", title: "VPN", url: "https://cw/x" }, 30, "marked", "  fixed it ", Date.UTC(2026, 10, 12));
    expect(e).toMatchObject({ siteId: "cw", key: "CW-5", minutes: 30, how: "marked", note: "fixed it", at: "2026-11-12T00:00:00.000Z" });
    expect(e.id).toMatch(/^l/);
  });

  test("summarizeDay groups one day's entries by ticket, in the order first logged", () => {
    const log = [
      entry({ key: "INC-2", label: "INC-2", at: at(2026, 11, 12, 8, 30), minutes: 10 }),
      entry({ at: at(2026, 11, 12, 9, 0), minutes: 15, note: "first" }),
      entry({ at: at(2026, 11, 11, 16, 0), minutes: 60 }), // the day before
      entry({ at: at(2026, 11, 12, 14, 0), minutes: 30, title: "Printer jam", note: "second" }),
      entry({ siteId: "cw", siteName: "CW", key: "INC-1", at: at(2026, 11, 12, 15, 0), minutes: 5 }), // same key, other site
    ];
    const s = tt.summarizeDay(log, "2026-11-12");
    expect(s.totalMinutes).toBe(60);
    expect(s.tickets.map((t) => t.siteId + "|" + t.key)).toEqual(["freshservice|INC-2", "freshservice|INC-1", "cw|INC-1"]);
    expect(s.tickets[1].minutes).toBe(45);
    expect(s.tickets[1].entries).toHaveLength(2);
    expect(s.tickets[1].title).toBe("Printer jam");
    expect(tt.summarizeDay(log, "2026-11-10")).toEqual({ day: "2026-11-10", totalMinutes: 0, tickets: [] });
  });

  test("buildSummaryText lists each ticket with its notes", () => {
    const s = tt.summarizeDay([
      entry({ minutes: 45, note: "reset spooler\nand driver" }),
      entry({ key: "INC-9", label: "INC-9", title: "", minutes: 20, at: at(2026, 11, 12, 10, 0) }),
    ], "2026-11-12");
    expect(tt.buildSummaryText(s, "today")).toBe([
      "Time logged today: 1:05 (1.08 h)",
      "",
      "0:45 (0.75 h) — FS · INC-1: Printer",
      "  • reset spooler and driver",
      "",
      "0:20 (0.33 h) — FS · INC-9",
    ].join("\n"));
  });

  test("the store keeps a clean log next to the timers", () => {
    const now = Date.now();
    const good = { id: "l1", at: new Date(now - 3600000).toISOString(), key: "INC-1", minutes: 15, how: "site", url: "javascript:alert(1)", note: "x".repeat(900) };
    const store = ttMain.sanitizeStore({
      timers: [],
      log: [
        good,
        { ...good }, // duplicate id
        { id: "l2", at: new Date(now - 100 * 86400000).toISOString(), key: "INC-1", minutes: 5 }, // too old
        { id: "l3", at: "not a date", key: "INC-1", minutes: 5 },
        { id: "l4", at: new Date(now).toISOString(), key: "INC-1", minutes: 0 },
        { id: "l5", at: new Date(now).toISOString(), key: "INC-1", minutes: 1.5 },
        { id: "l6", at: new Date(now - 7200000).toISOString(), key: "INC-2", minutes: 10, how: "weird" },
      ],
    });
    expect(store.log.map((e) => e.id)).toEqual(["l6", "l1"]);
    expect(store.log[1].url).toBe("");
    expect(store.log[1].note).toHaveLength(500);
    expect(store.log[0].how).toBe("marked");
    expect(ttMain.sanitizeStore({ timers: [] }).log).toEqual([]);
  });

  test("the log keeps only the newest entries past the limit", () => {
    const now = Date.now();
    const list = [];
    for (let i = 0; i < ttMain.MAX_LOG + 5; i++) list.push({ id: "l" + i, at: new Date(now - (ttMain.MAX_LOG + 5 - i) * 1000).toISOString(), key: "K", minutes: 1 });
    const out = ttMain.sanitizeLog(list, now);
    expect(out).toHaveLength(ttMain.MAX_LOG);
    expect(out[0].id).toBe("l5");
  });
});

describe("time-tracker main: saving", () => {
  const fsx = require("fs");
  const os = require("os");
  const pathx = require("path");
  const ttMain = require("../plugins/time-tracker/main");

  function start() {
    const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), "msppp-tt-"));
    const handlers = {};
    const messages = {};
    const logs = [];
    ttMain.init({
      getDataPath: () => dir,
      handle: (name, fn) => { handlers[name] = fn; },
      onMessage: (name, fn) => { messages[name] = fn; },
      log: (...a) => logs.push(a.join(" ")),
    });
    return { dir, handlers, messages, logs, file: pathx.join(dir, "timers.json") };
  }
  const timer = (id) => ({ id, key: "T-" + id, siteId: "freshservice", accumulatedMs: 1000 });

  test("a save in flight doesn't overwrite the close-time save", async () => {
    const t = start();
    const fsp = require("fs/promises");
    const orig = fsp.writeFile;
    let fired = false;
    const spy = jest.spyOn(fsp, "writeFile").mockImplementation(async function (file, ...rest) {
      const out = await orig.call(fsp, file, ...rest);
      if (!fired) { fired = true; t.messages["save-sync"]({ timers: [timer("new")] }); }
      return out;
    });
    try {
      await t.handlers.save({ timers: [timer("old")] });
    } finally {
      spy.mockRestore();
    }
    const saved = JSON.parse(fsx.readFileSync(t.file, "utf-8"));
    expect(saved.timers.map((x) => x.id)).toEqual(["new"]);
    fsx.rmSync(t.dir, { recursive: true, force: true });
  });

  test("a failed write is reported, not answered with ok", async () => {
    const t = start();
    const fsp = require("fs/promises");
    const spy = jest.spyOn(fsp, "writeFile").mockRejectedValue(new Error("disk full"));
    let res;
    try {
      res = await t.handlers.save({ timers: [timer("a")] });
    } finally {
      spy.mockRestore();
    }
    expect(res.ok).toBe(false);
    fsx.rmSync(t.dir, { recursive: true, force: true });
  });
});

describe("time-tracker site timer helpers", () => {
  test("adoptRemoteTime only ever adds time", () => {
    const t = { accumulatedMs: 10 * 60000, runningSince: null };
    tt.adoptRemoteTime(t, 25 * 60000, 0);
    expect(t.accumulatedMs).toBe(25 * 60000);
    tt.adoptRemoteTime(t, 5 * 60000, 0);
    expect(t.accumulatedMs).toBe(25 * 60000);
    const running = { accumulatedMs: 0, runningSince: 1000 };
    tt.adoptRemoteTime(running, 60000, 31000); // 30 s on it already
    expect(tt.elapsedMs(running, 31000)).toBe(60000);
  });

  test("newlyPaused lists the timers one at a time just paused", () => {
    const a = { runningSince: 1 };
    const b = { runningSince: 1 };
    const c = { runningSince: null };
    const before = new Set([a, b]);
    tt.startTimer([a, b, c], c, 5, true);
    expect(tt.newlyPaused(before, [a, b, c])).toEqual([a, b]);
  });
});

describe("CSV export", () => {
  const e = (o) => Object.assign({ id: "l", at: new Date(2026, 10, 12, 9, 5).toISOString(), siteName: "Freshservice", key: "INC-1", label: "INC-1", title: "Printer, jammed", minutes: 45, how: "site", note: "say \"hi\"\nline2", url: "https://x/1" }, o);
  test("weekStart gives the Monday", () => {
    expect(tt.weekStart("2026-11-12")).toBe("2026-11-09");
    expect(tt.weekStart("2026-11-15")).toBe("2026-11-09");
    expect(tt.weekStart("2026-11-09")).toBe("2026-11-09");
  });
  test("csvCell quotes and defuses formulas", () => {
    expect(tt.csvCell('a,b')).toBe('"a,b"');
    expect(tt.csvCell("=1+1")).toBe("'=1+1");
    expect(tt.csvCell(null)).toBe("");
  });
  test("buildCsv covers the range, oldest first", () => {
    const log = [e({}), e({ at: new Date(2026, 10, 13, 8, 0).toISOString(), note: "" }), e({ at: new Date(2026, 10, 20, 8, 0).toISOString() })];
    const lines = tt.buildCsv(log, "2026-11-09", "2026-11-15").split("\r\n");
    expect(lines[0]).toBe("Date,Time,Site,Ticket,Title,Time (h:mm),Hours,Logged,Note,Link");
    expect(lines[1]).toBe('2026-11-12,09:05,Freshservice,INC-1,"Printer, jammed",0:45,0.75,Sent to the site,"say ""hi"" line2",https://x/1');
    expect(lines.length).toBe(4); // header, 2 rows, trailing empty
    expect(tt.buildCsv(log, "2026-11-12", "2026-11-12").split("\r\n").length).toBe(3);
  });
});

describe("time-tracker log button label", () => {
  test("rowWraps is true when a button sits lower than the first", () => {
    expect(tt.rowWraps([10, 10, 10])).toBe(false);
    expect(tt.rowWraps([10, 10, 44])).toBe(true);
    expect(tt.rowWraps([])).toBe(false);
    expect(tt.rowWraps([10, 12, 10])).toBe(false); // a pixel or two of rounding isn't a new line
  });
  test("logLabel is Log to Ticket unless the row is too narrow", () => {
    expect(tt.logLabel(false)).toBe("Log to Ticket");
    expect(tt.logLabel(true)).toBe("Log");
  });
});
