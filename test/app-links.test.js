const fs = require("fs");
const os = require("os");
const path = require("path");
const LinkRouter = require("../src/main/link-router");
const AppLinks = require("../src/main/app-links");
const OtherBrowser = require("../src/main/other-browser");
const Registration = require("../src/main/browser-registration");
const LinkClick = require("../src/shared/link-click");

const HOSTS = ["acme.freshservice.com", "cw.acme.local:8443"];
const settings = (extra) => Object.assign({ openLinksFromApps: true, linkHosts: HOSTS, linkOtherLinks: "browser" }, extra);
const wrap = (url) => "https://nam12.safelinks.protection.outlook.com/?url=" + encodeURIComponent(url) + "&data=x";
const teamsWrap = (url) => "https://statics.teams.cdn.office.net/evergreen-assets/safelinks/1/atp-safelinks.html?url=" + encodeURIComponent(url);

describe("link router", () => {
  const target = (url, extra) => LinkRouter.decide(url, settings(extra)).target;

  test("takes the argument straight after --msp-link", () => {
    expect(LinkRouter.linkFromArgv(["app.exe", "--msp-link", "https://a.com/", "x"])).toBe("https://a.com/");
    expect(LinkRouter.linkFromArgv(["app.exe", "https://a.com/"])).toBeNull();
    expect(LinkRouter.linkFromArgv(["app.exe", "--msp-link"])).toBeNull();
  });

  test("only web links are accepted", () => {
    for (const bad of ["file:///c:/x", "javascript:alert(1)", "ms-settings:x", "nonsense", "", "https://a.com/" + "x".repeat(8200)]) {
      expect(LinkRouter.decide(bad, settings())).toBeNull();
    }
  });

  test("a listed host opens in MSP++, upgraded to https", () => {
    expect(LinkRouter.decide("http://ACME.freshservice.com./a/tickets/1", settings()))
      .toMatchObject({ target: "app", host: "acme.freshservice.com" });
    expect(LinkRouter.decide("http://acme.freshservice.com/t/1", settings()).url).toBe("https://acme.freshservice.com/t/1");
  });

  test("a port is part of the host and is never upgraded", () => {
    expect(LinkRouter.decide("http://cw.acme.local:8443/x", settings())).toMatchObject({ target: "app", url: "http://cw.acme.local:8443/x" });
    expect(target("https://acme.freshservice.com:444/x")).toBe("browser");
    expect(target("https://cw.acme.local/x")).toBe("browser");
  });

  test("look-alikes and links with a password go to the other browser", () => {
    for (const url of [
      "https://acme.freshservice.com.evil.com/x", "https://acme.freshservice.com@evil.com/x",
      "https://user:pw@acme.freshservice.com/x", "https://evil.freshservice.com/x", "https://freshservice.com/x",
    ]) expect(target(url)).toBe("browser");
    expect(target("https://user:pw@acme.freshservice.com/x", { linkOtherLinks: "app" })).toBe("browser");
  });

  test("Everything in MSP++ keeps other links here", () => {
    expect(target("https://example.com/", { linkOtherLinks: "app" })).toBe("app");
  });

  test("Safe Links are routed by the inner address and opened wrapped", () => {
    const ticket = "https://acme.freshservice.com/a/tickets/5";
    for (const url of [wrap(ticket), teamsWrap(ticket), wrap(teamsWrap(ticket))]) {
      expect(LinkRouter.decide(url, settings())).toMatchObject({ target: "app", url: new URL(url).href, host: "acme.freshservice.com" });
    }
    expect(target(wrap("https://example.com/"))).toBe("browser");
    expect(target(wrap(wrap(wrap(ticket))))).toBe("browser");
    expect(target("https://safelinks.protection.outlook.com.evil.com/?url=" + encodeURIComponent(ticket))).toBe("browser");
    expect(target("https://urldefense.proofpoint.com/v2/url?url=" + encodeURIComponent(ticket))).toBe("browser");
  });

  test("tidies the site list", () => {
    expect(LinkRouter.normalizeHosts([" HTTPS://Acme.Freshservice.com/a/x ", "acme.freshservice.com.", "*.x.com", "a b", "host:8080", 4]))
      .toEqual(["acme.freshservice.com", "host:8080"]);
    expect(LinkRouter.validHosts(["a.com"])).toBe(true);
    expect(LinkRouter.validHosts(["https://a.com"])).toBe(false);
  });

  test("fills the list from site addresses in use", () => {
    const findSiteForUrl = (url) => (url.includes("freshservice") ? {} : null);
    expect(LinkRouter.suggestHosts({
      homeUrl: "https://acme.freshservice.com/",
      siteExtraHosts: ["help.acme.com"],
      openTabUrls: ["https://other.freshservice.com/x", "https://example.com/", "about:blank"],
      findSiteForUrl,
    })).toEqual(["acme.freshservice.com", "other.freshservice.com", "help.acme.com"]);
  });
});

