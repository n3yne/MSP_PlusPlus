"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const { createNoteStore } = require("../plugins/note-backup/main");
const { exportNotes, importNotes } = require("../plugins/note-backup/transfer");

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "note-transfer-")); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

function storeAt(name) {
  return createNoteStore(path.join(tmp, name, "note-backups"));
}

async function seed(store) {
  await store.saveNote({ ticketId: "123", noteContent: "<p>first</p>", isManual: true });
  await store.saveNote({ ticketId: "CW-9", noteContent: "<p>cw draft</p>" });
  fs.writeFileSync(path.join(store.dir, "editor-state.json"), "{}");
  fs.writeFileSync(path.join(store.dir, "123", "notes.bak"), "not a snapshot");
}

describe("Note Backup transfer", () => {
  test("exports drafts and snapshot files only", async () => {
    const from = storeAt("a");
    await seed(from);
    const data = await exportNotes(from);
    expect(data.version).toBe(1);
    expect(Object.keys(data.drafts).sort()).toEqual(["123", "CW-9"]);
    expect(data.drafts["CW-9"].content).toBe("<p>cw draft</p>");
    expect(Object.keys(data.snapshots)).toEqual(["123"]);
    expect(Object.values(data.snapshots["123"])).toEqual(["<p>first</p>"]);
  });

  test("an export of an empty store is empty", async () => {
    expect(await exportNotes(storeAt("empty"))).toEqual({ version: 1, drafts: {}, snapshots: {} });
  });

  test("imports into a new PC, and a second import adds nothing", async () => {
    const from = storeAt("a");
    await seed(from);
    const data = JSON.parse(JSON.stringify(await exportNotes(from)));
    const to = storeAt("b");
    const msg = await importNotes(to, data);
    expect(msg).toBe("Saved notes: added 2 drafts and 1 snapshot for 2 tickets.");
    const drafts = await to.loadAutosave();
    expect(drafts["123"].content).toBe("<p>first</p>");
    expect(drafts["123"].updatedAt).toBe(data.drafts["123"].updatedAt);
    expect(drafts["123"].importedAt).toEqual(expect.any(String));
    expect((await to.getHistory("123")).map((h) => h.content)).toEqual(["<p>first</p>"]);
    expect(await importNotes(to, data)).toBe("Saved notes: nothing new to add, this PC already has them.");
  });

  test("never replaces a different draft here: it goes into history", async () => {
    const to = storeAt("b");
    await to.saveNote({ ticketId: "123", noteContent: "<p>mine</p>" });
    const msg = await importNotes(to, { version: 1, drafts: { "123": { content: "<p>theirs</p>", updatedAt: "2026-11-01T10:00:00.000Z" } } });
    expect(msg).toContain("1 ticket already had a different draft here");
    expect((await to.loadAutosave())["123"].content).toBe("<p>mine</p>");
    const history = await to.getHistory("123");
    expect(history.map((h) => h.content)).toEqual(["<p>theirs</p>"]);
    expect(history[0].filename).toBe("2026-11-01T10-00-00-000Z.html");
  });

  test("a snapshot with the same name but other content is kept beside it", async () => {
    const to = storeAt("b");
    fs.mkdirSync(path.join(to.dir, "5"), { recursive: true });
    fs.writeFileSync(path.join(to.dir, "5", "a.html"), "here");
    await importNotes(to, { version: 1, snapshots: { "5": { "a.html": "there" } } });
    expect(fs.readFileSync(path.join(to.dir, "5", "a.html"), "utf-8")).toBe("here");
    expect(fs.readFileSync(path.join(to.dir, "5", "a-imported.html"), "utf-8")).toBe("there");
  });

  test("ignores keys and file names that could leave the folder", async () => {
    const to = storeAt("b");
    const msg = await importNotes(to, {
      version: 1,
      drafts: { "../x": { content: "a" }, "__proto__": { content: "b" }, ok: { content: 5 } },
      snapshots: { "..": { "a.html": "x" }, t: { "../../evil.html": "x", "b.exe": "x", "c.html": 7 } },
    });
    expect(msg).toBe("Saved notes: nothing new to add, this PC already has them.");
    expect(fs.existsSync(path.join(tmp, "b", "evil.html"))).toBe(false);
    expect(await to.loadAutosave()).toEqual({});
  });

  test("refuses data it can't read or from a newer Note Backup", async () => {
    const to = storeAt("b");
    await expect(importNotes(to, "nope")).rejects.toThrow("aren't readable");
    await expect(importNotes(to, { version: 2 })).rejects.toThrow("newer Note Backup");
  });

  test("a future draft date becomes the import time", async () => {
    const to = storeAt("b");
    await importNotes(to, { version: 1, drafts: { "7": { content: "x", updatedAt: "2999-01-01T00:00:00.000Z" } } });
    const d = (await to.loadAutosave())["7"];
    expect(d.updatedAt).toBe(d.importedAt);
  });
});
