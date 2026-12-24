"use strict";

// Pure helpers for the Metrics Bar's "API connections": checking the settings,
// building a request, reading a value out of a JSON answer. No network and no
// Electron here, so it is easy to test. main.js does the requests.

const AUTH_TYPES = ["none", "bearer", "header", "basic", "query", "oauth"];
// NinjaOne's own addresses for a region ("app" is the US one).
const NINJAONE_REGIONS = ["app", "us2", "eu", "ca", "oc", "jp", "fed"];
// Parameters that ask for one page of so many items.
const PAGE_PARAMS = ["pageSize", "per_page", "limit"];
const INTERVALS = [15, 30, 60, 240];
const DEFAULT_INTERVAL = 30;
const MODES = ["value", "count", "sum"];
const MAX_CONNECTIONS = 5;
const MAX_METRICS = 10;
const MAX_TEST_ROWS = 300;
const MAX_LIST_ITEMS_LISTED = 20;
const MAX_TEXT = 100;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// The headers api.fetch refuses to send (src/main/plugin-fetch.js).
const FORBIDDEN_HEADERS = new Set([
  "host", "cookie", "cookie2", "content-length", "connection", "transfer-encoding",
  "keep-alive", "upgrade", "te", "trailer", "proxy-authorization", "proxy-connection",
]);
const QUERY_NAME = /^[A-Za-z0-9_.[\]-]+$/;
// Address parameters that usually hold a key (compared without "-" and "_").
// Typed into the address they would sit in settings.json in plain text and be exported.
const KEY_PARAMS = new Set([
  "apikey", "xapikey", "subscriptionkey", "ocpapimsubscriptionkey", "token", "accesstoken", "authtoken",
  "apitoken", "key", "secret", "clientsecret", "password", "sig",
]);
// "code" is often a harmless filter, but Azure Functions keys are long values under it.
const LONG_CODE = 20;

function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function text(v, max) {
  return typeof v === "string" && v.length <= max;
}

