// Bar strip: the row above the tab bar that plugins put slots in (the Metrics
// Bar, the Time Tracker's running timer). Pure rules shared by the main process
// (settings validation, tests) and the renderer (loaded as a plain script).
//
// Setting:
//   barStripWeights  { slotId: weight }, how the row's width is shared out between
//                    the visible slots. Only the ratios matter. Missing slots use
//                    the weight their plugin asked for.
(function (root) {
  "use strict";

  const SLOT_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;
  const DEFAULT_WEIGHT = 1;
  const MIN_WEIGHT = 0.05;
  const MAX_WEIGHT = 100;
  const MAX_SLOTS = 32;
  const DEFAULT_MIN_WIDTH = 120;

  function validSlotId(id) {
    return typeof id === "string" && SLOT_ID.test(id);
  }

  function validWeight(w) {
    return typeof w === "number" && isFinite(w) && w >= MIN_WEIGHT && w <= MAX_WEIGHT;
  }

  function validWeights(map) {
    if (map === undefined) return true;
    if (!map || typeof map !== "object" || Array.isArray(map)) return false;
    const keys = Object.keys(map);
    if (keys.length > MAX_SLOTS) return false;
    return keys.every(function (k) { return validSlotId(k) && validWeight(map[k]); });
  }

  // What a plugin passes to addStripSlot, cleaned up. Throws on a bad id.
  function normalizeSlot(opts) {
    const o = opts || {};
    if (!validSlotId(o.id)) throw new Error("addStripSlot: invalid id");
    const order = Number(o.order);
    const minWidth = Number(o.minWidth);
    return {
      id: o.id,
      label: typeof o.label === "string" && o.label ? o.label.substring(0, 60) : o.id,
      order: isFinite(order) ? order : 100,
      minWidth: isFinite(minWidth) && minWidth >= 0 ? Math.min(minWidth, 2000) : DEFAULT_MIN_WIDTH,
      defaultWeight: validWeight(Number(o.defaultWeight)) ? Number(o.defaultWeight) : DEFAULT_WEIGHT,
    };
  }

  // The slots in display order: by order, then in the order they were added
  // (plugins load alphabetically, so registration order alone would be arbitrary).
  function orderSlots(slots) {
    return slots
      .map(function (s, i) { return { s: s, i: i }; })
      .sort(function (a, b) { return (a.s.order - b.s.order) || (a.i - b.i); })
      .map(function (x) { return x.s; });
  }

  // The weight a slot uses: the saved one, else the one its plugin asked for.
  function weightOf(weights, slot) {
    const saved = weights && typeof weights === "object" ? weights[slot.id] : undefined;
    return validWeight(saved) ? saved : slot.defaultWeight;
  }

  // New weights for two neighbours after their divider moves deltaPx to the
  // right. They keep their combined weight; each keeps at least its minimum width.
  function movePair(weightA, weightB, pxA, pxB, deltaPx, minA, minB) {
    const total = pxA + pxB;
    if (!(total > 0)) return { a: weightA, b: weightB };
    const lo = Math.min(Math.max(0, minA || 0), total / 2);
    const hi = total - Math.min(Math.max(0, minB || 0), total / 2);
    const newA = Math.min(hi, Math.max(lo, pxA + deltaPx));
    const sum = weightA + weightB;
    const clamp = function (w) { return Math.min(MAX_WEIGHT, Math.max(MIN_WEIGHT, Math.round(w * 1000) / 1000)); };
    return { a: clamp(sum * newA / total), b: clamp(sum * (total - newA) / total) };
  }

  // The saved weights without the two neighbours' entries, so both go back to
  // what their plugins asked for.
  function resetPair(weights, idA, idB) {
    const out = {};
    Object.keys(weights || {}).forEach(function (k) { if (k !== idA && k !== idB) out[k] = weights[k]; });
    return out;
  }

  const api = {
    DEFAULT_WEIGHT, MIN_WEIGHT, MAX_WEIGHT, MAX_SLOTS, DEFAULT_MIN_WIDTH,
    validSlotId, validWeight, validWeights, normalizeSlot, orderSlots, weightOf, movePair, resetPair,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BarStrip = api;
})(typeof window !== "undefined" ? window : globalThis);
