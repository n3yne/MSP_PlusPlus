"use strict";

// Where metrics show (the bar, the Metrics side panel tab, or both) and in what
// order: the layout helpers, what gets read, dragging, the card menu and saving.

const fs = require("fs");
const path = require("path");
const { el, Event } = require("./page-dom");
const plugin = require("../plugins/metrics-bar/main");

const read = (name) => fs.readFileSync(path.join(__dirname, "../plugins/metrics-bar", name), "utf-8");
const RENDERER = read("renderer.js");
const SETTINGS_PAGE = read("settings.js");

const helperBlock = (source) => source.slice(
  source.indexOf("// --- Layout helpers"), source.indexOf("// --- End of layout helpers ---"));
const helpers = new Function(
  helperBlock(RENDERER) + "return { resolveLayout, moveBefore, setPlace, definedMetricIds };")();

describe("layout helpers", () => {
  test("the main window and Settings have the same copy", () => {
    expect(helperBlock(RENDERER).length).toBeGreaterThan(100);
    expect(helperBlock(SETTINGS_PAGE)).toBe(helperBlock(RENDERER));
  });

  test("no layout puts everything in the bar in definition order", () => {
    expect(helpers.resolveLayout(undefined, ["a", "b"])).toEqual({ bar: ["a", "b"], panel: [] });
  });

  test("drops unknown and repeated ids, keeps both places, adds new ones at the end of the bar", () => {
    const layout = { bar: ["b", "x", "b"], panel: ["b", "c", "c"] };
    expect(helpers.resolveLayout(layout, ["a", "b", "c", "d"])).toEqual({ bar: ["b", "a", "d"], panel: ["b", "c"] });
  });

  test("moves to the start, middle and end", () => {
    const list = ["a", "b", "c"];
    expect(helpers.moveBefore(list, "c", "a")).toEqual(["c", "a", "b"]);
    expect(helpers.moveBefore(list, "a", "c")).toEqual(["b", "a", "c"]);
    expect(helpers.moveBefore(list, "a", null)).toEqual(["b", "c", "a"]);
    expect(helpers.moveBefore(list, "a", "a")).toEqual(list);
  });

  test("a metric always keeps at least one place", () => {
    const layout = { bar: ["a"], panel: [] };
    expect(helpers.setPlace(layout, "bar", "a", false)).toBe(layout);
    const both = helpers.setPlace(layout, "panel", "a", true);
    expect(both).toEqual({ bar: ["a"], panel: ["a"] });
    expect(helpers.setPlace(both, "bar", "a", false)).toEqual({ bar: [], panel: ["a"] });
  });
});

describe("main process", () => {
  test("accepts a layout and refuses a damaged one", () => {
    const ok = (metricsLayout) => plugin.validateSettings({ metricsLayout });
    expect(plugin.validateSettings({})).toBe(true);
    expect(ok({ bar: ["a"], panel: [] })).toBe(true);
    expect(ok({ bar: ["a"], later: 1 })).toBe(true);
    expect(ok(null)).toBe(false);
    expect(ok([])).toBe(false);
    expect(ok({ bar: "a" })).toBe(false);
    expect(ok({ panel: [1] })).toBe(false);
    expect(ok({ panel: ["x".repeat(51)] })).toBe(false);
    expect(ok({ bar: Array(501).fill("a") })).toBe(false);
  });

  test("a failing metric on show doesn't pause the ones that aren't", async () => {
    const metric = (id) => ({
      id, label: id, path: "/" + id, pick: "total", mode: "value", sumField: "", decimals: 0,
      prefix: "", suffix: "", clickUrl: "", weeklyTarget: "", resetsWeekly: false,
    });
    const handlers = {};
    const fetch = jest.fn(async (url) => ({
      status: url.endsWith("bad") ? 500 : 200, ok: !url.endsWith("bad"),
      headers: { get: () => null }, json: async () => ({ total: 1 }),
    }));
    plugin.init({
      getSettings: () => ({ metricsApiConnections: [{
        id: "ac-1", name: "", baseUrl: "https://api.example.com", auth: { type: "none" },
        intervalMinutes: 30, metrics: [metric("bad"), metric("good")],
      }] }),
      registerSettingsTransformer: () => {},
      handle: (name, fn) => { handlers[name] = fn; },
      fetch,
    });
    const run = (metricIds) => handlers["api-read"]({ connectionId: "ac-1", vars: {}, metricIds });
    await run(["bad"]);
    const next = await run(["bad", "good"]);
    expect(next.results.good).toMatchObject({ value: "1" });
    expect(next.results.bad.error).toMatch(/trying again at/);
  });

  test("api-read reads only the metrics asked for, or all without a list", async () => {
    const metric = (id) => ({
      id, label: id, path: "/" + id, pick: "total", mode: "value", sumField: "", decimals: 0,
      prefix: "", suffix: "", clickUrl: "", weeklyTarget: "", resetsWeekly: false,
    });
    const handlers = {};
    const fetch = jest.fn(async () => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => ({ total: 1 }) }));
    plugin.init({
      getSettings: () => ({ metricsApiConnections: [{
        id: "ac-1", name: "", baseUrl: "https://api.example.com", auth: { type: "none" },
        intervalMinutes: 30, metrics: [metric("m1"), metric("m2")],
      }] }),
      registerSettingsTransformer: () => {},
      handle: (name, fn) => { handlers[name] = fn; },
      fetch,
    });
    const some = await handlers["api-read"]({ connectionId: "ac-1", vars: {}, manual: true, metricIds: ["m2"] });
    expect(Object.keys(some.results)).toEqual(["m2"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const all = await handlers["api-read"]({ connectionId: "ac-1", vars: {}, manual: true });
    expect(Object.keys(all.results)).toEqual(["m1", "m2"]);
  });
});

