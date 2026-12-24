"use strict";

// Password Vault plugin, main process. The vault key and the decrypted entries
// live only here (vault-session.js); the side panel tab gets what it shows and
// nothing more. Copying goes through here too, so a copied password never
// passes through the page.
//
// Locking:
//   - every app start: locked (nothing is kept between runs)
//   - re-prompt timer, Windows lock or sleep: re-prompt (Windows Hello, a
//     security key or the master password), or locked when neither is set up
//   - Lock now, Ctrl+Shift+L, closing the app: locked
//
// Import (vault-import.js) reads a CSV export from another password manager.
// The file is read and parsed here; the tab only sees a count and names until
// you press Import, then the entries go straight into the vault.
//
// Auto-fill (vault-fill.js) only happens when asked: a Fill button in the tab
// or Ctrl+Shift+F. The password goes from here straight into the page, or
// into a frame in it whose own site matches the entry.

const path = require("path");
const { VaultSession, VaultError } = require("./vault-session");
const { generate, createClipboardGuard } = require("./vault-tools");
const Fill = require("./vault-fill");
const Import = require("./vault-import");

const TICK_MS = 15000;
// The isolated world the fill script runs in (not the page's own world, 0,
// nor Electron's preload world, 999).
const FILL_WORLD = 4242;

// Errors the tab knows how to explain. Anything else is logged and shown as "failed".
const KNOWN_ERRORS = new Set([
  "locked", "no-vault", "exists", "wrong-password", "wait", "password-too-short", "password-too-long",
  "password-required", "bad-entry", "too-many", "not-found", "bad-field", "bad-file", "bad-version",
  "decrypt-failed", "hello-unavailable", "hello-cancelled", "hello-not-set-up", "hello-locked-out",
  "hello-busy", "hello-failed", "hello-mismatch",
  "passkey-unavailable", "passkey-cancelled", "passkey-not-found", "passkey-not-supported",
  "passkey-already-registered", "passkey-busy", "passkey-failed", "passkey-mismatch", "passkey-none",
  "too-many-passkeys",
  "fill-no-tab", "fill-wrong-site", "fill-not-https", "fill-no-fields",
  "import-bad-file", "import-too-big", "import-expired",
]);

function errorResult(err, log) {
  const code = err && KNOWN_ERRORS.has(err.code) ? err.code : "failed";
  if (code === "failed" || code === "hello-failed" || code === "passkey-failed") log("Password Vault:", err && err.message ? err.message : err);
  const res = { ok: false, error: code };
  if (err && err.retryInMs) res.retryInMs = err.retryInMs;
  return res;
}

