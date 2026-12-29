"use strict";

// Links from Other Apps: the glue between link-router.js, the other browser and
// the main window. Electron-free (main.js passes everything in), so it is unit
// tested.
//
// Settings:
//   openLinksFromApps  the switch (this PC only). Off (the default) stays off:
//                      links Windows still sends here go to the other browser
//   linkHosts          sites whose links open in MSP++
//   linkOtherLinks     "browser" (default) or "app" for every other link
//   linkOtherBrowser   the other browser's registered name (this PC only). While
//                      none is saved, the default browser seen at the last start
//                      is used (link-browser.json)
//   linkFollowRedirects  "off", "likely" (default) or "all": which other links
//                        are checked for a redirect to a listed site
//   linkHandBack       turned off while MSP++ was still the Windows default: keep
//                      the registration until another default is chosen

const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const LinkRouter = require("./link-router");
const { TOTAL_TIMEOUT_MS } = require("./link-resolver");

// The Store package's family name and application id (package.json "appx").
const STORE_AUMID = "Esscey.MSP_xj933ga3cdbrj!MSPPlusPlus";
const MAX_QUEUE = 20;
// A returned link may be checked for redirects before it is sent out again, so
// the check's time limit is part of the window.
const LOOP_GUARD_MS = 5000 + TOTAL_TIMEOUT_MS;
// Times a link is sent out before a quick return opens it here instead. More than
// one, so clicking the same link twice still opens the browser both times.
const LOOP_HOPS = 3;
const LOOP_FILE = "link-handoff.json";

// The Windows default browser as last seen while it wasn't MSP++. Its own file,
// so that noting it doesn't create settings.json on a first run.
const BROWSER_FILE = "link-browser.json";

function rememberedBrowser(dir, fsImpl = fs) {
  try {
    const { name } = JSON.parse(fsImpl.readFileSync(path.join(dir, BROWSER_FILE), "utf-8"));
    return typeof name === "string" && name.length <= 200 ? name : "";
  } catch {
    return "";
  }
}

// The browser links are passed to: the chosen one, else the remembered one.
function otherBrowserFor(settings, dir, fsImpl = fs) {
  const chosen = settings && typeof settings.linkOtherBrowser === "string" ? settings.linkOtherBrowser : "";
  return chosen || rememberedBrowser(dir, fsImpl);
}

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
//   { target: "check", url, host, name }  see where it redirects before passing
//                                         it on (the running or starting MSP++)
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
  const name = otherBrowserFor(settings, dir, fsImpl);
  if (settings.openLinksFromApps !== true) return { target: "browser", url, host, name };
  const where = LinkRouter.decide(url, settings);
  // This process must not make requests: MSP++ may be running on its data folder.
  if (LinkRouter.checkAddress(url, settings)) return { target: "check", url, host: where.host, name };
  return where.target === "browser"
    ? { target: "browser", url: where.url, host: where.host, name }
    : { target: "app", url, host: where.host, keep: false };
}

