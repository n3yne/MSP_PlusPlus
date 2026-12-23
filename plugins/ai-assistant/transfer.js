"use strict";

// AI Assistant chats in Settings → Export Settings (app 0.9.2+).
//
// Import adds chats this PC doesn't have (by id). Open ones that don't fit in
// the tabs go to History, and old closed ones are dated now, so the Keep closed
// chats setting doesn't delete them straight away. Attachments aren't saved
// with chats, so only their names come across.

const DATA_VERSION = 1;

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// Throws for a part of a file this version can't use.
function checkData(data) {
  if (!isPlainObject(data) || typeof data.version !== "number") throw new Error("that part of the file isn't readable.");
  if (data.version > DATA_VERSION) throw new Error("it was exported by a newer version of this plugin. Update it on this PC and try again.");
}

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s");
}

function exportData(store) {
  return { version: DATA_VERSION, chats: store.chats.filter((c) => c.messages.length) };
}

// lib is the chat-list helpers in renderer.js. Returns { store, message }.
function merge(here, imported, lib, keepDays, now) {
  checkData(imported);
  const at = now || Date.now();
  const stamp = new Date(at).toISOString();
  const theirs = lib.sanitizeStore({ chats: imported.chats }).chats;
  const ids = new Set(here.chats.map((c) => c.id));
  let openRoom = lib.MAX_OPEN_CHATS - here.chats.filter((c) => !c.closedAt).length;
  let closedRoom = lib.MAX_CLOSED_CHATS - here.chats.filter((c) => c.closedAt).length;
  const added = [];
  let skipped = 0;
  for (const chat of theirs) {
    if (ids.has(chat.id) || !chat.messages.length) continue;
    if (!chat.closedAt && openRoom > 0) {
      openRoom--;
      added.push(chat);
    } else if (keepDays > 0 && closedRoom > 0) {
      closedRoom--;
      const closed = Date.parse(chat.closedAt);
      const recent = closed >= at - keepDays * 24 * 60 * 60 * 1000;
      added.push(Object.assign({}, chat, { closedAt: recent ? chat.closedAt : stamp }));
    } else {
      skipped++;
    }
  }
  const store = lib.sanitizeStore({ activeId: here.activeId, chats: here.chats.concat(added) });
  let message = added.length ? "AI Assistant chats: added " + plural(added.length, "chat") + "." : "AI Assistant chats: nothing new to add.";
  if (skipped) {
    message += " " + plural(skipped, "closed chat") + " left out, " +
      (keepDays > 0 ? "because History is full." : "because Keep closed chats is set to not keep them.");
  }
  return { store, message };
}

module.exports = { exportData, merge, DATA_VERSION };
