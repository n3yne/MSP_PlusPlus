"use strict";

// End-to-end smoke test: starts the real app with every plugin in this repo,
// opens Settings, checks each plugin loaded, then closes the app and fails if
// the log file (DATA\logs\msp-plus-plus.log) has any errors in it.
//
//   node scripts/smoke-test.js                        the app from source (electron .)
//   node scripts/smoke-test.js --exe dist/win-unpacked/MSP++.exe   a packed build
//
// Options:
//   --exe <path>        run a packed MSP++.exe instead of the source tree
//   --out <folder>      where to put screenshots and a copy of the log
//                       (default: smoke-test-output)
//   --timeout <seconds> give up after this long (default 120)
//   -- <args>           anything after -- is passed to the app (for example
//                       --no-sandbox when running as root on Linux)
//
// It runs against a new, empty data folder (--user-data-dir), so it never
// touches real settings. Plugins aren't bundled with the app any more, so for a
// packed build each plugins/<id> folder is copied into that data folder's
// installed-plugins, the same place a plugin installed from a file goes. Run
// from source, the app finds plugins/ next to it itself.
//
// The app is driven through Chromium's remote debugging port with Node's own
// WebSocket, so the test needs no extra packages.

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");

const ROOT = path.join(__dirname, "..");
const LOG_FILE = path.join("logs", "msp-plus-plus.log");

function parseArgs(argv) {
  const opts = { exe: null, out: "smoke-test-output", timeout: 120, appArgs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { opts.appArgs = argv.slice(i + 1); break; }
    if (a === "--exe") opts.exe = path.resolve(argv[++i]);
    else if (a === "--out") opts.out = argv[++i];
    else if (a === "--timeout") opts.timeout = Number(argv[++i]);
    else throw new Error("Unknown option: " + a);
  }
  if (!(opts.timeout > 0)) throw new Error("--timeout must be a number of seconds");
  return opts;
}


// What the note HTML cleaner (src/shared/safe-html.js, window.SafeHtml) must do
// with hostile input. It needs a real DOMParser, so it is checked here, in the
// real app window, rather than in the unit tests. Each case gives the input, a
// check on the cleaned HTML, and what a failure means.
const SAFE_HTML_CASES = [
  { name: "iframe and srcdoc", html: '<p>a</p><iframe srcdoc="<script>1</script>" src="https://x.test"></iframe>', bad: /iframe|srcdoc/i },
  { name: "script", html: '<p>a</p><script>alert(1)</script>', bad: /script|alert/i },
  { name: "svg with script", html: '<svg><script>alert(1)</script><a href="javascript:1">x</a></svg>', bad: /svg|script|javascript|alert/i },
  { name: "javascript: link", html: '<a href="javascript:alert(1)">x</a>', bad: /javascript/i },
  { name: "data: link", html: '<a href="data:text/html,<script>1</script>">x</a>', bad: /data:/i },
  { name: "file: image", html: '<img src="file:///C:/secret.png">', bad: /file:|<img/i },
  { name: "javascript: image", html: '<img src="javascript:alert(1)">', bad: /javascript|<img/i },
  { name: "style url() on an allowed property", html: '<p style="border-image:url(https://x.test/a.png) 30;color:red">a</p>', bad: /url\(/i },
  { name: "style url() on a blocked property", html: '<p style="background-image:url(https://x.test/a.png);color:red">a</p>', bad: /url\(|background-image/i },
  { name: "style expression and var", html: '<p style="width:expression(alert(1));color:var(--x)">a</p>', bad: /expression|var\(/i },
  // Not an inline on* handler: the app's CSP would log an error just for parsing one.
  { name: "attributes not on the list", html: '<p id="a" class="b" data-x="1" formaction="https://x.test">a</p>', bad: /\sid=|class=|data-x|formaction/i },
  { name: "noembed and xmp text", html: '<noembed><img src=x></noembed><xmp><iframe></xmp>', bad: /<iframe|<img/i },
  { name: "comment", html: "<p>a</p><!-- <iframe> -->", bad: /<!--|iframe/i },
  { name: "form controls", html: '<form action="https://x.test"><input name="a"><button>go</button></form>', bad: /<form|<input|<button/i },
  { name: "plain formatting kept", html: '<p><b>bold</b> <a href="https://x.test/">link</a> <img src="data:image/png;base64,AAAA" alt="p"></p>', good: [/<b>bold<\/b>/, /href="https:\/\/x\.test\/"/, /<img /] },
];

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function log(...args) {
  console.log("[smoke]", ...args);
}

// Every plugin folder in the repo, by manifest id.
function repoPlugins() {
  const dir = path.join(ROOT, "plugins");
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, e.name, "manifest.json"), "utf-8"));
      return { id: manifest.id, name: manifest.name || manifest.id, dir: path.join(dir, e.name) };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

// The new data folder: plugins (packed build only) and a settings file whose
// home page is blank, so no real site loads (a site's own script errors would
// end up in the log and make the test depend on someone else's website).
function prepareUserData(plugins, copyPlugins) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "msp-smoke-"));
  if (copyPlugins) {
    const installed = path.join(userData, "installed-plugins");
    for (const p of plugins) fs.cpSync(p.dir, path.join(installed, p.id), { recursive: true });
  }
  const dataDir = path.join(userData, "note-backups");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "settings.json"), JSON.stringify({
    defaultUrl: "about:blank",
    restoreTabs: false,
    autoUpdate: false,
  }, null, 2));
  return userData;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function launch(opts, userData, port) {
  const args = ["--user-data-dir=" + userData, "--remote-debugging-port=" + port, ...opts.appArgs];
  let command;
  if (opts.exe) {
    command = opts.exe;
  } else {
    command = require("electron");
    args.unshift(ROOT);
  }
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  log("Starting", command, args.join(" "));
  const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => process.stdout.write("[app] " + d));
  child.stderr.on("data", (d) => process.stdout.write("[app] " + d));
  child.exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  return child;
}

