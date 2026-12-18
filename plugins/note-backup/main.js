"use strict";

// Note Backup plugin — main process.
//
// Stores the side panel's notes on disk:
//   <userData>/note-backups/autosave.json        latest draft per ticket
//   <userData>/note-backups/<ticket>/<time>.html  manual and automatic snapshots
//   <userData>/note-backups/editor-state.json    whether the editor was blank at close
// The folder is the one the app used before note backup became a plugin, so
// existing backups keep working. It also holds the app's own settings files,
// which this plugin leaves alone.

const path = require("path");
const fs = require("fs");
const fsp = fs.promises;
const { importLegacyNotes } = require("./legacy-import");
const { exportNotes, importNotes } = require("./transfer");

const MAX_NOTE_CHARS = 10 * 1024 * 1024;
const SNAPSHOT_EXTENSIONS = [".html", ".txt"];

function isSnapshotFile(name) {
  return SNAPSHOT_EXTENSIONS.some((ext) => name.endsWith(ext));
}

function sanitizeTicketId(raw) {
  return (raw || "no-ticket").replace(/[^a-zA-Z0-9_-]/g, "_");
}

const HTML_ENTITIES = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

function stripHtml(html) {
  return String(html || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m) => HTML_ENTITIES[m])
    .replace(/\s+/g, " ")
    .trim();
}

const MAX_SEARCH_RESULTS = 50;

