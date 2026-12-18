"use strict";

// ConnectWise Manage plugin — main process
//
// Declares the plugin's settings, tells the app about the Custom URL host, and
// talks to the ConnectWise Manage REST API (v3.0) for the site adapter in
// renderer.js: ticket search, hover previews, quick actions, reading a ticket
// for the AI features, and time entries.
//
// API calls only happen when the user does something (searches, hovers, opens
// Quick Actions, logs time); nothing polls. Lists that rarely change (members,
// priorities, a board's statuses) are cached for ten minutes, and a 429 from
// ConnectWise pauses every call until the time it asks for has passed.

const crypto = require("crypto");

const REQUEST_TIMEOUT_MS = 15000;
const CACHE_MS = 10 * 60 * 1000;
const DEFAULT_RETRY_AFTER_S = 30;
const MAX_RETRY_AFTER_S = 300;
const MAX_SEARCH_TERM_CHARS = 100;
const MAX_SEARCH_RESULTS = 10;
const MAX_TEXT_CHARS = 15000;
const MAX_SNIPPET_CHARS = 300;
const NOTES_PAGE_SIZE = 100;
const MAX_NOTE_PAGES = 2;
const MAX_MEMBERS = 1000;
const MAX_NOTE_CHARS = 4000;

// The codebase every ConnectWise Manage server answers on, cloud or on-premises.
const API_PATH = "/v4_6_release/apis/3.0";

// The Client ID MSP++ sends when the user hasn't entered their own. ConnectWise
// requires one on every API call (free from developer.connectwise.com). Empty
// until MSP++ has its own registered.
const BUILT_IN_CLIENT_ID = "";

// A host name of one or more labels ("cw.acme.com", "cw.acme.local", "cwserver")
// or an IPv4 address. Mirrors CUSTOM_HOST_PATTERN in renderer.js.
const CUSTOM_HOST_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

// Hosts another site plugin owns: claiming one would take its tabs over.
const OTHER_SITE_HOST_PATTERN = /(?:^|\.)(?:freshservice|freshworks|myfreshworks)\.com$/;

// "na.myconnectwise.net" → its API host "api-na.myconnectwise.net".
const CLOUD_SITE_PATTERN = /^([a-z0-9-]{1,30})\.myconnectwise\.net$/;

const COMPANY_PATTERN = /^[A-Za-z0-9_.-]{1,50}$/;
const PUBLIC_KEY_PATTERN = /^[A-Za-z0-9]{1,64}$/;
const CLIENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MEMBER_PATTERN = /^[A-Za-z0-9_.@-]{1,60}$/;
const ID_PATTERN = /^\d{1,12}$/;

// ==================== Pure helpers ====================

// True for "" (not set) or a bare lower-case host name that isn't another site's.
function validCustomHost(host) {
  if (typeof host !== "string") return false;
  if (host === "") return true;
  return CUSTOM_HOST_PATTERN.test(host) && !OTHER_SITE_HOST_PATTERN.test(host);
}

// The hosts for api.setSiteHosts: the Custom URL host when one is set and valid.
function customSiteHosts(settings) {
  const host = settings && settings.cwCustomHost;
  return typeof host === "string" && host && validCustomHost(host) ? [host] : [];
}

// The API Site as typed ("https://na.myconnectwise.net/v4_6_release/…",
// "NA.myconnectwise.net") → a bare lower-case host, "" when empty, or null when
// it isn't a usable host (or is another site's). Mirrored in settings.js.
function normalizeSite(raw) {
  let value = String(raw == null ? "" : raw).trim();
  if (!value) return "";
  if (value.length > 2048) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
  let url;
  try { url = new URL(value); } catch { return null; }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return validCustomHost(host) && host ? host : null;
}

// The host API calls go to: ConnectWise cloud sites have a separate api- host;
// a self-hosted server answers on its own host.
function apiHostFor(site) {
  const m = CLOUD_SITE_PATTERN.exec(site || "");
  if (m && !/^api-/.test(m[1])) return "api-" + m[1] + ".myconnectwise.net";
  return site;
}

// The site whose pages and API belong together: "api-na…" and "na…" are one.
function siteHostsFor(site) {
  if (!site) return [];
  const hosts = [site, apiHostFor(site)];
  const m = /^api-([a-z0-9-]{1,30})\.myconnectwise\.net$/.exec(site);
  if (m) hosts.push(m[1] + ".myconnectwise.net");
  return Array.from(new Set(hosts));
}

