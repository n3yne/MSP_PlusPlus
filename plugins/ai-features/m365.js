"use strict";

// Microsoft 365 Copilot provider: Entra ID sign-in (authorization code + PKCE,
// public client) and the Microsoft 365 Copilot Chat API on Microsoft Graph.
//
// Requirements (see docs/plugins/ai-providers.md):
//   - Each user needs a Microsoft 365 Copilot add-on license.
//   - Admin consent for COPILOT_SCOPES in the user's tenant. By default MSP++
//     signs in with its own multi-tenant app registration (DEFAULT_CLIENT_ID)
//     through the "organizations" authority, so an admin only has to grant
//     consent (adminConsentUrl). A company can use its own registration instead
//     (public client, "Mobile and desktop applications" redirect URI below).
//
// The refresh token is encrypted with the OS keychain (safeStorage) and kept in
// the plugin's data folder, never in settings.json. If encryption is
// unavailable it is held in memory only, so the user signs in each launch.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { createFetchWithTimeout } = require("./http");
const { m365Sources } = require("./web-search");

const REDIRECT_URI = "https://login.microsoftonline.com/common/oauth2/nativeclient";
const GRAPH = "https://graph.microsoft.com";
const AUTH_PARTITION = "persist:fspp-m365-auth";
const TOKEN_TIMEOUT_MS = 30000;
// Copilot grounds each answer in the user's Microsoft 365 data and can be slow.
const CHAT_TIMEOUT_MS = 120000;

// The Chat API requires all seven Graph read permissions, even for prompts that
// don't touch that data. openid/profile give us the account name; offline_access
// gives us a refresh token.
const COPILOT_SCOPES = [
  "https://graph.microsoft.com/Sites.Read.All",
  "https://graph.microsoft.com/Mail.Read",
  "https://graph.microsoft.com/People.Read.All",
  "https://graph.microsoft.com/OnlineMeetingTranscript.Read.All",
  "https://graph.microsoft.com/Chat.Read",
  "https://graph.microsoft.com/ChannelMessage.Read.All",
  "https://graph.microsoft.com/ExternalItem.Read.All",
  "openid",
  "profile",
  "offline_access",
].join(" ");

// MSP++'s own multi-tenant public client registration (no secret). Used when
// the Application (Client) ID setting is empty.
const DEFAULT_CLIENT_ID = "bf89a00c-2805-4bf7-89ab-6d4a1e0d5866";
// Any work or school account; the user's own tenant is picked at sign-in.
const DEFAULT_TENANT = "organizations";

const TENANT_PATTERN = /^[a-zA-Z0-9.-]{1,100}$/;
const CLIENT_ID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Entra errors that mean the stored sign-in can't be refreshed any more and the
// user has to sign in again (expired or revoked refresh token, sign-in frequency
// or other Conditional Access checks, password change, MFA needed).
const REAUTH_ERRORS = new Set(["invalid_grant", "interaction_required", "login_required", "consent_required"]);
const REAUTH_CODES = new Set(["50173", "50076", "50078", "50079", "50132", "50133", "70000", "70008", "70043", "700082"]);

function isReauthError(error, description) {
  if (REAUTH_ERRORS.has(String(error || ""))) return true;
  const m = /AADSTS(\d+)/.exec(String(description || ""));
  return !!(m && REAUTH_CODES.has(m[1]));
}

function base64url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Reads the signed-in account name from the ID token. The token comes straight
// from the Entra token endpoint over TLS, so it is decoded, not verified.
function accountFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64").toString("utf-8"));
    return payload.preferred_username || payload.upn || payload.name || "";
  } catch {
    return "";
  }
}

// Fills in the defaults for empty settings. Values are trimmed; validation of
// anything the user typed happens later in validateConfig.
function resolveConfig(tenant, clientId) {
  const t = typeof tenant === "string" ? tenant.trim() : "";
  const c = typeof clientId === "string" ? clientId.trim() : "";
  return { tenant: t || DEFAULT_TENANT, clientId: c || DEFAULT_CLIENT_ID };
}

// The link a tenant admin opens to grant consent for the whole organisation.
// With no tenant set, "organizations" consents in the admin's own tenant.
function adminConsentUrl(tenant, clientId) {
  const cfg = resolveConfig(tenant, clientId);
  if (!TENANT_PATTERN.test(cfg.tenant) || !CLIENT_ID_PATTERN.test(cfg.clientId)) return null;
  return `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenant)}/adminconsent?` +
    new URLSearchParams({ client_id: cfg.clientId }).toString();
}

