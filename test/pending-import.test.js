"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { createPendingImport, applyPendingImport, mergeOpenTabs } = require("../src/main/pending-import");
const { describeDataImport } = require("../src/main/settings-transfer");

let file;
beforeEach(() => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pending-")), "pending-import.json");
  jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const running = () => file.replace(".json", ".running.json");
const part = (label, data) => ({ label, data });

function deps(over) {
  return Object.assign({
    store: createPendingImport(file),
    applySettings: jest.fn(async () => ({ ok: true, reset: [] })),
    addOpenTabs: jest.fn(async (tabs) => ({ added: tabs.length, leftOut: 0 })),
    addSounds: jest.fn(async (sounds) => ["Added " + sounds.length + " sounds."]),
    importPluginData: jest.fn(async (byId) => Object.keys(byId).map((id) => ({ id, label: id, ok: true, message: id + " done" }))),
    describe: describeDataImport,
    missingKeys: () => ["Freshservice"],
  }, over);
}

test("nothing waiting applies nothing", async () => {
  expect(await applyPendingImport(deps())).toBeNull();
});

test("a later part adds to what's waiting, and it's applied once", async () => {
  const store = createPendingImport(file);
  await store.stage({ pluginData: { a: part("A", 1), b: part("B", 2) } });
  await store.stage({ pluginData: { b: part("B", 3) }, openTabs: [{ url: "https://x/", pinned: true }] });
  const d = deps();
  const report = await applyPendingImport(d);
  expect(d.importPluginData.mock.calls[0][0]).toEqual({ a: 1, b: 3 });
  expect(d.importPluginData.mock.calls[0][1]).toEqual({ timeoutMs: 30000 });
  expect(d.applySettings).not.toHaveBeenCalled();
  expect(report.lines).toEqual(["Opened 1 tab.", "a done", "b done"]);
  expect(fs.existsSync(file)).toBe(false);
  expect(fs.existsSync(running())).toBe(false);
  expect(await applyPendingImport(deps())).toBeNull();
});

test("a first-run restore applies settings first and says which keys to enter", async () => {
  await createPendingImport(file).stage({
    settings: { theme: "dark" }, pluginDetails: { freshservice: { hasKey: true } }, pluginData: { a: part("A", 1) },
  });
  const order = [];
  const d = deps({
    applySettings: async () => { order.push("settings"); return { ok: true, reset: ["x"] }; },
    importPluginData: async () => { order.push("data"); return []; },
  });
  const { lines } = await applyPendingImport(d);
  expect(order).toEqual(["settings", "data"]);
  expect(lines.join("\n")).toMatch(/at their defaults: x[\s\S]*API key again for: Freshservice/);
});

test("one part failing doesn't stop the others", async () => {
  await createPendingImport(file).stage({ settings: {}, openTabs: ["https://x/"], pluginData: { a: part("A", 1) } });
  const d = deps({ addOpenTabs: async () => { throw new Error("locked"); } });
  const { lines } = await applyPendingImport(d);
  expect(lines).toContain("Couldn't restore your open tabs.");
  expect((await applyPendingImport(deps())) || {}).not.toHaveProperty("failed", true);
  expect(lines).toContain("a done");
});

test("a run that stopped part-way isn't tried again", async () => {
  fs.writeFileSync(running(), JSON.stringify({ version: 1, settings: {} }));
  const d = deps();
  const report = await applyPendingImport(d);
  expect(report.failed).toBe(true);
  expect(report.lines[0]).toMatch(/stopped while restoring/);
  expect(d.applySettings).not.toHaveBeenCalled();
  expect(fs.existsSync(running())).toBe(false);
});

test("a damaged file is dropped and reported", async () => {
  fs.writeFileSync(file, "{ nope");
  const report = await applyPendingImport(deps());
  expect(report.failed).toBe(true);
  expect(report.lines[0]).toMatch(/damaged/);
  expect(fs.existsSync(file)).toBe(false);
  expect(fs.existsSync(running())).toBe(false);
});

test("open tabs already saved aren't added twice", () => {
  const saved = [{ url: "https://a/", pinned: false }, { url: "https://b/", pinned: false, profile: "abcd1234" }];
  const out = mergeOpenTabs(saved, [{ url: "https://a/", pinned: true }, { url: "https://b/" }, { url: "file:///c" }]);
  expect(out.added).toBe(1);
  expect(out.tabs).toEqual([...saved, { url: "https://b/", pinned: false }]);
});

test("a locked file is retried, then reported and kept", async () => {
  await createPendingImport(file).stage({ settings: {} });
  const rename = jest.fn(() => { throw Object.assign(new Error("locked"), { code: "EPERM" }); });
  const d = deps({ store: createPendingImport(file, { rename }) });
  const report = await applyPendingImport(d);
  expect(rename).toHaveBeenCalledTimes(4);
  expect(report).toMatchObject({ failed: true, lines: [expect.stringMatching(/try again at the next start/)] });
  expect(fs.existsSync(file)).toBe(true);
});

test("a first-run restore replaces what was waiting, and clear drops it", async () => {
  const store = createPendingImport(file);
  await store.stage({ pluginData: { notes: part("Saved notes", 1) } });
  await store.stage({ settings: {}, pluginData: {} }, { replace: true });
  const d = deps();
  await applyPendingImport(d);
  expect(d.importPluginData).not.toHaveBeenCalled();
  await store.stage({ settings: {} });
  store.clear();
  expect(await applyPendingImport(deps())).toBeNull();
});

test("a second import keeps the first one's tabs and names what it replaces", async () => {
  const store = createPendingImport(file);
  await store.stage({ openTabs: ["https://a/"], pluginData: { t: part("Timers", 1) } });
  expect(await store.stage({ openTabs: [], pluginData: { t: part("Timers", 2) } })).toEqual(["Timers"]);
  const d = deps();
  await applyPendingImport(d);
  expect(d.addOpenTabs.mock.calls[0][0]).toEqual([{ url: "https://a/", pinned: false }]);
});

test("added sounds wait for the restart, and one that fails isn't called restored", async () => {
  const sound = (n) => ({ id: "custom-000000000000000" + n, name: "s" + n, ext: "wav", data: "AAAA" });
  await createPendingImport(file).stage({ sounds: [sound(1), sound(2), { id: "../x", ext: "wav", data: "AAAA" }] });
  const d = deps({ addSounds: jest.fn(async () => ["Couldn't add the sound s2: no"]) });
  const report = await applyPendingImport(d);
  expect(d.addSounds.mock.calls[0][0].map((s) => s.name)).toEqual(["s1", "s2"]);
  expect(report.failed).toBe(true);
});
