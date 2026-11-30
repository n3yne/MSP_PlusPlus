# Solutions Chat

[Docs home](../README.md) › [All plugins](README.md) › Solutions Chat

**Stage:** [Deprecated](../plugin-release-stages.md) · **Category:** AI · **Side panel tab:** 📚 Solutions · **Needs:** [AI Features](ai-features.md) and [Freshservice](freshservice.md) with [its API](freshservice.md#the-freshservice-api) (installed together)

> **Solutions Chat is no longer supported** (from version 0.8.10.2, November 2026) and won't get more updates. [AI Assistant](ai-assistant.md) replaces it: it can search your Solutions articles and read them in full, and it uses the same AI Features and Freshservice setup.
>
> **To switch:** open **Settings → Plugins → Solutions Chat** and click **Switch to AI Assistant**. It installs AI Assistant (or turns it on, if it's already installed), removes Solutions Chat when MSP++ restarts, and offers **Restart now**. Until you switch, the Solutions tab keeps working, shows a banner, and MSP++ reminds you at most once a week (MSP++ 0.8.13 and later show that reminder themselves). See [Deprecated plugins](../plugin-release-stages.md#deprecated-plugins).

A chat that answers questions from your Freshservice **Solutions** (knowledge base) articles, and only from them.

## Using it

- **Ask** – Type a question ("how do we reset MFA for a user?"). It searches Solutions, reads the best matches and answers from them, citing each article with a link that opens it in a new tab.
- **🔎 Check this ticket** – Reads the open ticket (through the API, or the page) and looks for an existing documented solution or SOP for it. Leave **Use the open ticket** ticked to give every question the ticket as context.
- **Nothing documented?** – If no article matches, it says so instead of making up steps. Draft articles are marked as drafts.
- **Copy** or **Add to note** puts the answer and its article links on the clipboard or into the [Notes tab](note-backup.md) (a snapshot is saved first).

## Settings

**Settings → Plugins → Solutions Chat** has no settings of its own. It shows:

- the deprecation notice with **Switch to AI Assistant**,
- whether [AI Features](ai-features.md) has a provider set up,
- whether [the Freshservice API](freshservice.md#the-freshservice-api) is connected,
- **Test a Solutions search**, which checks that your API key can read Solutions articles.

## Data

None of its own. It uses the AI Features and Freshservice settings. The main window keeps when it last showed the weekly reminder (`solutions-chat:deprecation-reminded` in its local storage).

## Limits and known issues

- Freshservice only. The API key needs permission to view Solutions articles.
- Each question makes two AI requests (one to choose search terms, one to answer). With the [Copilot website](ai-providers.md#copilot-website) it makes one: Solutions Chat picks the search words from your question (and the ticket's first line) itself, so you press Send once per question. Articles are shortened to fit Copilot's prompt limit.
- Answers are only as good as your articles: it can't answer from tickets or anywhere else.
- **Add to note** needs [Note Backup](note-backup.md).

## See also

- [AI Assistant](ai-assistant.md), which replaces it
- [AI Features](ai-features.md) and [AI provider setup](ai-providers.md)
- [Freshservice](freshservice.md)
