"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { fileURLToPath } = require("url");

const pluginManager = require("../src/plugin-system/plugin-manager");

// Builds a user plugin under a userData folder whose path contains characters
// that must be percent-encoded in a file:// URL.
function makeUserData() {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "fspp #50% test-"));
  const pluginDir = path.join(userData, "plugins", "menu-test");
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.writeFileSync(path.join(pluginDir, "manifest.json"), JSON.stringify({
    id: "menu-test",
    name: "Menu test",
    main: "main.js",
    renderer: "renderer.js",
  }));
  fs.writeFileSync(path.join(pluginDir, "main.js"),
    "module.exports = function (api) { api.addMenuItem({ label: 'Do thing', click: function () {} }); };");
  fs.writeFileSync(path.join(pluginDir, "renderer.js"), "");
  return { userData, pluginDir };
}

describe("plugin-manager", () => {
  const ipcMain = { handle: () => {} };

  test("passes plugin menu items to the menu rebuild callback", async () => {
    const { userData } = makeUserData();
    const rebuilt = [];
    await pluginManager.initPlugins(userData, {}, ipcMain, (items) => rebuilt.push(items.slice()));
    const last = rebuilt[rebuilt.length - 1].filter((i) => i.pluginId === "menu-test");
    expect(last).toEqual([expect.objectContaining({ label: "Do thing", pluginId: "menu-test" })]);
  });

  test("returns percent-encoded file URLs that round-trip to the script path", async () => {
    const { userData } = makeUserData();
    await pluginManager.initPlugins(userData, {}, ipcMain);
    // Imported before 0.8, so it was moved out of its data folder first.
    const expected = path.join(userData, "installed-plugins", "menu-test", "renderer.js");
    const url = pluginManager.getRendererScripts().find((u) => fileURLToPath(u) === expected);
    expect(url).toMatch(/^file:\/\//);
    expect(url).not.toMatch(/#/);
    expect(url).toContain("%25");
  });

  test("api.fetch rejects before the app wires it up, then delegates with the plugin id", async () => {
    const { userData, pluginDir } = makeUserData();
    fs.writeFileSync(path.join(pluginDir, "main.js"), "module.exports = function (api) { global.__fetchTestApi = api; };");
    pluginManager.setPluginFetch(null);
    await pluginManager.initPlugins(userData, {}, ipcMain);
    const api = global.__fetchTestApi;
    delete global.__fetchTestApi;
    expect(typeof api.fetch).toBe("function");
    expect(Object.isFrozen(api)).toBe(true);
    await expect(api.fetch("https://x.test/")).rejects.toThrow(/aren't available/);
    const impl = jest.fn(async () => "answer");
    pluginManager.setPluginFetch(impl);
    await expect(api.fetch("https://x.test/", { method: "POST" })).resolves.toBe("answer");
    expect(impl).toHaveBeenCalledWith("menu-test", "https://x.test/", { method: "POST" });
    pluginManager.setPluginFetch(null);
  });

  test("credentialBindings: parsed, invalid and credential-named entries skipped", async () => {
    const { userData } = makeUserData();
    const mk = (id, manifest) => {
      const dir = path.join(userData, "plugins", id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(Object.assign({ id }, manifest)));
    };
    mk("bind-a", {
      credentials: ["bindAKey"],
      credentialBindings: { bindAKey: ["bindAKeyHost", "bad name", 5, "bindAKeyEncrypted", "otherKey", "defaultUrl", "theme"] },
    });
    mk("bind-b", { credentials: ["otherKey"], credentialBindings: { otherKey: ["otherKeyHost"], notDeclared: ["x"] } });
    mk("bind-c", { credentials: ["bindCKey"], credentialBindings: "nope" });
    await pluginManager.initPlugins(userData, {}, { handle: () => {} });
    const fields = pluginManager.getCredentialFields();
    expect(fields.find((c) => c.plain === "bindAKey").bindings).toEqual(["bindAKeyHost"]);
    expect(fields.find((c) => c.plain === "otherKey").bindings).toEqual(["otherKeyHost"]);
    expect(fields.find((c) => c.plain === "bindCKey").bindings).toEqual([]);
    const info = pluginManager.getPluginInfo().find((p) => p.id === "bind-a");
    expect(info.credentialBindings).toEqual({ bindAKey: ["bindAKeyHost"] });
  });

  test("collects manifest credentials, including from disabled plugins", async () => {
    const { userData } = makeUserData();
    const credDir = path.join(userData, "plugins", "cred-test");
    fs.mkdirSync(credDir, { recursive: true });
    fs.writeFileSync(path.join(credDir, "manifest.json"), JSON.stringify({
      id: "cred-test",
      credentials: ["credTestKey", "bad name", 42],
    }));
    fs.mkdirSync(path.join(userData, "note-backups"), { recursive: true });
    fs.writeFileSync(path.join(userData, "note-backups", "plugins-config.json"), JSON.stringify({ "cred-test": false }));
    await pluginManager.initPlugins(userData, {}, ipcMain);
    expect(pluginManager.getCredentialFields()).toContainEqual({
      plain: "credTestKey",
      encrypted: "credTestKeyEncrypted",
      flag: "credTestKeySet",
      remove: "credTestKeyRemove",
      bindings: [],
    });
    expect(pluginManager.getCredentialFields().map((c) => c.plain)).not.toContain("bad name");
    const info = pluginManager.getPluginInfo().find((p) => p.id === "cred-test");
    expect(info.enabled).toBe(false);
    expect(info.credentials).toEqual(["credTestKey"]);
  });

  test("reports a deprecated plugin and its replacement", async () => {
    const { userData } = makeUserData();
    const add = (id, extra) => {
      const dir = path.join(userData, "plugins", id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(Object.assign({ id, version: "1.0.0" }, extra)));
    };
    add("old-one", { stage: "deprecated", replacedBy: "new-one" });
    add("self-one", { stage: "deprecated", replacedBy: "self-one" });
    add("new-one", { stage: "beta", replacedBy: "x" });
    await pluginManager.initPlugins(userData, {}, ipcMain);
    const info = pluginManager.getPluginInfo();
    expect(info.find((p) => p.id === "old-one")).toMatchObject({ stage: "stable", deprecated: true, replacedBy: "new-one" });
    expect(info.find((p) => p.id === "self-one")).toMatchObject({ deprecated: true, replacedBy: "" });
    expect(info.find((p) => p.id === "new-one")).toMatchObject({ stage: "beta", deprecated: false, replacedBy: "" });
  });

  test("minAppVersion counts a fourth version part", async () => {
    const { version } = require("../package.json");
    const { userData } = makeUserData();
    const add = (id, minAppVersion) => {
      const dir = path.join(userData, "plugins", id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id, version: "1.0.0", minAppVersion }));
    };
    add("needs-same", version);
    add("needs-same-fix", version + ".1");
    await pluginManager.initPlugins(userData, {}, ipcMain);
    const info = pluginManager.getPluginInfo();
    expect(info.find((p) => p.id === "needs-same").loadError).toBeFalsy();
    expect(info.find((p) => p.id === "needs-same-fix").loadError).toBe(`Requires app >= ${version}.1`);
  });

  test("bundled plugins declare their API keys as credentials", async () => {
    const { userData } = makeUserData();
    await pluginManager.initPlugins(userData, {}, ipcMain);
    const names = pluginManager.getCredentialFields().map((c) => c.plain);
    expect(names).toEqual(expect.arrayContaining(["aiApiKey", "fsApiKey"]));
  });

  describe("credential encryption uses the async safeStorage API", () => {
    const electron = require("electron");
    const original = electron.safeStorage;
    afterEach(() => { electron.safeStorage = original; delete global.__credApi; });

    async function credentialApi() {
      const { userData } = makeUserData();
      const dir = path.join(userData, "plugins", "cred-test");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id: "cred-test", main: "main.js" }));
      fs.writeFileSync(path.join(dir, "main.js"), "module.exports = function (api) { global.__credApi = api; };");
      await pluginManager.initPlugins(userData, {}, { handle: () => {}, on: () => {} });
      return global.__credApi;
    }

    // Stand-in with the same on-disk format for both APIs, as real Electron has:
    // data written by the deprecated sync calls is readable by the async ones.
    function fakeSafeStorage(available) {
      const seal = (text) => Buffer.from("sealed:" + text);
      const unseal = (buf) => {
        const t = buf.toString();
        if (!t.startsWith("sealed:")) throw new Error("bad data");
        return t.slice(7);
      };
      return {
        isEncryptionAvailable: () => { throw new Error("deprecated sync API used"); },
        encryptString: () => { throw new Error("deprecated sync API used"); },
        decryptString: () => { throw new Error("deprecated sync API used"); },
        isAsyncEncryptionAvailable: async () => available,
        encryptStringAsync: async (text) => seal(text),
        decryptStringAsync: async (buf) => ({ result: unseal(buf), shouldReEncrypt: false }),
        legacySync: seal,
      };
    }

    test("encrypt and decrypt round-trip without the deprecated sync calls", async () => {
      electron.safeStorage = fakeSafeStorage(true);
      const api = await credentialApi();
      const encrypted = await api.encryptCredential("s3cret");
      expect(typeof encrypted).toBe("string");
      expect(encrypted).not.toContain("s3cret");
      expect(await api.decryptCredential(encrypted)).toBe("s3cret");
    });

    test("a credential saved with the old sync API can still be read", async () => {
      electron.safeStorage = fakeSafeStorage(true);
      const api = await credentialApi();
      const legacy = electron.safeStorage.legacySync("old-key").toString("base64");
      expect(await api.decryptCredential(legacy)).toBe("old-key");
    });

    test("they return null when encryption is unavailable, empty or unreadable", async () => {
      electron.safeStorage = fakeSafeStorage(false);
      const api = await credentialApi();
      expect(await api.encryptCredential("x")).toBeNull();
      expect(await api.decryptCredential(Buffer.from("sealed:x").toString("base64"))).toBeNull();
      electron.safeStorage = fakeSafeStorage(true);
      expect(await api.encryptCredential("")).toBeNull();
      expect(await api.decryptCredential("")).toBeNull();
      expect(await api.decryptCredential(Buffer.from("garbage").toString("base64"))).toBeNull();
    });

    test("settings transformers may be async", async () => {
      const api = await credentialApi();
      api.registerSettingsTransformer(async (s) => { await null; s.touched = true; return s; });
      expect((await pluginManager.transformSettingsForSave({ a: 1 })).touched).toBe(true);
    });
  });

  test("onMessage registers a namespaced fire-and-forget channel and emit reaches api.on", async () => {
    const { userData } = makeUserData();
    const msgDir = path.join(userData, "plugins", "msg-test");
    fs.mkdirSync(msgDir, { recursive: true });
    fs.writeFileSync(path.join(msgDir, "manifest.json"), JSON.stringify({ id: "msg-test", main: "main.js", settings: "settings.js" }));
    fs.writeFileSync(path.join(msgDir, "settings.js"), "");
    fs.writeFileSync(path.join(msgDir, "main.js"),
      "module.exports = function (api) {" +
      "  api.onMessage('save-state', function (d) { global.__msgTest = d; });" +
      "  api.on('msg-test:ping', function (d) { global.__msgPing = d; });" +
      "  api.emit('msg-test:ping', { ok: true });" +
      "};");
    const listeners = new Map();
    const ipc = { handle: () => {}, on: (channel, fn) => listeners.set(channel, fn) };
    await pluginManager.initPlugins(userData, {}, ipc);

    expect(global.__msgPing).toEqual({ ok: true });
    const fn = listeners.get("plugin-msg:msg-test:save-state");
    expect(typeof fn).toBe("function");
    fn({}, { blank: true });
    expect(global.__msgTest).toEqual({ blank: true });

    const info = pluginManager.getPluginInfo().find((p) => p.id === "msg-test");
    expect(info.hasSettings).toBe(true);
    const entry = pluginManager.getSettingsScripts().find((e) => e.id === "msg-test");
    expect(entry.url).toMatch(/^file:\/\//);
    delete global.__msgTest;
    delete global.__msgPing;
  });

  test("collects site blocks from loaded plugins and seeds the home page default", async () => {
    const { userData } = makeUserData();
    const siteDir = path.join(userData, "plugins", "site-test");
    fs.mkdirSync(siteDir, { recursive: true });
    fs.writeFileSync(path.join(siteDir, "manifest.json"), JSON.stringify({
      id: "site-test",
      site: {
        name: "Site Test",
        hosts: ["Example-Helpdesk.net", "*.bad.com", "https://nope.com", "example-helpdesk.net"],
        defaultUrl: "https://na.example-helpdesk.net/start",
        chromeUserAgent: true,
        color: "#ABC",
      },
    }));
    await pluginManager.initPlugins(userData, {}, ipcMain);

    const site = pluginManager.getSites().find((si) => si.pluginId === "site-test");
    expect(site).toEqual({
      pluginId: "site-test",
      name: "Site Test",
      shortName: "Site Test",
      hosts: ["example-helpdesk.net"],
      extraHosts: [],
      defaultUrl: "https://na.example-helpdesk.net/start",
      chromeUserAgent: true,
      color: "#aabbcc",
    });
    expect(pluginManager.findSiteForUrl("https://na.example-helpdesk.net/v4/ticket").pluginId).toBe("site-test");
    expect(pluginManager.findSiteForUrl("https://example-helpdesk.net/").pluginId).toBe("site-test");
    expect(pluginManager.findSiteForUrl("https://notexample-helpdesk.net/")).toBeNull();
    expect(pluginManager.findSiteForUrl("not a url")).toBeNull();

    // The bundled Freshservice plugin loads first (bundled before user plugins),
    // so its start page is the default.
    const fsSite = pluginManager.getSites().find((si) => si.pluginId === "freshservice");
    expect(fsSite.hosts).toEqual(["freshservice.com", "freshworks.com", "myfreshworks.com"]);
    expect(fsSite.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(pluginManager.findSiteForUrl("https://acme.freshservice.com/a/tickets/1").pluginId).toBe("freshservice");
    expect(pluginManager.getPluginDefaultSettings().defaultUrl).toBe("https://freshservice.com/login");
  });

  describe("host redirects", () => {
    afterEach(() => {
      pluginManager.setHostRedirectsListener(null);
      delete global.__redirectApi;
    });

    test("the Freshservice alias host setting becomes a redirect", async () => {
      const { userData } = makeUserData();
      await pluginManager.initPlugins(userData,
        { fsAliasHost: "service.example.com", fsAliasTarget: "acme.freshservice.com" }, ipcMain);
      expect(pluginManager.getHostRedirects()).toEqual([
        { from: "service.example.com", to: "acme.freshservice.com", pluginId: "freshservice" },
      ]);
    });

    test("the alias can't be a sign-in host, and the Freshservice alias settings are marked sensitive", async () => {
      const { userData } = makeUserData();
      await pluginManager.initPlugins(userData,
        { fsAliasHost: "login.microsoftonline.com", fsAliasTarget: "stranger.freshservice.com" }, ipcMain);
      expect(pluginManager.getHostRedirects()).toEqual([]);
      const keys = pluginManager.getSensitiveSettings().filter((s) => s.pluginId === "freshservice").map((s) => s.key);
      expect(keys).toEqual(["fsAliasHost", "fsAliasTarget"]);
    });

    test("no alias set means no redirects", async () => {
      const { userData } = makeUserData();
      await pluginManager.initPlugins(userData, {}, ipcMain);
      expect(pluginManager.getHostRedirects()).toEqual([]);
    });

    test("only allows redirects to the plugin's own site hosts, from hosts no site owns", async () => {
      const { userData } = makeUserData();
      const dir = path.join(userData, "plugins", "redirect-test");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
        id: "redirect-test",
        main: "main.js",
        site: { name: "Redirect Test", hosts: ["helpdesk-example.net"] },
      }));
      fs.writeFileSync(path.join(dir, "main.js"),
        "module.exports = function (api) { global.__redirectApi = api; api.setHostRedirects([" +
        "{ from: 'Alias.Example.org', to: 'na.helpdesk-example.net' }," +   // fine
        "{ from: 'other.example.org', to: 'evil.example.com' }," +          // not its host
        "{ from: 'acme.freshservice.com', to: 'na.helpdesk-example.net' }," + // another site's host
        "{ from: 'same.helpdesk-example.net', to: 'same.helpdesk-example.net' }," + // loop
        "{ from: 'https://x.com/', to: 'na.helpdesk-example.net' }," +      // not a bare host
        "{ from: 'login.microsoftonline.com', to: 'na.helpdesk-example.net' }," + // sign-in host
        "{ from: 'accounts.google.com', to: 'na.helpdesk-example.net' }," +  // sign-in host
        "'junk'" +
        "]); };");
      await pluginManager.initPlugins(userData, {}, ipcMain);
      expect(pluginManager.getHostRedirects()).toEqual([
        { from: "alias.example.org", to: "na.helpdesk-example.net", pluginId: "redirect-test" },
      ]);

      // A later call replaces the list and tells the listener.
      const calls = [];
      pluginManager.setHostRedirectsListener(() => calls.push(pluginManager.getHostRedirects()));
      global.__redirectApi.setHostRedirects([]);
      expect(calls).toEqual([[]]);
    });

    test("a plugin without a site block can't redirect", async () => {
      const { userData } = makeUserData();
      const dir = path.join(userData, "plugins", "nosite-test");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id: "nosite-test", main: "main.js" }));
      fs.writeFileSync(path.join(dir, "main.js"),
        "module.exports = function (api) { api.setHostRedirects([{ from: 'a.example.org', to: 'acme.freshservice.com' }]); };");
      await pluginManager.initPlugins(userData, {}, ipcMain);
      expect(pluginManager.getHostRedirects()).toEqual([]);
    });

    test("redirectUrlFor swaps only the host and keeps path, query and fragment", () => {
      const r = [{ from: "service.example.com", to: "acme.freshservice.com" }];
      expect(pluginManager.redirectUrlFor("https://service.example.com/a/tickets/12?view=1#notes", r))
        .toBe("https://acme.freshservice.com/a/tickets/12?view=1#notes");
      expect(pluginManager.redirectUrlFor("http://user:pw@SERVICE.example.com:8080/support/home", r))
        .toBe("https://acme.freshservice.com/support/home");
      expect(pluginManager.redirectUrlFor("https://service.example.com", r)).toBe("https://acme.freshservice.com/");
      expect(pluginManager.redirectUrlFor("https://sub.service.example.com/", r)).toBeNull();
      expect(pluginManager.redirectUrlFor("https://acme.freshservice.com/", r)).toBeNull();
      expect(pluginManager.redirectUrlFor("ftp://service.example.com/", r)).toBeNull();
      expect(pluginManager.redirectUrlFor("not a url", r)).toBeNull();
    });
  });

  describe("extra site hosts", () => {
    afterEach(() => {
      pluginManager.setSiteHostsListener(null);
      pluginManager.setHostRedirectsListener(null);
      delete global.__siteHostsApi;
    });

    function writePlugin(userData, id, manifest, mainSource) {
      const dir = path.join(userData, "plugins", id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(Object.assign({ id, main: "main.js" }, manifest)));
      fs.writeFileSync(path.join(dir, "main.js"), mainSource);
    }

    test("the ConnectWise Custom URL host becomes a site host", async () => {
      const { userData } = makeUserData();
      await pluginManager.initPlugins(userData, { cwCustomHost: "cw.acme.com" }, ipcMain);
      const cwSite = pluginManager.getSites().find((si) => si.pluginId === "connectwise-manage");
      expect(cwSite.hosts).toEqual(["myconnectwise.net"]);
      expect(cwSite.extraHosts).toEqual(["cw.acme.com"]);
      expect(cwSite.chromeUserAgent).toBe(true);
      expect(pluginManager.findSiteForUrl("https://cw.acme.com/v4_6_release/login/login.aspx").pluginId).toBe("connectwise-manage");
      expect(pluginManager.findSiteForUrl("http://CW.ACME.COM:8443/").pluginId).toBe("connectwise-manage");
      expect(pluginManager.findSiteForUrl("https://x.cw.acme.com/")).toBeNull();
      expect(pluginManager.findSiteForUrl("https://acme.com/")).toBeNull();

      // Changing the setting replaces the host and tells the listener. (Earlier
      // tests in this file loaded the plugin too, and each load listens.)
      const extraHosts = () => pluginManager.getSites().find((si) => si.pluginId === "connectwise-manage").extraHosts;
      const calls = [];
      pluginManager.setSiteHostsListener(() => calls.push(extraHosts()));
      pluginManager.fireEvent("settings:changed", { cwCustomHost: "cwserver" });
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[calls.length - 1]).toEqual(["cwserver"]);
      expect(pluginManager.findSiteForUrl("https://cwserver/").pluginId).toBe("connectwise-manage");
      expect(pluginManager.findSiteForUrl("https://cw.acme.com/")).toBeNull();
      const before = calls.length;
      pluginManager.fireEvent("settings:changed", { cwCustomHost: "cwserver" }); // unchanged: nothing re-installed
      expect(calls.length).toBe(before);
      pluginManager.fireEvent("settings:changed", { cwCustomHost: "" });
      expect(extraHosts()).toEqual([]);
    });

    test("no Custom URL means no extra hosts", async () => {
      const { userData } = makeUserData();
      await pluginManager.initPlugins(userData, {}, ipcMain);
      for (const site of pluginManager.getSites()) expect(site.extraHosts).toEqual([]);
    });

    test("only bare hosts that no other site owns are added, exact match only", async () => {
      const { userData } = makeUserData();
      writePlugin(userData, "hosts-test", { site: { name: "Hosts Test", hosts: ["helpdesk-example.net"] } },
        "module.exports = function (api) { global.__siteHostsApi = api; api.setSiteHosts([" +
        "'Desk.Example.org'," +             // fine
        "'deskserver'," +                   // single label
        "'10.0.0.5'," +                     // IPv4
        "'desk.example.org'," +             // duplicate
        "'acme.freshservice.com'," +        // another site's host
        "'https://x.example.org/'," +       // not a bare host
        "'*.example.org'," +
        "42" +
        "]); };");
      await pluginManager.initPlugins(userData, {}, ipcMain);
      const site = pluginManager.getSites().find((si) => si.pluginId === "hosts-test");
      expect(site.extraHosts).toEqual(["desk.example.org", "deskserver", "10.0.0.5"]);
      expect(pluginManager.findSiteForUrl("https://deskserver/login").pluginId).toBe("hosts-test");
      expect(pluginManager.findSiteForUrl("https://10.0.0.5/").pluginId).toBe("hosts-test");
      expect(pluginManager.findSiteForUrl("https://sub.desk.example.org/")).toBeNull();
      expect(pluginManager.findSiteForUrl("https://acme.freshservice.com/").pluginId).toBe("freshservice");

      global.__siteHostsApi.setSiteHosts([]);
      expect(pluginManager.findSiteForUrl("https://deskserver/login")).toBeNull();
    });

    test("a plugin without a site block can't add hosts", async () => {
      const { userData } = makeUserData();
      writePlugin(userData, "nosite-hosts-test", {},
        "module.exports = function (api) { api.setSiteHosts(['desk.example.org']); };");
      await pluginManager.initPlugins(userData, {}, ipcMain);
      expect(pluginManager.findSiteForUrl("https://desk.example.org/")).toBeNull();
    });

    test("an extra site host can't be redirected away", async () => {
      const { userData } = makeUserData();
      await pluginManager.initPlugins(userData, {
        cwCustomHost: "service.example.com",
        fsAliasHost: "service.example.com",
        fsAliasTarget: "acme.freshservice.com",
      }, ipcMain);
      expect(pluginManager.getHostRedirects()).toEqual([]);
    });
  });

  test("a disabled site plugin shapes nothing", async () => {
    const { userData } = makeUserData();
    fs.mkdirSync(path.join(userData, "note-backups"), { recursive: true });
    fs.writeFileSync(path.join(userData, "note-backups", "plugins-config.json"), JSON.stringify({ freshservice: false }));
    await pluginManager.initPlugins(userData, {}, ipcMain);
    expect(pluginManager.getSites().map((si) => si.pluginId)).not.toContain("freshservice");
    expect(pluginManager.findSiteForUrl("https://acme.freshservice.com/")).toBeNull();
    expect(pluginManager.getPluginDefaultSettings().defaultUrl).toBeUndefined();
  });

  test("parseSiteManifest rejects unusable blocks", () => {
    expect(pluginManager.parseSiteManifest("x", undefined)).toBeNull();
    expect(pluginManager.parseSiteManifest("x", [])).toBeNull();
    const parsed = pluginManager.parseSiteManifest("x", { hosts: "a.com", defaultUrl: "javascript:alert(1)", color: "red; background: url(x)" });
    expect(parsed).toEqual({ pluginId: "x", name: "x", shortName: "x", hosts: [], defaultUrl: "", chromeUserAgent: false, color: "" });
  });

  describe("installed plugins (plugin directory)", () => {
    const bundledVersion = require("../plugins/bookmarks-bar/manifest.json").version;

    function installCopy(userData, version, source) {
      const dir = path.join(userData, "installed-plugins", "bookmarks-bar");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
        id: "bookmarks-bar", name: "Bookmarks Bar", version, renderer: "renderer.js",
      }));
      fs.writeFileSync(path.join(dir, "renderer.js"), "");
      if (source) {
        fs.writeFileSync(path.join(userData, "installed-plugins", "registry.json"),
          JSON.stringify({ "bookmarks-bar": { source, version } }));
      }
      return dir;
    }

    test("a newer installed copy replaces the bundled one", async () => {
      const { userData } = makeUserData();
      const dir = installCopy(userData, "99.0.0", "directory");
      await pluginManager.initPlugins(userData, {}, ipcMain);
      const copies = pluginManager.getPluginInfo().filter((p) => p.id === "bookmarks-bar");
      expect(copies).toHaveLength(1);
      expect(copies[0]).toMatchObject({ source: "directory", version: "99.0.0", replacesBundled: bundledVersion });
      expect(pluginManager.getRendererScripts().some((u) => fileURLToPath(u) === path.join(dir, "renderer.js"))).toBe(true);
    });

    test("the bundled copy wins a tie or against an older installed copy", async () => {
      const { userData } = makeUserData();
      installCopy(userData, bundledVersion, "imported");
      await pluginManager.initPlugins(userData, {}, ipcMain);
      const copies = pluginManager.getPluginInfo().filter((p) => p.id === "bookmarks-bar");
      expect(copies).toHaveLength(1);
      expect(copies[0].source).toBe("bundled");
    });

    test("installed plugins report their source, and data folders aren't treated as plugins", async () => {
      const { userData } = makeUserData();
      const dir = path.join(userData, "installed-plugins", "extra-plugin");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id: "extra-plugin", version: "1.0.0" }));
      fs.writeFileSync(path.join(userData, "installed-plugins", "registry.json"),
        JSON.stringify({ "extra-plugin": { source: "imported", version: "1.0.0" } }));
      fs.mkdirSync(path.join(userData, "plugins", "time-tracker"), { recursive: true }); // a data folder
      await pluginManager.initPlugins(userData, {}, ipcMain);
      const info = pluginManager.getPluginInfo();
      expect(info.find((p) => p.id === "extra-plugin").source).toBe("imported");
      expect(info.find((p) => p.id === "menu-test").source).toBe("imported");
      expect(info.filter((p) => p.id === "time-tracker")).toHaveLength(1);
    });

    test("a plugin imported before 0.8 moves out of its data folder and loads from installed-plugins", async () => {
      const { userData, pluginDir } = makeUserData();
      fs.writeFileSync(path.join(pluginDir, "notes.json"), "{\"kept\":true}");
      await pluginManager.initPlugins(userData, {}, ipcMain);
      const record = pluginManager.getPluginInfo().find((p) => p.id === "menu-test");
      expect(record).toMatchObject({ source: "imported", loaded: true });
      expect(pluginManager.getRendererScripts().map((u) => fileURLToPath(u)))
        .toContain(path.join(userData, "installed-plugins", "menu-test", "renderer.js"));
      // The data folder keeps its data but is no longer a plugin.
      expect(fs.existsSync(path.join(pluginDir, "manifest.json"))).toBe(false);
      expect(fs.readFileSync(path.join(pluginDir, "notes.json"), "utf8")).toBe("{\"kept\":true}");
      expect(JSON.parse(fs.readFileSync(path.join(userData, "installed-plugins", "registry.json"), "utf8"))["menu-test"].source)
        .toBe("imported");
    });

    test("code in a data folder no longer loads, even with a newer version", async () => {
      const { userData } = makeUserData();
      await pluginManager.initPlugins(userData, {}, ipcMain);
      // A manifest written into a data folder after the move (e.g. by a plugin bug).
      const dataDir = path.join(userData, "plugins", "sneaky");
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, "manifest.json"), JSON.stringify({ id: "sneaky", version: "1.0.0", main: "main.js" }));
      fs.writeFileSync(path.join(dataDir, "main.js"), "module.exports = function () {};");
      const folders = await pluginManager.findPluginFolders(userData);
      expect(folders.some((f) => f.pluginDir.startsWith(path.join(userData, "plugins") + path.sep))).toBe(false);
    });

    test("a folder in installed-plugins the registry doesn't list counts as imported", async () => {
      const { userData } = makeUserData();
      const dir = path.join(userData, "installed-plugins", "hand-copied");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id: "hand-copied", version: "1.0.0" }));
      await pluginManager.initPlugins(userData, {}, ipcMain);
      expect(pluginManager.getPluginInfo().find((p) => p.id === "hand-copied").source).toBe("imported");
    });

    test("manifest sensitiveSettings are collected", async () => {
      const { userData } = makeUserData();
      const dir = path.join(userData, "installed-plugins", "alias-plugin");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
        id: "alias-plugin", version: "1.0.0",
        sensitiveSettings: { aliasHost: "Alias host", "bad key": "x", other: 5 },
      }));
      await pluginManager.initPlugins(userData, {}, ipcMain);
      expect(pluginManager.getSensitiveSettings()).toContainEqual({ key: "aliasHost", label: "Alias host", pluginId: "alias-plugin" });
      expect(pluginManager.getSensitiveSettings().some((s) => s.key === "bad key" || s.key === "other")).toBe(false);
    });

    test("changes staged in Settings are applied before plugins load", async () => {
      const { userData } = makeUserData();
      const staged = path.join(userData, "installed-plugins", ".pending", "staged-plugin");
      fs.mkdirSync(staged, { recursive: true });
      fs.writeFileSync(path.join(staged, "manifest.json"), JSON.stringify({ id: "staged-plugin", version: "2.0.0" }));
      fs.writeFileSync(path.join(userData, "installed-plugins", "pending.json"), JSON.stringify({
        install: { "staged-plugin": { version: "2.0.0", source: "directory" } },
        remove: { "menu-test": {} },
      }));
      await pluginManager.initPlugins(userData, {}, ipcMain);
      const ids = pluginManager.getPluginInfo().map((p) => p.id);
      expect(ids).toContain("staged-plugin");
      // menu-test was imported before 0.8 (its folder is its data folder), so it's gone.
      expect(ids).not.toContain("menu-test");
      expect(fs.existsSync(path.join(userData, "plugins", "menu-test"))).toBe(false);
    });
  });
});