function parseWebAddress(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

// The name of the first address parameter that looks like a key, or null.
function keyParameter(address) {
  const q = String(address || "").split("#")[0];
  const start = q.indexOf("?");
  if (start === -1) return null;
  for (const part of q.slice(start + 1).split("&")) {
    const equals = part.indexOf("=");
    let name = equals === -1 ? part : part.slice(0, equals);
    try { name = decodeURIComponent(name); } catch { /* keep as typed */ }
    const plain = name.toLowerCase().replace(/[-_]/g, "");
    if (KEY_PARAMS.has(plain)) return name;
    if (plain === "code" && equals !== -1 && part.length - equals - 1 >= LONG_CODE && !part.includes("{")) return name;
  }
  return null;
}

function keyParameterError(name) {
  return "The address holds “" + name + "”, which looks like a key. Remove it and use the sign-in type " +
    "“Key in the address” instead, so the key is stored encrypted.";
}

function metricError(m) {
  if (!isObject(m) || typeof m.id !== "string" || !ID_PATTERN.test(m.id)) return "A metric is damaged.";
  if (!text(m.label, 50) || !m.label) return "Every metric needs a label of at most 50 characters.";
  if (!text(m.path, 1000)) return "A metric's address is longer than 1,000 characters.";
  if (!text(m.pick, 300)) return "A value path is longer than 300 characters.";
  if (!MODES.includes(m.mode)) return "A metric has an unknown “Show” choice.";
  if (!text(m.sumField, 100)) return "A field to add up is longer than 100 characters.";
  if (!Number.isInteger(m.decimals) || m.decimals < 0 || m.decimals > 4) return "Decimals must be 0 to 4.";
  for (const affix of [m.prefix, m.suffix]) {
    if (!text(affix, 10) || /[0-9.]/.test(affix)) return "A prefix or suffix is at most 10 characters, with no digits or dots.";
  }
  if (!text(m.clickUrl, 500)) return "A click address is longer than 500 characters.";
  if (m.clickUrl) {
    const u = parseWebAddress(m.clickUrl);
    if (!u || u.username || u.password) return "A click address must be a web address (http or https).";
  }
  if (!text(m.weeklyTarget, 20)) return "A weekly target is longer than 20 characters.";
  if (typeof m.resetsWeekly !== "boolean") return "A metric is damaged.";
  const name = keyParameter(m.path) || keyParameter(m.clickUrl);
  if (name) return keyParameterError(name);
  return null;
}

// The plain (not secret) settings of an OAuth client sign-in. Any may still be empty.
function oauthError(auth) {
  for (const [value, max, what] of [
    [auth.preset, 20, "service"], [auth.region, 10, "region"], [auth.tokenUrl, 500, "token address"],
    [auth.clientId, 200, "client ID"], [auth.scope, 300, "scope"],
  ]) {
    if (value !== undefined && !text(value, max)) return "The " + what + " is at most " + max + " characters.";
  }
  if (auth.tokenUrl) {
    const u = parseWebAddress(auth.tokenUrl);
    if (!u || u.protocol !== "https:") return "The token address must start with https://.";
    if (u.username || u.password || auth.tokenUrl.includes("?") || auth.tokenUrl.includes("#")) {
      return "The token address can't contain a user name, password, “?” or “#”.";
    }
  }
  return null;
}

// What choosing NinjaOne fills in.
function ninjaOne(region) {
  const host = "https://" + (NINJAONE_REGIONS.includes(region) ? region : "app") + ".ninjarmm.com";
  return { baseUrl: host + "/v2", tokenUrl: host + "/ws/oauth/token", scope: "monitoring" };
}

// The page size an address asks for, or 0.
function pageSize(url) {
  const u = parseWebAddress(url);
  if (!u) return 0;
  for (const name of PAGE_PARAMS) {
    const n = Number(u.searchParams.get(name));
    if (Number.isInteger(n) && n > 0) return n;
  }
  return 0;
}

// Why this connection can't be saved, or null.
function connectionError(c) {
  if (!isObject(c) || typeof c.id !== "string" || !ID_PATTERN.test(c.id)) return "A connection is damaged.";
  if (!text(c.name, 50)) return "A connection name is at most 50 characters.";
  if (!text(c.baseUrl, 500)) return "The base address is at most 500 characters.";
  // A sign-in type a newer version added must stay valid here, or going back to
  // this version would reset the whole list. It is saved but never called.
  const auth = c.auth;
  if (!isObject(auth) || !text(auth.type, 20) || !auth.type) return "Choose a sign-in type.";
  const known = AUTH_TYPES.includes(auth.type);
  if (c.baseUrl) {
    const u = parseWebAddress(c.baseUrl);
    if (!u) return "The base address must start with https:// (or http:// with no key).";
    if (u.username || u.password) return "The base address can't contain a user name or password.";
    if (c.baseUrl.includes("#")) return "The base address can't contain “#”.";
    if (known && auth.type !== "none" && u.protocol !== "https:") return "A key is only sent over https. Use an https:// address.";
    const name = keyParameter(c.baseUrl);
    if (name) return keyParameterError(name);
  }
  if (known && auth.name !== undefined && !text(auth.name, 100)) return "The header or parameter name is at most 100 characters.";
  if (auth.type === "header" && auth.name && (!HEADER_NAME.test(auth.name) || FORBIDDEN_HEADERS.has(auth.name.toLowerCase()))) {
    return "That header name can't be used.";
  }
  if (auth.type === "query" && auth.name && !QUERY_NAME.test(auth.name)) return "That parameter name can't be used.";
  if (known && auth.username !== undefined && (!text(auth.username, 200) || auth.username.includes(":"))) {
    return "The user name is at most 200 characters and can't contain “:”.";
  }
  if (auth.type === "oauth") {
    const error = oauthError(auth);
    if (error) return error;
  }
  if (!INTERVALS.includes(c.intervalMinutes)) return "Choose how often the API is called.";
  if (!Array.isArray(c.metrics) || c.metrics.length > MAX_METRICS) return "A connection has at most " + MAX_METRICS + " metrics.";
  for (const m of c.metrics) {
    const error = metricError(m);
    if (error) return error;
  }
  return null;
}

function connectionsError(list) {
  if (!Array.isArray(list)) return "The API connections are damaged.";
  if (list.length > MAX_CONNECTIONS) return "At most " + MAX_CONNECTIONS + " API connections.";
  const ids = new Set();
  for (const c of list) {
    const error = connectionError(c);
    if (error) return error;
    for (const id of [c.id].concat(c.metrics.map((m) => m.id))) {
      if (ids.has(id)) return "Two entries have the same id.";
      ids.add(id);
    }
  }
  return null;
}

// False for a metric just added, with nothing that says what to read.
function isReady(metric) {
  return Boolean(metric.path || metric.pick || metric.mode !== "value");
}

function needsNewerVersion(connection) {
  return !AUTH_TYPES.includes(connection && connection.auth && connection.auth.type);
}

function originOf(url) {
  const u = parseWebAddress(url);
  return u ? u.origin : "";
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// The base address joined to a metric's path, with {today}, {weekStart} and
// {monthStart} filled in. Returns { url } or { error }.
function buildUrl(baseUrl, path, vars) {
  const base = parseWebAddress(baseUrl);
  if (!base) return { error: "Enter the base address in Settings" };
  let joined = String(baseUrl);
  const rest = String(path || "");
  if (rest) {
    if (rest.startsWith("?")) {
      // More parameters, added after any the base address has.
      joined += joined.includes("?") ? "&" + rest.slice(1) : rest;
    } else {
      // A path goes before the base address's own query, which is kept.
      const at = joined.indexOf("?");
      const query = at === -1 ? "" : joined.slice(at + 1);
      joined = (at === -1 ? joined : joined.slice(0, at)).replace(/\/+$/, "");
      joined += rest.startsWith("/") ? rest : "/" + rest;
      if (query) joined += (joined.includes("?") ? "&" : "?") + query;
    }
  }
  for (const name of ["today", "weekStart", "monthStart"]) {
    if (!joined.includes("{" + name + "}")) continue;
    const value = vars && vars[name];
    if (typeof value !== "string" || !DATE.test(value)) return { error: "No date for {" + name + "}" };
    joined = joined.split("{" + name + "}").join(value);
  }
  const url = parseWebAddress(joined);
  if (!url || url.origin !== base.origin || url.username || url.password) return { error: "The address leaves the server" };
  url.hash = "";
  return { url: url.href };
}

// The address and headers with the sign-in added. secret is unused for "none",
// and is the access token for "oauth".
function signRequest(url, auth, secret) {
  const headers = { Accept: "application/json" };
  if (auth.type === "bearer" || auth.type === "oauth") headers.Authorization = "Bearer " + secret;
  else if (auth.type === "header") headers[auth.name || "X-API-Key"] = secret;
  else if (auth.type === "basic") {
    headers.Authorization = "Basic " + Buffer.from((auth.username || "") + ":" + secret, "utf8").toString("base64");
  } else if (auth.type === "query") {
    const pair = encodeURIComponent(auth.name || "api_key") + "=" + encodeURIComponent(secret);
    url += (url.includes("?") ? "&" : "?") + pair;
  }
  return { url, headers };
}

// Retry-After in milliseconds from now: seconds or an HTTP date. 15 minutes when
// absent or unreadable; at least 1 minute and at most 24 hours.
function retryAfterMs(header, now) {
  const value = String(header == null ? "" : header).trim();
  let ms = 15 * 60 * 1000;
  if (/^\d+$/.test(value)) ms = Number(value) * 1000;
  else if (value) {
    const date = Date.parse(value);
    if (!Number.isNaN(date)) ms = date - now;
  }
  return Math.min(Math.max(ms, 60 * 1000), 24 * 60 * 60 * 1000);
}

function hasNextPage(linkHeader) {
  return /;\s*rel\s*=\s*"?[^",;]*\bnext\b/i.test(String(linkHeader || ""));
}

// ===================== Reading values =====================

// "data.items[0]["odd name"][name=Sean].total" as a list of steps, or null when
// it can't be read.
function parsePath(path) {
  const source = String(path || "").trim();
  const steps = [];
  const token = /\.?\[("(?:[^"\\]|\\.)*")\]|\.?\[(\d+)\]|\.?\[([^\]="]+)=("(?:[^"\\]|\\.)*"|[^\]]*)\]|\.?([^.[\]]+)/y;
  let at = 0;
  while (at < source.length) {
    token.lastIndex = at;
    const m = token.exec(source);
    if (!m) return null;
    try {
      if (m[1] !== undefined) steps.push({ key: JSON.parse(m[1]) });
      else if (m[2] !== undefined) steps.push({ key: m[2] });
      else if (m[3] !== undefined) {
        const match = m[4].startsWith("\"") ? JSON.parse(m[4]) : m[4];
        steps.push({ field: m[3].trim(), match });
      } else steps.push({ key: m[5] });
    } catch {
      return null;
    }
    at = token.lastIndex;
  }
  return steps;
}