// Splits a search into lowercase words. Every word has to be found for a note to match.
function searchTerms(query) {
  return [...new Set(String(query || "").toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 10);
}

// The text around the first word found in the note, or null when a word is missing.
// A ticket ID match counts for every word the ID contains.
function termPreview(text, terms, idLower) {
  const lower = text.toLowerCase();
  let first = -1;
  for (const t of terms) {
    const idx = lower.indexOf(t);
    if (idx === -1) {
      if (!idLower.includes(t)) return null;
    } else if (first === -1 || idx < first) {
      first = idx;
    }
  }
  if (first === -1) return shortPreview(text);
  const start = Math.max(0, first - 25);
  const end = Math.min(text.length, first + 80);
  return (start > 0 ? "…" : "") + text.substring(start, end) + (end < text.length ? "…" : "");
}

function shortPreview(text) {
  return text.substring(0, 80) + (text.length > 80 ? "…" : "");
}

// All file access for one backup folder. Kept separate from init() so tests can
// point it at a temporary directory.
function createNoteStore(dir) {
  const autosaveFile = path.join(dir, "autosave.json");
  const editorStateFile = path.join(dir, "editor-state.json");

  // Serializes all reads+writes to autosave.json so concurrent calls (autosave,
  // live-sync snapshot, ticket-swap snapshot) can't interleave and overwrite
  // each other with stale data.
  let autosaveQueue = Promise.resolve();
  // Close-time saves (saveNoteSync) can't wait for the lock. Each one records
  // the ticket it wrote; an async write that started before it keeps those
  // drafts as the close-time save left them instead of writing older ones back.
  const syncTouched = [];
  let lockGen = 0;

  function withAutosaveLock(fn) {
    const queued = autosaveQueue.then(function () { lockGen = syncTouched.length; return fn(); });
    autosaveQueue = queued.catch((err) => { console.error("[NoteBackup] Autosave write failed:", err); });
    return queued;
  }

  async function ensureDir() {
    await fsp.mkdir(dir, { recursive: true });
  }

  // tmp-file + rename so a crash mid-write can't truncate the file.
  // Runs under the lock. The rename is synchronous so a close-time save can't
  // land between the check and the rename.
  async function writeAutosaveAtomic(data) {
    let gen = lockGen;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (syncTouched.length !== gen) {
        let fresh = {};
        try { fresh = JSON.parse(fs.readFileSync(autosaveFile, "utf-8")) || {}; } catch { /* keep ours */ }
        for (const t of syncTouched.slice(gen)) {
          if (Object.prototype.hasOwnProperty.call(fresh, t)) data[t] = fresh[t];
        }
        gen = syncTouched.length;
      }
      const tmp = autosaveFile + ".tmp";
      await fsp.writeFile(tmp, JSON.stringify(data, null, 2), "utf-8");
      if (syncTouched.length !== gen) {
        try { await fsp.unlink(tmp); } catch { /* already gone */ }
        continue;
      }
      fs.renameSync(tmp, autosaveFile);
      lockGen = gen;
      return;
    }
    throw new Error("autosave.json kept changing while saving");
  }

  async function readAutosave() {
    try {
      return JSON.parse(await fsp.readFile(autosaveFile, "utf-8"));
    } catch {
      return {};
    }
  }

  async function saveNote({ ticketId, noteContent, isManual }) {
    if (typeof noteContent !== "string" || noteContent.length > MAX_NOTE_CHARS) {
      return { success: false, code: "too-large", error: "Note content exceeds size limit" };
    }
    await ensureDir();

    const timestamp = new Date().toISOString();
    const safeTicketId = sanitizeTicketId(ticketId);

    await withAutosaveLock(async () => {
      let data = {};
      try {
        data = JSON.parse(await fsp.readFile(autosaveFile, "utf-8"));
      } catch (e) {
        if (e.code !== "ENOENT") {
          // Corrupt file (truncated write, disk error): keep it so it can be recovered by hand.
          const corruptPath = `${autosaveFile}.corrupt-${timestamp.replace(/[:.]/g, "-")}`;
          await fsp.rename(autosaveFile, corruptPath).catch(() => {});
          console.error("[NoteBackup] Corrupt autosave.json preserved at", corruptPath, e);
        }
      }
      data[safeTicketId] = { content: noteContent, updatedAt: timestamp };
      await writeAutosaveAtomic(data);
    });

    // A manual save also writes a timestamped snapshot file.
    if (isManual) {
      const historyDir = path.join(dir, safeTicketId);
      await fsp.mkdir(historyDir, { recursive: true });
      await fsp.writeFile(path.join(historyDir, `${timestamp.replace(/[:.]/g, "-")}.html`), noteContent, "utf-8");
    }

    return { success: true, timestamp, ticketId: safeTicketId };
  }

  // The same draft write as saveNote, done in one go without waiting. Used when
  // the window is closing: the app can exit before an awaited write finishes.
  function saveNoteSync({ ticketId, noteContent }) {
    if (typeof noteContent !== "string" || noteContent.length > MAX_NOTE_CHARS) {
      return { success: false, code: "too-large", error: "Note content exceeds size limit" };
    }
    fs.mkdirSync(dir, { recursive: true });
    const timestamp = new Date().toISOString();
    const safeTicketId = sanitizeTicketId(ticketId);
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(autosaveFile, "utf-8"));
    } catch (e) {
      if (e.code !== "ENOENT") {
        const corruptPath = `${autosaveFile}.corrupt-${timestamp.replace(/[:.]/g, "-")}`;
        try { fs.renameSync(autosaveFile, corruptPath); } catch { /* keep going with a new file */ }
        console.error("[NoteBackup] Corrupt autosave.json preserved at", corruptPath, e);
      }
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) data = {};
    data[safeTicketId] = { content: noteContent, updatedAt: timestamp };
    const tmp = autosaveFile + ".close.tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
    fs.renameSync(tmp, autosaveFile);
    syncTouched.push(safeTicketId);
    return { success: true, timestamp, ticketId: safeTicketId };
  }

  // Read-modify-write of the drafts under the write lock. fn gets the current
  // drafts object and returns the one to save.
  async function updateAutosave(fn) {
    await ensureDir();
    return withAutosaveLock(async () => {
      const data = await readAutosave();
      const next = fn(typeof data === "object" && data !== null && !Array.isArray(data) ? data : {});
      await writeAutosaveAtomic(next);
    });
  }

  async function loadAutosave() {
    await ensureDir();
    return readAutosave();
  }

  async function getHistory(ticketId) {
    const historyDir = path.join(dir, sanitizeTicketId(ticketId));
    try {
      const files = (await fsp.readdir(historyDir)).filter(isSnapshotFile).sort().reverse();
      return await Promise.all(files.map(async (f) => ({
        filename: f,
        content: await fsp.readFile(path.join(historyDir, f), "utf-8"),
      })));
    } catch {
      return [];
    }
  }

  // Every ticket with a draft or snapshots, with the time it last changed.
  async function getAllTickets() {
    await ensureDir();
    const entries = [];
    const seen = new Set();

    for (const [ticketId, info] of Object.entries(await readAutosave())) {
      const safeId = sanitizeTicketId(ticketId);
      if (seen.has(safeId)) continue;
      seen.add(safeId);
      entries.push({ ticketId: safeId, updatedAt: info.updatedAt, source: "autosave" });
    }

    try {
      const dirs = (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
      for (const name of dirs) {
        const safeDir = sanitizeTicketId(name);
        if (seen.has(safeDir)) continue;
        seen.add(safeDir);
        // Newest snapshot's mtime, so history-only tickets can show a date.
        let updatedAt = null;
        try {
          let latestMs = 0;
          for (const f of await fsp.readdir(path.join(dir, safeDir))) {
            if (!isSnapshotFile(f)) continue;
            try {
              const st = await fsp.stat(path.join(dir, safeDir, f));
              if (st.mtimeMs > latestMs) {
                latestMs = st.mtimeMs;
                updatedAt = new Date(st.mtimeMs).toISOString();
              }
            } catch { /* skip unreadable file */ }
          }
        } catch { /* folder unreadable */ }
        entries.push({ ticketId: safeDir, updatedAt, source: "history" });
      }
    } catch { /* folder missing */ }

    return entries;
  }

  async function deleteAutosave(ticketId) {
    const safeTicketId = sanitizeTicketId(ticketId);
    await withAutosaveLock(async () => {
      try {
        const data = JSON.parse(await fsp.readFile(autosaveFile, "utf-8"));
        delete data[safeTicketId];
        await writeAutosaveAtomic(data);
      } catch { /* nothing to delete */ }
    });
    return { success: true };
  }

  // Deletes a ticket's draft and all of its snapshots.
  async function deleteTicket(ticketId) {
    const safeTicketId = sanitizeTicketId(ticketId);
    await deleteAutosave(safeTicketId);
    try {
      await fsp.rm(path.join(dir, safeTicketId), { recursive: true, force: true });
    } catch { /* folder missing */ }
    return { success: true };
  }

  // Searches every draft and snapshot for the words in the query (all of them, in any
  // order, in the note text or the ticket ID). Gives one result per ticket: its newest
  // matching version, how many versions matched, newest ticket first.
  async function searchNotes(query) {
    const terms = searchTerms(query);
    if (terms.length === 0) return [];

    const byTicket = new Map();
    function add(safeId, kind, preview, updatedAt, filename) {
      const ms = Date.parse(updatedAt) || 0;
      const cur = byTicket.get(safeId);
      if (!cur) {
        byTicket.set(safeId, { ticketId: safeId, kind, filename: filename || null, preview, updatedAt: updatedAt || null, matches: 1, ms });
        return;
      }
      cur.matches++;
      if (ms > cur.ms) Object.assign(cur, { kind, filename: filename || null, preview, updatedAt: updatedAt || null, ms });
    }

    // 1. Drafts. Wait for any in-flight write to settle before reading.
    await autosaveQueue.catch(() => {});
    for (const [ticketId, info] of Object.entries(await readAutosave())) {
      const safeId = sanitizeTicketId(ticketId);
      const preview = termPreview(stripHtml(info.content), terms, safeId.toLowerCase());
      if (preview !== null) add(safeId, "draft", preview, info.updatedAt);
    }

    // 2. Every snapshot file.
    try {
      const dirs = (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
      for (const name of dirs) {
        const safeId = sanitizeTicketId(name);
        const ticketDir = path.join(dir, name);
        try {
          const files = (await fsp.readdir(ticketDir)).filter(isSnapshotFile);
          for (const file of files) {
            try {
              const text = stripHtml(await fsp.readFile(path.join(ticketDir, file), "utf-8"));
              const preview = termPreview(text, terms, safeId.toLowerCase());
              if (preview === null) continue;
              const fileTime = new Date((await fsp.stat(path.join(ticketDir, file))).mtimeMs).toISOString();
              add(safeId, "snapshot", preview, fileTime, file);
            } catch { /* skip unreadable file */ }
          }
        } catch { /* folder unreadable */ }
      }
    } catch { /* folder missing */ }

    return [...byTicket.values()]
      .sort((a, b) => b.ms - a.ms)
      .slice(0, MAX_SEARCH_RESULTS)
      .map((r) => ({ ticketId: r.ticketId, kind: r.kind, filename: r.filename, preview: r.preview, updatedAt: r.updatedAt, matches: r.matches }));
  }

  // Total size of the folder and its ticket subfolders.
  async function getSize() {
    await ensureDir();
    let totalBytes = 0;
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        try {
          for (const file of await fsp.readdir(entryPath)) {
            try { totalBytes += (await fsp.stat(path.join(entryPath, file))).size; } catch { /* skip */ }
          }
        } catch { /* skip unreadable folder */ }
      } else {
        try { totalBytes += (await fsp.stat(entryPath)).size; } catch { /* skip */ }
      }
    }
    return { totalBytes, totalMb: Math.round((totalBytes / (1024 * 1024)) * 10) / 10 };
  }

  // Deletes snapshots older than retentionDays, then empty ticket folders, then
  // old drafts that have no snapshots left. 0 keeps everything.
  async function cleanup(retentionDays) {
    if (!retentionDays) return { skipped: true };
    await ensureDir();
    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    let deletedFiles = 0;
    let deletedDirs = 0;
    let prunedAutosaves = 0;

    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const ticketDir = path.join(dir, entry.name);
        for (const file of await fsp.readdir(ticketDir)) {
          if (!isSnapshotFile(file)) continue;
          const filePath = path.join(ticketDir, file);
          try {
            if ((await fsp.stat(filePath)).mtimeMs < cutoff) {
              await fsp.unlink(filePath);
              deletedFiles++;
            }
          } catch { /* skip files we can't stat/delete */ }
        }
        if ((await fsp.readdir(ticketDir)).length === 0) {
          try {
            await fsp.rmdir(ticketDir);
            deletedDirs++;
          } catch (e) {
            if (e.code !== "ENOTEMPTY") throw e;
          }
        }
      } catch { /* skip a locked folder, keep cleaning the rest */ }
    }

    await withAutosaveLock(async () => {
      try {
        const data = JSON.parse(await fsp.readFile(autosaveFile, "utf-8"));
        let changed = false;
        for (const [ticketId, info] of Object.entries(data)) {
          // importedAt: brought over from ConnectWise Manage++ (legacy-import.js),
          // which keeps the note's own date but starts its retention afresh.
          const lastTouched = Math.max(new Date(info.updatedAt || 0).getTime() || 0,
            new Date(info.importedAt || 0).getTime() || 0);
          if (lastTouched >= cutoff) continue;
          let hasHistory = false;
          try {
            hasHistory = (await fsp.readdir(path.join(dir, ticketId))).some(isSnapshotFile);
          } catch { /* no history folder */ }
          if (!hasHistory) {
            delete data[ticketId];
            prunedAutosaves++;
            changed = true;
          }
        }
        if (changed) await writeAutosaveAtomic(data);
      } catch (e) {
        if (e.code !== "ENOENT") console.error("[NoteBackup] Error pruning autosaves:", e);
      }
    });

    return { deletedFiles, deletedDirs, prunedAutosaves };
  }

  // Synchronous, because it runs while the window is closing.
  function saveEditorStateSync(state) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(editorStateFile, JSON.stringify({ blankAtClose: !!(state && state.blankAtClose) }), "utf-8");
  }

  async function loadEditorState() {
    try {
      return JSON.parse(await fsp.readFile(editorStateFile, "utf-8"));
    } catch {
      return null;
    }
  }

  return {
    dir,
    saveNote,
    loadAutosave,
    updateAutosave,
    getHistory,
    getAllTickets,
    deleteAutosave,
    deleteTicket,
    searchNotes,
    getSize,
    cleanup,
    saveEditorStateSync,
    saveNoteSync,
    loadEditorState,
  };
}

