# AGENTS.md: handoff notes for AI coding agents

Read this first if you are picking up MSP++ from another assistant. It holds the standing rules and a snapshot of where the project is. It links to the docs rather than repeating them, so follow the links for detail. The current state at the end was written on 2026-12-24; check `git log` and [TODO.md](TODO.md) for anything newer.

The owner is Sean (GitHub `n3yne`). Show Sean a proposal before changing settings or anything that is hard to undo.

## What this is

MSP++ is an Electron desktop browser (Windows first) for MSP and ticketing web apps. Today it supports Freshservice and ConnectWise Manage. The app is a tabbed browser with a side panel. Almost every feature is an optional **plugin**. Start at [docs/README.md](docs/README.md); history of past decisions is in [docs/project-history.md](docs/project-history.md); planned work is in [TODO.md](TODO.md).

## Repo layout

- `src/main/` main process (`main.js` is the entry point), `src/plugin-system/` plugin loading, directory and packages (`moved-plugins.json`), `src/windows/` main/Settings/child windows (HTML, `styles.css`, `renderer.js`, `settings_renderer.js`), `src/shared/` script-tag modules that are also `require()`d. Everything under `src/` is packaged automatically.
- `plugins/<id>/` one folder per plugin; `native/` Windows native modules (SSO, Hello, clipboard, Store updates); `scripts/` launch, native build, plugin directory build, smoke test; `test/` Jest; `docs/` wiki; `build/` Store tiles; `.claude/skills/` agent skills (diagnosing-bugs, tdd, improve-codebase-architecture, standards-and-spec-review; see its README).
- Full table: [docs/building.md](docs/building.md#repository-layout). Plugin API and manifest: [docs/plugins.md](docs/plugins.md). Site plugins: [docs/sites.md](docs/sites.md). Files the app reads and writes: [docs/data-files.md](docs/data-files.md).
- Commands: `npm start`, `npm run lint`, `npm test` (Node 22.22+, 24 or 26; CI uses 26; Jest). Dev data folder on Linux is `~/.config/msp-pp`.

## Working rules

- **Core stays site-agnostic.** Site-specific and vendor-specific code (Freshservice, ConnectWise, AI providers) goes in plugins. Prefer generic plugin API extension points over hardcoding in core.
- **Work through [TODO.md](TODO.md) one item at a time**, unless there is a pressing bug. Tick or delete items when they ship. Delete ticked items once the release they went out in has shipped.
- **Docs:** every new or changed feature gets or updates its page in [docs/plugins/](docs/plugins/README.md) (`docs/plugins/<id>.md`: Using it, Settings with defaults, Data, Limits and known issues, See also). Keep [docs/privacy.md](docs/privacy.md) current when data goes somewhere new.
- **Tests:** do not add test dependencies. Page scripts are tested with `test/page-dom.js` (no jsdom). Tests must never require the real `electron` package (`test/electron-stub.js` is mapped in Jest). In the main process use `src/main/net-fetch.js`, not `electron.net.fetch`. Plugins' `main.js` use `api.fetch` (with a fallback to `fetch` for older apps), not Node's `fetch`.
- **API-light:** features that call Freshservice or ConnectWise APIs must be on demand, cached, no background polling (rate limits with many users). Sean scrapped a Freshservice ticket-workspace plugin for this reason.
- **No secrets** in the repo, PRs or notes. API keys live in plugin credentials, and only go into password-encrypted exports.
- **Don't propose** password manager browser extensions (Sean uses desktop auto-type; the built-in Password Vault is the answer).
- **No screenshots** unless Sean explicitly asks. **Full code audits** run once per release, not per feature.

## PRs and merging

- Work on a branch, open a PR against `main`. **Do not merge until Sean says merge.** The repo has auto-merge off.
- A PR body starts with the project attribution lines if your tooling adds them; keep the text plain.
- Many PRs are text-only or plugin-only with **no app version bump**. Only bump when the change needs an app release.
- Cloud agent sessions cannot push tags, delete remote branches (HTTP 403) or edit releases; Sean does those on GitHub. Merges done through the API may not trigger workflows.

## Versioning

- App: stay on **0.9.x** and bump the patch number (1.0 is not near). `package.json`, `package-lock.json` (top two entries) and bundled plugin manifests carry the app version.
- **Plugin version = the LIVE (published) app version + one more number, starting at .0**, for example live app 0.8.12 gives plugins 0.8.12.0, 0.8.12.1, and so on. Main may already be at an unreleased 0.8.13; that does not count. Check the latest published release and open PRs for plugin bumps, and take the next free number. `plugins.yml` refuses a version that is already published. Four-part versions need `minAppVersion` of 0.8.7 or higher. Details: [docs/plugins.md](docs/plugins.md#plugin-version-numbers).
- **Every new plugin and plugin version needs a new `changelog` in its manifest** (one to three plain sentences, at most 500 characters); `plugins.yml` refuses it otherwise. If a plugin needs a newer version of another one, set `minPluginVersions`. Details: [docs/plugins.md](docs/plugins.md#change-notes).
- Plugins have a `stage` (pre-alpha, alpha, beta, RC, stable; missing means stable, `deprecated` is also a stage). Default update filter is "Beta or better". See [docs/plugin-release-stages.md](docs/plugin-release-stages.md).

## Publishing plugins

- Every plugin has `"distribution": "directory"` and keeps its own version; the app ships none bundled. Bumping a plugin publishes an update to everyone.
- `.github/workflows/plugins.yml` builds `.mspplugin` packages and the `index.json` on the rolling `plugin-directory` pre-release (hashes, no signing). It runs on pushes to `main` that touch `plugins/**`, or by hand. Before publishing it loads the plugins in the released app; a plugin whose `minAppVersion` isn't released yet is held until that release. It also checks pull requests, without publishing. Old packages are never deleted; past 500 files the oldest move to `plugin-archive-N` pre-releases. To undo a bad version, publish the old code under a higher one ([docs/plugins.md](docs/plugins.md#undoing-a-bad-version)). **After Sean says merge, publish yourself**: if an API merge did not trigger the workflow, dispatch it by hand (`gh api -X POST repos/n3yne/MSP_PlusPlus/actions/workflows/plugins.yml/dispatches -f ref=main`) and confirm the run succeeds. Sean removed the required reviewer on the `plugin-directory` environment on 2026-12-02.
- `scripts/build-plugin-directory.js` rejects 4-part versions without `minAppVersion` >= 0.8.7 and versions lower than the published one.
- One-off workflows are deleted afterwards by deleting their runs (`gh api -X DELETE repos/n3yne/MSP_PlusPlus/actions/runs/<id>` works).

## Releases and the Microsoft Store

- `build.yml` runs on a `v*` tag push: builds Windows (installer, portable, unsigned `.appx`) and macOS, creates the GitHub release, and for non-beta tags submits the Store package automatically (`store-submit`, secrets in the `microsoft-store` environment; Partner Center credentials are set). **Sean creates releases and tags on GitHub**; hand him a prefilled `releases/new` link.
- **Beta flow:** tag `vX.Y.Z-beta[.N]` (must match `package.json`; one beta per patch number) builds a pre-release and sends the package to the Store **Beta flight** (repo variable `STORE_BETA_FLIGHT_ID`). Sean then runs **Promote beta** (`promote.yml`, manual) which checks the beta and gives a `releases/new` link on the beta's commit; publishing that release attaches the beta's files and submits its Store package to everyone.
- Store app ID `9NVJX5HK84G2`, package `Esscey.MSP`. Details and policy notes: [docs/microsoft-store.md](docs/microsoft-store.md), [docs/building.md](docs/building.md).
- **Known snag:** a draft submission created in the Partner Center UI on the Beta flight blocks `store-submit` ("Ingestion API can only update... submissions created through the API"). Sean must delete the draft there and re-run the failed jobs. It happened twice (0.8.12 and 0.8.13-beta.1). Create future flights through the API, not the UI.
- Electron auto-update follows only `releases/latest`; pre-releases never reach installed users. Store builds never check GitHub; they ask the Store whether a newer version is out.
- There is **no code-signing certificate**. Defender flags the unsigned exe as a reputation false positive; Sean relies on the Store version. SignPath Foundation is the likely later route.

## AI providers

The org allows only Microsoft AI: Azure OpenAI, Microsoft 365 Copilot (Graph Copilot Chat API, needs a paid license per user and an app registration) and the Copilot website. The Copilot website runs in its own window with **Windows device sign-on** (native module reading the device-bound cookie) because Conditional Access blocks plain Electron sign-in; it is not impersonation. The built-in multi-tenant Entra app ID is `bf89a00c-2805-4bf7-89ab-6d4a1e0d5866`; live testing is pending the Azure admin's registration. Copilot "Send Automatically" (hands-off) has failed live repeatedly. Docs: [docs/plugins/ai-providers.md](docs/plugins/ai-providers.md), [AI Features](docs/plugins/ai-features.md), [AI Assistant](docs/plugins/ai-assistant.md). Microsoft's terms forbid automated scraping of Copilot, so keep the user in control of sending.

## Deprecated plugins

Core has a real `deprecated` stage (grey badge, ignores the update filter, `replacedBy`, hidden from Browse and the picker unless installed or "Show Deprecated Plugins" is on, one-click Switch, weekly notice). It works from the installed copy's manifest, so a plugin's source can be deleted once its last version has been out a while. Solutions Chat was the first (replaced by AI Assistant) and its source is deleted; see [docs/plugin-release-stages.md](docs/plugin-release-stages.md#deprecated-plugins).

## Only Sean can do these

Hand these to Sean with a clear ask and a link; do not try to work around them.

- Publish GitHub releases and push tags (cloud agents get HTTP 403), and delete remote branches.
- Run **Promote beta**, and delete Partner Center UI drafts that block Store submissions.
- Azure/Entra admin steps (the app registration, consent) go through the Azure admin he works with.
- Live testing on a real Windows PC with real Freshservice and ConnectWise accounts. Say plainly when something is untested live.
- Say "merge". Nothing merges without it.

## Sean's preferences

- Show a proposal before changing settings or anything hard to undo; ask once, recommend an option, and keep working on that option meanwhile.
- Short plain-language summaries: lead with the result, no jargon dumps.
- Never merge until he says so. No screenshots unless he asks. Keep API calls on demand.
- He is not a developer by trade (MSP technician); explain trade-offs simply.

## Running things locally

`npm install`, `npm start` (dev checkout loads every plugin in `plugins/`), `npm run lint`, `npm test`. Windows-only pieces (native modules, installer, Store package) are built and checked by CI: `.github/workflows/test.yml` runs lint, tests, a package check and `scripts/smoke-test.js` on Windows, so open a PR and read its checks. Re-run only failing tests while fixing. Packaging details: [docs/building.md](docs/building.md).

## Claude-specific setup you won't have

This project was built with Claude project threads: a coordinator chat, one thread per task, shared project memory and `.claude/skills/`. Another tool will have none of that. This file, [docs/project-history.md](docs/project-history.md) and [TODO.md](TODO.md) are the memory now. When you learn something a later agent would otherwise have to ask Sean again, record it in this file or the history log in the same PR.

## Current state (2026-12-24)

- **Live app: v0.9.2** (released straight to everyone on 2026-12-23). Check the GitHub releases for what is actually live before numbering a plugin version: plugin versions are the live app version plus `.N`.
- The pre-0.9.0 code audit (2026-12-18) and its fixes are done, as is a follow-up audit of AI Assistant web search (2026-12-21). The next full audit is due for the next release that warrants one, not per feature.
- Electron is on 45 (Chromium 156, Node 26 in CI; see [docs/building.md](docs/building.md)); keep it within the Store's 2 Chromium majors rule.
- **Most recent features have not been tested live**: see the "Testing on Windows" list in [TODO.md](TODO.md).
- Open ideas are in [TODO.md](TODO.md) under Feature ideas.

## Digest of topic notes

- **Plugin directory** ([docs/plugins.md](docs/plugins.md)): installable `.mspplugin` zips (own zip reader, no dependency) into `<data>/installed-plugins/<id>`, plugin data stays in `<data>/plugins/<id>`. Restart applies changes; newer installed version beats bundled. Update check 30 s after start and daily. First-run "Choose your plugins" picker opens while no site plugin is installed. Security-reviewed in November (PRs #69, #73).
- **Plugin repositories** ([docs/plugin-repositories.md](docs/plugin-repositories.md), 0.9.4+): other developers' signed `repository.json` files, `x-` ids only. `getState().plugins` and `updates` stay MSP++'s own; repository ones are in `repositories` and `repositoryUpdates` and nothing installs them by itself. Treat their names and text as untrusted. Questions are native dialogs from the main process (`src/main/repository-actions.js`). `REPOSITORIES_IN_STORE` in `main.js` hides them in the Store copy.
- **Site plugins** ([docs/sites.md](docs/sites.md)): manifest `site` block plus `pluginAPI.sites` (hosts, default URL, Chrome user agent, tab colour, ticket URL and search adapters). Freshservice default home; ConnectWise Manage notes keyed `CW-<number>`; `api.setSiteHosts` for custom hosts (Alias Host, Custom URL).
- **Sign-in profiles** ([docs/browser.md](docs/browser.md#sign-in-profiles)): `src/shared/profiles.js`, `src/main/profile-sessions.js`; partitions: Default, `persist:profile-<id>`, in-memory Temporary. Device sign-on is on by default per profile with an off switch. In tests, save settings from the Settings window or the main window will not see them.
- **Tray and Startup**: close to tray, start with Windows (Run key for installer/portable, startup task for Store), start hidden. Off by default.
- **Log file and Copy Diagnostics**: rolling redacted log in `DATA\logs\`, button in Settings, Troubleshooting. A smoke test (`scripts/smoke-test.js`) fails on any log error ([docs/building.md](docs/building.md#smoke-test)).
- **Note Backup / notes**: notes keyed by ticket (CW as `CW-123`), rich HTML sync with Freshservice (0.8.12.1), header/footer strip patterns, optional inclusion in Export Settings, CW++ note import.
- **Ticket statuses**: one shared status list, custom names in Settings, per-status "Stops SLA" box; SLA Countdown guesses by name until set.
- **Passkeys / device sign-on**: WebAuthn account chooser in core; Windows Device Sign-On setting in General (PR #95).
- **Password Vault**: encrypted, Windows Hello unlock (native module), exact-site auto-fill with frame handling, CSV import with preview.
- **Bookmarks Bar**: folders up to 8 deep, 2,000 items, Chrome/Edge import, Open in New Window.
- **Command palette (Ctrl+K)**: plugins add providers (ids use letters, digits, `-` and `_` only); Recent Tickets and Ticket Search feed it.
- **Metrics Bar**: reads the Freshservice dashboard and the API (ticket filter counts; the filter has no NOT, so use ranges), weekly reset.
- **Audits**: full audits at 0.5.1, 0.7.1, 0.8.2, 0.8.8 and 0.8.19 (before 0.9.0), all fixed; plugin directory security review at 0.8.2. The next one is due per release, not per feature.
- **Repo trivia**: renamed from `Freshservice_PlusPlus` to `MSP_PlusPlus` on 2026-11-10 (old name may still appear in routines); old data folder name kept; the "Weekly PR check" routine should query `n3yne/MSP_PlusPlus`. Threads cannot delete remote branches, so Sean cleans those up.
