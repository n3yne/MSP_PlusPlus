"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { chooseToArchive, archivePackages } = require("../scripts/archive-plugin-packages");
const { planUploads, uploadDirectory } = require("../scripts/upload-plugin-packages");

const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");

// A stand-in for GitHub: releases of named assets holding strings.
function fakeGitHub(releases) {
  let nextId = 1;
  const make = (name, text, extra = {}) =>
    Object.assign({ id: nextId++, name, size: Buffer.byteLength(text), state: "uploaded", digest: "sha256:" + hash(text), text }, extra);
  const state = new Map();
  for (const [tag, files] of Object.entries(releases)) {
    // A file is [name, contents], or just a name for contents that don't matter.
    state.set(tag, { id: nextId++, assets: files.map((f) => (typeof f === "string" ? make(f, f) : make(f[0], f[1]))) });
  }
  const byId = (id) => [...state.values()].find((r) => r.id === id);
  const find = (id) => [...state.values()].flatMap((r) => r.assets).find((a) => a.id === id);
  const calls = [];
  const api = {
    getRelease: (tag) => (state.has(tag) ? { id: state.get(tag).id } : null),
    listAssets: (id) => byId(id).assets.map((a) => Object.assign({}, a)),
    getAsset: (id) => Object.assign({}, find(id)),
    download: (asset) => Buffer.from(find(asset.id).text),
    upload(releaseId, name, data) {
      calls.push(`upload ${name}`);
      const asset = make(name, data.toString());
      byId(releaseId).assets.push(asset);
      return asset;
    },
    uploadFile(tag, file, clobber) {
      const name = path.basename(file);
      calls.push(`${clobber ? "replace" : "add"} ${name}`);
      const release = state.get(tag);
      release.assets = release.assets.filter((a) => a.name !== name).concat(make(name, fs.readFileSync(file, "utf8")));
    },
    deleteAsset(id) {
      calls.push(`delete ${find(id).name}`);
      for (const r of state.values()) r.assets = r.assets.filter((a) => a.id !== id);
    },
    createRelease(tag) {
      calls.push(`create ${tag}`);
      state.set(tag, { id: nextId++, assets: [] });
      return { id: state.get(tag).id };
    },
  };
  return { api, calls, names: (tag) => state.get(tag).assets.map((a) => a.name), state };
}

const pkg = (id, version) => `${id}-${version}.mspplugin`;
const index = (...names) => ({ plugins: names.map((url) => ({ url })) });
const asAssets = (names) => names.map((name) => ({ name }));
// Enough files that aren't packages to reach a given count.
const filler = (n) => Array.from({ length: n }, (_, i) => `note-${i}.txt`);

// Plugin "a" in 8 versions (1.0.0 to 1.0.7) on a release of `total` files.
const eight = Array.from({ length: 8 }, (_, i) => pkg("a", `1.0.${i}`));
const big = (total = 501) => eight.concat(filler(total - eight.length));
const contents = (names) => names.map((n) => [n, "bytes of " + n]);

describe("chooseToArchive", () => {
  test("moves nothing at 500 files, and starts at 501", () => {
    expect(chooseToArchive(asAssets(big(500)), new Set())).toEqual([]);
    expect(chooseToArchive(asAssets(big(501)), new Set()).map((a) => a.name)).toEqual(eight.slice(0, 3));
  });

  test("keeps the indexed files and the newest 5 of each plugin", () => {
    const moved = chooseToArchive(asAssets(big()), new Set([eight[1]]));
    expect(moved.map((a) => a.name)).toEqual([eight[0], eight[2]]);
  });

  test("sorts four-part versions by number, oldest first", () => {
    const versions = ["0.9.2", "0.9.2.10", "0.9.2.2", "0.8.14", "0.9.3", "0.9.10", "0.9.4"];
    const names = versions.map((v) => pkg("note-backup", v)).concat(filler(500));
    expect(chooseToArchive(asAssets(names), new Set()).map((a) => a.name))
      .toEqual([pkg("note-backup", "0.8.14"), pkg("note-backup", "0.9.2")]);
  });

  test("moves at most 100 a run", () => {
    const names = Array.from({ length: 600 }, (_, i) => pkg("a", `1.0.${i}`));
    const moved = chooseToArchive(asAssets(names), new Set());
    expect(moved).toHaveLength(100);
    expect(moved[0].name).toBe(pkg("a", "1.0.0"));
  });
});