// Copies a picture from a site's note editor into a note as a data: address,
// for pictures the page itself couldn't copy (renderer.js tries the signed-in
// page first). No cookies are sent, so this only gets pictures anyone with the
// link can load, such as signed attachment links. Only http(s), only common
// bitmap formats (no SVG), at most MAX_IMAGE_BYTES.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 15 * 1000;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"];

async function fetchImageAsDataUrl(url, fetchImpl) {
  let parsed;
  try { parsed = new URL(String(url || "")); } catch { return { error: "not a link" }; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { error: "not a web link" };
  const doFetch = fetchImpl || fetch;
  let resp;
  try {
    resp = await doFetch(parsed.href, { redirect: "follow", credentials: "omit", signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS), maxBytes: MAX_IMAGE_BYTES + 1 });
  } catch (err) {
    return { error: "could not download: " + (err && err.message ? err.message : String(err)) };
  }
  if (!resp || !resp.ok) return { error: "download refused (" + (resp ? resp.status : "no answer") + ")" };
  const type = String(resp.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES.includes(type)) return { error: "not a picture" };
  const declared = Number(resp.headers.get("content-length"));
  if (declared > MAX_IMAGE_BYTES) return { error: "picture too large" };
  let buf;
  try { buf = Buffer.from(await resp.arrayBuffer()); } catch { return { error: "download cut off" }; }
  if (buf.length === 0) return { error: "empty picture" };
  if (buf.length > MAX_IMAGE_BYTES) return { error: "picture too large" };
  return { dataUrl: "data:" + type + ";base64," + buf.toString("base64") };
}

