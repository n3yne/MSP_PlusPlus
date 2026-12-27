# The side panel

[Docs home](README.md) › The side panel

The side panel (on the right by default, or the left; see below) holds a tab for each plugin that adds one. The app has no tabs of its own: install plugins to fill it.

| Tab | Plugin |
|---|---|
| 📋 Notes | [Note Backup](plugins/note-backup.md) |
| 🕘 Recent | [Recent Tickets](plugins/recent-tickets.md) |
| 🔎 Search | [Ticket Search](plugins/ticket-search.md) |
| ⚡ Actions | [Quick Actions](plugins/quick-actions.md) |
| ⏱ SLA | [SLA Countdown](plugins/sla-countdown.md) |
| 📌 Queue | [Work Queue](plugins/work-queue.md) |
| ⏱ Time | [Time Tracker](plugins/time-tracker.md) |
| ⏰ Follow-ups | [Follow-up Reminders](plugins/follow-ups.md) |
| 💬 Replies | [Canned Responses](plugins/canned-responses.md) |
| 🤖 Assistant | [AI Assistant](plugins/ai-assistant.md) |
| 🌲 Tree | [Tree Style Tabs](plugins/tree-tabs.md) |
| Metrics | [Metrics Bar](plugins/metrics-bar.md), for metrics you put there |

The last tab you used is reopened on launch. Your own plugins can add tabs too (see [`pluginAPI.ui.addSidePanelTab`](plugins.md#windowpluginapiuiaddsidepaneltabopts)).

## Show and hide

- Turn the panel on or off under **Settings → Side Panel → Side Panel**.
- Hide it with `Ctrl+Shift+B` or the ✕ button; a slim toggle button brings it back.
- Drag the divider to change its width.

## Move and reorder tabs

Drag a side panel tab along its row to reorder it, or onto another row to move it. While you drag, the other places it can go appear: the bottom half of each panel and the second panel. The change is kept as soon as you drop the tab. [Customize Layout](#customize-layout) does the same with a **Cancel** button, and also reorders the bar above the tabs.

## Left or right

Choose **Settings → Side Panel → Side Panel Position** to put the panel on the left or the right of the window. Press `Ctrl+K` and type "side panel" to switch it from the command palette. The panel's width and the page tabs stay as they are; only the side changes.

## Two side panels

Drag a tab to the other side of the window, or right-click it and choose **Move Tab to Left Panel** (or **Right Panel**), to open a second side panel on the other side of the page. Move a tab back the same way.

- Each panel has its own tabs, its own top and bottom halves (see below) and its own width. Drag the bar on a panel's edge to resize it; the widths are now kept between restarts.
- The panel on the side you chose under **Side Panel Position** is the main one. Press `Ctrl+K` and choose **Swap Side Panels** to trade places.
- `Ctrl+Shift+B` and the ✕ buttons hide and show both panels together.
- The second panel appears only while it has a tab. When the window is too narrow for both panels beside the page, its tabs show in the main panel until there is room again; your layout is not changed.

## Customize Layout

Press `Ctrl+K` and choose **Customize Layout**, or use **Edit → Customize Layout…** in the menu bar, or **Settings → Side Panel → Customize Layout…**, or right-click a side panel tab and choose **Customize Layout…**. The page dims and a bar at the bottom of the window appears.

- Drag a side panel tab onto any of the panels' tab rows (the top or bottom half of either panel, including empty ones) to move it there, or along its row to reorder it.
- Drag the items in the bar above the tabs (for example the Metrics Bar and the running timer) to reorder them.
- **Swap Sides** puts the main panel on the other side. **Reset Layout** goes back to the default layout.
- **Done** keeps your changes. **Cancel** (or `Esc`) goes back to how things were.
- With the keyboard, focus a tab or bar item and press `Ctrl+Left` or `Ctrl+Right` to move it one place. To move a tab to another panel or half, use its right-click menu (the Menu key opens it).

Only these places can be changed; the tab bar, address bar and bookmarks bar stay where they are. If the window is too narrow for two panels, the bar says so and the second panel's places are hidden until the window is wider. The pages in your tabs can't be clicked while you customize.

## Split view

Drag a tab to the bottom half's row, or right-click it and choose **Move Tab to Bottom**, to show it in a bottom half under the other tabs, for example Notes on top and the Assistant below.

- Each half has its own tabs. Drag the bar between them to change how much room each gets; double-click it to even them out.
- **Move Tab to Top** puts a tab back. The split closes when the bottom half is empty.
- The layout and split position are kept between restarts. Each side panel has its own split.

## Lots of tabs

Tabs wrap onto more rows by default. Turn on **Settings → Side Panel → Scroll Side Panel Tabs** to keep them on one row and scroll with the ‹ › buttons or the mouse wheel.

## See also

- [All plugins](plugins/README.md)
- [Settings](settings.md)
