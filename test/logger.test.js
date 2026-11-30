"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const Logger = require("../src/main/logger");
const Diagnostics = require("../src/main/diagnostics");

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "msp-log-"));
}

describe("redact", () => {
  const r = (t, secrets) => Logger.redact(t, secrets);

  test("blanks saved secrets by value, also URL-encoded", () => {
    const s = new Set(["abc+def/ghi=", "SECRETVALUE1"]);
    expect(r("key is SECRETVALUE1!", s)).toBe("key is [redacted]!");
    expect(r("x?q=abc%2Bdef%2Fghi%3D", s)).toBe("x?q=[redacted]");
  });

  test("Authorization headers keep the scheme only", () => {
    expect(r("Authorization: Basic YWJjZGVmOnhxeXp6eg==")).toBe("Authorization: Basic [redacted]");
    expect(r('{"authorization":"Bearer sk-abcdefghijk"}')).toBe('{"authorization":"Bearer [redacted]"}');
    expect(r("sent Bearer abcdefghijklmnop to it")).toBe("sent Bearer [redacted] to it");
  });

  test("values named like keys, tokens and passwords", () => {
    expect(r("/api?page=2&api_key=abc123&x=1")).toBe("/api?page=2&api_key=[redacted]&x=1");
    expect(r("{ fsApiKey: 'hello world', assignee: 5 }")).toBe("{ fsApiKey: '[redacted]', assignee: 5 }");
    expect(r('{"refresh_token": "a\\"b", "id": 3}')).toBe('{"refresh_token": "[redacted]", "id": 3}');
    expect(r("password=hunter22 ok")).toBe("password=[redacted] ok");
    expect(r("client_secret=xyz&state=ok&code=0.AbC")).toBe("client_secret=[redacted]&state=ok&code=[redacted]");
    expect(r("x-api-key: 12345678")).toBe("x-api-key: [redacted]");
  });

  test("leaves ordinary words alone", () => {
    const text = "assignee=5 design=1 status: open session: persist:copilot ticket #123 passed";
    expect(r(text)).toBe(text);
  });

  test("URL sign-in details and JWTs", () => {
    expect(r("https://bob:pw@host.example/x")).toBe("https://[redacted]@host.example/x");
    expect(r("got eyJhbGciOiJI.eyJzdWIiOiIx.SflKxwRJSMeKKF2QT4f done")).toBe("got [redacted] done");
  });
});

describe("log file", () => {
  test("writes entries with level and source, and queues before init", () => {
    const dir = tmpDir();
    const log = Logger.createLogger({ now: () => new Date(2026, 10, 30, 9, 5, 7, 12) });
    log.write("warn", "main", ["early", { a: 1 }]);
    log.init(dir);
    log.write("error", "settings", [new Error("boom")]);
    const text = fs.readFileSync(path.join(dir, "msp-plus-plus.log"), "utf-8");
    expect(text).toMatch(/^2026-11-30 09:05:07\.012 [+-]\d\d:\d\d WARN {2}\[main\] early \{ a: 1 \}\n/);
    expect(text).toMatch(/ERROR \[settings\] Error: boom\n {4,}at /);
  });

  test("redacts secrets added later and never throws on bad input", () => {
    const dir = tmpDir();
    const log = Logger.createLogger();
    log.init(dir);
    log.addSecret("short");
    log.addSecret("my-long-api-key");
    const circular = {}; circular.self = circular;
    expect(() => log.write("info", "main", ["key my-long-api-key short", circular])).not.toThrow();
    const text = fs.readFileSync(log.file, "utf-8");
    expect(text).toContain("[redacted] short");
    expect(text).not.toContain("my-long-api-key");
  });

  test("rolls over at the size limit and keeps a fixed number of files", () => {
    const dir = tmpDir();
    const log = Logger.createLogger({ maxBytes: 300, keep: 2 });
    log.init(dir);
    for (let i = 0; i < 40; i++) log.write("info", "main", ["line " + i + " " + "x".repeat(40)]);
    const files = fs.readdirSync(dir).sort();
    expect(files).toEqual(["msp-plus-plus.1.log", "msp-plus-plus.2.log", "msp-plus-plus.log"]);
    for (const f of files) expect(fs.statSync(path.join(dir, f)).size).toBeLessThanOrEqual(300);
    expect(fs.readFileSync(path.join(dir, "msp-plus-plus.log"), "utf-8")).toContain("line 39");
  });

  test("tail reaches back into the previous file", () => {
    const dir = tmpDir();
    const log = Logger.createLogger({ maxBytes: 250, keep: 1 });
    log.init(dir);
    for (let i = 0; i < 6; i++) log.write("info", "main", ["entry " + i + " " + "y".repeat(50)]);
    const lines = log.tail(3);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain("entry 5");
    expect(lines[0]).toContain("entry 3");
  });

  test("long entries are cut", () => {
    const dir = tmpDir();
    const log = Logger.createLogger();
    log.init(dir);
    log.write("info", "main", ["z".repeat(9000)]);
    expect(fs.readFileSync(log.file, "utf-8")).toContain("(1000 more characters)");
  });

  test("captureConsole writes through and still calls the original", () => {
    const dir = tmpDir();
    const log = Logger.createLogger();
    log.init(dir);
    const calls = [];
    const con = { log: (...a) => calls.push(a), info() {}, warn() {}, error() {}, debug() {} };
    log.captureConsole(con, "main");
    log.captureConsole(con, "main"); // twice doesn't double up
    con.log("[App] hello", 2);
    con.debug("not logged");
    expect(calls).toEqual([["[App] hello", 2]]);
    const text = fs.readFileSync(log.file, "utf-8");
    expect(text.match(/hello/g)).toHaveLength(1);
    expect(text).not.toContain("not logged");
  });

  test("a folder that can't be created doesn't break writing", () => {
    const file = path.join(tmpDir(), "a-file");
    fs.writeFileSync(file, "");
    const log = Logger.createLogger();
    log.init(path.join(file, "logs"));
    expect(() => log.write("error", "main", ["still fine"])).not.toThrow();
  });
});

