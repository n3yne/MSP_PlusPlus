"use strict";

// Sets up a checkout of the released app so its smoke test runs with this
// repo's plugins (the "live-app" job in .github/workflows/plugins.yml):
//
//   node scripts/prepare-live-app.js <live checkout> <its version, e.g. 0.9.2>
//
// Empties <live checkout>/plugins and copies in every plugin here that the
// released app can run. Plugins that need a newer app are left out, the same
// ones the publish holds back.

const fs = require("fs");
const path = require("path");

const { readPluginManifests, needsNewerApp } = require("./build-plugin-directory");

const ROOT = path.join(__dirname, "..");

function prepareLiveApp(liveDir, liveVersion, root = ROOT) {
  if (!/^\d+\.\d+\.\d+$/.test(liveVersion || "")) throw new Error("Give the live app's version, like 1.2.3");
  const pkg = JSON.parse(fs.readFileSync(path.join(liveDir, "package.json"), "utf8"));
  if (pkg.version !== liveVersion) throw new Error(`${liveDir} is version ${pkg.version}, not ${liveVersion}`);
  if (path.resolve(liveDir) === path.resolve(root)) throw new Error("The live checkout can't be this checkout");

  const target = path.join(liveDir, "plugins");
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  const copied = [];
  const held = [];
  for (const p of readPluginManifests(root)) {
    if (needsNewerApp(p.manifest.minAppVersion, liveVersion)) { held.push(p.folder); continue; }
    fs.cpSync(p.dir, path.join(target, p.folder), { recursive: true });
    copied.push(p.folder);
  }
  return { copied, held };
}

if (require.main === module) {
  try {
    const [liveDir, liveVersion] = process.argv.slice(2);
    if (!liveDir) throw new Error("Usage: node scripts/prepare-live-app.js <live checkout> <version>");
    const { copied, held } = prepareLiveApp(liveDir, liveVersion);
    console.log(`Copied ${copied.length} plugin(s): ${copied.join(", ")}`);
    if (held.length) console.log(`Left out, they need a newer app: ${held.join(", ")}`);
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { prepareLiveApp };
