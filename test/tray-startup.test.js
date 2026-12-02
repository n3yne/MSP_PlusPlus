"use strict";

const fs = require("fs");
const path = require("path");
const T = require("../src/main/tray-startup");
const { DEFAULT_SETTINGS, validateSettings } = require("../src/main/utils");

const ALL_ON = { closeToTray: true, startWithWindows: true, startHiddenInTray: true };

describe("startupMode", () => {
  test("installer/portable use the login item, Store its startup task", () => {
    expect(T.startupMode({ platform: "win32", windowsStore: false, isPackaged: true })).toBe("login-item");
    expect(T.startupMode({ platform: "win32", windowsStore: true, isPackaged: true })).toBe("store");
  });
  test("not on other platforms or when running from source", () => {
    expect(T.startupMode({ platform: "linux", windowsStore: false, isPackaged: true })).toBe("unsupported");
    expect(T.startupMode({ platform: "darwin", windowsStore: false, isPackaged: true })).toBe("unsupported");
    expect(T.startupMode({ platform: "win32", windowsStore: false, isPackaged: false })).toBe("unsupported");
  });
});

describe("loginItemOptions", () => {
  const exe = "C:\\Users\\me\\AppData\\Local\\Programs\\MSP++\\MSP++.exe";

  test("off by default", () => {
    const o = T.loginItemOptions(DEFAULT_SETTINGS, {}, exe);
    expect(o).toEqual({ name: "MSP++", openAtLogin: false, path: exe, args: [] });
  });

  test("adds the hidden-start argument only when all three settings are on", () => {
    expect(T.loginItemOptions(ALL_ON, {}, exe).args).toEqual([T.START_HIDDEN_ARG]);
    expect(T.loginItemOptions({ startWithWindows: true, startHiddenInTray: true }, {}, exe).args).toEqual([]);
    expect(T.loginItemOptions({ closeToTray: true, startWithWindows: true }, {}, exe).args).toEqual([]);
    expect(T.loginItemOptions({ closeToTray: true, startWithWindows: true }, {}, exe).openAtLogin).toBe(true);
  });

  test("a portable build registers the .exe the user ran, not its temp copy", () => {
    const o = T.loginItemOptions(ALL_ON, { PORTABLE_EXECUTABLE_FILE: "D:\\Tools\\MSP-PlusPlus.exe" }, "C:\\Temp\\x\\MSP++.exe");
    expect(o.path).toBe("D:\\Tools\\MSP-PlusPlus.exe");
  });
});

describe("shouldStartHidden", () => {
  test("login item: only with the argument Windows passes", () => {
    expect(T.shouldStartHidden({ argv: ["MSP++.exe", T.START_HIDDEN_ARG], settings: ALL_ON, mode: "login-item" })).toBe(true);
    expect(T.shouldStartHidden({ argv: ["MSP++.exe"], settings: ALL_ON, mode: "login-item" })).toBe(false);
  });

  test("never when a setting is off, even with the argument", () => {
    for (const key of Object.keys(ALL_ON)) {
      const settings = Object.assign({}, ALL_ON, { [key]: false });
      expect(T.shouldStartHidden({ argv: [T.START_HIDDEN_ARG], settings, mode: "login-item" })).toBe(false);
    }
  });

  test("Store: only shortly after Windows signed in", () => {
    const base = { argv: [], settings: ALL_ON, mode: "store" };
    expect(T.shouldStartHidden(Object.assign({ storeSignInAgeMs: 20000 }, base))).toBe(true);
    expect(T.shouldStartHidden(Object.assign({ storeSignInAgeMs: T.STORE_SIGN_IN_WINDOW_MS + 1 }, base))).toBe(false);
    expect(T.shouldStartHidden(Object.assign({ storeSignInAgeMs: null }, base))).toBe(false);
    expect(T.shouldStartHidden(Object.assign({ storeSignInAgeMs: -5 }, base))).toBe(false);
  });

  test("unsupported installs always show the window", () => {
    expect(T.shouldStartHidden({ argv: [T.START_HIDDEN_ARG], settings: ALL_ON, mode: "unsupported", storeSignInAgeMs: 1 })).toBe(false);
  });
});

