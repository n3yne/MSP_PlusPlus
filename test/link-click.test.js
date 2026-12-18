"use strict";

const { isCtrlMiddleClick, isRecentClick, opensInBackground, CLICK_WINDOW_MS } = require("../src/shared/link-click");

describe("isCtrlMiddleClick", () => {
  const press = (button, control, time) => ({ button, control, time });

  test("is true for a recent Ctrl+middle press", () => {
    expect(isCtrlMiddleClick(press("middle", true, 1000), 1100)).toBe(true);
  });

  test("is false for plain middle-click and Ctrl+left-click", () => {
    expect(isCtrlMiddleClick(press("middle", false, 1000), 1100)).toBe(false);
    expect(isCtrlMiddleClick(press("left", true, 1000), 1100)).toBe(false);
  });

  test("is false when the press is old, in the future or missing", () => {
    expect(isCtrlMiddleClick(press("middle", true, 1000), 1000 + CLICK_WINDOW_MS + 1)).toBe(false);
    expect(isCtrlMiddleClick(press("middle", true, 2000), 1000)).toBe(false);
    expect(isCtrlMiddleClick(null, 1000)).toBe(false);
  });
});

describe("opensInBackground", () => {
  test("a link that was not middle- or Ctrl-clicked never stays behind", () => {
    expect(opensInBackground(false, false, true)).toBe(false);
    expect(opensInBackground(false, true, false)).toBe(false);
  });

  test("middle-click and Ctrl+click follow the setting", () => {
    expect(opensInBackground(true, false, true)).toBe(true);
    expect(opensInBackground(true, false, false)).toBe(false);
  });

  test("Ctrl+middle-click does the opposite of the setting", () => {
    expect(opensInBackground(true, true, false)).toBe(true);
    expect(opensInBackground(true, true, true)).toBe(false);
  });

  test("a missing setting counts as off", () => {
    expect(opensInBackground(true, true, undefined)).toBe(true);
  });
});

describe("isRecentClick", () => {
  test("is true for a press or release just now, whatever the button", () => {
    expect(isRecentClick({ button: "left", control: false, time: 1000 }, 1100)).toBe(true);
    expect(isRecentClick({ button: "middle", control: true, time: 1000 }, 1000 + CLICK_WINDOW_MS)).toBe(true);
  });

  test("is false when old, in the future, or when there was no click (keyboard or script only)", () => {
    expect(isRecentClick({ button: "left", time: 1000 }, 1000 + CLICK_WINDOW_MS + 1)).toBe(false);
    expect(isRecentClick({ button: "left", time: 2000 }, 1000)).toBe(false);
    expect(isRecentClick(null, 1000)).toBe(false);
    expect(isRecentClick({}, 1000)).toBe(false);
  });
});
