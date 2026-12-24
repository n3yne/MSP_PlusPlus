"use strict";

// AI Assistant plugin, main process: the prompt settings, and the saved chats
// (chats.json in the plugin's data folder). The chat itself lives in
// renderer.js, which also holds the pure chat-list helpers used here.

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const lib = require("./renderer.js");
const transfer = require("./transfer");

const MAX_INSTRUCTIONS = 2000;

module.exports = {
  defaultSettings: {
    // Tells the AI to use only the data MSP++ sends, not its own memory or
    // other data it can reach about the agent (for example Copilot's).
    aiAssistantOnlyProvidedData: false,
    // The agent's own extra instructions, added to every prompt.
    aiAssistantInstructions: "",
    // Days a closed chat stays in the history list (0: closing deletes it).
    aiAssistantKeepDays: lib.DEFAULT_KEEP_DAYS,
    // Let the agent attach files (and paste or drop them) to a question.
    aiAssistantAttachments: true,
    // Let the AI search the web for error codes and fixes (off until the agent
    // turns it on; each chat then has a 🌐 button).
    aiAssistantWebSearch: false,
  },

  validateSettings: function (s) {
    if (s.aiAssistantOnlyProvidedData !== undefined && typeof s.aiAssistantOnlyProvidedData !== "boolean") return false;
    if (s.aiAssistantInstructions !== undefined &&
      (typeof s.aiAssistantInstructions !== "string" || s.aiAssistantInstructions.length > MAX_INSTRUCTIONS)) return false;
    if (s.aiAssistantAttachments !== undefined && typeof s.aiAssistantAttachments !== "boolean") return false;
    if (s.aiAssistantWebSearch !== undefined && typeof s.aiAssistantWebSearch !== "boolean") return false;
    if (s.aiAssistantKeepDays !== undefined && !lib.KEEP_DAYS_CHOICES.includes(s.aiAssistantKeepDays)) return false;
    return true;
  },

  init: function (api) {
    const file = path.join(api.getDataPath(), "chats.json");

    function keepDays() {
      const s = (api.getSettings && api.getSettings()) || {};
      return lib.KEEP_DAYS_CHOICES.includes(s.aiAssistantKeepDays) ? s.aiAssistantKeepDays : lib.DEFAULT_KEEP_DAYS;
    }

    function clean(data) {
      return lib.pruneStore(lib.sanitizeStore(data), keepDays(), Date.now());
    }

    function readSync() {
      try {
        return { ok: true, store: clean(JSON.parse(fs.readFileSync(file, "utf-8"))) };
      } catch (e) {
        if (e.code === "ENOENT") return { ok: true, store: lib.sanitizeStore(null) };
        const corrupt = file + ".corrupt-" + new Date().toISOString().replace(/[:.]/g, "-");
        try { fs.renameSync(file, corrupt); } catch { /* start again with no chats */ }
        api.log("chats.json couldn't be read; kept a copy at", corrupt);
        return { ok: true, store: lib.sanitizeStore(null), recovered: true };
      }
    }

    // Each save gets a number; one a later save has overtaken is dropped
    // instead of being renamed over the newer file (as in Recent Tickets).
    let writing = Promise.resolve(true);
    let saveGen = 0;
    function writeAsync(store) {
      const gen = ++saveGen;
      const result = writing.then(async function () {
        if (gen !== saveGen) return true;
        const tmp = file + ".tmp";
        await fsp.writeFile(tmp, JSON.stringify(store), "utf-8");
        if (gen !== saveGen) {
          try { await fsp.unlink(tmp); } catch { /* already gone */ }
          return true;
        }
        fs.renameSync(tmp, file);
        return true;
      }).catch(function (err) { api.log("Couldn't save AI Assistant chats:", err.message); return false; });
      writing = result;
      return result;
    }

    api.handle("load", async function () {
      return readSync();
    });

    // Settings > Export Settings (app 0.9.2+). Only there: on an older app the
    // import would run under the open window, which would save over it.
    if (api.transferAtStart === true) {
      api.registerTransferData({
        label: "AI Assistant chats",
        applyAtStart: true,
        onByDefault: false,
        exportData: () => transfer.exportData(readSync().store),
        importData: async (data) => {
          const merged = transfer.merge(readSync().store, data, lib, keepDays());
          if (!(await writeAsync(merged.store))) throw new Error("they couldn't be saved to disk.");
          return merged.message;
        },
      });
    }

    api.handle("save", async function (data) {
      const store = clean(data);
      if (!(await writeAsync(store))) return { ok: false, error: "Couldn't save the AI Assistant chats to disk." };
      return { ok: true, count: store.chats.length };
    });

    // Sent while the window closes, when an awaited reply may never arrive.
    api.onMessage("save-sync", function (data) {
      saveGen++;
      try {
        const tmp = file + ".close.tmp";
        fs.writeFileSync(tmp, JSON.stringify(clean(data)), "utf-8");
        fs.renameSync(tmp, file);
      } catch (err) {
        api.log("Couldn't save AI Assistant chats on close:", err.message);
      }
    });
  },

  MAX_INSTRUCTIONS,
};
