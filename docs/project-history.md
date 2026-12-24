# Project history

A running log of decisions and merged pull requests, kept while MSP++ was built with Claude project threads. It was moved here from the project's shared memory on 2026-12-03 so that memory stays short; nothing was dropped. Names in `code` after "See" are the project's per-topic memory notes.

For planned work see [TODO.md](../TODO.md). For how releases are made see [Building from source](building.md).

## Log

Entries are in the order they were recorded, not strictly by date.

- Repo: renamed 2026-11-10 by Sean from n3yne/Freshservice_PlusPlus to n3yne/MSP_PlusPlus (Project settings updated). Claude GitHub App may need reinstall on renamed repo for PR updates.
- PR #2 (merged 2026-10-26) added Azure OpenAI and Microsoft 365 Copilot providers (plugins/ai-features/m365.js). Not yet tested against a live Azure resource or M365 tenant. Copilot API is preview, needs per-user license and Entra app registration with admin consent.
- Sean wants proposals shown before settings change.
- Freshservice API ticket fetching merged (PR #6). Threads can't push tags; Sean publishes releases via GitHub page. See `freshservice-api-plugin`.
- Versioning: 2026-11-13: Sean wants to stay on 0.8.x for now (not near 1.0); bump patch versions, not 0.9.
- PLUGIN VERSION RULE (Sean, 2026-12-01): plugin version = current LIVE app release version + one more number, starting at .0. E.g. live app 0.8.12 → plugins released as 0.8.12.0, 0.8.12.1, ... Earlier plugin bumps (0.8.8.x, 0.8.10.x) didn't follow this.
- Long-term: MSP++ (multi-site MSP wrapper); keep features in plugins, core site-agnostic, see `msp-plus-plus-direction`.
- Solutions Chat plugin merged (PR #8), now deprecated. See `solutions-chat-plugin`.
- PR #10 (2026-11-03): shared tabbed side panel, Note Backup as a plugin, settings tab per plugin. See `side-panel-note-backup`.
- 2026-11-05: Sean can't test AI features yet (waiting on Azure admin's app registration; org allows no other AI providers).
- PR #11 (2026-11-05): Freshservice code moved into plugins/freshservice site plugin; core site-agnostic via manifest "site" block + pluginAPI.sites (docs/sites.md). See `site-plugins`.
- PR #12 (2026-11-05): ConnectWise Manage site plugin; CW notes keyed "CW-123456". See `connectwise-manage-plugin`.
- PR #13 (2026-11-05, 0.6.0): rebrand to MSP++ with new icon; keeps old Freshservice++ data folder. See `msp-rebrand`.
- PR #15 (2026-11-10, 0.6.1): address bar under the tab bar.
- PR #16 (2026-11-10): metrics bar waits for widgets; API-first counts per field. See `metrics-bar-scrape`. Sean's API domain earlier was service.rakedigital.com (alias); filter has no NOT, use ranges (status:<3 OR status:>6); "watching" stays on scrape.
- PR #17: passkey account chooser (webauthn.js). See `passkeys`.
- PR #19 (2026-11-10): Windows NSIS assisted installer (just-me %LOCALAPPDATA%\Programs\MSP++ default, or all users). Local Linux build needs wine; verify via workflow_dispatch of build.yml.
- PR #20 (0.7.0), PR #21 (0.7.1): automatic updates for installed Windows build via electron-updater; installer MSP-PlusPlus-Setup-<v>.exe. See `auto-updates`.
- 2026-11-11: audit fix PRs #22-#25, PR #26 0.7.2, PR #27 permanent permission answers (site-permissions.json). See `code-audit-2026-11-10`.
- 2026-11-10: Sean skipped password manager extensions; uses desktop auto-type. See `password-managers`.
- 2026-11-11: PR #29 (tab shortcuts, restore tabs, Copy Ticket Link), PR #30 (Bookmarks Bar, Open in New Window), 0.7.3. See `bookmarks-bar-child-window`.
- PRs #31-#36 (2026-11-12): ticket quick-open, CW++ note import, Canned Responses, Ticket Notifications, Tree Style Tabs, Time Tracker; 0.7.4.
- PR #38: docs/data-files.md lists every file MSP++ reads/writes.
- PR #39 (0.7.5): side panel tab wrap/scroll. See `side-panel-tab-strip`.
- PR #40: release builds keep existing description, prepend build info; beta tags stay pre-releases. See `release-process`.
- PRs #41-#46 (0.7.6): unread badges, Recent Tickets, Time Tracker summary, settings export/import (API keys not exported), Ticket Search, Ctrl+K palette.
- PRs #48-#53 (0.7.7): Windows CI tests (test.yml), tickets in palette, per-site tab colours, hover preview, Follow-up Reminders, Quick Actions.
- SLA countdown plugin: PR #76. See `sla-countdown-plugin`.
- PR #54: plugin categories in Settings. See `plugin-categories`.
- 2026-11-12: plugin directory (hash checks, no signing), PRs #55-#58, 0.8.0. See `plugin-directory`.
- 2026-11-13: PRs #59-#62 (EPERM retry, collapsible categories, no bundled plugins + first-run picker, side panel split view).
- 2026-11-16: PRs #65 (Freshservice Alias Host fsAliasHost→fsAliasTarget, service.rakedigital.com → rake.freshservice.com), #66 (Metrics Bar weekly reset), #67 (CW Custom URL); 0.8.2. PR #68 api.setSiteHosts, 0.8.3. See `site-extra-hosts`. plugins.yml refuses a changed plugin with an already-published version.
- PLUGIN PUBLISHING (2026-12-02): Sean removed the required reviewer on the plugin-directory environment; threads finish plugin-directory publishes themselves after Sean says merge. Merges done via API from a thread may not trigger plugins.yml; dispatch it manually.
- 2026-11-16 audit fixed in PR #75 (0.8.4). See `code-audit-2026-11-16`.
- PR #70: page-script tests via test/page-dom.js (no jsdom; adding deps was blocked).
- PR #77: wiki-style docs (docs/README.md, docs/plugins/<id>.md: Using it, Settings with defaults, Data, Limits and known issues, See also). New plugins/features should get/update their docs page.
- 2026-11-19: Password Vault PR #78 (0.8.5, native Windows Hello module). See `password-vault-plugin`.
- 2026-11-19: Sean doesn't want to buy a code-signing cert; may try SignPath Foundation later.
- 2026-11-19: Copilot website as AI backend (one-click + hands-off switch); PR #80 Windows device sign-on (0.8.6). PRs #81, #83 hands-off attempts. See `copilot-website-backend`.
- 2026-11-19: PR #82 4-part plugin versions (0.8.7). See `four-part-plugin-versions`.
- 2026-11-20: PR #84 (0.8.8) middle-click background + pop-outs on top settings. PR #86 Password Vault login auto-fill (exact-site match, per-entry subdomain option). PR #85 src/ folder layout. See `repo-layout`.
- 2026-11-20: PR #87 TODO.md; work through TODO.md items one at a time when not fixing a pressing bug. See `todo-list`.
- 2026-11-20: PR #88 SLA list filter bug fix. See `sla-countdown-plugin`.
- 2026-11-23: AI Assistant plugin PRs #89-#92. See `ai-assistant-plugin`.
- Weekly PR check routine (Mondays 10:00 ET, thread "Weekly PR check"): stored prompt still says Freshservice_PlusPlus; query n3yne/MSP_PlusPlus via `gh api`.
- 2026-11-24 audit fixed in PRs #93, #94 (0.8.9). See `code-audit-2026-11-24`.
- 2026-11-25: plugin release stages (PR #99); "Beta or better" default. See `plugin-release-stages`.
- 2026-11-25: PR #95 Windows Device Sign-On in core General settings. See `passkeys`.
- 2026-11-25: MDE flagged unsigned exe; Sean relies on Store version. See `defender-detection`.
- Microsoft Store: MSP++ published (9NVJX5HK84G2). PR #102 full releases auto-submit; PR #103 beta flight + Promote beta. PR #108 promote fix, PR #114 adds Store line if missing. Cloud sessions get 403 editing releases. See `microsoft-store`. 2026-12-02: 0.8.13 beta store-submit failed due to a Partner Center-created draft on the Beta flight; Sean deleted it and re-ran. Code never creates non-API drafts.
- Live app release: v0.8.12. 2026-12-02: 0.8.13 beta published to Store beta flight; Sean will run Promote beta when satisfied.
- 2026-11-30: PR #109 Note Backup header/footer strip. See `note-header-footer-strip`.
- 2026-11-30: Solutions Chat deprecated (PRs #110, #112, #113 app deprecated stage). Delete source around 0.9. See `solutions-chat-deprecation`.
- 2026-12-11: Solutions Chat source deleted (plugins/solutions-chat, its docs page, tests and moved-plugins entry). Kept: the core deprecated-plugin handling (stage, badge, Switch, weekly notice, Browse hiding), the site `knowledge` adapter hook and Freshservice search-solutions/get-solution-article handlers. Installed copies keep working; Browse no longer lists it.
- 2026-11-30: PR #111 AI Assistant multiple chats. See `ai-assistant-chats`.
- 2026-11-30: PR #115 log file + Copy Diagnostics (rides in 0.8.13). See `log-file-diagnostics`.
- 2026-12-01: PR #116 custom statuses (FS 0.8.8.7). PR #117 merged (FS 0.8.8.8, SLA Countdown 0.8.10.2). See `ticket-statuses`.
- 2026-12-01: PRs #118-#126 all merged, no app release (Sean). Includes FS domain check, CI smoke test, PV frames + CSV import, notes in export, AI Features built-in app ID bf89a00c-2805-4bf7-89ab-6d4a1e0d5866 (multi-tenant, "organizations", all 7 Graph delegated perms needed), Bookmarks Bar folders + Chrome/Edge import (privacy policy updated), Check Now crash fix (use src/main/net-fetch.js, avoid electron.net.fetch in main), deprecated plugin warning/STABLE badges/Advanced settings in Browse. All untested live.
- 2026-12-01: Sean scrapped the Freshservice custom ticket workspace plugin idea (API rate limits with many users). Keep API features light/on-demand.
- 2026-12-02: PR #127 merged: ConnectWise Manage API (on-demand only, no polling; CW, Quick Actions, Ticket Search, Time Tracker, Recent Tickets 0.8.12.0). CW Client ID stays empty for now. See `connectwise-api`.
- 2026-12-02: PR #128 (tray/start with Windows) and PR #129 (sign-in profiles, see `sign-in-profiles`; Device Sign-On ON by default per profile with off switch, Temporary profile) merged; both in 0.8.13.
- 2026-12-02: PR #130 merged (TODO.md idea: Microsoft 365 tenant management plugin via GDAP / Partner Center, Exchange/Graph/Teams PowerShell). Idea only, not scheduled.
- 2026-12-02: removed 4 leftover "(one-off)" workflows from the Actions sidebar by deleting their runs (`gh api -X DELETE repos/n3yne/MSP_PlusPlus/actions/runs/<id>` works from threads). Remaining: build, test, plugins, promote, store-check (keep all).
- 2026-12-02: PR #131 merged: text-only cleanup before 0.8.13. Electron 42 likely out of support (latest 45): upgrade after 0.8.13. Ticked TODO items stay until 0.8.13 ships. Repo doesn't allow auto-merge.
- 2026-12-02: PR #132 merged + published: Note Backup + FS 0.8.12.1 keep formatting/pictures/signature HTML in sync. See `note-rich-sync`.
- 2026-12-02: PR #133 merged: AI Features 0.8.12.1 + AI Assistant 0.8.12.0: strips "Copilot said:" label, AI Assistant renders Markdown/links. Suggest/Summarize stay plain text. Publish run 46947493343.
- 2026-12-02: PR #134 merged + published: Time Tracker 0.8.12.1 + FS 0.8.12.2 Freshservice timer sync (on-demand only, "Sync timers with Freshservice" off by default). Untested live.
- 2026-12-02: PR #135 (merged 2026-12-03, text only): .claude/skills/ adds diagnosing-bugs, tdd, improve-codebase-architecture, standards-and-spec-review (adapted from mattpocock/skills, MIT; renamed from code-review to avoid clashing with built-in /code-review). Threads should use them once merged.
- 2026-12-07: bar strip (app 0.8.14): core `pluginAPI.ui.addStripSlot` + draggable dividers above the tab bar; Metrics Bar 0.8.12.0 moved onto it; Time Tracker 0.8.12.6 opt-in running-timer slot. Plan was a Claude Doc (bar strip first, then side panel left/right, two docks, Edit Mode with predefined regions only). See `bar-strip-edit-mode-plan`.
- 2026-12-08: Freshservice 0.8.13.0: timer sync only uses time entries dated today (local date); a new entry is added for today otherwise. Untested live.
- 2026-12-10: app 0.8.15 (planned final 0.8 build): Electron stays on 42 line (42.11.18, latest 42.x), electron-builder 26.18.1, eslint 10.16, globals 17.15, lockfile refreshed within ranges (npm audit: 0 production vulnerabilities; remaining dev-tool advisories need upstream releases). 0.8.14 promoted via Promote beta. Deferred: Electron 43+, node-gyp 13, GitHub Actions bumps.
- 2026-12-10: Sean's plan: all remaining 0.8 builds (0.8.15 onward) are betas leading to 0.9.0. 0.8.15 also moves Electron to 45 (Chromium 156, Node 24.22), node-gyp 13, Node 24 in CI, and all GitHub Actions to current majors pinned to verified commit SHAs.
- 2026-12-10: Electron 44 made clipboard.readText/writeText return promises. Password Vault 0.8.14.0 (auto-clear of copied passwords) and AI Features 0.8.14.0 (Copilot website clipboard reply) now await them (work on old and new Electron); quit uses clipboard.clear() because a promise can't finish before exit.
- 2026-12-11: TODO.md cleaned: every ticked item deleted (code audit of 24 Nov, Quick Actions provider id, plugin-directory reviewer, custom statuses and Stops SLA, notes in Export Settings, Password Vault frames and CSV import, Bookmarks Bar folders and import, log file and Copy Diagnostics, smoke test, ConnectWise API, tray and startup, sign-in profiles, text expander, note search, Time Tracker CSV export). Each is recorded above or on its docs/plugins page. Sean asked about a separate TODONE.md; not made, since this file already is the record.
- App 0.8.17 (2026-12-11): side panel can sit on the left (sidePanelSide, src/shared/panel-layout.js, Ctrl+K command). First of three steps from /layout-edit-mode plan: two side panels, then Customize Layout edit mode. Ticket hover card now opens toward the middle of the window. Not tested live.
- App 0.8.17 (2026-12-11), step 4: a second side panel. Tabs move between four panes (main/second, top/bottom) from the tab menu; new core settings sidePanelPanes, sidePanelActive, sidePanelSplits, sidePanelWidths (migrated once from the 0.8.16 bottom-tabs keys, which are kept for a downgrade); panel widths are saved; the second panel folds into the main one in narrow windows. Not tested live.
- App 0.8.17 (2026-12-11), step 5: Customize Layout Edit Mode (src/shared/layout-editor.js, panel-layout.js; settings sidePanelTabOrder, barStripOrder). Drag tabs between the four panes, reorder bar strip slots, Swap Sides, Reset, Cancel, Done; predefined regions only (Sean, 2026-12-07). Entry: Ctrl+K, Settings button, side panel tab menu. Built in the same PR as the second side panel at Sean's request. Not tested live.
- 2026-12-18: audit PR B (P4-P7): Canned Responses 0.8.14.0 runs the text expander watcher in an isolated world (main.js inject-watcher); Password Vault 0.8.14.1 removing a security key needs the master password and rotates the vault key; Freshservice 0.8.14.4 refuses write calls without a page host; AI Features 0.8.14.5 uses SafeHtml.sanitize.
- 2026-12-18: audit PR C-1 (finding C1), app 0.9.0: plugins get `api.fetch`, built on an extended `src/main/net-fetch.js` (methods, bodies, signals, same-origin redirects, size limit, no retries for writes) via `src/main/plugin-fetch.js` on a dedicated in-memory session, so plugin API calls use the Windows proxy and certificate store like the tabs. Freshservice 0.8.14.5, ConnectWise Manage 0.8.14.1, AI Features 0.8.14.6 and Note Backup 0.8.14.0 (picture download) use it and fall back to Node's fetch on older apps (minAppVersion unchanged). The three credential manifests also declare `credentialBindings` ahead of core support (C-2). Not tested live.
- 2026-12-18: audit PR C-2 (C2-C6, no app or plugin version change after 0.9.0): settings.json never gets a plain-text credential (saveSettings strips it, the key stays in memory for the session); removing a plugin's data deletes credential settings by exact name using the new manifest field `credentialBindings` (no more prefix match); open-tabs.json is read with safe-file (damaged file kept aside, .bak used), window state and site-permissions use atomic writes; a window.open image address downloads only right after a click (`isRecentClick`); sensitive IPC channels (save/export/import settings, clear site permissions, copy diagnostics, app update, open-in-new-window) check the sending window (`src/main/ipc-senders.js`). Not tested live.
- 2026-12-21: TODO.md cleaned: AI Assistant attachments moved into Testing on Windows (all of it shipped, none tested live); added live tests for the Metrics Bar profile choice, sleep and lock pause, Customize Layout and the audit fix areas. Edit Mode (PRs 166, 173) and the Solutions Chat source deletion (PR 163) are merged.
- 2026-12-21: Sean checked Tray and Startup, Settings pages, and Customize Layout with the second side panel on a real PC (all good) and removed them from TODO.md. ConnectWise Manage Custom URL was assumed working, not live-tested (no ConnectWise account).
- 2026-12-21: web search scrubber fixes (review WR1-WR3), AI Features 0.8.14.9: scrubQuery strips host names of any ending (and anything followed by /, ? or a port) while keeping product, file and .NET names; teams.microsoft.us and office365.us count as Microsoft 365 links.
- 2026-12-22: App 0.9.1: tabs keep Back/Forward history across restarts and return to their page after a sign-in bounce (src/main/tab-history.js). Cause of the old report: a site's session cookie ends when the app closes, so restored tabs went through sign-in to the home page, which was then saved. Checked in Electron on Linux against a test sign-in site, not against live Freshservice.
- 2026-12-24: Metrics Bar 0.9.1.0 reads numbers from any JSON REST API (GET only, fixed keys encrypted and tied to their server, 30-minute default, 15 at the fastest). Settings are in `metricsApiConnections`, apart from the dashboards, so an older plugin version doesn't reset them; unknown sign-in types are kept and not called, for the same reason when OAuth comes. OAuth is a second PR once Sean names the service (Sean, 2026-12-24). Not tested live.
