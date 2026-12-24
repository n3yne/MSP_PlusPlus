"use strict";

// Password Vault auto-fill: site matching, the fill script (against a small
// fake page) and main.js's checks before it fills.

const fs = require("fs");
const os = require("os");
const path = require("path");

const F = require("../plugins/password-vault/vault-fill");
const V = require("../plugins/password-vault/vault-session");

const FAST_KDF = { m: 19456, t: 2, p: 1 };
const PW = "correct horse battery";

describe("password-vault auto-fill matching", () => {
  test("this site only by default: same host, www. ignored, https page only", () => {
    expect(F.siteMatches("https://service.rakedigital.com/login", "https://service.rakedigital.com/a/b?c", "host")).toBe(true);
    // Subdomain mode never spreads across names anyone can have a subdomain of.
    expect(F.siteMatches("co.uk", "https://evil.co.uk/", "domain")).toBe(false);
    expect(F.siteMatches("https://github.io", "https://attacker.github.io/", "domain")).toBe(false);
    expect(F.siteMatches("freshservice.com", "https://other-tenant.freshservice.com/", "domain")).toBe(false);
    expect(F.siteMatches("github.io", "https://github.io/", "domain")).toBe(true);
    expect(F.siteMatches("example.co.uk", "https://login.example.co.uk/", "domain")).toBe(true);
    expect(F.isSharedSuffix("com.au")).toBe(true);
    expect(F.isSharedSuffix("example.com")).toBe(false);
    expect(F.siteMatches("service.rakedigital.com", "https://service.rakedigital.com/", "host")).toBe(true);
    expect(F.siteMatches("https://www.example.com", "https://example.com/", "host")).toBe(true);
    expect(F.siteMatches("https://example.com", "https://www.example.com/", "host")).toBe(true);
    expect(F.siteMatches("https://Example.COM.", "https://example.com/", "host")).toBe(true);
    expect(F.siteMatches("https://rakedigital.com", "https://service.rakedigital.com/", "host")).toBe(false);
    expect(F.siteMatches("https://service.rakedigital.com", "http://service.rakedigital.com/", "host")).toBe(false);
    expect(F.siteMatches("https://example.com", "https://example.com.evil.net/", "host")).toBe(false);
    expect(F.siteMatches("https://example.com", "https://notexample.com/", "host")).toBe(false);
  });

  test("subdomains too, only when the entry says so", () => {
    expect(F.siteMatches("https://rakedigital.com", "https://service.rakedigital.com/", "domain")).toBe(true);
    expect(F.siteMatches("https://rakedigital.com", "https://a.b.rakedigital.com/", "domain")).toBe(true);
    expect(F.siteMatches("https://rakedigital.com", "https://evilrakedigital.com/", "domain")).toBe(false);
    expect(F.siteMatches("https://a.freshservice.com", "https://b.freshservice.com/", "domain")).toBe(false);
    // A bare word never matches everyone's subdomains.
    expect(F.siteMatches("https://localhost", "https://x.localhost/", "domain")).toBe(false);
  });

  test("ports must match; junk never matches", () => {
    expect(F.siteMatches("https://example.com:8443", "https://example.com:8443/", "host")).toBe(true);
    expect(F.siteMatches("https://example.com:8443", "https://example.com/", "host")).toBe(false);
    expect(F.siteMatches("", "https://example.com/", "host")).toBe(false);
    expect(F.siteMatches("javascript:alert(1)", "https://example.com/", "host")).toBe(false);
    expect(F.siteMatches("https://example.com", "about:blank", "host")).toBe(false);
    expect(F.siteMatches("https://example.com", null, "host")).toBe(false);
  });

  test("the shortcut's order: last filled first, then by name", () => {
    const list = [{ id: "a", name: "beta" }, { id: "b", name: "Alpha" }, { id: "c", name: "gamma" }];
    expect(F.orderMatches(list, new Map()).map((e) => e.id)).toEqual(["b", "a", "c"]);
    expect(F.orderMatches(list, new Map([["c", 5], ["a", 2]])).map((e) => e.id)).toEqual(["c", "a", "b"]);
  });

  test("logins for the tab's sign-in profile come first, other profiles' last", () => {
    const list = [
      { id: "any", name: "Any" },
      { id: "con", name: "Contoso", profile: "aaaa1111" },
      { id: "fab", name: "Fabrikam", profile: "bbbb2222" },
    ];
    expect(F.orderMatches(list, new Map(), "aaaa1111").map((e) => e.id)).toEqual(["con", "any", "fab"]);
    expect(F.orderMatches(list, new Map(), "").map((e) => e.id)).toEqual(["any", "con", "fab"]);
    // The profile counts before when a login was last used.
    expect(F.orderMatches(list, new Map([["any", 9]]), "bbbb2222").map((e) => e.id)).toEqual(["fab", "any", "con"]);
  });

  test("an entry keeps a valid sign-in profile id", () => {
    const now = "2026-12-02T00:00:00.000Z";
    expect(V.sanitizeEntry({ name: "x", profile: "aaaa1111" }, now).profile).toBe("aaaa1111");
    expect(V.sanitizeEntry({ name: "x", profile: "persist:x" }, now).profile).toBe("");
    expect(V.sanitizeEntry({ name: "x" }, now).profile).toBe("");
  });
});

