"use strict";

// Links from Other Apps: the glue between link-router.js, the other browser and
// the main window. Electron-free (main.js passes everything in), so it is unit
// tested.
//
// Settings:
//   openLinksFromApps  on once MSP++ handles links from other apps (this PC only)
//   linkHosts          sites whose links open in MSP++
//   linkOtherLinks     "browser" (default) or "app" for every other link
//   linkOtherBrowser   the other browser's registered name (this PC only)
//   linkHandBack       turned off while MSP++ was still the Windows default:
//                      pass links straight on until another default is chosen

const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const LinkRouter = require("./link-router");

// The Store package's family name and application id (package.json "appx").
const STORE_AUMID = "Esscey.MSP_xj933ga3cdbrj!MSPPlusPlus";
const MAX_QUEUE = 20;
const LOOP_GUARD_MS = 5000;
// Times a link is sent out before a quick return opens it here instead. More than
// one, so clicking the same link twice still opens the browser both times.
const LOOP_HOPS = 3;
const LOOP_FILE = "link-handoff.json";

// "store", "installer" or "unsupported" (portable, macOS, Linux, from source).
function linkMode({ platform, windowsStore, isPackaged, env }) {
  if (platform !== "win32" || !isPackaged) return "unsupported";
  if (windowsStore) return "store";
  return env && env.PORTABLE_EXECUTABLE_FILE ? "unsupported" : "installer";
}

// Windows Settings > Default apps, on MSP++'s page where Windows supports it.
function defaultAppsUrl(mode) {
  return "ms-settings:defaultapps?" + (mode === "store"
    ? "registeredAUMID=" + STORE_AUMID
    : "registeredAppUser=" + encodeURIComponent("MSP++"));
}

// The settings a link launch reads before MSP++ starts up: {} on a first run,
// null when the file (and its backup) can't be read.
function readStartSettings(file, fsImpl = fs) {
  let damaged = false;
  for (const candidate of [file, file + ".bak"]) {
    try {
      const value = JSON.parse(fsImpl.readFileSync(candidate, "utf-8"));
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
      damaged = true;
    } catch (err) {
      if (err.code !== "ENOENT") damaged = true;
    }
  }
  return damaged ? null : {};
}

const hashOf = (url) => crypto.createHash("sha256").update(url).digest("hex");

// How many times in a row MSP++ has just sent this link out (0 when it didn't
// in the last few seconds).
function timesSentOut(dir, url, now = Date.now(), fsImpl = fs) {
  try {
    const last = JSON.parse(fsImpl.readFileSync(path.join(dir, LOOP_FILE), "utf-8"));
    const recent = last.hash === hashOf(url) && now - last.time >= 0 && now - last.time < LOOP_GUARD_MS;
    return recent && Number.isInteger(last.count) ? last.count : 0;
  } catch {
    return 0;
  }
}

// Call before every link sent out: a browser picker or redirector that hands
// links back to the default browser would otherwise go round for ever. Only a
// hash is written.
function noteSentOut(dir, url, now = Date.now(), fsImpl = fs) {
  const count = timesSentOut(dir, url, now, fsImpl) + 1;
  try {
    fsImpl.writeFileSync(path.join(dir, LOOP_FILE), JSON.stringify({ hash: hashOf(url), time: now, count }));
  } catch { /* only a guard */ }
}

const hasSignIn = (url) => {
  const u = new URL(url);
  return Boolean(u.username || u.password);
};

// What a launch with --msp-link does before the single-instance lock:
//   null                                no link: start as usual
//   { target: "none" }                  nothing to open: quit
//   { target: "browser", url, host, name }  pass it on and quit
//   { target: "app", url, host, keep }  hand it to MSP++ (keep: don't pass it on)
function routeStart({ argv, settingsFile, dir, fsImpl = fs, now = Date.now() }) {
  const text = LinkRouter.linkFromArgv(argv);
  if (text === null) return null;
  const url = LinkRouter.parseLink(text);
  if (!url) return { target: "none" };
  const settings = readStartSettings(settingsFile, fsImpl);
  const host = LinkRouter.hostKey(new URL(url));
  if (timesSentOut(dir, url, now, fsImpl) >= LOOP_HOPS) {
    // It keeps coming back. A link with a password never opens here: drop it.
    return hasSignIn(url) ? { target: "none" } : { target: "app", url, host, keep: true };
  }
  if (!settings) return { target: "browser", url, host, name: "" };
  const name = typeof settings.linkOtherBrowser === "string" ? settings.linkOtherBrowser : "";
  if (settings.openLinksFromApps !== true) {
    // Off: someone chose MSP++ in Windows, unless they just turned it off here.
    return settings.linkHandBack === true ? { target: "browser", url, host, name } : { target: "app", url, host, keep: false };
  }
  const where = LinkRouter.decide(url, settings);
  return where.target === "browser"
    ? { target: "browser", url: where.url, host: where.host, name }
    : { target: "app", url, host: where.host, keep: false };
}

