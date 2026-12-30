# Plugin Development Guide

[Docs home](README.md) › Plugin Development Guide

MSP++ supports an external plugin system that lets you add new features without modifying the core application source. Plugins are self-contained folders: installed from the plugin directory, imported from a file or folder, or kept in `plugins/` in a development checkout. No build step required.

---

## Table of Contents

1. [How plugins work](#how-plugins-work)
2. [Plugin structure](#plugin-structure)
3. [The manifest](#the-manifest)
4. [Main-process component (`main.js`)](#main-process-component-mainjs)
5. [Renderer component (`renderer.js`)](#renderer-component-rendererjs)
6. [Settings window component (`settings.js`)](#settings-window-component-settingsjs)
7. [Events reference](#events-reference)
8. [Complete API reference](#complete-api-reference)
9. [Installing plugins](#installing-plugins)
10. [Walkthrough: building a simple plugin](#walkthrough-building-a-simple-plugin)
11. [Troubleshooting](#troubleshooting)

---

## How plugins work

The plugin system has three tiers:

| Tier | File | What it can do |
|---|---|---|
| **Main process** | `main.js` | Register backend IPC handlers, react to app events, read/write files, add menu items |
| **Renderer** | `renderer.js` | Add side panel tabs and toolbar buttons, show notifications, manipulate the main window UI, open tabs |
| **Settings window** | `settings.js` | Add nav items and panels to the Settings window via `window.pluginSettingsAPI` |

A plugin can include any combination of these three components.

On startup the app loads every plugin folder from two places: `plugins/` next to the app (bundled plugins; empty in release builds, every plugin in this repo in a development checkout) and `installed-plugins/` in the [data folder](data-files.md#installed-plugins-datainstalled-plugins). It loads each `main.js` inside the main Electron process, and injects each `renderer.js` as a `<script>` tag into the main window after settings have loaded. Renderer scripts run one after another in folder order (bundled plugins first, then installed ones, each alphabetically), so don't rely on a plugin that sorts after yours having run yet: use events or `notes.onReady()` instead. `settings.js` files are injected into the Settings window after `window.pluginSettingsAPI` has been constructed.

Notes themselves are a plugin too: the **Note Backup** plugin (`plugins/note-backup`) owns the Notes tab, its files on disk and live sync with the page's note editor, and backs `pluginAPI.notes` for everyone else. It is a good reference for a larger plugin.

Support for a ticketing site is a plugin as well. The core app knows nothing about Freshservice: the **Freshservice** plugin (`plugins/freshservice`) declares its hosts in a manifest `"site"` block and registers a **site adapter** with `pluginAPI.sites` (ticket detection, note editor sync scripts, record reading, knowledge base). Note Backup and AI Features work through whichever adapter claims the page in a tab. To add another site, see **[Site Plugins](sites.md)**.

---

## Plugin structure

```
my-plugin/
  manifest.json     ← required
  main.js           ← optional, runs in the main process
  renderer.js       ← optional, runs in the main renderer window
  settings.js       ← optional, runs in the settings window
  data/             ← any supporting files your plugin needs
```

All three script files are optional — a plugin can include any combination.

---

## The manifest

Every plugin must have a `manifest.json` at its root:

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "description": "One-line description of what this plugin does.",
  "category": "Tickets",
  "author": "Your Name",
  "main": "main.js",
  "renderer": "renderer.js",
  "minAppVersion": "0.2.2"
}
```

### Fields

| Field | Required | Description |
|---|---|---|
| `id` | Yes | Unique identifier. Must match `/^[a-z0-9][a-z0-9_-]{0,62}$/`. Used as an IPC namespace and data directory name. |
| `name` | No | Human-readable display name. |
| `version` | No | Plugin version: `major.minor.patch`, or `major.minor.patch.fix` for a plugin-only fix (app 0.8.7+). See [Plugin version numbers](#plugin-version-numbers). |
| `description` | No | One-line summary. |
| `stage` | No | *App 0.8.10+.* Release stage: `pre-alpha`, `alpha`, `beta`, `rc` or `stable` (the default when left out), or `deprecated` for a plugin's last version. Shown as a badge; users choose the lowest stage they take updates at. See [Plugin release stages](plugin-release-stages.md). |
| `replacedBy` | No | Only with `"stage": "deprecated"` (a plugin's last version, out of support): the id of the plugin that replaces it. App 0.8.13+ offers a one-click switch to it. See [Deprecated plugins](plugin-release-stages.md#deprecated-plugins). |
| `category` | No | The group the plugin is listed under in Settings → Plugins and in the Settings nav. The built-in categories, in display order, are `Sites`, `Tickets`, `Notes & Replies`, `Time & Reminders`, `AI`, `Tabs & Toolbars` and `Security` (matched case-insensitively). Any other name (up to 40 characters) becomes its own group after those. Without one, a site plugin goes under `Sites` and anything else under `Other`. See `src/shared/plugin-categories.js`. |
| `author` | No | Plugin author name. |
| `main` | No | Relative path to the main-process entry file. |
| `renderer` | No | Relative path to the main-window renderer entry file. |
| `settings` | No | Relative path to the settings-window entry file. |
| `minAppVersion` | No | Minimum app version required. Plugins below this threshold are skipped with a warning. |
| `site` | No | Makes this a site plugin: `{ name, shortName?, hosts, defaultUrl?, chromeUserAgent?, color? }`. See [Site Plugins](sites.md). |
| `distribution` | No | `"bundled"` (the default) or `"directory"`. See [Publishing a plugin to the directory](#publishing-a-plugin-to-the-directory). |
| `requires` | No | Ids of other plugins this one needs, such as `["ai-features"]`. Installing it from the directory installs those too. |
| `minPluginVersions` | No | Oldest versions of other plugins this one works with, such as `{ "freshservice": "0.9.2.2" }`. It doesn't install them. See [Minimum versions of other plugins](#minimum-versions-of-other-plugins). |
| `changelog` | Directory plugins, for each new version | One to three plain sentences on what this version changed, at most 500 characters. See [Change notes](#change-notes). |
| `credentials` | No | Setting names that hold secrets, e.g. `["myApiKey"]` (`/^[a-z][A-Za-z0-9]{0,40}$/`). Your settings transformer should encrypt `myApiKey` with `api.encryptCredential` into `myApiKeyEncrypted` and delete the plain value. The app then keeps the encrypted value out of renderer processes (they see a `myApiKeySet` boolean instead), preserves it across saves that don't include a new key, refuses to save a new key it can't encrypt, and deletes it when settings are saved with `myApiKeyRemove: true`. A plain-text key is never written to `settings.json` (a key that couldn't be encrypted stays in memory only until the next settings save or restart). |
| `credentialBindings` | No | App 0.9.0+. Other settings tied to a credential, by exact name: `{ "myApiKey": ["myApiKeyHost"] }` (up to 5 per credential, `/^[a-z][A-Za-z0-9]{0,60}$/`, each starting with the credential's name, never another credential's own setting). When the plugin is removed with "Also delete its saved data", MSP++ deletes the credential's four settings (`myApiKey`, `…Encrypted`, `…Set`, `…Remove`) and these, and nothing else. Older apps ignore the field. |
| `notificationSounds` | No | *App 0.9.3+.* The kinds of notification the plugin sounds, as `[{ "id", "label", "default", "offSetting"? }]` (up to 10; `id` is `/^[a-z0-9-]{1,40}$/`). Each gets a menu in Settings → Notifications. `default` is `chime`, `bell`, `two-tone`, `alert`, `knock`, `ping`, `soft` or `rise`. `offSetting` names a boolean setting of the plugin's own: while it is `false` and the person hasn't picked a sound, there is none. Older apps ignore the field. |
| `sensitiveSettings` | No | *App 0.8.3+.* Settings that a settings import must point out before changing, as `{ "settingName": "Label" }` (up to 10), for example one that sends page loads to another host. When an imported file would set one to a new value, the import prompt lists it with its new value and offers **Import Without These**. |

> **ID rules:** Use only lowercase letters, digits, hyphens, and underscores. Path-traversal characters (`../`, `/`, `\`) cause the plugin to be rejected at load time.

---

## Main-process component (`main.js`)

The main-process file must export a function (or an object with an `init` method) that receives the plugin API object:

```js
"use strict";

// Export a function — called once when the app starts
module.exports = function (api) {
  api.log("Plugin loaded");

  // Register an IPC handler callable from the renderer
  api.handle("do-something", async function (data) {
    // data is whatever the renderer passed to window.pluginAPI.invoke()
    return { result: "ok", received: data };
  });

  // React to app events
  api.on("note:saved", function (data) {
    api.log("Note saved for ticket:", data.ticketId);
  });
};
```

Alternatively, export an object with an `init` method:

```js
module.exports = {
  init(api) {
    api.log("Plugin ready");
  },
};
```

### Settings metadata

Besides the function (or `init`), `main.js` can export three optional fields, read once at start-up:

| Export | What it does |
|---|---|
| `defaultSettings` | An object of default values for this plugin's settings, merged under the saved settings. |
| `validateSettings(settings) → boolean` | Called on every save with the whole settings object. Return `false` to reject the save (check only your own keys, and allow them to be missing). |
| `migrateSettings(raw)` | Called on the raw saved settings at start-up, before defaults are merged. Change the object in place to rename or convert old keys. |

```js
module.exports = {
  defaultSettings: { myPluginEnabled: true },
  validateSettings: (s) => s.myPluginEnabled === undefined || typeof s.myPluginEnabled === "boolean",
  init(api) { /* ... */ },
};
```

### Main-process API reference

The `api` object passed to your plugin:

#### `api.handle(action, asyncFn)`

Registers a backend IPC handler that renderer code can call via `window.pluginAPI.invoke()`.

- `action` — string, must match `/^[a-z0-9_-]+$/i`
- `asyncFn(data)` — async function; `data` is the value passed from the renderer
- The channel is automatically namespaced as `plugin:<id>:<action>`, so there are no collisions between plugins

```js
api.handle("get-report", async function (data) {
  const report = await buildReport(data.ticketId);
  return { report };
});
```

#### `api.on(eventName, fn)`

Subscribes to an app-level event. See [Events reference](#events-reference) for available events.

```js
api.on("settings:changed", function (settings) {
  if (settings.theme === "light") {
    api.log("Light mode enabled");
  }
});
```

#### `api.getDataPath()`

Returns the absolute path to a writable directory for this plugin: `<userData>/plugins/<id>/`. The directory is created automatically on first call.

```js
const fs = require("fs");
const path = require("path");

const dataDir = api.getDataPath();
const filePath = path.join(dataDir, "cache.json");
fs.writeFileSync(filePath, JSON.stringify({ ts: Date.now() }));
```

> **Note:** The main-process API does not expose `fs`, `path`, or `require` — you use Node's built-in `require()` inside your `main.js` directly, just like any Node module.

#### `api.getSettings()`

Returns a deep-frozen snapshot of the current app settings object.

```js
const settings = api.getSettings();
api.log("Current theme:", settings.theme);
```

#### `api.addMenuItem(opts)`

Adds an item to the **Edit** menu. Maximum 10 items total across all plugins.

```js
api.addMenuItem({
  label: "My Plugin Action",
  accelerator: "Ctrl+Shift+M",   // optional
  click: function () {
    api.log("Menu item clicked");
  },
});
```

#### `api.onMessage(action, fn)`

Registers a fire-and-forget handler for messages sent with `window.pluginAPI.send()`. Nothing is returned to the renderer, but the message is still delivered while the window is closing, so this is the place for `beforeunload` saves (use synchronous `fs` calls inside `fn`).

```js
api.onMessage("save-state", function (state) {
  fs.writeFileSync(path.join(api.getDataPath(), "state.json"), JSON.stringify(state));
});
```

#### `api.emit(eventName, data)`

Publishes an event to every main-process plugin's `api.on()` listeners. The Note Backup plugin uses it to fire `note:saved`.

#### `api.log(...args)`

Logs a message to the console with a `[Plugin:<id>]` prefix. From app 0.8.13 it also goes to the [log file](data-files.md#logs-datalogs), as does anything a plugin's `main.js` prints with `console.*` and any warning or error its renderer or settings script prints. Values passed through `api.encryptCredential` / `api.decryptCredential` and anything named like a key, token or password are redacted, but don't log secrets or ticket contents on purpose.

```js
api.log("Hello", { from: "my-plugin" });
// → [Plugin:my-plugin] Hello { from: 'my-plugin' }
```

#### `api.encryptCredential(plaintext)` / `api.decryptCredential(encrypted)`

Encrypts a secret with the operating system's credential storage (Electron `safeStorage`: Windows DPAPI, the macOS keychain) and returns it as base64, or decrypts one back. Both are **async** (they return a Promise, so `await` them; from app 0.8.16 they use `safeStorage`'s async API, which Electron 46 needs, and anything saved by older versions can still be read). A plugin that awaits them also works on older apps, but one with an async settings transformer needs `"minAppVersion": "0.8.16"`. Both resolve to `null` when encryption isn't available or the input is empty or can't be read. Use them with the manifest's `credentials` field and a settings transformer (below); decrypt only in `main.js`, never send the plain key to a renderer.

#### `api.windowsHello`

*App 0.8.5 and later, Windows only.* Your plugin's own Windows Hello key, kept by Windows (in the TPM where there is one) as "MSP++ &lt;plugin id&gt;". You can only ask it to sign; Windows asks for face, fingerprint or PIN first. The signature (RSA PKCS#1 v1.5) is the same every time for the same challenge, so you can derive an encryption key from it that only Windows Hello can recreate. Check that `api.windowsHello` exists before using it, for older apps.

| Method | What it does |
|---|---|
| `isSupported()` | Resolves `true` when this PC has Windows Hello set up and the app's Windows Hello module loaded. |
| `sign(challenge, { create })` | Signs `challenge` (a Buffer of 16-1024 bytes) with your key and resolves to the signature (a Buffer; wipe it when done). `create: true` makes the key first if you have none. |
| `remove()` | Deletes your key. Best effort. |

`sign()` rejects with an error whose `code` is `hello-unavailable`, `hello-cancelled`, `hello-not-set-up` (your key is gone), `hello-locked-out`, `hello-busy` (a prompt is already open) or `hello-failed`. See `plugins/password-vault/` for a full example.

#### `api.windowsPasskey`

*The first release after 0.8.13 beta 1 (0.8.13 itself, unless it was cut before this landed), Windows 11 22H2 or later.* A secret from a FIDO2 security key such as a YubiKey, after its PIN, using the key's `hmac-secret` feature through Windows' own passkey API. The same key gives the same 32 bytes for the same salt every time, so you can derive an encryption key only that key can recreate. Your plugin gets its own relying party (`<plugin id>.msp-plusplus.local`), so it can only use credentials it registered itself; credentials are not discoverable, so they use none of the key's limited passkey slots. The PIN is always required, and only security keys are used (not Windows Hello's own passkeys). Check that `api.windowsPasskey` exists, and `await api.windowsPasskey.isSupported()`, before using it.

| Method | What it does |
|---|---|
| `isSupported()` | Resolves `true` when the app's Windows module loaded and this Windows can ask a key for a secret. |
| `create({ name, exclude })` | Registers a key: Windows asks for a touch and the PIN. `name` labels the credential (shown by Windows); `exclude` is an array of credential id Buffers this plugin already has, so one key isn't registered twice. Resolves to `{ credentialId: Buffer, hmacSecret: boolean }`. It returns no secret: call `getSecret()` right after to set up. |
| `getSecret(credentials)` | `credentials` is an array of 1-32 `{ id: Buffer, salt: Buffer }` (a salt of 16-64 bytes that you keep). Any one of the plugged-in keys may answer, after a touch and the PIN. Resolves to `{ credentialId: Buffer, secret: Buffer }` (32 bytes; wipe it when done). |

Both reject with an error whose `code` is `passkey-unavailable`, `passkey-cancelled`, `passkey-not-found` (no matching key plugged in), `passkey-not-supported` (Windows or the key can't do `hmac-secret`), `passkey-already-registered`, `passkey-busy` (a prompt is already open) or `passkey-failed`. See `plugins/password-vault/` for a full example.

#### `api.windowsSso`

*App 0.8.6 and later, Windows only.* Windows device sign-on for Microsoft sign-in pages in one of your plugin's own `persist:` sessions, the way Edge does it. On a PC registered with Microsoft Entra ID, MSP++ asks Windows for short-lived signed proofs (`x-ms-RefreshTokenCredential`, `x-ms-DeviceCredential`) and adds them to page loads on `https://login.microsoftonline.com` and `https://login.microsoft.com` only, so Conditional Access sees a known, compliant device. Your plugin never sees the proofs. Check that `api.windowsSso` exists before using it, for older apps. From app 0.8.9 the app's own tabs and pop-outs get the proofs too, and the user's **Use Windows Device Sign-On** switch is in Settings → Sign-In & Permissions (`windowsDeviceSignOn` in `getSettings()`, a boolean; `undefined` on older apps): respect it when you turn this on.

| Method | What it does |
|---|---|
| `isAvailable()` | Resolves `true` when Windows has a device sign-on proof here: the PC is registered with Entra ID and a work account is signed in to Windows. Cached for a minute. |
| `setForPartition(partition, on)` | Turns the headers on or off for a session such as `"persist:my-plugin-web"` and returns `on`. Only `persist:` names (letters, digits, `.`, `_`, `-`). It takes over that session's `webRequest.onBeforeSendHeaders` listener, and throws if another plugin has turned it on for the same session. |

Electron allows one `onBeforeSendHeaders` listener per session, so: don't add your own to a session you turn this on for (it would replace this one, or this would replace yours), and turning it off removes the session's listener entirely. Use a session of its own for the pages that need device sign-on, and only for sites you trust to start Microsoft sign-ins (Copilot turns it off for its "Other chat site").

See `plugins/ai-features/copilot-web.js` for an example.

#### `api.clipboard`

*App 0.8.9 and later.* `writePrivate(text)` copies text that Windows keeps out of clipboard history (Win+V) and cloud clipboard sync, as password managers do, and asks clipboard monitors to ignore it. Elsewhere (not Windows, or Windows refused) it copies normally. Returns `true` when the copy was private. `isSupported()` says whether private copies work here. Use it for passwords and other secrets; clearing the clipboard afterwards is still up to you. Check that `api.clipboard` exists before using it, for older apps. Password Vault uses it.

#### `api.fetch(url, init)`

*App 0.9.0 and later.* Network requests from `main.js` through Chromium's network stack, the same one the tabs use: the Windows proxy settings (including PAC/WPAD scripts) and the Windows certificate store apply, which Node's own `fetch()` ignores. Use it instead of `fetch()` for API calls; behind a proxy or a TLS-inspecting firewall, Node's `fetch()` fails where the tabs work. Freshservice, ConnectWise Manage, AI Features and Note Backup (pictures) use it.

```js
// Older apps have no api.fetch: fall back to Node's fetch.
const httpFetch = (url, init) => (typeof api.fetch === "function" ? api.fetch(url, init) : fetch(url, init));
const resp = await httpFetch("https://api.example.com/v1/things", {
  method: "POST",
  headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
  body: JSON.stringify({ name: "x" }),
  signal: AbortSignal.timeout(30000),
});
if (!resp.ok) throw new Error("Server said " + resp.status);
const data = await resp.json();
```

`init` options (anything else, such as `credentials` or `mode`, is ignored, so code written for `fetch()` keeps working):

| Option | Meaning |
|---|---|
| `method` | `GET` (default), `HEAD`, `POST`, `PUT`, `PATCH` or `DELETE`. |
| `headers` | An object, a `Headers` or a list of pairs. At most 50. `Host`, `Cookie`, `Content-Length`, `Connection`, `Transfer-Encoding`, `Proxy-Authorization` and a few other hop-by-hop headers can't be set. |
| `body` | A string, `Buffer`, `Uint8Array`, `ArrayBuffer` or `URLSearchParams`, up to 100 MB. Not for `GET` or `HEAD`. |
| `redirect` | `"same-origin"` (default: follows a redirect only on the same site, so an `Authorization` header never reaches another host), `"follow"` or `"error"`. |
| `signal` | An `AbortSignal`, such as `AbortSignal.timeout(ms)`. A timeout rejects with an error named `TimeoutError`. |
| `timeoutMs` | 1 to 600000. Defaults to 60000 when there is no `signal`. The time limit (and a `signal`) covers reading the answer's body too: a stalled answer rejects while you read it. |
| `maxBytes` | Largest answer to read, at most 64 MB (the default). A bigger answer rejects with "The answer was too large". |

Only `http:` and `https:` addresses are allowed, without a user name or password in them. The returned object has `ok`, `status`, `statusText`, `url` (the address that answered, after any same-origin redirect), `headers` (`get`, `has`, `forEach`), `text()`, `json()` and `arrayBuffer()`. Don't rely on `body` as a stream.

- **No cookies.** Requests use their own in-memory session, so no cookie from a tab is sent and none is kept. Authenticate with headers.
- **Only `GET` and `HEAD` are retried** (once, after a network error). A `POST`, `PUT`, `PATCH` or `DELETE` is never repeated, so a time entry or ticket update can't be written twice.
- **Errors** are plain: a Chromium failure carries the original `net::ERR_…` name in `err.code` (for example `ERR_PROXY_CONNECTION_FAILED`) and a readable message ("The network proxy didn't let the request through", "The server's certificate isn't trusted on this computer").
- **A 401 comes back as an answer**, never a password prompt. A proxy that needs a typed user name and password can't be answered; proxies using the Windows sign-in (NTLM, Kerberos) work.
- This is not a sandbox: a plugin can still call Node's `fetch()` or `require("https")`. `api.fetch` is the supported route.

#### `api.registerTransferData(opts)`

*App 0.8.13 and later.* Offers your plugin's own data as an optional part of **Settings → Backup & Help → Export Settings**: a checkbox named after `label` appears there, and the data is only in the file when it's ticked. If `exportData` throws, the rest is still exported and, from app 0.9.3, the error's message is shown to the user, so write it for them. Note Backup uses it for its saved notes (`plugins/note-backup/transfer.js`).

```js
if (typeof api.registerTransferData === "function") {
  api.registerTransferData({
    label: "Saved notes",                       // "Include saved notes", "Also import saved notes"
    exportData: async () => ({ version: 1, items: await readAll() }),
    importData: async (data) => { /* check it, add it */ return "Saved notes: added 3 drafts."; },
    applyAtStart: false,                        // app 0.9.2+
    onByDefault: false,                         // app 0.9.2+
  });
}
```

- `exportData()` returns anything JSON can hold. If it throws, the rest of the file is still written and the person is told your data was left out.
- `importData(data)` gets that value back on the other PC, after the settings are imported, if the person leaves **Also import …** ticked. Check everything in it: the file may have been edited or come from someone else. Add to what's there rather than replacing it, and return a short sentence saying what you did; it's shown after the import. Throw an `Error` with a short reason to report a failure.
- `applyAtStart` (app 0.9.2+): import at the next start, after plugins load and before the main window opens, instead of straight away. Use it when your page script holds the data in memory and saves it over the file. Register with it **only** when `api.transferAtStart === true`, since an older app would import under the open window. At startup each plugin has 30 seconds. See `plugins/follow-ups/transfer.js`.
- A manifest's `sensitiveSettings` are also published in the directory index with their defaults, so a restore can name them for a plugin it isn't installing.
- `onByDefault` (app 0.9.2+): the box starts ticked. Leave it off for data that can hold customer text or passwords.
- On a first-run restore, every plugin's data is imported at startup whatever its `applyAtStart`.
- One registration per plugin; a later call replaces it. Only plugins that are on register, so a file's data for a plugin that is off here is skipped and the person is told to turn it on and import again.

#### `api.registerCredentialTransfer({ name, exportCredential, importCredential })`

*App 0.9.3 and later.* API keys can go into an encrypted settings export. For a key stored with `api.encryptCredential` in `<name>Encrypted`, with its `credentialBindings`, MSP++ does this itself. Register only when your stored value is something else (Metrics Bar keeps several encrypted secrets in one JSON string). `name` must be one of your manifest's `credentials`, and you should check the function exists first.

- `exportCredential(stored)` gets the stored value and returns JSON data with the plain secrets, or `null` if none can be read. A `leftOut` number in it says how many couldn't be. The data is only ever written inside an encrypted file.
- `importCredential(data, currentStored)` gets that data back. Check everything, keep what this PC already has, encrypt, and return `{ encrypted, bindings, added, kept }`. `bindings` holds your declared binding settings. Also return `dropped`, the number of keys you refused, so the person is told. Name each server as a full address in the data: the import prompt lists the addresses it finds there, skipping any property called `secret`, so put secrets only under that name.
- `isBound(bindings)`, on its own, is for an ordinary key: return `false` when the bindings don't yet tie it to a server, and it is neither exported nor imported. AI Features uses it for an Azure key with no endpoint. MSP++ already refuses a key with no binding, or a `a|b|c` binding with a blank first part.

#### `api.registerSettingsTransformer(fn)`

Registers `fn(settings)`, which runs on the full settings object every time settings are saved, after validation and before writing. Change the object in place or return a new one. Use it to encrypt a newly entered key and delete the plain value, or to tidy a value (see `plugins/freshservice/main.js`). It may be `async` (app 0.8.16 and later waits for it; older apps do not, so an async transformer needs `minAppVersion` 0.8.16). A transformer that throws is logged and skipped.

#### `api.setHostRedirects(list)`

*App 0.8.2 and later.* Sends page loads on one host to another, keeping the path, query and fragment. Each call replaces your plugin's list; `[]` turns redirects off. Call it again when your settings change.

```js
api.setHostRedirects([{ from: "service.acme.com", to: "acme.freshservice.com" }]);
// https://service.acme.com/a/tickets/12?x=1#notes → https://acme.freshservice.com/a/tickets/12?x=1#notes
```

- Both hosts are bare domains. Only an exact `from` host matches, not its subdomains. The target is always `https`, with no port.
- `to` must be on your plugin's own `site.hosts`, and `from` must not be on any loaded site's hosts, so a plugin can't redirect another site's pages or loop on its own. From 0.8.3, `from` can't be a sign-in host either (Microsoft, Google, Apple, Okta, Duo, OneLogin, Auth0, Ping, JumpCloud, GitHub and their subdomains). Pairs that break these rules are skipped with a warning in the log. A plugin without a `site` block can't redirect.
- Only top-level `GET` page loads are redirected. Form posts (such as a sign-in response posted back to `from`), the page's own requests, and `fetch()` and `api.fetch()` calls from `main.js` go through unchanged.
- The Freshservice plugin uses it for its **Alias Host** setting, and lists those settings in `sensitiveSettings`.

#### `api.setSiteHosts(list)`

*App 0.8.3 and later.* Adds hosts to your plugin's own site (its manifest `site` block) at run time, such as the address of a self-hosted server that the user typed into a setting. Each call replaces your plugin's list; `[]` removes them. Call it again when your settings change.

```js
if (typeof api.setSiteHosts === "function") api.setSiteHosts(["cw.acme.com"]);
```

- Pages on these hosts get what core does for the manifest `site.hosts`: the Chrome user agent (when the site sets `chromeUserAgent`) and sign-in popups that open as real windows. Your renderer adapter's `matchesUrl` still has to recognise the host itself.
- Each entry is a bare host: a domain, a single-label name (`cwserver`) or an IPv4 address, with no scheme, port or path. Only that exact host matches, not its subdomains. Up to 10.
- A host on another plugin's site hosts is skipped with a warning in the log, and the first plugin to add a host keeps it. A plugin without a `site` block can't add hosts. A host added here can't be the `from` of a redirect.
- Check that the function exists first if your plugin should still load on apps before 0.8.3.
- The ConnectWise Manage plugin uses it for its **Custom URL** setting.

---

## Renderer component (`renderer.js`)

The renderer file is a plain browser-environment script. It has no `module.exports` — it runs directly in the renderer window and can access `window.pluginAPI`.

```js
(function () {
  // Always wrap in an IIFE to avoid polluting the global scope

  window.pluginAPI.events.on("note:saved", function (data) {
    console.log("[my-plugin] Note saved:", data.ticketId);
  });

  // Add a toolbar button to the note panel
  window.pluginAPI.ui.addToolbarButton({
    id: "my-action",
    label: "Go",
    title: "Run my plugin action",
    onClick: async function () {
      const result = await window.pluginAPI.invoke("my-plugin", "do-something", {
        ticketId: window.pluginAPI.notes.getTicketId(),
      });
      console.log("[my-plugin] Result:", result);
    },
  });
})();
```

> **When does it run?** Renderer scripts are injected after the app has fully loaded settings and constructed `window.pluginAPI`. This means `app:ready` has already fired by the time your script starts executing. Register your `events.on()` listeners at the top level (not inside a callback) so they're ready immediately.

### Renderer API reference (`window.pluginAPI`)

#### `window.pluginAPI.events`

An in-process event bus shared between the app and all loaded plugins.

| Method | Description |
|---|---|
| `events.on(name, fn)` | Subscribe to an event. Returns an unsubscribe function. |
| `events.off(name, fn)` | Unsubscribe a specific handler. |
| `events.emit(name, data)` | Publish a custom event (useful for cross-plugin communication). |

```js
// Subscribe
const unsub = window.pluginAPI.events.on("ticket:changed", function (data) {
  console.log("Now on ticket:", data.ticketId);
});

// Unsubscribe later
unsub();

// Emit a custom event for other plugins
window.pluginAPI.events.emit("my-plugin:did-thing", { value: 42 });
```

#### `window.pluginAPI.invoke(pluginId, action, data)`

Calls a handler registered by `api.handle()` in the main process. Returns a `Promise`.

```js
const result = await window.pluginAPI.invoke("my-plugin", "get-report", {
  ticketId: "12345",
});
console.log(result.report);
```

> Calling an unregistered `action`, or a plugin that is disabled or not installed, rejects the Promise.

##### Handlers from other plugins

Renderer scripts can also call other plugins' handlers, so a plugin can use the app's AI provider and Freshservice connection without asking for keys of its own. To stay site-agnostic, prefer `pluginAPI.sites` (`readActiveRecord()`, a site's `knowledge`) over calling the Freshservice plugin directly:

| Call | Returns | Notes |
|---|---|---|
| `invoke("ai-features", "complete", { prompt, chatId? })` | `{ result }` or `{ error }` | Runs `prompt` (up to 60,000 characters) with the provider and model chosen in Settings → AI Features. With the Copilot website, requests with the same `chatId` (letters, digits, `_`, `-`; AI Features 0.8.8.1+) continue one Copilot chat while it's still open, instead of opening a new chat each time. |
| `invoke("ai-features", "info")` | `{ provider, singleRequest, maxPromptChars, tools }` | How to use the provider: `singleRequest` (a chat website: one request per question), the longest prompt, and `tools` (AI Features 0.8.8+: `true` when `chat-tools` works, i.e. Azure OpenAI, OpenAI or Anthropic). |
| `invoke("ai-features", "chat-tools", { system, messages, tools, toolChoice? })` | `{ text, toolCalls }` or `{ error }` | One step of tool calling (AI Features 0.8.8+). `messages` are `{ role: "user", text }`, `{ role: "assistant", text, toolCalls }` and `{ role: "tool", id, name, content }`; `tools` are `{ name, description, parameters }` (JSON schema); `toolChoice` is `"auto"` or `"none"`. Each returned tool call is `{ id, name, arguments }`: run it yourself and send the result back as a `tool` message. |
| `invoke("freshservice", "get-ticket", { ticketId, host })` | `{ text }` or `{ error, skipped? }` | Plain-text ticket, description and conversation. |
| `invoke("freshservice", "get-ticket-fields", { ticketId, host })` | `{ subject, requester, requesterFirstName }` or `{ error, skipped? }` | A ticket's subject and requester name, for reply placeholders. |
| `invoke("freshservice", "add-time-entry", { kind, id, minutes, note?, billable?, host })` | `{ ok, id, timeSpent }` or `{ error, skipped? }` | Adds a time entry (`minutes` 1 to 1,440; `host` is required, or the call is refused) to a ticket, change, problem or release (`kind`) for the agent the API key belongs to. Prefer the site's `timeEntry` adapter. |
| `invoke("freshservice", "count-tickets", { query, vars? })` | `{ count, query }` or `{ error, skipped? }` | Number of tickets matching a [ticket filter query](https://api.freshservice.com/) (no double quotes, 512 characters at most). `{name}` placeholders are filled from `vars`, which may only hold `YYYY-MM-DD` dates. |
| `invoke("freshservice", "filter-tickets", { query, vars?, maxPages? })` | `{ tickets, total, query }` or `{ error, skipped? }` | The tickets matching a filter query (same rules as `count-tickets`), 30 a page, up to `maxPages` pages (1 to 10, default 1). Each is `{ id, subject, status, priority, responderId, requesterId, createdAt, updatedAt }`. |
| `invoke("freshservice", "get-conversations", { ticketId })` | `{ ticketId, conversations }` or `{ error, skipped? }` | A ticket's replies and notes, oldest first: `{ id, userId, incoming, private, fromEmail, createdAt, snippet }`, with `snippet` cut to 300 characters. |
| `invoke("freshservice", "watched-tickets", { since })` | `{ tickets }` or `{ error, status?, skipped? }` | *Freshservice 0.9.2.0+.* Tickets watched by the API key's agent and updated since `since` (ISO time), up to 300. Same summaries as `filter-tickets`. |
| `invoke("freshservice", "find-agent", { email })` | `{ agent }` or `{ error, skipped? }` | The agent with that email: `{ id, name, email }`. |
| `invoke("freshservice", "current-agent")` | `{ agent }` or `{ error, skipped? }` | The agent the API key belongs to (`/agents/me`): `{ id, name, email }`. The simplest way for a plugin to learn which tickets are "mine". Freshservice plugin 0.8.2+. |
| `invoke("freshservice", "account-hosts")` | `{ domain, hosts }` or `{ error, skipped? }` | The page hosts that are the API's account: the API domain and, with an alias host set up, the other end of the alias. Compare a tab's host with these, not with `fsApiDomain`, before treating a ticket number on the page as the API's ticket. Freshservice plugin 0.8.2+. |
| `invoke("freshservice", "ticket-sla", { ticketId, host? })` | `{ ticket }` or `{ error, skipped? }` | A ticket's SLA view (read with `?include=stats`): `{ id, subject, status, statusLabel, priority, priorityLabel, state, frDueBy, dueBy, frEscalated, isEscalated, firstRespondedAt, responded, updatedAt }`. `state` is `"done"` (resolved or closed), `"paused"` (Pending, or a status named On Hold, Awaiting… or Waiting…) or `"running"`. Prefer the site's `ticketSla` adapter. Freshservice plugin 0.8.5+. |
| `invoke("freshservice", "my-sla-tickets")` | `{ tickets, total, domain, accountHosts, warnings }` or `{ error, skipped? }` | The open tickets (every status but Resolved and Closed, up to 150) assigned to the API key's agent, each as `ticket-sla` returns it. `responded` is read for up to 25 tickets still waiting on a first response (soonest first) and is `null` for the rest; the answer is cached until the ticket's `updated_at` changes. Freshservice plugin 0.8.5+. |
| `invoke("freshservice", "my-queue-tickets", { force? })` | `{ tickets, complete, account, domain, accountHosts, warnings }` or `{ error, skipped? }` | The same open tickets with priority, urgency, due times and the start of the description, for [Work Queue](plugins/work-queue.md). Prefer the site's `ticketQueue` adapter. Uses the list `my-sla-tickets` read in the last 2 minutes unless `force` is set. Freshservice plugin 0.9.2.2+. |
| `invoke("freshservice", "assistant-tools")` | `{ site, tools, ready, error?, linkBase }` | The read-only lookups the AI Assistant offers the AI, as `chat-tools` takes them, and whether the API is set up. Freshservice plugin 0.8.8.2+. |
| `invoke("freshservice", "assistant-lookup", { tool, args })` | `{ label, link, content }` or `{ error, content }` | Runs one of those lookups (all GETs to the configured domain). `content` is text for the AI, trimmed to about 6,000 characters; `label` says what was read. Freshservice plugin 0.8.8.2+. |
| `invoke("freshservice", "search-tickets", { term, days? })` | `{ tickets, domain, days, scanned, scanFull, warnings }` or `{ error, skipped? }` | Tickets matching a number, subject words or a requester's name or email (up to 50, number matches first, then newest updated). Each is a `filter-tickets` summary plus `statusLabel`, `priorityLabel`, `requester`, `requesterEmail` and `matches` (`"number"`, `"subject"`, `"requester"`). Subjects are matched against up to 300 tickets updated in the last `days` (7, 30, 90, 180 or 365; default 30), cached for two minutes. Prefer the site's `ticketSearch` adapter. |

The Freshservice plugin's other handlers (`get-ticket-options`, `get-ticket-state`, `update-ticket`, `preview-ticket`, `test-connection`) back its site adapter's `ticketActions` and `ticketPreview` parts and its settings page; use the adapter (see [sites.md](sites.md)) rather than calling them. Each call needs the other plugin installed and turned on: list it in your manifest's `requires`.

See `plugins/ai-assistant/renderer.js` for a plugin built on the AI Features handler that uses tool calling.

#### `window.pluginAPI.ui.addSidePanelTab(opts)`

Adds a tab to the side panel (on the right of the window by default; the user can move the panel to the left, so don't assume a side when you position pop-ups) and returns a handle for it. A tab can sit in any of four places (top or bottom half of the main or the second panel), so expect `onShow`/`onHide` for several tabs at once and don't assume one panel or a fixed width. The panel shows whenever the **Side Panel** setting is on and at least one plugin has added a tab; with a single tab it still shows the tab strip.

| Option | Description |
|---|---|
| `id` | Required. Unique tab id, `/^[a-z0-9][a-z0-9_-]{0,62}$/`. Used to remember the last tab the user opened. |
| `label` | Text on the tab. |
| `icon` | Optional emoji or short text shown before the label. |
| `title` | Optional tooltip. |
| `order` | Optional number; lower comes first. Notes uses `10`, Ticket Search `15`, Quick Actions `16`, SLA Countdown `17`, Metrics `18`, Work Queue `20`, Canned Responses `30`, Time Tracker `40`, Follow-up Reminders `45`, Recent Tickets `50`, Password Vault `60`, the default is `100`. |

The handle:

| Member | Description |
|---|---|
| `element` | The tab's content `<div>` (a flex column filling the panel). Put your UI in it. |
| `activate()` | Switches to this tab, expanding the panel if it was collapsed. |
| `isActive()` | Whether this tab is the one showing in its half of the panel. |
| `onShow(fn)` / `onHide(fn)` | Called when this tab's view starts or stops showing: the user switches to or away from it, or moves it to the other half. |

The user can right-click a tab and choose **Move Tab to Bottom** to split the panel into a top and a bottom half, each showing one tab, with a draggable bar between them. So two tabs can be showing at once, and the view can be only part of the panel's height: let the content scroll rather than squeezing it (give fixed-size parts `flex-shrink: 0` or a `min-height`).

```js
const tab = window.pluginAPI.ui.addSidePanelTab({ id: "my-plugin", label: "My Plugin", icon: "🧩", order: 50 });
tab.element.innerHTML = '<div style="padding:12px">Hello from my plugin</div>';
tab.onShow(function () { console.log("my tab is showing"); });
```

#### `window.pluginAPI.ui.addStripSlot(opts)`

*MSP++ 0.8.14 and later.* Adds a slot to the **bar strip**, the row above the tab bar. Plugins fill it side by side: the Metrics Bar takes the left, the Time Tracker's running timer the right. The strip is hidden until at least one slot is visible. Visible slots share the width in proportion to their weights, with a draggable divider between neighbours (double-click it to reset the two to their defaults, or focus it and press the left and right arrow keys). The user's widths are saved in the `barStripWeights` setting.

| Option | Description |
|---|---|
| `id` | Required. Unique slot id, `/^[a-z0-9][a-z0-9_-]{0,62}$/`. Saved with the user's widths. |
| `label` | Optional name for the slot. |
| `order` | Optional number; lower comes first (left). The Metrics Bar uses `10`, the Time Tracker `20`, the default is `100`. Slots are sorted by `order`, then by the order they were added. |
| `minWidth` | Optional pixels the divider can't squeeze the slot below. Default `120`. |
| `defaultWeight` | Optional share of the row before the user drags anything, relative to the other slots. Default `1`. |

The handle:

| Member | Description |
|---|---|
| `element` | The slot's content `<div>`. Draw your UI in it, and keep it to one line if you can: the strip is a thin row. |
| `setVisible(bool)` | Shows or hides the slot. A slot starts **hidden**, so call `setVisible(true)` once it has something to show, and hide it again when it doesn't. |
| `isVisible()` | Whether the slot is showing. |
| `onResize(fn)` | Called with the slot's width in pixels when it changes size. |
| `remove()` | Takes the slot away. |

Users can reorder slots with Customize Layout, so don't rely on a slot being first or last. Check `typeof pluginAPI.ui.addStripSlot === "function"` first and fall back to your old behaviour on an older app, and set `minAppVersion` to `0.8.14` if your plugin is only useful with it. Don't poll to keep a slot current: draw from data you already have, as the Time Tracker does (it works out the clock from the timer's start time once a second, only while the slot shows).

#### `window.pluginAPI.ui.addTabMenuItem(opts)`

Adds an item to the menu that opens when you right-click a tab. Plugin items appear after **Pin Tab**, below a separator. Returns `{ remove() }`.

| Option | Description |
|---|---|
| `id` | Required. Unique id, `/^[a-z0-9][a-z0-9_-]{0,62}$/`. |
| `label` | Text of the item. |
| `icon` | Optional emoji or short text shown before the label. |
| `title` | Optional tooltip. |
| `isVisible(tab)` | Optional. Return `false` to hide the item for this tab. |
| `onClick(tab)` | Required. Called with `{ tabId, webview, url, title }` for the tab that was right-clicked. |

```js
window.pluginAPI.ui.addTabMenuItem({
  id: "my-plugin-copy-title",
  icon: "📋",
  label: "Copy Page Title",
  onClick: function (tab) { navigator.clipboard.writeText(tab.title); },
});
```

The Bookmarks Bar plugin uses it for **Save to Bookmarks Bar**.

#### `window.pluginAPI.ui.notify(opts)`

Shows a notification under the bell icon in the tab bar. `opts` is `{ type, title, desc, action? }`; only one notification of each `type` is shown at a time. `action` is `{ label, onClick }` and adds a button. The user can reopen a dismissed notification (app 0.9.4+), so `onClick` can run after it was dismissed, and more than once.

```js
window.pluginAPI.ui.notify({
  type: "sync-failed",
  title: "Sync failed",
  desc: "Couldn't reach the server.",
  action: { label: "Retry", onClick: retry },
});
```

**Sounds** (app 0.9.3+; test `window.pluginAPI.ui.notificationSounds`). `opts.sound` is one of your `notificationSounds` as `"<plugin id>:<id>"`; it plays even when a notification of that `type` is already listed. Without it (or with one that isn't declared), a new entry plays **Other plugin messages**. `opts.quiet: true` plays nothing. The app plays one sound per 2 seconds, so make your own desktop notification `silent: true` when the app has sounds. One exception for older plugins: with no `sound`, a `type` starting `ticket-reply-` or `follow-up-` plays nothing.

#### `window.pluginAPI.ui.confirm(message, options?)`

Shows the app's confirm dialog (use it instead of `window.confirm()`, which loses focus to the web page). Resolves `true` or `false`. Pass `{ defaultYes: true }` to focus **Yes**.

#### `window.pluginAPI.ui.attachTicketPreview(el, opts)`

Shows the app's ticket preview card (status, requester, agent and the latest reply) when the mouse rests on `el`, using the site adapter's `ticketPreview` part (see [sites.md](sites.md)). Nothing happens for sites without one. Returns a function that detaches it. While the card shows, `el`'s own `title` tooltip is hidden.

```js
const detach = window.pluginAPI.ui.attachTicketPreview(row, {
  enabled: () => mySettings.preview !== false,   // optional
  ref: { siteId: "freshservice", id: "48211", kind: "ticket", url: ticketUrl,
         initial: { subject: "VPN down" } },     // or a function returning one
});
```

`initial` fields show at once while the rest loads.

#### `window.pluginAPI.ui.addToolbarButton(opts)`

Appends a button to the note editor toolbar in the Notes tab. Returns the button element. The toolbar belongs to the Note Backup plugin, so the button appears once that plugin has loaded, and not at all while it is turned off.

```js
window.pluginAPI.ui.addToolbarButton({
  id: "my-btn",          // optional, used for the element id
  label: "📋 Copy All", // button text
  title: "Copy all note content to clipboard",  // tooltip
  onClick: function () {
    const text = window.pluginAPI.notes.getPlainText();
    navigator.clipboard.writeText(text);
  },
});
```

#### `window.pluginAPI.commands`

Adds entries to the command palette (`Ctrl+K`). The palette already lists open tabs, ticket numbers and addresses typed into it, side panel tabs, app commands and a Settings entry for every plugin; the Bookmarks Bar, Recent Tickets and Ticket Search plugins add bookmarks, recently viewed tickets and ticket search results with providers.

A provider's `id` matches `/^[a-z0-9][a-z0-9_-]{0,62}$/i` (no dots or colons, unlike a command's id); `addProvider` throws on any other id.

A command is `{ id, title, subtitle?, group?, keywords?, shortcut?, run, runInNewTab? }`. `id` matches `/^[a-z0-9][a-z0-9:_.-]{0,99}$/i`; `group` is the heading it lists under (default "Commands"); `keywords` are extra words it is found by; `shortcut` is text shown on the right. `run()` is called on `Enter` or a click, and `runInNewTab()`, if given, on `Ctrl+Enter` or `Ctrl`+click. The palette closes before either is called.

```js
// A fixed command. register() returns a function that removes it.
const remove = window.pluginAPI.commands.register({
  id: "start-timer",
  title: "Start Timer",
  keywords: ["time", "clock in"],
  run: function () { startTimer(); },
});

// A provider answers what is typed ("" when nothing is) with a list of
// commands, or a promise of one for a search that takes time. Results from a
// promise are added when it answers, and dropped after 3 seconds (or after
// timeout milliseconds, 1000 to 15000, when the provider gives one).
window.pluginAPI.commands.addProvider({
  id: "recent-tickets",
  group: "Recent Tickets",
  items: function (query) {
    return recent.map(function (t) {
      return {
        id: t.key,
        title: t.title,
        subtitle: t.url,
        run: function () { window.pluginAPI.browser.navigate(t.url); },
        runInNewTab: function () { window.pluginAPI.browser.newTab(t.url); },
      };
    });
  },
});

window.pluginAPI.commands.open("CW-");   // open the palette, optionally with text typed
```

The palette ranks every item against what is typed itself (title first, then keywords, then subtitle), so a provider can return its whole list and leave the matching to it. A provider that searches a server should return `[]` for short queries and keep its own requests few: the palette asks again on every keystroke, so wait for typing to pause (Ticket Search waits 350 ms and drops answers for text that has since changed), and put what was typed in `keywords` when a result's title may not contain it. Items show in the order given while nothing is typed: typed ticket or address, tabs, provider results, side panel tabs, commands, then settings.

#### `window.pluginAPI.notes`

Read and write the note in the Notes tab. These calls are answered by the Note Backup plugin. While it is turned off, `isAvailable()` is `false`, reads return empty values and writes do nothing, so hide any note actions in that case.

| Method | Returns | Description |
|---|---|---|
| `notes.isAvailable()` | `boolean` | Whether a notes provider (Note Backup) is loaded |
| `notes.onReady(fn)` | — | Calls `fn(provider)` once Note Backup has loaded, straight away if it already has. `provider.toolbar` is the editor toolbar and `provider.actionsRow` the row of sync buttons, for plugins that add their own controls next to them |
| `notes.getContent()` | `string` | Current editor content as HTML |
| `notes.setContent(html)` | — | Replace editor content, schedule an autosave and, with Live Sync on, push it to the open note field |
| `notes.getTicketId()` | `string \| null` | Current ticket ID, or `null` if none set |
| `notes.getPlainText()` | `string` | Editor content stripped of HTML tags |
| `notes.registerProvider(impl)` | — | For a plugin that replaces Note Backup: registers the object that answers the calls above. Only one provider can register |
| `notes.saveSnapshot(incomingText, options?)` | `Promise<boolean>` | Saves a snapshot of the current editor content if it differs enough from the last snapshot (respects the configured snapshot threshold). Resolves to `false` when a snapshot was needed and could not be saved (for example a note over the size limit); do not replace the note in that case without asking. Pass `{ force: true }` to skip the size check, e.g. before replacing the note with a rewrite of similar length. Call this before overwriting the editor with bulk-imported or AI-generated content so the previous note can be recovered from history. |

```js
// Append a timestamp to the note
const existing = window.pluginAPI.notes.getContent();
window.pluginAPI.notes.setContent(existing + "<br><em>Updated: " + new Date().toLocaleString() + "</em>");
```

#### `window.pluginAPI.getSettings()`

Returns a shallow copy of the current app settings object.

```js
const settings = window.pluginAPI.getSettings();
if (settings.theme === "dark") {
  // adjust your UI for dark mode
}
```

#### `window.pluginAPI.features`

*App 0.8.13 and later* (`undefined` before). What the app does for plugins, so a plugin can skip doing it itself:

| Key | Meaning |
|---|---|
| `profiles` | `true`: tabs have [sign-in profiles](browser.md#sign-in-profiles): `TabInfo.profile`, `browser.getProfiles()`, `browser.reopenInProfile()` and the `profile` option of `newTab` and `newWindow`. |
| `deprecatedPluginNotices` | `true`: the app reminds people about installed [deprecated plugins](plugin-release-stages.md#deprecated-plugins) and offers the switch to the replacement, so a deprecated plugin needn't show its own reminder. |

#### `window.pluginAPI.send(pluginId, action, data)`

Sends a fire-and-forget message to a main-process handler registered with `api.onMessage()`. Use it instead of `invoke()` in `beforeunload`, where an `invoke()` reply may never arrive.

#### `window.pluginAPI.browser`

Interacts with the app's tab system and the active webview.

| Method | Returns | Description |
|---|---|---|
| `browser.newTab(url, options?)` | — | Opens `url` in a new tab and switches to it. Pass `{ activate: false }` to open it in the background, and `{ profile: id }` (0.8.13+) to open it in a sign-in profile from `getProfiles()`; an id that doesn't exist opens on Default |
| `browser.navigate(url)` | — | Loads `url` (http or https) in the active tab, or in a new tab if none is open |
| `browser.newWindow(url, options?)` | `Promise<boolean>` | Opens `url` (http or https) in a plain child window with no tabs, side panel or plugins, like the tab menu's **Open in New Window**. `{ profile: id }` (0.8.13+) as for `newTab` |
| `browser.getProfiles()` | `Array<Profile>` | *0.8.13+.* The sign-in profiles a tab can use: Default first (`id: ""`, `color: ""`), then the user's profiles, then Temporary (`id: "temp"`). A `Profile` is `{ id, name, color, temporary }` |
| `browser.reopenInProfile(tabId, profileId)` | `boolean` | *0.8.13+.* Opens the tab's page again in another profile, in its place (like **Reopen in Profile…**). `false` if no tab has that id or the profile doesn't exist |
| `browser.executeInActiveTab(script)` | `Promise<any>` | Runs a JavaScript string in the active webview and returns its result. Rejects if no tab is open. |
| `browser.getActiveTab()` | `TabInfo \| null` | The active browser tab (see below) |
| `browser.getTabs()` | `Array<TabInfo>` | Every open browser tab, in tab-bar order |
| `browser.activateTab(tabId)` | `boolean` | Switches to the tab. `false` if no tab has that id |
| `browser.markTabUnread(tabId)` | `boolean` | *0.9.3+.* Puts the unread dot on a background tab. `false` for the active tab, an unknown id, or with **Unread Badge on Tabs** off |
| `browser.closeTab(tabId)` | `boolean` | Closes the tab like its × button. `false` if no tab has that id or it is pinned (pinned tabs can't be closed) |

A `TabInfo` is `{ tabId, webview, title, url, pinned, active, unread, profile }`: the tab's id, its `<webview>` element, the title shown on the tab, its address (the address it is loading if the page hasn't started yet), whether it is pinned, whether it is the active tab, whether it shows the unread badge (its page changed in the background since it was last viewed, or a plugin marked it; `tab:updated` fires when that changes), and its sign-in profile (0.8.13+: `null` on Default, otherwise a `Profile` as from `getProfiles()`). A tab never changes profile; **Reopen in Profile** closes it and opens a new tab.

Profiles are in the settings as `profiles: [{ id, name, color, deviceSignOn }]`, so `settings:changed` fires when one is added, renamed or deleted.

Browser tabs also raise `tab:created`, `tab:activated`, `tab:updated` and `tab:closed` events (see [Events reference](#events-reference)). The Tree Style Tabs plugin (`plugins/tree-tabs`) is built on these. Tabs restored at startup are created before your script runs, so call `getTabs()` once as well as listening for `tab:created`. You can add your own listeners to a tab's `webview` (for example `did-navigate` or `console-message`); remove them on `tab:closed`.

```js
window.pluginAPI.browser.newTab("https://my-dashboard.example.com");

// Read text from the active page
const heading = await window.pluginAPI.browser.executeInActiveTab(
  "document.querySelector('h1')?.innerText || ''"
);
```

---

### Text expansion in your own editors

Add a `data-text-expand` attribute to a text field or `contenteditable` element your plugin shows in the main window, and [Canned Responses](plugins/canned-responses.md#text-expander) triggers expand in it. Web pages in tabs don't need it.

---

## Settings window component (`settings.js`)

*App 0.8.18 and later.* The Settings window's search box finds a plugin's settings by reading its panel, so build it with the core classes (`settings-section-title`, `settings-toggle` with `settings-toggle-label`, `settings-field` with `settings-field-label`, and a `settings-description` paragraph right after the control). Add `data-search-keywords="other words people might type"` to a control (or its row) to make it findable by words that aren't in its label. Anything inside an element with the `hidden` attribute or `display: none` is skipped.

The settings file is a plain browser-environment script injected into the Settings window. Use it to add a nav item and content panel to the Settings UI.

```js
(function () {
  // Guard: this script is only meaningful in the settings window
  if (!window.pluginSettingsAPI) return;

  window.pluginSettingsAPI.addPanel("options", "My Plugin", function (panel) {
    // Populate the panel with your settings UI
    panel.innerHTML =
      '<div class="settings-section">' +
      '<h3 class="settings-section-title">My Plugin</h3>' +
      '<label class="settings-toggle">' +
      '<input type="checkbox" id="plugin-my-enabled" />' +
      '<span class="settings-toggle-slider"></span>' +
      '<span class="settings-toggle-label">Enable feature</span>' +
      '</label>' +
      '</div>';

    const checkbox = panel.querySelector("#plugin-my-enabled");

    function populate(settings) {
      checkbox.checked = !!settings.myPluginEnabled;
    }

    // Seed form from current settings
    populate(window.pluginSettingsAPI.getSettings());

    // Keep form in sync when settings change externally
    window.pluginSettingsAPI.onSettingsChanged(populate);

    checkbox.addEventListener("change", function () {
      window.pluginSettingsAPI.saveSettings({ myPluginEnabled: checkbox.checked });
    });
  });
})();
```

> **Always guard with `if (!window.pluginSettingsAPI) return;`** — the API only exists in the settings window. Your `settings.js` will not run in the main window, but defensive coding here costs nothing.

> **ID namespacing:** Use a `plugin-` prefix on element IDs (e.g. `plugin-my-enabled`) to avoid collisions with core settings element IDs.

### Settings window API (`window.pluginSettingsAPI`)

#### `pluginSettingsAPI.addPanel(id, label, setupFn)`

Adds a nav button and a content panel `<div>` to the Settings window.

- `id` — string; the panel element gets `id="panel-plugin-<id>"`
- `label` — text shown in the left-hand nav button
- `setupFn(panel)` — called once immediately with the panel's empty content `HTMLElement`; populate and attach listeners here

Every plugin's tab starts with an **Enabled** switch and the plugin's badges, added by the app above your content; it's the same switch as in the Plugins list. You don't need to add an on/off switch for the plugin itself. A plugin without a `settings.js`, or one that is turned off, still gets a tab with that switch and a short message such as "There's nothing to configure for this plugin."

#### `pluginSettingsAPI.openPage(target)` and `pluginSettingsAPI.playNotificationSound(key)`

*App 0.9.3+.* `openPage({ panel: "notifications" })` moves Settings to that page. `playNotificationSound("my-plugin:due")` plays what a notification of that kind would, for a test button.

#### `pluginSettingsAPI.getSettings()`

Returns a shallow copy of the current app settings object.

#### `pluginSettingsAPI.saveSettings(patch)`

Merges `patch` into the current settings and writes to disk. Returns a `Promise` that resolves once the save has finished; await it before calling a plugin handler that reads the new value. The main window receives a `settings:changed` event when the save completes.

```js
window.pluginSettingsAPI.saveSettings({ myPluginEnabled: true, myPluginThreshold: 10 });
```

#### `pluginSettingsAPI.onSettingsChanged(fn)`

Registers a callback that fires whenever settings are saved — from any window. Use it to keep your panel's form fields in sync.

```js
window.pluginSettingsAPI.onSettingsChanged(function (settings) {
  checkbox.checked = !!settings.myPluginEnabled;
});
```

---

## Events reference

These events are emitted on both the main-process bus (`api.on()`) and the renderer bus (`events.on()`):

| Event | Payload | When |
|---|---|---|
| `app:ready` | `{}` | App has fully initialized and settings are loaded |
| `note:saved` | `{ ticketId: string, timestamp: string }` | A note was saved (fired by the Note Backup plugin) |
| `ticket:changed` | `{ ticketId: string, previous: string \| null, site: string }` | The ticket in the Notes tab switched (fired by the Note Backup plugin); `site` is the site plugin's id |
| `settings:changed` | settings object | Settings were saved from the Settings window |
| `power:suspend` | `{ at: number }` | The computer is going to sleep (app 0.8.20 and later). `at` is when, in milliseconds since 1970; it may reach a plugin only after the computer wakes, so use `at` rather than the time you receive it |
| `power:resume` | `{ at: number }` | The computer woke up (app 0.8.20 and later) |
| `power:lock` | `{ at: number }` | The screen was locked (app 0.8.20 and later) |
| `power:unlock` | `{ at: number }` | The screen was unlocked (app 0.8.20 and later) |

On the renderer, `pluginAPI.power.supported` is `true` when the app sends the `power:*` events; check it and fall back to your own detection on an older app (the Time Tracker notices a long gap in its heartbeat). The events come from Electron's `powerMonitor`.

These are emitted on the renderer bus (`events.on()`) only, because their payload holds the tab's `<webview>` element:

| Event | Payload | When |
|---|---|---|
| `tab:created` | `TabInfo` plus `openerTabId` | A browser tab was opened. `openerTabId` is the tab whose page opened it (a link with `target="_blank"`, `window.open()` or **Open Link in New Tab**), otherwise `null` |
| `tab:activated` | `TabInfo` | A browser tab became the active one |
| `tab:updated` | `TabInfo` | A tab's title or address changed, or it was pinned or unpinned |
| `tab:closed` | `{ tabId, webview }` | A browser tab was closed |
| `site:registered` | `{ siteId }` | A site plugin registered its adapter with `pluginAPI.sites.register()` |

> **`app:ready` timing:** Main-process plugins receive `app:ready` during `initPlugins()`, before the renderer window opens. Renderer scripts are injected after `app:ready` has already fired, so there is no need to wait for it in your renderer script.

---

## Complete API reference

### Main-process (`api` object)

```ts
api.handle(action: string, fn: (data: any) => Promise<any>): void
api.on(event: "note:saved" | "ticket:changed" | "settings:changed" | "app:ready", fn: (data: any) => void): void
api.getDataPath(): string
api.onMessage(action: string, fn: (data: any) => void): void
api.emit(event: string, data?: any): void
api.getSettings(): Readonly<AppSettings>
api.addMenuItem(opts: { label: string, accelerator?: string, click: () => void }): void
api.log(...args: any[]): void
api.setHostRedirects(list: Array<{ from: string, to: string }>): void   // app 0.8.2+
api.setSiteHosts(list: string[]): void   // app 0.8.3+
api.encryptCredential(plaintext: string): Promise<string | null>   // async from app 0.8.16
api.decryptCredential(encrypted: string): Promise<string | null>   // async from app 0.8.16
api.windowsHello?: { isSupported(): Promise<boolean>, sign(challenge: Buffer, opts?: { create?: boolean }): Promise<Buffer>, remove(): Promise<void> }   // app 0.8.5+, Windows
api.windowsPasskey?: { isSupported(): Promise<boolean>, create(opts?: { name?: string, exclude?: Buffer[] }): Promise<{ credentialId: Buffer, hmacSecret: boolean }>, getSecret(credentials: Array<{ id: Buffer, salt: Buffer }>): Promise<{ credentialId: Buffer, secret: Buffer }> }   // the release after 0.8.13 beta 1, Windows 11 22H2+
api.windowsSso?: { isAvailable(): Promise<boolean>, setForPartition(partition: string, on: boolean): boolean }   // app 0.8.6+, Windows
api.clipboard?: { writePrivate(text: string): boolean, isSupported(): boolean }   // app 0.8.9+
api.fetch?(url: string | URL, init?: { method?, headers?, body?, redirect?: "same-origin" | "follow" | "error", signal?: AbortSignal, timeoutMs?: number, maxBytes?: number }): Promise<{ ok, status, statusText, url, headers, text(), json(), arrayBuffer() }>   // app 0.9.0+
api.registerTransferData(opts: { label: string, exportData: () => any, importData: (data: any) => string | Promise<string>, applyAtStart?: boolean, onByDefault?: boolean }): void   // app 0.8.13+; the two flags 0.9.2+
api.transferAtStart?: true   // app 0.9.2+
api.registerCredentialTransfer?(opts: { name: string, exportCredential: (stored: string) => any, importCredential: (data: any, currentStored: string | null) => any }): void   // app 0.9.3+
api.registerSettingsTransformer(fn: (settings: AppSettings) => AppSettings | void | Promise<AppSettings | void>): void   // may be async from app 0.8.16
```

### Renderer (`window.pluginAPI`)

```ts
pluginAPI.events.on(name: string, fn: (data: any) => void): () => void
pluginAPI.events.off(name: string, fn: (data: any) => void): void
pluginAPI.events.emit(name: string, data: any): void

pluginAPI.invoke(pluginId: string, action: string, data?: any): Promise<any>
pluginAPI.send(pluginId: string, action: string, data?: any): void

pluginAPI.ui.addSidePanelTab(opts: {
  id: string, label: string, icon?: string, title?: string, order?: number,
}): { id: string, element: HTMLElement, activate(): void, isActive(): boolean,
      onShow(fn: () => void): void, onHide(fn: () => void): void }

pluginAPI.ui.addStripSlot(opts: {
  id: string, label?: string, order?: number, minWidth?: number, defaultWeight?: number,
}): { element: HTMLElement, setVisible(on: boolean): void, isVisible(): boolean,
      onResize(fn: (widthPx: number) => void): void, remove(): void }

pluginAPI.ui.addTabMenuItem(opts: {
  id: string, label: string, icon?: string, title?: string,
  isVisible?: (tab: { tabId: string, webview: HTMLElement, url: string, title: string }) => boolean,
  onClick: (tab: { tabId: string, webview: HTMLElement, url: string, title: string }) => void,
}): { remove(): void }

pluginAPI.ui.notify(opts: {
  type: string, title: string, desc?: string,
  action?: { label: string, onClick: () => void },
}): void

pluginAPI.ui.confirm(message: string, options?: { defaultYes?: boolean }): Promise<boolean>

pluginAPI.ui.attachTicketPreview(el: HTMLElement, opts: {
  ref: object | (() => object), enabled?: () => boolean
}): () => void
pluginAPI.ui.addToolbarButton(opts: {
  id?: string,
  label: string,
  title?: string,
  onClick: () => void,
}): HTMLButtonElement

pluginAPI.notes.isAvailable(): boolean
pluginAPI.notes.onReady(fn: (provider: { toolbar?: HTMLElement, actionsRow?: HTMLElement }) => void): void
pluginAPI.notes.getContent(): string
pluginAPI.notes.setContent(html: string): void
pluginAPI.notes.getTicketId(): string | null
pluginAPI.notes.getPlainText(): string
pluginAPI.notes.saveSnapshot(incomingText: string, options?: { force?: boolean }): Promise<boolean>
pluginAPI.notes.registerProvider(impl: object): void   // only for a plugin that replaces Note Backup

pluginAPI.commands.register(cmd: object): () => void          // see pluginAPI.commands above
pluginAPI.commands.addProvider(provider: object): () => void
pluginAPI.commands.open(text?: string): void
pluginAPI.commands.close(): void

pluginAPI.sites.register(adapter: SiteAdapter): SiteAdapter   // see docs/sites.md
pluginAPI.sites.list(): SiteAdapter[]
pluginAPI.sites.get(id: string): SiteAdapter | null
pluginAPI.sites.forUrl(url: string): SiteAdapter | null
pluginAPI.sites.forWebview(webview: HTMLElement): SiteAdapter | null
pluginAPI.sites.forActiveTab(): { site: SiteAdapter, tabId: string, webview: HTMLElement } | null
pluginAPI.sites.readActiveRecord(): Promise<{ site, record, text: string, source: "api" | "page", label: string } | null>
pluginAPI.sites.onRegistered(fn: (site: SiteAdapter) => void): () => void

pluginAPI.browser.newTab(url: string, options?: { activate?: boolean }): void
pluginAPI.browser.navigate(url: string): void
pluginAPI.browser.newWindow(url: string): Promise<boolean>
pluginAPI.browser.executeInActiveTab(script: string): Promise<any>
pluginAPI.browser.getActiveTab(): TabInfo | null
pluginAPI.browser.getTabs(): TabInfo[]
pluginAPI.browser.activateTab(tabId: string): boolean
pluginAPI.browser.closeTab(tabId: string): boolean
pluginAPI.browser.markTabUnread?(tabId: string): boolean   // app 0.9.3+
// TabInfo = { tabId: string, webview: HTMLElement, title: string, url: string, pinned: boolean, active: boolean, unread: boolean }

pluginAPI.getSettings(): AppSettings
pluginAPI.features: { deprecatedPluginNotices: boolean } | undefined   // app 0.8.13+
```

### Settings window (`window.pluginSettingsAPI`)

```ts
pluginSettingsAPI.addPanel(
  id: string,
  label: string,
  setupFn: (panel: HTMLElement) => void
): void

pluginSettingsAPI.getSettings(): AppSettings
pluginSettingsAPI.saveSettings(patch: Partial<AppSettings>): void
pluginSettingsAPI.onSettingsChanged(fn: (settings: AppSettings) => void): void
```

---

## Installing plugins

### Plugins in this repository

Plugin source lives in the `plugins/` folder at the root of the project:

```
MSP_PlusPlus/
  plugins/
    my-plugin/
      manifest.json
      main.js
      renderer.js
```

In a development checkout (`npm start`) every folder here loads as a bundled plugin. Release builds ship none of them: every plugin in this repo is published to the plugin directory instead (see below). A new plugin added here needs a built-in `category`, `"distribution": "directory"` and a `"!plugins/<id>/**"` entry in `build.files`, or the tests fail.

### The plugin directory

**Settings → Manage Plugins → Browse** lists plugins from the MSP++ plugin directory, grouped by the same categories as the Installed list. Each one can be installed, updated or removed there.

- The directory is `index.json` on the `plugin-directory` release of this repo: `https://github.com/n3yne/MSP_PlusPlus/releases/download/plugin-directory/index.json`. That release is a pre-release, so the app updater (which follows the latest release) never mistakes it for an app version.
- Each entry gives the plugin's id, name, description, category, version, `stage` (only when not stable; see [Plugin release stages](plugin-release-stages.md)), `minAppVersion`, `requires` (ids of other plugins it needs; installing it installs those too), `minPluginVersions`, `changelog`, the package address, its SHA-256 and its size in bytes. A download that doesn't match the size and SHA-256 exactly is refused before anything is unpacked. A package address can be a file name beside `index.json` or any `https` address (from app 0.9.4; addresses with a user name, password or `#` are refused). The size and SHA-256 check is the same wherever the file comes from. This repo's build still writes file names beside the index, and current packages have to stay on the `plugin-directory` release as long as apps before 0.9.4 are in use, because those skip any other address.
- MSP++ checks the directory 30 seconds after it starts and then once a day, plus **Check Now**. Updates for installed plugins show a count on Plugins and Browse, an **Update All** button and a notification in the main window. **Install Plugin Updates Automatically** (off by default) downloads them by itself.
- No plugin is bundled with the app any more: every plugin in `plugins/` is a directory plugin, and a new install (or an update from 0.8.0) opens the first-start plugin picker (`src/shared/setup-picker.js`) whenever no site plugin is installed. In a development checkout (`npm start`) every plugin in `plugins/` still loads as bundled, so the picker doesn't open there.
- If an installed plugin has the same `id` as a bundled one, the newer version loads and the other is skipped (a tie goes to the bundled copy). A fixed bundled plugin can go out through the directory before the next app release that way; removing the directory copy brings back the bundled one.

Index entry example:

```json
{
  "id": "time-tracker",
  "name": "Time Tracker",
  "description": "A Time tab in the side panel with a timer per ticket.",
  "category": "Time & Reminders",
  "version": "0.8.0",
  "minAppVersion": "0.8.0",
  "requires": [],
  "url": "time-tracker-0.8.0.mspplugin",
  "sha256": "<64 hex characters>",
  "size": 16097,
  "changelog": "The timer keeps running while the PC sleeps."
}
```

### Publishing a plugin to the directory

Plugin source stays in `plugins/` in this repo, tested like every other plugin. Two manifest fields control the directory:

| Field | Meaning |
|---|---|
| `"distribution"` | `"bundled"` (the default) ships the plugin inside the app. `"directory"` leaves it out of the app and publishes it to the directory instead. A directory plugin's folder name must match its `id`, and it needs a `version`, `name`, `description` and `category`. |
| `"requires"` | Ids of other plugins this one needs, such as `["ai-features"]`. Installing it from the directory installs those too, and removing one of them warns about what needs it. |
| `"changelog"` | What this version changed. Required for a new plugin and every new version. See [Change notes](#change-notes). |
| `"stage"` | How finished this version is: `pre-alpha`, `alpha`, `beta`, `rc` or `stable` (default). Users aren't offered updates below their chosen stage automatically (default "Beta or better"). See [Plugin release stages](plugin-release-stages.md). |

Ids starting with `x-` are kept for other developers' plugin repositories, and the build refuses them here. To publish from your own repository, start from [the repository template](plugin-repository-template/README.md). [Plugin repositories](plugin-repositories.md) says how users add one and which parts of the plugin API you can rely on.

A directory plugin must also be left out of the app build: add `"!plugins/<id>/**"` to `build.files` in `package.json` (a test checks the list matches).

Publishing is automatic. When a change to `plugins/` reaches `main`, the **Plugin directory** workflow (`.github/workflows/plugins.yml`) runs the tests, builds every directory plugin with `node scripts/build-plugin-directory.js`, and uploads the packages and `index.json` to the `plugin-directory` release, creating it the first time. It can also be run by hand from the Actions tab. Run the script locally to see what it would publish; it writes to `dist-plugins/`.

#### Change notes

Set `"changelog"` in the manifest to one to three plain sentences (at most 500 characters) about what the new version changed, and replace it with each version. The workflow refuses a new plugin or version whose note is missing or the same as the published one; a plugin that hasn't changed is left alone. From app 0.9.4, Browse shows it as **What's new** on an update and the notification for a single update includes its start. Earlier apps show it when the pointer is over the card's details line.

#### Minimum versions of other plugins

`"minPluginVersions": { "freshservice": "0.9.2.2" }` says that if Freshservice is installed, or is being installed at the same time, it has to be 0.9.2.2 or later. It never installs a plugin by itself; use `requires` for that. The build allows at most 10, each a directory plugin in this repo at that version or higher, and holds a plugin back while the version it asks for isn't published (see the unreleased app case below).

From app 0.9.4:

- Installing or updating by hand also updates the other plugin when the installed copy is too old. A newer copy waiting for restart counts.
- If the other plugin is set to **Stay on this version**, the install is refused with a message saying so.
- Automatic updates and **Update All** never update a pinned plugin, or one below your update stage, to satisfy this. The update that needs it is left out and its card in Browse says why.

Earlier apps ignore the field, and nothing is checked when plugins load.

#### Older versions

Every package ever published stays downloadable. The newest ones are on the [`plugin-directory` release](https://github.com/n3yne/MSP_PlusPlus/releases/tag/plugin-directory). GitHub allows 1,000 files on a release, so once it has more than 500 the workflow moves the oldest to releases called `plugin-archive-1`, `plugin-archive-2` and so on (`scripts/archive-plugin-packages.js`). The packages in the current index and the newest 5 versions of each plugin never move.

To go back to an older version:

1. Download `<plugin>-<version>.mspplugin` from the `plugin-directory` release, or from a `plugin-archive` release.
2. In MSP++, use **Settings → Plugins → Installed → Import Plugin File**.
3. Tick **Stay on this version** (app 0.9.4), or the newer version is offered again.

#### Undoing a bad version

The app never offers a lower version, so pointing the directory back at an old package doesn't help anyone who already updated. Publish the old code under a higher version instead:

1. Restore the plugin's folder from the last good commit.
2. Give it a version above the bad one and a new `changelog` (the build refuses the restored one).
3. Merge and publish.

Until that's out, a user can go back to an [older version](#older-versions).

#### Release stage

Every directory plugin has a release stage that tells users how finished it is. To set or change it:

1. Add `"stage"` to `plugins/<id>/manifest.json`. Use `pre-alpha`, `alpha`, `beta`, `rc` or `stable`, spelled exactly like that. Leaving it out means stable.
2. Bump the plugin's `version`. The stage belongs to a version, and a published version can't change.
3. Update the **Stage** on the plugin's page in `docs/plugins/<id>.md`, in the table in `docs/plugins/README.md`, and in the stage list in [Plugin release stages](plugin-release-stages.md#each-plugins-stage).
4. Merge. The Plugin directory workflow publishes the new version with its stage. The build refuses an unknown stage.

Users update automatically only to versions at or above their **Update Plugins To** stage, which defaults to **Beta or better**. So an alpha version reaches people who chose Alpha or better, for everything or for that plugin, and anyone who installs it from Browse themselves. From 0.9.4 it also reaches people who already run that plugin at Alpha or Pre-alpha and haven't picked a stage for it. Apps before 0.8.10 ignore the stage and offer every update. See [Plugin release stages](plugin-release-stages.md) for the details.

**Checked in the released app first.** Before publishing, the workflow starts the app version users have now (the latest GitHub release) with the plugins from `main` and runs its [smoke test](building.md#smoke-test). If a plugin fails to load, or logs an error, nothing is published. This shows that plugins load and Settings opens. It doesn't test each feature against that app, so still test new features by hand. A held plugin (below) is left out of the check altogether, so plugins that use it aren't tried beside its older, published version. The same check runs on pull requests that change plugins.

**Plugins that need an unreleased app.** A plugin whose `minAppVersion` is newer than the released app is held back: its published version stays in the directory, and a new plugin doesn't appear yet. It goes out when that app version is released in full (not as a beta), because the release runs the workflow again. If it doesn't, run the workflow on `main` by hand from the Actions tab. The Microsoft Store copy can take 1 to 3 days longer to get the new app, and until it does, Store users can't newly install that plugin. Copies they already have keep working.

**Versions:** a directory plugin keeps its own version. Bump it only when the plugin changes, because every new version shows up as an update for everyone who has it installed. Set `minAppVersion` when it needs something new in the app.

#### Plugin version numbers

Plugin versions follow the app release they belong to, so a plugin's number never drifts ahead of the app:

- **Changed together with an app release:** give the plugin the app's version, such as `0.8.7`.
- **Plugin-only fix between app releases:** add a fourth part to the app version it belongs to: `0.8.7.1`, then `0.8.7.2`, and so on. The next app release starts over at three parts (`0.8.8`).

Rules the app and the publish workflow apply:

- Versions compare part by part, and a missing fourth part counts as 0: `0.8.7` < `0.8.7.1` < `0.8.7.2` < `0.8.8`. A `-beta` style suffix is ignored when comparing.
- A four-part version needs `"minAppVersion": "0.8.7"` or newer. Apps before 0.8.7 only read three parts and would leave the plugin out of Browse altogether, so the build refuses a four-part version without it.
- A version can't go below the one already published. For example, `0.8.6.1` after `0.8.7` went out would never reach anyone, so the build refuses it.
- A published version can't be reused for changed files. Bump the fourth part instead.
- `minAppVersion` itself is always an app version with three parts.

### Plugin packages (`.mspplugin`)

A package is a zip of the plugin folder with `manifest.json` at the top (a zip of the folder itself, with everything under one top folder, also works). Files only, stored or deflated: no encryption, no zip64, no links, no paths with `..`, at most 5 MB packed and 20 MB unpacked. `src/plugin-system/plugin-package.js` reads and writes them; `packFolder(dir)` builds one from a folder, with the same bytes every time for the same files.

### Importing a plugin yourself

1. Open **Settings → Plugins → Installed**
2. Click **Import Plugin File** and pick a `.mspplugin` file, or **Import Folder** and pick a plugin folder
3. Restart to activate

Importing a plugin that's already installed replaces it. The confirmation also has a **Stay on this version** box (0.9.4+), so the directory doesn't update it again: see [Stay on a version](plugins/README.md#stay-on-a-version). Imported plugins show an **Imported** badge and can be removed with **Remove** like directory plugins.

### Where installed plugins live

Installed plugins go in `installed-plugins\<id>\` in the app's data folder, separate from each plugin's own data in `plugins\<id>\` (`api.getDataPath()`). So updating or removing a plugin never touches its saved data, unless you tick **Also delete its saved data** when removing it.

Every install, update and removal is staged in `installed-plugins\.pending\` and applied at the next start, before any plugin loads, because a plugin's main-process code can't be unloaded while the app runs.

Plugins imported before 0.8 were copied straight into `plugins\<id>\`, where their code and data shared one folder. Since 0.8.3 code never loads from a data folder: at start-up each such plugin is copied into `installed-plugins\<id>\` (shown as **Imported**), and the old folder's `manifest.json` is renamed to `manifest.json.moved-to-installed-plugins`, so its data stays put.

If you upgraded from Freshservice++, the data folder is still `%APPDATA%\Freshservice++\` (or `%APPDATA%\freshservice-pp\`). See [`data-files.md`](data-files.md) for every folder the app uses.

> **Restart required.** Plugins are loaded once at startup. Add, remove, or update a plugin, then restart the app (Settings shows a **Restart Now** button) for changes to take effect.

---

## Walkthrough: building a simple plugin

This walkthrough builds a plugin that adds a **"Word Count"** button to the toolbar. Clicking it shows the current word count in the note.

The quickest way to try it is to create the folder anywhere and load it with **Settings → Plugins → Import Folder**. (A plugin added to `plugins/` in this repo also needs a `category` and the other fields described under [Plugins in this repository](#plugins-in-this-repository).)

### Step 1 — Create the directory

```
plugins/
  word-count/
```

### Step 2 — Write the manifest

`plugins/word-count/manifest.json`:
```json
{
  "id": "word-count",
  "name": "Word Count",
  "version": "1.0.0",
  "description": "Shows a word count for the current note.",
  "renderer": "renderer.js",
  "minAppVersion": "0.2.2"
}
```

This plugin only needs a renderer script — no main-process work required.

### Step 3 — Write the renderer script

`plugins/word-count/renderer.js`:
```js
(function () {
  function countWords(text) {
    return text.trim().split(/\s+/).filter(Boolean).length;
  }

  window.pluginAPI.ui.addToolbarButton({
    id: "word-count-btn",
    label: "Wc",
    title: "Show word count",
    onClick: function () {
      const text  = window.pluginAPI.notes.getPlainText();
      const count = countWords(text);
      alert("Word count: " + count);
    },
  });
})();
```

### Step 4 — Restart and test

1. Import the folder (**Settings → Plugins → Import Folder**) and restart the app, or restart `npm start` if it's in `plugins/`
2. Open a note in the Notes tab ([Note Backup](plugins/note-backup.md) must be on) — a **Wc** button appears at the end of the toolbar
3. Click it — an alert shows the word count

### Going further

To make it interactive instead of using `alert`, you could:
- Give it its own side panel tab with `window.pluginAPI.ui.addSidePanelTab()`
- Render a count into a small `<span>` appended near the toolbar
- Update the count live using `events.on("note:saved", ...)`
- Store a word-count history using `api.getDataPath()` in a `main.js` entry

---

## Troubleshooting

**Plugin doesn't load**
- Check that `manifest.json` exists and contains a valid `id` field
- Open DevTools (`Ctrl+Shift+I`) and look for `[PluginManager]` lines in the console
- Ensure `minAppVersion` is not higher than the running app version

**Main-process errors**
- Syntax errors in `main.js` are caught and logged: look for `[PluginManager] Failed to load plugin "<id>"` in the console
- A failed `main.js` also prevents the renderer script from loading

**Renderer script not running**
- Look for `[Plugin loader] Failed to load:` errors in the renderer console (DevTools)
- Verify the `renderer` field in `manifest.json` matches the actual filename

**IPC handler not found**
- `window.pluginAPI.invoke()` rejects if the handler was never registered — check that your `main.js` calls `api.handle("action", ...)` with the exact action name you're invoking

**`window.pluginAPI` is undefined**
- Renderer scripts are injected after settings load. If you're testing from the DevTools console immediately on page load, the API may not yet be constructed — wait for the `DOMContentLoaded` cycle to complete

**Data directory not created**
- `api.getDataPath()` creates the directory on first call. Make sure you call it before attempting to read or write files in it.
