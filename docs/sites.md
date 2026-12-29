# Site Plugins

[Docs home](README.md) › Site Plugins

MSP++ wraps ticketing sites in tabs and adds features on top of them: a Notes tab that syncs with the page's note editor, AI summaries, knowledge base chat. The core app knows nothing about any particular site. Everything that knows what a site's pages look like lives in a **site plugin**, and the feature plugins talk to whichever site plugin claims the page open in a tab.

Site plugins in this repository (installed from the plugin directory, like every plugin):

| Plugin | Folder | Hosts |
|---|---|---|
| Freshservice | `plugins/freshservice` | `freshservice.com`, `freshworks.com`, `myfreshworks.com`, plus the domain set for its API (which also gets the Chrome user agent and sign-in popups on apps with `api.setSiteHosts`), its alias host, and the Home URL's host (unless another site claims it) |
| ConnectWise Manage | `plugins/connectwise-manage` | `myconnectwise.net` (cloud instances such as `na.myconnectwise.net`), plus the host of its **Custom URL** setting (a self-hosted or custom-domain server) |
| ITFlow | `plugins/itflow` | The host of its **Address** setting (there are no fixed hosts; the adapter matches the whole `https` address) |

Several site plugins can be installed at once. The adapter is chosen **per tab, by URL**, so a Freshservice tab and another site's tab can sit side by side, each with its own ticket detection and note sync.

A site plugin is an ordinary plugin (see [plugins.md](plugins.md)) with two extra parts:

1. a `"site"` block in `manifest.json`, read by the main process, and
2. a renderer script that calls `pluginAPI.sites.register(adapter)`.

---

## 1. The manifest `"site"` block

```json
{
  "id": "freshservice",
  "name": "Freshservice",
  "main": "main.js",
  "renderer": "renderer.js",
  "site": {
    "name": "Freshservice",
    "shortName": "FS",
    "hosts": ["freshservice.com", "freshworks.com", "myfreshworks.com"],
    "defaultUrl": "https://freshservice.com/login",
    "chromeUserAgent": true,
    "color": "#22b573"
  }
}
```

| Field | Type | What core does with it |
|---|---|---|
| `name` | string | Display name. Defaults to the plugin id. |
| `shortName` | string | Short label. Defaults to `name`. |
| `hosts` | string[] | Bare domains (no scheme, port, path or wildcard), up to 20. Each matches that host and all its subdomains. Used for the two items below. |
| `defaultUrl` | string | `http(s)` start page. The first loaded site plugin with one becomes the **Home URL** default for users who haven't set their own. |
| `chromeUserAgent` | boolean | When `true`, requests to `hosts` carry a plain Chrome user agent (no `Electron/…` token), so the site doesn't reject the app as an unsupported browser. Other sites see the real user agent, except Microsoft's sign-in pages, which always get the Chrome user agent so passkey sign-in works. |
| `color` | string | `#rrggbb` (or `#rgb`). Tabs open on the site get a stripe of this colour along the top, so different sites stand out in the tab bar. Users can change or turn off each site's colour, or all of them, in Settings → Tabs & Windows → Colour Tabs by Site. Leave it out for no stripe by default. |

Core also opens **sign-in popups as real windows** (so `window.opener` / `postMessage` handshakes work) when the popup's URL is on one of `hosts` and its path has an auth segment (`/auth`, `/login`, `/sso`, `/oauth`, `/saml`, `/openid`, `/signin`). Popups to Microsoft and Google sign-in pages always open as windows. Every other popup opens in a new tab.

A host that is only known at run time (a self-hosted server from a setting) can be added with `api.setSiteHosts()` in `main.js` (app 0.8.3+, see [`plugins.md`](plugins.md)); it then gets the same user agent and popup handling.

Only an **enabled plugin that loaded** contributes its site block. Invalid hosts are skipped with a warning in the log.

---

## 2. The site adapter (`pluginAPI.sites`)

The renderer script registers an adapter object:

```js
window.pluginAPI.sites.register({
  id: "freshservice",          // required: your plugin id
  name: "Freshservice",        // required
  shortName: "FS",             // optional, used on buttons ("Pull from FS")
  matchesUrl(url) { … },       // required
  recordScript: "…",           // optional page script
  scrapeScript: "…",           // optional page script
  readRecord: async (ctx) => …,// optional
  formatTitle(title) { … },    // optional
  recordLink(url) { … },       // optional
  ticketUrl(query, ctx) { … }, // optional
  notes: { … },                // optional: note editor sync
  reply: { … },                // optional: insert text into the reply box
  ticketSearch: { … },         // optional: searching tickets
  ticketActions: { … },        // optional: changing status, priority, group, agent
  ticketPreview: { … },        // optional: hover preview of a ticket
  ticketSla: { … },            // optional: SLA due times for a ticket
  ticketQueue: { … },          // optional: the user's open tickets, to work through
  timeEntry: { … },            // optional: logging time on a record
});
```