function createAppLinks({
  mode,
  dir,                // userData, for the loop guard file
  getSettings,        // () => Promise of the settings
  updateSettings,     // (patch) => Promise: save and tell every window
  suggestContext,     // () => Promise<{ homeUrl, siteExtraHosts, openTabUrls }>
  findSiteForUrl,
  browsers,           // createOtherBrowser()
  registration,       // createRegistration(), installer only
  isDefaultHandler,   // () => Promise<boolean>
  openExternal,       // (url) => Promise, electron.shell.openExternal
  showWindow,         // () => void: bring the main window forward, if there is one
  send,               // ({ url, host }) => boolean: false when there is no window
  logger = console,
  fsImpl = fs,
}) {
  const queue = [];
  let ready = false;
  let browserLabel = "";
  let enabled = false;
  let serial = Promise.resolve();
  let applied = ""; // the link settings last applied

  // Links and on/off changes are handled one at a time.
  function inTurn(fn) {
    const run = serial.then(fn);
    serial = run.catch((err) => logger.error("[Links] " + (err && err.message)));
    return run;
  }

  function flush() {
    while (ready && queue.length) {
      if (!send(queue[0])) return;
      queue.shift();
    }
  }

  function deliver(link) {
    queue.push(link);
    if (queue.length > MAX_QUEUE) queue.shift();
    // While MSP++ is still starting, its window shows itself.
    if (ready) showWindow();
    flush();
  }

  // Passes a link to the other browser. Edge's own protocol is the last resort:
  // a plain http link could come straight back to MSP++.
  async function sendOut(url, name) {
    noteSentOut(dir, url, Date.now(), fsImpl);
    if (await browsers.open(url, name)) return;
    await openExternal("microsoft-edge:" + url);
  }

  async function turnOn() {
    const settings = await getSettings();
    let hosts = LinkRouter.normalizeHosts(settings.linkHosts);
    if (!hosts.length) {
      hosts = LinkRouter.suggestHosts(Object.assign({ findSiteForUrl }, await suggestContext()));
    }
    const browser = settings.linkOtherBrowser || (await browsers.currentDefault());
    await updateSettings({ openLinksFromApps: true, linkHandBack: false, linkHosts: hosts, linkOtherBrowser: browser });
  }

  async function register() {
    if (mode !== "installer") return;
    if (!(await registration.isCurrent())) await registration.register();
  }

  // A link from another app, once MSP++ is running (or starting).
  function handle(text, { keep = false } = {}) {
    return inTurn(async () => {
      const url = LinkRouter.parseLink(text);
      if (!url) return;
      let settings = await getSettings();
      if (keep) return hasSignIn(url) ? undefined : deliver({ url, host: LinkRouter.hostKey(new URL(url)) });
      if (settings.openLinksFromApps !== true) {
        if (settings.linkHandBack === true) return sendOut(url, settings.linkOtherBrowser);
        if (mode !== "unsupported") {
          await turnOn();
          settings = await getSettings();
        }
      }
      const where = LinkRouter.decide(url, settings);
      // Only the host and the decision: links can hold one-time tokens.
      logger.log("[Links] " + where.host + " -> " + where.target);
      if (where.target === "app") return deliver({ url: where.url, host: where.host });
      return sendOut(where.url, settings.linkOtherBrowser);
    });
  }

  // Every web link MSP++ opens outside itself. While it is the handler, the
  // system default would send the link straight back.
  async function openWebExternally(url) {
    const href = LinkRouter.parseLink(url);
    if (!href) return;
    const settings = await getSettings();
    if (mode !== "unsupported" && (settings.openLinksFromApps === true || (await isDefaultHandler()))) {
      await sendOut(href, settings.linkOtherBrowser);
      return;
    }
    await openExternal(href);
  }

  // Called at start-up and after every settings change.
  function sync(settings) {
    return inTurn(async () => {
      enabled = settings.openLinksFromApps === true;
      if (mode === "unsupported") return;
      if (enabled) {
        const key = JSON.stringify([settings.linkOtherBrowser]);
        if (key === applied) return;
        const browser = await browsers.find(settings.linkOtherBrowser);
        browserLabel = browser ? browser.label : "";
        await register();
        applied = key;
        return;
      }
      applied = "";
      if (settings.linkHandBack === true && !(await isDefaultHandler())) {
        await updateSettings({ linkHandBack: false });
        if (mode === "installer") await registration.unregister();
      }
    });
  }

  // The Settings switch. stillDefault: the person has to pick another default.
  function setEnabled(on) {
    return inTurn(async () => {
      if (mode === "unsupported") return { ok: false };
      if (on) {
        // Register first: if that fails, the setting stays off.
        await register();
        await turnOn();
        return { ok: true };
      }
      const stillDefault = await isDefaultHandler();
      await updateSettings({ openLinksFromApps: false, linkHandBack: stillDefault });
      // The keys stay while Windows still sends links here.
      if (!stillDefault && mode === "installer") await registration.unregister();
      return { ok: true, stillDefault };
    });
  }

  // Windows Settings can only offer MSP++ once it is registered.
  async function chooseUrl() {
    if (mode === "unsupported") return "";
    await register();
    return defaultAppsUrl(mode);
  }

  async function status() {
    if (mode === "unsupported") return { mode, supported: false, isDefault: false, browsers: [] };
    await serial;
    const list = await browsers.list();
    return {
      mode,
      supported: true,
      isDefault: await isDefaultHandler(),
      browsers: list.map(({ name, label }) => ({ name, label })),
    };
  }

  return {
    handle,
    openWebExternally,
    sync,
    setEnabled,
    chooseUrl,
    status,
    rendererReady() {
      const waiting = queue.length;
      ready = true;
      flush();
      // A link that arrived while MSP++ was starting hidden in the tray.
      if (waiting) showWindow();
    },
    rendererGone() { ready = false; },
    // The other browser's name for menu items, or "" to keep "Default Browser".
    browserLabel: () => (enabled ? browserLabel : ""),
  };
}

module.exports = {
  STORE_AUMID,
  MAX_QUEUE,
  LOOP_GUARD_MS,
  linkMode,
  defaultAppsUrl,
  readStartSettings,
  LOOP_HOPS,
  noteSentOut,
  timesSentOut,
  routeStart,
  createAppLinks,
};