// The site API calls use: the API Site setting, else the Custom URL host.
function effectiveSite(settings) {
  const s = settings || {};
  const site = normalizeSite(s.cwApiSite || "");
  if (site) return site;
  return customSiteHosts(s)[0] || "";
}

// What a private key is tied to: "site|company|public key" (lower case). Each
// part, once set, stays as it was when the key was saved, so a later change of
// site, company or public key can never send the key anywhere else.
function bindingParts(settings) {
  const s = settings || {};
  return [effectiveSite(s), String(s.cwApiCompany || "").trim().toLowerCase(), String(s.cwApiPublicKey || "").trim().toLowerCase()];
}

function splitBinding(binding) {
  const parts = typeof binding === "string" ? binding.split("|") : [];
  return [parts[0] || "", parts[1] || "", parts[2] || ""];
}

function mergeBinding(saved, settings) {
  const old = splitBinding(saved);
  const now = bindingParts(settings);
  return old.map((p, i) => p || now[i]).join("|");
}

// "" when the saved binding matches the settings, else what differs.
function bindingMismatch(binding, settings) {
  if (!binding) return "";
  const bound = splitBinding(binding);
  const now = bindingParts(settings);
  const names = ["site", "company ID", "public key"];
  const differ = names.filter((_, i) => bound[i] && bound[i] !== now[i]);
  return differ.length ? differ.join(", ") : "";
}

function clientIdFor(settings) {
  const own = String((settings && settings.cwApiClientId) || "").trim().toLowerCase();
  return own || BUILT_IN_CLIENT_ID;
}

// True when a tab on `host` (and company, if the URL named one) is the instance
// the API is set up for. Empty host or company means "not known", and passes.
function sameInstance(host, company, conn) {
  if (host && !siteHostsFor(conn.site).includes(String(host).toLowerCase())) return false;
  if (company && String(company).toLowerCase() !== String(conn.company).toLowerCase()) return false;
  return true;
}

function instanceError(host, company, conn) {
  if (host && !siteHostsFor(conn.site).includes(String(host).toLowerCase())) {
    return "This tab is on " + host + ", but the ConnectWise API is set up for " + conn.site + ".";
  }
  return "This tab is ConnectWise company " + company + ", but the API is set up for " + conn.company + ".";
}

// ConnectWise's standard link to service ticket `id`.
function ticketLink(site, company, id) {
  return "https://" + site + "/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=" + id +
    (company ? "&companyName=" + encodeURIComponent(company) : "");
}

