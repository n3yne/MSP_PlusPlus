"use strict";

// Builds a third-party plugin repository: one .mspplugin package per folder in
// <source>/plugins, plus a signed repository.json
// (src/plugin-system/plugin-repository.js). A developer's own GitHub workflow
// runs it from a checkout of MSP++; docs/plugin-repository-template/ is a
// starting point.
//
//   node scripts/build-plugin-repository.js --new-key [key file]
//   node scripts/build-plugin-repository.js <source> [outDir] [--published repository.json]
//
// <source> holds plugins/<id>/manifest.json and repository-info.json
// ({ "name", "homepage" }). The private key is read from the
// MSPP_REPOSITORY_KEY environment variable; it is never printed or written into
// outDir. The checks are the plugin directory's own, plus: every id starts
// with "x-".
//
// With --published (the repository.json released now), the build fails when a
// version is reused for different files or lowered, or a new version has no new
// "changelog".

const fs = require("fs");
const path = require("path");

const Directory = require("./build-plugin-directory");
const PluginRepository = require("../src/plugin-system/plugin-repository");

const ROOT = path.join(__dirname, "..");
const KEY_VARIABLE = "MSPP_REPOSITORY_KEY";
const OUTPUT_FILE = "repository.json";
const MAX_PLUGINS = 500;

const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

// outDir is emptied before building, so it mustn't be, or hold, anything else.
function checkOutDir(outDir, source) {
  if (inside(outDir, source) || inside(path.join(source, "plugins"), outDir)) {
    throw new Error("The output folder can't be the source folder or be inside its plugins");
  }
  let names = [];
  try { names = fs.readdirSync(outDir); } catch { /* not there yet */ }
  const other = names.find((n) => n !== OUTPUT_FILE && !n.endsWith(".mspplugin"));
  if (other) throw new Error(`The output folder holds "${other}", so it wasn't emptied. Pick an empty folder.`);
}

function readInfo(source) {
  let info;
  try {
    info = JSON.parse(fs.readFileSync(path.join(source, "repository-info.json"), "utf8"));
  } catch (err) {
    throw new Error(`Couldn't read repository-info.json: ${err.message}`, { cause: err });
  }
  if (!info || typeof info.name !== "string" || !info.name.trim()) throw new Error('repository-info.json needs a "name"');
  return { name: info.name.trim(), homepage: typeof info.homepage === "string" ? info.homepage.trim() : "" };
}

// `published` is the released repository.json as a Buffer, or null.
function buildRepository({ source, outDir, privateKey, published = null, now = Date.now() }) {
  source = path.resolve(source);
  outDir = path.resolve(outDir);
  if (!privateKey) throw new Error(`Set ${KEY_VARIABLE} to your private key (--new-key makes one)`);
  checkOutDir(outDir, source);
  const info = readInfo(source);
  const plugins = Directory.readPluginManifests(source).map((p) => Object.assign({}, p, { distribution: "directory" }));
  const official = Directory.readPluginManifests(ROOT).map((p) => p.manifest.id);
  const problems = Directory.checkManifests(plugins, { thirdParty: true, official });
  if (!plugins.length) problems.push("there are no plugins in the plugins folder");
  if (plugins.length > MAX_PLUGINS) problems.push(`a repository can hold at most ${MAX_PLUGINS} plugins`);
  if (problems.length) throw new Error("Plugin manifests have problems:\n  " + problems.join("\n  "));

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const entries = Directory.packPlugins(plugins, outDir);

  const before = published ? PluginRepository.readEnvelope(published) : null;
  if (before) {
    const changes = Directory.checkAgainstPublished(before.index, { plugins: entries });
    if (changes.length) throw new Error("Plugin versions need fixing:\n  " + changes.join("\n  "));
  }
  // The time in seconds, and always above the last one.
  const serial = Math.max(Math.floor(now / 1000), before ? before.repository.serial + 1 : 0);
  const envelope = PluginRepository.signIndex({ schema: 1, repository: Object.assign({ serial }, info), plugins: entries }, privateKey);
  const bytes = Buffer.from(JSON.stringify(envelope, null, 2) + "\n");
  const read = PluginRepository.readEnvelope(bytes); // the app must be able to read it back
  fs.writeFileSync(path.join(outDir, OUTPUT_FILE), bytes);
  return {
    fingerprint: read.fingerprint,
    serial,
    plugins: entries,
    keyChanged: Boolean(before) && before.fingerprint !== read.fingerprint,
  };
}

// Writes a new private key to `file` (never over an existing one) and returns
// the public key's fingerprint.
function newKey(file) {
  const pair = PluginRepository.generateKeyPair();
  fs.writeFileSync(file, pair.privateKey + "\n", { flag: "wx", mode: 0o600 });
  return PluginRepository.fingerprint(pair.publicKey);
}

function main(argv) {
  if (argv[0] === "--new-key") {
    const file = argv[1] || "repository-key.txt";
    const print = newKey(file);
    console.log(`Wrote a new private key to ${file}. Keep it secret, and keep a copy.`);
    console.log(`Its fingerprint: ${print}`);
    return;
  }
  // Out of the environment before any plugin's own code is loaded.
  const privateKey = process.env[KEY_VARIABLE];
  delete process.env[KEY_VARIABLE];
  let published = null;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--published") {
      const file = argv[++i];
      if (!file) throw new Error("--published needs a file");
      if (fs.existsSync(file)) published = fs.readFileSync(file);
    } else if (argv[i].startsWith("--")) {
      throw new Error("Unknown option: " + argv[i]);
    } else rest.push(argv[i]);
  }
  if (!rest[0]) throw new Error("Usage: node scripts/build-plugin-repository.js <source> [outDir] [--published repository.json]");
  const outDir = rest[1] || "dist-repository";
  const result = buildRepository({ source: rest[0], outDir, privateKey, published });
  if (result.keyChanged) {
    console.log("::warning::The signing key has changed. Everyone who added the repository has to accept the new one.");
  }
  console.log(`Built ${result.plugins.length} plugins in ${path.resolve(outDir)}, serial ${result.serial}.`);
  console.log(`Key fingerprint: ${result.fingerprint}`);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { KEY_VARIABLE, OUTPUT_FILE, buildRepository, newKey };
