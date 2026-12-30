"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PluginPackage = require("../src/plugin-system/plugin-package");
const PluginDirectory = require("../src/plugin-system/plugin-directory");

const INDEX_URL = "https://example.test/releases/download/plugin-directory/index.json";
const BASE = "https://example.test/releases/download/plugin-directory/";
const quiet = { warn: () => {}, error: () => {}, log: () => {} };

function makePackage(manifest, extra = {}) {
  const files = [{ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) }];
  for (const [name, text] of Object.entries(extra)) files.push({ name, data: Buffer.from(text) });
  return PluginPackage.writeZip(files);
}

function entryFor(manifest, pkg, more = {}) {
  return Object.assign({
    id: manifest.id,
    name: manifest.name || manifest.id,
    version: manifest.version,
    category: "Tickets",
    description: "A test plugin",
    url: `${manifest.id}-${manifest.version}.mspplugin`,
    sha256: crypto.createHash("sha256").update(pkg).digest("hex"),
    size: pkg.length,
  }, more);
}

// A fetch stand-in serving index.json and packages from a map of URL -> Buffer.
function fakeFetch(files, calls = []) {
  return async (url, opts) => {
    calls.push({ url, opts });
    const body = files[url];
    if (!body) return { ok: false, status: 404, headers: { get: () => null } };
    return {
      ok: true,
      status: 200,
      headers: { get: (h) => (h.toLowerCase() === "content-length" ? String(body.length) : h.toLowerCase() === "etag" ? '"v1"' : null) },
      text: async () => body.toString("utf8"),
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
    };
  };
}

function setup({ installed = [], entries, packages, getUpdateStage, hasStageOverride }) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-dir-"));
  const files = { [INDEX_URL]: Buffer.from(JSON.stringify({ plugins: entries })) };
  for (const [name, buf] of Object.entries(packages)) files[BASE + name] = buf;
  const calls = [];
  const dir = PluginDirectory.createPluginDirectory({
    userData,
    appVersion: "0.8.0",
    indexUrl: INDEX_URL,
    fetchImpl: fakeFetch(files, calls),
    getInstalled: () => installed,
    getUpdateStage,
    hasStageOverride,
    logger: quiet,
  });
  return { userData, dir, files, calls };
}

describe("compareVersions", () => {
  test("orders by major, minor, patch", () => {
    expect(PluginDirectory.compareVersions("0.8.0", "0.7.9")).toBe(1);
    expect(PluginDirectory.compareVersions("0.8.0", "0.8.0")).toBe(0);
    expect(PluginDirectory.compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(PluginDirectory.compareVersions("", "0.0.1")).toBe(-1);
  });

  test("counts an optional fourth part, with a missing one as 0", () => {
    expect(PluginDirectory.compareVersions("0.8.7.1", "0.8.7")).toBe(1);
    expect(PluginDirectory.compareVersions("0.8.7", "0.8.7.0")).toBe(0);
    expect(PluginDirectory.compareVersions("0.8.7.2", "0.8.7.10")).toBe(-1);
    expect(PluginDirectory.compareVersions("0.8.8", "0.8.7.9")).toBe(1);
    expect(PluginDirectory.compareVersions("0.8.6.1", "0.8.7")).toBe(-1);
  });
});

describe("VERSION_PATTERN", () => {
  test("accepts three or four numeric parts", () => {
    for (const v of ["0.8.7", "0.8.7.1", "1.2.3-beta.1", "0.8.7.1-beta"]) expect(PluginDirectory.VERSION_PATTERN.test(v)).toBe(true);
    for (const v of ["0.8", "0.8.7.1.2", "0.8.7.x", "v0.8.7"]) expect(PluginDirectory.VERSION_PATTERN.test(v)).toBe(false);
  });
});

describe("parseIndex", () => {
  const good = { id: "ok", name: "OK", version: "1.0.0", url: "ok-1.0.0.mspplugin", sha256: "a".repeat(64), size: 10 };

  test("reads a deprecated entry as stable for updates, with its replacement", () => {
    const { plugins } = PluginDirectory.parseIndex({ plugins: [
      Object.assign({}, good, { stage: "deprecated", replacedBy: "new-one" }),
      Object.assign({}, good, { id: "ok2", url: "ok2-1.0.0.mspplugin", replacedBy: "new-one" }),
      Object.assign({}, good, { id: "ok3", url: "ok3-1.0.0.mspplugin", stage: "deprecated", replacedBy: "ok3" }),
    ] }, INDEX_URL, quiet);
    expect(plugins[0]).toMatchObject({ stage: "stable", deprecated: true, replacedBy: "new-one" });
    expect(plugins[1]).toMatchObject({ deprecated: false, replacedBy: "" });
    expect(plugins[2]).toMatchObject({ deprecated: true, replacedBy: "" });
  });

  test("keeps valid entries and resolves package URLs inside the directory", () => {
    const { plugins } = PluginDirectory.parseIndex({ plugins: [good] }, INDEX_URL, quiet);
    expect(plugins).toHaveLength(1);
    expect(plugins[0].url).toBe(BASE + "ok-1.0.0.mspplugin");
    expect(plugins[0].requires).toEqual([]);
  });

  test("drops entries with bad ids, hashes, sizes or URLs that aren't allowed", () => {
    const { plugins } = PluginDirectory.parseIndex({
      plugins: [
        Object.assign({}, good, { id: "Bad Id" }),
        Object.assign({}, good, { id: "nohash", sha256: "xyz" }),
        Object.assign({}, good, { id: "huge", size: PluginPackage.MAX_PACKAGE_BYTES + 1 }),
        Object.assign({}, good, { id: "plain", url: "http://example.com/x.mspplugin" }),
        Object.assign({}, good, { id: "local", url: "file:///etc/x.mspplugin" }),
        Object.assign({}, good, { id: "login", url: "https://user:pw@example.com/x.mspplugin" }),
        Object.assign({}, good, { id: "hash", url: "https://example.com/x.mspplugin#part" }),
        Object.assign({}, good, { id: "badver", version: "one" }),
        good,
        Object.assign({}, good, { name: "Duplicate" }),
      ],
    }, INDEX_URL, quiet);
    expect(plugins.map((p) => p.id)).toEqual(["ok"]);
  });

  test("accepts a package on any https host, with or without a query", () => {
    const { plugins } = PluginDirectory.parseIndex({ plugins: [
      Object.assign({}, good, { url: "https://downloads.example.org/x.mspplugin?build=2" }),
    ] }, INDEX_URL, quiet);
    expect(plugins[0].url).toBe("https://downloads.example.org/x.mspplugin?build=2");
  });

  test("keeps a development file: index to its own folder", () => {
    const { plugins } = PluginDirectory.parseIndex({ plugins: [
      good,
      Object.assign({}, good, { id: "up", url: "../x.mspplugin" }),
      Object.assign({}, good, { id: "web", url: "https://example.com/x.mspplugin" }),
      Object.assign({}, good, { id: "query", url: "x.mspplugin?a=1" }),
    ] }, "file:///tmp/dev/index.json", quiet);
    expect(plugins.map((p) => p.url)).toEqual(["file:///tmp/dev/ok-1.0.0.mspplugin"]);
  });

  test("keeps only good minPluginVersions, at most 10", () => {
    const bad = { ok: "1.0.0", "Bad Id": "1.0.0", other: "one", third: 3, fine: "0.9.2.2" };
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["p" + i, "1.0.0"]));
    const { plugins } = PluginDirectory.parseIndex({ plugins: [
      Object.assign({}, good, { minPluginVersions: bad }),
      Object.assign({}, good, { id: "two", minPluginVersions: ["freshservice"] }),
      Object.assign({}, good, { id: "three", minPluginVersions: many }),
    ] }, INDEX_URL, quiet);
    expect(plugins[0].minPluginVersions).toEqual({ fine: "0.9.2.2" });
    expect(plugins[1].minPluginVersions).toEqual({});
    expect(Object.keys(plugins[2].minPluginVersions)).toHaveLength(10);
  });

  test("keeps four-part versions", () => {
    const { plugins } = PluginDirectory.parseIndex({
      plugins: [Object.assign({}, good, { version: "0.8.7.1", minAppVersion: "0.8.7" })],
    }, INDEX_URL, quiet);
    expect(plugins.map((p) => p.version)).toEqual(["0.8.7.1"]);
  });

  test("throws on an index that isn't the expected shape", () => {
    expect(() => PluginDirectory.parseIndex({ nope: true }, INDEX_URL, quiet)).toThrow(/expected format/);
  });

  test("filters requires to valid ids other than itself", () => {
    const { plugins } = PluginDirectory.parseIndex({
      plugins: [Object.assign({}, good, { requires: ["ai-features", "ok", "Bad", 3] })],
    }, INDEX_URL, quiet);
    expect(plugins[0].requires).toEqual(["ai-features"]);
  });
});

