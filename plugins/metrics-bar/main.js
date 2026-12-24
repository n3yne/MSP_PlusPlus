"use strict";

const rest = require("./rest");

const CACHE_MS = 60 * 1000;
const TEST_GAP_MS = 2 * 1000;
const MAX_BACKOFF_MS = 4 * 60 * 60 * 1000;
const REQUEST_LIMITS = { timeoutMs: 20000, maxBytes: 2 * 1024 * 1024 };

function parseJson(value) {
  try {
    const out = JSON.parse(value);
    return typeof out === "object" && out !== null && !Array.isArray(out) ? out : null;
  } catch {
    return null;
  }
}

// The stored keys: { connectionId: { secret (encrypted), origin, savedAt } }.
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
    if (s.metricsApiConnections !== undefined && rest.connectionsError(s.metricsApiConnections)) return false;
    return true;
  },

  init: function (api) {
    // A 429 is about the whole server, so connections to it share that pause.
    // Other errors pause only the connection or address that had them.
    const limited = new Map();   // origin -> time a 429 pause ends
    const waits = new Map();     // connection id -> { signature, failures, until, error }
    const addressWaits = new Map(); // address + key -> { failures, until, error }
    const refused = new Map();   // connection id -> signature that got a 401 or 403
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
          if (secret === null) { delete keys[id]; continue; }
          const connection = findConnection(current, id);
          const origin = connection ? rest.originOf(connection.baseUrl) : "";
          // A key is only ever stored for an https server.
          const encrypted = origin.startsWith("https:") && typeof secret === "string" && secret.trim()
            ? await api.encryptCredential(secret.trim()) : null;
          if (encrypted) keys[id] = { secret: encrypted, origin, savedAt: Date.now() };
          else complete = false;
        }
        // Left in place when something couldn't be encrypted: the app then
        // refuses the save and says so, instead of dropping the key.
        if (complete) delete settings.metricsApiKey;
      }
      const hosts = {};
      for (const [id, entry] of Object.entries(keys)) hosts[id] = { origin: entry.origin, savedAt: entry.savedAt };
      if (Object.keys(keys).length) {
        settings.metricsApiKeyEncrypted = JSON.stringify(keys);
        settings.metricsApiKeyHosts = hosts;
      } else {
        delete settings.metricsApiKeyEncrypted;
        delete settings.metricsApiKeyHosts;
      }
      return settings;
    });

    // What a request to this connection needs: { origin, secret, savedAt } or { error }.
    async function signIn(settings, connection) {
      const origin = rest.originOf(connection.baseUrl);
      if (!origin) return { error: "Enter the base address in Settings" };
      const invalid = rest.connectionError(connection);
      if (invalid) return { error: invalid };
      if (rest.needsNewerVersion(connection)) return { error: "Needs a newer Metrics Bar" };
      if (connection.auth.type === "none") return { origin, secret: "", savedAt: 0 };
      const keys = storedKeys(settings);
      const entry = Object.prototype.hasOwnProperty.call(keys, connection.id) ? keys[connection.id] : null;
      if (!entry) return { error: "Enter the API key in Settings" };
      if (entry.origin !== origin) {
        return { error: "The saved key was entered for " + hostOf(entry.origin) + ". Enter the API key again in Settings" };
      }
      const secret = await api.decryptCredential(entry.secret);
      if (!secret) return { error: "Enter the API key again in Settings" };
      return { origin, secret, savedAt: entry.savedAt };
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

    // One GET. Returns { data, more } or { error, status }; status 0 means there
    // was no whole answer. unreachable marks a connection that couldn't be made
    // (Chromium gives those a code), as opposed to a problem with one address.
    async function request(connection, auth, url) {
      const signed = rest.signRequest(url, connection.auth, auth.secret);
      let res;
      try {
        res = await api.fetch(signed.url, Object.assign({ method: "GET", headers: signed.headers }, REQUEST_LIMITS));
      } catch (err) {
        return {
          error: plainError(err, auth.secret, "the request failed"), status: 0,
          unreachable: Boolean(err && err.code), timedOut: Boolean(err && err.name === "TimeoutError"),
        };
      }
      if (res.status === 429) {
        limited.set(auth.origin, Date.now() + rest.retryAfterMs(res.headers.get("retry-after"), Date.now()));
        return { error: limitedError(auth.origin), status: 429 };
      }
      if (res.status === 401 || res.status === 403) {
        return { error: "the server refused the sign-in (" + res.status + ")", status: res.status };
      }
      if (!res.ok) return { error: "the server answered " + res.status, status: res.status };
      try {
        return { data: await res.json(), more: rest.hasNextPage(res.headers.get("link")), status: res.status };
      } catch (err) {
        if (err && err.name === "SyntaxError") return { error: "the answer wasn't JSON", status: res.status };
        const error = plainError(err, auth.secret, "the answer couldn't be read");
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
        if (refused.get(connection.id) === signature) {
          return { requested: false, error: "the server refused the sign-in. Check the key, then click Refresh", results: {} };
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
      for (const [key, value] of answers) {
        if (Date.now() - value.at >= CACHE_MS) answers.delete(key);
      }
      for (const metric of connection.metrics) {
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
            requested = true;
            answer = await request(connection, auth, built.url);
            if (!answer.error) {
              succeeded = true;
              addressWaits.delete(key);
              answers.set(key, { at: Date.now(), data: answer.data, more: answer.more });
              if (answers.size > 50) answers.delete(answers.keys().next().value);
            } else if (answer.status === 429) {
              stop = answer.error;
            } else if (answer.status === 401 || answer.status === 403) {
              refused.set(connection.id, signature);
              stop = answer.error;
            } else if (answer.status === 0 || answer.status >= 500) {
              failed.set(key, answer.error);
              // A server that can't be reached isn't asked again for the next
              // metric, nor is one that has timed out twice. A redirect or one
              // slow address doesn't keep the others from being read.
              if (answer.timedOut) timeouts++;
              if (answer.unreachable || timeouts >= 2) stop = answer.error;
            }
          }
          read.set(built.url, answer);
        }
        results[metric.id] = answer.error ? { error: answer.error } : rest.metricValue(answer.data, metric, answer.more);
      }
      // Only the addresses that failed wait, unless nothing at all worked.
      if (succeeded) {
        waits.delete(connection.id);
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
      return Object.assign({ more: answer.more }, rest.listValues(answer.data));
    });

    // Why a list of connections can't be saved, so Settings can say it.
    api.handle("api-check", async function (data) {
      return { error: rest.connectionsError(data && data.connections) };
    });
  },

};
