"use strict";

// The plugin directory: plugins you can install from inside MSP++ instead of
// every copy of the app bundling them (Settings > Plugins > Browse).
//
// Where things live, under the app's data folder:
//   installed-plugins/<id>/            code of a plugin installed from the directory
//                                      or imported from a file or folder
//   installed-plugins/registry.json    { "<id>": { source, version, sha256, installedAt } }
//   installed-plugins/.pending/<id>/   a downloaded install or update, waiting for restart
//   installed-plugins/pending.json     { install: { "<id>": {...} }, remove: { "<id>": {...} } }
//   installed-plugins/pins.json        { ids: [...] } plugins set to "Stay on this version"
//   installed-plugins/repositories.json other developers' repositories (plugin-repositories.js)
//   plugins/<id>/                      each plugin's own data (getDataPath()), never
//                                      touched by an install, update or remove
//
// Main-process plugin code can't be unloaded, so every change is staged and
// applied by applyPending() at the next start, before any plugin loads. That also
// means nothing is ever replaced while Windows has its files open.
//
// The directory itself is index.json on the "plugin-directory" GitHub release
// (a pre-release, so the app updater, which follows releases/latest, never sees
// it). Each entry carries the package's SHA-256 and size; a download that
// doesn't match exactly is refused before anything is unpacked.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PluginPackage = require("./plugin-package");
const PluginStages = require("../shared/plugin-stages");
const { createRepositories } = require("./plugin-repositories");
const { THIRD_PARTY_PREFIX } = require("./plugin-repository");

const DEFAULT_INDEX_URL = "https://github.com/n3yne/MSP_PlusPlus/releases/download/plugin-directory/index.json";
const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/;
// major.minor.patch, plus an optional fourth part for a plugin-only fix made
// between app releases (0.8.7.1 belongs to app 0.8.7). Apps before 0.8.7 only
// accept three parts and skip four-part index entries.
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]{1,40})?$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const MAX_INDEX_BYTES = 1024 * 1024;
const MAX_INDEX_ENTRIES = 500;
const MAX_REQUIRES = 10;
const MAX_MIN_PLUGIN_VERSIONS = 10;

const INSTALLED_DIR = "installed-plugins";
const PENDING_DIR = ".pending";

// ===================== Versions =====================

function parseVersion(str) {
  const m = String(str || "").match(/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? [+m[1], +m[2], +m[3], +(m[4] || 0)] : [0, 0, 0, 0];
}

// -1, 0 or 1. major.minor.patch and the optional fourth part count (a missing
// fourth part is 0, so 0.8.7 < 0.8.7.1 < 0.8.8); any -/+ suffix is ignored.
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 4; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

// ===================== Index =====================

function cleanText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

// Validates a parsed index.json. Returns { plugins: [entry] }; entries that are
// malformed are dropped (and logged), so one bad entry can't hide the rest.
// An entry's "sensitiveSettings": [{ key, label, default? }], checked.
function parseSensitive(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list.slice(0, 10) : []) {
    if (!s || typeof s.key !== "string" || !/^[a-z][A-Za-z0-9]{0,60}$/.test(s.key)) continue;
    const label = cleanText(s.label, 80);
    if (!label) continue;
    const scalar = ["string", "number", "boolean"].includes(typeof s.default);
    out.push(Object.assign({ key: s.key, label }, scalar ? { default: s.default } : {}));
  }
  return out;
}

// An entry's "minPluginVersions": { "<other plugin id>": "<version>" }, checked.
function parseMinPluginVersions(value, ownId) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([id, v]) => ID_PATTERN.test(id) && id !== ownId && typeof v === "string" && VERSION_PATTERN.test(v))
    .slice(0, MAX_MIN_PLUGIN_VERSIONS));
}

// Whether a package address (already resolved against the index URL) may be
// downloaded. The released index can point at any https host, because the
// download has to match the index's size and SHA-256 whoever serves it. A
// development file: index can only name files in its own folder.
function allowedPackageUrl(url, indexUrl) {
  if (url.includes("#")) return false;
  const parsed = new URL(url);
  if (indexUrl.startsWith("file:")) {
    return url.startsWith(indexUrl.slice(0, indexUrl.lastIndexOf("/") + 1)) && !url.includes("?");
  }
  return parsed.protocol === "https:" && !parsed.username && !parsed.password;
}

// Package URLs are resolved against the index URL (see allowedPackageUrl).
function parseIndex(json, indexUrl, logger = console) {
  if (!json || typeof json !== "object" || !Array.isArray(json.plugins)) {
    throw new Error("The plugin directory's index isn't in the expected format");
  }
  const base = indexUrl.slice(0, indexUrl.lastIndexOf("/") + 1);
  const plugins = [];
  const seen = new Set();
  for (const raw of json.plugins.slice(0, MAX_INDEX_ENTRIES)) {
    const e = raw && typeof raw === "object" ? raw : {};
    const problem = (msg) => logger.warn(`[PluginDirectory] Skipped index entry "${e.id}": ${msg}`);
    if (typeof e.id !== "string" || !ID_PATTERN.test(e.id)) { problem("invalid id"); continue; }
    if (seen.has(e.id)) { problem("listed twice"); continue; }
    if (typeof e.version !== "string" || !VERSION_PATTERN.test(e.version)) { problem("invalid version"); continue; }
    if (e.minAppVersion !== undefined && (typeof e.minAppVersion !== "string" || !VERSION_PATTERN.test(e.minAppVersion))) {
      problem("invalid minAppVersion"); continue;
    }
    if (typeof e.sha256 !== "string" || !SHA256_PATTERN.test(e.sha256.toLowerCase())) { problem("invalid sha256"); continue; }
    if (!Number.isInteger(e.size) || e.size <= 0 || e.size > PluginPackage.MAX_PACKAGE_BYTES) { problem("invalid size"); continue; }
    let url;
    try {
      url = new URL(String(e.url || ""), base).href;
    } catch { problem("invalid url"); continue; }
    if (!allowedPackageUrl(url, indexUrl)) { problem("url not allowed"); continue; }
    const requires = Array.isArray(e.requires)
      ? e.requires.filter(r => typeof r === "string" && ID_PATTERN.test(r) && r !== e.id).slice(0, MAX_REQUIRES)
      : [];
    seen.add(e.id);
    plugins.push({
      id: e.id,
      name: cleanText(e.name, 80) || e.id,
      description: cleanText(e.description, 500),
      category: cleanText(e.category, 40),
      version: e.version,
      minAppVersion: e.minAppVersion || "",
      requires,
      minPluginVersions: parseMinPluginVersions(e.minPluginVersions, e.id),
      url,
      sha256: e.sha256.toLowerCase(),
      size: e.size,
      changelog: cleanText(e.changelog, 2000),
      site: e.site === true,
      sensitiveSettings: parseSensitive(e.sensitiveSettings),
      // Release stage (plugin-stages.js); missing or unknown is stable.
      stage: PluginStages.normalizeStage(e.stage),
      // A deprecated plugin's last version (ranks as stable for updates), and
      // the plugin that replaces it, if any.
      deprecated: PluginStages.isDeprecated(e.stage),
      replacedBy: PluginStages.isDeprecated(e.stage) && typeof e.replacedBy === "string" &&
        ID_PATTERN.test(e.replacedBy) && e.replacedBy !== e.id ? e.replacedBy : "",
    });
  }
  return { plugins };
}

