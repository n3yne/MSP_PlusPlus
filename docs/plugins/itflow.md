# ITFlow

[Docs home](../README.md) › [All plugins](README.md) › ITFlow

**Stage:** [Alpha](../plugin-release-stages.md) · **Category:** Sites · **Needs:** nothing

The ITFlow site plugin makes MSP++ understand the ticket pages of your own [ITFlow](https://itflow.org) server. It works alongside the other site plugins: each tab uses the right site automatically.

This first version uses only the ITFlow tab you're signed in to. There is no API key yet.

## Using it

1. Install **ITFlow** from **Settings → Plugins → Browse** and restart.
2. Open **Settings → ITFlow** and enter your ITFlow address, such as `https://itflow.yourcompany.com`.
3. Open ITFlow in a tab and sign in.

## What it does

- **Ticket detection** – Reads the ticket number from the ticket page and files notes as `ITF-1042`. **Copy Ticket Link** on the tab menu copies a clean link.
- **Note sync** – [Note Backup](note-backup.md#live-sync) syncs the Notes tab with the ticket's reply box, keeping formatting. Pick **Internal**, **Public** or **Email** first so the box is open. MSP++ never picks a type and never presses Send.
- **Reply box** – [Canned Responses](canned-responses.md) inserts replies where your cursor is.
- **Ticket notes for AI** – [AI Features](ai-features.md) Summarize reads the request and the replies from the page.
- **Ticket Search** – [Ticket Search](ticket-search.md) and `Ctrl+K` search by number, subject, client or tag, with ITFlow's own 5 best matches. An ITFlow tab has to be open; MSP++ never opens one to search.
- **Quick Actions** – [Quick Actions](quick-actions.md) changes status, priority and assigned agent, and does Assign to me and Resolve, on the ticket in the active tab. They make the same requests as clicking in ITFlow, so Resolve follows ITFlow's own setting for emailing the client. **Pending** sets the ticket to **On Hold**.
- **Recent Tickets and Follow-ups** – Work with ITFlow tickets.
- **Address bar** – `ITF-1042` searches ITFlow for that ticket number (or just `1042` while an ITFlow tab is active).

## Settings

| Setting | What it does | Default |
|---|---|---|
| Address | Your ITFlow server, `https` only, with no folder after it. Pages there are treated as ITFlow and get the Chrome user agent and sign-in popups. Reload ITFlow tabs that are already open. | empty |

## Data

The address is kept in `settings.json`. Notes are saved by [Note Backup](note-backup.md#data) under `ITF-<ticket number>`. The status and agent lists are kept in memory for 10 minutes. ITFlow's security token is used inside the page and never saved.

## Limits and known issues

- Nothing has been tried against a live ITFlow server yet. It was written from the source of ITFlow 26.12.14.
- Search and Quick Actions use requests ITFlow doesn't document, so an ITFlow update can break them. The plugin then shows an error and checks the ticket before saying a change was saved.
- ITFlow has no groups, urgency or impact, so there is no Group box.
- ITFlow won't resolve a ticket with open tasks, and closed tickets can't be changed.
- Previews, time logging, SLA Countdown, Work Queue, notifications and AI Assistant lookups need an API key and come later.
- ITFlow has its own ticket timers and desktop notifications.

## See also

- [Site plugins](../sites.md), for developers
- [Troubleshooting → Sites and sign-in](../troubleshooting.md#sites-and-sign-in)
