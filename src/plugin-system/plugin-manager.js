"use strict";

const path = require("path");
const fs = require("fs");
const fsp = fs.promises;
const { EventEmitter } = require("events");
const { pathToFileURL } = require("url");

const { version: APP_VERSION } = require("../../package.json");
const SiteColors = require("../shared/site-colors");
const PluginDirectory = require("./plugin-directory");
const PluginCategories = require("../shared/plugin-categories");
const PluginStages = require("../shared/plugin-stages");
const NotificationSounds = require("../shared/notification-sounds");
const safeFile = require("../main/safe-file");
const WindowsHello = require("../main/windows-hello");
const WindowsPasskey = require("../main/windows-passkey");
const WindowsSso = require("../main/windows-sso");
const PrivateClipboard = require("../main/private-clipboard");
const Logger = require("../main/logger");

const pluginBus = new EventEmitter();
pluginBus.setMaxListeners(100);

// All IPC channels registered by plugins — checked at handle() time to prevent duplicates.
const registeredChannels = new Set();

// Absolute renderer script paths collected during initPlugins.
const rendererScripts = [];

// Settings-window scripts collected during initPlugins: { id, path }.
const settingsScripts = [];

// Absolute stylesheet paths collected during initPlugins (loaded in both windows).
const pluginStylesheets = [];

// Merged default settings from all loaded plugins — filled during initPlugins.
const _pluginDefaultSettings = {};
// Settings validators from plugins — each { pluginId, fn }.
const _pluginValidators = [];
// Settings transformers from plugins — each { pluginId, fn } — called before writing to disk.
const _settingsTransformers = [];
// Settings migrators from plugins — each { pluginId, fn } — mutate raw parsed object in-place.
const _migrators = [];

// All plugins discovered during initPlugins (including disabled and failed).
const _discoveredPlugins = [];
// Credential settings declared in plugin manifests ("credentials": ["myApiKey"]).
// Collected from disabled plugins too, so their stored keys stay protected.
const _credentialFields = [];
const CREDENTIAL_NAME_PATTERN = /^[a-z][A-Za-z0-9]{0,40}$/;
const CREDENTIAL_BINDING_PATTERN = /^[a-z][A-Za-z0-9]{0,60}$/;
const MAX_CREDENTIAL_BINDINGS = 5;
// Settings a plugin wants pointed out before a settings import changes them
// (manifest "sensitiveSettings": { "settingName": "Label shown to the user" }),
// such as one that sends page loads to another host. { key, label, pluginId }.
const _sensitiveSettings = [];
const MAX_SENSITIVE_SETTINGS = 10;
const MAX_NOTIFICATION_SOUNDS = 10;

// Plugin data that can ride along in a settings export (api.registerTransferData),
// such as Note Backup's saved notes: pluginId → { label, exportData, importData }.
// Only plugins that are on and loaded register, so only their data is offered.
const _transferProviders = new Map();
// Plugins whose stored credential only they can read (api.registerCredentialTransfer):
// credential name → { pluginId, exportCredential, importCredential }.
const _credentialTransfers = new Map();

// Sites declared by loaded plugins in their manifests ("site": { ... }) — see docs/sites.md.
// Core uses them for the things it has to do before any page loads: the home page
// default, the user-agent override and which sign-in popups open as real windows.
const _sites = [];
const MAX_SITE_HOSTS = 20;
// A bare domain such as "freshservice.com" or "eu.myconnectwise.net": matches that
// host and every subdomain of it. No scheme, port, path or wildcard.
const SITE_HOST_PATTERN = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

// Extra hosts plugins add to their own site at run time (api.setSiteHosts), e.g. the
// address of a self-hosted server from a setting: pluginId → [host]. Unlike manifest
// hosts these match exactly (no subdomains) and may be a single label or an IPv4
// address. Checked against the loaded sites when read (siteExtraHosts), because a
// plugin's site block is only recorded after its init() has run.
const _siteHostRequests = new Map();
const MAX_EXTRA_SITE_HOSTS = 10;
const EXTRA_SITE_HOST_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
// Called with no arguments whenever a plugin changes its extra hosts (main.js
// re-installs the user-agent override).
let _siteHostsListener = null;
// api.fetch: set by main.js (src/main/plugin-fetch.js).
let _pluginFetch = null;
function setPluginFetch(fn) { _pluginFetch = typeof fn === "function" ? fn : null; }

// Plugin enable/disable config: { "plugin-id": false } — only entries for disabled plugins.
// Missing key = enabled by default.
let _pluginsConfig = {};
let _pluginsConfigFile = null;

// Absolute path to the userData directory (set during initPlugins).
let _userData = null;

// Live copy of settings — updated on each save-settings call.
let _currentSettings = {};

// Menu contributions from plugins: { label, accelerator?, click }
const _menuContributions = [];
const MAX_MENU_ITEMS = 10;

// Callback to rebuild the app menu with plugin contributions.
let _rebuildMenu = null;

// Host redirects asked for by plugins (api.setHostRedirects): pluginId → [{ from, to }].
// Checked against the loaded sites when read (getHostRedirects), because a plugin's
// site block is only recorded after its init() has run.
const _hostRedirectRequests = new Map();
const MAX_HOST_REDIRECTS = 10;
// Sign-in and identity hosts no plugin may redirect away from, whatever its
// settings say: a redirect from one of these could hand a sign-in page to
// someone else's site. Matches the host and its subdomains.
const PROTECTED_REDIRECT_SOURCES = [
  "microsoftonline.com", "microsoft.com", "live.com", "windows.net", "microsoftonline.us",
  "office.com", "office365.com", "msauth.net", "msftauth.net",
  "google.com", "googleapis.com", "apple.com", "icloud.com",
  "okta.com", "oktapreview.com", "duosecurity.com", "onelogin.com", "auth0.com",
  "pingidentity.com", "pingone.com", "jumpcloud.com", "github.com",
];
// Called with no arguments whenever a plugin changes its redirects (main.js re-installs them).
let _hostRedirectsListener = null;

