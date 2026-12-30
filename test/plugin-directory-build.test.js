"use strict";

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { readPluginManifests, checkManifests, buildDirectory } = require("../scripts/build-plugin-directory");
const PluginDirectory = require("../src/plugin-system/plugin-directory");
const PluginPackage = require("../src/plugin-system/plugin-package");
const pkg = require("../package.json");

const quiet = { warn: () => {}, error: () => {}, log: () => {} };

function makeRoot(plugins) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mspp-build-"));
  for (const [folder, manifest, files = {}] of plugins) {
    const dir = path.join(root, "plugins", folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  }
  return root;
}

describe("plugin manifests in this repo", () => {
  const plugins = readPluginManifests();

  test("have valid distribution and requires fields", () => {
    expect(checkManifests(plugins)).toEqual([]);
  });

  test("directory plugins are left out of the app build, bundled ones are packed", () => {
    const excluded = new Set(pkg.build.files
      .filter((f) => /^!plugins\/[^/]+\/\*\*$/.test(f))
      .map((f) => f.slice("!plugins/".length, -"/**".length)));
    const directory = plugins.filter((p) => p.distribution === "directory").map((p) => p.folder).sort();
    const bundled = plugins.filter((p) => p.distribution !== "directory");
    if (bundled.length === 0) {
      // Nothing bundled: the app build leaves the plugins folder out entirely.
      expect(pkg.build.files.filter((f) => f.replace(/^!/, "").startsWith("plugins/"))).toEqual([]);
    } else {
      expect([...excluded].sort()).toEqual(directory);
      expect(pkg.build.files).toContain("plugins/**/*");
    }
  });

  test("no plugin is bundled with the app; the first-start picker installs them", () => {
    expect(plugins.filter((p) => p.distribution !== "directory").map((p) => p.folder)).toEqual([]);
  });
});

describe("checkManifests", () => {
  test("reports bad distribution values, unknown requirements and missing directory fields", () => {
    const problems = checkManifests([
      { folder: "a", manifest: { id: "a", distribution: "elsewhere" }, distribution: "bundled" },
      { folder: "b", manifest: { id: "b", requires: ["nope", "b"] }, distribution: "bundled" },
      { folder: "c", manifest: { id: "c-other", distribution: "directory", version: "1.0" }, distribution: "directory" },
    ]);
    expect(problems.join("\n")).toMatch(/a: "distribution" must be/);
    expect(problems.join("\n")).toMatch(/b: requires "nope"/);
    expect(problems.join("\n")).toMatch(/b: requires itself/);
    expect(problems.join("\n")).toMatch(/c: folder name must match/);
    expect(problems.join("\n")).toMatch(/c: directory plugins need a version/);
    expect(problems.join("\n")).toMatch(/c: directory plugins need a name and description/);
    expect(problems.join("\n")).toMatch(/c: directory plugins need a category/);
  });
});

describe("checkManifests change notes and minimum plugin versions", () => {
  const dirPlugin = (id, extra = {}) => ({
    folder: id,
    manifest: Object.assign({ id, name: id, description: "d", category: "Tickets", distribution: "directory", version: "0.9.2" }, extra),
    distribution: "directory",
  });
  const problemsFor = (extra) => checkManifests([dirPlugin("p", extra), dirPlugin("q")]).join("\n");

  test("accepts a version that's in the repo", () => {
    expect(problemsFor({ minPluginVersions: { q: "0.9.2" }, changelog: "x".repeat(500) })).toBe("");
  });

  test("refuses bad ones", () => {
    expect(problemsFor({ changelog: "x".repeat(501) })).toMatch(/at most 500/);
    expect(problemsFor({ changelog: ["x"] })).toMatch(/must be text/);
    expect(problemsFor({ minPluginVersions: ["q"] })).toMatch(/must be an object/);
    expect(problemsFor({ minPluginVersions: { p: "0.9.2" } })).toMatch(/names itself/);
    expect(problemsFor({ minPluginVersions: { nope: "0.9.2" } })).toMatch(/isn't a directory plugin/);
    expect(problemsFor({ minPluginVersions: { q: "0.9" } })).toMatch(/needs a version like/);
    expect(problemsFor({ minPluginVersions: { q: "0.9.3" } })).toMatch(/needs q 0\.9\.3, but plugins\/q is at 0\.9\.2/);
    const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => ["q" + i, "0.9.2"]));
    expect(problemsFor({ minPluginVersions: many })).toMatch(/at most 10/);
  });
});

