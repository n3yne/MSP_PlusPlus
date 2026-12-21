# MSP++ to-do list

Features and fixes to work on next. Delete a line once it has shipped (shipped work is recorded in [docs/project-history.md](docs/project-history.md) and the plugin pages in [docs/plugins/](docs/plugins/README.md)), and add new ideas and bugs to the right section as they come up.

Outside of pressing bug fixes, items are picked up one at a time. Each idea has a one-line reason; delete any that stop making sense.

Ground rules for new work: the core app stays site-agnostic, features go in plugins, and every new or changed plugin gets its page in [docs/plugins/](docs/plugins/README.md).

## Testing on Windows

Most of the app has only been run through automated tests and the Linux dev build. These need a real Windows PC and a real account.

- [ ] **Sign-in profiles** (app 0.8.13): two accounts on the same site in different profiles, the Temporary profile (`Ctrl+Shift+N`), Reopen in Profile, pop-outs staying in their profile, device sign-on turned off in one profile, and deleting a profile.
- [ ] ConnectWise Manage **Custom URL**: Chrome user agent, sign-in pop-ups, note sync.
- [ ] **Tray and Startup** (app 0.8.13): close to tray, tray menu, start with Windows and start hidden, in the installer, portable and Store builds (the Store startup task most of all).
- [ ] **API features behind a proxy or TLS inspection** (app 0.9.0, `api.fetch`): Freshservice (ticket preview, time entry, and a wrong key still shows the 401 message without hanging), ConnectWise ticket lookup, AI Features (Azure OpenAI Suggest/Summarize, AI Assistant with a picture), Note Backup pasting a picture the page couldn't copy. Then the same behind a proxy (Windows "Use a proxy server", or Fiddler with its root certificate trusted).
- [ ] **Settings pages** (app 0.8.18): the left list (App and Plugins headings, dimmed turned-off plugins), each of the six pages, every setting still saving, the in-page links (Bookmarks Bar, Updates), and the old open-at targets (profile menu "Manage Profiles", Ctrl+K commands, plugin notices).
- [ ] **Metrics Bar profile choice** (app 0.8.13 and later, Metrics Bar 0.8.14): set **Read the dashboard with profile** to a profile you signed in to a private dashboard with, and check the bar, **Test selectors** and **+ Add Field** all read it; delete that profile and check it falls back to Default.
- [ ] **Sleep and lock pause** (app 0.8.20 and later): Time Tracker pauses timers when the PC sleeps (and stops a synced Freshservice timer once back online), and leaves them paused on wake. With the setting off, the clock leaves out the time asleep. Also check the Metrics Bar, SLA Countdown and Ticket Notifications don't read the site while the screen is locked or the PC is asleep, and catch up once on unlock or wake.
- [ ] **Customize Layout and the second side panel** (app 0.8.17): move tabs between the four panes, reorder the bar strip slots, Swap Sides, Reset, Cancel and Done, and the second panel folding into the main one in a narrow window; entry from Ctrl+K, the Edit menu, Settings and the side panel tab menu.
- [ ] **Audit fix areas** (0.9.0 beta): Canned Responses text expander still works after moving to an isolated world; Password Vault removing a security key asks for the master password; Freshservice write calls on a tab with no page host are refused; the credentials in `settings.json` stay out of the file after saving (and still work); a damaged `open-tabs.json`, `tree.json` or Ticket Notifications `state.json` is kept aside and the backup used; a `window.open` image popup only downloads right after a click; the `ai-attachments` folder is empty after a crash and restart.
- [ ] **AI Assistant attachments** (AI Assistant 0.8.14.1 to 0.8.14.4): attach a .log and an .eml, paste a file, drop a file; on the Copilot website attach a screenshot and a PDF (and check your Copilot account allows uploads at all) and ask a long question with Send Automatically on, which should go in 2 or 3 parts; with Azure OpenAI on a vision deployment attach a screenshot (a non-vision deployment should give the clear message). Microsoft 365 Copilot can't take pictures. Plan: project file `ai-attachments/plan.md`.

## Next up

Nothing queued. Pick the next item from Feature ideas.

## Fixes and gaps

No open fixes right now.

## Feature ideas

- [ ] **ConnectWise SLA Countdown, Ticket Notifications and Metrics API queries.** SLA Countdown and Ticket Notifications are still Freshservice only (the ConnectWise plugin has no `ticketSla` provider, and Ticket Notifications requires Freshservice). The Metrics Bar already reads dashboards on any site; only its API ticket counts are Freshservice only. They poll on a timer, so they need a careful look at ConnectWise's rate limits first, and SLA due times have to be worked out from the ticket's SLA fields.
- [ ] **Work Queue plugin.** Read each assigned open ticket and put them in a ranked list by urgency and priority. The list can be sorted by hand (drag) or with AI's help, so the user can work through it top to bottom during the day.
- [ ] **Ticket Watchlist plugin.** Pin any ticket (not just ones assigned to you) and get alerted when it changes; useful for escalations, tickets you've handed over, and ones a customer is chasing.
- [ ] **Customer Context plugin.** A side panel tab showing the requester's company, other open tickets from the same company, and their assets, so the history is in view without searching.
- [ ] **Screenshot to note.** Capture the page or a region and paste it into the ticket note in one step, for evidence and handover notes.
- [ ] **Microsoft 365 tenant management plugin (GDAP).** Run PowerShell tasks against a customer's Microsoft 365 tenant from MSP++ (reset a password, check a mailbox, add someone to a Team) without signing in to each tenant separately. It would use the partner's GDAP relationships through Partner Center delegated access: sign in once as the partner technician, pick the customer, and run Exchange Online, Microsoft Graph and Teams PowerShell modules against that tenant. Needs the partner's own Entra app registration (multi-tenant, consented in each customer tenant), the right GDAP roles granted to the technician's security group (such as Exchange Administrator, User Administrator, Teams Administrator), and the PowerShell modules installed on the PC. Sensible start: a fixed list of common tasks with a preview before anything changes, and a log of what was run in which tenant.
- [ ] **more site plugins.** Halo PSA, Autotask, and documentation tools like Hudu or IT Glue would grow MSP++ beyond Freshservice and ConnectWise; [Site plugins](docs/sites.md) explains how to add one.

## Waiting on others

Nothing right now.