function safeUrl(u) {
  try {
    const url = new URL(String(u));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

module.exports = {
  init(api) {
    const electron = require("electron");
    const { app, clipboard, powerMonitor, dialog, BrowserWindow, webContents, Notification } = electron;
    // Windows Hello comes from the app (api.windowsHello, app 0.8.5+), which
    // keeps a Windows Hello key just for this plugin. Older apps: no Hello.
    const hello = api.windowsHello && process.platform === "win32" ? api.windowsHello : null;
    // Security-key passkeys come from the app too (api.windowsPasskey, the app
    // release after 0.8.13): a secret from a FIDO2 key such as a YubiKey, after
    // its PIN. Older apps: no security keys.
    const passkey = api.windowsPasskey && process.platform === "win32" ? api.windowsPasskey : null;
    const session = new VaultSession({
      filePath: path.join(api.getDataPath(), "vault.json"),
      hello,
      passkey,
    });
    // Copies go through the app's private clipboard (app 0.8.9+), which keeps
    // them out of Windows clipboard history (Win+V) and cloud clipboard sync.
    // Clearing writes an empty string, which needs no privacy.
    const clip = createClipboardGuard({
      readText: () => clipboard.readText(),
      clear: () => clipboard.clear(),
      writeText: (t) => {
        if (t && api.clipboard && typeof api.clipboard.writePrivate === "function") api.clipboard.writePrivate(t);
        else return clipboard.writeText(t);
      },
    });
    const initDone = session.init().catch((e) => api.log("Password Vault: couldn't check for a vault:", e.message));
    let helloSupported = false;
    if (hello) hello.isSupported().then((v) => { helloSupported = v; }).catch(() => {});
    // Whether this Windows can ask a security key for its secret (can't change while running).
    let passkeySupported = false;
    const passkeyChecked = passkey
      ? passkey.isSupported().then((v) => { passkeySupported = v; }).catch(() => {})
      : Promise.resolve();
    // Requests wait for both, so the first screen already knows about security keys.
    const ready = Promise.all([initDone, passkeyChecked]);

    function status() {
      const s = session.status();
      s.ok = true;
      s.helloSupported = helloSupported;
      s.passkeySupported = passkeySupported;
      // Without Windows support the unlock screen shouldn't offer a key that can't answer.
      if (!passkeySupported) s.passkeyReady = false;
      return s;
    }

    // Wraps a handler: waits for init, turns errors into { ok: false, error }.
    function handle(action, fn) {
      api.handle(action, async (data) => {
        await ready;
        try {
          const res = await fn(data && typeof data === "object" ? data : {});
          return Object.assign({ ok: true }, res || {});
        } catch (err) {
          return errorResult(err, api.log);
        }
      });
    }

    function onLockedOrReprompt() {
      // Nothing to copy any more: don't leave a password on the clipboard.
      clip.clearNow().catch(() => {});
      // Nor a parsed CSV waiting to be imported.
      pendingImport = null;
    }

    // A CSV that has been read and shown to the tab, waiting for Import.
    let pendingImport = null; // { token, filePath, parsed, at }
    const IMPORT_TTL_MS = 10 * 60 * 1000;

    handle("status", async () => status());
    handle("create", async (d) => { await session.create(d.password); return status(); });
    handle("unlock", async (d) => { await session.unlock(d.password); return status(); });
    handle("unlock-hello", async () => { await session.unlockWithHello(); return status(); });
    handle("unlock-passkey", async () => { await session.unlockWithPasskey(); return status(); });
    handle("lock", async () => { session.lock(); onLockedOrReprompt(); return status(); });
    // "Re-prompt immediately": the tab calls this when it's hidden or the window is minimised.
    handle("reprompt-now", async () => {
      if (session.state === "unlocked" && session.status().settings.repromptMinutes === 0) {
        session.reprompt();
        onLockedOrReprompt();
      }
      return status();
    });

    handle("list", async () => ({ entries: session.listEntries() }));
    handle("get", async (d) => ({ entry: session.getEntry(d.id) }));
    handle("save", async (d) => session.saveEntry(d.entry));
    handle("delete", async (d) => session.deleteEntry(d.id));
    handle("copy", async (d) => {
      const field = d.field === "username" ? "username" : "password";
      const value = session.getField(d.id, field);
      if (!value) return { copied: false };
      const secs = field === "password" ? session.status().settings.clipboardSeconds : 0;
      clip.copy(value, secs);
      return { copied: true, clearsIn: secs };
    });
    handle("copy-generated", async (d) => {
      session.status(); // tick
      if (typeof d.text !== "string" || !d.text || d.text.length > 1000) return { copied: false };
      const secs = session.state === "unlocked" ? session.status().settings.clipboardSeconds : 30;
      clip.copy(d.text, secs);
      return { copied: true, clearsIn: secs };
    });
    handle("open-url", async (d) => {
      const url = safeUrl(session.getField(d.id, "url"));
      if (!url) return { opened: false };
      return { opened: true, url };
    });
    handle("generate", async (d) => ({ password: generate(d.options) }));

    // ---------- Auto-fill ----------

    // The page in the active browser tab, as the tab last told us.
    let activeTabId = null;
    // The active tab's sign-in profile id ("" for Default; app 0.8.13+), so
    // logins for that profile are filled first.
    let activeTabProfile = "";
    const profileOf = (d) => (d && typeof d.profile === "string" && /^[a-z0-9]{8}$/.test(d.profile) ? d.profile : "");
    api.onMessage("active-tab", (d) => {
      const id = d && Number(d.webContentsId);
      activeTabId = Number.isInteger(id) && id > 0 ? id : null;
      activeTabProfile = profileOf(d);
    });
    const lastUsed = new Map(); // entry id → when it was last filled (this run only)
    let lastShortcut = null;    // { tabId, url, ids, index, at } for cycling with Ctrl+Shift+F

    // A browser tab's page. Only <webview> tabs, never MSP++'s own windows.
    function tabContents(id) {
      const wc = Number.isInteger(id) && id > 0 ? webContents.fromId(id) : null;
      if (!wc || wc.isDestroyed() || wc.getType() !== "webview") throw new VaultError("fill-no-tab");
      return wc;
    }

    // Entries for any of these addresses (the tab's page and the frames in it).
    function matchesFor(urls) {
      return session.listEntries().filter((e) => urls.some((u) => Fill.siteMatches(e.url, u, e.match)));
    }
    function urlsIn(wc) {
      const urls = Fill.fillTargets(wc).map((t) => t.url);
      return urls.length ? urls : [wc.getURL()];
    }

    // Runs the fill script in one target: the main frame in our isolated
    // world; a frame in its page world, since Electron can only run script in
    // a frame's page world. That's the frame's own site, the one the login is
    // for, so it learns nothing it isn't about to be given.
    async function runIn(wc, target, code) {
      try {
        if (target.main) return await wc.executeJavaScriptInIsolatedWorld(FILL_WORLD, [{ code }], true);
        return await target.frame.executeJavaScript(code, true);
      } catch {
        return null; // the frame navigated or went away
      }
    }

    async function fillInto(wc, id) {
      const entry = session.getEntry(id);
      const pageUrl = wc.getURL();
      const page = Fill.parseSite(pageUrl);
      if (page && page.protocol !== "https:") throw new VaultError("fill-not-https");
      // Only frames whose own address matches the entry: never the page around them.
      const targets = Fill.fillTargets(wc).filter((t) => Fill.siteMatches(entry.url, t.url, entry.match));
      if (!targets.length) throw new VaultError("fill-wrong-site");
      let target = targets[0];
      if (targets.length > 1) {
        // Ask each one what it would fill, with placeholders instead of the
        // login, and use the best (the main frame wins a tie).
        let best = -1;
        for (const t of targets) {
          const res = await runIn(wc, t, Fill.buildFillScript(t.origin, entry.username ? "u" : "", entry.password ? "p" : "", true));
          const rank = Fill.fillRank(res);
          if (rank > best) { best = rank; target = t; }
        }
      }
      const code = Fill.buildFillScript(target.origin, entry.username, entry.password);
      const res = await runIn(wc, target, code);
      if (!res || res.reason === "moved") throw new VaultError("fill-wrong-site");
      if (res.filled === "none") throw new VaultError("fill-no-fields");
      lastUsed.set(entry.id, Date.now());
      return { filled: res.filled, name: entry.name, frame: target.main ? undefined : Fill.parseSite(target.url).host };
    }

    // Logins saved for a page, for the tab's "This page" list. Given the tab,
    // frames in it count too; those entries say which frame's site they fit.
    handle("matching", async (d) => {
      const pageUrl = typeof d.url === "string" ? d.url : "";
      let urls = [pageUrl];
      if (d.webContentsId !== undefined && d.webContentsId !== null) {
        try {
          const wc = tabContents(Number(d.webContentsId));
          if (wc.getURL() === pageUrl) urls = urlsIn(wc);
        } catch {
          // Not a tab (yet): just the address.
        }
      }
      const list = Fill.orderMatches(matchesFor(urls), lastUsed, profileOf(d));
      return {
        matches: list.map((e) => {
          const m = { id: e.id, name: e.name, username: e.username };
          if (e.profile) m.profile = e.profile;
          if (!Fill.siteMatches(e.url, pageUrl, e.match)) {
            const inFrame = urls.find((u) => Fill.siteMatches(e.url, u, e.match));
            const site = inFrame && Fill.parseSite(inFrame);
            if (site) m.frame = site.host;
          }
          return m;
        }),
      };
    });
    handle("fill", async (d) => {
      const tabId = d.webContentsId === undefined ? activeTabId : Number(d.webContentsId);
      return fillInto(tabContents(tabId), d.id);
    });

    const SHORTCUT_MESSAGES = {
      "locked": "The vault is locked. Unlock it in the 🔑 Vault tab, then press Ctrl+Shift+F again.",
      "no-vault": "There's no vault yet. Set one up in the 🔑 Vault tab.",
      "fill-no-tab": "Open the sign-in page in a tab first.",
      "fill-not-https": "Auto-fill only works on https:// pages.",
      "fill-wrong-site": "The page changed before it could be filled. Try again.",
      "fill-no-fields": "Couldn't find a sign-in box on this page.",
    };

    // Ctrl+Shift+F: fills the active tab with its best match; again within
    // 10 seconds on the same page fills the next match.
    async function fillActiveTab() {
      await ready;
      try {
        const wc = tabContents(activeTabId);
        const pageUrl = wc.getURL();
        const page = Fill.parseSite(pageUrl);
        if (page && page.protocol !== "https:") throw new VaultError("fill-not-https");
        const matches = matchesFor(urlsIn(wc));
        if (!matches.length) {
          tell("No saved login for " + (page ? page.host : "this page") + ". Add one in the 🔑 Vault tab with this site as its website.");
          return;
        }
        const now = Date.now();
        let pick;
        const ids = matches.map((e) => e.id).sort().join(",");
        if (lastShortcut && lastShortcut.tabId === activeTabId && lastShortcut.url === pageUrl &&
            lastShortcut.ids === ids && now - lastShortcut.at < Fill.CYCLE_MS) {
          lastShortcut.index = (lastShortcut.index + 1) % lastShortcut.order.length;
          pick = lastShortcut.order[lastShortcut.index];
          lastShortcut.at = now;
        } else {
          const order = Fill.orderMatches(matches, lastUsed, activeTabProfile).map((e) => e.id);
          lastShortcut = { tabId: activeTabId, url: pageUrl, ids, order, index: 0, at: now };
          pick = order[0];
        }
        const res = await fillInto(wc, pick);
        if (matches.length > 1) tell("Filled " + res.name + ". Press Ctrl+Shift+F again for the next login for this site.");
      } catch (err) {
        const code = err && err.code;
        if (SHORTCUT_MESSAGES[code]) tell(SHORTCUT_MESSAGES[code]);
        else errorResult(err, api.log);
      }
    }

    handle("save-settings", async (d) => { await session.saveSettings(d.settings, d.password); return status(); });
    handle("enable-hello", async (d) => {
      if (!helloSupported) throw new VaultError("hello-unavailable");
      await session.enableHello(d.password);
      return status();
    });
    handle("disable-hello", async () => {
      await session.disableHello();
      if (hello) hello.remove();
      return status();
    });
    handle("add-passkey", async (d) => {
      if (!passkeySupported) throw new VaultError("passkey-unavailable");
      await session.addPasskey(d.password, d.name);
      return status();
    });
    // Removing a key changes the vault key, which also turns off Windows Hello
    // and drops the other keys: see VaultSession.removePasskey.
    handle("remove-passkey", async (d) => {
      const res = await session.removePasskey(d.id, d.password);
      if (res && res.helloTurnedOff && hello) hello.remove();
      return Object.assign(status(), {
        helloTurnedOff: !!(res && res.helloTurnedOff),
        passkeysRemoved: (res && res.passkeysRemoved) || 0,
      });
    });
    handle("change-password", async (d) => {
      const res = await session.changePassword(d.current, d.next);
      // Windows Hello wrapped the old vault key, so it was turned off: drop its key too.
      if (res && res.helloTurnedOff && hello) hello.remove();
      return Object.assign(status(), {
        helloTurnedOff: !!(res && res.helloTurnedOff),
        passkeysRemoved: (res && res.passkeysRemoved) || 0,
      });
    });
    handle("backup", async () => {
      session.listEntries(); // throws when locked, before any dialog
      const win = BrowserWindow.getFocusedWindow();
      const stamp = new Date().toISOString().slice(0, 10);
      const res = await dialog.showSaveDialog(win, {
        title: "Save an encrypted copy of the vault",
        defaultPath: path.join(app.getPath("documents"), "msp-pp-vault-" + stamp + ".json"),
        filters: [{ name: "Vault file", extensions: ["json"] }],
      });
      if (res.canceled || !res.filePath) return { saved: false };
      await session.backupTo(res.filePath);
      return { saved: true, path: res.filePath };
    });
    // ---------- Export / Import Settings ----------

    // The vault as an optional part of the settings export (app 0.8.13+). The
    // file goes in as it is on disk, encrypted; nothing is decrypted into it.
    function tell(body) {
      try {
        if (Notification && Notification.isSupported()) new Notification({ title: "Password Vault", body, silent: true }).show();
      } catch {
        api.log("Password Vault:", body);
      }
    }

    if (typeof api.registerTransferData === "function") {
      api.registerTransferData({
        label: "Password vault",
        exportData: async () => {
          await ready;
          try {
            return { version: 1, vault: await session.exportText() };
          } catch (err) {
            // The settings window can only say it was left out, so say why here.
            if (err.code === "locked") {
              const why = session.state === "none"
                ? "There's no vault on this PC, so none was put in the export."
                : "The vault wasn't included in the export because it's locked. Unlock it in the 🔑 Vault tab and export again.";
              tell(why);
              throw new Error(why, { cause: err });
            }
            throw err;
          }
        },
        importData: async (data) => {
          await ready;
          if (!data || data.version !== 1 || typeof data.vault !== "string") {
            throw new Error("the vault in the file isn't readable. It may be from a newer Password Vault.");
          }
          let result;
          try {
            result = await session.restoreText(data.vault);
          } catch (err) {
            if (err && (err.code === "bad-file" || err.code === "bad-version")) {
              throw new Error("the vault in the file is damaged or from a newer Password Vault.", { cause: err });
            }
            throw err;
          }
          if (result === "restored") return "Password vault: restored. Unlock it in the 🔑 Vault tab with the master password it had when exported.";
          if (result === "same") return "Password vault: this PC already has it.";
          if (result === "backup") return "Password vault: not restored, because this PC still has a backup of an earlier vault (vault.json.bak in the plugin's data folder). Move that file somewhere else, then import again.";
          return "Password vault: not restored, because this PC already has a different vault. To use the one in the file, delete this PC's vault in the Vault tab's ⚙, then import again.";
        },
      });
    }

    // ---------- Import from CSV ----------

    handle("import-pick", async () => {
      session.listEntries(); // throws when locked, before any dialog
      pendingImport = null;
      const win = BrowserWindow.getFocusedWindow();
      const res = await dialog.showOpenDialog(win, {
        title: "Import logins from a CSV file",
        defaultPath: app.getPath("downloads"),
        filters: [{ name: "CSV file", extensions: ["csv"] }, { name: "All files", extensions: ["*"] }],
        properties: ["openFile"],
      });
      if (res.canceled || !res.filePaths || !res.filePaths[0]) return { picked: false };
      const filePath = res.filePaths[0];
      const fs = require("fs");
      const stat = await fs.promises.stat(filePath);
      if (stat.size > Import.MAX_FILE_BYTES) throw new VaultError("import-too-big");
      let parsed;
      try {
        parsed = Import.parseExport(await fs.promises.readFile(filePath, "utf8"));
      } catch (err) {
        if (err && (err.code === "import-bad-file" || err.code === "import-too-big")) throw new VaultError(err.code);
        throw err;
      }
      if (!parsed.entries.length) throw new VaultError("import-bad-file");
      session.listEntries(); // locked while the dialog was open?
      const token = require("crypto").randomBytes(12).toString("hex");
      pendingImport = { token, filePath, parsed, at: Date.now() };
      const folders = new Set(parsed.entries.map((e) => e.folder).filter(Boolean));
      return {
        picked: true,
        token,
        file: path.basename(filePath),
        format: parsed.label,
        count: parsed.entries.length,
        folders: folders.size,
        skipped: parsed.skipped,
        // Names and usernames only, so you can check it's the right file.
        sample: parsed.entries.slice(0, 5).map((e) => ({ name: e.name, username: e.username })),
      };
    });
    handle("import-confirm", async (d) => {
      const p = pendingImport;
      if (!p || p.token !== d.token || Date.now() - p.at > IMPORT_TTL_MS) {
        pendingImport = null;
        throw new VaultError("import-expired");
      }
      pendingImport = null;
      const res = await session.importEntries(p.parsed.entries, Import.sameLoginKey);
      let fileDeleted = false;
      if (d.deleteFile === true) {
        try {
          await require("fs").promises.unlink(p.filePath);
          fileDeleted = true;
        } catch (err) {
          api.log("Password Vault: couldn't delete the imported CSV:", err.message);
        }
      }
      return Object.assign(res, { fileDeleted });
    });
    handle("import-cancel", async () => { pendingImport = null; return {}; });

    handle("delete-vault", async (d) => {
      await session.deleteVault(d.password);
      onLockedOrReprompt();
      if (hello) hello.remove();
      return status();
    });

    // The re-prompt timer. Also checked on every request, so a PC that slept
    // through a tick still asks again on the next click.
    const timer = setInterval(() => {
      const before = session.state;
      session.tick();
      if (before === "unlocked" && session.state !== "unlocked") onLockedOrReprompt();
    }, TICK_MS);
    if (timer.unref) timer.unref();

    function onSystemLock() {
      if (session.state !== "unlocked") return;
      if (!session.status().settings.lockOnSleep) return;
      session.reprompt();
      onLockedOrReprompt();
    }
    try {
      powerMonitor.on("lock-screen", onSystemLock);
      powerMonitor.on("suspend", onSystemLock);
    } catch (e) {
      api.log("Password Vault: can't watch for Windows lock/sleep:", e.message);
    }

    api.addMenuItem({
      label: "Fill Login from Password Vault",
      accelerator: "CmdOrCtrl+Shift+F",
      click: () => { fillActiveTab(); },
    });
    api.addMenuItem({
      label: "Lock Password Vault",
      accelerator: "CmdOrCtrl+Shift+L",
      click: () => { session.lock(); onLockedOrReprompt(); },
    });

    app.on("before-quit", () => {
      session.lock();
      clip.discard();
    });
  },
};
