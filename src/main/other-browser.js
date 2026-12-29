"use strict";

// The person's other browser, for links MSP++ passes on. Browsers are found in
// Windows' own list (Clients\StartMenuInternet) and saved by their registered
// name, never as a program path, so an imported settings file can't make MSP++
// start a program of its choosing.

const path = require("path");

const CLIENTS_KEYS = [
  "HKLM\\SOFTWARE\\Clients\\StartMenuInternet",
  "HKCU\\SOFTWARE\\Clients\\StartMenuInternet",
];
const USER_CHOICE_KEY = "HKCU\\SOFTWARE\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice";

const unescape = (text) => text.replace(/\\(.)/g, "$1");

// A string value of a .reg file: "text" (REG_SZ) or hex(2):.. (REG_EXPAND_SZ,
// UTF-16 bytes). null for other types.
function regData(data) {
  const quoted = /^"((?:[^"\\]|\\.)*)"$/.exec(data);
  if (quoted) return unescape(quoted[1]);
  const expand = /^hex\(2\):([0-9a-f,\s]*)$/i.exec(data);
  if (!expand) return null;
  const bytes = expand[1].split(",").map((b) => parseInt(b, 16)).filter((b) => !Number.isNaN(b));
  return Buffer.from(bytes).toString("utf16le").replace(/\0+$/, "");
}

// A `reg export` file (the key and everything under it) as
// [{ key, values: { name: data } }], the default value stored under "".
function parseRegExport(text) {
  const out = [];
  let current = null;
  // Long hex values continue over lines ending in "\".
  const lines = String(text || "").replace(/^\uFEFF/, "").replace(/\\\r?\n\s*/g, "").split(/\r?\n/);
  for (const line of lines) {
    const section = /^\[(HKEY_.*)\]$/.exec(line);
    if (section) {
      current = { key: section[1], values: {} };
      out.push(current);
      continue;
    }
    const m = current && /^(@|"(?:[^"\\]|\\.)*")=(.*)$/.exec(line);
    if (!m) continue;
    const data = regData(m[2]);
    if (data !== null) current.values[m[1] === "@" ? "" : unescape(m[1].slice(1, -1)).toLowerCase()] = data;
  }
  return out;
}

function expandEnv(text, env) {
  return text.replace(/%([^%]+)%/g, (whole, name) => {
    const key = Object.keys(env || {}).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? env[key] : whole;
  });
}

// The program of a shell\open\command value.
function exeFromCommand(command, env) {
  const text = expandEnv(String(command || "").trim(), env);
  const quoted = /^"([^"]+)"/.exec(text);
  if (quoted) return quoted[1];
  const plain = /^(.*?\.exe)(?=\s|$)/i.exec(text);
  return plain ? plain[1] : "";
}

function isUsableExe(exe, execPath) {
  if (!exe || !path.win32.isAbsolute(exe) || !/\.exe$/i.test(exe)) return false;
  const base = path.win32.basename(exe).toLowerCase();
  if (base === "msp++.exe" || base === "iexplore.exe") return false;
  return exe.toLowerCase() !== String(execPath || "").toLowerCase();
}

// [{ name (registry key), label, exe, progId }] from parsed reg output.
function browsersFromRegistry(entries, { env, execPath }) {
  const found = new Map();
  for (const { key, values } of entries) {
    const m = /\\StartMenuInternet\\([^\\]+)(\\.*)?$/i.exec(key);
    if (!m) continue;
    const [, name, rest] = m;
    if (name === "MSP++") continue;
    if (!found.has(name)) found.set(name, { name, label: name, exe: "", progId: "" });
    const b = found.get(name);
    const sub = (rest || "").toLowerCase();
    if (!sub && values[""]) b.label = values[""];
    else if (sub === "\\shell\\open\\command") b.exe = exeFromCommand(values[""], env);
    else if (sub === "\\capabilities\\urlassociations") b.progId = values.https || "";
  }
  return Array.from(found.values()).filter((b) => isUsableExe(b.exe, execPath));
}

// read(key): the parsed export of a key and its subkeys; rejects when there is
// none. spawn: child_process.spawn.
function createOtherBrowser({ read, spawn, exists, env, execPath, logger = console }) {
  async function query(key) {
    try {
      return await read(key);
    } catch {
      return []; // the key isn't there
    }
  }

  async function list() {
    const entries = [];
    for (const key of CLIENTS_KEYS) entries.push(...await query(key));
    return browsersFromRegistry(entries, { env, execPath });
  }

  const edge = (browsers) => browsers.find((b) => /edge/i.test(b.name)) || null;

  // The saved browser, or Edge when it isn't there (any more).
  async function find(name) {
    const browsers = await list();
    return browsers.find((b) => b.name === name) || edge(browsers);
  }

  async function defaultOf(browsers) {
    const choice = (await query(USER_CHOICE_KEY))[0];
    const progId = choice && choice.values.progid;
    return (progId && browsers.find((b) => b.progId === progId)) || null;
  }

  // The name of the current Windows default browser, or "" when Windows'
  // answer can't be read or names no listed browser.
  async function knownDefault() {
    const match = await defaultOf(await list());
    return match ? match.name : "";
  }

  // The same, or Edge when it isn't known.
  async function currentDefault() {
    const browsers = await list();
    const match = (await defaultOf(browsers)) || edge(browsers);
    return match ? match.name : "";
  }

  // Starts the saved browser with the link. False when it couldn't.
  async function open(url, name) {
    const browser = await find(name);
    if (!browser || !exists(browser.exe)) return false;
    return new Promise((resolve) => {
      try {
        const child = spawn(browser.exe, [url], { detached: true, stdio: "ignore" });
        child.once("error", (err) => {
          logger.warn("[Links] Couldn't start " + browser.name + ": " + err.message);
          resolve(false);
        });
        child.once("spawn", () => resolve(true));
        child.unref();
      } catch (err) {
        logger.warn("[Links] Couldn't start " + browser.name + ": " + err.message);
        resolve(false);
      }
    });
  }

  return { list, find, knownDefault, currentDefault, open };
}

module.exports = {
  CLIENTS_KEYS,
  USER_CHOICE_KEY,
  parseRegExport,
  exeFromCommand,
  isUsableExe,
  browsersFromRegistry,
  createOtherBrowser,
};
