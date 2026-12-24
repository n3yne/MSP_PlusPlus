"use strict";

const { EventEmitter } = require("events");
const {
  createUpdater, detectUpdateMode, isNewerVersion, STORE_PAGE_URL, FIRST_CHECK_DELAY_MS, CHECK_INTERVAL_MS, STORE_CACHE_MS,
} = require("../src/main/updater");

describe("isNewerVersion", () => {
  test("compares each part numerically", () => {
    expect(isNewerVersion("0.7.0", "0.7.1")).toBe(true);
    expect(isNewerVersion("0.7.0", "0.10.0")).toBe(true);
    expect(isNewerVersion("0.7.0", "v1.0.0")).toBe(true);
    expect(isNewerVersion("0.7.1", "0.7.0")).toBe(false);
    expect(isNewerVersion("0.7.0", "0.7.0")).toBe(false);
  });

  test("treats missing parts as zero and ignores pre-release suffixes", () => {
    expect(isNewerVersion("0.7", "0.7.0")).toBe(false);
    expect(isNewerVersion("0.7.0", "0.7.1-beta")).toBe(true);
  });

  test("a version that doesn't parse is never newer", () => {
    expect(isNewerVersion("0.7.0", "")).toBe(false);
    expect(isNewerVersion("0.7.0", "latest")).toBe(false);
    expect(isNewerVersion("0.7.0", undefined)).toBe(false);
  });
});

describe("detectUpdateMode", () => {
  const base = {
    isPackaged: true,
    platform: "win32",
    env: {},
    resourcesPath: "C:\\App\\resources",
    exists: () => true,
  };

  test("installed Windows build updates itself", () => {
    expect(detectUpdateMode(base)).toEqual({ mode: "auto", reason: "" });
  });

  test("Microsoft Store build leaves updates to the Store", () => {
    expect(detectUpdateMode({ ...base, windowsStore: true })).toEqual({ mode: "store", reason: "store" });
    // Running from source is still "dev", even inside a package.
    expect(detectUpdateMode({ ...base, windowsStore: true, isPackaged: false }).reason).toBe("dev");
  });

  test("portable, Mac, source and builds without app-update.yml only notify", () => {
    expect(detectUpdateMode({ ...base, env: { PORTABLE_EXECUTABLE_DIR: "D:\\" } }).reason).toBe("portable");
    expect(detectUpdateMode({ ...base, platform: "darwin" }).reason).toBe("mac");
    expect(detectUpdateMode({ ...base, platform: "linux" }).reason).toBe("platform");
    expect(detectUpdateMode({ ...base, isPackaged: false }).reason).toBe("dev");
    expect(detectUpdateMode({ ...base, exists: () => false }).reason).toBe("no-config");
    for (const o of [{ platform: "darwin" }, { isPackaged: false }, { exists: () => false }]) {
      expect(detectUpdateMode({ ...base, ...o }).mode).toBe("notify");
    }
  });
});

function fakeAutoUpdater() {
  const au = new EventEmitter();
  au.autoDownload = true;
  au.checkForUpdates = jest.fn(async () => {
    au.emit("checking-for-update");
    au.emit("update-available", { version: "0.8.0" });
    if (au.autoDownload) au.emit("update-downloaded", { version: "0.8.0" });
  });
  au.downloadUpdate = jest.fn(async () => { au.emit("update-downloaded", { version: "0.8.0" }); });
  au.quitAndInstall = jest.fn();
  return au;
}

function autoUpdaterOpts(au, settings = {}) {
  const sent = [];
  return {
    sent,
    opts: {
      currentVersion: "0.7.0",
      isPackaged: true,
      platform: "win32",
      env: {},
      resourcesPath: "/res",
      exists: () => true,
      getSettings: async () => settings,
      broadcast: (s) => sent.push(s),
      loadAutoUpdater: () => au,
      logger: { error() {} },
    },
  };
}