describe("which links are checked for a redirect", () => {
  const check = (url, extra) => LinkRouter.checkAddress(url, settings(extra));

  test("likely redirects: known hosts and links naming a listed site", () => {
    for (const url of ["https://bit.ly/x", "https://u1.ct.sendgrid.net/ls/click?a=1", "https://url.us.m.mimecastprotect.com/s/x",
      "https://www.google.com/url?q=x",
      "https://click.example.com/?u=acme.freshservice.com",
      "https://click.example.com/?u=" + encodeURIComponent("https://acme.freshservice.com/t/1"),
      "https://click.example.com/?u=" + encodeURIComponent(encodeURIComponent("https://cw.acme.local:8443/t"))]) {
      expect(check(url)).toBe(url);
    }
    for (const url of ["https://example.com/", "https://bit.ly.evil.example/x", "https://www.google.com/search?q=1",
      "https://click.example.com/?u=notacme.freshservice.com", "https://click.example.com/?u=acme.freshservice.com.evil.example"]) {
      expect(check(url)).toBeNull();
    }
  });

  test("Off, Every link, and nothing to do", () => {
    expect(check("https://bit.ly/x", { linkFollowRedirects: "off" })).toBeNull();
    expect(check("https://example.com/", { linkFollowRedirects: "all" })).toBe("https://example.com/");
    expect(check("https://bit.ly/x", { linkFollowRedirects: "nonsense" })).toBe("https://bit.ly/x");
    expect(check("https://acme.freshservice.com/", { linkFollowRedirects: "all" })).toBeNull();
    expect(check("https://bit.ly/x", { linkOtherLinks: "app" })).toBeNull();
    expect(check("https://bit.ly/x", { linkHosts: [] })).toBeNull();
    expect(check("https://user:pw@bit.ly/x")).toBeNull();
    expect(check(wrap("https://bit.ly/x"))).toBe("https://bit.ly/x");
    expect(check(wrap("https://acme.freshservice.com/"))).toBeNull();
  });
});

describe("profile for a link from another app", () => {
  const tabs = [
    { url: "https://a.com/1", profile: "p1", lastUsed: 1 },
    { url: "https://a.com/2", profile: "p2", lastUsed: 3 },
    { url: "https://a.com/3", profile: "temp", lastUsed: 9 },
  ];
  test("the most recently used tab on the host, never Temporary", () => {
    expect(LinkClick.profileForHost(tabs, "a.com", "temp")).toBe("p2");
    expect(LinkClick.profileForHost(tabs, "b.com", "temp")).toBe("default");
  });
});

