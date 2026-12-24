"use strict";

const { createStoreUpdates } = require("../src/main/store-updates");

function fakeAddon(hasUpdate) {
  return { available: true, native: { hasUpdate: jest.fn(hasUpdate) } };
}

describe("createStoreUpdates", () => {
  test("isn't available away from Windows, and doesn't load the addon", async () => {
    const loader = jest.fn();
    const store = createStoreUpdates({ platform: "linux", loader });
    expect(store.isSupported()).toBe(false);
    await expect(store.hasUpdate()).rejects.toThrow("isn't available");
    expect(loader).not.toHaveBeenCalled();
  });

  test("warns once when the addon doesn't load", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const loader = jest.fn(() => { throw new Error("no module"); });
      const store = createStoreUpdates({ platform: "win32", loader });
      await expect(store.hasUpdate()).rejects.toThrow("isn't available");
      await expect(store.hasUpdate()).rejects.toThrow("isn't available");
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  test("passes the window handle on and returns the answer", async () => {
    const hwnd = Buffer.alloc(8, 1);
    const addon = fakeAddon(async () => true);
    const store = createStoreUpdates({ platform: "win32", loader: () => addon, getWindowHandle: () => hwnd });
    expect(await store.hasUpdate()).toBe(true);
    expect(addon.native.hasUpdate).toHaveBeenCalledWith(hwnd);
  });

  test("works without a window", async () => {
    const addon = fakeAddon(async () => false);
    const store = createStoreUpdates({ platform: "win32", loader: () => addon });
    expect(await store.hasUpdate()).toBe(false);
    expect(addon.native.hasUpdate).toHaveBeenCalledWith();
  });

  test("passes on a rejection", async () => {
    const addon = fakeAddon(async () => { throw new Error("failed (0x80070578)"); });
    const store = createStoreUpdates({ platform: "win32", loader: () => addon });
    await expect(store.hasUpdate()).rejects.toThrow("0x80070578");
  });

  test("gives up when the Store doesn't answer", async () => {
    const addon = fakeAddon(() => new Promise(() => {}));
    const store = createStoreUpdates({ platform: "win32", loader: () => addon, timeoutMs: 5 });
    await expect(store.hasUpdate()).rejects.toThrow("didn't answer");
  });
});