// The value at path, or undefined. Only the answer's own properties are read.
function readPath(data, path) {
  const steps = parsePath(path);
  if (!steps) return undefined;
  let value = data;
  for (const step of steps) {
    if (value === null || typeof value !== "object") return undefined;
    if (step.field !== undefined) {
      if (!Array.isArray(value)) return undefined;
      value = value.find((item) => isObject(item) && has(item, step.field) && String(item[step.field]) === step.match);
    } else {
      if (!has(value, step.key)) return undefined;
      value = value[step.key];
    }
  }
  return value;
}

function toNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v);
  return null;
}

function roundTo(number, decimals) {
  return number.toFixed(Number.isInteger(decimals) ? decimals : 0);
}

// What a metric shows for this answer: { value } (a string) or { error }. A list
// as long as the page size asked for (size) may have more after it.
function metricValue(data, metric, more, size) {
  const target = readPath(data, metric.pick);
  if (target === undefined) return { error: metric.pick ? "“" + metric.pick + "” wasn't in the answer" : "the answer was empty" };
  let shown;
  if (size && Array.isArray(target) && target.length >= size) more = true;
  if (metric.mode === "count") {
    if (!Array.isArray(target)) return { error: "that value isn't a list, so it can't be counted" };
    shown = String(target.length) + (more ? "+" : "");
  } else if (metric.mode === "sum") {
    if (!Array.isArray(target)) return { error: "that value isn't a list, so it can't be added up" };
    let total = 0;
    for (const item of target) {
      const n = toNumber(metric.sumField ? readPath(item, metric.sumField) : item);
      if (n === null) return { error: "an item in the list has no number to add up" };
      total += n;
    }
    shown = roundTo(total, metric.decimals) + (more ? "+" : "");
  } else if (typeof target === "number") {
    if (!Number.isFinite(target)) return { error: "that value isn't a number" };
    shown = roundTo(target, metric.decimals);
  } else if (typeof target === "string") {
    shown = target.slice(0, MAX_TEXT);
  } else if (typeof target === "boolean") {
    shown = target ? "Yes" : "No";
  } else {
    return { error: target === null ? "that value is empty" : "that value is a group or a list, not a single value" };
  }
  return { value: (metric.prefix || "") + shown + (metric.suffix || "") };
}

