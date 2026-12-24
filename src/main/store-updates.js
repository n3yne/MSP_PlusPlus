"use strict";

// Asks the Microsoft Store whether it has a newer version of MSP++, through the
// native addon in native/windows-store. Only the Store package gets an answer
// (see updater.js, mode "store"), and the answer is just yes or no: Windows
// doesn't give the new version's number.

const DEFAULT_TIMEOUT_MS = 60 * 1000;

// loader (for tests): () => ({ available, native, loadError })
// getWindowHandle: () => Buffer | null, the main window's native handle; the
// Store needs an owner window.
function createStoreUpdates(options) {
  const o = options || {};
  const platform = o.platform || process.platform;
  const load = o.loader || (() => require("../../native/windows-store"));
  const getWindowHandle = o.getWindowHandle || (() => null);
  const timeoutMs = o.timeoutMs || DEFAULT_TIMEOUT_MS;
  let mod = null;

  function getNative() {
    if (platform !== "win32") return null;
    if (!mod) {
      try {
        mod = load();
      } catch (e) {
        mod = { available: false, loadError: e };
      }
      if (!mod.available && mod.loadError) console.warn("[StoreUpdates] Not available:", mod.loadError.message || mod.loadError);
    }
    return mod.available ? mod.native : null;
  }

  function isSupported() {
    return !!getNative();
  }

  // Rejects when the Store can't be asked, or doesn't answer in time, so a
  // stuck Store service can't block later checks.
  async function hasUpdate() {
    const native = getNative();
    if (!native) throw new Error("The Microsoft Store update check isn't available.");
    const hwnd = getWindowHandle();
    let timer = null;
    try {
      const answer = await Promise.race([
        hwnd ? native.hasUpdate(hwnd) : native.hasUpdate(),
        new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(new Error("The Microsoft Store didn't answer.")), timeoutMs);
        }),
      ]);
      return answer === true;
    } finally {
      clearTimeout(timer);
    }
  }

  return Object.freeze({ isSupported, hasUpdate });
}

module.exports = { createStoreUpdates, DEFAULT_TIMEOUT_MS };