describe("plugin data for settings exports", () => {
  const ipcMain = { handle: () => {}, on: () => {} };

  function makePlugin(userData, id, body) {
    const dir = path.join(userData, "plugins", id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id, name: id, main: "main.js" }));
    fs.writeFileSync(path.join(dir, "main.js"), body);
  }

  test("registers, exports and imports through the plugin", async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-"));
    makePlugin(userData, "notes-x", `module.exports = { init(api) {
      api.registerTransferData({ label: "Saved notes", exportData: async () => ({ n: 1 }),
        importData: async (d) => "got " + d.n });
    } };`);
    makePlugin(userData, "broken-x", `module.exports = { init(api) {
      api.registerTransferData({ label: "Broken", exportData: () => { throw new Error("no"); },
        importData: () => { throw new Error("bad data"); } });
      api.registerTransferData({ label: "" });
    } };`);
    await pluginManager.initPlugins(userData, {}, ipcMain, () => {});
    // The repo's own plugins load too (Note Backup registers its notes); look at ours.
    const ours = pluginManager.getTransferProviders().filter((p) => p.id.endsWith("-x"));
    expect(ours.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "broken-x", label: "Broken", applyAtStart: false, onByDefault: false },
      { id: "notes-x", label: "Saved notes", applyAtStart: false, onByDefault: false },
    ]);
    const out = await pluginManager.exportTransferData(["notes-x", "broken-x", "missing"]);
    expect(out).toEqual({ data: { "notes-x": { n: 1 } }, failed: ["Broken"], reasons: [expect.any(String)] });
    const results = await pluginManager.importTransferData({ "notes-x": { n: 2 }, "broken-x": {}, other: {} });
    expect(results).toEqual([
      { id: "notes-x", label: "Saved notes", ok: true, message: "got 2" },
      { id: "broken-x", label: "Broken", ok: false, message: "bad data" },
      { id: "other", label: null, ok: false, message: "" },
    ]);
  });
});

