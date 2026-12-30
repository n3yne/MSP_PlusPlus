"use strict";

const electron = require("electron");
const path = require("path");
const fs = require("fs");
const fsp = fs.promises;
const PanelLayout = require("../shared/panel-layout");
const { DEFAULT_SETTINGS, validateSettings, migrateCoreSettings, findLegacyUserDataDir, tabsToRestore, repairStoredSettings } = require("./utils");
const { tabShortcutForKey } = require("../shared/tab-shortcuts");
const pluginManager = require("../plugin-system/plugin-manager");
const PluginDirectory = require("../plugin-system/plugin-directory");
const PluginStages = require("../shared/plugin-stages");
const { installPasskeyAccountChooser } = require("./webauthn");
const { watchPower } = require("./power-events");
const { chromeUserAgent, userAgentHosts } = require("./user-agent");
const WindowsSso = require("./windows-sso");
const { createUpdater } = require("./updater");
const { createStoreUpdates } = require("./store-updates");
const { zoomActionForKey } = require("../shared/page-zoom");
const { isCtrlMiddleClick, isRecentClick, createCtrlTracker } = require("../shared/link-click");
const ipcSenders = require("./ipc-senders");
const { createPermissionPolicy, installPermissionHandlers } = require("./permissions");
const settingsTransfer = require("./settings-transfer");
const backupCrypto = require("./backup-crypto");
const credentialTransfer = require("./credential-transfer");
const PasswordStrength = require("../shared/password-strength");
const PrivateClipboard = require("./private-clipboard");
const { createPendingImport, applyPendingImport, mergeOpenTabs } = require("./pending-import");
const SetupRestore = require("./setup-restore");
const { createStartRecovery } = require("./start-recovery");
const { createRepositoryActions } = require("./repository-actions");

// Plugin repositories from other developers in the Microsoft Store copy. Set
// to false if Store certification objects: the section is then hidden there.
const REPOSITORIES_IN_STORE = true;
const repositoriesEnabled = () => !process.windowsStore || REPOSITORIES_IN_STORE;
const safeFile = require("./safe-file");
const SoundLibrary = require("./sound-library");
const Logger = require("./logger");
const Diagnostics = require("./diagnostics");
const { createNetFetch } = require("./net-fetch");
const { createPluginFetch, PLUGIN_SESSION_PARTITION } = require("./plugin-fetch");
const Profiles = require("../shared/profiles");
const SettingsPages = require("../shared/settings-pages");
const { createProfileSessions } = require("./profile-sessions");
const { createTabHistory } = require("./tab-history");
const TrayStartup = require("./tray-startup");
const StorePaths = require("./store-paths");
const AppLinks = require("./app-links");
const { createLinkResolver } = require("./link-resolver");
const { createOtherBrowser, parseRegExport } = require("./other-browser");
const { createRegistration } = require("./browser-registration");

// Whether Ctrl is held, followed from key events (see link-click.js).
const ctrlKey = createCtrlTracker();

// The log file (logger.js): everything the main process writes to the console
// also goes to <userData>/logs, redacted. Started before anything else so early
// start-up problems are caught; the folder is set once userData is final.
const log = Logger.getShared();
log.captureConsole(console, "main");

// Keep using the Freshservice++ data folder after the rename to MSP++. This must
// run before anything touches userData (the single-instance lock, sessions).
try {
  const legacyDir = findLegacyUserDataDir(
    electron.app.getPath("appData"),
    electron.app.getPath("userData"),
    fs.existsSync,
    path.join,
  );
  if (legacyDir) electron.app.setPath("userData", legacyDir);
} catch (err) {
  console.error("[App] Could not check for the Freshservice++ data folder:", err);
}
log.init(path.join(electron.app.getPath("userData"), "logs"));
installErrorLogging();

// The Store copy's new files are really in its package folder; open folders
// there (store-paths.js). Before plugins load, as they use the same shell.
StorePaths.install({
  shell: electron.shell,
  app: electron.app,
  windowsStore: process.windowsStore === true,
  execPath: process.execPath,
  env: process.env,
});

let mainWindow;
let updater = null;
let pluginDirectory = null;
// The first-start plugin picker (setup-picker.js): open while no site plugin is
// installed. movedOffer holds the moved plugins it pre-ticks; the "moved
// plugins" notification waits until the picker is answered.
// restore: the backup picked on the first-run screen, and what it staged.
// locked: an encrypted backup picked for restore, waiting for its password.
const pluginSetup = { active: false, movedOffer: [], ready: Promise.resolve(), restore: null, locked: null };
// False on the very first start: nothing was set up before, so there are no
// plugins in use to reinstall.
let settingsExistedAtStart = true;
let permissionPolicy = null;
// The sessions tabs and pop-outs use, one per sign-in profile (profile-sessions.js).
// Made at startup once plugins are loaded; null before then.
let profileSessions = null;
// App data folder. Still named "note-backups" from when note backup was built in:
// it holds settings.json, open tabs and window state, and the Note Backup plugin
// keeps its snapshots here too, so existing installs keep working.
let DATA_DIR;
let TABS_FILE;
let SETTINGS_FILE;
let MAIN_WINDOW_STATE_FILE;

// In-memory download history (cleared on app restart)
const downloads = [];
let nextDownloadId = 1;

// Pending save paths for "Save Image As" — keyed by URL, consumed in will-download
const pendingSavePaths = new Map();

// Serializes save-settings calls. Each save reads the file, merges and writes with
// awaits in between; overlapping saves could otherwise write back a stale copy
// (for example an old encrypted API key over one that was just entered).
let settingsSaveQueue = Promise.resolve();
function withSettingsLock(fn) {
  const queued = settingsSaveQueue.then(fn);
  settingsSaveQueue = queued.catch((err) => { console.error("[Settings] Save failed:", err); });
  return queued;
}

// Identity-provider hostnames — these popups communicate login state back to the
// site's page via window.opener / postMessage and must open as real windows.
const SSO_PROVIDER_PATTERNS = [
  /^login\.microsoftonline\.com$/i,
  /^login\.microsoft\.com$/i,
  /^login\.live\.com$/i,
  /^accounts\.google\.com$/i,
];

// A site's own SSO flow often starts on the site's domain (e.g. an auth redirect
// endpoint) before handing off to the identity provider. Popups to these path
// segments on a site plugin's hosts (manifest "site.hosts") are allowed as real
// windows so the redirect chain isn't broken. Everything else (attachments,
// reports, etc.) goes to a tab. The pattern requires a path-segment boundary
// after the keyword so that e.g. /loginhistory does not match /login.
const AUTH_PATH_PATTERN =
  /\/(?:auth|login|sso|oauth|saml|openid|signin)(?:[/?#]|$)/i;

function isWebUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

// The main and settings windows run the preload (window.backupAPI), so they must
// only ever show the app's own pages. Without this, dropping a link or file on the
// window navigates it to that page, which would then get full backupAPI access.
function lockDownWindow(win) {
  win.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    console.warn("[Security] Blocked navigation of app window to:", url);
  });

  // Webviews get no preload and no Node, whatever attributes the page sets,
  // and may only start on a web page or about:blank.
  win.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.webSecurity = true;
    if (params.src && params.src !== "about:blank" && !isWebUrl(params.src)) {
      console.warn("[Security] Blocked webview with src:", params.src);
      event.preventDefault();
      return;
    }
    // A tab or pop-out may use Default, a sign-in profile or a Temporary
    // session, never another session of the app's (such as the Copilot window's).
    const partition = webPreferences.partition || params.partition || "";
    if (!Profiles.isTabPartition(partition)) {
      console.warn("[Security] Blocked webview with partition:", partition);
      event.preventDefault();
      return;
    }
    // Set the profile's session up like the default one before its page loads.
    if (partition && profileSessions) profileSessions.ensure(partition);
    if (win === mainWindow) tabHistory.claim(params, partition);
  });
}

// The sign-in profile partition a page's session belongs to ("" for Default).
function partitionOfContents(contents) {
  try {
    return (profileSessions && profileSessions.partitionOf(contents.session)) || "";
  } catch {
    return "";
  }
}

// ===================== Settings Persistence =====================

// Set when settings.json couldn't be read: { status: "recovered" | "corrupt",
// corruptCopy }. Shown to the user once the main window is up.
let settingsReadProblem = null;

// Reads and parses settings.json with no transformations applied. A damaged
// file is kept aside and settings.json.bak (the last good save) used instead,
// so a bad file never quietly becomes {} with defaults saved over it.
async function readSettingsFile() {
  let res;
  try {
    res = await safeFile.readJsonFile(SETTINGS_FILE);
  } catch (e) {
    console.error("[Settings] Error reading settings file:", e);
    return {};
  }
  if (res.status === "recovered" || res.status === "corrupt") {
    if (!settingsReadProblem) settingsReadProblem = { status: res.status, corruptCopy: res.corruptCopy };
  }
  const value = res.value;
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function showSettingsReadProblem(win) {
  const problem = settingsReadProblem;
  if (!problem || problem.shown || !win || win.isDestroyed()) return;
  problem.shown = true;
  const copy = problem.corruptCopy ? "\n\nThe damaged file was kept as:\n" + problem.corruptCopy : "";
  electron.dialog.showMessageBox(win, {
    type: "warning",
    title: "MSP++ settings",
    message: problem.status === "recovered"
      ? "Your settings file was damaged, so MSP++ loaded the backup from your last save."
      : "Your settings file was damaged and there was no backup, so MSP++ started with default settings.",
    detail: (problem.status === "recovered"
      ? "Check that your settings look right."
      : "Your notes, timers and other plugin data aren't affected. You can import a settings export to get your settings back.") + copy,
    buttons: ["OK"],
  }).catch(() => {});
}

// Merges core + plugin defaults onto a raw parsed object. Does NOT run migrations —
// those are run once at startup (after initPlugins) so they never fire on routine reads.
function applySettingsDefaults(parsed) {
  return Object.assign({}, DEFAULT_SETTINGS, pluginManager.getPluginDefaultSettings(), parsed);
}

async function loadSettings() {
  return applySettingsDefaults(await readSettingsFile());
}

// Saves settings.json atomically (and settings.json.bak after it). Returns
// false when the write failed, so callers don't report a save that didn't happen.
async function saveSettings(settings) {
  try {
    await ensureDataDir();
    // Never write a plain-text credential, whatever path got here. The caller's
    // in-memory copy keeps it until the next settings save or restart (a key that
    // couldn't be encrypted has to be entered again then).
    const { clean, stripped } = settingsTransfer.stripPlaintextCredentials(settings, pluginManager.getCredentialFields());
    if (stripped.length) console.warn("[Settings] Didn't save a plain-text key for: " + stripped.join(", "));
    await safeFile.writeJsonWithBackup(SETTINGS_FILE, clean);
    return true;
  } catch (e) {
    console.error("[Settings] Error saving settings:", e);
    return false;
  }
}

const SETTINGS_WRITE_ERROR = "Your settings couldn't be saved to disk. Check that the disk isn't full and try again.";

// Returns a copy of settings safe to broadcast to renderer processes and plugins.
// Strips the credentials plugins declare in their manifests ("credentials") and
// replaces each with a boolean flag, so keys never leave the main process.
function toPublicSettings(s) {
  const out = Object.assign({}, s);
  for (const c of pluginManager.getCredentialFields()) {
    out[c.flag] = Boolean(out[c.plain] || out[c.encrypted]);
    delete out[c.plain];
    delete out[c.encrypted];
  }
  return out;
}

async function ensureDataDir() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
}

// Settings from an export file merged over this PC's, upgraded, checked and
// saved. Returns { ok, toSave, reset, keys } or { ok: false, error }. With
// repair (a first-run restore) a setting that isn't valid goes back to its
// default and is named; without it the whole import is refused. credentials are
// the API keys of an encrypted backup; keys is what happened to them.
async function applyImportedSettings(imported, { repair = false, credentials = {} } = {}) {
  const credentialFields = pluginManager.getCredentialFields();
  // An export from 0.8.16 or older has the old side panel keys: turn them into
  // pane settings before they are merged over the current ones.
  if (imported && typeof imported === "object") PanelLayout.migrateLegacy(imported);
  const raw = settingsTransfer.mergeImportedSettings(await readSettingsFile(), imported, credentialFields);
  // An export from an older version gets the same upgrades as an old settings.json.
  migrateCoreSettings(raw);
  pluginManager.runMigrations(raw);
  let merged = applySettingsDefaults(raw);
  const isValid = (s) => validateSettings(s) && pluginManager.validatePluginSettings(s);
  let reset = [];
  if (!isValid(merged)) {
    const repaired = repair && repairStoredSettings(merged, credentialFields.flatMap((c) => [c.plain, c.encrypted]),
      Object.assign({}, DEFAULT_SETTINGS, pluginManager.getPluginDefaultSettings()), isValid);
    if (!repaired) {
      console.warn("[Settings] Rejected invalid settings import");
      return { ok: false, error: "Some settings in the file aren't valid, so nothing was imported." };
    }
    merged = repaired.settings;
    reset = repaired.reset;
  }
  // Keys go in after the plugins' save hooks have run: those work out a
  // binding from this PC's settings, and an imported key's binding must come
  // from the file.
  const transformed = await pluginManager.transformSettingsForSave(merged);
  const running = new Set(pluginManager.getPluginInfo().filter((p) => p.loaded).flatMap((p) => p.credentials || []));
  const keys = await credentialTransfer.apply(transformed, credentials, credentialFields,
    pluginManager.getCredentialTransfers(), isValid,
    Object.assign({ isLoaded: (name) => running.has(name) }, keyCrypt));
  const toSave = keys.settings;
  if (!(await saveSettings(toSave))) return { ok: false, error: SETTINGS_WRITE_ERROR };
  return { ok: true, toSave, reset, keys };
}

// This PC's protection for stored API keys, as the plugins use it. Every value
// is kept out of the log file.
const keyCrypt = {
  async encrypt(plain) {
    log.addSecret(plain);
    try {
      if (!(await electron.safeStorage.isAsyncEncryptionAvailable())) return null;
      return (await electron.safeStorage.encryptStringAsync(plain)).toString("base64");
    } catch { return null; }
  },
  async decrypt(encrypted) {
    try {
      if (!(await electron.safeStorage.isAsyncEncryptionAvailable())) return null;
      const { result } = await electron.safeStorage.decryptStringAsync(Buffer.from(encrypted, "base64"));
      log.addSecret(result);
      return result;
    } catch { return null; }
  },
};

// The plugin that declares a credential: { plugin, loaded }.
function credentialOwner(name) {
  const owner = pluginManager.getPluginInfo().find((p) => (p.credentials || []).includes(name));
  return { plugin: owner ? owner.name : "", loaded: Boolean(owner && owner.loaded) };
}

const credentialPluginName = (name) => credentialOwner(name).plugin;

// The notification sounds the person added. One instance, so changes queue.
let soundLibrary = null;
function sounds() {
  if (!soundLibrary) soundLibrary = SoundLibrary.createSoundLibrary(path.join(electron.app.getPath("userData"), "sounds"));
  return soundLibrary;
}