// ===================== Semver helpers =====================

// Same rules as the plugin directory (including the optional fourth part).
function semverLt(a, b) {
  return PluginDirectory.compareVersions(a, b) < 0;
}

// ===================== Config persistence =====================

async function loadPluginsConfig() {
  if (!_pluginsConfigFile) return;
  // A damaged file falls back to plugins-config.json.bak (the last good save).
  try {
    const res = await safeFile.readJsonFile(_pluginsConfigFile);
    _pluginsConfig = res.value && typeof res.value === "object" && !Array.isArray(res.value) ? res.value : {};
  } catch {
    _pluginsConfig = {};
  }
}

async function savePluginsConfig() {
  if (!_pluginsConfigFile) return;
  try {
    await safeFile.writeJsonWithBackup(_pluginsConfigFile, _pluginsConfig);
  } catch (err) {
    console.error("[PluginManager] Failed to save plugins config:", err);
  }
}

// ===================== Sites =====================

// Validates a manifest "site" block. Returns a clean copy, or null (with a warning)
// when the block is unusable.
function parseSiteManifest(pluginId, site) {
  if (site === undefined) return null;
  if (!site || typeof site !== "object" || Array.isArray(site)) {
    console.warn(`[PluginManager] Plugin "${pluginId}" has an invalid "site" block — ignored`);
    return null;
  }
  const hosts = [];
  for (const h of Array.isArray(site.hosts) ? site.hosts : []) {
    const host = typeof h === "string" ? h.trim().toLowerCase() : "";
    if (!SITE_HOST_PATTERN.test(host)) {
      console.warn(`[PluginManager] Plugin "${pluginId}" site host "${h}" is not a bare domain — skipped`);
      continue;
    }
    if (!hosts.includes(host) && hosts.length < MAX_SITE_HOSTS) hosts.push(host);
  }
  let defaultUrl = "";
  if (typeof site.defaultUrl === "string" && site.defaultUrl.length <= 2048) {
    try {
      const u = new URL(site.defaultUrl);
      if (u.protocol === "https:" || u.protocol === "http:") defaultUrl = u.href;
    } catch { /* invalid — left empty */ }
  }
  const name = typeof site.name === "string" && site.name.trim() ? site.name.trim().slice(0, 60) : pluginId;
  return {
    pluginId,
    name,
    shortName: typeof site.shortName === "string" && site.shortName.trim() ? site.shortName.trim().slice(0, 20) : name,
    hosts,
    defaultUrl,
    chromeUserAgent: site.chromeUserAgent === true,
    color: SiteColors.normalizeColor(site.color),
  };
}

// True when hostname is one of the site's hosts or a subdomain of one.
function hostMatchesSite(hostname, site) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  return site.hosts.some(h => host === h || host.endsWith("." + h));
}

// The extra hosts (api.setSiteHosts) each loaded site actually gets: pluginId → [host].
// A plugin without a site block gets none, a host on another plugin's site hosts is
// skipped (so a plugin can't take over another site), and the first plugin to
// claim a host keeps it.
function siteExtraHosts() {
  const out = new Map();
  const taken = new Set();
  for (const [pluginId, hosts] of _siteHostRequests) {
    if (!_sites.some(si => si.pluginId === pluginId)) continue;
    const mine = [];
    for (const host of hosts) {
      if (taken.has(host)) continue;
      if (_sites.some(si => si.pluginId !== pluginId && hostMatchesSite(host, si))) {
        console.warn(`[PluginManager] Plugin "${pluginId}" extra site host "${host}" belongs to another site — skipped`);
        continue;
      }
      taken.add(host);
      mine.push(host);
    }
    if (mine.length) out.set(pluginId, mine);
  }
  return out;
}

// A copy of a site for callers, with its current extra hosts.
function siteWithExtraHosts(site, extra) {
  return Object.assign({}, site, {
    hosts: site.hosts.slice(),
    extraHosts: (extra.get(site.pluginId) || []).slice(),
  });
}

function setSiteHostsListener(fn) {
  _siteHostsListener = typeof fn === "function" ? fn : null;
}

// ===================== Host redirects =====================

// Pairs a plugin may actually use: both hosts bare domains, `to` on one of that
// plugin's own site hosts, and `from` on nobody's site hosts (so a plugin can't
// take over another site, or redirect its own pages in a loop), and not a
// sign-in host (PROTECTED_REDIRECT_SOURCES).
function validHostRedirects(pluginId) {
  const own = _sites.find(si => si.pluginId === pluginId);
  if (!own) return [];
  const extraHosts = [].concat(...siteExtraHosts().values());
  const out = [];
  for (const r of _hostRedirectRequests.get(pluginId) || []) {
    if (hostMatchesSite(r.from, { hosts: PROTECTED_REDIRECT_SOURCES })) {
      console.warn(`[PluginManager] Plugin "${pluginId}" redirect from "${r.from}" is a sign-in host — skipped`);
      continue;
    }
    if (_sites.some(si => hostMatchesSite(r.from, si)) || extraHosts.includes(r.from)) {
      console.warn(`[PluginManager] Plugin "${pluginId}" redirect from "${r.from}" is a site host — skipped`);
      continue;
    }
    if (!hostMatchesSite(r.to, own)) {
      console.warn(`[PluginManager] Plugin "${pluginId}" redirect to "${r.to}" is not one of its site hosts — skipped`);
      continue;
    }
    out.push({ from: r.from, to: r.to, pluginId });
  }
  return out;
}

// [{ from, to, pluginId }] for every loaded plugin. The first plugin to claim a
// `from` host keeps it.
function getHostRedirects() {
  const out = [];
  for (const pluginId of _hostRedirectRequests.keys()) {
    for (const r of validHostRedirects(pluginId)) {
      if (!out.some(o => o.from === r.from)) out.push(r);
    }
  }
  return out;
}

