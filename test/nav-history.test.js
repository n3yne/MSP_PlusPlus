"use strict";

const { buildItems, labelFor, attach, MAX_ITEMS } = require("../src/shared/nav-history");

const { makePage, el, Event } = require("./page-dom");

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

describe("press and hold", () => {
  async function openMenu() {
    const page = makePage({ window: {} });
    const back = el("button");
    back.getBoundingClientRect = () => ({ left: 0, top: 0, right: 30, bottom: 30 });
    page.body.appendChild(back);
    page.document.defaultView = { innerWidth: 800, innerHeight: 600, addEventListener() {} };
    const jumps = [];
    attach({
      document: page.document,
      backBtn: back,
      getHistory: async () => ({ entries: mk(3), index: 2 }),
      goToIndex: (i) => jumps.push(i),
    });
    jest.useFakeTimers();
    back.dispatchEvent(new Event("mousedown", { bubbles: true, button: 0 }));
    await jest.advanceTimersByTimeAsync(600);
    jest.useRealTimers();
    return { page, jumps, rows: () => page.body.querySelectorAll(".nav-history-item") };
  }
  const release = (row, init) =>
    row.dispatchEvent(new Event("mouseup", Object.assign({ bubbles: true, button: 0, clientX: 50, clientY: 80, stopPropagation() {} }, init)));

  test("letting go on a page goes to it and closes the menu", async () => {
    const menu = await openMenu();
    release(menu.rows()[2]);
    expect(menu.jumps).toEqual([0]);
    expect(menu.rows()).toHaveLength(0);
  });

  test("letting go over the button, or with the right button, picks nothing", async () => {
    const menu = await openMenu();
    release(menu.rows()[2], { clientX: 10, clientY: 10 });
    release(menu.rows()[2], { button: 2 });
    expect(menu.jumps).toEqual([]);
    expect(menu.rows()).toHaveLength(3);
  });
});