module.exports = {

  defaultSettings: {
    backupRetentionDays: 7,
    signatureHtml: "",
    ticketSortField: "lastUpdated",
    ticketSortDirection: "desc",
    noteTemplates: [],
    liveSyncEnabled: true,
    snapshotThreshold: 5,
    backupStorageWarningMb: 100,
    noteStripEnabled: true,
    noteStripPatterns: [],
    noteRichSyncEnabled: true,
  },

  validateSettings: function (s) {
    if (s.backupRetentionDays !== undefined &&
      (typeof s.backupRetentionDays !== "number" || s.backupRetentionDays < 0 || s.backupRetentionDays > 365)) return false;
    if (s.signatureHtml !== undefined && (typeof s.signatureHtml !== "string" || s.signatureHtml.length > 100000)) return false;
    if (s.ticketSortField !== undefined && !["lastUpdated", "ticketNumber"].includes(s.ticketSortField)) return false;
    if (s.ticketSortDirection !== undefined && !["asc", "desc"].includes(s.ticketSortDirection)) return false;
    if (s.liveSyncEnabled !== undefined && typeof s.liveSyncEnabled !== "boolean") return false;
    if (s.snapshotThreshold !== undefined &&
      (typeof s.snapshotThreshold !== "number" || s.snapshotThreshold < 1 || s.snapshotThreshold > 9999)) return false;
    if (s.backupStorageWarningMb !== undefined &&
      (typeof s.backupStorageWarningMb !== "number" || s.backupStorageWarningMb < 0 || s.backupStorageWarningMb > 100000)) return false;
    if (s.noteStripEnabled !== undefined && typeof s.noteStripEnabled !== "boolean") return false;
    if (s.noteRichSyncEnabled !== undefined && typeof s.noteRichSyncEnabled !== "boolean") return false;
    if (s.noteStripPatterns !== undefined) {
      if (!Array.isArray(s.noteStripPatterns) || s.noteStripPatterns.length > 100) return false;
      if (s.noteStripPatterns.some((p) => typeof p !== "string" || p.length > 500)) return false;
    }
    if (s.noteTemplates !== undefined) {
      if (!Array.isArray(s.noteTemplates) || s.noteTemplates.length > 50) return false;
      for (const tmpl of s.noteTemplates) {
        if (typeof tmpl !== "object" || tmpl === null || Array.isArray(tmpl)) return false;
        if (typeof tmpl.name !== "string" || tmpl.name.length === 0 || tmpl.name.length > 100) return false;
        if (typeof tmpl.content !== "string" || tmpl.content.length > 10000) return false;
      }
    }
    return true;
  },

  sanitizeTicketId,
  createNoteStore,
  fetchImageAsDataUrl,

  init: function (api) {
    const electron = require("electron");
    const store = createNoteStore(path.join(electron.app.getPath("userData"), "note-backups"));

    api.handle("save-note", async function (data) {
      const result = await store.saveNote(data || {});
      if (result.success) api.emit("note:saved", { ticketId: result.ticketId, timestamp: result.timestamp });
      return result;
    });
    api.handle("load-autosave", () => store.loadAutosave());
    api.handle("get-history", (ticketId) => store.getHistory(ticketId));
    api.handle("get-all-tickets", () => store.getAllTickets());
    api.handle("delete-autosave", (ticketId) => store.deleteAutosave(ticketId));
    api.handle("delete-ticket", (ticketId) => store.deleteTicket(ticketId));
    api.handle("search-notes", (query) => store.searchNotes(query));
    api.handle("check-backup-size", async function () {
      try { return await store.getSize(); } catch (err) { return { error: err.message || String(err) }; }
    });
    api.handle("load-editor-state", () => store.loadEditorState());
    // App 0.9.0+: through Chromium (Windows proxy and certificates); older apps use Node's fetch.
    api.handle("fetch-image", (url) => fetchImageAsDataUrl(url,
      (u, init) => (typeof api.fetch === "function" ? api.fetch(u, init) : fetch(u, init))));
    api.handle("open-backup-folder", async function () {
      await fsp.mkdir(store.dir, { recursive: true });
      const err = await electron.shell.openPath(store.dir);
      return err ? { success: false, error: err } : { success: true };
    });

    api.onMessage("save-note-now", function (data) {
      try {
        const result = store.saveNoteSync(data || {});
        if (!result.success) console.error("[NoteBackup] Note not saved at close:", result.error);
      } catch (e) {
        console.error("[NoteBackup] Error saving the note at close:", e);
      }
    });

    api.onMessage("save-editor-state", function (state) {
      try { store.saveEditorStateSync(state); } catch (e) {
        console.error("[NoteBackup] Error saving editor state:", e);
      }
    });

    // Saved notes as an option in Settings → General → Export Settings (app 0.8.13+).
    if (typeof api.registerTransferData === "function") {
      api.registerTransferData({
        label: "Saved notes",
        exportData: () => exportNotes(store),
        importData: (data) => importNotes(store, data),
      });
    }

    // Notes from ConnectWise Manage++, if it was used on this computer. Runs
    // before the startup cleanup so the two don't touch the folder at once.
    let legacyImportResult = null;
    let legacyImportShown = false;
    const legacyImport = (async function () {
      try {
        legacyImportResult = await importLegacyNotes(electron.app.getPath("appData"), store);
        for (const r of legacyImportResult) {
          if (r.error) api.log(`Could not import notes from ${r.source}: ${r.error}`);
          else if (r.drafts || r.draftsAsSnapshots || r.snapshots) {
            api.log(`Imported ${r.drafts} draft(s), ${r.draftsAsSnapshots} draft(s) as snapshots and ` +
              `${r.snapshots} snapshot(s) for ${r.tickets} ticket(s) from ${r.source}`);
          }
        }
      } catch (err) {
        console.error("[NoteBackup] Legacy note import failed:", err);
        legacyImportResult = [];
      }
    }());

    // The Notes tab asks once per launch, to tell the person what came across.
    api.handle("legacy-import-result", async function () {
      await legacyImport;
      if (legacyImportShown) return [];
      legacyImportShown = true;
      return legacyImportResult || [];
    });

    // Clean up old snapshots shortly after startup, once settings have settled.
    setTimeout(async function () {
      await legacyImport;
      const days = api.getSettings().backupRetentionDays;
      const retentionDays = typeof days === "number" ? days : 7;
      try {
        const result = await store.cleanup(retentionDays);
        if (result.skipped) {
          api.log("Retention set to 0 (keep forever), skipping cleanup");
        } else if (result.deletedFiles || result.deletedDirs || result.prunedAutosaves) {
          api.log(`Removed ${result.deletedFiles} old snapshot(s), ${result.deletedDirs} empty folder(s), ` +
            `${result.prunedAutosaves} stale draft(s) (older than ${retentionDays} days)`);
        }
      } catch (err) {
        console.error("[NoteBackup] Cleanup failed:", err);
      }
    }, 2000);
  },
};
