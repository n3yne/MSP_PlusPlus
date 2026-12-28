"use strict";

// Work Queue plugin, main process: its settings, and the saved order and
// check-offs in queue.json in the plugin's data folder. The tickets are read
// by the site plugins (their ticketQueue adapter part, e.g. the Freshservice
// REST API); the ranking and the side panel tab are renderer.js.

const path = require("path");
const { readJson, writeJson } = require("./safe-json");
const store = require("./store");

const MAX_INSTRUCTIONS = 1000;

module.exports = {
  defaultSettings: {
    workQueueAiDescriptions: true,
    workQueueAiInstructions: "",
  },

  validateSettings: function (s) {
    if (s.workQueueAiDescriptions !== undefined && typeof s.workQueueAiDescriptions !== "boolean") return false;
    const text = s.workQueueAiInstructions;
    if (text !== undefined && (typeof text !== "string" || text.length > MAX_INSTRUCTIONS)) return false;
    return true;
  },

  init: function (api) {
    const file = path.join(api.getDataPath(), "queue.json");

    function read() {
      const valid = (v) => v && typeof v === "object" && !Array.isArray(v);
      const res = readJson(file, valid, (...m) => api.log(...m));
      return store.sanitizeStore(res.value);
    }

    function write(data) {
      try {
        writeJson(file, JSON.stringify(data, null, 2));
        return true;
      } catch (err) {
        api.log("Couldn't save the work queue:", err.message);
        return false;
      }
    }

    api.handle("load", async function () {
      return read();
    });

    api.handle("save", async function (data) {
      if (!write(store.sanitizeStore(data))) return { ok: false, error: "Couldn't save your queue to disk." };
      return { ok: true };
    });

    // Settings > Export Settings (app 0.9.2+). Only there: on an older app the
    // import would run under the open window, which would save over it.
    if (api.transferAtStart === true) {
      api.registerTransferData({
        label: "Work Queue order",
        applyAtStart: true,
        onByDefault: true,
        exportData: () => store.exportData(read()),
        importData: async (data) => {
          const res = store.importData(read(), data);
          if (!write(res.store)) throw new Error("it couldn't be saved to disk.");
          return res.message;
        },
      });
    }
  },
};
