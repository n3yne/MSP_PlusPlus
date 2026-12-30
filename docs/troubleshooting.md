# Troubleshooting

[Docs home](README.md) › Troubleshooting

Problems with one plugin are also covered on that plugin's page, under **Limits and known issues**.

## Sites and sign-in

- **Freshservice doesn't load** – The app sends a standard Chrome user agent to `*.freshservice.com`, `*.freshworks.com` and `*.myfreshworks.com`. Check you can reach your instance, and set it (e.g. `https://yourcompany.freshservice.com/`) as the **Home URL** in [Settings → General](settings.md#general). If you reach Freshservice through your own address, see [Alias host](plugins/freshservice.md#alias-host).
- **ConnectWise Manage doesn't load** – The same Chrome user agent goes to `*.myconnectwise.net` and to the [Custom URL](plugins/connectwise-manage.md#settings) host. Check that the ConnectWise Manage plugin is installed and enabled in Settings → Plugins.
- **Signed out every time** – Sign-ins are kept in the browser profile in the [data folder](data-files.md#browser-profile-data). Cleanup tools that clear `Cookies` sign you out.
- **Microsoft says "You can't get there from here … you are required to sign-in with your passkey … but this app doesn't support it"** – Your organisation requires a passkey for that account, and Microsoft didn't recognise the app as a browser that can use one. On Windows with MSP++ 0.8.9 or later, check **Use Windows Device Sign-On** is on in [Sign-In & Permissions settings](settings.md#sign-in--permissions) (it is by default), then sign out and sign in again: Windows' own sign-in (Windows Hello) then counts for Microsoft, as it does in Edge. It only works on a PC registered with your organisation's Entra ID and signed in to Windows with that work account. If it still appears, your admins can see the reason in the Entra sign-in logs for that attempt (user agent and the Conditional Access policy that blocked it).
- **Passkey sign-in doesn't offer Touch ID on macOS** – Touch ID passkeys need a signed build, which the macOS build doesn't have yet. USB security keys still work. On Windows, passkeys go through Windows Hello: check it's set up under Windows Settings → Accounts → Sign-in options.
- **Copilot sign-in fails with error 53000 ("device is required to be managed")** – Your company only allows sign-in from a managed PC. On Windows with MSP++ 0.8.6 or later, check **Use Windows Device Sign-On** is on in [Sign-In & Permissions settings](settings.md#sign-in--permissions) (in [AI Features settings](plugins/ai-features.md#settings) before 0.8.9), then **Sign out** and **Open and sign in** again. It only works on a PC registered with your company's Microsoft Entra ID. See [Windows device sign-on](plugins/ai-providers.md#copilot-website).
- **A site says the microphone, camera or location is blocked** – You chose **Block** for that site earlier. Click **Forget Saved Answers** under [Settings → Sign-In & Permissions → Site Permissions](settings.md#site-permissions) and reload the page.

## Notes and sync

- **Live sync not working** – Freshservice only shows a note editor after you click **Add note** or **Reply**, so open one first. On ConnectWise Manage, open a time entry or the stopwatch. The status pill at the bottom of the Notes tab shows the state (`⇅ Synced`, `⇅ Pushing…`, `⇅ No notes field`). See [Note Backup → Live sync](plugins/note-backup.md#live-sync).
- **Pictures or formatting missing in the Notes tab, or the signature looks wrong after a push** – Formatting and pictures need Note Backup and Freshservice 0.8.12.1 or later with **Keep Formatting and Pictures** on. A picture that shows as broken couldn't be copied from Freshservice. If a push messes up the reply, turn the setting off to sync plain text. See [Note Backup → Formatting and pictures](plugins/note-backup.md#formatting-and-pictures).
- **Ticket number not detected** – Freshservice detection uses the record URL (`/a/tickets/<id>`, `/a/changes/<id>`, …); ConnectWise uses the URL or the ticket page. You can type an ID into the **Ticket / Reference ID** box by hand.

## API features

- **Freshservice API or Azure OpenAI stopped working after changing the domain or endpoint** – Saved keys only work with the address they were entered for. Paste the key again.
- **Microsoft 365 Copilot (API) sign-in asks for admin approval, fails with error 53000, or Copilot returns 403** – Admin approval means your admin hasn't granted consent yet (send them **Copy admin consent link**); 53000 means a Conditional Access policy wants a managed device; 403 means a missing Copilot licence or missing admin consent. See [AI provider setup → Microsoft 365 Copilot](plugins/ai-providers.md#microsoft-365-copilot).
- **"Could not reach Freshservice", ConnectWise or AI errors behind a proxy or a firewall that inspects TLS (a certificate message)** – From MSP++ 0.9.0 the Freshservice, ConnectWise Manage and AI API calls, and pictures Note Backup downloads, use the same Windows proxy and certificate settings as the tabs. Older versions sent them without the proxy or the Windows certificate store, so they failed where the tabs worked. Update MSP++, and the Freshservice, ConnectWise Manage, AI Features and Note Backup plugins. Plain error texts such as "The network proxy didn't let the request through" or "The server's certificate isn't trusted on this computer" now show instead of a raw network code.
- **A Freshservice feature says it isn't set up** – Ticket Search, Quick Actions, SLA Countdown, Ticket Notifications and Time Tracker logging need [the Freshservice API](plugins/freshservice.md#the-freshservice-api). Click **Test connection** there.

## Metrics Bar

- **An API card shows `⚠` or `—`** – Hover it for the reason. Use **Test** on the metric in Settings to see what the API answers. See [REST APIs](plugins/metrics-bar-rest-api.md#limits-and-known-issues).
- **Shows `—` or `(not found)`** – Click **Test selectors** next to the dashboard. If a field still isn't found, use **Re-pick** on it. See [Metrics Bar](plugins/metrics-bar.md#limits-and-known-issues).
- **Shows `⚠` on a card** – The last refresh for that field failed; the value is the last one that worked. Hover the `⚠` to see when that was. It retries at the next refresh.

## Links from other apps

- **Links from Teams or Outlook still open in Edge** – Set them to use the default browser ([where](settings.md#links-from-other-apps)). Your IT department may control this with the **Choose which browser opens web links** policy.
- **A ticket link opened in the other browser** – The site isn't in **Open These Sites in MSP++**, or the link redirects there in a way MSP++ couldn't follow. See [Redirects](settings.md#links-from-other-apps) (app 0.9.4+): a host it doesn't know needs **Every link**, and redirects made by a page's script or behind a sign-in can't be followed.
- **MSP++ isn't offered as a default browser** – Only the installed and Microsoft Store apps can be. With the installed app, turn the setting on first.
- **A site asks you to sign in again after a Safe Links check** – Some sites do this when you arrive through another site. Sign in once, or ask IT to exclude the ticketing site from Safe Links rewriting.

## Updates and plugins

- **No automatic update** – Only the installed Windows app updates itself. The portable .exe and the Mac app show **Update Available** with a link. Installed copies on 0.7.0 or earlier need one manual install first. See [Updates](updates-and-notifications.md#updates).
- **A plugin change didn't take effect** – Plugins load at start-up. Click **Restart Now** in Settings.
- **Windows notifications don't appear** – Check that notifications are on for MSP++ in Windows Settings → System → Notifications. Notifications under the bell show either way.

## MSP++ says some plugins weren't started

From app 0.9.4, when MSP++ doesn't finish starting twice in a row (it crashed, hung or was closed by force), the next start skips plugins that came from a repository or a file, so you can get to **Settings → Plugins**. Turn off or remove the one causing it. They aren't turned off for you, and start again the time after. A PC that shuts down just after MSP++ starts, twice running, has the same effect.

## Reporting a problem

From MSP++ 0.8.13, click **Copy Diagnostics** in Settings → Backup & Help → Troubleshooting (or **Help → Copy Diagnostics**) and paste the result into your message or GitHub issue. It copies:

- the app version and how it's installed (installer, portable, Microsoft Store),
- the Windows edition, version and build, and the Electron version,
- whether automatic updates and Windows device sign-on are on, the plugin update stage and which sites are in use,
- every plugin with its version, release stage, on/off and any load error,
- the last 200 lines of the [log file](data-files.md#logs-datalogs).

API keys, passwords and tokens are replaced with `[redacted]`, in the log and again when copying, but have a quick look before posting it anywhere public. **Open Log Folder** opens the folder with the full log and up to three older ones (in the Microsoft Store copy, [its private folder](microsoft-store.md#the-data-folder-appdata), app 0.9.3+).

## Anything else

Press `Ctrl+Shift+I` to open the developer tools and check the console for errors. Warnings and errors also go to the [log file](data-files.md#logs-datalogs) since 0.8.13.
