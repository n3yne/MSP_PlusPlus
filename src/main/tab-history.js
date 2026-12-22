"use strict";

// Keeps each tab's Back/Forward history across restarts, and takes a restored
// tab back to its page after a sign-in detour.
//
// A site's sign-in usually lasts only until the app closes (a session cookie),
// so the first load of a restored tab goes to sign-in and then to the site's
// home page. The tab is watched until it gets past that, then sent to the page
// it was on.

const MAX_BACK = 30;
const MAX_FORWARD = 10;
const MAX_URL = 2000;
const MAX_TITLE = 200;
const MAX_RETURNS = 3;
// How long a restored tab may take to sign in before it is left where it is.
const GIVE_UP_MS = 15 * 60 * 1000;
// A restored page that stays put this long didn't need signing in again.
const SETTLE_MS = 30 * 1000;

const SIGN_IN_PATH = /(^|\/)(login|log-in|log_in|signin|sign-in|sign_in|sso|saml2?|oauth2?|authorize|auth)(\/|\.|$)/i;

function parseWebUrl(url) {
  if (typeof url !== "string" || !url || url.length > MAX_URL) return null;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

function isSignInUrl(url) {
  const u = parseWebUrl(url);
  return !!u && SIGN_IN_PATH.test(u.pathname);
}

function samePage(a, b) {
  const x = parseWebUrl(a);
  const y = parseWebUrl(b);
  const path = (u) => u.pathname.replace(/\/+$/, "") + u.search;
  return !!x && !!y && x.origin === y.origin && path(x) === path(y);
}

// { index, entries: [{ url, title }] } with only web pages worth going back to,
// or null. Sign-in pages are dropped; if the current page is one, the page
// before it becomes current.
function cleanHistory(history) {
  if (!history || !Array.isArray(history.entries) || !Number.isInteger(history.index)) return null;
  const entries = [];
  let index = -1;
  history.entries.forEach((e, i) => {
    if (!e || !parseWebUrl(e.url) || isSignInUrl(e.url)) return;
    entries.push({ url: e.url, title: typeof e.title === "string" ? e.title.slice(0, MAX_TITLE) : "" });
    if (i <= history.index) index = entries.length - 1;
  });
  if (!entries.length) return null;
  if (index < 0) index = 0;
  const start = Math.max(0, index - MAX_BACK);
  return { index: index - start, entries: entries.slice(start, index + MAX_FORWARD + 1) };
}

function createTabHistory(options = {}) {
  const setTimer = options.setTimeout || setTimeout;
  const clearTimer = options.clearTimeout || clearTimeout;

  let waiting = []; // saved tabs not attached to a page yet
  const claimed = new Map(); // embedder's webview instance id -> saved tab
  const tabs = new Map(); // webContents id -> { contents, last, returning }

  // The tabs about to be opened: [{ url, profile?, history? }], profile as a
  // partition name ("" for Default).
  function queue(saved) {
    claimed.clear();
    waiting = saved.filter((t) => parseWebUrl(t.url)).map((t) => ({
      url: t.url,
      partition: t.partition || "",
      history: cleanHistory(t.history) || { index: 0, entries: [{ url: t.url, title: "" }] },
    }));
  }

  // From will-attach-webview. A saved tab's page isn't loaded from src: its
  // history is restored instead, once the page is attached.
  function claim(params, partition) {
    const url = parseWebUrl(params.src);
    if (!url) return;
    const i = waiting.findIndex((t) => t.partition === partition && new URL(t.url).href === url.href);
    if (i === -1) return;
    claimed.set(params.instanceId, waiting.splice(i, 1)[0]);
    params.src = "";
  }

  function read(contents) {
    const nav = contents.navigationHistory;
    return cleanHistory({ index: nav.getActiveIndex(), entries: nav.getAllEntries() });
  }

  // From did-attach-webview, for every tab.
  function attach(contents) {
    const saved = claimed.get(contents.viewInstanceId);
    claimed.delete(contents.viewInstanceId);
    const tab = { contents, last: null, returning: null };
    const id = contents.id;
    tabs.set(id, tab);

    const remember = () => {
      if (contents.isDestroyed()) return;
      tab.last = read(contents) || tab.last;
    };
    contents.on("did-navigate", remember);
    contents.on("did-navigate-in-page", remember);
    contents.on("page-title-updated", remember);
    contents.once("destroyed", () => {
      if (tab.returning) tab.returning.stop();
    });

    if (!saved) return;
    tab.last = saved.history;
    const target = saved.history.entries[saved.history.index].url;
    if (!isSignInUrl(target)) tab.returning = watchForSignIn(tab, saved.history, target);

    const load = () => {
      if (!contents.isDestroyed()) contents.loadURL(target).catch(() => {});
    };
    try {
      // Rejects when the page fails to load too (offline), which needs nothing.
      contents.navigationHistory.restore({ index: saved.history.index, entries: saved.history.entries })
        .catch(() => {
          if (!contents.isDestroyed() && !contents.getURL()) load();
        });
    } catch (err) {
      console.warn("[Tabs] Couldn't restore a tab's history:", err.message);
      load();
    }
  }

  function watchForSignIn(tab, history, target) {
    const contents = tab.contents;
    let detoured = false; // went through sign-in
    let onTarget = false;
    let goBack = false; // landed elsewhere after sign-in
    let returns = 0;
    let settle = null;

    const giveUp = setTimer(stop, GIVE_UP_MS);
    if (giveUp && giveUp.unref) giveUp.unref();

    // Any page on the way: a redirect hop or the start of a navigation.
    function hop(url) {
      if (isSignInUrl(url) || (parseWebUrl(url) && new URL(url).origin !== new URL(target).origin)) {
        detoured = true;
        onTarget = false;
        goBack = false;
        clearTimer(settle);
      }
    }
    const onHop = (details) => {
      if (details.isMainFrame && !details.isSameDocument) hop(details.url);
    };

    function committed(url) {
      if (!parseWebUrl(url)) return;
      if (isSignInUrl(url) || new URL(url).origin !== new URL(target).origin) return hop(url);
      if (samePage(url, target)) {
        onTarget = true;
        if (detoured || returns > 0) {
          dropSignInEntries();
          stop();
        }
      } else if (detoured) {
        if (returns < MAX_RETURNS) goBack = true;
        else stop();
      } else if (returns > 0 || onTarget) {
        // Sent back once and the site put it elsewhere, or the user (or the
        // page) moved on.
        stop();
      }
    }
    const onNavigate = (event, url) => committed(url);
    const onInPage = (event, url, isMainFrame) => {
      if (isMainFrame) committed(url);
    };

    function onStop() {
      if (goBack) {
        goBack = false;
        detoured = false;
        returns += 1;
        contents.loadURL(target).catch(() => {});
      } else if (onTarget) {
        clearTimer(settle);
        settle = setTimer(stop, SETTLE_MS);
        if (settle && settle.unref) settle.unref();
      }
    }

    // Back should go to the page before the target, not to the sign-in pages
    // and the home page gone through on the way here.
    function dropSignInEntries() {
      const nav = contents.navigationHistory;
      const entries = nav.getAllEntries();
      const before = history.entries.slice(0, history.index);
      if (!before.every((e, i) => entries[i] && entries[i].url === e.url)) return;
      for (let i = nav.getActiveIndex() - 1; i >= before.length; i--) nav.removeEntryAtIndex(i);
    }

    contents.on("did-start-navigation", onHop);
    contents.on("did-redirect-navigation", onHop);
    contents.on("did-navigate", onNavigate);
    contents.on("did-navigate-in-page", onInPage);
    contents.on("did-stop-loading", onStop);

    function stop() {
      clearTimer(giveUp);
      clearTimer(settle);
      tab.returning = null;
      contents.removeListener("did-start-navigation", onHop);
      contents.removeListener("did-redirect-navigation", onHop);
      contents.removeListener("did-navigate", onNavigate);
      contents.removeListener("did-navigate-in-page", onInPage);
      contents.removeListener("did-stop-loading", onStop);
    }

    // While the tab hasn't reached its page, the saved history is the one to keep.
    return { stop, pending: () => (onTarget && !detoured ? null : history) };
  }

  // open-tabs.json's entry for a tab the window wants saved: { url, pinned,
  // profile?, contentsId? } in, contentsId replaced by the tab's history.
  function describe(entry) {
    if (!entry || typeof entry !== "object") return entry;
    const { contentsId, ...out } = entry;
    delete out.history;
    let history = null;
    const tab = tabs.get(contentsId);
    if (tab) {
      history = (tab.returning && tab.returning.pending()) ||
        (tab.contents.isDestroyed() ? tab.last : read(tab.contents) || tab.last);
    } else {
      const notYet = waiting.concat([...claimed.values()]).find((t) => t.url === out.url);
      if (notYet) history = notYet.history;
    }
    if (!history) return out;
    out.url = history.entries[history.index].url;
    if (history.entries.length > 1) out.history = history;
    return out;
  }

  return { queue, claim, attach, describe };
}

module.exports = { createTabHistory, cleanHistory, isSignInUrl };