function setHostRedirectsListener(fn) {
  _hostRedirectsListener = typeof fn === "function" ? fn : null;
}

// The address to send a page load to instead of `url`, or null to leave it alone.
// Only the host changes (to https, without a port or credentials); path, query and
// fragment are kept. Only exact host matches redirect, not subdomains.
function redirectUrlFor(url, redirects) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  const r = (redirects || []).find(x => x.from === host);
  if (!r) return null;
  u.protocol = "https:";
  u.username = "";
  u.password = "";
  u.port = "";
  u.hostname = r.to;
  return u.href;
}

// ===================== Plugin API factory =====================

function buildPluginApi(pluginId, ipcMain) {
  const dataDir = path.join(_userData, "plugins", pluginId);

  return Object.freeze({
    handle(action, asyncFn) {
      if (!/^[a-z0-9_-]+$/i.test(action)) {
        console.warn(`[Plugin:${pluginId}] Skipped handle("${action}"): invalid action name`);
        return;
      }
      const channel = `plugin:${pluginId}:${action}`;
      if (registeredChannels.has(channel)) {
        console.warn(`[Plugin:${pluginId}] Duplicate handler for "${action}" — skipped`);
        return;
      }
      registeredChannels.add(channel);
      ipcMain.handle(channel, async (_event, data) => {
        try {
          return await asyncFn(data);
        } catch (err) {
          console.error(`[Plugin:${pluginId}] Error in handler "${action}":`, err);
          throw err;
        }
      });
    },

    // Fire-and-forget messages from renderer code (pluginAPI.send). Unlike handle(),
    // nothing is returned, but the message is still delivered while the window is
    // closing, so fn can save state synchronously during beforeunload.
    onMessage(action, fn) {
      if (!/^[a-z0-9_-]+$/i.test(action) || typeof fn !== "function") {
        console.warn(`[Plugin:${pluginId}] Skipped onMessage("${action}"): invalid action name or handler`);
        return;
      }
      const channel = `plugin-msg:${pluginId}:${action}`;
      if (registeredChannels.has(channel)) {
        console.warn(`[Plugin:${pluginId}] Duplicate message handler for "${action}" — skipped`);
        return;
      }
      registeredChannels.add(channel);
      ipcMain.on(channel, (_event, data) => {
        try { fn(data); } catch (err) {
          console.error(`[Plugin:${pluginId}] Error in message handler "${action}":`, err);
        }
      });
    },

    // Publishes an event to main-process plugins (api.on), e.g. note:saved.
    emit(eventName, data) {
      if (typeof eventName !== "string" || !eventName) return;
      pluginBus.emit(eventName, data);
    },

    on(eventName, fn) {
      pluginBus.on(eventName, function (data) {
        try { fn(data); } catch (err) {
          console.error(`[Plugin:${pluginId}] Error in event "${eventName}":`, err);
        }
      });
    },

    getDataPath() {
      fs.mkdirSync(dataDir, { recursive: true });
      return dataDir;
    },

    getSettings() {
      return Object.freeze(Object.assign({}, _currentSettings));
    },

    addMenuItem(opts) {
      if (!opts || typeof opts.label !== "string") return;
      if (_menuContributions.length >= MAX_MENU_ITEMS) {
        console.warn(`[Plugin:${pluginId}] Menu item limit (${MAX_MENU_ITEMS}) reached`);
        return;
      }
      _menuContributions.push({
        label: opts.label,
        accelerator: opts.accelerator || undefined,
        click: typeof opts.click === "function" ? opts.click : () => {},
        pluginId,
      });
      if (_rebuildMenu) _rebuildMenu(_menuContributions);
    },

    log(...args) {
      console.log(`[Plugin:${pluginId}]`, ...args);
    },

    async encryptCredential(plaintext) {
      if (typeof plaintext !== "string" || !plaintext) return null;
      try {
        const electron = require("electron");
        // Never written to the log file, whatever a plugin logs (logger.js).
        Logger.getShared().addSecret(plaintext);
        if (!(await electron.safeStorage.isAsyncEncryptionAvailable())) return null;
        return (await electron.safeStorage.encryptStringAsync(plaintext)).toString("base64");
      } catch { return null; }
    },

    // Windows Hello (app 0.8.5+): sign a challenge with this plugin's own
    // Windows Hello key after face, fingerprint or PIN. See windows-hello.js.
    windowsHello: WindowsHello.getShared().forPlugin(pluginId),

    // Security-key passkeys (next app release after 0.8.13): a secret from a
    // FIDO2 key such as a YubiKey, after its PIN. See windows-passkey.js.
    windowsPasskey: WindowsPasskey.getShared().forPlugin(pluginId),

    // Windows device sign-on (app 0.8.6+): sends Windows' proof that this PC is
    // registered with Entra ID to Microsoft sign-in pages in one of the plugin's
    // "persist:" sessions, as Edge does, so "compliant device" Conditional Access
    // lets sign-in through. The plugin never sees the proof. See windows-sso.js.
    windowsSso: WindowsSso.getShared().forPlugin(pluginId),

    // Private clipboard (app 0.8.9+): clipboard.writePrivate(text) copies text
    // Windows keeps out of clipboard history and cloud sync (password
    // managers do this); elsewhere it copies normally. See private-clipboard.js.
    clipboard: PrivateClipboard.getShared(),

    // Network requests through Chromium's stack (app 0.9.0+): the Windows proxy
    // (PAC/WPAD) and certificate store, like the tabs, and no tab cookies. A
    // plugin that also runs on older apps falls back to Node's fetch when
    // api.fetch is missing. See src/main/plugin-fetch.js.
    fetch(url, init) {
      if (!_pluginFetch) return Promise.reject(new Error("Network requests aren't available"));
      return _pluginFetch(pluginId, url, init);
    },

    async decryptCredential(encrypted) {
      if (typeof encrypted !== "string" || !encrypted) return null;
      try {
        const electron = require("electron");
        if (!(await electron.safeStorage.isAsyncEncryptionAvailable())) return null;
        const { result: plaintext } = await electron.safeStorage.decryptStringAsync(Buffer.from(encrypted, "base64"));
        Logger.getShared().addSecret(plaintext);
        return plaintext;
      } catch { return null; }
    },

    // Sends page loads (top-level GET navigations) on one host to another, keeping
    // the path, query and fragment, e.g. a company alias of a helpdesk to its real
    // host. Each call replaces this plugin's list; [] turns them off. `to` must be
    // on this plugin's site hosts. API calls made with fetch() in main.js are not
    // affected.
    setHostRedirects(list) {
      const clean = [];
      for (const r of Array.isArray(list) ? list : []) {
        const from = r && typeof r.from === "string" ? r.from.trim().toLowerCase() : "";
        const to = r && typeof r.to === "string" ? r.to.trim().toLowerCase() : "";
        if (!SITE_HOST_PATTERN.test(from) || !SITE_HOST_PATTERN.test(to) || from === to) {
          console.warn(`[Plugin:${pluginId}] setHostRedirects: skipped invalid pair ${JSON.stringify(r)}`);
          continue;
        }
        if (clean.length >= MAX_HOST_REDIRECTS) break;
        if (!clean.some(c => c.from === from)) clean.push({ from, to });
      }
      if (clean.length) _hostRedirectRequests.set(pluginId, clean);
      else _hostRedirectRequests.delete(pluginId);
      if (_hostRedirectsListener) {
        try { _hostRedirectsListener(); } catch (err) {
          console.error("[PluginManager] Host redirect listener threw:", err);
        }
      }
    },

    // Adds hosts to this plugin's own site (its manifest "site" block) at run time,
    // e.g. a self-hosted server's address from a setting. Pages on them get what
    // the manifest hosts get from core: the Chrome user agent (when the site asks
    // for it) and sign-in popups as real windows. Each call replaces this plugin's
    // list; [] removes them. Exact hosts only, not their subdomains.
    setSiteHosts(list) {
      const clean = [];
      for (const h of Array.isArray(list) ? list : []) {
        const host = typeof h === "string" ? h.trim().toLowerCase() : "";
        if (!EXTRA_SITE_HOST_PATTERN.test(host)) {
          console.warn(`[Plugin:${pluginId}] setSiteHosts: skipped invalid host ${JSON.stringify(h)}`);
          continue;
        }
        if (clean.length >= MAX_EXTRA_SITE_HOSTS) break;
        if (!clean.includes(host)) clean.push(host);
      }
      if (clean.length) _siteHostRequests.set(pluginId, clean);
      else _siteHostRequests.delete(pluginId);
      // A host that became a site host can no longer be redirected, so both are refreshed.
      for (const listener of [_siteHostsListener, _hostRedirectsListener]) {
        if (!listener) continue;
        try { listener(); } catch (err) {
          console.error("[PluginManager] Site hosts listener threw:", err);
        }
      }
    },

    // Offers this plugin's data (saved notes, say) as an optional part of
    // Settings → Backup & Help → Export Settings. exportData() returns something JSON
    // can hold; importData(data) gets it back on the other PC (it must check
    // everything: the file may have been edited) and returns a short sentence
    // saying what it did. One registration per plugin; a later call replaces it.
    //   applyAtStart  import at the next start, before the main window opens (for
    //                 data a page script holds in memory and would save over).
    //                 Only register with it when api.transferAtStart is true.
    //   onByDefault   ticked on export unless the person unticks it.
    transferAtStart: true,
    registerTransferData(opts) {
      const label = opts && typeof opts.label === "string" ? opts.label.trim().slice(0, 60) : "";
      if (!label || typeof opts.exportData !== "function" || typeof opts.importData !== "function") {
        console.warn(`[Plugin:${pluginId}] registerTransferData: needs a label, exportData and importData`);
        return;
      }
      _transferProviders.set(pluginId, {
        label, exportData: opts.exportData, importData: opts.importData,
        applyAtStart: opts.applyAtStart === true, onByDefault: opts.onByDefault === true,
      });
    },

    // Lets API keys go into an encrypted settings export when the stored value
    // isn't a single key from encryptCredential. exportCredential(stored) returns
    // JSON data with the plain secrets (and optionally leftOut: how many it
    // couldn't read). importCredential(data, currentStored) checks everything,
    // encrypts, keeps what this PC already has, and returns
    // { encrypted, bindings, added, kept, dropped }. A plugin with an ordinary
    // key can give only isBound(bindings): whether they tie it to a server.
    // Only for the plugin's own manifest credentials.
    registerCredentialTransfer(opts) {
      const record = _discoveredPlugins.find((p) => p.id === pluginId);
      const name = opts && opts.name;
      const isFn = (f) => typeof f === "function";
      const moves = Boolean(opts) && isFn(opts.exportCredential) && isFn(opts.importCredential);
      if (!record || !record.credentials.includes(name) || !(moves || isFn(opts.isBound))) {
        console.warn(`[Plugin:${pluginId}] registerCredentialTransfer: needs one of its own credentials, and exportCredential with importCredential, or isBound`);
        return;
      }
      _credentialTransfers.set(name, {
        pluginId,
        exportCredential: moves ? opts.exportCredential : undefined,
        importCredential: moves ? opts.importCredential : undefined,
        isBound: isFn(opts.isBound) ? opts.isBound : undefined,
      });
    },

    registerSettingsTransformer(fn) {
      if (typeof fn !== "function") {
        console.warn(`[Plugin:${pluginId}] registerSettingsTransformer: argument must be a function`);
        return;
      }
      _settingsTransformers.push({ pluginId, fn });
    },
  });
}

