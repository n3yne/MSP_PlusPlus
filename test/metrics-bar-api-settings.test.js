"use strict";

// The API connections part of the Metrics Bar's settings page, against a stub
// DOM just big enough to click through it.

const fs = require("fs");
const path = require("path");
const rest = require("../plugins/metrics-bar/rest");

const SOURCE = fs.readFileSync(path.join(__dirname, "../plugins/metrics-bar/settings.js"), "utf-8");

function makeElement(tag) {
  const listeners = {};
  const found = {};
  const el = {
    tagName: tag, children: [], style: {}, textContent: "", value: "", checked: false, title: "",
    set innerHTML(v) { this.children = []; },
    get innerHTML() { return ""; },
    get firstChild() { return this.children[0] || null; },
    get lastChild() { return this.children[this.children.length - 1] || null; },
    classList: { add() {}, remove() {} },
    setAttribute() {},
    appendChild(c) { this.children.push(c); return c; },
    querySelector(sel) { return (found[sel] = found[sel] || makeElement("div")); },
    querySelectorAll() { return []; },
    addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    removeEventListener() {},
    focus() {},
    fire(name) { return Promise.all((listeners[name] || []).map((fn) => fn({}))); },
  };
  return el;
}

const walk = (node, out = []) => {
  out.push(node);
  (node.children || []).forEach((c) => walk(c, out));
  return out;
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

afterEach(() => {
  delete global.window;
  delete global.document;
});

test("add a connection, save its key, add a metric and pick a tested value", async () => {
  const saved = [];
  const keySaves = [];
  let panel;
  global.document = {
    body: makeElement("body"),
    getElementById: () => makeElement("div"),
    createElement: makeElement,
    createTextNode: (text) => ({ textContent: text }),
    querySelectorAll: () => [],
  };
  global.window = {
    pluginSettingsAPI: {
      getSettings: () => ({ metricsApiConnections: [] }),
      saveSettings: async (patch) => { saved.push(patch); return { success: true }; },
      addPanel: (id, label, setup) => { panel = makeElement("div"); setup(panel); },
      onSettingsChanged: () => {},
    },
    backupAPI: {
      saveSettings: async (patch) => { keySaves.push(patch); return { success: true }; },
      pluginInvoke: async (channel, data) => {
        if (channel.endsWith("api-check")) return { error: rest.connectionsError(data.connections) };
        return { rows: [{ path: "items", kind: "list", text: "3 items" }] };
      },
    },
  };
  new Function(SOURCE)();
  const list = panel.querySelector("#plugin-metrics-api-list");
  const last = () => saved[saved.length - 1].metricsApiConnections[0];
  const all = () => walk(list);
  const byText = (text) => all().find((n) => n.textContent === text);
  const byPlaceholder = (start) => all().find((n) => String(n.placeholder).startsWith(start));

  await panel.querySelector("#plugin-btn-metrics-add-api").fire("click");
  expect(last()).toMatchObject({ baseUrl: "", auth: { type: "none" }, intervalMinutes: 30, metrics: [] });

  const base = byPlaceholder("https://api.example.com");
  base.value = "https://api.example.com/v1";
  await base.fire("change");
  await flush();
  expect(last().baseUrl).toBe("https://api.example.com/v1");

  const auth = all().find((n) => n.tagName === "select" && n.value === "none");
  auth.value = "bearer";
  await auth.fire("change");
  byPlaceholder("Paste the key").value = "test-key-not-real";
  await byText("Save key").fire("click");
  expect(keySaves).toEqual([{ metricsApiKey: JSON.stringify({ [last().id]: "test-key-not-real" }) }]);
  expect(byText("Key saved.")).toBeDefined();
  expect(JSON.stringify(saved)).not.toContain("test-key-not-real");

  await byText("+ Add Metric").fire("click");
  expect(last().metrics).toHaveLength(1);
  await byText("Test").fire("click");
  await all().find((n) => n.className === "metrics-api-result").fire("click");
  await flush();
  expect(last().metrics[0]).toMatchObject({ pick: "items", mode: "count" });

  // A value the checks refuse is not saved.
  const before = saved.length;
  base.value = "http://api.example.com";
  await base.fire("change");
  await flush();
  expect(saved).toHaveLength(before);
  // The page goes back to the saved address and keeps the reason on screen.
  expect(byPlaceholder("https://api.example.com").value).toBe("https://api.example.com/v1");
  expect(all().some((n) => String(n.textContent).includes("only sent over https"))).toBe(true);
});

test("choosing NinjaOne and a region fills in the addresses, and saves the secret for them", async () => {
  const saved = [];
  let panel;
  global.document = {
    body: makeElement("body"),
    getElementById: () => makeElement("div"),
    createElement: makeElement,
    createTextNode: (text) => ({ textContent: text }),
    querySelectorAll: () => [],
  };
  global.window = {
    pluginSettingsAPI: {
      getSettings: () => ({ metricsApiConnections: [] }),
      saveSettings: async (patch) => { saved.push(patch); return { success: true }; },
      addPanel: (id, label, setup) => { panel = makeElement("div"); setup(panel); },
      onSettingsChanged: () => {},
    },
    backupAPI: {
      saveSettings: async () => ({ success: true }),
      pluginInvoke: async (channel, data) => ({ error: rest.connectionsError(data.connections) }),
    },
  };
  new Function(SOURCE)();
  const list = panel.querySelector("#plugin-metrics-api-list");
  const last = () => saved[saved.length - 1].metricsApiConnections[0];
  const all = () => walk(list);
  const select = (value) => all().find((n) => n.tagName === "select" && n.children.some((o) => o.value === value));
  const choose = async (key, value) => {
    const node = select(key);
    node.value = value;
    await node.fire("change");
    for (let i = 0; i < 3; i++) await flush();
  };

  await panel.querySelector("#plugin-btn-metrics-add-api").fire("click");
  await choose("oauth", "oauth");
  await choose("ninjaone", "ninjaone");
  await choose("us2", "eu");
  expect(last()).toMatchObject({
    baseUrl: rest.ninjaOne("eu").baseUrl,
    auth: { type: "oauth", preset: "ninjaone", region: "eu", tokenUrl: rest.ninjaOne("eu").tokenUrl, scope: "monitoring" },
  });
  expect(all().find((n) => String(n.placeholder).startsWith("https://api.example.com/v1")).value).toBe(last().baseUrl);

  all().find((n) => n.placeholder === "Paste the client secret").value = "test-secret-not-real";
  await all().find((n) => n.textContent === "Save key").fire("click");
  expect(all().some((n) => n.textContent === "Secret saved.")).toBe(true);
});
