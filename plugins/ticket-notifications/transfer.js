"use strict";

// Which ticket replies were already seen, in Settings → Export Settings (app
// 0.9.2+), so a new PC doesn't notify about them again.

const DATA_VERSION = 1;

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Throws for a part of a file this version can't use.
function checkData(data) {
  if (!isPlainObject(data) || typeof data.version !== "number") throw new Error("that part of the file isn't readable.");
  if (data.version > DATA_VERSION) throw new Error("it was exported by a newer version of this plugin. Update it on this PC and try again.");
}

const MAX_SEEN = 1000;

function exportData(state) {
  return { version: DATA_VERSION, state: state || null };
}

// cleanState is main.js's. here is null for nothing saved yet. Returns
// { state, message }; state is null when nothing is to be saved.
function merge(here, imported, cleanState, now) {
  checkData(imported);
  const at = now || Date.now();
  const nothing = { state: null, message: "Seen ticket notifications: nothing new to add." };
  if (imported.state === null || imported.state === undefined) return nothing;
  const theirs = cleanState(imported.state);
  if (!theirs) throw new Error("the notifications in the file aren't readable.");
  // A check time in the future would hide new replies until then.
  theirs.lastCheck = Math.min(theirs.lastCheck, at);
  if (here && here.agentId !== theirs.agentId) {
    return { state: null, message: "Seen ticket notifications: left as they are, because this PC watches a different agent." };
  }
  const seen = Array.from(new Set((here ? here.seen : []).concat(theirs.seen))).slice(-MAX_SEEN);
  const lastCheck = here ? Math.max(here.lastCheck, theirs.lastCheck) : theirs.lastCheck;
  if (here && seen.length === here.seen.length && lastCheck === here.lastCheck) return nothing;
  return { state: { agentId: theirs.agentId, lastCheck, seen }, message: "Seen ticket notifications: restored." };
}

module.exports = { exportData, merge, DATA_VERSION };
