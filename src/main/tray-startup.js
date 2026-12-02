"use strict";

// Settings > General > Tray and Startup (app 0.8.13+, all off by default):
//   closeToTray       closing the main window hides it to a tray icon instead of
//                     quitting, so plugins (Follow-up Reminders, Ticket
//                     Notifications) keep running.
//   startWithWindows  start MSP++ when you sign in to Windows.
//   startHiddenInTray that automatic start goes straight to the tray (needs both
//                     settings above).
//
// How "start with Windows" is done depends on the install:
//   "login-item"  installer and portable builds: Electron's setLoginItemSettings,
//                 the HKCU Run key that Task Manager's Startup apps lists. The
//                 automatic start passes START_HIDDEN_ARG when it should hide.
//   "store"       Microsoft Store (MSIX) build: packaged apps can't use the Run
//                 key, so the package declares a startup task
//                 (build/appx-startup-task.xml, off until enabled) and MSP++
//                 turns it on and off through Windows.ApplicationModel.StartupTask
//                 in PowerShell. Windows passes no arguments to a startup task,
//                 so a Store start counts as automatic when Explorer (the
//                 signed-in desktop) started less than STORE_SIGN_IN_WINDOW_MS
//                 before MSP++.
//   "unsupported" anything else (Linux, macOS, running from source).
//
// The pure helpers here are unit tested; main.js does the Electron calls.

const START_HIDDEN_ARG = "--msp-start-hidden";
const STORE_STARTUP_TASK_ID = "MSPPlusPlusStartup";
const STORE_SIGN_IN_WINDOW_MS = 2 * 60 * 1000;
// The Run key value name (what Electron writes; Task Manager shows the .exe's own name).
const LOGIN_ITEM_NAME = "MSP++";
const STARTUP_SETTINGS_URL = "ms-settings:startupapps";

function startupMode({ platform, windowsStore, isPackaged }) {
  if (platform !== "win32" || !isPackaged) return "unsupported";
  return windowsStore ? "store" : "login-item";
}

// The program Windows should start. A portable build runs from a temporary
// folder that changes each time, so use the .exe the user started instead.
function loginItemPath(env, execPath) {
  const portable = env && env.PORTABLE_EXECUTABLE_FILE;
  return typeof portable === "string" && portable ? portable : execPath;
}

function wantsHiddenStart(settings) {
  return Boolean(settings && settings.closeToTray === true &&
    settings.startWithWindows === true && settings.startHiddenInTray === true);
}

// Options for app.setLoginItemSettings. Always passes the same path, so turning
// it off removes the same entry turning it on added.
function loginItemOptions(settings, env, execPath) {
  return {
    name: LOGIN_ITEM_NAME,
    openAtLogin: Boolean(settings && settings.startWithWindows === true),
    path: loginItemPath(env, execPath),
    args: wantsHiddenStart(settings) ? [START_HIDDEN_ARG] : [],
  };
}

// Whether this start should go straight to the tray.
//   storeSignInAgeMs: for the Store build, how long before MSP++ started the
//   signed-in desktop did (null when unknown).
function shouldStartHidden({ argv, settings, mode, storeSignInAgeMs }) {
  if (!wantsHiddenStart(settings)) return false;
  if (mode === "login-item") return Array.isArray(argv) && argv.includes(START_HIDDEN_ARG);
  if (mode === "store") {
    return typeof storeSignInAgeMs === "number" && storeSignInAgeMs >= 0 &&
      storeSignInAgeMs < STORE_SIGN_IN_WINDOW_MS;
  }
  return false;
}

// PowerShell for the Store build's startup task. action: "get" | "enable" |
// "disable". Prints the task's state: Disabled, DisabledByUser, Enabled,
// DisabledByPolicy or EnabledByPolicy. Runs as a child of the packaged app, so it
// has the package's identity that StartupTask needs.
function storeStartupScript(action) {
  if (!["get", "enable", "disable"].includes(action)) throw new Error("Unknown startup task action: " + action);
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
    "$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
    "function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); [void]$t.Wait(15000); $t.Result }",
    "$null = [Windows.ApplicationModel.StartupTask, Windows.ApplicationModel, ContentType = WindowsRuntime]",
    "$task = Await ([Windows.ApplicationModel.StartupTask]::GetAsync('" + STORE_STARTUP_TASK_ID + "')) ([Windows.ApplicationModel.StartupTask])",
  ];
  if (action === "enable") {
    lines.push("$null = Await ($task.RequestEnableAsync()) ([Windows.ApplicationModel.StartupTaskState])");
  } else if (action === "disable") {
    lines.push("if ($task.State -eq 'Enabled') { $task.Disable() }");
  }
  lines.push("Write-Output ([string]$task.State)");
  return lines.join("; ");
}

// When Explorer (the signed-in desktop) started, as ms since 1970, or nothing.
const EXPLORER_START_SCRIPT =
  "$p = Get-Process -Name explorer -ErrorAction SilentlyContinue | Sort-Object StartTime | Select-Object -First 1; " +
  "if ($p) { Write-Output ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds() }";

const STORE_STATES = ["Disabled", "DisabledByUser", "Enabled", "DisabledByPolicy", "EnabledByPolicy"];

function parseStoreState(output) {
  const text = String(output || "").trim().split(/\r?\n/).pop().trim();
  return STORE_STATES.includes(text) ? text : null;
}

// What Settings shows under Start with Windows.
//   mode: startupMode(); setting: settings.startWithWindows
//   loginItem: app.getLoginItemSettings() result ("login-item" mode)
//   storeState: parseStoreState() result ("store" mode), null when unknown
// Returns { supported, enabled, blocked, message }. blocked: Windows has it
// turned off in Startup apps, so only the user can turn it back on there.
function describeStartup({ mode, setting, loginItem, storeState }) {
  if (mode === "unsupported") {
    return { supported: false, enabled: false, blocked: false, message: "Only available in the Windows app (installed, portable or Microsoft Store)." };
  }
  if (mode === "store") {
    if (storeState === "DisabledByUser") {
      return { supported: true, enabled: false, blocked: true, message: "Turned off in Windows' Startup apps. Turn MSP++ on there to start it with Windows." };
    }
    if (storeState === "DisabledByPolicy" || storeState === "EnabledByPolicy") {
      return { supported: true, enabled: storeState === "EnabledByPolicy", blocked: true, message: "Your organisation controls whether MSP++ starts with Windows." };
    }
    return { supported: true, enabled: storeState === "Enabled", blocked: false, message: "" };
  }
  const registered = Boolean(loginItem && loginItem.openAtLogin);
  // Turned off in Task Manager's Startup apps: the entry is there but Windows skips it.
  if (setting === true && registered && loginItem.executableWillLaunchAtLogin === false) {
    return { supported: true, enabled: false, blocked: true, message: "Turned off in Windows' Startup apps. Turn MSP++ on there to start it with Windows." };
  }
  return { supported: true, enabled: registered, blocked: false, message: "" };
}

module.exports = {
  START_HIDDEN_ARG,
  STORE_STARTUP_TASK_ID,
  STORE_SIGN_IN_WINDOW_MS,
  STARTUP_SETTINGS_URL,
  LOGIN_ITEM_NAME,
  EXPLORER_START_SCRIPT,
  startupMode,
  loginItemPath,
  loginItemOptions,
  wantsHiddenStart,
  shouldStartHidden,
  storeStartupScript,
  parseStoreState,
  describeStartup,
};