// MSP++ was closed and a link needs checking: decides what to do with every link
// waiting, before any window, plugin or settings work. links is main.js's queue
// and is emptied, including links that arrive during a check. Returns
// { open, start }: the links MSP++ opens (checked: don't follow them again), and
// whether it has to start at all.
async function settleStartLinks({
  links,          // [{ link, keep }]
  settingsFile,
  dir,            // userData
  resolve,        // (address, settings) => Promise<{ url, host } | null>
  passOn,         // ({ url, host, name }) => Promise: to the other browser
  wasAskedFor,    // () => boolean: MSP++ was opened from its icon meanwhile
  fsImpl = fs,
  logger = console,
}) {
  const open = [];
  while (links.length) {
    const item = links.shift();
    try {
      const url = LinkRouter.parseLink(item.link);
      if (!url) continue;
      const settings = readStartSettings(settingsFile, fsImpl);
      if (item.keep) { open.push(item); continue; }
      const on = Boolean(settings) && settings.openLinksFromApps === true;
      const where = LinkRouter.decide(url, settings || {});
      if (on && where.target === "app") { open.push(item); continue; }
      const address = on ? LinkRouter.checkAddress(url, settings) : null;
      const found = address ? await resolve(address, settings) : null;
      if (found) { open.push({ link: found.url, keep: false, checked: true }); continue; }
      const name = settings ? otherBrowserFor(settings, dir, fsImpl) : "";
      await passOn({ url, host: where.host, name });
    } catch (err) {
      logger.error("[Links] Couldn't pass a link on:", err && err.message);
    }
  }
  return { open, start: open.length > 0 || wasAskedFor() };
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
  resolveRedirect,    // (address, settings) => Promise<{ url, host } | null>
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
    // While MSP++ is the default, Windows no longer says what was before it.
    const before = (await isDefaultHandler()) ? rememberedBrowser(dir, fsImpl) : "";
    const browser = settings.linkOtherBrowser || before || (await browsers.currentDefault());
    await updateSettings({ openLinksFromApps: true, linkHandBack: false, linkHosts: hosts, linkOtherBrowser: browser });
  }

  async function register() {
    if (mode !== "installer") return;
    if (!(await registration.isCurrent())) await registration.register();
  }

  // The listed address the link redirects to, or null. Runs outside the queue,
  // so a slow site holds up no other link or settings change.
  async function follow(url) {
    const settings = await getSettings();
    if (settings.openLinksFromApps !== true) return null;
    const address = LinkRouter.checkAddress(url, settings);
    return address ? resolveRedirect(address, settings) : null;
  }

  // At every start, so a PC where MSP++ is picked in Windows before the switch
  // is used still passes links to the browser it had.
  async function rememberBrowser() {
    if (mode === "unsupported" || (await isDefaultHandler())) return;
    // Never the Edge guess: it could replace a good name for good.
    const name = await browsers.knownDefault();
    if (name) fsImpl.writeFileSync(path.join(dir, BROWSER_FILE), JSON.stringify({ name }));
  }

  // A link from another app, once MSP++ is running (or starting). checked: it
  // has been followed already.
  async function handle(text, { keep = false, checked = false } = {}) {
    const url = LinkRouter.parseLink(text);
    if (!url) return;
    let found = null;
    if (!keep && !checked && resolveRedirect) {
      try {
        found = await follow(url);
      } catch (err) {
        logger.error("[Links] Couldn't check a link:", err && err.message);
      }
    }
    return inTurn(async () => {
      if (keep) return hasSignIn(url) ? undefined : deliver({ url, host: LinkRouter.hostKey(new URL(url)) });
      // Read again: they may have changed during the check.
      const settings = await getSettings();
      if (settings.openLinksFromApps !== true) return sendOut(url, otherBrowserFor(settings, dir, fsImpl));
      if (found && LinkRouter.normalizeHosts(settings.linkHosts).includes(found.host)) {
        logger.log("[Links] " + found.host + " -> app");
        return deliver({ url: found.url, host: found.host });
      }
      const where = LinkRouter.decide(url, settings);
      // Only the host and the decision: links can hold one-time tokens.
      logger.log("[Links] " + where.host + " -> " + where.target);
      if (where.target === "app") return deliver({ url: where.url, host: where.host });
      return sendOut(where.url, otherBrowserFor(settings, dir, fsImpl));
    });
  }

  // Every web link MSP++ opens outside itself. While it is the handler, the
  // system default would send the link straight back.
  async function openWebExternally(url) {
    const href = LinkRouter.parseLink(url);
    if (!href) return;
    const settings = await getSettings();
    if (mode !== "unsupported" && (settings.openLinksFromApps === true || (await isDefaultHandler()))) {
      await sendOut(href, otherBrowserFor(settings, dir, fsImpl));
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
    rememberBrowser,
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
  settleStartLinks,
  createAppLinks,
};