// ---------- The main window ----------

const DASHBOARD = {
  id: "db1", url: "https://acme.freshservice.com/a/dashboard/7",
  fields: [{ id: "open", label: "Open", selector: ".open" }, { id: "done", label: "Closed", selector: ".done" }],
};
const apiMetric = (id, label) => ({ id, label, path: "/s", pick: "total", mode: "value", sumField: "" });
const CONNECTION = {
  id: "ac-1", name: "Phone", baseUrl: "https://api.example.com", auth: { type: "none" }, intervalMinutes: 30,
  metrics: [apiMetric("calls", "Calls"), apiMetric("missed", "Missed")],
};
const settingsWith = (over) => Object.assign({
  metricsBarEnabled: true, metricsBarInterval: 15,
  metricsBarDashboards: [DASHBOARD], metricsApiConnections: [CONNECTION],
}, over);

function setup(settings, options = {}) {
  const body = el("body");
  body.isDocumentRoot = true;
  const byId = {};
  const getById = (id) => {
    if (!byId[id]) { byId[id] = el("div"); body.appendChild(byId[id]); }
    return byId[id];
  };
  getById("webview-area").insertBefore = (node) => body.appendChild(node);
  const loads = [];
  const tabs = [];
  const saves = [];
  const listeners = {};
  const invoke = jest.fn(async (plugin, action, data) => ({
    requested: true,
    results: Object.fromEntries((data.metricIds || []).map((id) => [id, { value: "5" }])),
  }));
  global.localStorage = { getItem: () => null, setItem: () => {} };
  const documentListeners = {};
  global.document = {
    body,
    getElementById: getById,
    addEventListener: (name, fn) => { documentListeners[name] = fn; },
    createElement(tag) {
      const node = el(tag);
      if (tag === "webview") {
        Object.defineProperty(node, "src", {
          get: () => "about:blank",
          set: (v) => {
            if (v === "about:blank") return;
            loads.push(v);
            Promise.resolve().then(() => node.dispatchEvent(new Event("did-finish-load")));
          },
        });
        node.removeEventListener = () => {};
        node.getURL = () => DASHBOARD.url;
        node.executeJavaScript = async () => ({ open: "1", done: "2" });
      }
      return node;
    },
  };
  global.window = {
    pluginAPI: {
      getSettings: () => settings,
      events: { on: (name, fn) => { listeners[name] = fn; } },
      browser: { newTab: () => {} },
      invoke,
      ui: {
        addSidePanelTab: (opts) => {
          const tab = { opts, element: el("div") };
          body.appendChild(tab.element);
          tabs.push(tab);
          return { element: tab.element };
        },
      },
    },
    backupAPI: {
      saveSettings: (patch) => { saves.push(patch); return options.save ? options.save() : Promise.resolve({ success: true }); },
    },
  };
  new Function(RENDERER)();

  const bar = getById("metrics-bar-items");
  const panel = () => tabs[0] && tabs[0].element.querySelector(".metrics-panel-items");
  const ids = (container) => container.children.map((c) => c.getAttribute("data-id"));
  return {
    body, bar, panel, ids, loads, tabs, saves, listeners, invoke, documentListeners,
    change: (patch) => { settings = Object.assign({}, settings, patch); listeners["settings:changed"](settings); },
    menu: () => body.querySelector(".metrics-menu"),
  };
}

