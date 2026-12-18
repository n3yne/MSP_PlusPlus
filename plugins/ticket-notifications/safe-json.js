"use strict";

// Crash-safe saving and a reader that survives a damaged file, for a plugin's
// own data file. It's a small copy of what the app does for its own files
// (src/main/safe-file.js), because a plugin can't require the app's code.
// Keep plugins/tree-tabs/safe-json.js and plugins/ticket-notifications/safe-json.js
// identical (test/safe-json.test.js checks it).
//
// writeJson writes to a temporary file and renames it over the target, then
// saves the same text as <file>.bak. readJson reads the file; if it exists but
// can't be parsed (or validate() refuses it) it keeps a copy as
// <name>.corrupt-<time><ext> and falls back to <file>.bak, so a damaged file is
// never silently treated as empty and then saved over.

const fs = require("fs");
const path = require("path");

// On Windows a rename can fail for a moment while antivirus or a sync tool has
// the file open, so it's retried a few times (as src/main/safe-file.js does).
const RENAME_RETRIES = [50, 150, 400];

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no wait */ }
}

function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const busy = err && (err.code === "EPERM" || err.code === "EACCES" || err.code === "EBUSY");
      if (!busy || i >= RENAME_RETRIES.length) throw err;
      sleepSync(RENAME_RETRIES[i]);
    }
  }
}

function writeJson(file, text) {
  const tmp = file + "." + process.pid + ".tmp";
  try {
    fs.writeFileSync(tmp, text, "utf8");
    renameWithRetry(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
  try {
    fs.writeFileSync(tmp, text, "utf8");
    renameWithRetry(tmp, file + ".bak");
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    // A backup that can't be written doesn't fail the save.
  }
}

function corruptCopyPath(file) {
  const ext = path.extname(file);
  const base = file.slice(0, file.length - ext.length);
  return base + ".corrupt-" + new Date().toISOString().replace(/[:.]/g, "-") + ext;
}

function parseWith(raw, validate) {
  const value = JSON.parse(raw);
  if (validate && !validate(value)) throw new Error("the file's contents aren't valid");
  return value;
}

// → { value, status } where status is "ok", "missing" (value null),
// "recovered" (damaged; value from the .bak) or "corrupt" (damaged, no usable
// backup; value null). A damaged file is copied aside once (corruptCopy).
function readJson(file, validate, log) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err && err.code === "ENOENT") return { value: null, status: "missing" };
    throw err;
  }
  try {
    return { value: parseWith(raw, validate), status: "ok" };
  } catch (parseError) {
    let corruptCopy = corruptCopyPath(file);
    try {
      fs.writeFileSync(corruptCopy, raw, "utf8");
    } catch (err) {
      corruptCopy = null;
      if (log) log("Couldn't keep a copy of the damaged " + path.basename(file) + ":", err.message);
    }
    if (log) log(path.basename(file) + " couldn't be read (" + parseError.message + ")" + (corruptCopy ? "; kept a copy as " + path.basename(corruptCopy) : ""));
    try {
      return { value: parseWith(fs.readFileSync(file + ".bak", "utf8"), validate), status: "recovered", corruptCopy };
    } catch {
      return { value: null, status: "corrupt", corruptCopy };
    }
  }
}

module.exports = { readJson, writeJson, corruptCopyPath };