describe("Store startup task", () => {
  test("scripts name the task in the package manifest", () => {
    const xml = fs.readFileSync(path.join(__dirname, "..", "build", "appx-startup-task.xml"), "utf-8");
    expect(xml).toContain('TaskId="' + T.STORE_STARTUP_TASK_ID + '"');
    // Off until the user ticks Start with Windows.
    expect(xml).toContain('Enabled="false"');
    for (const action of ["get", "enable", "disable"]) {
      expect(T.storeStartupScript(action)).toContain("GetAsync('" + T.STORE_STARTUP_TASK_ID + "')");
    }
    expect(T.storeStartupScript("enable")).toContain("RequestEnableAsync");
    expect(T.storeStartupScript("disable")).toContain(".Disable()");
    expect(T.storeStartupScript("get")).not.toMatch(/RequestEnableAsync|Disable\(\)/);
    expect(() => T.storeStartupScript("rm")).toThrow();
  });

  test("the Store build includes the startup task", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf-8"));
    expect(pkg.build.appx.customExtensionsPath).toBe("build/appx-startup-task.xml");
    expect(pkg.build.appx.addAutoLaunchExtension).toBe(false);
    // The task starts the packaged exe electron-builder names after productName.
    const xml = fs.readFileSync(path.join(__dirname, "..", "build", "appx-startup-task.xml"), "utf-8");
    expect(xml).toContain('Executable="app\\' + pkg.build.productName + '.exe"');
  });

  test("parseStoreState reads the last line PowerShell printed", () => {
    expect(T.parseStoreState("Enabled\r\n")).toBe("Enabled");
    expect(T.parseStoreState("warning\nDisabledByUser")).toBe("DisabledByUser");
    expect(T.parseStoreState("")).toBeNull();
    expect(T.parseStoreState("nonsense")).toBeNull();
  });
});

describe("describeStartup", () => {
  test("unsupported", () => {
    expect(T.describeStartup({ mode: "unsupported" })).toMatchObject({ supported: false, enabled: false });
  });

  test("login item registered, or turned off in Task Manager", () => {
    expect(T.describeStartup({ mode: "login-item", setting: true, loginItem: { openAtLogin: true, executableWillLaunchAtLogin: true } }))
      .toMatchObject({ supported: true, enabled: true, blocked: false, message: "" });
    const off = T.describeStartup({ mode: "login-item", setting: true, loginItem: { openAtLogin: true, executableWillLaunchAtLogin: false } });
    expect(off).toMatchObject({ enabled: false, blocked: true });
    expect(off.message).toMatch(/Startup apps/);
    expect(T.describeStartup({ mode: "login-item", setting: false, loginItem: { openAtLogin: false } }))
      .toMatchObject({ enabled: false, blocked: false });
  });

  test("Store states", () => {
    expect(T.describeStartup({ mode: "store", storeState: "Enabled" })).toMatchObject({ enabled: true, blocked: false });
    expect(T.describeStartup({ mode: "store", storeState: "Disabled" })).toMatchObject({ enabled: false, blocked: false });
    expect(T.describeStartup({ mode: "store", storeState: "DisabledByUser" })).toMatchObject({ enabled: false, blocked: true });
    expect(T.describeStartup({ mode: "store", storeState: "EnabledByPolicy" })).toMatchObject({ enabled: true, blocked: true });
    expect(T.describeStartup({ mode: "store", storeState: null })).toMatchObject({ enabled: false, blocked: false });
  });
});

describe("settings", () => {
  test("all three default off and must be booleans", () => {
    for (const key of Object.keys(ALL_ON)) {
      expect(DEFAULT_SETTINGS[key]).toBe(false);
      expect(validateSettings(Object.assign({}, DEFAULT_SETTINGS, { [key]: true }))).toBe(true);
      expect(validateSettings(Object.assign({}, DEFAULT_SETTINGS, { [key]: "yes" }))).toBe(false);
    }
  });
});

describe("diagnostics", () => {
  test("lists the tray and startup settings", () => {
    const Diagnostics = require("../src/main/diagnostics");
    const text = Diagnostics.buildDiagnosticsText({ settings: { closeToTray: true, startWithWindows: true, startHiddenInTray: false } });
    expect(text).toContain("- Keep running in the tray: on, start with Windows: on, start hidden: off");
    expect(Diagnostics.buildDiagnosticsText({ settings: {} })).not.toContain("Keep running in the tray");
  });
});
