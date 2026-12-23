"use strict";

// The tab tree in Settings → Export Settings (app 0.9.2+).
//
// The imported tree is used only when this PC's tree has no groups or nesting,
// so an arrangement made here is never replaced. Tabs are matched by address at
// startup, so the tree needs the backup's open tabs for more than empty groups.

const DATA_VERSION = 1;

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Throws for a part of a file this version can't use.
function checkData(data) {
  if (!isPlainObject(data) || typeof data.version !== "number") throw new Error("that part of the file isn't readable.");
  if (data.version > DATA_VERSION) throw new Error("it was exported by a newer version of this plugin. Update it on this PC and try again.");
}

function exportData(state) {
  return { version: DATA_VERSION, entries: state ? state.entries : [] };
}

function arranged(entries) {
  return entries.some((e) => e.kind === "group" || e.depth > 0);
}

// isValidState and cleanState are main.js's. state is null for no tree yet.
// Returns { state, message }; state is null when nothing is to be saved.
function merge(here, imported, isValidState, cleanState) {
  checkData(imported);
  const theirs = { version: 1, entries: imported.entries };
  if (!isValidState(theirs)) throw new Error("the tab tree in the file isn't readable.");
  if (!arranged(theirs.entries)) return { state: null, message: "Tab tree: the file has no groups or nesting to add." };
  if (here && arranged(here.entries)) {
    return { state: null, message: "Tab tree: kept this PC's tree, which already has its own groups." };
  }
  return { state: cleanState(theirs), message: "Tab tree: restored." };
}

module.exports = { exportData, merge, DATA_VERSION };
