const P = require("../src/shared/panel-layout");
const { DEFAULT_SETTINGS, validateSettings } = require("../src/main/utils");

describe("panel layout: side", () => {
  test("validSide accepts left and right only", () => {
    expect(P.validSide("left")).toBe(true);
    expect(P.validSide("right")).toBe(true);
    expect(P.validSide("top")).toBe(false);
    expect(P.validSide(1)).toBe(false);
    expect(P.validSide(null)).toBe(false);
    expect(P.validSide(undefined)).toBe(false);
  });

  test("sideOf is left only when asked, otherwise right", () => {
    expect(P.sideOf({ sidePanelSide: "left" })).toBe("left");
    expect(P.sideOf({ sidePanelSide: "right" })).toBe("right");
    expect(P.sideOf({ sidePanelSide: "bogus" })).toBe("right");
    expect(P.sideOf({})).toBe("right");
    expect(P.sideOf(null)).toBe("right");
  });

  test("otherSide flips left and right", () => {
    expect(P.otherSide("left")).toBe("right");
    expect(P.otherSide("right")).toBe("left");
  });
});

describe("panel layout: width", () => {
  test("clampWidth keeps the width in range and defaults bad values", () => {
    expect(P.clampWidth(400)).toBe(400);
    expect(P.clampWidth(100)).toBe(P.MIN_WIDTH);
    expect(P.clampWidth(5000)).toBe(P.MAX_WIDTH);
    expect(P.clampWidth(333.6)).toBe(334);
    expect(P.clampWidth("400")).toBe(P.DEFAULT_WIDTH);
    expect(P.clampWidth(NaN)).toBe(P.DEFAULT_WIDTH);
    expect(P.clampWidth(undefined)).toBe(P.DEFAULT_WIDTH);
  });

  test("widthFromPointer measures from the edge the panel is on", () => {
    expect(P.widthFromPointer("right", 600, 0, 1000)).toBe(400);
    expect(P.widthFromPointer("left", 350, 0, 1000)).toBe(350);
    expect(P.widthFromPointer("left", 350, 50, 1000)).toBe(300);
  });

  test("widthFromPointer clamps a drag past the limits", () => {
    expect(P.widthFromPointer("right", 990, 0, 1000)).toBe(P.MIN_WIDTH);
    expect(P.widthFromPointer("right", 10, 0, 1000)).toBe(P.MAX_WIDTH);
    expect(P.widthFromPointer("left", 10, 0, 1000)).toBe(P.MIN_WIDTH);
    expect(P.widthFromPointer("left", 990, 0, 1000)).toBe(P.MAX_WIDTH);
  });
});

describe("sidePanelSide setting", () => {
  test("defaults to right and validates", () => {
    expect(DEFAULT_SETTINGS.sidePanelSide).toBe("right");
    expect(validateSettings(DEFAULT_SETTINGS)).toBe(true);
  });

  test("accepts left, right and missing; rejects anything else", () => {
    expect(validateSettings({ ...DEFAULT_SETTINGS, sidePanelSide: "left" })).toBe(true);
    expect(validateSettings({ ...DEFAULT_SETTINGS, sidePanelSide: "right" })).toBe(true);
    const missing = { ...DEFAULT_SETTINGS };
    delete missing.sidePanelSide;
    expect(validateSettings(missing)).toBe(true);
    for (const bad of ["top", 1, null, true]) {
      expect(validateSettings({ ...DEFAULT_SETTINGS, sidePanelSide: bad })).toBe(false);
    }
  });
});

