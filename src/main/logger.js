"use strict";

// The MSP++ log file: a small rolling log of what the app and its plugins
// report, so a problem seen on someone's PC can be sent with Copy Diagnostics
// instead of asking them to open the developer tools.
//
// It lives in <userData>/logs/msp-plus-plus.log. When that file would pass
// MAX_BYTES it becomes msp-plus-plus.1.log (the older ones move up to .2 and
// .3 and the oldest is deleted), so the logs never take more than about
// (KEEP + 1) × MAX_BYTES.
//
// Everything is passed through redact() before it is written: saved API keys
// and passwords (by their actual value, see addSecret), Authorization headers,
// values named like a key, token, secret or password, sign-in details in URLs
// and JWTs. Writes are synchronous because there are few of them (warnings,
// errors and a handful of info lines) and a crash right after one shouldn't
// lose it. The logger never throws and never logs to the console itself.

const fs = require("fs");
const path = require("path");
const util = require("util");

const LOG_NAME = "msp-plus-plus";
const MAX_BYTES = 1024 * 1024;
const KEEP = 3;
const MAX_ENTRY_CHARS = 8000;
// Entries written before init() (very early start-up) wait here.
const MAX_PENDING = 200;
const MIN_SECRET_LENGTH = 6;
const REDACTED = "[redacted]";

// Names whose values are always blanked: api_key, apiKey, x-api-key, access_token,
// refreshToken, client_secret, password, pwd, code (OAuth), sig, session...
const SECRET_WORDS = "api[_-]?key|apikey|key|token|secret|password|passwd|passphrase|pwd|pass|signature|sig|code|session[_-]?id|sid|credential|credentials|cookie";
const SECRET_NAME =
  "(?:[A-Za-z0-9]+[_-])*(?:" + SECRET_WORDS + ")(?:[_-][A-Za-z0-9]+)*" +
  "|[A-Za-z0-9]*[a-z0-9](?:Key|Token|Secret|Password|Passwd|Code|Signature|Credential|Cookie|SessionId)s?";

const RE_URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi;
const RE_AUTH_HEADER = /(\b(?:proxy-)?authorization["']?\s*[:=]\s*["']?)(?:(bearer|basic|token|digest|negotiate|ntlm)\s+)?[^\s"',;]+/gi;
const RE_SCHEME_TOKEN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const RE_JWT = /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g;
// name="value" / name: 'value' / "name": "value"
const RE_QUOTED = new RegExp("(\\b(?:" + SECRET_NAME + ")[\"']?\\s*[:=]\\s*)([\"'`])(?:\\\\.|(?!\\2).)*\\2", "g");
// name=value in a URL query or form body, name: value in plain text
const RE_BARE = new RegExp("(\\b(?:" + SECRET_NAME + ")[\"']?\\s*[:=]\\s*)(?![\"'`\\[{(])[^\\s\"'`,;&#)}\\]]+", "g");

// Blanks out anything that looks like a credential. `secrets` are exact values
// (saved API keys) to remove wherever they appear.
function redact(text, secrets) {
  let out = String(text);
  if (secrets && secrets.size) {
    // Longest first, so a key that contains another key goes as a whole.
    const list = Array.from(secrets).sort((a, b) => b.length - a.length);
    for (const s of list) {
      if (out.includes(s)) out = out.split(s).join(REDACTED);
      // Also as it appears in a URL or JSON string.
      const enc = encodeURIComponent(s);
      if (enc !== s && out.includes(enc)) out = out.split(enc).join(REDACTED);
    }
  }
  out = out.replace(RE_URL_USERINFO, "$1" + REDACTED + "@");
  out = out.replace(RE_AUTH_HEADER, (m, prefix, scheme) => prefix + (scheme ? scheme + " " : "") + REDACTED);
  out = out.replace(RE_SCHEME_TOKEN, "$1 " + REDACTED);
  out = out.replace(RE_JWT, REDACTED);
  out = out.replace(RE_QUOTED, (m, prefix, quote) => prefix + quote + REDACTED + quote);
  out = out.replace(RE_BARE, (m, prefix) => prefix + REDACTED);
  return out;
}

// console.log-style arguments to one string. Errors keep their stack.
function formatArgs(args) {
  try {
    return util.formatWithOptions({ depth: 3, breakLength: Infinity, colors: false }, ...args);
  } catch {
    return args.map((a) => {
      try { return String(a); } catch { return "[unprintable]"; }
    }).join(" ");
  }
}

function pad2(n) { return n < 10 ? "0" + n : String(n); }

// Local time with the UTC offset, as that's what people compare with what
// they saw: 2026-11-30 16:41:02.123 -05:00
function formatTime(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
    pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()) + "." +
    String(d.getMilliseconds()).padStart(3, "0") + " " + sign + pad2(Math.floor(abs / 60)) + ":" + pad2(abs % 60);
}

const LEVELS = { debug: "DEBUG", info: "INFO", log: "INFO", warn: "WARN", warning: "WARN", error: "ERROR" };

