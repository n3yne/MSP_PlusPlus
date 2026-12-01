"use strict";

// Saved notes in Settings → General → Export Settings (app 0.8.13+, through
// api.registerTransferData).
//
// Export puts every draft (autosave.json) and snapshot file in the settings
// file. Import adds them to this PC's notes the same way the ConnectWise
// Manage++ import does (legacy-import.js):
// - Nothing here is replaced or deleted. A ticket that already has a different
//   draft here gets the imported one as a snapshot in its history.
// - Importing the same file twice adds nothing the second time.
// - Imported notes count as new for backup retention (drafts get importedAt,
//   snapshots a fresh file time), so the startup cleanup doesn't delete notes
//   that were kept longer on the other PC.

const path = require("path");
const fsp = require("fs").promises;
const { writeNewFile, timestampFileName } = require("./legacy-import");

const DATA_VERSION = 1;
const MAX_NOTE_CHARS = 10 * 1024 * 1024;
const MAX_TICKETS = 20000;
const MAX_SNAPSHOTS_PER_TICKET = 1000;
// Ticket keys as the store makes them (sanitizeTicketId), and snapshot names it writes.
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;
const SNAPSHOT_NAME_PATTERN = /^[A-Za-z0-9_-]{1,200}\.(html|txt)$/;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validKey(key) {
  return KEY_PATTERN.test(key) && !UNSAFE_KEYS.has(key);
}

// { version, drafts: { ticket: { content, updatedAt } }, snapshots: { ticket: { file: content } } }
async function exportNotes(store) {
  const drafts = {};
  for (const [key, info] of Object.entries(await store.loadAutosave())) {
    if (!validKey(key) || !isPlainObject(info) || typeof info.content !== "string") continue;
    drafts[key] = { content: info.content, updatedAt: typeof info.updatedAt === "string" ? info.updatedAt : "" };
  }
  const snapshots = {};
  let entries = [];
  try { entries = await fsp.readdir(store.dir, { withFileTypes: true }); } catch { /* no notes yet */ }
  for (const entry of entries) {
    if (!entry.isDirectory() || !validKey(entry.name)) continue;
    let files;
    try { files = (await fsp.readdir(path.join(store.dir, entry.name))).filter((f) => SNAPSHOT_NAME_PATTERN.test(f)); } catch { continue; }
    const ticket = {};
    for (const file of files.sort()) {
      try { ticket[file] = await fsp.readFile(path.join(store.dir, entry.name, file), "utf-8"); } catch { /* skip unreadable file */ }
    }
    if (Object.keys(ticket).length) snapshots[entry.name] = ticket;
  }
  return { version: DATA_VERSION, drafts, snapshots };
}

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s");
}

// Adds the notes from exportNotes() on another PC. Returns the sentence shown
// after the import. Throws with a message for a part of the file it can't use.
async function importNotes(store, data) {
  if (!isPlainObject(data) || typeof data.version !== "number") throw new Error("the notes in the file aren't readable.");
  if (data.version > DATA_VERSION) throw new Error("they were exported by a newer Note Backup. Update it on this PC and try again.");
  const drafts = isPlainObject(data.drafts) ? data.drafts : {};
  const snapshots = isPlainObject(data.snapshots) ? data.snapshots : {};
  const now = new Date().toISOString();
  const tickets = new Set();
  let addedDrafts = 0;
  let draftsAsSnapshots = 0;
  let addedSnapshots = 0;

  // 1. Drafts.
  const pending = [];
  for (const [key, info] of Object.entries(drafts).slice(0, MAX_TICKETS)) {
    if (!validKey(key) || !isPlainObject(info) || typeof info.content !== "string" || info.content.length > MAX_NOTE_CHARS) continue;
    pending.push({ key, content: info.content, stamp: typeof info.updatedAt === "string" ? info.updatedAt : "" });
  }
  const conflicts = [];
  if (pending.length) {
    await store.updateAutosave((current) => {
      for (const item of pending) {
        const here = current[item.key];
        if (here && here.content === item.content) continue;
        if (here) { conflicts.push(item); continue; }
        // Keeps its own date (not one in the future), so the ticket list stays in order.
        const t = new Date(item.stamp).getTime();
        const updatedAt = !isNaN(t) && t <= Date.now() ? new Date(t).toISOString() : now;
        current[item.key] = { content: item.content, updatedAt, importedAt: now };
        addedDrafts++;
        tickets.add(item.key);
      }
      return current;
    });
  }
  for (const item of conflicts) {
    if (await writeNewFile(path.join(store.dir, item.key), timestampFileName(item.stamp), item.content, "-imported")) {
      draftsAsSnapshots++;
      tickets.add(item.key);
    }
  }

  // 2. Snapshots.
  for (const [key, files] of Object.entries(snapshots).slice(0, MAX_TICKETS)) {
    if (!validKey(key) || !isPlainObject(files)) continue;
    for (const [file, content] of Object.entries(files).slice(0, MAX_SNAPSHOTS_PER_TICKET)) {
      if (!SNAPSHOT_NAME_PATTERN.test(file) || typeof content !== "string" || content.length > MAX_NOTE_CHARS) continue;
      if (await writeNewFile(path.join(store.dir, key), file, content, "-imported")) {
        addedSnapshots++;
        tickets.add(key);
      }
    }
  }

  if (!tickets.size) return "Saved notes: nothing new to add, this PC already has them.";
  const parts = [];
  if (addedDrafts) parts.push(plural(addedDrafts, "draft"));
  if (addedSnapshots + draftsAsSnapshots) parts.push(plural(addedSnapshots + draftsAsSnapshots, "snapshot"));
  return "Saved notes: added " + parts.join(" and ") + " for " + plural(tickets.size, "ticket") + "." +
    (draftsAsSnapshots ? " " + plural(draftsAsSnapshots, "ticket") + " already had a different draft here, so the imported one is in its history." : "");
}

module.exports = { exportNotes, importNotes, DATA_VERSION };
