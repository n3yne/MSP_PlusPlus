"use strict";

// Follow-up reminders in Settings → Export Settings (app 0.9.2+).
//
// Import adds reminders for tickets that have none here. One already due is
// marked as fired, so it shows as due without a burst of alerts.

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

function exportData(store) {
  return { version: DATA_VERSION, reminders: store.reminders };
}

// sanitizeStore is main.js's. Returns { store, message }.
function merge(here, imported, sanitizeStore, now) {
  checkData(imported);
  const at = now || Date.now();
  const theirs = sanitizeStore({ reminders: imported.reminders }).reminders;
  const scoped = (r) => r.siteId + "|" + r.key;
  const keys = new Set(here.reminders.map(scoped));
  const ids = new Set(here.reminders.map((r) => r.id));
  const reminders = here.reminders.slice();
  for (const r of theirs) {
    if (keys.has(scoped(r)) || ids.has(r.id)) continue;
    const due = !r.firedAt && Date.parse(r.dueAt) <= at;
    reminders.push(due ? Object.assign({}, r, { firedAt: new Date(at).toISOString() }) : r);
  }
  const store = sanitizeStore({ reminders });
  const added = store.reminders.length - here.reminders.length;
  const left = reminders.length - store.reminders.length;
  let message = added > 0 ? "Follow-up reminders: added " + plural(added, "reminder") + "." : "Follow-up reminders: nothing new to add.";
  if (left > 0) message += " " + plural(left, "reminder") + " didn't fit.";
  return { store, message };
}

module.exports = { exportData, merge, DATA_VERSION };
