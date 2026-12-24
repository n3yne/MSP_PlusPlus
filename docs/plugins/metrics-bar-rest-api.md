# Metrics Bar: REST APIs

[Docs home](../README.md) › [All plugins](README.md) › [Metrics Bar](metrics-bar.md) › REST APIs

Show numbers from any web API that answers in JSON, next to your dashboard and Freshservice counts. Needs MSP++ 0.9.0 or later and Metrics Bar 0.9.2.0 (0.9.2.1 for the OAuth and NinjaOne sign-in, 0.9.2.2 for the `jp` and `fed` regions).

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
| Sign-in | **No sign-in**, **Bearer token**, **API key in a header** (header name, `X-API-Key` if empty), **User name and password**, **Key in the address** (parameter name, `api_key` if empty) or **OAuth client ID and secret** (see [below](#oauth-client-id-and-secret)). | No sign-in |
| Call it | Every 15 or 30 minutes, every hour or every 4 hours. | 30 minutes |
| Address | Added to the base address. `{today}`, `{weekStart}` and `{monthStart}` are filled in with your local dates. | empty |
| Value | Where the value is in the answer, for example `data.total`, `items[0].count`, `data["odd name"]` or `rows[name=Sean].closed` (the first row whose `name` is Sean). Empty means the whole answer. | empty |
| Show | The value, the number of items in a list, or the sum of a field. A missing value is an error, not 0. | The value |
| Decimals, Before it, After it | How the number is shown. Before and after are up to 10 characters, with no digits or dots. | 0, empty |
| Opens | A web page opened by clicking the card. | empty |

## OAuth client ID and secret

For services that give an app a client ID and secret and hand out short-lived tokens (OAuth "client credentials"). Nobody signs in through a browser.

1. Under **Sign-in**, pick **OAuth client ID and secret**.
2. Under **Service**, pick **NinjaOne** and a **Region**, or leave **Other** and enter the **Base address**, **Token address** (https) and, if the service needs one, **Scope**.
3. Enter the **Client ID**, paste the **Client secret** and click **Save key**.
4. Add metrics as above.

The token is kept in memory only and renewed shortly before it runs out. The secret is stored encrypted and only sent to the token address it was entered for. If you change the base or token address, enter it again. The client ID, token address and scope are ordinary settings and are exported.

### NinjaOne

Pick the region that matches the address you sign in on, or NinjaOne answers 404.

You need a **System Administrator** login, or an admin who can do these steps and pass you the ID and secret securely.

1. In NinjaOne, go to **Administration → Apps → API → Client app IDs** and click **Add client app**.
2. Set **Application platform** to **API Services (machine-to-machine)** and name it, for example `MSP++ Metrics`.
3. Leave **Redirect URIs** empty (if NinjaOne insists, use `https://localhost`; it isn't used).
4. Under **Scopes**, tick **Monitoring** only, which is read-only.
5. Under **Allowed grant types**, tick **Client credentials** only, then save.
6. Copy the **Client Secret** straight away; it is shown once.
7. In MSP++, choose the region you sign in on (`app`, `us2`, `eu`, `ca`, `oc`, `jp` or `fed`; `app` also covers `app.ninjaone.com`). The client app exists only there.

If it says NinjaOne doesn't know this client app (404), the region or the Client ID is wrong.

The app isn't tied to one person: anyone holding the secret can read monitoring data for the whole NinjaOne account. Don't put one secret on every technician's PC without your admin's agreement.

Metrics to start with, using **Number of items in a list**: `/alerts` (open alerts) and `/devices?pageSize=1000` (devices; a `+` means there may be more).

## Data

Connections, addresses, user names, client IDs and metrics are in `settings.json` and in **Export Settings**. Keys are stored encrypted by Windows, tied to the server they were entered for, and are never exported: after restoring on another PC, enter them again. The answer of a call isn't saved or logged; only the values shown are kept.

## Limits and known issues

- **Read-only**: metrics are read with GET (the only POST is the one that fetches an OAuth token). No browser sign-in, GraphQL, XML or CSV.
- Keys are only sent over `https`. A plain `http` address works only without a key. A key typed into an address (`?api_key=…`, `?token=…`, a long `?code=…` and the like) is refused: use **Key in the address**.
- At most 5 connections with 10 metrics each. An answer can be up to 2 MB (5 MB with OAuth).
- **Long lists come in pages.** Only the first page is read. When the server says there are more (a `Link` header), a count or sum ends with `+`. It also does when the address has `pageSize`, `per_page` or `limit` and the list is that long. Prefer an address that returns a total.
- Calls happen when the bar checks, so a 15-minute connection under a 60-minute refresh interval is read hourly. **Refresh** reads now, reusing an answer under 60 seconds old. Nothing is called while the screen is locked or the PC is asleep.
- **Errors:** after "too many requests" (429) the server is left alone for as long as it asks (15 minutes if it doesn't say, at most 24 hours). After a refused sign-in (401 or 403, or a refused client ID or secret; an OAuth token is first replaced once) timed calls stop until you change the connection or key, or click **Refresh**. After a server or network error the failing address waits, doubling each time up to 4 hours; addresses that work carry on. Changing the connection or its key, or clicking **Refresh**, tries again at once.
- A sign-in type saved by a newer Metrics Bar shows **Needs a newer Metrics Bar** and is not called.

## See also

- [Metrics Bar](metrics-bar.md)
- [Troubleshooting → Metrics Bar](../troubleshooting.md#metrics-bar)
