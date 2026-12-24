"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const cr = require("../plugins/canned-responses/renderer");
const crMain = require("../plugins/canned-responses/main");
const cw = require("../plugins/connectwise-manage/renderer");
const fsApi = require("../plugins/freshservice/main");

const ok = (over) => Object.assign({ id: "cr-1", title: "Done", body: "Hi {{requester_first}}" }, over);

describe("canned-responses validateSettings", () => {
  const { validateSettings, defaultSettings, MAX_RESPONSES, MAX_BODY } = crMain;

  test("accepts the defaults and an empty object", () => {
    expect(validateSettings(defaultSettings)).toBe(true);
    expect(validateSettings({})).toBe(true);
  });

  test("accepts replies with or without a category", () => {
    expect(validateSettings({ cannedResponses: [ok(), ok({ id: "cr-2", category: "Accounts", body: "" })] })).toBe(true);
  });

  test("rejects malformed replies, duplicate ids and oversized lists", () => {
    expect(validateSettings({ cannedResponses: "x" })).toBe(false);
    expect(validateSettings({ cannedResponses: [null] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ id: "" })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ title: "  " })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ title: "x".repeat(101) })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ body: 5 })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ body: "x".repeat(MAX_BODY + 1) })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ category: 3 })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok(), ok()] })).toBe(false);
    const many = Array.from({ length: MAX_RESPONSES + 1 }, (_, i) => ok({ id: "cr-" + i }));
    expect(validateSettings({ cannedResponses: many })).toBe(false);
  });

  test("your name must be a short string", () => {
    expect(validateSettings({ cannedResponsesAgentName: "Sam Taylor" })).toBe(true);
    expect(validateSettings({ cannedResponsesAgentName: 1 })).toBe(false);
    expect(validateSettings({ cannedResponsesAgentName: "x".repeat(101) })).toBe(false);
  });

  test("manifest matches the app version rules", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../plugins/canned-responses/manifest.json"), "utf-8"));
    expect(manifest.id).toBe("canned-responses");
    expect(manifest.renderer).toBe("renderer.js");
    expect(manifest.settings).toBe("settings.js");
  });
});

describe("canned-responses placeholders", () => {
  const now = new Date(2026, 10, 11, 14, 5);

  test("fills known placeholders, case- and space-insensitive", () => {
    const values = cr.placeholderValues({
      record: { ticket: "123", id: "123" },
      context: { requester: "Jane Doe", subject: "Printer jam" },
      agentName: "Sam Taylor",
      siteName: "Freshservice",
      now,
    });
    const out = cr.fillPlaceholders("Hi {{ Requester_First }}, re #{{ticket}} ({{subject}}) on {{site}}. — {{agent_first}} / {{agent}}", values);
    expect(out.text).toBe("Hi Jane, re #123 (Printer jam) on Freshservice. — Sam / Sam Taylor");
    expect(out.missing).toEqual([]);
    expect(values.date).toBe(now.toLocaleDateString());
  });

  test("leaves missing ones in place and lists each once; unknown names untouched", () => {
    const out = cr.fillPlaceholders("{{requester}} {{requester}} {{agent}} {{nope}}", { agent: "Sam" });
    expect(out.text).toBe("{{requester}} {{requester}} Sam {{nope}}");
    expect(out.missing).toEqual(["requester"]);
  });

  test("prefers the site's first name over splitting the full name", () => {
    expect(cr.placeholderValues({ context: { requester: "Mary Ann Smith", requesterFirstName: "Mary Ann" } }).requester_first).toBe("Mary Ann");
  });

  test("only asks the site for the ticket when a body needs it", () => {
    expect(cr.needsContext("Thanks, {{agent}} {{date}}")).toBe(false);
    expect(cr.needsContext("Hi {{ requester_first }}")).toBe(true);
    expect(cr.placeholdersIn("{{date}} {{x}} {{DATE}} {{ticket}}")).toEqual(["date", "ticket"]);
  });
});

