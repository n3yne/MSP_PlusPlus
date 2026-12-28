# Note Backup

[Docs home](../README.md) › [All plugins](README.md) › Note Backup

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** Notes & Replies · **Side panel tab:** 📋 Notes · **Needs:** a [site plugin](README.md#sites) for ticket detection and sync

A Notes tab for drafting ticket notes, so nothing is lost if the site logs you out or a page reloads. Every note is saved to disk as you type, with snapshots you can go back to, and can sync live with the site's own note editor.

## Using it

- **Ticket / Reference ID** – The box at the top shows the ticket the note belongs to. It follows the ticket in the active tab; you can type an ID by hand on pages the site plugin doesn't recognise.
- **Write** – A rich-text editor with bold, italic, underline, lists and clear formatting. `Ctrl+Shift+V` pastes as plain text. The HTML button swaps to a raw HTML view.
- **Autosave** – About 1.5 seconds after you stop typing. Typing that hasn't been saved yet is saved when the window closes.
- **Snapshots** – **💾 Save Snapshot** (`Ctrl+Shift+S`) saves a timestamped copy. One is also saved automatically on tab switch or sync pull when the note changed by more than the [snapshot threshold](#settings).
- **History** – Browse every snapshot for the ticket and click one to restore it.
- **Search** – The box above the editor searches every draft and snapshot of every ticket. See [Searching your notes](#searching-your-notes).
- **Copy** – Copies the note to the clipboard.
- **Templates and signature** – Insert a saved template from the toolbar, or your signature at the end of the note. Set them up in [Settings](#settings).
- **📁 Open Folder** – Opens the backup folder. In the Microsoft Store copy that's [the app's private folder](../microsoft-store.md#the-data-folder-appdata) (app 0.9.3+).

### Searching your notes

*Note Backup 0.8.12.2.* Type in **Search all notes** to find a note you wrote earlier, such as "that VPN fix from last month". Everything is searched on this PC from the saved files, and nothing is sent anywhere.

- **Every word has to be there**, in any order and any case: `vpn token` finds a note with both words, not just the exact phrase. A ticket ID counts too, so `4521 vpn` finds notes on ticket 4521 that mention VPN.
- **One result per ticket**, newest first, showing the most recent note on that ticket that matches. It says whether it's the **Draft** or a **Snapshot**, its date, and how many saved versions of the ticket matched. The matching words are highlighted in a short excerpt.
- **Click a result.** A draft opens in the editor. A snapshot opens in the same compare view as [History](#using-it), where you can restore it.
- Up to 50 tickets are shown. Search more words to narrow it down.
- Search only covers what is still saved, so snapshots removed by **Backup Retention** can't be found.

### Live sync

With **Live Sync** on, the Notes tab and the site's open note editor stay in step as you type, both ways. Since Note Backup 0.9.1.1, text that [AI Features](ai-features.md) or the [AI Assistant](ai-assistant.md) puts into the Notes tab syncs too. Live sync covers:

- On [Freshservice](freshservice.md), the **Add note** / **Reply** editor or a note box such as the time-entry form.
- On [ConnectWise Manage](connectwise-manage.md), the time-entry notes editor or the stopwatch notes.

Text Freshservice puts into a reply by itself is kept out of the Notes tab: see [Header and footer](#header-and-footer). Formatting and pictures sync too: see [Formatting and pictures](#formatting-and-pictures).

### Formatting and pictures

*Note Backup 0.8.12.1 with Freshservice 0.8.12.1 or later.* With **Keep Formatting and Pictures** on, pulling, pushing and live sync keep the note's formatting (bold, italics, lists, links, tables, colours) and its pictures, both ways:

- **Pictures from Freshservice** are copied into the note, so they show in the Notes tab and stay in your backups and snapshots after Freshservice's links stop working. The copy is made through the Freshservice page, which is signed in; a picture it can't read is downloaded directly when its link works without signing in. A picture that can't be copied either way keeps its link and may show as a broken picture in the Notes tab.
- **Pushing** sends a picture copied from Freshservice back as its original link, so the reply doesn't grow. A picture you pasted into the Notes tab is sent inside the note.
- **Your signature** (and anything else cut as a [header or footer](#header-and-footer)) is put back exactly as Freshservice wrote it, with its formatting, links and logo, instead of being flattened to plain text.
- A note that's only a picture still counts as a note, and replacing the Notes tab with a version that has fewer pictures always saves a snapshot first.
- A picture is copied up to about 5 MB. Notes still have to stay under 10 MB in total.
- ConnectWise Manage, and the plain note boxes on Freshservice (such as the time-entry form), sync plain text as before.

If something looks wrong in Freshservice after a push, turn **Keep Formatting and Pictures** off to go back to plain-text sync.

The pill at the bottom shows the state: `⇅ Synced`, `⇅ Pushing…` or `⇅ No notes field` (open the site's editor first). **Pull from FS / CW** and **Push to FS / CW** copy by hand when live sync is off.

### Header and footer

Freshservice adds text to a reply before you type anything, such as your signature at the bottom or a greeting from a reply template at the top. With **Strip Header and Footer** on, that text is cut off what the Notes tab reads from the page (live sync, **Pull**, or switching tickets). So the Notes tab, its backups and snapshots, **Copy**, and [AI Features](ai-features.md) ✨ Suggest / 📋 Summarize only see your own notes.

- **Your signature** is found automatically through the [Freshservice API](freshservice.md#settings) (the signature of the agent the API key belongs to). Without an API key, add a pattern for it instead.
- **Anything else**, such as a greeting, needs a pattern under **Strip Patterns**. Each line is a regular expression, not case-sensitive. `^` and `$` mean the start and end of a line, so `^Hi .*,$` matches a line like "Hi John,". `^Kind regards[\s\S]*` matches "Kind regards" and everything after it.
- Only text at the very **top or bottom** is cut. Several pieces can be cut from each end. A match in the middle of a note is left alone, so a pattern can't take part of your notes.
- When the Notes tab pushes to the page, the header and footer it cut are put back around your notes, so live sync doesn't delete your greeting or signature from the reply.
- The **Try it** box in Settings shows what a pasted reply would keep with your patterns. It doesn't include the signature from the API.
- A pattern that isn't valid, or that would match empty text, is listed under the box and skipped.

### No silent loss

If a note can't be saved (over 10 MB, or the folder can't be written), you're told instead of it being treated as saved. Clearing, switching tickets, pulling from the site or applying an AI rewrite asks first rather than replacing a note whose backup failed.

Notes, templates and signatures are cleaned down to plain formatting before they're shown, so scripts, frames and similar content are dropped.

### Moving notes to another PC

*Note Backup 0.8.12.0 and app 0.8.13 or later.* Tick **Include saved notes** under **Settings → Backup & Help → Move Settings to Another PC** before **Export Settings…**, and the file carries every draft and snapshot. Importing it on the other PC (with **Also import saved notes** ticked in the prompt) adds them there:

- Nothing on the receiving PC is replaced or deleted. If a ticket already has a different draft there, the imported draft is added to its history as a snapshot.
- Importing the same file again adds nothing new.
- Imported notes count as new for **Backup Retention**, so a shorter retention on the new PC doesn't clean them up straight away.
- Turn Note Backup on before importing: with it off, the notes in the file are skipped and the message after the import says so.

The file holds the notes as plain text, so treat it like the notes themselves.

### Notes from ConnectWise Manage++

If the older ConnectWise Manage++ app was used on the same computer, its notes are copied in at start-up, filed as `CW-<number>`, and a notification says how many came across.

- The ConnectWise Manage++ folder is only read, never changed.
- Nothing in MSP++ is replaced. If a ticket already has a draft, the old one is added to its history as a snapshot.
- Notes you delete in MSP++ don't come back. Notes still being written in ConnectWise Manage++ are picked up at the next start.
- Imported notes count as new for **Backup Retention**, so they aren't cleaned up straight away.

## Settings

**Settings → Plugins → Note Backup**

| Setting | What it does | Default |
|---|---|---|
| Live Sync with Active Tab | Load the ticket's note when you switch tabs and keep it in sync with the site's note editor. | On |
| Keep Formatting and Pictures | Pull and push notes with their formatting and pictures, and put the site's signature back as it was. Off syncs plain text only. See [Formatting and pictures](#formatting-and-pictures). | On |
| Strip Header and Footer | Cut the text the site adds to a reply by itself (your signature, plus anything matching **Strip Patterns**) off the top and bottom of notes read from the page. See [Header and footer](#header-and-footer). | On |
| Strip Patterns | Regular expressions, one per line, for header and footer text to cut. Lines starting with `#` are ignored. | none |
| Backup Retention | Days to keep snapshots before automatic cleanup. `0` keeps them forever. | 7 days |
| Snapshot Threshold | Characters a note must change by before an automatic snapshot. | 5 |
| Storage Warning | Notify when the backup folder is bigger than this. `0` turns it off. | 100 MB |
| Ticket Sort Order | How saved tickets are listed: Last Updated or Ticket Number, ascending or descending. | Last Updated |
| Note Templates | Add, edit and delete templates. | none |
| Signature | HTML signature to insert at the end of a note. Delete everything in the box to remove it; the **Sig** button is then hidden. | empty |

## Data

In `note-backups\` in the [data folder](../data-files.md#the-data-folder):

- `autosave.json` – the latest draft for each ticket
- `<ticket>\<timestamp>.html` – snapshots, one folder per ticket (Freshservice by number, ConnectWise as `CW-<number>`). Pictures are kept inside the note.
- `editor-state.json`, `legacy-import.json` – housekeeping

Details in [Files and folders → Note Backup](../data-files.md#note-backup-datanote-backups). Turning the plugin off removes the Notes tab; your saved notes stay on disk.

## Limits and known issues

- From 0.8.14.0 (with MSP++ 0.9.0 or newer) picture downloads go through the same Windows proxy settings and certificate store as the tabs, so they work behind a proxy or a firewall that inspects TLS. Older MSP++ versions keep using the plain network route.
- Sync needs the site's editor to be open on the page.
- Formatting and pictures need Freshservice 0.8.12.1 or later. With an older Freshservice plugin, ConnectWise Manage, or **Keep Formatting and Pictures** off, pushing writes plain text, so the signature's formatting (bold, links, images) is flattened in the site's editor.
- If the page's text and HTML don't line up (for example text hidden by the page's styling), that read falls back to plain text and the signature is pushed as plain text.
- A formatting-only change made in Freshservice (bolding a word without typing) reaches the Notes tab with your next typed change there, not straight away after a push from the Notes tab.
- Whether Freshservice keeps a picture pasted into the Notes tab when the reply is sent hasn't been tried yet. If it's missing, paste it in Freshservice's editor.
- Untested against a live Freshservice yet.
- If you change the header or footer in the site's editor so a pattern no longer matches it, that text shows up in the Notes tab again.
- Notes saved before stripping was turned on aren't changed.
- Notes are stored on this PC only. To move them, tick **Include saved notes** when you [export settings](../settings.md#move-settings-to-another-pc) (see [Moving notes to another PC](#moving-notes-to-another-pc)), or copy the `note-backups` folder.

## See also

- [Canned Responses](canned-responses.md#text-expander): its triggers (like `;vpn`) expand as you type in the Notes tab.
- [AI Features](ai-features.md) adds ✨ Suggest and 📋 Summarize to this tab
- [Canned Responses](canned-responses.md) for reusable replies
- [Troubleshooting → Notes and sync](../troubleshooting.md#notes-and-sync)
