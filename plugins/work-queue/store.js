"use strict";

// What queue.json holds, checked on every load, save and import: your own
// order (null while the suggested order is in use), tickets done for today,
// and the AI providers you've agreed to send tickets to. Never any ticket
// text; the only words kept are the AI's reasons for its order.

const VERSION = 1;
const MAX_ITEMS = 500;
const MAX_KEY = 300;
const MAX_WHY = 120;

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isoOrNull(v) {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// Entries with a usable key, the first of each, at most MAX_ITEMS.
function byKey(list, build) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (out.length >= MAX_ITEMS) break;
    if (!isPlainObject(raw) || typeof raw.key !== "string" || !raw.key || raw.key.length > MAX_KEY || seen.has(raw.key)) continue;
    const entry = build(raw);
    if (!entry) continue;
    seen.add(raw.key);
    out.push(entry);
  }
  return out;
}

function sanitizeOrder(order) {
  if (!isPlainObject(order)) return null;
  const items = byKey(order.items, (r) => ({ key: r.key, why: typeof r.why === "string" ? r.why.slice(0, MAX_WHY) : "" }));
  if (!items.length) return null;
  return { source: order.source === "ai" ? "ai" : "manual", at: isoOrNull(order.at) || "", items };
}

function sanitizeStore(data) {
  const d = isPlainObject(data) ? data : {};
  return {
    version: VERSION,
    order: sanitizeOrder(d.order),
    done: byKey(d.done, (r) => {
      const until = isoOrNull(r.until);
      return until ? { key: r.key, until } : null;
    }),
    aiAccepted: (Array.isArray(d.aiAccepted) ? d.aiAccepted : [])
      .filter((p) => typeof p === "string" && /^[a-z0-9_-]{1,40}$/i.test(p)).slice(0, 20),
  };
}

// ---------- Settings → Export Settings ----------
// Only the order: no AI reasons, nothing done for today, and no agreement to
// send tickets to an AI (that's asked again on each PC).

function exportData(store) {
  const order = store.order;
  return {
    version: VERSION,
    order: order ? { source: order.source, at: order.at, items: order.items.map((i) => ({ key: i.key })) } : null,
  };
}

// An order already on this PC is kept. Returns { store, message }.
function importData(here, data) {
  if (!isPlainObject(data) || typeof data.version !== "number") throw new Error("that part of the file isn't readable.");
  if (data.version > VERSION) throw new Error("it was exported by a newer version of this plugin. Update it on this PC and try again.");
  const theirs = sanitizeOrder(data.order);
  if (!theirs) return { store: here, message: "Work Queue: there was no saved order to add." };
  if (here.order) return { store: here, message: "Work Queue: kept the order already on this PC." };
  theirs.items.forEach((i) => { i.why = ""; });
  return { store: Object.assign({}, here, { order: theirs }), message: "Work Queue: added your ticket order." };
}

module.exports = { sanitizeStore, exportData, importData, MAX_ITEMS };
