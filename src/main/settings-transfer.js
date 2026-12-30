"use strict";

// Settings export and import: moves app and plugin settings (bookmarks, canned
// responses, home page, theme and so on) to another PC as one JSON file.
//
// API keys are only written to a password-encrypted export, and only when the
// person ticks them (credential-transfer.js, backup-crypto.js). "settings"
// never holds one: keys are stored encrypted with the OS (Windows DPAPI or the
// macOS keychain), which ties them to this user on this computer, and plain
// text doesn't belong in a file people email and leave in Downloads. In an
// encrypted export they sit under "credentials"; an unencrypted file's
// "credentials" are ignored. On import, keys already saved on the receiving PC
// are kept as they are.
//
// Plugin data (Note Backup's saved notes, say) is only in the file when the
// person ticks it on export. It sits under "pluginData", keyed by plugin ID,
// and each plugin reads its own part back (api.registerTransferData).
//
// "sounds" is the notification sound files the person added, when ticked:
// [{ id, name, ext, data }] with data in base64. It is optional too.
//
// "pluginDetails" describes the installed plugins (name, version, where each
// came from, and whether it had an API key saved, never the key) so a restore on
// a new PC can install them. "openTabs" is the tab list, when ticked. Both are
// optional, so the format version stays 1.

const Profiles = require("../shared/profiles");
const credentialTransfer = require("./credential-transfer");
const soundLibrary = require("./sound-library");
const { isCustomId } = require("../shared/notification-sounds");

const EXPORT_KIND = "msp-pp-settings";
const FORMAT_VERSION = 1;
// Notes can make an export large; settings alone are a few hundred KB at most.
const MAX_IMPORT_BYTES = 200 * 1024 * 1024;
// An encrypted file is base64, a third larger than the export inside it.
const MAX_ENCRYPTED_BYTES = 280 * 1024 * 1024;
const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

// Keys that describe this install rather than the person's preferences.
const MACHINE_KEYS = new Set(["dismissedReleaseVersion", "openLinksFromApps", "linkOtherBrowser", "linkHandBack"]);
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_OPEN_TABS = 500;
const MAX_URL = 4096;
const PLUGIN_SOURCES = new Set(["bundled", "directory", "repository", "imported"]);

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// True for a stored credential and everything tied to it. Plugins declare
// credentials by name ("fsApiKey"); the encrypted copy, the "is set" flag and
// the details a key is bound to ("fsApiKeyHost", "aiApiKeyEndpoint") all share
// that name as a prefix. Any "...Encrypted" key is treated as a secret too, in
// case it belongs to a plugin that isn't installed here.
function isSecretKey(key, credentialFields) {
  if (/Encrypted$/.test(key)) return true;
  return (credentialFields || []).some((c) => key.startsWith(c.plain));
}

function isExportableKey(key, credentialFields) {
  return !UNSAFE_KEYS.has(key) && !MACHINE_KEYS.has(key) && !isSecretKey(key, credentialFields);
}

function validPluginId(id) {
  return typeof id === "string" && !UNSAFE_KEYS.has(id) && PLUGIN_ID_PATTERN.test(id);
}