// ---------- A small fake page for the fill script ----------

function fakePage(origin, specs) {
  const inputs = [];
  class Input {
    constructor(attrs, idx) {
      this.attrs = attrs;
      this.idx = idx;
      this._value = "";
      this.events = [];
      this.disabled = !!attrs.disabled;
      this.readOnly = !!attrs.readonly;
      this.form = attrs.form || null;
      this.name = attrs.name || "";
      this.id = attrs.id || "";
      this.hidden = !!attrs.hidden;
    }
    get type() {
      const t = (this.attrs.type || "text").toLowerCase();
      return ["text", "email", "password", "tel", "url", "search", "checkbox", "hidden", "submit"].includes(t) ? t : "text";
    }
    getAttribute(n) { return this.attrs[n] === undefined ? null : String(this.attrs[n]); }
    getBoundingClientRect() { return this.hidden ? { width: 0, height: 0 } : { width: 200, height: 24 }; }
    focus() { page.focused = this; }
    dispatchEvent(e) { this.events.push(e.type); }
    compareDocumentPosition(other) { return other.idx > this.idx ? 4 : 2; }
  }
  Object.defineProperty(Input.prototype, "value", {
    get() { return this._value; },
    set(v) { this._value = v; },
  });
  specs.forEach((s, i) => inputs.push(new Input(s, i)));
  const page = {
    inputs,
    focused: null,
    globals: {
      location: { origin },
      document: { querySelectorAll: () => inputs },
      getComputedStyle: (el) => ({ visibility: "visible", display: el.attrs.type === "hidden" ? "none" : "block", opacity: "1" }),
      HTMLInputElement: Input,
      Event: class { constructor(type) { this.type = type; } },
      Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    },
  };
  return page;
}

function runFill(page, origin, user, pass, probe) {
  const script = F.buildFillScript(origin, user, pass, probe);
  const names = Object.keys(page.globals);
  return new Function(...names, "return " + script)(...names.map((n) => page.globals[n]));
}

