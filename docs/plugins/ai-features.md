# AI Features

[Docs home](../README.md) › [All plugins](README.md) › AI Features

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** AI · **Needs:** MSP++ 0.8.7 or later, an AI provider account, and [Note Backup](note-backup.md) for its buttons · **Used by:** [AI Assistant](ai-assistant.md), [Work Queue](work-queue.md)

Adds **✨ Suggest** and **📋 Summarize** to the [Notes tab](note-backup.md). Works with Hatz AI, OpenAI, Anthropic, Azure OpenAI, Microsoft 365 Copilot, and the Copilot website signed in inside MSP++.

## Using it

- **✨ Suggest** – Sends your current note to the AI and shows an improved version in a review box, with the AI's Markdown (bold, lists, headings, links, code) turned into real formatting. Nothing changes until you **Apply**. To adjust it, type an instruction in **Refine** ("make it shorter", "write it for the client") and click **↺ Refine**.
- **📋 Summarize** – Reads the ticket's description, replies and notes and asks the AI for a short bullet-point summary. **Insert** adds it to your note (a snapshot is saved first), with the same formatting. With [Note Backup's formatting sync](note-backup.md#formatting-and-pictures) on, that formatting reaches the Freshservice editor too.

Where the ticket text comes from:

- [Freshservice](freshservice.md): through [the API](freshservice.md#the-freshservice-api) when it's set up, otherwise from the page.
- [ConnectWise Manage](connectwise-manage.md): the ticket's notes, from the page.
- Any other page: the page's visible text.

## Setting it up

1. Open **Settings → Plugins → AI Features**.
2. Choose a **Provider** and fill in what it asks for:
   - **Hatz AI** – an API key from the [Hatz Admin Dashboard](https://ai.hatz.ai).
   - **OpenAI** – a key from [platform.openai.com](https://platform.openai.com/api-keys).
   - **Anthropic** – a key from [console.anthropic.com](https://console.anthropic.com/settings/keys).
   - **Azure OpenAI** or **Microsoft 365 Copilot (API)** – see [AI provider setup](ai-providers.md). Azure OpenAI needs an Azure resource; the Copilot API needs a Copilot licence and one-time admin consent.
   - **Copilot website (no setup)** – sign in to Copilot in a window MSP++ opens. No key or Azure setup. See [AI provider setup → Copilot website](ai-providers.md#copilot-website).
3. For Hatz, OpenAI and Anthropic, pick a **Model**. The list fills in once a valid key is saved.

## Settings

| Setting | What it does | Default |
|---|---|---|
| Provider | Which AI service to use. | Hatz AI |
| API Key | The provider's key (stored encrypted). | empty |
| Model | The model to use (Hatz, OpenAI, Anthropic). | – |
| Endpoint, Deployment Name | Azure OpenAI only. See [AI provider setup](ai-providers.md#azure-openai). | empty |
| Directory (Tenant) ID, Application (Client) ID, Sign in, Copy admin consent link | Microsoft 365 Copilot (API) only. Empty IDs use MSP++'s own app registration with any work account (AI Features 0.8.12.0+); enter your company's own to override. See [AI provider setup](ai-providers.md#microsoft-365-copilot). | empty |
| Chat site | Copilot website only: which site to use. | Microsoft Copilot (work account) |
| Chat site address | Copilot website with **Other chat site** only. | empty |
| Use Windows Device Sign-On | Copilot website on Windows only, MSP++ 0.8.6 to 0.8.8: prove this company PC to Microsoft sign-in, like Edge, for Conditional Access. From MSP++ 0.8.9 it's in [Sign-In & Permissions settings](../settings.md#sign-in--permissions) and covers the whole app; this page just points there. See [AI provider setup](ai-providers.md#copilot-website). | on |
| Send Automatically (experimental) | Copilot website only: send and read replies in a hidden window. See [AI provider setup](ai-providers.md#copilot-website). | off |

## Data

Settings and the encrypted API key are in `settings.json`. A Microsoft 365 sign-in is kept encrypted in `plugins\ai-features\m365-token.dat` and deleted when you sign out. The Copilot website's sign-in lives in its own browser profile (`Partitions\msp-copilot-web`), cleared by **Sign out**. See [Files and folders](../data-files.md#plugin-data-datapluginsplugin-id).

## Privacy

Suggest sends your note to the provider. Summarize sends the ticket's text, which can include the requester's name, email and anything in the conversation. Use a provider your organisation has approved.

## Limits and known issues

- From 0.8.14.6 (with MSP++ 0.9.0 or newer) requests to Azure OpenAI, OpenAI, Anthropic, Hatz and Microsoft 365 Copilot (sign-in and Graph) go through the same Windows proxy settings and certificate store as the tabs, so they work behind a proxy or a firewall that inspects TLS. Older MSP++ versions keep using the plain network route.
- From 0.8.14.1 the plugin reads and saves its encrypted credentials through Electron's async `safeStorage` calls, so it needs MSP++ 0.8.16 or newer; older apps keep the previous version. Keys and sign-ins saved before stay readable.
- Web search for other plugins (0.8.14.8): `complete` accepts `web: true`, which lets Microsoft 365 Copilot search the web for that request (default off, so Summarize and Suggest never search; the website ignores it) and returns the links it cited as `sources: [{ title, url }]`. `info.webSearch` says how the provider can search: `"native"` (Microsoft 365 Copilot), `"prompt"` (the Copilot website, steered only by the prompt), `"tool"` (Azure OpenAI) or `false`. AI Features also answers `assistant-tools` and `assistant-lookup` like a site plugin does: one tool, `web_search` (`native: true` for Microsoft 365 Copilot and the website, which search on their own; for Azure OpenAI `assistant-lookup` runs it through the Responses API with the query scrubbed of emails, IP addresses, phone numbers and long numbers, and returns `{ label, query, sources, content }`).
- The buttons live in the Notes tab, so [Note Backup](note-backup.md) has to be installed and turned on.
- A saved key only works with the provider (or Azure endpoint) it was entered for. Switching provider means entering that provider's key; the old key is never sent to the new one.
- Each click is one request to your provider and counts toward its usage and cost.
- With the Copilot website, other plugins can upload up to 5 pictures or files (10 MB each) into the chat: `info.attachments` says what the provider takes (`images`, `files`; all false for Microsoft 365 Copilot and Hatz) and `complete` accepts `attachments: [{ name, mediaType, data (base64) }]`. They are given to the page (pasted, chosen in its file input, or dropped) before the prompt is typed, and Send waits for the upload. If the page doesn't take them, the request is left unsent in the Copilot window with the files to add by hand; see [AI Assistant](ai-assistant.md#attachments).
- Azure OpenAI, OpenAI and Anthropic take pictures for other plugins through tool calling (0.8.14.4): `info.attachments` says `images: true, inline: true` (up to 10 pictures per request, 4 MB each, 20 MB in all) and a user message sent to `chat-tools` can carry `images: [{ mediaType (png, jpeg, gif, webp), data (base64), name }]`. They go to the provider as `image_url` parts (Azure OpenAI, OpenAI) or `image` blocks (Anthropic), and aren't counted against the text limit. A model that can't read pictures gets a clear error ("This Azure OpenAI deployment can't read pictures…"). Microsoft 365 Copilot's API takes no pictures, so `info` says `images: false` for it, as for Hatz.
- With the Copilot website and Send Automatically on, other plugins (the AI Assistant) can send a request longer than one message as up to 3 parts in the same Copilot chat: `info` reports `maxParts` (3, or 1 when Send Automatically is off) and `complete` accepts `parts` instead of `prompt`. `complete` also says whether the request went into the Copilot chat that was already open (`continued`) and returns Copilot's replies to the earlier parts (`partReplies`). A part Copilot doesn't confirm fails the request; see [AI Assistant](ai-assistant.md#long-requests-on-the-copilot-website-sent-in-parts).
- With the Copilot website, each request waits for you to press Send in the Copilot window (unless Send Automatically is on), and prompts are shorter, so long notes lose some ticket context.

## See also

- [AI provider setup](ai-providers.md) for Azure OpenAI and Microsoft 365 Copilot
- [AI Assistant](ai-assistant.md), which uses the provider set up here