describe("createPluginDirectory", () => {
  const timeMan = { id: "time-tracker", name: "Time Tracker", version: "0.8.1", main: "main.js" };
  const timePkg = makePackage(timeMan, { "main.js": "module.exports = () => {};" });
  const aiMan = { id: "ai-features", name: "AI Features", version: "0.8.0" };
  const aiPkg = makePackage(aiMan);
  const chatMan = { id: "solutions-chat", name: "Solutions Chat", version: "0.8.0" };
  const chatPkg = makePackage(chatMan);

  test("lists the directory with install state and updates", async () => {
    const { dir } = setup({
      installed: [{ id: "time-tracker", version: "0.7.7", source: "bundled" }, { id: "ai-features", version: "0.8.0", source: "directory" }],
      entries: [entryFor(timeMan, timePkg), entryFor(aiMan, aiPkg), entryFor(chatMan, chatPkg, { minAppVersion: "9.0.0" })],
      packages: {},
    });
    const state = await dir.refresh();
    expect(state.error).toBe("");
    const byId = Object.fromEntries(state.plugins.map((p) => [p.id, p]));
    expect(byId["time-tracker"].status).toBe("update");
    expect(byId["time-tracker"].installedSource).toBe("bundled");
    expect(byId["ai-features"].status).toBe("installed");
    expect(byId["solutions-chat"].status).toBe("incompatible");
    expect(state.updates).toEqual([{ id: "time-tracker", name: "Time Tracker", version: "0.8.1", installedVersion: "0.7.7", stage: "stable" }]);
  });

  test("a deprecated plugin updates past the stage setting, keeps its replacement, and isn't offered as moved", async () => {
    const oldMan = { id: "solutions-chat", name: "Solutions Chat", version: "0.8.1" };
    const oldPkg = makePackage(oldMan);
    const { dir } = setup({
      installed: [{ id: "solutions-chat", version: "0.8.0", source: "directory" }],
      entries: [entryFor(oldMan, oldPkg, { stage: "deprecated", replacedBy: "ai-features" }), entryFor(aiMan, aiPkg)],
      packages: {},
    });
    dir.setMoved([{ id: "solutions-chat", name: "Solutions Chat" }, { id: "ai-features", name: "AI Features" }]);
    const state = await dir.refresh();
    const chat = state.plugins.find((p) => p.id === "solutions-chat");
    expect(chat).toMatchObject({ status: "update", deprecated: true, replacedBy: "ai-features", belowUpdateStage: false });
    expect(state.updates.map((u) => u.id)).toEqual(["solutions-chat"]);
    expect(state.moved.map((m) => m.id)).toEqual(["ai-features"]);
  });

  test("keeps the error when the directory can't be reached", async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-dir-"));
    const dir = PluginDirectory.createPluginDirectory({
      userData, appVersion: "0.8.0", indexUrl: INDEX_URL, logger: quiet,
      fetchImpl: async () => { throw new Error("getaddrinfo ENOTFOUND"); },
    });
    const state = await dir.refresh();
    expect(state.error).toMatch(/ENOTFOUND/);
    expect(state.plugins).toEqual([]);
  });

  test("install downloads, checks and stages a plugin with what it requires", async () => {
    const { dir, userData } = setup({
      entries: [entryFor(aiMan, aiPkg), entryFor(chatMan, chatPkg, { requires: ["ai-features"] })],
      packages: { "ai-features-0.8.0.mspplugin": aiPkg, "solutions-chat-0.8.0.mspplugin": chatPkg },
    });
    await dir.refresh();
    const result = await dir.install(["solutions-chat"]);
    expect(result.success).toBe(true);
    expect(result.staged.map((s) => s.id)).toEqual(["ai-features", "solutions-chat"]);
    const pendingDir = path.join(userData, "installed-plugins", ".pending");
    expect(fs.existsSync(path.join(pendingDir, "solutions-chat", "manifest.json"))).toBe(true);
    expect(dir.getState().plugins.find((p) => p.id === "solutions-chat").pendingAction).toBe("install");

    // Nothing is live until applyPending runs at the next start.
    expect(fs.existsSync(path.join(userData, "installed-plugins", "solutions-chat"))).toBe(false);
    const applied = PluginDirectory.applyPending(userData, quiet);
    expect(applied.applied.map((a) => a.id).sort()).toEqual(["ai-features", "solutions-chat"]);
    expect(fs.existsSync(path.join(userData, "installed-plugins", "solutions-chat", "manifest.json"))).toBe(true);
    expect(PluginDirectory.readRegistry(userData)["solutions-chat"]).toMatchObject({ source: "directory", version: "0.8.0" });
    expect(fs.existsSync(pendingDir)).toBe(false);
  });

  test("refuses a download that doesn't match the checksum", async () => {
    const tampered = makePackage(Object.assign({}, timeMan), { "main.js": "require('child_process')" });
    const { dir, userData } = setup({
      entries: [entryFor(timeMan, timePkg)],
      packages: { "time-tracker-0.8.1.mspplugin": tampered },
    });
    await dir.refresh();
    const result = await dir.install(["time-tracker"]);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/checksum/);
    expect(fs.existsSync(path.join(userData, "installed-plugins", ".pending", "time-tracker"))).toBe(false);
  });

  test("refuses a package whose manifest is for another plugin or version", async () => {
    const other = makePackage({ id: "something-else", version: "0.8.1" });
    const { dir } = setup({
      entries: [entryFor(timeMan, other)],
      packages: { "time-tracker-0.8.1.mspplugin": other },
    });
    await dir.refresh();
    expect((await dir.install(["time-tracker"])).error).toMatch(/different plugin/);
  });

  test("updateAll stages only compatible updates", async () => {
    const { dir } = setup({
      installed: [{ id: "time-tracker", version: "0.7.7", source: "directory" }],
      entries: [entryFor(timeMan, timePkg)],
      packages: { "time-tracker-0.8.1.mspplugin": timePkg },
    });
    await dir.refresh();
    const result = await dir.updateAll();
    expect(result.staged.map((s) => s.id)).toEqual(["time-tracker"]);
    expect(dir.getState().updates).toEqual([]);
  });

  test("remove stages a removal, keeps data unless asked, and refuses bundled plugins", async () => {
    const { dir, userData } = setup({
      installed: [
        { id: "time-tracker", version: "0.8.1", source: "directory" },
        { id: "freshservice", version: "0.8.0", source: "bundled" },
      ],
      entries: [],
      packages: {},
    });
    const live = path.join(userData, "installed-plugins", "time-tracker");
    const data = path.join(userData, "plugins", "time-tracker");
    fs.mkdirSync(live, { recursive: true });
    fs.writeFileSync(path.join(live, "manifest.json"), JSON.stringify(timeMan));
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, "timers.json"), "{}");

    expect(dir.remove("freshservice").success).toBe(false);
    expect(dir.remove("time-tracker").success).toBe(true);
    PluginDirectory.applyPending(userData, quiet);
    expect(fs.existsSync(live)).toBe(false);
    expect(fs.existsSync(path.join(data, "timers.json"))).toBe(true);
  });

  test("remove with deleteData also clears the plugin's data folder", async () => {
    const { dir, userData } = setup({
      installed: [{ id: "time-tracker", version: "0.8.1", source: "directory" }],
      entries: [], packages: {},
    });
    const data = path.join(userData, "plugins", "time-tracker");
    fs.mkdirSync(data, { recursive: true });
    dir.remove("time-tracker", { deleteData: true });
    PluginDirectory.applyPending(userData, quiet);
    expect(fs.existsSync(data)).toBe(false);
  });

  test("removing a staged install that isn't live yet just cancels it", async () => {
    const { dir, userData } = setup({
      entries: [entryFor(timeMan, timePkg)],
      packages: { "time-tracker-0.8.1.mspplugin": timePkg },
    });
    await dir.refresh();
    await dir.install(["time-tracker"]);
    expect(dir.remove("time-tracker")).toMatchObject({ success: true, cancelled: true });
    expect(PluginDirectory.readPending(userData)).toEqual({ install: {}, remove: {} });
  });

  test("importPackage stages a .mspplugin file or a folder as imported", async () => {
    const { dir, userData } = setup({ entries: [], packages: {} });
    const yes = async () => true;
    expect(await dir.importPackage({ buffer: timePkg, confirm: yes })).toMatchObject({ id: "time-tracker", version: "0.8.1" });
    PluginDirectory.applyPending(userData, quiet);
    const reg = PluginDirectory.readRegistry(userData)["time-tracker"];
    expect(reg.source).toBe("imported");
    expect(reg.sha256).toBe(crypto.createHash("sha256").update(timePkg).digest("hex"));

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-folder-"));
    fs.writeFileSync(path.join(folder, "manifest.json"), JSON.stringify({ id: "folder-plugin", version: "1.0.0" }));
    expect((await dir.importPackage({ folder, confirm: yes })).id).toBe("folder-plugin");

    const tooNew = makePackage({ id: "future", version: "1.0.0", minAppVersion: "99.0.0" });
    await expect(dir.importPackage({ buffer: tooNew, confirm: yes })).rejects.toThrow(/needs MSP\+\+ 99\.0\.0/);
  });

  test("importPackage asks first, says what it replaces, and stages nothing when declined", async () => {
    const installed = [{ id: "time-tracker", name: "Time Tracker", version: "0.7.0", source: "directory" }];
    const { dir, userData } = setup({ entries: [], packages: {}, installed });
    const asked = [];
    const result = await dir.importPackage({ buffer: timePkg, confirm: async (info) => { asked.push(info); return false; } });
    expect(result).toEqual({ cancelled: true });
    expect(asked[0]).toMatchObject({ id: "time-tracker", version: "0.8.1", replaces: { name: "Time Tracker", version: "0.7.0", source: "directory" } });
    expect(PluginDirectory.readPending(userData).install).toEqual({});
    // No confirm callback means no install.
    expect(await dir.importPackage({ buffer: timePkg })).toEqual({ cancelled: true });
    expect(PluginDirectory.readPending(userData).install).toEqual({});
  });

  test("directory installs record the package hash in the registry", async () => {
    const { dir, userData } = setup({
      entries: [entryFor(aiMan, aiPkg)],
      packages: { "ai-features-0.8.0.mspplugin": aiPkg },
    });
    await dir.refresh();
    expect((await dir.install(["ai-features"])).success).toBe(true);
    PluginDirectory.applyPending(userData, quiet);
    expect(PluginDirectory.readRegistry(userData)["ai-features"].sha256)
      .toBe(crypto.createHash("sha256").update(aiPkg).digest("hex"));
  });

  test("a download longer than the directory says is stopped while reading", async () => {
    const big = Buffer.alloc(4096, 1);
    let pulled = 0;
    const fetchImpl = async (url) => {
      if (url.endsWith("index.json")) {
        const body = Buffer.from(JSON.stringify({ plugins: [{ id: "big", version: "1.0.0", url: "big.mspplugin", sha256: "a".repeat(64), size: 100 }] }));
        return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => body };
      }
      let sent = false;
      return {
        ok: true, status: 200, headers: { get: () => null },
        body: { getReader: () => ({
          read: async () => { if (pulled++ > 10) throw new Error("kept reading"); if (sent) return { done: true }; sent = true; return { done: false, value: big }; },
          cancel: async () => {},
        }) },
      };
    };
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-limit-"));
    const dir = PluginDirectory.createPluginDirectory({
      userData, appVersion: "0.8.3", fetchImpl, logger: quiet,
      indexUrl: "https://example.test/releases/download/plugin-directory/index.json",
    });
    await dir.refresh();
    const result = await dir.install(["big"]);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/didn't match the directory's checksum/);
    expect(pulled).toBe(1);
  });

  test("an index without a length that runs past the limit is refused", async () => {
    const huge = Buffer.alloc(1024 * 1024 + 10, 0x20);
    const fetchImpl = async () => ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => huge });
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-limit-"));
    const dir = PluginDirectory.createPluginDirectory({
      userData, appVersion: "0.8.3", fetchImpl, logger: quiet,
      indexUrl: "https://example.test/releases/download/plugin-directory/index.json",
    });
    expect((await dir.refresh()).error).toMatch(/too large/);
  });

  test("migrateLegacyImports keeps a newer installed copy and the old promise to delete data on removal", () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-legacy-"));
    const legacy = path.join(userData, "plugins", "old-one");
    fs.mkdirSync(legacy, { recursive: true });
    fs.writeFileSync(path.join(legacy, "manifest.json"), JSON.stringify({ id: "old-one", version: "1.0.0" }));
    const installedDir = path.join(userData, "installed-plugins", "old-one");
    fs.mkdirSync(installedDir, { recursive: true });
    fs.writeFileSync(path.join(installedDir, "manifest.json"), JSON.stringify({ id: "old-one", version: "2.0.0" }));
    fs.writeFileSync(path.join(userData, "installed-plugins", "pending.json"), JSON.stringify({ install: {}, remove: { "old-one": {} } }));
    expect(PluginDirectory.migrateLegacyImports(userData, quiet)).toEqual(["old-one"]);
    expect(JSON.parse(fs.readFileSync(path.join(installedDir, "manifest.json"), "utf8")).version).toBe("2.0.0");
    expect(fs.existsSync(path.join(legacy, "manifest.json"))).toBe(false);
    expect(PluginDirectory.readPending(userData).remove["old-one"]).toEqual({ deleteData: true });
    // Nothing left to move the second time.
    expect(PluginDirectory.migrateLegacyImports(userData, quiet)).toEqual([]);
  });

  test("sends If-None-Match on later checks and keeps the index on 304", async () => {
    const original = Buffer.from(JSON.stringify({ plugins: [entryFor(timeMan, timePkg)] }));
    // The first request gets the index, the second a 304.
    const dir2 = PluginDirectory.createPluginDirectory({
      userData: fs.mkdtempSync(path.join(os.tmpdir(), "mspp-dir-")),
      appVersion: "0.8.0", indexUrl: INDEX_URL, logger: quiet,
      fetchImpl: (() => {
        let n = 0;
        return async (url, opts) => {
          n++;
          if (n === 1) return fakeFetch({ [INDEX_URL]: original })(url, opts);
          expect(opts.headers["If-None-Match"]).toBe('"v1"');
          return { ok: false, status: 304, headers: { get: () => null } };
        };
      })(),
    });
    await dir2.refresh();
    const state = await dir2.refresh();
    expect(state.error).toBe("");
    expect(state.plugins).toHaveLength(1);
  });
});