describe("password-vault fill script", () => {
  const O = "https://login.example.com";

  test("fills the username and password boxes and tells the page", () => {
    const page = fakePage(O, [
      { type: "search", name: "q" },
      { type: "email", name: "loginfmt" },
      { type: "password", name: "passwd" },
      { type: "checkbox", name: "remember" },
    ]);
    expect(runFill(page, O, "me@example.com", "s3cret")).toEqual({ filled: "both" });
    expect(page.inputs[1].value).toBe("me@example.com");
    expect(page.inputs[2].value).toBe("s3cret");
    expect(page.inputs[0].value).toBe("");
    expect(page.inputs[2].events).toEqual(["input", "change"]);
    expect(page.focused).toBe(page.inputs[2]);
  });

  test("an email-first page (Microsoft): just the username", () => {
    const page = fakePage(O, [{ type: "email", name: "loginfmt" }]);
    expect(runFill(page, O, "me@example.com", "s3cret")).toEqual({ filled: "username" });
    expect(page.inputs[0].value).toBe("me@example.com");
  });

  test("the password page of a two-step sign-in", () => {
    const page = fakePage(O, [{ type: "password", name: "passwd" }]);
    expect(runFill(page, O, "me@example.com", "s3cret")).toEqual({ filled: "password" });
  });

  test("skips hidden, disabled and read-only boxes", () => {
    const page = fakePage(O, [
      { type: "text", name: "username", hidden: true },
      { type: "text", name: "user2", disabled: true },
      { type: "text", name: "login" },
      { type: "password", name: "trap", hidden: true },
      { type: "password", name: "pw" },
    ]);
    expect(runFill(page, O, "me", "pw")).toEqual({ filled: "both" });
    expect(page.inputs[2].value).toBe("me");
    expect(page.inputs[4].value).toBe("pw");
    expect(page.inputs[3].value).toBe("");
  });

  test("prefers the current-password box on a change-password page", () => {
    const page = fakePage(O, [
      { type: "password", name: "new", autocomplete: "new-password" },
      { type: "password", name: "old", autocomplete: "current-password" },
    ]);
    runFill(page, O, "", "old-one");
    expect(page.inputs[1].value).toBe("old-one");
    expect(page.inputs[0].value).toBe("");
  });

  test("does nothing if the page moved to another site", () => {
    const page = fakePage("https://evil.example.net", [{ type: "text", name: "user" }, { type: "password" }]);
    expect(runFill(page, O, "me", "pw")).toEqual({ filled: "none", reason: "moved" });
    expect(page.inputs[1].value).toBe("");
  });

  test("no sign-in boxes: reports it", () => {
    const page = fakePage(O, [{ type: "search", name: "q" }, { type: "text", name: "a" }, { type: "text", name: "b" }]);
    expect(runFill(page, O, "me", "pw")).toEqual({ filled: "none", reason: "no-fields" });
  });

  test("quotes and script in the values stay values", () => {
    const evil = "\"); window.pwned = 1; (\"</script> ";
    const page = fakePage(O, [{ type: "text", name: "user" }, { type: "password" }]);
    runFill(page, O, evil, evil);
    expect(page.inputs[0].value).toBe(evil);
    expect(page.inputs[1].value).toBe(evil);
  });
});

describe("password-vault fill script probe (frames)", () => {
  const O = "https://login.example.com";

  test("a probe says what it would fill and changes nothing", () => {
    const page = fakePage(O, [{ type: "email", name: "loginfmt" }, { type: "password" }]);
    expect(runFill(page, O, "u", "p", true)).toEqual({ filled: "both" });
    expect(runFill(page, O, "", "p", true)).toEqual({ filled: "password" });
    expect(page.inputs.map((i) => i.value)).toEqual(["", ""]);
    expect(page.inputs.every((i) => i.events.length === 0)).toBe(true);
    expect(page.focused).toBe(null);
    expect(runFill(fakePage(O, [{ type: "search", name: "q" }, { type: "text" }, { type: "text" }]), O, "u", "p", true))
      .toEqual({ filled: "none" });
    expect(runFill(fakePage("https://evil.example.net", [{ type: "password" }]), O, "u", "p", true))
      .toEqual({ filled: "none", reason: "moved" });
  });

  test("fill ranks: both, then password, then username", () => {
    expect(F.fillRank({ filled: "both" })).toBeGreaterThan(F.fillRank({ filled: "password" }));
    expect(F.fillRank({ filled: "password" })).toBeGreaterThan(F.fillRank({ filled: "username" }));
    expect(F.fillRank({ filled: "username" })).toBeGreaterThan(F.fillRank({ filled: "none" }));
    expect(F.fillRank(null)).toBe(0);
  });
});

