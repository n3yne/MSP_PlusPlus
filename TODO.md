# MSP++ to-do list

Features and fixes to work on next. Tick a box when it's done (or delete the line once it has shipped in a release), and add new ideas and bugs to the right section as they come up.

Outside of pressing bug fixes, items are picked up one at a time. Each idea has a one-line reason; delete any that stop making sense.

Ground rules for new work: the core app stays site-agnostic, features go in plugins, and every new or changed plugin gets its page in [docs/plugins/](docs/plugins/README.md).

## Testing on Windows

Most of the app has only been run through automated tests and the Linux dev build. These need a real Windows PC and a real account.

- [ ] Copilot website **Send Automatically** (AI Features 0.8.7.1, hands-off mode through DevTools input). Earlier attempts failed live.
- [ ] Password Vault auto-fill (0.8.8.1), including Microsoft's two-step sign-in (email page, then password page).
- [ ] Password Vault **Windows Hello** unlock, and what happens after a Windows Hello PIN reset.
- [ ] Password Vault **security key (YubiKey)** unlock: add two keys, unlock at app start with the key and PIN only, re-prompt with a key, remove a key, change master password (keys are removed), and a key from another vendor. Needs a real FIDO2 key with `hmac-secret`.
- [ ] Windows device sign-on (the Copilot error 53000 fix). Sign-in has worked once; check it still works after a restart and on a second PC.
- [ ] Installer: "just me" and "all users" installs, then an automatic update from one version to the next.
- [ ] Passkey sign-in and the account chooser.
- [ ] **Sign-in profiles** (app 0.8.13): two accounts on the same site in different profiles, the Temporary profile (`Ctrl+Shift+N`), Reopen in Profile, pop-outs staying in their profile, device sign-on turned off in one profile, and deleting a profile.
- [ ] Freshservice **Alias Host** (a custom portal address that points at `yourcompany.freshservice.com`): pages, sign-in, API features.
- [ ] ConnectWise Manage **Custom URL**: Chrome user agent, sign-in pop-ups, note sync.
- [ ] **Tray and Startup** (app 0.8.13): close to tray, tray menu, start with Windows and start hidden, in the installer, portable and Store builds (the Store startup task most of all).
- [ ] General settings **Middle-Click Opens Links in Background** and **Keep Pop-Out Windows on Top**, plus Bookmarks Bar's own middle-click setting.
- [ ] First-run "Choose your plugins" dialog, and installing, updating and removing plugins from the directory.
- [ ] Each plugin, live, at least once. None of these has been tried against a real site yet:
  - [ ] Freshservice (note sync, Copy Ticket Link, ticket hover preview)
  - [ ] ConnectWise Manage (note sync, CW++ note import, API: search, previews, quick actions, time entries)
  - [ ] Note Backup (including formatting, pictures and the signature with Freshservice, 0.8.12.1)
  - [ ] Canned Responses
  - [ ] Quick Actions
  - [ ] Recent Tickets
  - [ ] SLA Countdown
  - [ ] Ticket Notifications
  - [ ] Ticket Search
  - [ ] Time Tracker (Freshservice logging, ConnectWise fill-in, daily summary, Freshservice timer sync 0.8.12.1, live pick-up 0.8.12.2, today-only timers: Freshservice 0.8.13.0)
  - [ ] Follow-up Reminders
  - [ ] Bookmarks Bar
  - [ ] Tree Style Tabs
  - [ ] Metrics Bar (API queries have been tried; dashboard reading and weekly targets haven't)
  - [ ] AI Features and AI Assistant (through the Copilot website until the Azure app registration is ready)
  - [ ] Password Vault

## Next up

- [x] **Code audit of everything since 0.8.2.** Done in the 24 November audit; fixes in #93 and #94.
- [x] **Fix: Quick Actions "Set Ticket Status: …" palette items never appear.** The plugin registered its `Ctrl+K` provider with the id `quick-actions.set`, but the core only accepts letters, digits, `-` and `_` in provider ids, so the call threw. Renamed to `quick-actions-set` in Quick Actions 0.8.10.2 (no app change). No other plugin in the repo has a bad provider id (a test now checks them all), so the second console message probably came from an older installed plugin; check the console again after updating.
- [x] **Require a reviewer on the `plugin-directory` environment.** Done: plugin publishes now wait for approval.

## Fixes and gaps

- [x] **show custom ticket statuses everywhere.** Done in Freshservice 0.8.8.7: one shared status list (`ticket-statuses`), unnamed statuses show as "Status 7" instead of blank, and a **Ticket Statuses** box in Settings → Freshservice names them ([Ticket statuses](docs/plugins/freshservice.md#ticket-statuses)).
- [x] **choose which statuses pause the SLA countdown.** Done in Freshservice 0.8.8.8: a **Stops SLA** box for each status in Settings → Freshservice → Ticket Statuses; until one is changed, SLA Countdown still guesses by name ([Which statuses stop the SLA clock](docs/plugins/freshservice.md#which-statuses-stop-the-sla-clock)).
- [x] **include saved notes in Export Settings (optional).** Done in app 0.8.13 with Note Backup 0.8.12.0: an **Include saved notes** box next to Export Settings, merged in on import without replacing anything ([Move settings to another PC](docs/settings.md#move-settings-to-another-pc)).
- [x] **Password Vault auto-fill inside frames.** Done in Password Vault 0.8.12.0: a frame whose own site matches the entry is filled, never the page around it ([Auto-fill](docs/plugins/password-vault.md#auto-fill)).
- [x] **Password Vault import from CSV.** Done in Password Vault 0.8.12.1: Bitwarden, KeePass, KeePassXC, Chrome, Edge and Firefox CSV exports (and other CSVs with usual column names), with a preview before anything is added, duplicates left out and an option to delete the CSV afterwards ([Import from CSV](docs/plugins/password-vault.md#import-from-csv)).
- [x] **Bookmarks Bar folders and import from Chrome or Edge.** Done in Bookmarks Bar 0.8.12.0: folders (up to 8 deep) that open as menus on the bar, room for 2,000 bookmarks and folders, and **Import** for each Chrome and Edge profile on the PC or from any browser's exported bookmarks file ([Folders](docs/plugins/bookmarks-bar.md#folders), [Import](docs/plugins/bookmarks-bar.md#import-from-chrome-or-edge)).
- [x] **a log file and a "Copy diagnostics" button.** Done in app 0.8.13: a rolling, redacted log in `DATA\logs\` and **Copy Diagnostics** / **Open Log Folder** in Settings → General → Troubleshooting and the Help menu ([Troubleshooting](docs/troubleshooting.md#reporting-a-problem)).
- [x] **an end-to-end smoke test** on the Windows CI runner. Done: `scripts/smoke-test.js` starts the packed app with every plugin in `plugins/`, opens Settings, checks each plugin loaded and fails on any error in the log file ([Smoke test](docs/building.md#smoke-test)). It found and fixed a "MaxListenersExceededWarning" in Settings (a dozen plugins each adding a settings-changed listener). It drives the app through Chromium's debugging port instead of Playwright, so no new packages.

## Feature ideas

- [x] **ConnectWise Manage API support.** Done in ConnectWise Manage 0.8.12.0 (with Quick Actions, Ticket Search, Time Tracker and Recent Tickets 0.8.12.0): optional API keys bring Ticket Search, hover previews, Quick Actions, real time entries and API reading for AI Summarize to ConnectWise, calling the API only when you do something ([API](docs/plugins/connectwise-manage.md#api)). Untested against a live ConnectWise yet.
- [ ] **ConnectWise SLA Countdown, Ticket Notifications and Metrics Bar.** Still Freshservice only. They poll on a timer, so they need a careful look at ConnectWise's rate limits first, and SLA due times have to be worked out from the ticket's SLA fields.
- [x] **run in the system tray and start with Windows** (core, off by default). Done in app 0.8.13: **Keep Running in the Tray**, **Start with Windows** and **Start Hidden in the Tray** in Settings → General → Tray and Startup, using the Windows startup list for the installer and portable app and a startup task for the Store app ([Tray and startup](docs/settings.md#tray-and-startup)). Untested on Windows yet.
- [x] **separate sign-in profiles per tab** (core). Done in app 0.8.13: named, coloured profiles in Settings → General → Sign-In Profiles plus a built-in Temporary profile (`Ctrl+Shift+N`), picked per tab from the **▾** beside **+** or a tab's **Reopen in Profile…**; links, popups and pop-outs stay in their tab's profile, and device sign-on can be turned off per profile ([Sign-in profiles](docs/browser.md#sign-in-profiles)).
- [ ] **Ticket Watchlist plugin.** Pin any ticket (not just ones assigned to you) and get alerted when it changes; useful for escalations, tickets you've handed over, and ones a customer is chasing.
- [ ] **Customer Context plugin.** A side panel tab showing the requester's company, other open tickets from the same company, and their assets, so the history is in view without searching.
- [x] **Canned Responses text expander.** Done in Canned Responses 0.8.12.0: give a reply a trigger such as `;vpn` and typing it in a text box on a ticket site (or any page, if turned on) swaps it for the reply, placeholders filled ([Text expander](docs/plugins/canned-responses.md#text-expander)). Untested live yet.
- [ ] **Screenshot to note.** Capture the page or a region and paste it into the ticket note in one step, for evidence and handover notes.
- [x] **search across saved notes.** Done in Note Backup 0.8.12.2: the Notes tab search now matches every word in any order across all drafts and snapshots, shows the date and highlights matches, and opens a snapshot in the restore view ([Searching your notes](docs/plugins/note-backup.md#searching-your-notes)).
- [x] **timesheet export from Time Tracker.** A CSV of the daily or weekly summary for timesheets and billing checks.
- [ ] **Microsoft 365 tenant management plugin (GDAP).** Run PowerShell tasks against a customer's Microsoft 365 tenant from MSP++ (reset a password, check a mailbox, add someone to a Team) without signing in to each tenant separately. It would use the partner's GDAP relationships through Partner Center delegated access: sign in once as the partner technician, pick the customer, and run Exchange Online, Microsoft Graph and Teams PowerShell modules against that tenant. Needs the partner's own Entra app registration (multi-tenant, consented in each customer tenant), the right GDAP roles granted to the technician's security group (such as Exchange Administrator, User Administrator, Teams Administrator), and the PowerShell modules installed on the PC. Sensible start: a fixed list of common tasks with a preview before anything changes, and a log of what was run in which tenant.
- [ ] **more site plugins.** Halo PSA, Autotask, and documentation tools like Hudu or IT Glue would grow MSP++ beyond Freshservice and ConnectWise; [Site plugins](docs/sites.md) explains how to add one.

## Waiting on others

- [ ] **Azure app registration** (waiting on the Azure admin). Unlocks the official Azure OpenAI and Microsoft 365 Copilot API for AI Features and AI Assistant, instead of the Copilot website. See [AI providers](docs/plugins/ai-providers.md).
- [ ] **Code signing**, when a more finished release is ready. The free [SignPath Foundation](https://signpath.org/) program for open-source projects is the likely route; it wants a project with some verifiable reputation first. Until then Windows SmartScreen warns on first install.