function soundsChanged() {
  for (const win of [mainWindow, settingsWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send("sounds-changed");
  }
}

// Adds a backup's sounds and returns the lines that say so.
async function addBackupSounds(entries) {
  const result = await sounds().importAll(entries);
  if (result.added) soundsChanged();
  return SoundLibrary.describeImport(result);
}

function pendingImportStore() {
  return createPendingImport(path.join(DATA_DIR, "pending-import.json"));
}

// What a restore staged last time, applied before the main window opens (see
// pending-import.js). Returns { settings, report }.
async function applyStagedImport(initialSettings) {
  let settings = initialSettings;
  const report = await applyPendingImport({
    store: pendingImportStore(),
    applySettings: async (imported, protectedCredentials) => {
      let credentials = {};
      let unreadable = false;
      if (protectedCredentials) {
        try {
          credentials = JSON.parse(await keyCrypt.decrypt(protectedCredentials));
        } catch {
          credentials = {};
        }
        credentials = credentialTransfer.clean(credentials);
        unreadable = !Object.keys(credentials).length;
      }
      const result = await applyImportedSettings(imported, { repair: true, credentials });
      if (result.ok) {
        result.keyLines = unreadable
          ? ["Couldn't read the API keys waiting to be restored. Import the backup file again in Settings > Backup & Help."]
          : credentialTransfer.summary(result.keys, credentialPluginName);
        settings = result.toSave;
        pluginManager.updateSettings(settings);
        pluginManager.fireEvent("settings:changed", toPublicSettings(settings));
      }
      return result;
    },
    addOpenTabs: async (tabs) => {
      const saved = await safeFile.readJsonFile(TABS_FILE);
      // With tab restore off only pinned tabs open, and the next save would
      // drop the rest.
      const opening = settings.restoreTabs === false ? tabs.filter((t) => t.pinned) : tabs;
      const merged = mergeOpenTabs(saved.value, opening);
      if (merged.added) await safeFile.writeFileAtomic(TABS_FILE, JSON.stringify(merged.tabs, null, 2));
      return { added: merged.added, leftOut: tabs.length - opening.length };
    },
    addSounds: addBackupSounds,
    importPluginData: (byId, options) => pluginManager.importTransferData(byId, options),
    describe: settingsTransfer.describeDataImport,
    missingKeys: (details) => SetupRestore.missingKeys(
      details, pluginManager.getPluginInfo(), settings, pluginManager.getCredentialFields()),
  }).catch((err) => {
    console.error("[Import] Restoring the backup failed:", err);
    return { failed: true, lines: ["Couldn't restore your backup. Import the backup file again in Settings > Backup & Help."] };
  });
  return { settings, report };
}

// What the restore did, shown once when the main window is ready.
let restoreReport = null;

function showRestoreReport(win) {
  const report = restoreReport;
  if (!report || !win || win.isDestroyed()) return;
  restoreReport = null;
  electron.dialog.showMessageBox(win, {
    type: report.failed ? "warning" : "info",
    title: "Import Settings",
    message: report.message ? report.message : report.failed ? "Your backup wasn't fully restored." : "Your backup was restored.",
    detail: report.lines.join("\n"),
    buttons: ["OK"],
  }).catch(() => {});
}

function createWindow() {
  // Ensure the data directory exists early; IPC handlers also call this
  // individually, so this is just a best-effort warm-up.
  ensureDataDir().catch((e) => console.error("[App] Error creating data dir:", e));

  const defaultWidth = 1600;
  const defaultHeight = 1000;
  const saved = loadMainWindowState();
  const usesSaved = saved && isWindowOnScreen(saved);
  const winWidth = usesSaved ? saved.width : defaultWidth;
  const winHeight = usesSaved ? saved.height : defaultHeight;
  const winX = usesSaved ? saved.x : undefined;
  const winY = usesSaved ? saved.y : undefined;

  mainWindow = new electron.BrowserWindow({
    width: winWidth,
    height: winHeight,
    ...(winX !== undefined && winY !== undefined ? { x: winX, y: winY } : {}),
    show: false,
    title: "MSP++",
    icon: path.join(__dirname, "..", "..", "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: true,
      webSecurity: true,
      sandbox: true,
    },
  });

  const win = mainWindow;
  win.on("unresponsive", () => { if (startRecovery) startRecovery.setUnresponsive(true); });
  win.on("responsive", () => { if (startRecovery) startRecovery.setUnresponsive(false); });

  mainWindow.once("ready-to-show", () => {
    if (startRecovery) startRecovery.windowReady(() => win.webContents.executeJavaScript("true"));
    const maximize = usesSaved && saved.maximized;
    // Started by Windows with "Start Hidden in the Tray": stay in the tray until
    // the icon (or a notification) is clicked. maximize() would show the window.
    if (startHidden && tray) {
      startHidden = false;
      pendingMaximize = maximize;
      console.log("[Tray] Started hidden in the tray");
      return;
    }
    startHidden = false;
    if (maximize) mainWindow.maximize();
    mainWindow.show();
    showSettingsReadProblem(mainWindow);
    showRestoreReport(mainWindow);
  });

  mainWindow.on("close", (event) => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      // getNormalBounds: the un-maximized size, so restoring a maximized window
      // and then un-maximizing it doesn't leave a screen-sized window.
      saveMainWindowState(mainWindow.getNormalBounds(), mainWindow.isMaximized());
    }
    // "Keep Running in the Tray": hide instead of closing, so tabs and plugins
    // (reminders, ticket notifications) keep running. Quit still closes it.
    if (closeToTray && tray && !isQuitting) {
      event.preventDefault();
      hideMainWindowToTray();
    }
  });

  // Windows is signing out or shutting down: let the window close.
  mainWindow.on("query-session-end", () => { isQuitting = true; });
  mainWindow.on("session-end", () => { isQuitting = true; });

  lockDownWindow(mainWindow);
  // Links wait until the (re)loaded page says its tabs are open again.
  mainWindow.webContents.on("did-navigate", () => { if (appLinks) appLinks.rendererGone(); });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    if (startRecovery && details && details.reason !== "clean-exit") startRecovery.pageCrashed();
    if (appLinks) appLinks.rendererGone();
  });
  mainWindow.on("closed", () => { if (appLinks) appLinks.rendererGone(); });
  mainWindow.loadFile(path.join(__dirname, "..", "windows", "index.html"));

  setApplicationMenu();

  installAppContextMenu(mainWindow);

  // Open external links in the default browser (only http/https)
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        openWebExternally(url);
      }
    } catch {
      // Ignore invalid URLs
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("did-attach-webview", (event, webviewContents) => {
    setupGuestContents(mainWindow, webviewContents);
    tabHistory.attach(webviewContents);
  });

  // Windows opened with "Open in New Window" belong to this one and close with it.
  mainWindow.on("closed", () => {
    for (const win of childWindows) {
      if (!win.isDestroyed()) win.close();
    }
  });
}

// Right-click menu for the app's own pages (the notes editor, inputs, the address bar).
function installAppContextMenu(win) {
  win.webContents.on("context-menu", (event, params) => {
    const menuItems = [];

    // Spellcheck suggestions (if any)
    if (params.misspelledWord && params.dictionarySuggestions.length > 0) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        menuItems.push(
          new electron.MenuItem({
            label: suggestion,
            click: () => win.webContents.replaceMisspelling(suggestion),
          }),
        );
      }
      menuItems.push(new electron.MenuItem({ type: "separator" }));
    }

    // Add misspelled word to dictionary
    if (params.misspelledWord) {
      menuItems.push(
        new electron.MenuItem({
          label: `Add "${params.misspelledWord}" to Dictionary`,
          click: () =>
            win.webContents.session.addWordToSpellCheckerDictionary(
              params.misspelledWord,
            ),
        }),
      );
      menuItems.push(new electron.MenuItem({ type: "separator" }));
    }

    // Standard editing actions
    if (params.isEditable) {
      menuItems.push(new electron.MenuItem({ role: "undo" }));
      menuItems.push(new electron.MenuItem({ role: "redo" }));
      menuItems.push(new electron.MenuItem({ type: "separator" }));
      menuItems.push(new electron.MenuItem({ role: "cut" }));
      menuItems.push(new electron.MenuItem({ role: "copy" }));
      menuItems.push(new electron.MenuItem({ role: "paste" }));
      menuItems.push(new electron.MenuItem({ type: "separator" }));
      menuItems.push(new electron.MenuItem({ role: "selectAll" }));
    } else if (params.selectionText) {
      // Non-editable area but text is selected — offer copy
      menuItems.push(new electron.MenuItem({ role: "copy" }));
    }

    if (menuItems.length > 0) {
      const contextMenu = electron.Menu.buildFromTemplate(menuItems);
      contextMenu.popup({ window: win });
    }
  });
}

// Wires up a tab's page (a <webview> guest) in the main window or a child window:
// popups, the right-click menu, keyboard shortcuts, zoom and leave-page prompts.
function setupGuestContents(hostWin, webviewContents) {
  webviewContents.on("before-input-event", (e, input) => {
    if (hostWin.isDestroyed()) return;
    if (input.type !== "keyDown") return;
    // Ctrl+, → Settings
    if (input.control && !input.shift && !input.alt && input.key === ",") {
      createSettingsWindow();
      return;
    }
    // Child windows have no menu bar, so their shortcuts are handled here.
    if (hostWin !== mainWindow && handleChildWindowKey(hostWin, webviewContents, input)) {
      e.preventDefault();
      return;
    }
    // Ctrl+= / Ctrl+- / Ctrl+0 → zoom this tab's page. preventDefault also
    // stops the View menu accelerator, so one press is one step.
    const zoomAction = zoomActionForKey(input);
    if (zoomAction) {
      e.preventDefault();
      hostWin.webContents.send("page-zoom", { webContentsId: webviewContents.id, action: zoomAction });
      return;
    }
    // Tab shortcuts (Ctrl+T, Ctrl+W, Ctrl+Shift+T, Ctrl+Tab, Ctrl+1 to 9),
    // Ctrl+F and Ctrl+K (command palette). Key presses in a page never reach the app window's document, and
    // a page that handles Ctrl+F itself would stop the Edit menu's Find.
    // Child windows have no tabs; their keys are handled above.
    if (hostWin !== mainWindow) return;
    const shortcut = tabShortcutForKey(input);
    if (shortcut) {
      e.preventDefault();
      hostWin.webContents.send("tab-shortcut", shortcut);
    }
  });
  // Ctrl+mouse wheel over a page. Electron reports it here but does not zoom
  // on its own; the renderer applies the step so all zoom goes one way.
  // One wheel notch can report more than once, and touchpads report a stream,
  // so take at most one step per WHEEL_ZOOM_INTERVAL_MS.
  let lastWheelZoom = 0;
  webviewContents.on("zoom-changed", (e, direction) => {
    if (hostWin.isDestroyed()) return;
    if (direction !== "in" && direction !== "out") return;
    const now = Date.now();
    if (now - lastWheelZoom < WHEEL_ZOOM_INTERVAL_MS) return;
    lastWheelZoom = now;
    hostWin.webContents.send("page-zoom", { webContentsId: webviewContents.id, action: direction });
  });

  // The page's last mouse press or release, so a "background-tab" link click can be
  // told apart as Ctrl+middle-click (Electron doesn't say which button it was).
  let lastMouse = null;
  webviewContents.on("input-event", (e, input) => {
    if (input.type !== "mouseDown" && input.type !== "mouseUp") return;
    lastMouse = {
      button: input.button,
      control: ctrlKey.isDown(),
      time: Date.now(),
    };
  });

  webviewContents.setWindowOpenHandler(({ url, disposition }) => {
    // Identity-provider popups and auth-path popups on a site's hosts open as real windows so the
    // window.opener / postMessage login handshake works. Everything else goes
    // to a new tab. The console log below shows the exact URL and disposition
    // for each popup — useful if the SSO flow breaks and you need to widen the
    // auth-path pattern.
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      console.log("[Popup] window.open() from webview:", url);

      const isSsoProvider = SSO_PROVIDER_PATTERNS.some((re) => re.test(host));
      const isSiteAuthPopup =
        Boolean(pluginManager.findSiteForUrl(url)) &&
        AUTH_PATH_PATTERN.test(parsed.pathname);

      if (isSsoProvider || isSiteAuthPopup) {
        console.log("[Popup] Allowing auth/popup window:", url);
        const parent = hostWin.isDestroyed() ? null : hostWin;
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 600,
            height: 700,
            ...(parent ? { parent, modal: false } : {}),
            title: "Sign In",
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
            },
          },
        };
      }
    } catch {
      // Invalid URL — fall through to tab redirect
    }

    // Image URLs: download instead of opening in a new tab, but only right after a
    // click, so a script can't start downloads or Save dialogs by itself. Without a
    // click (or from the keyboard) the link opens as a tab like any other.
    try {
      const imgPath = new URL(url).pathname;
      if (/\.(jpe?g|png|gif|webp|bmp|svg|ico|tiff?)$/i.test(imgPath) && isRecentClick(lastMouse, Date.now())) {
        webviewContents.downloadURL(url);
        return { action: "deny" };
      }
    } catch {
      // Ignore malformed URLs
    }

    // Normal links: open in a new tab instead (web pages only — no file: or other schemes).
    // Middle-click and Ctrl+click arrive as "background-tab"; the renderer decides
    // whether to switch to the tab (linkClickBackground setting). Ctrl+middle-click
    // does the opposite of that setting.
    if (isWebUrl(url)) {
      const background = disposition === "background-tab";
      const invert = background && isCtrlMiddleClick(lastMouse, Date.now());
      openInMainTab(url, hostWin === mainWindow ? webviewContents.id : null, background, partitionOfContents(webviewContents), invert);
    } else {
      console.warn("[Popup] Blocked non-web URL:", url);
    }
    return { action: "deny" };
  });

  // A sign-in popup allowed above is a real window, in the same sign-in profile
  // as its tab (a window.open popup always shares its opener's session).
  // Anything it opens in turn goes to a tab in that profile (web pages) or
  // nowhere, never to another unmanaged window.
  webviewContents.on("did-create-window", (popup) => {
    popup.webContents.setWindowOpenHandler(({ url }) => {
      if (isWebUrl(url)) {
        openInMainTab(url, null, false, partitionOfContents(popup.webContents));
      } else {
        console.warn("[Popup] Blocked window from a sign-in popup:", url);
      }
      return { action: "deny" };
    });
  });

  // Native OS right-click context menu inside webviews
  webviewContents.on("context-menu", (event, params) => {
    if (hostWin.isDestroyed()) return;

    const menuItems = [];

    // Spellcheck suggestions
    if (params.misspelledWord && params.dictionarySuggestions.length > 0) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        menuItems.push({
          label: suggestion,
          click: () => webviewContents.replaceMisspelling(suggestion),
        });
      }
      menuItems.push({ type: "separator" });
    }
    if (params.misspelledWord) {
      menuItems.push({
        label: `Add "${params.misspelledWord}" to Dictionary`,
        click: () =>
          webviewContents.session.addWordToSpellCheckerDictionary(
            params.misspelledWord,
          ),
      });
      menuItems.push({ type: "separator" });
    }

    // Editing actions for input/textarea fields
    if (params.isEditable) {
      menuItems.push({ label: "Cut", click: () => webviewContents.cut() });
      menuItems.push({ label: "Copy", click: () => webviewContents.copy() });
      menuItems.push({
        label: "Paste",
        click: () => webviewContents.paste(),
      });
      menuItems.push({ type: "separator" });
      menuItems.push({
        label: "Select All",
        click: () => webviewContents.selectAll(),
      });
    } else if (params.selectionText) {
      menuItems.push({
        label: "Copy",
        click: () => webviewContents.copy(),
      });
    }

    // Link actions
    if (params.linkURL) {
      if (menuItems.length > 0) menuItems.push({ type: "separator" });
      if (isWebUrl(params.linkURL)) {
        menuItems.push({
          label: "Open Link in New Tab",
          click: () => openInMainTab(params.linkURL, hostWin === mainWindow ? webviewContents.id : null, false, partitionOfContents(webviewContents)),
        });
        menuItems.push({
          label: "Open Link in New Window",
          click: () => createChildBrowserWindow(params.linkURL, partitionOfContents(webviewContents)),
        });
      }
      menuItems.push({
        label: otherBrowserName() ? "Open in " + otherBrowserName() : "Open Link in Default Browser",
        click: () => {
          try {
            const parsed = new URL(params.linkURL);
            if (
              parsed.protocol === "http:" ||
              parsed.protocol === "https:"
            ) {
              openWebExternally(params.linkURL);
            }
          } catch {
            // Ignore invalid URLs
          }
        },
      });
      menuItems.push({
        label: "Copy Link Address",
        click: () => electron.clipboard.writeText(params.linkURL),
      });
    }

    // Image actions
    if (params.mediaType === "image" && params.srcURL) {
      if (menuItems.length > 0) menuItems.push({ type: "separator" });
      menuItems.push({
        label: "Copy Image",
        click: () => webviewContents.copyImageAt(params.x, params.y),
      });
      menuItems.push({
        label: "Save Image As…",
        click: async () => {
          let defaultFilename = "image";
          try {
            const urlPathname = new URL(params.srcURL).pathname;
            const base = urlPathname.split("/").pop();
            if (base) defaultFilename = base.split("?")[0];
          } catch {
            // Ignore malformed URLs
          }
          const { filePath } = await electron.dialog.showSaveDialog(hostWin, {
            defaultPath: defaultFilename,
            filters: [
              { name: "Images", extensions: ["jpg", "jpeg", "png", "gif", "webp", "bmp", "svg"] },
              { name: "All Files", extensions: ["*"] },
            ],
          });
          if (!filePath) return;
          pendingSavePaths.set(params.srcURL, filePath);
          // If the download never starts, forget the path. Left behind, it would
          // send a later, unrelated download of the same address to this file.
          setTimeout(() => {
            if (pendingSavePaths.get(params.srcURL) === filePath) pendingSavePaths.delete(params.srcURL);
          }, 30000);
          webviewContents.downloadURL(params.srcURL);
        },
      });
      if (isWebUrl(params.srcURL)) {
        menuItems.push({
          label: "Open Image in New Tab",
          click: () => openInMainTab(params.srcURL, hostWin === mainWindow ? webviewContents.id : null, false, partitionOfContents(webviewContents)),
        });
      }
      menuItems.push({
        label: "Copy Image Address",
        click: () => electron.clipboard.writeText(params.srcURL),
      });
    }

    if (menuItems.length === 0) return;

    electron.Menu.buildFromTemplate(menuItems).popup({ window: hostWin });
  });

  // Handle guest page beforeunload dialogs (e.g. unsaved form changes)
  webviewContents.on("will-prevent-unload", (e) => {
    // Show a confirmation dialog instead of silently suppressing
    const choice = electron.dialog.showMessageBoxSync(hostWin, {
      type: "question",
      buttons: ["Leave Page", "Stay"],
      title: "Leave this page?",
      message: "Changes you made may not be saved.",
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) {
      e.preventDefault(); // Allow the navigation/close to proceed
    }
    // If choice === 1 (Stay), do nothing — the unload is already prevented
  });

  webviewContents.on("destroyed", () => {
    // When guest webContents is destroyed, notify renderer to close the tab
    if (!hostWin.isDestroyed()) {
      hostWin.webContents.send("webview-close", webviewContents.id);
    }
  });
}

// ===================== Child Windows ("Open in New Window") =====================

// Plain browser windows opened from a tab's menu, a bookmark or a link. Each shows
// one page with back, forward, reload and an address bar: no tabs, side panel or
// plugins, so it can't be mistaken for the main window. Each uses the sign-in
// profile of the tab or link it came from and closes when the main window closes.
const childWindows = new Set();
// Back/Forward history of the main window's tabs, kept across restarts.
const tabHistory = createTabHistory();
// Child window -> the sign-in profile partition its page uses ("" for Default).
const childWindowPartitions = new WeakMap();
const CHILD_WINDOW_MAX = 20;

// Opens url in a tab of the main window, or in a child window if the main window
// has gone (a child window's popups and links normally open as tabs, like a browser).
// openerId is the webContents id of the tab page that opened the link, if any,
// so plugins (Tree Style Tabs) can nest the new tab under it.
// background: the link was middle-clicked or Ctrl+clicked, so the tab may open
// without switching to it (the renderer checks the linkClickBackground setting).
// partition: the sign-in profile of the page the link came from, so the new tab
// stays in it ("" for Default).
// invert: the link was Ctrl+middle-clicked, so the renderer does the opposite of the setting.
function openInMainTab(url, openerId, background, partition, invert) {
  if (!isWebUrl(url)) return;
  const part = Profiles.isTabPartition(partition) ? partition || "" : "";
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("open-in-new-tab", url, typeof openerId === "number" ? openerId : null, background === true, part, invert === true);
  } else {
    createChildBrowserWindow(url, part);
  }
}

// Settings > Tabs & Windows > "Keep Pop-Out Windows on Top". Kept here because
// createChildBrowserWindow is synchronous; applyCoreWindowSettings updates it.
let popOutAlwaysOnTop = false;

// The settings device sign-on depends on: Settings > Sign-In & Permissions > "Use Windows
// Device Sign-On" (on by default) and each sign-in profile's own switch. Read
// for every Microsoft sign-in page load in tabs and pop-outs; see
// installSiteUserAgent and Profiles.deviceSignOnFor.
let signOnSettings = { windowsDeviceSignOn: true, profiles: [], temporaryProfileDeviceSignOn: true };