async function getJson(port, route) {
  const res = await fetch("http://127.0.0.1:" + port + route);
  return res.json();
}

// Polls fn until it returns something truthy or the deadline passes. Gives up
// at once if the app has quit.
let appExited = false;
async function waitFor(what, fn, deadline, interval = 250) {
  let lastErr = null;
  while (Date.now() < deadline) {
    if (appExited) throw new Error("The app quit while waiting for " + what + ".");
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      lastErr = err;
    }
    await delay(interval);
  }
  throw new Error("Timed out waiting for " + what + (lastErr ? " (" + lastErr.message + ")" : ""));
}

// A tiny Chrome DevTools Protocol client for one page.
async function connectPage(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("Couldn't connect to " + target.url)), { once: true });
  });
  let nextId = 1;
  const waiting = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && waiting.has(msg.id)) {
      const { resolve, reject } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });
  ws.addEventListener("close", () => {
    for (const { reject } of waiting.values()) reject(new Error("Page closed"));
    waiting.clear();
  });
  function send(method, params = {}) {
    const id = nextId++;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
  }
  async function evaluate(expression) {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error((d.exception && d.exception.description) || d.text);
    }
    return r.result.value;
  }
  async function screenshot(file) {
    const r = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
  }
  return { send, evaluate, screenshot, close: () => ws.close() };
}

function findTarget(targets, fileName) {
  return targets.find((t) => t.type === "page" && t.url.startsWith("file:") &&
    decodeURIComponent(new URL(t.url).pathname).endsWith("/" + fileName));
}

