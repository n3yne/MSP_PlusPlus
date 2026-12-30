"use strict";

// Builds a third-party plugin repository: one .mspplugin package per folder in
// <source>/plugins, plus a signed repository.json
// (src/plugin-system/plugin-repository.js). A developer's own GitHub workflow
// runs it from a checkout of MSP++; docs/plugin-repository-template/ is a
// starting point.
//
//   node scripts/build-plugin-repository.js --new-key [key file]
//   node scripts/build-plugin-repository.js build <source> [outDir]
//   node scripts/build-plugin-repository.js sign <outDir> [--published repository.json]
//
// <source> holds plugins/<id>/manifest.json and repository-info.json
// ({ "name", "homepage" }). "build" writes the packages and an unsigned
// index.json. The checks are the plugin directory's own, plus: every id starts
// with "x-".
//
// "sign" turns that folder's index.json into repository.json, with the private
// key from the MSPP_REPOSITORY_KEY environment variable. They are two commands
// because "build" can run a plugin's own code (to read its setting defaults),
// which could read the key from its process whatever the script did with it.
// "sign" only reads the files. The template runs them in separate jobs, so
// nothing a plugin does on the build machine reaches the signing one.
//
// With --published (the repository.json released now), "sign" fails when a
// version is reused for different files or lowered, or a new version has no new
// "changelog".

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const Directory = require("./build-plugin-directory");
const PluginPackage = require("../src/plugin-system/plugin-package");
const { parseIndex } = require("../src/plugin-system/plugin-directory");
const PluginRepository = require("../src/plugin-system/plugin-repository");

const ROOT = path.join(__dirname, "..");
const KEY_VARIABLE = "MSPP_REPOSITORY_KEY";
const OUTPUT_FILE = "repository.json";
const INDEX_FILE = "index.json";
const { MAX_PLUGINS } = PluginRepository;

const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
};

// Removes an earlier build's files from outDir. Refuses, deleting nothing, a
// folder that is, or holds, anything else.
function emptyOutDir(outDir, source) {
  if (inside(outDir, source) || inside(path.join(source, "plugins"), outDir)) {
    throw new Error("The output folder can't be the source folder or be inside its plugins");
  }
  let entries = [];
  try {
    entries = fs.readdirSync(outDir, { withFileTypes: true });
  } catch (err) {
    if (err.code !== "ENOENT") throw new Error(`Couldn't use the output folder: ${err.message}`, { cause: err });
  }
  const ours = (e) => e.isFile() && (e.name === OUTPUT_FILE || e.name === INDEX_FILE || e.name.endsWith(".mspplugin"));
  const other = entries.find((e) => !ours(e));
  if (other) throw new Error(`The output folder holds "${other.name}", so nothing was removed. Pick an empty folder.`);
  for (const e of entries) fs.unlinkSync(path.join(outDir, e.name));
  fs.mkdirSync(outDir, { recursive: true });
}

function readInfo(source) {
  let info;
  try {
    info = JSON.parse(fs.readFileSync(path.join(source, "repository-info.json"), "utf8"));
  } catch (err) {
    throw new Error(`Couldn't read repository-info.json: ${err.message}`, { cause: err });
  }
  if (!info || typeof info.name !== "string" || !info.name.trim()) throw new Error('repository-info.json needs a "name"');
  if (info.name.trim().length > 80) throw new Error('The "name" in repository-info.json can be at most 80 characters');
  return { name: info.name.trim(), homepage: typeof info.homepage === "string" ? info.homepage.trim() : "" };
}

// The packages and the unsigned index. Never given the key.
function buildRepository({ source, outDir }) {
  source = path.resolve(source);
  outDir = path.resolve(outDir);
  const info = readInfo(source);
  const plugins = Directory.readPluginManifests(source).map((p) => Object.assign({}, p, { distribution: "directory" }));
  const official = Directory.readPluginManifests(ROOT).map((p) => p.manifest.id);
  const problems = Directory.checkManifests(plugins, { thirdParty: true, official });
  if (!plugins.length) problems.push("there are no plugins in the plugins folder");
  if (plugins.length > MAX_PLUGINS) problems.push(`a repository can hold at most ${MAX_PLUGINS} plugins`);
  if (problems.length) throw new Error("Plugin manifests have problems:\n  " + problems.join("\n  "));

  emptyOutDir(outDir, source);
  const entries = Directory.packPlugins(plugins, outDir);
  const index = { schema: 1, repository: info, plugins: entries };
  fs.writeFileSync(path.join(outDir, INDEX_FILE), JSON.stringify(index, null, 2) + "\n");
  return { plugins: entries };
}