describe("panel layout: panes", () => {
  test("parsePane and paneId round-trip, rejecting unknown panes", () => {
    expect(P.parsePane("second-bottom")).toEqual({ dock: "second", half: "bottom" });
    expect(P.parsePane("main-top")).toEqual({ dock: "main", half: "top" });
    expect(P.parsePane("bottom-dock")).toBeNull();
    expect(P.parsePane(5)).toBeNull();
    expect(P.paneId("main", "bottom")).toBe("main-bottom");
  });

  test("placeTabs defaults to main-top and keeps display order", () => {
    expect(P.placeTabs(["a", "b", "c"], {})).toEqual({ "main-top": ["a", "b", "c"], "main-bottom": [], "second-top": [], "second-bottom": [] });
    expect(P.placeTabs(["a", "b", "c", "d"], { b: "main-bottom", c: "second-top", d: "second-bottom" }))
      .toEqual({ "main-top": ["a"], "main-bottom": ["b"], "second-top": ["c"], "second-bottom": ["d"] });
    expect(P.placeTabs(["a"], undefined)["main-top"]).toEqual(["a"]);
  });

  test("placeTabs puts an unknown saved pane in main-top and ignores tabs that aren't open", () => {
    expect(P.placeTabs(["a"], { a: "right-rail", gone: "second-top" })["main-top"]).toEqual(["a"]);
    expect(P.placeTabs(["a"], { gone: "second-top" })["second-top"]).toEqual([]);
  });

  test("placeTabs moves a dock's bottom tabs up when its top is empty", () => {
    const p = P.placeTabs(["a", "b"], { a: "main-bottom", b: "second-bottom" });
    expect(p["main-top"]).toEqual(["a"]);
    expect(p["main-bottom"]).toEqual([]);
    expect(p["second-top"]).toEqual(["b"]);
  });

  test("placeTabs folds the second panel into the main one when it doesn't fit", () => {
    const p = P.placeTabs(["a", "b", "c"], { b: "second-top", c: "second-bottom" }, { secondFits: false });
    expect(p["main-top"]).toEqual(["a", "b"]);
    expect(p["main-bottom"]).toEqual(["c"]);
    expect(p["second-top"]).toEqual([]);
  });

  test("moveTab sets, replaces and clears a tab's pane without touching others", () => {
    expect(P.moveTab({}, "a", "second-top")).toEqual({ a: "second-top" });
    expect(P.moveTab({ a: "second-top", b: "main-bottom" }, "a", "main-top")).toEqual({ b: "main-bottom" });
    expect(Object.keys(P.moveTab({ a: "second-top", b: "main-bottom" }, "a", "main-bottom"))).toEqual(["b", "a"]);
    expect(P.moveTab({ gone: "second-top" }, "a", "main-bottom")).toEqual({ gone: "second-top", a: "main-bottom" });
    expect(P.moveTab(undefined, "a", "main-top")).toEqual({});
  });

  test("moveTab keeps at most 64 entries, dropping the oldest", () => {
    let panes = {};
    for (let i = 0; i < 70; i++) panes = P.moveTab(panes, "t" + i, "second-top");
    expect(Object.keys(panes)).toHaveLength(64);
    expect(panes.t0).toBeUndefined();
    expect(panes.t69).toBe("second-top");
  });

  test("validators accept good maps, a future pane id, and reject bad ones", () => {
    expect(P.validPanes({ notes: "second-top", x: "bottom-dock" })).toBe(true);
    expect(P.validPanes(undefined)).toBe(true);
    expect(P.validPanes([])).toBe(false);
    expect(P.validPanes({ "Bad Id": "main-top" })).toBe(false);
    expect(P.validPanes({ a: 5 })).toBe(false);
    expect(P.validActive({ "main-top": "notes", "main-bottom": "" })).toBe(true);
    expect(P.validActive({ "main-top": "Not valid!" })).toBe(false);
    expect(P.validSplits({ main: 0.4, second: 0.6 })).toBe(true);
    expect(P.validSplits({ main: 0.99 })).toBe(false);
    expect(P.validSplits({ third: 0.5 })).toBe(false);
    expect(P.validWidths({ main: 400, second: 300 })).toBe(true);
    expect(P.validWidths({ main: 100 })).toBe(false);
    expect(P.validWidths({ main: 400.5 })).toBe(false);
    expect(P.validWidths({ other: 400 })).toBe(false);
  });

  test("widthOf and splitOf fall back to defaults", () => {
    expect(P.widthOf({}, "main")).toBe(P.DEFAULT_WIDTH);
    expect(P.widthOf({ second: 500 }, "second")).toBe(500);
    expect(P.widthOf(undefined, "main")).toBe(P.DEFAULT_WIDTH);
    expect(P.splitOf({ main: 0.3 }, "main")).toBe(0.3);
    expect(P.splitOf({}, "second")).toBe(0.5);
  });

  test("secondDockFits needs room for the page plus both panels", () => {
    // 400 page + 10 handles + 380 main + 280 second = 1070
    expect(P.secondDockFits(1070, {})).toBe(true);
    expect(P.secondDockFits(1069, {})).toBe(false);
    expect(P.secondDockFits(1170, { main: 480 })).toBe(true);
    expect(P.secondDockFits(1169, { main: 480 })).toBe(false);
  });
});