// ===================== Files on disk =====================

function installedRoot(userData) {
  return path.join(userData, INSTALLED_DIR);
}

function readJson(file, fallback) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), "utf-8");
  fs.renameSync(tmp, file);
}

function readRegistry(userData) {
  return readJson(path.join(installedRoot(userData), "registry.json"), {});
}

function writeRegistry(userData, registry) {
  writeJson(path.join(installedRoot(userData), "registry.json"), registry);
}

function readPending(userData) {
  const p = readJson(path.join(installedRoot(userData), "pending.json"), {});
  return {
    install: p.install && typeof p.install === "object" ? p.install : {},
    remove: p.remove && typeof p.remove === "object" ? p.remove : {},
  };
}

function writePending(userData, pending) {
  writeJson(path.join(installedRoot(userData), "pending.json"), pending);
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 });
}

// Error codes Windows gives while something else (antivirus scanning freshly
// written files, the search indexer, Explorer) briefly has a file open.
const TRANSIENT_FS_CODES = new Set(["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"]);
const RENAME_RETRY_DELAYS_MS = [50, 100, 200, 400, 800, 1500];

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Renames a folder, waiting out short-lived locks. If it still can't be renamed
// after the retries, copies it instead and deletes the source (a leftover source
// is swept up by cleanupStaleTemp at the next start). Options are for tests.
function moveDirSync(from, to, { delays = RENAME_RETRY_DELAYS_MS, sleep = sleepSync, fsImpl = fs } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      fsImpl.renameSync(from, to);
      return;
    } catch (err) {
      if (!TRANSIENT_FS_CODES.has(err && err.code)) throw err;
      lastErr = err;
      if (attempt < delays.length) sleep(delays[attempt]);
    }
  }
  try {
    fsImpl.rmSync(to, { recursive: true, force: true, maxRetries: 3 });
    fsImpl.cpSync(from, to, { recursive: true, errorOnExist: false, force: true });
  } catch {
    try { fsImpl.rmSync(to, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ }
    throw lastErr;
  }
  try { fsImpl.rmSync(from, { recursive: true, force: true, maxRetries: 3 }); } catch { /* swept up later */ }
}

// Deletes "<id>.tmp-xxxxxxxx" folders in .pending left by a download that was
// interrupted or failed partway. Never throws.
function cleanupStaleTemp(userData, logger = console) {
  const pendingRoot = path.join(installedRoot(userData), PENDING_DIR);
  let names;
  try { names = fs.readdirSync(pendingRoot); } catch { return; }
  for (const name of names) {
    if (!/\.tmp-[0-9a-f]{8}$/.test(name)) continue;
    try { rmrf(path.join(pendingRoot, name)); } catch (err) {
      logger.warn(`[PluginDirectory] Couldn't delete leftover "${name}":`, err.message || err);
    }
  }
}

// Plugins imported before 0.8 were unpacked into their own data folder
// (plugins/<id>, which the plugin also writes its data to). From 0.8.3 code never
// loads from a data folder, so a page or a plugin bug that writes a file there
// can't turn into code that runs. Each such plugin is copied into
// installed-plugins/<id> (unless a copy at least as new is there already) and its
// manifest.json in the data folder is renamed, so it is no longer a plugin; its
// data stays where it is. Never throws.
const LEGACY_MANIFEST_SUFFIX = ".moved-to-installed-plugins";
function migrateLegacyImports(userData, logger = console) {
  const dataRoot = path.join(userData, "plugins");
  let names;
  try { names = fs.readdirSync(dataRoot, { withFileTypes: true }); } catch { return []; }
  const root = installedRoot(userData);
  const moved = [];
  for (const entry of names) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = path.join(dataRoot, entry.name);
    const manifestFile = path.join(dir, "manifest.json");
    const manifest = readJson(manifestFile, null);
    if (!manifest) continue;
    try {
      const id = manifest.id;
      if (typeof id === "string" && ID_PATTERN.test(id)) {
        const dest = path.join(root, id);
        const installed = readJson(path.join(dest, "manifest.json"), null);
        const version = typeof manifest.version === "string" ? manifest.version : "";
        if (!installed || compareVersions(version, installed.version) > 0) {
          const tmp = path.join(root, `${id}.tmp-${crypto.randomBytes(4).toString("hex")}`);
          fs.mkdirSync(root, { recursive: true });
          fs.cpSync(dir, tmp, { recursive: true, errorOnExist: false, force: true });
          rmrf(dest);
          moveDirSync(tmp, dest);
          const registry = readRegistry(userData);
          registry[id] = { source: "imported", version, installedAt: new Date().toISOString() };
          writeRegistry(userData, registry);
        }
        // Before 0.8.3, removing such a plugin also removed its data folder (the
        // Remove prompt said so); keep that promise for a removal already staged.
        const pending = readPending(userData);
        if (pending.remove[id]) {
          pending.remove[id] = Object.assign({}, pending.remove[id], { deleteData: true });
          writePending(userData, pending);
        }
        moved.push(id);
      }
      fs.renameSync(manifestFile, manifestFile + LEGACY_MANIFEST_SUFFIX);
    } catch (err) {
      logger.error(`[PluginDirectory] Couldn't move the plugin in "${dir}" out of its data folder:`, err);
    }
  }
  return moved;
}

// ===================== Stay on this version =====================

// Plugins the user holds at the version they have: no update is offered or
// installed automatically, whichever copy is installed (a directory one or an
// older package imported from a file). Kept by id, so it holds across imports.
function readPins(userData) {
  const list = readJson(path.join(installedRoot(userData), "pins.json"), {}).ids;
  return Array.isArray(list) ? list.filter(id => typeof id === "string" && ID_PATTERN.test(id)) : [];
}

// Pinning also drops a directory update already downloaded and waiting for
// restart. A staged import (the user's own choice of version) is kept.
function setPinned(userData, id, pinned) {
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new Error("Invalid plugin id");
  const ids = new Set(readPins(userData));
  if (pinned) ids.add(id); else ids.delete(id);
  writeJson(path.join(installedRoot(userData), "pins.json"), { ids: Array.from(ids) });
  const pending = readPending(userData);
  const staged = pending.install[id];
  // A later choice by the user outlasts cancelling the import.
  if (staged && typeof staged.pinnedBefore === "boolean") {
    staged.pinnedBefore = pinned === true;
    writePending(userData, pending);
  }
  if (!pinned) return;
  const installed = fs.existsSync(path.join(installedRoot(userData), id, "manifest.json"));
  if (staged && (staged.source === "directory" || staged.source === "repository") && installed) cancelPending(userData, id);
}

