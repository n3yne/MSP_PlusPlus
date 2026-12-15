"use strict";

// Copy Diagnostics (Settings → Backup & Help → Troubleshooting, Help menu): one block
// of text with what's needed to look into a problem: app and install type,
// Windows version and build, Electron, every plugin with its version, stage and
// state, a few settings that change behaviour, and the end of the log file.
//
// The text is built here from plain values so it can be tested; main.js
// gathers them. Nothing here includes settings values beyond the few named
// below, API keys or page contents, and the whole text goes through the
// logger's redact() before it reaches the clipboard.

const LOG_TAIL_LINES = 200;
const WINDOWS_KEY = "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";

// `reg query` output → { ProductName, DisplayVersion, CurrentBuild, UBR, EditionID }.
function parseRegQuery(text) {
  const out = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(/^\s+(\S+)\s+REG_(?:SZ|DWORD|EXPAND_SZ)\s+(.*?)\s*$/);
    if (!m) continue;
    let value = m[2];
    if (/^0x[0-9a-f]+$/i.test(value)) value = String(parseInt(value, 16));
    out[m[1]] = value;
  }
  return out;
}

// "Windows 11 Pro 24H2 (build 26100.2454)". Windows 11 still reports itself
// as "Windows 10" in ProductName; build 22000 and later is Windows 11.
function describeWindows(reg, osRelease) {
  const r = reg || {};
  const build = r.CurrentBuild || (String(osRelease || "").split(".")[2] || "");
  let name = r.ProductName || "Windows";
  if (Number(build) >= 22000) name = name.replace(/^Windows 10\b/, "Windows 11");
  const parts = [name];
  if (r.DisplayVersion) parts.push(r.DisplayVersion);
  let text = parts.join(" ");
  if (build) text += " (build " + build + (r.UBR ? "." + r.UBR : "") + ")";
  return text;
}

const INSTALL_TYPES = {
  auto: "installed",
  store: "Microsoft Store",
};
const INSTALL_REASONS = {
  dev: "development (not packaged)",
  portable: "portable",
  mac: "macOS",
  platform: "unsupported platform",
  "no-config": "installed (no update config)",
};

function describeInstall(updateStatus) {
  if (!updateStatus) return "unknown";
  return INSTALL_TYPES[updateStatus.mode] || INSTALL_REASONS[updateStatus.reason] || updateStatus.mode || "unknown";
}

function onOff(v) { return v ? "on" : "off"; }

function pluginLine(p) {
  const bits = [p.version || "?"];
  if (p.deprecated) bits.push("deprecated");
  else if (p.stage) bits.push(p.stage);
  bits.push(p.enabled === false ? "off" : "on");
  if (p.enabled !== false && p.loaded === false) bits.push("not loaded");
  if (p.source) bits.push(p.source);
  let line = "- " + (p.name || p.id) + " (" + p.id + "): " + bits.join(", ");
  if (p.loadError) line += "\n    load error: " + String(p.loadError).replace(/\s+/g, " ");
  return line;
}

// info: {
//   now, appVersion, updateStatus, platform, arch, osText, electron, chrome, node,
//   locale, uptimeSeconds, memoryTotalBytes, plugins: [getPluginInfo() rows],
//   settings: { autoUpdate, pluginUpdateStage, windowsDeviceSignOn, sitesInUse,
//               closeToTray, startWithWindows, startHiddenInTray },
//   windowsSso: { supported, available } | null, logFile, logLines: [..]
// }
function buildDiagnosticsText(info) {
  const i = info || {};
  const lines = [];
  lines.push("MSP++ diagnostics, " + (i.now instanceof Date ? i.now.toISOString() : String(i.now || "")));
  lines.push("");
  lines.push("App: " + (i.appVersion || "?") + " (" + describeInstall(i.updateStatus) + ")");
  lines.push("OS: " + (i.osText || i.platform || "?") + (i.arch ? ", " + i.arch : ""));
  lines.push("Electron " + (i.electron || "?") + ", Chrome " + (i.chrome || "?") + ", Node " + (i.node || "?"));
  if (i.locale) lines.push("Language: " + i.locale);
  if (typeof i.uptimeSeconds === "number") lines.push("Running for: " + Math.round(i.uptimeSeconds / 60) + " min");
  if (typeof i.memoryTotalBytes === "number") lines.push("Memory: " + Math.round(i.memoryTotalBytes / 1073741824) + " GB");

  const s = i.settings || {};
  lines.push("");
  lines.push("Settings:");
  lines.push("- Download updates automatically: " + onOff(s.autoUpdate));
  if (s.pluginUpdateStage) lines.push("- Plugin updates: " + s.pluginUpdateStage);
  if (i.windowsSso) {
    let sso = onOff(s.windowsDeviceSignOn);
    if (!i.windowsSso.supported) sso += " (not supported in this build)";
    else sso += i.windowsSso.available ? " (PC is registered)" : " (PC not registered with Entra ID)";
    lines.push("- Windows device sign-on: " + sso);
  }
  if (typeof s.closeToTray === "boolean") {
    lines.push("- Keep running in the tray: " + onOff(s.closeToTray) + ", start with Windows: " + onOff(s.startWithWindows) +
      (s.startWithWindows && s.closeToTray ? ", start hidden: " + onOff(s.startHiddenInTray) : ""));
  }
  if (Array.isArray(s.sitesInUse) && s.sitesInUse.length) lines.push("- Sites: " + s.sitesInUse.join(", "));

  const plugins = Array.isArray(i.plugins) ? i.plugins : [];
  lines.push("");
  lines.push("Plugins (" + plugins.length + "):");
  if (!plugins.length) lines.push("- none");
  for (const p of plugins.slice().sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)))) {
    lines.push(pluginLine(p));
  }

  const logLines = Array.isArray(i.logLines) ? i.logLines : [];
  lines.push("");
  lines.push("Log (last " + logLines.length + " lines" + (i.logFile ? " of " + i.logFile : "") + "):");
  if (!logLines.length) lines.push("(empty)");
  for (const l of logLines) lines.push(l);
  return lines.join("\n") + "\n";
}

// Console errors from site pages in tabs: a page that repeats the same error
// in a loop could otherwise fill the log. Allows `perMinute` messages per
// source in any minute and the same message from a source once every
// `repeatMs`; what's dropped is counted and reported with the next one let
// through.
function createPageErrorFilter({ perMinute = 20, repeatMs = 60 * 1000, now = () => Date.now(), maxSources = 200 } = {}) {
  const sources = new Map();
  return function allow(source, message) {
    const t = now();
    let s = sources.get(source);
    if (!s) {
      if (sources.size >= maxSources) sources.delete(sources.keys().next().value);
      s = { windowStart: t, count: 0, seen: new Map(), dropped: 0 };
      sources.set(source, s);
    }
    if (t - s.windowStart >= 60 * 1000) { s.windowStart = t; s.count = 0; }
    const key = String(message).slice(0, 300);
    const last = s.seen.get(key);
    if ((last !== undefined && t - last < repeatMs) || s.count >= perMinute) {
      s.dropped++;
      return { log: false };
    }
    s.seen.set(key, t);
    if (s.seen.size > 500) s.seen.delete(s.seen.keys().next().value);
    s.count++;
    const dropped = s.dropped;
    s.dropped = 0;
    return { log: true, dropped };
  };
}

module.exports = {
  LOG_TAIL_LINES,
  WINDOWS_KEY,
  parseRegQuery,
  describeWindows,
  describeInstall,
  buildDiagnosticsText,
  createPageErrorFilter,
};