// Each entry must name its own package in outDir, with its hash and size, and
// no package may hold the private key (a key file left in a plugin's folder).
function checkPackages(outDir, entries, privateKey) {
  for (const e of entries) {
    const file = `${e.id}-${e.version}.mspplugin`;
    if (!PluginRepository.THIRD_PARTY_ID.test(e.id) || e.url !== file || path.basename(file) !== file) {
      throw new Error(`${INDEX_FILE} has an entry that wasn't made by "build": ${e.url}`);
    }
    const buf = fs.readFileSync(path.join(outDir, file));
    if (buf.length !== e.size || crypto.createHash("sha256").update(buf).digest("hex") !== e.sha256) {
      throw new Error(`${file} doesn't match ${INDEX_FILE}`);
    }
    const leak = PluginPackage.readPackage(buf).files.find((f) => f.data.includes(privateKey));
    if (leak) throw new Error(`${e.id} holds your private key, in ${leak.name}. Remove it, and make a new key if it was ever public.`);
  }
}

// Signs outDir's index.json into repository.json. `published` is the released
// repository.json as a Buffer, or null. Runs no plugin code.
function signRepository({ outDir, privateKey, published = null, now = Date.now() }) {
  outDir = path.resolve(outDir);
  privateKey = String(privateKey || "").trim();
  if (!privateKey) throw new Error(`Set ${KEY_VARIABLE} to your private key (--new-key makes one)`);
  const index = JSON.parse(fs.readFileSync(path.join(outDir, INDEX_FILE), "utf8"));
  if (!index || !Array.isArray(index.plugins) || !index.repository) throw new Error(`${INDEX_FILE} wasn't made by "build"`);
  const entries = index.plugins;
  checkPackages(outDir, entries, privateKey);

  const before = published ? PluginRepository.readEnvelope(published) : null;
  if (before) {
    const changes = Directory.checkAgainstPublished(before.index, { plugins: entries });
    if (changes.length) throw new Error("Plugin versions need fixing:\n  " + changes.join("\n  "));
  }
  // The time in seconds, and always above the last one.
  const serial = Math.max(Math.floor(now / 1000), before ? before.repository.serial + 1 : 0);
  const repository = { name: index.repository.name, homepage: index.repository.homepage, serial };
  const envelope = PluginRepository.signIndex({ schema: 1, repository, plugins: entries }, privateKey);
  const bytes = Buffer.from(JSON.stringify(envelope, null, 2) + "\n");
  if (bytes.includes(privateKey)) throw new Error("The private key is in the repository's details");
  // The app must be able to read every entry back.
  const read = PluginRepository.readEnvelope(bytes);
  const quiet = { warn: () => {} };
  const kept = parseIndex(read.index, "https://repository.invalid/" + OUTPUT_FILE, quiet).plugins.length;
  if (read.skipped.length || kept !== entries.length) {
    throw new Error("MSP++ would leave out some plugins: " +
      (read.skipped.map((s) => `${s.id} (${s.why})`).join(", ") || "check their ids and versions"));
  }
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
  const [command, ...args] = argv;
  let publishedFile = null;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--published" && command === "sign") {
      publishedFile = args[++i];
      if (!publishedFile) throw new Error("--published needs a file");
    } else if (args[i].startsWith("--")) {
      throw new Error("Unknown option: " + args[i]);
    } else rest.push(args[i]);
  }
  if (command === "build" && rest[0]) {
    const outDir = rest[1] || "dist-repository";
    const result = buildRepository({ source: rest[0], outDir });
    console.log(`Built ${result.plugins.length} plugins in ${path.resolve(outDir)}. Sign them next.`);
    return;
  }
  if (command === "sign" && rest[0]) {
    let published = null;
    if (publishedFile && fs.existsSync(publishedFile)) published = fs.readFileSync(publishedFile);
    else console.log("No published repository file, so the version checks are skipped.");
    const result = signRepository({ outDir: rest[0], privateKey: process.env[KEY_VARIABLE], published });
    if (result.keyChanged) {
      console.log("::warning::The signing key has changed. Everyone who added the repository has to accept the new one.");
    }
    console.log(`Signed ${result.plugins.length} plugins, serial ${result.serial}.`);
    console.log(`Key fingerprint: ${result.fingerprint}`);
    return;
  }
  throw new Error("Usage: node scripts/build-plugin-repository.js build <source> [outDir] | sign <outDir> [--published repository.json] | --new-key [file]");
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}

module.exports = { KEY_VARIABLE, OUTPUT_FILE, buildRepository, signRepository, newKey };