function text(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function oneLine(value, max) {
  return text(value, max).replace(/[\s\p{C}]+/gu, " ");
}

// { [id]: { name, version, source, hasKey, repository? } }, known fields only.
function cleanPluginDetails(details) {
  const out = {};
  for (const [id, d] of Object.entries(isPlainObject(details) ? details : {})) {
    if (!validPluginId(id) || !isPlainObject(d)) continue;
    out[id] = {
      name: text(d.name, 80) || id,
      version: text(d.version, 40),
      source: PLUGIN_SOURCES.has(d.source) ? d.source : "",
      hasKey: d.hasKey === true,
    };
    // Where to add it from again. Shown on the restore screen, never added.
    if (out[id].source === "repository" && isPlainObject(d.repository)) {
      out[id].repository = { name: oneLine(d.repository.name, 80), address: oneLine(bareAddress(d.repository.address), 500) };
    }
  }
  return out;
}

// pluginDetails for the installed plugins. plugins: pluginManager.getPluginInfo().
// Only whether a key is saved is recorded, never the key.
// repositories: pluginDirectory.repositorySources().
function describePlugins(rawSettings, plugins, credentialFields, repositories = {}) {
  const raw = isPlainObject(rawSettings) ? rawSettings : {};
  const details = {};
  for (const p of plugins || []) {
    if (!p || !validPluginId(p.id)) continue;
    const own = new Set(p.credentials || []);
    const hasKey = (credentialFields || []).some((c) => own.has(c.plain) &&
      typeof raw[c.encrypted] === "string" && raw[c.encrypted] !== "");
    details[p.id] = { name: p.name, version: p.version, source: p.source, hasKey, repository: repositories[p.id] };
  }
  return cleanPluginDetails(details);
}

// Without a user name, password, query or "#": a signed link's secret must not
// end up in a backup.
function bareAddress(address) {
  try {
    const url = new URL(address);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

// What Import Settings says about the backup's repository plugins that aren't
// installed or waiting to be. It never installs them.
//   installed  pluginManager.getPluginInfo()
//   pending    ids waiting for a restart
//   added      addresses of the repositories added here
function repositoryPluginLines(details, { installed, pending, added, enabled = true }) {
  const here = new Set((installed || []).map((p) => p.id).concat(pending || []));
  const known = new Set((added || []).map(bareAddress));
  const toAdd = [];
  const toInstall = [];
  for (const [id, d] of Object.entries(details || {})) {
    if (d.source !== "repository" || here.has(id)) continue;
    const address = (d.repository && d.repository.address) || "";
    if (address && known.has(address)) toInstall.push(d.name);
    else toAdd.push(d.name + (address ? " (" + address + ")" : ""));
  }
  const lines = [];
  const addFirst = enabled ? "add it in Settings first" : "this copy of MSP++ can't add one";
  if (toAdd.length) lines.push("From another repository: " + addFirst + ": " + toAdd.join(", ") + ".");
  if (toInstall.length) lines.push("From a repository you've added: install from Browse: " + toInstall.join(", ") + ".");
  return lines;
}

const TOKEN_PARAMS = ["access_token", "id_token", "code"];

// The address without a user name, password or sign-in token; unchanged when it
// has none of them. "code" is a sign-in code only next to "state" or
// "session_state"; on its own it's an ordinary part of many addresses.
function withoutSecrets(address) {
  let url;
  try { url = new URL(address); } catch { return address; }
  let changed = Boolean(url.username || url.password);
  url.username = "";
  url.password = "";
  const strip = (params) => {
    const signIn = params.has("state") || params.has("session_state");
    const found = TOKEN_PARAMS.filter((n) => params.has(n) && (n !== "code" || signIn));
    found.forEach((n) => params.delete(n));
    return found.length > 0;
  };
  if (strip(url.searchParams)) changed = true;
  // Some sign-ins hand the token back after the "#".
  if (/(^#|&)(access_token|id_token|code)=/.test(url.hash)) {
    const rest = new URLSearchParams(url.hash.slice(1));
    if (strip(rest)) {
      url.hash = rest.toString();
      changed = true;
    }
  }
  return changed ? url.href : address;
}

// [{ url, pinned, profile? }]: http and https only, at most MAX_OPEN_TABS. Also
// takes the plain strings old versions saved. Back/Forward history and the
// like are dropped.
function cleanOpenTabs(tabs) {
  const out = [];
  for (const entry of Array.isArray(tabs) ? tabs : []) {
    if (out.length >= MAX_OPEN_TABS) break;
    const url = typeof entry === "string" ? entry : entry && entry.url;
    if (typeof url !== "string" || url.length > MAX_URL) continue;
    try {
      const protocol = new URL(url).protocol;
      if (protocol !== "http:" && protocol !== "https:") continue;
    } catch { continue; }
    const tab = { url: withoutSecrets(url), pinned: Boolean(entry && entry.pinned === true) };
    if (entry && Profiles.isProfileId(entry.profile)) tab.profile = entry.profile;
    out.push(tab);
  }
  return out;
}

// { [id]: { label, data } }. Each plugin checks its own data when it imports
// it; here only the shape.
function cleanPluginData(pluginData) {
  const out = {};
  for (const [id, part] of Object.entries(isPlainObject(pluginData) ? pluginData : {})) {
    if (!validPluginId(id) || !isPlainObject(part) || part.data === undefined) continue;
    out[id] = { label: text(part.label, 60) || id, data: part.data };
  }
  return out;
}

// [{ id, name, ext, data }], shape and size only: the sound library checks the
// file itself when it imports one (sound-library.js).
function cleanSounds(sounds) {
  const out = [];
  const seen = new Set();
  const maxData = Math.ceil(soundLibrary.MAX_FILE_BYTES / 3) * 4;
  for (const s of Array.isArray(sounds) ? sounds : []) {
    if (out.length >= soundLibrary.MAX_SOUNDS) break;
    if (!isPlainObject(s) || !isCustomId(s.id) || seen.has(s.id)) continue;
    if (!soundLibrary.EXTENSIONS.includes(s.ext) || typeof s.data !== "string" || !s.data || s.data.length > maxData) continue;
    seen.add(s.id);
    out.push({ id: s.id, name: soundLibrary.cleanName(s.name) || "Sound", ext: s.ext, data: s.data });
  }
  return out;
}

// { [id]: enabled }.
function cleanPluginStates(plugins) {
  const out = {};
  for (const [id, enabled] of Object.entries(isPlainObject(plugins) ? plugins : {})) {
    if (validPluginId(id) && typeof enabled === "boolean") out[id] = enabled;
  }
  return out;
}

// rawSettings: settings.json as saved. plugins: pluginManager.getPluginInfo().
// pluginData (optional): { [pluginId]: { label, data } }, the plugin data to include.
// extras (optional): { openTabs, credentials, sounds }; credentials only for an export
// that will be encrypted.
function buildSettingsExport(rawSettings, plugins, credentialFields, appVersion, now, pluginData, extras = {}) {
  const settings = {};
  for (const [key, value] of Object.entries(isPlainObject(rawSettings) ? rawSettings : {})) {
    if (isExportableKey(key, credentialFields)) settings[key] = value;
  }
  const pluginStates = {};
  for (const p of plugins || []) {
    if (p && typeof p.id === "string" && typeof p.enabled === "boolean") pluginStates[p.id] = p.enabled;
  }
  const out = {
    kind: EXPORT_KIND,
    formatVersion: FORMAT_VERSION,
    appVersion: String(appVersion || ""),
    exportedAt: (now || new Date()).toISOString(),
    settings,
    plugins: pluginStates,
  };
  const details = describePlugins(rawSettings, plugins, credentialFields, extras.repositories);
  if (Object.keys(details).length) out.pluginDetails = details;
  const openTabs = cleanOpenTabs(extras.openTabs);
  if (openTabs.length) out.openTabs = openTabs;
  const sounds = cleanSounds(extras.sounds);
  if (sounds.length) out.sounds = sounds;
  const data = cleanPluginData(pluginData);
  if (Object.keys(data).length) out.pluginData = data;
  const credentials = credentialTransfer.clean(extras.credentials);
  if (Object.keys(credentials).length) out.credentials = credentials;
  return out;
}

// Reads an export file's text. Returns { ok: true, data } with secrets and
// unsafe keys already removed, or { ok: false, error } with a message to show.
function parseSettingsExport(text, credentialFields, { encrypted = false } = {}) {
  if (typeof text !== "string") return { ok: false, error: "The file couldn't be read." };
  if (Buffer.byteLength(text, "utf-8") > MAX_IMPORT_BYTES) {
    return { ok: false, error: "The file is too large to be an MSP++ settings export." };
  }
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, error: "The file isn't an MSP++ settings export (it isn't valid JSON)." };
  }
  if (!isPlainObject(parsed) || parsed.kind !== EXPORT_KIND || !isPlainObject(parsed.settings)) {
    return { ok: false, error: "The file isn't an MSP++ settings export." };
  }
  if (typeof parsed.formatVersion !== "number" || parsed.formatVersion > FORMAT_VERSION) {
    return { ok: false, error: "This export was made by a newer version of MSP++. Update MSP++ on this PC and try again." };
  }
  const settings = {};
  for (const [key, value] of Object.entries(parsed.settings)) {
    if (isExportableKey(key, credentialFields)) settings[key] = value;
  }
  return {
    ok: true,
    data: {
      appVersion: typeof parsed.appVersion === "string" ? parsed.appVersion.slice(0, 20) : "",
      exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt.slice(0, 40) : "",
      settings,
      plugins: cleanPluginStates(parsed.plugins),
      pluginDetails: cleanPluginDetails(parsed.pluginDetails),
      openTabs: cleanOpenTabs(parsed.openTabs),
      sounds: cleanSounds(parsed.sounds),
      pluginData: cleanPluginData(parsed.pluginData),
      // Only from a file that was encrypted: keys in a plain file are dropped.
      credentials: encrypted ? credentialTransfer.clean(parsed.credentials) : {},
    },
  };
}

// The settings to save after an import: the file's settings replace this PC's,
// except for the credentials (and what they're tied to) and install-specific
// keys, which stay as they are here. Settings the file doesn't have (those of a
// plugin the exporting PC didn't have, say) keep their value here: resetting
// them could, for example, shorten Note Backup's retention and delete snapshots.
function mergeImportedSettings(existingRaw, importedSettings, credentialFields) {
  const result = {};
  for (const [key, value] of Object.entries(isPlainObject(existingRaw) ? existingRaw : {})) {
    if (!UNSAFE_KEYS.has(key)) result[key] = value;
  }
  for (const [key, value] of Object.entries(importedSettings || {})) {
    if (isExportableKey(key, credentialFields)) result[key] = value;
  }
  return result;
}

// Settings from `watched` ([{ key, label }]) that the import would set to a
// different value than this PC has: [{ key, label, display }], display being the
// new value as text for the import prompt. A setting being cleared ("", false,
// null) isn't listed, since turning something off is never the risk.
function sensitiveChanges(existingRaw, importedSettings, watched) {
  const out = [];
  const existing = isPlainObject(existingRaw) ? existingRaw : {};
  const imported = isPlainObject(importedSettings) ? importedSettings : {};
  const seen = new Set();
  for (const w of watched || []) {
    if (!w || typeof w.key !== "string" || UNSAFE_KEYS.has(w.key) || seen.has(w.key)) continue;
    seen.add(w.key);
    if (!Object.prototype.hasOwnProperty.call(imported, w.key)) continue;
    const value = imported[w.key];
    if (value === "" || value === false || value === null || value === undefined) continue;
    if (JSON.stringify(value) === JSON.stringify(existing[w.key])) continue;
    const display = value === true ? "on" : typeof value === "string" ? value : JSON.stringify(value);
    // Both are shown in a native dialog, so neither may add lines to it.
    out.push({ key: w.key, label: oneLine(String(w.label || w.key), 80), display: oneLine(display, 200) });
  }
  return out;
}

// Plugins whose on/off state the import changes: [{ id, enabled }].
function pluginChanges(currentPlugins, importedPlugins) {
  const changes = [];
  for (const [id, enabled] of Object.entries(importedPlugins || {})) {
    const current = (currentPlugins || []).find((p) => p.id === id);
    // A plugin that isn't installed here counts as on (the default), so an
    // "off" for it is still saved and applies if it's installed later.
    const currentlyEnabled = current ? current.enabled !== false : true;
    if (currentlyEnabled !== enabled) changes.push({ id, enabled, installed: Boolean(current) });
  }
  return changes;
}

// A label used mid-sentence: "Saved notes" → "saved notes", but "AI Assistant
// chats" stays as it is.
function inSentence(label) {
  return /^[A-Z][A-Z]/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1);
}

// The status line after an import: what each plugin said it did with its data,
// and the parts nothing here could take. results from pluginManager.importTransferData.
// skipped: ids not started this time (start-recovery.js).
function describeDataImport(results, pluginData, skipped = new Set()) {
  const lines = [];
  for (const r of results || []) {
    const label = r.label || (pluginData && pluginData[r.id] && pluginData[r.id].label) || r.id;
    if (r.ok) lines.push(r.message || label + " imported.");
    else if (r.label) lines.push("Couldn't import " + inSentence(label) + (r.message ? ": " + r.message : "."));
    else if (skipped.has(r.id)) lines.push("Didn't import " + inSentence(label) + ": its plugin wasn't started this time. Restart MSP++, then use Import Settings in Settings > Backup & Help with the same file.");
    else lines.push("Didn't import " + inSentence(label) + ": install and turn on the plugin it belongs to (" + r.id + "), restart MSP++, then use Import Settings in Settings > Backup & Help with the same file.");
  }
  return lines;
}

function defaultExportFileName(now, encrypted = false) {
  const d = now || new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `MSP++ settings ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}${encrypted ? " (encrypted)" : ""}.json`;
}

// A copy of settings without any plain-text credential (c.plain, such as
// "fsApiKey"), so settings.json never holds a key whatever the code path.
// The encrypted copy, "set" flag and bindings stay. Returns { clean, stripped }
// where stripped lists the names that were removed (names only, never values).
function stripPlaintextCredentials(settings, credentialFields) {
  const clean = Object.assign({}, settings);
  const stripped = [];
  for (const c of credentialFields || []) {
    if (typeof clean[c.plain] === "string" && clean[c.plain]) {
      stripped.push(c.plain);
      delete clean[c.plain];
    }
  }
  return { clean, stripped };
}

// The exact setting names that belong to the given credentials: the four names
// derived from each ("fsApiKey", "...Encrypted", "...Set", "...Remove") plus the
// bindings its plugin declared ("credentialBindings"). Never matches by prefix,
// so an unrelated setting such as "fsApiKeyboardShortcut" is left alone.
function credentialSettingNames(names, credentialFields) {
  const out = new Set();
  const wanted = new Set(names || []);
  for (const c of credentialFields || []) {
    if (!wanted.has(c.plain)) continue;
    for (const k of [c.plain, c.encrypted, c.flag, c.remove]) out.add(k);
    for (const k of c.bindings || []) out.add(k);
  }
  return out;
}

module.exports = {
  stripPlaintextCredentials,
  credentialSettingNames,
  EXPORT_KIND,
  FORMAT_VERSION,
  MAX_IMPORT_BYTES,
  MAX_ENCRYPTED_BYTES,
  isSecretKey,
  buildSettingsExport,
  parseSettingsExport,
  describePlugins,
  repositoryPluginLines,
  cleanOpenTabs,
  cleanSounds,
  cleanPluginData,
  cleanPluginDetails,
  mergeImportedSettings,
  pluginChanges,
  sensitiveChanges,
  describeDataImport,
  inSentence,
  defaultExportFileName,
};
