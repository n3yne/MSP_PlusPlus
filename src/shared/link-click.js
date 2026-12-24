// How a link click on a page decides between a background and a foreground tab.
// Shared by the main process (tests) and the renderer (loaded as a plain script).
(function (root) {
  "use strict";

  // Electron reports Ctrl+click and middle-click alike as a "background-tab" popup
  // and says nothing about the button. So the main process remembers the last mouse
  // button press on the page and asks here whether it was a Ctrl+middle-click.
  // Its mouse events don't say whether Ctrl was held either (no "modifiers", as of
  // Electron 45), so Ctrl is followed from key events.
  const CLICK_WINDOW_MS = 1500;

  // lastMouse: { button, control, time } from the page's last mouse press or release.
  function isCtrlMiddleClick(lastMouse, now) {
    if (!lastMouse || lastMouse.button !== "middle" || lastMouse.control !== true) return false;
    return typeof now === "number" && now - lastMouse.time >= 0 && now - lastMouse.time <= CLICK_WINDOW_MS;
  }

  // Whether the page had a mouse press or release just now, so a popup came from
  // a click and not from a script running on its own.
  function isRecentClick(lastMouse, now) {
    if (!lastMouse || typeof lastMouse.time !== "number") return false;
    return typeof now === "number" && now - lastMouse.time >= 0 && now - lastMouse.time <= CLICK_WINDOW_MS;
  }

  // Follows whether Ctrl is held, from the before-input-event key events of every
  // window and page (whichever has keyboard focus gets them). reset() when the app
  // loses focus, because the release then goes elsewhere.
  function createCtrlTracker() {
    let down = false;
    return {
      key(input) {
        if (!input || (input.type !== "keyDown" && input.type !== "keyUp")) return;
        // On the release of Ctrl itself, input.control can still be true.
        down = input.key === "Control" ? input.type === "keyDown" : input.control === true;
      },
      reset() { down = false; },
      isDown: () => down,
    };
  }

  // Whether a new tab from a link stays behind the current tab.
  // background: the link was middle-clicked or Ctrl+clicked.
  // invert: it was Ctrl+middle-clicked, which does the opposite of the setting.
  // setting: Settings > Tabs & Windows > "Middle-Click Opens Links in Background".
  function opensInBackground(background, invert, setting) {
    if (background !== true) return false;
    return (setting === true) !== (invert === true);
  }

  // The sign-in profile for a link from another app: that of the most recently
  // used open tab on the same host, skipping Temporary ("default" otherwise).
  // tabs: [{ url, profile, lastUsed }]; host: "name" or "name:port".
  function profileForHost(tabs, host, temporaryId) {
    let best = null;
    for (const tab of tabs || []) {
      if (tab.profile === temporaryId) continue;
      let tabHost;
      try {
        const u = new URL(tab.url);
        tabHost = u.hostname.toLowerCase().replace(/\.+$/, "") + (u.port ? ":" + u.port : "");
      } catch { continue; }
      if (tabHost === host && (!best || tab.lastUsed > best.lastUsed)) best = tab;
    }
    return best ? best.profile : "default";
  }

  const api = { CLICK_WINDOW_MS, isCtrlMiddleClick, isRecentClick, createCtrlTracker, opensInBackground, profileForHost };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LinkClick = api;
})(typeof window !== "undefined" ? window : globalThis);