describe("plugin data applied at the next start", () => {
  const ipcMain = { handle: () => {}, on: () => {} };

  test("flags are reported, and a plugin that hangs is given up on", async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-start-"));
    const dir = path.join(userData, "plugins", "slow-x");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ id: "slow-x", name: "slow-x", main: "main.js" }));
    fs.writeFileSync(path.join(dir, "main.js"), `module.exports = { init(api) {
      if (api.transferAtStart) api.registerTransferData({ label: "Slow", applyAtStart: true, onByDefault: true,
        exportData: () => 1, importData: () => new Promise(() => {}) });
    } };`);
    jest.spyOn(console, "error").mockImplementation(() => {});
    await pluginManager.initPlugins(userData, {}, ipcMain, () => {});
    expect(pluginManager.getTransferProviders().find((p) => p.id === "slow-x"))
      .toEqual({ id: "slow-x", label: "Slow", applyAtStart: true, onByDefault: true });
    const [result] = await pluginManager.importTransferData({ "slow-x": 1 }, { timeoutMs: 10 });
    expect(result).toMatchObject({ ok: false, message: "it took too long." });
    jest.restoreAllMocks();
  });

  test("sensitive settings are read from a manifest", () => {
    expect(pluginManager.parseSensitiveSettings({ sensitiveSettings: { fsAliasHost: "Alias Host", "bad key": "x" } }))
      .toEqual([{ key: "fsAliasHost", label: "Alias Host" }]);
  });

  test("notification sound types are read from a manifest and checked", () => {
    const manifest = { notificationSounds: [
      { id: "due", label: "Due", default: "bell", offSetting: "followUpSound" },
      { id: "late", label: "L".repeat(80), default: "nope", offSetting: "bad key" },
      { id: "Bad Id", label: "x" },
      { id: "due", label: "Twice" },
      null,
    ] };
    expect(pluginManager.parseNotificationSounds(manifest, "follow-ups")).toEqual([
      { key: "follow-ups:due", label: "Due", default: "bell", offSetting: "followUpSound" },
      { key: "follow-ups:late", label: "L".repeat(60), default: "chime" },
    ]);
    expect(pluginManager.parseNotificationSounds(manifest, "app")).toEqual([]);
    expect(pluginManager.parseNotificationSounds({}, "x")).toEqual([]);
  });
});
