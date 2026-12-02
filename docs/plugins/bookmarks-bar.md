# Bookmarks Bar

[Docs home](../README.md) › [All plugins](README.md) › Bookmarks Bar

**Stage:** [Stable](../plugin-release-stages.md) · **Category:** Tabs & Toolbars · **Needs:** nothing

A row of bookmarked sites and folders under the address bar.

## Using it

- **Save a page** – Right-click a tab and choose **⭐ Save to Bookmarks Bar**, or right-click an empty part of the bar for **Bookmark this page** and **Add bookmark…**. If the page is already bookmarked, its bookmark (or the folder it's in) lights up instead.
- **Open** – Click a bookmark to open it in the current tab. Middle-click (or `Ctrl`+click) opens it in a background tab (or switches to the new tab, if you turn off **Middle-click opens bookmarks in background**), `Shift`+click in a [new window](../browser.md#open-in-new-window).
- **Right-click a bookmark** for **Open site**, **Open site in new tab**, **Open site in new window**, **Open in profile** (with MSP++ 0.8.13+), **Edit bookmark…** (name, address, folder and sign-in profile) and **Delete bookmark** (which asks first).
- **Sign-in profiles** (0.8.12.1+, with MSP++ 0.8.13+) – A bookmark can be tied to a [sign-in profile](../browser.md#sign-in-profiles), such as a customer's Microsoft 365 admin page in that customer's profile. Pick the profile in **Edit bookmark…** or in Settings; saving a tab that's in a profile ties the bookmark to it. Such a bookmark shows the profile's letter and always opens in a tab in that profile: clicked from a tab in another profile, it opens a new tab instead of changing the one you're on. Bookmarks without a profile open in the current tab, or on Default in a new tab or window. If the profile is deleted, the bookmark opens as if it had none.
- **Reorder** – Drag bookmarks and folders along the bar. Bookmarks that don't fit are under **»** at the end.
- **Command palette** – Every bookmark, in folders too, shows up in `Ctrl+K` [search](../browser.md#command-palette). Folder names count as search words, so typing a customer's folder name lists its bookmarks.

## Folders

- **Make one** – Right-click an empty part of the bar and choose **Add folder…**, or use **Add folder** in Settings. Folders can hold folders, up to 8 levels deep.
- **Open one** – Click a folder on the bar for a menu of what's in it. Folders inside it open to the side when you point at them. Click a bookmark in the menu to open it here, or middle-click it to open it in a new tab and keep the menu open, so you can open several in a row. Right-click one for the usual bookmark menu.
- **Open everything in it** – **Open all (N) in new tabs** at the bottom of the folder's menu, or middle-click the folder on the bar. The first opens in front, the rest behind it. Over 15 at once asks first.
- **Put a bookmark in a folder** – Drag it onto the middle of the folder on the bar (the folder lights up), choose the folder in **Edit bookmark…**, or drag it onto the folder in Settings. **Add bookmark here…** in a folder's menu adds straight into it.
- **Right-click a folder** for **Open all**, **Add bookmark here…**, **New folder here…**, **Rename folder…** (which can also move it into another folder) and **Delete folder**, which asks first and says how many bookmarks go with it.

## Import from Chrome or Edge

**Settings → Plugins → Bookmarks Bar → Import from Chrome or Edge** lists each Chrome and Edge profile on this PC that has bookmarks, with its name and how many it has. Click **Import** next to one.

The bookmarks are copied into a new folder at the end of the bar, named after the browser and profile (for example **Chrome – Work**), so nothing you already have changes. Inside it, the browser's own bookmarks bar comes first, then **Other bookmarks** and **Mobile bookmarks** as folders when they have anything in them. The browser's files are only read, never changed, and the browser can stay open while you import.

**Import from a file…** takes:

- the HTML file any browser saves with **Export bookmarks** (Chrome, Edge, Firefox, Safari and others), handy for another PC or another browser, or
- Chrome's or Edge's own `Bookmarks` file, copied from another PC (it's in `%LOCALAPPDATA%\Google\Chrome\User Data\Default\` or `%LOCALAPPDATA%\Microsoft\Edge\User Data\Default\`).

What comes across:

- Only web addresses (`http` and `https`). Bookmarklets (`javascript:`), `chrome://` and `edge://` pages and file links are skipped, and the result says how many.
- Empty folders are left out. Folders nested deeper than the bar allows are opened out into the folder above, so no bookmark is lost.
- If the import would go over 2,000 bookmarks and folders, it stops there and says how many didn't fit.

Importing the same profile twice makes a second folder (**Chrome – Work (2)**); delete the one you don't want.

## Settings

**Settings → Plugins → Bookmarks Bar**

| Setting | What it does | Default |
|---|---|---|
| Show the bookmarks bar | Show or hide the bar (your bookmarks are kept). | On |
| Middle-click opens bookmarks in background | Middle-click or `Ctrl`+click on a bookmark opens a new tab behind the current one. Off: switch to the new tab. Links on pages have a separate setting in [General](../settings.md#general). | On |
| Bookmarks | Every bookmark and folder as a tree you can expand and collapse, with add, edit (and move to another folder), delete, move up/down, and drag to reorder or drop onto a folder. **Add to** picks the folder that new bookmarks and folders go into. | none |
| Import from Chrome or Edge | See [above](#import-from-chrome-or-edge). | – |

## Data

Bookmarks and folders are stored in `settings.json`, so [Export Settings](../settings.md#move-settings-to-another-pc) takes them to another PC. Importing reads Chrome's and Edge's files without changing them; [Data files](../data-files.md#chrome-and-edge-bookmarks-read-only) lists exactly which.

## Limits and known issues

- Up to 2,000 bookmarks and folders together, and folders up to 8 levels deep.
- Only `http` and `https` addresses.
- Bookmarks can't be dragged out of a folder's menu on the bar; use **Edit bookmark…** or Settings to move them out.
- Import finds Chrome and Edge in their usual places only. For another browser, or a portable or work-managed copy installed somewhere else, export its bookmarks to an HTML file and use **Import from a file…**.
- Import copies once; it doesn't keep the bar in sync with the browser.
- Not tried on Windows yet: the folder menus and the Settings tree were checked in the Linux build, and finding profiles was checked with test folders laid out like Chrome's.

## See also

- [Tree Style Tabs](tree-tabs.md)
- [The browser](../browser.md)
- [Data files](../data-files.md)
