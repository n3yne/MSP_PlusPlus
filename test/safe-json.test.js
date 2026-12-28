"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const treeCopy = path.join(__dirname, "../plugins/tree-tabs/safe-json.js");
const notifyCopy = path.join(__dirname, "../plugins/ticket-notifications/safe-json.js");
const queueCopy = path.join(__dirname, "../plugins/work-queue/safe-json.js");
const { readJson, writeJson } = require(treeCopy);

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "safe-json-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

test("the plugin copies are identical", () => {
  expect(fs.readFileSync(queueCopy, "utf-8")).toBe(fs.readFileSync(treeCopy, "utf-8"));
  expect(fs.readFileSync(notifyCopy, "utf-8")).toBe(fs.readFileSync(treeCopy, "utf-8"));
});

test("a missing file reads as missing", () => {
  expect(readJson(path.join(dir, "x.json"))).toEqual({ value: null, status: "missing" });
});

test("writes the file and a .bak copy, and reads it back", () => {
  const file = path.join(dir, "x.json");
  writeJson(file, JSON.stringify({ a: 1 }));
  expect(readJson(file)).toEqual({ value: { a: 1 }, status: "ok" });
  expect(fs.readFileSync(file + ".bak", "utf-8")).toBe('{"a":1}');
  expect(fs.readdirSync(dir).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});

test("a damaged file is kept aside and the backup is used", () => {
  const file = path.join(dir, "x.json");
  writeJson(file, JSON.stringify({ a: 1 }));
  fs.writeFileSync(file, "{ not json");
  const logs = [];
  const res = readJson(file, null, (...m) => logs.push(m.join(" ")));
  expect(res.status).toBe("recovered");
  expect(res.value).toEqual({ a: 1 });
  expect(fs.readFileSync(res.corruptCopy, "utf-8")).toBe("{ not json");
  expect(path.basename(res.corruptCopy)).toMatch(/^x\.corrupt-.*\.json$/);
  expect(logs.join("\n")).toMatch(/couldn't be read/);
});

test("a damaged file with no backup is kept aside and reads as corrupt", () => {
  const file = path.join(dir, "x.json");
  fs.writeFileSync(file, "garbage");
  const res = readJson(file);
  expect(res.status).toBe("corrupt");
  expect(res.value).toBeNull();
  expect(fs.readFileSync(res.corruptCopy, "utf-8")).toBe("garbage");
  expect(fs.readFileSync(file, "utf-8")).toBe("garbage"); // not overwritten by reading
});

test("a file the validator refuses counts as damaged", () => {
  const file = path.join(dir, "x.json");
  writeJson(file, JSON.stringify({ ok: true }));
  fs.writeFileSync(file, JSON.stringify({ ok: false }));
  const res = readJson(file, (v) => v.ok === true);
  expect(res.status).toBe("recovered");
  expect(res.value).toEqual({ ok: true });
});

test("retries a rename that is briefly blocked", () => {
  const file = path.join(dir, "x.json");
  const real = fs.renameSync;
  let blocked = 2;
  const spy = jest.spyOn(fs, "renameSync").mockImplementation((a, b) => {
    if (blocked-- > 0) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    return real(a, b);
  });
  writeJson(file, '{"a":1}');
  spy.mockRestore();
  expect(readJson(file).value).toEqual({ a: 1 });
});