describe("password-vault fill targets", () => {
  function frame(url, extra) {
    return Object.assign({ url, origin: F.originOf(url) }, extra || {});
  }
  function tab(url, children) {
    const top = frame(url);
    top.framesInSubtree = [top].concat(children);
    return { getURL: () => url, mainFrame: top };
  }

  test("the main frame first, then https frames whose real origin matches their address", () => {
    const login = frame("https://login.example.com/widget");
    const nested = frame("https://sso.example.org/inner");
    const wc = tab("https://portal.example.net/home", [
      login,
      frame("http://plain.example.com/"),
      frame("about:blank", { origin: "https://portal.example.net" }),
      frame("https://sandboxed.example.com/", { origin: "null" }),
      frame("https://gone.example.com/", { detached: true }),
      frame("https://destroyed.example.com/", { isDestroyed: () => true }),
      nested,
    ]);
    // framesInSubtree order isn't promised: put the main frame last to check it still comes first.
    wc.mainFrame.framesInSubtree.push(wc.mainFrame.framesInSubtree.shift());
    const t = F.fillTargets(wc);
    expect(t.map((x) => x.url)).toEqual(["https://portal.example.net/home", "https://login.example.com/widget", "https://sso.example.org/inner"]);
    expect(t[0].main).toBe(true);
    expect(t[1]).toEqual({ frame: login, url: login.url, origin: "https://login.example.com", main: false });
  });

  test("an http tab still lists its https frames (main.js refuses the tab itself)", () => {
    const t = F.fillTargets(tab("http://portal.example.net/", [frame("https://login.example.com/")]));
    expect(t.map((x) => x.url)).toEqual(["https://login.example.com/"]);
  });

  test("a tab without frame details is just its page", () => {
    expect(F.fillTargets({ getURL: () => "https://a.example.com/x" })).toEqual([
      { frame: null, url: "https://a.example.com/x", origin: "https://a.example.com", main: true },
    ]);
    expect(F.fillTargets({ getURL: () => "http://a.example.com/x" })).toEqual([]);
  });
});

describe("password-vault entries keep their match mode", () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-vault-fill-")); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  test("host by default, domain when asked, anything else is host", async () => {
    const s = new V.VaultSession({ filePath: path.join(dir, "vault.json"), kdf: FAST_KDF });
    await s.init();
    await s.create(PW);
    const a = await s.saveEntry({ name: "A", url: "https://a.example.com" });
    const b = await s.saveEntry({ name: "B", url: "https://example.com", match: "domain" });
    const c = await s.saveEntry({ name: "C", url: "https://c.example.com", match: "everything" });
    const byId = Object.fromEntries(s.listEntries().map((e) => [e.id, e.match]));
    expect(byId[a.id]).toBe("host");
    expect(byId[b.id]).toBe("domain");
    expect(byId[c.id]).toBe("host");
  });
});

// ---------- main.js: what it checks before filling ----------

