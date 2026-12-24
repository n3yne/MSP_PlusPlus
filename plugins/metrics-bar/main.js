"use strict";

const rest = require("./rest");

const CACHE_MS = 60 * 1000;
const TEST_GAP_MS = 2 * 1000;
const MAX_BACKOFF_MS = 4 * 60 * 60 * 1000;
const REQUEST_LIMITS = { timeoutMs: 20000, maxBytes: 2 * 1024 * 1024 };
// Lists such as NinjaOne's alerts are long.
const OAUTH_MAX_BYTES = 5 * 1024 * 1024;
const TOKEN_LIMITS = { timeoutMs: 20000, maxBytes: 64 * 1024 };

function parseJson(value) {
  try {
    const out = JSON.parse(value);
    return typeof out === "object" && out !== null && !Array.isArray(out) ? out : null;
  } catch {
    return null;
  }
}

// The stored keys: { connectionId: { secret (encrypted), origin, savedAt } }.
// An OAuth client secret also has tokenOrigin, the only server it is sent to.
function storedKeys(settings) {
  return parseJson(settings.metricsApiKeyEncrypted) || {};
}

function findConnection(settings, id) {
  return (settings.metricsApiConnections || []).find(function (c) { return c.id === id; }) || null;
}

function clock(time) {
  return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function hostOf(origin) {
  return origin.replace(/^https?:\/\//, "");
}

module.exports = {

  defaultSettings: {
    metricsBarEnabled: false,
    metricsBarInterval: 15,
    metricsBarDashboards: [],
    metricsProgressEnabled: false,
    metricsWorkDays: [1, 2, 3, 4, 5],
    metricsWorkHoursStart: "08:00",
    metricsWorkHoursEnd: "17:00",
    metricsWorkWeekEndDay: 5,
    metricsLunchMinutes: 0,
    metricsTargetRounding: "none",
    metricsTimeOff: [],
    metricsRecurringBlocks: [],
    // Generic REST APIs (rest.js). Kept apart from the dashboards: an older
    // version of this plugin would treat a field without a selector as invalid.
    metricsApiConnections: [],
    // Where each metric shows and in what order: metric ids for the bar and for
    // the side panel tab. A metric in neither goes at the end of the bar.
    metricsLayout: { bar: [], panel: [] },
  },

  migrateSettings: function (parsed) {
    // Migrate old single-dashboard format (metricsBarUrl + metricsBarFields) to the dashboards array.
    if (!parsed.metricsBarDashboards && (parsed.metricsBarUrl || parsed.metricsBarFields)) {
      parsed.metricsBarDashboards = parsed.metricsBarUrl ? [{
        id: "db-migrated",
        url: parsed.metricsBarUrl,
        fields: parsed.metricsBarFields || [],
      }] : [];
    }
    delete parsed.metricsBarUrl;
    delete parsed.metricsBarFields;
  },

  // A field may carry an optional apiQuery: a Freshservice ticket filter query
  // whose match count is used as the value before scraping the dashboard, and
  // resetsWeekly: false for values that don't start again at 0 each work week.
  validateSettings: function (s) {
    if (s.metricsBarEnabled !== undefined && typeof s.metricsBarEnabled !== "boolean") return false;
    if (s.metricsBarInterval !== undefined && (typeof s.metricsBarInterval !== "number" || ![5, 15, 30, 60].includes(s.metricsBarInterval))) return false;
    if (s.metricsBarDashboards !== undefined) {
      if (!Array.isArray(s.metricsBarDashboards)) return false;
      if (s.metricsBarDashboards.length > 10) return false;
      for (const db of s.metricsBarDashboards) {
        if (typeof db !== "object" || db === null || Array.isArray(db)) return false;
        if (typeof db.id !== "string" || db.id.length === 0 || db.id.length > 50) return false;
        if (typeof db.url !== "string" || db.url.length > 500) return false;
        if (db.profile !== undefined && (typeof db.profile !== "string" || !/^([a-z0-9]{8})?$/.test(db.profile))) return false;
        if (!Array.isArray(db.fields)) return false;
        if (db.fields.length > 20) return false;
        for (const f of db.fields) {
          if (typeof f !== "object" || f === null || Array.isArray(f)) return false;
          if (typeof f.id !== "string" || f.id.length === 0 || f.id.length > 50) return false;
          if (typeof f.label !== "string" || f.label.length === 0 || f.label.length > 50) return false;
          if (typeof f.selector !== "string" || f.selector.length === 0 || f.selector.length > 2000) return false;
          if (f.apiQuery !== undefined && (typeof f.apiQuery !== "string" || f.apiQuery.length > 500)) return false;
          if (f.resetsWeekly !== undefined && typeof f.resetsWeekly !== "boolean") return false;
        }
      }
    }
    if (s.metricsProgressEnabled !== undefined && typeof s.metricsProgressEnabled !== "boolean") return false;
    if (s.metricsWorkDays !== undefined) {
      if (!Array.isArray(s.metricsWorkDays) || s.metricsWorkDays.length > 7) return false;
      for (const d of s.metricsWorkDays) {
        if (typeof d !== "number" || !Number.isInteger(d) || d < 0 || d > 6) return false;
      }
    }
    if (s.metricsWorkWeekEndDay !== undefined && (typeof s.metricsWorkWeekEndDay !== "number" || !Number.isInteger(s.metricsWorkWeekEndDay) || s.metricsWorkWeekEndDay < 0 || s.metricsWorkWeekEndDay > 6)) return false;
    if (s.metricsWorkHoursStart !== undefined && (typeof s.metricsWorkHoursStart !== "string" || !/^\d{2}:\d{2}$/.test(s.metricsWorkHoursStart))) return false;
    if (s.metricsWorkHoursEnd !== undefined && (typeof s.metricsWorkHoursEnd !== "string" || !/^\d{2}:\d{2}$/.test(s.metricsWorkHoursEnd))) return false;
    if (s.metricsLunchMinutes !== undefined && (typeof s.metricsLunchMinutes !== "number" || s.metricsLunchMinutes < 0 || s.metricsLunchMinutes > 480)) return false;
    if (s.metricsTargetRounding !== undefined && !["none", "floor", "ceil"].includes(s.metricsTargetRounding)) return false;
    if (s.metricsTimeOff !== undefined) {
      if (!Array.isArray(s.metricsTimeOff)) return false;
      if (s.metricsTimeOff.length > 365) return false;
      for (const t of s.metricsTimeOff) {
        if (typeof t !== "object" || t === null || Array.isArray(t)) return false;
        if (typeof t.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) return false;
        if (typeof t.hours !== "number" || t.hours < 0 || t.hours > 24) return false;
      }
    }
    if (s.metricsRecurringBlocks !== undefined) {
      if (!Array.isArray(s.metricsRecurringBlocks)) return false;
      if (s.metricsRecurringBlocks.length > 50) return false;
      for (const b of s.metricsRecurringBlocks) {
        if (typeof b !== "object" || b === null || Array.isArray(b)) return false;
        if (typeof b.id !== "string" || b.id.length === 0 || b.id.length > 50) return false;
        if (typeof b.dayOfWeek !== "number" || !Number.isInteger(b.dayOfWeek) || b.dayOfWeek < 0 || b.dayOfWeek > 6) return false;
        if (typeof b.hours !== "number" || b.hours <= 0 || b.hours > 24) return false;
        if (b.label !== null && b.label !== undefined && (typeof b.label !== "string" || b.label.length > 100)) return false;
      }
    }
    if (s.metricsLayout !== undefined) {
      const layout = s.metricsLayout;
      if (typeof layout !== "object" || layout === null || Array.isArray(layout)) return false;
      for (const list of [layout.bar, layout.panel]) {
        if (list === undefined) continue;
        if (!Array.isArray(list) || list.length > 500) return false;
        if (list.some(function (id) { return typeof id !== "string" || !id || id.length > 50; })) return false;
      }
    }
    if (s.metricsApiConnections !== undefined && rest.connectionsError(s.metricsApiConnections)) return false;
    return true;
  },

  init: function (api) {
    // A 429 is about the whole server, so connections to it share that pause.
    // Other errors pause only the connection or address that had them.
    const limited = new Map();   // origin -> time a 429 pause ends
    const waits = new Map();     // connection id -> { signature, failures, until, error }
    const addressWaits = new Map(); // address + key -> { failures, until, error }
    const refused = new Map();   // connection id -> { signature, error } after a refused sign-in
    const tokens = new Map();    // connection id -> OAuth access token, in memory only
    const answers = new Map();   // address + key -> { at, data, more }
    let lastTest = 0;

    // Encrypt each key on its own (the log redacts exactly the text given to
    // encryptCredential) and tie it to the server saved for its connection.
    api.registerSettingsTransformer(async function (settings) {
      const current = api.getSettings();
      const keys = parseJson(settings.metricsApiKeyEncrypted) || {};
      if (settings.metricsApiKey) {
        const incoming = parseJson(settings.metricsApiKey);
        let complete = Boolean(incoming);
        for (const [id, secret] of Object.entries(incoming || {})) {
          if (secret === null) { delete keys[id]; tokens.delete(id); continue; }
          const connection = findConnection(current, id);
          const origin = connection ? rest.originOf(connection.baseUrl) : "";
          const oauth = Boolean(connection && connection.auth && connection.auth.type === "oauth");
          const tokenOrigin = oauth ? rest.originOf(connection.auth.tokenUrl) : "";
          // A key is only ever stored for an https server.
          const encrypted = origin.startsWith("https:") && (!oauth || tokenOrigin.startsWith("https:")) &&
            typeof secret === "string" && secret.trim() ? await api.encryptCredential(secret.trim()) : null;
          if (encrypted) keys[id] = Object.assign({ secret: encrypted, origin, savedAt: Date.now() }, oauth ? { tokenOrigin } : {});
          else complete = false;
        }
        // Left in place when something couldn't be encrypted: the app then
        // refuses the save and says so, instead of dropping the key.
        if (complete) delete settings.metricsApiKey;
      }
      // No token is kept without its secret (the last key's removal included).
      for (const id of Array.from(tokens.keys())) if (!keys[id]) tokens.delete(id);
      const hosts = {};
      for (const [id, entry] of Object.entries(keys)) {
        hosts[id] = Object.assign({ origin: entry.origin, savedAt: entry.savedAt },
          entry.tokenOrigin ? { tokenOrigin: entry.tokenOrigin } : {});
      }
      if (Object.keys(keys).length) {
        settings.metricsApiKeyEncrypted = JSON.stringify(keys);
        settings.metricsApiKeyHosts = hosts;
      } else {
        delete settings.metricsApiKeyEncrypted;
        delete settings.metricsApiKeyHosts;
      }
      return settings;
    });

    // Keys in an encrypted settings export (app 0.9.3+). The stored value is
    // several separately encrypted secrets, which only this plugin can read.
    if (typeof api.registerCredentialTransfer === "function") {
      api.registerCredentialTransfer({
        name: "metricsApiKey",
        exportCredential: async function (stored) {
          const out = {};
          let leftOut = 0;
          for (const [id, entry] of Object.entries(parseJson(stored) || {})) {
            const secret = await api.decryptCredential(entry.secret);
            if (!secret) { leftOut++; continue; }
            out[id] = Object.assign({ secret, origin: entry.origin, savedAt: entry.savedAt },
              entry.tokenOrigin ? { tokenOrigin: entry.tokenOrigin } : {});
          }
          return Object.keys(out).length ? { keys: out, leftOut } : null;
        },
        // Per connection: a key already on this PC stays. The servers come from
        // the backup, and only https ones are accepted.
        importCredential: async function (data, current) {
          const keys = parseJson(current) || {};
          const https = function (o) { return typeof o === "string" && o.startsWith("https:") && rest.originOf(o) === o; };
          let added = 0;
          let kept = 0;
          let dropped = 0;
          const incoming = data && typeof data.keys === "object" && data.keys !== null ? data.keys : {};
          for (const [id, entry] of Object.entries(incoming).slice(0, 100)) {
            if (!/^[A-Za-z0-9_-]{1,50}$/.test(id) || ["__proto__", "constructor", "prototype"].includes(id) || !entry) { dropped++; continue; }
            if (Object.prototype.hasOwnProperty.call(keys, id) && await api.decryptCredential(keys[id].secret)) { kept++; continue; }
            const usable = typeof entry.secret === "string" && entry.secret && entry.secret.length <= 4096 &&
              https(entry.origin) && (entry.tokenOrigin === undefined || https(entry.tokenOrigin));
            const secret = usable ? await api.encryptCredential(entry.secret) : null;
            if (!secret) { dropped++; continue; }
            keys[id] = Object.assign({ secret, origin: entry.origin, savedAt: Number(entry.savedAt) || Date.now() },
              entry.tokenOrigin ? { tokenOrigin: entry.tokenOrigin } : {});
            added++;
          }
          const hosts = {};
          for (const [id, entry] of Object.entries(keys)) {
            hosts[id] = Object.assign({ origin: entry.origin, savedAt: entry.savedAt },
              entry.tokenOrigin ? { tokenOrigin: entry.tokenOrigin } : {});
          }
          return { encrypted: JSON.stringify(keys), bindings: { metricsApiKeyHosts: hosts }, added, kept, dropped };
        },
      });
    }

    // What a request to this connection needs: { origin, secret, savedAt } (and
    // tokenOrigin for OAuth) or { error }.
    async function signIn(settings, connection) {
      const origin = rest.originOf(connection.baseUrl);
      if (!origin) return { error: "Enter the base address in Settings" };
      const invalid = rest.connectionError(connection);
      if (invalid) return { error: invalid };
      if (rest.needsNewerVersion(connection)) return { error: "Needs a newer Metrics Bar" };
      if (connection.auth.type === "none") return { origin, secret: "", savedAt: 0 };
      const oauth = connection.auth.type === "oauth";
      if (oauth && !connection.auth.tokenUrl) return { error: "Enter the token address in Settings" };
      if (oauth && !connection.auth.clientId) return { error: "Enter the client ID in Settings" };
      const what = oauth ? "client secret" : "API key";
      const keys = storedKeys(settings);
      const entry = Object.prototype.hasOwnProperty.call(keys, connection.id) ? keys[connection.id] : null;
      if (!entry) return { error: "Enter the " + what + " in Settings" };
      if (entry.origin !== origin) {
        return { error: "The saved key was entered for " + hostOf(entry.origin) + ". Enter the " + what + " again in Settings" };
      }
      // A client secret only goes to the token server it was entered for, and is
      // never sent as another kind of key (nor the other way round).
      const tokenOrigin = oauth ? rest.originOf(connection.auth.tokenUrl) : "";
      if ((entry.tokenOrigin || "") !== tokenOrigin) return { error: "Enter the " + what + " again in Settings" };
      const secret = await api.decryptCredential(entry.secret);
      if (!secret) return { error: "Enter the " + what + " again in Settings" };
      return { origin, secret, savedAt: entry.savedAt, tokenOrigin };
    }

    function limitedError(origin) {
      const until = limited.get(origin);
      if (!until || until <= Date.now()) return null;
      return "too many requests; waiting until " + clock(until);
    }

    // The app's own wording for a failed request. Never anything that could
    // repeat the address or its key.
    function plainError(err, secret, fallback) {
      return err && err.name !== "TypeError" && typeof err.message === "string" && err.message &&
        !(secret && err.message.includes(secret)) ? err.message.slice(0, 150) : fallback;
    }

    function failedFetch(err, secret, fallback) {
      return {
        error: plainError(err, secret, fallback), status: 0,
        unreachable: Boolean(err && err.code), timedOut: Boolean(err && err.name === "TimeoutError"),
      };
    }

    // What to say when the token address turns the sign-in down. Only the OAuth
    // error code is shown, never anything else from the answer.
    function tokenRefusal(connection, auth, status, body) {
      const code = body && typeof body.error === "string" && /^[\w .-]+$/.test(body.error) &&
        !body.error.includes(auth.secret) ? body.error.slice(0, 60) : "";
      const said = JSON.stringify(body || {});
      if (connection.auth.preset === "ninjaone" && /not[ _-]?exist/i.test(said)) {
        return "NinjaOne doesn't know this client app. Check the region: an app exists only in the region it was made in";
      }
      return "the sign-in was refused (" + (code || status) + "). Check the client ID and secret, " +
        "and that the app allows Client credentials";
    }

    // Trades the client ID and secret for a token. Returns { token, seconds } or
    // an error like request's; stopAll ends the whole read, as nothing can be
    // asked without a token. The token and its answer are never logged.
    async function fetchToken(connection, auth) {
      const form = new URLSearchParams({
        grant_type: "client_credentials", client_id: connection.auth.clientId, client_secret: auth.secret,
      });
      if (connection.auth.scope) form.set("scope", connection.auth.scope);
      let res;
      try {
        res = await api.fetch(connection.auth.tokenUrl, Object.assign({
          method: "POST",
          headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
          redirect: "error",
        }, TOKEN_LIMITS));
      } catch (err) {
        return Object.assign(failedFetch(err, auth.secret, "the sign-in request failed"), { stopAll: true });
      }
      if (res.status === 429) {
        limited.set(auth.tokenOrigin, Date.now() + rest.retryAfterMs(res.headers.get("retry-after"), Date.now()));
        return { error: limitedError(auth.tokenOrigin), status: 429, stopAll: true };
      }
      let body = null;
      try { body = await res.json(); } catch { /* reported below */ }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { error: tokenRefusal(connection, auth, res.status, body), status: 401, stopAll: true };
      }
      if (!res.ok) return { error: "the sign-in server answered " + res.status, status: res.status, stopAll: true };
      if (!body || typeof body.access_token !== "string" || !body.access_token) {
        return { error: "the sign-in answer held no token", status: 0, stopAll: true };
      }
      const seconds = Number(body.expires_in);
      return { token: body.access_token, seconds: seconds > 0 ? seconds : 3600 };
    }

    // A token for this connection: the one in memory while it has more than a
    // minute left, otherwise a new one. Reads that need one together share it.
    async function getToken(connection, auth) {
      const a = connection.auth;
      const key = JSON.stringify([a.tokenUrl, a.clientId, a.scope, auth.origin, auth.savedAt]);
      const held = tokens.get(connection.id);
      if (held && held.key === key) {
        if (held.pending) return held.pending;
        if (held.expiresAt > Date.now()) return { token: held.token };
      }
      const limit = limitedError(auth.tokenOrigin);
      if (limit) return { error: limit, status: 429, stopAll: true, notSent: true };
      const entry = { key };
      tokens.set(connection.id, entry);
      entry.pending = fetchToken(connection, auth).then(function (result) {
        if (tokens.get(connection.id) === entry) {
          if (result.error) tokens.delete(connection.id);
          else {
            // Renewed a minute early, or halfway through a very short life.
            const life = result.seconds - Math.min(60, result.seconds / 2);
            Object.assign(entry, { token: result.token, expiresAt: Date.now() + life * 1000, pending: null });
          }
        }
        return result;
      });
      return entry.pending;
    }

    // Forgets a token the API refused, unless another read has replaced it.
    function dropToken(id, token) {
      const held = tokens.get(id);
      if (held && held.token === token) tokens.delete(id);
    }

    // One GET, signed in. An OAuth token the API refuses is replaced once. After
    // a 403 it is only dropped, so Refresh or Test gets one with any new scopes.
    async function request(connection, auth, url) {
      if (connection.auth.type !== "oauth") return get(connection, auth, url, auth.secret);
      let signedIn = await getToken(connection, auth);
      if (signedIn.error) return signedIn;
      const answer = await get(connection, auth, url, signedIn.token);
      if (answer.status === 403) dropToken(connection.id, signedIn.token);
      if (answer.status !== 401) return answer;
      dropToken(connection.id, signedIn.token);
      signedIn = await getToken(connection, auth);
      // The first GET was sent, whatever happens to the second token.
      if (signedIn.error) return Object.assign({}, signedIn, { notSent: false });
      const again = await get(connection, auth, url, signedIn.token);
      if (again.status === 403) dropToken(connection.id, signedIn.token);
      return again;
    }

    // One GET. Returns { data, more } or { error, status }; status 0 means there
    // was no whole answer. unreachable marks a connection that couldn't be made
    // (Chromium gives those a code), as opposed to a problem with one address.
    async function get(connection, auth, url, secret) {
      const signed = rest.signRequest(url, connection.auth, secret);
      const limits = connection.auth.type === "oauth"
        ? Object.assign({}, REQUEST_LIMITS, { maxBytes: OAUTH_MAX_BYTES }) : REQUEST_LIMITS;
      let res;
      try {
        res = await api.fetch(signed.url, Object.assign({ method: "GET", headers: signed.headers }, limits));
      } catch (err) {
        return failedFetch(err, secret, "the request failed");
      }
      if (res.status === 429) {
        limited.set(auth.origin, Date.now() + rest.retryAfterMs(res.headers.get("retry-after"), Date.now()));
        return { error: limitedError(auth.origin), status: 429 };
      }
      if (res.status === 403 && connection.auth.type === "oauth" && connection.auth.preset === "ninjaone") {
        return { error: "NinjaOne refused this (403). The client app may be missing the Monitoring scope", status: 403 };
      }
      if (res.status === 401 || res.status === 403) {
        return { error: "the server refused the sign-in (" + res.status + ")", status: res.status };
      }
      if (!res.ok) return { error: "the server answered " + res.status, status: res.status };
      try {
        return { data: await res.json(), more: rest.hasNextPage(res.headers.get("link")), status: res.status };
      } catch (err) {
        if (err && err.name === "SyntaxError") return { error: "the answer wasn't JSON", status: res.status };
        const error = plainError(err, secret, "the answer couldn't be read");
        // Too large is about this address, not about the server being down.
        return {
          error, status: /too large/.test(error) ? res.status : 0,
          timedOut: Boolean(err && err.name === "TimeoutError"),
        };
      }
    }

    // The next wait after a server or network error: the interval, doubling up to 4 hours.
    function nextWait(previous, intervalMs, startedAt, error) {
      const failures = ((previous && previous.failures) || 0) + 1;
      const wait = Math.min(intervalMs * Math.pow(2, failures - 1), Math.max(MAX_BACKOFF_MS, intervalMs));
      // A little short, so the bar's next due read isn't just inside the pause.
      return { failures, until: startedAt + wait - CACHE_MS, error };
    }

    function waitingError(wait) {
      return wait.error + "; trying again at " + clock(wait.until);
    }

    // Reads every metric of one connection. requested says whether the server
    // was (or had just been) asked, which is what the bar times its next read from.
    api.handle("api-read", async function (data) {
      const settings = api.getSettings();
      const connection = findConnection(settings, data && data.connectionId);
      if (!connection) return { requested: false, error: "Connection not found", results: {} };
      const manual = data.manual === true;
      const auth = await signIn(settings, connection);
      if (auth.error) return { requested: false, error: auth.error, results: {} };
      const limit = limitedError(auth.origin);
      if (limit) return { requested: false, error: limit, results: {} };
      // An edit to the connection or its key ends both kinds of pause.
      const signature = JSON.stringify([connection, auth.savedAt]);
      if (!manual) {
        const no = refused.get(connection.id);
        if (no && no.signature === signature) {
          return { requested: false, error: no.error + ". After fixing it, click Refresh", results: {} };
        }
        const wait = waits.get(connection.id);
        if (wait && wait.signature === signature && wait.until > Date.now()) {
          return { requested: false, error: waitingError(wait), results: {} };
        }
      }
      refused.delete(connection.id);

      const startedAt = Date.now();
      const intervalMs = connection.intervalMinutes * 60 * 1000;
      const results = {};
      const read = new Map(); // address -> answer, for metrics that share one
      const failed = new Map(); // address key -> error
      let requested = false;
      let succeeded = false;
      let stop = null;
      let timeouts = 0;
      let down = false;   // the server itself, not one address
      let skipped = false; // a metric not on show wasn't read
      for (const [key, value] of answers) {
        if (Date.now() - value.at >= CACHE_MS) answers.delete(key);
      }
      // The bar names the metrics on show; without the list, all are read.
      const only = Array.isArray(data.metricIds) ? new Set(data.metricIds) : null;
      for (const metric of connection.metrics) {
        if (only && !only.has(metric.id)) { skipped = true; continue; }
        // A metric just added, with nothing filled in yet, isn't worth a call.
        if (!rest.isReady(metric)) continue;
        const built = rest.buildUrl(connection.baseUrl, metric.path, data.vars);
        if (built.error) { results[metric.id] = { error: built.error }; continue; }
        let answer = read.get(built.url);
        if (!answer && stop) { results[metric.id] = { error: stop }; continue; }
        if (!answer) {
          const key = JSON.stringify([built.url, connection.auth, auth.savedAt]);
          const wait = addressWaits.get(key);
          const cached = answers.get(key);
          if (cached) {
            answer = cached;
            requested = true;
            succeeded = true;
          } else if (!manual && wait && wait.until > Date.now()) {
            answer = { error: waitingError(wait) };
          } else {
            answer = await request(connection, auth, built.url);
            if (!answer.notSent) requested = true;
            if (!answer.error) {
              succeeded = true;
              addressWaits.delete(key);
              const kept = { at: Date.now(), data: answer.data, more: answer.more };
              answers.set(key, kept);
              // Answers can be several MB, so they aren't held once stale.
              const expiry = setTimeout(function () { if (answers.get(key) === kept) answers.delete(key); }, CACHE_MS);
              if (expiry && expiry.unref) expiry.unref();
              if (answers.size > 50) answers.delete(answers.keys().next().value);
            } else if (answer.status === 429) {
              stop = answer.error;
            } else if (answer.status === 401 || answer.status === 403) {
              refused.set(connection.id, { signature, error: answer.error });
              stop = answer.error;
            } else if (answer.status === 0 || answer.status >= 500) {
              failed.set(key, answer.error);
              // A server that can't be reached isn't asked again for the next
              // metric, nor is one that has timed out twice. A redirect or one
              // slow address doesn't keep the others from being read.
              if (answer.timedOut) timeouts++;
              if (answer.unreachable || timeouts >= 2) { stop = answer.error; down = true; }
            }
            if (answer.stopAll) stop = answer.error;
          }
          read.set(built.url, answer);
        }
        results[metric.id] = answer.error ? { error: answer.error } : rest.metricValue(answer.data, metric, answer.more, rest.pageSize(built.url));
      }
      // Only the addresses that failed wait, unless nothing at all worked. With
      // metrics left unread, that says nothing about them.
      if (succeeded || (skipped && !down)) {
        if (succeeded) waits.delete(connection.id);
        for (const [key, error] of failed) {
          addressWaits.set(key, nextWait(addressWaits.get(key), intervalMs, startedAt, error));
          if (addressWaits.size > 50) addressWaits.delete(addressWaits.keys().next().value);
        }
      } else if (failed.size) {
        const previous = waits.get(connection.id);
        waits.set(connection.id, Object.assign(
          { signature },
          nextWait(previous && previous.signature === signature ? previous : null, intervalMs, startedAt, failed.values().next().value)
        ));
      }
      return { requested, results };
    });

    // Settings' Test button: the values found at one address. Nothing is saved or logged.
    api.handle("api-test", async function (data) {
      const settings = api.getSettings();
      const connection = findConnection(settings, data && data.connectionId);
      if (!connection) return { error: "Save the connection first" };
      const auth = await signIn(settings, connection);
      if (auth.error) return { error: auth.error };
      const limit = limitedError(auth.origin);
      if (limit) return { error: limit };
      const built = rest.buildUrl(connection.baseUrl, data.path, data.vars);
      if (built.error) return { error: built.error };
      if (Date.now() - lastTest < TEST_GAP_MS) return { error: "Wait a moment before testing again" };
      lastTest = Date.now();
      const answer = await request(connection, auth, built.url);
      if (answer.error) return { error: answer.error };
      refused.delete(connection.id);
      waits.delete(connection.id);
      addressWaits.delete(JSON.stringify([built.url, connection.auth, auth.savedAt]));
      const size = rest.pageSize(built.url);
      const full = size > 0 && Array.isArray(answer.data) && answer.data.length >= size;
      return Object.assign({ more: answer.more || full }, rest.listValues(answer.data));
    });

    // Why a list of connections can't be saved, so Settings can say it.
    api.handle("api-check", async function (data) {
      return { error: rest.connectionsError(data && data.connections) };
    });
  },

};
