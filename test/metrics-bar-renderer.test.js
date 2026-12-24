"use strict";

// Loads the Metrics Bar renderer (plugins/metrics-bar/renderer.js) against a
// stub DOM and a stub scraper webview, with fake timers, to check how it reads
// a dashboard that fills in its numbers after the page has loaded.

const fs = require("fs");
const path = require("path");

const SOURCE = fs.readFileSync(path.join(__dirname, "../plugins/metrics-bar/renderer.js"), "utf-8");

function makeElement(tag) {
  const listeners = {};
  const el = {
    tagName: tag,
    attributes: {},
    children: [],
    style: {},
    textContent: "",
    set innerHTML(v) { this.children = []; this._html = v; },
    get innerHTML() { return this._html || ""; },
    title: "",
    classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); }, contains(c) { return this._set.has(c); } },
    setAttribute(k, v) { this.attributes[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.push(c); return c; },
    addEventListener(name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
    removeEventListener(name, fn) { listeners[name] = (listeners[name] || []).filter((f) => f !== fn); },
    emit(name, e) { (listeners[name] || []).slice().forEach((fn) => fn(e)); },
    listenerCount(name) { return (listeners[name] || []).length; },
  };
  return el;
}

// reads: array of results executeJavaScript returns in turn (the last repeats).
// loadEvent: "finish" (default), or a did-fail-load event object, or "never".
function setup({ settings, reads, finalUrl, loadEvent = "finish", cached, stored, invoke, power, profiles }) {
  const byId = {};
  const getById = (id) => (byId[id] = byId[id] || makeElement("div"));
  let scraper = null;
  const scrapers = [];
  let readCount = 0;
  const store = Object.assign(cached ? { "fspp-metrics-cache": JSON.stringify(cached) } : {}, stored);

  global.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
  };
  global.document = {
    getElementById: getById,
    body: makeElement("body"),
    createElement(tag) {
      const el = makeElement(tag);
      if (tag === "webview") {
        scraper = el;
        scrapers.push(el);
        el.remove = () => { el.removed = true; };
        let src = "about:blank";
        Object.defineProperty(el, "src", {
          get: () => src,
          set: (v) => {
            src = v;
            if (v === "about:blank") return;
            Promise.resolve().then(() => {
              if (loadEvent === "finish") el.emit("did-finish-load");
              else if (loadEvent !== "never") el.emit("did-fail-load", loadEvent);
            });
          },
        });
        el.getURL = () => finalUrl || src;
        el.executeJavaScript = async () => {
          const r = reads[Math.min(readCount, reads.length - 1)];
          readCount++;
          return r;
        };
      }
      return el;
    },
  };
  const listeners = {};
  global.window = {
    pluginAPI: {
      getSettings: () => settings,
      events: { on: (name, fn) => { listeners[name] = fn; } },
      power: power ? { supported: true } : undefined,
      browser: { newTab: () => {} },
      invoke: invoke || (async () => { throw new Error("no handler"); }),
    },
    backupAPI: { saveSettings: () => {} },
    Profiles: profiles ? require("../src/shared/profiles.js") : undefined,
  };
  new Function(SOURCE)();
  return {
    scraper,
    scrapers,
    listeners,
    status: getById("metrics-bar-status"),
    items: getById("metrics-bar-items"),
    refresh: getById("btn-metrics-refresh"),
    reads: () => readCount,
    cache: () => JSON.parse(store["fspp-metrics-cache"] || "{}"),
  };
}

const SETTINGS = {
  metricsBarEnabled: true,
  metricsBarInterval: 15,
  metricsBarDashboards: [{
    id: "db1",
    url: "https://acme.freshservice.com/a/dashboard/7",
    fields: [
      { id: "open", label: "Open", selector: ".open" },
      { id: "done", label: "Closed", selector: ".done" },
    ],
  }],
};

function cardValues(items) {
  return items.children.map((c) => c.children[0].textContent);
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
  delete global.window;
  delete global.document;
  delete global.localStorage;
});

