# Settings

[Docs home](README.md) › Settings

Open Settings with `Ctrl+,` or **Edit → Settings**. It opens in its own window, so the main window stays usable. Pressing the shortcut again brings the existing window forward.

The left-hand list has two groups. **App** holds seven pages: [General](#general), [Tabs & Windows](#tabs--windows), [Side Panel](#side-panel), [Notifications](#notifications) (app 0.9.3+), [Sign-In & Permissions](#sign-in--permissions), [Updates](#updates) and [Backup & Help](#backup--help). **Plugins** holds [Manage Plugins](#plugins) and a tab for every installed plugin, grouped by category. Plugins that are turned off stay in the list, dimmed. Click a category heading (such as **Tickets**) to hide or show its plugin tabs; MSP++ 0.8.11+ remembers which ones you've collapsed. The tab you're on stays visible even when its category is collapsed. Each plugin's own settings are described on its page (see [All plugins](plugins/README.md)). Changes are saved straight away and applied to the main window.

*Before MSP++ 0.8.18, the App pages were one long General page, and Manage Plugins was called Plugins.*

### Finding a setting

*MSP++ 0.8.18 and later.* Type in the **Search settings** box at the top of the left list (or press `Ctrl+F` in Settings). It searches every App page and every plugin tab, including settings you can't see because their page is closed, and lists matches with the page and section each is on. Click one, or press `Enter` for the first, to jump to it; the setting is highlighted for a moment. `Esc` clears the box. Turned-off plugins are listed by name too, so you can find and turn them on. `Ctrl+K` also has a command for each page and section, such as **Settings: Tray and Startup**.

### Links in Settings

Settings never leaves its own page. From MSP++ 0.8.11, a web link clicked anywhere in Settings, including in a plugin's settings tab, opens in a [pop-out window](browser.md#open-in-new-window) instead, so Settings stays where it was. **Keep Pop-Out Windows on Top** applies to these windows too. Links that aren't web pages (files on this PC, for example) are blocked. Before 0.8.11, links opened in your default browser or did nothing.

## General

Start page, theme, and how MSP++ runs in the background.

| Setting | What it does |
|---|---|
| **Home URL** | The page new tabs open. Starts as the Freshservice sign-in page when the Freshservice plugin is installed. |
| **Restore Tabs from Last Session** | Reopens the tabs you had open. Off: start on the Home URL (pinned tabs still come back). |
| **Light Mode** | Light theme instead of dark. |
| **Keep Running in the Tray**, **Start with Windows**, **Start Hidden in the Tray** | Off by default (app 0.8.13+). See [Tray and startup](#tray-and-startup). |

### Tray and startup

*App 0.8.13 and later.* Under **Settings → General → Tray and Startup**, all off by default:

- **Keep Running in the Tray.** Closing the main window hides MSP++ to an icon in the Windows system tray (the notification area by the clock) instead of quitting. Tabs stay loaded and signed in, and plugins keep working, so [Follow-up Reminders](plugins/follow-ups.md) and [Ticket Notifications](plugins/ticket-notifications.md) still alert you. Click the icon, a desktop notification, or start MSP++ again to bring the window back. Right-click the icon for **Show MSP++**, **Settings** and **Quit MSP++**. **File → Quit**, the tray's **Quit MSP++**, a restart for plugins or updates, and signing out of Windows all close it for good. The first time it goes to the tray, a notification says it's still running. A downloaded app update installs when MSP++ quits, not when the window is hidden. Pop-out windows stay open when the main window hides. Turning the setting off while the window is hidden brings it back.
- **Start with Windows.** Starts MSP++ when you sign in. It also shows in Windows' **Settings → Apps → Startup** and Task Manager's **Startup apps**, and turning it off there wins: Settings then says so and shows **Open Windows Startup Apps** to turn it back on.
  - *Installed and portable app:* uses the usual Windows startup list (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, entry **MSP++**). The portable app adds the `.exe` you started, so moving that file breaks it until you tick the setting again.
  - *Microsoft Store app:* Store apps can't use that list, so the package declares a startup task that stays off until you tick the setting. Turning it on or off in Windows' Startup apps also changes the setting in MSP++.
  - Running MSP++ from source (or on Linux or a Mac) greys the setting out.
- **Start Hidden in the Tray.** When Windows starts MSP++, keep it in the tray instead of opening the window. Needs both settings above. Opening MSP++ yourself always shows the window. The Store app isn't told that Windows started it, so it starts hidden when the Windows desktop started less than 2 minutes earlier.

A hidden window's pages are slowed down by Chromium the same way a minimized one's are, so plugins that check on a timer may run up to a minute late.

## Tabs & Windows

| Setting | What it does |
|---|---|
| **Middle-Click Opens Links in Background** | Off (default): middle-clicking or `Ctrl`+clicking a link on a page opens a new tab and switches to it. On: the new tab opens behind the one you're on, like Chrome. `Ctrl`+middle-click does the opposite of whichever you chose (background when this is off, in front when it is on). Bookmarks have [their own setting](plugins/bookmarks-bar.md#settings). |
| **Keep Pop-Out Windows on Top** | Off by default. On: windows from [Open in New Window](browser.md#open-in-new-window) and [links in Settings](#links-in-settings) stay in front of other windows, including the main window. Applies to windows already open too. |
| **Unread Badge on Tabs** | Shows a dot on a background tab whose page changed on its own. |
| **Colour Tabs by Site** | A coloured stripe on tabs that belong to a site plugin. See [Tab colours](#tab-colours). |

### Links from other apps

*App 0.9.3 and later, installed or Microsoft Store app on Windows.* Off by default. Turn on **Open Links from Teams, Outlook and Other Apps** to have ticket links clicked elsewhere open in a new MSP++ tab. Windows can't send MSP++ only those links, so MSP++ has to be your **default browser**: click **Choose MSP++ in Windows Settings** and pick it there. It then receives every web link, opens your listed sites in a new tab and passes the rest to your other browser without opening a window.

| Setting | What it does |
|---|---|
| **Open These Sites in MSP++** | One address per line, such as `yourcompany.freshservice.com` (add `:port` if the site uses one). Filled in from your Home URL, open tabs and site plugins the first time. Only an exact match opens here. |
| **Open Other Links In** | **My other browser** (default), or **MSP++** for everything. MSP++ has no phishing-site protection. |
| **Follow Redirects to These Sites** | *App 0.9.4+.* **Likely redirects** (default), **Off**, or **Every link**. See below. Has no effect while other links open in MSP++. |
| **Other Browser** | Starts as your default browser at the time you turn the setting on, or Edge. From app 0.9.4, MSP++ notes your default browser at each start, so it's still known if you picked MSP++ in Windows before turning the setting on. If MSP++ was already the default the first time it started, Edge is used. |

A ticket link opens in front, in the [sign-in profile](browser.md#sign-in-profiles) of the last tab you used on that site (never Temporary). `http:` links to a listed site are opened as `https:`. Links wrapped by Microsoft Safe Links (from Outlook and Teams) are sorted by the address inside and still go through Microsoft's check. 

**Redirects** (app 0.9.4+): MSP++ can ask where a link leads before passing it on. If it redirects to a listed site, that address opens in MSP++; otherwise your other browser gets the original link.

- **Likely redirects** checks link shorteners (bit.ly, aka.ms and the like), email click trackers, security wrappers (Proofpoint, Mimecast, Barracuda, Cisco) and links with a listed site's name in them.
- **Every link** checks every link that isn't already on a listed site. It can add up to 3 seconds, and can use up a one-time link (sign-in, password reset) before your browser gets it.
- **Off** checks nothing.

Only the headers are asked for, without cookies or sign-ins, for at most 5 redirects and 3 seconds. Redirects made by a page's script, or that need a sign-in first, aren't followed.

Teams and Outlook use Edge until you tell them to use the Windows default browser:

- **Teams**: Settings → Files and links → Link open preference
- **New Outlook**: Settings → General → Files and links → Open hyperlinks from Outlook in
- **Classic Outlook**: File → Options → Advanced → File and browser preferences

While the setting is off, links Windows sends to MSP++ go straight to your other browser (app 0.9.3 turned the setting on at the first link if you had picked MSP++ in Windows yourself). To stop MSP++ receiving them, pick another default browser in Windows. While it's on, MSP++'s own **Open in …** menu items name your other browser. Turn on [Keep Running in the Tray and Start with Windows](#tray-and-startup) so links open quickly. A company policy can set the default browser and put it back at sign-in.

### Tab colours

Each site plugin brings a colour (Freshservice green, ConnectWise Manage orange). Under **Colour Tabs by Site** you can pick another colour for each site, turn the stripe off for one site, or reset it to the site's own colour. Turning the setting off removes every stripe.

## Side Panel

| Setting | What it does |
|---|---|
| **Side Panel** | Shows the [side panel](side-panel.md). |
| **Side Panel Position** | Puts the main side panel on the right (default) or the left of the window. A second side panel, opened from a tab's right-click menu, is on the other side. |
| **Scroll Side Panel Tabs** | Keeps side panel tabs on one scrolling row instead of wrapping. |
| **Customize Layout…** | Starts [Customize Layout](side-panel.md#customize-layout) in the main window: move side panel tabs between panels and reorder the bar above the tabs. |

## Notifications

*MSP++ 0.9.3 and later.* A sound plays when something new appears under the [bell](updates-and-notifications.md#notification-sounds).

| Setting | What it does |
|---|---|
| **Notification Sounds** | On by default. Off: no notification sounds. Windows Do Not Disturb hides pop-ups but doesn't mute these sounds, so use this switch. |
| **Volume** | One volume for all of them (default 70%). |
| A menu for each kind of notification | **None**, a built-in sound (Chime, Bell, Two-tone, Alert, Knock, Ping, Soft, Rise) or one you added. **Play** tries it. Kinds from a plugin that is off aren't listed; your choice is kept. |
| **Add Sound…** (under Your Sounds) | Adds a WAV, MP3 or M4A file, up to 30 seconds and 5 MB (50 sounds, 50 MB in total). MSP++ keeps its own copy. **Rename** and **Remove** change it; removing one puts the kinds that used it back on their default settings. |

The kinds, and what each plays at first:

| Kind | Default |
|---|---|
| A tab stopped working | Knock |
| MSP++ update | Rise |
| Plugin updates and changes | Soft |
| Other plugin messages (including save errors) | Ping |

M4A files must be AAC: Apple Lossless ones, and compressed (ADPCM) WAV files, can't be played and are refused. Export Settings carries your choices and, with **Include added sounds** ticked, the files ([Move settings to another PC](#move-settings-to-another-pc)). A choice whose file isn't on the other PC plays that kind's default.

## Sign-In & Permissions

| Setting | What it does |
|---|---|
| **Sign-In Profiles** | Separate sets of sign-ins for tabs. See [Sign-in profiles](#sign-in-profiles). |
| **Use Windows Device Sign-On** | Windows only, on by default (MSP++ 0.8.9+; shown under **Microsoft Sign-In** where it works). On a PC registered with your organisation's Microsoft Entra ID, Microsoft sign-in pages in tabs, pop-out windows and the Copilot window get Windows' proof of this PC and your work account, as Edge sends. Sign-in rules that need a company device, a passkey or Windows Hello then let you in. Before 0.8.9 this was in AI Features and only covered the Copilot window; if you'd turned it off there, it stays off. |
| **Forget Saved Answers** | See [Site permissions](#site-permissions). |

### Sign-in profiles

*0.8.13 and later.* Each profile keeps its own sign-ins, so a site can be open with two accounts at once (see [The browser → Sign-in profiles](browser.md#sign-in-profiles) for using them in tabs).

- **Add Profile** adds one with the next free colour, ready to name. Up to 20.
- Each row has the profile's **colour** (its tab badge), **name** and, on Windows where device sign-on works, a **Device sign-on** box: on by default; untick it for a profile that signs in as someone other than your Windows work account. It does nothing while **Use Windows Device Sign-On** is off.
- **Delete** asks first, then signs the profile out of everything (its cookies and site data are wiped) and closes its tabs. The emptied folder is removed at the next start.
- **Temporary** is built in and can't be renamed or deleted. Only its **Device sign-on** box can be changed.

Profiles are part of the settings, so [Export Settings](#move-settings-to-another-pc) takes their names and colours but not their sign-ins.

### Site permissions

When a site asks to use the microphone, camera, location, notifications or clipboard, your **Allow** or **Block** answer is saved for that site. Click **Forget Saved Answers** to be asked again. The answers live in `site-permissions.json` (see [Files and folders](data-files.md#app-files-datanote-backups)).

## Updates

| Setting | What it does |
|---|---|
| **Download Updates Automatically**, **Check for Updates** (**Check in Microsoft Store** in the Store app) | The app's own updates. The Store app also asks the Store about a new version at startup and every 6 hours. See [Updates](updates-and-notifications.md#updates). |
| **Install Plugin Updates Automatically**, **Update Plugins To** | Plugin updates (before 0.8.18 these were at the bottom of Browse). See [Plugins](#plugins). |

## Backup & Help

Move settings to another PC, and what to send when you report a problem. **Troubleshooting** has **Copy Diagnostics** and **Open Log Folder** (0.8.13+). See [Reporting a problem](troubleshooting.md#reporting-a-problem).

## Move settings to another PC

Under **Settings → Backup & Help → Move Settings to Another PC**:

- **Export Settings…** saves your app and plugin settings, bookmarks, canned responses, which plugins you have and whether they're on, and whatever is ticked above the button, to a `.json` file.
- **Import Settings…** on the other PC loads it. It doesn't install plugins; for that use the first-start screen (below).

**What you can tick** (app 0.9.2+ for all but saved notes and the password vault). Apart from open tabs and sounds, each box appears when its plugin is installed and on; the plugin has to be 0.9.1.0 or later (Note Backup 0.8.12.0).

| Box | Ticked at first |
|---|---|
| Open tabs (full address, pinned, sign-in profile; not Back/Forward history). Passwords and sign-in tokens in an address are removed. | Yes |
| Added notification sounds (app 0.9.3+; shown when you have some). Importing adds them straight away and never replaces one already there. | Yes |
| Timers and time log ([Time Tracker](plugins/time-tracker.md)) | Yes |
| Follow-up reminders | Yes |
| Recent tickets | Yes |
| Work Queue order | Yes |
| Tab tree ([Tree Style Tabs](plugins/tree-tabs.md)) | Yes |
| Seen ticket notifications | Yes |
| AI Assistant chats | No |
| Password vault ([Password Vault](plugins/password-vault.md#moving-the-vault-to-another-pc)). It stays encrypted (it can be locked from Password Vault 0.9.2.0), and importing never replaces a vault already on the PC. | No |
| Saved notes ([Note Backup](plugins/note-backup.md#moving-notes-to-another-pc)) | No |

If a ticked item couldn't be put in the file, the line under the button names it, and from app 0.9.3 says why.

**Select all** ticks everything. Notes and chats can hold customer details, so keep the file somewhere safe.

Importing adds this data to what's on the PC and keeps the PC's own copy where both have one. The exception is size limits: the oldest unpinned recent tickets (past 200) and time log entries (past 5,000) make room. Timers, reminders, recent tickets, the tab tree, notifications, chats and open tabs are added when MSP++ restarts.

**On a new PC** (app 0.9.2+), pick **Import settings from backup…** on [Choose your plugins](getting-started.md#first-start-choose-your-plugins). It also installs the plugins that were installed when you exported. It gets the current version of each from the plugin directory; one added from a file has to be added again by hand. One from another developer's repository isn't installed (app 0.9.4+): the screen names it and the repository's address. A backup never adds a repository. Backups made before 0.9.2 work too, but hold none of the new data.

Sign-ins to sites and Microsoft 365 are never in the file.

### Encrypt the backup, and take API keys with it

*App 0.9.3+.* Tick **Encrypt this backup with a password** to encrypt the whole file. Then you can also tick **Include API keys (encrypted backups only)**; it starts unticked. Without encryption, keys never go in the file: enter them again on the new PC.

- **The password** needs at least 15 characters, and at least 8 different ones. Repeats, sequences, keyboard runs, years and common words count as one character each, so a few unrelated words work well. No capitals or symbols are required. **Generate** makes a strong one and **Copy** copies it (kept out of clipboard history on Windows).
- **MSP++ can't recover the password.** Without it the file can't be imported. Save it somewhere safe, apart from the file.
- **Keys** are the Freshservice, ConnectWise Manage and AI Features keys and, with Metrics Bar 0.9.2.2+, its REST API keys and client secrets. A plugin must have its key saved; the line under the button names any key left out and why.
- **Importing** asks for the password, then lists the server each key will be used with. Check them: only use a backup you made yourself or trust. A key stays tied to that server, is encrypted for the new PC before it's saved, and never replaces a key the PC already has. The key's plugin must be installed and on; otherwise turn it on, restart and import the file again.
- **On a new PC**, the restore screen asks for the password and lists **API keys** with their servers, ticked.
- **The file** is named `… (encrypted).json`. It's encrypted with AES-256-GCM, with the key made from your password by scrypt. An older MSP++ says it was made by a newer version.

## Plugins

**Settings → Manage Plugins** lists installed plugins by category, with a **Browse** list of plugins you can install. How to install, update, import and remove plugins is on [All plugins](plugins/README.md#installing-and-managing-plugins). Under **Settings → Updates → Plugin Updates** (from 0.8.18; before that, in Browse), **Install Plugin Updates Automatically** and **Update Plugins To** (default **Beta or better**) set the lowest release stage that plugins update to automatically. From 0.9.4 a plugin you already run at a lower stage still gets updates at that stage, unless you set its own **Updates** choice. **Advanced settings**, a collapsed section at the bottom of Browse, holds **Show Deprecated Plugins** (default off), which lists [deprecated plugins](plugin-release-stages.md#deprecated-plugins) you don't have; installing one warns you first. Each directory plugin's settings tab has an **Updates** choice that overrides it for that plugin. See [Plugin release stages](plugin-release-stages.md). To hold one plugin where it is, tick [Stay on this version](plugins/README.md#stay-on-a-version) (0.9.4+).

Every plugin has an **Enabled** switch at the top of its settings tab. Plugin changes need a restart; Settings shows **Restart Now**.

## Plugin repositories

*App 0.9.4+.* **Plugins → Browse → Repositories** adds and removes other developers' plugin repositories. They can do anything MSP++ can, so only add ones you trust: see [Plugin repositories](plugin-repositories.md).

## Window

The main window reopens at its last size and position, checked against your connected screens so it never opens off-screen.

## See also

- [Files and folders](data-files.md): where settings are stored (`settings.json`)
- [Updates and notifications](updates-and-notifications.md)
