// Where the side panel sits and how wide it is. Shared by the main process
// (settings validation, tests) and the renderer (loaded as a plain script).
//
// Settings:
//   sidePanelSide    "right" (default) or "left": the side of the window the
//                    main side panel is on. The second panel is on the other side.
//   sidePanelPanes   { tabId: paneId }: where tabs the user moved sit. Tabs not
//                    listed are in "main-top". Pane ids are main-top, main-bottom,
//                    second-top and second-bottom.
//   sidePanelActive  { paneId: tabId }: each pane's selected tab.
//   sidePanelSplits  { main?, second? }: each panel's top share of its height.
//   sidePanelWidths  { main?, second? }: each panel's width in pixels.
//   sidePanelTabOrder [tabId]: the order the user put side panel tabs in.
//   barStripOrder    [slotId]: the order the user put bar strip slots in.
(function (root) {
  "use strict";

  const SidePanelSplit = typeof module !== "undefined" && module.exports ? module.require("./side-panel-split") : root.SidePanelSplit;

  const SIDES = ["right", "left"];
  const DEFAULT_SIDE = "right";
  const MIN_WIDTH = 280;
  const MAX_WIDTH = 700;
  const DEFAULT_WIDTH = 380;

  function validSide(value) {
    return value === "left" || value === "right";
  }

  // The side a settings object asks for; anything unexpected means right.
  function sideOf(settings) {
    return settings && settings.sidePanelSide === "left" ? "left" : DEFAULT_SIDE;
  }

  function otherSide(side) {
    return side === "left" ? "right" : "left";
  }

  // A panel width kept inside the allowed range (whole pixels).
  function clampWidth(px) {
    if (typeof px !== "number" || !isFinite(px)) return DEFAULT_WIDTH;
    return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(px)));
  }

  // The panel width for a drag to clientX, when the panel is on `side` of a
  // container that spans containerLeft..containerRight.
  function widthFromPointer(side, clientX, containerLeft, containerRight) {
    return clampWidth(side === "left" ? clientX - containerLeft : containerRight - clientX);
  }

  // ---- Panes: two docks (main, second), each with a top and a bottom half ----

  const DOCKS = ["main", "second"];
  const PANE_IDS = ["main-top", "main-bottom", "second-top", "second-bottom"];
  const MAX_PANE_TABS = 64;
  const WEBVIEW_MIN = 400;
  const HANDLE_PX = 5;
  const TAB_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;
  // Pane ids are checked loosely so a layout saved by a newer app still loads.
  const PANE_SLUG = /^[a-z][a-z0-9-]{0,31}$/;

  function paneId(dock, half) { return dock + "-" + half; }

  function parsePane(id) {
    const m = /^(main|second)-(top|bottom)$/.exec(typeof id === "string" ? id : "");
    return m ? { dock: m[1], half: m[2] } : null;
  }

  function isPlainObject(v) { return !!v && typeof v === "object" && !Array.isArray(v); }

  function validPanes(map) {
    if (map === undefined) return true;
    if (!isPlainObject(map)) return false;
    const keys = Object.keys(map);
    if (keys.length > MAX_PANE_TABS) return false;
    return keys.every(function (k) { return TAB_ID.test(k) && typeof map[k] === "string" && PANE_SLUG.test(map[k]); });
  }

  function validActive(map) {
    if (map === undefined) return true;
    if (!isPlainObject(map)) return false;
    const keys = Object.keys(map);
    if (keys.length > 16) return false;
    return keys.every(function (k) {
      const v = map[k];
      return PANE_SLUG.test(k) && typeof v === "string" && (v === "" || TAB_ID.test(v));
    });
  }

  function validDockMap(map, check) {
    if (map === undefined) return true;
    if (!isPlainObject(map)) return false;
    return Object.keys(map).every(function (k) { return DOCKS.indexOf(k) !== -1 && check(map[k]); });
  }

  function validSplits(map) { return validDockMap(map, SidePanelSplit.validSplit); }

  function validWidths(map) {
    return validDockMap(map, function (w) { return typeof w === "number" && isFinite(w) && w >= MIN_WIDTH && w <= MAX_WIDTH && Math.floor(w) === w; });
  }

  function widthOf(widths, dock) {
    return clampWidth(isPlainObject(widths) && widths[dock] !== undefined ? widths[dock] : DEFAULT_WIDTH);
  }

  function splitOf(splits, dock) {
    return SidePanelSplit.clampSplit(isPlainObject(splits) ? splits[dock] : undefined);
  }

  // Whether a window this wide has room for both panels next to the page.
  function secondDockFits(containerWidth, widths) {
    return containerWidth >= WEBVIEW_MIN + 2 * HANDLE_PX + widthOf(widths, "main") + MIN_WIDTH;
  }

  // Splits tab ids (in display order) into the four panes. A tab with no saved
  // pane, or one that isn't a pane any more, is in main-top. In a dock whose top
  // is empty the bottom tabs move up. With opts.secondFits === false the second
  // panel's tabs join the main panel (the saved layout is not changed).
  function placeTabs(tabIds, panes, opts) {
    const saved = isPlainObject(panes) ? panes : {};
    const placed = { "main-top": [], "main-bottom": [], "second-top": [], "second-bottom": [] };
    const fold = !!opts && opts.secondFits === false;
    tabIds.forEach(function (id) {
      let pane = parsePane(saved[id]) ? saved[id] : "main-top";
      if (fold) pane = pane.replace(/^second-/, "main-");
      placed[pane].push(id);
    });
    DOCKS.forEach(function (dock) {
      const top = paneId(dock, "top");
      const bottom = paneId(dock, "bottom");
      if (placed[top].length === 0 && placed[bottom].length > 0) {
        placed[top] = placed[bottom];
        placed[bottom] = [];
      }
    });
    return placed;
  }

  // The saved panes after moving a tab. main-top is the default, so it is removed
  // from the map; entries for tabs that aren't open are kept.
  function moveTab(panes, id, pane) {
    const out = {};
    Object.keys(isPlainObject(panes) ? panes : {}).forEach(function (k) { if (k !== id) out[k] = panes[k]; });
    if (pane !== "main-top") out[id] = pane;
    const keys = Object.keys(out);
    if (keys.length > MAX_PANE_TABS) keys.slice(0, keys.length - MAX_PANE_TABS).forEach(function (k) { delete out[k]; });
    return out;
  }

  // Upgrades the 0.8.16 layout (sidePanelBottomTabs, sidePanelTab, sidePanelBottomTab,
  // sidePanelSplit) to the pane settings, once. The old keys stay so a downgrade
  // keeps its layout. Returns raw.
  function migrateLegacy(raw) {
    if (!isPlainObject(raw) || raw.sidePanelPanes !== undefined) return raw;
    const legacy = ["sidePanelBottomTabs", "sidePanelTab", "sidePanelBottomTab", "sidePanelSplit"];
    if (!legacy.some(function (k) { return raw[k] !== undefined; })) return raw;
    const panes = {};
    if (SidePanelSplit.validBottomTabs(raw.sidePanelBottomTabs)) {
      raw.sidePanelBottomTabs.forEach(function (id) { panes[id] = "main-bottom"; });
    }
    const active = {};
    if (typeof raw.sidePanelTab === "string" && TAB_ID.test(raw.sidePanelTab)) active["main-top"] = raw.sidePanelTab;
    if (typeof raw.sidePanelBottomTab === "string" && TAB_ID.test(raw.sidePanelBottomTab)) active["main-bottom"] = raw.sidePanelBottomTab;
    raw.sidePanelPanes = panes;
    raw.sidePanelActive = active;
    raw.sidePanelSplits = SidePanelSplit.validSplit(raw.sidePanelSplit) ? { main: raw.sidePanelSplit } : {};
    return raw;
  }

  // ---- Customize Layout (Edit Mode) ----

  const MAX_ORDER_TABS = 64;
  const MAX_ORDER_SLOTS = 32;
  const SLOT_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;

  function validOrder(list, idPattern, max) {
    if (list === undefined) return true;
    if (!Array.isArray(list) || list.length > max) return false;
    const seen = new Set();
    for (const id of list) {
      if (typeof id !== "string" || !idPattern.test(id) || seen.has(id)) return false;
      seen.add(id);
    }
    return true;
  }
  function validTabOrder(list) { return validOrder(list, TAB_ID, MAX_ORDER_TABS); }
  function validSlotOrder(list) { return validOrder(list, SLOT_ID, MAX_ORDER_SLOTS); }

  // The settings Customize Layout edits as one unit, and their defaults.
  const LAYOUT_KEYS = ["sidePanelSide", "sidePanelPanes", "sidePanelActive", "sidePanelSplits",
    "sidePanelWidths", "sidePanelTabOrder", "barStripWeights", "barStripOrder"];
  function layoutDefaults() {
    return { sidePanelSide: DEFAULT_SIDE, sidePanelPanes: {}, sidePanelActive: {}, sidePanelSplits: {},
      sidePanelWidths: {}, sidePanelTabOrder: [], barStripWeights: {}, barStripOrder: [] };
  }

  // ids in their natural order, rearranged to the saved order. Saved ids that
  // aren't there are ignored; an id with no saved place goes right after the id
  // that comes before it in `ids` (or first when none does).
  function applySavedOrder(ids, saved) {
    const present = new Set(ids);
    const result = (Array.isArray(saved) ? saved : []).filter(function (id, i, a) { return present.has(id) && a.indexOf(id) === i; });
    const placed = new Set(result);
    ids.forEach(function (id, i) {
      if (placed.has(id)) return;
      let at = 0;
      for (let j = i - 1; j >= 0; j--) {
        if (placed.has(ids[j])) { at = result.indexOf(ids[j]) + 1; break; }
      }
      result.splice(at, 0, id);
      placed.add(id);
    });
    return result;
  }

  // The new full order after putting `id` at position `toIndex` among `peers`,
  // the ids of its pane (or the strip) without it, in display order. `all` is the
  // current full order of every id; ids outside the pane keep their places.
  function reorderWithin(all, peers, id, toIndex) {
    const rest = all.filter(function (x) { return x !== id; });
    const others = peers.filter(function (x) { return x !== id; });
    const i = Math.max(0, Math.min(others.length, toIndex));
    let at;
    if (i < others.length) at = rest.indexOf(others[i]);
    else if (others.length) at = rest.indexOf(others[others.length - 1]) + 1;
    else at = rest.length;
    rest.splice(at, 0, id);
    return rest;
  }

  // Where a dragged item lands: the number of items whose middle is left of x.
  function dropIndex(midpoints, x) {
    let n = 0;
    for (const m of midpoints) { if (m < x) n++; else break; }
    return n;
  }

  // Like dropIndex, for items that wrap onto several rows. `rects` are the items' boxes in
  // order ({ left, right, top, bottom }). The pointer picks a row by y (above the first row
  // means the first, below the last means the last), then counts the items in that row whose
  // middle is left of x, plus every item in the rows above it.
  function dropIndexRows(rects, x, y) {
    const rows = [];
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const row = rows[rows.length - 1];
      if (row && r.top < row.bottom - 1) {
        row.bottom = Math.max(row.bottom, r.bottom);
        row.end = i + 1;
      } else {
        rows.push({ start: i, end: i + 1, top: r.top, bottom: r.bottom });
      }
    }
    if (!rows.length) return 0;
    let chosen = rows[rows.length - 1];
    for (let i = 0; i < rows.length; i++) {
      if (y < rows[i].bottom) { chosen = rows[i]; break; }
    }
    let n = chosen.start;
    for (let i = chosen.start; i < chosen.end; i++) {
      if ((rects[i].left + rects[i].right) / 2 < x) n++; else break;
    }
    return n;
  }

  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }

  // A copy of the layout settings out of `settings` (defaults for missing ones).
  function snapshotLayout(settings) {
    const defaults = layoutDefaults();
    const out = {};
    LAYOUT_KEYS.forEach(function (k) {
      out[k] = clone(settings && settings[k] !== undefined ? settings[k] : defaults[k]);
    });
    return out;
  }

  // The layout settings that differ between two layouts, as { key: newValue }.
  function changedLayoutKeys(before, after) {
    const out = {};
    LAYOUT_KEYS.forEach(function (k) {
      if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) out[k] = clone(after[k]);
    });
    return out;
  }

  const api = { LAYOUT_KEYS, layoutDefaults, validTabOrder, validSlotOrder, applySavedOrder, reorderWithin, dropIndex, dropIndexRows,
    snapshotLayout, changedLayoutKeys, DOCKS, PANE_IDS, MAX_PANE_TABS, WEBVIEW_MIN, HANDLE_PX, paneId, parsePane, validPanes, validActive,
    validSplits, validWidths, widthOf, splitOf, secondDockFits, placeTabs, moveTab, migrateLegacy, SIDES, DEFAULT_SIDE, MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH, validSide, sideOf, otherSide, clampWidth, widthFromPointer };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PanelLayout = api;
})(typeof window !== "undefined" ? window : globalThis);