function formatEntry(date, level, source, message) {
  let msg = message.length > MAX_ENTRY_CHARS
    ? message.slice(0, MAX_ENTRY_CHARS) + " … (" + (message.length - MAX_ENTRY_CHARS) + " more characters)"
    : message;
  // Continuation lines (stacks) indented so each entry starts at column 0.
  msg = msg.replace(/\r\n?/g, "\n").replace(/\n/g, "\n    ");
  const lvl = (LEVELS[level] || "INFO").padEnd(5);
  return formatTime(date) + " " + lvl + " [" + (source || "main") + "] " + msg + "\n";
}

function createLogger(options = {}) {
  const fsImpl = options.fs || fs;
  const maxBytes = options.maxBytes || MAX_BYTES;
  const keep = options.keep == null ? KEEP : options.keep;
  const now = options.now || (() => new Date());
  const secrets = new Set();
  let dir = null;
  let file = null;
  let size = 0;
  let pending = [];
  let failed = false;
  let writing = false;

  function rotatedName(i) {
    return path.join(dir, LOG_NAME + "." + i + ".log");
  }

  function rotate() {
    try {
      const oldest = rotatedName(keep);
      if (keep > 0 && fsImpl.existsSync(oldest)) fsImpl.unlinkSync(oldest);
      for (let i = keep - 1; i >= 1; i--) {
        const from = rotatedName(i);
        if (fsImpl.existsSync(from)) fsImpl.renameSync(from, rotatedName(i + 1));
      }
      if (keep > 0) fsImpl.renameSync(file, rotatedName(1));
      else fsImpl.unlinkSync(file);
    } catch {
      // Couldn't move it (open elsewhere on Windows?): start the file over.
      try { fsImpl.writeFileSync(file, ""); } catch { /* give up quietly */ }
    }
    size = 0;
  }

  function append(text) {
    if (failed) return;
    try {
      const bytes = Buffer.byteLength(text);
      if (size > 0 && size + bytes > maxBytes) rotate();
      fsImpl.appendFileSync(file, text);
      size += bytes;
    } catch {
      // Disk full or folder not writable: stop trying for this run rather than
      // paying for a failing write on every message.
      failed = true;
    }
  }

  function write(level, source, args) {
    if (writing) return; // never recurse (a write that ends up logging)
    writing = true;
    try {
      const message = redact(formatArgs(Array.isArray(args) ? args : [args]), secrets);
      const entry = formatEntry(now(), level, source, message);
      if (!file) {
        pending.push(entry);
        if (pending.length > MAX_PENDING) pending.shift();
      } else {
        append(entry);
      }
    } catch { /* logging must never break the app */ } finally {
      writing = false;
    }
  }

  function init(logDir) {
    try {
      dir = logDir;
      fsImpl.mkdirSync(dir, { recursive: true });
      file = path.join(dir, LOG_NAME + ".log");
      try { size = fsImpl.statSync(file).size; } catch { size = 0; }
      failed = false;
      const queued = pending;
      pending = [];
      for (const entry of queued) append(entry);
    } catch {
      failed = true;
    }
  }

  // Exact values (saved API keys, decrypted passwords) to blank out wherever
  // they appear. Short values are ignored: they'd blank out ordinary words.
  function addSecret(value) {
    if (typeof value !== "string") return;
    const v = value.trim();
    if (v.length >= MIN_SECRET_LENGTH) secrets.add(v);
  }

  function readLines(f) {
    try {
      return fsImpl.readFileSync(f, "utf-8").split("\n").filter((l) => l.length > 0);
    } catch {
      return [];
    }
  }

  // The last `count` lines, reaching back into the previous file when the
  // current one is short (just rotated). Redacted again with today's secrets.
  function tail(count) {
    if (!file) return pending.join("").split("\n").filter(Boolean).slice(-count).map((l) => redact(l, secrets));
    let lines = readLines(file);
    if (lines.length < count && keep > 0) lines = readLines(rotatedName(1)).concat(lines);
    return lines.slice(-count).map((l) => redact(l, secrets));
  }

  // Sends console.log/info/warn/error to the log as well as the console.
  // console.debug stays console-only.
  function captureConsole(target, source) {
    const con = target || console;
    for (const method of ["log", "info", "warn", "error"]) {
      const original = con[method];
      if (typeof original !== "function" || original.__mspLogged) continue;
      const wrapped = function (...args) {
        try { original.apply(con, args); } catch { /* closed stdout */ }
        write(method, source || "main", args);
      };
      wrapped.__mspLogged = true;
      con[method] = wrapped;
    }
  }

  return {
    init,
    write,
    addSecret,
    tail,
    captureConsole,
    redact: (text) => redact(text, secrets),
    get dir() { return dir; },
    get file() { return file; },
  };
}

// The one logger the app uses (main.js sets it up, plugin-manager adds the
// credentials it decrypts).
let shared = null;
function getShared() {
  if (!shared) shared = createLogger();
  return shared;
}

module.exports = {
  createLogger,
  getShared,
  redact,
  formatArgs,
  formatEntry,
  LOG_NAME,
  MAX_BYTES,
  KEEP,
};
