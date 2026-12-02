"use strict";

// Bookmarks Bar plugin, main process. The bar lives in renderer.js and the
// editor in settings.js; both save the whole tree to bookmarksBarItems.
//
// bookmarksBarItems is a list of nodes:
//   bookmark { id, title, url, profile? }
//   folder   { id, title, type: "folder", children: [nodes] }
// profile (0.8.12.1+): the sign-in profile the bookmark opens in (app 0.8.13+):
// a profile id from Settings > General > Sign-In Profiles, or "temp" for
// Temporary. Left out: the tab's own profile, or Default for a new tab.
//
// This file checks saves, and does the importing: it finds Chrome and Edge
// profiles on this PC and reads their Bookmarks file, or parses a bookmarks
// file the user picked (an HTML export from any browser, or a Chrome/Edge
// "Bookmarks" file). It never writes to the browsers' files.

const fs = require("fs");
const path = require("path");
const os = require("os");

const MAX_ITEMS = 2000; // bookmarks and folders together
const MAX_DEPTH = 8; // folders inside folders, counting the top level as 1
const MAX_TITLE = 200;
const MAX_URL = 2048;
const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const PROFILE_PATTERN = /^(?:[a-z0-9]{8}|temp)$/;

function isWebUrl(url) {
  try {
    const p = new URL(url);
    return (p.protocol === "http:" || p.protocol === "https:") && Boolean(p.hostname);
  } catch {
    return false;
  }
}

function isFolder(n) {
  return !!n && n.type === "folder";
}

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validId(id) {
  return typeof id === "string" && id.length > 0 && id.length <= 50;
}

// Checks a node list; state carries the id set and the running count.
function validList(list, depth, state) {
  if (!Array.isArray(list)) return false;
  for (const n of list) {
    if (!isPlainObject(n) || !validId(n.id) || state.ids.has(n.id)) return false;
    if (typeof n.title !== "string" || n.title.length > MAX_TITLE) return false;
    state.ids.add(n.id);
    if (++state.count > MAX_ITEMS) return false;
    if (n.type === "folder") {
      if (depth >= MAX_DEPTH || n.url !== undefined) return false;
      if (!validList(n.children, depth + 1, state)) return false;
    } else {
      if (n.type !== undefined || n.children !== undefined) return false;
      if (typeof n.url !== "string" || n.url.length > MAX_URL || !isWebUrl(n.url)) return false;
      if (n.profile !== undefined && (typeof n.profile !== "string" || !PROFILE_PATTERN.test(n.profile))) return false;
    }
  }
  return true;
}

function countItems(list) {
  let n = 0;
  (list || []).forEach(function (x) {
    n += 1;
    if (isFolder(x)) n += countItems(x.children);
  });
  return n;
}

// ---------- importing ----------

let idCounter = 0;
function newId() {
  idCounter = (idCounter + 1) % 1679616;
  return "bm-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7) + idCounter.toString(36);
}

function cleanTitle(t) {
  return String(t == null ? "" : t).replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
}

// Turns a loose tree ({ title, url } and { title, children }) into saved nodes
// with fresh ids. Leaves out anything that isn't an http(s) page, empty folders,
// and everything after `room` nodes. Folders deeper than `maxDepth` are opened
// out into their parent so their bookmarks aren't lost.
function normalizeImport(nodes, room, maxDepth) {
  const result = { nodes: [], bookmarks: 0, folders: 0, skipped: 0, dropped: 0 };
  let left = Math.max(0, room);

  function walk(list, depth, out) {
    (list || []).forEach(function (n) {
      if (!n) return;
      if (Array.isArray(n.children)) {
        if (depth >= maxDepth) { walk(n.children, depth, out); return; }
        if (left <= 0) { result.dropped += countLoose(n.children); return; }
        const folder = { id: newId(), title: cleanTitle(n.title) || "Folder", type: "folder", children: [] };
        left -= 1;
        walk(n.children, depth + 1, folder.children);
        if (folder.children.length) { out.push(folder); result.folders += 1; }
        else left += 1; // nothing usable in it
        return;
      }
      const url = typeof n.url === "string" ? n.url.trim() : "";
      if (!url || url.length > MAX_URL || !isWebUrl(url)) { result.skipped += 1; return; }
      if (left <= 0) { result.dropped += 1; return; }
      left -= 1;
      out.push({ id: newId(), title: cleanTitle(n.title), url: url });
      result.bookmarks += 1;
    });
  }

  walk(nodes, 0, result.nodes);
  return result;
}

function countLoose(list) {
  let n = 0;
  (list || []).forEach(function (x) {
    if (x && Array.isArray(x.children)) n += countLoose(x.children);
    else if (x) n += 1;
  });
  return n;
}

// Bookmarks an import would bring across (http and https only).
function countWeb(list) {
  let n = 0;
  (list || []).forEach(function (x) {
    if (x && Array.isArray(x.children)) n += countWeb(x.children);
    else if (x && typeof x.url === "string" && isWebUrl(x.url.trim())) n += 1;
  });
  return n;
}

