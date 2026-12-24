# Metrics Bar: REST APIs

[Docs home](../README.md) › [All plugins](README.md) › [Metrics Bar](metrics-bar.md) › REST APIs

Show numbers from any web API that answers in JSON, next to your dashboard and Freshservice counts. Needs MSP++ 0.9.0 or later and Metrics Bar 0.9.2.0.

## Using it

1. Open **Settings → Plugins → Metrics Bar** and click **+ Add API Connection** (under **API connections**).
2. Enter a name, the **Base address** (such as `https://api.example.com/v1`) and the **Sign-in** type.
3. If it needs a key, paste it and click **Save key**.
4. Click **+ Add Metric**. Enter a label and, under **Address**, the rest of the address, such as `/stats?from={weekStart}`.
A new metric is read once it has an address, a value path or a **Show** choice other than the value.
5. Click **Test**. The values in the answer are listed. Click the one you want and its path is filled in under **Value**.
6. Under **Show**, choose the value itself, the number of items in a list, or the sum of one field in a list.

The metric shows as a card like any other. Hover it to see which connection it came from, and why it has a `⚠`. Weekly targets and colours work as they do for [dashboard fields](metrics-bar-targets.md), but **Resets every week** starts unticked here.

## Settings

| Setting | What it does | Default |
|---|---|---|
| Sign-in | **No sign-in**, **Bearer token**, **API key in a header** (header name, `X-API-Key` if empty), **User name and password**, or **Key in the address** (parameter name, `api_key` if empty). | No sign-in |
| Call it | Every 15 or 30 minutes, every hour or every 4 hours. | 30 minutes |
| Address | Added to the base address. `{today}`, `{weekStart}` and `{monthStart}` are filled in with your local dates. | empty |
| Value | Where the value is in the answer, for example `data.total`, `items[0].count`, `data["odd name"]` or `rows[name=Sean].closed` (the first row whose `name` is Sean). Empty means the whole answer. | empty |
| Show | The value, the number of items in a list, or the sum of a field. A missing value is an error, not 0. | The value |
| Decimals, Before it, After it | How the number is shown. Before and after are up to 10 characters, with no digits or dots. | 0, empty |
| Opens | A web page opened by clicking the card. | empty |

## Data

Connections, addresses, user names and metrics are in `settings.json` and in **Export Settings**. Keys are stored encrypted by Windows, tied to the server they were entered for, and are never exported: after restoring on another PC, enter them again. The answer of a call isn't saved or logged; only the values shown are kept.

## Limits and known issues

- **Read-only**: only GET requests. No OAuth yet, so services that need a client ID and secret (such as NinjaOne) don't work. No POST, GraphQL, XML or CSV.
- Keys are only sent over `https`. A plain `http` address works only without a key. A key typed into an address (`?api_key=…`, `?token=…`, a long `?code=…` and the like) is refused: use **Key in the address**.
- At most 5 connections with 10 metrics each. An answer can be up to 2 MB.
- **Long lists come in pages.** Only the first page is read. When the server says there are more (a `Link` header), a count or sum ends with `+`. Prefer an address that returns a total.
- Calls happen when the bar checks, so a 15-minute connection under a 60-minute refresh interval is read hourly. **Refresh** reads now, reusing an answer under 60 seconds old. Nothing is called while the screen is locked or the PC is asleep.
- **Errors:** after "too many requests" (429) the server is left alone for as long as it asks (15 minutes if it doesn't say, at most 24 hours). After a refused sign-in (401 or 403) timed calls stop until you change the connection or key, or click **Refresh**. After a server or network error the failing address waits, doubling each time up to 4 hours; addresses that work carry on. Changing the connection or its key, or clicking **Refresh**, tries again at once.
- A sign-in type saved by a newer Metrics Bar shows **Needs a newer Metrics Bar** and is not called.

## See also

- [Metrics Bar](metrics-bar.md)
- [Troubleshooting → Metrics Bar](../troubleshooting.md#metrics-bar)