// Settings > Updates > "Update Plugins To" and the per-plugin overrides, read by
// the plugin directory to hold back updates below the chosen release stage.
let pluginStageSettings = { pluginUpdateStage: PluginStages.DEFAULT_UPDATE_STAGE, pluginUpdateStageOverrides: {} };

// Called whenever the settings change (and at startup) to apply core settings
// that main.js acts on itself.
function applyCoreWindowSettings(settings) {
  if (appLinks && settings) {
    appLinks.sync(settings).catch((err) => console.error("[Links] Couldn't apply the settings:", err.message));
  }
  applyTraySetting(settings);
  applyStartWithWindows(settings);
  signOnSettings = {
    windowsDeviceSignOn: !settings || settings.windowsDeviceSignOn !== false,
    profiles: Profiles.profilesOf(settings),
    temporaryProfileDeviceSignOn: !settings || settings.temporaryProfileDeviceSignOn !== false,
  };
  const stages = {
    pluginUpdateStage: settings && settings.pluginUpdateStage,
    pluginUpdateStageOverrides: (settings && settings.pluginUpdateStageOverrides) || {},
  };
  if (JSON.stringify(stages) !== JSON.stringify(pluginStageSettings)) {
    pluginStageSettings = stages;
    // Which updates are held back may have changed.
    if (pluginDirectory) broadcastPluginDirectory(pluginDirectory.getState());
  }
  const onTop = Boolean(settings && settings.popOutAlwaysOnTop === true);
  if (onTop === popOutAlwaysOnTop) return;
  popOutAlwaysOnTop = onTop;
  for (const win of childWindows) {
    if (!win.isDestroyed()) win.setAlwaysOnTop(onTop);
  }
}

// partition: the sign-in profile the page uses ("" or left out for Default).
function createChildBrowserWindow(url, partition) {
  if (!isWebUrl(url)) {
    console.warn("[Window] Blocked new window for non-web URL:", url);
    return null;
  }
  const part = partition || "";
  if (!Profiles.isTabPartition(part)) {
    console.warn("[Window] Blocked new window with partition:", part);
    return null;
  }
  if (childWindows.size >= CHILD_WINDOW_MAX) {
    console.warn("[Window] Too many windows open; not opening another.");
    return null;
  }

  // Cascade from the main window (or the window the request came from).
  const width = 1200;
  const height = 800;
  const anchor = electron.BrowserWindow.getFocusedWindow() || mainWindow;
  let x, y;
  if (anchor && !anchor.isDestroyed()) {
    const b = anchor.getBounds();
    x = b.x + 40;
    y = b.y + 40;
    if (!isWindowOnScreen({ x, y, width, height })) { x = undefined; y = undefined; }
  }

  const win = new electron.BrowserWindow({
    width,
    height,
    ...(x !== undefined && y !== undefined ? { x, y } : {}),
    alwaysOnTop: popOutAlwaysOnTop,
    minWidth: 400,
    minHeight: 300,
    title: "MSP++",
    icon: path.join(__dirname, "..", "..", "assets", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: true,
      webSecurity: true,
      sandbox: true,
    },
  });
  // A plain browser window: no File/Edit/View menu. Its shortcuts are handled in
  // handleChildWindowKey (page focused) and child-window.js (toolbar focused).
  win.setMenu(null);
  lockDownWindow(win);
  installAppContextMenu(win);
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isWebUrl(target)) openWebExternally(target);
    return { action: "deny" };
  });
  win.webContents.on("did-attach-webview", (event, webviewContents) => {
    setupGuestContents(win, webviewContents);
  });
  childWindows.add(win);
  childWindowPartitions.set(win, part);
  win.on("closed", () => {
    childWindows.delete(win);
    // The last page in a Temporary session may have been this one.
    scheduleTemporaryCleanup(part);
  });
  win.loadFile(path.join(__dirname, "..", "windows", "child-window.html"), { query: part ? { url, partition: part } : { url } });
  return win;
}

// Keyboard shortcuts for a child window while its page has focus. Returns true
// when the key was handled.
function handleChildWindowKey(win, contents, input) {
  const ctrl = input.control || input.meta;
  const key = input.key;
  const lower = typeof key === "string" ? key.toLowerCase() : "";
  try {
    if ((key === "F5" && !ctrl) || (ctrl && !input.alt && lower === "r")) {
      if (input.shift || (key === "F5" && ctrl)) contents.reloadIgnoringCache();
      else contents.reload();
      return true;
    }
    if (input.alt && !ctrl && key === "ArrowLeft") {
      if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
      return true;
    }
    if (input.alt && !ctrl && key === "ArrowRight") {
      if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
      return true;
    }
    if (ctrl && !input.shift && !input.alt && lower === "l") {
      win.webContents.send("focus-address-bar");
      return true;
    }
    if (ctrl && !input.shift && !input.alt && lower === "w") {
      win.close();
      return true;
    }
  } catch (err) {
    console.warn("[Window] Shortcut failed:", err && err.message);
  }
  return false;
}

// ===================== Log file and diagnostics =====================

// Where a webContents' page came from, for log lines: the app's own pages by
// name, anything else by its address without the query or fragment.
const APP_PAGE_NAMES = { "index.html": "main window", "settings.html": "settings", "child-window.html": "pop-out" };

function pageAddress(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") {
      const name = u.pathname.split("/").pop();
      return APP_PAGE_NAMES[name] || name;
    }
    if (u.protocol === "http:" || u.protocol === "https:") return u.origin + u.pathname;
    // data:, blob:, node: and other internal sources: the scheme and a little of the rest.
    return u.protocol === "data:" ? "data:" : (u.protocol + u.pathname).slice(0, 80);
  } catch {
    return String(url || "").split(/[?#]/)[0] || "blank";
  }
}

function contentsUrl(contents) {
  try { return contents && !contents.isDestroyed() ? contents.getURL() : ""; } catch { return ""; }
}

function describeContents(contents) {
  let type = "page";
  try { type = contents.getType(); } catch { /* destroyed */ }
  return type + " " + pageAddress(contentsUrl(contents));
}

const CONSOLE_LEVELS = ["debug", "info", "warning", "error"];
const pageErrorFilter = Diagnostics.createPageErrorFilter();

// Console messages from the app's own windows (warnings and errors: the main
// window, where plugin scripts and the side panel run, Settings and pop-out
// toolbars) and from site pages in tabs and windows (errors only, limited per
// site by pageErrorFilter). Written to the log only, not echoed to the console.
function onConsoleMessage(contents, event, legacyLevel, legacyMessage, legacyLine, legacySource) {
  // Electron 42 passes one details object; older builds passed the values.
  const details = event && typeof event.level === "string" ? event : null;
  const level = details ? details.level : CONSOLE_LEVELS[legacyLevel] || "info";
  const message = details ? details.message : legacyMessage;
  const line = details ? details.lineNumber : legacyLine;
  const sourceId = details ? details.sourceId : legacySource;
  if (level !== "warning" && level !== "error") return;

  const url = contentsUrl(contents);
  const appPage = url.startsWith("file:");
  if (!appPage && level !== "error") return;

  let where = "";
  if (sourceId) where = " (" + pageAddress(sourceId) + (line ? ":" + line : "") + ")";
  // Chrome's console styling (console.log("%cText", "color: red")) adds nothing.
  const text = String(message).replace(/%c/g, "");
  if (appPage) {
    log.write(level, pageAddress(url), [text + where]);
    return;
  }
  let host = "page";
  try {
    const u = new URL(url);
    host = "page:" + (u.host || u.protocol.replace(/:$/, ""));
  } catch { /* no address yet */ }
  const verdict = pageErrorFilter(host, message);
  if (!verdict.log) return;
  const note = verdict.dropped ? " [" + verdict.dropped + " similar errors from this site not logged]" : "";
  log.write("error", host, [text + where + note]);
}

function installErrorLogging() {
  // Monitor only: Electron still shows its own error dialog as before.
  process.on("uncaughtExceptionMonitor", (err, origin) => {
    log.write("error", "main", ["Uncaught exception (" + origin + "):", err]);
  });
  process.on("unhandledRejection", (reason) => {
    console.error("[App] Unhandled promise rejection:", reason);
  });

  electron.app.on("render-process-gone", (_event, contents, details) => {
    console.error("[App] Page process ended (" + details.reason + ", exit code " + details.exitCode + "): " + describeContents(contents));
  });
  electron.app.on("child-process-gone", (_event, details) => {
    if (details.reason === "clean-exit") return;
    console.error("[App] " + details.type + " process ended (" + details.reason + ", exit code " + details.exitCode + ")" +
      (details.name ? ": " + details.name : ""));
  });
  electron.app.on("web-contents-created", (_event, contents) => {
    contents.on("console-message", (...args) => {
      try { onConsoleMessage(contents, ...args); } catch { /* never break the page */ }
    });
    contents.on("preload-error", (_e, preloadPath, error) => {
      console.error("[App] Preload failed in " + describeContents(contents) + ":", error);
    });
    contents.on("unresponsive", () => {
      console.warn("[App] Not responding: " + describeContents(contents));
    });
  });
}

// Windows' name, version and build from the registry ("Windows 11 Pro 24H2
// (build 26100.2454)"); other systems from Electron.
function describeOs() {
  const os = require("os");
  if (process.platform === "darwin") return Promise.resolve("macOS " + process.getSystemVersion());
  if (process.platform !== "win32") return Promise.resolve(os.type() + " " + os.release());
  return new Promise((resolve) => {
    require("child_process").execFile("reg", ["query", Diagnostics.WINDOWS_KEY], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      const reg = err ? {} : Diagnostics.parseRegQuery(stdout);
      if (!reg.ProductName) {
        try { reg.ProductName = os.version(); } catch { /* old Node */ }
      }
      resolve(Diagnostics.describeWindows(reg, os.release()));
    });
  });
}

async function collectDiagnostics() {
  const os = require("os");
  let settings = {};
  try { settings = await loadSettings(); } catch { /* defaults below */ }
  let windowsSso = null;
  if (process.platform === "win32") {
    const sso = WindowsSso.getShared();
    windowsSso = { supported: sso.isSupported(), available: false };
    if (windowsSso.supported) {
      try { windowsSso.available = await sso.isAvailable(); } catch { /* unknown */ }
    }
  }
  const text = Diagnostics.buildDiagnosticsText({
    now: new Date(),
    appVersion: electron.app.getVersion(),
    updateStatus: updater ? updater.getStatus() : null,
    platform: process.platform,
    arch: process.arch,
    osText: await describeOs(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    locale: electron.app.getLocale(),
    uptimeSeconds: process.uptime(),
    memoryTotalBytes: os.totalmem(),
    plugins: pluginManager.getPluginInfo(),
    settings: {
      autoUpdate: settings.autoUpdate !== false,
      pluginUpdateStage: PluginStages.updateStageFor(pluginStageSettings, ""),
      windowsDeviceSignOn: settings.windowsDeviceSignOn !== false,
      closeToTray: settings.closeToTray === true,
      startWithWindows: settings.startWithWindows === true,
      startHiddenInTray: settings.startHiddenInTray === true,
      sitesInUse: pluginManager.getSites().map((s) => s.name),
    },
    windowsSso,
    logFile: log.file ? path.basename(log.file) : "",
    logLines: log.tail(Diagnostics.LOG_TAIL_LINES),
  });
  return log.redact(text);
}

async function copyDiagnostics() {
  try {
    const text = await collectDiagnostics();
    await electron.clipboard.writeText(text);
    return { ok: true, lines: text.split("\n").length - 1 };
  } catch (err) {
    console.error("[App] Copy diagnostics failed:", err);
    return { ok: false, error: "Couldn't collect the diagnostics: " + (err && err.message ? err.message : String(err)) };
  }
}

async function openLogFolder() {
  if (!log.dir) return { ok: false, error: "The log folder isn't available." };
  try {
    fs.mkdirSync(log.dir, { recursive: true });
    const error = await electron.shell.openPath(log.dir);
    return error ? { ok: false, error } : { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
}

// Help menu → Copy Diagnostics: says it worked, as there's no other sign.
function copyDiagnosticsFromMenu() {
  copyDiagnostics().then((result) => {
    const parent = electron.BrowserWindow.getFocusedWindow() || mainWindow;
    const opts = result.ok
      ? { type: "info", title: "MSP++", message: "Diagnostics copied", detail: "Paste them into your message or issue. API keys, passwords and tokens are left out, but have a quick look before sending." }
      : { type: "error", title: "MSP++", message: "Couldn't copy diagnostics", detail: result.error };
    if (parent && !parent.isDestroyed()) electron.dialog.showMessageBox(parent, opts);
    else electron.dialog.showMessageBox(opts);
  });
}

// ===================== Tray and Startup =====================
// Settings > General > Tray and Startup; see tray-startup.js.

let tray = null;
// "Keep Running in the Tray" (closeToTray).
let closeToTray = false;
// Set once MSP++ is really quitting, so the main window's close isn't turned
// into a hide.
let isQuitting = false;
let startRecovery = null; // set once plugins are about to load
// This start should stay in the tray (decided before the main window opens).
let startHidden = false;
// The saved window state was maximized but the window started hidden.
let pendingMaximize = false;
// The "still running in the tray" notification is shown once ever.
let trayHintShown = false;

function startupModeHere() {
  return TrayStartup.startupMode({
    platform: process.platform,
    windowsStore: process.windowsStore === true,
    isPackaged: electron.app.isPackaged,
  });
}

function trayImage() {
  const base = electron.nativeImage.createFromPath(path.join(__dirname, "..", "..", "assets", "icon.png"));
  if (base.isEmpty()) return base;
  const img = electron.nativeImage.createEmpty();
  for (const scaleFactor of [1, 1.5, 2]) {
    const size = Math.round(16 * scaleFactor);
    img.addRepresentation({ scaleFactor, buffer: base.resize({ width: size, height: size, quality: "best" }).toPNG() });
  }
  return img;
}

function createTray() {
  if (tray) return;
  try {
    tray = new electron.Tray(trayImage());
  } catch (err) {
    console.error("[Tray] Couldn't add the tray icon:", err);
    tray = null;
    return;
  }
  tray.setToolTip("MSP++");
  tray.on("click", () => showMainWindow());
  tray.setContextMenu(electron.Menu.buildFromTemplate([
    { label: "Show MSP++", click: () => showMainWindow() },
    { label: "Settings", click: () => createSettingsWindow() },
    { type: "separator" },
    { label: "Quit MSP++", click: () => { isQuitting = true; electron.app.quit(); } },
  ]));
}

function destroyTray() {
  if (!tray) return;
  tray.destroy();
  tray = null;
}

function applyTraySetting(settings) {
  const on = Boolean(settings && settings.closeToTray === true);
  if (settings && settings.trayHintShown === true) trayHintShown = true;
  if (on === closeToTray && Boolean(tray) === on) return;
  closeToTray = on;
  if (on) {
    createTray();
    return;
  }
  destroyTray();
  // Turned off while hidden: there'd be no way back to the window.
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) showMainWindow();
}

// Brings the main window back from the tray (or from minimized).
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  const wasHidden = !mainWindow.isVisible();
  if (pendingMaximize) {
    pendingMaximize = false;
    mainWindow.maximize();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (wasHidden) showSettingsReadProblem(mainWindow);
}

function hideMainWindowToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
  if (trayHintShown) return;
  trayHintShown = true;
  try {
    if (electron.Notification.isSupported()) {
      const n = new electron.Notification({
        title: "MSP++ is still running",
        body: "It's in the system tray, so reminders and notifications keep coming. Right-click the tray icon and choose Quit MSP++ to close it.",
        silent: true,
      });
      n.on("click", () => showMainWindow());
      n.show();
    }
  } catch (err) {
    console.error("[Tray] Couldn't show the tray notification:", err);
  }
  rememberTrayHintShown().catch((err) => console.error("[Tray] Couldn't save trayHintShown:", err));
}

async function rememberTrayHintShown() {
  await withSettingsLock(async () => {
    const raw = await readSettingsFile();
    if (raw.trayHintShown === true) return;
    raw.trayHintShown = true;
    await saveSettings(raw);
  });
}

// Runs a PowerShell script (Windows only). Resolves with its output, or rejects.
function runPowerShell(script, timeoutMs) {
  return new Promise((resolve, reject) => {
    require("child_process").execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout: timeoutMs || 20000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          err.message += stderr ? " " + String(stderr).trim().slice(0, 500) : "";
          reject(err);
        } else {
          resolve(String(stdout || ""));
        }
      },
    );
  });
}

// Whether this start should go straight to the tray. For the Store build this
// asks Windows when the desktop started, which takes a moment, so only when the
// settings ask for it.
async function decideStartHidden(settings) {
  if (!TrayStartup.wantsHiddenStart(settings)) return false;
  const mode = startupModeHere();
  let storeSignInAgeMs = null;
  if (mode === "store") {
    try {
      const out = await runPowerShell(TrayStartup.EXPLORER_START_SCRIPT, 5000);
      const started = Number(out.trim());
      if (Number.isFinite(started) && started > 0) {
        storeSignInAgeMs = Date.now() - Math.round(process.uptime() * 1000) - started;
      }
    } catch (err) {
      console.error("[Startup] Couldn't tell when Windows signed in:", err.message);
    }
  }
  return TrayStartup.shouldStartHidden({ argv: process.argv, settings, mode, storeSignInAgeMs });
}

// Last state of the Store startup task (null: not asked yet).
let storeStartupState = null;
// The startup change being applied; getStartupStatus waits for it.
let startupApply = Promise.resolve();
let startupAppliedKey = null;