describe("panel layout: migrating the 0.8.16 layout", () => {
  test("bottom tabs, selected tabs and split become pane settings, old keys stay", () => {
    const raw = { sidePanelBottomTabs: ["recent"], sidePanelTab: "notes", sidePanelBottomTab: "recent", sidePanelSplit: 0.4 };
    P.migrateLegacy(raw);
    expect(raw.sidePanelPanes).toEqual({ recent: "main-bottom" });
    expect(raw.sidePanelActive).toEqual({ "main-top": "notes", "main-bottom": "recent" });
    expect(raw.sidePanelSplits).toEqual({ main: 0.4 });
    expect(raw.sidePanelBottomTabs).toEqual(["recent"]);
  });

  test("drops invalid old values and does nothing twice", () => {
    const raw = { sidePanelBottomTabs: "nope", sidePanelTab: "Bad Id", sidePanelSplit: 3 };
    P.migrateLegacy(raw);
    expect(raw.sidePanelPanes).toEqual({});
    expect(raw.sidePanelActive).toEqual({});
    expect(raw.sidePanelSplits).toEqual({});
    raw.sidePanelPanes = { a: "second-top" };
    P.migrateLegacy(raw);
    expect(raw.sidePanelPanes).toEqual({ a: "second-top" });
  });

  test("leaves settings alone when there is nothing to migrate or panes already exist", () => {
    const empty = {};
    expect(P.migrateLegacy(empty)).toEqual({});
    const has = { sidePanelPanes: { a: "second-top" }, sidePanelBottomTabs: ["x"] };
    P.migrateLegacy(has);
    expect(has.sidePanelPanes).toEqual({ a: "second-top" });
    expect(P.migrateLegacy(null)).toBeNull();
  });

  test("migrateCoreSettings runs it, and the new keys validate", () => {
    const { migrateCoreSettings } = require("../src/main/utils");
    const raw = migrateCoreSettings({ sidePanelBottomTabs: ["recent"], sidePanelSplit: 0.3 });
    expect(raw.sidePanelPanes).toEqual({ recent: "main-bottom" });
    expect(validateSettings({ ...DEFAULT_SETTINGS, ...raw })).toBe(true);
    expect(validateSettings({ ...DEFAULT_SETTINGS, sidePanelWidths: { main: 50 } })).toBe(false);
  });
});

