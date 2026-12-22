const { EventEmitter } = require("events");
const { createTabHistory, cleanHistory, isSignInUrl } = require("../src/main/tab-history");

const SITE = "https://desk.example.com";
const IDP = "https://id.example.net";
const page = (path) => ({ url: SITE + path, title: path });
const saved = () => ({ index: 1, entries: [page("/a/dashboard"), page("/a/tickets/7"), page("/a/tickets/8")] });

// Just enough of a webContents: a history that restore() fills and navigations change.
function fakeContents(id = 5) {
  const c = new EventEmitter();
  let entries = [];
  let index = -1;
  Object.assign(c, { id, viewInstanceId: 1, loads: [], isDestroyed: () => false });
  c.getURL = () => (entries[index] ? entries[index].url : "");
  c.loadURL = (url) => { c.loads.push(url); return Promise.resolve(); };
  c.navigationHistory = {
    restore: jest.fn((h) => { entries = h.entries.map((e) => ({ ...e })); index = h.index; return Promise.resolve(); }),
    getAllEntries: () => entries,
    getActiveIndex: () => index,
    removeEntryAtIndex: (i) => { entries.splice(i, 1); if (i < index) index -= 1; },
  };
  // A server redirect takes the current entry's place; anything else adds one.
  c.visit = (url, { replace = false } = {}) => {
    c.emit("did-start-navigation", { url, isMainFrame: true, isSameDocument: false });
    if (replace) entries[index] = { url, title: "" };
    else { entries = entries.slice(0, index + 1).concat({ url, title: "" }); index += 1; }
    c.emit("did-navigate", {}, url);
  };
  c.urls = () => entries.map((e) => e.url.replace(SITE, ""));
  return c;
}

function open(history = saved()) {
  const timers = [];
  const tabs = createTabHistory({
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) timers.splice(timers.indexOf(t) >>> 0, timers.includes(t) ? 1 : 0); },
  });
  const url = history.entries[history.index].url;
  tabs.queue([{ url, history }]);
  const params = { src: url, instanceId: 1 };
  tabs.claim(params, "");
  const contents = fakeContents();
  tabs.attach(contents);
  const fire = (ms) => timers.filter((t) => t.ms === ms).forEach((t) => t.fn());
  return { tabs, contents, params, fire };
}

const savedEntry = (tabs) => tabs.describe({ url: "about:blank", pinned: false, contentsId: 5 });

describe("restoring a tab's history", () => {
  test("loads the history instead of the page's address", () => {
    const { contents, params } = open();
    expect(params.src).toBe("");
    expect(contents.navigationHistory.restore).toHaveBeenCalledWith(saved());
  });

  test("a tab of another profile with the same address is left alone", () => {
    const tabs = createTabHistory();
    tabs.queue([{ url: SITE + "/x", partition: "persist:profile-abcd1234" }]);
    const params = { src: SITE + "/x", instanceId: 1 };
    tabs.claim(params, "");
    expect(params.src).toBe(SITE + "/x");
  });

  test("after signing in, goes back to the page and drops the way there from Back", () => {
    const { contents, tabs } = open();
    contents.visit(SITE + "/login", { replace: true });
    contents.visit(IDP + "/saml");
    contents.visit(SITE + "/a/dashboard");
    contents.emit("did-stop-loading");
    expect(contents.loads).toEqual([SITE + "/a/tickets/7"]);

    contents.visit(SITE + "/a/tickets/7");
    expect(contents.urls()).toEqual(["/a/dashboard", "/a/tickets/7"]);
    expect(savedEntry(tabs).url).toBe(SITE + "/a/tickets/7");
  });

  test("closing while still signing in keeps the saved page and history", () => {
    const { contents, tabs } = open();
    contents.visit(SITE + "/login", { replace: true });
    expect(savedEntry(tabs)).toEqual({ url: SITE + "/a/tickets/7", pinned: false, history: saved() });
  });

  test("a site that shows its own front page first is still followed through sign-in", () => {
    const { contents, tabs } = open();
    contents.visit(SITE + "/support/home", { replace: true });
    contents.emit("did-stop-loading");
    expect(contents.loads).toEqual([]);
    expect(savedEntry(tabs).url).toBe(SITE + "/a/tickets/7");

    contents.visit(SITE + "/support/login");
    contents.visit(SITE + "/a/dashboard");
    contents.emit("did-stop-loading");
    expect(contents.loads).toEqual([SITE + "/a/tickets/7"]);
  });

  test("goes back only once when the site won't show the page", () => {
    const { contents, tabs } = open();
    contents.visit(SITE + "/login", { replace: true });
    contents.visit(SITE + "/a/dashboard");
    contents.emit("did-stop-loading");
    contents.visit(SITE + "/a/tickets");
    contents.emit("did-stop-loading");
    expect(contents.loads).toHaveLength(1);
    expect(savedEntry(tabs).url).toBe(SITE + "/a/tickets");
  });

  test("moving on from a page that needed no sign-in is not undone", () => {
    const { contents, tabs } = open();
    contents.emit("did-navigate", {}, SITE + "/a/tickets/7");
    contents.visit(SITE + "/a/tickets/9");
    contents.visit(SITE + "/login");
    contents.visit(SITE + "/a/dashboard");
    contents.emit("did-stop-loading");
    expect(contents.loads).toEqual([]);
    expect(savedEntry(tabs).url).toBe(SITE + "/a/dashboard");
  });

  test("gives up after a while", () => {
    const { contents, fire } = open();
    contents.visit(SITE + "/login", { replace: true });
    fire(15 * 60 * 1000);
    contents.visit(SITE + "/a/dashboard");
    contents.emit("did-stop-loading");
    expect(contents.loads).toEqual([]);
  });
});

describe("saving a tab's history", () => {
  test("a tab closed before its page attached keeps what was saved", () => {
    const tabs = createTabHistory();
    tabs.queue([{ url: SITE + "/a/tickets/7", history: saved() }]);
    expect(tabs.describe({ url: SITE + "/a/tickets/7", pinned: true }).history).toEqual(saved());
  });

  test("an unknown tab is saved as given, without the internal id", () => {
    expect(createTabHistory().describe({ url: SITE + "/x", contentsId: 99, history: saved() }))
      .toEqual({ url: SITE + "/x" });
  });

  test("leaves out sign-in pages and stays within limits", () => {
    const history = cleanHistory({ index: 2, entries: [page("/a"), page("/b"), page("/login?x=1"), { url: "file:///c" }] });
    expect(history).toEqual({ index: 1, entries: [page("/a"), page("/b")] });
    const long = cleanHistory({ index: 99, entries: Array.from({ length: 200 }, (_, i) => page("/p" + i)) });
    expect(long.entries).toHaveLength(41);
    expect(long.entries[long.index].url).toBe(SITE + "/p99");
  });

  test("knows a sign-in page from an article about signing in", () => {
    expect(isSignInUrl(SITE + "/support/login")).toBe(true);
    expect(isSignInUrl(IDP + "/common/oauth2/v2.0/authorize")).toBe(true);
    expect(isSignInUrl(SITE + "/support/solutions/articles/5-how-to-login-to-vpn")).toBe(false);
    expect(isSignInUrl(SITE + "/a/tickets/7")).toBe(false);
  });
});
