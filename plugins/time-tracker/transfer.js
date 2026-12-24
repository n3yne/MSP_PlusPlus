"use strict";

// Timers and the time log in Settings → Export Settings (app 0.9.2+).
//
// Import adds to what's here: a ticket that already has a timer keeps it (two
// timers' time is never added together), and log entries are matched by id.
// A timer that was running travels as paused with its time so far.

const DATA_VERSION = 1;

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Throws for a part of a file this version can't use.
function checkData(data) {
  if (!isPlainObject(data) || typeof data.version !== "number") throw new Error("that part of the file isn't readable.");
  if (data.version > DATA_VERSION) throw new Error("it was exported by a newer version of this plugin. Update it on this PC and try again.");
}

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s");
}

// Stopped where it is, and not marked as running a timer on the site: a new PC
// would otherwise stop the live one in Freshservice when it starts. The time
// entry id stays, so logging finishes that entry instead of making another.
function paused(timer, now) {
  const running = timer.runningSince ? Math.max(0, now - timer.runningSince) : 0;
  return Object.assign({}, timer, {
    accumulatedMs: timer.accumulatedMs + running, runningSince: null, remoteRunning: false,
  });
}

function exportData(store, now) {
  const at = now || Date.now();
  return { version: DATA_VERSION, timers: store.timers.map((t) => paused(t, at)), log: store.log };
}

// sanitizeStore is main.js's; both sides go through it. Returns { store, message }.
function merge(here, imported, sanitizeStore, now) {
  checkData(imported);
  const at = now || Date.now();
  const theirs = sanitizeStore({ timers: imported.timers, log: imported.log });
  const scoped = (t) => t.siteId + "|" + t.key;
  const keys = new Set(here.timers.map(scoped));
  const ids = new Set(here.timers.map((t) => t.id));
  const timers = here.timers.slice();
  let skipped = 0;
  for (const t of theirs.timers) {
    if (keys.has(scoped(t)) || ids.has(t.id)) { skipped++; continue; }
    timers.push(paused(t, at));
  }
  const logIds = new Set(here.log.map((e) => e.id));
  const log = here.log.concat(theirs.log.filter((e) => !logIds.has(e.id)));
  // savedAt stays: after a crash a running timer is counted up to it, so moving
  // it to now would add the time MSP++ was closed.
  const store = sanitizeStore({ timers, log, savedAt: here.savedAt || at });
  const added = store.timers.length - here.timers.length;
  const entries = store.log.length - here.log.length;
  const parts = [];
  if (added > 0) parts.push(plural(added, "timer"));
  if (entries > 0) parts.push(entries + (entries === 1 ? " time log entry" : " time log entries"));
  let message = parts.length ? "Timers and time log: added " + parts.join(" and ") + "." : "Timers and time log: nothing new to add.";
  if (skipped) message += " " + plural(skipped, "timer") + " kept as already on this PC.";
  return { store, message };
}

module.exports = { exportData, merge, DATA_VERSION };
