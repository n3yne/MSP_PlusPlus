# Freshservice

[Docs home](../README.md) › [All plugins](README.md) › Freshservice

**Stage:** [Beta](../plugin-release-stages.md) · **Category:** Sites · **Needs:** nothing · **Used by:** most other plugins

The Freshservice site plugin is what makes MSP++ understand Freshservice pages. It finds the ticket in each tab, connects the [Notes tab](note-backup.md) to Freshservice's note editor, and provides the Freshservice API that Ticket Search, Quick Actions, SLA Countdown, Work Queue, Ticket Notifications, Time Tracker and the Metrics Bar use.

## What it does

- **Ticket detection** – Reads the record number from the address (`/a/tickets/1234`). Changes, problems and releases are tracked too, as `CHN-45`, `PRB-12` and `RL-3`, so they never collide with ticket numbers.
- **Note sync** – Lets [Note Backup](note-backup.md#live-sync) keep the Notes tab and the open **Add note** / **Reply** editor (or a note box such as the time-entry form) in step as you type. With several editors open, the one you last clicked into is used. With an API key set, your signature is also cut off the notes Note Backup reads (see [Header and footer](note-backup.md#header-and-footer)). From 0.8.12.1 the editor's formatting and pictures come along too, so notes keep them and your signature is put back as Freshservice wrote it (see [Formatting and pictures](note-backup.md#formatting-and-pictures)).
- **Reply box** – Lets [Canned Responses](canned-responses.md) insert replies at the cursor.
- **Ticket list** – From 0.9.2.1, lets Canned Responses [send a reply or note to the tickets ticked in the list](canned-responses.md#send-from-the-ticket-list) (needs the API).
- **Ticket details** – Gives [AI Features](ai-features.md) the subject, status, requester, description and every reply and note, through the API when it's set up and from the page otherwise.
- **Hover preview** – Rest the mouse on a ticket in the [Recent](recent-tickets.md) or [Search](ticket-search.md) tab to see its status, requester, agent and latest reply (needs the API).
- **Hosts** – Covers `*.freshservice.com`, `*.freshworks.com` and `*.myfreshworks.com`, plus your [alias host](#alias-host) and the Home URL's host. Those get a Chrome user agent and sign-in popups in real windows.

## The Freshservice API

Many features read and change tickets through the Freshservice REST API (v2). To set it up, open **Settings → Plugins → Freshservice**:

1. Tick **Read ticket details through the API**.
2. Enter your **Freshservice Domain**, such as `yourcompany.freshservice.com`. It must be a `*.freshservice.com` host: a company address such as `service.yourcompany.com` is refused with an error (and if it's your [alias host](#alias-host), the error names the Freshservice host to use instead).
3. Paste your **API Key**. Find it in Freshservice under your profile → **Profile Settings** → **API Key**.
4. Click **Test connection**.

Everything done through the API is done as the agent the key belongs to. That agent needs permission for what each feature does:

| Feature | Permission the key's agent needs |
|---|---|
| [AI Features](ai-features.md) Summarize and Suggest | View tickets |
| [Ticket Search](ticket-search.md) | View tickets and requesters |
| [Quick Actions](quick-actions.md) | Edit tickets, list agents and groups |
| [Canned Responses](canned-responses.md#send-from-the-ticket-list) from the ticket list | View, reply to and add notes on tickets |
| [Time Tracker](time-tracker.md) logging and [timer sync](time-tracker.md#sync-with-freshservice-timers) | Add and edit time entries |
| [SLA Countdown](sla-countdown.md), [Work Queue](work-queue.md), [Ticket Notifications](ticket-notifications.md) | View tickets |
| [AI Assistant](ai-assistant.md) | View tickets, requesters, agents, groups, assets, problems, changes and Solutions articles (whatever it is asked about) |
| [Metrics Bar](metrics-bar-api-queries.md) counts | View tickets |

**Fallback:** if the API is turned off, not set up, rate-limited or returns an error, or the record is a change, problem or release, features that can read the page do so instead.

**Older settings:** a domain saved by Freshservice versions before 0.8.12.0 that isn't a `*.freshservice.com` host shows an error under the box, and the API isn't used (features read the page instead) until you change it.

**Key safety:** the key is encrypted with the operating system's credential storage, never sent to the main window, and only sent to the configured domain over https. It's tied to the domain it was entered for: change the domain and you'll need to enter the key again. **Remove key** deletes it.

## Writes need the page host

Calls that change something (ticket updates in Quick Actions, replies and notes from Canned Responses, time entries and timers from the Time Tracker) are refused, with a message, when MSP++ doesn't know which instance the ticket is on (for example a timer saved without a ticket link), from 0.8.14.4. Open the ticket in its tab and try again. Reads are unchanged.

## Alias host

If your company reaches Freshservice through its own address (such as `service.yourcompany.com` for `yourcompany.freshservice.com`), enter both under **Settings → Plugins → Freshservice → Alias Host**:

- **Alias host** – your company's address.
- **Freshservice host** – the real `*.freshservice.com` host. Use this one as the API's **Freshservice Domain** too.

Pages opened on the alias load from the Freshservice host instead, with the path, query and `#` unchanged. Form posts to the alias (such as a sign-in response) are left as they are. API calls always go to the `*.freshservice.com` domain above.

## Ticket statuses

Ticket Search, hover previews, Quick Actions, SLA Countdown, the AI features and the Metrics Bar query hint all show your account's status names, custom ones included. The names come from your Freshservice ticket form through the API, are kept for 10 minutes, and fall back to the standard four (Open, Pending, Resolved, Closed) if the API can't be reached.

Freshservice's API doesn't always name custom statuses. A status nobody has named shows as **Status 7** (its number) rather than blank. To give it a name, open **Settings → Plugins → Freshservice → Ticket Statuses**:

- Every known status is listed with its number. Ones marked **not named by Freshservice** are custom statuses the API left unnamed. Resolved and Closed are marked **finished**.
- Type a name in a status's box to use it everywhere. Leave the box empty to use Freshservice's own name. You can rename a standard status too.
- **Look for other statuses** looks through tickets (up to 90, through the ticket filter) for status numbers above 5 that aren't listed yet. Statuses on tickets MSP++ has read since it started are listed even without a scan. If Freshservice refuses a status number the account doesn't have, the scan uses the list of statuses Freshservice gives back instead, and lists any it finds that the form didn't name.

### Which statuses stop the SLA clock

Each status also has a **Stops SLA** box. Tick it for the statuses your SLA policies don't count (Pending, Awaiting Vendor, and so on), so [SLA Countdown](sla-countdown.md) shows **Hold** for those tickets instead of counting down. Freshservice's API doesn't say which statuses stop the clock, so until you tick or untick a box MSP++ guesses by name: Pending, and statuses named On Hold, Awaiting… or Waiting…. Names you type count for the guess.

- The first box you change saves the whole list as it is shown, so the guess for the other statuses stays as it was. From then on only ticked statuses stop the clock, including any custom status added later.
- **Guess which stop the SLA again** (shown once you've changed a box) clears your choice and goes back to the guess by name.
- Resolved and Closed can't be ticked: a finished ticket has no clock running.

Typed names are saved in `settings.json` (`fsStatusNames`), and the ticked statuses as status numbers (`fsSlaPausedStatuses`, not set while MSP++ is guessing). Both move with **Export Settings**.

**For other plugins:** `pluginInvoke("plugin:freshservice:ticket-statuses", { scan })` returns `{ statuses: [{ value, label, apiName, closed, source, slaPaused, slaPausedGuess }], fromAccount, slaPausedChosen, error?, warnings }`, where `source` is `account`, `standard`, `typed` or `unnamed`, `slaPaused` says whether the status stops the SLA clock (the ticked list when `slaPausedChosen`, else the guess) and `slaPausedGuess` is the guess by name.

## Settings

| Setting | What it does | Default |
|---|---|---|
| Read ticket details through the API | Use the API at all. Off: read pages only. | On |
| Freshservice Domain | Your instance's `*.freshservice.com` host, for the API. Other hosts are refused. | empty |
| API Key | Your Freshservice API key (stored encrypted). | empty |
| Alias host / Freshservice host | See [Alias host](#alias-host). | empty |
| Ticket Statuses | Names for statuses, typed over Freshservice's. See [Ticket statuses](#ticket-statuses). | none typed |
| Stops SLA | Which statuses stop the SLA clock for SLA Countdown. See [Which statuses stop the SLA clock](#which-statuses-stop-the-sla-clock). | guessed by name (Pending, On Hold, Awaiting…, Waiting…) |

## Data

Settings, including typed status names, live in `settings.json`; the key is stored encrypted there. The plugin keeps no files of its own. See [Files and folders](../data-files.md).

## Limits and known issues

- From 0.8.14.5 (with MSP++ 0.9.0 or newer) the Freshservice API calls go through the same Windows proxy settings and certificate store as the tabs, so they work behind a proxy or a firewall that inspects TLS. Older MSP++ versions keep using the plain network route.
- From 0.8.14.0 the plugin reads and saves its encrypted credentials through Electron's async `safeStorage` calls, so it needs MSP++ 0.8.16 or newer; older apps keep the previous version. Keys and sign-ins saved before stay readable.
- From 0.8.14.6, **Your open tickets** in [SLA Countdown](sla-countdown.md) no longer fails with a 400 when the status numbers have gaps (for example 2 to 7 and 10).
- The live note editor only exists after you click **Add note** or **Reply**, so sync waits for that.
- Freshservice's API can't search ticket subjects; see [Ticket Search](ticket-search.md#limits-and-known-issues) for how MSP++ works around it.
- Filter queries compare dates as whole days in UTC.
- Custom statuses the API doesn't name show as **Status 7** until you name them under [Ticket statuses](#ticket-statuses). Statuses between the listed ones that no ticket has used yet can't be found by **Look for other statuses**.
- Quick Actions and SLA Countdown work on tickets only, not changes, problems or releases.

## See also

- [ConnectWise Manage](connectwise-manage.md), the other site plugin
- [Site plugins](../sites.md), for developers
- [Troubleshooting → Sites and sign-in](../troubleshooting.md#sites-and-sign-in)