// Applies staged installs, updates and removals. Run once at startup, before
// plugins load. Never throws: a change that fails stays pending, is logged, and
// is retried at the next start.
function applyPending(userData, logger = console) {
  cleanupStaleTemp(userData, logger);
  migrateLegacyImports(userData, logger);
  const root = installedRoot(userData);
  const pending = readPending(userData);
  const ids = Object.keys(pending.install).concat(Object.keys(pending.remove));
  if (ids.length === 0) return { applied: [], failed: [] };

  const registry = readRegistry(userData);
  const applied = [];
  const failed = [];

  for (const id of Object.keys(pending.remove)) {
    if (!ID_PATTERN.test(id)) { delete pending.remove[id]; continue; }
    try {
      const opts = pending.remove[id] || {};
      rmrf(path.join(root, id));
      const dataDir = path.join(userData, "plugins", id);
      // A plugin imported before 0.8 lives in its own data folder (plugins/<id>
      // with a manifest.json), so removing it removes that folder.
      const legacy = fs.existsSync(path.join(dataDir, "manifest.json"));
      if (legacy || opts.deleteData) rmrf(dataDir);
      delete registry[id];
      delete pending.remove[id];
      if (readPins(userData).includes(id)) setPinned(userData, id, false);
      applied.push({ id, action: "remove" });
    } catch (err) {
      logger.error(`[PluginDirectory] Couldn't remove "${id}":`, err);
      failed.push({ id, action: "remove", error: err.message || String(err) });
    }
  }

  for (const id of Object.keys(pending.install)) {
    const staged = path.join(root, PENDING_DIR, id);
    if (!ID_PATTERN.test(id) || !fs.existsSync(path.join(staged, "manifest.json"))) {
      delete pending.install[id];
      continue;
    }
    try {
      const dest = path.join(root, id);
      rmrf(dest);
      moveDirSync(staged, dest);
      const info = pending.install[id] || {};
      const fromRepository = info.source === "repository" && typeof info.repository === "string";
      registry[id] = {
        // Only what says it's MSP++'s own, or names its repository, counts as that.
        source: info.source === "directory" ? "directory" : fromRepository ? "repository" : "imported",
        version: typeof info.version === "string" ? info.version : "",
        sha256: typeof info.sha256 === "string" && SHA256_PATTERN.test(info.sha256) ? info.sha256 : "",
        installedAt: new Date().toISOString(),
      };
      // Which repository it came from, and what it needs, kept for when the
      // repository is offline or removed.
      if (fromRepository) {
        Object.assign(registry[id], {
          repository: info.repository,
          repositoryKey: String(info.repositoryKey || ""),
          repositoryName: String(info.repositoryName || ""),
          repositoryUrl: String(info.repositoryUrl || ""),
          requires: Array.isArray(info.requires) ? info.requires : [],
        });
      }
      delete pending.install[id];
      applied.push({ id, action: "install" });
    } catch (err) {
      logger.error(`[PluginDirectory] Couldn't install "${id}":`, err);
      failed.push({ id, action: "install", error: err.message || String(err) });
    }
  }

  try {
    writeRegistry(userData, registry);
    writePending(userData, pending);
    if (Object.keys(pending.install).length === 0) rmrf(path.join(root, PENDING_DIR));
  } catch (err) {
    logger.error("[PluginDirectory] Couldn't save plugin changes:", err);
  }
  return { applied, failed };
}

// Puts a package's files in .pending/<id> and records the change. Replaces any
// earlier staged copy of the same plugin, and cancels a staged removal of it.
// sha256 is the package's, kept in the registry so an install can be traced back.
function stagePackage(userData, files, manifest, source, sha256 = "", extra = {}) {
  const id = manifest.id;
  const root = installedRoot(userData);
  const pendingRoot = path.join(root, PENDING_DIR);
  const tmp = path.join(pendingRoot, `${id}.tmp-${crypto.randomBytes(4).toString("hex")}`);
  const dest = path.join(pendingRoot, id);
  try {
    PluginPackage.writeFiles(files, tmp);
    rmrf(dest);
    moveDirSync(tmp, dest);
  } catch (err) {
    rmrf(tmp);
    throw err;
  }
  const pending = readPending(userData);
  const earlier = pending.install[id];
  pending.install[id] = { version: typeof manifest.version === "string" ? manifest.version : "", source, sha256, ...extra };
  // An import can change "Stay on this version"; keep what it was before the
  // first one still waiting, for Cancel.
  if (source === "imported") {
    pending.install[id].pinnedBefore = earlier && typeof earlier.pinnedBefore === "boolean"
      ? earlier.pinnedBefore : readPins(userData).includes(id);
  }
  delete pending.remove[id];
  writePending(userData, pending);
}

function stageRemove(userData, id, { deleteData = false } = {}) {
  if (!ID_PATTERN.test(id)) throw new Error("Invalid plugin id");
  const pending = readPending(userData);
  if (pending.install[id]) {
    // Removing something not yet installed just cancels the install.
    delete pending.install[id];
    rmrf(path.join(installedRoot(userData), PENDING_DIR, id));
    const installedNow = fs.existsSync(path.join(installedRoot(userData), id, "manifest.json")) ||
      fs.existsSync(path.join(userData, "plugins", id, "manifest.json"));
    if (!installedNow) {
      writePending(userData, pending);
      return { cancelled: true };
    }
  }
  pending.remove[id] = { deleteData: deleteData === true };
  writePending(userData, pending);
  return { cancelled: false };
}

// Undoes a staged change: a staged install/update is dropped, a staged removal kept off.
function cancelPending(userData, id) {
  if (!ID_PATTERN.test(id)) return;
  const pending = readPending(userData);
  const staged = pending.install[id];
  delete pending.install[id];
  delete pending.remove[id];
  rmrf(path.join(installedRoot(userData), PENDING_DIR, id));
  writePending(userData, pending);
  // Calling off an import also undoes its "Stay on this version" choice.
  if (staged && typeof staged.pinnedBefore === "boolean") setPinned(userData, id, staged.pinnedBefore);
}

// ===================== Plugins that moved out of the app =====================

// Plugins bundled up to 0.7 moved to the directory in 0.8, and the rest after
// 0.8.0 (moved-plugins.json). The first start without them offers to reinstall
// them. A plugin is pre-ticked when there are signs it was in use: a setting
// changed from its default, a saved API key, a data file, one of its site's
// hosts in the open tabs or the settings, (alsoIf) another moved plugin that
// was in use, or (onByDefault) it was on for everyone and wasn't turned off.
// A new install has nothing to reinstall, so it gets nothing back.
//
//   moved          moved-plugins.json "plugins"
//   settings       the raw settings.json object
//   pluginsConfig  plugins-config.json ({ id: false } for plugins turned off)
//   installedIds   ids loaded now (bundled or installed)
//   handled        ids already offered (moved-handled.json)
//   tabsText       open-tabs.json as text, for hosts
//   existingInstall  false on the very first start (no settings.json yet)
// Returns [{ id, name, used }] for the plugins still to offer.
function findMovedPlugins({ userData, moved, settings = {}, pluginsConfig = {}, installedIds = [], handled = [], tabsText = "", existingInstall = true }) {
  if (!existingInstall) return [];
  const list = Array.isArray(moved) ? moved : [];
  const settingsText = JSON.stringify(settings || {});
  const usedById = new Map();
  function changedSetting(entry) {
    return Object.entries(entry.settings || {}).some(([key, def]) =>
      Object.prototype.hasOwnProperty.call(settings, key) && JSON.stringify(settings[key]) !== JSON.stringify(def));
  }
  function savedCredential(entry) {
    return (entry.credentials || []).some(name => typeof settings[name + "Encrypted"] === "string" && settings[name + "Encrypted"]);
  }
  function hasDataFile(entry) {
    return (entry.dataFiles || []).some((file) => {
      try {
        return fs.statSync(path.join(userData, "plugins", entry.id, file)).size > 2;
      } catch { return false; }
    });
  }
  function visitedHost(entry) {
    return (entry.hosts || []).some(h => tabsText.includes(h) || settingsText.includes(h));
  }
  for (const entry of list) {
    if (!entry || !ID_PATTERN.test(entry.id)) continue;
    usedById.set(entry.id, pluginsConfig[entry.id] !== false &&
      (entry.onByDefault === true || changedSetting(entry) || savedCredential(entry) || hasDataFile(entry) || visitedHost(entry)));
  }
  for (const entry of list) {
    if (entry && entry.alsoIf && usedById.get(entry.alsoIf) && pluginsConfig[entry.id] !== false) usedById.set(entry.id, true);
  }
  return list
    .filter(e => e && usedById.has(e.id) && !installedIds.includes(e.id) && !handled.includes(e.id))
    .map(e => ({ id: e.id, name: typeof e.name === "string" ? e.name : e.id, used: usedById.get(e.id) }));
}

