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

// Addresses are cleaned the way the app cleans the open tabs in the same file
// (settings-transfer.js), so the two still match.
const TOKEN_PARAMS = ["access_token", "id_token", "code"];

// The address without a user name, password or sign-in token; unchanged when it
// has none of them. "code" is a sign-in code only next to "state" or
// "session_state"; on its own it's an ordinary part of many addresses.
function withoutSecrets(address) {
  let url;
  try { url = new URL(address); } catch { return address; }
  let changed = Boolean(url.username || url.password);
  url.username = "";
  url.password = "";
  const strip = (params) => {
    const signIn = params.has("state") || params.has("session_state");
    const found = TOKEN_PARAMS.filter((n) => params.has(n) && (n !== "code" || signIn));
    found.forEach((n) => params.delete(n));
    return found.length > 0;
  };
  if (strip(url.searchParams)) changed = true;
  // Some sign-ins hand the token back after the "#".
  if (/(^#|&)(access_token|id_token|code)=/.test(url.hash)) {
    const rest = new URLSearchParams(url.hash.slice(1));
    if (strip(rest)) {
      url.hash = rest.toString();
      changed = true;
    }
  }
  return changed ? url.href : address;
}

function exportData(state) {
  const entries = (state ? state.entries : [])
    .map((e) => (e.url ? Object.assign({}, e, { url: withoutSecrets(e.url) }) : e));
  return { version: DATA_VERSION, entries };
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