describe("Windows file locks while staging", () => {
  function lockErr(code = "EPERM") {
    return Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
  }

  test("moveDirSync retries a rename that's briefly locked", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-move-"));
    const from = path.join(base, "a.tmp-0000abcd");
    const to = path.join(base, "a");
    fs.mkdirSync(from);
    fs.writeFileSync(path.join(from, "manifest.json"), "{}");
    let fails = 2;
    const sleeps = [];
    const fsImpl = Object.assign({}, fs, {
      renameSync: (a, b) => { if (fails-- > 0) throw lockErr(); return fs.renameSync(a, b); },
    });
    PluginDirectory.moveDirSync(from, to, { delays: [1, 2, 3], sleep: (ms) => sleeps.push(ms), fsImpl });
    expect(sleeps).toEqual([1, 2]);
    expect(fs.existsSync(path.join(to, "manifest.json"))).toBe(true);
    expect(fs.existsSync(from)).toBe(false);
  });

  test("moveDirSync copies instead when the rename stays locked", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-move-"));
    const from = path.join(base, "a.tmp-0000abcd");
    const to = path.join(base, "a");
    fs.mkdirSync(path.join(from, "sub"), { recursive: true });
    fs.writeFileSync(path.join(from, "sub", "x.js"), "1");
    const fsImpl = Object.assign({}, fs, { renameSync: () => { throw lockErr("EBUSY"); } });
    PluginDirectory.moveDirSync(from, to, { delays: [1], sleep: () => {}, fsImpl });
    expect(fs.readFileSync(path.join(to, "sub", "x.js"), "utf8")).toBe("1");
    expect(fs.existsSync(from)).toBe(false);
  });

  test("moveDirSync doesn't retry other errors", () => {
    const fsImpl = Object.assign({}, fs, { renameSync: () => { throw lockErr("ENOENT"); } });
    const sleeps = [];
    expect(() => PluginDirectory.moveDirSync("/nope/a", "/nope/b", { delays: [1], sleep: (ms) => sleeps.push(ms), fsImpl }))
      .toThrow(/ENOENT/);
    expect(sleeps).toEqual([]);
  });

  test("applyPending deletes leftover .tmp folders", () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-dir-"));
    const pendingRoot = path.join(userData, "installed-plugins", ".pending");
    fs.mkdirSync(path.join(pendingRoot, "quick-actions.tmp-fad3c16f"), { recursive: true });
    fs.mkdirSync(path.join(pendingRoot, "keep-me"), { recursive: true });
    PluginDirectory.applyPending(userData, quiet);
    expect(fs.existsSync(path.join(pendingRoot, "quick-actions.tmp-fad3c16f"))).toBe(false);
    expect(fs.existsSync(path.join(pendingRoot, "keep-me"))).toBe(true);
  });

  test("install keeps going after one plugin fails", async () => {
    const aMan = { id: "alpha", name: "Alpha", version: "1.0.0" };
    const bMan = { id: "bravo", name: "Bravo", version: "1.0.0" };
    const cMan = { id: "charlie", name: "Charlie", version: "1.0.0" };
    const aPkg = makePackage(aMan);
    const bPkg = makePackage(bMan);
    const cPkg = makePackage(cMan);
    const { dir, userData } = setup({
      entries: [entryFor(aMan, aPkg), entryFor(bMan, bPkg), entryFor(cMan, cPkg, { requires: ["bravo"] })],
      // Bravo's download is missing, so it fails, and Charlie (which needs it) is skipped.
      packages: { "alpha-1.0.0.mspplugin": aPkg, "charlie-1.0.0.mspplugin": cPkg },
    });
    await dir.refresh();
    const result = await dir.install(["alpha", "bravo", "charlie"]);
    expect(result.success).toBe(false);
    expect(result.staged.map((s) => s.id)).toEqual(["alpha"]);
    expect(result.error).toMatch(/Bravo/);
    expect(result.error).toMatch(/Charlie wasn't installed/);
    expect(fs.existsSync(path.join(userData, "installed-plugins", ".pending", "alpha", "manifest.json"))).toBe(true);
  });
});