describe("password-vault main.js fill", () => {
  let dir;
  let tabs;
  let handlers;
  let messages;
  let menu;
  let notes;

  function fakeTab(id, url, answer) {
    const tab = {
      id,
      url,
      type: "webview",
      calls: [],
      isDestroyed: () => false,
      getType: () => tab.type,
      getURL: () => tab.url,
      async executeJavaScriptInIsolatedWorld(world, scripts) {
        tab.calls.push({ world, code: scripts[0].code });
        return typeof answer === "function" ? answer() : answer;
      },
    };
    tabs.set(id, tab);
    return tab;
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-vault-main-"));
    tabs = new Map();
    handlers = {};
    messages = {};
    menu = [];
    notes = [];
    // A vault made with quick Argon2 settings, so unlocking is fast.
    const s = new V.VaultSession({ filePath: path.join(dir, "vault.json"), kdf: FAST_KDF });
    await s.init();
    await s.create(PW);
    await s.saveEntry({ name: "Rake", username: "sean", password: "pw-1", url: "https://service.rakedigital.com" });
    await s.saveEntry({ name: "Rake (admin)", username: "admin", password: "pw-2", url: "https://rakedigital.com", match: "domain" });
    await s.saveEntry({ name: "Other", username: "x", password: "pw-3", url: "https://other.example.com" });
    s.lock();

    jest.resetModules();
    jest.doMock("electron", () => ({
      app: { on() {}, getPath: () => dir },
      clipboard: { writeText() {}, readText: () => "", clear() {} },
      powerMonitor: { on() {} },
      dialog: {},
      BrowserWindow: { getFocusedWindow: () => null },
      webContents: { fromId: (id) => tabs.get(id) || null },
      Notification: class {
        static isSupported() { return true; }
        constructor(o) { this.o = o; }
        show() { notes.push(this.o.body); }
      },
    }));
    const main = require("../plugins/password-vault/main");
    main.init({
      getDataPath: () => dir,
      handle: (a, fn) => { handlers[a] = fn; },
      onMessage: (a, fn) => { messages[a] = fn; },
      addMenuItem: (m) => menu.push(m),
      log() {},
    });
  });
  afterEach(() => {
    jest.dontMock("electron");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function unlock() {
    const res = await handlers.unlock({ password: PW });
    expect(res.state).toBe("unlocked");
  }
  async function idOf(name) {
    const list = (await handlers.list({})).entries;
    return list.find((e) => e.name === name).id;
  }

  test("nothing fills while locked", async () => {
    fakeTab(7, "https://service.rakedigital.com/login", { filled: "both" });
    const res = await handlers.fill({ id: "whatever", webContentsId: 7 });
    expect(res).toEqual({ ok: false, error: "locked" });
    expect(tabs.get(7).calls).toHaveLength(0);
  });

  test("matching lists this site's logins, subdomain entries included", async () => {
    await unlock();
    const res = await handlers.matching({ url: "https://service.rakedigital.com/a" });
    expect(res.matches.map((m) => m.name)).toEqual(["Rake", "Rake (admin)"]);
    expect(res.matches[0]).toEqual({ id: expect.any(String), name: "Rake", username: "sean" });
    expect(res.matches[0].password).toBeUndefined();
    expect((await handlers.matching({ url: "http://service.rakedigital.com/" })).matches).toEqual([]);
  });

  test("fills a matching https page in an isolated world", async () => {
    await unlock();
    const tab = fakeTab(7, "https://service.rakedigital.com/login", { filled: "both" });
    const res = await handlers.fill({ id: await idOf("Rake"), webContentsId: 7 });
    expect(res).toEqual({ ok: true, filled: "both", name: "Rake" });
    expect(tab.calls).toHaveLength(1);
    expect(tab.calls[0].world).not.toBe(0);
    expect(tab.calls[0].code).toContain(JSON.stringify("https://service.rakedigital.com"));
    expect(tab.calls[0].code).toContain("\"pw-1\"");
  });

  test("refuses another site, plain http and MSP++'s own pages", async () => {
    await unlock();
    const id = await idOf("Rake");
    const wrong = fakeTab(1, "https://other.example.com/", { filled: "both" });
    expect(await handlers.fill({ id, webContentsId: 1 })).toEqual({ ok: false, error: "fill-wrong-site" });
    const http = fakeTab(2, "http://service.rakedigital.com/", { filled: "both" });
    expect(await handlers.fill({ id, webContentsId: 2 })).toEqual({ ok: false, error: "fill-not-https" });
    const own = fakeTab(3, "https://service.rakedigital.com/", { filled: "both" });
    own.type = "window";
    expect(await handlers.fill({ id, webContentsId: 3 })).toEqual({ ok: false, error: "fill-no-tab" });
    expect(await handlers.fill({ id, webContentsId: 99 })).toEqual({ ok: false, error: "fill-no-tab" });
    expect(wrong.calls.length + http.calls.length + own.calls.length).toBe(0);
  });

  test("a page that moved or has no sign-in box is reported", async () => {
    await unlock();
    const id = await idOf("Rake");
    fakeTab(1, "https://service.rakedigital.com/", { filled: "none", reason: "moved" });
    expect((await handlers.fill({ id, webContentsId: 1 })).error).toBe("fill-wrong-site");
    fakeTab(2, "https://service.rakedigital.com/", { filled: "none", reason: "no-fields" });
    expect((await handlers.fill({ id, webContentsId: 2 })).error).toBe("fill-no-fields");
  });

  // A tab with frames. Each frame answers the fill script with answer(code).
  function framedTab(id, url, frames) {
    const tab = fakeTab(id, url, frames.main || { filled: "none", reason: "no-fields" });
    const top = { url, origin: F.originOf(url) };
    const children = (frames.children || []).map((c) => {
      const f = { url: c.url, origin: F.originOf(c.url), calls: [] };
      f.executeJavaScript = async (code, gesture) => {
        f.calls.push({ code, gesture });
        return typeof c.answer === "function" ? c.answer(code) : c.answer;
      };
      return f;
    });
    top.framesInSubtree = [top].concat(children);
    tab.mainFrame = top;
    tab.frames = children;
    return tab;
  }
  const PROBE = /,true\)$/;

  test("fills a matching sign-in frame inside another site's page, and never the page", async () => {
    await unlock();
    const tab = framedTab(8, "https://portal.example.net/", {
      main: { filled: "both" },
      children: [
        { url: "https://ads.example.org/", answer: { filled: "both" } },
        { url: "https://service.rakedigital.com/embed/login", answer: { filled: "both" } },
      ],
    });
    const res = await handlers.fill({ id: await idOf("Rake"), webContentsId: 8 });
    expect(res).toEqual({ ok: true, filled: "both", name: "Rake", frame: "service.rakedigital.com" });
    expect(tab.calls).toHaveLength(0);            // the page around it: nothing
    expect(tab.frames[0].calls).toHaveLength(0);  // another site's frame: nothing
    expect(tab.frames[1].calls).toHaveLength(1);  // only one match, so no probe
    expect(tab.frames[1].calls[0].code).toContain(JSON.stringify("https://service.rakedigital.com"));
    expect(tab.frames[1].calls[0].code).toContain("\"pw-1\"");
    expect(tab.frames[1].calls[0].gesture).toBe(true);
  });

  test("with several matching places, probes without the login and fills the best one", async () => {
    await unlock();
    const tab = framedTab(9, "https://service.rakedigital.com/home", {
      main: (() => {
        let n = 0;
        return () => (n++ === 0 ? { filled: "username" } : { filled: "username" });
      })(),
      children: [
        { url: "https://service.rakedigital.com/sso", answer: (code) => (PROBE.test(code) ? { filled: "both" } : { filled: "both" }) },
      ],
    });
    const res = await handlers.fill({ id: await idOf("Rake"), webContentsId: 9 });
    expect(res.filled).toBe("both");
    expect(res.frame).toBe("service.rakedigital.com");
    // The main frame was only probed, with placeholders.
    expect(tab.calls).toHaveLength(1);
    expect(tab.calls[0].code).toMatch(PROBE);
    expect(tab.calls[0].code).not.toContain("pw-1");
    expect(tab.calls[0].code).not.toContain("sean");
    // The frame: probed, then filled.
    expect(tab.frames[0].calls.map((c) => PROBE.test(c.code))).toEqual([true, false]);
    expect(tab.frames[0].calls[0].code).not.toContain("pw-1");
    expect(tab.frames[0].calls[1].code).toContain("\"pw-1\"");
  });

  test("a tie goes to the page itself; nothing fillable anywhere is reported", async () => {
    await unlock();
    const id = await idOf("Rake");
    const tab = framedTab(10, "https://service.rakedigital.com/", {
      main: { filled: "both" },
      children: [{ url: "https://service.rakedigital.com/x", answer: { filled: "both" } }],
    });
    expect((await handlers.fill({ id, webContentsId: 10 })).frame).toBeUndefined();
    expect(tab.frames[0].calls).toHaveLength(1); // probe only
    framedTab(11, "https://service.rakedigital.com/", {
      main: { filled: "none", reason: "no-fields" },
      children: [{ url: "https://service.rakedigital.com/x", answer: { filled: "none", reason: "no-fields" } }],
    });
    expect((await handlers.fill({ id, webContentsId: 11 })).error).toBe("fill-no-fields");
  });

  test("a frame that throws (navigated away) counts as moved", async () => {
    await unlock();
    framedTab(12, "https://portal.example.net/", {
      children: [{ url: "https://service.rakedigital.com/login", answer: () => { throw new Error("frame gone"); } }],
    });
    expect((await handlers.fill({ id: await idOf("Rake"), webContentsId: 12 })).error).toBe("fill-wrong-site");
  });

  test("an http tab is refused even if a frame in it matches", async () => {
    await unlock();
    const tab = framedTab(13, "http://portal.example.net/", {
      children: [{ url: "https://service.rakedigital.com/login", answer: { filled: "both" } }],
    });
    expect((await handlers.fill({ id: await idOf("Rake"), webContentsId: 13 })).error).toBe("fill-not-https");
    expect(tab.frames[0].calls).toHaveLength(0);
  });

  test("matching lists logins for frames in the tab, saying which frame", async () => {
    await unlock();
    framedTab(14, "https://portal.example.net/", {
      children: [{ url: "https://service.rakedigital.com/login", answer: { filled: "both" } }],
    });
    const res = await handlers.matching({ url: "https://portal.example.net/", webContentsId: 14 });
    expect(res.matches.map((m) => [m.name, m.frame])).toEqual([
      ["Rake", "service.rakedigital.com"],
      ["Rake (admin)", "service.rakedigital.com"],
    ]);
    // A stale address (the tab has moved on) only lists that address.
    expect((await handlers.matching({ url: "https://other.example.com/", webContentsId: 14 })).matches.map((m) => m.name))
      .toEqual(["Other"]);
    // Without the tab, just the address.
    expect((await handlers.matching({ url: "https://portal.example.net/" })).matches).toEqual([]);
  });

  test("Ctrl+Shift+F finds a login for a frame in the page", async () => {
    await unlock();
    const tab = framedTab(15, "https://portal.example.net/", {
      children: [{ url: "https://other.example.com/login", answer: { filled: "both" } }],
    });
    messages["active-tab"]({ webContentsId: 15 });
    menu.find((m) => m.accelerator === "CmdOrCtrl+Shift+F").click();
    await new Promise((r) => setTimeout(r, 20));
    expect(tab.frames[0].calls).toHaveLength(1);
    expect(tab.frames[0].calls[0].code).toContain("\"pw-3\"");
    expect(tab.calls).toHaveLength(0);
  });

  test("Ctrl+Shift+F fills the active tab, and again moves to the next login", async () => {
    await unlock();
    const tab = fakeTab(5, "https://service.rakedigital.com/login", { filled: "both" });
    messages["active-tab"]({ webContentsId: 5 });
    const item = menu.find((m) => m.accelerator === "CmdOrCtrl+Shift+F");
    expect(item).toBeTruthy();
    const pressed = async () => { item.click(); await new Promise((r) => setTimeout(r, 20)); };
    await pressed();
    await pressed();
    await pressed();
    expect(tab.calls.map((c) => /"pw-\d"/.exec(c.code)[0])).toEqual(["\"pw-1\"", "\"pw-2\"", "\"pw-1\""]);
    expect(notes.some((n) => n.includes("next login"))).toBe(true);
  });

  test("Ctrl+Shift+F explains what's wrong instead of filling", async () => {
    const item = menu.find((m) => m.accelerator === "CmdOrCtrl+Shift+F");
    const tab = fakeTab(5, "https://nobody.example.org/", { filled: "both" });
    // The note arrives after file reads, which a busy machine can take longer
    // over than any fixed pause.
    const noted = async () => {
      for (let i = 0; i < 400 && !notes.length; i++) await new Promise((r) => setTimeout(r, 5));
    };
    messages["active-tab"]({ webContentsId: 5 });
    notes.length = 0;
    item.click();
    await noted();
    expect(notes.pop()).toContain("locked");
    await unlock();
    notes.length = 0;
    item.click();
    await noted();
    expect(notes.pop()).toContain("No saved login for nobody.example.org");
    expect(tab.calls).toHaveLength(0);
  });
});