const hex = (text) => Array.from(Buffer.from(text + "\0", "utf16le"), (b) => b.toString(16).padStart(2, "0")).join(",");
const CLIENTS = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\";
const quoted = (text) => '"' + text.replace(/[\\"]/g, "\\$&") + '"';
const edgeHex = hex("%ProgramFiles%\\Microsoft\\Edge\\msedge.exe");
const REG = [
  "\uFEFFWindows Registry Editor Version 5.00",
  "",
  "[" + CLIENTS + "Google Chrome]",
  '@="Google Chrome"',
  "[" + CLIENTS + "Google Chrome\\Capabilities\\URLAssociations]",
  '"https"="ChromeHTML"',
  "[" + CLIENTS + "Google Chrome\\shell\\open\\command]",
  "@=" + quoted('"C:\\Users\\Jos\u00e9\\Chrome\\chrome.exe"'),
  "[" + CLIENTS + "Microsoft Edge\\shell\\open\\command]",
  // REG_EXPAND_SZ, wrapped the way reg export wraps long values
  "@=hex(2):" + edgeHex.slice(0, 30) + "\\",
  "  " + edgeHex.slice(30),
  "[" + CLIENTS + "IEXPLORE.EXE\\shell\\open\\command]",
  "@=" + quoted("C:\\Program Files\\Internet Explorer\\iexplore.exe"),
  "[" + CLIENTS + "MSP++\\shell\\open\\command]",
  "@=" + quoted('"C:\\Apps\\MSP++.exe"'),
  "",
].join("\r\n");

function fakeBrowser({ progId = "ChromeHTML", exists = () => true, spawned = [] } = {}) {
  return OtherBrowser.createOtherBrowser({
    read: async (key) => {
      if (key === OtherBrowser.USER_CHOICE_KEY) return [{ key, values: { progid: progId } }];
      if (key.startsWith("HKLM")) return OtherBrowser.parseRegExport(REG);
      throw new Error("no key");
    },
    spawn: (exe, args) => {
      spawned.push([exe, args]);
      const on = {};
      setImmediate(() => on.spawn && on.spawn());
      return { once: (name, fn) => { on[name] = fn; }, unref: () => {} };
    },
    exists,
    env: { ProgramFiles: "C:\\Program Files" },
    execPath: "C:\\Apps\\MSP++.exe",
    logger: { warn: () => {} },
  });
}

describe("other browser", () => {
  test("lists browsers from the registry without MSP++ or Internet Explorer", async () => {
    const list = await fakeBrowser().list();
    expect(list.map((b) => [b.name, b.label])).toEqual([["Google Chrome", "Google Chrome"], ["Microsoft Edge", "Microsoft Edge"]]);
    expect(list.map((b) => b.exe)).toEqual([
      "C:\\Users\\Jos\u00e9\\Chrome\\chrome.exe", "C:\\Program Files\\Microsoft\\Edge\\msedge.exe",
    ]);
  });

  test("picks the current default, or Edge", async () => {
    expect(await fakeBrowser().currentDefault()).toBe("Google Chrome");
    expect(await fakeBrowser({ progId: "MSPPlusPlusURL" }).currentDefault()).toBe("Microsoft Edge");
  });

  test("an unreadable or unknown default is not guessed at", async () => {
    expect(await fakeBrowser().knownDefault()).toBe("Google Chrome");
    expect(await fakeBrowser({ progId: "SomethingElse" }).knownDefault()).toBe("");
    expect(await fakeBrowser({ progId: "" }).knownDefault()).toBe("");
  });

  test("starts the saved browser with the link, or Edge when it's gone", async () => {
    const spawned = [];
    expect(await fakeBrowser({ spawned }).open("https://a.com/", "Google Chrome")).toBe(true);
    await fakeBrowser({ spawned }).open("https://a.com/", "C:\\evil.exe");
    expect(spawned.map(([exe, args]) => [path.win32.basename(exe), args])).toEqual([
      ["chrome.exe", ["https://a.com/"]], ["msedge.exe", ["https://a.com/"]],
    ]);
    expect(await fakeBrowser({ exists: () => false }).open("https://a.com/", "Google Chrome")).toBe(false);
  });
});

describe("registration", () => {
  const exe = "C:\\Apps\\MSP++.exe";

  test("writes HKCU keys only, with the link last", () => {
    const commands = Registration.registerCommands(exe);
    expect(commands.every((c) => c[1].startsWith("HKCU\\"))).toBe(true);
    expect(commands.some((c) => c.includes('"' + exe + '" --msp-link "%1"'))).toBe(true);
    expect(Registration.unregisterCommands().every((c) => c[1].startsWith("HKCU\\"))).toBe(true);
  });

  test("knows whether the keys already point at this program", async () => {
    const stored = {
      "\\shell\\open\\command": { "": Registration.openCommand("C:\\Users\\Jos\u00e9\\MSP++.exe") },
      "\\RegisteredApplications": { "msp++": "Software\\MSPPlusPlus\\Capabilities" },
    };
    const current = (execPath) => Registration.createRegistration({
      execPath,
      read: async (key) => {
        const suffix = Object.keys(stored).find((s) => key.endsWith(s));
        return [{ key: key.replace("HKCU", "HKEY_CURRENT_USER"), values: stored[suffix] }];
      },
    }).isCurrent();
    expect(await current("C:\\Users\\Jos\u00e9\\MSP++.exe")).toBe(true);
    expect(await current(exe)).toBe(false);
  });

  test("the uninstaller removes the same keys", () => {
    const nsh = fs.readFileSync(path.join(__dirname, "..", "build", "installer.nsh"), "utf-8");
    for (const args of Registration.unregisterCommands()) expect(nsh).toContain(args[1].replace("HKCU\\", ""));
  });
});

describe("links while MSP++ is running or starting", () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-links-")); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  function make({ initial = {}, mode = "installer", isDefault = false, showWindow = () => {}, register, resolveRedirect } = {}) {
    const state = Object.assign({ openLinksFromApps: true, linkHosts: HOSTS, linkOtherLinks: "browser", linkOtherBrowser: "Google Chrome" }, initial);
    const calls = { sent: [], out: [], external: [], registered: 0, unregistered: 0, default: isDefault, window: true };
    const links = AppLinks.createAppLinks({
      mode,
      dir,
      getSettings: async () => Object.assign({}, state),
      updateSettings: async (patch) => { Object.assign(state, patch); },
      suggestContext: async () => ({ homeUrl: "https://acme.freshservice.com/", siteExtraHosts: [], openTabUrls: [] }),
      findSiteForUrl: () => ({}),
      browsers: {
        open: async (url, name) => { calls.out.push([url, name]); return true; },
        find: async (name) => ({ name, label: name }),
        currentDefault: async () => "Microsoft Edge",
        knownDefault: async () => "Microsoft Edge",
        list: async () => [],
      },
      registration: {
        isCurrent: async () => calls.registered > 0,
        register: register || (async () => { calls.registered++; }),
        unregister: async () => { calls.unregistered++; },
      },
      isDefaultHandler: async () => calls.default,
      openExternal: async (url) => { calls.external.push(url); },
      showWindow,
      resolveRedirect,
      send: (link) => { if (!calls.window) return false; calls.sent.push(link); return true; },
      logger: { log: () => {}, error: () => {} },
    });
    return { links, state, calls };
  }

  test("links wait until the tabs are back", async () => {
    const { links, calls } = make();
    await links.handle("https://acme.freshservice.com/t/1");
    expect(calls.sent).toEqual([]);
    links.rendererReady();
    expect(calls.sent).toEqual([{ url: "https://acme.freshservice.com/t/1", host: "acme.freshservice.com" }]);
    links.rendererGone();
    await links.handle("https://acme.freshservice.com/t/2");
    expect(calls.sent).toHaveLength(1);
  });

  test("other links go to the saved browser", async () => {
    const { links, calls } = make();
    await links.handle("https://example.com/a");
    expect(calls.out).toEqual([["https://example.com/a", "Google Chrome"]]);
  });

  test("while off, a link goes to the other browser and it stays off", async () => {
    const resolveRedirect = jest.fn();
    const { links, state, calls } = make({ initial: { openLinksFromApps: false }, resolveRedirect });
    links.rendererReady();
    await links.handle("https://acme.freshservice.com/t/1");
    await links.handle("https://bit.ly/x");
    expect(state.openLinksFromApps).toBe(false);
    expect(calls.sent).toEqual([]);
    expect(calls.out.map(([url]) => url)).toEqual(["https://acme.freshservice.com/t/1", "https://bit.ly/x"]);
    expect(resolveRedirect).not.toHaveBeenCalled();
  });

  test("the default browser seen at start is used once MSP++ has taken its place", async () => {
    const off = { initial: { openLinksFromApps: false, linkOtherBrowser: "" } };
    const first = make(off);
    await first.links.rememberBrowser();
    const later = make(Object.assign({ isDefault: true }, off));
    await later.links.rememberBrowser(); // MSP++ is the default: keeps what it had
    await later.links.handle("https://example.com/");
    expect(later.calls.out).toEqual([["https://example.com/", "Microsoft Edge"]]);
    fs.writeFileSync(path.join(dir, "link-browser.json"), JSON.stringify({ name: "Google Chrome" }));
    await later.links.rememberBrowser();
    await later.links.handle("https://example.com/b");
    expect(later.calls.out[1]).toEqual(["https://example.com/b", "Google Chrome"]);
    await later.links.setEnabled(true);
    expect(later.state.linkOtherBrowser).toBe("Google Chrome");
  });

  test("an unknown default leaves the remembered browser alone", async () => {
    fs.writeFileSync(path.join(dir, "link-browser.json"), JSON.stringify({ name: "Google Chrome" }));
    const links = AppLinks.createAppLinks({
      mode: "store", dir, isDefaultHandler: async () => false, browsers: fakeBrowser({ progId: "SomethingElse" }),
    });
    await links.rememberBrowser();
    expect(JSON.parse(fs.readFileSync(path.join(dir, "link-browser.json"), "utf-8")).name).toBe("Google Chrome");
  });

  test("a chosen browser wins over the remembered one, also before MSP++ starts", () => {
    fs.writeFileSync(path.join(dir, "link-browser.json"), JSON.stringify({ name: "Firefox" }));
    const file = path.join(dir, "settings.json");
    const route = (saved) => {
      fs.writeFileSync(file, JSON.stringify(saved));
      return AppLinks.routeStart({ argv: ["x", "--msp-link", "https://example.com/"], settingsFile: file, dir }).name;
    };
    expect(route(settings())).toBe("Firefox");
    expect(route(settings({ linkOtherBrowser: "Google Chrome" }))).toBe("Google Chrome");
  });

  test("turning on fills the site list and remembers the browser", async () => {
    const { links, state } = make({ initial: { openLinksFromApps: false, linkHosts: [], linkOtherBrowser: "" } });
    await links.setEnabled(true);
    expect(state).toMatchObject({ openLinksFromApps: true, linkHosts: ["acme.freshservice.com"], linkOtherBrowser: "Microsoft Edge" });
  });

  const ticket = { url: "https://acme.freshservice.com/t/9", host: "acme.freshservice.com" };

  test("a redirect to a listed site opens the resolved address", async () => {
    const { links, calls } = make({ resolveRedirect: async () => ticket });
    links.rendererReady();
    await links.handle("https://bit.ly/x");
    expect(calls.sent).toEqual([ticket]);
    expect(calls.out).toEqual([]);
  });

  test("with no match the original link goes on, still wrapped", async () => {
    const asked = [];
    const { links, calls } = make({ resolveRedirect: async (address) => { asked.push(address); return null; } });
    await links.handle(wrap("https://bit.ly/x"));
    expect(asked).toEqual(["https://bit.ly/x"]);
    expect(calls.out).toEqual([[new URL(wrap("https://bit.ly/x")).href, "Google Chrome"]]);
  });

  test("a slow check holds up no other link, and newer settings win", async () => {
    let finish;
    const { links, state, calls } = make({ resolveRedirect: () => new Promise((r) => { finish = r; }) });
    links.rendererReady();
    const slow = links.handle("https://bit.ly/x");
    await links.handle("https://example.com/");
    expect(calls.out).toEqual([["https://example.com/", "Google Chrome"]]);
    state.linkHosts = ["other.example.com"];
    finish(ticket);
    await slow;
    expect(calls.sent).toEqual([]);
    expect(calls.out[1]).toEqual(["https://bit.ly/x", "Google Chrome"]);
  });

  test("an already checked link isn't checked again", async () => {
    const resolveRedirect = jest.fn();
    const { links, calls } = make({ resolveRedirect });
    links.rendererReady();
    await links.handle(ticket.url, { checked: true });
    expect(calls.sent).toEqual([ticket]);
    expect(resolveRedirect).not.toHaveBeenCalled();
  });

  describe("starting closed with a link to check", () => {
    const settle = async (queue, { resolve = async () => null, saved = settings(), asked = false } = {}) => {
      const file = path.join(dir, "settings.json");
      fs.writeFileSync(file, JSON.stringify(saved));
      const passed = [];
      const result = await AppLinks.settleStartLinks({
        links: queue, settingsFile: file, dir, resolve, passOn: async (l) => { passed.push(l.url); },
        wasAskedFor: () => asked, logger: { error: () => {} },
      });
      return Object.assign(result, { passed });
    };

    test("no match: passed on, and MSP++ doesn't start", async () => {
      expect(await settle([{ link: "https://bit.ly/x" }])).toEqual({ open: [], start: false, passed: ["https://bit.ly/x"] });
    });

    test("a match starts MSP++ with the resolved address", async () => {
      const result = await settle([{ link: "https://bit.ly/x" }], { resolve: async () => ticket });
      expect(result).toEqual({ open: [{ link: ticket.url, keep: false, checked: true }], start: true, passed: [] });
    });

    test("links arriving during a check, and an icon click, are not lost", async () => {
      const queue = [{ link: "https://bit.ly/x" }];
      const result = await settle(queue, {
        asked: true,
        resolve: async () => {
          if (!queue.length) queue.push({ link: "https://acme.freshservice.com/t/2", keep: false });
          return null;
        },
      });
      expect(result.start).toBe(true);
      expect(result.open).toEqual([{ link: "https://acme.freshservice.com/t/2", keep: false }]);
      expect(result.passed).toEqual(["https://bit.ly/x"]);
      expect(queue).toEqual([]);
    });
  });

  test("turned off while still the default: links are passed on until another default is chosen", async () => {
    const { links, state, calls } = make({ isDefault: true });
    expect(await links.setEnabled(false)).toEqual({ ok: true, stillDefault: true });
    expect(calls.unregistered).toBe(0);
    await links.handle("https://acme.freshservice.com/t/1");
    expect(state.openLinksFromApps).toBe(false);
    expect(calls.out).toHaveLength(1);
    calls.default = false;
    await links.sync(state);
    expect(state.linkHandBack).toBe(false);
    expect(calls.unregistered).toBe(1);
  });

  test("turning on registers the installed app; the Store app needs nothing", async () => {
    const installed = make({ initial: { openLinksFromApps: false } });
    await installed.links.setEnabled(true);
    expect(installed.calls.registered).toBe(1);
    const store = make({ mode: "store", initial: { openLinksFromApps: false } });
    await store.links.setEnabled(true);
    expect(store.calls.registered).toBe(0);
    expect(await store.links.chooseUrl()).toContain("registeredAUMID=" + AppLinks.STORE_AUMID);
    expect(await installed.links.chooseUrl()).toBe("ms-settings:defaultapps?registeredAppUser=MSP%2B%2B");
    expect((await make({ mode: "unsupported" }).links.setEnabled(true)).ok).toBe(false);
  });

  test("web links MSP++ opens outside never come back through the default", async () => {
    const { links, calls } = make();
    await links.openWebExternally("https://example.com/");
    expect(calls.out).toEqual([["https://example.com/", "Google Chrome"]]);
    expect(calls.external).toEqual([]);
    expect(AppLinks.timesSentOut(dir, "https://example.com/")).toBe(1);
    expect(AppLinks.timesSentOut(dir, "https://example.com/", Date.now() + AppLinks.LOOP_GUARD_MS + 1000)).toBe(0);

    const off = make({ initial: { openLinksFromApps: false } });
    await off.links.openWebExternally("https://example.com/");
    expect(off.calls.external).toEqual(["https://example.com/"]);
  });

  test("a link from another app is noted when it's sent out", async () => {
    const { links } = make();
    await links.handle("https://example.com/a");
    expect(AppLinks.timesSentOut(dir, "https://example.com/a")).toBe(1);
  });

  test("a link that arrives while starting hidden brings the window up", async () => {
    let shown = 0;
    const { links, calls } = make({ showWindow: () => { shown++; } });
    await links.handle("https://acme.freshservice.com/t/1");
    expect(shown).toBe(0);
    links.rendererReady();
    expect([calls.sent.length, shown]).toEqual([1, 1]);
  });

  test("a returned link with a password is never opened here", async () => {
    const { links, calls } = make();
    links.rendererReady();
    await links.handle("https://user:pw@example.com/", { keep: true });
    expect(calls.sent).toEqual([]);
  });

  test("a failed registration leaves the setting off", async () => {
    const { links, state } = make({ initial: { openLinksFromApps: false }, register: async () => { throw new Error("no"); } });
    await expect(links.setEnabled(true)).rejects.toThrow("no");
    expect(state.openLinksFromApps).toBe(false);
  });

  describe("a launch with a link", () => {
    const route = (saved, url = "https://example.com/") => {
      const file = path.join(dir, "settings.json");
      if (saved !== undefined) fs.writeFileSync(file, typeof saved === "string" ? saved : JSON.stringify(saved));
      return AppLinks.routeStart({ argv: ["x.exe", "--msp-link", url], settingsFile: file, dir });
    };

    test("decides before MSP++ starts", () => {
      expect(AppLinks.routeStart({ argv: ["x.exe"], settingsFile: "", dir })).toBeNull();
      expect(route(settings(), "file:///c:/x")).toEqual({ target: "none" });
      expect(route(settings({ linkOtherBrowser: "Google Chrome" }))).toMatchObject({ target: "browser", name: "Google Chrome" });
      expect(route(settings(), "https://acme.freshservice.com/")).toMatchObject({ target: "app", keep: false });
      expect(route(settings(), "https://bit.ly/x")).toMatchObject({ target: "check", url: "https://bit.ly/x" });
      expect(route(settings({ linkFollowRedirects: "off" }), "https://bit.ly/x")).toMatchObject({ target: "browser" });
      expect(route(settings({ openLinksFromApps: false }), "https://acme.freshservice.com/")).toMatchObject({ target: "browser" });
    });

    test("an unreadable or missing settings file means the other browser", () => {
      expect(route("{broken")).toMatchObject({ target: "browser" });
      fs.rmSync(path.join(dir, "settings.json"));
      expect(route(undefined)).toMatchObject({ target: "browser" });
    });

    test("the loop guard still counts when each round also checks for a redirect", () => {
      const url = "https://bit.ly/x";
      let now = 0;
      let rounds = 0;
      const file = path.join(dir, "settings.json");
      fs.writeFileSync(file, JSON.stringify(settings()));
      while (rounds < 10 && !AppLinks.routeStart({ argv: ["x.exe", "--msp-link", url], settingsFile: file, dir, now }).keep) {
        now += 3000; // the check
        AppLinks.noteSentOut(dir, url, now);
        now += 4000; // the browser picker hands it back
        rounds++;
      }
      expect(rounds).toBe(AppLinks.LOOP_HOPS);
    });

    test("a link that keeps coming back opens here, and one with a password is dropped", () => {
      const secret = "https://user:pw@example.com/";
      for (let i = 0; i < AppLinks.LOOP_HOPS; i++) {
        expect(route(settings()).target).toBe("browser");
        AppLinks.noteSentOut(dir, "https://example.com/");
      }
      expect(route(settings())).toMatchObject({ target: "app", keep: true });
      for (let i = 0; i < AppLinks.LOOP_HOPS; i++) AppLinks.noteSentOut(dir, secret);
      expect(route(settings(), secret)).toEqual({ target: "none" });
    });
  });
});

