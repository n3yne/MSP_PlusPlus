# Building from source

[Docs home](README.md) › Building from source

## Run it

Needs [Node.js](https://nodejs.org/) v22.22 or later (CI and release builds use Node 26, the current LTS; the app itself runs on the Node 24 inside Electron 45).

```bash
npm install
npm start
```

In a development checkout every plugin in `plugins/` loads as if it came with the app, so the first-start plugin picker doesn't open. On Linux the development data folder is `~/.config/msp-pp`.

## Repository layout

| Folder | What's in it |
|---|---|
| `src/main/` | The main process: `main.js` (the app's entry point), `preload.js`, settings (`utils.js`), updates, permissions, passkeys, the Chrome user agent for site and Microsoft sign-in hosts (`user-agent.js`), settings export and restore (`settings-transfer.js`, `pending-import.js`, `setup-restore.js`), tab history (`tab-history.js`), plugin network requests (`net-fetch.js`, `plugin-fetch.js`), sleep and lock events (`power-events.js`), safe file writes, and the Windows Hello, device sign-on and Store update wrappers |
| `src/plugin-system/` | Loading plugins (`plugin-manager.js`), the plugin directory, plugin packages, and `moved-plugins.json` |
| `src/windows/` | The main, Settings and child windows: their HTML, `styles.css` and window scripts (`renderer.js`, `settings_renderer.js`, `child-window.js`) |
| `src/shared/` | Scripts the windows load with a `<script>` tag that the main process or the tests also `require()`: address bar, tab shortcuts, command palette, page zoom, side panel split, site colours, plugin categories, the first-start plugin picker, ticket preview and so on |
| `assets/` | The app icon (`icon.svg` is the source; `icon.png` and `icon.ico` are used by the app and the build) |
| `native/` | The native Windows modules (see below) |
| `plugins/` | Every plugin, one folder each (see the [plugin guide](plugins.md)) |
| `scripts/` | `npm start` (`launch.js`), the native module build and checks, and the plugin directory build |
| `test/` | The Jest tests |
| `docs/` | These pages |

Everything under `src/` goes into the packaged app (`build.files` in `package.json`).

## Lint and test

```bash
npm run lint
npm test
```

### Smoke test

`scripts/smoke-test.js` starts the real app with every plugin in `plugins/`, in a new empty data folder, and checks that:

- the main window opens and every plugin loads, turned on and without a load error,
- the first-run plugin picker stays closed,
- Settings opens and has a section for every plugin with no **Error** badge,
- the app quits when its windows close, and
- the log file (`logs\msp-plus-plus.log`) has the start-up line and no `ERROR` entries. Warnings are printed but don't fail it.

```bash
node scripts/smoke-test.js                                    # from source
node scripts/smoke-test.js --exe "dist/win-unpacked/MSP++.exe" # a packed build
```

A packed build has no plugins of its own, so the script copies each `plugins/<id>` into the test data folder's `installed-plugins` (they show as **Imported**). It sets the Home URL to `about:blank` so no real site loads. Screenshots of the main window and Settings and a copy of the log go to `smoke-test-output/` (`--out` changes it). Anything after `--` is passed to the app, such as `-- --no-sandbox` when running as root on Linux (with `xvfb-run` on a machine without a display).

## Build a distributable

```bash
# Windows portable .exe and installer
npm run build

# Just one of them
npm run build-portable
npm run build-installer

# Microsoft Store package (.appx, Windows only)
npm run build-store

# macOS .dmg
npm run build-mac
```

Output goes to `dist/`. Building the Windows installer on Linux needs wine. The Store package needs the Windows SDK's `makeappx`, so it only builds on Windows; see [Microsoft Store build](microsoft-store.md).

### The native Windows modules

Two small C++ Node-API modules, used by plugins through the plugin API:

- `native/windows-hello` – over Windows' KeyCredentialManager, for [`api.windowsHello`](plugins.md#apiwindowshello), and over Windows' passkey API (`webauthn.dll`, loaded at run time; Microsoft's `webauthn.h` is kept beside the source), for [`api.windowsPasskey`](plugins.md#apiwindowspasskey).
- `native/windows-sso` – over Windows' `IProofOfPossessionCookieInfoManager`, which gives the device sign-on proofs Edge sends to Microsoft sign-in, for [`api.windowsSso`](plugins.md#apiwindowssso).
- `native/windows-store` – over Windows' `StoreContext`, so the Store copy can ask whether a newer version is out (`src/main/store-updates.js`).

`npm run build` (and the portable and installer scripts) build them first with `npm run build-native`. On Windows that needs [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the **Desktop development with C++** workload (it includes the Windows SDK) and Python. Elsewhere they're skipped. Without them, `npm start` still works; Windows Hello and device sign-on just aren't offered.

## Continuous integration

- **Tests** (`.github/workflows/test.yml`) – Every pull request and push to `main` runs lint, the Jest tests, a package check and the [smoke test](#smoke-test) on Windows. It also builds the native Windows modules and checks they load and answer, and that they are in the packaged app. The package check builds the unpacked app and confirms every file in `build.files` made it in; a test also fails if code loads a file that isn't listed there. The smoke test then runs that packed `MSP++.exe`; its screenshots and log are uploaded as the `smoke-test-output` artifact of the run, pass or fail.
- **Build** (`.github/workflows/build.yml`) – Pushing a `v*` tag lints, tests and builds both platforms and attaches them to a GitHub release. The release also gets `latest.yml` and the installer's `.blockmap`: installed copies read `latest.yml` to find updates, so a release without it won't reach them. An existing release description is kept, with build info added on top. The tag must match `package.json` (`v0.8.11`, or `v0.8.11-beta` for a beta). Beta tags stay pre-releases. It also builds the Microsoft Store package (the `windows-store` artifact) and, with the Partner Center secrets set, sends it to the Store: full releases to everyone, betas to the Beta package flight ([Microsoft Store build](microsoft-store.md#automatic-store-updates)).
- **Promote beta** (`.github/workflows/promote.yml`) – Run by hand with a beta tag. Makes the full release from the beta's files (no rebuild) and sends its Store package to everyone. See [Promoting a beta](microsoft-store.md#promoting-a-beta-to-everyone).
- **Check Store credentials** (`.github/workflows/store-check.yml`) – Run by hand. Checks the Partner Center secrets sign in and lists package flights. Changes nothing.
- **Plugin directory** (`.github/workflows/plugins.yml`) – When a change to `plugins/` reaches `main`, builds every plugin, loads them in the released app (`scripts/prepare-live-app.js` and the smoke test) and uploads them to the `plugin-directory` release. On pull requests it checks and doesn't publish. A full app release runs it again for plugins that were waiting for that version. Only new packages are uploaded, and old ones move to `plugin-archive-N` releases when the release gets large. A plugin whose code changed needs a new manifest version, higher than the published one (plugin-only fixes use a fourth part, such as `0.8.7.1`). See [Publishing a plugin to the directory](plugins.md#publishing-a-plugin-to-the-directory).

## Claude skills

`.claude/skills/` holds skills that Claude Code sessions in this repository use automatically: bug diagnosis, test-first development, an on-request architecture review, and a standards-and-spec PR review. See [`.claude/skills/README.md`](../.claude/skills/README.md) for what each does and where they come from.

## See also

- [Plugin development guide](plugins.md)
- [Site plugins](sites.md)
- [Files and folders](data-files.md)