describe("release stages and the installed copy", () => {
  const man = { id: "time-tracker", name: "Time Tracker", version: "0.8.2" };
  const pkg = makePackage(man);
  const run = async ({ have, offered, min = "beta", override = false, deprecatedCopy = false, pinned = false }) => {
    const env = setup({
      installed: [{ id: "time-tracker", version: "0.8.1", source: "directory", stage: have, deprecated: deprecatedCopy }],
      entries: [entryFor(man, pkg, { stage: offered })],
      packages: { "time-tracker-0.8.2.mspplugin": pkg },
      getUpdateStage: () => min,
      hasStageOverride: () => override,
    });
    await env.dir.refresh();
    if (pinned) env.dir.setPinned("time-tracker", true);
    const state = env.dir.getState();
    return { env, state, ids: (list) => list.map((p) => p.id) };
  };

  test("an update at the stage already installed is offered", async () => {
    const { state, ids, env } = await run({ have: "alpha", offered: "alpha" });
    expect(ids(state.updates)).toEqual(["time-tracker"]);
    expect(ids(state.heldBack)).toEqual([]);
    expect((await env.dir.updateAll()).staged.map((s) => s.id)).toEqual(["time-tracker"]);
  });

  test("a plugin that moved down a stage is held back and reported", async () => {
    const { state, ids, env } = await run({ have: "beta", offered: "alpha" });
    expect(ids(state.updates)).toEqual([]);
    expect(ids(state.heldBack)).toEqual(["time-tracker"]);
    expect(ids(state.stageDropped)).toEqual(["time-tracker"]);
    expect((await env.dir.updateAll()).staged).toEqual([]);
  });

  test("a choice made for the plugin is strict, and nothing to report", async () => {
    const { state, ids } = await run({ have: "alpha", offered: "alpha", override: true });
    expect(ids(state.updates)).toEqual([]);
    expect(ids(state.heldBack)).toEqual(["time-tracker"]);
    expect(ids(state.stageDropped)).toEqual([]);
  });

  test("a move down is reported even when the copy was already below the update stage", async () => {
    for (const [have, offered, min] of [["beta", "alpha", "stable"], ["rc", "beta", "stable"]]) {
      const { state, ids } = await run({ have, offered, min });
      expect(ids(state.stageDropped)).toEqual(["time-tracker"]);
    }
  });

  test("a move down with a choice made for the plugin isn't reported", async () => {
    const { state, ids } = await run({ have: "beta", offered: "alpha", override: true });
    expect(ids(state.heldBack)).toEqual(["time-tracker"]);
    expect(ids(state.stageDropped)).toEqual([]);
  });

  test("a deprecated copy is judged by the update stage alone", async () => {
    const { state, ids } = await run({ have: "stable", offered: "alpha", deprecatedCopy: true });
    expect(ids(state.heldBack)).toEqual(["time-tracker"]);
    expect(ids(state.stageDropped)).toEqual([]);
  });

  test("a pinned plugin is in neither list", async () => {
    const { state, ids } = await run({ have: "beta", offered: "alpha", pinned: true });
    expect(ids(state.heldBack)).toEqual([]);
    expect(ids(state.stageDropped)).toEqual([]);
  });
});