const card = (container, id) => container.children.find((c) => c.getAttribute("data-id") === id);
function fire(node, type, init) {
  node.dispatchEvent(new Event(type, Object.assign({ bubbles: true, preventDefault() {}, stopPropagation() {} }, init)));
}
// Lays the cards out in one row, 40px wide with 6px gaps.
function layOut(container) {
  container.children.forEach((c, i) => {
    c.getBoundingClientRect = () => ({ left: i * 46, top: 0, width: 40, height: 40 });
  });
  container.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 40 });
}
function dropAt(container, from, clientX, clientY = 20) {
  layOut(container);
  fire(card(container, from), "dragstart");
  fire(container, "drop", { clientX, clientY });
}
// Drops the card `from` on the left or right half of the card `to`.
function drag(container, from, to, side = "left") {
  const i = container.children.indexOf(card(container, to));
  dropAt(container, from, i * 46 + (side === "left" ? 5 : 35));
}
const choose = (t, container, id, label) => {
  fire(card(container, id), "contextmenu", { clientX: 5, clientY: 5 });
  const item = t.menu().children.find((c) => c.textContent.endsWith(label));
  fire(item, "click");
};

describe("the main window", () => {
  let innerHTML;
  beforeAll(() => {
    // Every element empties on innerHTML = "", as in a page.
    const proto = Object.getPrototypeOf(Object.getPrototypeOf(el("input")));
    innerHTML = Object.getOwnPropertyDescriptor(proto, "innerHTML");
    Object.defineProperty(proto, "innerHTML", {
      configurable: true,
      get: innerHTML.get,
      set(v) { this._html = String(v); if (v === "") this.childNodes = []; },
    });
  });
  afterAll(() => {
    Object.defineProperty(Object.getPrototypeOf(Object.getPrototypeOf(el("input"))), "innerHTML", innerHTML);
  });
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    delete global.window;
    delete global.document;
    delete global.localStorage;
  });
  const settle = () => jest.advanceTimersByTimeAsync(10000);

  test("without a layout the bar is as before and no tab is made", async () => {
    const t = setup(settingsWith());
    await settle();
    expect(t.ids(t.bar)).toEqual(["open", "done", "calls", "missed"]);
    expect(t.tabs).toHaveLength(0);
  });

  test("the tab is made once, when it has a card, and says so when emptied", async () => {
    const t = setup(settingsWith());
    await settle();
    choose(t, t.bar, "calls", "Side panel tab");
    expect(t.tabs).toHaveLength(1);
    expect(t.tabs[0].opts).toMatchObject({ id: "metrics", label: "Metrics", order: 18 });
    expect(t.ids(t.panel())).toEqual(["calls"]);
    expect(t.saves).toEqual([{ metricsLayout: { bar: ["open", "done", "calls", "missed"], panel: ["calls"] } }]);
    choose(t, t.panel(), "calls", "Side panel tab");
    expect(t.ids(t.panel())).toEqual([]);
    expect(t.tabs[0].element.querySelector(".metrics-panel-empty").style.display).toBe("");
    choose(t, t.bar, "open", "Side panel tab");
    expect(t.tabs).toHaveLength(1);
  });

  test("the only place a metric has can't be unticked", async () => {
    const t = setup(settingsWith());
    await settle();
    fire(card(t.bar, "open"), "contextmenu", { clientX: 5, clientY: 5 });
    const item = t.menu().children[0];
    expect(item.textContent).toBe("✓ Metrics bar");
    expect(item.classList.contains("disabled")).toBe(true);
    t.documentListeners.keydown({ key: "Escape" });
    expect(t.menu()).toBeNull();
  });

  test("a drag reorders one place, saves only the layout and reads nothing", async () => {
    const t = setup(settingsWith({ metricsLayout: { bar: ["open", "done", "calls", "missed"], panel: ["done", "open"] } }));
    await settle();
    const loads = t.loads.length;
    const calls = t.invoke.mock.calls.length;
    drag(t.bar, "missed", "open");
    expect(t.ids(t.bar)).toEqual(["missed", "open", "done", "calls"]);
    expect(t.ids(t.panel())).toEqual(["done", "open"]);
    drag(t.bar, "missed", "calls", "right");
    expect(t.ids(t.bar)).toEqual(["open", "done", "calls", "missed"]);
    expect(t.saves.map(Object.keys)).toEqual([["metricsLayout"], ["metricsLayout"]]);
    await settle();
    expect(t.loads).toHaveLength(loads);
    expect(t.invoke.mock.calls).toHaveLength(calls);
  });

  test("a drop in the gap between two cards lands there, and past the last one at the end", async () => {
    const t = setup(settingsWith());
    await settle();
    dropAt(t.bar, "missed", 43);
    expect(t.ids(t.bar)).toEqual(["open", "missed", "done", "calls"]);
    dropAt(t.bar, "open", 900);
    expect(t.ids(t.bar)).toEqual(["missed", "done", "calls", "open"]);
    const saves = t.saves.length;
    dropAt(t.bar, "done", 43);
    expect(t.saves).toHaveLength(saves);
  });

  test("a metric that comes on show during a timed read is read straight after it", async () => {
    const t = setup(settingsWith({
      metricsBarEnabled: false, metricsBarInterval: 60, metricsApiConnections: [],
      metricsLayout: { bar: ["done"], panel: ["open"] },
    }));
    await settle();
    await jest.advanceTimersByTimeAsync(60 * 60 * 1000 - 10000 + 3100);
    expect(t.loads).toHaveLength(2);
    t.change({ metricsBarEnabled: true });
    await settle();
    expect(t.loads).toHaveLength(3);
  });

  test("Move earlier and Move later", async () => {
    const t = setup(settingsWith());
    await settle();
    choose(t, t.bar, "done", "Move earlier");
    expect(t.ids(t.bar)).toEqual(["done", "open", "calls", "missed"]);
    choose(t, t.bar, "done", "Move later");
    expect(t.ids(t.bar)).toEqual(["open", "done", "calls", "missed"]);
  });

  test("a metric in both places is read once", async () => {
    const t = setup(settingsWith({ metricsLayout: { bar: ["calls", "open"], panel: ["calls", "open"] } }));
    await settle();
    expect(t.ids(t.panel())).toEqual(["calls", "open"]);
    expect(t.ids(t.bar)).toEqual(["calls", "open", "done", "missed"]);
    expect(t.loads).toHaveLength(1);
    expect(t.invoke).toHaveBeenCalledTimes(1);
    expect(t.invoke.mock.calls[0][2].metricIds).toEqual(["calls", "missed"]);
  });

  test("with the bar hidden only the tab's metrics are read; showing it reads the rest", async () => {
    const t = setup(settingsWith({
      metricsBarEnabled: false,
      metricsLayout: { bar: ["open", "done", "missed"], panel: ["calls"] },
    }));
    await settle();
    expect(t.loads).toHaveLength(0);
    expect(t.invoke.mock.calls.map((c) => c[2].metricIds)).toEqual([["calls"]]);
    await jest.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(t.invoke.mock.calls.length).toBeGreaterThan(1);
    const before = t.invoke.mock.calls.length;
    t.change({ metricsBarEnabled: true });
    await settle();
    expect(t.loads).toHaveLength(1);
    expect(t.invoke.mock.calls.length).toBe(before + 1);
    expect(t.invoke.mock.calls[before][2].metricIds).toEqual(["calls", "missed"]);
    t.change({ metricsBarEnabled: false });
    await settle();
    expect(t.invoke.mock.calls.length).toBe(before + 1);
  });

  test("an emptied bar hides itself, and with nothing on show no timer runs", async () => {
    const t = setup(settingsWith({ metricsLayout: { bar: [], panel: ["open", "done", "calls", "missed"] } }));
    await settle();
    const barElement = t.body.querySelector(".metrics-bar") || null;
    expect(barElement && barElement.classList.contains("visible")).toBeFalsy();
    t.change({ metricsBarEnabled: false, sidePanelEnabled: false });
    expect(jest.getTimerCount()).toBe(0);
    const calls = t.invoke.mock.calls.length;
    await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(t.invoke.mock.calls).toHaveLength(calls);
  });

  test("a redraw that comes due during a drag waits for it to end", async () => {
    const t = setup(settingsWith());
    await settle();
    const first = card(t.bar, "open");
    fire(first, "dragstart");
    t.change({ metricsLayout: { bar: ["done", "open"], panel: [] } });
    expect(card(t.bar, "open")).toBe(first);
    fire(first, "dragend");
    expect(t.ids(t.bar)).toEqual(["done", "open", "calls", "missed"]);
  });

  test("nothing drags or opens a menu during Customize Layout", async () => {
    const t = setup(settingsWith());
    await settle();
    t.body.classList.add("layout-editing");
    drag(t.bar, "missed", "open");
    fire(card(t.bar, "open"), "contextmenu", { clientX: 5, clientY: 5 });
    expect(t.saves).toEqual([]);
    expect(t.menu()).toBeNull();
  });

  test("an old layout arriving before the save answers doesn't undo it", async () => {
    let answer;
    const t = setup(settingsWith(), { save: () => new Promise((resolve) => { answer = resolve; }) });
    await settle();
    drag(t.bar, "missed", "open");
    t.change({ theme: "light" });
    expect(t.ids(t.bar)[0]).toBe("missed");
    answer({ success: true });
    await settle();
    expect(t.ids(t.bar)[0]).toBe("missed");
  });

  test("a failed save puts the old order back and says so", async () => {
    const t = setup(settingsWith(), { save: () => Promise.resolve({ success: false }) });
    await settle();
    drag(t.bar, "missed", "open");
    await jest.advanceTimersByTimeAsync(0);
    expect(t.ids(t.bar)).toEqual(["open", "done", "calls", "missed"]);
    expect(t.body.children.some((c) => c.textContent === "Couldn't save the layout")).toBe(true);
  });
});