const PLAIN_KEY = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;

// The values in an answer, as [{ path, kind, text }], for the Test list.
function listValues(data) {
  const rows = [];
  let truncated = false;
  function walk(value, path, depth) {
    if (rows.length >= MAX_TEST_ROWS) { truncated = true; return; }
    if (depth > 12) return;
    if (Array.isArray(value)) {
      rows.push({ path, kind: "list", text: value.length + (value.length === 1 ? " item" : " items") });
      value.slice(0, MAX_LIST_ITEMS_LISTED).forEach((item, i) => walk(item, path + "[" + i + "]", depth + 1));
    } else if (isObject(value)) {
      for (const key of Object.keys(value)) {
        const part = PLAIN_KEY.test(key) ? (path ? "." : "") + key : "[" + JSON.stringify(key) + "]";
        walk(value[key], path + part, depth + 1);
        if (truncated) return;
      }
    } else {
      const kind = value === null ? "empty" : typeof value;
      rows.push({ path, kind, text: String(value).slice(0, MAX_TEXT) });
    }
  }
  walk(data, "", 0);
  return { rows, truncated };
}

module.exports = {
  AUTH_TYPES,
  NINJAONE_REGIONS,
  ninjaOne,
  pageSize,
  INTERVALS,
  DEFAULT_INTERVAL,
  MAX_CONNECTIONS,
  MAX_METRICS,
  MAX_TEST_ROWS,
  connectionError,
  connectionsError,
  needsNewerVersion,
  isReady,
  keyParameter,
  originOf,
  buildUrl,
  signRequest,
  retryAfterMs,
  hasNextPage,
  parsePath,
  readPath,
  metricValue,
  listValues,
};