describe("release stages", () => {
  const man = { id: "time-tracker", name: "Time Tracker", version: "0.8.2" };
  const pkg = makePackage(man);
  const installed = [{ id: "time-tracker", version: "0.8.1", source: "directory", stage: "stable" }];

  test("parseIndex reads a stage; missing or unknown is stable", () => {
    const parsed = PluginDirectory.parseIndex({
      plugins: [
        entryFor(man, pkg, { stage: "beta" }),
        entryFor({ id: "a", version: "1.0.0" }, pkg),
        entryFor({ id: "b", version: "1.0.0" }, pkg, { stage: "nightly" }),
      ],
    }, INDEX_URL, quiet);
    expect(parsed.plugins.map((p) => p.stage)).toEqual(["beta", "stable", "stable"]);
  });

  test("an update below the user's stage is held back, not announced or auto-installed", async () => {
    const { dir } = setup({
      installed,
      entries: [entryFor(man, pkg, { stage: "alpha" })],
      packages: { "time-tracker-0.8.2.mspplugin": pkg },
      getUpdateStage: () => "beta",
    });
    const state = await dir.refresh();
    const entry = state.plugins[0];
    expect(entry.status).toBe("update");
    expect(entry.belowUpdateStage).toBe(true);
    expect(entry.updateStage).toBe("beta");
    expect(state.updates).toEqual([]);
    expect(state.heldBack).toEqual([expect.objectContaining({ id: "time-tracker", stage: "alpha", updateStage: "beta" })]);
    const result = await dir.updateAll();
    expect(result.staged).toEqual([]);
  });

  test("a held-back update can still be installed by hand", async () => {
    const { dir } = setup({
      installed,
      entries: [entryFor(man, pkg, { stage: "alpha" })],
      packages: { "time-tracker-0.8.2.mspplugin": pkg },
      getUpdateStage: () => "stable",
    });
    await dir.refresh();
    const result = await dir.install(["time-tracker"]);
    expect(result.success).toBe(true);
    expect(result.staged.map((s) => s.id)).toEqual(["time-tracker"]);
  });

  test("an update at or above the user's stage goes through as before", async () => {
    for (const [stage, min] of [["beta", "beta"], ["rc", "beta"], ["stable", "stable"], ["pre-alpha", "pre-alpha"]]) {
      const { dir } = setup({
        installed,
        entries: [entryFor(man, pkg, { stage })],
        packages: { "time-tracker-0.8.2.mspplugin": pkg },
        getUpdateStage: () => min,
      });
      const state = await dir.refresh();
      expect(state.updates.map((u) => [u.id, u.stage])).toEqual([["time-tracker", stage]]);
      expect(state.heldBack).toEqual([]);
    }
  });

  test("defaults to beta or better, and asks per plugin", async () => {
    const asked = [];
    const { dir } = setup({
      installed,
      entries: [entryFor(man, pkg, { stage: "alpha" })],
      packages: { "time-tracker-0.8.2.mspplugin": pkg },
    });
    expect((await dir.refresh()).updates).toEqual([]);

    const second = setup({
      installed,
      entries: [entryFor(man, pkg, { stage: "alpha" })],
      packages: { "time-tracker-0.8.2.mspplugin": pkg },
      getUpdateStage: (id) => { asked.push(id); return id === "time-tracker" ? "alpha" : "stable"; },
    });
    expect((await second.dir.refresh()).updates.map((u) => u.id)).toEqual(["time-tracker"]);
    expect(asked).toContain("time-tracker");
  });

  test("a getUpdateStage that throws falls back to the default (beta)", async () => {
    const { dir } = setup({
      installed,
      entries: [entryFor(man, pkg, { stage: "alpha" })],
      packages: { "time-tracker-0.8.2.mspplugin": pkg },
      getUpdateStage: () => { throw new Error("boom"); },
    });
    const state = await dir.refresh();
    expect(state.plugins[0].belowUpdateStage).toBe(true);
  });
});