function readMovedHandled(userData) {
  const list = readJson(path.join(installedRoot(userData), "moved-handled.json"), {}).ids;
  return Array.isArray(list) ? list.filter(id => typeof id === "string") : [];
}

function writeMovedHandled(userData, ids) {
  writeJson(path.join(installedRoot(userData), "moved-handled.json"), { ids: Array.from(new Set(ids)) });
}

// ===================== First-start plugin picker =====================

// With no site plugin installed (a new install, or an update from a version
// that bundled Freshservice), the main window asks which plugins to install.
// "Don't ask again" is kept in installed-plugins/setup.json.

function readSetupState(userData) {
  const s = readJson(path.join(installedRoot(userData), "setup.json"), {});
  return { dontAsk: s.dontAsk === true };
}

function writeSetupState(userData, state) {
  writeJson(path.join(installedRoot(userData), "setup.json"), { dontAsk: state && state.dontAsk === true });
}

// True when the picker should open: no site plugin is installed (on or off)
// and the user hasn't said not to ask.
//   installed  pluginManager.getPluginInfo()
function needsPluginSetup({ installed = [], dontAsk = false }) {
  if (dontAsk) return false;
  return !installed.some(p => p && (p.site || p.category === "Sites"));
}

// ===================== The service =====================

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

// Reads a fetch response's body, giving up (with tooLarge) as soon as it passes
// max bytes, so a server that sends no length, or lies about it, can't make the
// app hold an unbounded download in memory.
async function readLimited(resp, max, tooLarge) {
  const len = Number(resp.headers && typeof resp.headers.get === "function" && resp.headers.get("content-length"));
  if (len && len > max) throw new Error(tooLarge);
  const body = resp.body;
  if (!body || typeof body.getReader !== "function") {
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > max) throw new Error(tooLarge);
    return buf;
  }
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new Error(tooLarge);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