// A search term → a ticket number, or a conditions string for /service/tickets.
// Quotes, backslashes and % can't be escaped in ConnectWise conditions, so
// they're dropped.
const NUMBER_TERM_PATTERN = /^(?:CW-?)?#?(\d{1,12})$/i;
function parseSearchTerm(raw) {
  const term = String(raw == null ? "" : raw).trim().substring(0, MAX_SEARCH_TERM_CHARS);
  const num = NUMBER_TERM_PATTERN.exec(term);
  if (num) return { id: String(Number(num[1])) };
  const clean = term.replace(/["\\%]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length < 2) return null;
  const like = `like "%${clean}%"`;
  return {
    text: clean,
    conditions: `summary ${like} OR contactName ${like} OR contactEmailAddress ${like} OR company/name ${like}`,
  };
}

function nameOf(ref) {
  return ref && typeof ref.name === "string" ? ref.name : "";
}

function refId(ref) {
  return ref && Number.isInteger(ref.id) ? ref.id : null;
}

function clip(text, max) {
  const t = String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return t.length > max ? t.substring(0, max - 1) + "…" : t;
}

function updatedAt(t) {
  return (t && t._info && typeof t._info.lastUpdated === "string") ? t._info.lastUpdated : "";
}

function formatTicketSummary(t, text) {
  const words = text ? text.toLowerCase() : "";
  const matches = [];
  if (words) {
    if (String(t.summary || "").toLowerCase().includes(words)) matches.push("subject");
    if (String(t.contactName || "").toLowerCase().includes(words) ||
        String(t.contactEmailAddress || "").toLowerCase().includes(words)) matches.push("requester");
    if (nameOf(t.company).toLowerCase().includes(words)) matches.push("company");
  } else {
    matches.push("number");
  }
  return {
    id: t.id,
    subject: t.summary || "",
    requester: t.contactName || "",
    requesterEmail: t.contactEmailAddress || "",
    company: nameOf(t.company),
    statusLabel: nameOf(t.status),
    priorityLabel: nameOf(t.priority),
    updatedAt: updatedAt(t),
    matches,
  };
}

// Who wrote a note: a contact (the requester side) or a member (an agent).
function noteAuthor(n) {
  if (n.member && n.member.name) return n.member.name;
  if (n.contact && n.contact.name) return n.contact.name;
  return n.createdBy || "";
}

function noteType(n) {
  if (n.internalAnalysisFlag) return "note";
  if (n.contact && !n.member) return "requester";
  return "reply";
}

function formatTicketPreview(t, latest) {
  return {
    subject: t.summary || "",
    status: nameOf(t.status),
    priority: nameOf(t.priority),
    requester: t.contactName || "",
    requesterEmail: t.contactEmailAddress || "",
    agent: nameOf(t.owner),
    updatedAt: updatedAt(t),
    lastReply: latest ? {
      type: noteType(latest),
      from: noteAuthor(latest),
      at: latest.dateCreated || "",
      snippet: clip(latest.text, MAX_SNIPPET_CHARS),
    } : null,
  };
}

// The ticket and its notes as plain text, for the AI features.
function formatTicketText(t, notes) {
  const head = [
    "Ticket #" + t.id + ": " + (t.summary || "(no summary)"),
    "Company: " + (nameOf(t.company) || "—") + "   Contact: " + (t.contactName || "—"),
    "Board: " + (nameOf(t.board) || "—") + "   Status: " + (nameOf(t.status) || "—") + "   Priority: " + (nameOf(t.priority) || "—"),
  ];
  if (nameOf(t.owner)) head.push("Owner: " + nameOf(t.owner));
  const parts = [head.join("\n")];
  for (const n of notes || []) {
    const text = clip(n.text, MAX_NOTE_CHARS);
    if (!text) continue;
    const kind = n.detailDescriptionFlag ? "Description" : n.internalAnalysisFlag ? "Internal note" : n.resolutionFlag ? "Resolution" : "Note";
    const header = [kind, noteAuthor(n), n.dateCreated || ""].filter(Boolean).join(" — ");
    parts.push("[" + header + "]\n" + text);
  }
  const out = parts.join("\n\n---\n\n");
  return out.length > MAX_TEXT_CHARS ? out.substring(0, MAX_TEXT_CHARS) : out;
}

function formatStatuses(list) {
  return (list || [])
    .filter((s) => s && Number.isInteger(s.id) && !s.inactive)
    .map((s) => ({ value: s.id, label: s.name || "Status " + s.id, closed: !!s.closedStatus }));
}

// Quick Actions' view of a ticket. CW statuses belong to the ticket's board,
// so the ticket brings its own list; there are no groups to choose.
function formatTicketState(t, statuses) {
  const list = statuses.slice();
  const current = refId(t.status);
  if (current != null && !list.some((s) => s.value === current)) {
    list.unshift({ value: current, label: nameOf(t.status) || "Status " + current, closed: false });
  }
  return {
    id: t.id,
    subject: t.summary || "",
    status: current,
    priority: refId(t.priority),
    groupId: null,
    agentId: refId(t.owner),
    updatedAt: updatedAt(t),
    board: nameOf(t.board),
    statuses: list,
  };
}

// Quick Actions' changes → a JSON Patch for PATCH /service/tickets/{id}.
// agentId is a member id (already resolved from "me"), or null to clear it.
function buildTicketPatch(changes) {
  const c = changes || {};
  const ops = [];
  if (Number.isInteger(c.status)) ops.push({ op: "replace", path: "status", value: { id: c.status } });
  if (Number.isInteger(c.priority)) ops.push({ op: "replace", path: "priority", value: { id: c.priority } });
  if (c.agentId === null) ops.push({ op: "replace", path: "owner", value: null });
  else if (Number.isInteger(c.agentId)) ops.push({ op: "replace", path: "owner", value: { id: c.agentId } });
  return ops;
}

// "2026-12-01T14:05:00Z", the form ConnectWise takes (no milliseconds).
function cwTime(date) {
  return new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString().replace(/\.000Z$/, "Z");
}

// A Time Tracker entry → the body for POST /time/entries. The entry ends now
// and starts `minutes` earlier, so ConnectWise works out the same hours.
function buildTimeEntry(data, member, now) {
  const minutes = Math.round(Number(data.minutes));
  const end = now || new Date();
  const entry = {
    chargeToId: Number(data.id),
    chargeToType: "ServiceTicket",
    timeStart: cwTime(new Date(end.getTime() - minutes * 60000)),
    timeEnd: cwTime(end),
  };
  const note = String(data.note || "").trim();
  if (note) entry.notes = note.substring(0, 4000);
  if (data.billable === true) entry.billableOption = "Billable";
  else if (data.billable === false) entry.billableOption = "DoNotBill";
  if (member) entry.member = { identifier: member };
  return entry;
}

function formatHours(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return (h ? h + "h " : "") + m + "m";
}

// Seconds to wait from a Retry-After header (seconds or an HTTP date).
function retryAfterSeconds(value, now) {
  if (value == null || value === "") return DEFAULT_RETRY_AFTER_S;
  const n = Number(value);
  let s = Number.isFinite(n) ? n : Math.ceil((Date.parse(value) - (now || Date.now())) / 1000);
  if (!Number.isFinite(s) || s < 1) s = DEFAULT_RETRY_AFTER_S;
  return Math.min(Math.ceil(s), MAX_RETRY_AFTER_S);
}

function describeCwError(json) {
  if (!json || typeof json !== "object") return "";
  const parts = [];
  if (typeof json.message === "string") parts.push(json.message);
  if (Array.isArray(json.errors)) {
    for (const e of json.errors.slice(0, 3)) {
      if (e && typeof e.message === "string") parts.push(e.message);
    }
  }
  return parts.join(" ").substring(0, 300);
}

function describeHttpError(status, what) {
  const noun = what || "Ticket";
  switch (status) {
    case 400: return `ConnectWise didn't accept the ${noun.toLowerCase()} (400).`;
    case 401: return "ConnectWise rejected the API keys (401). Check the company ID, public and private key in Settings → ConnectWise Manage.";
    case 403: return `The API member isn't allowed to do that with this ${noun.toLowerCase()} (403). Check its security role in ConnectWise.`;
    case 404: return `${noun} not found in ConnectWise (404).`;
    default: return `ConnectWise API error ${status}.`;
  }
}

function validateSettings(s) {
  if (s.cwCustomHost !== undefined && !validCustomHost(s.cwCustomHost)) return false;
  if (s.cwApiEnabled !== undefined && typeof s.cwApiEnabled !== "boolean") return false;
  if (s.cwApiSite !== undefined && (typeof s.cwApiSite !== "string" || (s.cwApiSite && normalizeSite(s.cwApiSite) !== s.cwApiSite))) return false;
  if (s.cwApiCompany !== undefined && (typeof s.cwApiCompany !== "string" || (s.cwApiCompany && !COMPANY_PATTERN.test(s.cwApiCompany)))) return false;
  if (s.cwApiPublicKey !== undefined && (typeof s.cwApiPublicKey !== "string" || (s.cwApiPublicKey && !PUBLIC_KEY_PATTERN.test(s.cwApiPublicKey)))) return false;
  if (s.cwApiClientId !== undefined && (typeof s.cwApiClientId !== "string" || (s.cwApiClientId && !CLIENT_ID_PATTERN.test(s.cwApiClientId)))) return false;
  if (s.cwApiMember !== undefined && (typeof s.cwApiMember !== "string" || (s.cwApiMember && !MEMBER_PATTERN.test(s.cwApiMember)))) return false;
  if (s.cwApiPrivateKey !== undefined && (typeof s.cwApiPrivateKey !== "string" || s.cwApiPrivateKey.length > 200)) return false;
  if (s.cwApiPrivateKeyEncrypted !== undefined && (typeof s.cwApiPrivateKeyEncrypted !== "string" || s.cwApiPrivateKeyEncrypted.length > 2000)) return false;
  if (s.cwApiPrivateKeyBinding !== undefined && (typeof s.cwApiPrivateKeyBinding !== "string" || s.cwApiPrivateKeyBinding.length > 400)) return false;
  return true;
}

// ==================== Plugin ====================

module.exports = {

  defaultSettings: {
    // Host of a self-hosted or custom-domain ConnectWise Manage server, e.g.
    // "cw.acme.com". Pages on it are treated as ConnectWise Manage.
    cwCustomHost: "",
    // REST API settings (Settings → ConnectWise Manage → API), not set until
    // used, and left out here so moved-plugins.json stays as it is:
    // cwApiEnabled (default true), cwApiSite, cwApiCompany, cwApiPublicKey,
    // cwApiClientId, cwApiMember. The private key is a credential
    // (cwApiPrivateKey, stored encrypted) tied to the site, company and public
    // key it was saved with (cwApiPrivateKeyBinding).
  },

  validateSettings,

  init: function (api) {
    // App 0.9.0+ sends API calls through Chromium (Windows proxy and certificates);
    // older apps have no api.fetch and use Node's fetch.
    const httpFetch = (url, init) => (typeof api.fetch === "function" ? api.fetch(url, init) : fetch(url, init));
    // The app (0.8.3+) then gives the Custom URL host what myconnectwise.net gets:
    // the Chrome user agent and sign-in popups that open as real windows. Older
    // apps don't have the hook; there the host is only recognised by the adapter.
    if (typeof api.setSiteHosts === "function") {
      let last = null;
      const apply = function (settings) {
        const hosts = customSiteHosts(settings);
        const key = JSON.stringify(hosts);
        if (key === last) return;
        last = key;
        api.setSiteHosts(hosts);
      };
      apply(api.getSettings());
      api.on("settings:changed", apply);
    }

    if (typeof api.handle !== "function") return;

    // Encrypt a newly entered private key before it reaches disk, and tie it to
    // the site, company and public key. The tie comes from what is already saved,
    // never from what the caller sent.
    if (typeof api.registerSettingsTransformer === "function") {
      api.registerSettingsTransformer(async function (settings) {
        const current = api.getSettings() || {};
        const newKey = Boolean(settings.cwApiPrivateKey);
        if (newKey) {
          const encrypted = await api.encryptCredential(settings.cwApiPrivateKey);
          if (encrypted) settings.cwApiPrivateKeyEncrypted = encrypted;
        }
        delete settings.cwApiPrivateKey;
        if (typeof settings.cwApiSite === "string") settings.cwApiSite = normalizeSite(settings.cwApiSite) || "";
        ["cwApiCompany", "cwApiPublicKey", "cwApiMember"].forEach((k) => {
          if (typeof settings[k] === "string") settings[k] = settings[k].trim();
        });
        if (typeof settings.cwApiClientId === "string") settings.cwApiClientId = settings.cwApiClientId.trim().toLowerCase();

        if (newKey) settings.cwApiPrivateKeyBinding = bindingParts(settings).join("|");
        else if (settings.cwApiPrivateKeyEncrypted) settings.cwApiPrivateKeyBinding = mergeBinding(current.cwApiPrivateKeyBinding, settings);
        else delete settings.cwApiPrivateKeyBinding;
        return settings;
      });
    }

    async function privateKey(s) {
      if (s.cwApiPrivateKey) return s.cwApiPrivateKey;
      if (s.cwApiPrivateKeyEncrypted) return (await api.decryptCredential(s.cwApiPrivateKeyEncrypted)) || "";
      return "";
    }

    const WHERE = " in Settings → ConnectWise Manage.";

    // { site, apiHost, company, publicKey, privateKey, clientId, member } when
    // the API is on and fully set up, else { skipped, error }.
    async function connection() {
      const s = api.getSettings() || {};
      if (s.cwApiEnabled === false) return { skipped: true, error: "The ConnectWise API is turned off" + WHERE };
      const site = effectiveSite(s);
      if (!site) return { skipped: true, error: "Enter your ConnectWise site (such as na.myconnectwise.net)" + WHERE };
      const company = String(s.cwApiCompany || "").trim();
      if (!company) return { skipped: true, error: "Enter your ConnectWise company ID" + WHERE };
      const publicKey = String(s.cwApiPublicKey || "").trim();
      const key = await privateKey(s);
      if (!publicKey || !key) return { skipped: true, error: "Enter your ConnectWise API public and private key" + WHERE };
      const clientId = clientIdFor(s);
      if (!clientId) return { skipped: true, error: "Enter a ConnectWise Client ID" + WHERE };
      const differs = bindingMismatch(s.cwApiPrivateKeyBinding, s);
      if (differs) {
        return { skipped: true, error: "The " + differs + " changed since the private key was saved. Enter the private key again" + WHERE };
      }
      return { site, apiHost: apiHostFor(site), company, publicKey, privateKey: key, clientId, member: String(s.cwApiMember || "").trim() };
    }

    function keyCacheId(conn) {
      return conn.apiHost + "|" + conn.company.toLowerCase() + "|" +
        crypto.createHash("sha256").update(conn.publicKey + ":" + conn.privateKey).digest("hex").slice(0, 16);
    }

    // When ConnectWise last said "slow down", per API host: no call is made
    // until then.
    const pausedUntil = new Map();

    async function request(conn, pathAndQuery, options) {
      const opts = options || {};
      const what = opts.what || "Ticket";
      const wait = (pausedUntil.get(conn.apiHost) || 0) - Date.now();
      if (wait > 0) {
        const err = new Error(`ConnectWise is limiting API calls. Trying again in ${Math.ceil(wait / 1000)} seconds.`);
        err.status = 429;
        throw err;
      }
      let resp;
      try {
        const init = {
          method: opts.method || "GET",
          headers: {
            "Authorization": "Basic " + Buffer.from(conn.company + "+" + conn.publicKey + ":" + conn.privateKey).toString("base64"),
            "clientId": conn.clientId,
            "Accept": "application/json",
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        };
        if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
        resp = await httpFetch("https://" + conn.apiHost + API_PATH + pathAndQuery, init);
      } catch (err) {
        if (err && (err.name === "TimeoutError" || err.name === "AbortError")) {
          throw new Error(`ConnectWise did not respond within ${REQUEST_TIMEOUT_MS / 1000} seconds.`, { cause: err });
        }
        throw new Error("Could not reach ConnectWise: " + (err && err.message ? err.message : String(err)), { cause: err });
      }
      if (resp.status === 429) {
        const header = resp.headers && typeof resp.headers.get === "function" ? resp.headers.get("retry-after") : null;
        const seconds = retryAfterSeconds(header);
        pausedUntil.set(conn.apiHost, Date.now() + seconds * 1000);
        api.log("ConnectWise rate limit (429), pausing API calls for", seconds, "seconds");
        const err = new Error(`ConnectWise is limiting API calls (429). MSP++ will wait ${seconds} seconds before trying again.`);
        err.status = 429;
        throw err;
      }
      if (!resp.ok) {
        let detail = "";
        if (resp.status === 400) {
          try { detail = describeCwError(await resp.json()); } catch { /* no JSON body */ }
        }
        const err = new Error(describeHttpError(resp.status, what) + (detail ? " " + detail : ""));
        err.status = resp.status;
        throw err;
      }
      if (resp.status === 204) return null;
      return resp.json();
    }

    // A small time-limited cache for lists that rarely change.
    const cache = new Map();
    async function cached(key, load, force) {
      const hit = cache.get(key);
      if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
      const value = await load();
      cache.set(key, { at: Date.now(), value });
      return value;
    }

    const TICKET_FIELDS = "fields=id,summary,board,status,priority,owner,contactName,contactEmailAddress,company,_info,closedFlag";

    function getTicket(conn, id) {
      return request(conn, "/service/tickets/" + id + "?" + TICKET_FIELDS);
    }

    async function getNotes(conn, id, max, newestFirst) {
      const out = [];
      const pageSize = Math.min(max, NOTES_PAGE_SIZE);
      for (let page = 1; page <= MAX_NOTE_PAGES && out.length < max; page++) {
        const list = await request(conn, "/service/tickets/" + id + "/notes?pageSize=" + pageSize + "&page=" + page +
          (newestFirst ? "&orderBy=" + encodeURIComponent("id desc") : ""), { what: "Ticket notes" });
        if (!Array.isArray(list) || !list.length) break;
        out.push(...list);
        if (list.length < pageSize) break;
      }
      return out.slice(0, max);
    }

    function boardStatuses(conn, boardId, force) {
      return cached(keyCacheId(conn) + "|statuses|" + boardId, async () => {
        const list = await request(conn, "/service/boards/" + boardId + "/statuses?pageSize=200&fields=id,name,closedStatus,inactive,sortOrder&orderBy=sortOrder",
          { what: "Board statuses" });
        return formatStatuses(list);
      }, force);
    }

    function members(conn, force) {
      return cached(keyCacheId(conn) + "|members", async () => {
        const list = await request(conn, "/system/members?pageSize=" + MAX_MEMBERS + "&conditions=" + encodeURIComponent("inactiveFlag=false") +
          "&fields=id,identifier,firstName,lastName,officeEmail", { what: "Members" });
        return (Array.isArray(list) ? list : [])
          .filter((m) => m && Number.isInteger(m.id))
          .map((m) => ({
            id: m.id,
            identifier: m.identifier || "",
            name: [m.firstName, m.lastName].filter(Boolean).join(" ") || m.identifier || "Member " + m.id,
            email: m.officeEmail || "",
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }, force);
    }

    function priorities(conn, force) {
      return cached(keyCacheId(conn) + "|priorities", async () => {
        const list = await request(conn, "/service/priorities?pageSize=100&fields=id,name,sortOrder&orderBy=sortOrder", { what: "Priorities" });
        return (Array.isArray(list) ? list : [])
          .filter((p) => p && Number.isInteger(p.id))
          .map((p) => ({ value: p.id, label: p.name || "Priority " + p.id }));
      }, force);
    }

    function meFrom(list, conn) {
      if (!conn.member) return null;
      const hit = list.find((m) => m.identifier.toLowerCase() === conn.member.toLowerCase());
      return hit ? hit.id : null;
    }

    // Common start of a handler about one ticket: the connection, a valid id,
    // and the tab being the same instance. Returns { conn, id } or { error }.
    async function ticketCall(data) {
      const conn = await connection();
      if (conn.error) return conn;
      const id = String((data && data.ticketId) || "");
      if (!ID_PATTERN.test(id)) return { error: "Invalid ticket number." };
      const host = data && typeof data.host === "string" ? data.host : "";
      const company = data && typeof data.company === "string" ? data.company : "";
      if (!sameInstance(host, company, conn)) return { skipped: true, error: instanceError(host, company, conn) };
      return { conn, id };
    }

    function fail(name, err) {
      api.log(name + " failed:", err && err.message);
      return { error: (err && err.message) || String(err) };
    }

    api.handle("test-connection", async function () {
      const conn = await connection();
      if (conn.error) return { ok: false, error: conn.error };
      try {
        await request(conn, "/service/priorities?pageSize=1&fields=id", { what: "Priorities" });
        let note = "";
        if (conn.member) {
          const list = await members(conn, true);
          note = meFrom(list, conn) == null ? " (member ID " + conn.member + " wasn't found)" : "";
        }
        return { ok: true, site: conn.site, note };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    });

    // The ticket and its notes as text, for AI Summarize and friends.
    api.handle("get-ticket", async function (data) {
      const call = await ticketCall(data);
      if (call.error) return call;
      try {
        const [ticket, notes] = await Promise.all([getTicket(call.conn, call.id), getNotes(call.conn, call.id, NOTES_PAGE_SIZE * MAX_NOTE_PAGES, false)]);
        return { text: formatTicketText(ticket, notes) };
      } catch (err) { return fail("get-ticket", err); }
    });

    // Contact and summary for Canned Responses placeholders.
    api.handle("reply-context", async function (data) {
      const call = await ticketCall(data);
      if (call.error) return call;
      try {
        const t = await getTicket(call.conn, call.id);
        const requester = t.contactName || "";
        return { requester, requesterFirstName: requester.split(/\s+/)[0] || "", subject: t.summary || "" };
      } catch (err) { return fail("reply-context", err); }
    });

    api.handle("search-tickets", async function (data) {
      const conn = await connection();
      if (conn.error) return conn;
      const parsed = parseSearchTerm(data && data.term);
      if (!parsed) return { error: "Type at least two characters, or a ticket number." };
      const base = { site: conn.site, company: conn.company };
      try {
        if (parsed.id) {
          try {
            const t = await getTicket(conn, parsed.id);
            return Object.assign(base, { tickets: [formatTicketSummary(t, "")] });
          } catch (err) {
            if (err.status === 404) return Object.assign(base, { tickets: [] });
            throw err;
          }
        }
        const list = await request(conn, "/service/tickets?pageSize=" + MAX_SEARCH_RESULTS + "&orderBy=" + encodeURIComponent("id desc") +
          "&conditions=" + encodeURIComponent(parsed.conditions) + "&" + TICKET_FIELDS, { what: "Ticket search" });
        return Object.assign(base, { tickets: (Array.isArray(list) ? list : []).map((t) => formatTicketSummary(t, parsed.text)) });
      } catch (err) { return fail("search-tickets", err); }
    });

    api.handle("preview-ticket", async function (data) {
      const call = await ticketCall(data);
      if (call.error) return call;
      try {
        const [ticket, latest] = await Promise.all([getTicket(call.conn, call.id), getNotes(call.conn, call.id, 1, true)]);
        return { preview: formatTicketPreview(ticket, latest[0] || null) };
      } catch (err) { return fail("preview-ticket", err); }
    });

    // Quick Actions' choices. Statuses come with each ticket (they belong to
    // its board); ConnectWise has no groups to offer.
    api.handle("get-ticket-options", async function (data) {
      const conn = await connection();
      if (conn.error) return conn;
      const force = !!(data && data.force);
      const warnings = [];
      const [pr, mem] = await Promise.allSettled([priorities(conn, force), members(conn, force)]);
      if (pr.status === "rejected") warnings.push("Priorities: " + pr.reason.message);
      if (mem.status === "rejected") warnings.push("Members: " + mem.reason.message);
      if (pr.status === "rejected" && mem.status === "rejected") return { error: pr.reason.message };
      const list = mem.status === "fulfilled" ? mem.value : [];
      return {
        statuses: [],
        priorities: pr.status === "fulfilled" ? pr.value : [],
        agents: list.map((m) => ({ id: m.id, name: m.name, email: m.email })),
        groups: [],
        me: meFrom(list, conn),
        warnings,
      };
    });

    async function ticketState(conn, ticket, force) {
      const boardId = refId(ticket.board);
      const statuses = boardId != null ? await boardStatuses(conn, boardId, force) : [];
      return formatTicketState(ticket, statuses);
    }

    api.handle("get-ticket-state", async function (data) {
      const call = await ticketCall(data);
      if (call.error) return call;
      try {
        const t = await getTicket(call.conn, call.id);
        return { ticket: await ticketState(call.conn, t, !!(data && data.force)) };
      } catch (err) { return fail("get-ticket-state", err); }
    });

    api.handle("update-ticket", async function (data) {
      const call = await ticketCall(data);
      if (call.error) return call;
      const changes = Object.assign({}, data && data.changes);
      try {
        if (changes.agentId === "me") {
          if (!call.conn.member) return { error: "Enter your ConnectWise member ID" + WHERE + " to assign tickets to yourself." };
          const me = meFrom(await members(call.conn, false), call.conn);
          if (me == null) return { error: "No active ConnectWise member has the ID " + call.conn.member + "." };
          changes.agentId = me;
        }
        const ops = buildTicketPatch(changes);
        if (!ops.length) return { error: "Nothing to change." };
        await request(call.conn, "/service/tickets/" + call.id, { method: "PATCH", body: ops, what: "Ticket update" });
        const t = await getTicket(call.conn, call.id);
        return { ok: true, ticket: await ticketState(call.conn, t, false) };
      } catch (err) { return fail("update-ticket", err); }
    });

    api.handle("add-time-entry", async function (data) {
      const call = await ticketCall(data);
      if (call.error) return call;
      const minutes = Math.round(Number(data && data.minutes));
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return { error: "The time must be 1 minute to 24 hours." };
      try {
        const entry = buildTimeEntry(Object.assign({}, data, { id: call.id, minutes }), call.conn.member);
        await request(call.conn, "/time/entries", { method: "POST", body: entry, what: "Time entry" });
        return { ok: true, timeSpent: formatHours(minutes) };
      } catch (err) { return fail("add-time-entry", err); }
    });
  },

  // Exported for tests.
  validCustomHost,
  customSiteHosts,
  normalizeSite,
  apiHostFor,
  siteHostsFor,
  effectiveSite,
  bindingParts,
  mergeBinding,
  bindingMismatch,
  clientIdFor,
  sameInstance,
  ticketLink,
  parseSearchTerm,
  formatTicketSummary,
  formatTicketPreview,
  formatTicketText,
  formatStatuses,
  formatTicketState,
  buildTicketPatch,
  buildTimeEntry,
  retryAfterSeconds,
  describeHttpError,
};