describe("archivePackages", () => {
  const quiet = () => {};
  const run = (gh, extra = {}) =>
    archivePackages(Object.assign({ api: gh.api, index: index(eight[7]), previous: index(eight[0]), log: quiet }, extra));

  test("copies to a new archive, checks it, then removes the original", () => {
    const gh = fakeGitHub({ "plugin-directory": contents(big()) });
    expect(run(gh)).toEqual([eight[1], eight[2]]);
    expect(gh.calls).toEqual(["create plugin-archive-1", `upload ${eight[1]}`, `delete ${eight[1]}`, `upload ${eight[2]}`, `delete ${eight[2]}`]);
    expect(gh.names("plugin-archive-1")).toEqual([eight[1], eight[2]]);
    expect(gh.names("plugin-directory")).toContain(eight[0]);
    expect(gh.names("plugin-directory")).not.toContain(eight[1]);
  });

  test("a dry run changes nothing", () => {
    const gh = fakeGitHub({ "plugin-directory": contents(big()) });
    expect(run(gh, { dryRun: true })).toEqual([eight[1], eight[2]]);
    expect(gh.calls).toEqual([]);
  });

  test("starts a second archive when the first holds 900", () => {
    const gh = fakeGitHub({ "plugin-directory": contents(big()), "plugin-archive-1": contents(filler(899)) });
    run(gh);
    expect(gh.names("plugin-archive-1")).toHaveLength(900);
    expect(gh.names("plugin-archive-2")).toEqual([eight[2]]);
  });

  test("keeps an original the archive holds differently, moves the rest, then fails", () => {
    const gh = fakeGitHub({ "plugin-directory": contents(big()), "plugin-archive-1": [[eight[1], "something else"]] });
    expect(() => run(gh)).toThrow(new RegExp(`different contents.*${eight[1]}`));
    expect(gh.calls).toEqual([`upload ${eight[2]}`, `delete ${eight[2]}`]);
    expect(gh.names("plugin-directory")).toContain(eight[1]);
  });

  test("leaves the original, and removes its own bad copy, when an upload doesn't match", () => {
    const gh = fakeGitHub({ "plugin-directory": contents(big()), "plugin-archive-1": [] });
    const upload = gh.api.upload;
    gh.api.upload = (id, name) => upload(id, name, Buffer.from("cut off"));
    expect(() => run(gh)).toThrow(/doesn't match/);
    expect(gh.names("plugin-directory")).toContain(eight[1]);
    expect(gh.names("plugin-archive-1")).toEqual([]);
  });

  test("repeating a half-finished run only removes what's already copied", () => {
    const gh = fakeGitHub({ "plugin-directory": contents(big()), "plugin-archive-1": contents([eight[1]]) });
    run(gh);
    expect(gh.calls).toEqual([`delete ${eight[1]}`, `upload ${eight[2]}`, `delete ${eight[2]}`]);
  });

  test("refuses to move anything without the published index", () => {
    const gh = fakeGitHub({ "plugin-directory": contents(big()) });
    expect(() => run(gh, { index: null })).toThrow(/missing/);
    expect(gh.calls).toEqual([]);
  });
});

describe("uploading", () => {
  const asset = (name, text) => ({ name, state: "uploaded", digest: "sha256:" + hash(text) });
  const file = (name, text) => ({ name, sha256: hash(text) });

  test("skips matching files, adds missing ones, replaces index.json and half-uploaded ones", () => {
    const plan = planUploads(
      [file("same", "1"), file("new", "2"), file("cut", "4"), file("index.json", "5")],
      [asset("same", "1"), Object.assign(asset("cut", "4"), { state: "starter" }), asset("index.json", "old")]);
    expect(plan).toEqual({ add: ["new"], replace: ["cut", "index.json"], skip: ["same"] });
  });

  test("never replaces a package, even one the index no longer lists", () => {
    expect(() => planUploads([file("a", "new")], [asset("a", "old")])).toThrow(/bump the plugin's version/);
  });

  test("uploads only what changed, index.json last", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-up-"));
    const write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
    write("a-1.0.0.mspplugin", "a");
    write("b-1.0.1.mspplugin", "b");
    write("index.json", "{}");
    const gh = fakeGitHub({ "plugin-directory": [["a-1.0.0.mspplugin", "a"], ["index.json", "old"]] });
    // As on old assets, with no digest to compare.
    gh.state.get("plugin-directory").assets[0].digest = null;
    uploadDirectory({ api: gh.api, dir, log: () => {} });
    expect(gh.calls).toEqual(["add b-1.0.1.mspplugin", "replace index.json"]);
  });
});
