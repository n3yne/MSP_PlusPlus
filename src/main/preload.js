const { contextBridge, ipcRenderer } = require("electron");

// Helper: register an IPC listener and return a cleanup function.
// This avoids leaking the ipcRenderer reference through the context bridge
// (ipcRenderer.on() returns the ipcRenderer instance itself, which would be
// exposed to the renderer if returned directly).
// Each channel has one ipcRenderer listener that calls every handler: with a
// dozen plugins all watching settings-changed, one listener per handler set off
// Node's MaxListenersExceededWarning. A handler that throws doesn't stop the
// others; its error goes to the console (and so the log file).
const ipcHandlers = new Map();
function onIpc(channel, handler) {
  let handlers = ipcHandlers.get(channel);
  if (!handlers) {
    handlers = new Set();
    ipcHandlers.set(channel, handlers);
    ipcRenderer.on(channel, (...args) => {
      for (const h of Array.from(handlers)) {
        try {
          h(...args);
        } catch (err) {
          console.error("[preload] A " + channel + " handler threw:", err);
        }
      }
    });
  }
  handlers.add(handler);
  return () => { handlers.delete(handler); };
}

contextBridge.exposeInMainWorld("backupAPI", {
  saveTabs: (tabUrls) => ipcRenderer.invoke("save-tabs", tabUrls),
  saveTabsSync: (tabUrls) => ipcRenderer.send("save-tabs-sync", tabUrls),
  loadTabs: () => ipcRenderer.invoke("load-tabs"),
  onOpenInNewTab: (callback) =>
    onIpc("open-in-new-tab", (event, url, openerWebContentsId, background, partition, invert) =>
      callback(url, openerWebContentsId, background === true, typeof partition === "string" ? partition : "", invert === true)),
  // A link clicked in another app; externalLinksReady once tabs are restored.
  onOpenExternalLink: (callback) => onIpc("open-external-link", (event, link) => callback(link)),
  externalLinksReady: () => ipcRenderer.send("external-links-ready"),
  getLinkBrowserName: () => ipcRenderer.invoke("app-links-browser-name"),
  getAppLinksStatus: () => ipcRenderer.invoke("app-links-status"),
  setLinksFromApps: (on) => ipcRenderer.invoke("app-links-set", on === true),
  chooseDefaultBrowser: () => ipcRenderer.invoke("app-links-choose"),
  onWebviewClose: (callback) =>
    onIpc("webview-close", (event, webContentsId) => callback(webContentsId)),
  openInBrowser: (url) => ipcRenderer.invoke("open-in-browser", url),
  openInNewWindow: (url, partition) => ipcRenderer.invoke("open-in-new-window", url, typeof partition === "string" ? partition : ""),
  // Sign-in profiles (shared/profiles.js).
  endTemporaryProfile: (partition) => ipcRenderer.send("profile-end-temporary", partition),
  forgetProfileData: (id) => ipcRenderer.invoke("profile-forget-data", id),
  openInMainTab: (url) => ipcRenderer.invoke("open-in-main-tab", url),
  loadSettings: () => ipcRenderer.invoke("load-settings"),
  saveSettings: (settings) => ipcRenderer.invoke("save-settings", settings),
  checkForUpdates: () => ipcRenderer.invoke("check-for-updates"),
  getSitePermissions: () => ipcRenderer.invoke("get-site-permissions"),
  clearSitePermissions: () => ipcRenderer.invoke("clear-site-permissions"),
  getSettingsTransferOptions: () => ipcRenderer.invoke("settings-transfer-options"),
  exportSettings: (options) => ipcRenderer.invoke("export-settings", options),
  // payload: { password } to unlock the encrypted file picked a moment ago.
  importSettings: (payload) => ipcRenderer.invoke("import-settings", payload),
  cancelImportSettings: () => ipcRenderer.invoke("import-settings-cancel"),
  generateBackupPassword: () => ipcRenderer.invoke("backup-generate-password"),
  copyBackupPassword: (text) => ipcRenderer.invoke("backup-copy-password", String(text || "")),
  getUpdateStatus: () => ipcRenderer.invoke("get-update-status"),
  copyDiagnostics: () => ipcRenderer.invoke("copy-diagnostics"),
  openLogFolder: () => ipcRenderer.invoke("open-log-folder"),
  getLogInfo: () => ipcRenderer.invoke("get-log-info"),
  getWindowsSsoStatus: () => ipcRenderer.invoke("windows-sso-status"),
  // Notification sounds the person added (sound-library.js).
  listSounds: () => ipcRenderer.invoke("sounds-list"),
  readSound: (id) => ipcRenderer.invoke("sounds-read", id),
  pickSound: () => ipcRenderer.invoke("sounds-pick"),
  addSound: (token) => ipcRenderer.invoke("sounds-add", token),
  renameSound: (id, name) => ipcRenderer.invoke("sounds-rename", { id, name }),
  removeSound: (id) => ipcRenderer.invoke("sounds-remove", id),
  onSoundsChanged: (callback) => onIpc("sounds-changed", () => callback()),
  getStartupStatus: () => ipcRenderer.invoke("get-startup-status"),
  openStartupSettings: () => ipcRenderer.invoke("open-startup-settings"),
  downloadAppUpdate: () => ipcRenderer.invoke("download-app-update"),
  installAppUpdate: () => ipcRenderer.invoke("install-app-update"),
  onAppUpdateStatus: (callback) =>
    onIpc("app-update-status", (event, status) => callback(status)),
  getDownloads: () => ipcRenderer.invoke("get-downloads"),
  openDownloadFile: (savePath) => ipcRenderer.invoke("open-download-file", savePath),
  showDownloadFolder: (savePath) => ipcRenderer.invoke("show-download-folder", savePath),
  clearDownloads: () => ipcRenderer.invoke("clear-downloads"),
  onDownloadUpdate: (callback) =>
    onIpc("download-update", (event, data) => callback(data)),
  onOpenSettings: (callback) => onIpc("open-settings", () => callback()),
  onFindInPage: (callback) => onIpc("find-in-page", () => callback()),
  onTabShortcut: (callback) => onIpc("tab-shortcut", (event, shortcut) => callback(shortcut)),
  onFocusAddressBar: (callback) => onIpc("focus-address-bar", () => callback()),
  onPageZoom: (callback) =>
    onIpc("page-zoom", (event, data) => callback(data)),
  onRefreshAllTabs: (callback) => onIpc("refresh-all-tabs", () => callback()),
  onReloadActiveTab: (callback) =>
    onIpc("reload-active-tab", (event, options) => callback(options || {})),
  onSettingsChanged: (callback) =>
    onIpc("settings-changed", (event, settings) => callback(settings)),
  startLayoutEdit: () => ipcRenderer.invoke("layout-edit-start"),
  onLayoutEdit: (callback) => onIpc("layout-edit", () => callback()),
  getNavHistory: (webContentsId) => ipcRenderer.invoke("get-nav-history", webContentsId),
  openSettingsWindow: (target) => ipcRenderer.invoke("open-settings-window", target),
  onSettingsShow: (callback) => onIpc("settings-show", (event, target) => callback(target)),
  getPluginScripts: () => ipcRenderer.invoke("plugin-get-scripts"),
  getPluginSettingsScripts: () => ipcRenderer.invoke("plugin-get-settings-scripts"),
  getPluginStylesheets: () => ipcRenderer.invoke("plugin-get-stylesheets"),
  pluginInvoke: (channel, data) => {
    if (typeof channel !== "string" || !/^plugin:[a-z0-9][a-z0-9_-]*:[a-z0-9_-]+$/i.test(channel))
      return Promise.reject(new Error("Invalid plugin channel"));
    return ipcRenderer.invoke(channel, data);
  },
  pluginSend: (channel, data) => {
    if (typeof channel !== "string" || !/^plugin-msg:[a-z0-9][a-z0-9_-]*:[a-z0-9_-]+$/i.test(channel)) return;
    ipcRenderer.send(channel, data);
  },
  onPluginEvent: (cb) =>
    onIpc("plugin-event", (_event, payload) => cb(payload)),
  emitPluginEvent: (name, data) =>
    ipcRenderer.send("plugin-event-from-renderer", { name, data }),
  getPluginInfo: () => ipcRenderer.invoke("plugin-get-info"),
  setPluginEnabled: (id, enabled) => ipcRenderer.invoke("plugin-set-enabled", { id, enabled }),
  importPlugin: (kind) => ipcRenderer.invoke("plugin-import", kind === "folder" ? "folder" : "file"),
  removePlugin: (id, deleteData) => ipcRenderer.invoke("plugin-remove", { id, deleteData: deleteData === true }),
  cancelPluginChange: (id) => ipcRenderer.invoke("plugin-cancel-pending", id),
  setPluginPinned: (id, pinned) => ipcRenderer.invoke("plugin-directory-set-pinned", { id, pinned: pinned === true }),
  getPluginDirectory: () => ipcRenderer.invoke("plugin-directory-state"),
  checkPluginDirectory: () => ipcRenderer.invoke("plugin-directory-check"),
  installFromDirectory: (ids) => ipcRenderer.invoke("plugin-directory-install", ids),
  updateAllPlugins: () => ipcRenderer.invoke("plugin-directory-update-all"),
  addRepository: (address) => ipcRenderer.invoke("repository-add", { address }),
  removeRepository: (id) => ipcRenderer.invoke("repository-remove", { id }),
  acceptRepositoryKey: (id) => ipcRenderer.invoke("repository-accept-key", { id }),
  installFromRepository: (repositoryId, id, replace) =>
    ipcRenderer.invoke("repository-install", { repositoryId, id, replace: replace === true }),
  dismissMovedPlugins: (ids) => ipcRenderer.invoke("plugin-directory-dismiss-moved", ids),
  onPluginDirectoryStatus: (callback) =>
    onIpc("plugin-directory-status", (event, state) => callback(state)),
  restartApp: () => ipcRenderer.invoke("restart-app"),
  // First-start plugin picker (setup-picker.js, main window only).
  getPluginSetup: () => ipcRenderer.invoke("plugin-setup-status"),
  refreshPluginSetup: () => ipcRenderer.invoke("plugin-setup-refresh"),
  installPluginSetup: (ids) => ipcRenderer.invoke("plugin-setup-install", ids),
  skipPluginSetup: (dontAsk) => ipcRenderer.invoke("plugin-setup-skip", { dontAsk: dontAsk === true }),
  restartAfterPluginSetup: () => ipcRenderer.invoke("plugin-setup-restart"),
  // "Import settings from backup" on the picker.
  pickSetupBackup: (retry, password) => ipcRenderer.invoke("plugin-setup-restore-pick",
    { retry: retry === true, password: typeof password === "string" ? password : undefined }),
  restoreSetupBackup: (choices) => ipcRenderer.invoke("plugin-setup-restore-run", choices),
  cancelSetupBackup: () => ipcRenderer.invoke("plugin-setup-restore-cancel"),
});
