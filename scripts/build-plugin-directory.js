"use strict";

// Builds the plugin directory: one .mspplugin package per plugin whose manifest
// says "distribution": "directory", plus index.json listing them with their
// SHA-256 and size. .github/workflows/plugins.yml runs this and uploads the
// result to the "plugin-directory" release, where the app reads it
// (plugin-directory.js).
//
//   node scripts/build-plugin-directory.js [outDir] [--published index.json] [--live-app 0.9.2]
//
// With --published (the index.json now on the release), the build fails when a
// plugin keeps a version number that's already published but its package has
// changed: users who have that version would never get the change, and one
// version would mean two different sets of files. Bump the plugin's version.
// It also fails when a plugin's version is lower than the published one (say
// 0.8.6.1 after 0.8.7 went out): the app would never offer it as an update.
//
// With --live-app (the version of the app release users have now), a plugin
// whose minAppVersion is newer than that is held back: no package is built and
// its published index entry is kept as it is, so people can still install the
// version that works for them. A new plugin with nothing published is left out,
// as is one that requires a plugin that was left out. The publish workflow runs
// again after the app is released (plugins.yml).
//
// Versions are major.minor.patch, or major.minor.patch.fix for a plugin-only
// fix between app releases (0.8.7.1 belongs to app 0.8.7). Apps before 0.8.7
// can't read four parts, so a four-part version needs minAppVersion 0.8.7+.
//
// Packages are byte-for-byte the same for the same files, so rebuilding an
// unchanged plugin gives the same SHA-256.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PluginPackage = require("../src/plugin-system/plugin-package");
const PluginCategories = require("../src/shared/plugin-categories");
const PluginStages = require("../src/shared/plugin-stages");
const { THIRD_PARTY_PREFIX, THIRD_PARTY_ID } = require("../src/plugin-system/plugin-repository");
const { compareVersions } = require("../src/plugin-system/plugin-directory");

const ROOT = path.join(__dirname, "..");
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const PLUGIN_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
const APP_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
// First app version that understands four-part plugin versions.
const FOUR_PART_MIN_APP = "0.8.7";
const MAX_CHANGELOG = 500;
const MAX_MIN_PLUGIN_VERSIONS = 10;

// Every plugin folder's manifest, with its distribution ("bundled" when not set).
function readPluginManifests(root = ROOT) {
  const dir = path.join(root, "plugins");
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, e.name, "manifest.json"), "utf8"));
      return {
        folder: e.name,
        dir: path.join(dir, e.name),
        manifest,
        distribution: manifest.distribution === "directory" ? "directory" : "bundled",
      };
    })
    .sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0));
}