describe("canned-responses list", () => {
  const list = cr.sanitize([
    { id: "a", title: "Password reset", body: "Your password was reset", category: "Accounts" },
    { id: "b", title: "Closing", body: "Closing this ticket" },
    { id: "c", title: "MFA", body: "Re-register your authenticator", category: "accounts" },
    { id: "d", title: "Printer", body: "Driver reinstalled", category: "Hardware" },
    null,
    { id: "e", title: 5, body: "" },
  ]);

  test("sanitize drops malformed entries", () => {
    expect(list.map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
  });

  test("groups by category, uncategorised first, categories case-insensitive", () => {
    const groups = cr.filterAndGroup(list, "");
    expect(groups.map((g) => g.category)).toEqual(["", "Accounts", "Hardware"]);
    expect(groups[1].items.map((r) => r.id)).toEqual(["a", "c"]);
  });

  test("search matches every word across title, category and body", () => {
    expect(cr.filterAndGroup(list, "accounts reset").flatMap((g) => g.items.map((r) => r.id))).toEqual(["a"]);
    expect(cr.filterAndGroup(list, "DRIVER").flatMap((g) => g.items.map((r) => r.id))).toEqual(["d"]);
    expect(cr.filterAndGroup(list, "zzz")).toEqual([]);
  });

  test("preview is one short line", () => {
    expect(cr.preview("a\n\nb   c")).toBe("a b c");
    expect(cr.preview("x".repeat(200)).length).toBe(91);
  });
});

// ---- Site adapters' reply parts ----

function textareaStub(value, start, end) {
  const events = [];
  const ta = {
    tagName: "TEXTAREA", value, selectionStart: start, selectionEnd: end,
    isConnected: true, disabled: false, readOnly: false, name: "note",
    getClientRects: () => [1], focus() {}, setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    dispatchEvent: (e) => events.push(e.type), getAttribute: () => null,
    matches: () => false, closest: () => null, nodeType: 1,
  };
  return { ta, events };
}

function pageGlobals(ta) {
  class HTMLTextAreaElement {}
  // The page scripts call the native value setter; route it to the stub.
  Object.defineProperty(HTMLTextAreaElement.prototype, "value", { set: function (v) { ta.value = v; } });
  return {
    window: { HTMLTextAreaElement },
    Event: class { constructor(type) { this.type = type; } },
  };
}

describe("connectwise-manage reply insert", () => {
  test("adapter offers a reply part and its scripts parse", () => {
    expect(typeof cw.adapter.reply.buildInsertScript).toBe("function");
    expect(typeof cw.adapter.reply.readContext).toBe("function");
    for (const src of [cw.REPLY_CONTEXT_SCRIPT, cw.buildReplyInsertScript("a `b` ${c} 'd' \"e\"\nline")]) {
      expect(() => new vm.Script(src)).not.toThrow();
    }
  });

  test("inserts at the caret in an open stopwatch textarea, keeping the rest", () => {
    const { ta, events } = textareaStub("Hello world", 6, 6);
    const document = { querySelector: (sel) => (sel.startsWith("textarea") ? ta : null) };
    const out = vm.runInNewContext(cw.buildReplyInsertScript("big "), Object.assign({ document }, pageGlobals(ta)));
    expect(out).toEqual({ type: "textarea" });
    expect(ta.value).toBe("Hello big world");
    expect(events).toEqual(["input", "change"]);
  });

  test("returns null when no notes field is on screen", () => {
    const document = { querySelector: () => null };
    expect(vm.runInNewContext(cw.buildReplyInsertScript("x"), { document, window: {} })).toBeNull();
  });
});

describe("freshservice reply insert", () => {
  const SOURCE = fs.readFileSync(path.join(__dirname, "../plugins/freshservice/renderer.js"), "utf-8");

  function loadAdapter(invoke) {
    let adapter = null;
    global.window = {
      pluginAPI: {
        sites: { register: (a) => { adapter = a; return a; }, list: () => [] },
        getSettings: () => ({}),
        events: { on: () => {} },
        invoke: invoke || (async () => ({})),
      },
    };
    try { new Function(SOURCE)(); } finally { delete global.window; }
    return adapter;
  }

  test("adapter offers a reply part whose script parses", () => {
    const a = loadAdapter();
    expect(a.reply.label).toBe("reply or note editor");
    expect(() => new vm.Script(a.reply.buildInsertScript("a `b` ${c} 'd' \"e\"\n<b>x</b>"))).not.toThrow();
  });

  test("inserts at the caret in a note textarea", () => {
    const a = loadAdapter();
    const { ta } = textareaStub("ab", 1, 1);
    const document = {
      activeElement: ta,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const out = vm.runInNewContext(a.reply.buildInsertScript("X"), Object.assign({ document }, pageGlobals(ta)));
    expect(out).toEqual({ type: "textarea" });
    expect(ta.value).toBe("aXb");
  });

  test("readContext uses the API's requester and subject", async () => {
    const calls = [];
    const a = loadAdapter(async (id, action, data) => {
      calls.push([id, action, data]);
      return { subject: "Printer jam", requester: "Jane Doe", requesterFirstName: "Jane" };
    });
    const ctx = await a.reply.readContext({
      url: "https://acme.freshservice.com/a/tickets/42",
      record: { kind: "ticket", id: "42" },
      webview: { executeJavaScript: async () => { throw new Error("page not needed"); } },
    });
    expect(ctx).toEqual({ subject: "Printer jam", requester: "Jane Doe", requesterFirstName: "Jane" });
    expect(calls).toEqual([["freshservice", "get-ticket-fields", { ticketId: "42", host: "acme.freshservice.com" }]]);
  });

  test("readContext falls back to the page when the API can't help", async () => {
    const a = loadAdapter(async () => ({ skipped: true, error: "off" }));
    const ctx = await a.reply.readContext({
      url: "https://acme.freshservice.com/a/changes/4",
      record: { kind: "change", id: "4" },
      webview: { executeJavaScript: async () => ({ subject: "Patch", requester: "Bo" }) },
    });
    expect(ctx).toEqual({ subject: "Patch", requester: "Bo" });
  });

  test("ticketFields picks the requester's names", () => {
    expect(fsApi.ticketFields({ subject: " VPN  down ", requester: { first_name: "Jane", last_name: "Doe" } }))
      .toEqual({ subject: "VPN down", requester: "Jane Doe", requesterFirstName: "Jane" });
    expect(fsApi.ticketFields({ requester: { name: "Bob Ray" } }))
      .toEqual({ subject: "", requester: "Bob Ray", requesterFirstName: "Bob" });
    expect(fsApi.ticketFields({})).toEqual({ subject: "", requester: "", requesterFirstName: "" });
  });
});

// ---- Text expander ----

describe("canned-responses text expander", () => {
  const { MIN_TRIGGER, MAX_TRIGGER, triggersConflict, validateSettings } = crMain;

  test("triggers must be 2 to 30 characters without spaces", () => {
    expect(validateSettings({ cannedResponses: [ok({ trigger: ";vpn" })] })).toBe(true);
    expect(validateSettings({ cannedResponses: [ok({ trigger: "x".repeat(MIN_TRIGGER - 1) })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ trigger: "x".repeat(MAX_TRIGGER + 1) })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ trigger: ";a b" })] })).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ trigger: 4 })] })).toBe(false);
  });

  test("rejects a trigger that is the same as, or the start of, another", () => {
    expect(triggersConflict([ok({ trigger: ";vpn" }), ok({ id: "b", trigger: ";VPN" })])).toBe(true);
    expect(triggersConflict([ok({ trigger: ";vpn" }), ok({ id: "b", trigger: ";vpn2" })])).toBe(true);
    expect(triggersConflict([ok({ trigger: ";vpn" }), ok({ id: "b", trigger: ";pw" }), ok({ id: "c" })])).toBe(false);
    expect(validateSettings({ cannedResponses: [ok({ trigger: ";vpn" }), ok({ id: "b", trigger: ";vpn2" })] })).toBe(false);
  });

  test("the on and off settings must be booleans and default sensibly", () => {
    expect(crMain.defaultSettings.cannedResponsesExpander).toBe(true);
    expect(crMain.defaultSettings.cannedResponsesExpandAnywhere).toBe(false);
    expect(validateSettings({ cannedResponsesExpander: "yes" })).toBe(false);
    expect(validateSettings({ cannedResponsesExpandAnywhere: 1 })).toBe(false);
  });

  test("buildTriggerMap lowercases, skips blanks and keeps the first of a repeat", () => {
    expect(cr.buildTriggerMap([
      ok({ id: "a", trigger: ";VPN" }), ok({ id: "b", trigger: ";vpn" }), ok({ id: "c", trigger: "" }), ok({ id: "d" }), ok({ id: "e", trigger: "x" }),
    ])).toEqual({ ";vpn": "a" });
  });

  test("sanitize keeps the trigger and search finds it", () => {
    const list = cr.sanitize([ok({ trigger: " ;vpn " })]);
    expect(list[0].trigger).toBe(";vpn");
    expect(cr.filterAndGroup(list, ";vpn")).toHaveLength(1);
  });

  test("page scripts parse, even with quotes in the data", () => {
    for (const src of [
      cr.buildWatcherScript({ ";a`b${c}": "id'1" }, "tok\"en"),
      cr.buildRemoveTriggerScript(";a`b${c}\"'"),
      cr.buildTypeTextScript("a `b` ${c} 'd' \"e\"\nline"),
    ]) expect(() => new vm.Script(src)).not.toThrow();
  });

  test("parseExpandMessage only accepts this session's token", () => {
    const msg = cr.EXPAND_PREFIX + "tok:" + JSON.stringify({ trigger: ";VPN" });
    expect(cr.parseExpandMessage(msg, "tok")).toBe(";vpn");
    expect(cr.parseExpandMessage(msg, "other")).toBeNull();
    expect(cr.parseExpandMessage("hello", "tok")).toBeNull();
    expect(cr.parseExpandMessage(cr.EXPAND_PREFIX + "tok:{nope", "tok")).toBeNull();
    expect(cr.parseExpandMessage(cr.EXPAND_PREFIX + "tok:" + JSON.stringify({ trigger: 5 }), "tok")).toBeNull();
  });

  // A page with one focused textarea, enough for the scripts' field path.
  function fieldPage(value, caret) {
    const listeners = [];
    const logs = [];
    const el = {
      nodeType: 1, tagName: "TEXTAREA", type: "textarea", value, selectionStart: caret, selectionEnd: caret,
      isContentEditable: false,
      setRangeText(text, s, e) {
        this.value = this.value.slice(0, s) + text + this.value.slice(e);
        this.selectionStart = this.selectionEnd = s + text.length;
      },
      dispatchEvent() {},
    };
    const document = { activeElement: el, addEventListener: (type, fn) => listeners.push({ type, fn }) };
    const g = {
      document, window: { getSelection: () => null }, Event: class { constructor(t) { this.type = t; } },
      console: { debug: (m) => logs.push(m) },
    };
    return { el, listeners, logs, g };
  }

  function typeInto(page, ch, over) {
    const { el } = page;
    el.value = el.value.slice(0, el.selectionStart) + ch + el.value.slice(el.selectionEnd);
    el.selectionStart = el.selectionEnd = el.selectionStart + ch.length;
    if (!(over && over.noKey)) page.listeners.filter((l) => l.type === "keydown").forEach((l) => l.fn({ isTrusted: true }));
    page.listeners.filter((l) => l.type === "input").forEach((l) => l.fn(Object.assign({ isTrusted: true, inputType: "insertText", target: el }, over)));
  }

  test("watcher reports a trigger typed after a space or at the start, and nothing else", () => {
    const page = fieldPage("Hi ;vp", 6);
    vm.runInNewContext(cr.buildWatcherScript({ ";vpn": "a" }, "tok"), page.g);
    typeInto(page, "n");
    expect(page.logs).toHaveLength(1);
    expect(cr.parseExpandMessage(page.logs[0], "tok")).toBe(";vpn");

    const glued = fieldPage("abc;vp", 6);
    vm.runInNewContext(cr.buildWatcherScript({ ";vpn": "a" }, "tok"), glued.g);
    typeInto(glued, "n");
    expect(glued.logs).toHaveLength(0);

    const bare = fieldPage(";vp", 3);
    vm.runInNewContext(cr.buildWatcherScript({ ";vpn": "a" }, "tok"), bare.g);
    typeInto(bare, "N");
    expect(cr.parseExpandMessage(bare.logs[0], "tok")).toBe(";vpn");
  });

  test("watcher ignores trusted-looking input with no real key press (execCommand)", () => {
    const page = fieldPage(";vp", 3);
    vm.runInNewContext(cr.buildWatcherScript({ ";vpn": "a" }, "tok"), page.g);
    typeInto(page, "n", { noKey: true });
    expect(page.logs).toHaveLength(0);
    page.el.value = ";vp"; page.el.selectionStart = page.el.selectionEnd = 3;
    page.listeners.filter((l) => l.type === "keydown").forEach((l) => l.fn({ isTrusted: false }));
    typeInto(page, "n", { noKey: true });
    expect(page.logs).toHaveLength(0);
  });

  test("watcher ignores pasted, scripted, deleted and password input", () => {
    const page = fieldPage(";vp", 3);
    vm.runInNewContext(cr.buildWatcherScript({ ";vpn": "a" }, "tok"), page.g);
    typeInto(page, "n", { inputType: "insertFromPaste" });
    page.el.value = ";vp"; page.el.selectionStart = page.el.selectionEnd = 3;
    typeInto(page, "n", { isTrusted: false });
    page.el.value = ";vp"; page.el.selectionStart = page.el.selectionEnd = 3;
    page.el.tagName = "INPUT"; page.el.type = "password";
    typeInto(page, "n");
    expect(page.logs).toHaveLength(0);
  });

  test("a second injection swaps the trigger map without a second listener", () => {
    const page = fieldPage("x ;pw", 5);
    vm.runInNewContext(cr.buildWatcherScript({ ";vpn": "a" }, "t1"), page.g);
    vm.runInNewContext(cr.buildWatcherScript({ ";pw": "b" }, "t2"), page.g);
    expect(page.g.window.__mspCannedExpander).toMatchObject({ token: "t2", map: { ";pw": "b" } });
    expect(page.listeners.filter((l) => l.type === "input")).toHaveLength(1);
    typeInto(page, "x");
    expect(page.logs).toHaveLength(0);
  });

  test("remove then type replaces the trigger and keeps the text around it", () => {
    const page = fieldPage("Hi ;vpn", 7);
    page.el.value = "Hi ;vpn there";
    expect(vm.runInNewContext(cr.buildRemoveTriggerScript(";vpn"), page.g)).toEqual({ kind: "field" });
    expect(page.el.value).toBe("Hi  there");
    expect(vm.runInNewContext(cr.buildTypeTextScript("Restart it."), page.g)).toBe(true);
    expect(page.el.value).toBe("Hi Restart it. there");
  });

  test("remove does nothing if the trigger is no longer before the caret", () => {
    const page = fieldPage("Hi ;vpnx", 8);
    expect(vm.runInNewContext(cr.buildRemoveTriggerScript(";vpn"), page.g)).toBeNull();
    expect(page.el.value).toBe("Hi ;vpnx");
    const none = fieldPage("", 0);
    none.g.document.activeElement = null;
    expect(vm.runInNewContext(cr.buildTypeTextScript("x"), none.g)).toBe(false);
  });
});

