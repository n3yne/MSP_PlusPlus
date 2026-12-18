// Time Tracker plugin — main window renderer
//
// Adds a ⏱ Time tab to the side panel with a timer per ticket. The ticket comes
// from the site plugin that claims the active tab (pluginAPI.sites: its
// recordScript), so it works on any site with one. When the work is done,
// "Log time" hands the time and a note to the site's timeEntry adapter:
// Freshservice adds a time entry through its REST API, ConnectWise Manage fills
// the hours of the time entry open on the page. Copy works everywhere.
//
// "Logged today" sums up, per ticket, the time logged on a day (each Log or
// Mark logged adds an entry to the log), with arrows to look at earlier days
// and a button to copy it, for a timesheet or a stand-up.
//
// Timers and the log are saved by main.js (timers.json). A running timer stores when it was
// started (runningSince), so the clock is always computed from Date.now() and
// never drifts; running timers are paused when the window closes.
//
// With "Sync timers with Freshservice timers" on, a timer on a record whose
// site adapter has timeEntry.timer (Freshservice) also runs the agent's timer
// on that record in the site: starting or resuming starts it, pausing stops
// it, and Log time finishes that same time entry. Opening a record where the
// agent's site timer is running picks it up. All of it happens only when the
// agent acts, opens a record, or has MSP++ focused with a ticket open (one
// lookup every 30 seconds then, so a timer started in the ticket is noticed
// without leaving the tab).
//
// The pure helpers at the top are exported for tests when loaded under Node.
/* global module */
(function () {
  "use strict";

  const PLUGIN_ID = "time-tracker";
  const MAX_TIMERS = 200;
  const MAX_NOTE = 4000;
  const MAX_LOG_MINUTES = 24 * 60;
  const ADJUST_MINUTES = 5;

  // ==================== Pure helpers ====================

  function elapsedMs(timer, now) {
    if (!timer) return 0;
    const base = Math.max(0, Number(timer.accumulatedMs) || 0);
    const since = Number(timer.runningSince) || 0;
    return since > 0 ? base + Math.max(0, now - since) : base;
  }

  // Exact time → whole minutes to log: up to the next minute, then up to the
  // next multiple of roundTo. Nothing tracked → 0.
  function roundMinutes(ms, roundTo) {
    const m = Math.ceil(Math.max(0, Number(ms) || 0) / 60000);
    if (m === 0) return 0;
    const step = Number.isInteger(roundTo) && roundTo > 1 ? roundTo : 1;
    return Math.ceil(m / step) * step;
  }

  // 3725000 → "1:02:05"
  function formatClock(ms) {
    const total = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return h + ":" + String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  // 65 → "1:05"
  function formatHM(minutes) {
    const m = Math.max(0, Math.round(Number(minutes) || 0));
    return Math.floor(m / 60) + ":" + String(m % 60).padStart(2, "0");
  }

  // 65 → "1.08"
  function decimalHours(minutes) {
    return (Math.round((Math.max(0, Number(minutes) || 0) / 60) * 100) / 100).toFixed(2);
  }

  // What someone types in the time box → minutes, or null.
  //   "1:05" → 65, "1h 5m" → 65, "90m" → 90, "1.5h" → 90, "1.5" → 90 (a
  //   decimal on its own is hours), "45" → 45 (a whole number is minutes).
  function parseDuration(input) {
    const s = String(input == null ? "" : input).trim().toLowerCase();
    if (!s) return null;
    let m = s.match(/^(\d{1,3}):([0-5]?\d)$/);
    if (m) return Number(m[1]) * 60 + Number(m[2]);
    m = s.match(/^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?|s)?)?)?$/);
    if (m && (m[1] || m[2])) return Math.round(Number(m[1] || 0) * 60) + Number(m[2] || 0);
    if (/^\d+$/.test(s)) return Number(s);
    if (/^\d*\.\d+$/.test(s)) return Math.round(Number(s) * 60);
    return null;
  }

  function timerName(timer) {
    const label = timer.label || timer.key;
    return (timer.siteName ? timer.siteName + " · " : "") + label;
  }

  // The text Copy puts on the clipboard.
  function buildCopyText(timer, minutes, note) {
    const lines = [formatHM(minutes) + " (" + decimalHours(minutes) + " h) — " + timerName(timer) +
      (timer.title ? ": " + timer.title : "")];
    const n = String(note || "").trim();
    if (n) lines.push(n);
    return lines.join("\n");
  }

  function sameRecord(timer, rec) {
    return !!(timer && rec && timer.siteId === rec.siteId && timer.key === rec.key);
  }

  // Stops a timer, folding the running stretch into accumulatedMs.
  function pauseTimer(timer, now) {
    if (!timer || !timer.runningSince) return timer;
    timer.accumulatedMs = elapsedMs(timer, now);
    timer.runningSince = null;
    return timer;
  }

  // Starts one timer; with oneAtATime, pauses every other one first.
  function startTimer(timers, timer, now, oneAtATime) {
    if (oneAtATime) timers.forEach(function (t) { if (t !== timer) pauseTimer(t, now); });
    if (!timer.runningSince) timer.runningSince = now;
    return timer;
  }

  // Moves a timer by deltaMinutes (never below zero), running or not.
  function adjustTimer(timer, deltaMinutes, now) {
    const running = !!timer.runningSince;
    pauseTimer(timer, now);
    timer.accumulatedMs = Math.max(0, timer.accumulatedMs + deltaMinutes * 60000);
    if (running) timer.runningSince = now;
    return timer;
  }

  // Keeps the list under MAX_TIMERS by dropping the oldest timers that aren't
  // running and have nothing unlogged on them. A timer with time on it is never
  // dropped, so the list can go over the limit rather than lose unlogged time.
  function pruneTimers(timers, max) {
    const limit = max || MAX_TIMERS;
    if (timers.length <= limit) return timers;
    const out = timers.slice();
    for (let i = out.length - 1; i >= 0 && out.length > limit; i--) {
      if (!out[i].runningSince && !out[i].accumulatedMs) out.splice(i, 1);
    }
    return out;
  }

  function hostOf(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
  }

  // The time a running timer should leave out because the computer was asleep:
  // a heartbeat that should come every intervalMs arrived gapMs late.
  function sleepGapMs(lastBeat, now, intervalMs, thresholdMs) {
    const gap = now - lastBeat - intervalMs;
    return gap >= thresholdMs ? gap : 0;
  }

  // Pauses every running timer as of pausedAt (when the computer went to sleep,
  // never before the timer started). Returns the timers it paused. With
  // onlyStartedBy, a timer started after that time (so not running when the
  // computer slept) is left alone.
  function pauseForSleep(timers, pausedAt, onlyStartedBy) {
    const paused = [];
    timers.forEach(function (t) {
      if (!t.runningSince) return;
      if (Number.isFinite(onlyStartedBy) && t.runningSince > onlyStartedBy) return;
      pauseTimer(t, Math.max(pausedAt, t.runningSince));
      paused.push(t);
    });
    return paused;
  }

  // The tab to log a timer's time from. tabs: [{ webview, siteId, url }], the
  // active tab first. Only a tab on the timer's site and on the same host as the
  // timer's link counts: another instance of the same site (a second
  // Freshservice account) has its own ticket with the same number.
  function pickTimerWebview(timer, tabs) {
    const host = hostOf(timer && timer.url);
    const match = (tabs || []).find(function (t) {
      return t && t.siteId === timer.siteId && (!host || hostOf(t.url) === host);
    });
    return match ? match.webview : null;
  }

  // Timers still marked running when they're loaded weren't paused at close
  // (the app crashed or was killed). Count them up to the last save, then pause.
  function resumeAfterCrash(timers, savedAt, now) {
    const until = Math.min(Number(savedAt) || 0, now);
    timers.forEach(function (t) {
      if (!t.runningSince) return;
      t.accumulatedMs = (Number(t.accumulatedMs) || 0) + Math.max(0, until - t.runningSince);
      t.runningSince = null;
    });
    return timers;
  }

  // Picking up a site timer: the timer takes the site's time when that's more
  // than it has (the site's timer may have run while MSP++ was closed, or
  // been started before MSP++ knew about it). Never takes time off.
  function adoptRemoteTime(timer, remoteMs, now) {
    const extra = Math.round(Number(remoteMs) || 0) - elapsedMs(timer, now);
    if (extra > 0) timer.accumulatedMs = (Number(timer.accumulatedMs) || 0) + extra;
    return timer;
  }

  // The label of the Log button: "Log to Ticket", or "Log" when the buttons
  // would not fit on one line.
  function logLabel(short) { return short ? "Log" : "Log to Ticket"; }

  // True when a row of buttons has wrapped onto a second line: their offsetTops
  // differ by more than rounding.
  function rowWraps(tops) {
    if (!tops || tops.length < 2) return false;
    return tops.some(function (top) { return top - tops[0] > 4; });
  }

  // Running timers first; every other timer keeps its saved order.
  function runningFirst(list) {
    return list.filter(function (t) { return t.runningSince; })
      .concat(list.filter(function (t) { return !t.runningSince; }));
  }

  // The running timer that was started (or resumed) last, or null when none runs.
  // The bar strip shows this one.
  function latestRunning(list) {
    let best = null;
    (list || []).forEach(function (t) {
      if (t && t.runningSince && (!best || t.runningSince > best.runningSince)) best = t;
    });
    return best;
  }

  // The list filters: runningOnly hides timers that aren't running, currentOnly hides
  // timers for any record other than rec (the open ticket; none open shows none).
  function filterTimers(list, opts, rec) {
    const o = opts || {};
    return list.filter(function (t) {
      if (o.runningOnly && !t.runningSince) return false;
      if (o.currentOnly && !sameRecord(t, rec)) return false;
      return true;
    });
  }

  // The timers that were running before and aren't now (one at a time paused
  // them), so their site timers can be stopped too.
  function newlyPaused(before, timers) {
    return timers.filter(function (t) { return before.has(t) && !t.runningSince; });
  }

  function newId() {
    return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---- The daily summary ----
  // Each time a timer is logged (sent to the site or marked logged), an entry
  // goes in the log. The summary groups one day's entries by ticket.

  // A local calendar day as "YYYY-MM-DD".
  function dayKey(when) {
    const d = when instanceof Date ? when : new Date(when);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // "2026-11-12" moved by n days, in local time.
  function shiftDay(key, n) {
    const p = String(key).split("-").map(Number);
    return dayKey(new Date(p[0], p[1] - 1, p[2] + n));
  }

  function makeLogEntry(timer, minutes, how, note, now) {
    return {
      id: "l" + now.toString(36) + Math.random().toString(36).slice(2, 8),
      at: new Date(now).toISOString(),
      siteId: timer.siteId || "",
      siteName: timer.siteName || "",
      key: timer.key,
      label: timer.label || "",
      title: timer.title || "",
      url: timer.url || "",
      minutes: minutes,
      how: how === "site" ? "site" : "marked",
      note: String(note || "").trim().substring(0, 500),
    };
  }

  // One day's log entries, grouped by ticket in the order they were first
  // logged that day: { day, totalMinutes, tickets: [{ siteId, key, siteName,
  // label, title, url, minutes, entries }] }.
  function summarizeDay(log, key) {
    const byTicket = new Map();
    let total = 0;
    (log || []).forEach(function (e) {
      if (!e || dayKey(e.at) !== key) return;
      const k = (e.siteId || "") + "|" + e.key;
      let t = byTicket.get(k);
      if (!t) {
        t = { siteId: e.siteId, key: e.key, siteName: e.siteName, label: e.label, title: e.title, url: e.url, minutes: 0, entries: [] };
        byTicket.set(k, t);
      }
      // The newest entry has the freshest title and link.
      if (e.title) t.title = e.title;
      if (e.url) t.url = e.url;
      t.minutes += e.minutes;
      t.entries.push(e);
      total += e.minutes;
    });
    const tickets = Array.from(byTicket.values());
    tickets.forEach(function (t) { t.entries.sort(function (a, b) { return Date.parse(a.at) - Date.parse(b.at); }); });
    tickets.sort(function (a, b) { return Date.parse(a.entries[0].at) - Date.parse(b.entries[0].at); });
    return { day: key, totalMinutes: total, tickets: tickets };
  }

  // The text "Copy summary" puts on the clipboard.
  function buildSummaryText(summary, dayLabel) {
    const lines = ["Time logged " + dayLabel + ": " + formatHM(summary.totalMinutes) + " (" + decimalHours(summary.totalMinutes) + " h)"];
    summary.tickets.forEach(function (t) {
      lines.push("");
      lines.push(formatHM(t.minutes) + " (" + decimalHours(t.minutes) + " h) — " + timerName(t) + (t.title ? ": " + t.title : ""));
      t.entries.forEach(function (e) {
        if (e.note) lines.push("  • " + e.note.replace(/\s*\n\s*/g, " "));
      });
    });
    return lines.join("\n");
  }

  // ---- CSV export (for timesheets and billing checks) ----

  // The Monday of the week that holds the day.
  function weekStart(key) {
    const p = String(key).split("-").map(Number);
    const dow = new Date(p[0], p[1] - 1, p[2]).getDay(); // 0 = Sunday
    return shiftDay(key, -((dow + 6) % 7));
  }

  // One cell. Text starting with = + - @ (or a tab/CR) gets a ' in front so a
  // spreadsheet doesn't run it as a formula.
  function csvCell(v) {
    let t = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  // Every log entry from the day fromKey to the day toKey (both included), one
  // row each, oldest first, with a header row. Lines end in CRLF.
  function buildCsv(log, fromKey, toKey) {
    const rows = [["Date", "Time", "Site", "Ticket", "Title", "Time (h:mm)", "Hours", "Logged", "Note", "Link"]];
    (log || []).filter(function (e) {
      if (!e) return false;
      const k = dayKey(e.at);
      return k >= fromKey && k <= toKey;
    }).sort(function (a, b) { return Date.parse(a.at) - Date.parse(b.at); }).forEach(function (e) {
      const d = new Date(e.at);
      rows.push([
        dayKey(d),
        String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"),
        e.siteName || "", e.label || e.key || "", e.title || "",
        formatHM(e.minutes), decimalHours(e.minutes),
        e.how === "site" ? "Sent to the site" : "Marked logged",
        String(e.note || "").replace(/\s*\n\s*/g, " "), e.url || "",
      ]);
    });
    return rows.map(function (r) { return r.map(csvCell).join(","); }).join("\r\n") + "\r\n";
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      weekStart, csvCell, buildCsv,
      elapsedMs, roundMinutes, formatClock, formatHM, decimalHours, parseDuration,
      buildCopyText, timerName, sameRecord, pauseTimer, startTimer, adjustTimer, pruneTimers, resumeAfterCrash,
      hostOf, logLabel, rowWraps, sleepGapMs, pauseForSleep, pickTimerWebview, adoptRemoteTime, newlyPaused, runningFirst, latestRunning, filterTimers,
      dayKey, shiftDay, makeLogEntry, summarizeDay, buildSummaryText,
    };
    return;
  }
  if (typeof window === "undefined" || !window.pluginAPI) return;

  // ===================== State =====================

  const api = window.pluginAPI;
  if (!api.ui || typeof api.ui.addSidePanelTab !== "function") return;

  let settings = api.getSettings();
  let timers = [];          // most recently started first
  let log = [];             // logged time, oldest first (the daily summary)
  let summaryDay = null;    // the day the summary shows, or null for today
  let summaryOpen = true;
  const expandedTickets = new Set(); // summary tickets showing their entries
  let loaded = false;
  let current = null;       // the record open in the active tab, or null
  let openLogId = null;     // the timer whose Log form is open
  let logDraft = null;      // { id, time, note, billable } while the form is open
  let logBusy = false;
  let shortLog = false;     // the buttons don't fit on one line: Log instead of Log to Ticket

  function roundTo() { return Number(settings.timeTrackerRoundTo) || 1; }
  function oneAtATime() { return settings.timeTrackerOneAtATime !== false; }
  function syncOn() { return settings.timeTrackerSiteTimers === true; }
  function pickUpOn() { return syncOn() && settings.timeTrackerPickUpSiteTimers !== false; }

  api.events.on("settings:changed", function (s) {
    settings = s;
    render();
  });

  // ===================== Saving =====================

  // True when the saved timers couldn't be loaded: nothing is saved then, so
  // an empty list never replaces them on disk.
  let loadFailed = false;

  let saveTimer = null;
  function scheduleSave() {
    clearTimeout(saveTimer);
    if (loadFailed) return;
    saveTimer = setTimeout(function () {
      api.invoke(PLUGIN_ID, "save", { timers: timers, log: log, savedAt: Date.now() }).then(function (res) {
        if (res && res.ok === false) saveFailed(res.error);
      }, function (err) {
        console.error("[Time Tracker] save:", err);
        saveFailed();
      });
    }, 400);
  }

  // Shown when the timers couldn't be written, so a failed save isn't silent.
  function saveFailed(error) {
    if (!api.ui || typeof api.ui.notify !== "function") return;
    api.ui.notify({ type: PLUGIN_ID + "-save-failed", title: "Time Tracker: changes not saved",
      desc: error || "The timers couldn't be saved to disk." });
  }

  window.addEventListener("beforeunload", function () {
    if (loadFailed) return;
    if (!loaded) return;
    const now = Date.now();
    timers.forEach(function (t) { const was = !!t.runningSince; pauseTimer(t, now); if (was) recordSynced(t, now); });
    // Best effort: the window may be gone before the site answers. remoteRunning
    // stays set, so the next start stops any timer this didn't reach.
    timers.forEach(function (t) {
      const st = t.remoteRunning ? siteTimerOf(t, true) : null;
      if (st) { try { st.stop(remoteCtx(t)); } catch { /* closing anyway */ } }
    });
    clearTimeout(saveTimer);
    try { api.send(PLUGIN_ID, "save-sync", { timers: timers, log: log, savedAt: now }); } catch { /* closing anyway */ }
  });

  // ===================== Finding the open ticket =====================

  async function recordInWebview(webview) {
    if (!webview) return null;
    const site = api.sites.forWebview(webview);
    if (!site || !site.recordScript) return null;
    let rec;
    try { rec = await webview.executeJavaScript(site.recordScript); } catch { return null; }
    if (!rec || !rec.ticket) return null;
    let url = "";
    let title = "";
    try { url = webview.getURL(); } catch { /* tab gone */ }
    try { title = webview.getTitle() || ""; } catch { /* tab gone */ }
    if (typeof site.formatTitle === "function") {
      try { title = site.formatTitle(title); } catch { /* keep the raw title */ }
    }
    let link = url;
    if (typeof site.recordLink === "function") {
      try { link = site.recordLink(url) || url; } catch { /* keep the page URL */ }
    }
    return {
      siteId: site.id,
      siteName: site.shortName || site.name,
      key: String(rec.ticket).substring(0, 100),
      recordId: rec.id != null && /^\d{1,20}$/.test(String(rec.id)) ? String(rec.id) : "",
      kind: typeof rec.kind === "string" ? rec.kind : "",
      label: String(rec.label || rec.ticket).substring(0, 300),
      title: String(title).substring(0, 300),
      url: link,
    };
  }

  let detectSeq = 0;
  async function detectActive() {
    const seq = ++detectSeq;
    const active = api.browser.getActiveTab();
    const rec = active ? await recordInWebview(active.webview) : null;
    if (seq !== detectSeq) return;
    const changed = !sameRecord(current, rec) || (current && rec && current.title !== rec.title);
    current = rec;
    let touched = false;
    if (rec) {
      // Keep a timer's title and link fresh (the subject loads after the URL).
      const t = findTimer(rec);
      if (t && rec.title && (t.title !== rec.title || t.url !== rec.url)) {
        t.title = rec.title;
        t.url = rec.url || t.url;
        touched = true;
        scheduleSave();
      }
    }
    let autoStarted = false;
    if (changed && rec && loaded && settings.timeTrackerAutoStart === true) {
      const t = findTimer(rec);
      if (!t || !t.runningSince) { start(rec); autoStarted = true; }
    }
    // Starting already looks for a running site timer, so only look here when
    // nothing was started.
    if (changed && rec && loaded && !autoStarted && !sameRecord(rec, lastPickUpRecord)) pickUp(rec);
    else if (changed && !rec) lastPickUpRecord = null;
    // Only when something changed: rebuilding the panel every few seconds
    // jumps its scroll and can swallow a click.
    if (changed || touched) render();
  }

  let detectTimer = null;
  function scheduleDetect(delay) {
    clearTimeout(detectTimer);
    detectTimer = setTimeout(detectActive, delay == null ? 400 : delay);
  }

  const watched = new Map(); // webview → listener
  function watchWebview(webview) {
    if (!webview || watched.has(webview)) return;
    const onNav = function () {
      const active = api.browser.getActiveTab();
      if (active && active.webview === webview) scheduleDetect(600);
    };
    ["did-navigate", "did-navigate-in-page", "page-title-updated", "did-finish-load"].forEach(function (ev) {
      webview.addEventListener(ev, onNav);
    });
    watched.set(webview, onNav);
  }

  api.browser.getTabs().forEach(function (t) { watchWebview(t.webview); });
  api.events.on("tab:created", function (t) { watchWebview(t && t.webview); });
  api.events.on("tab:activated", function () { scheduleDetect(100); });
  api.events.on("tab:closed", function (t) {
    const wv = t && t.webview;
    const fn = wv && watched.get(wv);
    if (fn) {
      ["did-navigate", "did-navigate-in-page", "page-title-updated", "did-finish-load"].forEach(function (ev) {
        try { wv.removeEventListener(ev, fn); } catch { /* already gone */ }
      });
      watched.delete(wv);
    }
    scheduleDetect(100);
  });
  api.events.on("ticket:changed", function () { scheduleDetect(100); });
  api.sites.onRegistered(function () {
    scheduleDetect(300);
    if (loaded) stopStrayRemoteTimers();
  });

  // ===================== Timer actions =====================

  function findTimer(rec) {
    return timers.find(function (t) { return sameRecord(t, rec); }) || null;
  }

  // ===================== Site timers =====================
  // The site adapter's timeEntry.timer ({ name, get, start, stop }), when the
  // timer's record can have one. anyway: also when sync is off, to stop a
  // site timer started before it was turned off.
  function siteTimerOf(t, anyway) {
    if (!t || !t.recordId || (!anyway && !syncOn())) return null;
    const site = api.sites.get(t.siteId);
    const st = site && site.timeEntry && site.timeEntry.timer;
    return st && typeof st.start === "function" && typeof st.stop === "function" ? st : null;
  }

  // True when t's site timer is kept in step with this one (sync on and the
  // site has timers). The site's time entry already holds the time, so there is
  // nothing to log: such timers count as logged here.
  function isSynced(t) { return !!siteTimerOf(t); }

  // Time MSP++ keeps for a record is only for one day when synced: the site
  // starts each day on a new time entry, so a timer last used on an earlier day
  // starts again from zero instead of carrying that day's time over.
  function rollOverIfNewDay(t, now) {
    if (!t || t.runningSince || !t.lastActiveAt || !isSynced(t)) return;
    if (dayKey(t.lastActiveAt) === dayKey(now)) return;
    t.accumulatedMs = 0;
    t.syncedMinutes = 0;
    t.remoteEntryId = "";
    t.remoteRunning = false;
    t.lastActiveAt = new Date(now).toISOString();
  }

  // A synced timer's time is already in the site's time entry: mark it logged
  // here (the daily summary and Logged so far), counting only the minutes not
  // counted yet.
  function recordSynced(t, now) {
    if (!isSynced(t)) return;
    t.lastActiveAt = new Date(now).toISOString();
    const total = roundMinutes(elapsedMs(t, now), 1);
    const before = Number(t.syncedMinutes) || 0;
    if (total > before) {
      log.push(makeLogEntry(t, total - before, "site", "", now));
      t.syncedMinutes = total;
    }
    if (total > 0) {
      t.loggedMinutes = total;
      t.loggedAt = new Date(now).toISOString();
    }
  }

  // minutes: for a stop, the time this timer has, so the site's entry can be set
  // to it instead of counting up to whenever the stop arrives.
  function remoteCtx(t, minutes) {
    return {
      minutes: Number.isInteger(minutes) && minutes > 0 ? minutes : undefined,
      url: t.url,
      record: { ticket: t.key, kind: t.kind || "ticket", id: t.recordId, label: t.label },
      entryId: t.remoteEntryId || undefined,
      billable: t.billable !== false,
    };
  }

  // One site call at a time per timer, in order, so a quick Start then Pause
  // can't reach the site the other way round.
  const remoteQueue = new Map(); // timer id → promise
  function queueRemote(t, fn) {
    const prev = remoteQueue.get(t.id) || Promise.resolve();
    const next = prev.then(fn).catch(function (err) { console.error("[Time Tracker] site timer:", err); });
    remoteQueue.set(t.id, next);
    next.then(function () { if (remoteQueue.get(t.id) === next) remoteQueue.delete(t.id); });
    return next;
  }

  async function callSite(fn) {
    try { return (await fn()) || { error: "No answer." }; } catch (err) { return { error: err && err.message ? err.message : String(err) }; }
  }

  function remoteStart(t) {
    const st = siteTimerOf(t);
    if (!st) return;
    queueRemote(t, async function () {
      // Paused again, or already running there, by the time this runs.
      if (!t.runningSince || (t.remoteRunning && t.remoteEntryId)) return;
      const hadEntry = !!t.remoteEntryId;
      const res = await callSite(function () { return st.start(remoteCtx(t)); });
      if (res.ok && res.entryId) {
        t.remoteEntryId = String(res.entryId);
        t.remoteRunning = true;
        // The site didn't resume the entry this timer knew (it's from an earlier
        // day, or deleted): this is a new entry starting at zero, so the time
        // kept here for the old one doesn't carry over.
        if (hadEntry && !res.adopted && !res.resumed) {
          t.accumulatedMs = 0;
          t.syncedMinutes = 0;
        }
        if (res.adopted) {
          adoptRemoteTime(t, res.elapsedMs, Date.now());
          flash("Using your " + st.name + " timer that was already running on " + timerName(t) + ".", "ok");
        }
        // Paused while the site was starting it: stop it again.
        if (!t.runningSince) remoteStop(t);
      } else {
        flash("The timer is running here, but the " + st.name + " timer on " + timerName(t) + " didn't start: " + (res.error || "no answer."), "error");
      }
      scheduleSave();
      render();
    });
  }

  function remoteStop(t, then, minutes) {
    const st = siteTimerOf(t, true);
    if (!st) { if (then) then(); return Promise.resolve(); }
    return queueRemote(t, async function () {
      // Paused here but not linked to a site timer (it was started in the site
      // after this one, and hasn't been noticed yet): look for the agent's
      // running timer on the record, so Pause stops that one too.
      if (!t.runningSince && !(t.remoteRunning && t.remoteEntryId) && syncOn() && typeof st.get === "function") {
        const found = await callSite(function () { return st.get(remoteCtx(t)); });
        if (found.ok && found.mine && found.mine.id && !t.runningSince) {
          t.remoteEntryId = String(found.mine.id);
          t.remoteRunning = true;
        }
      }
      // Started again before this ran: leave the site's timer running.
      if (t.remoteRunning && t.remoteEntryId && (!t.runningSince || then)) {
        const res = await callSite(function () { return st.stop(remoteCtx(t, minutes)); });
        if (res.ok) {
          t.remoteRunning = false;
          if (res.gone) t.remoteEntryId = "";
        } else {
          flash("The timer is paused here, but the " + st.name + " timer on " + timerName(t) + " may still be running: " + (res.error || "no answer."), "error");
        }
      }
      if (then) then();
      scheduleSave();
      render();
    });
  }

  // Starts t, pauses the others if one at a time, and moves the site timers
  // to match. skipRemoteStart: t's site timer is already running (picked up).
  function startWithSync(t, now, skipRemoteStart) {
    const before = new Set(timers.filter(function (x) { return x.runningSince; }));
    rollOverIfNewDay(t, now);
    startTimer(timers, t, now, oneAtATime());
    if (isSynced(t)) t.lastActiveAt = new Date(now).toISOString();
    newlyPaused(before, timers).forEach(function (x) { recordSynced(x, now); remoteStop(x); });
    if (!skipRemoteStart) remoteStart(t);
  }

  // Opening a record: if the agent's timer is running on it in the site,
  // start this timer too (at the site's time if that's more). One call per
  // record opened, not repeated for a minute.
  const PICK_UP_CACHE_MS = 60000;
  const pickUpChecked = new Map(); // siteId|url|recordId → when
  let lastPickUpRecord = null;
  let othersRunning = null; // { siteId, key, count, name } for the open record
  // opts.watch: a repeat look at the record that's still open (see watchOpenRecord),
  // which also notices a site timer stopped or started since the last look.
  async function pickUp(rec, opts) {
    const watch = !!(opts && opts.watch);
    lastPickUpRecord = rec;
    if (!pickUpOn() || !rec.recordId) return;
    const site = api.sites.get(rec.siteId);
    const st = site && site.timeEntry && site.timeEntry.timer;
    if (!st || typeof st.get !== "function") return;
    const cacheKey = rec.siteId + "|" + hostOf(rec.url) + "|" + rec.recordId;
    const now = Date.now();
    for (const [k, at] of pickUpChecked) if (now - at > PICK_UP_CACHE_MS) pickUpChecked.delete(k);
    if (!watch && pickUpChecked.has(cacheKey)) return;
    const existing = findTimer(rec);
    if (existing && remoteQueue.has(existing.id)) return; // a start or stop is on its way to the site
    if (!watch && existing && existing.runningSince && existing.remoteRunning) return; // nothing new to learn
    pickUpChecked.set(cacheKey, now);
    const res = await callSite(function () {
      return st.get({ url: rec.url, record: { ticket: rec.key, kind: rec.kind || "ticket", id: rec.recordId, label: rec.label } });
    });
    if (!res.ok) {
      if (!res.skipped) console.warn("[Time Tracker] site timer lookup:", res.error);
      return;
    }
    othersRunning = res.others > 0 ? { siteId: rec.siteId, key: rec.key, count: res.others, name: st.name } : null;
    let t = findTimer(rec);
    if (res.mine && res.mine.id) {
      const alreadyLinked = t && t.remoteEntryId === String(res.mine.id) && t.remoteRunning && t.runningSince;
      if (!alreadyLinked) {
        if (!t) t = addTimer(rec, Date.now());
        rollOverIfNewDay(t, Date.now());
        t.remoteEntryId = String(res.mine.id);
        t.remoteRunning = true;
        const at = Date.now();
        adoptRemoteTime(t, res.mine.elapsedMs, at);
        if (!t.runningSince) {
          timers = [t].concat(timers.filter(function (x) { return x !== t; }));
          startWithSync(t, at, true);
        }
        flash("Picked up your " + st.name + " timer on " + timerName(t) + ".", "ok");
      }
    } else if (t && t.remoteRunning && t.remoteEntryId) {
      // Stopped in the site since: pause this one too.
      t.remoteRunning = false;
      if (t.runningSince) {
        pauseTimer(t, Date.now());
        recordSynced(t, Date.now());
        flash("Your " + st.name + " timer on " + timerName(t) + " was stopped there, so this timer is paused too.", "ok");
      }
    }
    scheduleSave();
    render();
  }

  // Watches the ticket that's open: the agent can start the site timer there
  // without leaving the tab, so look again now and then (and when MSP++ gets
  // focus back) instead of only when the ticket is opened. One lookup per
  // WATCH_MS, and only while MSP++ is the focused window and a ticket is open;
  // each is a single Freshservice request (API rate limits).
  const WATCH_MS = 30000;
  let lastWatch = 0;
  let watching = false;
  async function watchOpenRecord(force) {
    if (watching || !loaded || !pickUpOn() || !document.hasFocus()) return;
    const now = Date.now();
    if (!force && now - lastWatch < WATCH_MS) return;
    watching = true;
    try {
      const active = api.browser.getActiveTab();
      const rec = active ? await recordInWebview(active.webview) : null;
      if (!rec || !rec.recordId) return;
      lastWatch = Date.now();
      await pickUp(rec, { watch: true });
    } finally {
      watching = false;
    }
  }
  setInterval(function () { watchOpenRecord(false); }, WATCH_MS / 2);
  window.addEventListener("focus", function () { watchOpenRecord(false); });

  // After a crash, or a close the site didn't hear about in time, a site
  // timer MSP++ started may still be running while this one is paused.
  function stopStrayRemoteTimers() {
    timers.forEach(function (t) {
      if (t.remoteRunning && !t.runningSince && !remoteQueue.has(t.id) && siteTimerOf(t, true)) remoteStop(t);
    });
  }

  function addTimer(rec, now) {
    const t = {
      id: newId(),
      siteId: rec.siteId,
      siteName: rec.siteName,
      key: rec.key,
      recordId: rec.recordId,
      kind: rec.kind,
      label: rec.label,
      title: rec.title,
      url: rec.url,
      accumulatedMs: 0,
      runningSince: null,
      createdAt: new Date(now).toISOString(),
      note: "",
      billable: settings.timeTrackerBillable !== false,
      loggedAt: null,
      loggedMinutes: 0,
      remoteEntryId: "",
      remoteRunning: false,
    };
    timers = [t].concat(timers);
    timers = pruneTimers(timers, MAX_TIMERS);
    return t;
  }

  function start(rec) {
    const now = Date.now();
    let t = findTimer(rec);
    if (!t) {
      t = {
        id: newId(),
        siteId: rec.siteId,
        siteName: rec.siteName,
        key: rec.key,
        recordId: rec.recordId,
        kind: rec.kind,
        label: rec.label,
        title: rec.title,
        url: rec.url,
        accumulatedMs: 0,
        runningSince: null,
        createdAt: new Date(now).toISOString(),
        note: "",
        billable: settings.timeTrackerBillable !== false,
        loggedAt: null,
        loggedMinutes: 0,
        remoteEntryId: "",
        remoteRunning: false,
      };
    }
    timers = [t].concat(timers.filter(function (x) { return x !== t; }));
    startWithSync(t, now);
    timers = pruneTimers(timers, MAX_TIMERS);
    scheduleSave();
    render();
  }

  function pause(t) {
    pauseTimer(t, Date.now());
    recordSynced(t, Date.now());
    remoteStop(t);
    scheduleSave();
    render();
  }

  function resume(t) {
    startWithSync(t, Date.now());
    scheduleSave();
    render();
  }

  function adjust(t, delta) {
    adjustTimer(t, delta, Date.now());
    if (logDraft && logDraft.id === t.id) logDraft.time = formatHM(roundMinutes(elapsedMs(t, Date.now()), roundTo()));
    scheduleSave();
    render();
  }

  async function remove(t) {
    if (logBusy && openLogId === t.id) return;
    const ms = elapsedMs(t, Date.now());
    if (ms >= 60000 && !isSynced(t)) {
      const ok = await api.ui.confirm("Delete the timer for " + timerName(t) + "? It has " + formatClock(ms) + " that hasn't been logged.");
      if (!ok) return;
    }
    pauseTimer(t, Date.now());
    remoteStop(t);
    timers = timers.filter(function (x) { return x !== t; });
    if (openLogId === t.id) closeLog();
    scheduleSave();
    render();
  }

  // A timer "Clear logged" removes: logged with nothing new on it, or synced and not running.
  function isClearable(t) {
    if (t.runningSince) return false;
    return isSynced(t) ? true : !!t.loggedAt && !t.accumulatedMs;
  }

  function clearLogged() {
    timers = timers.filter(function (t) { return !isClearable(t); });
    scheduleSave();
    render();
  }

  function openLog(t) {
    openLogId = t.id;
    logDraft = {
      id: t.id,
      time: formatHM(roundMinutes(elapsedMs(t, Date.now()), roundTo())),
      note: t.note || "",
      billable: t.billable !== false,
      status: "",
      statusKind: "",
    };
    render();
    const box = panel.querySelector('.tmr-log textarea');
    if (box) box.focus();
  }

  function closeLog() {
    if (logBusy) return;
    openLogId = null;
    logDraft = null;
    render();
  }

  // how "site": the site's time entry was saved (and finished the site timer's
  // entry, if any). "marked": logged some other way, so a site timer is stopped
  // and left as it is.
  function markLogged(t, minutes, how, note) {
    const now = Date.now();
    log.push(makeLogEntry(t, minutes, how, note, now));
    pauseTimer(t, now);
    if (how === "site") {
      t.remoteEntryId = "";
      t.remoteRunning = false;
    } else if (t.remoteEntryId) {
      remoteStop(t, function () { t.remoteEntryId = ""; t.remoteRunning = false; });
    }
    t.accumulatedMs = 0;
    t.loggedMinutes = (t.loggedMinutes || 0) + minutes;
    t.loggedAt = new Date().toISOString();
    t.note = "";
    scheduleSave();
  }

  function draftMinutes() {
    const m = parseDuration(logDraft && logDraft.time);
    return m != null && m >= 1 && m <= MAX_LOG_MINUTES ? m : null;
  }

  // The tab to hand the site adapter: the active tab when it shows this
  // timer's site and host, else any tab that does (see pickTimerWebview).
  function webviewForTimer(t) {
    const active = api.browser.getActiveTab();
    const all = api.browser.getTabs();
    const ordered = (active ? [active] : []).concat(all.filter(function (x) { return !active || x.id !== active.id; }));
    const tabs = ordered.map(function (x) {
      const site = x.webview ? api.sites.forWebview(x.webview) : null;
      let url = "";
      try { url = x.webview.getURL() || ""; } catch { /* not attached */ }
      return { webview: x.webview, siteId: site ? site.id : "", url: url };
    });
    return pickTimerWebview(t, tabs);
  }

  async function logToSite(t) {
    const site = api.sites.get(t.siteId);
    const minutes = draftMinutes();
    if (!site || !site.timeEntry || minutes == null || logBusy) return;
    // Taken now: the form can't change while the entry is saved (it's
    // disabled), and the result is recorded with what was sent.
    const note = logDraft.note;
    const billable = logDraft.billable;
    const webview = webviewForTimer(t);
    // The timer's own link decides the host (and so the account) the time goes
    // to; a tab elsewhere must not redirect it.
    let url = t.url;
    if (!url && webview) {
      try { url = webview.getURL() || ""; } catch { /* no link at all */ }
    }
    logBusy = true;
    logDraft.status = "Saving…";
    logDraft.statusKind = "";
    render();
    // A site timer still being started or stopped: let that finish first, so
    // the entry it made is the one finished here.
    if (remoteQueue.has(t.id)) await remoteQueue.get(t.id);
    let res;
    try {
      res = await site.timeEntry.log({
        webview: webview,
        url: url,
        record: { ticket: t.key, kind: t.kind || "ticket", id: t.recordId, label: t.label },
        minutes: minutes,
        note: note,
        billable: site.timeEntry.billable ? billable : undefined,
        startedAt: t.createdAt,
        entryId: t.remoteEntryId || undefined,
        timerRunning: t.remoteRunning === true,
      });
    } catch (err) {
      res = { error: err && err.message ? err.message : String(err) };
    }
    logBusy = false;
    if (res && res.ok) {
      markLogged(t, minutes, "site", note);
      if (openLogId === t.id) {
        openLogId = null;
        logDraft = null;
      }
      flash(res.message || ("Logged " + formatHM(minutes) + " on " + timerName(t) + "."), "ok");
      render();
    } else {
      if (logDraft) {
        logDraft.status = ((res && res.error) || "The time wasn't logged.") +
          " If you're not sure whether it went through, check the ticket before trying again, or copy it instead.";
        logDraft.statusKind = "error";
      }
      render();
    }
  }

  async function copyLog(t) {
    const minutes = draftMinutes();
    if (minutes == null) return;
    try {
      await navigator.clipboard.writeText(buildCopyText(t, minutes, logDraft.note));
      setLogStatus("Copied. Paste it into the time entry, then choose Mark logged.", "ok");
    } catch {
      setLogStatus("Couldn't copy to the clipboard.", "error");
    }
  }

  function markLoggedFromForm(t) {
    const minutes = draftMinutes();
    if (minutes == null || logBusy) return;
    markLogged(t, minutes, "marked", logDraft.note);
    openLogId = null;
    logDraft = null;
    flash("Marked " + formatHM(minutes) + " as logged on " + timerName(t) + ".", "ok");
    render();
  }

  // ===================== UI =====================

  const sidePanelTab = api.ui.addSidePanelTab({
    id: PLUGIN_ID,
    label: "Time",
    icon: "⏱",
    title: "Time Tracker: time the ticket you're working on and log it",
    order: 40,
  });
  const panel = sidePanelTab.element;
  panel.classList.add("tmr-panel");

  function h(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        const v = attrs[k];
        if (v == null || v === false) return;
        if (k === "className") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? "" : String(v));
      });
    }
    (children || []).forEach(function (c) {
      if (c == null || c === false) return;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return el;
  }

  function button(label, cls, title, onClick, disabled) {
    return h("button", { type: "button", className: "btn btn-small " + cls, title: title, onclick: onClick, disabled: !!disabled }, [label]);
  }

  let flashMsg = null;
  let flashTimer = null;
  function flash(text, kind) {
    flashMsg = { text: text, kind: kind };
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { flashMsg = null; render(); }, 8000);
  }

  function setLogStatus(text, kind) {
    if (!logDraft) return;
    logDraft.status = text;
    logDraft.statusKind = kind;
    const el = panel.querySelector(".tmr-log-status");
    if (el) {
      el.textContent = text;
      el.className = "tmr-log-status" + (kind ? " tmr-" + kind : "");
    }
  }

  function renderCurrent() {
    const box = h("div", { className: "tmr-current" });
    if (!current) {
      box.appendChild(h("div", { className: "tmr-current-empty" }, [
        "Open a ticket in the active tab to time it.",
      ]));
      return box;
    }
    const t = findTimer(current);
    const running = !!(t && t.runningSince);
    box.appendChild(h("div", { className: "tmr-current-label" }, [timerName(current)]));
    if (current.title) box.appendChild(h("div", { className: "tmr-current-title", title: current.title }, [current.title]));
    const row = h("div", { className: "tmr-current-row" }, [
      h("span", { className: "tmr-clock tmr-clock-big" + (running ? " tmr-running" : ""), "data-timer": t ? t.id : "" },
        [formatClock(t ? elapsedMs(t, Date.now()) : 0)]),
    ]);
    const buttons = h("div", { className: "tmr-buttons" });
    if (running) buttons.appendChild(button("Pause", "btn-secondary", "Pause this ticket's timer", function () { pause(t); }));
    else buttons.appendChild(button(t && t.accumulatedMs ? "Resume" : "Start", "btn-primary", "Start timing this ticket", function () { start(current); }));
    if (t) {
      buttons.appendChild(button("−" + ADJUST_MINUTES, "btn-secondary", "Take " + ADJUST_MINUTES + " minutes off", function () { adjust(t, -ADJUST_MINUTES); }));
      buttons.appendChild(button("+" + ADJUST_MINUTES, "btn-secondary", "Add " + ADJUST_MINUTES + " minutes", function () { adjust(t, ADJUST_MINUTES); }));
      if (!isSynced(t)) buttons.appendChild(button(logLabel(shortLog), "btn-secondary tmr-log-btn", "Log this time on the ticket", function () { openLog(t); }, elapsedMs(t, Date.now()) === 0));
    }
    row.appendChild(buttons);
    box.appendChild(row);
    if (t && isSynced(t) && elapsedMs(t, Date.now()) > 0) {
      box.appendChild(h("div", { className: "tmr-muted" }, ["Kept in step with the " + siteTimerOf(t).name + " time entry, so there's nothing to log."]));
    } else if (t && t.loggedMinutes) {
      box.appendChild(h("div", { className: "tmr-muted" }, ["Logged so far: " + formatHM(t.loggedMinutes)]));
    }
    if (othersRunning && othersRunning.siteId === current.siteId && othersRunning.key === current.key) {
      box.appendChild(h("div", { className: "tmr-muted" }, [
        othersRunning.count === 1 ? "Another agent has a " + othersRunning.name + " timer running on this ticket."
          : othersRunning.count + " other agents have " + othersRunning.name + " timers running on this ticket.",
      ]));
    }
    return box;
  }

  function renderLogForm(t) {
    const site = api.sites.get(t.siteId);
    const te = site && site.timeEntry;
    const form = h("div", { className: "tmr-log" });
    const minutes = draftMinutes();

    const timeInput = h("input", {
      type: "text", className: "settings-text-input tmr-log-time", value: logDraft.time,
      placeholder: "h:mm", "aria-label": "Time to log", spellcheck: "false", autocomplete: "off", maxlength: "12",
    });
    const hint = h("span", { className: "tmr-muted tmr-log-hint" }, [minutes != null ? "= " + decimalHours(minutes) + " h" : "Enter h:mm, e.g. 0:45"]);
    timeInput.addEventListener("input", function () {
      logDraft.time = timeInput.value;
      const m = draftMinutes();
      hint.textContent = m != null ? "= " + decimalHours(m) + " h" : "Enter h:mm, e.g. 0:45";
      form.querySelectorAll(".tmr-needs-time").forEach(function (b) { b.disabled = m == null || logBusy; });
    });
    form.appendChild(h("div", { className: "tmr-log-row" }, [h("label", { className: "tmr-log-label" }, ["Time"]), timeInput, hint]));

    const note = h("textarea", {
      className: "tmr-log-note", rows: "3", maxlength: String(MAX_NOTE),
      placeholder: "What you did (goes in the time entry's note)",
    });
    note.value = logDraft.note;
    note.addEventListener("input", function () {
      logDraft.note = note.value;
      t.note = note.value;
      scheduleSave();
    });
    form.appendChild(note);

    if (te && te.billable) {
      const cb = h("input", { type: "checkbox", checked: logDraft.billable });
      cb.addEventListener("change", function () { logDraft.billable = cb.checked; t.billable = cb.checked; scheduleSave(); });
      form.appendChild(h("label", { className: "tmr-log-check" }, [cb, " Billable"]));
    }

    const actions = h("div", { className: "tmr-buttons" });
    if (te) {
      const b = button(te.label, "btn-primary tmr-needs-time", "Send this time to " + (site.name || "the site"), function () { logToSite(t); }, minutes == null || logBusy);
      actions.appendChild(b);
    }
    actions.appendChild(button("📋 Copy", "btn-secondary tmr-needs-time", "Copy the time and note", function () { copyLog(t); }, minutes == null || logBusy));
    actions.appendChild(button("Mark logged", "btn-secondary tmr-needs-time", "You logged it yourself: reset this timer", function () { markLoggedFromForm(t); }, minutes == null || logBusy));
    actions.appendChild(button("Cancel", "btn-secondary", null, closeLog, logBusy));
    if (logBusy) {
      timeInput.disabled = true;
      note.disabled = true;
    }
    form.appendChild(actions);
    if (!te) {
      form.appendChild(h("div", { className: "tmr-muted" }, [
        (site ? site.name : "This site") + " can't take time entries from MSP++ yet, so copy the time and paste it in.",
      ]));
    }
    form.appendChild(h("div", { className: "tmr-log-status" + (logDraft.statusKind ? " tmr-" + logDraft.statusKind : ""), "aria-live": "polite" }, [logDraft.status || ""]));
    return form;
  }

  // ---- The daily summary ----

  function dayLabel(key) {
    const today = dayKey(new Date());
    if (key === today) return "today";
    if (key === shiftDay(today, -1)) return "yesterday";
    const p = key.split("-").map(Number);
    return "on " + new Date(p[0], p[1] - 1, p[2]).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  }

  function moveSummaryDay(n) {
    const today = dayKey(new Date());
    const next = shiftDay(summaryDay || today, n);
    summaryDay = next >= today ? null : next;
    expandedTickets.clear();
    render();
  }

  async function copySummary(summary, label) {
    try {
      await navigator.clipboard.writeText(buildSummaryText(summary, label));
      flash("Copied the summary of time logged " + label + ".", "ok");
    } catch {
      flash("Couldn't copy to the clipboard.", "error");
    }
    render();
  }

  // Saves the day's or the week's (Monday to Sunday) log entries as a CSV file.
  async function exportCsv(key, week) {
    const from = week ? weekStart(key) : key;
    const to = week ? shiftDay(from, 6) : key;
    const csv = buildCsv(log, from, to);
    if (csv.split("\r\n").length <= 2) { flash("Nothing was logged " + (week ? "that week." : "that day."), "error"); render(); return; }
    try {
      const res = await api.invoke(PLUGIN_ID, "save-csv", { csv: csv, name: "time-" + (week ? "week-of-" + from : key) + ".csv" });
      if (res && res.saved) flash("Saved " + res.path, "ok");
    } catch (err) {
      flash("Couldn't save the file: " + (err && err.message || err), "error");
    }
    render();
  }

  async function removeLogEntry(e) {
    const ok = await api.ui.confirm("Take " + formatHM(e.minutes) + " on " + timerName(e) + " out of the summary? " +
      "This only changes MSP++'s summary, not the time entry on the site.");
    if (!ok) return;
    log = log.filter(function (x) { return x !== e; });
    scheduleSave();
    render();
  }

  function renderSummary() {
    const today = dayKey(new Date());
    const key = summaryDay || today;
    const label = dayLabel(key);
    const summary = summarizeDay(log, key);
    const box = h("div", { className: "tmr-summary" });

    const toggle = h("button", {
      type: "button", className: "tmr-summary-toggle", "aria-expanded": summaryOpen ? "true" : "false",
      title: summaryOpen ? "Hide the summary" : "Show the summary",
      onclick: function () { summaryOpen = !summaryOpen; render(); },
    }, [h("span", { className: "tmr-caret" }, [summaryOpen ? "▾" : "▸"]), " Logged " + label]);
    box.appendChild(h("div", { className: "tmr-summary-header" }, [
      toggle,
      h("span", { className: "tmr-summary-total tmr-clock", title: decimalHours(summary.totalMinutes) + " h" }, [formatHM(summary.totalMinutes)]),
    ]));
    if (!summaryOpen) return box;

    box.appendChild(h("div", { className: "tmr-summary-nav" }, [
      button("‹", "btn-secondary", "The day before", function () { moveSummaryDay(-1); }),
      h("span", { className: "tmr-muted tmr-summary-day" }, [
        new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)))
          .toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }),
      ]),
      button("›", "btn-secondary", "The day after", function () { moveSummaryDay(1); }, key >= today),
      key !== today ? button("Today", "btn-secondary", "Back to today", function () { summaryDay = null; expandedTickets.clear(); render(); }) : null,
      h("span", { className: "tmr-spacer" }),
      button("📋 Copy", "btn-secondary", "Copy the summary: the time per ticket, with the notes", function () { copySummary(summary, label); }, !summary.tickets.length),
      button("⬇ Day CSV", "btn-secondary", "Save this day's entries as a CSV file", function () { exportCsv(key, false); }, !summary.tickets.length),
      button("⬇ Week CSV", "btn-secondary", "Save the entries of this day's week (Monday to Sunday) as a CSV file", function () { exportCsv(key, true); }),
    ]));

    if (!summary.tickets.length) {
      box.appendChild(h("div", { className: "tmr-muted tmr-summary-empty" }, [
        key === today ? "Nothing logged yet today. Time shows up here when you log it or mark it logged." : "Nothing was logged that day.",
      ]));
      return box;
    }

    summary.tickets.forEach(function (t) {
      const id = (t.siteId || "") + "|" + t.key;
      const open = expandedTickets.has(id);
      const name = t.url
        ? h("a", { href: "#", className: "tmr-row-label", title: "Open " + timerName(t), onclick: function (ev) { ev.preventDefault(); api.browser.newTab(t.url); } }, [timerName(t)])
        : h("span", { className: "tmr-row-label" }, [timerName(t)]);
      const row = h("div", { className: "tmr-summary-row" });
      row.appendChild(h("div", { className: "tmr-row-main" }, [
        h("button", {
          type: "button", className: "tmr-summary-expand", "aria-expanded": open ? "true" : "false",
          title: open ? "Hide the entries" : "Show the entries",
          onclick: function () { if (open) expandedTickets.delete(id); else expandedTickets.add(id); render(); },
        }, [open ? "▾" : "▸"]),
        h("div", { className: "tmr-row-text" }, [
          name,
          t.title ? h("div", { className: "tmr-row-title", title: t.title }, [t.title]) : null,
        ]),
        h("span", { className: "tmr-clock", title: decimalHours(t.minutes) + " h" + (t.entries.length > 1 ? " in " + t.entries.length + " entries" : "") }, [formatHM(t.minutes)]),
      ]));
      if (open) {
        t.entries.forEach(function (e) {
          const time = new Date(e.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
          row.appendChild(h("div", { className: "tmr-summary-entry" }, [
            h("span", { className: "tmr-muted tmr-summary-entry-time", title: e.how === "site" ? "Sent to the site" : "Marked logged" }, [time]),
            h("span", { className: "tmr-summary-entry-note" + (e.note ? "" : " tmr-muted"), title: e.note || null }, [e.note || (e.how === "site" ? "Sent to the site" : "Marked logged")]),
            h("span", { className: "tmr-clock tmr-muted" }, [formatHM(e.minutes)]),
            h("button", { type: "button", className: "tmr-summary-remove", title: "Take this out of the summary", "aria-label": "Take this out of the summary", onclick: function () { removeLogEntry(e); } }, ["✕"]),
          ]));
        });
      }
      box.appendChild(row);
    });
    return box;
  }

  const FILTER_KEY = "msp-time-tracker-list-filters";
  const listFilters = { runningOnly: false, currentOnly: false };
  try {
    const saved = JSON.parse(localStorage.getItem(FILTER_KEY) || "{}");
    listFilters.runningOnly = saved.runningOnly === true;
    listFilters.currentOnly = saved.currentOnly === true;
  } catch { /* nothing saved */ }

  function setListFilter(key, on) {
    listFilters[key] = !!on;
    try { localStorage.setItem(FILTER_KEY, JSON.stringify(listFilters)); } catch { /* storage unavailable */ }
    render();
  }

  function filterBox(key, text, title) {
    return h("label", { className: "tmr-filter", title: title }, [
      h("input", { type: "checkbox", className: "tmr-filter-" + key, checked: listFilters[key], onchange: function (e) { setListFilter(key, e.target.checked); } }),
      " " + text,
    ]);
  }

  function renderRow(t) {
    const running = !!t.runningSince;
    const ms = elapsedMs(t, Date.now());
    const isCurrent = sameRecord(t, current);
    const row = h("div", { className: "tmr-row" + (running ? " tmr-row-running" : "") + (isCurrent ? " tmr-row-current" : "") });
    const name = t.url
      ? h("a", { href: "#", className: "tmr-row-label", title: "Open " + timerName(t), onclick: function (e) { e.preventDefault(); api.browser.newTab(t.url); } }, [timerName(t)])
      : h("span", { className: "tmr-row-label" }, [timerName(t)]);
    row.appendChild(h("div", { className: "tmr-row-main" }, [
      h("div", { className: "tmr-row-text" }, [
        name,
        t.title ? h("div", { className: "tmr-row-title", title: t.title }, [t.title]) : null,
        t.remoteRunning ? h("div", { className: "tmr-muted tmr-remote", title: "The timer on this ticket in the site is running too" }, [
          "⟳ " + ((siteTimerOf(t, true) || {}).name || t.siteName || "Site") + " timer running",
        ]) : null,
        t.loggedAt && !isSynced(t) ? h("div", { className: "tmr-muted" }, [
          "Logged " + formatHM(t.loggedMinutes) + " · last " + new Date(t.loggedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" }),
        ]) : null,
      ]),
      h("span", { className: "tmr-clock" + (running ? " tmr-running" : ""), "data-timer": t.id }, [formatClock(ms)]),
    ]));
    const actions = h("div", { className: "tmr-buttons tmr-row-actions" }, [
      running
        ? button("Pause", "btn-secondary", "Pause this timer", function () { pause(t); })
        : button(ms ? "Resume" : "Start", "btn-secondary", ms ? "Resume this timer" : "Start this timer", function () { resume(t); }),
      isSynced(t) ? null : button(logLabel(shortLog), "btn-secondary tmr-log-btn", "Log this time on the ticket", function () { openLog(t); }, ms === 0),
      button("🗑", "btn-secondary", "Delete this timer", function () { remove(t); }),
    ]);
    row.appendChild(actions);
    if (openLogId === t.id && logDraft && !isSynced(t)) row.appendChild(renderLogForm(t));
    return row;
  }

  // ===================== Bar strip =====================
  //
  // With "Show the running timer in the bar" on, the most recently started
  // running timer shows in the bar above the tabs, beside the Metrics Bar. It
  // reads Date.now() against the timer's start, so nothing is polled; the clock
  // ticks once a second only while the slot shows.

  const stripSlot = typeof api.ui.addStripSlot === "function"
    ? api.ui.addStripSlot({ id: "time-tracker", label: "Running timer", order: 20, minWidth: 200, defaultWeight: 1 })
    : null;
  let stripClock = null;
  let stripTimer = null;

  function barOn() { return settings.timeTrackerShowInBar === true; }

  // Switches to the tab that has the timer's ticket open, or opens it.
  function openTimerTab(t) {
    const open = api.browser.getTabs().find(function (x) { return t.url && x.url === t.url; });
    if (open && api.browser.activateTab(open.id)) return;
    if (t.url) api.browser.newTab(t.url);
  }

  function renderStrip() {
    if (!stripSlot) return;
    const t = loaded && barOn() ? latestRunning(timers) : null;
    stripClock = null;
    stripTimer = t;
    stripSlot.element.textContent = "";
    if (!t) { stripSlot.setVisible(false); return; }
    const others = timers.filter(function (x) { return x.runningSince && x !== t; }).length;
    stripClock = h("span", { className: "tmr-strip-clock tmr-clock" }, [formatClock(elapsedMs(t, Date.now()))]);
    const label = t.url
      ? h("a", { href: "#", className: "tmr-strip-label", title: "Go to " + timerName(t), onclick: function (e) { e.preventDefault(); openTimerTab(t); } }, [timerName(t)])
      : h("span", { className: "tmr-strip-label" }, [timerName(t)]);
    stripSlot.element.appendChild(h("div", { className: "tmr-strip" }, [
      h("span", { className: "tmr-strip-icon", "aria-hidden": "true" }, ["⏱"]),
      label,
      stripClock,
      others ? h("span", { className: "tmr-muted", title: others + " other timer" + (others === 1 ? "" : "s") + " running" }, ["+" + others]) : null,
      button("Pause", "btn-secondary tmr-strip-pause", "Pause this timer", function () { pause(t); }),
    ]));
    stripSlot.setVisible(true);
  }

  setInterval(function () {
    if (stripClock && stripTimer && stripTimer.runningSince) stripClock.textContent = formatClock(elapsedMs(stripTimer, Date.now()));
  }, 1000);

  // The Log button says "Log to Ticket" while the buttons beside it fit on one
  // line, and "Log" when they would wrap. Looked at after each render (layout
  // is only known then); a wider panel gets the long label tried again.
  let fitWidth = 0;
  let fitting = false;
  function fitLogButtons() {
    if (fitting) return;
    const groups = Array.prototype.slice.call(panel.querySelectorAll(".tmr-buttons")).filter(function (g) { return g.querySelector(".tmr-log-btn"); });
    if (!groups.length) return;
    const width = panel.clientWidth || 0;
    const wraps = groups.some(function (g) {
      return rowWraps(Array.prototype.map.call(g.children, function (b) { return b.offsetTop; }));
    });
    let want = shortLog;
    if (!shortLog && wraps) { want = true; fitWidth = width; }
    else if (shortLog && width > fitWidth + 8) want = false; // roomier now: try the long label again
    if (want === shortLog) return;
    shortLog = want;
    fitting = true;
    try { render(); } finally { fitting = false; }
  }
  if (typeof ResizeObserver === "function") {
    let lastW = 0;
    new ResizeObserver(function () {
      const w = panel.clientWidth || 0;
      if (w && w !== lastW) { lastW = w; if (loaded && sidePanelTab.isActive()) render(); }
    }).observe(panel);
  }

  // Time on the timers that still needs logging: synced timers have none.
  function unloggedMs(now) {
    return timers.reduce(function (sum, t) { return isSynced(t) ? sum : sum + elapsedMs(t, now); }, 0);
  }

  function render() {
    renderStrip();
    if (!loaded) return;
    const focused = document.activeElement;
    const focusClass = focused && panel.contains(focused) ? focused.className : null;
    const caret = focused && typeof focused.selectionStart === "number" ? [focused.selectionStart, focused.selectionEnd] : null;

    panel.textContent = "";
    const now = Date.now();
    const unlogged = unloggedMs(now);
    panel.appendChild(h("div", { className: "tmr-header" }, [
      h("span", { className: "tmr-title" }, ["Time Tracker"]),
      h("span", { className: "tmr-muted", title: "Time on all timers that hasn't been logged yet" }, ["Unlogged ", h("span", { className: "tmr-total" }, [formatClock(unlogged)])]),
    ]));
    if (flashMsg) panel.appendChild(h("div", { className: "tmr-flash tmr-" + flashMsg.kind, "aria-live": "polite" }, [flashMsg.text]));
    panel.appendChild(renderCurrent());
    panel.appendChild(renderSummary());

    const list = h("div", { className: "tmr-list" });
    const runningCount = timers.filter(function (t) { return t.runningSince; }).length;
    const hasLogged = timers.some(isClearable);
    list.appendChild(h("div", { className: "tmr-list-header" }, [
      h("span", null, ["Timers", runningCount ? h("span", { className: "tmr-running-count", title: "Timers running now" }, [" · " + runningCount + " running"]) : null]),
      hasLogged ? button("Clear logged", "btn-secondary", "Remove timers that are logged and have no new time", clearLogged) : null,
    ]));
    if (timers.length) {
      list.appendChild(h("div", { className: "tmr-filters" }, [
        filterBox("runningOnly", "Running only", "Hide timers that aren't running"),
        filterBox("currentOnly", "This ticket only", "Hide timers for any ticket other than the one that's open"),
      ]));
    }
    const shown = filterTimers(timers, listFilters, current);
    if (!timers.length) list.appendChild(h("div", { className: "tmr-muted tmr-empty" }, ["No timers yet."]));
    else if (!shown.length) list.appendChild(h("div", { className: "tmr-muted tmr-empty" }, ["No timers match. Untick a box above to see the rest."]));
    runningFirst(shown).forEach(function (t) { list.appendChild(renderRow(t)); });
    panel.appendChild(list);

    fitLogButtons();

    // Put the cursor back where it was if a re-render replaced the focused field.
    if (focusClass) {
      const again = panel.querySelector("." + String(focusClass).split(/\s+/).filter(Boolean).join("."));
      if (again) {
        again.focus();
        if (caret && typeof again.setSelectionRange === "function") {
          try { again.setSelectionRange(caret[0], caret[1]); } catch { /* not a text field */ }
        }
      }
    }
  }

  // Ticks the clocks once a second while a timer runs and the tab is showing.
  setInterval(function () {
    if (!loaded || !sidePanelTab.isActive()) return;
    if (!timers.some(function (t) { return t.runningSince; })) return;
    const now = Date.now();
    panel.querySelectorAll(".tmr-clock[data-timer]").forEach(function (el) {
      const t = timers.find(function (x) { return x.id === el.getAttribute("data-timer"); });
      if (t) el.textContent = formatClock(elapsedMs(t, now));
    });
    const total = panel.querySelector(".tmr-total");
    if (total) total.textContent = formatClock(unloggedMs(now));
  }, 1000);

  // Time the computer spends asleep isn't work: timers don't fire while it
  // sleeps, so a heartbeat that comes back very late means it was asleep, and
  // running timers leave that stretch out.
  const HEARTBEAT_MS = 30000;
  const SLEEP_THRESHOLD_MS = 5 * 60000;
  const HEARTBEAT_EVENT_WAIT_MS = 5000;
  // Pauses the running timers as of `at` (and stops their site timers) for sleep.
  function pauseAllForSleep(at, onlyStartedBy) {
    if (!loaded) return;
    const paused = pauseForSleep(timers, at, onlyStartedBy);
    if (!paused.length) return;
    // The computer may not be back online for hours: record the time as of the
    // sleep, and send it with the stop so the site's timer doesn't count the sleep.
    paused.forEach(function (t) {
      recordSynced(t, at);
      remoteStop(t, undefined, Math.max(1, roundMinutes(t.accumulatedMs, 1)));
    });
    scheduleSave();
    flash(paused.length === 1
      ? "Paused " + timerName(paused[0]) + " when the computer went to sleep."
      : "Paused " + paused.length + " timers when the computer went to sleep.", "ok");
    render();
  }

  // App 0.8.20 and later tell plugins when the computer goes to sleep, so the
  // timers stop at that moment (and the site timers with them). Older apps fall
  // back to the heartbeat below, which notices a long gap after waking.
  if (api.power && api.power.supported && api.events && typeof api.events.on === "function") {
    api.events.on("power:suspend", function (e) {
      if (settings.timeTrackerPauseOnSleep === false) return;
      const at = e && Number(e.at);
      pauseAllForSleep(Number.isFinite(at) && at > 0 ? Math.min(at, Date.now()) : Date.now());
    });
  }

  let lastBeat = Date.now();
  setInterval(function () {
    const now = Date.now();
    const gap = sleepGapMs(lastBeat, now, HEARTBEAT_MS, SLEEP_THRESHOLD_MS);
    const beforeSleep = lastBeat;
    lastBeat = now;
    if (!gap || !loaded) return;
    if (settings.timeTrackerPauseOnSleep !== false) {
      // The computer slept without a power:suspend event (an older app): pause
      // as of the last beat before it slept.
      // With power events the suspend event knows the real sleep time, so give it
      // a few seconds to arrive first (it finds nothing left to pause here).
      if (api.power && api.power.supported) setTimeout(function () { pauseAllForSleep(beforeSleep, beforeSleep); }, HEARTBEAT_EVENT_WAIT_MS);
      else pauseAllForSleep(beforeSleep);
      return;
    }
    let any = false;
    timers.forEach(function (t) {
      if (t.runningSince) { t.runningSince = Math.min(now, t.runningSince + gap); any = true; }
    });
    if (!any) return;
    scheduleSave();
    flash("Left out " + formatHM(Math.round(gap / 60000)) + " while the computer was asleep.", "ok");
    render();
  }, HEARTBEAT_MS);

  // Saves running timers once a minute, so a crash loses at most a minute.
  setInterval(function () {
    if (loaded && timers.some(function (t) { return t.runningSince; })) scheduleSave();
  }, 60000);

  // Single-page sites don't always fire navigation events; look again now and
  // then while the tab is showing.
  setInterval(function () {
    if (sidePanelTab.isActive()) detectActive();
  }, 5000);

  sidePanelTab.onShow(function () { render(); scheduleDetect(0); });

  if (typeof api.ui.addTabMenuItem === "function") {
    api.ui.addTabMenuItem({
      id: "time-tracker-start",
      icon: "⏱",
      label: "Start Timer for This Ticket",
      isVisible: function (tab) {
        const site = api.sites.forUrl(tab.url);
        return !!(site && site.recordScript);
      },
      onClick: async function (tab) {
        const rec = await recordInWebview(tab.webview);
        if (!rec) {
          api.ui.notify({ type: "time-tracker", title: "No ticket found", desc: "That tab isn't showing a ticket the timer can use." });
          return;
        }
        start(rec);
        sidePanelTab.activate();
      },
    });
  }

  api.invoke(PLUGIN_ID, "load").then(function (store) {
    timers = store && Array.isArray(store.timers) ? store.timers : [];
    log = store && Array.isArray(store.log) ? store.log : [];
    resumeAfterCrash(timers, store && store.savedAt, Date.now());
  }).catch(function (err) {
    console.error("[Time Tracker] load:", err);
    loadFailed = true;
    if (api.ui && typeof api.ui.notify === "function") {
      api.ui.notify({ type: PLUGIN_ID + "-load-failed", title: "Time Tracker: couldn't load",
        desc: "Your saved timers couldn't be read, so changes won't be saved until MSP++ restarts." });
    }
  }).then(function () {
    loaded = true;
    render();
    scheduleDetect(0);
    stopStrayRemoteTimers();
  });
})();