// Problems that would make a broken directory: returns a list of messages.
// With thirdParty (build-plugin-repository.js), ids must start with "x-", and a
// plugin may also need one of MSP++'s own, listed by id in `official`.
function checkManifests(plugins, { thirdParty = false, official = [] } = {}) {
  const problems = [];
  const ids = new Set(plugins.map((p) => p.manifest.id).concat(official));
  const published = new Map(plugins.filter((p) => p.distribution === "directory").map((p) => [p.manifest.id, p.manifest.version]));
  for (const p of plugins) {
    const m = p.manifest;
    if (String(m.id).startsWith(THIRD_PARTY_PREFIX) !== thirdParty) {
      problems.push(thirdParty
        ? `${p.folder}: the id of a plugin in your own repository must start with "${THIRD_PARTY_PREFIX}"`
        : `${p.folder}: ids starting with "${THIRD_PARTY_PREFIX}" are kept for other developers' repositories`);
    }
    if (thirdParty && String(m.id).startsWith(THIRD_PARTY_PREFIX) && !THIRD_PARTY_ID.test(m.id)) {
      problems.push(`${p.folder}: the id needs letters, numbers, - or _ after "${THIRD_PARTY_PREFIX}"`);
    }
    if (m.distribution !== undefined && m.distribution !== "bundled" && m.distribution !== "directory") {
      problems.push(`${p.folder}: "distribution" must be "bundled" or "directory"`);
    }
    if (m.requires !== undefined) {
      if (!Array.isArray(m.requires) || !m.requires.every((r) => typeof r === "string" && ID_PATTERN.test(r))) {
        problems.push(`${p.folder}: "requires" must be a list of plugin ids`);
      } else {
        for (const r of m.requires) {
          if (r === m.id) problems.push(`${p.folder}: requires itself`);
          else if (!ids.has(r)) problems.push(`${p.folder}: requires "${r}", which isn't a plugin in this repo`);
        }
      }
    }
    if (m.minPluginVersions !== undefined) {
      const list = m.minPluginVersions;
      if (!list || typeof list !== "object" || Array.isArray(list)) {
        problems.push(`${p.folder}: "minPluginVersions" must be an object like { "freshservice": "0.9.2.2" }`);
      } else {
        if (Object.keys(list).length > MAX_MIN_PLUGIN_VERSIONS) {
          problems.push(`${p.folder}: "minPluginVersions" can name at most ${MAX_MIN_PLUGIN_VERSIONS} plugins`);
        }
        for (const [id, version] of Object.entries(list)) {
          if (id === m.id) problems.push(`${p.folder}: "minPluginVersions" names itself`);
          else if (!published.has(id) && !official.includes(id)) problems.push(`${p.folder}: "minPluginVersions" names "${id}", which isn't a directory plugin in this repo`);
          else if (typeof version !== "string" || !PLUGIN_VERSION_PATTERN.test(version)) {
            problems.push(`${p.folder}: "minPluginVersions" needs a version like 1.2.3 for "${id}"`);
          } else if (published.has(id) && compareVersions(version, published.get(id)) > 0) {
            problems.push(`${p.folder}: needs ${id} ${version}, but plugins/${id} is at ${published.get(id)}`);
          }
        }
      }
    }
    if (m.changelog !== undefined && (typeof m.changelog !== "string" || m.changelog.trim().length > MAX_CHANGELOG)) {
      problems.push(`${p.folder}: "changelog" must be text of at most ${MAX_CHANGELOG} characters`);
    }
    if (m.stage !== undefined && !PluginStages.isStage(m.stage) && m.stage !== PluginStages.DEPRECATED) {
      problems.push(`${p.folder}: "stage" must be one of ${PluginStages.STAGES.map((s) => s.id).concat(PluginStages.DEPRECATED).join(", ")}`);
    }
    if (m.replacedBy !== undefined) {
      if (m.stage !== PluginStages.DEPRECATED) problems.push(`${p.folder}: "replacedBy" needs "stage": "deprecated"`);
      else if (typeof m.replacedBy !== "string" || !ID_PATTERN.test(m.replacedBy) || m.replacedBy === m.id) {
        problems.push(`${p.folder}: "replacedBy" must be another plugin's id`);
      } else if (!ids.has(m.replacedBy)) problems.push(`${p.folder}: replaced by "${m.replacedBy}", which isn't a plugin in this repo`);
    }
    if (p.distribution === "directory") {
      if (m.id !== p.folder) problems.push(`${p.folder}: folder name must match the id "${m.id}" for directory plugins`);
      if (!PLUGIN_VERSION_PATTERN.test(m.version || "")) {
        problems.push(`${p.folder}: directory plugins need a version like 1.2.3 (or 1.2.3.4 for a plugin-only fix)`);
      } else if (m.version.split(".").length === 4 &&
        !(APP_VERSION_PATTERN.test(m.minAppVersion || "") && compareVersions(m.minAppVersion, FOUR_PART_MIN_APP) >= 0)) {
        problems.push(`${p.folder}: a four-part version (${m.version}) needs "minAppVersion": "${FOUR_PART_MIN_APP}" or newer, because older apps can't read it`);
      }
      if (m.minAppVersion !== undefined && !APP_VERSION_PATTERN.test(m.minAppVersion)) {
        problems.push(`${p.folder}: minAppVersion must be an app version like 1.2.3`);
      }
      if (!m.name || !m.description) problems.push(`${p.folder}: directory plugins need a name and description`);
      if (!m.site && !PluginCategories.normalizeCategory(m.category)) problems.push(`${p.folder}: directory plugins need a category`);
    }
  }
  return problems;
}