// ===================== Plugin loading =====================

// Resolves a manifest-supplied relative path and validates it stays within pluginDir.
// Returns the absolute path, or null if the entry attempts to escape the directory.
function safePluginPath(pluginDir, entry) {
  if (!entry || typeof entry !== "string") return null;
  const resolved = path.resolve(pluginDir, entry);
  const base = pluginDir.endsWith(path.sep) ? pluginDir : pluginDir + path.sep;
  return resolved.startsWith(base) ? resolved : null;
}

async function loadPlugin(pluginDir, source, ipcMain, repositoryName = "", skipThirdParty = false) {
  // Parse manifest
  let manifest;
  try {
    const raw = await fsp.readFile(path.join(pluginDir, "manifest.json"), "utf-8");
    manifest = JSON.parse(raw);
  } catch {
    console.warn(`[PluginManager] Skipping "${pluginDir}": missing or invalid manifest.json`);
    return;
  }

  // Validate id
  if (!manifest.id || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(manifest.id)) {
    console.warn(`[PluginManager] Skipping "${pluginDir}": invalid or missing id`);
    return;
  }

  const id = manifest.id;
  const enabled = _pluginsConfig[id] !== false;

  // Record discovery before attempting to load
  const record = {
    id,
    name: manifest.name || id,
    version: manifest.version || "",
    description: manifest.description || "",
    category: PluginCategories.normalizeCategory(manifest.category),
    stage: PluginStages.normalizeStage(manifest.stage),
    // A deprecated plugin's last version (plugin-stages.js), and what replaces it.
    deprecated: PluginStages.isDeprecated(manifest.stage),
    replacedBy: PluginStages.isDeprecated(manifest.stage) && typeof manifest.replacedBy === "string" &&
      /^[a-z0-9][a-z0-9_-]{0,62}$/.test(manifest.replacedBy) && manifest.replacedBy !== id ? manifest.replacedBy : "",
    source,         // "bundled" | "directory" | "repository" | "imported" (a file, folder or unknown source)
    repositoryName, // the repository it was installed from
    dir: pluginDir,
    enabled,
    loaded: false,
    loadError: null,
    skipped: false, // not started after two failed starts (start-recovery.js)
    credentials: [],
    hasSettings: typeof manifest.settings === "string" && manifest.settings.length > 0,
    notificationSounds: parseNotificationSounds(manifest, id),
    site: null,
    replacesBundled: "",
  };
  _discoveredPlugins.push(record);

  const credentials = Array.isArray(manifest.credentials) ? manifest.credentials : [];
  for (const name of credentials) {
    if (typeof name !== "string" || !CREDENTIAL_NAME_PATTERN.test(name)) {
      console.warn(`[PluginManager] Plugin "${id}" declares an invalid credential name — skipped`);
      continue;
    }
    record.credentials.push(name);
    let field = _credentialFields.find(c => c.plain === name);
    if (!field) {
      field = { plain: name, encrypted: name + "Encrypted", flag: name + "Set", remove: name + "Remove", bindings: [] };
      _credentialFields.push(field);
    }
    // "credentialBindings": { "myApiKey": ["myApiKeyHost"] } lists the other
    // settings tied to a credential, so removing the plugin's data deletes them
    // by exact name (app 0.9.0+).
    const declared = manifest.credentialBindings && typeof manifest.credentialBindings === "object" && !Array.isArray(manifest.credentialBindings)
      ? manifest.credentialBindings[name] : null;
    if (Array.isArray(declared)) {
      for (const b of declared.slice(0, MAX_CREDENTIAL_BINDINGS)) {
        // Must start with the credential's own name, so a plugin can't make
        // removal delete core settings or another plugin's.
        if (typeof b !== "string" || !CREDENTIAL_BINDING_PATTERN.test(b) || !b.startsWith(name)) {
          console.warn(`[PluginManager] Plugin "${id}" declares an invalid binding for "${name}" — skipped`);
          continue;
        }
        // Never another credential's own setting: removing one plugin's data must not touch it.
        const ownNames = credentials.filter(n => typeof n === "string").flatMap(n => [n, n + "Encrypted", n + "Set", n + "Remove"]);
        const isCredentialName = ownNames.includes(b)
          || _credentialFields.some(c => [c.plain, c.encrypted, c.flag, c.remove].includes(b));
        if (isCredentialName) {
          console.warn(`[PluginManager] Plugin "${id}" binding "${b}" is a credential setting — skipped`);
          continue;
        }
        if (!field.bindings.includes(b)) field.bindings.push(b);
      }
    }
  }

  for (const s of parseSensitiveSettings(manifest)) {
    if (_sensitiveSettings.some(x => x.key === s.key)) continue;
    _sensitiveSettings.push(Object.assign(s, { pluginId: id }));
  }

  if (!enabled) {
    return; // Skip load — disabled by user
  }

  // For this run only; whether it's on isn't changed.
  if (skipThirdParty && (source === "repository" || source === "imported")) {
    record.skipped = true;
    record.loadError = "Not started this time, because MSP++ didn't start properly twice in a row";
    return;
  }

  // Version check
  if (manifest.minAppVersion && semverLt(APP_VERSION, manifest.minAppVersion)) {
    record.loadError = `Requires app >= ${manifest.minAppVersion}`;
    console.warn(`[PluginManager] Skipping plugin "${id}": ${record.loadError} (running ${APP_VERSION})`);
    return;
  }

  // Load main-process entry
  if (manifest.main) {
    const mainPath = safePluginPath(pluginDir, manifest.main);
    if (!mainPath) {
      record.loadError = "Invalid main entry point path";
      console.warn(`[PluginManager] Skipping plugin "${id}" main: path traversal detected`);
      return;
    }
    try {
      const mod = require(mainPath);
      const api = buildPluginApi(id, ipcMain);
      if (typeof mod === "function") {
        mod(api);
      } else if (mod && typeof mod.init === "function") {
        mod.init(api);
      } else if (!mod?.defaultSettings && !mod?.validateSettings) {
        console.warn(`[PluginManager] Plugin "${id}" main.js does not export a function, { init }, or plugin metadata`);
      }
      // Collect plugin-provided settings metadata (defaultSettings, validateSettings)
      if (mod?.defaultSettings && typeof mod.defaultSettings === "object" && !Array.isArray(mod.defaultSettings)) {
        Object.assign(_pluginDefaultSettings, mod.defaultSettings);
      }
      if (typeof mod?.validateSettings === "function") {
        _pluginValidators.push({ pluginId: id, fn: mod.validateSettings });
      }
      if (typeof mod?.migrateSettings === "function") {
        _migrators.push({ pluginId: id, fn: mod.migrateSettings });
      }
      console.log(`[PluginManager] Loaded plugin "${id}" (main)`);
    } catch (err) {
      record.loadError = err.message || String(err);
      console.error(`[PluginManager] Failed to load plugin "${id}" main.js:`, err);
      return; // Don't add renderer script if main failed
    }
  }

  // Record renderer entry
  if (manifest.renderer) {
    const rendererPath = safePluginPath(pluginDir, manifest.renderer);
    if (!rendererPath) {
      console.warn(`[PluginManager] Plugin "${id}" renderer: path traversal detected — skipped`);
    } else {
      try {
        await fsp.access(rendererPath, fs.constants.R_OK);
        rendererScripts.push(rendererPath);
        if (!manifest.main) {
          console.log(`[PluginManager] Loaded plugin "${id}" (renderer only)`);
        }
      } catch {
        console.warn(`[PluginManager] Plugin "${id}" renderer file not found: ${rendererPath}`);
      }
    }
  }

  // Record settings-window entry
  if (manifest.settings) {
    const settingsPath = safePluginPath(pluginDir, manifest.settings);
    if (!settingsPath) {
      console.warn(`[PluginManager] Plugin "${id}" settings: path traversal detected — skipped`);
    } else {
      try {
        await fsp.access(settingsPath, fs.constants.R_OK);
        settingsScripts.push({ id, path: settingsPath });
      } catch {
        console.warn(`[PluginManager] Plugin "${id}" settings file not found: ${settingsPath}`);
      }
    }
  }

  // Auto-load styles.css if present — injected into both windows
  const stylesPath = path.join(pluginDir, "styles.css");
  try {
    await fsp.access(stylesPath, fs.constants.R_OK);
    pluginStylesheets.push(stylesPath);
  } catch { /* no styles.css — fine */ }

  record.loaded = true;

  // Only a plugin that loaded gets to shape core behaviour for its site.
  const site = parseSiteManifest(id, manifest.site);
  if (site) {
    record.site = site;
    _sites.push(site);
  }
}

