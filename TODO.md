# MSP++ to-do list

Features and fixes to work on next. Delete a line once it has shipped (shipped work is recorded in [docs/project-history.md](docs/project-history.md) and the plugin pages in [docs/plugins/](docs/plugins/README.md)), and add new ideas and bugs to the right section as they come up.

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
- [ ] Tabs & Windows settings **Middle-Click Opens Links in Background** and **Keep Pop-Out Windows on Top**, plus Bookmarks Bar's own middle-click setting.
- [ ] First-run "Choose your plugins" dialog, and installing, updating and removing plugins from the directory.
- [ ] **Settings pages** (app 0.8.18): the left list (App and Plugins headings, dimmed turned-off plugins), each of the six pages, every setting still saving, the in-page links (Bookmarks Bar, Updates), and the old open-at targets (profile menu "Manage Profiles", Ctrl+K commands, plugin notices).
- [ ] **Customize Layout** (app 0.8.17): open it from Ctrl+K, Settings and the tab menu; drag tabs between panels and halves, reorder the bar items, Swap Sides, Reset, Cancel and Done; the layout after a restart.
- [ ] **Two side panels** (app 0.8.17): Move Tab to Left/Right Panel, each panel's split and width kept after a restart, narrow window folding, your old top/bottom layout after upgrading.
- [ ] **Side panel on the left** (app 0.8.17): Settings position, Ctrl+K command, drag-resize from the left edge, the hide/show button, ticket hover cards.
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

Nothing queued. Pick the next item from Feature ideas.

- [ ] **AI Assistant attachments.** Text files are in (AI Assistant 0.8.14.1) and long Copilot website requests are split into parts (0.8.14.2, hands-off mode only). Pictures and Office/PDF uploads on the Copilot website are in (0.8.14.3, untested live; also test whether your Copilot account allows uploads at all). Next: pictures on Azure OpenAI, OpenAI and Anthropic. Plan: project file `ai-attachments/plan.md`. Test live: attach a .log and an .eml, paste a file, drop a file, attach a screenshot and a PDF on the Copilot website; ask a long question on the Copilot website with Send Automatically on and check it goes in 2 or 3 parts.

## Fixes and gaps

No open fixes right now.

## Feature ideas

- [ ] **ConnectWise SLA Countdown, Ticket Notifications and Metrics Bar.** Still Freshservice only. They poll on a timer, so they need a careful look at ConnectWise's rate limits first, and SLA due times have to be worked out from the ticket's SLA fields.
- [ ] **Ticket Watchlist plugin.** Pin any ticket (not just ones assigned to you) and get alerted when it changes; useful for escalations, tickets you've handed over, and ones a customer is chasing.
- [ ] **Customer Context plugin.** A side panel tab showing the requester's company, other open tickets from the same company, and their assets, so the history is in view without searching.
- [ ] **Screenshot to note.** Capture the page or a region and paste it into the ticket note in one step, for evidence and handover notes.
- [ ] **Microsoft 365 tenant management plugin (GDAP).** Run PowerShell tasks against a customer's Microsoft 365 tenant from MSP++ (reset a password, check a mailbox, add someone to a Team) without signing in to each tenant separately. It would use the partner's GDAP relationships through Partner Center delegated access: sign in once as the partner technician, pick the customer, and run Exchange Online, Microsoft Graph and Teams PowerShell modules against that tenant. Needs the partner's own Entra app registration (multi-tenant, consented in each customer tenant), the right GDAP roles granted to the technician's security group (such as Exchange Administrator, User Administrator, Teams Administrator), and the PowerShell modules installed on the PC. Sensible start: a fixed list of common tasks with a preview before anything changes, and a log of what was run in which tenant.
- [ ] **more site plugins.** Halo PSA, Autotask, and documentation tools like Hudu or IT Glue would grow MSP++ beyond Freshservice and ConnectWise; [Site plugins](docs/sites.md) explains how to add one.

## Waiting on others

- [ ] **Azure app registration** (waiting on the Azure admin). Unlocks the official Azure OpenAI and Microsoft 365 Copilot API for AI Features and AI Assistant, instead of the Copilot website. See [AI providers](docs/plugins/ai-providers.md).
- [ ] **Code signing**, when a more finished release is ready. The free [SignPath Foundation](https://signpath.org/) program for open-source projects is the likely route; it wants a project with some verifiable reputation first. Until then Windows SmartScreen warns on first install.