// Keeps Windows' startup list in step with Start with Windows (and whether that
// start should be hidden).
function applyStartWithWindows(settings) {
  const mode = startupModeHere();
  if (mode === "unsupported" || !settings) return;
  const opts = TrayStartup.loginItemOptions(settings, process.env, process.execPath);
  const key = JSON.stringify(opts);
  if (key === startupAppliedKey) return;
  const first = startupAppliedKey === null;
  startupAppliedKey = key;
  if (mode === "login-item") {
    try {
      electron.app.setLoginItemSettings(opts);
    } catch (err) {
      console.error("[Startup] Couldn't update Windows' startup list:", err);
    }
    return;
  }
  // Store: at start-up, leave the task alone while the setting is off, so a
  // normal start doesn't run PowerShell.
  if (first && !opts.openAtLogin) return;
  const action = opts.openAtLogin ? "enable" : "disable";
  startupApply = startupApply.then(async () => {
    try {
      storeStartupState = TrayStartup.parseStoreState(await runPowerShell(TrayStartup.storeStartupScript(action)));
      console.log("[Startup] Store startup task " + action + ": " + (storeStartupState || "unknown state"));
    } catch (err) {
      console.error("[Startup] Couldn't " + action + " the Store startup task:", err.message);
    }
  });
}

async function getStartupStatus() {
  const mode = startupModeHere();
  await startupApply;
  const settings = await loadSettings();
  let loginItem = null;
  if (mode === "login-item") {
    try {
      const opts = TrayStartup.loginItemOptions(settings, process.env, process.execPath);
      loginItem = electron.app.getLoginItemSettings({ path: opts.path, args: opts.args, name: opts.name });
    } catch (err) {
      console.error("[Startup] Couldn't read Windows' startup list:", err);
    }
  } else if (mode === "store") {
    try {
      storeStartupState = TrayStartup.parseStoreState(await runPowerShell(TrayStartup.storeStartupScript("get")));
    } catch (err) {
      console.error("[Startup] Couldn't read the Store startup task:", err.message);
    }
  }
  return Object.assign(
    { mode, trayHidden: Boolean(mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) },
    TrayStartup.describeStartup({ mode, setting: settings.startWithWindows === true, loginItem, storeState: storeStartupState }),
  );
}

// ===================== Application Menu =====================

// Items plugins add with api.addMenuItem — shown at the end of the Edit menu.
let pluginMenuItems = [];

function setApplicationMenu() {
  const pluginEditItems = pluginMenuItems.length
    ? [
        { type: "separator" },
        ...pluginMenuItems.map((item) => ({
          label: item.label,
          accelerator: item.accelerator,
          click: () => {
            try { item.click(); } catch (err) {
              console.error(`[Plugin:${item.pluginId}] Menu item "${item.label}" failed:`, err);
            }
          },
        })),
      ]
    : [];

  const menuTemplate = [
    {
      label: "File",
      submenu: [{ role: "quit" }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        { type: "separator" },
        {
          label: "Find...",
          accelerator: "CmdOrCtrl+F",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("find-in-page");
            }
          },
        },
        ...pluginEditItems,
        { type: "separator" },
        {
          label: "Customize Layout...",
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
            mainWindow.webContents.send("layout-edit");
          },
        },
        {
          label: "Settings",
          accelerator: "CmdOrCtrl+,",
          click: () => { createSettingsWindow(); },
        },
      ],
    },
    {
      label: "View",
      submenu: [
        // Reload acts on the page in the active tab, as in a browser. Reloading the
        // app window itself would close every tab's page and the note being typed.
        {
          label: "Reload Tab",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("reload-active-tab", { ignoreCache: false });
            }
          },
        },
        {
          label: "Hard Reload Tab",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("reload-active-tab", { ignoreCache: true });
            }
          },
        },
        {
          label: "Refresh All Tabs",
          accelerator: "CmdOrCtrl+Alt+R",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("refresh-all-tabs");
            }
          },
        },
        {
          label: "Command Palette...",
          accelerator: "CmdOrCtrl+K",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("tab-shortcut", { action: "command-palette" });
            }
          },
        },
        {
          label: "Focus Address Bar",
          accelerator: "CmdOrCtrl+L",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send("focus-address-bar");
            }
          },
        },
        { role: "toggleDevTools" },
        // For plugin development: reloads the app's own window. No shortcut on purpose.
        {
          label: "Reload App Window",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
          },
        },
        { type: "separator" },
        // Zoom acts on the active tab's page, not the app's own toolbar.
        { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: () => sendPageZoom("reset") },
        { label: "Zoom In", accelerator: "CmdOrCtrl+=", click: () => sendPageZoom("in") },
        { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: () => sendPageZoom("out") },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "close" }],
    },
    {
      label: "Help",
      submenu: [
        { label: "Copy Diagnostics", click: () => copyDiagnosticsFromMenu() },
        { label: "Open Log Folder", click: () => { openLogFolder(); } },
      ],
    },
  ];

  const menu = electron.Menu.buildFromTemplate(menuTemplate);
  electron.Menu.setApplicationMenu(menu);
}

const WHEEL_ZOOM_INTERVAL_MS = 120;

// Ask the renderer to zoom the active tab's page ("in", "out" or "reset").
function sendPageZoom(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("page-zoom", { action });
  }
}

// Called by the plugin manager whenever a plugin adds a menu item. Plugins load
// before the window exists, so the menu is only rebuilt once the app is ready.
function rebuildPluginMenu(items) {
  pluginMenuItems = items.slice();
  if (electron.app.isReady()) setApplicationMenu();
}

let settingsWindow = null;

function loadMainWindowState() {
  try {
    if (!MAIN_WINDOW_STATE_FILE) return null;
    const raw = fs.readFileSync(MAIN_WINDOW_STATE_FILE, "utf-8");
    const s = JSON.parse(raw);
    if (typeof s.x === "number" && typeof s.y === "number" &&
        typeof s.width === "number" && typeof s.height === "number") {
      return s;
    }
  } catch { /* no saved state */ }
  return null;
}

function isWindowOnScreen(bounds) {
  return electron.screen.getAllDisplays().some(function (d) {
    const wa = d.workArea;
    return bounds.x < wa.x + wa.width &&
           bounds.x + bounds.width > wa.x &&
           bounds.y < wa.y + wa.height &&
           bounds.y + bounds.height > wa.y;
  });
}

function saveMainWindowState(bounds, maximized) {
  if (!MAIN_WINDOW_STATE_FILE) return;
  try {
    safeFile.writeFileAtomicSync(MAIN_WINDOW_STATE_FILE, JSON.stringify({ ...bounds, maximized: !!maximized }));
  } catch (e) {
    console.error("[Main window] Error saving window state:", e);
  }
}

// target (optional): the part of Settings to show, { panel, section? } for one
// of the pages in src/shared/settings-pages.js (or "plugins" / "browse"), or
// { plugin: "<plugin id>" } for that plugin's tab. From the command palette.
function settingsTarget(target) {
  return SettingsPages.normalizeTarget(target);
}

// Settings is a single page with no back button, so nothing may ever replace it.
// A web link clicked there (a plain click, middle-click, Ctrl+click, a
// target="_blank" link or window.open from a plugin's settings tab) opens in a
// pop-out window instead, like Open in New Window, and follows Keep Pop-Out
// Windows on Top. Anything that isn't a web page is just blocked.
// lockDownWindow has already cancelled the navigation; this runs after it.
function installSettingsLinkHandling(win) {
  win.webContents.on("will-navigate", (event, url) => {
    if (isWebUrl(url)) createChildBrowserWindow(url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) createChildBrowserWindow(url);
    return { action: "deny" };
  });
  // Pages shown inside Settings (the Metrics Bar dashboard picker) may move
  // around their own site to sign in, but their new windows and popups open as
  // pop-out windows too, never as a second copy of Settings.
  win.webContents.on("did-attach-webview", (event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (isWebUrl(url)) createChildBrowserWindow(url);
      return { action: "deny" };
    });
  });
}

function createSettingsWindow(target) {
  const show = settingsTarget(target);
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (show) settingsWindow.webContents.send("settings-show", show);
    settingsWindow.focus();
    return;
  }

  const width = 720;
  const height = 780;
  let winX, winY;
  if (mainWindow && !mainWindow.isDestroyed()) {
    const mb = mainWindow.getBounds();
    winX = Math.round(mb.x + (mb.width - width) / 2);
    winY = Math.round(mb.y + (mb.height - height) / 2);
  }

  settingsWindow = new electron.BrowserWindow({
    width,
    height,
    x: winX,
    y: winY,
    minWidth: 600,
    minHeight: 500,
    title: "Settings",
    icon: path.join(__dirname, "..", "..", "assets", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: true,
      webSecurity: true,
      sandbox: true,
    },
  });
  lockDownWindow(settingsWindow);
  installSettingsLinkHandling(settingsWindow);
  settingsWindow.loadFile(path.join(__dirname, "..", "windows", "settings.html"), show ? { query: show } : undefined);
  settingsWindow.on("closed", () => { settingsWindow = null; });
}

// Core settings the import prompt names (settingsTransfer.sensitiveChanges);
// plugins add their own with manifest "sensitiveSettings".
const CORE_SENSITIVE_SETTINGS = [
  { key: "pluginAutoUpdate", label: "Install plugin updates automatically" },
  { key: "pluginUpdateStage", label: "Update plugins to (lowest release stage)" },
];

// Deletes the stored API keys (and their "set" flags and bindings) of a plugin
// being removed with its data. Credentials declared by another installed plugin
// stay.
async function forgetPluginCredentials(id) {
  const info = pluginManager.getPluginInfo();
  const own = (info.find((p) => p.id === id) || {}).credentials || [];
  const shared = new Set(info.filter((p) => p.id !== id).flatMap((p) => p.credentials || []));
  const names = own.filter((n) => !shared.has(n));
  if (!names.length) return;
  await withSettingsLock(async () => {
    const raw = await readSettingsFile();
    let changed = false;
    // Exact names only (the credential's own four settings plus the bindings its
    // manifest declares), so an unrelated setting sharing a prefix is kept.
    const doomed = settingsTransfer.credentialSettingNames(names, pluginManager.getCredentialFields());
    for (const key of Object.keys(raw)) {
      if (doomed.has(key)) { delete raw[key]; changed = true; }
    }
    if (!changed) return;
    if (!(await saveSettings(raw))) return;
    const settings = applySettingsDefaults(raw);
    pluginManager.updateSettings(settings);
    applyCoreWindowSettings(settings);
    const publicSettings = toPublicSettings(settings);
    pluginManager.fireEvent("settings:changed", publicSettings);
    electron.BrowserWindow.getAllWindows().forEach((win) => {
      if (!win.isDestroyed()) win.webContents.send("settings-changed", publicSettings);
    });
  });
}

function fromMainWindow(event) {
  return !!(mainWindow && !mainWindow.isDestroyed() && event && event.sender === mainWindow.webContents);
}

function fromSettingsWindow(event) {
  return !!(settingsWindow && !settingsWindow.isDestroyed() && event && event.sender === settingsWindow.webContents);
}

// Whether the window that sent a sensitive IPC call may make it (see ipc-senders.js).
function senderOk(event, channel) {
  const kind = fromMainWindow(event) ? "main" : fromSettingsWindow(event) ? "settings" : null;
  if (ipcSenders.senderAllowed(channel, kind)) return true;
  ipcSenders.noteRefused(channel);
  return false;
}

