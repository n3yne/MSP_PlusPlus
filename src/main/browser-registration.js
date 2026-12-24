"use strict";

// Registers the installed (not Store) build as a browser Windows can offer as
// the default: keys under HKCU only, written when Links from Other Apps is
// turned on. The Store build declares the same in its package
// (build/appx-extensions.xml). build/installer.nsh removes these on uninstall.

const { LINK_ARG } = require("./link-router");

const APP_NAME = "MSP++";
const PROG_ID = "MSPPlusPlusURL";
const REGISTERED_KEY = "HKCU\\Software\\RegisteredApplications";
const APP_KEY = "HKCU\\Software\\MSPPlusPlus";
const CAPABILITIES_KEY = APP_KEY + "\\Capabilities";
const CLASS_KEY = "HKCU\\Software\\Classes\\" + PROG_ID;
const CLIENT_KEY = "HKCU\\Software\\Clients\\StartMenuInternet\\" + APP_NAME;

// Tells Windows the file and link associations changed.
const NOTIFY_SCRIPT =
  "Add-Type -Namespace Msp -Name Shell -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int e, int f, System.IntPtr a, System.IntPtr b);'; " +
  "[Msp.Shell]::SHChangeNotify(0x08000000, 0, [System.IntPtr]::Zero, [System.IntPtr]::Zero)";

const openCommand = (exe) => '"' + exe + '" ' + LINK_ARG + ' "%1"';

function addArgs(key, name, data) {
  return ["add", key].concat(name === null ? ["/ve"] : ["/v", name], ["/t", "REG_SZ", "/d", data, "/f"]);
}

// The reg.exe calls that register exe.
function registerCommands(exe) {
  const icon = '"' + exe + '",0';
  return [
    addArgs(CAPABILITIES_KEY, "ApplicationName", APP_NAME),
    addArgs(CAPABILITIES_KEY, "ApplicationDescription", "Opens your ticketing sites in MSP++"),
    addArgs(CAPABILITIES_KEY, "ApplicationIcon", icon),
    addArgs(CAPABILITIES_KEY + "\\UrlAssociations", "http", PROG_ID),
    addArgs(CAPABILITIES_KEY + "\\UrlAssociations", "https", PROG_ID),
    addArgs(CAPABILITIES_KEY + "\\StartMenu", "StartMenuInternet", APP_NAME),
    addArgs(CLASS_KEY, null, APP_NAME + " link"),
    addArgs(CLASS_KEY, "URL Protocol", ""),
    addArgs(CLASS_KEY + "\\DefaultIcon", null, icon),
    addArgs(CLASS_KEY + "\\shell\\open\\command", null, openCommand(exe)),
    addArgs(CLIENT_KEY, null, APP_NAME),
    addArgs(CLIENT_KEY + "\\DefaultIcon", null, icon),
    addArgs(CLIENT_KEY + "\\shell\\open\\command", null, '"' + exe + '"'),
    // Last, so Windows never sees a half-written registration.
    addArgs(REGISTERED_KEY, APP_NAME, "Software\\MSPPlusPlus\\Capabilities"),
  ];
}

function unregisterCommands() {
  return [
    ["delete", REGISTERED_KEY, "/v", APP_NAME, "/f"],
    ["delete", APP_KEY, "/f"],
    ["delete", CLASS_KEY, "/f"],
    ["delete", CLIENT_KEY, "/f"],
  ];
}

// run(args) runs reg.exe; read(key) is other-browser.js's; notify() runs a script.
function createRegistration({ run, read, notify, execPath, logger = console }) {
  // The key's own values, or null when the key isn't there.
  const valuesOf = async (key) => {
    try {
      const entry = (await read(key)).find((e) => e.key.toLowerCase().endsWith(key.slice(key.indexOf("\\")).toLowerCase()));
      return entry ? entry.values : null;
    } catch {
      return null;
    }
  };

  // Whether the keys are there and point at this program.
  async function isCurrent() {
    const command = await valuesOf(CLASS_KEY + "\\shell\\open\\command");
    if (!command || command[""] !== openCommand(execPath)) return false;
    const registered = await valuesOf(REGISTERED_KEY);
    return Boolean(registered && registered[APP_NAME.toLowerCase()]);
  }

  async function announce() {
    try {
      await notify(NOTIFY_SCRIPT);
    } catch (err) {
      logger.warn("[Links] Couldn't tell Windows about the change: " + err.message);
    }
  }

  async function register() {
    for (const args of registerCommands(execPath)) await run(args);
    await announce();
  }

  async function unregister() {
    if (!(await valuesOf(APP_KEY)) && !(await valuesOf(CLASS_KEY))) return;
    for (const args of unregisterCommands()) {
      try { await run(args); } catch { /* already gone */ }
    }
    await announce();
  }

  return { isCurrent, register, unregister };
}

module.exports = {
  APP_NAME,
  PROG_ID,
  NOTIFY_SCRIPT,
  openCommand,
  registerCommands,
  unregisterCommands,
  createRegistration,
};
