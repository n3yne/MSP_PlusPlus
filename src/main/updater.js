"use strict";

// App updates.
//
// The installed Windows build (NSIS installer) updates itself with electron-updater:
// it checks the GitHub release's latest.yml, downloads the new installer in the
// background and installs it when the app closes, or straight away when the user
// clicks "Restart to update". Builds that can't replace themselves (the portable
// .exe, the unsigned Mac app, and running from source) fall back to the GitHub
// releases API and only tell the user a new version is out, with a link to it.
// The Microsoft Store build (MSIX) never checks GitHub: the Store installs its
// updates, and Store policy doesn't allow pointing users at other downloads. It
// asks the Store (checkStore, store-updates.js) on the same timers whether there
// is a newer version, which gives no version number, so `version` stays empty.
// "Check for Updates" opens MSP++'s page in the Store app, which offers any update.
//
// All modes report the same status object to the windows ("app-update-status"):
//   { mode: "auto"|"notify"|"store", reason, state, currentVersion, version, releaseUrl,
//     autoDownload, percent, error }
//   state: "idle" | "checking" | "none" | "available" | "downloading" | "downloaded" | "error"
//   reason (notify mode only): "dev" | "portable" | "mac" | "platform" | "no-config"

const path = require("path");

const REPO = "n3yne/MSP_PlusPlus";
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;

// The product ID is MSP++'s Store ID (docs/microsoft-store.md).
const STORE_PAGE_URL = "ms-windows-store://pdp/?ProductId=9NVJX5HK84G2";

const FIRST_CHECK_DELAY_MS = 10 * 1000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
// Within 30 minutes of a real check Windows answers with the last result.
const STORE_CACHE_MS = 31 * 60 * 1000;

// Compares dotted versions ("0.7.0", "v0.7.1"). A pre-release suffix is ignored.
// Anything that doesn't parse is never newer, so a malformed tag can't nag.
function isNewerVersion(current, latest) {
  const parse = (v) => String(v || "").replace(/^v/i, "").split("-")[0].split(".").map(Number);
  const a = parse(current);
  const b = parse(latest);
  if (b.length < 1 || b.some((n) => !Number.isFinite(n))) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = Number.isFinite(a[i]) ? a[i] : 0;
    const y = Number.isFinite(b[i]) ? b[i] : 0;
    if (x !== y) return y > x;
  }
  return false;
}

// Decides whether this copy of the app can update itself.
//   isPackaged     electron.app.isPackaged
//   env            process.env (the portable launcher sets PORTABLE_EXECUTABLE_DIR)
//   resourcesPath  process.resourcesPath (electron-builder writes app-update.yml there)
//   windowsStore   process.windowsStore (true when running from an MSIX/AppX package)
function detectUpdateMode({ isPackaged, platform, env, resourcesPath, exists, windowsStore }) {
  if (!isPackaged) return { mode: "notify", reason: "dev" };
  if (windowsStore) return { mode: "store", reason: "store" };
  if (platform === "darwin") return { mode: "notify", reason: "mac" };
  if (platform !== "win32") return { mode: "notify", reason: "platform" };
  if (env && env.PORTABLE_EXECUTABLE_DIR) return { mode: "notify", reason: "portable" };
  if (!resourcesPath || !exists(path.join(resourcesPath, "app-update.yml"))) {
    return { mode: "notify", reason: "no-config" };
  }
  return { mode: "auto", reason: "" };
}

function releaseUrlFor(version) {
  return version ? `${RELEASES_PAGE}/tag/v${version}` : RELEASES_PAGE;
}