// The manifest's "sensitiveSettings" with each one's default, for the index, so
// a restore can name them for a plugin it isn't installing.
function sensitiveEntries(p) {
  const list = Object.entries(p.manifest.sensitiveSettings || {});
  if (!list.length) return [];
  const defaults = (p.manifest.main && require(path.join(p.dir, p.manifest.main)).defaultSettings) || {};
  return list.map(([key, label]) => Object.assign({ key, label }, key in defaults ? { default: defaults[key] } : {}));
}

// Writes each plugin's package into outDir and returns their index entries.
function packPlugins(plugins, outDir) {
  const entries = [];
  for (const p of plugins) {
    const m = p.manifest;
    const buf = PluginPackage.packFolder(p.dir);
    if (buf.length > PluginPackage.MAX_PACKAGE_BYTES) throw new Error(`${m.id} is over the package size limit`);
    PluginPackage.readPackage(buf); // the app must be able to read it back
    const file = `${m.id}-${m.version}.mspplugin`;
    fs.writeFileSync(path.join(outDir, file), buf);
    const entry = {
      id: m.id,
      name: m.name,
      description: m.description,
      category: m.site ? "Sites" : PluginCategories.normalizeCategory(m.category),
      version: m.version,
      requires: Array.isArray(m.requires) ? m.requires : [],
      url: file,
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      size: buf.length,
    };
    if (m.minAppVersion) entry.minAppVersion = m.minAppVersion;
    if (m.minPluginVersions && Object.keys(m.minPluginVersions).length) entry.minPluginVersions = m.minPluginVersions;
    if (m.site) entry.site = true;
    const sensitive = sensitiveEntries(p);
    if (sensitive.length) entry.sensitiveSettings = sensitive;
    // Only written when not stable, so the index of a stable plugin is unchanged.
    if (m.stage === PluginStages.DEPRECATED) {
      entry.stage = PluginStages.DEPRECATED;
      if (m.replacedBy) entry.replacedBy = m.replacedBy;
    } else if (!PluginStages.isStable(m.stage)) entry.stage = PluginStages.normalizeStage(m.stage);
    if (typeof m.changelog === "string" && m.changelog.trim()) entry.changelog = m.changelog.trim();
    entries.push(entry);
  }
  return entries;
}

function buildDirectory({ root = ROOT, outDir = path.join(ROOT, "dist-plugins") } = {}) {
  const plugins = readPluginManifests(root);
  const problems = checkManifests(plugins);
  if (problems.length) throw new Error("Plugin manifests have problems:\n  " + problems.join("\n  "));

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const entries = packPlugins(plugins.filter((x) => x.distribution === "directory"), outDir);

  const index = { schema: 1, plugins: entries };
  writeIndex(outDir, index);
  return index;
}

// Problems where a built package reuses a published version with different
// contents, or goes below the published version: returns a list of messages. `published` is the parsed index.json on
// the release (or null before the first publish).
function checkAgainstPublished(published, built) {
  const problems = [];
  const before = new Map();
  for (const e of (published && Array.isArray(published.plugins) ? published.plugins : [])) {
    if (e && typeof e.id === "string") before.set(e.id, e);
  }
  const note = (e) => (e && typeof e.changelog === "string" ? e.changelog.trim() : "");
  for (const e of built.plugins) {
    const old = before.get(e.id);
    // A new plugin or version says what changed. Nothing is published before
    // the first run, so there's nothing to compare then.
    if (published && (!old || old.version !== e.version) && (!note(e) || note(e) === note(old))) {
      problems.push(`${e.id} ${e.version} needs a new "changelog" in plugins/${e.id}/manifest.json saying what changed`);
    }
    if (old && old.version === e.version && old.sha256 !== e.sha256) {
      problems.push(`${e.id} ${e.version} changed but is already published as ${e.version}: bump its version in plugins/${e.id}/manifest.json`);
    } else if (old && typeof old.version === "string" && compareVersions(e.version, old.version) < 0) {
      problems.push(`${e.id} ${e.version} is lower than the published ${old.version}, so nobody would get it as an update: give it a version above ${old.version} in plugins/${e.id}/manifest.json`);
    }
  }
  return problems;
}

// Whether the live app is too old for a plugin with this minAppVersion.
function needsNewerApp(minAppVersion, liveApp) {
  return !!minAppVersion && compareVersions(minAppVersion, liveApp) > 0;
}

