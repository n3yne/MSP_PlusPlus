"use strict";

// Uploads a built plugin directory to the "plugin-directory" release, sending
// only what's new (the publish job in .github/workflows/plugins.yml):
//
//   node scripts/upload-plugin-packages.js <built folder> [--dry-run] [--index repository.json]
//
// --index names the file that lists the packages, for a third-party repository
// (build-plugin-repository.js).
//
// A package whose SHA-256 matches the one on the release is left alone, because
// replacing a file deletes it first and a download can fail in that moment. A
// package that differs is never replaced, listed in the index or not: it may
// have been published once (a plugin since removed), and every published
// package stays downloadable. Only index.json and half-finished uploads are
// replaced. index.json goes last, so it never names a file that isn't uploaded
// yet. GH_REPO names the repository.

const fs = require("fs");
const path = require("path");

const { sha256, digestOf, github } = require("./plugin-release-assets");

const TAG = "plugin-directory";
const INDEX = "index.json";

// What to do with each built file. `files` are { name, sha256 }, `assets` the
// release's assets (each with the sha256 filled in as `digest`). Throws rather
// than change a package that's there.
function planUploads(files, assets, index = INDEX) {
  const byName = new Map(assets.map((a) => [a.name, a]));
  const plan = { add: [], replace: [], skip: [] };
  for (const f of files) {
    const asset = byName.get(f.name);
    if (!asset) plan.add.push(f.name);
    // A half-finished upload has no usable contents.
    else if (asset.state && asset.state !== "uploaded") plan.replace.push(f.name);
    else if (digestOf(asset) === f.sha256) plan.skip.push(f.name);
    else if (f.name === index) plan.replace.push(f.name);
    else throw new Error(`${f.name} is already on the release with different contents: bump the plugin's version`);
  }
  return plan;
}

function uploadDirectory({ api, dir, dryRun = false, log = console.log, index = INDEX }) {
  const names = fs.readdirSync(dir).filter((n) => n.endsWith(".mspplugin")).sort().concat(index);
  const files = names.map((name) => ({ name, sha256: sha256(fs.readFileSync(path.join(dir, name))) }));
  const release = api.getRelease(TAG);
  if (!release) throw new Error(`There is no ${TAG} release`);
  const assets = api.listAssets(release.id).map((a) => {
    // Old assets may come without a digest: work it out for the ones we compare.
    if (digestOf(a) || (a.state && a.state !== "uploaded") || !names.includes(a.name)) return a;
    return Object.assign({}, a, { digest: "sha256:" + sha256(api.download(a)) });
  });
  const plan = planUploads(files, assets, index);
  for (const name of names) {
    const replace = plan.replace.includes(name);
    if (!replace && !plan.add.includes(name)) continue;
    log(`${dryRun ? "Would " : ""}${replace ? "replace" : "upload"} ${name}`);
    if (!dryRun) api.uploadFile(TAG, path.join(dir, name), replace);
  }
  log(`${plan.add.length} new, ${plan.replace.length} replaced, ${plan.skip.length} unchanged.`);
  return plan;
}

if (require.main === module) {
  try {
    const argv = process.argv.slice(2);
    let dir = null;
    let dryRun = false;
    let index;
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === "--dry-run") dryRun = true;
      else if (a === "--index" && argv[i + 1]) index = argv[++i];
      else if (a.startsWith("--")) throw new Error("Unknown option: " + a);
      else dir = a;
    }
    if (!dir) throw new Error("Usage: node scripts/upload-plugin-packages.js <built folder> [--dry-run]");
    uploadDirectory({ api: github(process.env.GH_REPO), dir, dryRun, index });
  } catch (err) {
    console.error(err.stderr ? String(err.stderr) : err.message || err);
    process.exit(1);
  }
}

module.exports = { planUploads, uploadDirectory };