describe("checkManifests versions", () => {
  const dirPlugin = (version, extra = {}) => ({
    folder: "p",
    manifest: Object.assign({ id: "p", name: "P", description: "d", category: "Tickets", distribution: "directory", version }, extra),
    distribution: "directory",
  });

  test("accepts three-part versions and four-part ones that need app 0.8.7+", () => {
    expect(checkManifests([dirPlugin("0.8.7")])).toEqual([]);
    expect(checkManifests([dirPlugin("0.8.7.1", { minAppVersion: "0.8.7" })])).toEqual([]);
    expect(checkManifests([dirPlugin("0.8.8.2", { minAppVersion: "0.8.8" })])).toEqual([]);
  });

  test("refuses a four-part version that older apps could see", () => {
    expect(checkManifests([dirPlugin("0.8.7.1")]).join("\n")).toMatch(/four-part version \(0\.8\.7\.1\) needs "minAppVersion": "0\.8\.7"/);
    expect(checkManifests([dirPlugin("0.8.6.1", { minAppVersion: "0.8.6" })]).join("\n")).toMatch(/four-part/);
  });

  test("refuses five parts, suffixes and a malformed minAppVersion", () => {
    expect(checkManifests([dirPlugin("0.8.7.1.1", { minAppVersion: "0.8.7" })]).join("\n")).toMatch(/need a version like 1\.2\.3/);
    expect(checkManifests([dirPlugin("0.8.7-beta")]).join("\n")).toMatch(/need a version like 1\.2\.3/);
    expect(checkManifests([dirPlugin("0.8.7", { minAppVersion: "0.8.7.1" })]).join("\n")).toMatch(/minAppVersion must be an app version/);
  });
});

describe("checkManifests stage", () => {
  const plugin = (stage) => ({
    folder: "p",
    manifest: { id: "p", name: "P", description: "d", category: "Tickets", distribution: "directory", version: "1.0.0", stage },
    distribution: "directory",
  });

  test("accepts the five stages and no stage", () => {
    for (const stage of [undefined, "pre-alpha", "alpha", "beta", "rc", "stable"]) {
      expect(checkManifests([plugin(stage)])).toEqual([]);
    }
  });

  test("refuses anything else, including other spellings", () => {
    for (const stage of ["Beta", "RC", "nightly", "", 3]) {
      expect(checkManifests([plugin(stage)]).join("\n")).toMatch(/"stage" must be one of pre-alpha, alpha, beta, rc, stable, deprecated/);
    }
  });
});