// ===================== Public API =====================

// Every plugin folder to load, one per plugin id. Plugins come from two places:
//   <app>/plugins/<id>                 bundled with the app
//   <data>/installed-plugins/<id>      installed from the plugin directory or a file
// Plugins imported before 0.8 lived in their data folder (<data>/plugins/<id>);
// applyPending moves them to installed-plugins, and code never loads from a data
// folder. When the same id is in both places, the newer version wins, and a tie
// goes to the bundled copy. So a fixed bundled plugin can be shipped through the
// directory before the next app release.
async function findPluginFolders(userData) {
  const registry = PluginDirectory.readRegistry(userData);
  const searchDirs = [
    { dir: path.join(__dirname, "..", "..", "plugins"), source: () => "bundled" },
    {
      dir: path.join(userData, PluginDirectory.INSTALLED_DIR),
      // Only an install the registry says came from the directory or a
      // repository counts as one; anything else (imported, or a folder copied
      // in by hand) is "imported".
      source: (id) => (registry[id] && ["directory", "repository"].includes(registry[id].source)
        ? registry[id].source : "imported"),
    },
  ];

  const candidates = [];
  for (const { dir, source } of searchDirs) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue; // Directory doesn't exist — skip silently
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const pluginDir = path.join(dir, entry.name);
      let manifest = null;
      try {
        manifest = JSON.parse(await fsp.readFile(path.join(pluginDir, "manifest.json"), "utf-8"));
      } catch { /* no manifest: broken — loadPlugin logs it */ }
      candidates.push({
        pluginDir,
        id: manifest && typeof manifest.id === "string" ? manifest.id : null,
        version: manifest && typeof manifest.version === "string" ? manifest.version : "",
        source: source(manifest && manifest.id),
      });
      const added = candidates[candidates.length - 1];
      added.repositoryName = added.source === "repository" ? String(registry[added.id].repositoryName || "") : "";
    }
  }

  const winners = new Map();
  const order = [];
  for (const c of candidates) {
    if (!c.id) { order.push(c); continue; }
    const current = winners.get(c.id);
    if (!current) {
      winners.set(c.id, c);
      order.push(c);
      continue;
    }
    if (PluginDirectory.compareVersions(c.version, current.version) > 0) {
      console.warn(`[PluginManager] Plugin "${c.id}" ${c.version} (${c.source}) replaces ${current.version} (${current.source})`);
      if (current.source === "bundled") c.replacesBundled = current.version || "?";
      order[order.indexOf(current)] = c;
      winners.set(c.id, c);
    } else {
      console.warn(`[PluginManager] Skipped plugin "${c.id}" ${c.version} (${c.source}): ${current.version} (${current.source}) is loaded instead`);
    }
  }
  return order;
}

