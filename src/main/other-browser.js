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
const VALUE_LINE = /^ {4}(.*?) {4}(REG_[A-Z_]+) {4}(.*)$/;

// `reg query <key> /s` output as [{ key, values: { name: data } }]. The default
// value's label is translated by Windows ("(Default)", "(Standard)"), so any
// name in brackets is the default, stored under "".
function parseRegOutput(output) {
  const out = [];
  let current = null;
  for (const line of String(output || "").split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) {
      current = { key: line.trim(), values: {} };
      out.push(current);
      continue;
    }
    const m = current && VALUE_LINE.exec(line);
    if (m) current.values[/^\(.*\)$/.test(m[1]) ? "" : m[1].toLowerCase()] = m[3];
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

// run(args): runs reg.exe and resolves with its output. spawn: child_process.spawn.
function createOtherBrowser({ run, spawn, exists, env, execPath, logger = console }) {
  async function query(key, recurse) {
    try {
      return parseRegOutput(await run(["query", key].concat(recurse ? ["/s"] : [])));
    } catch {
      return []; // the key isn't there
    }
  }

  async function list() {
    const entries = [];
    for (const key of CLIENTS_KEYS) entries.push(...await query(key, true));
    return browsersFromRegistry(entries, { env, execPath });
  }

  const edge = (browsers) => browsers.find((b) => /edge/i.test(b.name)) || null;

  // The saved browser, or Edge when it isn't there (any more).
  async function find(name) {
    const browsers = await list();
    return browsers.find((b) => b.name === name) || edge(browsers);
  }

  // The name of the current Windows default browser, or Edge's.
  async function currentDefault() {
    const browsers = await list();
    const choice = (await query(USER_CHOICE_KEY, false))[0];
    const progId = choice && choice.values.progid;
    const match = (progId && browsers.find((b) => b.progId === progId)) || edge(browsers);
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

  return { list, find, currentDefault, open };
}

module.exports = {
  CLIENTS_KEYS,
  USER_CHOICE_KEY,
  parseRegOutput,
  exeFromCommand,
  isUsableExe,
  browsersFromRegistry,
  createOtherBrowser,
};
