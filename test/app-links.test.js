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

const REG = [
  "",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome",
  "    (Default)    REG_SZ    Google Chrome",
  "",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\Capabilities\\URLAssociations",
  "    https    REG_SZ    ChromeHTML",
  "",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\shell\\open\\command",
  "    (Standard)    REG_SZ    \"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe\"",
  "",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Microsoft Edge\\shell\\open\\command",
  "    (Default)    REG_EXPAND_SZ    %ProgramFiles%\\Microsoft\\Edge\\msedge.exe",
  "",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\IEXPLORE.EXE\\shell\\open\\command",
  "    (Default)    REG_SZ    C:\\Program Files\\Internet Explorer\\iexplore.exe",
  "",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\MSP++\\shell\\open\\command",
  "    (Default)    REG_SZ    \"C:\\Apps\\MSP++.exe\"",
  "",
].join("\r\n");

function fakeBrowser({ progId = "ChromeHTML", exists = () => true, spawned = [] } = {}) {
  return OtherBrowser.createOtherBrowser({
    run: async (args) => {
      if (args[1] === OtherBrowser.USER_CHOICE_KEY) return "HKEY_CURRENT_USER\\x\r\n    ProgId    REG_SZ    " + progId + "\r\n";
      if (args[1].startsWith("HKLM")) return REG;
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
    expect(list[1].exe).toBe("C:\\Program Files\\Microsoft\\Edge\\msedge.exe");
  });

  test("picks the current default, or Edge", async () => {
    expect(await fakeBrowser().currentDefault()).toBe("Google Chrome");
    expect(await fakeBrowser({ progId: "MSPPlusPlusURL" }).currentDefault()).toBe("Microsoft Edge");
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

  test("the uninstaller removes the same keys", () => {
    const nsh = fs.readFileSync(path.join(__dirname, "..", "build", "installer.nsh"), "utf-8");
    for (const args of Registration.unregisterCommands()) expect(nsh).toContain(args[1].replace("HKCU\\", ""));
  });
});

describe("links while MSP++ is running or starting", () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "msp-links-")); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  function make({ initial = {}, mode = "installer", isDefault = false } = {}) {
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
        list: async () => [],
      },
      registration: {
        isCurrent: async () => calls.registered > 0,
        register: async () => { calls.registered++; },
        unregister: async () => { calls.unregistered++; },
      },
      isDefaultHandler: async () => calls.default,
      openExternal: async (url) => { calls.external.push(url); },
      showWindow: () => {},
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

  test("a first link while off turns the setting on and fills the list", async () => {
    const { links, state, calls } = make({ initial: { openLinksFromApps: false, linkHosts: [], linkOtherBrowser: "" } });
    links.rendererReady();
    await links.handle("https://acme.freshservice.com/t/1");
    expect(state).toMatchObject({ openLinksFromApps: true, linkHosts: ["acme.freshservice.com"], linkOtherBrowser: "Microsoft Edge" });
    expect(calls.sent).toHaveLength(1);
  });

  test("turned off while still the default: links are passed on and it stays off", async () => {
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
    expect(AppLinks.cameBack(dir, "https://example.com/")).toBe(true);
    expect(AppLinks.cameBack(dir, "https://example.com/", Date.now() + 6000)).toBe(false);

    const off = make({ initial: { openLinksFromApps: false } });
    await off.links.openWebExternally("https://example.com/");
    expect(off.calls.external).toEqual(["https://example.com/"]);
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
    });

    test("an unreadable settings file means the other browser; none yet means MSP++", () => {
      expect(route("{broken")).toMatchObject({ target: "browser" });
      fs.rmSync(path.join(dir, "settings.json"));
      expect(route(undefined)).toMatchObject({ target: "app", keep: false });
    });

    test("a link that just went out and came back opens here", () => {
      AppLinks.noteSentOut(dir, "https://example.com/");
      expect(route(settings())).toMatchObject({ target: "app", keep: true });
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