describe("createUpdater (installed build)", () => {
  test("downloads in the background and reports it ready", async () => {
    const au = fakeAutoUpdater();
    const { opts, sent } = autoUpdaterOpts(au);
    const updater = createUpdater(opts);
    const status = await updater.check();
    expect(au.autoInstallOnAppQuit).toBe(true);
    expect(status).toMatchObject({ mode: "auto", state: "downloaded", version: "0.8.0" });
    expect(status.releaseUrl).toBe("https://github.com/n3yne/MSP_PlusPlus/releases/tag/v0.8.0");
    expect(sent.map((s) => s.state)).toEqual(["checking", "downloading", "downloaded"]);
  });

  test("with automatic downloads off, waits for the user to download", async () => {
    const au = fakeAutoUpdater();
    const { opts } = autoUpdaterOpts(au, { autoUpdate: false });
    const updater = createUpdater(opts);
    expect(await updater.check()).toMatchObject({ state: "available", autoDownload: false });
    expect(au.downloadUpdate).not.toHaveBeenCalled();
    expect(await updater.download()).toMatchObject({ state: "downloaded" });
  });

  test("install only runs once an update is downloaded", async () => {
    jest.useFakeTimers();
    try {
      const au = fakeAutoUpdater();
      const { opts } = autoUpdaterOpts(au);
      const updater = createUpdater(opts);
      expect(updater.install()).toHaveProperty("error");
      await updater.check();
      expect(updater.install()).toEqual({ ok: true });
      jest.runAllTimers();
      expect(au.quitAndInstall).toHaveBeenCalledWith(true, true);
    } finally {
      jest.useRealTimers();
    }
  });

  test("an error after the download doesn't hide the ready update", async () => {
    const au = fakeAutoUpdater();
    const { opts } = autoUpdaterOpts(au);
    const updater = createUpdater(opts);
    await updater.check();
    au.emit("error", new Error("offline"));
    expect(updater.getStatus().state).toBe("downloaded");
  });

  test("a failed check is reported as an error", async () => {
    const au = fakeAutoUpdater();
    au.checkForUpdates = jest.fn(async () => { throw new Error("404"); });
    const { opts } = autoUpdaterOpts(au);
    const updater = createUpdater(opts);
    expect(await updater.check()).toMatchObject({ state: "error", error: "404" });
  });
});

describe("createUpdater (portable / Mac / source)", () => {
  function notifyOpts(fetchImpl) {
    const sent = [];
    return {
      sent,
      opts: {
        currentVersion: "0.7.0",
        isPackaged: true,
        platform: "win32",
        env: { PORTABLE_EXECUTABLE_DIR: "D:\\" },
        resourcesPath: "/res",
        exists: () => true,
        getSettings: async () => ({}),
        broadcast: (s) => sent.push(s),
        loadAutoUpdater: () => { throw new Error("must not load electron-updater"); },
        fetchImpl,
      },
    };
  }

  test("reports a newer release with its page", async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      json: async () => ({ tag_name: "v0.8.0", html_url: "https://github.com/n3yne/MSP_PlusPlus/releases/tag/v0.8.0" }),
    }));
    const { opts } = notifyOpts(fetchImpl);
    const status = await createUpdater(opts).check();
    expect(status).toMatchObject({ mode: "notify", reason: "portable", state: "available", version: "0.8.0" });
    expect(status.releaseUrl).toBe("https://github.com/n3yne/MSP_PlusPlus/releases/tag/v0.8.0");
  });

  test("ignores a release link that isn't on github.com", async () => {
    const fetchImpl = async () => ({ ok: true, json: async () => ({ tag_name: "v0.8.0", html_url: "https://evil.example/" }) });
    const status = await createUpdater(notifyOpts(fetchImpl).opts).check();
    expect(status.releaseUrl).toBe("https://github.com/n3yne/MSP_PlusPlus/releases/tag/v0.8.0");
  });

  test("same version is up to date; API errors are reported", async () => {
    const same = async () => ({ ok: true, json: async () => ({ tag_name: "v0.7.0" }) });
    expect((await createUpdater(notifyOpts(same).opts).check()).state).toBe("none");
    const broken = async () => ({ ok: false, status: 403 });
    expect(await createUpdater(notifyOpts(broken).opts).check()).toMatchObject({ state: "error", error: "GitHub API error 403" });
  });

  test("download and install refuse", async () => {
    const updater = createUpdater(notifyOpts(async () => ({ ok: false, status: 500 })).opts);
    expect(await updater.download()).toHaveProperty("error");
    expect(updater.install()).toHaveProperty("error");
  });
});