describe("Stay on this version", () => {
  const manifest = { id: "held", name: "Held", version: "1.1.0" };
  const newPkg = makePackage(manifest);
  const oldPkg = makePackage(Object.assign({}, manifest, { version: "1.0.0" }));
  const make = (installed = [{ id: "held", name: "Held", version: "1.0.0", source: "imported" }]) =>
    setup({ installed, entries: [entryFor(manifest, newPkg)], packages: { "held-1.1.0.mspplugin": newPkg } });
  // Puts an installed copy on disk, as applyPending would have.
  const onDisk = (userData) => {
    const at = path.join(userData, "installed-plugins", "held");
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "manifest.json"), JSON.stringify({ id: "held", version: "1.0.0" }));
  };

  test("a pinned plugin isn't offered or updated, but can be updated by id", async () => {
    const { dir } = make();
    await dir.refresh();
    expect(dir.getState().updates).toHaveLength(1);
    dir.setPinned("held", true);
    const state = dir.getState();
    expect(state.updates).toEqual([]);
    expect(state.pinned).toEqual(["held"]);
    expect(state.plugins[0]).toMatchObject({ status: "update", pinned: true });
    expect((await dir.updateAll()).staged).toEqual([]);
    expect((await dir.install(["held"])).staged.map((s) => s.version)).toEqual(["1.1.0"]);
    expect(dir.getState().pinned).toEqual(["held"]);
  });

  test("pinning drops a downloaded update waiting for restart", async () => {
    const { dir, userData } = make();
    onDisk(userData);
    await dir.refresh();
    await dir.updateAll();
    dir.setPinned("held", true);
    expect(PluginDirectory.readPending(userData).install).toEqual({});
  });

  test("a plugin pinned while its automatic update downloads is left alone", async () => {
    const { userData, files } = make();
    let dir = null;
    const real = fakeFetch(files);
    dir = PluginDirectory.createPluginDirectory({
      userData, appVersion: "0.8.0", indexUrl: INDEX_URL, logger: quiet,
      getInstalled: () => [{ id: "held", version: "1.0.0" }],
      fetchImpl: async (url, opts) => {
        if (url !== INDEX_URL) dir.setPinned("held", true);
        return real(url, opts);
      },
    });
    await dir.refresh();
    expect(await dir.updateAll()).toMatchObject({ success: true, staged: [] });
    expect(PluginDirectory.readPending(userData).install).toEqual({});
  });

  test("importing an older package can pin it, and the pin holds after a restart", async () => {
    const { dir, userData } = make([{ id: "held", name: "Held", version: "1.1.0", source: "directory" }]);
    await dir.refresh();
    let seen = null;
    await dir.importPackage({ buffer: oldPkg, confirm: (info) => { seen = info; return { pin: true }; } });
    expect(seen).toMatchObject({ older: true, pinned: false });
    PluginDirectory.applyPending(userData, quiet);
    expect(PluginDirectory.readPins(userData)).toEqual(["held"]);
  });

  test("importing without the tick unpins, and cancelling changes nothing", async () => {
    const { dir, userData } = make();
    dir.setPinned("held", true);
    expect(await dir.importPackage({ buffer: oldPkg, confirm: () => false })).toEqual({ cancelled: true });
    expect(PluginDirectory.readPins(userData)).toEqual(["held"]);
    await dir.importPackage({ buffer: oldPkg, confirm: () => ({ pin: false }) });
    expect(PluginDirectory.readPins(userData)).toEqual([]);
  });

  test("removing the plugin forgets the pin", () => {
    const { dir, userData } = make();
    onDisk(userData);
    dir.setPinned("held", true);
    dir.remove("held");
    expect(PluginDirectory.readPins(userData)).toEqual(["held"]); // until applied, "Keep" undoes it
    PluginDirectory.applyPending(userData, quiet);
    expect(PluginDirectory.readPins(userData)).toEqual([]);
  });

  test("cancelling a staged import puts the pin back as it was", async () => {
    const { dir, userData } = make();
    dir.setPinned("held", true);
    await dir.importPackage({ buffer: oldPkg, confirm: () => ({ pin: false }) });
    await dir.importPackage({ buffer: oldPkg, confirm: () => ({ pin: false }) });
    dir.cancel("held");
    expect(PluginDirectory.readPins(userData)).toEqual(["held"]);
    dir.setPinned("held", false);
    await dir.importPackage({ buffer: oldPkg, confirm: () => ({ pin: true }) });
    dir.cancel("held");
    expect(PluginDirectory.readPins(userData)).toEqual([]);
  });

  test("a directory install doesn't replace a pinned import waiting for restart", async () => {
    const { dir, userData } = make([]);
    await dir.refresh();
    await dir.importPackage({ buffer: oldPkg, confirm: () => ({ pin: true }) });
    expect(await dir.install(["held"])).toMatchObject({ success: true, staged: [] });
    expect(PluginDirectory.readPending(userData).install.held.version).toBe("1.0.0");
  });
});

