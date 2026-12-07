"use strict";

const B = require("../src/shared/bar-strip");
const { validateSettings } = require("../src/main/utils");
const tt = require("../plugins/time-tracker/renderer");
const ttMain = require("../plugins/time-tracker/main");

describe("bar strip rules", () => {
  test("normalizeSlot fills defaults and rejects bad ids", () => {
    expect(B.normalizeSlot({ id: "metrics" })).toEqual({ id: "metrics", label: "metrics", order: 100, minWidth: 120, defaultWeight: 1 });
    expect(B.normalizeSlot({ id: "t", label: "Timer", order: 20, minWidth: 200, defaultWeight: 3 })).toMatchObject({ order: 20, minWidth: 200, defaultWeight: 3 });
    expect(() => B.normalizeSlot({ id: "Bad Id" })).toThrow();
    expect(() => B.normalizeSlot({})).toThrow();
  });

  test("orderSlots sorts by order, then by when they were added", () => {
    const list = [{ id: "c", order: 20 }, { id: "a", order: 10 }, { id: "b", order: 20 }];
    expect(B.orderSlots(list).map((s) => s.id)).toEqual(["a", "c", "b"]);
  });

  test("weightOf uses the saved weight, else the slot's default", () => {
    const slot = { id: "m", defaultWeight: 3 };
    expect(B.weightOf({ m: 2 }, slot)).toBe(2);
    expect(B.weightOf({ m: -1 }, slot)).toBe(3);
    expect(B.weightOf({}, slot)).toBe(3);
    expect(B.weightOf(undefined, slot)).toBe(3);
  });

  test("movePair keeps the combined weight and each side's minimum", () => {
    const r = B.movePair(3, 1, 300, 100, -100, 50, 50);
    expect(r.a + r.b).toBeCloseTo(4, 2);
    expect(r.a).toBeCloseTo(2, 2); // 200px of 400
    const stop = B.movePair(3, 1, 300, 100, 1000, 50, 80);
    expect(stop.b).toBeCloseTo(4 * 80 / 400, 2); // b stays 80px wide
    const low = B.movePair(3, 1, 300, 100, -1000, 120, 50);
    expect(low.a).toBeCloseTo(4 * 120 / 400, 2);
  });

  test("movePair with no room changes nothing", () => {
    expect(B.movePair(1, 2, 0, 0, 10, 0, 0)).toEqual({ a: 1, b: 2 });
  });

  test("resetPair drops only the two neighbours", () => {
    expect(B.resetPair({ a: 1, b: 2, c: 3 }, "a", "b")).toEqual({ c: 3 });
  });

  test("validWeights", () => {
    expect(B.validWeights(undefined)).toBe(true);
    expect(B.validWeights({})).toBe(true);
    expect(B.validWeights({ metrics: 2.5 })).toBe(true);
    expect(B.validWeights({ "Bad Id": 1 })).toBe(false);
    expect(B.validWeights({ a: 0 })).toBe(false);
    expect(B.validWeights({ a: "1" })).toBe(false);
    expect(B.validWeights([1])).toBe(false);
    expect(B.validWeights(null)).toBe(false);
  });

  test("the app only saves valid barStripWeights", () => {
    const base = { sidePanelEnabled: true, panelCollapsed: false, defaultUrl: "about:blank", theme: "dark" };
    expect(validateSettings(Object.assign({}, base, { barStripWeights: { metrics: 2 } }))).toBe(true);
    expect(validateSettings(Object.assign({}, base, { barStripWeights: { metrics: -2 } }))).toBe(false);
  });
});

describe("time tracker in the bar strip", () => {
  test("latestRunning picks the running timer started last", () => {
    const list = [{ id: "a", runningSince: 5 }, { id: "b", runningSince: 9 }, { id: "c", runningSince: null }, { id: "d", runningSince: 7 }];
    expect(tt.latestRunning(list).id).toBe("b");
    expect(tt.latestRunning([{ id: "c", runningSince: null }])).toBeNull();
    expect(tt.latestRunning([])).toBeNull();
  });

  test("the bar setting is a boolean, off by default", () => {
    expect(ttMain.defaultSettings.timeTrackerShowInBar).toBe(false);
    expect(ttMain.validateSettings({ timeTrackerShowInBar: true })).toBe(true);
    expect(ttMain.validateSettings({ timeTrackerShowInBar: "yes" })).toBe(false);
  });
});