describe("diagnostics", () => {
  test("parses reg query output and names Windows 11 correctly", () => {
    const reg = Diagnostics.parseRegQuery([
      "",
      "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion",
      "    ProductName    REG_SZ    Windows 10 Pro",
      "    DisplayVersion    REG_SZ    24H2",
      "    CurrentBuild    REG_SZ    26100",
      "    UBR    REG_DWORD    0x996",
      "",
    ].join("\r\n"));
    expect(reg).toMatchObject({ ProductName: "Windows 10 Pro", DisplayVersion: "24H2", CurrentBuild: "26100", UBR: "2454" });
    expect(Diagnostics.describeWindows(reg)).toBe("Windows 11 Pro 24H2 (build 26100.2454)");
    expect(Diagnostics.describeWindows({ ProductName: "Windows 10 Enterprise", CurrentBuild: "19045" }))
      .toBe("Windows 10 Enterprise (build 19045)");
    expect(Diagnostics.describeWindows({}, "10.0.22631")).toBe("Windows (build 22631)");
  });

  test("install type from the updater status", () => {
    expect(Diagnostics.describeInstall({ mode: "auto" })).toBe("installed");
    expect(Diagnostics.describeInstall({ mode: "store", reason: "store" })).toBe("Microsoft Store");
    expect(Diagnostics.describeInstall({ mode: "notify", reason: "portable" })).toBe("portable");
    expect(Diagnostics.describeInstall(null)).toBe("unknown");
  });

  test("builds the text with plugins and log lines", () => {
    const text = Diagnostics.buildDiagnosticsText({
      now: new Date("2026-11-30T21:00:00Z"),
      appVersion: "0.8.13",
      updateStatus: { mode: "notify", reason: "portable" },
      osText: "Windows 11 Pro 24H2 (build 26100.2454)",
      arch: "x64",
      electron: "42.11.18", chrome: "142.0", node: "24.1",
      settings: { autoUpdate: true, pluginUpdateStage: "beta", windowsDeviceSignOn: true, sitesInUse: ["Freshservice"] },
      windowsSso: { supported: true, available: false },
      plugins: [
        { id: "time-tracker", name: "Time Tracker", version: "0.8.10.1", stage: "stable", enabled: false, source: "directory" },
        { id: "solutions-chat", name: "Solutions Chat", version: "0.8.10.2", stage: "stable", deprecated: true, enabled: true, source: "directory" },
        { id: "freshservice", name: "Freshservice", version: "0.8.8.6", stage: "stable", enabled: true, loaded: false, loadError: "Bad\nthing", source: "directory" },
      ],
      logFile: "msp-plus-plus.log",
      logLines: ["2026-11-30 a", "2026-11-30 b"],
    });
    expect(text).toContain("App: 0.8.13 (portable)");
    expect(text).toContain("OS: Windows 11 Pro 24H2 (build 26100.2454), x64");
    expect(text).toContain("- Windows device sign-on: on (PC not registered with Entra ID)");
    expect(text).toContain("- Freshservice (freshservice): 0.8.8.6, stable, on, not loaded, directory\n    load error: Bad thing");
    expect(text.indexOf("Freshservice (")).toBeLessThan(text.indexOf("Time Tracker ("));
    expect(text).toContain("- Time Tracker (time-tracker): 0.8.10.1, stable, off, directory");
    expect(text).toContain("- Solutions Chat (solutions-chat): 0.8.10.2, deprecated, on, directory");
    expect(text).toContain("Log (last 2 lines of msp-plus-plus.log):\n2026-11-30 a\n2026-11-30 b\n");
  });

  test("page error filter limits repeats and floods per site", () => {
    let t = 0;
    const allow = Diagnostics.createPageErrorFilter({ perMinute: 3, repeatMs: 10000, now: () => t });
    expect(allow("a", "x")).toEqual({ log: true, dropped: 0 });
    expect(allow("a", "x").log).toBe(false); // same message again
    expect(allow("b", "x").log).toBe(true); // other site
    expect(allow("a", "y")).toEqual({ log: true, dropped: 1 });
    expect(allow("a", "z").log).toBe(true);
    expect(allow("a", "w").log).toBe(false); // over 3 a minute
    t = 61000;
    expect(allow("a", "x")).toEqual({ log: true, dropped: 1 });
  });
});
