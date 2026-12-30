<p align="center"><img src="assets/icon.svg" alt="MSP++ icon" width="128"></p>

# MSP++

A desktop browser for MSP and ticketing web apps (Freshservice, ConnectWise Manage and ITFlow today). It wraps the sites you already use in tabs and adds a side panel, a note editor that never loses your work, live note sync, AI help, ticket tools and quality-of-life browser features on top.

**Status: public beta.** MSP++ is still before 1.0, so expect bugs and changes, and [tell us what breaks](#feedback-and-problems). The newest release is on the [Releases page](https://github.com/n3yne/MSP_PlusPlus/releases/latest).

MSP++ is an independent project. It is not affiliated with, endorsed by or supported by Freshworks (Freshservice), ConnectWise or ITFlow. Product names are trademarks of their owners.

## Which sites work

| Site | Support |
|---|---|
| Freshservice | The main focus. Most ticket tools need your [Freshservice API key](docs/plugins/freshservice.md#the-freshservice-api). Plugin is in **Beta**. |
| ConnectWise Manage | **Alpha**. Fewer tools, and the API features haven't been tried against a live server. |
| ITFlow | **Alpha**. Not yet tried against a live server. |

> MSP++ was called **Freshservice++** before 0.6.0. Your settings, notes and sign-ins carry over: the app keeps using the existing Freshservice++ data folder.

**📖 [Read the documentation](docs/README.md)**

---

## Highlights

- **A browser built for tickets** – Tabs that come back after a restart, an address bar that opens `12345` or `CW-12345` as a ticket, a `Ctrl+K` command palette, per-site zoom and tab colours, passkey sign-in, and ticket links from Teams and Outlook if you make it your default browser. [More](docs/browser.md)
- **Notes that are hard to lose** – A Notes tab that saves as you type, keeps snapshots, and syncs live with the site's note editor. [Note Backup](docs/plugins/note-backup.md)
- **Ticket tools** – Search tickets, change status and assignee in one click, count down to SLA deadlines, work your tickets top to bottom from a ranked queue, send a saved reply to tickets ticked in the Freshservice list, and get a desktop alert when a ticket you're assigned or watching gets a reply, with a sound you choose. [Ticket plugins](docs/plugins/README.md#tickets) · [Canned Responses](docs/plugins/canned-responses.md) · [Sounds](docs/updates-and-notifications.md#notification-sounds)
- **Time and reminders** – A timer per ticket that logs time entries, and follow-up reminders. [Time Tracker](docs/plugins/time-tracker.md) · [Follow-up Reminders](docs/plugins/follow-ups.md)
- **AI** – Rewrite notes, summarise tickets, ask questions answered from your knowledge base, and chat with an assistant that looks up tickets, people and assets, through an AI API or the Copilot website (with Windows device sign-on for company PCs). The assistant can also search the web if you turn that on. [AI Features](docs/plugins/ai-features.md) · [AI Assistant](docs/plugins/ai-assistant.md)
- **Passwords at hand** – An encrypted password vault in the side panel, with Windows Hello and security key (YubiKey) unlock, auto-fill and import from other password managers. [Password Vault](docs/plugins/password-vault.md)
- **Your numbers in view** – Live dashboard figures, Freshservice ticket counts or numbers from any REST API, in a bar or a side panel tab, with weekly targets. [Metrics Bar](docs/plugins/metrics-bar.md)
- **Easy to move** – Export your settings, plugins and data, then restore them on a new PC from the first-start screen, with the file encrypted and your API keys included if you like. [Moving to another PC](docs/settings.md#move-settings-to-another-pc)
- **Only what you need** – The app is a browser with a side panel; notes, ticket tools, AI and the rest are plugins you pick from the built-in plugin directory. Most are still Beta or Alpha. [All plugins](docs/plugins/README.md)

## Add features with plugins

Install, update, turn off or remove plugins under **Settings → Plugins**; **Browse** lists the built-in [plugin directory](docs/plugins/README.md).

You can also write your own, including support for another ticketing site, and load it with **Import Folder** or **Import Plugin File**. See the [plugin development guide](docs/plugins.md), [site plugins](docs/sites.md) and the [example plugin](docs/example-plugin/).

## Get started

You need Windows 10 or 11.

1. **Install from the [Microsoft Store](https://apps.microsoft.com/detail/9NVJX5HK84G2)** (recommended). Microsoft signs that copy and the Store keeps it updated.
2. On first start, choose your site (Freshservice, ConnectWise Manage or ITFlow) and any plugins.
3. Set your **Home URL** in Settings (`Ctrl+,`) and sign in.

Full steps: [Getting started](docs/getting-started.md).

[Releases](https://github.com/n3yne/MSP_PlusPlus/releases) also has a Windows installer and a portable `.exe`. These are **not code-signed**, so Windows SmartScreen warns about them and Microsoft Defender may flag them. Releases carry an unsigned Apple Silicon `.dmg` too, which macOS may block; Windows is the main platform.

## Your data and safety

- MSP++ has no servers or accounts of its own and sends no analytics or telemetry. It talks to the sites you open, the APIs and AI services you set up, GitHub (plugins and updates), Microsoft sign-in and the Microsoft Store. See the [privacy policy](docs/privacy.md).
- API keys are stored encrypted with Windows or macOS protection, and the Password Vault is encrypted with your master password. **Note backups, chats and logs are ordinary files** on your PC and can contain ticket details.
- API features act with your own key and its permissions.
- Plugins run with the same access as the app. The built-in directory is published from this repository and each download is checked against its SHA-256. Only import a plugin file from somewhere else if you trust its author.
- AI is off until you install an AI plugin and set up a provider. What you ask it to work on is sent to that provider, so check your company's and clients' rules first.

## Feedback and problems

[Open an issue](https://github.com/n3yne/MSP_PlusPlus/issues) for bugs, ideas and questions. Say what you did and what happened, and paste **Copy Diagnostics** (Settings → Backup & Help → Troubleshooting). Issues are public: remove company, client and ticket details before posting. See [Troubleshooting](docs/troubleshooting.md).

## Documentation

| | |
|---|---|
| **Using MSP++** | [Getting started](docs/getting-started.md) · [The browser](docs/browser.md) · [The side panel](docs/side-panel.md) · [Settings](docs/settings.md) · [Updates and notifications](docs/updates-and-notifications.md) · [Keyboard shortcuts](docs/keyboard-shortcuts.md) · [Troubleshooting](docs/troubleshooting.md) |
| **Plugins** | [All plugins](docs/plugins/README.md), with a page for each |
| **Reference** | [Files and folders](docs/data-files.md) · [Building from source](docs/building.md) |
| **Developers** | [Plugin development guide](docs/plugins.md) · [Site plugins](docs/sites.md) · [Example plugin](docs/example-plugin/) · [To-do list](TODO.md) |

## Build from source

```bash
npm install
npm start      # run
npm run lint   # lint
npm test       # tests
npm run build  # Windows installer and portable .exe in dist/
```

Details, the macOS build and how releases are made: [Building from source](docs/building.md).

Needs Node.js 22.22 or later.

## License

[GNU General Public License v3](LICENSE).