`register()` validates the adapter and throws on a missing or mistyped field. It returns the frozen adapter. Each id can register once.

"Page script" below means a JavaScript expression string run in the tab with `webview.executeJavaScript()`. Write it as an IIFE: `(function() { … return value; })()`. It may return a Promise. It runs in the site's page, so keep it self-contained, and return plain JSON-safe values.

### `matchesUrl(url) → boolean` (required)

True when this site owns the page. Called often (every tab switch, every watcher message), so keep it cheap. Return false for anything that isn't `http(s)`. It may read your own settings (via `pluginAPI.getSettings()` and the `settings:changed` event), for example to claim a customer's custom domain.

If no adapter claims a URL, but the URL is on the host of the user's Home URL and exactly one site plugin is installed, that site is used. This keeps custom domains working for single-site users.

### `recordScript` (page script)

Finds the record open in the tab. Returns `null`, or:

```js
{
  ticket: "123",        // required when found: the key the Notes tab files notes under
  kind: "ticket",       // optional: "ticket", "change", … (site-defined)
  id: "123",            // optional: the record's number as the site's API knows it
  label: "ticket #123", // optional: shown in the UI ("used ticket #123")
  source: "url"         // optional: how it was found, for debugging
}
```

Return `{ ticket: null }` (or `null`) on list pages and anything that isn't one record. Note keys share one storage folder across sites, so **prefix keys that could collide** with another site's numbers. Freshservice keeps bare numbers for tickets (for backward compatibility) and prefixes other record types (`CHN-45`, `PRB-67`, `RL-89`).

### `scrapeScript` (page script) and `readRecord(ctx)`

How the AI features read the open record's description and conversation.

- `readRecord({ webview, url, record })` is tried first. `record` is the `recordScript` result. Return `{ text, source: "api" }` (or `"page"`), or `null` to fall back. Freshservice uses its REST API here.
- `scrapeScript` returns the record's text as one string (keep it under about 15,000 characters). It's used when `readRecord` is missing or returns nothing.

### `formatTitle(title) → string`

Optional. Shortens the tab title for pages this site owns (for example, stripping a product-name prefix).

### `recordLink(url) → string | null`

Optional. A clean link to the record open at `url`, without view, filter or tab parameters, for the tab menu's **Copy Ticket Link**. Return `null` when the URL isn't a record page. The menu item shows for tabs on a site plugin's hosts or the Home URL's host, and is greyed out when no site returns a link. Keep it cheap and pure (no page access): it runs each time the tab menu opens.

### `ticketUrl(query, ctx) → string | null`