function createUpdater(opts) {
  const {
    currentVersion,
    getSettings,              // async () => settings (reads autoUpdate)
    broadcast,                // (status) => void, sends to the app's windows
    openExternal,             // (url) => Promise, electron.shell.openExternal
    checkStore,               // () => Promise<boolean>, true if the Store has a newer version
    readStoreCheck = async () => null,   // () => Promise<{ version, time } | null>, the last Store check
    writeStoreCheck = async () => {},    // ({ version, time }) => Promise
    loadAutoUpdater = () => require("electron-updater").autoUpdater,
    fetchImpl = (...args) => fetch(...args),
    logger = console,
  } = opts;
  const { mode, reason } = detectUpdateMode(opts);

  let status = {
    mode, reason, state: "idle", currentVersion,
    version: "", releaseUrl: RELEASES_PAGE, autoDownload: mode === "auto", percent: 0, error: "",
  };
  let autoUpdater = null;
  let inFlight = null;
  let timers = [];
  let storeInFlight = null;
  const storeFailures = new Set();
  let storeFailed = false;
  let storeAnswer = "idle"; // what the Store last said: "idle" (not yet), "none" or "available"
  let generation = 0;       // bumped by stop(), so a pending start doesn't add timers

  function setStatus(patch) {
    status = Object.assign({}, status, patch);
    try { broadcast(Object.assign({}, status)); } catch (err) { logger.error("[Updater] broadcast failed:", err); }
  }

  async function wantsAutoDownload() {
    try {
      const s = await getSettings();
      return !s || s.autoUpdate !== false;
    } catch {
      return true;
    }
  }

  function getAutoUpdater() {
    if (autoUpdater) return autoUpdater;
    autoUpdater = loadAutoUpdater();
    autoUpdater.logger = null;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on("checking-for-update", () => setStatus({ state: "checking", error: "" }));
    autoUpdater.on("update-not-available", () => setStatus({ state: "none", error: "" }));
    autoUpdater.on("update-available", (info) => {
      const version = (info && info.version) || "";
      setStatus({
        state: autoUpdater.autoDownload ? "downloading" : "available",
        version, releaseUrl: releaseUrlFor(version), percent: 0, error: "",
      });
    });
    autoUpdater.on("download-progress", (p) => {
      const percent = Math.floor((p && p.percent) || 0);
      // Only pass on whole steps of 5% so the windows aren't flooded.
      if (percent - status.percent >= 5 || percent === 100) setStatus({ state: "downloading", percent });
    });
    autoUpdater.on("update-downloaded", (info) => {
      const version = (info && info.version) || status.version;
      setStatus({ state: "downloaded", version, releaseUrl: releaseUrlFor(version), percent: 100, error: "" });
    });
    autoUpdater.on("error", (err) => {
      logger.error("[Updater] Update error:", err);
      // A failed re-check after a finished download doesn't undo the download.
      if (status.state === "downloaded") return;
      setStatus({ state: "error", error: (err && err.message) || String(err) });
    });
    return autoUpdater;
  }

  async function checkAuto() {
    const au = getAutoUpdater();
    au.autoDownload = await wantsAutoDownload();
    status.autoDownload = au.autoDownload;
    await au.checkForUpdates();
  }

  async function checkNotify() {
    setStatus({ state: "checking", error: "" });
    const resp = await fetchImpl(RELEASES_API, { headers: { "User-Agent": "MSP-PP/" + currentVersion } });
    if (!resp.ok) throw new Error(`GitHub API error ${resp.status}`);
    const json = await resp.json();
    const tag = typeof json.tag_name === "string" ? json.tag_name : "";
    const version = tag.replace(/^v/i, "");
    const releaseUrl = typeof json.html_url === "string" && json.html_url.startsWith("https://github.com/")
      ? json.html_url : releaseUrlFor(version);
    setStatus({
      state: isNewerVersion(currentVersion, version) ? "available" : "none",
      version, releaseUrl, autoDownload: false,
    });
  }

  async function openStorePage() {
    try {
      await openExternal(STORE_PAGE_URL);
      // Only clear an earlier failure. "available" stays, and nothing is sent
      // that would bring back a notification the user hid.
      if (status.state === "error") setStatus({ state: storeAnswer, error: "" });
    } catch (err) {
      logger.error("[Updater] Couldn't open the Microsoft Store:", err);
      setStatus({ state: "error", error: (err && err.message) || String(err) });
    }
    return getStatus();
  }

  // The Store build's background check. Overlapping calls share it. A failure
  // (offline, or a company PC with the Store blocked) keeps the last answer and
  // is only logged, once per message.
  function checkStoreUpdate() {
    if (storeInFlight) return storeInFlight;
    storeInFlight = (async () => {
      try {
        storeAnswer = (await checkStore()) ? "available" : "none";
        storeFailed = false;
        setStatus({ state: storeAnswer, error: "" });
        try {
          await writeStoreCheck({ version: currentVersion, time: Date.now() });
        } catch (err) {
          logger.warn("[Updater] Couldn't save the Store check time:", (err && err.message) || String(err));
        }
      } catch (err) {
        storeFailed = true;
        const message = (err && err.message) || String(err);
        if (!storeFailures.has(message)) {
          storeFailures.add(message);
          logger.warn("[Updater] Couldn't ask the Microsoft Store about updates:", message);
        }
      } finally {
        storeInFlight = null;
      }
      return getStatus();
    })();
    return storeInFlight;
  }

  // The Store build's first check after starting. Just after an update Windows
  // may still answer "there's a newer version" from the check the old version
  // made, so wait that out. A failure (such as no network yet when MSP++ starts
  // with Windows) gets one more try.
  async function startStoreCheck() {
    const started = generation;
    let last = null;
    try { last = await readStoreCheck(); } catch { /* treat as never checked */ }
    if (started !== generation) return;
    const updated = last && last.version !== currentVersion;
    const wait = updated ? Math.min(Number(last.time) + STORE_CACHE_MS - Date.now(), STORE_CACHE_MS) : 0;
    const run = async () => {
      await checkStoreUpdate();
      if (storeFailed && started === generation) timers.push(setTimeout(checkStoreUpdate, STORE_CACHE_MS));
    };
    if (wait > 0) timers.push(setTimeout(run, wait));
    else await run();
  }

  // Runs one check. Overlapping calls share it. Once an update is downloaded
  // there is nothing more to check until the app restarts.
  // The Store build opens its Store page instead of checking.
  function check() {
    if (mode === "store") return openStorePage();
    if (status.state === "downloaded" || status.state === "downloading") return Promise.resolve(getStatus());
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        if (mode === "auto") await checkAuto();
        else await checkNotify();
      } catch (err) {
        if (status.state !== "downloaded") {
          setStatus({ state: "error", error: (err && err.message) || String(err) });
        }
      } finally {
        inFlight = null;
      }
      return getStatus();
    })();
    return inFlight;
  }

  // Starts downloading an update the user chose to get (auto mode with
  // automatic downloads turned off).
  async function download() {
    if (mode !== "auto") return { error: "This copy of MSP++ can't update itself." };
    if (status.state !== "available") return getStatus();
    setStatus({ state: "downloading", percent: 0 });
    try {
      await getAutoUpdater().downloadUpdate();
    } catch (err) {
      setStatus({ state: "error", error: (err && err.message) || String(err) });
    }
    return getStatus();
  }

  // Closes the app and runs the downloaded installer silently, then restarts.
  function install() {
    if (mode !== "auto" || status.state !== "downloaded") return { error: "No update is ready to install." };
    // Let the reply reach the window before the app starts quitting.
    setImmediate(() => {
      try {
        getAutoUpdater().quitAndInstall(true, true);
      } catch (err) {
        logger.error("[Updater] quitAndInstall failed:", err);
      }
    });
    return { ok: true };
  }

  function getStatus() {
    return Object.assign({}, status);
  }

  function start() {
    stop();
    if (mode === "store" && !checkStore) return;
    timers.push(setTimeout(mode === "store" ? startStoreCheck : check, FIRST_CHECK_DELAY_MS));
    timers.push(setInterval(mode === "store" ? checkStoreUpdate : check, CHECK_INTERVAL_MS));
  }

  function stop() {
    generation++;
    for (const t of timers) { clearTimeout(t); clearInterval(t); }
    timers = [];
  }

  return { start, stop, check, checkStoreUpdate, download, install, getStatus };
}

module.exports = {
  createUpdater,
  detectUpdateMode,
  isNewerVersion,
  RELEASES_PAGE,
  STORE_PAGE_URL,
  FIRST_CHECK_DELAY_MS,
  CHECK_INTERVAL_MS,
  STORE_CACHE_MS,
};
