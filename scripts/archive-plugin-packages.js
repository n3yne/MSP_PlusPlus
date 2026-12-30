"use strict";

// Keeps the "plugin-directory" release under GitHub's limit of 1,000 files by
// moving old plugin packages to "plugin-archive-1", "plugin-archive-2" and so
// on. Nothing is ever thrown away: a file is removed from the main release only
// after its copy in an archive has been read back and matches. A name that an
// archive already holds with different contents stays where it is; the rest
// still move, and the run fails at the end so someone looks.
//
//   node scripts/archive-plugin-packages.js --index index.json [--previous old-index.json] [--dry-run]
//
// --index is the index just published and --previous the one before it; the
// packages either names stay, as do the newest 5 versions of each plugin.
// GH_REPO names the repository. Runs after publishing (plugins.yml).

const { sha256, digestOf, indexedNames, readIndex, github } = require("./plugin-release-assets");
const { compareVersions } = require("../src/plugin-system/plugin-directory");

const TAG = "plugin-directory";
const ARCHIVE_PREFIX = "plugin-archive-";
// Nothing moves until the main release has more files than this.
const THRESHOLD = 500;
const KEEP_PER_PLUGIN = 5;
// A new archive is started when the current one holds this many.
const ARCHIVE_FULL = 900;
// Per run, to stay clear of GitHub's rate limits.
const MOVE_LIMIT = 100;
const PACKAGE_PATTERN = /^([a-z0-9][a-z0-9_-]*?)-(\d+\.\d+\.\d+(?:\.\d+)?)\.mspplugin$/;

// The main release's assets to move, oldest version first. `keep` holds the
// names that must stay. Anything that isn't a plugin package stays too.
function chooseToArchive(assets, keep) {
  if (assets.length <= THRESHOLD) return [];
  const plugins = new Map(); // id -> [{ asset, version }]
  for (const asset of assets) {
    const m = PACKAGE_PATTERN.exec(asset.name);
    if (!m || (asset.state && asset.state !== "uploaded")) continue;
    if (!plugins.has(m[1])) plugins.set(m[1], []);
    plugins.get(m[1]).push({ asset, version: m[2] });
  }
  const move = [];
  for (const versions of plugins.values()) {
    versions.sort((a, b) => compareVersions(b.version, a.version));
    move.push(...versions.slice(KEEP_PER_PLUGIN).filter((v) => !keep.has(v.asset.name)));
  }
  move.sort((a, b) => compareVersions(a.version, b.version) || (a.asset.name < b.asset.name ? -1 : 1));
  return move.slice(0, MOVE_LIMIT).map((v) => v.asset);
}

// The archive releases there are, numbered from 1, with their assets.
function readArchives(api) {
  const archives = [];
  for (let n = 1; ; n++) {
    const release = api.getRelease(ARCHIVE_PREFIX + n);
    if (!release) return archives;
    archives.push({ n, id: release.id, assets: api.listAssets(release.id) });
  }
}

function matches(api, asset, hash, size) {
  if (asset.size !== size || (asset.state && asset.state !== "uploaded")) return false;
  return (digestOf(asset) || sha256(api.download(asset))) === hash;
}

function archivePackages({ api, index, previous, dryRun = false, log = console.log }) {
  if (!index) throw new Error("The published index is missing, so it isn't safe to move anything");
  const main = api.getRelease(TAG);
  if (!main) throw new Error(`There is no ${TAG} release`);
  const assets = api.listAssets(main.id);
  const keep = new Set([...indexedNames(index), ...indexedNames(previous)]);
  const move = chooseToArchive(assets, keep);
  log(`${assets.length} files on the ${TAG} release; ${move.length} to move.`);
  if (!move.length) return [];
  const archives = readArchives(api);
  const archived = new Map(); // name -> asset, in any archive
  for (const a of archives) for (const asset of a.assets) archived.set(asset.name, asset);

  const moved = [];
  const conflicts = [];
  for (const asset of move) {
    if (dryRun) {
      log(`Would move ${asset.name}${archived.has(asset.name) ? " (already in an archive)" : ""}`);
      moved.push(asset.name);
      continue;
    }
    const data = api.download(asset);
    const hash = sha256(data);
    if (data.length !== asset.size || (digestOf(asset) && digestOf(asset) !== hash)) {
      throw new Error(`${asset.name} didn't download intact; nothing was removed`);
    }
    let copy = archived.get(asset.name);
    // Left by an upload that was cut off: it has no contents to keep.
    if (copy && copy.state && copy.state !== "uploaded") {
      api.deleteAsset(copy.id);
      copy = null;
    }
    if (copy) {
      // Stopping here would leave everything after it stuck on every run.
      if (!matches(api, copy, hash, asset.size)) {
        conflicts.push(asset.name);
        continue;
      }
    } else {
      let archive = archives[archives.length - 1];
      if (!archive || archive.assets.length >= ARCHIVE_FULL) {
        const n = archives.length + 1;
        const release = api.createRelease(ARCHIVE_PREFIX + n, `MSP++ plugin archive ${n}`,
          "Older versions of MSP++ plugins, moved here from the plugin-directory release. This is not an app version.");
        archive = { n, id: release.id, assets: [] };
        archives.push(archive);
      }
      const uploaded = api.upload(archive.id, asset.name, data);
      copy = api.getAsset(uploaded.id);
      if (!matches(api, copy, hash, asset.size)) {
        api.deleteAsset(copy.id);
        throw new Error(`The archived copy of ${asset.name} doesn't match; the original stays where it is`);
      }
      archive.assets.push(copy);
    }
    api.deleteAsset(asset.id);
    log(`Moved ${asset.name}`);
    moved.push(asset.name);
  }
  if (conflicts.length) {
    throw new Error(`In an archive with different contents, so the original stays where it is: ${conflicts.join(", ")}`);
  }
  return moved;
}

if (require.main === module) {
  try {
    const argv = process.argv.slice(2);
    const files = {};
    let dryRun = false;
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === "--index") files.index = argv[++i];
      else if (argv[i] === "--previous") files.previous = argv[++i];
      else if (argv[i] === "--dry-run") dryRun = true;
      else throw new Error("Unknown option: " + argv[i]);
    }
    archivePackages({
      api: github(process.env.GH_REPO),
      index: readIndex(files.index),
      previous: readIndex(files.previous),
      dryRun,
    });
  } catch (err) {
    console.error(err.stderr ? String(err.stderr) : err.message || err);
    process.exit(1);
  }
}

module.exports = { THRESHOLD, ARCHIVE_FULL, chooseToArchive, archivePackages };