async function initPlugins(userData, initialSettings, ipcMain, rebuildMenuFn, { skipThirdParty = false } = {}) {
  _userData = userData;
  _currentSettings = Object.assign({}, initialSettings);
  _rebuildMenu = rebuildMenuFn || null;
  _pluginsConfigFile = path.join(userData, "note-backups", "plugins-config.json");
  _discoveredPlugins.length = 0; // Clear on re-init
  _credentialFields.length = 0;
  _sensitiveSettings.length = 0;
  _sites.length = 0;
  for (const key of Object.keys(_pluginDefaultSettings)) delete _pluginDefaultSettings[key];
  _pluginValidators.length = 0;
  _settingsTransformers.length = 0;
  _migrators.length = 0;
  _hostRedirectRequests.clear();
  _siteHostRequests.clear();
  _transferProviders.clear();
  _credentialTransfers.clear();

  await loadPluginsConfig();

  // Installs, updates and removals from Settings > Plugins wait for a restart;
  // apply them before anything loads.
  try {
    PluginDirectory.applyPending(userData);
  } catch (err) {
    console.error("[PluginManager] Applying plugin changes failed:", err);
  }

  for (const { pluginDir, source, replacesBundled, repositoryName } of await findPluginFolders(userData)) {
    await loadPlugin(pluginDir, source, ipcMain, repositoryName, skipThirdParty);
    if (replacesBundled) {
      const record = _discoveredPlugins[_discoveredPlugins.length - 1];
      if (record && record.dir === pluginDir) record.replacesBundled = replacesBundled;
    }
  }

  // The first site with a start page seeds the home page default. A plugin's own
  // defaultSettings.defaultUrl, if any, wins.
  const startSite = _sites.find(si => si.defaultUrl);
  if (startSite && _pluginDefaultSettings.defaultUrl === undefined) {
    _pluginDefaultSettings.defaultUrl = startSite.defaultUrl;
  }

  pluginBus.emit("app:ready", {});
}

