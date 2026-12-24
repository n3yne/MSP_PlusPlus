# Canned Responses

[Docs home](../README.md) › [All plugins](README.md) › Canned Responses

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** Notes & Replies · **Side panel tab:** 💬 Replies · **Needs:** a [site plugin](README.md#sites) to insert into the reply box (Copy works anywhere)

Saved replies you can drop into a ticket in one click, with placeholders for the requester, ticket and your name.

## Using it

- **Insert** – Open the 💬 Replies tab and click a reply. It goes in at the cursor in the ticket's reply box: the [Freshservice](freshservice.md) reply or note editor, or the [ConnectWise Manage](connectwise-manage.md) notes editor. Nothing already in the box is replaced.
- **Search** – Type in the search box and press `Enter` to insert the top match, or use the arrow keys to pick another.
- **Copy** – Puts the filled-in reply on the clipboard, for sites without reply box support.
- Replies are grouped by category.

### Text expander

Give a reply a **trigger**, such as `;vpn`, in Settings. Then type the trigger at the end of a word in a text box (a reply or note editor, a search box, the [Note Backup](note-backup.md) Notes tab) and it is replaced by the reply, with the placeholders filled in. The side panel notes what it expanded and any placeholders you still need to fill in.

- A trigger is 2 to 30 characters with no spaces. Starting it with a symbol like `;` or `/` keeps it from firing in ordinary words. It isn't case sensitive.
- It expands the moment the last character is typed, so no trigger can be the start of another (`;vpn` and `;vpn2` can't both exist). Settings tells you if they clash.
- It only works when the trigger follows a space, a line start or the start of the field, and never in password boxes.
- It works in the Notes side panel tab (needs Note Backup 0.9.1.0 or later). `{{requester}}` and the other ticket placeholders come from the ticket open in the active tab.
- In web pages, by default it only watches tabs on a [site plugin](README.md#sites) (Freshservice, ConnectWise Manage). Turn on **Expand in any web page** to use it on every site.
- Undo (`Ctrl+Z`) in the page steps back through the expansion as it would for typed text.
- It is all local. A small script in the page only looks for your triggers; what you type is never stored or sent anywhere. From 0.8.14.0 the script runs in a separate, isolated world of the page, so the page itself can't read your triggers. It only expands after a real key press (within about a second), so a page can't fake typing a trigger to make MSP++ type a reply into it. There is no polling, and the Freshservice API is only used for `{{requester}}` and `{{subject}}` as before.

### Placeholders

| Placeholder | Filled with |
|---|---|
| `{{requester}}` / `{{requester_first}}` | The requester's name / first name |
| `{{subject}}` | The ticket subject |
| `{{ticket}}` | The ticket number |
| `{{agent}}` / `{{agent_first}}` | Your name / first name (from Settings) |
| `{{date}}` / `{{time}}` | Today's date / the time now |
| `{{site}}` | The site, e.g. Freshservice |

On Freshservice the requester and subject come from [the API](freshservice.md#the-freshservice-api) when it's set up, otherwise from the page. Any placeholder that can't be filled is left as it is, and the panel tells you which ones to fill in.

## Settings

**Settings → Plugins → Canned Responses**

| Setting | What it does | Default |
|---|---|---|
| Your name | Used for `{{agent}}` and `{{agent_first}}`. | empty |
| Expand triggers as I type | Turns the text expander on or off. | on |
| Expand in any web page | Also expand on tabs that aren't on a site plugin. | off |
| Replies | Add, edit, delete and reorder replies. Each has a name, an optional category, an optional trigger and the text. | none |

## Data

Replies are stored in `settings.json`, so [Export Settings](../settings.md#move-settings-to-another-pc) takes them to another PC.

## Limits and known issues

- Up to 200 replies, each up to 10,000 characters.
- Replies are plain text with placeholders; there's no rich formatting.
- Inserting needs the site's reply box to be open on the page.
- The expander types into the field you're in, and only plain text goes in. In a rich editor, blank lines come out as the editor's own line breaks. It hasn't been tried on a live Freshservice or ConnectWise page yet.
- Triggers are matched on text typed in one go within a line, so a trigger split by formatting (for example half bold) doesn't expand.
- A page can see a reply once you really type its trigger into one of its fields, as with any typing, so leave **Expand in any web page** off for sites you don't trust.

## See also

- [Note Backup](note-backup.md) for longer notes and templates