Optional. Ticket quick-open: turns what the user typed in the address bar (when it isn't a URL) into a link to that record, e.g. `12345` → `https://acme.freshservice.com/a/tickets/12345`. Return `null` when the query isn't one of yours or you don't know which instance to use. `ctx` is:

| Field | Meaning |
|---|---|
| `active` | `true` when the active tab is on your site. Sites ask for a prefix (`CW-12345`) and accept a bare number only when active, except the one that owns bare numbers (Freshservice). |
| `tabUrls` | The URLs of the open tabs, active tab first. Use the first one on your site to pick the instance. |
| `homeUrl` | The user's Home URL. |

The active tab's site is asked first, then the others in registration order; the first link returned is loaded in the active tab. Keep it cheap and pure (no page access).

### `notes` (note editor sync)

Lets the Notes tab pull from, push to and live-sync with the page's note field.

```js
notes: {
  readScript: "…",                 // page script → { type, text, html? } | null
  buildPushScript(text, html) { … }, // → page script that writes the note, → { type } | null
  watcherScript: "…",              // page script installed once per page load
  watcherPrefix: "[XX-SYNC] ",     // console prefix the watcher writes with
  fieldTypes: ["editor", "textarea"],
  fieldTypeLabel(type) { … },      // optional: "note editor", "time entry", …
  pushDelay(type, siteState) { … },// optional: ms before a live push
  onWatcherMessage(msg, siteState) { … }, // optional: your own watcher message kinds
  boilerplate: async () => [ … ],  // optional: texts the site adds to a reply by itself
}
```

- **`readScript`** returns the visible note field's type (one of `fieldTypes`) and its plain text, or `null` when there's no field. Normalise the text the same way the Notes tab does, so panel and page text compare equal: replace non-breaking spaces with spaces, trim, and collapse three or more newlines to two.
  - Optional `html` (Note Backup 0.8.12.1+): the rich editor's `innerHTML`, so the Notes tab keeps formatting and pictures and puts the header and footer back as HTML. Leave it out for plain fields, or when it's very large (Freshservice sends up to 8 MB). Note Backup cuts it at the same places as the text, checking that the HTML's letters match the text; when they don't, it uses the text. Pictures in it are copied into the note through a script in the page (`fetch` with the page's cookies, else a canvas), so relative and signed-in links work.
- **`buildPushScript(text, html)`** returns a page script that writes the note into the field and returns `{ type }`, or `null` when there's no field. `text` is plain text with `\n` line breaks. `html` (Note Backup 0.8.12.1+) is the same note as HTML, header and footer included, already cleaned, or `null`: write it to a rich editor when it's a non-empty string, else write `text`. Plain fields always get `text`. Embed both with `JSON.stringify`. It may be async (return a Promise from the page script), for example to open and close a popup.
- **`watcherScript`** is installed after each page load in pages the site claims. It must guard against double installation (e.g. `if (window.__xxWatcher) return;`). It reports changes by writing `console.log(watcherPrefix + JSON.stringify(message))`. Messages:

  | Message | When |
  |---|---|
  | `{ kind: "fields", type }` | The target field changed. `type` is one of `fieldTypes`, or `null` for no field. |
  | `{ kind: "focus", focused }` | The page field gained or lost focus. |
  | `{ kind: "input", field, text, html? }` | The user typed in the page field. `text` is the normalised plain text, `html` optionally the rich editor's HTML as in `readScript` (keep it small: Freshservice leaves it out over 1 MB). Debounce this (Freshservice waits 150 ms). |
  | anything else | Passed to `onWatcherMessage(msg, siteState)`. |

  Only messages from a tab whose current URL your adapter claims, starting with your exact prefix, are accepted, at most one every 50 ms per tab.
- **`pushDelay(type, siteState)`** returns how many milliseconds to wait after the user stops typing in the panel before a live push (0 to 10,000). Return `undefined` for the default: 500 ms for type `"editor"`, 300 ms for anything else.
- **`boilerplate()`** resolves to an array of plain-text strings the site adds to a reply by itself, such as the agent's signature. Note Backup cuts them off the top or bottom of the text it reads from the field (matching any whitespace between words) and puts them back when it pushes, next to the user's own Strip Patterns. Return `[]` when there's nothing to cut. Note Backup reuses the answer for ten minutes. Freshservice returns the signature of the agent the API key belongs to.
- **`siteState`** is a plain object per tab that only your adapter reads or writes. It's reset when the tab navigates. Use it to carry state from `onWatcherMessage` to `pushDelay` (for example, "the stopwatch popup is visible").

### `reply` (reply box)

Lets Canned Responses insert a saved reply into the ticket's reply box.

```js
reply: {
  label: "reply or note editor",            // optional: shown in messages ("No reply or note editor is open")
  buildInsertScript(text) { … },            // → page script that inserts text, → { type } | null
  readContext: async (ctx) => ({ … }),      // optional: values for placeholders
}
```

- **`buildInsertScript(text)`** returns a page script that inserts `text` (plain text, `\n` line breaks) **at the cursor** in the reply or note box on screen, and returns `{ type }`, or `null` when no box is open. Unlike `notes.buildPushScript` it must never replace what's already there. When the caret isn't in the box, add the text at the end. Embed the text with `JSON.stringify(text)`.
- **`readContext({ webview, url, record })`** returns `{ requester, requesterFirstName, subject }` (any may be missing) for the open record, for placeholders such as `{{requester_first}}`. `record` is the `recordScript` result. It's only called when a reply uses one of those placeholders.

Freshservice inserts into the Froala reply/note editor (or a note textarea) and reads the requester and subject through its API, falling back to the page. ConnectWise Manage pastes into the Draft.js notes editor (or the stopwatch notes when that popup is open) and reads the Contact and Summary through its REST API when the API keys are set up, else from the page.

### `ticketList` (send to ticked tickets)

Optional. Lets Canned Responses send a saved reply to the tickets ticked in the site's ticket list, after the user confirms.

```js
ticketList: {
  selectionScript: "…",   // page script → { onList, editorOpen, tickets: [{ id, subject }], unreadable }
  prepare: async ({ url, id, kind }) => ({ ticket }),   // or { error, stop?, retryAfter? }
  send: async ({ url, id, kind, text, signature }) => ({ ok: true }),   // or a failure
  sender: async () => ({ name }),   // or { error, skipped? }
}
```

- **`kind`** is `"reply"` (emailed to the requester), `"public"` (note the requester can see) or `"private"` (internal note). `text` is plain text with placeholders already filled.
- **`selectionScript`** runs once per click. `onList` is true only on a ticket list page; `editorOpen` when a reply or note editor is open (the response is then inserted as usual). `unreadable` counts ticked rows that can't be tied to exactly one ticket; any of them blocks sending. Take ticket numbers only from ticket links, never from `data-` attributes, element ids or input values, which may be internal ids.
- **`prepare`** returns `ticket` as `{ id, subject, requester, requesterFirstName, requesterEmail, ccCount, gone }` (`gone`: deleted or spam).
- **A failed `send`** returns `{ error, outcome: "not-sent" | "unknown", stop?, retryAfter? }`. Use `"unknown"` whenever it may have gone through (timeout, server error): it's never sent again. `stop` means the others would fail too. `retryAfter` (seconds) means a rate limit refused it, so trying again is safe.
- **`sender`** names whom messages go out as.

### `ticketSearch` (searching tickets)

Lets the Ticket Search plugin (and anything else, such as a command palette) find tickets on the site.

```js
ticketSearch: {
  placeholder: "Ticket #, subject, or requester name/email", // optional: the search box's hint
  search: async (term, options) => ({ tickets, note?, warnings? }), // or { error, skipped? }
}
```

`options.days` is how far back the user wants subjects matched (for sites, like Freshservice, whose API can't search subjects and scan recent tickets instead); ignore it if you search the site directly. Each ticket is:

| Field | What it is |
|---|---|
| `id`, `label` | The record's number and how to show it (`"48211"`, `"#48211"`) |
| `subject` | The subject or summary |
| `requester`, `requesterEmail` | Who raised it (either may be empty) |
| `status`, `priority` | Display text (may be empty) |
| `updatedAt` | ISO time it was last updated |
| `matches` | What matched, e.g. `["requester", "subject"]` |
| `url` | `https://` link that opens it |

`note` is shown under the results (Freshservice says how many tickets the subject match covered) and `warnings` lists parts of the search that failed while others worked. Return `{ error, skipped: true }` when the site isn't set up (no API key, say), so the user is offered Settings. Freshservice searches through its REST API and builds each `url` with its `ticketUrl`.

To open the Search tab with a term already typed, emit `ticket-search:open`: `pluginAPI.events.emit("ticket-search:open", { term: "printer" })`.

### `ticketActions` (status, priority, group and agent)

Lets the Quick Actions plugin change the open ticket without its edit form.

```js
ticketActions: {
  options: async ({ force }) => ({ statuses, priorities, agents, groups, me, warnings? }), // or { error, skipped? }
  get: async (ctx) => ({ ticket }),                  // or { error, skipped? }
  update: async (ctx, changes) => ({ ok: true, ticket }), // or { error, ticket? }
}
```

- **`options({ force })`** returns the choices: `statuses` and `priorities` as `[{ value, label }]` (custom statuses included), `agents` as `[{ id, name, email }]`, `groups` as `[{ id, name }]`, and `me`, the agent id of the signed-in user (or `null`). Cache them; `force` asks for a fresh copy. `warnings` lists parts that failed while the rest worked.
- **`get(ctx)`** reads the ticket. `ctx` is `{ site, record, url, tabId, webview }` for the active tab, `record` being your `recordScript` result. `ticket` is `{ id, subject, status, priority, groupId, agentId, updatedAt, statuses?, label?, me? }` (`label` is the number to show when it isn't `id`; `me` overrides the one from `options` for sites where tabs can be signed in as different agents), with `groupId` / `agentId` `null` when unset. `statuses` (Quick Actions 0.8.12.0+) is the ticket's own `[{ value, label, closed? }]` list, used instead of the one from `options` for sites whose statuses depend on the ticket (ConnectWise statuses belong to its board); `closed: true` marks a status **Resolve** may use when none is named Resolved. The Group box is hidden when `groups` is empty and the ticket has no group.
- **`update(ctx, changes)`** saves `changes`, any of `{ status, priority, groupId, agentId }`. `groupId` / `agentId` `null` clears them, and `agentId: "me"` means the signed-in agent. Return the ticket as saved. Add `pageRefreshed: true` when the tab's page already shows the change, so Quick Actions doesn't reload it. When only part was saved, return `{ error, ticket }` so the panel shows what the ticket has now.

Return `{ error, skipped: true }` when the site isn't set up (no API key, say), so the user is offered Settings. Freshservice reads the choices from `/ticket_form_fields`, `/agents`, `/groups` and `/agents/me`, and saves with `PUT /tickets/{id}`; changes, problems and releases aren't supported. ConnectWise Manage reads `/service/priorities` and `/system/members` for the choices and `/service/boards/{id}/statuses` with each ticket, and saves with a JSON Patch to `/service/tickets/{id}`.

### `ticketPreview` (hover preview of a ticket)

Lets the app's preview card (shown when the mouse rests on a ticket in Ticket Search or Recent Tickets, through `pluginAPI.ui.attachTicketPreview`) show the ticket's status, requester and latest reply.

```js
ticketPreview: {
  supports: (ref) => boolean,               // optional: which refs can be previewed (no card otherwise)
  preview: async (ref) => ({ preview }),    // or { error, skipped? }
}
```

`ref` is `{ siteId, id?, key?, kind?, url?, label?, title? }`: Ticket Search passes the result's `id`, Recent Tickets the `key` and `kind` from your `recordScript`. Check `url`'s host before reading by number, since the same number is a different ticket on another account. `preview` holds any of:

| Field | What it is |
|---|---|
| `label`, `subject` | How to show the number, and the subject |
| `status`, `priority` | Display text |
| `requester`, `requesterEmail`, `agent` | Names (either may be empty) |
| `updatedAt` | ISO time it was last updated |
| `description` | A short snippet, shown when there are no replies |
| `lastReply` | `{ type: "requester" \| "reply" \| "note", from, at, snippet }` or `null` |

The card caches each answer for a minute and drops errors so the next hover tries again. Freshservice reads the ticket and its conversations through the REST API (tickets only, on the configured domain). ConnectWise Manage reads the ticket and its newest note through its REST API when the API keys are set up.

### `ticketSla` (SLA due times)

Lets the SLA Countdown plugin count down to a ticket's deadlines on its tab and in the side panel.

```js
ticketSla: {
  refForUrl: (url) => ({ id, label?, url, host? }) | null, // the ticket open at url; cheap and pure
  get: async (ref) => ({ ticket }),                         // or { error, skipped? }
  listMine: async () => ({ tickets, total?, warnings? }),   // optional: the user's open tickets
}
```

Each `ticket` is `{ id, label, subject, url?, state, frDueBy, dueBy, responded, frEscalated?, statusLabel?, priorityLabel? }`:

| Field | What it is |
|---|---|
| `state` | `"running"`, `"paused"` (the SLA clock is stopped, e.g. Pending) or `"done"` (resolved or closed) |
| `frDueBy`, `dueBy` | ISO times the first response and the resolution are due (either may be empty) |
| `responded` | `true` once the first response has been sent, `false` if not, `null` when the site didn't check. While `null` the first response deadline counts only while it is still ahead (or `frEscalated` is `true`) |
| `url` | For `listMine`: the link that opens the ticket |

`refForUrl` runs whenever a tab's address changes, so don't touch the page or the network in it. Check the tab's host in `get`, since the same number is a different ticket on another account. Return `{ error, skipped: true }` when the site isn't set up, so the user is offered Settings. Freshservice reads `fr_due_by`, `due_by` and `stats.first_responded_at` through its REST API; `listMine` filters on `agent_id` with the API key's agent and every status but Resolved and Closed.

### `ticketQueue` (tickets to work through)

Lets the Work Queue plugin rank the user's open tickets.

```js
ticketQueue: {
  refForUrl: (url) => ({ id, url, host }) | null,   // same contract as ticketSla.refForUrl
  listMine: async ({ force }) =>
    ({ tickets, account, accountHosts, complete, warnings }), // or { error, skipped? }
}
```

Each ticket is `{ id, label, subject, url, status, onHold, priorityLevel, priorityLabel, urgencyLevel, urgencyLabel, frDueBy, dueBy, responded, frEscalated, createdAt, updatedAt, snippet }`.

| Field | What it is |
|---|---|
| `status` | The status name |
| `priorityLevel`, `urgencyLevel` | 1 to 4 and 1 to 3, higher meaning more important, or `null` when unknown (ranked as 2) |
| `snippet` | Up to 300 characters of plain description, or `""` |
| `account` | A stable string for the account (Freshservice: the API domain) |
| `accountHosts` | The hosts that are this account, so a tab on another account isn't taken for the ticket |
| `complete` | `false` when the list was cut short, so saved positions aren't dropped |

`listMine` is called only when the user uses the tab. `force` asks for a fresh read.

---

### `timeEntry` (logging time)

Lets the Time Tracker plugin put the time it measured on the record.

```js
timeEntry: {
  label: "Log in Freshservice",   // optional: the button text (default "Log in <shortName>")
  billable: true,                 // optional: the site takes a billable flag, so show the checkbox
  log: async (ctx) => ({ ok: true, message }), // or { error }
  timer: { name, get, start, stop }, // optional: the site's own timer (see below)
}
```

`log(ctx)` gets:

| Field | What it is |
|---|---|
| `record` | `{ ticket, kind, id, label }` from your `recordScript` when the timer was started |
| `minutes` | Whole minutes to log, 1 to 1,440, already rounded the way the user chose |
| `note` | What the user typed for the entry's note (may be empty) |
| `billable` | `true` / `false` when you set `billable: true`, else `undefined` |
| `startedAt` | ISO time the timer was first started |
| `webview`, `url` | The active tab if it's on your site, else another tab on your site, else `null` and the URL saved with the timer |
| `entryId`, `timerRunning` | Only with `timer`: the entry of the site timer the Time Tracker ran (finish that entry rather than adding one), and whether its timer is still running |

Return `{ ok: true, message }` once the time is saved (or filled in, if the user still has to save it on the page; say so in `message`), or `{ error }`. On an error the user is offered **Copy** instead. Freshservice adds a time entry through its REST API; ConnectWise Manage adds a time entry through its REST API when the API keys are set up, else fills the hours of the time entry open on the page.

`timer` lets the Time Tracker's **Sync timers with Freshservice timers** run the site's own timer. Each gets `{ url, record, entryId?, billable? }` and returns `{ error }` on failure:

| Method | Returns | What it does |
|---|---|---|
| `get(ctx)` | `{ ok, mine: { id, elapsedMs } \| null, others }` | The user's running timer on the record, and how many other people have one |
| `start(ctx)` | `{ ok, entryId, adopted, elapsedMs }` | Starts `entryId` again, or uses the user's running timer (`adopted`), or starts a new one |
| `stop(ctx)` | `{ ok }` or `{ ok, gone }` | Stops `entryId`'s timer; `gone` if it was deleted |

`name` is shown in the panel ("Freshservice timer running"). Only Freshservice has one so far. These are called only when the user acts or opens a record, never on a schedule.

---

## Using sites from a feature plugin

```js
const api = window.pluginAPI;

api.sites.list();                 // all registered adapters
api.sites.get("freshservice");    // one by id, or null
api.sites.forUrl(url);            // the adapter for a URL, or null
api.sites.forWebview(webview);    // the adapter for a tab's current page, or null
api.sites.forActiveTab();         // { site, tabId, webview } | null
await api.sites.readActiveRecord(); // { site, record, text, source, label } | null
api.sites.onRegistered((site) => { … }); // existing and future registrations; returns an unsubscribe
api.events.on("site:registered", ({ siteId }) => { … }); // future registrations only
```

Plugins load in folder order, so a site plugin may register after your script runs. Look adapters up when you need them (as above) rather than caching them at load time.

`ticket:changed` (fired by the Notes tab) includes `site`, the id of the site whose page the ticket came from.

---

## Writing a new site plugin: checklist

1. `manifest.json` with `main` (if you call an API), `renderer`, optional `settings`, `"minAppVersion": "0.5.7"` and a `"site"` block.
2. `renderer.js` that registers the adapter. Copy `plugins/freshservice/renderer.js` as a starting point.
3. Pick a unique `watcherPrefix` and a guard variable name for the watcher.
4. Decide your note-key scheme (`recordScript().ticket`) so it can't collide with other sites.
5. Put any credentials in the manifest's `"credentials"` list and keep API calls in `main.js` (see the Freshservice plugin's `get-ticket` handler).
6. Test: open a ticket and check the Notes tab picks up its number, Pull/Push work, live sync works both ways, Summarize reads the ticket, and sign-in still works.
