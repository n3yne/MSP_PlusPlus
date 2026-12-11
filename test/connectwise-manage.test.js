"use strict";

const vm = require("vm");
const cw = require("../plugins/connectwise-manage/renderer");
const manifest = require("../plugins/connectwise-manage/manifest.json");

describe("connectwise-manage matchesUrl", () => {
  test("matches CW cloud hosts", () => {
    expect(cw.matchesUrl("https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx")).toBe(true);
    expect(cw.matchesUrl("https://eu.myconnectwise.net/")).toBe(true);
  });

  test("rejects other hosts and look-alikes", () => {
    expect(cw.matchesUrl("https://acme.freshservice.com/a/tickets/1")).toBe(false);
    expect(cw.matchesUrl("https://myconnectwise.net.evil.com/")).toBe(false);
    expect(cw.matchesUrl("https://evilmyconnectwise.net/")).toBe(false);
    expect(cw.matchesUrl("file:///C:/x.myconnectwise.net")).toBe(false);
    expect(cw.matchesUrl("not a url")).toBe(false);
  });
});

describe("connectwise-manage Custom URL", () => {
  const cwMain = require("../plugins/connectwise-manage/main");
  afterEach(() => cw.setCustomHost(""));

  test("normalizes what is typed to a bare host", () => {
    expect(cw.normalizeCustomHost("https://CW.Acme.com/v4_6_release/ConnectWise.aspx?x=1")).toBe("cw.acme.com");
    expect(cw.normalizeCustomHost(" cw.acme.com ")).toBe("cw.acme.com");
    expect(cw.normalizeCustomHost("http://cwserver:8443/")).toBe("cwserver");
    expect(cw.normalizeCustomHost("10.0.0.5")).toBe("10.0.0.5");
    expect(cw.normalizeCustomHost("")).toBe("");
    expect(cw.normalizeCustomHost(undefined)).toBe("");
    expect(cw.normalizeCustomHost("ftp://cw.acme.com")).toBeNull();
    expect(cw.normalizeCustomHost("https://user:pw@cw.acme.com")).toBeNull();
    expect(cw.normalizeCustomHost("cw acme com")).toBeNull();
  });

  test("pages on the custom host are ConnectWise, others are not", () => {
    expect(cw.matchesUrl("https://cw.acme.com/v4_6_release/ConnectWise.aspx")).toBe(false);
    cw.setCustomHost("cw.acme.com");
    expect(cw.matchesUrl("https://cw.acme.com/v4_6_release/ConnectWise.aspx")).toBe(true);
    expect(cw.matchesUrl("http://CW.ACME.COM:8443/")).toBe(true);
    expect(cw.matchesUrl("https://na.myconnectwise.net/")).toBe(true);
    expect(cw.matchesUrl("https://acme.com/")).toBe(false);
    expect(cw.matchesUrl("https://x.cw.acme.com/")).toBe(false);
    expect(cw.matchesUrl("https://cw.acme.com.evil.com/")).toBe(false);
    expect(cw.matchesUrl("file:///cw.acme.com")).toBe(false);
    cw.setCustomHost("");
    expect(cw.matchesUrl("https://cw.acme.com/")).toBe(false);
  });

  test("the custom host is handed to the app when it supports extra site hosts", () => {
    expect(cwMain.customSiteHosts({ cwCustomHost: "cw.acme.com" })).toEqual(["cw.acme.com"]);
    expect(cwMain.customSiteHosts({ cwCustomHost: "" })).toEqual([]);
    expect(cwMain.customSiteHosts({ cwCustomHost: "acme.freshservice.com" })).toEqual([]);
    expect(cwMain.customSiteHosts({ cwCustomHost: "https://cw.acme.com/" })).toEqual([]);
    expect(cwMain.customSiteHosts({})).toEqual([]);
    expect(cwMain.customSiteHosts(undefined)).toEqual([]);

    const calls = [];
    const listeners = [];
    cwMain.init({
      getSettings: () => ({ cwCustomHost: "cw.acme.com" }),
      on: (name, fn) => listeners.push({ name, fn }),
      setSiteHosts: (hosts) => calls.push(hosts),
    });
    expect(calls).toEqual([["cw.acme.com"]]);
    expect(listeners.map((l) => l.name)).toEqual(["settings:changed"]);
    listeners[0].fn({ cwCustomHost: "cw.acme.com" });
    listeners[0].fn({ cwCustomHost: "" });
    expect(calls).toEqual([["cw.acme.com"], []]);
  });

  test("loads on an app without the extra site hosts hook", () => {
    const listeners = [];
    expect(() => cwMain.init({
      getSettings: () => ({ cwCustomHost: "cw.acme.com" }),
      on: (name, fn) => listeners.push({ name, fn }),
    })).not.toThrow();
    expect(listeners).toEqual([]);
  });

  test("an unusable value clears the custom host", () => {
    cw.setCustomHost("cw.acme.com");
    cw.setCustomHost("ftp://nope");
    expect(cw.matchesUrl("https://cw.acme.com/")).toBe(false);
  });

  test("ticket links and quick-open work on the custom host", () => {
    cw.setCustomHost("cw.acme.com");
    const page = "https://cw.acme.com/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=123&companyName=acme&tab=2";
    expect(cw.recordLink(page))
      .toBe("https://cw.acme.com/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=123&companyName=acme");
    expect(cw.ticketUrl("CW-456", { active: false, tabUrls: ["https://example.com/", page] }))
      .toBe("https://cw.acme.com/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=456&companyName=acme");
  });

  test("settings accept a bare host or nothing", () => {
    expect(cwMain.defaultSettings.cwCustomHost).toBe("");
    expect(cwMain.validateSettings(cwMain.defaultSettings)).toBe(true);
    expect(cwMain.validateSettings({})).toBe(true);
    expect(cwMain.validateSettings({ cwCustomHost: "" })).toBe(true);
    expect(cwMain.validateSettings({ cwCustomHost: "cw.acme.com" })).toBe(true);
    expect(cwMain.validateSettings({ cwCustomHost: "cwserver" })).toBe(true);
    expect(cwMain.validateSettings({ cwCustomHost: "https://cw.acme.com" })).toBe(false);
    expect(cwMain.validateSettings({ cwCustomHost: "CW.acme.com" })).toBe(false);
    expect(cwMain.validateSettings({ cwCustomHost: "acme.freshservice.com" })).toBe(false);
    expect(cwMain.validateSettings({ cwCustomHost: 5 })).toBe(false);
  });
});