// Copilot answers carry entity tags (<Person>Jane</Person>) and citation markers
// ([^1^]) meant for its own UI; strip them so the text drops cleanly into a note.
function cleanCopilotText(text) {
  return (text || "")
    .replace(/\[\^\d+\^\]/g, "")
    .replace(/<\/?[A-Z][A-Za-z]*>/g, "")
    .trim();
}

function createM365Client(api) {
  const fetchWithTimeout = createFetchWithTimeout(api);
  let tokenFile = null;
  let memory = null; // { tenant, clientId, refreshToken, account, accessToken, expiresAt }

  function getTokenFile() {
    if (!tokenFile) tokenFile = path.join(api.getDataPath(), "m365-token.dat");
    return tokenFile;
  }

  async function loadStored() {
    if (memory) return memory;
    try {
      const encrypted = fs.readFileSync(getTokenFile(), "utf-8");
      const json = await api.decryptCredential(encrypted);
      if (json) memory = JSON.parse(json);
    } catch { /* no stored sign-in */ }
    return memory;
  }

  async function persist() {
    const { tenant, clientId, refreshToken, account } = memory;
    const encrypted = await api.encryptCredential(JSON.stringify({ tenant, clientId, refreshToken, account }));
    if (!encrypted) {
      api.log("safeStorage unavailable — Microsoft 365 sign-in kept in memory only");
      return;
    }
    try {
      fs.writeFileSync(getTokenFile(), encrypted, "utf-8");
    } catch (err) {
      api.log("Could not save Microsoft 365 sign-in:", err.message);
    }
  }

  function clearStored() {
    memory = null;
    try { fs.unlinkSync(getTokenFile()); } catch { /* already gone */ }
  }

  function validateConfig(tenant, clientId) {
    if (!tenant || !TENANT_PATTERN.test(tenant)) {
      throw new Error("The Directory (tenant) ID in Settings → AI Features isn't valid. Enter a tenant GUID or domain, or leave it empty.");
    }
    if (!clientId || !CLIENT_ID_PATTERN.test(clientId)) {
      throw new Error("The Application (client) ID in Settings → AI Features isn't valid. Enter a GUID, or leave it empty to use MSP++'s own.");
    }
  }

  async function requestToken(tenant, params) {
    const resp = await fetchWithTimeout(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    }, TOKEN_TIMEOUT_MS, "Microsoft sign-in");
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.access_token) {
      const detail = json.error_description || json.error || `HTTP ${resp.status}`;
      const err = new Error("Microsoft sign-in failed: " + String(detail).split("\r\n")[0].substring(0, 200));
      if (isReauthError(json.error, json.error_description)) err.reauth = true;
      throw err;
    }
    return json;
  }

  async function storeTokens(tenant, clientId, json) {
    memory = {
      tenant,
      clientId,
      refreshToken: json.refresh_token || (memory && memory.refreshToken) || "",
      account: accountFromIdToken(json.id_token || "") || (memory && memory.account) || "",
      accessToken: json.access_token,
      expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
    };
    await persist();
  }

  // Opens a Microsoft sign-in window and resolves with the authorization code.
  // The sign-in window's browser profile needs two things for passkeys (and
  // security keys) to work, both done once per run:
  //  - A Chrome user agent. Entra ID decides from the user agent whether the
  //    browser can do passkeys (FIDO2) and hides the option from Electron's own.
  //  - An account chooser. A "sign in with a passkey" request with no username
  //    typed first stops with NotAllowedError in Electron unless the session
  //    answers "select-webauthn-account". One account is picked without asking.
  let authSessionReady = false;
  function prepareAuthSession(electron) {
    if (authSessionReady || !electron.session || !electron.session.fromPartition) return;
    authSessionReady = true;
    try {
      const ses = electron.session.fromPartition(AUTH_PARTITION);
      if (ses.setUserAgent) {
        ses.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
          process.versions.chrome + " Safari/537.36");
      }
      if (ses.on) {
        ses.on("select-webauthn-account", (_event, details, callback) => {
          chooseAccount(electron, details)
            .catch((err) => { api.log("Passkey account chooser failed:", err.message); return null; })
            .then((id) => { if (id) callback(id); else callback(); });
        });
      }
    } catch (err) {
      authSessionReady = false;
      api.log("Could not prepare Microsoft sign-in for passkeys:", err.message);
    }
  }

  async function chooseAccount(electron, details) {
    const accounts = details && Array.isArray(details.accounts) ? details.accounts : [];
    if (accounts.length === 0) return null;
    if (accounts.length === 1) return accounts[0].credentialId;
    const label = (a) => {
      const name = a && a.name ? String(a.name) : "";
      const display = a && a.displayName ? String(a.displayName) : "";
      return name && display && name !== display ? display + " (" + name + ")" : display || name || "Unnamed account";
    };
    const options = {
      type: "question",
      title: "Choose a passkey",
      message: "Sign in to Microsoft 365 with which account?",
      buttons: accounts.map(label).concat("Cancel"),
      cancelId: accounts.length,
      defaultId: 0,
      noLink: true,
    };
    const parent = electron.BrowserWindow.getFocusedWindow();
    const result = parent ? await electron.dialog.showMessageBox(parent, options) : await electron.dialog.showMessageBox(options);
    const i = result ? result.response : accounts.length;
    return i >= 0 && i < accounts.length ? accounts[i].credentialId : null;
  }

  // Windows device sign-on (api.windowsSso, app 0.8.6+): sends Windows' proof of
  // the PC to Microsoft's sign-in pages, as Edge does, so a "compliant device"
  // Conditional Access policy lets sign-in through. Follows Settings > General >
  // Use Windows Device Sign-On (windowsDeviceSignOn, app 0.8.10+; older versions
  // use this plugin's aiWebDeviceSso). Applied at each sign-in so a changed
  // setting takes effect straight away.
  function applyDeviceSso() {
    if (!api.windowsSso) return false;
    try {
      const s = (api.getSettings && api.getSettings()) || {};
      const on = typeof s.windowsDeviceSignOn === "boolean" ? s.windowsDeviceSignOn : s.aiWebDeviceSso !== false;
      return api.windowsSso.setForPartition(AUTH_PARTITION, on);
    } catch (err) {
      api.log("Windows device sign-on unavailable for Microsoft sign-in:", err && err.message ? err.message : String(err));
      return false;
    }
  }

  function promptForCode(tenant, clientId, challenge, state) {
    const electron = require("electron");
    prepareAuthSession(electron);
    applyDeviceSso();
    const authUrl =
      `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?` +
      new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        response_mode: "query",
        redirect_uri: REDIRECT_URI,
        scope: COPILOT_SCOPES,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        prompt: "select_account",
      }).toString();

    return new Promise((resolve, reject) => {
      const parent = electron.BrowserWindow.getFocusedWindow() || undefined;
      const win = new electron.BrowserWindow({
        width: 520,
        height: 700,
        parent,
        title: "Sign in to Microsoft 365",
        autoHideMenuBar: true,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          partition: AUTH_PARTITION,
        },
      });
      let settled = false;

      function finish(err, code) {
        if (settled) return;
        settled = true;
        if (!win.isDestroyed()) win.close();
        if (err) reject(err); else resolve(code);
      }

      function onUrl(event, url) {
        if (!url.startsWith(REDIRECT_URI)) return;
        if (event && event.preventDefault) event.preventDefault();
        const params = new URL(url).searchParams;
        if (params.get("state") !== state) return finish(new Error("Microsoft sign-in failed: state mismatch"));
        if (params.get("error")) {
          const detail = params.get("error_description") || params.get("error");
          return finish(new Error("Microsoft sign-in failed: " + detail.split("\r\n")[0].substring(0, 200)));
        }
        const code = params.get("code");
        if (!code) return finish(new Error("Microsoft sign-in failed: no authorization code returned"));
        finish(null, code);
      }

      win.webContents.on("will-redirect", onUrl);
      win.webContents.on("will-navigate", onUrl);
      win.webContents.on("did-navigate", onUrl);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.on("closed", () => finish(new Error("Sign-in cancelled")));
      win.loadURL(authUrl).catch(() => { /* redirect to nativeclient aborts the load — handled above */ });
    });
  }

  async function signIn(rawTenant, rawClientId) {
    const { tenant, clientId } = resolveConfig(rawTenant, rawClientId);
    validateConfig(tenant, clientId);
    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
    const state = base64url(crypto.randomBytes(16));
    const code = await promptForCode(tenant, clientId, challenge, state);
    const json = await requestToken(tenant, {
      client_id: clientId,
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
      scope: COPILOT_SCOPES,
    });
    await storeTokens(tenant, clientId, json);
    return { account: memory.account };
  }

  // Forgets the stored token and the sign-in window's Microsoft session cookies,
  // so the next sign-in has to authenticate again.
  async function signOut() {
    clearStored();
    try {
      const { session } = require("electron");
      if (session) await session.fromPartition(AUTH_PARTITION).clearStorageData();
    } catch (err) {
      api.log("Could not clear Microsoft sign-in session:", err.message);
    }
  }

  // Returns the signed-in account for the given configuration, or null. A sign-in
  // made with a different tenant or client ID doesn't count.
  async function status(rawTenant, rawClientId) {
    const { tenant, clientId } = resolveConfig(rawTenant, rawClientId);
    const stored = await loadStored();
    if (!stored || !stored.refreshToken) return null;
    if (stored.tenant !== tenant || stored.clientId !== clientId) return null;
    return { account: stored.account || "" };
  }

  async function getAccessToken(rawTenant, rawClientId, forceRefresh) {
    const { tenant, clientId } = resolveConfig(rawTenant, rawClientId);
    validateConfig(tenant, clientId);
    const stored = await loadStored();
    if (!stored || stored.tenant !== tenant || stored.clientId !== clientId || !stored.refreshToken) {
      throw new Error("Not signed in to Microsoft 365. Click Sign in under Settings → AI Features.");
    }
    if (!forceRefresh && stored.accessToken && stored.expiresAt > Date.now() + 60000) return stored.accessToken;
    let json;
    try {
      json = await requestToken(tenant, {
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: stored.refreshToken,
        scope: COPILOT_SCOPES,
      });
    } catch (err) {
      const wrapped = new Error(err.message + " — sign in again under Settings → AI Features.", { cause: err });
      if (err.reauth) wrapped.reauth = true;
      throw wrapped;
    }
    await storeTokens(tenant, clientId, json);
    return memory.accessToken;
  }

  async function graphPost(token, urlPath, body) {
    const resp = await fetchWithTimeout(GRAPH + urlPath, {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, CHAT_TIMEOUT_MS, "Microsoft 365 Copilot");
    if (resp.status === 401) {
      const err = new Error("Microsoft 365 Copilot error 401: access token rejected");
      err.unauthorized = true;
      throw err;
    }
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      let detail = text;
      try { detail = JSON.parse(text).error.message || text; } catch { /* not JSON */ }
      const hint = resp.status === 403
        ? " (check that you have a Microsoft 365 Copilot license and the app has admin consent)"
        : "";
      throw new Error(`Microsoft 365 Copilot error ${resp.status}${detail ? ": " + String(detail).substring(0, 200) : ""}${hint}`);
    }
    return resp.json();
  }

  // Sends one prompt in a fresh conversation and returns { text, sources }:
  // Copilot's reply and the web links it cited (empty unless opts.web).
  // Web grounding is off unless opts.web is true, so answers come from the
  // prompt and the user's own Microsoft 365 data only.
  async function chat(prompt, tenant, clientId, opts) {
    try {
      return await chatRefreshing(prompt, tenant, clientId, opts);
    } catch (err) {
      if (!err.reauth) throw err;
      // The stored sign-in can't be refreshed (e.g. AADSTS70043 sign-in frequency).
      // Open the Microsoft sign-in window once, then retry the question once. If
      // the user cancels or sign-in fails, the original message stays as the error.
      try {
        await reauthenticate(tenant, clientId);
      } catch (signInErr) {
        api.log("Microsoft re-sign-in did not complete:", signInErr.message);
        throw err;
      }
      return chatRefreshing(prompt, tenant, clientId, opts);
    }
  }

  // Several questions can fail at once; they share one sign-in window.
  let reauthPending = null;
  function reauthenticate(tenant, clientId) {
    if (!reauthPending) {
      reauthPending = signIn(tenant, clientId).finally(() => { reauthPending = null; });
    }
    return reauthPending;
  }

  async function chatRefreshing(prompt, tenant, clientId, opts) {
    try {
      return await chatOnce(prompt, await getAccessToken(tenant, clientId), opts);
    } catch (err) {
      // The cached access token can be revoked before it expires; refresh once and retry.
      if (!err.unauthorized) throw err;
      return chatOnce(prompt, await getAccessToken(tenant, clientId, true), opts);
    }
  }

  async function chatOnce(prompt, token, opts) {
    const web = !!(opts && opts.web === true);
    const conversation = await graphPost(token, "/beta/copilot/conversations", {});
    if (!conversation || !conversation.id) throw new Error("Microsoft 365 Copilot did not return a conversation");
    const result = await graphPost(token, `/beta/copilot/conversations/${encodeURIComponent(conversation.id)}/chat`, {
      message: { text: prompt },
      locationHint: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" },
      contextualResources: { webContext: { isWebEnabled: web } },
    });
    const messages = Array.isArray(result && result.messages) ? result.messages : [];
    const reply = messages.length > 1 ? messages[messages.length - 1] : null;
    const text = cleanCopilotText(reply && reply.text);
    if (!text) throw new Error("Microsoft 365 Copilot returned an empty reply. Try again.");
    return { text, sources: web ? m365Sources(reply && reply.attributions) : [] };
  }

  return { signIn, signOut, status, chat };
}

module.exports = {
  createM365Client, cleanCopilotText, isReauthError, resolveConfig, adminConsentUrl,
  DEFAULT_CLIENT_ID, DEFAULT_TENANT, TENANT_PATTERN, CLIENT_ID_PATTERN,
};
