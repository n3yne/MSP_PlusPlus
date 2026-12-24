"use strict";

// Recently viewed tickets in Settings → Export Settings (app 0.9.2+).
//
// Import merges the lists: a ticket on both is pinned if either is, with the
// latest view and the higher view count.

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
  return { version: DATA_VERSION, entries: store.entries };
}

// sanitizeStore and max are main.js's. Returns { store, message }.
function merge(here, imported, sanitizeStore, max) {
  checkData(imported);
  const theirs = sanitizeStore({ entries: imported.entries }).entries;
  const scoped = (e) => e.siteId + "|" + e.key;
  const byKey = new Map(here.entries.map((e) => [scoped(e), e]));
  const fresh = new Set();
  for (const t of theirs) {
    const mine = byKey.get(scoped(t));
    if (!mine) {
      byKey.set(scoped(t), t);
      fresh.add(scoped(t));
      continue;
    }
    const latest = t.viewedAt > mine.viewedAt ? t : mine;
    byKey.set(scoped(t), Object.assign({}, latest, {
      pinned: mine.pinned || t.pinned, views: Math.max(mine.views, t.views),
    }));
  }
  const entries = Array.from(byKey.values()).sort((a, b) => (a.viewedAt < b.viewedAt ? 1 : a.viewedAt > b.viewedAt ? -1 : 0));
  // Over the limit, the oldest unpinned go first.
  for (let i = entries.length - 1; i >= 0 && entries.length > max; i--) {
    if (!entries[i].pinned) entries.splice(i, 1);
  }
  const store = sanitizeStore({ entries });
  const added = store.entries.filter((e) => fresh.has(scoped(e))).length;
  const message = added ? "Recent tickets: added " + plural(added, "ticket") + "." : "Recent tickets: nothing new to add.";
  return { store, message };
}

module.exports = { exportData, merge, DATA_VERSION };