// The index to publish while users have app version `liveApp` (see the top of
// this file). `built` is what buildDirectory returned. Returns the new index,
// the packages that mustn't be uploaded, and one warning per held plugin.
// Check `built` with checkAgainstPublished first: it sees the held plugins' own
// version numbers, which this replaces.
function holdForLiveApp(built, published, liveApp) {
  const before = new Map();
  for (const e of (published && Array.isArray(published.plugins) ? published.plugins : [])) {
    if (e && typeof e.id === "string") before.set(e.id, e);
  }
  const held = new Map(); // id -> why
  for (const e of built.plugins) {
    if (needsNewerApp(e.minAppVersion, liveApp)) held.set(e.id, `needs MSP++ ${e.minAppVersion}, and the released app is ${liveApp}`);
  }
  // A plugin can't go out while something it requires isn't in the index at all.
  const missing = (id) => held.has(id) && !before.has(id);
  // Nor while a held plugin's published copy is older than it asks for.
  const stale = ([id, min]) => held.has(id) &&
    (!before.has(id) || compareVersions(before.get(id).version, min) < 0);
  for (let changed = true; changed;) {
    changed = false;
    for (const e of built.plugins) {
      const need = !held.has(e.id) && e.requires.find(missing);
      if (need) {
        held.set(e.id, `requires ${need}, which isn't published yet`);
        changed = true;
        continue;
      }
      const old = !held.has(e.id) && Object.entries(e.minPluginVersions || {}).find(stale);
      if (old) {
        held.set(e.id, `needs ${old[0]} ${old[1]}, which isn't published yet`);
        changed = true;
      }
    }
  }
  const plugins = [];
  const skipped = [];
  const warnings = [];
  for (const e of built.plugins) {
    if (!held.has(e.id)) { plugins.push(e); continue; }
    const old = before.get(e.id);
    if (old) plugins.push(old);
    if (!old || old.url !== e.url) skipped.push(e.url);
    warnings.push(`${e.id} ${e.version} held back (${held.get(e.id)}): ` +
      (old ? `keeping the published ${old.version}` : "left out of the directory"));
  }
  return { index: { schema: built.schema, plugins }, skipped, warnings };
}

function writeIndex(outDir, index) {
  fs.writeFileSync(path.join(outDir, "index.json"), JSON.stringify(index, null, 2) + "\n");
}

function parseArgs(argv) {
  const args = { outDir: path.join(ROOT, "dist-plugins"), published: null, liveApp: null };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--published") args.published = argv[++i] || null;
    else if (argv[i] === "--live-app") {
      args.liveApp = argv[++i] || "";
      if (!APP_VERSION_PATTERN.test(args.liveApp)) throw new Error("--live-app needs an app version like 1.2.3");
    } else rest.push(argv[i]);
  }
  if (rest[0]) args.outDir = rest[0];
  return args;
}

if (require.main === module) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const outDir = path.resolve(args.outDir);
    let index = buildDirectory({ outDir });
    const published = args.published && fs.existsSync(args.published)
      ? JSON.parse(fs.readFileSync(args.published, "utf8")) : null;
    if (published) {
      const problems = checkAgainstPublished(published, index);
      if (problems.length) throw new Error("Plugin versions need fixing:\n  " + problems.join("\n  "));
      console.log("Checked against the published index: no version reused with different contents or lowered.");
    }
    if (args.liveApp) {
      const result = holdForLiveApp(index, published, args.liveApp);
      index = result.index;
      for (const file of result.skipped) fs.rmSync(path.join(outDir, file), { force: true });
      writeIndex(outDir, index);
      // "::warning::" makes it show on the workflow run's page.
      for (const w of result.warnings) console.log(`::warning::${w}`);
    }
    console.log(`Built ${index.plugins.length} plugin index entries in ${outDir}:`);
    for (const e of index.plugins) console.log(`  ${e.url}  ${e.size} bytes  sha256 ${e.sha256}`);
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { FOUR_PART_MIN_APP, readPluginManifests, checkManifests, packPlugins, buildDirectory, checkAgainstPublished, needsNewerApp, holdForLiveApp, parseArgs };