function getRendererScripts() {
  // Return file:// URLs so the renderer can use them as <script src>.
  // pathToFileURL percent-encodes characters such as # and % in the install path.
  return rendererScripts.map(p => pathToFileURL(p).href);
}

// [{ id, url }] — the settings window tags each script with its plugin id, so the
// panels a script adds can be matched to their plugin.
function getSettingsScripts() {
  return settingsScripts.map(s => ({ id: s.id, url: pathToFileURL(s.path).href }));
}

function getPluginStylesheets() {
  return pluginStylesheets.map(p => pathToFileURL(p).href);
}

function getPluginInfo() {
  return _discoveredPlugins.map(p => ({
    id: p.id,
    name: p.name,
    version: p.version,
    description: p.description,
    category: p.category,
    stage: p.stage,
    deprecated: p.deprecated === true,
    skipped: p.skipped === true,
    replacedBy: p.replacedBy || "",
    source: p.source,
    repositoryName: p.repositoryName || "",
    enabled: p.enabled,
    loaded: p.loaded,
    loadError: p.loadError,
    credentials: p.credentials.slice(),
    credentialBindings: Object.fromEntries(p.credentials.map(n => [n, (() => { const f = _credentialFields.find(c => c.plain === n); return f ? bindingsOf(f) : []; })()])),
    hasSettings: p.hasSettings,
    notificationSounds: p.notificationSounds.map(t => Object.assign({}, t)),
    site: p.site ? Object.assign({}, p.site, { hosts: p.site.hosts.slice() }) : null,
    replacesBundled: p.replacesBundled || "",
  }));
}

// [{ pluginId, name, shortName, hosts, extraHosts, defaultUrl, chromeUserAgent, color }]
// for loaded site plugins. `hosts` (from the manifest) match their subdomains too;
// `extraHosts` (api.setSiteHosts) match exactly.
function getSites() {
  const extra = siteExtraHosts();
  return _sites.map(si => siteWithExtraHosts(si, extra));
}

// The loaded site this URL's hostname belongs to (a manifest host, a subdomain
// of one, or exactly an extra host), or null.
function findSiteForUrl(url) {
  let hostname;
  try { hostname = new URL(url).hostname; } catch { return null; }
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const extra = siteExtraHosts();
  const site = _sites.find(si => hostMatchesSite(host, si)) ||
    _sites.find(si => (extra.get(si.pluginId) || []).includes(host));
  return site ? siteWithExtraHosts(site, extra) : null;
}

async function setPluginEnabled(id, enabled) {
  if (enabled) {
    delete _pluginsConfig[id]; // Enabled is the default — remove the entry
  } else {
    _pluginsConfig[id] = false;
  }
  await savePluginsConfig();

  // Update in-memory record
  const plugin = _discoveredPlugins.find(p => p.id === id);
  if (plugin) plugin.enabled = enabled;
}

function fireEvent(name, data) {
  pluginBus.emit(name, data);
}

function updateSettings(settings) {
  _currentSettings = Object.assign({}, settings);
}

function runMigrations(rawSettings) {
  for (const { pluginId, fn } of _migrators) {
    try {
      fn(rawSettings);
    } catch (err) {
      console.error(`[PluginManager] Plugin "${pluginId}" migrateSettings threw:`, err);
    }
  }
}

// Returns [{ plain, encrypted, flag, remove }] for every credential setting a plugin declares.
// A credential's bindings, minus any name that is some credential's own setting
// (checked here, after every plugin is discovered, so the order plugins load in
// doesn't matter).
function bindingsOf(field) {
  const own = new Set(_credentialFields.flatMap(c => [c.plain, c.encrypted, c.flag, c.remove]));
  return field.bindings.filter(b => !own.has(b));
}

function getCredentialFields() {
  return _credentialFields.map(c => Object.assign({}, c, { bindings: bindingsOf(c) }));
}