describe("Store package", () => {
  test("declares http and https with the link last", () => {
    const xml = fs.readFileSync(path.join(__dirname, "..", "build", "appx-extensions.xml"), "utf-8");
    expect(xml).toContain("MSPPlusPlusStartup");
    for (const name of ["http", "https"]) {
      expect(xml).toContain('<uap3:Protocol Name="' + name + '" Parameters="--msp-link &quot;%1&quot;">');
    }
  });
});

// The real reg.exe (CI runs the tests on Windows), on a throwaway key of its own.
(process.platform === "win32" ? describe : describe.skip)("reg.exe round trip", () => {
  const { execFileSync } = require("child_process");
  const key = "HKCU\\Software\\MSPPlusPlusTest" + process.pid;
  const file = path.join(os.tmpdir(), "msp-reg-test-" + process.pid + ".reg");
  const reg = (args) => execFileSync("reg.exe", args, { stdio: "ignore" });

  afterAll(() => {
    try { reg(["delete", key, "/f"]); } catch { /* not created */ }
    fs.rmSync(file, { force: true });
  });

  test("quotes and non-ASCII names survive writing and exporting", () => {
    const command = Registration.openCommand("C:\\Users\\Jos\u00e9 M\\MSP++.exe");
    reg(["add", key + "\\sub", "/ve", "/t", "REG_SZ", "/d", command, "/f"]);
    reg(["add", key + "\\sub", "/v", "URL Protocol", "/t", "REG_SZ", "/d", "", "/f"]);
    reg(["add", key + "\\sub", "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", "%ProgramFiles%\\Caf\u00e9\\b.exe", "/f"]);
    reg(["export", key, file, "/y"]);
    const entry = OtherBrowser.parseRegExport(fs.readFileSync(file, "utf16le")).find((e) => e.key.endsWith("\\sub"));
    expect(entry.values).toEqual({ "": command, "url protocol": "", path: "%ProgramFiles%\\Caf\u00e9\\b.exe" });
  });
});