describe("connectwise-manage ticket keys", () => {
  test("prefixes ticket numbers so they don't collide with Freshservice", () => {
    expect(cw.ticketKey("123456")).toBe("CW-123456");
    expect(cw.ticketKey(" 42 ")).toBe("CW-42");
    expect(cw.ticketKey("abc")).toBeNull();
    expect(cw.ticketNumberFromKey("CW-123456")).toBe("123456");
    expect(cw.ticketNumberFromKey("123456")).toBeNull();
  });

  test("reads the ticket from classic CW URLs", () => {
    expect(cw.ticketFromUrl("https://na.myconnectwise.net/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=987654&companyName=x")).toBe("987654");
    expect(cw.ticketFromUrl("https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx?locale=en_US#XQAAA&srRecID=555123")).toBe("555123");
    expect(cw.ticketFromUrl("https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx")).toBeNull();
  });
});

describe("connectwise-manage formatTitle", () => {
  test("strips the Manage prefix", () => {
    expect(cw.formatTitle("Manage: Service Ticket #123")).toBe("Service Ticket #123");
    expect(cw.formatTitle("manage:Dashboard")).toBe("Dashboard");
    expect(cw.formatTitle("Other page")).toBe("Other page");
  });
});

describe("connectwise-manage live sync hooks", () => {
  test("labels field types", () => {
    expect(cw.fieldTypeLabel("draft")).toBe("time entry");
    expect(cw.fieldTypeLabel("textarea")).toBe("stopwatch");
  });

  test("push delay follows the stopwatch popup", () => {
    const state = {};
    expect(cw.pushDelay("draft", state)).toBe(500);
    expect(cw.pushDelay("textarea", state)).toBe(2000);
    cw.onWatcherMessage({ kind: "popup", visible: true }, state);
    expect(cw.pushDelay("textarea", state)).toBe(100);
    cw.onWatcherMessage({ kind: "popup", visible: false }, state);
    expect(cw.pushDelay("textarea", state)).toBe(2000);
    expect(cw.pushDelay("other", state)).toBeUndefined();
  });

  test("adapter has the expected shape", () => {
    const a = cw.adapter;
    expect(a.id).toBe(manifest.id);
    expect(a.notes.watcherPrefix).toBe("[CW-SYNC] ");
    expect(a.notes.fieldTypes).toEqual(["draft", "textarea"]);
    expect(typeof a.notes.buildPushScript).toBe("function");
  });
});