// A manifest's "notificationSounds" ([{ id, label, default, offSetting }]) as
// notification types keyed "<plugin id>:<id>", checked. "app" is the app's own
// prefix (shared/notification-sounds.js).
function parseNotificationSounds(manifest, pluginId) {
  const declared = manifest && manifest.notificationSounds;
  if (!Array.isArray(declared) || pluginId === "app" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(pluginId)) return [];
  const out = [];
  for (const entry of declared.slice(0, MAX_NOTIFICATION_SOUNDS)) {
    const { id, label, offSetting } = entry || {};
    if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/.test(id) || typeof label !== "string" || !label.trim()) continue;
    const key = pluginId + ":" + id;
    if (out.some(t => t.key === key)) continue;
    const type = { key, label: label.trim().slice(0, 60), default: NotificationSounds.builtIn(entry.default) ? entry.default : "chime" };
    // A boolean setting of the plugin's own that used to turn its sound off.
    if (typeof offSetting === "string" && /^[a-z][A-Za-z0-9]{0,60}$/.test(offSetting)) type.offSetting = offSetting;
    out.push(type);
  }
  return out;
}

// A manifest's "sensitiveSettings" as [{ key, label }], checked.
function parseSensitiveSettings(manifest) {
  const sensitive = manifest && manifest.sensitiveSettings;
  if (!sensitive || typeof sensitive !== "object" || Array.isArray(sensitive)) return [];
  const out = [];
  for (const [key, label] of Object.entries(sensitive).slice(0, MAX_SENSITIVE_SETTINGS)) {
    if (!/^[a-z][A-Za-z0-9]{0,60}$/.test(key) || typeof label !== "string" || !label.trim()) continue;
    out.push({ key, label: label.trim().slice(0, 80) });
  }
  return out;
}

// [{ key, label, pluginId }] from manifests' "sensitiveSettings" (disabled plugins included).
function getSensitiveSettings() {
  return _sensitiveSettings.map(x => Object.assign({}, x));
}

function getCredentialTransfers() {
  return new Map(_credentialTransfers);
}

// [{ id, label, applyAtStart, onByDefault }]: the plugin data a settings export
// can include (api.registerTransferData).
function getTransferProviders() {
  return [..._transferProviders].map(([id, p]) => ({
    id, label: p.label, applyAtStart: p.applyAtStart, onByDefault: p.onByDefault,
  }));
}

// { [pluginId]: data } for the chosen plugins. A plugin whose export fails is
// left out and named in `failed`, with what it threw in `reasons`, so the rest
// of the file is still written.
async function exportTransferData(ids) {
  const data = {};
  const failed = [];
  const reasons = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const p = _transferProviders.get(id);
    if (!p || Object.prototype.hasOwnProperty.call(data, id)) continue;
    try {
      data[id] = await p.exportData();
    } catch (err) {
      console.error(`[PluginManager] Plugin "${id}" exportData threw:`, err);
      failed.push(p.label);
      const reason = String((err && err.message) || "").slice(0, 300);
      if (reason) reasons.push(reason);
    }
  }
  return { data, failed, reasons };
}

// Hands each plugin its part of an imported file. Returns [{ id, label, ok, message }],
// one per part of the file; a plugin that isn't on here gets ok: false.
// timeoutMs (used at startup) reports a plugin that takes longer as failed and
// carries on, so one plugin can't keep the window from opening.
async function importTransferData(dataById, { timeoutMs = 0 } = {}) {
  const results = [];
  for (const [id, payload] of Object.entries(dataById || {})) {
    const p = _transferProviders.get(id);
    if (!p) {
      results.push({ id, label: null, ok: false, message: "" });
      continue;
    }
    try {
      const message = await withTimeout(p.importData(payload), timeoutMs);
      results.push({ id, label: p.label, ok: true, message: typeof message === "string" ? message.slice(0, 300) : "" });
    } catch (err) {
      console.error(`[PluginManager] Plugin "${id}" importData threw:`, err);
      results.push({ id, label: p.label, ok: false, message: String((err && err.message) || err).slice(0, 300) });
    }
  }
  return results;
}

function withTimeout(value, ms) {
  if (!ms) return Promise.resolve(value);
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("it took too long.")), ms);
  });
  return Promise.race([Promise.resolve(value), limit]).finally(() => clearTimeout(timer));
}

function getPluginDefaultSettings() {
  return Object.assign({}, _pluginDefaultSettings);
}

function validatePluginSettings(s) {
  for (const { pluginId, fn } of _pluginValidators) {
    try {
      if (!fn(s)) {
        console.warn(`[PluginManager] Plugin "${pluginId}" validateSettings rejected the payload`);
        return false;
      }
    } catch (err) {
      console.error(`[PluginManager] Plugin "${pluginId}" validateSettings threw:`, err);
      return false;
    }
  }
  return true;
}

async function transformSettingsForSave(settings) {
  let result = Object.assign({}, settings);
  for (const { pluginId, fn } of _settingsTransformers) {
    try {
      const out = await fn(result);
      if (out && typeof out === "object" && !Array.isArray(out)) result = out;
    } catch (err) {
      console.error(`[PluginManager] Plugin "${pluginId}" settings transformer threw:`, err);
    }
  }
  return result;
}

module.exports = {
  initPlugins,
  getRendererScripts,
  getSettingsScripts,
  getPluginStylesheets,
  getPluginInfo,
  setPluginEnabled,
  findPluginFolders,
  fireEvent,
  updateSettings,
  runMigrations,
  getPluginDefaultSettings,
  validatePluginSettings,
  transformSettingsForSave,
  getCredentialFields,
  getSensitiveSettings,
  parseSensitiveSettings,
  getCredentialTransfers,
  parseNotificationSounds,
  getTransferProviders,
  exportTransferData,
  importTransferData,
  getSites,
  findSiteForUrl,
  getHostRedirects,
  setHostRedirectsListener,
  setSiteHostsListener,
  setPluginFetch,
  redirectUrlFor,
  parseSiteManifest,
};