function broadcastPluginDirectory(state) {
  for (const win of [mainWindow, settingsWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send("plugin-directory-status", state);
  }
}

// Fetches the plugin directory and tells the windows what's new. With
// "Install plugin updates automatically" on, a scheduled check also stages the
// updates (they apply at the next start).
async function checkPluginDirectory({ scheduled = false } = {}) {
  let state = await pluginDirectory.refresh();
  if (scheduled && state.updates.length) {
    const settings = await loadSettings().catch(() => ({}));
    if (settings && settings.pluginAutoUpdate === true) {
      const result = await pluginDirectory.updateAll();
      if (!result.success) console.warn("[PluginDirectory] Automatic update failed:", result.error);
      state = pluginDirectory.getState();
    }
  }
  broadcastPluginDirectory(state);
  // Other developers' repositories, not waited for: a slow one holds nothing up.
  // Their updates are never installed by themselves.
  pluginDirectory.refreshRepositories(() => broadcastPluginDirectory(pluginDirectory.getState()));
  return state;
}

async function movedPluginList() {
  try {
    const file = path.join(__dirname, "..", "plugin-system", "moved-plugins.json");
    const list = JSON.parse(await fsp.readFile(file, "utf-8")).plugins;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function movedPluginIds() {
  return (await movedPluginList()).map((p) => p && p.id).filter(Boolean);
}

// Plugins that were bundled up to 0.7 and live in the plugin directory now
// (moved-plugins.json), which this copy doesn't have and hasn't offered yet.
async function findMovedPlugins() {
  const userData = electron.app.getPath("userData");
  const readText = (file) => fsp.readFile(file, "utf-8").catch(() => "");
  const parse = (text, fallback) => { try { return JSON.parse(text) || fallback; } catch { return fallback; } };
  return PluginDirectory.findMovedPlugins({
    userData,
    moved: await movedPluginList(),
    settings: await readSettingsFile(),
    pluginsConfig: parse(await readText(path.join(DATA_DIR, "plugins-config.json")), {}),
    installedIds: pluginManager.getPluginInfo().map((p) => p.id),
    handled: PluginDirectory.readMovedHandled(userData),
    tabsText: await readText(TABS_FILE),
    existingInstall: settingsExistedAtStart,
  });
}

const PLUGIN_CHECK_DELAY_MS = 30 * 1000;
const PLUGIN_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

let directoryFetch = null;

function startPluginDirectory() {
  directoryFetch = directoryFetch || createNetFetch((options) => electron.net.request(options));
  // A different index for development and testing only, never in a release build.
  const override = !electron.app.isPackaged && process.env.MSP_PLUGIN_DIRECTORY_URL;
  pluginDirectory = PluginDirectory.createPluginDirectory({
    repositoriesEnabled: repositoriesEnabled(),
    userData: electron.app.getPath("userData"),
    appVersion: electron.app.getVersion(),
    getInstalled: () => pluginManager.getPluginInfo(),
    getUpdateStage: (id) => PluginStages.updateStageFor(pluginStageSettings, id),
    hasStageOverride: (id) => PluginStages.hasOverride(pluginStageSettings, id),
    indexUrl: override || PluginDirectory.DEFAULT_INDEX_URL,
    // net.request goes through the system proxy settings, like the tabs do.
    // Not net.fetch: in Electron 42 an odd answer from the server makes it
    // throw in the main process instead of failing the request (net-fetch.js).
    // A file:// development index still uses net.fetch (net.request is http(s) only).
    fetchImpl: electron.net && typeof electron.net.request === "function"
      ? (url, opts) => (/^https?:/i.test(String(url)) ? directoryFetch(url, opts) : electron.net.fetch(url, opts))
      : (url, opts) => fetch(url, opts),
  });
  const userData = electron.app.getPath("userData");
  pluginSetup.active = PluginDirectory.needsPluginSetup({
    installed: pluginManager.getPluginInfo(),
    dontAsk: PluginDirectory.readSetupState(userData).dontAsk,
  });
  pluginSetup.ready = findMovedPlugins().then((moved) => {
    if (pluginSetup.active) pluginSetup.movedOffer = moved;
    else pluginDirectory.setMoved(moved);
  }).catch((err) => {
    console.error("[PluginDirectory] Couldn't check for moved plugins:", err);
  });
  const run = () => checkPluginDirectory({ scheduled: true }).catch((err) => {
    console.error("[PluginDirectory] Check failed:", err);
  });
  setTimeout(run, PLUGIN_CHECK_DELAY_MS).unref?.();
  setInterval(run, PLUGIN_CHECK_INTERVAL_MS).unref?.();
}

function registerIpcHandlers() {
  function sanitizeTabUrls(tabUrls) {
    if (!Array.isArray(tabUrls)) return [];
    return tabUrls.filter((entry) => {
      const url = typeof entry === "string" ? entry : entry?.url;
      if (typeof url !== "string") return false;
      try {
        const p = new URL(url);
        return p.protocol === "http:" || p.protocol === "https:";
      } catch { return false; }
    });
  }

  // The window's tab list plus each tab's Back/Forward history (tab-history.js).
  function tabEntriesToSave(tabUrls) {
    return sanitizeTabUrls(sanitizeTabUrls(tabUrls).map((entry) => tabHistory.describe(entry)));
  }

  // Save open tab URLs to disk (async, returns result)
  electron.ipcMain.handle("save-tabs", async (event, tabUrls) => {
    await ensureDataDir();
    try {
      await safeFile.writeFileAtomic(TABS_FILE, JSON.stringify(tabEntriesToSave(tabUrls), null, 2));
      return { success: true };
    } catch (e) {
      console.error("[Tabs] Error saving tabs:", e);
      return { success: false };
    }
  });

  // Save open tab URLs to disk (fire-and-forget sync path used by beforeunload)
  electron.ipcMain.on("save-tabs-sync", (event, tabUrls) => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      safeFile.writeFileAtomicSync(TABS_FILE, JSON.stringify(tabEntriesToSave(tabUrls), null, 2));
    } catch (e) {
      console.error("[Tabs] Error saving tabs (sync):", e);
    }
  });

  // Open a URL in the user's default browser
  electron.ipcMain.handle("open-in-browser", async (event, url) => {
    if (url && typeof url === "string") {
      // Only allow http/https URLs to prevent opening file:// or other schemes
      try {
        const parsed = new URL(url);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          openWebExternally(url);
        } else {
          console.warn("[Browser] Blocked non-http URL:", parsed.protocol);
        }
      } catch {
        console.warn("[Browser] Invalid URL:", url);
      }
    }
    return { success: true };
  });

  // Open a web page in a plain child window ("Open in New Window"), in the
  // sign-in profile partition given ("" or left out for Default).
  electron.ipcMain.handle("open-in-new-window", (event, url, partition) => {
    if (!senderOk(event, "open-in-new-window")) return { success: false };
    if (typeof url !== "string") return { success: false };
    if (partition !== undefined && partition !== null && !Profiles.isTabPartition(partition)) return { success: false };
    return { success: Boolean(createChildBrowserWindow(url, partition || "")) };
  });

  // A child window's "move to a tab" button: open its page in the main window,
  // in the window's sign-in profile.
  electron.ipcMain.handle("open-in-main-tab", (event, url) => {
    if (!isWebUrl(url) || !mainWindow || mainWindow.isDestroyed()) return { success: false };
    const sender = electron.BrowserWindow.fromWebContents(event.sender);
    openInMainTab(url, null, false, (sender && childWindowPartitions.get(sender)) || "");
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return { success: true };
  });

  // Open (or focus) the settings window
  // Settings > Customize Layout: bring the main window forward and start Edit Mode there.
  electron.ipcMain.handle("layout-edit-start", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send("layout-edit");
    return true;
  });

  // The page history of one of this window's webviews, for the Back/Forward menus.
  electron.ipcMain.handle("get-nav-history", (event, webContentsId) => {
    if (!Number.isInteger(webContentsId)) return null;
    const wc = electron.webContents.fromId(webContentsId);
    if (!wc || wc.isDestroyed() || wc.hostWebContents !== event.sender) return null;
    const nav = wc.navigationHistory;
    return {
      index: nav.getActiveIndex(),
      entries: nav.getAllEntries().map((e) => ({ url: String(e.url || ""), title: String(e.title || "") })),
    };
  });

  electron.ipcMain.handle("open-settings-window", (event, target) => {
    createSettingsWindow(target);
  });

  // Load settings from disk (returns public form — aiApiKey stripped, aiApiKeySet added)
  electron.ipcMain.handle("load-settings", async () => {
    return toPublicSettings(await loadSettings());
  });

  // Save settings to disk and notify the renderer.
  //
  // The payload is a patch: only the keys in it change, everything else keeps
  // the value on disk. Each window (and each plugin in it) holds its own copy of
  // the settings, and those copies go out of date; replacing the whole file with
  // one of them used to undo changes made elsewhere. Callers should send just
  // the keys they changed. A caller that still sends a whole copy keeps working.
  electron.ipcMain.handle("save-settings", (event, settings) => withSettingsLock(async () => {
    if (!senderOk(event, "save-settings")) return { success: false };
    if (typeof settings !== "object" || settings === null || Array.isArray(settings)) {
      return { success: false };
    }
    const existing = await loadSettings();
    const merged = Object.assign({}, existing, settings);
    // If caller didn't supply a new plaintext key, preserve whatever encrypted key
    // is on disk. Saving with "<name>Remove": true deletes the stored key instead.
    const credentialFields = pluginManager.getCredentialFields();
    for (const c of credentialFields) {
      const removing = settings[c.remove] === true;
      delete merged[c.remove];
      delete merged[c.flag];
      if (removing) {
        delete merged[c.plain];
        delete merged[c.encrypted];
      } else if (!settings[c.plain]) {
        merged[c.encrypted] = existing[c.encrypted];
        if (existing[c.plain]) merged[c.plain] = existing[c.plain]; // backward compat
      }
    }
    const isValid = (s) => validateSettings(s) && pluginManager.validatePluginSettings(s);
    // API keys are never reset: losing one is worse than a refused save.
    const keepKeys = Object.keys(settings).concat(credentialFields.flatMap((c) => [c.plain, c.encrypted]));
    const repaired = repairStoredSettings(merged, keepKeys,
      Object.assign({}, DEFAULT_SETTINGS, pluginManager.getPluginDefaultSettings()), isValid);
    if (!repaired) {
      console.warn("[Settings] Rejected invalid settings payload");
      return { success: false };
    }
    if (repaired.reset.length) {
      console.warn("[Settings] Reset invalid stored settings so the save could go ahead:", repaired.reset.join(", "));
    }
    const toSave = await pluginManager.transformSettingsForSave(repaired.settings);
    // Plugin transformers always strip the plaintext key; if one couldn't encrypt
    // a newly entered key (OS credential storage unavailable, or its plugin is
    // disabled), saving would drop or expose the key, so refuse and tell the
    // settings window.
    for (const c of credentialFields) {
      if (settings[c.plain] && (!toSave[c.encrypted] || toSave[c.plain])) {
        console.warn("[Settings] Rejected API key: OS credential encryption unavailable");
        return {
          success: false,
          error: "The API key could not be saved because secure credential storage isn't available on this computer.",
        };
      }
    }
    if (!(await saveSettings(toSave))) return { success: false, error: SETTINGS_WRITE_ERROR };
    const publicMerged = toPublicSettings(toSave);
    // Plugins get the new settings before the event, so one that calls
    // getSettings() in its handler sees them.
    pluginManager.updateSettings(toSave);
    applyCoreWindowSettings(toSave);
    pluginManager.fireEvent("settings:changed", publicMerged);
    const sender = electron.BrowserWindow.fromWebContents(event.sender);
    electron.BrowserWindow.getAllWindows().forEach((win) => {
      if (win !== sender && !win.isDestroyed()) {
        win.webContents.send("settings-changed", publicMerged);
      }
    });
    return { success: true };
  }));

  // "saved notes", "saved notes and timers": labels in a sentence, first letter lowercased.
  function listLabels(labels) {
    const words = labels.map(settingsTransfer.inSentence);
    return words.length > 1 ? words.slice(0, -1).join(", ") + " and " + words[words.length - 1] : words[0] || "";
  }

  // The plugin data Export Settings can include, for the checkboxes next to it.
  electron.ipcMain.handle("settings-transfer-options", async () => ({
    pluginData: pluginManager.getTransferProviders(),
    sounds: (await sounds().list()).length,
  }));

  // Settings export: writes app and plugin settings to a JSON file the user picks.
  // options.pluginData lists the plugins whose data (saved notes, say) the person
  // ticked to include. With options.password the whole file is encrypted, and
  // only then can options.apiKeys put the API keys in it.
  electron.ipcMain.handle("export-settings", async (event, options) => {
    if (!senderOk(event, "export-settings")) return { success: false, error: "Not available" };
    const wanted = options && Array.isArray(options.pluginData)
      ? options.pluginData.filter((id) => typeof id === "string").slice(0, 50) : [];
    const wantTabs = Boolean(options && options.openTabs === true);
    const wantSounds = Boolean(options && options.sounds === true);
    const encrypt = Boolean(options && options.encrypt === true);
    const password = encrypt && typeof options.password === "string" ? options.password : "";
    const wantKeys = Boolean(options && options.apiKeys === true);
    if (wantKeys && !encrypt) return { success: false, error: "API keys can only go in an encrypted backup." };
    if (encrypt) {
      const strength = PasswordStrength.check(password);
      if (!strength.ok) return { success: false, error: strength.message };
    }
    const parent = electron.BrowserWindow.fromWebContents(event.sender) || undefined;
    const result = await electron.dialog.showSaveDialog(parent, {
      title: "Export Settings",
      defaultPath: path.join(electron.app.getPath("documents"), settingsTransfer.defaultExportFileName(undefined, encrypt)),
      filters: [{ name: "MSP++ settings", extensions: ["json"] }],
      buttonLabel: "Export",
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    try {
      // With defaults filled in, so the file carries every setting of the plugins
      // this PC has (an import keeps settings the file doesn't have).
      const labels = new Map(pluginManager.getTransferProviders().map((p) => [p.id, p.label]));
      const extra = await pluginManager.exportTransferData(wanted);
      const pluginData = {};
      for (const [id, data] of Object.entries(extra.data)) pluginData[id] = { label: labels.get(id) || id, data };
      const openTabs = wantTabs ? (await safeFile.readJsonFile(TABS_FILE)).value : undefined;
      const saved = await loadSettings();
      let keys = { credentials: {}, left: [] };
      if (wantKeys) {
        // Run the plugins' save hooks on a copy, without saving it: they record
        // the server an older key never had written down.
        const bound = await pluginManager.transformSettingsForSave(saved);
        keys = await credentialTransfer.collect(bound, pluginManager.getCredentialFields(),
          pluginManager.getCredentialTransfers(), { decrypt: keyCrypt.decrypt, owner: credentialOwner });
      }
      const added = wantSounds ? await sounds().exportAll() : { sounds: [], unread: [] };
      const data = settingsTransfer.buildSettingsExport(
        saved,
        pluginManager.getPluginInfo(),
        pluginManager.getCredentialFields(),
        electron.app.getVersion(),
        undefined,
        pluginData,
        { openTabs, credentials: keys.credentials, sounds: added.sounds,
          repositories: pluginDirectory ? pluginDirectory.repositorySources() : {} },
      );
      // Plugin data can be large, so no indenting once it's in.
      let text = Object.keys(pluginData).length || data.sounds || encrypt ? JSON.stringify(data) : JSON.stringify(data, null, 2);
      if (Buffer.byteLength(text, "utf-8") > settingsTransfer.MAX_IMPORT_BYTES) {
        return { success: false, error: "The backup would be too large to import again. Untick some data and try again." };
      }
      if (encrypt) {
        // Encrypted in memory: no plain copy is ever written.
        text = await backupCrypto.encryptBackup(text, password);
      }
      await fsp.writeFile(result.filePath, text, "utf-8");
      const included = Object.keys(pluginData).map((id) => pluginData[id].label);
      if (data.openTabs) included.push("Open tabs");
      if (data.sounds) included.push("Added sounds");
      return {
        success: true, filePath: result.filePath, included, reasons: extra.reasons,
        failed: extra.failed.concat(added.unread.map((name) => "the sound " + name)),
        encrypted: encrypt,
        keys: Object.keys(data.credentials || {}).map((name) => data.credentials[name].plugin || name),
        keysAsked: wantKeys,
        keysLeft: keys.left.map((k) => k.plugin + ": " + k.reason + "."),
      };
    } catch (err) {
      console.error("[Settings] Export failed:", err);
      return { success: false, error: "The settings couldn't be saved to that file." };
    }
  });

  // Sensitive settings of every plugin in the directory and in added
  // repositories, installed or not (when they've been fetched), and the
  // directory's defaults.
  function directorySensitiveSettings() {
    const state = pluginDirectory ? pluginDirectory.getState() : null;
    const official = state ? state.plugins.flatMap((p) => p.sensitiveSettings || []) : [];
    const defaults = {};
    for (const s of official) if (s.default !== undefined) defaults[s.key] = s.default;
    // Another developer's "default" is not taken: it would keep the value from
    // being asked about.
    const thirdParty = (state ? state.repositories : []).flatMap((r) => r.plugins)
      .flatMap((p) => p.sensitiveSettings || [])
      .map((s) => ({ key: s.key, label: s.label }));
    return { watched: official.concat(thirdParty), defaults };
  }

  // Reads and checks an export file picked for import. An encrypted one comes
  // back as { ok, locked } for unlockBackup.
  async function readBackupFile(file) {
    const tooLarge = { ok: false, error: "The file is too large to be an MSP++ settings export." };
    let text;
    try {
      const stat = await fsp.stat(file);
      if (stat.size > settingsTransfer.MAX_ENCRYPTED_BYTES) return tooLarge;
      text = await fsp.readFile(file, "utf-8");
    } catch (err) {
      console.error("[Settings] Import read failed:", err);
      return { ok: false, error: "The file couldn't be read." };
    }
    try {
      const parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
      if (backupCrypto.isEncryptedBackup(parsed)) return { ok: true, locked: parsed };
    } catch { /* parseSettingsExport says what's wrong */ }
    return settingsTransfer.parseSettingsExport(text, pluginManager.getCredentialFields());
  }

  async function unlockBackup(locked, password) {
    let text;
    try {
      text = await backupCrypto.decryptBackup(locked, password);
    } catch (err) {
      if (!err.code) console.error("[Settings] Couldn't decrypt the backup:", err.message);
      return { ok: false, retry: err.code === "wrong-password", error: err.code ? err.message : "The file couldn't be decrypted." };
    }
    return settingsTransfer.parseSettingsExport(text, pluginManager.getCredentialFields(), { encrypted: true });
  }

  // An encrypted file picked on the Settings page, waiting for its password.
  let lockedImport = null;

  electron.ipcMain.handle("import-settings-cancel", (event) => {
    if (senderOk(event, "import-settings-cancel")) lockedImport = null;
    return true;
  });

  electron.ipcMain.handle("backup-generate-password", (event) =>
    (senderOk(event, "backup-generate-password") ? backupCrypto.generatePassword() : ""));
  electron.ipcMain.handle("backup-copy-password", (event, text) => {
    if (!senderOk(event, "backup-copy-password") || typeof text !== "string" || !text || text.length > PasswordStrength.MAX_LENGTH) return false;
    PrivateClipboard.getShared().writePrivate(text);
    return true;
  });

  // Settings import: replaces this PC's settings with the ones in an export file.
  // API keys saved on this PC are kept. Plugin on/off changes apply after a restart.
  electron.ipcMain.handle("import-settings", async (event, payload) => {
    if (!senderOk(event, "import-settings")) return { success: false, error: "Not available" };
    const parent = electron.BrowserWindow.fromWebContents(event.sender) || undefined;
    let parsed;
    if (payload && typeof payload.password === "string") {
      const waiting = lockedImport;
      if (!waiting || waiting.sender !== event.sender) return { success: false, error: "Pick the file again." };
      parsed = await unlockBackup(waiting.file, payload.password);
      // Cancelled, or another file picked, while the password was checked.
      if (lockedImport !== waiting) return { cancelled: true };
      if (!parsed.ok && parsed.retry) return { success: false, needsPassword: true, error: parsed.error };
      lockedImport = null;
    } else {
      lockedImport = null;
      const picked = await electron.dialog.showOpenDialog(parent, {
        title: "Import Settings",
        filters: [{ name: "MSP++ settings", extensions: ["json"] }],
        properties: ["openFile"],
        buttonLabel: "Import",
      });
      if (picked.canceled || !picked.filePaths.length) return { cancelled: true };
      parsed = await readBackupFile(picked.filePaths[0]);
      if (parsed.locked) {
        const waiting = { sender: event.sender, file: parsed.locked };
        lockedImport = waiting;
        event.sender.once("destroyed", () => { if (lockedImport === waiting) lockedImport = null; });
        return { success: false, needsPassword: true };
      }
    }
    if (!parsed.ok) return { success: false, error: parsed.error };
    const imported = parsed.data;
    // Settings that change where pages go or what gets installed are named in the
    // prompt, and can be left out, so a settings file someone sent can't quietly
    // set them.
    const listed = directorySensitiveSettings();
    const sensitive = settingsTransfer.sensitiveChanges(
      Object.assign(listed.defaults, await readSettingsFile()), imported.settings,
      CORE_SENSITIVE_SETTINGS.concat(pluginManager.getSensitiveSettings(), listed.watched));

    // Plugin data in the file (saved notes, say) is added to what's here, never
    // replacing it; a checkbox in the prompt can leave it out.
    const dataLabels = Object.values(imported.pluginData).map((p) => p.label);
    if (imported.openTabs.length) dataLabels.push("Open tabs");
    if (imported.sounds.length) dataLabels.push("Added sounds");
    const keyList = credentialTransfer.describe(imported.credentials, credentialPluginName, pluginManager.getCredentialFields());
    const extras = keyList.length ? dataLabels.concat("API keys") : dataLabels;
    const from = [
      imported.appVersion ? "MSP++ " + imported.appVersion : "",
      imported.exportedAt && !isNaN(Date.parse(imported.exportedAt))
        ? "on " + new Date(imported.exportedAt).toLocaleString() : "",
    ].filter(Boolean).join(" ");
    const answer = await electron.dialog.showMessageBox(parent, {
      type: sensitive.length ? "warning" : "question",
      buttons: sensitive.length ? ["Import All", "Import Without These", "Cancel"] : ["Import", "Cancel"],
      defaultId: sensitive.length ? 1 : 0,
      cancelId: sensitive.length ? 2 : 1,
      noLink: true,
      title: "Import Settings",
      message: "Replace your settings with the ones in this file?",
      detail: (from ? "Exported from " + from + ".\n\n" : "") +
        "This replaces your bookmarks, canned responses, home page and plugin settings. " +
        (keyList.length ? "API keys already saved on this PC are kept. " : "API keys aren't in the file, so any keys saved on this PC are kept. ") +
        (extras.length
          ? "The file also has " + listLabels(extras) + ". If you import them they're added to what's on this PC."
          : "Notes, timers and other plugin data aren't changed.") +
        (keyList.length
          ? "\n\nEach API key will be used with this server:\n" +
            credentialTransfer.serverLines(keyList).map((line) => "• " + line).join("\n")
          : "") +
        (sensitive.length
          ? "\n\nThe file also changes these. Only import them if you know where the file came from:\n" +
            sensitive.map((c) => "• " + c.label + ": " + c.display).join("\n")
          : ""),
      checkboxLabel: extras.length ? "Also import " + listLabels(extras) : undefined,
      checkboxChecked: extras.length > 0,
    });
    const importData = extras.length > 0 && answer.checkboxChecked;
    if (answer.response === (sensitive.length ? 2 : 1)) return { cancelled: true };
    if (sensitive.length && answer.response === 1) {
      for (const c of sensitive) delete imported.settings[c.key];
    }

    return withSettingsLock(async () => {
      const applied = await applyImportedSettings(imported.settings, { credentials: importData ? imported.credentials : {} });
      if (!applied.ok) return { success: false, error: applied.error };
      const toSave = applied.toSave;

      const changes = settingsTransfer.pluginChanges(pluginManager.getPluginInfo(), imported.plugins);
      for (const c of changes) await pluginManager.setPluginEnabled(c.id, c.enabled);

      let dataMessages = [];
      let staged = false;
      if (importData) {
        // Data a plugin's page holds in memory (timers, say) waits for the next
        // start, so it isn't saved over; the rest is imported now.
        const later = new Set(pluginManager.getTransferProviders().filter((p) => p.applyAtStart).map((p) => p.id));
        const byId = {};
        const waiting = {};
        for (const [id, part] of Object.entries(imported.pluginData)) {
          if (later.has(id)) waiting[id] = part;
          else byId[id] = part.data;
        }
        const skipped = new Set(pluginManager.getPluginInfo().filter((p) => p.skipped).map((p) => p.id));
        dataMessages = settingsTransfer.describeDataImport(await pluginManager.importTransferData(byId), imported.pluginData, skipped);
        if (imported.sounds.length) {
          try {
            dataMessages.push(...await addBackupSounds(imported.sounds));
          } catch (err) {
            console.error("[Import] Couldn't add the sounds:", err);
            dataMessages.push("Couldn't import added sounds.");
          }
        }
        const labels = Object.values(waiting).map((p) => p.label);
        if (imported.openTabs.length) labels.push("Open tabs");
        if (labels.length) {
          try {
            const replaced = await pendingImportStore().stage({ pluginData: waiting, openTabs: imported.openTabs });
            staged = true;
            if (replaced.length) dataMessages.push("This replaces the " + listLabels(replaced) + " still waiting from an earlier import.");
            const words = listLabels(labels);
            dataMessages.push(words.charAt(0).toUpperCase() + words.slice(1) + " will be added when MSP++ restarts.");
          } catch (err) {
            console.error("[Import] Couldn't save the data for the next start:", err);
            dataMessages.push("Couldn't import " + listLabels(labels) + ".");
          }
        }
      }

      const publicSettings = toPublicSettings(toSave);
      pluginManager.updateSettings(toSave);
      applyCoreWindowSettings(toSave);
      pluginManager.fireEvent("settings:changed", publicSettings);
      electron.BrowserWindow.getAllWindows().forEach((win) => {
        if (!win.isDestroyed()) win.webContents.send("settings-changed", publicSettings);
      });
      // Another developer's plugin is never installed from a file.
      dataMessages.push(...settingsTransfer.repositoryPluginLines(imported.pluginDetails, {
        installed: pluginManager.getPluginInfo(),
        pending: Object.keys(PluginDirectory.readPending(electron.app.getPath("userData")).install),
        added: pluginDirectory ? pluginDirectory.getState().repositories.map((r) => r.url) : [],
        enabled: repositoriesEnabled(),
      }));
      dataMessages = credentialTransfer.summary(applied.keys, credentialPluginName).concat(dataMessages);
      return { success: true, restartNeeded: staged || changes.some((c) => c.installed), dataMessages };
    });
  });

  // Plugin system: return renderer script paths for injection
  electron.ipcMain.handle("plugin-get-scripts", () => {
    return pluginManager.getRendererScripts();
  });

  // Plugin system: return settings-window script paths for injection
  electron.ipcMain.handle("plugin-get-settings-scripts", () => {
    return pluginManager.getSettingsScripts();
  });

  // Plugin system: return stylesheet paths for injection in both windows
  electron.ipcMain.handle("plugin-get-stylesheets", () => {
    return pluginManager.getPluginStylesheets();
  });

  // Plugin system: forward renderer-originated events to main-process plugin listeners.
  // Only events the renderer owns are accepted; note:saved and settings:changed
  // are fired by the main process itself, so a renderer can't spoof them.
  const RENDERER_PLUGIN_EVENTS = new Set(["app:ready", "ticket:changed"]);
  electron.ipcMain.on("plugin-event-from-renderer", (_event, payload) => {
    if (payload && typeof payload.name === "string" && RENDERER_PLUGIN_EVENTS.has(payload.name)) {
      pluginManager.fireEvent(payload.name, payload.data);
    }
  });

  // Plugin system: return metadata for all discovered plugins
  electron.ipcMain.handle("plugin-get-info", () => {
    return pluginManager.getPluginInfo();
  });

  // Plugin system: enable or disable a plugin (persisted; takes effect after restart)
  electron.ipcMain.handle("plugin-set-enabled", async (event, payload) => {
    if (!fromSettingsWindow(event)) return { success: false, error: "Not available" };
    const { id, enabled } = payload || {};
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id) || typeof enabled !== "boolean") {
      return { success: false, error: "Invalid arguments" };
    }
    await pluginManager.setPluginEnabled(id, enabled);
    return { success: true };
  });

  // Plugin system: import a plugin from a .mspplugin file (kind "file") or a plugin
  // folder (kind "folder"). Like directory installs, it's staged and goes live at
  // the next start (plugin-directory.js).
  electron.ipcMain.handle("plugin-import", async (event, kind) => {
    const fromSetup = pluginSetup.active && fromMainWindow(event);
    if (!(fromSettingsWindow(event) || fromSetup) || !pluginDirectory) return { success: false, error: "Not available" };
    const folder = kind === "folder";
    const result = await electron.dialog.showOpenDialog(fromSetup ? mainWindow : settingsWindow, folder
      ? { title: "Select Plugin Folder", properties: ["openDirectory"], buttonLabel: "Import Plugin" }
      : {
        title: "Select Plugin File",
        properties: ["openFile"],
        buttonLabel: "Import Plugin",
        filters: [{ name: "MSP++ plugins", extensions: ["mspplugin", "zip"] }],
      });
    if (result.canceled || !result.filePaths.length) {
      return { cancelled: true };
    }
    const parent = fromSetup ? mainWindow : settingsWindow;
    // Says what the package is and what it replaces before anything is staged:
    // a plugin file someone sent can carry any id, including one already installed.
    const confirm = async (info) => {
      const label = `${info.name}${info.version ? " v" + info.version : ""}`;
      const replaces = info.replaces
        ? `It replaces the installed ${info.replaces.name}${info.replaces.version ? " v" + info.replaces.version : ""}` +
          (info.replaces.source === "directory" ? " from the plugin directory"
            : info.replaces.source === "repository" ? " from a repository" : "") + ".\n\n"
        : "";
      const answer = await electron.dialog.showMessageBox(parent, {
        type: "warning",
        checkboxLabel: "Stay on this version (don't update it from the plugin directory)",
        checkboxChecked: info.pinned || info.older,
        buttons: [info.replaces ? "Replace Plugin" : "Install Plugin", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: "Import Plugin",
        message: `Install ${label}?`,
        detail: `Plugin id: ${info.id}\n\n` + replaces +
          "Plugins can read the pages and tickets you open, use your saved API keys and run code on this PC, " +
          "the same as MSP++ itself. Only install a plugin file you got from someone you trust.",
      });
      return answer.response === 0 ? { pin: answer.checkboxChecked === true } : false;
    };
    try {
      const chosen = result.filePaths[0];
      if (!folder) {
        const stat = await fsp.stat(chosen);
        if (stat.size > 5 * 1024 * 1024) return { success: false, error: "That file is too large to be a plugin" };
      }
      const imported = folder
        ? await pluginDirectory.importPackage({ folder: chosen, confirm })
        : await pluginDirectory.importPackage({ buffer: await fsp.readFile(chosen), confirm });
      if (imported.cancelled) return { cancelled: true };
      broadcastPluginDirectory(pluginDirectory.getState());
      return Object.assign({ success: true }, imported);
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  });

  // Plugin directory (Settings > Plugins > Browse). Only the Settings window can
  // change what's installed.
  electron.ipcMain.handle("plugin-directory-state", () => (pluginDirectory ? pluginDirectory.getState() : null));
  electron.ipcMain.handle("plugin-directory-check", async (event) => {
    if (!fromSettingsWindow(event) || !pluginDirectory) return null;
    return checkPluginDirectory();
  });
  electron.ipcMain.handle("plugin-directory-install", async (event, ids) => {
    if (!fromSettingsWindow(event) || !pluginDirectory) return { success: false, error: "Not available" };
    const result = await pluginDirectory.install(Array.isArray(ids) ? ids.slice(0, 50) : []);
    broadcastPluginDirectory(pluginDirectory.getState());
    return result;
  });
  electron.ipcMain.handle("plugin-directory-update-all", async (event) => {
    if (!fromSettingsWindow(event) || !pluginDirectory) return { success: false, error: "Not available" };
    const result = await pluginDirectory.updateAll();
    broadcastPluginDirectory(pluginDirectory.getState());
    return result;
  });
  electron.ipcMain.handle("plugin-remove", async (event, payload) => {
    if (!fromSettingsWindow(event) || !pluginDirectory) return { success: false, error: "Not available" };
    const { id, deleteData } = payload || {};
    if (typeof id !== "string") return { success: false, error: "Invalid arguments" };
    try {
      const result = pluginDirectory.remove(id, { deleteData: deleteData === true });
      // "Also delete its saved data" covers its saved API keys too, so a plugin
      // installed later can't read them. Keys another installed plugin also
      // declares are kept.
      if (result.success && deleteData === true) await forgetPluginCredentials(id);
      broadcastPluginDirectory(pluginDirectory.getState());
      return result;
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  });
  electron.ipcMain.handle("plugin-directory-dismiss-moved", async (event, ids) => {
    if (!fromSettingsWindow(event) || !pluginDirectory) return { success: false };
    pluginDirectory.dismissMoved(Array.isArray(ids) ? ids : undefined);
    broadcastPluginDirectory(pluginDirectory.getState());
    return { success: true };
  });
  electron.ipcMain.handle("plugin-directory-set-pinned", async (event, payload) => {
    const { id, pinned } = payload || {};
    if (!fromSettingsWindow(event) || !pluginDirectory || typeof id !== "string") return { success: false };
    try {
      pluginDirectory.setPinned(id, pinned === true);
      broadcastPluginDirectory(pluginDirectory.getState());
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  });
  // Plugin repositories: each question is a native dialog, so a plugin's page
  // script can't answer it (repository-actions.js).
  const repositoryActions = createRepositoryActions({
    getDirectory: () => pluginDirectory,
    ask: (options) => electron.dialog.showMessageBox(settingsWindow, options),
    changed: () => broadcastPluginDirectory(pluginDirectory.getState()),
  });
  const repositoryHandler = (channel, run) => electron.ipcMain.handle(channel, async (event, payload) => {
    if (!senderOk(event, channel) || !pluginDirectory) return { success: false, error: "Not available" };
    return run(payload || {});
  });
  repositoryHandler("repository-add", (p) => repositoryActions.add(p.address));
  repositoryHandler("repository-remove", (p) => repositoryActions.remove(p.id));
  repositoryHandler("repository-accept-key", (p) => repositoryActions.acceptKey(p.id));
  repositoryHandler("repository-install", (p) => repositoryActions.install(p.repositoryId, p.id, p.replace === true));
  electron.ipcMain.handle("plugin-cancel-pending", async (event, id) => {
    if (!fromSettingsWindow(event) || !pluginDirectory || typeof id !== "string") return { success: false };
    pluginDirectory.cancel(id);
    broadcastPluginDirectory(pluginDirectory.getState());
    return { success: true };
  });
  // The first-start plugin picker in the main window (setup-picker.js).
  electron.ipcMain.handle("plugin-setup-status", async (event) => {
    if (!fromMainWindow(event) || !pluginDirectory) return { show: false };
    await pluginSetup.ready;
    return {
      show: pluginSetup.active,
      existingInstall: settingsExistedAtStart,
      preselect: pluginSetup.movedOffer.filter((m) => m.used).map((m) => m.id),
    };
  });
  electron.ipcMain.handle("plugin-setup-refresh", async (event) => {
    if (!fromMainWindow(event) || !pluginDirectory || !pluginSetup.active) return null;
    return pluginDirectory.refresh();
  });
  electron.ipcMain.handle("plugin-setup-install", async (event, ids) => {
    if (!fromMainWindow(event) || !pluginDirectory || !pluginSetup.active) return { success: false, error: "Not available" };
    const result = await pluginDirectory.install(Array.isArray(ids) ? ids.slice(0, 50) : []);
    if (result.success) {
      // The picker answered the moved-plugins offer too.
      pluginDirectory.dismissMoved(pluginSetup.movedOffer.map((m) => m.id));
      pluginSetup.active = false;
      // Plugins load at startup, so restart into them. A moment's wait lets the
      // picker say so first.
      setTimeout(() => {
        electron.app.relaunch();
        electron.app.quit();
      }, 1200);
    }
    return result;
  });
  // "Import settings from backup" on the first-run picker. The backup stays
  // here; the page gets a summary of it.
  const setupOpen = (event) => Boolean(fromMainWindow(event) && pluginDirectory && pluginSetup.active);

  // Drops the downloads this restore staged (not plugins added from a file).
  function cancelRestoreDownloads(keep = []) {
    const restore = pluginSetup.restore;
    if (!restore) return;
    for (const id of Array.from(restore.staged)) {
      if (keep.includes(id)) continue;
      pluginDirectory.cancel(id);
      restore.staged.delete(id);
    }
  }

  electron.ipcMain.handle("plugin-setup-restore-pick", async (event, payload) => {
    if (!setupOpen(event)) return { success: false, error: "Not available" };
    const open = (data) => {
      cancelRestoreDownloads();
      pluginSetup.locked = null;
      pluginSetup.restore = { data, plan: [], staged: new Set() };
    };
    if (payload && typeof payload.password === "string") {
      const locked = pluginSetup.locked;
      if (!locked) return { success: false, error: "Pick the file again." };
      const parsed = await unlockBackup(locked, payload.password);
      // "Back" was pressed while the password was checked.
      if (pluginSetup.locked !== locked) return { cancelled: true };
      if (!parsed.ok) return { success: false, needsPassword: parsed.retry === true, error: parsed.error };
      open(parsed.data);
    } else if (!(payload && payload.retry === true && pluginSetup.restore)) {
      // retry: the directory couldn't be reached last time; keep the chosen file.
      const picked = await electron.dialog.showOpenDialog(mainWindow, {
        title: "Import Settings From Backup",
        filters: [{ name: "MSP++ settings", extensions: ["json"] }],
        properties: ["openFile"],
        buttonLabel: "Open",
      });
      if (picked.canceled || !picked.filePaths.length) return { cancelled: true };
      const parsed = await readBackupFile(picked.filePaths[0]);
      if (!parsed.ok) return { success: false, error: parsed.error };
      if (parsed.locked) {
        pluginSetup.locked = parsed.locked;
        return { success: false, needsPassword: true };
      }
      open(parsed.data);
    }
    const restore = pluginSetup.restore;
    const state = await pluginDirectory.refresh();
    if (state.error && !state.plugins.length) return { success: false, offline: true, error: state.error };
    restore.plan = SetupRestore.planPlugins(restore.data, state.plugins, pluginManager.getPluginInfo(),
      { repositoriesEnabled: repositoriesEnabled() });
    const data = Object.entries(restore.data.pluginData).map(([id, part]) => ({ id, label: part.label }));
    return {
      success: true,
      exportedAt: restore.data.exportedAt,
      appVersion: restore.data.appVersion,
      plugins: restore.plan,
      data,
      openTabs: restore.data.openTabs.length,
      sounds: restore.data.sounds.length,
      apiKeys: credentialTransfer.serverLines(
        credentialTransfer.describe(restore.data.credentials, credentialPluginName, pluginManager.getCredentialFields())),
    };
  });

  electron.ipcMain.handle("plugin-setup-restore-run", async (event, payload) => {
    if (!setupOpen(event) || !pluginSetup.restore || pluginSetup.restore.running) return { success: false, error: "Not available" };
    const restore = pluginSetup.restore;
    restore.running = true;
    try {
      return await runRestore(restore, payload || {});
    } catch (err) {
      console.error("[Import] Restore failed:", err);
      return { success: false, error: "The backup couldn't be restored: " + (err.message || String(err)) };
    } finally {
      restore.running = false;
    }
  });

  async function runRestore(restore, payload) {
    const userData = electron.app.getPath("userData");
    const ids = SetupRestore.installable(restore.plan, payload.pluginIds);
    cancelRestoreDownloads(ids);
    const stagedVersion = () => PluginDirectory.readPending(userData).install;
    // "Continue without them" doesn't download again.
    if (ids.length && payload.skipFailed !== true) {
      // A retry downloads only what isn't staged yet.
      const pending = stagedVersion();
      const offered = new Map(pluginDirectory.getState().plugins.map((p) => [p.id, p]));
      const todo = ids.filter((id) => !pending[id] || pending[id].version !== (offered.get(id) || {}).version);
      if (todo.length) {
        const before = new Set(Object.keys(pending));
        const result = await pluginDirectory.install(todo);
        for (const id of Object.keys(stagedVersion())) if (!before.has(id)) restore.staged.add(id);
        if (!result.success) {
          const have = stagedVersion();
          const failed = restore.plan.filter((r) => ids.includes(r.installId) && !have[r.installId]).map((r) => r.name);
          return { success: false, failed, error: result.error };
        }
      }
    }
    const pending = stagedVersion();
    const coming = Object.keys(pending);

    // Settings that redirect pages are named first, as Import Settings does. The
    // plugins aren't loaded yet, so their manifests are read from the download.
    // The directory's list covers plugins that aren't being installed, so a
    // backup can't quietly set something that takes effect when one is added.
    const listed = directorySensitiveSettings();
    const watched = CORE_SENSITIVE_SETTINGS.concat(pluginManager.getSensitiveSettings(), listed.watched);
    const credentials = pluginManager.getCredentialFields().slice();
    // A new PC has none of these saved yet, so a value that's just the default
    // isn't a change worth asking about.
    const defaults = Object.assign(listed.defaults, DEFAULT_SETTINGS, pluginManager.getPluginDefaultSettings());
    for (const id of coming) {
      const dir = path.join(userData, PluginDirectory.INSTALLED_DIR, PluginDirectory.PENDING_DIR, id);
      let manifest;
      try {
        manifest = JSON.parse(await fsp.readFile(path.join(dir, "manifest.json"), "utf-8"));
      } catch { continue; }
      Object.assign(defaults, stagedDefaults(dir, manifest));
      watched.push(...pluginManager.parseSensitiveSettings(manifest));
      for (const name of Array.isArray(manifest.credentials) ? manifest.credentials : []) {
        if (typeof name === "string" && name) credentials.push({ plain: name });
      }
    }
    const settings = {};
    for (const [key, value] of Object.entries(restore.data.settings)) {
      if (!settingsTransfer.isSecretKey(key, credentials)) settings[key] = value;
    }
    const sensitive = settingsTransfer.sensitiveChanges(
      Object.assign(defaults, await readSettingsFile()), settings, watched);
    if (sensitive.length) {
      const answer = await electron.dialog.showMessageBox(mainWindow, {
        type: "warning",
        buttons: ["Import All", "Import Without These", "Cancel"],
        defaultId: 1,
        cancelId: 2,
        noLink: true,
        title: "Import Settings",
        message: "Restore these settings too?",
        detail: "The file changes these. Only import them if you know where the file came from:\n" +
          sensitive.map((c) => "• " + c.label + ": " + c.display).join("\n"),
      });
      if (answer.response === 2) return { cancelled: true };
      if (answer.response === 1) for (const c of sensitive) delete settings[c.key];
    }

    const dataIds = Array.isArray(payload.dataIds) ? payload.dataIds : [];
    const pluginData = {};
    for (const [id, part] of Object.entries(restore.data.pluginData)) {
      if (dataIds.includes(id)) pluginData[id] = part;
    }
    // Keys wait for the restart encrypted with this PC's protection.
    let protectedCredentials = "";
    let keysLeftOut = false;
    if (payload.apiKeys === true && Object.keys(restore.data.credentials).length) {
      protectedCredentials = (await keyCrypt.encrypt(JSON.stringify(restore.data.credentials))) || "";
      keysLeftOut = !protectedCredentials;
    }
    if (keysLeftOut) {
      const answer = await electron.dialog.showMessageBox(mainWindow, {
        type: "warning",
        buttons: ["Restore Without API Keys", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: "Import Settings",
        message: "The API keys can't be restored here",
        detail: "Secure credential storage isn't available on this computer. Everything else can still be restored.",
      });
      if (answer.response !== 0) return { cancelled: true };
    }
    const store = pendingImportStore();
    await store.stage({
      settings,
      protectedCredentials,
      pluginDetails: restore.data.pluginDetails,
      openTabs: payload.openTabs === true ? restore.data.openTabs : [],
      sounds: payload.sounds === true ? restore.data.sounds : [],
      pluginData,
    }, { replace: true });
    // If what follows fails, nothing must be left to apply at the next start.
    try {
      // Plugins that were off stay off at the restart.
      for (const [id, enabled] of Object.entries(SetupRestore.enabledStates(restore.plan, coming))) {
        await pluginManager.setPluginEnabled(id, enabled);
      }
      // The backup says which plugins were in use, so the next start doesn't
      // offer any that moved out of the app and weren't in it.
      pluginDirectory.dismissMoved(await movedPluginIds());
      const offered = pluginDirectory.getState().plugins;
      const hasSite = pluginManager.getPluginInfo().some(SetupRestore.isSite) ||
        offered.some((p) => coming.includes(p.id) && SetupRestore.isSite(p));
      if (!hasSite) PluginDirectory.writeSetupState(userData, { dontAsk: true });
    } catch (err) {
      store.clear();
      throw err;
    }
    pluginSetup.active = false;
    setTimeout(() => {
      electron.app.relaunch();
      electron.app.quit();
    }, 1200);
    return { success: true };
  }

  // The defaultSettings of a downloaded plugin that hasn't loaded yet. The
  // package matched the directory's checksum and loads at the restart anyway.
  function stagedDefaults(dir, manifest) {
    const main = path.resolve(dir, String(manifest.main || ""));
    if (!manifest.main || !main.startsWith(dir + path.sep)) return {};
    try {
      return Object.assign({}, require(main).defaultSettings);
    } catch (err) {
      console.warn("[Import] Couldn't read the default settings of " + manifest.id + ":", err.message);
      return {};
    }
  }

  // "Back" from the restore screen.
  electron.ipcMain.handle("plugin-setup-restore-cancel", (event) => {
    if (!setupOpen(event) || (pluginSetup.restore && pluginSetup.restore.running)) return false;
    cancelRestoreDownloads();
    pluginSetup.restore = null;
    pluginSetup.locked = null;
    return true;
  });

  // A file staged from the picker ("Install from file…") is applied by restarting.
  electron.ipcMain.handle("plugin-setup-restart", (event) => {
    if (!fromMainWindow(event) || !pluginSetup.active) return false;
    pluginSetup.active = false;
    electron.app.relaunch();
    electron.app.quit();
    return true;
  });
  electron.ipcMain.handle("plugin-setup-skip", async (event, payload) => {
    if (!fromMainWindow(event) || !pluginDirectory || !pluginSetup.active) return { success: false };
    pluginSetup.locked = null;
    if (payload && payload.dontAsk === true) {
      PluginDirectory.writeSetupState(electron.app.getPath("userData"), { dontAsk: true });
    }
    cancelRestoreDownloads();
    pluginSetup.restore = null;
    pluginSetup.active = false;
    // Skipped: plugins that were in use can still be reinstalled from the notification.
    pluginDirectory.setMoved(pluginSetup.movedOffer);
    broadcastPluginDirectory(pluginDirectory.getState());
    return { success: true };
  });

  // "Restart now" on the plugin restart notice.
  electron.ipcMain.handle("restart-app", (event) => {
    if (!fromSettingsWindow(event)) return false;
    electron.app.relaunch();
    electron.app.quit();
    return true;
  });

  // The tabs to open at startup: { tabs: [{ url, pinned }], openHome, homeUrl }. With
  // "Restore tabs from last session" off, only pinned tabs come back.
  electron.ipcMain.handle("load-tabs", async () => {
    let saved = [];
    try {
      // A damaged file is kept aside (and read from its .bak when there is one).
      const r = await safeFile.readJsonFile(TABS_FILE);
      if (Array.isArray(r.value)) saved = r.value;
    } catch (e) {
      console.error("[Tabs] Couldn't read open-tabs.json:", e.message);
    }
    const settings = applySettingsDefaults(await readSettingsFile());
    const restore = tabsToRestore(sanitizeTabUrls(saved), settings.restoreTabs);
    // A tab whose sign-in profile has since been deleted opens on Default.
    for (const tab of restore.tabs) {
      if (tab.profile && !Profiles.describe(settings, tab.profile)) delete tab.profile;
    }
    tabHistory.queue(restore.tabs.map((tab) => ({
      url: tab.url,
      partition: tab.profile ? Profiles.partitionFor(tab.profile) : "",
      history: tab.history,
    })));
    for (const tab of restore.tabs) delete tab.history;
    // homeUrl: the renderer's own settings copy may not have loaded yet.
    return Object.assign(restore, { homeUrl: settings.defaultUrl });
  });

  // Download manager IPC
  electron.ipcMain.handle("get-downloads", () => downloads.map((d) => ({ ...d })));

  // Only files this app downloaded can be opened or shown — shell.openPath runs
  // executables, so a renderer-supplied path must never reach it unchecked.
  function isCompletedDownload(savePath) {
    return typeof savePath === "string" && savePath.length > 0 &&
      downloads.some((d) => d.state === "completed" && d.savePath === savePath);
  }

  electron.ipcMain.handle("open-download-file", async (_e, savePath) => {
    if (!isCompletedDownload(savePath)) {
      return { error: "Invalid path" };
    }
    const err = await electron.shell.openPath(savePath);
    return err ? { error: err } : { ok: true };
  });

  electron.ipcMain.handle("show-download-folder", (_e, savePath) => {
    if (!isCompletedDownload(savePath)) {
      return { error: "Invalid path" };
    }
    electron.shell.showItemInFolder(savePath);
    return { ok: true };
  });

  electron.ipcMain.handle("clear-downloads", () => {
    downloads.splice(0);
    return { ok: true };
  });

  // App updates (updater.js). check-for-updates runs a check now and returns the
  // status; the same status is also pushed to the windows as "app-update-status".
  electron.ipcMain.handle("check-for-updates", () => (updater ? updater.check() : null));

  // Settings > Sign-In & Permissions > Site Permissions: how many answers are saved, and reset.
  electron.ipcMain.handle("get-site-permissions", () =>
    (permissionPolicy ? permissionPolicy.summary() : { answers: 0, sites: 0 }));
  electron.ipcMain.handle("clear-site-permissions", (event) => {
    if (!senderOk(event, "clear-site-permissions")) return permissionPolicy ? permissionPolicy.summary() : { answers: 0, sites: 0 };
    if (permissionPolicy) permissionPolicy.clear();
    return { answers: 0, sites: 0 };
  });
  // Settings > Sign-In & Permissions: whether device sign-on works in this build (Windows, addon
  // loaded) and whether this PC has a proof to send.
  electron.ipcMain.handle("windows-sso-status", async () => {
    const sso = WindowsSso.getShared();
    if (!sso.isSupported()) return { supported: false, available: false };
    try {
      return { supported: true, available: await sso.isAvailable() };
    } catch {
      return { supported: true, available: false };
    }
  });
  // Settings > General > Tray and Startup.
  electron.ipcMain.handle("get-startup-status", () => getStartupStatus());
  electron.ipcMain.handle("open-startup-settings", (event) => {
    if (!fromSettingsWindow(event) || process.platform !== "win32") return false;
    electron.shell.openExternal(TrayStartup.STARTUP_SETTINGS_URL).catch((err) => {
      console.error("[Startup] Couldn't open Windows' Startup apps settings:", err);
    });
    return true;
  });
  electron.ipcMain.handle("get-update-status", () => (updater ? updater.getStatus() : null));
  // Settings > Backup & Help > Troubleshooting.
  electron.ipcMain.handle("copy-diagnostics", (event) =>
    (senderOk(event, "copy-diagnostics") ? copyDiagnostics() : { ok: false, error: "Not available" }));
  electron.ipcMain.handle("open-log-folder", () => openLogFolder());
  setupSoundHandlers();
  electron.ipcMain.handle("get-log-info", () => ({ file: log.file || "" }));
  electron.ipcMain.handle("download-app-update", (event) => (updater && senderOk(event, "download-app-update") ? updater.download() : null));
  electron.ipcMain.handle("install-app-update", (event) => (updater && senderOk(event, "install-app-update") ? updater.install() : null));
}

// ===================== Notification sounds =====================

// Sound files the person added (sound-library.js). A picked file is held here
// until the Settings window has checked that it decodes, then saved by token.
function setupSoundHandlers() {
  const library = sounds();
  let picked = null; // { token, bytes, name, ext }

  const changed = soundsChanged;
  const refused = { error: "Not available" };
  function handle(channel, fallback, task) {
    electron.ipcMain.handle(channel, async (event, arg) => {
      if (!senderOk(event, channel)) return fallback;
      try {
        return await task(arg);
      } catch (e) {
        console.warn("[Sounds] " + channel + " failed:", e.message);
        return channel === "sounds-list" ? [] : channel === "sounds-read" ? null : { error: "Couldn’t do that: " + e.message };
      }
    });
  }

  handle("sounds-list", [], () => library.list());
  handle("sounds-read", null, (id) => library.read(id));
  handle("sounds-pick", refused, async () => {
    picked = null;
    const result = await electron.dialog.showOpenDialog(settingsWindow, {
      title: "Add Sound",
      properties: ["openFile"],
      filters: [{ name: "Sounds", extensions: SoundLibrary.EXTENSIONS }],
      buttonLabel: "Add",
    });
    if (result.canceled || !result.filePaths.length) return { cancelled: true };
    const file = result.filePaths[0];
    const ext = SoundLibrary.extensionOf(file);
    if ((await fs.promises.stat(file)).size > SoundLibrary.MAX_FILE_BYTES) return { error: SoundLibrary.MESSAGES.size };
    const bytes = await fs.promises.readFile(file);
    const problem = SoundLibrary.inspect(bytes, ext);
    if (problem) return { error: problem };
    const name = SoundLibrary.cleanName(path.basename(file, path.extname(file)));
    picked = { token: crypto.randomUUID(), bytes, name, ext };
    return { token: picked.token, name, bytes };
  });
  handle("sounds-add", refused, async (token) => {
    if (!picked || token !== picked.token) return { error: "Pick the file again." };
    const { bytes, name, ext } = picked;
    picked = null;
    const result = await library.add(bytes, name, ext);
    if (!result.error) changed();
    return result;
  });
  handle("sounds-rename", refused, async (arg) => {
    const result = await library.rename(arg && arg.id, arg && arg.name);
    if (!result.error) changed();
    return result;
  });
  handle("sounds-remove", refused, async (id) => {
    const result = await library.remove(id);
    if (!result.error) changed();
    return result;
  });
}

// ===================== Site user agent =====================

// Builds the webRequest URL filter for a list of bare domains (each domain and
// every subdomain of it) and a list of exact hosts, over http and https.
function siteUrlFilter(hosts, exactHosts) {
  const urls = [];
  for (const h of hosts) urls.push(`*://${h}/*`, `*://*.${h}/*`);
  for (const h of exactHosts || []) {
    if (!urls.includes(`*://${h}/*`)) urls.push(`*://${h}/*`);
  }
  return { urls };
}

// Presents a plain Chrome user agent (no "Electron/…" token) to the hosts of site
// plugins that ask for it ("site.chromeUserAgent": true), so those sites don't treat
// the app as an unsupported browser. Covers the manifest hosts and the hosts a
// plugin added with api.setSiteHosts, and always Microsoft's sign-in pages, which
// otherwise refuse passkey sign-in (see user-agent.js). Other services see the
// real user agent. Re-installed whenever a plugin changes its extra hosts.
//
// The same listener adds Windows device sign-on to Microsoft sign-in page loads
// when "Use Windows Device Sign-On" is on (Electron allows one onBeforeSendHeaders
// listener per session). On a PC registered with Entra ID that is Windows' proof
// of the device and the signed-in work account, as Edge sends; Conditional Access
// policies (compliant device, passkey or phishing-resistant MFA) then accept the
// Windows sign-in instead of asking for something the page can't do.
//
// Each sign-in profile's session gets the same listener. Device sign-on also
// follows the profile's own switch (Settings > Sign-In & Permissions > Sign-In Profiles).
function installSiteUserAgent() {
  if (profileSessions) profileSessions.forEach(installSiteUserAgentOn);
}

function installSiteUserAgentOn(ses, partition) {
  const webRequest = ses.webRequest;
  const { hosts, exactHosts } = userAgentHosts(pluginManager.getSites());
  const ua = chromeUserAgent(process.versions.chrome, process.platform);
  const sso = WindowsSso.getShared();
  webRequest.onBeforeSendHeaders(
    siteUrlFilter(hosts, exactHosts),
    (details, callback) => {
      details.requestHeaders["User-Agent"] = ua;
      if (!Profiles.deviceSignOnFor(signOnSettings, partition) || !WindowsSso.isLoginUrl(details.url)) {
        callback({ requestHeaders: details.requestHeaders });
        return;
      }
      sso.requestHeadersFor(details).then((withProof) => {
        callback({ requestHeaders: withProof || details.requestHeaders });
      });
    },
  );
}

// ===================== Downloads =====================

// Every tab session's downloads (Default and each sign-in profile) go to the
// one list in the main window's Downloads panel.
function handleDownload(_event, item) {
  const itemUrl = item.getURL();
  if (pendingSavePaths.has(itemUrl)) {
    item.setSavePath(pendingSavePaths.get(itemUrl));
    pendingSavePaths.delete(itemUrl);
  }
  const id = nextDownloadId++;
  const record = {
    id,
    filename: item.getFilename(),
    savePath: "",
    totalBytes: item.getTotalBytes(),
    receivedBytes: 0,
    state: "progressing",
    startTime: Date.now(),
  };
  downloads.unshift(record);

  item.on("updated", (_e, state) => {
    record.state = state;
    record.receivedBytes = item.getReceivedBytes();
    record.totalBytes = item.getTotalBytes();
    record.savePath = item.getSavePath();
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("download-update", { ...record });
      }
    } catch { /* window closed mid-download */ }
  });

  item.once("done", (_e, state) => {
    record.state = state;
    record.receivedBytes = item.getReceivedBytes();
    record.totalBytes = item.getTotalBytes();
    record.savePath = item.getSavePath();
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("download-update", { ...record });
      }
    } catch { /* window closed mid-download */ }
  });
}