// The app's own editors (the Notes tab): the renderer runs as it does in the
// main window, with a text area standing in for the editor.
describe("canned-responses expander in the Notes tab", () => {
  function start(settings) {
    const listeners = [];
    const stub = () => ({ addEventListener() {}, appendChild() {}, setAttribute() {}, querySelectorAll: () => [],
      querySelector: stub, classList: { add() {}, toggle() {} }, dataset: {}, value: "" });
    const editor = {
      tagName: "TEXTAREA", value: "", selectionStart: 0, selectionEnd: 0, marked: true,
      closest(sel) { return this.marked && sel === "[data-text-expand]" ? this : null; },
      setRangeText(text, s, e) {
        this.value = this.value.slice(0, s) + text + this.value.slice(e);
        this.selectionStart = this.selectionEnd = s + text.length;
      },
      dispatchEvent() {},
    };
    const document = { activeElement: editor, createElement: stub, addEventListener: (type, fn) => listeners.push({ type, fn }) };
    const pluginAPI = {
      getSettings: () => Object.assign({ cannedResponses: [ok({ trigger: ";vpn", body: "Restart the VPN." })] }, settings),
      ui: { addSidePanelTab: () => ({ element: stub(), onShow() {} }) },
      events: { on() {} },
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../plugins/canned-responses/renderer.js"), "utf8"),
      { window: { pluginAPI }, document, Event: class {}, console });
    async function type(text, over) {
      editor.value = text;
      editor.selectionStart = editor.selectionEnd = text.length;
      listeners.filter((l) => l.type === "input").forEach((l) => l.fn(Object.assign({ isTrusted: true, inputType: "insertText", target: editor }, over)));
      await new Promise((resolve) => setImmediate(resolve));
      return editor.value;
    }
    return { editor, type };
  }

  test("expands a typed trigger in a marked editor, without a site plugin", async () => {
    expect(await start().type("Hi ;vpn")).toBe("Hi Restart the VPN.");
  });

  test("leaves unmarked fields, pasted text and a switched-off expander alone", async () => {
    const page = start();
    page.editor.marked = false;
    expect(await page.type("Hi ;vpn")).toBe("Hi ;vpn");
    page.editor.marked = true;
    expect(await page.type("Hi ;vpn", { inputType: "insertFromPaste" })).toBe("Hi ;vpn");
    expect(await start({ cannedResponsesExpander: false }).type("Hi ;vpn")).toBe("Hi ;vpn");
  });

  test("Note Backup marks its editor", () => {
    const src = fs.readFileSync(path.join(__dirname, "../plugins/note-backup/renderer.js"), "utf8");
    expect(src).toMatch(/id="note-content"\s+contenteditable="true"\s+data-text-expand/);
  });
});

