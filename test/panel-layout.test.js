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
