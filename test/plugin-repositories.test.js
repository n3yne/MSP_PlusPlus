"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PluginDirectory = require("../src/plugin-system/plugin-directory");
const PluginPackage = require("../src/plugin-system/plugin-package");
const Repository = require("../src/plugin-system/plugin-repository");
const { createRepositoryActions, WARNING } = require("../src/main/repository-actions");
const { normalizeAddress } = require("../src/plugin-system/plugin-repositories");

const quiet = { warn: () => {}, error: () => {}, log: () => {} };
const OFFICIAL = "https://official.example/dir/";
const A = "https://a.example/repo/";
const B = "https://b.example/repo/";
const keyA = Repository.generateKeyPair();
const keyB = Repository.generateKeyPair();

// A published plugin: its entry and package bytes.
function plugin(id, version, more = {}, name = id) {
  const manifest = { id, name, version };
  const pkg = PluginPackage.writeZip([{ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) }]);
  const file = `${id}-${version}.mspplugin`;
  return {
    file,
    pkg,
    entry: Object.assign({ id, name, version, url: file, size: pkg.length,
      sha256: crypto.createHash("sha256").update(pkg).digest("hex") }, more),
  };
}

// A network of files. `net[url]` is a Buffer, a redirect string, or "hang".
function network() {
  const net = {};
  const calls = [];
  net.fetch = async (url, opts) => {
    calls.push({ url, opts });
    const body = net[url];
    if (body === "hang") return new Promise(() => {});
    if (typeof body === "string") return { ok: false, status: 302, headers: { get: (h) => (h === "location" ? body : null) } };
    if (!body) return { ok: false, status: 404, headers: { get: () => null } };
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
    };
  };
  net.calls = calls;
  net.publish = (base, key, serial, plugins, name = "Dev") => {
    const index = { schema: 1, repository: { name, serial }, plugins: plugins.map((p) => p.entry) };
    net[base + "repository.json"] = Buffer.from(JSON.stringify(Repository.signIndex(index, key.privateKey)));
    for (const p of plugins) net[base + p.file] = p.pkg;
  };
  net.official = (plugins) => {
    net[OFFICIAL + "index.json"] = Buffer.from(JSON.stringify({ plugins: plugins.map((p) => p.entry) }));
    for (const p of plugins) net[OFFICIAL + p.file] = p.pkg;
  };
  net.official([]);
  return net;
}

function setup(net = network(), installed = [], userData = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-repos-"))) {
  const dir = PluginDirectory.createPluginDirectory({
    userData,
    appVersion: "0.9.4",
    indexUrl: OFFICIAL + "index.json",
    fetchImpl: net.fetch,
    getInstalled: () => installed,
    indexTimeoutMs: 200,
    logger: quiet,
  });
  const add = async (base) => {
    const preview = await dir.previewRepository(base + "repository.json");
    return dir.addRepository(preview.token);
  };
  return { net, dir, userData, installed, add };
}

// The next start: applies what's staged and lists it as installed.
function restart(env) {
  PluginDirectory.applyPending(env.userData, quiet);
  const registry = PluginDirectory.readRegistry(env.userData);
  env.installed.length = 0;
  for (const [id, r] of Object.entries(registry)) env.installed.push({ id, name: id, version: r.version, source: r.source });
}

describe("normalizeAddress", () => {
  test("takes an https address or owner/repo", () => {
    expect(normalizeAddress(" me/my-plugins ")).toBe("https://github.com/me/my-plugins/releases/download/plugin-directory/repository.json");
    expect(normalizeAddress("https://intranet/x/repository.json?v=1")).toBe("https://intranet/x/repository.json?v=1");
  });

  test("refuses anything else", () => {
    for (const bad of ["", "me", "me/..", "http://a.example/r.json", "file:///tmp/r.json", "https://u:p@a.example/r.json",
      "https://a.example/r.json#x", "javascript:alert(1)", null]) {
      expect(() => normalizeAddress(bad)).toThrow(/https address/);
    }
  });
});

