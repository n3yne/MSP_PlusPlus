# Files and folders MSP++ uses

[Docs home](README.md) › Files and folders MSP++ uses

This page lists every file and folder MSP++ reads from or writes to, so you know what to back up, what to exclude from antivirus or cleanup tools, and what is left behind after uninstalling.

**R** means the app reads it, **W** means it writes it, and **D** means it can delete it.

## The data folder

Everything the app keeps lives in one data folder, called **DATA** below.

| OS | Path |
|---|---|
| Windows | `%APPDATA%\msp-pp\` (usually `C:\Users\<you>\AppData\Roaming\msp-pp\`) |
| macOS | `~/Library/Application Support/msp-pp/` |

If the app was used when it was called Freshservice++, it keeps using the old folder: `%APPDATA%\Freshservice++\` or `%APPDATA%\freshservice-pp\` (and the same names on macOS). It picks the old folder when the `msp-pp` folder has no `note-backups` subfolder yet and an old one does. Nothing is moved, so an older build pointed at the same folder still works.

Uninstalling MSP++ leaves the data folder in place.

## App files: `DATA\note-backups\`

The folder is still called `note-backups` from before Note Backup became a plugin.

| File | Access | What it holds |
|---|---|---|
| `settings.json` | R W | All app and plugin settings, including bookmarks and canned responses. Freshservice, ConnectWise Manage and AI API keys are stored encrypted (Windows DPAPI or the macOS keychain, through Electron's `safeStorage`). |
| `open-tabs.json` | R W | Tabs open at close, reopened on the next launch, with each tab's Back/Forward history (page addresses and titles, without sign-in pages) and [sign-in profile](browser.md#sign-in-profiles) (Temporary tabs aren't saved). |
| `main-window-state.json` | R W | Main window size, position and maximized state. |
| `store-check.json` | R W | Microsoft Store version only: when MSP++ last asked the Store about updates, and which version asked. |
| `site-permissions.json` | R W | Saved Allow / Block answers to site permission prompts. Cleared by the reset button in Settings → Sign-In & Permissions. |
| `..\link-handoff.json` (in `DATA\`) | R W | With [Links from Other Apps](settings.md#links-from-other-apps): a fingerprint (hash), time and count of the last link MSP++ sent to your other browser, so it can't bounce back and forth. |
| `..\link-browser.json` (in `DATA\`) | R W | From app 0.9.4: the name of your Windows default browser as last seen at start-up, used by [Links from Other Apps](settings.md#links-from-other-apps) when no **Other Browser** is chosen. |
| `plugins-config.json` | R W | Which plugins are turned on. |
| `..\plugin-start.json` (in `DATA\`) | R W D | From app 0.9.4: written before plugins load and removed once MSP++ has started or is quit normally. If two starts in a row leave it, the next one skips plugins that came from a repository or a file. |
| `settings.json.bak`, `plugins-config.json.bak` | R W | A copy of the file as of the last successful save. Used if the file itself is damaged. |
| `settings.corrupt-<time>.json`, `plugins-config.corrupt-<time>.json` | W | A copy of a damaged settings or plugin file, kept when it couldn't be read (MSP++ then uses the `.bak` copy and says so). |

## Note Backup: `DATA\note-backups\`

| File | Access | What it holds |
|---|---|---|
| `autosave.json` | R W | The latest draft for each ticket. Pictures copied from the site's note editor are stored inside the note. |
| `<ticket>\<timestamp>.html` | R W D | Manual and automatic snapshots, one folder per ticket (Freshservice tickets by number, ConnectWise tickets as `CW-<number>`). Retention cleanup deletes old snapshots and removes ticket folders once they're empty. |
| `editor-state.json` | R W | Whether the note editor was blank when the app closed. |
| `legacy-import.json` | R W | Which ConnectWise Manage++ notes have already been imported. |
| `autosave.json.corrupt-<time>` | W | A copy of `autosave.json`, written only if it couldn't be read. |

## Added notification sounds: `DATA\sounds\`

| File | Access | What it holds |
|---|---|---|
| `<id>.wav`, `.mp3`, `.m4a` | R W D | Sound files you added in Settings → Notifications (copies; the originals aren't touched). |
| `sounds.json`, `sounds.json.bak` | R W | Their names. The `.bak` copy is used if the file is damaged, and the damaged one is kept as `sounds.corrupt-<time>.json`. |

## ConnectWise Manage++ import (read only)

At startup, Note Backup copies notes from ConnectWise Manage++ if it was used on the same computer. It reads `autosave.json` and the ticket folders in:

- `%APPDATA%\connectwise-manage-pp\note-backups\`
- `%APPDATA%\ConnectWise Manage++\note-backups\`

(and the same names under `~/Library/Application Support/` on macOS). These folders are never changed.

## Chrome and Edge bookmarks (read only)

[Bookmarks Bar](plugins/bookmarks-bar.md#import-from-chrome-or-edge) reads these when the Settings window opens (to list the profiles in Settings → Bookmarks Bar) and when you click **Import**:

- `%LOCALAPPDATA%\Google\Chrome\User Data\Local State` and `<profile>\Bookmarks`
- `%LOCALAPPDATA%\Microsoft\Edge\User Data\Local State` and `<profile>\Bookmarks`

(`~/Library/Application Support/Google/Chrome/` and `~/Library/Application Support/Microsoft Edge/` on macOS). `Local State` is read only for the profile names. These files are never changed, and nothing else in those folders (passwords, history, cookies) is opened. A bookmarks file you pick with **Import from a file…** is read once and not kept.

## Plugin data: `DATA\plugins\<plugin-id>\`

Plugins get their own folder through `api.getDataPath()`. It is created the first time a plugin asks for it.

| File | Access | What it holds |
|---|---|---|
| `tree-tabs\tree.json` | R W | The Tree Style Tabs tree. A copy of the last good save is kept as `tree.json.bak`; if the file can't be read it is kept as `tree.corrupt-<time>.json` and the backup is used. |
| `time-tracker\timers.json` | R W | Running and stopped timers (with the Freshservice time entry a synced timer runs), and the log of time logged in the last 90 days (for the daily summary). If it can't be read, it is kept as `timers.json.corrupt-<time>` and a new list is started. |
| `follow-ups\reminders.json` | R W | Follow-up reminders (site, ticket, subject, link, note, when it's due, whether it has gone off). If it can't be read, it is kept as `reminders.json.corrupt-<time>` and a new list is started. |
| `recent-tickets\recent.json` | R W | The Recent Tickets list (site, ticket, subject, link, when it was last viewed, pinned). If it can't be read, it is kept as `recent.json.corrupt-<time>` and a new list is started. |
| `work-queue\queue.json` | R W | The Work Queue's saved order (ticket numbers and the AI's reasons), tickets done for today and the AI providers you agreed to send tickets to. If it can't be read, a copy is kept as `queue.corrupt-<time>.json` and the backup `queue.json.bak` is used. |
| `ai-assistant\chats.json` | R W | [AI Assistant](plugins/ai-assistant.md) chats: open tabs and closed chats kept under **Keep closed chats for**, with their questions, answers and the names of what was looked up. If it can't be read, it is kept as `chats.json.corrupt-<time>` and the Assistant starts with no chats. |
| `ticket-notifications\state.json` | R W | Which tickets and updates have already been seen. A copy of the last good save is kept as `state.json.bak`; if the file can't be read it is kept as `state.corrupt-<time>.json` and the backup is used. |
| `password-vault\vault.json` | R W D | The [Password Vault](plugins/password-vault.md), fully encrypted with your master password. Deleted only by **Delete the vault**. |
| `password-vault\vault.json.bak` | R W D | The vault as it was before the last save, encrypted the same way. |
| `ai-features\m365-token.dat` | R W D | The encrypted Microsoft 365 sign-in. Deleted when you sign out. |

Plugins imported before 0.8 were copied into `DATA\plugins\<plugin-id>\` itself (a folder with a `manifest.json`). Since 0.8.3 the app no longer loads code from here: at start-up it copies such a plugin to `DATA\installed-plugins\<plugin-id>\` and renames the old `manifest.json` to `manifest.json.moved-to-installed-plugins` (R W). The plugin's data stays in this folder.

## Installed plugins: `DATA\installed-plugins\`

Plugins installed from **Settings → Plugins → Browse** (the plugin directory) or imported from a file or folder. Their data stays in `DATA\plugins\<plugin-id>\` above.

| File | Access | What it holds |
|---|---|---|
| `<plugin-id>\` | R W D | The plugin's code, unpacked from its package. Replaced on update, deleted on remove. |
| `registry.json` | R W | Where each installed plugin came from (`directory`, `repository` or `imported`), its version and when it was installed. For a repository plugin, also which repository (and its address) and what it needs. |
| `pending.json` | R W | Installs, updates and removals waiting for the next start. |
| `pins.json` | R W | Plugins set to **Stay on this version** (0.9.4+). |
| `repositories.json` | R W | Plugin repositories from other developers: address, name, public key and the last serial seen (0.9.4+). Added under **Settings → Plugins → Browse → Repositories**; not part of backups. |
| `.pending\<plugin-id>\` | R W D | A downloaded install or update, checked against the directory's SHA-256, waiting for the next start. Moved to `<plugin-id>\` then. |
| `moved-handled.json` | R W | Plugins that used to come with MSP++ and were already offered for reinstalling, so they aren't offered again. |
| `setup.json` | R W | `{ "dontAsk": true }` when **Don't ask again** was ticked on the first-start plugin picker. |

## Browser profile: `DATA\`

Electron (Chromium) keeps the browsing data for the tabs here. This is where your site sign-ins live, so deleting these signs you out of every site. All are read and written by Electron itself:

- `ai-attachments\` – not browser data: temporary copies of files the AI Assistant hands over to the Copilot website when Copilot doesn't take them directly (so you can drag them in). Deleted when the request ends and when MSP++ closes, and the whole folder is cleared when AI Features starts, so a crash doesn't leave them behind past the next start-up.
- `Cookies`, `Network\` – cookies and sign-ins
- `Local Storage\`, `Session Storage\`, `IndexedDB\` – site storage (the Metrics Bar plugin also keeps a few values in Local Storage: the last value of each field, and when each API connection was last called). API keys for its connections are stored encrypted in `settings.json`
- `Cache\`, `Code Cache\`, `GPUCache\` – caches, safe to delete while the app is closed
- `Preferences`, `Crashpad\`, the single-instance lock files and other Chromium housekeeping files
- `Partitions\fspp-m365-auth\` – a separate profile used only by the Microsoft 365 sign-in window
- `Partitions\msp-copilot-web\` – a separate profile used only by the Copilot website window (AI Features, Copilot website provider). Cleared by **Sign out**.
- `Partitions\profile-<id>\` – the sign-ins of each [sign-in profile](browser.md#sign-in-profiles) you add (0.8.13+), laid out like the Default ones above. Deleting a profile in Settings wipes its data at once and removes the folder at the next start. The Temporary profile is kept in memory only and never written here.

## Install and update locations (Windows)

| Location | Access | What it is |
|---|---|---|
| `%LOCALAPPDATA%\Programs\MSP++\` | R W | Installed app, when installed just for you (the default). |
| `C:\Program Files\MSP++\` | R W | Installed app, when installed for everyone on the PC. |
| Start menu and desktop shortcuts | W | Added by the installer. |
| Uninstall entry in the registry (HKCU or HKLM) | W | Added by the installer, so the app shows in Windows Settings → Apps. |
| `%LOCALAPPDATA%\msp-pp-updater\` | R W D | Updates downloaded by the installed app, installed from here when you quit. |
| `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value **MSP++** | R W D | Installed and portable app, with [Start with Windows](settings.md#tray-and-startup) on (0.8.13+). Removed when you turn it off. The Store app uses a startup task in its package instead. |
| `HKCU\Software\MSPPlusPlus`, `HKCU\Software\Classes\MSPPlusPlusURL`, `HKCU\Software\Clients\StartMenuInternet\MSP++`, and value **MSP++** in `HKCU\Software\RegisteredApplications` | R W D | Installed app, with [Links from Other Apps](settings.md#links-from-other-apps) on: lets Windows offer MSP++ as the default browser. Removed when you turn it off (once another browser is the default) or uninstall. |
| `HKLM` and `HKCU` `SOFTWARE\Clients\StartMenuInternet` | R | With that setting on: the list of installed browsers. |
| A temporary folder under `%TEMP%` | R W | The portable `.exe` unpacks itself here each time it starts. |
| `C:\Program Files\WindowsApps\<package>\` | R | Microsoft Store app (read-only, managed by Windows). |
| `%LOCALAPPDATA%\Packages\<package family name>\LocalCache\` | R W D | Microsoft Store app: new files it creates in the data folder land here and are deleted when the Store app is uninstalled. See [Microsoft Store build](microsoft-store.md#the-data-folder-appdata). |

## Files you choose

- **Downloads** and **Save Image As** go wherever you pick in the Save dialog. The download list in the app is kept in memory only and is cleared on restart.
- **Import Plugin** reads the folder you pick.
- **Export Settings** (Settings → Backup & Help) writes a `.json` file where you pick, with the contents of `settings.json` and `plugins-config.json` minus API keys and anything tied to them. With **Encrypt this backup with a password** (app 0.9.3+) the whole file is encrypted (AES-256-GCM, key from the password by scrypt; no readable names or dates), and only then can **Include API keys** add each saved key and the server it is tied to under `credentials`. **Import Settings** reads the file you pick and replaces the settings it contains in `settings.json` (keeping the API keys saved on this PC, and any setting the file doesn't have, such as those of a plugin the exporting PC didn't have) and the plugin on/off choices in `plugins-config.json`. With **Include saved notes** ticked, the file also has the contents of `note-backups\autosave.json` and every snapshot file, under `pluginData`; importing them adds new files and drafts to `note-backups\` and never replaces existing ones (see [Note Backup](plugins/note-backup.md#moving-notes-to-another-pc)). With **Include password vault** ticked, it has `password-vault\vault.json`, still encrypted; importing writes it only on a PC that has no vault (see [Password Vault](plugins/password-vault.md#moving-the-vault-to-another-pc)). From app 0.9.2 the file also lists the installed plugins (name, version, where each came from and whether an API key was saved, never the key) under `pluginDetails`, can hold the open tabs under `openTabs`, and other plugins' data under `pluginData`. With **Include added sounds** ticked (app 0.9.3+), it has the files from `sounds\` under `sounds`; importing adds those not already there.
- **`note-backups\pending-import.json`** (app 0.9.2+) holds data from an import that is added at the next start: open tabs and plugin data, and for a first-run restore your settings and added sounds too. It can contain notes and chats. API keys from an encrypted backup wait there encrypted with Windows' protection (or the macOS keychain), never as plain text. It's renamed to `pending-import.running.json` while being applied and then deleted. If that file is still there at a later start, MSP++ stopped part-way: it's deleted without being tried again, and you're asked to import the backup again.
- **Save an encrypted copy…** ([Password Vault](plugins/password-vault.md)) writes a copy of `vault.json`, still encrypted, where you pick (`msp-pp-vault-<date>.json` in Documents by default).

## Logs: `DATA\logs\`

Since MSP++ 0.8.13.

| File | Access | What it holds |
|---|---|---|
| `msp-plus-plus.log` | R W | The current log: start-up lines, everything the app and its plugins' `main.js` print, warnings and errors from the app's own windows (main window, side panel, Settings, pop-out toolbars), console errors from sites in tabs and windows (at most 20 a minute per site, repeats of the same error once a minute), crashed or unresponsive pages, and unhandled errors. |
| `msp-plus-plus.1.log` … `msp-plus-plus.3.log` | R W D | Older logs. When the current log would pass 1 MB it becomes `.1`, the others move up one and `.3` is deleted, so the logs never use more than about 4 MB. |

Before anything is written, saved API keys and passwords (matched by value), `Authorization` headers, values named like a key, token, secret, password or code in URLs and JSON, sign-in details in URLs and JWTs are replaced with `[redacted]`. Page contents and ticket text aren't logged on purpose, but a site's own error message can include part of a page address. **Copy Diagnostics** reads the last 200 lines; **Open Log Folder** opens this folder (both in Settings → Backup & Help → Troubleshooting and the Help menu). Deleting the files is safe at any time.