// ===================== Host redirects =====================

// Plugins can send page loads on one host to another (api.setHostRedirects), e.g.
// a company alias of their Freshservice instance to its *.freshservice.com host.
// Only top-level GET navigations are redirected: form posts (such as a sign-in
// response posted back to the alias) and the page's own requests go through as
// they are. Re-installed whenever a plugin changes its list; with none, the
// listener is removed. Applies to every sign-in profile's session.
function installHostRedirects() {
  if (profileSessions) profileSessions.forEach(installHostRedirectsOn);
}

function installHostRedirectsOn(ses) {
  const webRequest = ses.webRequest;
  const redirects = pluginManager.getHostRedirects();
  if (!redirects.length) {
    webRequest.onBeforeRequest(null);
    return;
  }
  const urls = [];
  for (const r of redirects) urls.push(`*://${r.from}/*`);
  webRequest.onBeforeRequest({ urls }, (details, callback) => {
    if (details.resourceType !== "mainFrame" || details.method !== "GET") return callback({});
    const redirectURL = pluginManager.redirectUrlFor(details.url, redirects);
    callback(redirectURL ? { redirectURL } : {});
  });
}

// ===================== Sign-in profile sessions =====================

// Sets up a tab session (Default's or a sign-in profile's) the same way: the
// site user agent and device sign-on, host redirects, downloads and the passkey
// account chooser. Site permissions are added to every session on creation
// ("session-created" below).
function setupTabSession(ses, partition) {
  installSiteUserAgentOn(ses, partition);
  installHostRedirectsOn(ses);
  ses.on("will-download", handleDownload);
  // Passkey sign-in with no username typed can find several accounts on a security
  // key; Electron has no chooser of its own and would fail the sign-in without this.
  installPasskeyAccountChooser(
    ses,
    electron.dialog,
    () => electron.BrowserWindow.getFocusedWindow() || mainWindow || null,
  );
}

