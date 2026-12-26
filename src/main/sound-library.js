// Sound files the person added for notifications (Settings > Notifications).
// They are copied into DATA/sounds as <id>.<ext>, listed in sounds.json. Files
// are only ever looked up by an id from that list, never by a name or path from
// a window. The 30 second limit is checked by the Settings window, which can
// decode audio.
"use strict";

const crypto = require("crypto");
const path = require("path");
const fsp = require("fs").promises;
const safeFile = require("./safe-file");
const { isCustomId } = require("../shared/notification-sounds");

const EXTENSIONS = ["wav", "mp3", "m4a"];
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_SOUNDS = 50;
const MAX_NAME = 60;

const MESSAGES = {
  type: "Sounds must be WAV, MP3 or M4A files.",
  unplayable: "This file can’t be played. Try saving it as MP3 or a standard WAV.",
  size: "Sounds can be up to 5 MB.",
  count: "You can add up to " + MAX_SOUNDS + " sounds. Remove one first.",
  total: "Added sounds can take up to 50 MB in total. Remove one first.",
  missing: "That sound is no longer there.",
};

function extensionOf(file) {
  return path.extname(String(file)).slice(1).toLowerCase();
}

// Checks the extension, size and first bytes. Returns an error message or "".
function inspect(bytes, ext) {
  if (!EXTENSIONS.includes(ext)) return MESSAGES.type;
  if (!bytes || bytes.length > MAX_FILE_BYTES) return MESSAGES.size;
  if (bytes.length < 12) return MESSAGES.unplayable;
  const at = (from, to) => bytes.toString("latin1", from, to);
  const ok = ext === "wav" ? at(0, 4) === "RIFF" && at(8, 12) === "WAVE"
    : ext === "m4a" ? at(4, 8) === "ftyp"
      // An ID3 tag, or an MPEG audio frame: 11 sync bits and a layer.
      : at(0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0);
  return ok ? "" : MESSAGES.unplayable;
}

function cleanName(name) {
  // eslint-disable-next-line no-control-regex
  return String(name || "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NAME).trim();
}

function validEntry(e) {
  return Boolean(e) && isCustomId(e.id) && EXTENSIONS.includes(e.ext) &&
    typeof e.name === "string" && Number.isFinite(e.size);
}

function createSoundLibrary(dir) {
  const indexFile = path.join(dir, "sounds.json");
  const fileOf = (e) => path.join(dir, e.id + "." + e.ext);
  let queue = Promise.resolve();

  // Changes run one at a time, so two can't overwrite each other's list.
  function serially(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function readIndex() {
    const { value } = await safeFile.readJsonFile(indexFile);
    const sounds = value && Array.isArray(value.sounds) ? value.sounds : [];
    return sounds.filter(validEntry);
  }

  async function writeIndex(sounds) {
    await safeFile.writeJsonWithBackup(indexFile, { version: 1, sounds });
  }

  async function exists(e) {
    try { await fsp.access(fileOf(e)); return true; } catch { return false; }
  }

  // [{ id, name, ext, size }]; a listed file that is missing is left out.
  async function list() {
    const sounds = await readIndex();
    const present = await Promise.all(sounds.map(exists));
    return sounds.filter((_, i) => present[i]);
  }

  async function read(id) {
    const entry = (await readIndex()).find((e) => e.id === id);
    if (!entry) return null;
    try { return await fsp.readFile(fileOf(entry)); } catch { return null; }
  }

  // Resolves to { sound } or { error }.
  function add(bytes, name, ext) {
    return serially(async () => {
      const problem = inspect(bytes, ext);
      if (problem) return { error: problem };
      const sounds = await list();
      if (sounds.length >= MAX_SOUNDS) return { error: MESSAGES.count };
      if (sounds.reduce((sum, e) => sum + e.size, 0) + bytes.length > MAX_TOTAL_BYTES) return { error: MESSAGES.total };
      const sound = {
        id: "custom-" + crypto.randomBytes(8).toString("hex"),
        name: cleanName(name) || "Sound",
        ext,
        size: bytes.length,
      };
      await safeFile.writeFileAtomic(fileOf(sound), bytes);
      await writeIndex(sounds.concat(sound));
      return { sound };
    });
  }

  function rename(id, name) {
    return serially(async () => {
      const sounds = await readIndex();
      const entry = sounds.find((e) => e.id === id);
      if (!entry) return { error: MESSAGES.missing };
      entry.name = cleanName(name) || entry.name;
      await writeIndex(sounds);
      return { sound: entry };
    });
  }

  function remove(id) {
    return serially(async () => {
      const sounds = await readIndex();
      const entry = sounds.find((e) => e.id === id);
      if (!entry) return { error: MESSAGES.missing };
      await writeIndex(sounds.filter((e) => e !== entry));
      try { await fsp.unlink(fileOf(entry)); } catch { /* already gone */ }
      return {};
    });
  }

  // Every added sound for a backup, as [{ id, name, ext, data }] (base64), and
  // the names of any that couldn't be read.
  async function exportAll() {
    const out = [];
    const unread = [];
    for (const e of await readIndex()) {
      const bytes = await read(e.id);
      if (bytes) out.push({ id: e.id, name: e.name, ext: e.ext, data: bytes.toString("base64") });
      else unread.push(e.name);
    }
    return { sounds: out, unread };
  }

  // Adds a backup's sounds, keeping their ids so the choices still match. One
  // already here is left as it is. Resolves to { added, failed: [{ name, error }] }.
  function importAll(entries) {
    return serially(async () => {
      let sounds = await list();
      let added = 0;
      const failed = [];
      for (const entry of Array.isArray(entries) ? entries : []) {
        if (!entry || !isCustomId(entry.id) || sounds.some((e) => e.id === entry.id)) continue;
        const bytes = Buffer.from(String(entry.data || ""), "base64");
        const name = cleanName(entry.name) || "Sound";
        let error = inspect(bytes, entry.ext);
        if (!error && sounds.length >= MAX_SOUNDS) error = MESSAGES.count;
        if (!error && sounds.reduce((sum, e) => sum + e.size, 0) + bytes.length > MAX_TOTAL_BYTES) error = MESSAGES.total;
        if (!error) {
          const sound = { id: entry.id, name, ext: entry.ext, size: bytes.length };
          try {
            await safeFile.writeFileAtomic(fileOf(sound), bytes);
            await writeIndex(sounds.concat(sound));
            sounds = sounds.concat(sound);
            added++;
          } catch (e) {
            error = "It couldn’t be saved: " + e.message;
          }
        }
        if (error) failed.push({ name, error });
      }
      return { added, failed };
    });
  }

  return { list, read, add, rename, remove, exportAll, importAll };
}

// The lines to show after importAll.
function describeImport({ added, failed }) {
  const lines = [];
  if (added) lines.push("Added " + added + (added === 1 ? " notification sound." : " notification sounds."));
  for (const f of failed) lines.push("Couldn't add the sound " + f.name + ": " + f.error);
  return lines;
}

module.exports = {
  createSoundLibrary, describeImport, inspect, cleanName, extensionOf,
  EXTENSIONS, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MAX_SOUNDS, MESSAGES,
};
