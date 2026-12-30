"use strict";

const { SENDERS, senderAllowed, noteRefused } = require("../src/main/ipc-senders");

describe("ipc sender table", () => {
  test("settings-only channels refuse the main window and pop-outs", () => {
    for (const ch of ["export-settings", "import-settings", "clear-site-permissions", "copy-diagnostics"]) {
      expect(senderAllowed(ch, "settings")).toBe(true);
      expect(senderAllowed(ch, "main")).toBe(false);
      expect(senderAllowed(ch, null)).toBe(false);
    }
  });

  test("save-settings and the update calls take the main or Settings window only", () => {
    for (const ch of ["save-settings", "download-app-update", "install-app-update"]) {
      expect(senderAllowed(ch, "main")).toBe(true);
      expect(senderAllowed(ch, "settings")).toBe(true);
      expect(senderAllowed(ch, null)).toBe(false);
    }
  });

  test("changing added sounds is for the Settings window; playing them also for the main window", () => {
    for (const ch of ["sounds-pick", "sounds-add", "sounds-rename", "sounds-remove"]) {
      expect(senderAllowed(ch, "settings")).toBe(true);
      expect(senderAllowed(ch, "main")).toBe(false);
      expect(senderAllowed(ch, null)).toBe(false);
    }
    for (const ch of ["sounds-list", "sounds-read"]) {
      expect(senderAllowed(ch, "main")).toBe(true);
      expect(senderAllowed(ch, null)).toBe(false);
    }
  });

  test("plugin repository changes are for Settings only", () => {
    for (const ch of ["repository-add", "repository-remove", "repository-accept-key", "repository-install"]) {
      expect(senderAllowed(ch, "settings")).toBe(true);
      expect(senderAllowed(ch, "main")).toBe(false);
    }
  });

  test("open-in-new-window is for the main window", () => {
    expect(senderAllowed("open-in-new-window", "main")).toBe(true);
    expect(senderAllowed("open-in-new-window", "settings")).toBe(false);
  });

  test("an unknown channel is refused, and the table can't be changed", () => {
    expect(senderAllowed("something-else", "main")).toBe(false);
    expect(Object.isFrozen(SENDERS)).toBe(true);
  });

  test("a refusal is logged once per channel, as a warning", () => {
    const warn = jest.fn();
    noteRefused("test-channel", { warn });
    noteRefused("test-channel", { warn });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("test-channel");
  });
});
