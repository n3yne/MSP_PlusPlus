"use strict";

const { buildItems, labelFor, MAX_ITEMS } = require("../src/shared/nav-history");

const mk = (n) => Array.from({ length: n }, (_, i) => ({ url: "https://x.test/" + i, title: "Page " + i }));

describe("buildItems", () => {
  test("lists newest first and marks the current page", () => {
    const items = buildItems(mk(3), 1);
    expect(items.map((i) => i.index)).toEqual([2, 1, 0]);
    expect(items.map((i) => i.current)).toEqual([false, true, false]);
    expect(items[1].label).toBe("Page 1");
  });

  test("falls back to the URL, then a placeholder, when there is no title", () => {
    expect(labelFor({ url: "https://a.test/", title: "  " })).toBe("https://a.test/");
    expect(labelFor({})).toBe("(blank page)");
  });

  test("windows long histories around the current page", () => {
    const items = buildItems(mk(100), 50);
    expect(items).toHaveLength(MAX_ITEMS);
    expect(items.some((i) => i.current && i.index === 50)).toBe(true);
    const near = buildItems(mk(100), 99);
    expect(near[0].index).toBe(99);
    expect(near).toHaveLength(MAX_ITEMS);
    expect(buildItems(mk(100), 0)[MAX_ITEMS - 1].index).toBe(0);
  });

  test("handles empty or bad input", () => {
    expect(buildItems(null, 0)).toEqual([]);
    expect(buildItems([], 0)).toEqual([]);
    expect(buildItems(mk(2), 9).find((i) => i.current).index).toBe(1);
  });
});