describe("createUpdater (Microsoft Store)", () => {
  function storeOpts(extra) {
    const sent = [];
    const warnings = [];
    return {
      sent,
      warnings,
      opts: {
        currentVersion: "0.9.2",
        isPackaged: true,
        platform: "win32",
        env: {},
        resourcesPath: "/res",
        exists: () => true,
        windowsStore: true,
        getSettings: async () => ({}),
        openExternal: jest.fn(async () => {}),
        broadcast: (s) => sent.push(s),
        loadAutoUpdater: () => { throw new Error("must not load electron-updater"); },
        fetchImpl: jest.fn(),
        logger: { error() {}, warn: (...args) => warnings.push(args.join(" ")) },
        ...extra,
      },
    };
  }

  test("asks the Store at startup and every 6 hours, never GitHub", async () => {
    jest.useFakeTimers();
    try {
      const checkStore = jest.fn(async () => false);
      const { opts, sent } = storeOpts({ checkStore });
      const updater = createUpdater(opts);
      updater.start();
      await jest.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
      expect(checkStore).toHaveBeenCalledTimes(1);
      expect(updater.getStatus()).toMatchObject({ mode: "store", state: "none", version: "" });
      checkStore.mockResolvedValue(true);
      await jest.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
      expect(checkStore).toHaveBeenCalledTimes(2);
      expect(updater.getStatus().state).toBe("available");
      expect(sent.map((s) => s.state)).toEqual(["none", "available"]);
      expect(opts.fetchImpl).not.toHaveBeenCalled();
      expect(opts.openExternal).not.toHaveBeenCalled();
      expect(await updater.download()).toHaveProperty("error");
      expect(updater.install()).toHaveProperty("error");
      updater.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  test("just after an app update, waits out Windows' saved answer", async () => {
    jest.useFakeTimers();
    try {
      const checkStore = jest.fn(async () => false);
      const writeStoreCheck = jest.fn(async () => {});
      const readStoreCheck = async () => ({ version: "0.9.1", time: Date.now() - 60 * 1000 });
      const updater = createUpdater(storeOpts({ checkStore, readStoreCheck, writeStoreCheck }).opts);
      updater.start();
      await jest.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS + 25 * 60 * 1000);
      expect(checkStore).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(6 * 60 * 1000);
      expect(checkStore).toHaveBeenCalledTimes(1);
      expect(writeStoreCheck).toHaveBeenCalledWith({ version: "0.9.2", time: expect.any(Number) });
      updater.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  test("a failed first check is tried once more", async () => {
    jest.useFakeTimers();
    try {
      const checkStore = jest.fn(async () => { throw new Error("offline"); });
      const updater = createUpdater(storeOpts({ checkStore }).opts);
      updater.start();
      await jest.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS + 3 * STORE_CACHE_MS);
      expect(checkStore).toHaveBeenCalledTimes(2);
      updater.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  test("a Store page that won't open doesn't lose the answer", async () => {
    const openExternal = jest.fn(async () => { throw new Error("no handler"); });
    const updater = createUpdater(storeOpts({ checkStore: async () => true, openExternal }).opts);
    await updater.checkStoreUpdate();
    expect((await updater.check()).state).toBe("error");
    openExternal.mockResolvedValue();
    expect((await updater.check()).state).toBe("available");
  });

  test("a failed check keeps the last answer and is logged once", async () => {
    const checkStore = jest.fn(async () => true);
    const { opts, warnings, sent } = storeOpts({ checkStore });
    const updater = createUpdater(opts);
    await updater.checkStoreUpdate();
    checkStore.mockRejectedValue(new Error("offline"));
    await updater.checkStoreUpdate();
    expect((await updater.checkStoreUpdate()).state).toBe("available");
    expect(sent).toHaveLength(1);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("offline");
  });

  test("overlapping checks share one", async () => {
    const checkStore = jest.fn(async () => true);
    const updater = createUpdater(storeOpts({ checkStore }).opts);
    await Promise.all([updater.checkStoreUpdate(), updater.checkStoreUpdate()]);
    expect(checkStore).toHaveBeenCalledTimes(1);
  });

  test("Check for Updates opens the Store page without losing the answer", async () => {
    const { opts, sent } = storeOpts({ checkStore: async () => true });
    const updater = createUpdater(opts);
    await updater.checkStoreUpdate();
    expect((await updater.check()).state).toBe("available");
    expect(opts.openExternal).toHaveBeenCalledWith(STORE_PAGE_URL);
    expect(sent).toHaveLength(1);
  });

  test("reports a Store page that won't open", async () => {
    const updater = createUpdater({
      currentVersion: "0.8.9",
      isPackaged: true,
      platform: "win32",
      env: {},
      windowsStore: true,
      openExternal: async () => { throw new Error("no handler"); },
      broadcast: () => {},
      logger: { error: () => {} },
    });
    expect(await updater.check()).toMatchObject({ state: "error", error: "no handler" });
  });
});
