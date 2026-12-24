# ConnectWise Manage

[Docs home](../README.md) › [All plugins](README.md) › ConnectWise Manage

**Stage:** [Alpha](../plugin-release-stages.md) · **Category:** Sites · **Needs:** nothing

The ConnectWise Manage site plugin makes MSP++ understand ConnectWise Manage pages. It works alongside [Freshservice](freshservice.md): each tab uses the right site automatically.

## What it does

- **Ticket detection** – Reads the ticket number from the address or the page and saves it as `CW-123456`, so it never collides with Freshservice numbers.
- **Note sync** – Lets [Note Backup](note-backup.md#live-sync) sync the Notes tab with the time-entry notes editor and the stopwatch notes. Stopwatch notes are reached by opening the stopwatch popup out of sight, saving it as a draft and closing it again. **Pull from CW** / **Push to CW** copy by hand.
- **Reply box** – Lets [Canned Responses](canned-responses.md) insert replies into the notes editor.
- **Ticket notes for AI** – Gives [AI Features](ai-features.md) Summarize the ticket and its notes (author, date and text), through the [API](#api) when it's set up, else read from the page.
- **Time entries** – Lets [Time Tracker](time-tracker.md) add a time entry through the [API](#api), or without it fill in the hours of the time entry open on the page.
- **With the [API](#api)** – [Ticket Search](ticket-search.md), hover previews in Ticket Search and [Recent Tickets](recent-tickets.md), and [Quick Actions](quick-actions.md) (status, priority, owner, Assign to me, Resolve).
- **Address bar** – Type `CW-12345` in the address bar or `Ctrl+K` palette to open a ticket (needs a ConnectWise tab open, to know your instance).

## Using it

Open ConnectWise Manage (`*.myconnectwise.net`, or your own server) in any tab and sign in. Nothing else to set up unless you use your own server or want the API features.

## API

The API is optional. Without it, everything above that reads the page keeps working.

1. In ConnectWise, open **My Account → API Keys** and add a key. Copy the **public** and **private** key (the private key is only shown once). An administrator can instead make an API member under **System → Members → API Members** and create keys there. The keys can do what that member's security role allows, so the member needs to view and edit service tickets, view members, and add time entries.
2. Get a **Client ID** at [developer.connectwise.com](https://developer.connectwise.com/) (free sign-up, then ClientID under your profile). ConnectWise requires one on every API call.
3. In MSP++, open **Settings → ConnectWise Manage → API** and fill in the Site, Company ID, Public key, Private key and Client ID. Add your member ID (your ConnectWise username) to use **Assign to me** and to put time entries under your name.
4. Press **Test connection**.

### What the API does

| Feature | API calls |
|---|---|
| [Ticket Search](ticket-search.md) | One search per query: by number, or summary, contact name or email, or company name containing the words (10 newest matches) |
| Hover previews | The ticket and its newest note (the preview card keeps each answer for a minute) |
| [Quick Actions](quick-actions.md) | The ticket, its board's statuses, and the priorities and members lists; saving is one change to the ticket |
| [Time Tracker](time-tracker.md) **Log in ConnectWise** | One new time entry on the ticket, ending now and starting the logged minutes earlier. The billable box sets *Billable* or *Do Not Bill* |
| AI Summarize, Canned Responses placeholders | The ticket and its notes (up to 200), or only the ticket for the Contact and Summary placeholders |

Results only come from the site and company the API is set up for. A ticket open on another site, or in a tab whose address names another company, is read from the page instead.

### Rate limits

ConnectWise Manage cloud limits how many API calls a key (and a company) can make in a short time and answers `429 Too Many Requests` when that's exceeded. It doesn't publish a fixed number. MSP++ keeps its use light:

- It only calls the API when you do something: search, hover over a ticket, use Quick Actions, log time or summarize. Nothing polls in the background.
- Searches from the `Ctrl+K` palette wait until you stop typing and are kept for a minute. When a ConnectWise tab isn't active and Freshservice is set up, Ticket Search and the palette search Freshservice instead, until the ConnectWise API keys are entered.
- The board statuses, priorities and members lists are kept for ten minutes (**Refresh** in Quick Actions reads them again).
- After a 429 it makes no more calls until the time ConnectWise asked for has passed (30 seconds when it doesn't say, at most 5 minutes), and says so.

Each person uses their own keys, so a busy team shares only the company's overall limit.

## Settings

| Setting | What it does | Default |
|---|---|---|
| Custom URL | If ConnectWise Manage runs on your own server or domain instead of `myconnectwise.net`, enter its address (such as `https://connectwise.yourcompany.com`). Pages on that host are treated as ConnectWise Manage and get the Chrome user agent and sign-in popups. Only the host name is kept. Reload any ConnectWise tabs that are already open. | empty |
| Use the ConnectWise API | Turns the [API](#api) features on or off without removing the keys. | on |
| Site | The address you sign in to ConnectWise at: `na.myconnectwise.net`, `eu.myconnectwise.net`, `au.myconnectwise.net` or your own server. Cloud API calls go to its `api-` host (such as `api-na.myconnectwise.net`). Empty uses the Custom URL. | empty |
| Company ID | The company you type when you sign in to ConnectWise. | empty |
| Public key, Private key | The API key pair. The private key is stored encrypted, only included in a [password-encrypted backup with API keys ticked](../settings.md#encrypt-the-backup-and-take-api-keys-with-it), and only works with the site, company ID and public key it was saved with: change any of those and it has to be entered again. **Remove private key** deletes it. | empty |
| Client ID | Your ConnectWise developer Client ID (a GUID). | empty |
| Your member ID | Your ConnectWise username, for **Assign to me** and as the member on time entries. Empty leaves time entries to the member the keys belong to. | empty |

## Data

The settings are kept in `settings.json`; the private key is encrypted with Windows' data protection (`cwApiPrivateKeyEncrypted`). Nothing from the API is saved to disk. Notes are saved by [Note Backup](note-backup.md#data) under `CW-<number>`.

Notes from the older ConnectWise Manage++ app are copied in automatically at start-up; see [Note Backup → Notes from ConnectWise Manage++](note-backup.md#notes-from-connectwise-manage).

## Limits and known issues

- From 0.8.14.1 (with MSP++ 0.9.0 or newer) the ConnectWise API calls go through the same Windows proxy settings and certificate store as the tabs, so they work behind a proxy or a firewall that inspects TLS. Older MSP++ versions keep using the plain network route.
- From 0.8.14.0 the plugin reads and saves its encrypted credentials through Electron's async `safeStorage` calls, so it needs MSP++ 0.8.16 or newer; older apps keep the previous version. Keys and sign-ins saved before stay readable.
- The API features haven't been tried against a live ConnectWise Manage yet.
- [SLA Countdown](sla-countdown.md), [Ticket Notifications](ticket-notifications.md) and the [Metrics Bar](metrics-bar.md)'s API counts are still Freshservice only. They check on a timer, which would use far more API calls.
- Only service tickets work with the API, not project tickets, activities or opportunities.
- Quick Actions has no Group box on ConnectWise, and doesn't move tickets between boards. Statuses are the ones on the ticket's own board; **Resolve** picks the first closed status (such as `>Closed`) unless one is named Resolved.
- Ticket Search matches whole phrases (`printer jam` finds "Printer jam" but not "jam in printer"). Quotes, backslashes and `%` are left out of the search.
- Without the API, [Time Tracker](time-tracker.md) fills in an open time entry but doesn't save it: press Save in ConnectWise. The billable box then has no effect.
- Ticket detection and note sync read the page, so a ConnectWise Manage layout change can break them until the plugin is updated.

## See also

- [Freshservice](freshservice.md)
- [Site plugins](../sites.md), for developers
- [Troubleshooting → Sites and sign-in](../troubleshooting.md#sites-and-sign-in)
