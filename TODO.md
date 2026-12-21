# MSP++ to-do list

Features and fixes to work on next. Delete a line once it has shipped (shipped work is recorded in [docs/project-history.md](docs/project-history.md) and the plugin pages in [docs/plugins/](docs/plugins/README.md)), and add new ideas and bugs to the right section as they come up.

Outside of pressing bug fixes, items are picked up one at a time. Each idea has a one-line reason; delete any that stop making sense.

Ground rules for new work: the core app stays site-agnostic, features go in plugins, and every new or changed plugin gets its page in [docs/plugins/](docs/plugins/README.md).

## Testing on Windows

Most of the app has only been run through automated tests and the Linux dev build. These need a real Windows PC and a real account.

- [ ] **Sign-in profiles** (app 0.8.13): two accounts on the same site in different profiles, the Temporary profile (`Ctrl+Shift+N`), Reopen in Profile, pop-outs staying in their profile, device sign-on turned off in one profile, and deleting a profile.
- [ ] ConnectWise Manage **Custom URL**: Chrome user agent, sign-in pop-ups, note sync.
- [ ] **Tray and Startup** (app 0.8.13): close to tray, tray menu, start with Windows and start hidden, in the installer, portable and Store builds (the Store startup task most of all).
- [ ] **AI Assistant web search** (AI Assistant 0.8.14.5, AI Features 0.8.14.8): turn on **Let the AI search the web** in Settings → AI Assistant. With Microsoft 365 Copilot, ask "What does error 0x80070005 mean in Windows Update?" and check the answer has web links and a **🌐 Web sources** list; with the 🌐 button off, the same question shouldn't use the web. Ask for a fix for an open ticket and check the sources are vendor pages and the answer still uses the ticket data. Try the Copilot website with 🌐 on and off (the prompt rule only). If IT has turned off **Allow web search in Copilot**, note how it looks. If you have an Azure OpenAI deployment, ask a question that needs a search and check the words shown under the answer hold no names, then see what a blocked or unsupported deployment says. Check "Only use data from MSP++" still lets it search.
- [ ] **API features behind a proxy or TLS inspection** (app 0.9.0, `api.fetch`): Freshservice (ticket preview, time entry, and a wrong key still shows the 401 message without hanging), ConnectWise ticket lookup, AI Features (Azure OpenAI Suggest/Summarize, AI Assistant with a picture), Note Backup pasting a picture the page couldn't copy. Then the same behind a proxy (Windows "Use a proxy server", or Fiddler with its root certificate trusted).
- [ ] **Settings pages** (app 0.8.18): the left list (App and Plugins headings, dimmed turned-off plugins), each of the six pages, every setting still saving, the in-page links (Bookmarks Bar, Updates), and the old open-at targets (profile menu "Manage Profiles", Ctrl+K commands, plugin notices).

## Next up

Nothing queued. Pick the next item from Feature ideas.

- [ ] **AI Assistant attachments.** Text files are in (AI Assistant 0.8.14.1) and long Copilot website requests are split into parts (0.8.14.2, hands-off mode only). Pictures and Office/PDF uploads on the Copilot website are in (0.8.14.3, untested live; also test whether your Copilot account allows uploads at all). Pictures on Azure OpenAI, OpenAI and Anthropic are in (0.8.14.4, untested live; needs a vision-capable deployment). Microsoft 365 Copilot can't take pictures (its API is text only). Optional later: Office/PDF text for the API providers. Plan: project file `ai-attachments/plan.md`. Test live: attach a .log and an .eml, paste a file, drop a file, attach a screenshot and a PDF on the Copilot website; attach a screenshot with Azure OpenAI on a vision deployment (and check a non-vision one gives the clear message); ask a long question on the Copilot website with Send Automatically on and check it goes in 2 or 3 parts.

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

Nothing right now.
