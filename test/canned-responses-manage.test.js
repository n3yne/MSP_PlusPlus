"use strict";

// The Replies panel's buttons that open Settings, run through the real renderer
// with a stand-in plugin API (test/page-dom.js gives it a document).

const fs = require("fs");
const path = require("path");
const { makePage, el, Event } = require("./page-dom");

const SOURCE = fs.readFileSync(path.join(__dirname, "../plugins/canned-responses/renderer.js"), "utf-8");

function load(settings) {
  const page = makePage();
  const opened = [];
  const panel = el("div");
  page.body.appendChild(panel);
  // page-dom doesn't parse HTML, so hand out the parts the panel's markup names.
  const parts = { "#cr-search": el("input"), "#cr-manage": el("button"), "#cr-list": el("div"), "#cr-status": el("div") };
  panel.querySelector = (selector) => parts[selector];
  const api = {
    getSettings: () => settings || {},
    events: { on: () => {} },
    ui: { addSidePanelTab: () => ({ element: panel, onShow: () => {} }) },
  };
  const window = { pluginAPI: api, backupAPI: { openSettingsWindow: (target) => opened.push(target) }, addEventListener: () => {} };
  new Function("window", "document", "navigator", "module", SOURCE)(window, page.document, {}, undefined);
  return { parts, opened };
}

describe("canned-responses panel opens its own settings tab", () => {
  test("Manage", () => {
    const t = load();
    t.parts["#cr-manage"].dispatchEvent(new Event("click"));
    expect(t.opened).toEqual([{ plugin: "canned-responses" }]);
  });

  test("Add replies, shown when there are none", () => {
    const t = load();
    t.parts["#cr-list"].querySelectorAll("button")[0].dispatchEvent(new Event("click"));
    expect(t.opened).toEqual([{ plugin: "canned-responses" }]);
  });
});
