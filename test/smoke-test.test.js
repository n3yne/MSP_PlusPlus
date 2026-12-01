"use strict";

// The pure helpers of scripts/smoke-test.js. The script itself runs the real
// app, in CI (test.yml, package-windows job).

const { parseArgs, entries, findTarget } = require("../scripts/smoke-test");
const { formatEntry } = require("../src/main/logger");

describe("smoke test helpers", () => {
  test("parseArgs reads options and passes everything after -- to the app", () => {
    const opts = parseArgs(["--exe", "dist/app.exe", "--out", "o", "--timeout", "30", "--", "--no-sandbox", "--x"]);
    expect(opts.exe).toMatch(/dist[\\/]app\.exe$/);
    expect(opts.out).toBe("o");
    expect(opts.timeout).toBe(30);
    expect(opts.appArgs).toEqual(["--no-sandbox", "--x"]);
    expect(parseArgs([])).toMatchObject({ exe: null, out: "smoke-test-output", timeout: 120, appArgs: [] });
    expect(() => parseArgs(["--nope"])).toThrow(/Unknown option/);
    expect(() => parseArgs(["--timeout", "soon"])).toThrow(/timeout/);
  });

  test("entries finds log entries by level, with their stack lines", () => {
    const d = new Date(2026, 11, 1, 9, 30, 0, 5);
    const err = new Error("boom");
    err.stack = "Error: boom\n    at a (x.js:1)\n    at b (y.js:2)";
    const text =
      formatEntry(d, "info", "main", "[App] MSP++ 0.8.13 started") +
      formatEntry(d, "warn", "settings", "careful") +
      formatEntry(d, "error", "main window", err.stack) +
      formatEntry(d, "error", "page:example.com", "Uncaught TypeError: x");
    const errors = entries(text, ["ERROR"]);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain("[main window] Error: boom");
    expect(errors[0]).toContain("at b (y.js:2)");
    expect(errors[1]).toContain("[page:example.com]");
    expect(entries(text, ["WARN"])).toEqual([expect.stringContaining("careful")]);
    expect(entries("", ["ERROR"])).toEqual([]);
    // A message that merely mentions ERROR isn't an error entry.
    expect(entries(formatEntry(d, "info", "main", "ERROR in the text"), ["ERROR"])).toEqual([]);
  });

  test("findTarget picks the app page by file name only", () => {
    const targets = [
      { type: "page", url: "https://freshservice.com/settings.html" },
      { type: "webview", url: "file:///C:/app/src/windows/index.html" },
      { type: "page", url: "file:///C:/Program%20Files/MSP++/resources/app.asar/src/windows/index.html" },
      { type: "page", url: "file:///C:/app/src/windows/settings.html?show=plugins" },
    ];
    expect(findTarget(targets, "index.html")).toBe(targets[2]);
    expect(findTarget(targets, "settings.html")).toBe(targets[3]);
    expect(findTarget(targets, "child-window.html")).toBeUndefined();
  });
});