// ---------- Settings ----------

test("Settings lists both places, saves the layout on its own and leaves it out of other saves", () => {
  const saved = [];
  let panel;
  const node = (tag) => {
    const found = {};
    const listeners = {};
    const attributes = {};
    return {
      tagName: tag, children: [], style: {}, textContent: "", value: "", checked: false, attributes,
      set innerHTML(v) { this.children = []; },
      get firstChild() { return this.children[0] || null; },
      get lastChild() { return this.children[this.children.length - 1] || null; },
      classList: { add() {}, remove() {} },
      setAttribute(k, v) { attributes[k] = v; },
      appendChild(c) { this.children.push(c); return c; },
      querySelector(sel) { return (found[sel] = found[sel] || node("div")); },
      querySelectorAll() { return []; },
      addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
      focus() {},
      fire(name) { (listeners[name] || []).forEach((fn) => fn({})); },
    };
  };
  global.document = {
    body: node("body"), getElementById: () => node("div"), createElement: node,
    createTextNode: (text) => ({ textContent: text }), querySelectorAll: () => [],
  };
  global.window = {
    pluginSettingsAPI: {
      getSettings: () => settingsWith({ metricsLayout: { bar: [], panel: ["calls"] } }),
      saveSettings: (patch) => { saved.push(JSON.parse(JSON.stringify(patch))); },
      addPanel: (id, label, build) => { panel = node("div"); build(panel); },
      onSettingsChanged: () => {},
    },
    backupAPI: { saveSettings: async () => ({ success: true }), pluginInvoke: async () => ({}) },
  };
  new Function(SETTINGS_PAGE)();
  const list = panel.querySelector("#plugin-metrics-places-list");
  const walk = (n, out = []) => { out.push(n); (n.children || []).forEach((c) => walk(c, out)); return out; };
  const byLabel = (label) => walk(list).find((n) => n.attributes && n.attributes["aria-label"] === label);

  expect(walk(list).filter((n) => n.className === "metrics-field-config-label").map((n) => n.textContent))
    .toEqual(["Open", "Closed", "Missed", "Calls"]);
  byLabel("Move Closed up").fire("click");
  expect(saved[saved.length - 1]).toEqual({ metricsLayout: { bar: ["done", "open", "missed"], panel: ["calls"] } });
  const select = byLabel("Show Calls in");
  expect(select.value).toBe("panel");
  select.value = "bar";
  select.fire("change");
  expect(saved[saved.length - 1]).toEqual({ metricsLayout: { bar: ["done", "open", "missed", "calls"], panel: [] } });

  const toggle = panel.querySelector("#plugin-setting-metrics-enabled");
  toggle.checked = false;
  toggle.fire("change");
  expect(saved[saved.length - 1].metricsBarEnabled).toBe(false);
  expect(saved[saved.length - 1]).not.toHaveProperty("metricsLayout");

  delete global.window;
  delete global.document;
});