describe("metrics bar scraping", () => {
  test("keeps reading until widgets that load late have steady values", async () => {
    const t = setup({
      settings: SETTINGS,
      reads: [
        { open: null, done: null },   // widgets not drawn yet
        { open: "0", done: null },    // placeholder, still loading
        { open: "12", done: "4" },
        { open: "12", done: "4" },    // same twice: settled
      ],
    });
    expect(t.scraper.attributes.webpreferences).toBe("backgroundThrottling=no");
    await jest.advanceTimersByTimeAsync(10000);
    expect(t.reads()).toBe(4);
    expect(cardValues(t.items)).toEqual(["12", "4"]);
    expect(t.cache().open.value).toBe("12");
    expect(t.status.textContent).toMatch(/^Updated /);
    expect(t.status.textContent).not.toMatch(/not refreshed/);
  });

  test("gives up after the settle timeout and marks missing fields stale with a reason", async () => {
    const t = setup({
      settings: SETTINGS,
      reads: [{ open: "3", done: null }],
    });
    await jest.advanceTimersByTimeAsync(40000);
    expect(t.reads()).toBeGreaterThan(20);
    expect(t.status.textContent).toMatch(/\(1 not refreshed\)$/);
    expect(t.cache().open.value).toBe("3");
  });

  test("says the user looks signed out when the dashboard redirected to a login page", async () => {
    const t = setup({
      settings: SETTINGS,
      reads: [{ open: null, done: null }],
      finalUrl: "https://acme.freshservice.com/support/login",
      cached: { open: { value: "9", ts: Date.now() }, done: { value: "2", ts: Date.now() } },
    });
    await jest.advanceTimersByTimeAsync(40000);
    expect(t.status.textContent).toMatch(/2 not refreshed/);
    const staleMarker = t.items.children[0].children[2];
    expect(staleMarker.title).toMatch(/signed out of acme\.freshservice\.com/);
    expect(cardValues(t.items)).toEqual(["9", "2"]);
  });

  test("a failed page load fails fast instead of waiting for the load timeout", async () => {
    const t = setup({
      settings: SETTINGS,
      reads: [{ open: "1", done: "1" }],
      loadEvent: { isMainFrame: true, errorCode: -106, errorDescription: "ERR_INTERNET_DISCONNECTED" },
    });
    await jest.advanceTimersByTimeAsync(100);
    expect(t.status.textContent).toBe("Refresh failed");
    expect(t.reads()).toBe(0);
    expect(t.scraper.listenerCount("did-finish-load")).toBe(0);
    expect(t.scraper.listenerCount("did-fail-load")).toBe(0);
  });

  test("an aborted load (redirect) is ignored and the final page is read", async () => {
    const t = setup({ settings: SETTINGS, reads: [{ open: "5", done: "6" }] });
    // Replace the auto event with an abort followed by a finish.
    t.scraper.emit("did-fail-load", { isMainFrame: true, errorCode: -3 });
    await jest.advanceTimersByTimeAsync(10000);
    expect(cardValues(t.items)).toEqual(["5", "6"]);
  });

  test("clicking Refresh during a refresh runs another pass afterwards", async () => {
    const t = setup({ settings: SETTINGS, reads: [{ open: "7", done: "8" }] });
    await jest.advanceTimersByTimeAsync(500);
    t.refresh.emit("click");
    expect(t.status.textContent).toMatch(/again after this pass/);
    await jest.advanceTimersByTimeAsync(10000);
    // Two passes, each needs two matching reads.
    expect(t.reads()).toBe(4);
    expect(t.status.textContent).toMatch(/^Updated /);
  });

  describe("Freshservice API queries", () => {
    const API_SETTINGS = {
      metricsBarEnabled: true,
      metricsBarInterval: 15,
      metricsWorkDays: [1, 2, 3, 4, 5],
      metricsWorkWeekEndDay: 5,
      metricsBarDashboards: [{
        id: "db1",
        url: "https://acme.freshservice.com/a/dashboard/7",
        fields: [
          { id: "open", label: "Open", selector: ".open", apiQuery: "status:2" },
          { id: "done", label: "Closed", selector: ".done", apiQuery: "status:4 AND updated_at:>'{weekStart}'" },
        ],
      }],
    };

    test("uses the API counts and skips loading the dashboard when every field has a query", async () => {
      jest.setSystemTime(new Date(2026, 10, 12, 10, 0)); // Thursday 12 Nov 2026
      const calls = [];
      const t = setup({
        settings: API_SETTINGS,
        reads: [{ open: "1", done: "1" }],
        invoke: async (plugin, action, data) => {
          calls.push([plugin, action, data]);
          return { count: data.query === "status:2" ? 17 : 5 };
        },
      });
      await jest.advanceTimersByTimeAsync(100);
      expect(calls).toHaveLength(2);
      expect(calls[0][0]).toBe("freshservice");
      expect(calls[0][1]).toBe("count-tickets");
      expect(calls[1][2].vars).toEqual({ today: "2026-11-12", weekStart: "2026-11-09", monthStart: "2026-11-01" });
      expect(cardValues(t.items)).toEqual(["17", "5"]);
      expect(t.items.children[0].title).toMatch(/From the Freshservice API/);
      expect(t.reads()).toBe(0);
      expect(t.scraper.src).toBe("about:blank");
      expect(t.status.textContent).toMatch(/^Updated /);
    });

    test("scrapes only the fields whose API query failed, and keeps the API error in the reason", async () => {
      const t = setup({
        settings: API_SETTINGS,
        reads: [{ done: null }],
        invoke: async (plugin, action, data) => (data.query === "status:2"
          ? { count: 3 }
          : { error: "Freshservice API rate limit reached (429)." }),
        cached: { done: { value: "4", ts: Date.now() } },
      });
      await jest.advanceTimersByTimeAsync(40000);
      expect(cardValues(t.items)).toEqual(["3", "4"]);
      const staleMarker = t.items.children[1].children[2];
      expect(staleMarker.title).toMatch(/API: Freshservice API rate limit reached \(429\)\.; dashboard: the value wasn't found/);
      expect(t.status.textContent).toMatch(/\(1 not refreshed\)/);
    });

    test("falls back to the dashboard when the Freshservice plugin isn't there", async () => {
      const t = setup({ settings: API_SETTINGS, reads: [{ open: "8", done: "9" }] });
      await jest.advanceTimersByTimeAsync(10000);
      expect(cardValues(t.items)).toEqual(["8", "9"]);
      expect(t.items.children[0].title).toMatch(/From the dashboard/);
    });
  });

  describe("start of the work week", () => {
    const WEEK_SETTINGS = {
      metricsBarEnabled: true,
      metricsBarInterval: 15,
      metricsWorkDays: [1, 2, 3, 4, 5],
      metricsWorkWeekEndDay: 5,
      metricsBarDashboards: [{
        id: "db1",
        url: "https://acme.freshservice.com/a/dashboard/7",
        fields: [
          { id: "open", label: "Open", selector: ".open", resetsWeekly: false },
          { id: "done", label: "Closed", selector: ".done" },
        ],
      }],
    };
    const friday = () => new Date(2026, 10, 13, 16, 0).getTime();

    test("only fields that reset every week start the new week at 0", () => {
      jest.setSystemTime(new Date(2026, 10, 16, 8, 0)); // Monday 16 Nov 2026
      const t = setup({
        settings: WEEK_SETTINGS,
        reads: [{ open: null, done: null }],
        cached: { open: { value: "12", ts: friday() }, done: { value: "4", ts: friday() } },
      });
      expect(t.cache().open.value).toBe("12");
      expect(t.cache().open.prevValue).toBeUndefined();
      expect(t.cache().done.value).toBe("0");
      expect(t.cache().done.prevValue).toBe("4");
    });

    test("a field that doesn't reset shows a value equal to last week's", async () => {
      jest.setSystemTime(new Date(2026, 10, 16, 8, 0));
      const t = setup({
        settings: WEEK_SETTINGS,
        reads: [{ open: "12", done: "4" }],
        cached: { open: { value: "12", ts: friday() }, done: { value: "4", ts: friday() } },
      });
      await jest.advanceTimersByTimeAsync(10000);
      expect(cardValues(t.items)).toEqual(["12", "0"]);
      expect(t.status.textContent).toMatch(/\(1 not refreshed\)/);
      expect(t.items.children[1].children[2].title).toMatch(/still shows last week's value/);
    });

    test("unticking the box after the week-start reset lets last week's value through", async () => {
      jest.setSystemTime(new Date(2026, 10, 16, 8, 0));
      const settings = JSON.parse(JSON.stringify(WEEK_SETTINGS));
      const t = setup({
        settings,
        reads: [{ open: "12", done: "4" }],
        cached: { open: { value: "12", ts: friday() }, done: { value: "4", ts: friday() } },
      });
      settings.metricsBarDashboards[0].fields[1].resetsWeekly = false;
      await jest.advanceTimersByTimeAsync(10000);
      expect(cardValues(t.items)).toEqual(["12", "4"]);
    });

    test("an app left open over the weekend resets at the first refresh of the new week", async () => {
      jest.setSystemTime(new Date(2026, 10, 13, 16, 0)); // Friday
      const t = setup({
        settings: WEEK_SETTINGS,
        reads: [{ open: "12", done: "4" }],
      });
      await jest.advanceTimersByTimeAsync(10000);
      expect(cardValues(t.items)).toEqual(["12", "4"]);
      expect(t.cache().done.value).toBe("4");

      jest.setSystemTime(new Date(2026, 10, 16, 8, 0)); // Monday, same session
      t.refresh.emit("click");
      await jest.advanceTimersByTimeAsync(10000);
      // "done" started the week at 0 and last week's 4 is held back; "open" doesn't reset.
      expect(cardValues(t.items)).toEqual(["12", "0"]);
      expect(t.cache().done.prevValue).toBe("4");
    });

    test("a weekly target is ignored for a field that doesn't reset", async () => {
      jest.setSystemTime(new Date(2026, 10, 12, 16, 0)); // Thursday afternoon
      const settings = JSON.parse(JSON.stringify(WEEK_SETTINGS));
      settings.metricsProgressEnabled = true;
      settings.metricsBarDashboards[0].fields[0].weeklyTarget = "40";
      settings.metricsBarDashboards[0].fields[1].weeklyTarget = "40";
      const t = setup({ settings, reads: [{ open: "1", done: "1" }] });
      await jest.advanceTimersByTimeAsync(10000);
      expect(t.items.children[0].title).not.toMatch(/On track/);
      expect(t.items.children[0].classList.contains("metrics-progress-behind")).toBe(false);
      expect(t.items.children[1].title).toMatch(/On track/);
      expect(t.items.children[1].classList.contains("metrics-progress-behind")).toBe(true);
    });

    test("a dashboard on the Freshservice alias host isn't reported as signed out", async () => {
      const settings = JSON.parse(JSON.stringify(WEEK_SETTINGS));
      settings.metricsBarDashboards[0].url = "https://service.example.com/a/dashboard/7";
      settings.fsAliasHost = "service.example.com";
      settings.fsAliasTarget = "acme.freshservice.com";
      const t = setup({
        settings,
        reads: [{ open: null, done: null }],
        finalUrl: "https://acme.freshservice.com/a/dashboard/7",
        cached: { open: { value: "12", ts: Date.now() }, done: { value: "4", ts: Date.now() } },
      });
      await jest.advanceTimersByTimeAsync(60000);
      const staleTitle = t.items.children[0].children[2].title;
      expect(staleTitle).toMatch(/Could not refresh/);
      expect(staleTitle).not.toMatch(/signed out/);
    });
  });

  describe("sign-in profile of a dashboard", () => {
    const PROFILE = "abcd1234";
    function withProfile(profile) {
      return {
        metricsBarEnabled: true,
        metricsBarInterval: 15,
        profiles: [{ id: PROFILE, name: "Work", color: "#3366cc", deviceSignOn: true }],
        metricsBarDashboards: [Object.assign({}, SETTINGS.metricsBarDashboards[0], { profile })],
      };
    }

    test("reads a dashboard in the chosen profile's partition", async () => {
      const t = setup({ settings: withProfile(PROFILE), reads: [{ open: "1", done: "2" }], profiles: true });
      await jest.advanceTimersByTimeAsync(10000);
      const used = t.scrapers[t.scrapers.length - 1];
      expect(used.attributes.partition).toBe("persist:profile-" + PROFILE);
      expect(used.attributes.webpreferences).toBe("backgroundThrottling=no");
      expect(used.src).toMatch(/dashboard\/7/);
      expect(t.scrapers[0].removed).toBe(true);
    });

    test("uses the default session when no profile is chosen, or the profile was deleted", async () => {
      const none = setup({ settings: withProfile(undefined), reads: [{ open: "1", done: "2" }], profiles: true });
      await jest.advanceTimersByTimeAsync(10000);
      expect(none.scrapers).toHaveLength(1);
      expect(none.scraper.attributes.partition).toBeUndefined();
      const gone = setup({ settings: withProfile("zzzzzzzz"), reads: [{ open: "1", done: "2" }], profiles: true });
      await jest.advanceTimersByTimeAsync(10000);
      expect(gone.scrapers).toHaveLength(1);
      expect(gone.scraper.attributes.partition).toBeUndefined();
    });
  });

  describe("locked screen and sleep", () => {
    test("skips the timed read while locked and reads once after unlocking", async () => {
      const t = setup({ settings: SETTINGS, reads: [{ open: "1", done: "2" }], power: true });
      await jest.advanceTimersByTimeAsync(10000);
      expect(t.reads()).toBe(2); // the start-up read (two matching reads)
      t.listeners["power:lock"]();
      await jest.advanceTimersByTimeAsync(40 * 60 * 1000);
      expect(t.reads()).toBe(2);
      t.listeners["power:unlock"]();
      await jest.advanceTimersByTimeAsync(10000);
      expect(t.reads()).toBe(4);
    });

    test("doesn't read again after unlocking when nothing was missed", async () => {
      const t = setup({ settings: SETTINGS, reads: [{ open: "1", done: "2" }], power: true });
      await jest.advanceTimersByTimeAsync(10000);
      t.listeners["power:lock"]();
      t.listeners["power:unlock"]();
      await jest.advanceTimersByTimeAsync(10000);
      expect(t.reads()).toBe(2);
    });

    test("an app without power events keeps reading on its timer", async () => {
      const t = setup({ settings: SETTINGS, reads: [{ open: "1", done: "2" }] });
      await jest.advanceTimersByTimeAsync(16 * 60 * 1000);
      expect(t.reads()).toBeGreaterThan(2);
    });
  });
});

describe("metrics bar API connections", () => {
  const connection = (over) => Object.assign({
    id: "ac-1", name: "Phone system", baseUrl: "https://api.example.com/v1", auth: { type: "none" },
    intervalMinutes: 30,
    metrics: [{
      id: "am-1", label: "Calls", path: "/stats", pick: "total", mode: "value", sumField: "",
      decimals: 0, prefix: "", suffix: "", clickUrl: "", weeklyTarget: "", resetsWeekly: false,
    }],
  }, over);
  const apiSettings = (over) => ({
    metricsBarEnabled: true, metricsBarInterval: 15, metricsBarDashboards: [],
    metricsApiConnections: [connection(over)],
  });
  const answer = (value) => jest.fn(async () => ({ requested: true, results: { "am-1": value } }));

  test("a bar with only an API connection shows, and reads again when it is due", async () => {
    const invoke = answer({ value: "42" });
    const t = setup({ settings: apiSettings(), reads: [{}], invoke });
    await jest.advanceTimersByTimeAsync(100);
    expect(cardValues(t.items)).toEqual(["42"]);
    expect(t.items.children[0].title).toMatch(/From Phone system/);
    expect(invoke).toHaveBeenCalledWith("metrics-bar", "api-read",
      expect.objectContaining({ connectionId: "ac-1", manual: false }));
    await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
    expect(invoke).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(15 * 60 * 1000);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(t.status.textContent).toMatch(/^Updated /);
  });

  test("Refresh reads at once", async () => {
    const invoke = answer({ value: "1" });
    const t = setup({ settings: apiSettings(), reads: [{}], invoke });
    await jest.advanceTimersByTimeAsync(100);
    t.refresh.emit("click");
    await jest.advanceTimersByTimeAsync(100);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls[1][2].manual).toBe(true);
  });

  test("an error shows its reason, also before any value was read", async () => {
    const t = setup({
      settings: apiSettings(), reads: [{}],
      invoke: jest.fn(async () => ({ requested: false, error: "Enter the API key in Settings", results: {} })),
    });
    await jest.advanceTimersByTimeAsync(100);
    expect(cardValues(t.items)).toEqual(["—"]);
    expect(t.items.children[0].children[2].title).toMatch(/Enter the API key in Settings/);
    expect(t.status.textContent).toBe("Refresh failed");
  });

  test("is not read again after a restart until it is due", async () => {
    const invoke = answer({ value: "42" });
    const settings = apiSettings();
    setup({ settings, reads: [{}], invoke });
    await jest.advanceTimersByTimeAsync(100);
    const stored = {
      "fspp-metrics-api": global.localStorage.getItem("fspp-metrics-api"),
      "fspp-metrics-cache": global.localStorage.getItem("fspp-metrics-cache"),
    };
    jest.clearAllTimers();
    const again = setup({ settings, reads: [{}], invoke, stored });
    await jest.advanceTimersByTimeAsync(100);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(cardValues(again.items)).toEqual(["42"]);
  });

  test("only a change to what is asked causes a call", async () => {
    const invoke = answer({ value: "42" });
    const t = setup({ settings: apiSettings(), reads: [{}], invoke });
    await jest.advanceTimersByTimeAsync(100);
    const relabelled = apiSettings();
    relabelled.metricsApiConnections[0].metrics[0].label = "Calls today";
    t.listeners["settings:changed"](relabelled);
    await jest.advanceTimersByTimeAsync(100);
    expect(invoke).toHaveBeenCalledTimes(1);
    const rekeyed = Object.assign({}, relabelled, { metricsApiKeyHosts: { "ac-1": { savedAt: 5 } } });
    t.listeners["settings:changed"](rekeyed);
    await jest.advanceTimersByTimeAsync(100);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  test("nothing is read while the screen is locked", async () => {
    const invoke = answer({ value: "42" });
    const t = setup({ settings: apiSettings(), reads: [{}], invoke, power: true });
    await jest.advanceTimersByTimeAsync(100);
    t.listeners["power:lock"]();
    await jest.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    expect(invoke).toHaveBeenCalledTimes(1);
    t.listeners["power:unlock"]();
    await jest.advanceTimersByTimeAsync(100);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  test("a metric that resets weekly is read again in the new week", async () => {
    jest.setSystemTime(new Date(2026, 10, 16, 8, 0)); // Monday
    const settings = apiSettings();
    settings.metricsApiConnections[0].metrics[0].resetsWeekly = true;
    const friday = new Date(2026, 10, 13, 16, 0).getTime();
    const invoke = jest.fn(async () => ({ requested: false, error: "the server answered 503; trying again at 09:00", results: {} }));
    const t = setup({
      settings, reads: [{}], invoke,
      cached: { "am-1": { value: "12", ts: friday } },
      stored: { "fspp-metrics-api": JSON.stringify({ "ac-1": { at: Date.now(), sig: "x" } }) },
    });
    await jest.advanceTimersByTimeAsync(100);
    expect(t.cache()["am-1"].value).toBe("0");
    expect(invoke).toHaveBeenCalledTimes(1);
    // The 0 wasn't read from the API, so the paused card says so.
    expect(t.items.children[0].children[2].title).toMatch(/trying again/);
  });
});