// opts:
//   userData      the app's data folder
//   appVersion    running app version, for minAppVersion
//   getInstalled  () => [{ id, version, source, loaded, ... }] (pluginManager.getPluginInfo)
//   indexUrl      directory index (defaults to the plugin-directory release)
//   fetchImpl     fetch-compatible function
//   getUpdateStage (id) => lowest release stage the user takes updates of that
//                 plugin at (plugin-stages.js updateStageFor); default "beta"
//   hasStageOverride (id) => true when the user picked that stage for this
//                 plugin itself (plugin-stages.js hasOverride)
function createPluginDirectory(opts) {
  const {
    userData,
    appVersion,
    getInstalled = () => [],
    indexUrl = DEFAULT_INDEX_URL,
    fetchImpl = (...args) => fetch(...args),
    logger = console,
    indexTimeoutMs = 20000,
    getUpdateStage = () => PluginStages.DEFAULT_UPDATE_STAGE,
    hasStageOverride = () => false,
    // Off: added repositories are ignored and none can be added.
    repositoriesEnabled = true,
  } = opts;
  const userAgent = "MSP-PP/" + appVersion;

  let index = { plugins: [] };
  let fetchedAt = 0;
  let lastError = "";
  let etag = "";
  let inFlight = null;
  let moved = [];
  const repositories = createRepositories({
    userData,
    officialUrls: [DEFAULT_INDEX_URL, indexUrl],
    fetchImpl,
    readLimited,
    readJson,
    writeJson,
    userAgent,
    logger,
    timeoutMs: indexTimeoutMs,
  });
  // A repository's index, checked like MSP++'s own. Its names go into native
  // dialogs and notices, so none may add lines or reorder text.
  const oneLine = (value) => value.replace(/[\s\p{C}]+/gu, " ").trim();
  const parseRepositoryIndex = (json, url) => parseIndex(json, url, logger).plugins
    .map((p) => Object.assign(p, { name: oneLine(p.name) || p.id, category: oneLine(p.category) }));

  async function fetchIndex() {
    const headers = { "User-Agent": userAgent, Accept: "application/json" };
    if (etag && index.plugins.length) headers["If-None-Match"] = etag;
    // Offline or behind a proxy that never answers, a fetch can hang for
    // minutes; the first-start picker waits on this, so give up sooner.
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("The plugin directory didn't answer. Check the internet connection and try again.")), indexTimeoutMs);
    });
    let resp;
    try {
      resp = await Promise.race([fetchImpl(indexUrl, { headers }), timeout]);
    } finally {
      clearTimeout(timer);
    }
    if (resp.status === 304) return;
    if (resp.status === 404) throw new Error("The plugin directory hasn't been published yet");
    if (!resp.ok) throw new Error(`The plugin directory answered with error ${resp.status}`);
    const text = (await readLimited(resp, MAX_INDEX_BYTES, "The plugin directory's index is too large")).toString("utf8");
    let json;
    try { json = JSON.parse(text); } catch { throw new Error("The plugin directory's index isn't valid JSON"); }
    index = parseIndex(json, indexUrl, logger);
    etag = (resp.headers && typeof resp.headers.get === "function" && resp.headers.get("etag")) || "";
  }

  // Fetches the index (at most one request at a time). Never throws; the error
  // is kept in the state for Settings to show.
  function refresh() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        await fetchIndex();
        fetchedAt = Date.now();
        lastError = "";
      } catch (err) {
        lastError = err.message || String(err);
        logger.warn("[PluginDirectory] Index fetch failed:", lastError);
      } finally {
        inFlight = null;
      }
      return getState();
    })();
    return inFlight;
  }

  function installedMap() {
    const map = new Map();
    for (const p of getInstalled() || []) {
      // getPluginInfo lists only the copy that loaded for each id.
      if (p && p.id && !map.has(p.id)) map.set(p.id, p);
    }
    return map;
  }

  // One index entry with what's installed and what's waiting for restart.
  function describeEntry(e, installed, pending, pins) {
    const have = installed.get(e.id) || null;
    const compatible = !e.minAppVersion || compareVersions(appVersion, e.minAppVersion) >= 0;
    let status = "available";
    if (have) status = compareVersions(e.version, have.version) > 0 ? "update" : "installed";
    if (!compatible && status !== "installed") status = "incompatible";
    // An update below the stage the user takes updates at is still listed
    // (and can be installed by hand from Browse), but isn't counted in
    // `updates`, so it isn't announced or installed automatically.
    let updateStage = PluginStages.DEFAULT_UPDATE_STAGE;
    try { updateStage = PluginStages.normalizeStage(getUpdateStage(e.id)); } catch { /* default */ }
    let stageOverride = false;
    try { stageOverride = hasStageOverride(e.id) === true; } catch { /* none */ }
    // Without a choice of the user's own for this plugin, a version at the
    // stage they already run is never held back. A deprecated copy says
    // nothing about the stages they're happy with.
    const atInstalledStage = Boolean(have) && !stageOverride && have.deprecated !== true &&
      PluginStages.meetsStage(e.stage, have.stage);
    const belowUpdateStage = status === "update" && !atInstalledStage &&
      !PluginStages.meetsStage(e.stage, updateStage);
    let pendingAction = "";
    if (pending.remove[e.id]) pendingAction = "remove";
    else if (pending.install[e.id]) pendingAction = have ? "update" : "install";
    return Object.assign({}, e, {
      status,
      compatible,
      installedVersion: have ? have.version || "" : "",
      installedSource: have ? have.source || "" : "",
      installedStage: have ? PluginStages.normalizeStage(have.stage) : "",
      updateStage,
      belowUpdateStage,
      // Held back because the plugin moved to a less finished stage than the
      // copy they have (which may itself be below their update stage).
      stageDropped: belowUpdateStage && !stageOverride && have.deprecated !== true,
      pinned: pins.includes(e.id),
      pendingAction,
      pendingVersion: pending.install[e.id] ? pending.install[e.id].version || "" : "",
    });
  }

  // Where the copy of a plugin that will be there after the next start came
  // from: { source, repository, repositoryKey }.
  function origin(id, pending, registry) {
    return pending.install[id] || registry[id] || {};
  }

  function fromRepository(info, repo) {
    // By the key alone (acceptRepositoryKey moves installs to a new one), so a
    // key that was replaced owns nothing.
    return info.source === "repository" && info.repositoryKey === repo.fingerprint;
  }

  // Every added repository with its plugins (x- ids, so never MSP++'s own).
  function describeRepositories(installed, pending, pins) {
    const registry = readRegistry(userData);
    return (repositoriesEnabled ? repositories.list() : []).map((repo) => {
      const { entries, error, fetchedAt, keyChange } = repositories.state(repo.id);
      const plugins = entries.map((e) => {
        const p = describeEntry(e, installed, pending, pins);
        const have = installed.has(e.id) || pending.install[e.id];
        // A repository only updates what was installed from it.
        if (have && !fromRepository(origin(e.id, pending, registry), repo)) p.status = "elsewhere";
        return Object.assign(p, { repositoryId: repo.id, blockedReason: "" });
      });
      return {
        id: repo.id,
        url: repo.url,
        name: repo.name,
        homepage: repo.homepage,
        fingerprint: repo.fingerprint,
        added: repo.added,
        error,
        fetchedAt,
        keyChange: keyChange ? { fingerprint: keyChange.fingerprint } : null,
        plugins,
      };
    });
  }

  // { [plugin id]: { name, address } } for plugins installed from a repository,
  // for backups. The address is the one used now, or at install once removed.
  function repositorySources() {
    const added = repositories.list();
    return Object.fromEntries(Object.entries(readRegistry(userData))
      .filter(([, info]) => info.source === "repository")
      .map(([id, info]) => {
        const repo = added.find(r => fromRepository(info, r));
        return [id, { name: repo ? repo.name : info.repositoryName || "",
          address: repo ? repo.url : info.repositoryUrl || "" }];
      }));
  }

  function removedFrom(installed, pending, repos) {
    // Switched off, none are listed, which isn't the same as removed.
    if (!repositoriesEnabled) return [];
    const registry = readRegistry(userData);
    return [...installed.keys()]
      .map(id => [id, origin(id, pending, registry)])
      .filter(([, info]) => info.source === "repository" && !repos.some(r => fromRepository(info, r)))
      .map(([id, info]) => ({ id, repositoryName: String(info.repositoryName || "") }));
  }

  // The directory merged with what's installed and what's waiting for restart.
  // `plugins` and `updates` are MSP++'s own only; other developers' are in
  // `repositories` and `repositoryUpdates`, which nothing installs by itself.
  function getState() {
    const installed = installedMap();
    const pending = readPending(userData);
    const pins = readPins(userData);
    const plugins = index.plugins.map(e => describeEntry(e, installed, pending, pins));
    // An update that would have to bring along a plugin that's pinned or held
    // back isn't automatic either; its card says why.
    const context = { plugins, installed, pending, pins };
    for (const p of plugins) {
      const blocked = p.status === "update" && !p.pendingAction
        ? planInstall([p.id], context, true).blocked[0] : null;
      p.blockedReason = blocked ? blocked.message : "";
    }
    const repos = describeRepositories(installed, pending, pins);
    for (const repo of repos) {
      for (const p of repo.plugins) {
        if (p.status !== "update" || p.pendingAction) continue;
        const blocked = planInstall([p.id], repositoryContext(repo, context), false).blocked[0];
        p.blockedReason = blocked ? blocked.message : "";
      }
    }
    // A plugin set to stay on its version isn't counted, announced or
    // installed automatically; "Update Anyway" installs it by id.
    const updates = plugins.filter(p => p.status === "update" && !p.pendingAction && !p.belowUpdateStage && !p.pinned &&
      !p.blockedReason);
    return {
      indexUrl,
      fetchedAt,
      error: lastError,
      plugins,
      updates: updates.map(p => Object.assign({ id: p.id, name: p.name, version: p.version, installedVersion: p.installedVersion, stage: p.stage },
        p.changelog ? { changelog: p.changelog } : {})),
      // Updates waiting for a version at the user's update stage.
      heldBack: plugins.filter(p => p.belowUpdateStage && !p.pendingAction && !p.pinned)
        .map(p => ({ id: p.id, name: p.name, version: p.version, stage: p.stage, installedVersion: p.installedVersion, updateStage: p.updateStage })),
      // Those of them to tell the user about (the plugin's stage went down).
      stageDropped: plugins.filter(p => p.stageDropped && !p.pendingAction && !p.pinned)
        .map(p => ({ id: p.id, name: p.name, version: p.version, stage: p.stage, installedVersion: p.installedVersion })),
      pinned: pins,
      repositories: repos,
      repositoriesEnabled,
      // Installed from a repository that isn't added any more: kept, not updated.
      fromRemovedRepositories: removedFrom(installed, pending, repos),
      // Not from a repository whose key has changed, until that's accepted.
      repositoryUpdates: repos.filter(r => !r.keyChange).flatMap(r => r.plugins
        .filter(p => p.status === "update" && p.compatible && !p.pendingAction && !p.belowUpdateStage && !p.pinned &&
          !p.blockedReason)
        .map(p => Object.assign({ repositoryId: r.id, repository: r.name, id: p.id, name: p.name, version: p.version,
          installedVersion: p.installedVersion, stage: p.stage }, p.changelog ? { changelog: p.changelog } : {}))),
      pending: {
        install: Object.keys(pending.install),
        remove: Object.keys(pending.remove),
      },
      // Moved plugins still to offer, minus any already staged for install.
      // A deprecated plugin isn't offered again.
      moved: moved.filter(m => !pending.install[m.id] && !installed.has(m.id) &&
        !index.plugins.some(p => p.id === m.id && p.deprecated)).map(m => Object.assign({}, m, {
        available: index.plugins.some(p => p.id === m.id),
      })),
    };
  }

  function setMoved(list) {
    moved = Array.isArray(list) ? list.slice() : [];
  }

  // The moved-plugins offer was answered (reinstalled or declined): don't ask again.
  function dismissMoved(ids) {
    const done = Array.isArray(ids) ? ids.filter(id => typeof id === "string" && ID_PATTERN.test(id)) : moved.map(m => m.id);
    writeMovedHandled(userData, readMovedHandled(userData).concat(done));
    moved = moved.filter(m => !done.includes(m.id));
  }

  // The version of a plugin that will be there after the next start, or null.
  function versionAfterRestart(id, installed, pending) {
    if (pending.remove[id]) return null;
    if (pending.install[id]) return pending.install[id].version || "";
    return installed.has(id) ? installed.get(id).version || "" : null;
  }

  // The [id, version] pairs of an entry's minPluginVersions that the copy of the
  // other plugin (installed, or waiting for restart) is too old for. A plugin
  // that isn't installed is never too old: minPluginVersions doesn't install it.
  function tooOld(entry, installed, pending) {
    return Object.entries(entry.minPluginVersions).filter(([id, min]) => {
      const have = versionAfterRestart(id, installed, pending);
      return have !== null && compareVersions(have, min) < 0;
    });
  }

  // What installing `ids` takes. `context` is { plugins (index entries; with
  // getState's fields when automatic), installed, pending, pins }. With
  // `automatic`, nothing pinned or below the user's update stage is brought along.
  // Returns { order (entries, requirements first), missing (ids not in the
  // directory), blocked: [{ id (requested), message }] }.
  function planInstall(ids, { plugins, installed, pending, pins, foreign = () => false }, automatic) {
    const byId = new Map(plugins.map(p => [p.id, p]));
    const order = [];
    const visiting = new Set();
    const missing = [];

    // Why `dep` can't be brought up to `min` for `entry`, or "".
    function refusal(entry, depId, min) {
      const dep = byId.get(depId);
      const have = versionAfterRestart(depId, installed, pending);
      const name = dep ? dep.name : (installed.get(depId) || {}).name || depId;
      const needs = `${entry.name} needs ${name} ${min} or later`;
      // Asked for by name as well: the user's own choice, pinned or not.
      const asked = ids.includes(depId);
      if (pins.includes(depId) && !asked) return `${needs}, but it’s set to stay on ${have}.`;
      if (!asked && foreign(depId)) return `${needs}, and version ${have} was installed from somewhere else.`;
      if (!dep || compareVersions(dep.version, min) < 0) return `${needs}, which isn’t in the plugin directory.`;
      if (dep.minAppVersion && compareVersions(appVersion, dep.minAppVersion) < 0) {
        return `${needs}, which needs MSP++ ${dep.minAppVersion}.`;
      }
      if (automatic && !asked) {
        const staged = pending.install[depId];
        if (staged && staged.source === "imported") return `${needs}, but version ${have} you imported is waiting for restart.`;
        if (dep.belowUpdateStage) {
          return `${needs}, which is below your update stage. Updating ${entry.name} yourself updates ${name} too.`;
        }
      }
      return "";
    }

    // Adds `id` and what it needs to `order`. Returns "" or why it can't be.
    function visit(id, isRequirement) {
      if (order.includes(id) || visiting.has(id)) return "";
      if (isRequirement && (installed.has(id) || pending.install[id]) && !pending.remove[id]) return "";
      const entry = byId.get(id);
      if (!entry) { missing.push(id); return ""; }
      const stale = tooOld(entry, installed, pending);
      for (const [depId, min] of stale) {
        const why = refusal(entry, depId, min);
        if (why) return why;
      }
      visiting.add(id);
      let why = "";
      for (const [depId] of stale) why = why || visit(depId, false);
      for (const r of entry.requires) why = why || visit(r, true);
      visiting.delete(id);
      if (!why) order.push(id);
      return why;
    }

    const blocked = [];
    for (const id of ids) {
      const before = order.length;
      const message = visit(id, false);
      if (message) {
        order.length = before;
        blocked.push({ id, message });
      }
    }
    return { order: order.map(id => byId.get(id)), missing, blocked };
  }

  // What planInstall sees for a repository's plugin: that repository's entries
  // and MSP++'s own, never another repository's.
  function repositoryContext(repo, { plugins, installed, pending, pins }) {
    const registry = readRegistry(userData);
    return {
      plugins: plugins.filter(p => !p.id.startsWith(THIRD_PARTY_PREFIX)).concat(repo.plugins),
      installed,
      pending,
      pins,
      // A repository never replaces what came from somewhere else: another
      // repository's plugin, or the user's own imported copy of one of ours.
      foreign: (id) => (id.startsWith(THIRD_PARTY_PREFIX)
        ? !fromRepository(origin(id, pending, registry), repo)
        : (pending.install[id] || installed.get(id) || {}).source === "imported"),
    };
  }

  // The ids to install for `ids`, with everything they require, in an order where
  // requirements come first. Already-installed requirements are left out, unless
  // they're older than minPluginVersions asks for.
  function resolveInstallSet(ids, { automatic = false } = {}) {
    return planInstall(ids, {
      plugins: automatic ? getState().plugins : index.plugins,
      installed: installedMap(),
      pending: readPending(userData),
      pins: readPins(userData),
    }, automatic);
  }

  async function download(entry) {
    const mismatch = `${entry.name} didn't match the ${entry.repository ? "repository" : "directory"}'s checksum, so it wasn't installed`;
    const check = (buf) => {
      if (buf.length !== entry.size || sha256(buf) !== entry.sha256) throw new Error(mismatch);
      return buf;
    };
    // A repository's redirects are checked one by one.
    if (entry.repository) return check(await repositories.fetchBytes(entry.url, entry.size, mismatch));
    const resp = await fetchImpl(entry.url, { headers: { "User-Agent": userAgent } });
    if (!resp.ok) throw new Error(`Download of ${entry.name} failed (error ${resp.status})`);
    // entry.size is at most MAX_PACKAGE_BYTES (parseIndex); a longer download can't match.
    return check(await readLimited(resp, entry.size, mismatch));
  }

  // Downloads, checks and stages one directory entry.
  // With respectPins (updateAll), a plugin pinned while it downloaded is left
  // alone and null is returned.
  async function stageEntry(entry, respectPins, replaceId = "") {
    if (entry.minAppVersion && compareVersions(appVersion, entry.minAppVersion) < 0) {
      throw new Error(`${entry.name} needs MSP++ ${entry.minAppVersion} or newer`);
    }
    const buf = await download(entry);
    const { manifest, files } = PluginPackage.readPackage(buf);
    if (manifest.id !== entry.id) throw new Error(`${entry.name}'s package is for a different plugin ("${manifest.id}")`);
    if (manifest.version !== entry.version) {
      throw new Error(`${entry.name}'s package is version ${manifest.version}, not ${entry.version}`);
    }
    if (readPins(userData).includes(entry.id)) {
      // A pinned import waiting for restart is the version the user chose, so
      // nothing from the directory replaces it (setup picker, restore).
      const staged = readPending(userData).install[entry.id];
      if (staged && staged.source === "imported") return null;
      if (respectPins && installedMap().has(entry.id)) return null;
    }
    const repo = entry.repository ? checkStillAllowed(entry, replaceId) : null;
    stagePackage(userData, files, manifest, repo ? "repository" : "directory", entry.sha256, repo
      ? { repository: repo.id, repositoryKey: repo.fingerprint, repositoryName: repo.name,
          repositoryUrl: repo.url, requires: entry.requires }
      : {});
    return { id: entry.id, name: entry.name, version: entry.version };
  }

  // Why `entry` can't go in because a minimum isn't met, not counting plugins
  // later in `order` than `at`, or null.
  function unmetError(entry, order, at) {
    const unmet = tooOld(entry, installedMap(), readPending(userData))
      .find(([id]) => !order.slice(at + 1).some(e => e.id === id));
    if (!unmet) return null;
    const other = order.find(e => e.id === unmet[0]);
    return { id: entry.id, message:
      `${entry.name} wasn't installed because it needs ${other ? other.name : unmet[0]} ${unmet[1]} or later` };
  }

  // A download takes a while: before staging a repository's plugin, check again
  // that the repository is still there and unchanged, and that nothing from
  // somewhere else was installed meanwhile. Returns the repository now.
  function checkStillAllowed(entry, replaceId) {
    const repo = repositories.find(entry.repository.id);
    const refuse = (why) => new Error(`${why}, so ${entry.name} wasn't installed`);
    if (!repo) throw refuse(`${entry.repository.name} was removed`);
    if (repositories.state(repo.id).keyChange) throw refuse(`${repo.name}'s signing key changed`);
    const pending = readPending(userData);
    const there = pending.install[entry.id] || installedMap().has(entry.id);
    if (there && entry.id !== replaceId && !fromRepository(origin(entry.id, pending, readRegistry(userData)), repo)) {
      throw refuse(`${entry.name} is installed from somewhere else`);
    }
    return repo;
  }

  // Installs (or updates) the given plugins and anything they require. Changes
  // take effect at the next start. Returns { success, staged, error }.
  // Asking for a plugin by id installs it even if it's set to stay on its version.
  async function install(ids, { respectPins = false } = {}) {
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every(id => typeof id === "string" && ID_PATTERN.test(id))) {
      return { success: false, staged: [], error: "Invalid plugin id" };
    }
    if (!index.plugins.length) await refresh();
    // respectPins marks an automatic install (updateAll).
    return stagePlan(ids, resolveInstallSet(ids, { automatic: respectPins }), respectPins);
  }

  // Downloads and stages what planInstall worked out for the requested `ids`.
  async function stagePlan(ids, { order, missing, blocked }, respectPins = false, replaceId = "") {
    if (missing.length) {
      return { success: false, staged: [], error: `Not in the plugin directory: ${missing.join(", ")}` };
    }
    // One failure doesn't stop the rest: each plugin is staged on its own, and
    // the ones that failed are named so they can be tried again.
    const staged = [];
    const errors = blocked.slice();
    for (const [i, entry] of order.entries()) {
      const needs = entry.requires.filter(r => errors.some(e => e.id === r));
      if (needs.length) {
        errors.push({ id: entry.id, message: `${entry.name} wasn't installed because a plugin it needs failed` });
        continue;
      }
      // A minimum that isn't met by now, and can't be by a later download (only
      // plugins naming each other come in that order).
      const unmet = unmetError(entry, order, i);
      if (unmet) {
        errors.push(unmet);
        continue;
      }
      try {
        // A plugin brought along wasn't asked for, so a pin on it is respected.
        const done = await stageEntry(entry, respectPins || !ids.includes(entry.id), replaceId);
        if (done) staged.push(done);
      } catch (err) {
        errors.push({ id: entry.id, message: err.message || String(err) });
      }
    }
    // Take back out anything whose minimum still isn't met (two plugins naming
    // each other, or a pin during a download) or that now lacks a plugin it
    // requires. Repeated, because taking one out can leave another short.
    for (let again = true; again;) {
      again = false;
      for (const done of staged.slice()) {
        const entry = order.find(e => e.id === done.id);
        const gone = entry.requires.some(r => errors.some(e => e.id === r) &&
          versionAfterRestart(r, installedMap(), readPending(userData)) === null);
        const problem = unmetError(entry, order, order.length) ||
          (gone ? { id: entry.id, message: `${entry.name} wasn't installed because a plugin it needs failed` } : null);
        if (!problem) continue;
        cancelPending(userData, done.id);
        staged.splice(staged.indexOf(done), 1);
        errors.push(problem);
        again = true;
      }
    }
    if (errors.length) {
      return { success: false, staged, error: errors.map(e => e.message).join("; ") };
    }
    return { success: true, staged, error: "" };
  }

  async function updateAll() {
    const ids = getState().updates.filter(u => {
      const e = index.plugins.find(p => p.id === u.id);
      return e && (!e.minAppVersion || compareVersions(appVersion, e.minAppVersion) >= 0);
    }).map(u => u.id);
    if (ids.length === 0) return { success: true, staged: [], error: "" };
    return install(ids, { respectPins: true });
  }

  // Installs or updates a repository's plugin, with what it needs from the same
  // repository or MSP++'s directory. A copy installed from somewhere else is
  // only replaced when the user said so (replace).
  async function installFromRepository(repoId, id, { replace = false, expect } = {}) {
    const failed = (error) => ({ success: false, staged: [], error });
    const planned = await planRepositoryInstall(repoId, id, { replace });
    if (planned.error) return failed(planned.error);
    // What the user was asked about, when they were.
    if (expect && planKey(planned.items) !== expect) {
      return failed(`${planned.repository.name} changed. Try again.`);
    }
    return stagePlan([id], planned.plan, false, replace === true ? id : "");
  }

  const planKey = (items) => items.map((i) => `${i.id}@${i.version}#${i.sha256}`).join(",");

  // What installFromRepository would stage, saving nothing: { error } or
  // { repository: { id, name, url }, plugin, items, key, plan }. items:
  // { id, name, version, sha256, stage, deprecated, repository (false: MSP++'s
  // directory), isNew (nothing from this repository is installed under the id) }.
  async function planRepositoryInstall(repoId, id, { replace = false } = {}) {
    const failed = (error) => ({ error });
    if (typeof id !== "string" || !ID_PATTERN.test(id)) return failed("Invalid plugin id");
    if (!index.plugins.length) await refresh();
    const state = getState();
    const repo = state.repositories.find(r => r.id === repoId);
    if (!repo) return failed("That repository isn't added");
    if (repo.keyChange) return failed(`${repo.name}'s signing key has changed. Accept the new one first.`);
    const plugin = repo.plugins.find(p => p.id === id);
    if (!plugin) return failed(`${repo.name} has no plugin "${id}"`);
    if (plugin.status === "elsewhere" && replace !== true) {
      return failed(`${plugin.name} is installed from somewhere else`);
    }
    const from = { id: repo.id, name: repo.name, fingerprint: repo.fingerprint };
    const context = repositoryContext(repo, {
      plugins: index.plugins, installed: installedMap(), pending: readPending(userData), pins: readPins(userData),
    });
    context.plugins = context.plugins.map(p => (p.repositoryId === repo.id ? Object.assign({}, p, { repository: from }) : p));
    const plan = planInstall([id], context, false);
    if (plan.missing.length) return failed(`Not in the plugin directory: ${plan.missing.join(", ")}`);
    const installed = installedMap();
    const registry = readRegistry(userData);
    const pending = readPending(userData);
    const items = plan.order.map((e) => ({
      id: e.id,
      name: e.name,
      version: e.version,
      sha256: e.sha256,
      stage: e.stage,
      deprecated: e.deprecated === true,
      repository: Boolean(e.repository),
      isNew: !(installed.has(e.id) && fromRepository(origin(e.id, pending, registry), repo)),
    }));
    return {
      repository: { id: repo.id, name: repo.name, url: repo.url },
      plugin: { id: plugin.id, name: plugin.name, replaces: plugin.status === "elsewhere" },
      items,
      key: planKey(items),
      plan,
    };
  }

  // Forgets a repository. Its plugins stay, without updates; a download from it
  // still waiting for restart is dropped.
  function removeRepository(repoId) {
    const repo = repositories.list().find(r => r.id === repoId);
    if (!repo) return { success: false, error: "That repository isn't added" };
    for (const [id, info] of Object.entries(readPending(userData).install)) {
      if (fromRepository(info, repo)) cancelPending(userData, id);
    }
    repositories.remove(repoId);
    return { success: true, error: "" };
  }

  // The user accepted a repository's new key. What was installed from it moves
  // to the new key with it; the old one then owns nothing.
  function acceptRepositoryKey(repoId, fingerprint) {
    const before = repositories.find(repoId);
    repositories.acceptKey(repoId, fingerprint);
    const registry = readRegistry(userData);
    const pending = readPending(userData);
    for (const info of Object.values(registry).concat(Object.values(pending.install))) {
      if (fromRepository(info, before)) info.repositoryKey = fingerprint;
    }
    writeRegistry(userData, registry);
    writePending(userData, pending);
  }

  // Imports a .mspplugin file (buffer) or a plugin folder (path) chosen by the
  // user. confirm(info) is asked first, with what the package is and what it would
  // replace, and nothing is staged unless it resolves true:
  //   info = { id, name, version, replaces: { name, version, source } | null,
  //            older, pinned }
  // (older: a newer version is installed or in the directory). It may resolve
  // { pin: boolean } instead of true, which also sets "Stay on this version".
  // Returns { id, name, version }, or { cancelled: true }.
  async function importPackage({ buffer, folder, confirm }) {
    let buf;
    if (buffer) buf = buffer;
    else if (folder) buf = PluginPackage.packFolder(folder);
    else throw new Error("Nothing to import");
    const { manifest, files } = PluginPackage.readPackage(buf);
    if (manifest.minAppVersion && compareVersions(appVersion, manifest.minAppVersion) < 0) {
      throw new Error(`This plugin needs MSP++ ${manifest.minAppVersion} or newer`);
    }
    const name = cleanText(manifest.name, 80) || manifest.id;
    const version = typeof manifest.version === "string" ? manifest.version.slice(0, 40) : "";
    const have = installedMap().get(manifest.id);
    const info = {
      id: manifest.id,
      name,
      version,
      replaces: have ? { name: have.name || have.id, version: have.version || "", source: have.source || "" } : null,
      pinned: readPins(userData).includes(manifest.id),
    };
    const listed = index.plugins.find(p => p.id === manifest.id);
    info.older = [have, listed].some(p => p && compareVersions(p.version, version) > 0);
    const answer = typeof confirm === "function" ? await confirm(info) : false;
    if (answer !== true && !(answer && typeof answer.pin === "boolean")) return { cancelled: true };
    stagePackage(userData, files, manifest, "imported", sha256(buf));
    if (answer !== true) {
      const before = readPending(userData).install[info.id].pinnedBefore;
      setPinned(userData, info.id, answer.pin);
      const pending = readPending(userData);
      pending.install[info.id].pinnedBefore = before;
      writePending(userData, pending);
    }
    return { id: info.id, name, version };
  }

  // Removes an installed (not bundled) plugin at the next start.
  function remove(id, { deleteData = false } = {}) {
    const have = installedMap().get(id);
    const pending = readPending(userData);
    if (!have && !pending.install[id]) return { success: false, error: "That plugin isn't installed" };
    if (have && have.source === "bundled") return { success: false, error: "Bundled plugins can be turned off, not removed" };
    // Others that need this one (by the directory's requires lists).
    // Repository plugins' requirements were kept when they were installed, so
    // this works with the repository offline or removed.
    const registry = readRegistry(userData);
    const recorded = Object.entries(registry).concat(Object.entries(pending.install))
      .filter(([, info]) => info.source === "repository" && Array.isArray(info.requires) && info.requires.includes(id))
      .map(([other]) => ({ id: other, name: (installedMap().get(other) || {}).name || other }));
    const neededBy = [...new Map(index.plugins.filter(p => p.requires.includes(id)).concat(recorded)
      .filter(p => installedMap().has(p.id) && !pending.remove[p.id])
      .map(p => [p.id, p.name])).values()];
    const result = stageRemove(userData, id, { deleteData });
    // Nothing left to hold when only a waiting install was called off.
    if (result.cancelled) setPinned(userData, id, false);
    return { success: true, cancelled: result.cancelled, neededBy };
  }

  return {
    refresh,
    getState,
    install,
    updateAll,
    previewRepository: async (address) => {
      if (!repositoriesEnabled) throw new Error("Plugin repositories aren't available in this copy of MSP++");
      return repositories.preview(address, parseRepositoryIndex);
    },
    addRepository: (token) => repositories.add(token),
    removeRepository,
    acceptRepositoryKey,
    refreshRepositories: (onChange) => (repositoriesEnabled
      ? repositories.refresh(parseRepositoryIndex, onChange) : Promise.resolve()),
    planRepositoryInstall,
    installFromRepository,
    repositorySources,
    importPackage,
    remove,
    cancel: (id) => cancelPending(userData, id),
    setPinned: (id, pinned) => setPinned(userData, id, pinned),
    setMoved,
    dismissMoved,
    resolveInstallSet,
  };
}

module.exports = {
  DEFAULT_INDEX_URL,
  INSTALLED_DIR,
  PENDING_DIR,
  compareVersions,
  parseVersion,
  VERSION_PATTERN,
  parseIndex,
  readRegistry,
  readPending,
  readPins,
  setPinned,
  applyPending,
  migrateLegacyImports,
  moveDirSync,
  cleanupStaleTemp,
  stagePackage,
  stageRemove,
  cancelPending,
  findMovedPlugins,
  readMovedHandled,
  readSetupState,
  writeSetupState,
  needsPluginSetup,
  createPluginDirectory,
};