// Chrome and Edge keep bookmarks in a JSON file called "Bookmarks":
// { roots: { bookmark_bar, other, synced } }, each a folder of
// { type: "url", name, url } and { type: "folder", name, children }.
// The bar's own bookmarks come first; "Other" and "Mobile" become folders.
function fromChromeJson(data) {
  if (!isPlainObject(data) || !isPlainObject(data.roots)) throw new Error("This isn't a Chrome or Edge bookmarks file.");
  function convert(list) {
    return (Array.isArray(list) ? list : []).map(function (n) {
      if (!isPlainObject(n)) return null;
      if (n.type === "folder") return { title: n.name, children: convert(n.children) };
      if (n.type === "url") return { title: n.name, url: n.url };
      return null;
    }).filter(Boolean);
  }
  const roots = data.roots;
  const out = convert(roots.bookmark_bar && roots.bookmark_bar.children);
  [["other", "Other bookmarks"], ["synced", "Mobile bookmarks"]].forEach(function (pair) {
    const r = roots[pair[0]];
    const children = convert(r && r.children);
    if (children.length) out.push({ title: (r && r.name) || pair[1], children: children });
  });
  return out;
}

function decodeEntities(s) {
  return String(s)
    .replace(/<[^>]*>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return safeChar(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (_, d) { return safeChar(parseInt(d, 10)); })
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function safeChar(code) {
  try { return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""; } catch { return ""; }
}

function attr(attrs, name) {
  const m = new RegExp("\\b" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i").exec(attrs);
  return m ? decodeEntities(m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]) : "";
}

// The "Netscape bookmark file" every browser exports (Chrome, Edge, Firefox,
// Safari): <DT><H3>Folder</H3><DL><p> ... </DL> and <DT><A HREF="...">Name</A>.
// The browser's bar folder (PERSONAL_TOOLBAR_FOLDER) is opened out to the top.
function fromBookmarksHtml(text) {
  const src = String(text);
  if (!/<dl\b/i.test(src) || !/<a\b[^>]*href/i.test(src)) throw new Error("No bookmarks were found in this file.");
  const root = { children: [] };
  const stack = [root];
  let pending = null;
  const re = /<dl\b[^>]*>|<\/dl\s*>|<h3\b([^>]*)>([\s\S]*?)<\/h3\s*>|<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m;
  while ((m = re.exec(src))) {
    const tag = m[0].slice(0, 3).toLowerCase();
    const current = stack[stack.length - 1];
    if (tag === "<dl") {
      stack.push(pending || current);
      pending = null;
    } else if (tag === "</d") {
      if (stack.length > 1) stack.pop();
      pending = null;
    } else if (tag === "<h3") {
      const folder = { title: decodeEntities(m[2]), children: [], toolbar: /personal_toolbar_folder\s*=\s*"?true/i.test(m[1]) };
      current.children.push(folder);
      pending = folder;
    } else {
      current.children.push({ title: decodeEntities(m[4]), url: attr(m[3], "href") });
      pending = null;
    }
  }
  // Open out the toolbar folder, first, as the bar's own bookmarks.
  const top = root.children;
  const bar = top.find(function (n) { return n.children && n.toolbar; });
  if (!bar) return top;
  return bar.children.concat(top.filter(function (n) { return n !== bar; }));
}

// A file the user picked: HTML export, or a Chrome/Edge "Bookmarks" file.
function parseBookmarksFile(text) {
  const t = String(text || "").replace(/^\uFEFF/, "");
  if (/^\s*\{/.test(t)) {
    let data;
    try { data = JSON.parse(t); } catch { throw new Error("This file couldn't be read as bookmarks."); }
    return fromChromeJson(data);
  }
  return fromBookmarksHtml(t);
}

// ---------- finding Chrome and Edge on this PC ----------

function defaultSources(platform, env, home) {
  const out = [];
  if (platform === "win32") {
    const local = env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    out.push({ key: "chrome", browser: "Chrome", dir: path.join(local, "Google", "Chrome", "User Data") });
    out.push({ key: "edge", browser: "Edge", dir: path.join(local, "Microsoft", "Edge", "User Data") });
  } else if (platform === "darwin") {
    const support = path.join(home, "Library", "Application Support");
    out.push({ key: "chrome", browser: "Chrome", dir: path.join(support, "Google", "Chrome") });
    out.push({ key: "edge", browser: "Edge", dir: path.join(support, "Microsoft Edge") });
  } else {
    const config = env.XDG_CONFIG_HOME || path.join(home, ".config");
    out.push({ key: "chrome", browser: "Chrome", dir: path.join(config, "google-chrome") });
    out.push({ key: "edge", browser: "Edge", dir: path.join(config, "microsoft-edge") });
  }
  return out;
}

function readJson(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) throw new Error("too large");
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

// Every profile with a Bookmarks file: [{ id, browser, profile, file, count }].
function findBrowserProfiles(sources) {
  const found = [];
  (sources || []).forEach(function (src) {
    let entries;
    try { entries = fs.readdirSync(src.dir, { withFileTypes: true }); } catch { return; }
    let names = {};
    try {
      const state = readJson(path.join(src.dir, "Local State"));
      const cache = state && state.profile && state.profile.info_cache;
      if (isPlainObject(cache)) names = cache;
    } catch { /* names stay as folder names */ }
    entries.filter(function (e) { return e.isDirectory(); }).forEach(function (e) {
      const file = path.join(src.dir, e.name, "Bookmarks");
      let data;
      try { data = readJson(file); } catch { return; }
      let count;
      try { count = countWeb(fromChromeJson(data)); } catch { return; }
      const info = names[e.name];
      const profile = cleanTitle((isPlainObject(info) && typeof info.name === "string" && info.name) || e.name);
      found.push({ id: src.key + ":" + e.name, browser: src.browser, profile: profile, file: file, count: count });
    });
  });
  found.sort(function (a, b) {
    return a.browser.localeCompare(b.browser) || (a.id.endsWith(":Default") ? -1 : b.id.endsWith(":Default") ? 1 : a.profile.localeCompare(b.profile));
  });
  return found;
}

function roomFrom(data) {
  const room = data && Number(data.room);
  return Number.isFinite(room) ? Math.max(0, Math.min(MAX_ITEMS, Math.floor(room))) : MAX_ITEMS;
}

function importResult(loose, data) {
  const r = normalizeImport(loose, roomFrom(data), MAX_DEPTH - 1); // they go inside one new folder
  return { nodes: r.nodes, bookmarks: r.bookmarks, folders: r.folders, skipped: r.skipped, dropped: r.dropped };
}

function sourcesNow() {
  return defaultSources(process.platform, process.env, os.homedir());
}

module.exports = {
  defaultSettings: {
    bookmarksBarVisible: true,
    bookmarksBarItems: [],
    // Middle-click / Ctrl+click on a bookmark: open the tab in the background.
    // False switches to the new tab.
    bookmarksBarClickBackground: true,
  },

  validateSettings: function (s) {
    if (s.bookmarksBarVisible !== undefined && typeof s.bookmarksBarVisible !== "boolean") return false;
    if (s.bookmarksBarClickBackground !== undefined && typeof s.bookmarksBarClickBackground !== "boolean") return false;
    if (s.bookmarksBarItems !== undefined) {
      if (!validList(s.bookmarksBarItems, 0, { ids: new Set(), count: 0 })) return false;
    }
    return true;
  },

  init: function (api) {
    // The Chrome and Edge profiles on this PC that have bookmarks.
    api.handle("browser-profiles", async function () {
      try {
        return {
          profiles: findBrowserProfiles(sourcesNow()).map(function (p) {
            return { id: p.id, browser: p.browser, profile: p.profile, count: p.count };
          }),
        };
      } catch (err) {
        return { profiles: [], error: err.message };
      }
    });

    // Reads one of those profiles. Only ids from browser-profiles are accepted,
    // never a path, so the window can't name any other file.
    api.handle("import-browser", async function (data) {
      const id = data && data.id;
      if (typeof id !== "string" || !/^(chrome|edge):[^\\/]{1,100}$/.test(id)) return { error: "Unknown browser profile." };
      const p = findBrowserProfiles(sourcesNow()).find(function (x) { return x.id === id; });
      if (!p) return { error: "That browser profile wasn't found. It may have been removed." };
      try {
        const result = importResult(fromChromeJson(readJson(p.file)), data);
        result.name = p.browser + " – " + p.profile;
        return result;
      } catch (err) {
        api.log("Import from " + p.browser + " failed: " + err.message);
        return { error: "The bookmarks couldn't be read from " + p.browser + "." };
      }
    });

    // The text of a file the user picked in Settings.
    api.handle("import-file", async function (data) {
      const text = data && data.text;
      if (typeof text !== "string" || !text) return { error: "The file is empty." };
      if (text.length > MAX_IMPORT_BYTES) return { error: "The file is too large." };
      try {
        return importResult(parseBookmarksFile(text), data);
      } catch (err) {
        return { error: err.message };
      }
    });
  },

  // For the tests.
  _isWebUrl: isWebUrl,
  _countItems: countItems,
  _normalizeImport: normalizeImport,
  _fromChromeJson: fromChromeJson,
  _fromBookmarksHtml: fromBookmarksHtml,
  _parseBookmarksFile: parseBookmarksFile,
  _findBrowserProfiles: findBrowserProfiles,
  _defaultSources: defaultSources,
  MAX_ITEMS,
  MAX_DEPTH,
  MAX_BOOKMARKS: MAX_ITEMS,
};