// Wipes a session's sign-ins, site storage and cache.
function wipeSession(ses, label) {
  Promise.resolve()
    .then(() => ses.clearStorageData())
    .then(() => ses.clearCache())
    .then(() => (typeof ses.clearAuthCache === "function" ? ses.clearAuthCache() : null))
    .catch((err) => console.error("[Profiles] Couldn't clear " + label + ":", err));
}

// A Temporary session is forgotten once no page uses it: after its last tab
// closes (the main window starts a new Temporary session for the next one) and
// any pop-out window from it has closed too.
const TEMP_CLEANUP_DELAY_MS = 1500;
function scheduleTemporaryCleanup(partition) {
  if (!Profiles.isTempPartition(partition)) return;
  setTimeout(() => {
    if (!profileSessions) return;
    const ses = profileSessions.get(partition);
    if (!ses) return;
    const inUse = electron.webContents.getAllWebContents().some((wc) => {
      try { return !wc.isDestroyed() && wc.session === ses; } catch { return false; }
    });
    if (inUse) return;
    profileSessions.forget(partition);
    wipeSession(ses, "a Temporary session");
  }, TEMP_CLEANUP_DELAY_MS).unref?.();
}

// Folders under userData/Partitions left by deleted profiles. Deleting a
// profile wipes its data straight away; the emptied folder is removed at the
// next start, before any session has it open.
function removeDeletedProfileFolders(settings) {
  const dir = path.join(electron.app.getPath("userData"), "Partitions");
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return; // no profiles used yet
  }
  for (const name of Profiles.staleProfileFolders(names, settings)) {
    try {
      fs.rmSync(path.join(dir, name), { recursive: true, force: true });
      console.log("[Profiles] Removed the data of a deleted profile:", name);
    } catch (err) {
      console.warn("[Profiles] Couldn't remove " + name + ":", err && err.message);
    }
  }
}

