"use strict";

// Plugin data (and, for a first-run restore, settings and tabs) from a backup,
// waiting to be applied at the next start.
//
// It can't be applied while MSP++ runs: plugins keep their lists in the main
// window and save the whole list on change and on close, which would write over
// anything imported. On a new PC the plugins also aren't loaded yet, so their
// settings checks and import code only exist after the restart. So the import
// is written to a file here and applied at startup, after plugins load and
// before the main window opens.
//
// The file is renamed to *.running.json while it's applied. If that file is
// still there at a later start, MSP++ stopped part-way: it's deleted and not
// tried again, so a bad file can't stop MSP++ from starting every time.

const fs = require("fs");
const safeFile = require("./safe-file");
const { cleanOpenTabs, cleanSounds, cleanPluginData, cleanPluginDetails } = require("./settings-transfer");

const VERSION = 1;
const PLUGIN_TIMEOUT_MS = 30 * 1000;
// Antivirus can hold a file just written for a moment (as in safe-file.js).
const RENAME_RETRIES = [50, 150, 400];

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Known fields only. settings is present only for a first-run restore.
function clean(raw) {
  if (!isPlainObject(raw) || raw.version !== VERSION) return null;
  const out = { version: VERSION };
  if (isPlainObject(raw.settings)) out.settings = raw.settings;
  // API keys from an encrypted backup, encrypted again with this PC's
  // protection (one string): a plain key is never written here.
  if (typeof raw.protectedCredentials === "string" && raw.protectedCredentials) out.protectedCredentials = raw.protectedCredentials;
  const details = cleanPluginDetails(raw.pluginDetails);
  if (Object.keys(details).length) out.pluginDetails = details;
  const openTabs = cleanOpenTabs(raw.openTabs);
  if (openTabs.length) out.openTabs = openTabs;
  const sounds = cleanSounds(raw.sounds);
  if (sounds.length) out.sounds = sounds;
  const data = cleanPluginData(raw.pluginData);
  if (Object.keys(data).length) out.pluginData = data;
  return out;
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function renameWithRetry(from, to, rename) {
  for (let i = 0; ; i++) {
    try {
      rename(from, to);
      return;
    } catch (err) {
      if (i >= RENAME_RETRIES.length) throw err;
      sleepSync(RENAME_RETRIES[i]);
    }
  }
}

// rename is for tests.
function createPendingImport(file, { rename = fs.renameSync } = {}) {
  const running = file.replace(/\.json$/, "") + ".running.json";

  function read(path) {
    try {
      return clean(JSON.parse(fs.readFileSync(path, "utf-8")));
    } catch {
      return null;
    }
  }

  function remove(path) {
    try { fs.unlinkSync(path); } catch { /* not there */ }
  }

  // Adds to anything already waiting: a later part replaces the same plugin's
  // data, and tabs are added to the earlier ones. With replace (a first-run
  // restore) whatever was waiting is dropped. Returns the labels of the data
  // that was replaced.
  async function stage(part, { replace = false } = {}) {
    const have = (!replace && read(file)) || { version: VERSION };
    const openTabs = mergeOpenTabs(have.openTabs, part.openTabs).tabs;
    const next = Object.assign({}, have, part, {
      version: VERSION,
      openTabs,
      // A later import adds its sounds to the waiting ones.
      sounds: (have.sounds || []).concat(part.sounds || []),
      pluginDetails: Object.assign({}, have.pluginDetails, part.pluginDetails),
      pluginData: Object.assign({}, have.pluginData, part.pluginData),
    });
    await safeFile.writeFileAtomic(file, JSON.stringify(clean(next)));
    return Object.keys(part.pluginData || {}).filter((id) => have.pluginData && have.pluginData[id])
      .map((id) => have.pluginData[id].label);
  }

  // { data, crashed, damaged, locked }. data is null when there's nothing to apply.
  // Call done() after applying it.
  function take() {
    let crashed = false;
    if (fs.existsSync(running)) {
      crashed = true;
      remove(running);
    }
    if (!fs.existsSync(file)) return { data: null, crashed, damaged: false };
    try {
      renameWithRetry(file, running, rename);
    } catch (err) {
      console.error("[Import] Couldn't open the waiting import:", err.message);
      return { data: null, crashed, damaged: false, locked: true };
    }
    const data = read(running);
    if (!data) remove(running);
    return { data, crashed, damaged: !data };
  }

  return { stage, take, done: () => remove(running), clear: () => remove(file) };
}

// Adds the backup's tabs to the saved tab list, skipping any already in it (the
// same address in the same sign-in profile). Returns { tabs, added }.
function mergeOpenTabs(saved, imported) {
  const tabs = Array.isArray(saved) ? saved.slice() : [];
  const key = (t) => (typeof t === "string" ? t : t.url) + "\0" + ((t && t.profile) || "");
  const seen = new Set(tabs.filter(Boolean).map(key));
  let added = 0;
  for (const tab of cleanOpenTabs(imported)) {
    if (seen.has(key(tab))) continue;
    seen.add(key(tab));
    tabs.push(tab);
    added++;
  }
  return { tabs, added };
}

// Applies the waiting import. Returns null when there was none, otherwise
// { lines, failed } to show the person, one line per thing that happened.
// failed: nothing was restored (locked, stopped part-way or damaged).
//   applySettings(settings, protectedCredentials)
//                            → { ok, reset, keyLines } (only for a first-run restore)
//   addOpenTabs(tabs)        → { added, leftOut }
//   addSounds(sounds)        → lines saying what was added (sound-library.js)
//   importPluginData(dataById, { timeoutMs }) → pluginManager.importTransferData
//   describe(results, pluginData) → settingsTransfer.describeDataImport
//   missingKeys(pluginDetails) → names of plugins whose API key isn't saved here
async function applyPendingImport({ store, applySettings, addOpenTabs, addSounds, importPluginData, describe, missingKeys }) {
  const { data, crashed, damaged, locked } = store.take();
  if (!data) {
    if (locked) return { failed: true, lines: ["Your backup couldn't be opened yet, so it hasn't been restored. MSP++ will try again at the next start, over any changes you make before then."] };
    if (crashed) return { failed: true, lines: ["MSP++ stopped while restoring your backup last time, so the rest wasn't restored. Import the backup file again in Settings > Backup & Help."] };
    if (damaged) return { failed: true, lines: ["The data waiting to be restored was damaged, so it wasn't restored. Import the backup file again in Settings > Backup & Help."] };
    return null;
  }
  const lines = [];
  // Each part is separate: one that fails is named and the others still happen.
  const step = async (what, fn) => {
    try {
      await fn();
    } catch (err) {
      console.error("[Import] Couldn't restore " + what + ":", err);
      lines.push("Couldn't restore " + what + ".");
    }
  };
  try {
    if (data.settings) {
      await step("your settings", async () => {
        const result = await applySettings(data.settings, data.protectedCredentials);
        if (!result.ok) lines.push("Couldn't restore your settings: " + result.error);
        else {
          lines.push("Settings restored.");
          if (result.reset.length) lines.push("These settings in the file weren't valid and are at their defaults: " + result.reset.join(", ") + ".");
          lines.push(...(result.keyLines || []));
        }
      });
    }
    if (data.openTabs) {
      await step("your open tabs", async () => {
        const { added, leftOut } = await addOpenTabs(data.openTabs);
        if (added) lines.push("Opened " + added + (added === 1 ? " tab." : " tabs."));
        if (leftOut) lines.push("Left out " + leftOut + (leftOut === 1 ? " tab that wasn't pinned" : " tabs that weren't pinned") + ", because Restore tabs from last session is off.");
      });
    }
    if (data.sounds) {
      await step("your added sounds", async () => { lines.push(...await addSounds(data.sounds)); });
    }
    // Last: plugins may read the restored settings while they import.
    if (data.pluginData) {
      await step("plugin data", async () => {
        const byId = {};
        for (const [id, part] of Object.entries(data.pluginData)) byId[id] = part.data;
        const results = await importPluginData(byId, { timeoutMs: PLUGIN_TIMEOUT_MS });
        lines.push(...describe(results, data.pluginData));
      });
    }
    // Only a first-run restore says which keys to enter again.
    if (data.settings && data.pluginDetails) {
      const names = missingKeys(data.pluginDetails);
      if (names.length) lines.push("Enter the API key again for: " + names.join(", ") + ".");
      lines.push(data.protectedCredentials
        ? "Sign-ins are never in a backup, so sign in to your sites again."
        : "No API keys were restored, and sign-ins are never in a backup, so sign in to your sites again.");
    }
  } finally {
    store.done();
  }
  // A part that failed is enough not to call it restored.
  const failed = lines.some((l) => l.startsWith("Couldn't restore"));
  return lines.length ? { lines, failed } : null;
}

module.exports = { createPendingImport, applyPendingImport, mergeOpenTabs, PLUGIN_TIMEOUT_MS };
