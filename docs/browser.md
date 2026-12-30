# The browser

[Docs home](README.md) › The browser

MSP++ is a tabbed browser built for ticketing sites. This page covers what the app does on its own, without plugins. For the panel on the right, see [The side panel](side-panel.md).

## Tabs

- **Restore tabs** – The tabs you had open come back the next time the app starts, each with its Back and Forward history. If a site asks you to sign in again first, the tab returns to the page it was on once you're signed in (within 15 minutes). Forward history is lost on a tab that had to sign in. Turn off **Settings → General → Restore Tabs from Last Session** to start on the Home URL instead (pinned tabs always come back).
- **Unread dot** – A dot marks a background tab whose page changed on its own (its title or icon changing) until you switch to it. Freshservice doesn't change either for a new reply, so for that turn on [Ticket Notifications](plugins/ticket-notifications.md), which marks the ticket's tab when a ticket assigned to you, or one you watch, gets a reply. Turn it off with **Settings → Tabs & Windows → Unread Badge on Tabs**.
- **Site colours** – A thin stripe along the top of each tab shows which site it's on (green for Freshservice, orange for ConnectWise Manage). Change or turn off the colours in [Settings](settings.md#tab-colours).
- **Right-click a tab** to pin, duplicate (the copy opens next to the original), close others, reopen closed tabs, copy the URL, copy a clean ticket link, open in your default browser, or **Open in New Window**. Plugins add their own items here, such as **⏱ Start Timer for This Ticket** from [Time Tracker](plugins/time-tracker.md).
- **New tab** – `Ctrl+T`, or double-click an empty part of the tab bar. The **▾** beside **+** (or right-clicking **+**) opens a new tab in a [sign-in profile](#sign-in-profiles), and `Ctrl+Shift+N` opens a Temporary one.
- **Links in a new tab** – Middle-click or `Ctrl`+click a link on a page to open it in a new tab. MSP++ switches to the new tab; turn on **Settings → Tabs & Windows → Middle-Click Opens Links in Background** to stay on the tab you're on instead. `Ctrl`+middle-click does the opposite of that setting: it opens the tab behind the current one when the setting is off, and switches to it when the setting is on. If MSP++ isn't the active window, click it first, then hold `Ctrl`.
- **Reopen** – `Ctrl+Shift+T` puts the last closed tab back where it was.
- **Refresh all** – **View → Refresh All Tabs** (`Ctrl+Alt+R`).
- **Crashed tabs** – If a tab's page dies, the tab says so and offers to reload it instead of going blank.

Tab shortcuts work while you're typing in a page too. The full list is in [Keyboard shortcuts](keyboard-shortcuts.md).

## Sign-in profiles

*MSP++ 0.8.13 and later.* A profile is a separate set of sign-ins (cookies, site storage and saved logins), so the same site can be open with two accounts at once: your own Microsoft 365 admin account in one tab and a customer's tenant in another, say.

- **Default** – what every tab used before profiles. Tabs open here unless you pick another profile.
- **Your profiles** – add, rename, recolour and delete them in [Settings → Sign-In & Permissions → Sign-In Profiles](settings.md#sign-in-profiles). Each one stays signed in after a restart.
- **Temporary** – built in, for one-off sign-ins. Nothing is saved to disk, and its sign-ins are forgotten when its last tab (and any pop-out window from it) closes. Temporary tabs aren't restored at the next start.

How to use them:

- **Open a tab in a profile** – click **▾** beside **+**, or right-click **+**, and pick one. `Ctrl+Shift+N` opens a Temporary tab, and the command palette has **New Tab in …** for each profile.
- **Move a tab to another profile** – right-click it and choose **Reopen in Profile…** (or **Reopen Tab in …** in the command palette). A page can't change profile while it's open, so this opens it again in a new tab in the same place and closes the old one. You may need to sign in there.
- **Which profile is a tab in?** – a tab in a profile shows a round badge with the profile's first letter in its colour before the title (a dashed ring for Temporary). Tabs on Default have none. Hover the badge for the profile's name.
- **Links stay in their profile** – links a page opens in a new tab, sign-in popups, **Open in New Window**, duplicated tabs and tabs reopened with `Ctrl+Shift+T` all use the profile of the tab they came from. Pop-out windows show the same badge beside the address bar.
- **Restore tabs** brings each tab back in its profile.
- **Closing the last tab** in a profile opens a Default tab in its place.
- **Device sign-on** – [Use Windows Device Sign-On](settings.md#general) applies in every profile unless you turn it off for one under **Sign-In Profiles**. Turn it off for a profile that signs in as someone other than your Windows work account, so Microsoft's sign-in page isn't offered your own account there.

Limits:

- A customer tenant's Conditional Access can still refuse sign-in, for example when it needs a device registered in *their* tenant. Profiles keep sign-ins apart; they don't change what the PC is.
- Everything other than sign-ins is shared: bookmarks, notes, plugin settings, saved site permissions, page zoom and downloads. API features (Freshservice and ConnectWise API keys) use your keys, not a tab's sign-in, so they work the same in every profile.
- Up to 20 profiles.

## Bar strip

*MSP++ 0.8.14 and later.* The row above the tabs is a **bar strip** that plugins share. The [Metrics Bar](plugins/metrics-bar.md) fills the left and the [Time Tracker](plugins/time-tracker.md)'s running timer (an option in its settings) the right. The strip appears only while a plugin has something to show in it.

- **Drag the divider** between two sections to change their widths. **Double-click** it to put those two back to their default widths. With the divider focused, the left and right arrow keys move it.
- Your widths are saved in `settings.json` (`barStripWeights`) and travel with **Export Settings**.
- Plugin authors add a section with [`pluginAPI.ui.addStripSlot`](plugins.md#windowpluginapiuiaddstripslotopts).

## Address bar

The row under the tab bar shows the active tab's address, with back, forward and reload beside it.

- **Page history:** right-click (or press and hold) **Back** or **Forward** to see the tab's pages, newest first with the current one ticked. Click one to jump straight there, or, if you pressed and held, drag to the page and let go. The same works in pop-out windows.
- Type an address and press `Enter`. `Ctrl+L` jumps to the bar, `Escape` puts the page's address back.
- Only `http` and `https` pages open. A bare host such as `example.com` gets `https://` added. There is no web search, so plain words are ignored.
- **Type a ticket number to jump to it:** `12345` (or `INC-12345`, `CHN-45`, `PRB-67`, `RL-89`) opens it in Freshservice, and `CW-12345` opens a ConnectWise Manage ticket. A bare number goes to the site of the tab you're on. The instance is taken from an open tab on that site (for Freshservice, also the API domain or Home URL), so ConnectWise needs a CW tab open.

## Command palette

`Ctrl+K` (or **View → Command Palette**) opens a search box over the page. Type to find:

- an open tab, a bookmark, a side panel tab, a setting or an app command,
- a recently viewed ticket (from [Recent Tickets](plugins/recent-tickets.md)),
- tickets matching words from a subject or a requester's name (from [Ticket Search](plugins/ticket-search.md)), added as they arrive,
- plugin commands, such as **Assign Ticket to Me** from [Quick Actions](plugins/quick-actions.md) or **Follow up** from [Follow-up Reminders](plugins/follow-ups.md).

A ticket number (`12345`, `CW-12345`) or an address opens straight away, as in the address bar. `Ctrl+Enter` opens a ticket, address or bookmark in a new tab.

`Ctrl+K` works even while a page has focus, so in a ticket's reply editor it opens the palette instead of the editor's insert-link shortcut. Use the editor's link button instead.

## Open in New Window

Right-click a tab and choose **Open in New Window** for a plain browser window: back, forward, reload and an address bar, with no tabs, side panel, metrics or bookmarks. It uses the same [sign-in profile](#sign-in-profiles) as the tab and closes when the main window closes. Links it opens go to tabs in the main window, in that profile, and the ⇱ button moves its page to a tab. Right-clicking a link in a page also offers **Open Link in New Window**. Links clicked in the Settings window open this way too (see [Links in Settings](settings.md#links-in-settings)).

To keep these windows in front of everything else (handy for a ticket you're copying from), turn on **Settings → Tabs & Windows → Keep Pop-Out Windows on Top**. It's off by default, and changing it also applies to windows already open.

## Links from other apps

MSP++ can be the Windows default browser and open only your ticketing sites itself, passing other links to your normal browser. See [Settings → Links from Other Apps](settings.md#links-from-other-apps).

## Page zoom

`Ctrl`+mouse wheel, `Ctrl+=` / `Ctrl+-`, or **View → Zoom In / Zoom Out** zooms the page in the active tab. The app's own toolbar and side panel stay the same size. Zoom is kept per site, so other tabs on the same site follow along. When a tab isn't at 100%, its zoom level shows at the end of the address bar; click it or press `Ctrl+0` to reset.

## Find in page

`Ctrl+F` searches text on the current page, even on sites that use `Ctrl+F` for their own search. Press it again to select the search text, `Escape` to close.

## Downloads and images

- **Download manager** – Tracks in-progress and finished downloads, with open and show-in-folder actions. A badge on the download icon counts files finished since you last opened it. The list is cleared on restart.
- **Images** – Right-click an image for **Copy Image** and **Save Image As…**. Image links you click download instead of opening new tabs. A page that opens an image address by itself (without a click) gets a normal new tab, not a download.

## Sign-ins, passkeys and permissions

- **Passkeys** – Sites that offer "sign in with a passkey" (Microsoft sign-in, for example) work in tabs. On Windows, the Windows Hello prompt handles this PC's passkeys, security keys and phones (scan the QR code). When a security key holds several accounts for a site, the app asks which one to use. Microsoft's sign-in pages are always sent a plain Chrome user agent (app 0.8.9 and later), because Microsoft hides the passkey option from browsers it doesn't recognise. On a company Windows PC, [Use Windows Device Sign-On](settings.md#general) (on by default) also lets Microsoft accept your Windows sign-in, as Edge does, when your organisation requires a passkey or a company device.
- **Permission prompts** – A site has to ask before it uses the microphone, camera, location, notifications or clipboard, or opens a link in another program. Harmless permissions (such as copying to the clipboard) are allowed without asking. Your **Allow** or **Block** answer is saved per site; see [Settings → Site permissions](settings.md#site-permissions) to reset them.
- **Password managers** – Browser password manager extensions aren't supported. Use your desktop password manager's auto-type instead.

## See also

- [The side panel](side-panel.md)
- [Keyboard shortcuts](keyboard-shortcuts.md)
- [Troubleshooting](troubleshooting.md)
