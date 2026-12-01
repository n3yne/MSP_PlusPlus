"use strict";

// Password Vault: reading a CSV export from another password manager.
//
// Knows Bitwarden, KeePass (KeePass 2's "KeePass CSV (1.x)" and KeePassXC),
// Chrome, Edge and Firefox exports, and any other CSV whose header row names
// the columns in a usual way (name or title, username, password, url, notes,
// folder or group). Pure functions: main.js reads the file and the vault
// session saves what comes out.

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 20000;

// RFC 4180 CSV: quoted fields may hold commas, quotes ("") and line breaks.
// Accepts \r\n, \n or \r line ends and a leading byte order mark. Returns an
// array of rows, each an array of strings; blank lines are dropped.
function parseCsv(text) {
  let s = String(text || "");
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const n = s.length;
  function endRow() {
    row.push(field);
    field = "";
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
  }
  while (i < n) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") { quoted = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      endRow();
      if (rows.length > MAX_ROWS) throw Object.assign(new Error("too many rows"), { code: "import-too-big" });
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += c;
    i++;
  }
  if (field !== "" || row.length) endRow();
  return rows;
}

function key(h) {
  return String(h || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

// Column names for each field, in order of preference. The first group that
// a header row has decides the format's label.
const FORMATS = [
  { id: "bitwarden", label: "Bitwarden", needs: ["login uri", "login username", "login password"] },
  { id: "keepassxc", label: "KeePassXC", needs: ["title", "username", "password", "group"] },
  { id: "keepass", label: "KeePass", needs: ["account", "login name", "password"] },
  { id: "firefox", label: "Firefox", needs: ["url", "username", "password", "formactionorigin"] },
  { id: "chrome", label: "Chrome or Edge", needs: ["name", "url", "username", "password"] },
];

const COLUMNS = {
  name: ["name", "title", "account", "account name", "item name"],
  username: ["login username", "username", "user name", "login name", "login", "user", "email", "e mail"],
  password: ["login password", "password", "pass"],
  url: ["login uri", "url", "web site", "website", "uri", "address", "login url", "site"],
  notes: ["notes", "note", "comments", "comment", "extra"],
  folder: ["folder", "group", "grouping", "category"],
  type: ["type"],
};

function detect(header) {
  const keys = header.map(key);
  const idx = {};
  Object.keys(COLUMNS).forEach((f) => {
    for (const name of COLUMNS[f]) {
      const at = keys.indexOf(name);
      if (at >= 0) { idx[f] = at; break; }
    }
  });
  const fmt = FORMATS.find((f) => f.needs.every((n) => keys.includes(n)));
  return { idx, format: fmt ? fmt.id : "csv", label: fmt ? fmt.label : "CSV" };
}

// "Root/Customers/Acme" (KeePassXC) → "Customers/Acme"; KeePass's own root
// group name is the database's name, so a lone top level is dropped too.
function cleanFolder(v, format) {
  let f = String(v || "").trim().replace(/\\/g, "/");
  if (format === "keepassxc" || format === "keepass") {
    const parts = f.split("/").map((p) => p.trim()).filter(Boolean);
    parts.shift();
    f = parts.join("/");
  }
  return f;
}

// Bitwarden puts several web addresses in one field, comma separated. Takes
// the first web address, or the first of anything when none is a web address.
function firstUrl(v) {
  const list = String(v || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  return list.find((u) => /^https?:\/\//i.test(u)) || list[0] || "";
}

function hostOf(u) {
  let s = String(u || "").trim();
  if (!s) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  try {
    return new URL(s).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

// Turns a CSV file's text into vault entries. Returns
//   { format, label, entries: [{ name, username, password, url, notes, folder }],
//     skipped: { notLogin, empty } }
// Throws { code: "import-bad-file" } when it isn't a password CSV.
function parseExport(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw Object.assign(new Error("no rows"), { code: "import-bad-file" });
  const { idx, format, label } = detect(rows[0]);
  if (idx.password === undefined || (idx.name === undefined && idx.url === undefined && idx.username === undefined)) {
    throw Object.assign(new Error("no password column"), { code: "import-bad-file" });
  }
  const get = (r, f) => (idx[f] === undefined ? "" : String(r[idx[f]] === undefined ? "" : r[idx[f]]));
  const entries = [];
  const skipped = { notLogin: 0, empty: 0 };
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    // Bitwarden also exports secure notes, cards and identities.
    const type = get(r, "type").trim().toLowerCase();
    if (format === "bitwarden" && type && type !== "login") { skipped.notLogin++; continue; }
    const url = firstUrl(get(r, "url"));
    const username = get(r, "username");
    const password = get(r, "password");
    let name = get(r, "name").trim();
    if (!password && !username) { skipped.empty++; continue; }
    if (!name) name = hostOf(url) || username.trim() || "Imported login";
    entries.push({
      name,
      username,
      password,
      url,
      notes: get(r, "notes"),
      folder: cleanFolder(get(r, "folder"), format),
    });
  }
  return { format, label, entries, skipped };
}

// The key two entries share when one is a copy of the other: same website
// (ignoring case and a trailing slash), username and password.
function sameLoginKey(e) {
  const url = String(e.url || "").trim().toLowerCase().replace(/\/+$/, "");
  return JSON.stringify([url, String(e.username || ""), String(e.password || "")]);
}

module.exports = { parseCsv, parseExport, sameLoginKey, MAX_FILE_BYTES, MAX_ROWS };