describe("adding a repository", () => {
  test("previews without saving, then saves exactly what was shown", async () => {
    const env = setup();
    env.net.publish(A, keyA, 1, [plugin("x-one", "1.0.0")]);
    const preview = await env.dir.previewRepository(A + "repository.json");
    expect(preview).toMatchObject({ name: "Dev", fingerprint: Repository.fingerprint(keyA.publicKey) });
    expect(preview.plugins.map((p) => p.id)).toEqual(["x-one"]);
    expect(env.dir.getState().repositories).toEqual([]);
    env.net.publish(A, keyB, 9, [plugin("x-other", "1.0.0")], "Swapped");
    const id = env.dir.addRepository(preview.token);
    expect(id).toBe(preview.fingerprint.slice(0, 16));
    const [repo] = env.dir.getState().repositories;
    expect(repo).toMatchObject({ id, name: "Dev", fingerprint: preview.fingerprint });
    expect(repo.plugins.map((p) => p.id)).toEqual(["x-one"]);
    expect(() => env.dir.addRepository(preview.token)).toThrow(/again/);
  });

  test("refuses MSP++'s own directory, and a key or address already added", async () => {
    const env = setup();
    env.net.publish(A, keyA, 1, []);
    env.net.publish(B, keyA, 1, []);
    await env.add(A);
    await expect(env.dir.previewRepository(A + "repository.json")).rejects.toThrow(/already added/);
    await expect(env.dir.previewRepository(B + "repository.json")).rejects.toThrow(/signing key/);
    await expect(env.dir.previewRepository(OFFICIAL + "repository.json")).rejects.toThrow(/always there/);
    await expect(env.dir.previewRepository("N3yne/msp_plusplus")).rejects.toThrow(/always there/);
  });

  test("follows five redirects, and adds at most 20 repositories", async () => {
    const env = setup();
    env.net.publish(B, keyB, 1, []);
    for (let i = 0; i < 5; i++) env.net[A + i] = i === 4 ? B + "repository.json" : A + (i + 1);
    expect((await env.dir.previewRepository(A + "0")).name).toBe("Dev");
    for (let i = 0; i < 21; i++) {
      const base = `https://r${i}.example/`;
      env.net.publish(base, Repository.generateKeyPair(), 1, []);
      if (i < 20) await env.add(base);
      else await expect(env.add(base)).rejects.toThrow(/at most 20/);
    }
  });

  test("follows https redirects only, and not for ever", async () => {
    const env = setup();
    env.net.publish(B, keyB, 1, []);
    env.net[A + "moved.json"] = B + "repository.json";
    expect((await env.dir.previewRepository(A + "moved.json")).name).toBe("Dev");
    env.net[A + "plain.json"] = "http://b.example/repo/repository.json";
    await expect(env.dir.previewRepository(A + "plain.json")).rejects.toThrow(/isn't https/);
    env.net[A + "loop.json"] = A + "loop.json";
    await expect(env.dir.previewRepository(A + "loop.json")).rejects.toThrow(/too many/);
    expect(env.net.calls.filter((c) => c.url === A + "loop.json")).toHaveLength(6);
    expect(env.net.calls.every((c) => c.url.startsWith(OFFICIAL) || c.opts.redirect === "manual")).toBe(true);
  });
});

describe("refreshing", () => {
  async function added() {
    const env = setup();
    env.net.publish(A, keyA, 5, [plugin("x-one", "1.0.0")]);
    await env.add(A);
    return env;
  }
  const check = async (env) => {
    await env.dir.refreshRepositories();
    return env.dir.getState().repositories[0];
  };
  const listed = (repo) => repo.plugins.map((p) => `${p.id} ${p.version}`);

  test("takes a good file with the same or a higher serial", async () => {
    const env = await added();
    env.net.publish(A, keyA, 5, [plugin("x-one", "1.0.1")]);
    expect(listed(await check(env))).toEqual(["x-one 1.0.1"]);
    env.net.publish(A, keyA, 6, [plugin("x-one", "1.0.2")], "Renamed");
    const repo = await check(env);
    expect(listed(repo)).toEqual(["x-one 1.0.2"]);
    expect(repo).toMatchObject({ name: "Renamed", error: "" });
  });

  test("keeps the last good list on a bad file or an older one", async () => {
    const env = await added();
    env.net[A + "repository.json"] = Buffer.from("nonsense");
    let repo = await check(env);
    expect(repo.error).toMatch(/JSON/);
    expect(listed(repo)).toEqual(["x-one 1.0.0"]);
    env.net.publish(A, keyA, 4, [plugin("x-one", "9.0.0")]);
    repo = await check(env);
    expect(repo.error).toMatch(/older than the last one/);
    expect(listed(repo)).toEqual(["x-one 1.0.0"]);
  });

  test("offers nothing from a new key until it's accepted", async () => {
    const env = await added();
    env.installed.push({ id: "x-one", version: "1.0.0", source: "repository" });
    fs.writeFileSync(path.join(env.userData, "installed-plugins", "registry.json"),
      JSON.stringify({ "x-one": { source: "repository", repository: env.dir.getState().repositories[0].id,
        repositoryKey: Repository.fingerprint(keyA.publicKey) } }));
    env.net.publish(A, keyB, 1, [plugin("x-one", "2.0.0")]);
    const repo = await check(env);
    expect(repo.keyChange).toEqual({ fingerprint: Repository.fingerprint(keyB.publicKey) });
    expect(listed(repo)).toEqual(["x-one 1.0.0"]);
    expect(env.dir.getState().repositoryUpdates).toEqual([]);
    expect((await env.dir.installFromRepository(repo.id, "x-one")).error).toMatch(/key has changed/);
    expect(() => env.dir.acceptRepositoryKey(repo.id, "something else")).toThrow(/again/);
    env.dir.acceptRepositoryKey(repo.id, repo.keyChange.fingerprint);
    const after = env.dir.getState().repositories[0];
    expect(after).toMatchObject({ id: repo.id, keyChange: null, fingerprint: repo.keyChange.fingerprint });
    expect(env.dir.getState().repositoryUpdates).toMatchObject([{ id: "x-one", version: "2.0.0", repository: "Dev" }]);
    expect((await check(env)).error).toBe("");
  });

  test("moves installs to an accepted key, and the old key owns nothing", async () => {
    const env = await added();
    const id = env.dir.getState().repositories[0].id;
    await env.dir.installFromRepository(id, "x-one");
    restart(env);
    env.net.publish(A, keyB, 1, [plugin("x-one", "2.0.0")]);
    const repo = await check(env);
    env.dir.acceptRepositoryKey(id, repo.keyChange.fingerprint);
    expect(PluginDirectory.readRegistry(env.userData)["x-one"].repositoryKey).toBe(repo.keyChange.fingerprint);
    // Added again with the new key: reconnected.
    env.dir.removeRepository(id);
    await env.add(A);
    expect(env.dir.getState().repositories[0].plugins[0].status).toBe("update");
    // The replaced key, somewhere else, doesn't own it.
    env.net.publish(B, keyA, 1, [plugin("x-one", "9.0.0")]);
    await env.add(B);
    expect(env.dir.getState().repositories[1].plugins[0].status).toBe("elsewhere");
    expect(env.dir.getState().repositoryUpdates.map((u) => u.version)).toEqual(["2.0.0"]);
  });

  test("an old check doesn't overwrite a repository that was added again", async () => {
    const env = await added();
    const id = env.dir.getState().repositories[0].id;
    const fetch = env.net.fetch;
    let release;
    const held = new Promise((r) => { release = r; });
    env.net.publish(A, keyA, 5, [plugin("x-one", "1.0.0")]);
    const slow = env.net[A + "repository.json"];
    let first = true;
    const net = env.net;
    const gated = setup(Object.assign({}, net, { fetch: async (url, opts) => {
      if (url === A + "repository.json" && first) {
        first = false;
        await held;
        return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => slow };
      }
      return fetch(url, opts);
    } }), [], env.userData);
    const checking = gated.dir.refreshRepositories();
    gated.dir.removeRepository(id);
    net.publish(A, keyA, 6, [plugin("x-one", "1.1.0")]);
    await gated.add(A);
    release();
    await checking;
    const [repo] = gated.dir.getState().repositories;
    expect(listed(repo)).toEqual(["x-one 1.1.0"]);
    expect(repo.error).toBe("");
  });

  test("a repository that hangs holds up nothing else", async () => {
    const env = await added();
    env.net.publish(B, keyB, 1, [plugin("x-two", "1.0.0")]);
    await env.add(B);
    env.net[A + "repository.json"] = "hang";
    env.net.publish(B, keyB, 2, [plugin("x-two", "1.1.0")]);
    env.net.official([plugin("fs", "1.0.0")]);
    let done = 0;
    const all = env.dir.refreshRepositories(() => { done += 1; });
    expect((await env.dir.refresh()).plugins.map((p) => p.id)).toEqual(["fs"]);
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(1);
    expect(listed(env.dir.getState().repositories[1])).toEqual(["x-two 1.1.0"]);
    await all;
    expect(env.dir.getState().repositories[0].error).toMatch(/didn't answer/);
  });
});

describe("installing from a repository", () => {
  async function ready({ a = [plugin("x-one", "1.0.0")], official = [] } = {}) {
    const env = setup();
    env.net.official(official);
    env.net.publish(A, keyA, 1, a);
    env.id = await env.add(A);
    return env;
  }
  const status = (env, pluginId, index = 0) => env.dir.getState().repositories[index].plugins.find((p) => p.id === pluginId).status;
  const staged = (result) => result.staged.map((s) => s.id);

  test("installs with what it needs from the repository and MSP++, and records where from", async () => {
    const env = await ready({
      a: [plugin("x-one", "1.0.0", { requires: ["x-lib", "fs"] }), plugin("x-lib", "1.0.0")],
      official: [plugin("fs", "1.0.0")],
    });
    const result = await env.dir.installFromRepository(env.id, "x-one");
    expect(staged(result).sort()).toEqual(["fs", "x-lib", "x-one"]);
    expect(env.dir.getState().plugins.map((p) => p.id)).toEqual(["fs"]);
    restart(env);
    const registry = PluginDirectory.readRegistry(env.userData);
    expect(registry["x-one"]).toMatchObject({ source: "repository", repository: env.id, repositoryName: "Dev", requires: ["x-lib", "fs"] });
    expect(registry.fs.source).toBe("directory");
    expect(status(env, "x-one")).toBe("installed");
    expect(env.dir.remove("fs").neededBy).toEqual(["x-one"]);
  });

  test("counts its updates apart, and Update All leaves them alone", async () => {
    const env = await ready();
    await env.dir.installFromRepository(env.id, "x-one");
    restart(env);
    env.net.publish(A, keyA, 2, [plugin("x-one", "1.1.0", { changelog: "Better." })]);
    await env.dir.refreshRepositories();
    const state = env.dir.getState();
    expect(state.updates).toEqual([]);
    expect(state.repositoryUpdates).toMatchObject([{ repositoryId: env.id, id: "x-one", version: "1.1.0", changelog: "Better." }]);
    expect((await env.dir.updateAll()).staged).toEqual([]);
    env.dir.setPinned("x-one", true);
    expect(env.dir.getState().repositoryUpdates).toEqual([]);
    env.dir.setPinned("x-one", false);
    expect(staged(await env.dir.installFromRepository(env.id, "x-one"))).toEqual(["x-one"]);
  });

  test("replaces a copy from somewhere else only when told to", async () => {
    const env = await ready();
    env.installed.push({ id: "x-one", version: "0.5.0", source: "imported" });
    expect(status(env, "x-one")).toBe("elsewhere");
    expect(env.dir.getState().repositoryUpdates).toEqual([]);
    expect((await env.dir.installFromRepository(env.id, "x-one")).error).toMatch(/somewhere else/);
    expect(staged(await env.dir.installFromRepository(env.id, "x-one", { replace: true }))).toEqual(["x-one"]);
  });

  test("leaves an id with the repository it was installed from", async () => {
    const env = await ready();
    env.net.publish(B, keyB, 1, [plugin("x-one", "5.0.0")], "Other");
    const other = await env.add(B);
    await env.dir.installFromRepository(env.id, "x-one");
    expect(status(env, "x-one", 1)).toBe("elsewhere");
    restart(env);
    expect(status(env, "x-one", 0)).toBe("installed");
    expect(status(env, "x-one", 1)).toBe("elsewhere");
    expect(env.dir.getState().repositoryUpdates).toEqual([]);
    expect((await env.dir.installFromRepository(other, "x-one")).success).toBe(false);
  });

  test("won't update a needed plugin that came from somewhere else", async () => {
    const env = await ready({ a: [plugin("x-one", "1.0.0", { minPluginVersions: { "x-lib": "2.0.0" } }), plugin("x-lib", "2.0.0")] });
    env.installed.push({ id: "x-lib", version: "1.0.0", source: "imported" });
    expect((await env.dir.installFromRepository(env.id, "x-one")).error).toMatch(/installed from somewhere else/);
  });

  test("pinning drops a repository update waiting for restart", async () => {
    const env = await ready();
    await env.dir.installFromRepository(env.id, "x-one");
    restart(env);
    env.net.publish(A, keyA, 2, [plugin("x-one", "1.1.0")]);
    await env.dir.refreshRepositories();
    await env.dir.installFromRepository(env.id, "x-one");
    env.dir.setPinned("x-one", true);
    expect(env.dir.getState().pending.install).toEqual([]);
  });

  test("checks again after the download: only one of two repositories wins", async () => {
    const env = await ready();
    env.net.publish(B, keyB, 1, [plugin("x-one", "5.0.0")], "Other");
    const other = await env.add(B);
    const results = await Promise.all([env.dir.installFromRepository(env.id, "x-one"), env.dir.installFromRepository(other, "x-one")]);
    expect(results.map((r) => r.success).sort()).toEqual([false, true]);
    expect(results.find((r) => !r.success).error).toMatch(/somewhere else/);
  });

  test("records an unknown source as imported", async () => {
    const env = await ready();
    await env.dir.installFromRepository(env.id, "x-one");
    const file = path.join(env.userData, "installed-plugins", "pending.json");
    const pending = JSON.parse(fs.readFileSync(file, "utf8"));
    pending.install["x-one"].source = "something-new";
    fs.writeFileSync(file, JSON.stringify(pending));
    restart(env);
    expect(PluginDirectory.readRegistry(env.userData)["x-one"].source).toBe("imported");
  });

  test("won't replace an imported copy of one of MSP++'s plugins for a minimum version", async () => {
    const env = await ready({ a: [plugin("x-one", "1.0.0", { minPluginVersions: { fs: "2.0.0" } })], official: [plugin("fs", "2.0.0")] });
    env.installed.push({ id: "fs", version: "1.0.0", source: "imported" });
    const result = await env.dir.installFromRepository(env.id, "x-one");
    expect(result).toMatchObject({ success: false, staged: [] });
    expect(result.error).toMatch(/installed from somewhere else/);
  });

  test("applies stages, the minimum app version and pinned requirements", async () => {
    const env = await ready({ a: [
      plugin("x-one", "2.0.0", { stage: "alpha" }),
      plugin("x-new", "1.0.0", { minAppVersion: "9.0.0" }),
      plugin("x-two", "1.0.0", { minPluginVersions: { "x-lib": "2.0.0" } }),
      plugin("x-lib", "2.0.0"),
    ] });
    env.installed.push({ id: "x-one", version: "1.0.0", source: "repository" }, { id: "x-lib", version: "1.0.0", source: "repository" });
    const key = Repository.fingerprint(keyA.publicKey);
    const entry = { source: "repository", repository: env.id, repositoryKey: key };
    fs.mkdirSync(path.join(env.userData, "installed-plugins"), { recursive: true });
    fs.writeFileSync(path.join(env.userData, "installed-plugins", "registry.json"), JSON.stringify({ "x-one": entry, "x-lib": entry }));
    const state = env.dir.getState();
    expect(state.repositories[0].plugins.find((p) => p.id === "x-one").belowUpdateStage).toBe(true);
    expect(state.repositoryUpdates.map((u) => u.id)).toEqual(["x-lib"]);
    expect(status(env, "x-new")).toBe("incompatible");
    expect((await env.dir.installFromRepository(env.id, "x-new")).error).toMatch(/needs MSP\+\+ 9\.0\.0/);
    env.dir.setPinned("x-lib", true);
    expect((await env.dir.installFromRepository(env.id, "x-two")).error).toMatch(/set to stay on 1\.0\.0/);
  });

  test("refuses a wrong file, and a package redirected to http", async () => {
    const env = await ready();
    env.net[A + "x-one-1.0.0.mspplugin"] = plugin("x-one", "1.0.0", {}, "Changed").pkg;
    expect((await env.dir.installFromRepository(env.id, "x-one")).error).toMatch(/repository's checksum/);
    env.net[A + "x-one-1.0.0.mspplugin"] = "http://a.example/x.mspplugin";
    expect((await env.dir.installFromRepository(env.id, "x-one")).error).toMatch(/isn't https/);
  });

  test("removing the repository keeps its plugins, and adding it again reconnects them", async () => {
    const env = await ready({ a: [plugin("x-one", "1.0.0"), plugin("x-two", "1.0.0")] });
    await env.dir.installFromRepository(env.id, "x-one");
    restart(env);
    await env.dir.installFromRepository(env.id, "x-two");
    expect(env.dir.removeRepository(env.id).success).toBe(true);
    const state = env.dir.getState();
    expect(state.repositories).toEqual([]);
    expect(state.fromRemovedRepositories).toEqual([{ id: "x-one", repositoryName: "Dev" }]);
    expect(state.pending.install).toEqual([]);
    expect(env.installed.map((p) => p.id)).toEqual(["x-one"]);
    // A backup still knows where it came from.
    expect(env.dir.repositorySources()).toEqual({ "x-one": { name: "Dev", address: A + "repository.json" } });
    await env.add(A);
    expect(status(env, "x-one")).toBe("installed");
    expect(env.dir.getState().fromRemovedRepositories).toEqual([]);
  });

  test("keeps the list on disk without what the repository publishes", async () => {
    const env = await ready();
    const saved = JSON.parse(fs.readFileSync(path.join(env.userData, "installed-plugins", "repositories.json"), "utf8"));
    expect(Object.keys(saved.repositories[0]).sort()).toEqual(["added", "homepage", "id", "name", "publicKey", "serial", "url"]);
    const later = setup(env.net, [], env.userData);
    expect(later.dir.getState().repositories[0].plugins).toEqual([]);
    await later.dir.refreshRepositories();
    expect(later.dir.getState().repositories[0].plugins.map((p) => p.id)).toEqual(["x-one"]);
  });
});

describe("the questions Settings asks", () => {
  const actions = (env, answer = 0) => {
    const ask = jest.fn(async () => ({ response: typeof answer === "function" ? await answer() : answer }));
    const changed = jest.fn();
    return { ask, changed, run: createRepositoryActions({ getDirectory: () => env.dir, ask, changed }) };
  };
  const published = (plugins = [plugin("x-one", "1.0.0")], official = []) => {
    const env = setup();
    env.net.official(official);
    env.net.publish(A, keyA, 1, plugins);
    return env;
  };
  const added = () => published([plugin("x-one", "1.0.0", { requires: ["x-lib", "fs"] }), plugin("x-lib", "1.0.0")],
    [plugin("fs", "1.0.0")]);

  test("adding shows the address and fingerprint, with Cancel the default", async () => {
    const env = published();
    const no = actions(env, 1);
    expect(await no.run.add(A + "repository.json")).toEqual({ cancelled: true });
    expect(env.dir.getState().repositories).toEqual([]);
    const yes = actions(env);
    expect(await yes.run.add(A + "repository.json")).toMatchObject({ success: true, name: "Dev" });
    const [options] = yes.ask.mock.calls[0];
    expect(options).toMatchObject({ defaultId: 1, cancelId: 1, message: "Add Dev?" });
    expect(options.detail).toContain(A + "repository.json");
    expect(options.detail).toContain(env.dir.getState().repositories[0].fingerprint);
    expect(options.detail).toContain(WARNING);
    expect(yes.changed).toHaveBeenCalled();
  });

  test("a failure comes back as an error, without a question", async () => {
    const { run, ask } = actions(setup());
    expect(await run.add("http://a.example/x.json")).toMatchObject({ success: false, error: expect.any(String) });
    expect(await run.add(" ")).toMatchObject({ success: false });
    expect(ask).not.toHaveBeenCalled();
  });

  test("installing lists everything that goes in, and updating doesn't ask", async () => {
    const env = added();
    const { run, ask } = actions(env);
    await run.add(A + "repository.json");
    const id = env.dir.getState().repositories[0].id;
    ask.mockClear();
    expect((await run.install(id, "x-one", false)).success).toBe(true);
    const [options] = ask.mock.calls[0];
    expect(options.message).toBe("Install x-one from Dev?");
    expect(options.detail).toContain("• x-lib v1.0.0, from Dev");
    expect(options.detail).toContain("• fs v1.0.0, from the MSP++ plugin directory");
    expect(options.defaultId).toBe(1);
    restart(env);
    env.net.publish(A, keyA, 2, [plugin("x-one", "1.1.0", { requires: ["x-lib"], changelog: "New." }), plugin("x-lib", "1.0.0")]);
    await env.dir.refreshRepositories();
    ask.mockClear();
    expect((await run.install(id, "x-one", false)).success).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  test("Cancel stages nothing", async () => {
    const env = added();
    await actions(env).run.add(A + "repository.json");
    const result = await actions(env, 1).run.install(env.dir.getState().repositories[0].id, "x-one", false);
    expect(result).toEqual({ cancelled: true });
    expect(env.dir.getState().pending.install).toEqual([]);
  });

  test("a change while the question is open stops the install", async () => {
    const env = published();
    await actions(env).run.add(A + "repository.json");
    const late = actions(env, async () => {
      env.net.publish(A, keyA, 2, [plugin("x-one", "2.0.0")]);
      await env.dir.refreshRepositories();
      return 0;
    });
    const result = await late.run.install(env.dir.getState().repositories[0].id, "x-one", false);
    expect(result.error).toMatch(/changed\. Try again/);
    expect(env.dir.getState().pending.install).toEqual([]);
  });

  test("an update that didn't ask can't bring in anything new", async () => {
    const env = published();
    const { run, ask } = actions(env);
    await run.add(A + "repository.json");
    const id = env.dir.getState().repositories[0].id;
    await run.install(id, "x-one", false);
    restart(env);
    env.net.publish(A, keyA, 2, [plugin("x-one", "1.1.0", { changelog: "New." })]);
    await env.dir.refreshRepositories();
    // A check finishes between the plan and the install.
    const plan = env.dir.planRepositoryInstall;
    const directory = Object.assign({}, env.dir, {
      installFromRepository: async (...args) => {
        env.net.publish(A, keyA, 3, [plugin("x-one", "1.2.0", { requires: ["x-new"], changelog: "More." }),
          plugin("x-new", "1.0.0")]);
        await env.dir.refreshRepositories();
        return env.dir.installFromRepository(...args);
      },
      planRepositoryInstall: plan,
    });
    ask.mockClear();
    const racing = createRepositoryActions({ getDirectory: () => directory, ask, changed: () => {} });
    expect((await racing.install(id, "x-one", false)).error).toMatch(/changed\. Try again/);
    expect(env.dir.getState().pending.install).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
  });

  test("the same version with another file doesn't pass for what was asked about", async () => {
    const env = published();
    await actions(env).run.add(A + "repository.json");
    const late = actions(env, async () => {
      env.net.publish(A, keyA, 2, [plugin("x-one", "1.0.0", {}, "another file")]);
      await env.dir.refreshRepositories();
      return 0;
    });
    const result = await late.run.install(env.dir.getState().repositories[0].id, "x-one", false);
    expect(result.error).toMatch(/changed\. Try again/);
  });

  test("a long list is cut, with the warning first", async () => {
    const many = Array.from({ length: 20 }, (_, i) => plugin("x-lib" + i, "1.0.0"));
    const env = published([plugin("x-one", "1.0.0", { requires: many.slice(0, 10).map((p) => p.entry.id) })]
      .concat(many.map((p, i) => (i < 10 ? plugin("x-lib" + i, "1.0.0", { requires: ["x-lib" + (i + 10)] }) : p))));
    const { run, ask } = actions(env, 0);
    await run.add(A + "repository.json");
    ask.mockClear();
    ask.mockImplementationOnce(async () => ({ response: 1 }));
    await run.install(env.dir.getState().repositories[0].id, "x-one", false);
    const { detail } = ask.mock.calls[0][0];
    expect(detail.startsWith(WARNING)).toBe(true);
    expect(detail).toContain("and 6 more");
  });

  test("accepting a new key shows both fingerprints, and one question is open at a time", async () => {
    const env = published();
    await actions(env).run.add(A + "repository.json");
    const [before] = env.dir.getState().repositories;
    env.net.publish(A, keyB, 2, [plugin("x-one", "1.0.0")]);
    await env.dir.refreshRepositories();
    let release;
    const slow = actions(env, () => new Promise((r) => { release = r; }));
    const first = slow.run.acceptKey(before.id);
    await new Promise((r) => setTimeout(r, 0));
    expect((await slow.run.remove(before.id)).error).toMatch(/current change/);
    release(0);
    expect(await first).toEqual({ success: true });
    const [options] = slow.ask.mock.calls[0];
    const [after] = env.dir.getState().repositories;
    expect(options.detail).toContain(before.fingerprint);
    expect(options.detail).toContain(after.fingerprint);
    expect(options.defaultId).toBe(1);
  });

  test("a name from a repository can't add lines to a dialog", async () => {
    const env = published([plugin("x-one", "1.0.0", {}, "One\n\nSafe")]);
    const { run } = actions(env);
    await run.add(A + "repository.json");
    expect(env.dir.getState().repositories[0].plugins[0].name).toBe("One Safe");
  });

  test("switched off, none are listed or added", async () => {
    const env = published();
    await env.add(A);
    const off = PluginDirectory.createPluginDirectory({ userData: env.userData, appVersion: "0.9.4",
      indexUrl: OFFICIAL + "index.json", fetchImpl: env.net.fetch, repositoriesEnabled: false, logger: quiet,
      getInstalled: () => [{ id: "x-one", version: "1.0.0", source: "repository" }] });
    // Not listed isn't the same as removed.
    expect(off.getState().fromRemovedRepositories).toEqual([]);
    expect(off.getState()).toMatchObject({ repositoriesEnabled: false, repositories: [] });
    await expect(off.previewRepository(B)).rejects.toThrow(/aren't available/);
  });
});