describe("panel layout: Customize Layout rules", () => {
  test("applySavedOrder keeps the saved order and ignores ids that are gone", () => {
    expect(P.applySavedOrder(["a", "b", "c"], ["c", "a", "b"])).toEqual(["c", "a", "b"]);
    expect(P.applySavedOrder(["a", "b", "c"], ["c", "gone", "a", "b"])).toEqual(["c", "a", "b"]);
    expect(P.applySavedOrder(["a", "b", "c"], [])).toEqual(["a", "b", "c"]);
    expect(P.applySavedOrder(["a", "b", "c"], undefined)).toEqual(["a", "b", "c"]);
    expect(P.applySavedOrder(["a", "b"], ["b", "b", "a"])).toEqual(["b", "a"]);
  });

  test("applySavedOrder puts a new id after the one before it in plugin order", () => {
    // saved: c a b; d is new and comes after c in the natural order
    expect(P.applySavedOrder(["a", "b", "c", "d"], ["c", "a", "b"])).toEqual(["c", "d", "a", "b"]);
    expect(P.applySavedOrder(["x", "a", "b"], ["b", "a"])).toEqual(["x", "b", "a"]);
    expect(P.applySavedOrder(["a", "n", "b"], ["b", "a"])).toEqual(["b", "a", "n"]);
  });

  test("reorderWithin moves an id among the peers of its pane, leaving other ids alone", () => {
    const all = ["a", "b", "c", "d"];
    // pane holds a, c; move d into the pane before c
    expect(P.reorderWithin(all, ["a", "c"], "d", 1)).toEqual(["a", "b", "d", "c"]);
    // to the end of the pane
    expect(P.reorderWithin(all, ["a", "c"], "d", 2)).toEqual(["a", "b", "c", "d"]);
    // to the start
    expect(P.reorderWithin(all, ["a", "c"], "d", 0)).toEqual(["d", "a", "b", "c"]);
    // the id is ignored if it is already in the peers
    expect(P.reorderWithin(all, ["a", "c", "d"], "d", 0)).toEqual(["d", "a", "b", "c"]);
  });

  test("reorderWithin into an empty pane goes to the end, and clamps the index", () => {
    expect(P.reorderWithin(["a", "b"], [], "a", 0)).toEqual(["b", "a"]);
    expect(P.reorderWithin(["a", "b", "c"], ["b"], "a", 99)).toEqual(["b", "a", "c"]);
    expect(P.reorderWithin(["a", "b", "c"], ["b"], "a", -4)).toEqual(["a", "b", "c"]);
  });

  test("dropIndexRows picks the row by y, then counts by x", () => {
    const box = (l, t) => ({ left: l, right: l + 40, top: t, bottom: t + 20 });
    const rects = [box(0, 0), box(40, 0), box(80, 0), box(0, 20), box(40, 20)];
    expect(P.dropIndexRows(rects, 50, 5)).toBe(1);
    expect(P.dropIndexRows(rects, 500, 5)).toBe(3);
    expect(P.dropIndexRows(rects, 5, 25)).toBe(3);
    expect(P.dropIndexRows(rects, 500, 25)).toBe(5);
    expect(P.dropIndexRows(rects, 500, 999)).toBe(5);
    expect(P.dropIndexRows(rects, 5, -10)).toBe(0);
    expect(P.dropIndexRows([], 5, 5)).toBe(0);
  });

  test("dropIndex counts the items whose middle is left of the pointer", () => {
    expect(P.dropIndex([10, 50, 90], 0)).toBe(0);
    expect(P.dropIndex([10, 50, 90], 30)).toBe(1);
    expect(P.dropIndex([10, 50, 90], 1000)).toBe(3);
    expect(P.dropIndex([], 5)).toBe(0);
  });

  test("snapshotLayout copies, fills defaults and detaches from the source", () => {
    const src = { sidePanelSide: "left", sidePanelPanes: { a: "second-top" }, other: 1 };
    const snap = P.snapshotLayout(src);
    expect(Object.keys(snap).sort()).toEqual(P.LAYOUT_KEYS.slice().sort());
    expect(snap.sidePanelSide).toBe("left");
    expect(snap.sidePanelTabOrder).toEqual([]);
    snap.sidePanelPanes.a = "main-top";
    expect(src.sidePanelPanes.a).toBe("second-top");
  });

  test("changedLayoutKeys returns only what differs", () => {
    const before = P.snapshotLayout({});
    const after = P.snapshotLayout({ sidePanelTabOrder: ["b", "a"] });
    expect(P.changedLayoutKeys(before, after)).toEqual({ sidePanelTabOrder: ["b", "a"] });
    expect(P.changedLayoutKeys(before, P.snapshotLayout({}))).toEqual({});
  });

  test("layout defaults match the app's default settings for every layout key", () => {
    const defaults = P.layoutDefaults();
    P.LAYOUT_KEYS.forEach((k) => expect(DEFAULT_SETTINGS[k]).toEqual(defaults[k]));
  });

  test("order validators accept unique ids and reject the rest", () => {
    expect(P.validTabOrder(["a", "b"])).toBe(true);
    expect(P.validTabOrder(undefined)).toBe(true);
    expect(P.validTabOrder(["a", "a"])).toBe(false);
    expect(P.validTabOrder(["Bad Id"])).toBe(false);
    expect(P.validTabOrder("a")).toBe(false);
    expect(P.validSlotOrder(["metrics", "time"])).toBe(true);
    expect(P.validSlotOrder(new Array(33).fill(0).map((_, i) => "s" + i))).toBe(false);
    expect(validateSettings({ ...DEFAULT_SETTINGS, sidePanelTabOrder: ["a", "a"] })).toBe(false);
    expect(validateSettings({ ...DEFAULT_SETTINGS, barStripOrder: ["metrics"] })).toBe(true);
  });
});