describe("connectwise-manage page scripts", () => {
  test("all page scripts parse", () => {
    for (const src of [cw.NOTES_READ_SCRIPT, cw.WATCHER_SCRIPT, cw.RECORD_SCRIPT, cw.SCRAPE_SCRIPT, cw.buildPushScript("a `b` ${c} 'd' \"e\"\nline")]) {
      expect(() => new vm.Script(src)).not.toThrow();
    }
  });

  test("read script normalises draft text like the Notes tab", async () => {
    const draft = { innerText: "\u00a0hello\n\n\n\nworld\n", parentElement: null, style: {} };
    const document = {
      documentElement: {},
      querySelector: (sel) => (sel.startsWith(".public-DraftEditor-content") ? draft : null),
    };
    const out = await vm.runInNewContext(cw.NOTES_READ_SCRIPT, { document, window: {} });
    expect(out).toEqual({ type: "draft", text: "hello\n\nworld" });
  });

  function runRecordScript({ search = "", hash = "", headings = {}, bodyText = "" }) {
    const document = {
      querySelectorAll: (sel) => (headings[sel] || []).map((t) => ({ innerText: t, getAttribute: () => null })),
      body: { innerText: bodyText },
    };
    return vm.runInNewContext(cw.RECORD_SCRIPT, { window: { location: { search, hash } }, document });
  }

  test("record script prefers the URL", () => {
    expect(runRecordScript({ search: "?service_recid=123456", headings: { h1: ["Ticket #999999"] } }))
      .toEqual({ ticket: "CW-123456", kind: "ticket", id: "123456", label: "Ticket #123456", source: "url" });
  });

  test("record script falls back to the page", () => {
    expect(runRecordScript({ headings: { ".cw-header-ticket-number": ["Service Ticket #4567890"] } }).ticket).toBe("CW-4567890");
    expect(runRecordScript({ bodyText: "Service Ticket # 12345 - Printer" }).ticket).toBe("CW-12345");
    expect(runRecordScript({})).toBeNull();
  });

  test("manifest declares the site", () => {
    expect(manifest.site.hosts).toEqual(["myconnectwise.net"]);
    // No defaultUrl: Freshservice stays the Home URL default for fresh installs.
    expect(manifest.site.defaultUrl).toBeUndefined();
    // Four-part plugin versions need app 0.8.7+; the async credential API (safeStorage) needs 0.8.16+.
    expect(manifest.minAppVersion).toBe("0.8.16");
  });
});

describe("recordLink", () => {
  test("builds the standard ticket link from a classic URL", () => {
    expect(cw.recordLink("https://na.myconnectwise.net/v2025_1/services/system_io/Service/fv_sr100_request.rails?service_recid=12345&companyName=acme&foo=1"))
      .toBe("https://na.myconnectwise.net/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=12345&companyName=acme");
    expect(cw.recordLink("https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx#srRecID=777"))
      .toBe("https://na.myconnectwise.net/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=777");
  });

  test("null without a ticket number or off ConnectWise", () => {
    expect(cw.recordLink("https://na.myconnectwise.net/v2025_1/ConnectWise.aspx#XQAAAA")).toBeNull();
    expect(cw.recordLink("https://example.com/?service_recid=1")).toBeNull();
    expect(cw.recordLink("not a url")).toBeNull();
  });
});

describe("connectwise time entry", () => {
  test("the fill script is valid JavaScript and carries the hours", () => {
    const script = cw.buildTimeEntryFillScript(65 / 60);
    expect(() => new Function("return " + script)).not.toThrow();
    expect(script).toContain('var value = "1.08";');
  });

  test("the adapter offers a time entry fill", async () => {
    expect(cw.adapter.timeEntry.label).toBe("Log in ConnectWise");
    expect((await cw.fillTimeEntry({ webview: null, url: "https://na.myconnectwise.net/", minutes: 30 })).error).toMatch(/ConnectWise tab/);
    const webview = { executeJavaScript: jest.fn(async () => ({ field: "Actual Hours" })) };
    const res = await cw.fillTimeEntry({ webview, url: "https://na.myconnectwise.net/v4_6_release/x", minutes: 90 });
    expect(res).toEqual({ ok: true, message: expect.stringContaining("Filled 1.50 hours into Actual Hours") });
    webview.executeJavaScript = jest.fn(async () => ({ error: "No hours field" }));
    expect((await cw.fillTimeEntry({ webview, url: "https://na.myconnectwise.net/", minutes: 90 })).error).toBe("No hours field");
  });
});

describe("ticketUrl (address bar quick-open)", () => {
  const CW_TAB = "https://na.myconnectwise.net/v4_6_release/ConnectWise.aspx?locale=en_US#companyName=acme";
  const LINK = "https://na.myconnectwise.net/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=";

  test("opens CW-prefixed tickets on the open instance", () => {
    const ctx = { tabUrls: ["https://acme.freshservice.com/a/", CW_TAB] };
    expect(cw.ticketUrl("CW-12345", ctx)).toBe(LINK + "12345&companyName=acme");
    expect(cw.ticketUrl("cw123", ctx)).toBe(LINK + "123&companyName=acme");
  });

  test("takes a bare number only when a CW tab is active", () => {
    expect(cw.ticketUrl("12345", { tabUrls: [CW_TAB] })).toBeNull();
    expect(cw.ticketUrl("#12345", { active: true, tabUrls: [CW_TAB] })).toBe(LINK + "12345&companyName=acme");
  });

  test("needs an open CW tab and a ticket query", () => {
    expect(cw.ticketUrl("CW-1", { tabUrls: ["https://acme.freshservice.com/"] })).toBeNull();
    expect(cw.ticketUrl("CW-1", {})).toBeNull();
    expect(cw.ticketUrl("INC-1", { active: true, tabUrls: [CW_TAB] })).toBeNull();
  });
});
