# All plugins

[Docs home](../README.md) › All plugins

MSP++ comes with no plugins built in. Every feature below installs from the **plugin directory** under **Settings → Plugins → Browse**. Install only what you use.

The **Stage** column says how finished each plugin is: **Stable** is ready for everyday use, **Beta** is finished but still being tested, and **Alpha** works but expect bugs. MSP++ updates plugins automatically only when the new version is **Beta or better** (you can change that). See [Plugin release stages](../plugin-release-stages.md).

## By category

### Sites

A site plugin teaches MSP++ about a ticketing site: how to find the ticket number, where the note editor is, and how to use the site's API. Install at least one.

| Plugin | Stage | What it does | Needs |
|---|---|---|---|
| [Freshservice](freshservice.md) | Beta | Ticket detection, note sync and the Freshservice API that many plugins use | – |
| [ITFlow](itflow.md) | Alpha | Ticket detection, note sync, search and quick actions for your own ITFlow server | – |
| [ConnectWise Manage](connectwise-manage.md) | Alpha | Ticket detection and note sync for ConnectWise Manage, including your own server; optional API keys for search, previews, quick actions and time entries | – |

### Tickets

| Plugin | Stage | What it does | Needs |
|---|---|---|---|
| [Quick Actions](quick-actions.md) | Beta | ⚡ Actions tab: change status, priority, group and agent without the ticket form | Freshservice API, ConnectWise Manage API or ITFlow |
| [Recent Tickets](recent-tickets.md) | Beta | 🕘 Recent tab: tickets you've viewed lately, on any site | – |
| [SLA Countdown](sla-countdown.md) | Beta | Time left to first response and resolution, on tabs and in an ⏱ SLA tab | Freshservice API |
| [Ticket Notifications](ticket-notifications.md) | Beta | Desktop alert when a ticket assigned to you or watched gets a reply | Freshservice API |
| [Ticket Search](ticket-search.md) | Beta | 🔎 Search tab: find tickets by number, subject or requester | Freshservice API |
| [Work Queue](work-queue.md) | Beta | Your open tickets in the order to work them, in a 📌 Queue tab, with optional AI sorting | Freshservice API |

### Notes & Replies

| Plugin | Stage | What it does | Needs |
|---|---|---|---|
| [Note Backup](note-backup.md) | Beta | 📋 Notes tab: draft notes with autosave, snapshots, templates and live sync | a site plugin, for sync |
| [Canned Responses](canned-responses.md) | Beta | 💬 Replies tab: saved replies with placeholders | a site plugin for inserting |

### Time & Reminders

| Plugin | Stage | What it does | Needs |
|---|---|---|---|
| [Time Tracker](time-tracker.md) | Beta | ⏱ Time tab: a timer per ticket that logs time entries | Freshservice API or ConnectWise to log |
| [Follow-up Reminders](follow-ups.md) | Beta | ⏰ Follow-ups tab: be reminded about a ticket later | – |

### AI

| Plugin | Stage | What it does | Needs |
|---|---|---|---|
| [AI Features](ai-features.md) | Beta | ✨ Suggest and 📋 Summarize buttons in the Notes tab | an AI provider, Note Backup |
| [AI Assistant](ai-assistant.md) | Alpha | 🤖 Assistant tab: a general AI chat that looks up tickets, people and assets in Freshservice to answer questions (read-only) | AI Features, Freshservice API |

### Tabs & Toolbars

| Plugin | Stage | What it does | Needs |
|---|---|---|---|
| [Bookmarks Bar](bookmarks-bar.md) | Stable | A row of bookmarks and folders under the address bar, with import from Chrome or Edge | – |
| [Metrics Bar](metrics-bar.md) | Beta | Live numbers from dashboards, Freshservice counts or [REST APIs](metrics-bar-rest-api.md) above the tab bar or in a side panel tab | – |
| [Tree Style Tabs](tree-tabs.md) | Beta | 🌲 Tree tab: your tabs as a tree with groups | – |

### Security

| Plugin | Stage | What it does | Needs |
|---|---|---|---|
| [Password Vault](password-vault.md) | Beta | 🔑 Vault tab: your passwords, encrypted with a master password, with Windows Hello, auto-fill and CSV import | – |

## Installing and managing plugins

All of this is under **Settings → Plugins**.

- **Install** – Open **Browse**, find a plugin and click **Install**. Plugins it needs are installed with it. Restart to load it (**Restart Now**).
- **Turn off** – Untick a plugin in the Installed list, or use the **Enabled** switch at the top of its settings tab. Its settings and data are kept.
- **Remove** – Click **Remove**. Its saved data is kept unless you tick **Also delete its saved data**. Removing a plugin that another one needs warns you first.
- **Import** – **Import Plugin File** installs a `.mspplugin` package; **Import Folder** installs a plugin folder. Importing a plugin that's already installed replaces it. Imported plugins show an **Imported** badge.
- **Filter** – The lists are grouped by category (click a heading to collapse it), with an All / On / Off filter.

Every install, update and removal happens at the next start, because a running plugin can't be unloaded.

### Updates

MSP++ checks the directory 30 seconds after it starts, then once a day, or when you click **Check Now**. When updates are waiting you get a count on Plugins and Browse, an **Update All** button and a notification. Turn on **Install Plugin Updates Automatically** to download them without asking.

Plugins can be marked **pre-alpha**, **alpha**, **beta** or **RC** when they're not finished yet, shown as a coloured badge. **Update Plugins To** (beta or better by default) decides which of those updates you're offered. See [Plugin release stages](../plugin-release-stages.md).

### Stay on a version

*MSP++ 0.9.4 and later.* Tick **Stay on this version** to keep a plugin as it is, for example when a new version causes you trouble. The box is in the plugin's settings tab and on its card in **Browse**. While it's ticked, newer versions aren't counted, announced, included in **Update All** or installed automatically, and an update already downloaded and waiting for restart is called off. **Update Anyway** next to it installs the newest version when you want it. The box stays ticked afterwards, so the plugin then stays on that newer version.

To go back to an older version, click **Import Plugin File** and pick the older `.mspplugin` package. The confirmation has a **Stay on this version** box, already ticked when the file is older than what you have or what's in the directory, so the newer version isn't put straight back. The older packages are on the [plugin directory release](https://github.com/n3yne/MSP_PlusPlus/releases/tag/plugin-directory).

The choice is kept on this PC only (it isn't part of **Export Settings**), and removing the plugin forgets it.

Each download is checked against the size and SHA-256 listed in the directory before it's unpacked.

Plugin versions match the app release they belong to. A fix to a plugin between app releases gets a fourth number, so `0.8.7.1` is a fix to the plugin that came with MSP++ 0.8.7. Those need MSP++ 0.8.7 or later: older copies don't see them in Browse until the app is updated. See [Plugin version numbers](../plugins.md#plugin-version-numbers).

### Where plugins and their data live

Plugin code goes in `installed-plugins\<id>\` and each plugin's data in `plugins\<id>\`, both in the [data folder](../data-files.md#the-data-folder). Some plugins keep their settings in `settings.json` instead. Each plugin page has a **Data** section, and [Files and folders](../data-files.md) lists everything.

## Plugins from other developers

From app 0.9.4 you can add other developers' repositories in **Settings → Plugins → Browse**. MSP++ doesn't check their plugins: see [Plugin repositories](../plugin-repositories.md).

## Writing your own

See the [Plugin development guide](../plugins.md) and, for a new ticketing site, [Site plugins](../sites.md).