describe("packages on another host", () => {
  const manifest = { id: "away", name: "Away", version: "1.0.0" };
  const url = "https://downloads.example.org/away.mspplugin";

  test("installs a matching file and refuses a wrong one", async () => {
    const pkg = makePackage(manifest);
    const env = setup({ entries: [entryFor(manifest, pkg, { url })], packages: {} });
    env.files[url] = makePackage(Object.assign({}, manifest, { name: "Something else" }));
    expect((await env.dir.install(["away"])).error).toMatch(/checksum/);
    env.files[url] = pkg;
    expect((await env.dir.install(["away"])).success).toBe(true);
  });
});

describe("minPluginVersions", () => {
  const fs2 = { id: "freshservice", name: "Freshservice", version: "0.9.2.2" };
  const queue = { id: "work-queue", name: "Work Queue", version: "0.9.2.1" };

  function env({ have, queueHave, fsMore = {}, queueMore = {}, ...rest } = {}) {
    const fsPkg = makePackage(fs2);
    const queuePkg = makePackage(queue);
    const installed = [];
    if (have) installed.push({ id: "freshservice", name: "Freshservice", version: have, source: "directory" });
    if (queueHave) installed.push({ id: "work-queue", name: "Work Queue", version: queueHave, source: "directory" });
    return setup({
      installed,
      entries: [
        entryFor(fs2, fsPkg, fsMore),
        entryFor(queue, queuePkg, Object.assign({ minPluginVersions: { freshservice: "0.9.2.2" } }, queueMore)),
      ],
      packages: { "freshservice-0.9.2.2.mspplugin": fsPkg, "work-queue-0.9.2.1.mspplugin": queuePkg },
      ...rest,
    });
  }
  const ids = (result) => result.staged.map((s) => s.id);

  test("leaves a new enough copy alone", async () => {
    const { dir } = env({ have: "0.9.2.2" });
    expect(ids(await dir.install(["work-queue"]))).toEqual(["work-queue"]);
  });

  test("doesn't install a plugin that isn't there", async () => {
    const { dir } = env();
    expect(ids(await dir.install(["work-queue"]))).toEqual(["work-queue"]);
  });

  test("updates a copy that's too old, first", async () => {
    const { dir } = env({ have: "0.9.2.1" });
    expect(ids(await dir.install(["work-queue"]))).toEqual(["freshservice", "work-queue"]);
  });

  test("counts a newer copy waiting for restart", async () => {
    const { dir } = env({ have: "0.9.2.1" });
    await dir.install(["freshservice"]);
    expect(ids(await dir.install(["work-queue"]))).toEqual(["work-queue"]);
  });

  test("refuses when the other plugin is pinned", async () => {
    const { dir } = env({ have: "0.9.2.1", queueHave: "0.9.2.0" });
    await dir.refresh();
    dir.setPinned("freshservice", true);
    const message = "Work Queue needs Freshservice 0.9.2.2 or later, but it’s set to stay on 0.9.2.1.";
    expect(await dir.install(["work-queue"])).toEqual({ success: false, staged: [], error: message });
    const state = dir.getState();
    expect(state.updates).toEqual([]);
    expect(state.plugins.find((p) => p.id === "work-queue").blockedReason).toBe(message);
    expect(await dir.updateAll()).toMatchObject({ success: true, staged: [] });
  });

  test("doesn't bring a held-back update along automatically, but does by hand", async () => {
    const { dir } = env({ have: "0.9.2.1", queueHave: "0.9.2.0", fsMore: { stage: "alpha" }, hasStageOverride: () => true });
    await dir.refresh();
    const state = dir.getState();
    expect(state.updates).toEqual([]);
    expect(state.plugins.find((p) => p.id === "work-queue").blockedReason).toMatch(/below your update stage/);
    expect((await dir.updateAll()).staged).toEqual([]);
    expect(ids(await dir.install(["work-queue"]))).toEqual(["freshservice", "work-queue"]);
  });

  test("Update All takes both when nothing holds them", async () => {
    const { dir } = env({ have: "0.9.2.1", queueHave: "0.9.2.0" });
    await dir.refresh();
    expect(ids(await dir.updateAll())).toEqual(["freshservice", "work-queue"]);
  });

  test("leaves the plugin out when the other one fails to download", async () => {
    const e = env({ have: "0.9.2.1" });
    delete e.files[BASE + "freshservice-0.9.2.2.mspplugin"];
    const result = await e.dir.install(["work-queue"]);
    expect(result).toMatchObject({ success: false, staged: [] });
    expect(result.error).toMatch(/Work Queue wasn't installed because it needs Freshservice 0\.9\.2\.2/);
    expect(e.dir.getState().pending.install).toEqual([]);
  });

  test("respects a pin set during the download on a plugin brought along", async () => {
    for (const automatic of [false, true]) {
      const e = env({ have: "0.9.2.1", queueHave: "0.9.2.0" });
      await e.dir.refresh();
      const fsUrl = BASE + "freshservice-0.9.2.2.mspplugin";
      const body = e.files[fsUrl];
      Object.defineProperty(e.files, fsUrl, { get: () => { e.dir.setPinned("freshservice", true); return body; } });
      const result = automatic ? await e.dir.updateAll() : await e.dir.install(["work-queue"]);
      expect(result).toMatchObject({ success: false, staged: [] });
      expect(e.dir.getState().pending.install).toEqual([]);
    }
  });

  test("doesn't leave a plugin without one it requires", async () => {
    const top = { id: "top", name: "Top", version: "1.0.0" };
    const mid = { id: "mid", name: "Mid", version: "1.0.0" };
    const base = { id: "base", name: "Base", version: "2.0.0" };
    const packages = {};
    const entries = [
      [top, { requires: ["mid"] }],
      [mid, { minPluginVersions: { base: "2.0.0" } }],
      [base, {}],
    ].map(([m, more]) => {
      packages[`${m.id}-${m.version}.mspplugin`] = makePackage(m);
      return entryFor(m, packages[`${m.id}-${m.version}.mspplugin`], more);
    });
    delete packages["base-2.0.0.mspplugin"];
    const { dir } = setup({ installed: [{ id: "base", version: "1.0.0", source: "directory" }], entries, packages });
    expect(await dir.install(["top"])).toMatchObject({ success: false, staged: [] });
    expect(dir.getState().pending.install).toEqual([]);
  });

  test("handles two plugins naming each other", async () => {
    const { dir } = env({
      have: "0.9.2.1", queueHave: "0.9.2.0",
      fsMore: { minPluginVersions: { "work-queue": "0.9.2.1" } },
    });
    await dir.refresh();
    expect(ids(await dir.updateAll()).sort()).toEqual(["freshservice", "work-queue"]);
  });
});