describe("checkManifests deprecated", () => {
  const plugin = (id, extra) => ({
    folder: id,
    manifest: Object.assign({ id, name: id, description: "d", category: "Tickets", distribution: "directory", version: "1.0.0" }, extra),
    distribution: "directory",
  });

  test("accepts a deprecated plugin, with or without a replacement in the repo", () => {
    expect(checkManifests([plugin("old", { stage: "deprecated" })])).toEqual([]);
    expect(checkManifests([plugin("old", { stage: "deprecated", replacedBy: "new" }), plugin("new")])).toEqual([]);
  });

  test("refuses replacedBy without deprecated, on itself, or naming an unknown plugin", () => {
    expect(checkManifests([plugin("old", { stage: "beta", replacedBy: "new" }), plugin("new")]).join("\n")).toMatch(/needs "stage": "deprecated"/);
    expect(checkManifests([plugin("old", { stage: "deprecated", replacedBy: "old" })]).join("\n")).toMatch(/another plugin's id/);
    expect(checkManifests([plugin("old", { stage: "deprecated", replacedBy: "Bad Id" })]).join("\n")).toMatch(/another plugin's id/);
    expect(checkManifests([plugin("old", { stage: "deprecated", replacedBy: "gone" })]).join("\n")).toMatch(/isn't a plugin in this repo/);
  });
});

describe("buildDirectory deprecated", () => {
  const root = makeRoot([
    ["old-thing", { id: "old-thing", name: "Old", version: "1.0.1", description: "d", category: "Tickets", distribution: "directory", stage: "deprecated", replacedBy: "new-thing" }],
    ["new-thing", { id: "new-thing", name: "New", version: "1.0.0", description: "d", category: "Tickets", distribution: "directory" }],
  ]);

  test("writes deprecated and replacedBy to the index, and the app reads them", () => {
    const index = buildDirectory({ root, outDir: path.join(root, "out") });
    const old = index.plugins.find((p) => p.id === "old-thing");
    expect(old).toMatchObject({ stage: "deprecated", replacedBy: "new-thing" });
    expect("replacedBy" in index.plugins.find((p) => p.id === "new-thing")).toBe(false);
  });
});

describe("buildDirectory stage", () => {
  const root = makeRoot([
    ["beta-thing", { id: "beta-thing", name: "Beta", version: "1.0.0", description: "d", category: "Tickets", distribution: "directory", stage: "beta" }],
    ["stable-thing", { id: "stable-thing", name: "Stable", version: "1.0.0", description: "d", category: "Tickets", distribution: "directory", stage: "stable" }],
  ]);

  test("writes the stage to the index only when it isn't stable", () => {
    const index = buildDirectory({ root, outDir: path.join(root, "out") });
    const byId = Object.fromEntries(index.plugins.map((p) => [p.id, p]));
    expect(byId["beta-thing"].stage).toBe("beta");
    expect("stage" in byId["stable-thing"]).toBe(false);
  });
});

describe("buildDirectory", () => {
  const root = makeRoot([
    ["core-thing", { id: "core-thing", name: "Core", version: "1.0.0", description: "Stays bundled", category: "Tickets" }],
    ["extra-thing", {
      id: "extra-thing", name: "Extra", version: "2.1.0", description: "From the directory", category: "tickets",
      distribution: "directory", requires: ["core-thing"], minAppVersion: "0.8.0", renderer: "renderer.js",
    }, { "renderer.js": "console.log('hi');" }],
  ]);

  test("packages only directory plugins, with an index the app accepts", () => {
    const outDir = path.join(root, "out");
    const index = buildDirectory({ root, outDir });
    expect(index.plugins.map((p) => p.id)).toEqual(["extra-thing"]);
    const entry = index.plugins[0];
    expect(entry).toMatchObject({ category: "Tickets", version: "2.1.0", requires: ["core-thing"], minAppVersion: "0.8.0", url: "extra-thing-2.1.0.mspplugin" });

    const buf = fs.readFileSync(path.join(outDir, entry.url));
    expect(buf.length).toBe(entry.size);
    expect(crypto.createHash("sha256").update(buf).digest("hex")).toBe(entry.sha256);
    expect(PluginPackage.readPackage(buf).manifest.id).toBe("extra-thing");

    const written = JSON.parse(fs.readFileSync(path.join(outDir, "index.json"), "utf8"));
    const parsed = PluginDirectory.parseIndex(written, PluginDirectory.DEFAULT_INDEX_URL, quiet);
    expect(parsed.plugins.map((p) => p.id)).toEqual(["extra-thing"]);
  });

  test("gives the same bytes when nothing changed", () => {
    const a = buildDirectory({ root, outDir: path.join(root, "out-a") }).plugins[0].sha256;
    const b = buildDirectory({ root, outDir: path.join(root, "out-b") }).plugins[0].sha256;
    expect(a).toBe(b);
  });

  test("refuses to build when a manifest has problems", () => {
    const bad = makeRoot([["x", { id: "x", distribution: "directory" }]]);
    expect(() => buildDirectory({ root: bad, outDir: path.join(bad, "out") })).toThrow(/problems/);
  });
});

describe("checkAgainstPublished", () => {
  const { checkAgainstPublished, parseArgs } = require("../scripts/build-plugin-directory");
  const entry = (id, version, sha) => ({ id, version, sha256: sha.repeat(64), changelog: `Changes in ${version}.` });

  test("passes when nothing published yet, or versions are new or unchanged", () => {
    const built = { plugins: [entry("a", "1.0.1", "b"), entry("c", "1.0.0", "c"), entry("d", "1.0.0", "d")] };
    expect(checkAgainstPublished(null, built)).toEqual([]);
    const published = { plugins: [entry("a", "1.0.0", "a"), entry("c", "1.0.0", "c")] };
    expect(checkAgainstPublished(published, built)).toEqual([]);
  });

  test("fails when a published version's package changed", () => {
    const published = { plugins: [entry("a", "1.0.0", "a")] };
    const problems = checkAgainstPublished(published, { plugins: [entry("a", "1.0.0", "b")] });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/a 1\.0\.0 changed/);
  });

  test("fails when a version is lower than the published one", () => {
    const published = { plugins: [entry("a", "0.8.7", "a")] };
    const problems = checkAgainstPublished(published, { plugins: [entry("a", "0.8.6.1", "b")] });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/a 0\.8\.6\.1 is lower than the published 0\.8\.7/);
    expect(checkAgainstPublished(published, { plugins: [entry("a", "0.8.7.1", "b")] })).toEqual([]);
  });

  test("wants a new changelog for a new plugin or version, and leaves unchanged ones alone", () => {
    const published = { plugins: [Object.assign(entry("a", "1.0.0", "a"), { changelog: "Old." }), entry("c", "1.0.0", "c")] };
    const built = (a) => ({ plugins: [a, Object.assign(entry("c", "1.0.0", "c"), { changelog: undefined })] });
    for (const changelog of [undefined, "  ", "Old."]) {
      const problems = checkAgainstPublished(published, built(Object.assign(entry("a", "1.0.1", "b"), { changelog })));
      expect(problems).toEqual([expect.stringMatching(/a 1\.0\.1 needs a new "changelog"/)]);
    }
    expect(checkAgainstPublished(published, built(entry("a", "1.0.1", "b")))).toEqual([]);
    const added = { plugins: [Object.assign(entry("new", "1.0.0", "n"), { changelog: undefined })] };
    expect(checkAgainstPublished(published, added)).toHaveLength(1);
    expect(checkAgainstPublished(null, added)).toEqual([]);
  });

  test("parseArgs reads the out folder and --published", () => {
    expect(parseArgs(["out", "--published", "idx.json"])).toEqual({ outDir: "out", published: "idx.json", liveApp: null });
    expect(parseArgs(["--published", "idx.json"]).published).toBe("idx.json");
  });

  test("parseArgs reads --live-app and refuses anything but a version", () => {
    expect(parseArgs(["--live-app", "0.9.2"]).liveApp).toBe("0.9.2");
    expect(() => parseArgs(["--live-app", ""])).toThrow(/--live-app/);
    expect(() => parseArgs(["--live-app", "v0.9.2"])).toThrow(/--live-app/);
    expect(() => parseArgs(["--live-app"])).toThrow(/--live-app/);
  });
});

describe("holdForLiveApp", () => {
  const { holdForLiveApp, checkAgainstPublished } = require("../scripts/build-plugin-directory");
  const entry = (id, version, extra = {}) =>
    Object.assign({ id, version, requires: [], url: `${id}-${version}.mspplugin`, sha256: "a".repeat(64), changelog: `Changes in ${version}.` }, extra);

  test("keeps the published entry of a plugin that needs a newer app", () => {
    const old = entry("a", "0.9.2.0", { minAppVersion: "0.8.7" });
    const built = { schema: 1, plugins: [
      entry("a", "0.9.3", { minAppVersion: "0.9.3", sha256: "b".repeat(64) }),
      entry("b", "0.9.2.1", { minAppVersion: "0.9.2" }),
      entry("c", "1.0.0"),
    ] };
    const published = { schema: 1, plugins: [old] };
    const result = holdForLiveApp(built, published, "0.9.2");
    expect(result.index).toEqual({ schema: 1, plugins: [old, built.plugins[1], built.plugins[2]] });
    expect(result.skipped).toEqual(["a-0.9.3.mspplugin"]);
    expect(result.warnings).toEqual(["a 0.9.3 held back (needs MSP++ 0.9.3, and the released app is 0.9.2): keeping the published 0.9.2.0"]);
    expect(checkAgainstPublished(published, result.index)).toEqual([]);
  });

  test("leaves out a new plugin that needs a newer app, and whatever requires it", () => {
    const built = { schema: 1, plugins: [
      entry("c", "1.0.0", { requires: ["b"] }),
      entry("b", "1.0.0", { requires: ["a"] }),
      entry("a", "1.0.0", { minAppVersion: "1.0.0" }),
      entry("d", "1.0.0"),
    ] };
    const result = holdForLiveApp(built, null, "0.9.2");
    expect(result.index.plugins.map((p) => p.id)).toEqual(["d"]);
    expect(result.skipped.sort()).toEqual(["a-1.0.0.mspplugin", "b-1.0.0.mspplugin", "c-1.0.0.mspplugin"]);
    expect(result.warnings).toHaveLength(3);
  });

  test("doesn't hold a plugin whose requirement already has a published version", () => {
    const built = { schema: 1, plugins: [
      entry("a", "0.9.3", { minAppVersion: "0.9.3" }),
      entry("b", "1.0.0", { requires: ["a"] }),
    ] };
    const result = holdForLiveApp(built, { plugins: [entry("a", "0.9.2")] }, "0.9.2");
    expect(result.index.plugins.map((p) => `${p.id} ${p.version}`)).toEqual(["a 0.9.2", "b 1.0.0"]);
  });

  test("holds a plugin that needs a newer version of a held one", () => {
    const built = { schema: 1, plugins: [
      entry("a", "0.9.3", { minAppVersion: "0.9.3" }),
      entry("b", "1.0.0", { minPluginVersions: { a: "0.9.3" } }),
      entry("c", "1.0.0", { minPluginVersions: { a: "0.9.2" } }),
      entry("d", "1.0.0", { requires: ["b"] }),
    ] };
    const result = holdForLiveApp(built, { plugins: [entry("a", "0.9.2")] }, "0.9.2");
    expect(result.index.plugins.map((p) => `${p.id} ${p.version}`)).toEqual(["a 0.9.2", "c 1.0.0"]);
    expect(result.warnings[1]).toMatch(/b 1\.0\.0 held back \(needs a 0\.9\.3, which isn't published yet\)/);
  });

  test("changes nothing once the app is released", () => {
    const built = { schema: 1, plugins: [entry("a", "0.9.3", { minAppVersion: "0.9.3" })] };
    expect(holdForLiveApp(built, null, "0.9.3")).toEqual({ index: built, skipped: [], warnings: [] });
  });

  test("the command drops the held package and writes the kept entry", () => {
    const root = makeRoot([
      ["new-thing", { id: "new-thing", name: "New", description: "d", category: "Tools", distribution: "directory", version: "99.0.0", minAppVersion: "99.0.0" }],
    ]);
    // The script reads the repo it sits in, so copy it next to the test plugins.
    for (const file of ["scripts/build-plugin-directory.js", "src/plugin-system", "src/shared"]) {
      fs.cpSync(path.join(__dirname, "..", file), path.join(root, file), { recursive: true });
    }
    const out = path.join(root, "out");
    const log = execFileSync(process.execPath, [path.join(root, "scripts", "build-plugin-directory.js"), out, "--live-app", "0.9.2"], { encoding: "utf8" });
    expect(log).toMatch(/::warning::new-thing 99\.0\.0 held back/);
    expect(fs.readdirSync(out)).toEqual(["index.json"]);
    expect(JSON.parse(fs.readFileSync(path.join(out, "index.json"), "utf8")).plugins).toEqual([]);
  });
});

describe("prepareLiveApp", () => {
  const { prepareLiveApp } = require("../scripts/prepare-live-app");

  function liveCheckout(version) {
    const dir = makeRoot([["removed-since", { id: "removed-since" }]]);
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));
    return dir;
  }

  test("replaces the released app's plugins with the ones it can run", () => {
    const root = makeRoot([
      ["old-enough", { id: "old-enough", minAppVersion: "0.9.2" }, { "main.js": "" }],
      ["too-new", { id: "too-new", minAppVersion: "0.9.3" }],
    ]);
    const live = liveCheckout("0.9.2");
    expect(prepareLiveApp(live, "0.9.2", root)).toEqual({ copied: ["old-enough"], held: ["too-new"] });
    expect(fs.readdirSync(path.join(live, "plugins"))).toEqual(["old-enough"]);
    expect(fs.existsSync(path.join(live, "plugins", "old-enough", "main.js"))).toBe(true);
  });

  test("refuses a checkout of another version, or this checkout", () => {
    const root = makeRoot([["a", { id: "a" }]]);
    expect(() => prepareLiveApp(liveCheckout("0.9.1"), "0.9.2", root)).toThrow(/is version 0\.9\.1/);
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.9.2" }));
    expect(() => prepareLiveApp(root, "0.9.2", root)).toThrow(/this checkout/);
    expect(fs.existsSync(path.join(root, "plugins", "a"))).toBe(true);
  });
});

describe("plugins.yml", () => {
  const yml = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "plugins.yml"), "utf8").replace(/\r\n/g, "\n");
  const publish = yml.slice(yml.indexOf("\n  publish:"));

  test("publishes only from main, behind the plugin-directory environment", () => {
    const condition = publish.match(/\n {4}if: (.*)\n/)[1];
    expect(condition).toBe("github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')");
    expect(publish).toMatch(/\n {4}environment: plugin-directory\n/);
  });

  test("publishes only after the plugins loaded in the released app", () => {
    expect(publish).toMatch(/\n {4}needs: \[build, live-app\]\n/);
    expect(yml).toMatch(/releases\/latest" --jq \.tag_name/);
    expect(yml).toMatch(/--live-app "\$LIVE_VERSION"/);
    expect(yml).toMatch(/xvfb-run -a node scripts\/smoke-test\.js/);
  });

  test("uploads through the script and archives in a job of its own", () => {
    expect(publish).toMatch(/upload-plugin-packages\.js dist-plugins\n/);
    expect(publish).not.toMatch(/--clobber/);
    expect(publish).toMatch(/\n {2}archive:\n(?:.*\n){1,2} {4}needs: publish\n/);
  });

  test("checks the build against the published index", () => {
    expect(yml).toMatch(/build-plugin-directory\.js dist-plugins --published published-index\.json/);
  });
});
