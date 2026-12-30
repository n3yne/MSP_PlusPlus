# MSP++ documentation

Welcome. MSP++ is a desktop browser for MSP and ticketing web apps (Freshservice, ConnectWise Manage and ITFlow today). The app itself is a tabbed browser with a side panel; almost every feature comes from a **plugin** you choose to install.

Start with the page that matches what you want to do.

## Using MSP++

| Page | What's in it |
|---|---|
| [Getting started](getting-started.md) | Installing on Windows, the first-start plugin picker, signing in |
| [The browser](browser.md) | Tabs, sign-in profiles, the address bar, the command palette, zoom, find, downloads, passkeys, links from other apps |
| [The side panel](side-panel.md) | The panel beside the page: its tabs, split view, a second panel and Customize Layout |
| [Settings](settings.md) | The Settings pages (General, Tabs & Windows, Side Panel, Sign-In & Permissions, Updates, Backup & Help), sign-in profiles, themes, tab colours, notification sounds, links from other apps, moving settings to another PC (with an encrypted backup) |
| [Updates and notifications](updates-and-notifications.md) | The bell, notification sounds, automatic updates, alerts |
| [Keyboard shortcuts](keyboard-shortcuts.md) | Every shortcut in one table |
| [Troubleshooting](troubleshooting.md) | Common problems and fixes |

## Plugins

[**All plugins**](plugins/README.md) lists every plugin by category and explains how to install, update and remove them. [Plugin repositories](plugin-repositories.md) adds plugins from other developers. [Plugin release stages](plugin-release-stages.md) explains the pre-alpha, alpha, beta and RC badges and how to choose which updates you get. Each plugin has its own page:

- **Sites:** [Freshservice](plugins/freshservice.md) · [ConnectWise Manage](plugins/connectwise-manage.md) · [ITFlow](plugins/itflow.md)
- **Tickets:** [Quick Actions](plugins/quick-actions.md) · [Recent Tickets](plugins/recent-tickets.md) · [SLA Countdown](plugins/sla-countdown.md) · [Ticket Notifications](plugins/ticket-notifications.md) · [Ticket Search](plugins/ticket-search.md) · [Work Queue](plugins/work-queue.md)
- **Notes & Replies:** [Note Backup](plugins/note-backup.md) · [Canned Responses](plugins/canned-responses.md)
- **Time & Reminders:** [Time Tracker](plugins/time-tracker.md) · [Follow-up Reminders](plugins/follow-ups.md)
- **AI:** [AI Features](plugins/ai-features.md) · [AI Assistant](plugins/ai-assistant.md)
- **Tabs & Toolbars:** [Bookmarks Bar](plugins/bookmarks-bar.md) · [Metrics Bar](plugins/metrics-bar.md) ([REST APIs](plugins/metrics-bar-rest-api.md)) · [Tree Style Tabs](plugins/tree-tabs.md)
- **Security:** [Password Vault](plugins/password-vault.md)

## Reference

| Page | What's in it |
|---|---|
| [Files and folders](data-files.md) | Every file MSP++ and its plugins read or write: what to back up |
| [Building from source](building.md) | Running, testing and packaging the app; how releases are made |
| [Privacy policy](privacy.md) | What MSP++ stores and sends, and where |
| [Microsoft Store build](microsoft-store.md) | The MSIX package, what changes in the Store copy, Store policy notes, submitting |
| [Plugin development guide](plugins.md) | Writing your own plugin: the manifest and the full API |
| [Site plugins](sites.md) | Adding support for another ticketing site |
| [Example plugin](example-plugin/) | A small annotated plugin to copy |
| [To-do list](../TODO.md) | Planned features and fixes, things to test, and ideas under consideration |
| [Project history](project-history.md) | Log of past decisions and merged pull requests |

## How these pages fit together

Each page covers one thing and links to the others where they meet. Plugin pages share the same layout: what the plugin does, how to use it, its settings, where it keeps its data, and what it can't do yet. Features that need the Freshservice API point to [Freshservice → API](plugins/freshservice.md#the-freshservice-api) for setup rather than repeating it.