function registerProfileIpcHandlers() {
  // The main window closed the last tab of a Temporary session.
  electron.ipcMain.on("profile-end-temporary", (event, partition) => {
    if (!fromMainWindow(event) || !Profiles.isTempPartition(partition)) return;
    scheduleTemporaryCleanup(partition);
  });
  // Settings > Sign-In & Permissions > Sign-In Profiles > Delete: wipes the sign-ins of a profile
  // already removed from the settings.
  electron.ipcMain.handle("profile-forget-data", async (event, id) => {
    if (!fromSettingsWindow(event) || !Profiles.isProfileId(id)) return { success: false };
    const settings = await loadSettings();
    if (Profiles.describe(settings, id)) return { success: false, error: "That profile still exists" };
    const partition = Profiles.partitionFor(id);
    const ses = (profileSessions && profileSessions.forget(partition)) || electron.session.fromPartition(partition);
    wipeSession(ses, "profile " + id);
    return { success: true };
  });
}

// ===================== Links from Other Apps =====================

// Set up once the app is ready (app-links.js).
let appLinks = null;

function otherBrowserName() {
  return appLinks ? appLinks.browserLabel() : "";
}

function openWebExternally(url) {
  const open = appLinks ? appLinks.openWebExternally(url) : electron.shell.openExternal(url);
  Promise.resolve(open).catch((err) => console.error("[Links] Couldn't open a link:", err.message));
}

// reg.exe's console output is in the PC's OEM code page, which mangles names
// like C:\Users\Jos\u00e9; an exported file is always UTF-16.
async function readRegistry(key) {
  const file = path.join(require("os").tmpdir(), "msp-reg-" + require("crypto").randomBytes(8).toString("hex") + ".reg");
  try {
    await regExe(["export", key, file, "/y"]);
    return parseRegExport(await fsp.readFile(file, "utf16le"));
  } finally {
    fsp.rm(file, { force: true }).catch(() => {});
  }
}

function regExe(args) {
  return new Promise((resolve, reject) => {
    const reg = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
    require("child_process").execFile(reg, args, { timeout: 10000, windowsHide: true },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout || ""))));
  });
}

function otherBrowser() {
  return createOtherBrowser({
    read: readRegistry,
    spawn: require("child_process").spawn,
    exists: fs.existsSync,
    env: process.env,
    execPath: process.execPath,
  });
}

async function isDefaultLinkHandler() {
  try {
    const info = await electron.app.getApplicationInfoForProtocol("https://");
    return info.name === "MSP++" || String(info.path || "").toLowerCase() === process.execPath.toLowerCase();
  } catch {
    return false;
  }
}

async function updateLinkSettings(patch) {
  await withSettingsLock(async () => {
    const raw = Object.assign(await readSettingsFile(), patch);
    if (!(await saveSettings(raw))) throw new Error("Couldn't save the settings");
  });
  const settings = await loadSettings();
  pluginManager.updateSettings(settings);
  applyCoreWindowSettings(settings);
  const publicSettings = toPublicSettings(settings);
  pluginManager.fireEvent("settings:changed", publicSettings);
  for (const win of electron.BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("settings-changed", publicSettings);
  }
}

// Follows redirects for links from other apps: its own in-memory session (no
// cookies or sign-ins), no retries.
const LINK_CHECK_PARTITION = "msp-link-check";
let linkResolver = null;
function resolveRedirect(address, settings) {
  if (!linkResolver) {
    const netFetch = createNetFetch((o) => electron.net.request(o), { retries: 0, logger: console });
    linkResolver = createLinkResolver({
      fetch: (url, opts) => netFetch(url, Object.assign({}, opts, {
        session: electron.session.fromPartition(LINK_CHECK_PARTITION),
      })),
    });
  }
  return linkResolver.resolve(address, settings);
}

function createLinkHandling() {
  return AppLinks.createAppLinks({
    mode: AppLinks.linkMode({
      platform: process.platform,
      windowsStore: process.windowsStore === true,
      isPackaged: electron.app.isPackaged,
      env: process.env,
    }),
    dir: electron.app.getPath("userData"),
    getSettings: loadSettings,
    updateSettings: updateLinkSettings,
    suggestContext: async () => {
      const saved = (await safeFile.readJsonFile(TABS_FILE).catch(() => ({}))).value;
      return {
        homeUrl: (await loadSettings()).defaultUrl,
        siteExtraHosts: pluginManager.getSites().flatMap((s) => s.extraHosts),
        openTabUrls: (Array.isArray(saved) ? saved : []).map((t) => (typeof t === "string" ? t : t && t.url)),
      };
    },
    findSiteForUrl: (url) => pluginManager.findSiteForUrl(url),
    browsers: otherBrowser(),
    registration: createRegistration({ run: regExe, read: readRegistry, notify: runPowerShell, execPath: process.execPath }),
    isDefaultHandler: isDefaultLinkHandler,
    openExternal: (url) => electron.shell.openExternal(url),
    resolveRedirect,
    showWindow: () => {
      startHidden = false;
      if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
    },
    send: (link) => {
      if (!mainWindow || mainWindow.isDestroyed()) return false;
      mainWindow.webContents.send("open-external-link", link);
      return true;
    },
  });
}

// Links that arrive before MSP++ has finished starting.
const earlyLinks = [];

function receiveLink(link, keep, checked = false) {
  if (typeof link !== "string") return;
  if (!appLinks) {
    if (earlyLinks.length < AppLinks.MAX_QUEUE) earlyLinks.push({ link, keep, checked });
    return;
  }
  appLinks.handle(link, { keep, checked }).catch((err) => console.error("[Links] Couldn't open a link:", err.message));
}

function registerLinkIpcHandlers() {
  electron.ipcMain.on("external-links-ready", (event) => {
    if (mainWindow && event.sender === mainWindow.webContents) appLinks.rendererReady();
  });
  electron.ipcMain.handle("app-links-status", () => appLinks.status());
  electron.ipcMain.handle("app-links-browser-name", () => otherBrowserName());
  electron.ipcMain.handle("app-links-set", async (event, on) => {
    if (!senderOk(event, "app-links-set")) return { ok: false };
    try {
      const result = await appLinks.setEnabled(on === true);
      if (result.stillDefault) await openDefaultApps();
      return result;
    } catch (err) {
      console.error("[Links] Couldn't change the setting:", err.message);
      return { ok: false };
    }
  });
  electron.ipcMain.handle("app-links-choose", async (event) => {
    if (!senderOk(event, "app-links-choose")) return false;
    try {
      return await openDefaultApps();
    } catch (err) {
      console.error("[Links] Couldn't open Windows' Default apps:", err.message);
      return false;
    }
  });
}

async function openDefaultApps() {
  const url = await appLinks.chooseUrl();
  if (!url) return false;
  await electron.shell.openExternal(url);
  return true;
}

// ===================== App Lifecycle =====================

// A link clicked in another app (MSP++ as the default browser). One meant for
// the other browser is passed on by this short-lived process: no window, and no
// hand-over to a running MSP++.
const startSettingsFile = path.join(electron.app.getPath("userData"), "note-backups", "settings.json");
const startLink = AppLinks.routeStart({
  argv: process.argv,
  settingsFile: startSettingsFile,
  dir: electron.app.getPath("userData"),
});
// "check" keeps this process: the link may redirect to a listed site.
const passingOn = Boolean(startLink && startLink.target !== "app" && startLink.target !== "check");
// Opened from its icon while a link was being checked, before any window.
let openedDuringCheck = false;

async function passLinkOn({ url, host, name }) {
  console.log("[Links] " + host + " -> browser");
  AppLinks.noteSentOut(electron.app.getPath("userData"), url);
  if (!(await otherBrowser().open(url, name))) {
    await electron.app.whenReady();
    await electron.shell.openExternal("microsoft-edge:" + url);
  }
}

async function passStartLinkOn() {
  try {
    if (startLink.target !== "browser") return;
    await passLinkOn(startLink);
  } catch (err) {
    console.error("[Links] Couldn't pass a link on:", err.message);
  } finally {
    electron.app.quit();
  }
}

// Prevent multiple instances - if already running, focus the existing window
const gotTheLock = !passingOn && electron.app.requestSingleInstanceLock(
  startLink ? { link: startLink.url, keep: startLink.keep } : {},
);

if (passingOn) {
  passStartLinkOn();
} else if (!gotTheLock) {
  electron.app.quit();
} else {
  if (startLink) earlyLinks.push({ link: startLink.url, keep: startLink.keep });
  electron.app.on("second-instance", (_event, _argv, _cwd, data) => {
    if (data && typeof data.link === "string") {
      receiveLink(data.link, data.keep === true);
      return;
    }
    // Someone tried to open a second instance - show our existing window, even
    // if it's hidden in the tray.
    if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
    else openedDuringCheck = true;
  });
}

electron.app.whenReady().then(async () => {
  // A second instance quits above; don't let it run startup (settings
  // migration write, backup cleanup) against the first instance's files.
  if (!gotTheLock) return;

  // A link that might redirect to a listed site: find out before starting up,
  // and don't start at all if it goes to the other browser.
  if (startLink && startLink.target === "check") {
    const settled = await AppLinks.settleStartLinks({
      links: earlyLinks,
      settingsFile: startSettingsFile,
      dir: electron.app.getPath("userData"),
      resolve: resolveRedirect,
      passOn: passLinkOn,
      wasAskedFor: () => openedDuringCheck,
    });
    if (!settled.start) {
      electron.app.releaseSingleInstanceLock();
      electron.app.quit();
      return;
    }
    earlyLinks.push(...settled.open);
  }

  // Sleep/wake and lock/unlock reach plugins as power:* events (docs/plugins.md).
  watchPower(electron.powerMonitor, (name, data) => {
    pluginManager.fireEvent(name, data);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("plugin-event", { name, data });
  });

  // Windows only shows desktop notifications for an app whose ID matches its
  // Start menu shortcut, which the installer creates with the appId.
  if (process.platform === "win32") electron.app.setAppUserModelId("com.n3yne.freshservicepp");

  // Initialize paths now that app is ready
  DATA_DIR = path.join(electron.app.getPath("userData"), "note-backups");
  TABS_FILE = path.join(DATA_DIR, "open-tabs.json");
  SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
  MAIN_WINDOW_STATE_FILE = path.join(DATA_DIR, "main-window-state.json");

  // Two-phase startup: read raw file first so plugins can see persisted values during init,
  // then run plugin migrations + merge defaults to produce the final settings object.
  settingsExistedAtStart = fs.existsSync(SETTINGS_FILE);
  const rawParsed = await readSettingsFile();
  const preMigration = JSON.stringify(rawParsed);
  migrateCoreSettings(rawParsed);
  // api.fetch for plugins: Chromium's network stack on its own in-memory session.
  pluginManager.setPluginFetch(createPluginFetch({
    netFetch: createNetFetch((o) => electron.net.request(o), { logger: console }),
    getSession: () => electron.session.fromPartition(PLUGIN_SESSION_PARTITION),
    isReady: () => electron.app.isReady(),
    logger: console,
  }));
  startRecovery = createStartRecovery(electron.app.getPath("userData"));
  const skipThirdParty = startRecovery.begin();
  try {
    await pluginManager.initPlugins(
      electron.app.getPath("userData"),
      Object.assign({}, DEFAULT_SETTINGS, rawParsed),
      electron.ipcMain,
      rebuildPluginMenu,
      { skipThirdParty }
    );
  } catch (e) {
    console.error("[Plugins] initPlugins failed — starting without plugins:", e);
  }
  // Run migrations exactly once — plugins are now registered so all migrators are available.
  // If any migration modified rawParsed, write the upgraded data back to disk so future
  // loadSettings() calls (IPC, backup cleanup) never see the legacy format again.
  pluginManager.runMigrations(rawParsed);
  let effectiveRaw = rawParsed;
  if (JSON.stringify(rawParsed) !== preMigration) {
    // Route through plugin transformers so a legacy plaintext credential is encrypted on the migration write.
    effectiveRaw = await pluginManager.transformSettingsForSave(rawParsed);
    await saveSettings(effectiveRaw);
  }

  let initialSettings = applySettingsDefaults(effectiveRaw);
  pluginManager.updateSettings(initialSettings);
  // Data waiting for a plugin that was skipped waits for the next start.
  const skippedPlugins = pluginManager.getPluginInfo().some((p) => p.skipped);
  const restored = !skippedPlugins ? await applyStagedImport(initialSettings) : {
    settings: initialSettings,
    report: pendingImportStore().waiting() ? {
      failed: true,
      message: "Part of your backup is still waiting.",
      lines: ["Some plugins weren't started this time, so it will be added at the next start that loads them all, over changes you make to those settings before then."],
    } : null,
  };
  initialSettings = restored.settings;
  restoreReport = restored.report;
  appLinks = createLinkHandling();
  applyCoreWindowSettings(initialSettings);

  // Sign-ins of profiles deleted last time are wiped before anything can use them.
  removeDeletedProfileFolders(initialSettings);

  // Tab sessions: Default now, each sign-in profile's when a tab first uses it.
  // Every one is set up the same way (setupTabSession).
  profileSessions = createProfileSessions({
    defaultSession: electron.session.defaultSession,
    fromPartition: (name) => electron.session.fromPartition(name),
    setup: setupTabSession,
  });
  pluginManager.setSiteHostsListener(installSiteUserAgent);
  pluginManager.setHostRedirectsListener(installHostRedirects);

  // Pages in tabs must ask before using the microphone, camera, location,
  // notifications or the clipboard, or starting another program. Sessions made
  // later (a plugin's sign-in window) get the same rules.
  // Answers are kept in site-permissions.json so each site asks only once.
  const permissionsFile = path.join(DATA_DIR, "site-permissions.json");
  permissionPolicy = createPermissionPolicy(
    electron.dialog,
    () => electron.BrowserWindow.getFocusedWindow() || mainWindow || null,
    {
      load: () => {
        try {
          return JSON.parse(fs.readFileSync(permissionsFile, "utf-8"));
        } catch (err) {
          if (err.code !== "ENOENT") {
            console.error("[Permissions] Unreadable site-permissions.json:", err);
            // Keep the damaged file, so the next answer doesn't silently overwrite it.
            try { fs.copyFileSync(permissionsFile, safeFile.corruptCopyPath(permissionsFile)); } catch { /* ignore */ }
          }
          return {};
        }
      },
      save: (answers) => {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        safeFile.writeFileAtomicSync(permissionsFile, JSON.stringify(answers, null, 2));
      },
    },
  );
  installPermissionHandlers(electron.session.defaultSession, permissionPolicy);
  // Ctrl+middle-click needs to know whether Ctrl is held; see link-click.js.
  // Before any window exists, so none is missed.
  electron.app.on("web-contents-created", (_event, contents) => {
    contents.on("before-input-event", (_e, input) => ctrlKey.key(input));
  });
  electron.app.on("browser-window-blur", () => ctrlKey.reset());
  electron.app.on("session-created", (session) => {
    installPermissionHandlers(session, permissionPolicy);
  });

  const storeUpdates = createStoreUpdates({
    getWindowHandle: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.getNativeWindowHandle() : null),
  });

  const storeCheckFile = path.join(electron.app.getPath("userData"), "store-check.json");

  updater = createUpdater({
    checkStore: storeUpdates.hasUpdate,
    readStoreCheck: async () => (await safeFile.readJsonFile(storeCheckFile)).value,
    writeStoreCheck: (last) => safeFile.writeFileAtomic(storeCheckFile, JSON.stringify(last)),
    currentVersion: electron.app.getVersion(),
    isPackaged: electron.app.isPackaged,
    platform: process.platform,
    env: process.env,
    resourcesPath: process.resourcesPath,
    exists: fs.existsSync,
    windowsStore: process.windowsStore === true,
    getSettings: loadSettings,
    openExternal: (url) => electron.shell.openExternal(url),
    broadcast: (status) => {
      for (const win of [mainWindow, settingsWindow]) {
        if (win && !win.isDestroyed()) win.webContents.send("app-update-status", status);
      }
    },
  });

  {
    const st = updater.getStatus();
    console.log("[App] MSP++ " + electron.app.getVersion() + " started (" + Diagnostics.describeInstall(st) + ", " +
      process.platform + " " + require("os").release() + " " + process.arch + ", Electron " + process.versions.electron + ")");
  }

  registerIpcHandlers();
  registerProfileIpcHandlers();
  registerLinkIpcHandlers();
  appLinks.rememberBrowser().catch((err) => console.warn("[Links] Couldn't note the default browser:", err.message));
  const hasStartLink = earlyLinks.length > 0 || openedDuringCheck;
  for (const early of earlyLinks.splice(0)) receiveLink(early.link, early.keep, early.checked);
  // A restore's result is shown in the window, so it isn't started hidden.
  // Nor is one started by clicking a link.
  // Nor after skipping plugins, so the notice about it is seen.
  startHidden = restoreReport || hasStartLink || skippedPlugins ? false : await decideStartHidden(initialSettings);
  createWindow();
  updater.start();
  startPluginDirectory();

  electron.app.on("activate", () => {
    if (electron.BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((err) => {
  console.error("[App] Fatal startup error:", err);
  // Not a normal quit: the start marker stays.
  startRecovery = null;
  electron.dialog.showErrorBox(
    "MSP++ — startup failed",
    String(err.message || err),
  );
  electron.app.quit();
});

// Quit from the menu, the tray, an update or a restart: the main window closes
// for real instead of going to the tray.
electron.app.on("before-quit", () => {
  isQuitting = true;
  if (startRecovery) startRecovery.quitting();
});

electron.app.on("window-all-closed", () => {
  if (process.platform !== "darwin") electron.app.quit();
});
