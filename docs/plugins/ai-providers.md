# AI provider setup

[Docs home](../README.md) › [All plugins](README.md) › [AI Features](ai-features.md) › AI provider setup

Hatz AI, OpenAI and Anthropic only need an API key (see [AI Features → Setting it up](ai-features.md#setting-it-up)). Azure OpenAI and the Microsoft 365 Copilot API need a little setup in Azure first. The [Copilot website](#copilot-website) option needs no setup at all.

## Copilot website

Uses the Copilot website, signed in inside MSP++, instead of an API. There's no app registration, admin consent or API key, and it works without a paid licence: free [Microsoft Copilot Chat](https://learn.microsoft.com/copilot/plan/copilot-overview) comes with a Microsoft work account. Use this one if you're waiting on IT for the Microsoft 365 Copilot API, or don't have its licence.

**Setting it up**

1. In **Settings → Plugins → AI Features**, choose **Copilot website (no setup)**.
2. Pick the **Chat site**: **Microsoft Copilot (work account)** (`copilot.cloud.microsoft/chat`, the default), **Microsoft Copilot (copilot.microsoft.com)**, or **Other chat site** with its address.
3. Click **Open and sign in** and sign in in the Copilot window. MSP++ keeps the sign-in in its own browser profile, separate from your tabs.
4. Click **Test**. A test request appears in the Copilot window; press **Send**, then **Use this reply**. The status should say "Working".

**How a request works**

Each AI request (Suggest, Summarize, a Solutions Chat question) opens a new chat in the Copilot window with the request already typed in. Check it, press **Send** in Copilot, and click **Use this reply** in the bar at the top once Copilot has finished. The reply goes back to whatever asked for it, and the window hides. **Cancel**, or closing the window, stops the request.

If MSP++ can't find Copilot's message box (it hasn't loaded, you're signed out, or Microsoft has changed the page), the bar turns amber and the request is on your clipboard: click the message box, paste (Ctrl+V) and press Send. If **Use this reply** can't find the reply on the page, select the reply text (or click Copilot's own Copy button) and click it again.

**Windows device sign-on**

*MSP++ 0.8.6 and later, Windows.* Many companies only allow Microsoft sign-in from a managed or compliant device (Conditional Access). Edge proves the device to Microsoft automatically; plain browser windows can't, so sign-in fails with error **53000** ("Your device is required to be managed"). With **Use Windows Device Sign-On** on (the default; in [General settings](../settings.md#general) from MSP++ 0.8.9, where it also covers tabs and pop-out windows), the Copilot window does what Edge does: on a PC registered with your company's Microsoft Entra ID, MSP++ asks Windows for a short-lived signed proof of the device and sends it to Microsoft's sign-in page.

- It only works on a PC your company already manages (if Copilot signs in in Edge without asking about the device, it should work here). On any other PC Windows has no proof to give, and nothing changes.
- The proof goes only to `login.microsoftonline.com` and `login.microsoft.com`, over https, on page loads. It's made fresh by Windows for each request and never saved or shown to plugins.
- It's only used with the two Microsoft Copilot sites, never with **Other chat site**, so another site can't start Microsoft sign-ins that carry it.
- The setting shows whether Windows has a proof on this PC. It only appears on Windows.
- If you were already shown error 53000, click **Sign out**, then **Open and sign in** again.

**Send Automatically (experimental)**

Off by default. When on, the Copilot window stays hidden: MSP++ types the request, presses Send and reads the reply once it stops changing, so it behaves like the API providers. If it can't send or read the reply, the window opens so you can finish by hand.

Things to know before turning it on:

- Microsoft's terms for its AI services don't allow automated access or data extraction. With the switch off, you send every request yourself.
- It depends on how Copilot's page is built today. A Microsoft redesign can stop it working until MSP++ is updated (requests then fall back to the window).
- If it can't find Copilot's Send button it presses Enter instead, and if it can't recognise the reply it uses the message next to Copilot's own Copy button.

**When hands-off doesn't work**

When a request falls back to the window, the bar has a **Page details** button. It copies a summary of how the Copilot page is laid out (the message box, buttons and their labels, but no messages or ticket text). Send it with your bug report so the page matching can be fixed. MSP++ also writes the same summary to its log when hands-off fails.

**Limits**

- Prompts are capped at what the site's message box accepts: 16,000 characters for Copilot with a work account, 10,000 for copilot.microsoft.com, 30,000 for other sites. Summarize and Suggest leave out ticket context to fit, and Solutions Chat shortens articles.
- Your company's sign-in rules may still block signing in inside MSP++, for example on a PC that isn't company-managed, on a Mac, or if Conditional Access requires Edge itself. See [Windows device sign-on](#copilot-website) above. If it's blocked, use Copilot in Edge and copy and paste.
- Requests go to Microsoft like anything you type into Copilot, are covered by your organisation's [enterprise data protection](https://learn.microsoft.com/copilot/plan/enterprise-data-protection), and show in your Copilot history. Free Copilot Chat answers from the request and the web, not your mailbox or files.
- **Sign out** clears the Copilot window's sign-in and cookies.

## Azure OpenAI

Uses OpenAI models hosted in your own Azure OpenAI or Azure AI Foundry resource.

1. In the Azure portal (or [ai.azure.com](https://ai.azure.com)), deploy a chat model such as `gpt-4o` and note the **deployment name**.
2. From the resource's **Keys and Endpoint** page, copy the **Endpoint** (e.g. `https://your-resource.openai.azure.com/`) and a **Key**.
3. In **Settings → Plugins → AI Features**, choose **Azure OpenAI** and fill in **Endpoint**, **Deployment Name** and **API Key**.

Requests go to the Azure OpenAI v1 API (`/openai/v1/chat/completions`). The key is tied to the endpoint it was entered for: change the endpoint and you'll need to enter the key again.

## Microsoft 365 Copilot

Shown as **Microsoft 365 Copilot (API)** in Settings. Uses the [Microsoft 365 Copilot Chat API](https://learn.microsoft.com/microsoft-365/copilot/extensibility/api/ai-services/chat/overview). Each person signs in with their own work account.

> **Preview.** The Chat API is in preview (Microsoft Graph `/beta`) and may change. Copilot also draws on the user's Microsoft 365 data (mail, chats, files) when answering; MSP++ turns off web search grounding for every request.

**Requirements**

- A **Microsoft 365 Copilot** licence for each user (the add-on licence; free Copilot Chat isn't supported by the API).
- A one-time **Entra ID app registration**, set up by a tenant admin.

### Admin setup (once per tenant)

A tenant admin (someone who can create app registrations and grant admin consent) does this once. You can paste [the request text below](#request-text-for-your-admin) into a ticket.

1. In the [Entra admin center](https://entra.microsoft.com), go to **App registrations → New registration**:
   - Name: anything, e.g. `MSP++`
   - Supported account types: **Accounts in this organizational directory only** (single tenant)
   - Redirect URI: platform **Public client/native (mobile & desktop)** (shown as **Mobile and desktop applications** under **Authentication**), value `https://login.microsoftonline.com/common/oauth2/nativeclient`
2. Leave **Certificates & secrets** empty. MSP++ is a public client and signs in with the authorization code flow plus PKCE, so it has no client secret or certificate.
3. Under **Authentication**, **Allow public client flows** can stay **No**. That switch is only for device code and username/password sign-in, which MSP++ doesn't use.
4. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, add all of `Sites.Read.All`, `Mail.Read`, `People.Read.All`, `OnlineMeetingTranscript.Read.All`, `Chat.Read`, `ChannelMessage.Read.All` and `ExternalItem.Read.All` (the Chat API requires every one, even for prompts that don't use that data). Keep the default `User.Read`. Then click **Grant admin consent for _your organisation_**. Several of these permissions can't be consented to by users themselves, so sign-in fails without it.
5. Share the **Directory (tenant) ID** and **Application (client) ID** from the app's **Overview** page with your team.

MSP++ only uses delegated permissions: Copilot acts as the signed-in user and can only see what they can already see. It asks for no application permissions and nothing runs in the background. Besides the Graph permissions above it requests the standard `openid`, `profile` and `offline_access` sign-in scopes, which need no setup.

#### Request text for your admin

> **Request: Entra app registration for MSP++ (Microsoft 365 Copilot Chat API)**
>
> **Purpose:** MSP++ is a Windows desktop app that sends prompts to the Microsoft 365 Copilot Chat API (Microsoft Graph beta, `/copilot/conversations`). Each user signs in with their own work account using delegated permissions only, so Copilot only sees what that user can already access. No application permissions, no background access. Users also need a Microsoft 365 Copilot licence.
>
> **Registration settings**
> - Supported account types: Accounts in this organizational directory only (single tenant)
> - Platform: Mobile and desktop applications (public client)
> - Redirect URI: `https://login.microsoftonline.com/common/oauth2/nativeclient`
> - Client secret or certificate: none (public client, authorization code + PKCE)
> - Allow public client flows: No (not needed)
>
> **API permissions** (Microsoft Graph, Delegated), then **Grant admin consent** for the tenant: Sites.Read.All, Mail.Read, People.Read.All, OnlineMeetingTranscript.Read.All, Chat.Read, ChannelMessage.Read.All, ExternalItem.Read.All. Keep the default User.Read.
>
> **Conditional Access:** the sign-in happens in a window inside MSP++, which can't prove the device is managed the way Edge does. If a policy requires a compliant or managed device, sign-in fails with error 53000; the app may need to be excluded from that policy.
>
> **Please send back:** the Application (client) ID and the Directory (tenant) ID from the app's Overview page.

### Per-user setup

1. In **Settings → Plugins → AI Features**, choose **Microsoft 365 Copilot**.
2. Enter the **Directory (Tenant) ID** (or your domain, e.g. `contoso.onmicrosoft.com`) and the **Application (Client) ID**.
3. Click **Sign in** and complete the Microsoft sign-in window.

The sign-in is stored encrypted (in `plugins\ai-features\m365-token.dat`, never in `settings.json`) and refreshes by itself. **Sign out** removes it. The sign-in window uses its own browser profile, separate from your tabs.

**Limits**

- The sign-in window doesn't use [Windows device sign-on](#copilot-website), so a Conditional Access policy that requires a managed or compliant device blocks it with error **53000**. Ask your admin to exclude the app from that policy, or use the [Copilot website](#copilot-website) option instead.
- An error 403 from Copilot usually means the user has no Microsoft 365 Copilot licence, or admin consent wasn't granted for every permission.
- Only the global Microsoft cloud is supported (not GCC High, DoD or 21Vianet), and only work or school accounts.

## See also

- [AI Features](ai-features.md)
- [Troubleshooting → API features](../troubleshooting.md#api-features)