// Lines of the log that start a new entry at the given levels.
function entries(logText, levels) {
  const re = new RegExp("^\\S+ \\S+ [+-]\\d\\d:\\d\\d (" + levels.join("|") + ")\\s");
  const out = [];
  const lines = logText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!re.test(lines[i])) continue;
    // Keep the indented continuation lines (stacks) with their entry.
    let entry = lines[i];
    while (i + 1 < lines.length && lines[i + 1].startsWith("    ")) entry += "\n" + lines[++i];
    out.push(entry);
  }
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const deadline = Date.now() + opts.timeout * 1000;
  const plugins = repoPlugins();
  const expected = plugins.map((p) => p.id);
  const outDir = path.resolve(opts.out);
  fs.mkdirSync(outDir, { recursive: true });
  const problems = [];

  const userData = prepareUserData(plugins, !!opts.exe);
  log("Data folder:", userData);
  log("Plugins:", expected.join(", "));
  const port = await freePort();
  const child = launch(opts, userData, port);
  child.exited.then(() => { appExited = true; });

  const pages = [];
  try {
    // 1. The main window opens and its plugins' scripts run.
    const mainTarget = await waitFor("the main window", async () =>
      findTarget(await getJson(port, "/json/list"), "index.html"), deadline);
    const main = await connectPage(mainTarget);
    pages.push(main);
    await waitFor("the main window to finish loading", () =>
      main.evaluate("document.readyState === 'complete' && !!window.backupAPI"), deadline);

    // 2. Every repo plugin is loaded, turned on and without a load error.
    const info = await main.evaluate("window.backupAPI.getPluginInfo()");
    log("Loaded:", info.map((p) => p.id + " " + p.version + " (" + p.source + ")").join(", "));
    for (const id of expected) {
      const p = info.find((x) => x.id === id);
      if (!p) problems.push("Plugin \"" + id + "\" didn't load at all.");
      else if (!p.enabled) problems.push("Plugin \"" + id + "\" is turned off.");
      else if (p.loadError) problems.push("Plugin \"" + id + "\" failed to load: " + p.loadError);
    }

    // The first-run picker only opens when no site plugin is installed.
    const setup = await main.evaluate("window.backupAPI.getPluginSetup()");
    if (setup && setup.active) problems.push("The first-run plugin picker opened even though plugins are installed.");

    // The note HTML cleaner holds against hostile input (audit S1).
    const safeHtml = await main.evaluate(`((cases) => cases.map((c) => {
      const out = window.SafeHtml.sanitize(c.html);
      let ok = !c.bad || !new RegExp(c.bad.source, c.bad.flags).test(out);
      for (const g of c.good) if (!new RegExp(g.source, g.flags).test(out)) ok = false;
      return { name: c.name, ok, out };
    }))(` + JSON.stringify(SAFE_HTML_CASES.map((c) => ({
      name: c.name,
      html: c.html,
      bad: c.bad && { source: c.bad.source, flags: c.bad.flags },
      good: (c.good || []).map((g) => ({ source: g.source, flags: g.flags })),
    }))) + ")");
    for (const r of safeHtml) {
      if (!r.ok) problems.push("SafeHtml.sanitize case \"" + r.name + "\" failed; it returned: " + r.out);
    }
    log("SafeHtml: " + safeHtml.filter((r) => r.ok).length + "/" + safeHtml.length + " cases passed");

    // Give plugin renderers a moment to build their side panel tabs.
    await delay(3000);
    await main.screenshot(path.join(outDir, "main-window.png"));

    // 3. Settings opens and shows every plugin without an "Error" badge.
    await main.evaluate("window.backupAPI.openSettingsWindow()");
    const settingsTarget = await waitFor("the Settings window", async () =>
      findTarget(await getJson(port, "/json/list"), "settings.html"), deadline);
    const settings = await connectPage(settingsTarget);
    pages.push(settings);
    const shown = await waitFor("Settings to list the plugins", async () => {
      const r = await settings.evaluate(`(() => {
        const ids = Array.from(document.querySelectorAll(".plugin-panel-header[data-plugin-id]"))
          .map((el) => el.dataset.pluginId);
        return ids.length ? {
          ids,
          errors: Array.from(document.querySelectorAll(".plugin-badge-error"))
            .map((el) => (el.closest("[data-plugin-id]") || {}).dataset?.pluginId + ": " + el.title),
        } : null;
      })()`);
      return r;
    }, deadline);
    for (const id of expected) {
      if (!shown.ids.includes(id)) problems.push("Settings has no section for plugin \"" + id + "\".");
    }
    for (const e of shown.errors) problems.push("Settings shows a load error: " + e);
    log("Settings lists:", shown.ids.join(", "));
    await settings.screenshot(path.join(outDir, "settings.png"));

    // Let anything started at launch (plugin timers, the side panel) report
    // its errors before closing.
    await delay(3000);

    // 4. Close the app the way a person would: Settings first (it isn't a
    // child of the main window, so it would keep the app running), then the
    // main window.
    await settings.evaluate("window.close(), true").catch(() => {});
    await delay(500);
    await main.evaluate("window.close(), true").catch(() => {});
  } catch (err) {
    problems.push(err.message);
  } finally {
    for (const p of pages) p.close();
  }

  const graceful = await Promise.race([child.exited, delay(15000).then(() => null)]);
  if (!graceful) {
    problems.push("The app didn't quit within 15 seconds of closing its window.");
    child.kill();
    await child.exited;
  } else if (graceful.code !== 0) {
    problems.push("The app quit with exit code " + graceful.code + (graceful.signal ? " (" + graceful.signal + ")" : "") + ".");
  }

  // 5. The log file: it must exist, show the start-up line and have no errors.
  const logPath = path.join(userData, LOG_FILE);
  let logText = "";
  try {
    logText = fs.readFileSync(logPath, "utf-8");
    fs.copyFileSync(logPath, path.join(outDir, "msp-plus-plus.log"));
  } catch {
    problems.push("No log file at " + logPath + ".");
  }
  if (logText && !/\[App\] MSP\+\+ \S+ started/.test(logText)) problems.push("The log has no \"MSP++ … started\" line.");
  const errors = entries(logText, ["ERROR"]);
  const warnings = entries(logText, ["WARN"]);
  if (warnings.length) log(warnings.length + " warning(s) in the log (not a failure):\n" + warnings.join("\n"));
  for (const e of errors) problems.push("Error in the log: " + e);

  try {
    fs.rmSync(userData, { recursive: true, force: true });
  } catch { /* Windows may still hold a file for a moment; it's a temp folder */ }

  if (problems.length) {
    console.error("\n[smoke] FAILED:\n- " + problems.join("\n- "));
    process.exit(1);
  }
  log("Passed: " + expected.length + " plugins loaded, Settings opened, no errors in the log.");
}

if (require.main === module) {
  main().catch((err) => {
    console.error("[smoke] " + (err && err.stack || err));
    process.exit(1);
  });
}

module.exports = { parseArgs, entries, findTarget };