describe("canned-responses watcher injection (isolated world)", () => {
  function setup(wc) {
    const handlers = {};
    jest.resetModules();
    jest.doMock("electron", () => ({ webContents: { fromId: (id) => (id === 5 ? wc : null) } }), { virtual: true });
    const main = require("../plugins/canned-responses/main");
    main.init({ handle: (n, fn) => { handlers[n] = fn; } });
    return { handlers, main };
  }
  afterEach(() => jest.dontMock("electron"));

  test("runs the code in the isolated world, never the page's own", async () => {
    const calls = [];
    const wc = { isDestroyed: () => false, getType: () => "webview", getURL: () => "https://x.test/", executeJavaScript: jest.fn(), executeJavaScriptInIsolatedWorld: async (w, s) => { calls.push([w, s]); } };
    const { handlers, main } = setup(wc);
    expect(await handlers["inject-watcher"]({ webContentsId: 5, code: "1+1" })).toEqual({ ok: true });
    expect(calls).toEqual([[main.WATCHER_WORLD, [{ code: "1+1" }]]]);
    expect(main.WATCHER_WORLD).not.toBe(0);
    expect(wc.executeJavaScript).not.toHaveBeenCalled();
  });

  test("refuses windows that aren't web pages in a tab", async () => {
    const mk = (type, url) => ({ isDestroyed: () => false, getType: () => type, getURL: () => url, executeJavaScriptInIsolatedWorld: jest.fn() });
    for (const wc of [mk("window", "https://x.test/"), mk("webview", "file:///a.html"), mk("webview", "about:blank")]) {
      const { handlers } = setup(wc);
      expect(await handlers["inject-watcher"]({ webContentsId: 5, code: "1" })).toEqual({ ok: false });
      expect(wc.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
    }
    const { handlers } = setup(mk("webview", "https://x.test/"));
    expect(await handlers["inject-watcher"]({ webContentsId: 9, code: "1" })).toEqual({ ok: false });
    expect(await handlers["inject-watcher"]({ webContentsId: 5, code: "" })).toEqual({ ok: false });
  });

  test("the renderer no longer injects into the page's own world", () => {
    const src = fs.readFileSync(path.join(__dirname, "../plugins/canned-responses/renderer.js"), "utf8");
    expect(src).not.toMatch(/executeJavaScript\(buildWatcherScript/);
  });
});
