"use strict";

// Recent Tickets plugin, main process: keeps the list of recently viewed
// tickets in recent.json in the plugin's data folder and validates the
// plugin's settings. The list itself is built in renderer.js.

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const transfer = require("./transfer");

const MAX_CHOICES = [10, 25, 50, 100, 200];
const HARD_MAX = 200;
const MAX_TEXT = 300;

function str(v, max) {
  return typeof v === "string" ? v.substring(0, max) : "";
}

function isoOrNull(v) {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// Cleans one entry read from disk or sent by the renderer, or returns null.
function sanitizeEntry(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return null;
  const key = str(e.key, 100);
  const url = str(e.url, 2048);
  if (!key || !/^https?:\/\//i.test(url)) return null;
  const viewedAt = isoOrNull(e.viewedAt);
  if (!viewedAt) return null;
  const views = Number(e.views);
  return {
    siteId: str(e.siteId, 63),
    siteName: str(e.siteName, 60),
    key,
    kind: str(e.kind, 30),
    label: str(e.label, MAX_TEXT) || key,
    title: str(e.title, MAX_TEXT),
    url,
    viewedAt,
    views: Number.isInteger(views) && views > 0 ? Math.min(views, 1e6) : 1,
    pinned: e.pinned === true,
  };
}

// Cleans the whole store: at most HARD_MAX entries, one per site + key.
function sanitizeStore(data) {
  const list = data && Array.isArray(data.entries) ? data.entries : [];
  const seen = new Set();
  const entries = [];
  for (const raw of list) {
    const e = sanitizeEntry(raw);
    if (!e) continue;
    const k = e.siteId + "|" + e.key;
    if (seen.has(k)) continue;
    seen.add(k);
    entries.push(e);
    if (entries.length >= HARD_MAX) break;
  }
  return { version: 1, entries };
}

module.exports = {
  defaultSettings: {
    recentTicketsMax: 50,
    recentTicketsReuseTab: true,
    recentTicketsHoverPreview: true,
  },

  validateSettings: function (s) {
    if (s.recentTicketsMax !== undefined && !MAX_CHOICES.includes(s.recentTicketsMax)) return false;
    if (s.recentTicketsReuseTab !== undefined && typeof s.recentTicketsReuseTab !== "boolean") return false;
    if (s.recentTicketsHoverPreview !== undefined && typeof s.recentTicketsHoverPreview !== "boolean") return false;
    return true;
  },

  init: function (api) {
    const file = path.join(api.getDataPath(), "recent.json");

    function readSync() {
      try {
        return sanitizeStore(JSON.parse(fs.readFileSync(file, "utf-8")));
      } catch (e) {
        if (e.code !== "ENOENT") {
          const corrupt = file + ".corrupt-" + new Date().toISOString().replace(/[:.]/g, "-");
          try { fs.renameSync(file, corrupt); } catch { /* start again with an empty list */ }
          api.log("recent.json couldn't be read; kept a copy at", corrupt);
        }
        return { version: 1, entries: [] };
      }
    }

    // Each save gets a number. One that a later save (the close-time save too)
    // has overtaken is dropped instead of being renamed over the newer file, and
    // the rename is synchronous so a close-time save can't land between the
    // check and the rename. Resolves false when the write failed.
    let writing = Promise.resolve(true);
    let saveGen = 0;
    function writeAsync(store) {
      const gen = ++saveGen;
      const result = writing.then(async function () {
        if (gen !== saveGen) return true;
        const tmp = file + ".tmp";
        await fsp.writeFile(tmp, JSON.stringify(store, null, 2), "utf-8");
        if (gen !== saveGen) {
          try { await fsp.unlink(tmp); } catch { /* already gone */ }
          return true;
        }
        fs.renameSync(tmp, file);
        return true;
      }).catch(function (err) { api.log("Couldn't save recent tickets:", err.message); return false; });
      writing = result;
      return result;
    }

    api.handle("load", async function () {
      return readSync();
    });

    // Settings > Export Settings (app 0.9.2+). Only there: on an older app the
    // import would run under the open window, which would save over it.
    if (api.transferAtStart === true) {
      api.registerTransferData({
        label: "Recent tickets",
        applyAtStart: true,
        onByDefault: true,
        exportData: () => transfer.exportData(readSync()),
        importData: async (data) => {
          const merged = transfer.merge(readSync(), data, sanitizeStore, HARD_MAX);
          if (!(await writeAsync(merged.store))) throw new Error("they couldn't be saved to disk.");
          return merged.message;
        },
      });
    }

    api.handle("save", async function (data) {
      const store = sanitizeStore(data);
      if (!(await writeAsync(store))) return { ok: false, error: "Couldn't save the recent tickets to disk." };
      return { ok: true, count: store.entries.length };
    });

    // Sent while the window closes, when an awaited reply may never arrive.
    api.onMessage("save-sync", function (data) {
      saveGen++; // any save still in flight is older than this one
      try {
        const store = sanitizeStore(data);
        const tmp = file + ".close.tmp";
        fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf-8");
        fs.renameSync(tmp, file);
      } catch (err) {
        api.log("Couldn't save recent tickets on close:", err.message);
      }
    });
  },

  // For the tests.
  sanitizeEntry,
  sanitizeStore,
  MAX_CHOICES,
  HARD_MAX,
};
