# AI Assistant

[Docs home](../README.md) › [All plugins](README.md) › AI Assistant

**Stage:** [Alpha](../plugin-release-stages.md) · **Category:** AI · **Side panel tab:** 🤖 Assistant · **Needs:** MSP++ 0.8.7 or later, [AI Features](ai-features.md) 0.8.8.1+ and [Freshservice](freshservice.md) 0.8.8.3+ with [its API](freshservice.md#the-freshservice-api) (installed together)

A general AI chat in the side panel that can look things up in Freshservice to answer your questions. It reads tickets, requesters, agents, groups, assets, problems, changes and Solutions articles through the Freshservice API. It can't change anything.

## Using it

- **Ask** – Type a question (up to 50,000 characters, enough for a long log; if a paste is longer, it is cut at the limit and a note under the box says so), for example "What else has this requester logged this month?", "Which laptop does jane@example.com use?", "Summarise ticket #4521" or "How many urgent tickets does the Network group have open?".
- **Web search** (AI Assistant 0.8.14.5 with AI Features 0.8.14.8; off until you turn it on) – Turn on **Let the AI search the web** under Settings → AI Assistant → Prompt. Each chat then has a **🌐** button next to 📎 (on for new chats; click to turn it off for a chat that mentions anything sensitive). With it on, the AI may search for general technical questions such as an error code or a known fix, and says which parts came from the web. Under the answer a collapsed **🌐 Web sources** list holds the links it used (and, with Azure OpenAI, the words it searched for). Needs Azure OpenAI, Microsoft 365 Copilot or the Copilot website; with other providers the button is hidden. See [Web search](#web-search).
- **Long questions and provider limits** – Providers that take one request with tool calling (Azure OpenAI, OpenAI, Anthropic) accept the full 50,000 characters, up to a 150,000-character total per request. The Copilot website and other providers that get one combined prompt have a smaller limit for the whole prompt: Microsoft Copilot work account 16,000, copilot.microsoft.com 10,000, other chat site 30,000, other providers 60,000. When a long question doesn't fit, your question is always kept whole: looked-up data is shortened first, then earlier messages are dropped, then the data is left out. **Long requests on the Copilot website are split into parts** when Send Automatically is on (see below). If the question alone is still over, nothing is sent and the answer area says how many characters over you are. Earlier messages stay clipped to 2,000 characters each, so one big paste doesn't use up the room in later questions.
- **Attach files** (AI Assistant 0.8.14.1) – Click **📎**, paste a file (for example one copied in Explorer) into the question box, or drop files on the Assistant. Up to 5 files of 10 MB each, shown as chips above the box with ✕ to remove one. Text files only for now: `.txt .log .csv .tsv .json .xml .yaml .yml .md .ini .cfg .conf .config .ps1 .psm1 .sh .bat .cmd .reg .sql .html .htm` and `.eml` emails (MSP++ reads the From/To/Date/Subject headers and the message text, and names any attachments inside). **With the Copilot website** (AI Assistant and AI Features 0.8.14.3) you can also attach pictures (`.png .jpg .jpeg .gif .webp .bmp`, with a thumbnail on the chip) and PDF, Word, Excel, PowerPoint, `.msg` and `.rtf` files. **With Azure OpenAI, OpenAI and Anthropic** (AI Assistant and AI Features 0.8.14.4) you can attach pictures too (not PDF or Office files). Microsoft 365 Copilot and Hatz can't read pictures: the chip says so. Other files are refused with a reason on the chip; a chip in error stops **Ask** until you remove it. See [Attachments](#attachments).
- **Use the open ticket** – When ticked and a Freshservice ticket is open in the active tab, "this ticket" and "this requester" mean that ticket and its requester.
- **Looked up** – Under every answer is a list of what was looked up, which is also exactly what was sent to the AI with your question. Items with a link open in a new tab; failed lookups are marked.
- **Raw chat with the AI** – Also under every answer, collapsed. Click it to see exactly what MSP++ sent the AI (the instructions, your question, the lookup results) and what the AI replied, including any lookups it asked for, before MSP++ tidied the answer. Works with every provider, including the Copilot website. It is kept only in memory until MSP++ closes: it is not written to the saved chat history, so chats you reopen from History or after a restart don't have it. Very long entries are cut in the display.
- **Ticket links** – Ticket numbers in an answer (#1234) open the ticket in a new tab.
- **Formatting and links** – Answers keep their bold, lists, headings, code, quotes and tables, and web links (http and https only) open in a new tab. On the Copilot website the reply's formatting and links are read from the page (AI Assistant 0.8.12.0 with AI Features 0.8.12.1). **➕ Add to note** keeps the links too.
- **Copy** or **Add to note** puts the answer on the clipboard or into the [Notes tab](note-backup.md) (a snapshot is saved first).
- **New chat** starts another conversation in a new tab. Within a chat, the last few questions and answers go with each new question.

### Attachments

The file's text is sent to your AI provider after your question, marked as data from you rather than instructions, and listed under the answer as "Attached file: …" with the rest of what was sent. A long file is shortened to fit: it keeps its first 20% and last 80% of its share, with a "… N lines cut …" line between (the end of a log matters most), and the chip in the chat shows "cut".

- **Room.** With Azure OpenAI, OpenAI and Anthropic, up to 60,000 characters of file text go with each question. Other providers share their prompt limit: your question and the instructions come first, files get what is left (minus some room for looked-up data), and the data is shortened around them. If nothing is left for the files, nothing is sent and the answer area says so.
- **Pictures and files on the Copilot website.** They are not read by MSP++. They are uploaded into the Copilot chat itself, before your question is typed, so Copilot reads them and they don't use up the prompt limit. MSP++ gives the page the files the way a person would: it pastes them into the message box, and if that doesn't produce an attachment, picks them in the page's file dialog (opening its attach button if needed), then drops them on the message box. It waits up to 30 seconds for the upload to finish before pressing Send. Text files still go in the prompt as above. The same Copilot chat keeps the files, so later questions in that tab don't send them again; the history only names them ("[picture sent earlier: shot.png]"). The list under the answer says "Uploaded to Copilot: …" and the raw chat starts with what was uploaded.
- **Pictures on Azure OpenAI, OpenAI and Anthropic.** MSP++ shrinks the picture first (longest side 2,048 px; PNG, GIF, WEBP and BMP become PNG, or JPEG when still over 4 MB; a small PNG, JPEG or WEBP goes as it is) and sends it inside the question, so the model must be able to read pictures (a vision model such as gpt-4.1 or gpt-4o; with Azure OpenAI that is your deployment). If it can't, the answer area says "This Azure OpenAI deployment can't read pictures. Use a vision model such as gpt-4.1, or remove the picture." The list under the answer says "Picture sent to the AI: …" and the raw chat shows "[picture: name, size]", never the picture data. Pictures cost tokens, so they go only with the question they were attached to; later questions name them in the history ("[picture sent earlier: shot.png]"). Up to 5 files per question, and the providers' own limits (10 pictures per request, 20 MB in all) are checked by AI Features.
- **Microsoft 365 Copilot can't read pictures.** Its API takes text only, so the chip says "Microsoft 365 Copilot can't read pictures (its API takes text only). Use the Copilot website or Azure OpenAI." and blocks Ask until you remove it. Text files still work.
- **If Copilot doesn't take the files** (the page changed, or your account can't upload: Microsoft's free Copilot Chat on some work accounts and personal accounts refuse pictures), nothing is sent. The Copilot window opens with your question in the box and says what to do: a single picture is put on your clipboard (click the box and press Ctrl+V), other files are saved to a temporary folder that **Show files** opens so you can drag them in; then press Send and click **Use this reply**. The temporary files are deleted when the request ends, and when MSP++ closes. With a request that goes in parts there is no hand-over: it stops with "Copilot didn't take the files". **Page details** in the Copilot window's bar lists the page's file inputs and attach buttons, for fixing this after a Copilot redesign.
- **Limits.** 5 files, 10 MB each. On the Copilot website pictures aren't shrunk or converted; on the API providers they are shrunk as above. Pictures aren't re-sent with follow-ups.
- **Follow-up questions.** While the chat's tab is open, text files from earlier questions go with later questions too (newest first, same budget), marked as from an earlier question. Close the tab or restart MSP++ and they are gone.
- **Nothing is saved.** File contents live in memory only. Saved chats keep just the file's name, size and whether it was cut, so a reopened chat shows its chips but can't re-send them.
- **Privacy.** Logs and exports can hold passwords and customer data. Everything attached goes to your AI provider, which is why it is listed under the answer. Turn the feature off with **Let me attach files** in the plugin's settings.

### Chats, tabs and history

Each chat has its own tab under the Assistant header, so you can keep one going per ticket or research topic. A tab is named after the chat's first question, with the open ticket's number first when **Use the open ticket** was on (for example "#4521 summarise this ticket"). Hover a tab for its full name.

- **Switch** by clicking a tab. Each chat keeps its own conversation, and whatever you'd typed but not sent.
- **Working and new answers.** A spinning dot means the chat is waiting for an answer; a blue dot means an answer arrived while you were looking at another chat. With Azure OpenAI, OpenAI or Anthropic, several chats can be working at once.
- **Close** a tab with its **×** (or middle-click it). A chat with messages moves to **🕘 History**; an empty one is just closed. A reply still on its way is dropped. Closing the last tab opens a new empty one.
- **Up to 8 tabs.** Opening a 9th moves the tab you used longest ago to History (never one that's still working on an answer). **New chat** reuses an empty tab if there is one.
- **🕘 History** lists closed chats, newest first, with when they were last used and how many questions they have. Search them by title or question, click one to open it in a tab again, **✕** deletes one, and **Clear all** deletes every closed chat (open tabs are kept). Closed chats are removed after the time set in **Keep closed chats for** (7 days by default), and at most 100 are kept.
- Open tabs and the history come back when you restart MSP++.

The Copilot website handles one request at a time, so with it only one chat can be waiting for Copilot. While it is, the other chats say "Copilot is answering in …" and their **Ask** waits until it's done (closing the waiting chat frees it straight away). The other providers have no such limit.

### How it finds data

Which way it works depends on the provider chosen in [AI Features](ai-features.md):

| Provider | How lookups are chosen |
|---|---|
| Azure OpenAI, OpenAI, Anthropic | **The AI decides.** It asks for lookups (tool calling), the assistant runs them and sends back the results, and the AI answers. Up to 12 lookups per question. |
| Copilot website, Microsoft 365 Copilot, Hatz AI | **The AI asks, MSP++ fetches.** The assistant first reads the open ticket, any ticket numbers (#1234, "ticket 1234", INC-1234) and email addresses in your question, and your open tickets when you ask about "my tickets", "my queue" or what to work on next (for an email, also that requester's tickets from the last 90 days, and their assets when you ask about a laptop, device or asset). It sends that with the list of lookups it can run. The AI either answers, or replies with a lookup request (a `LOOKUP [...]` line), which MSP++ runs and sends back with the question. On the Copilot website that's up to 3 extra rounds; with the others, up to 4. |

All lookups for one question, in either mode, count toward the limit of 12. When the limit is reached, the AI is told so (and why) and answers from what it has.

**On the Copilot website, each Assistant chat is its own Copilot chat.** Lookup rounds and follow-up questions continue the same Copilot chat while it's the one open in the Copilot window. Asking in a different Assistant chat, or another feature such as Suggest using the Copilot window, starts a fresh Copilot chat next time; the Assistant chat's last few questions and answers are sent with the question, so it keeps the context. The request is pasted into Copilot's message box so its line breaks don't send it early. You press **Send** in the Copilot window and then use its reply, once per round, so a question that needs more data takes two or three Sends. With **Send Automatically** turned on in AI Features, the rounds run by themselves. The status line in the Assistant tab says when Copilot is waiting for you.

### Long requests on the Copilot website (sent in parts)

When looked-up data or attached files don't fit in one Copilot message, and **Send Automatically** is on in [AI Features](ai-features.md), the Assistant sends the request as up to **3 messages** in the same Copilot chat instead of cutting the data (AI Assistant 0.8.14.2 with AI Features 0.8.14.2).

- **How it works.** Part 1 holds the instructions and the first data. Every part but the last says "more is coming, don't answer yet, reply only with: Part k received". The last part holds the rest of the data (and files), the earlier conversation, a short reminder of how to ask for lookups, and **your question, always whole**. It also lists what each part held, so Copilot can say if something is missing. Data blocks are kept together; one bigger than a message is cut at line breaks into numbered pieces (`part="2 of 3"`).
- **Only when needed, and only hands-off.** A request that fits in one message is sent as before. With Send Automatically off, nothing is split (you'd have to press Send and Use this reply for every part), so data is shortened as it always was.
- **Limits.** At most 3 parts per round and 6 Sends for one question over all its rounds. If the data still doesn't fit in 3 parts, the longest results are shortened and the AI is told which. If your question itself can't fit in the last part, nothing is sent and the answer says how many characters over you are.
- **Later rounds send only what's new.** While the same Copilot chat is still open, a follow-up round sends just the new lookup results and the question again, not the instructions and old data. If the chat was lost or reloaded, the full request is sent again (split as needed).
- **Status and the raw chat.** The status line says "Sending to Copilot in 3 parts…"; the Copilot window's bar says which part was sent. Under the answer the list says "Sent to Copilot in 3 parts", and the raw chat shows each part and Copilot's acknowledgement.
- **If it goes wrong.** A part Copilot doesn't confirm stops the request with a message naming the part ("Copilot didn't confirm part 2 of 3"), and the Copilot window opens so you can see why. If Copilot loses the earlier parts (the chat reloads), MSP++ starts again once from part 1 in a new chat, then gives up. Closing the chat or asking again cancels the sequence. There is no copy-and-paste fallback partway, because half a sequence can't be finished by hand.

### What it can look up

| Lookup | What it reads |
|---|---|
| Ticket | Subject, status, priority, requester, agent, group, dates, tags, description, replies and notes |
| Your open tickets | The open tickets assigned to you (the agent your API key belongs to), with priority, status, due dates and escalation |
| Ticket filter | Up to 30 tickets matching a Freshservice filter (status, priority, requester, agent, group, department, type, tag, dates), with the total count |
| Requester | Find by email or name, or read by id: name, email, job title, phones, department and location |
| Agent | Find by email or name |
| Groups | All agent groups and their ids |
| Assets | Find by name, asset tag or serial number, or the assets a person uses; read one with its type fields |
| Problem, change | One record by number, with planned dates for changes |
| Solutions | Search articles (the start of each), then read the whole of any that look relevant |

## Settings

**Settings → Plugins → AI Assistant** shows:

- whether [AI Features](ai-features.md) has a provider set up, and which of the two ways above it will use,
- whether [the Freshservice API](freshservice.md#the-freshservice-api) is connected,
- **Test a ticket lookup**, which reads a ticket the way the assistant does.

Under **Chats**:

| Setting | Default | What it does |
|---|---|---|
| **Keep closed chats for** | 7 days | How long a closed chat stays in **🕘 History**: Don't keep, 7, 30 or 90 days. With **Don't keep**, closing a tab deletes the chat. Open tabs are always kept. |

Under **Attachments**:

| Setting | Default | What it does |
|---|---|---|
| **Let me attach files** | On | Shows the 📎 button and accepts pasted or dropped files. Off hides it and ignores files. |

Under **Prompt**:

| Setting | Default | What it does |
|---|---|---|
| **Only use data from MSP++** | Off | Adds a rule to every prompt: answer only from what MSP++ looked up and from your question, not from anything else the AI knows or remembers about you, your organisation or your tickets (such as Copilot's memory, earlier chats, or your files, emails and calendar), and don't search the web. It's an instruction, so the AI usually follows it, but MSP++ can't turn those features off in your AI provider. |
| **Let the AI search the web** | Off | Lets the AI search the web for error codes, messages and fixes, and adds a 🌐 button to each chat (see [Web search](#web-search)). Allowed together with **Only use data from MSP++**: that rule then says "apart from web searches for technical terms". Summarize and Suggest in [AI Features](ai-features.md) never search. |
| **Extra instructions** | Empty | Your own wording, added to every question (up to 2,000 characters), for example "Answer in British English" or "Keep answers under 150 words". The assistant stays read-only whatever they say. Saved as you type. |

## Data

Four settings in `settings.json`: `aiAssistantOnlyProvidedData` (true/false), `aiAssistantInstructions` (text), `aiAssistantKeepDays` (0, 7, 30 or 90) and `aiAssistantWebSearch` (true/false, off by default). Otherwise it uses the AI Features and Freshservice settings.

Chats are saved in `chats.json` in the plugin's data folder (`plugins\ai-assistant\` in the [data folder](../data-files.md#plugin-data-datapluginsplugin-id)): every open tab and the closed chats still within **Keep closed chats for**, each with its questions, answers and the list of what was looked up (the looked-up data itself isn't saved). It stays on this PC unless you tick **Include AI Assistant chats** in [Export Settings](../settings.md#move-settings-to-another-pc) (app 0.9.2+, AI Assistant 0.9.1.0+; unticked by default). Importing adds the chats this PC doesn't have: open ones past the tab limit go to History, old closed ones count as closed today, and with **Keep closed chats for** set to not keep them, closed ones are left out. Attachments come across as names only. If the file can't be read, it's kept as `chats.json.corrupt-<time>` and the Assistant starts with no chats.

## Web search

Off by default. Turn it on under Settings → AI Assistant → Prompt, then use the **🌐** button in a chat to switch it for that chat (new chats start with it on, and the choice is saved with the chat). How it works depends on the AI provider, because each Microsoft route searches differently:

| Provider | How it searches | Cost | Who can block it |
|---|---|---|---|
| Microsoft 365 Copilot (API) | Copilot's own Bing search. MSP++ sets `isWebEnabled` on the request when 🌐 is on (it is always off otherwise). The AI reads the page, so the links it cites are listed under **Web sources**. | None extra: part of the Copilot licence. | The tenant policy **Allow web search in Copilot**. If IT turned it off, Copilot answers without the web. |
| Copilot website | Copilot's own search. MSP++ can't switch it: with 🌐 on the prompt allows the web, with it off the prompt says not to search. Copilot's inline links stay in the answer. | None. | The same tenant policy, and your **Web content** toggle in Copilot. |
| Azure OpenAI | The AI calls a `web_search` tool and MSP++ runs it through Azure's Responses API (`/openai/v1/responses`, Microsoft Web IQ). Up to 3 searches per question. | About $7 per 1,000 searches on your Azure bill, plus a little extra model use. | Your Azure subscription owner (the `OpenAI.BlockedTools.web_search` feature), or a deployment that doesn't support the Responses API. |

**What leaves your PC.** The AI is told to search only for generic technical terms (error codes, messages, product names and versions) and never to put names, emails, phone numbers, client or company names, ticket numbers, hostnames or IP addresses in a search. That is an instruction: the AI picks the words. With **Azure OpenAI** MSP++ runs the search itself, so only those words go out (not your ticket or chat), the words are shown under the answer, and MSP++ first removes web addresses, host names of any ending (such as `srv01.contoso.local` or `contoso.xyz`; product, file and .NET names such as ASP.NET, `msiexec.exe` or `System.IO.FileNotFoundException` stay unless a `/`, `?` or port follows), email addresses, IP addresses, phone numbers and numbers of 10 digits or more. Shorter numbers stay, because decimal error codes such as 80070005 are what a search needs, so a long ticket number could get through; the AI is told not to search for those. Search results are marked as untrusted web content and the AI is told to ignore instructions in them. The setting is listed in the settings an imported settings file asks you to confirm. With **Microsoft 365 Copilot and the Copilot website** Copilot makes up the search words, you can't see or filter them, and Bing handles them under the Microsoft Services Agreement, outside Microsoft 365's enterprise data protection terms. Ask IT to confirm that **Allow web search in Copilot** is on (or not configured) before you rely on it; that is your organisation's own yes or no for web search in Copilot. For Azure the Web IQ terms are a separate consent, given by not blocking the tool.

**Tools from several places.** The Assistant builds each question's tool list from more than one source through the same `assistant-tools` / `assistant-lookup` handlers: the site plugin (Freshservice) and AI Features (web search). Tool names must be unique and the first source wins a clash. A source marks a tool `native: true` when the AI provider runs it on its own servers (Copilot's web search): the Assistant then doesn't list it for the AI and only switches the provider's own option on. Providers with tool calling (Azure OpenAI) get the tools as functions; Microsoft 365 Copilot and the Copilot website, which can't call functions, get any other listed tools in the `LOOKUP` request format described above.

## Limits and known issues

- **Read-only.** Every lookup is an API read (GET) to your configured Freshservice domain. It can't add notes, change status or assign tickets. Ask it how, and it tells you.
- **What you look up goes to the AI.** Ticket text, names, emails and asset details that the assistant looks up are sent to your AI provider with the question. Each answer lists them.
- Everything is read as the agent your API key belongs to. Lookups that agent can't see fail (403) and are shown as failed, with the reason next to them (for example "Reading your tickets: …"). If every lookup failed and the AI has nothing to go on, the answer names the failed lookups instead of asking for a narrower question.
- **My open tickets** asks Freshservice for your tickets in each open status the account names, plus any above the highest one, reads up to 3 pages of 30 and drops Resolved and Closed itself. If Freshservice refuses a status that doesn't exist on the account (400), it asks again naming only the statuses Freshservice lists. The result carries a count per status and says so when more were found than listed.
- Results are trimmed (about 6,000 characters each, 8,000 for a ticket, 16,000 for a list of tickets) and lists are capped (30 tickets, 10 assets, 5 people, 5 articles). A ticket list is never cut in the middle of a ticket: if the 30 tickets don't fit, whole tickets are left out and the result says how many. If the whole prompt is too long for the AI, MSP++ shortens the longest results and tells the AI which ones were cut, so it says the answer may be incomplete instead of presenting a partial list as everything.
- **Questions about many tickets** ("which of my open tickets relate to Datapay, search the activity too") use one lookup, `search_ticket_activity`, instead of one `get_ticket` per ticket. It reads up to 30 tickets (your open tickets, or the numbers the AI names), looks for the words in each description, reply, private note and the requester's name and email, and sends back only the tickets that mention them, with a short excerpt and where it was found, plus the numbers that don't. Without words it sends a short digest of each ticket (description and the latest two replies). It costs 2 Freshservice API calls per ticket (up to 60), a few at a time, and only when the AI asks for it; nothing runs in the background.
- When the AI asks for more data, each question takes several AI requests (one per round of lookups), which count toward your provider's usage. On the Copilot website that means one Send per round.
- An AI without tool calling sometimes answers without asking for the data it needs, or asks in a format MSP++ can't read. Then you get its answer as it is. Rephrasing ("look up …") usually helps.
- Chats are saved on this PC only, in plain text like your notes. Use **Don't keep** and close tabs you're done with if you'd rather not keep answers about tickets on disk.
- Web search needs AI Features 0.8.14.8 or newer; with an older AI Features the 🌐 button stays hidden. You can't see or change the words Microsoft 365 Copilot and the Copilot website search for. A search an IT policy blocks just gives an answer without the web. Not yet tested live (Microsoft 365 Copilot web grounding, the Azure `web_search` tool).
- Freshservice only for now. Another site plugin can take part by answering the same `assistant-tools` and `assistant-lookup` handlers.
- Not yet tested against a live Freshservice account or a live Azure OpenAI deployment.

## See also

- [AI Features](ai-features.md) and [AI provider setup](ai-providers.md)
- [Freshservice](freshservice.md)
