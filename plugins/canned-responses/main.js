"use strict";

// Canned Responses plugin: settings only. The side panel tab is renderer.js and
// the editor is settings.js; both read cannedResponses.

const MAX_RESPONSES = 200;
const MAX_TITLE = 100;
const MAX_BODY = 10000;
const MAX_CATEGORY = 50;
const MAX_NAME = 100;
const MIN_TRIGGER = 2;
const MAX_TRIGGER = 30;

function isResponse(r) {
  if (typeof r !== "object" || r === null || Array.isArray(r)) return false;
  if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > 50) return false;
  if (typeof r.title !== "string" || !r.title.trim() || r.title.length > MAX_TITLE) return false;
  if (typeof r.body !== "string" || r.body.length > MAX_BODY) return false;
  if (r.category !== undefined && (typeof r.category !== "string" || r.category.length > MAX_CATEGORY)) return false;
  if (r.trigger !== undefined) {
    if (typeof r.trigger !== "string" || r.trigger.length < MIN_TRIGGER || r.trigger.length > MAX_TRIGGER || /\s/.test(r.trigger)) return false;
  }
  return true;
}

// Triggers must be unique (ignoring case) and none may be the start of another,
// or the shorter one would expand before the longer one could be typed.
function triggersConflict(list) {
  const seen = [];
  for (const r of list) {
    if (!r.trigger) continue;
    const t = r.trigger.toLowerCase();
    if (seen.some((o) => o === t || o.startsWith(t) || t.startsWith(o))) return true;
    seen.push(t);
  }
  return false;
}

// The text expander's watcher runs in this isolated world of the page (not the
// page's own world 0, nor Electron's preload world 999). The page can't see
// its variables (the trigger list and the secret token) or call its console,
// so it can't read your responses or fake a typed trigger.
const WATCHER_WORLD = 4243;
const MAX_WATCHER_CODE = 200000;

module.exports = {
  // Runs the watcher script in an isolated world of one browser tab.
  init(api) {
    const { webContents } = require("electron");
    api.handle("inject-watcher", async (d) => {
      const id = d && Number(d.webContentsId);
      const code = d && d.code;
      if (!Number.isInteger(id) || id <= 0 || typeof code !== "string" || !code || code.length > MAX_WATCHER_CODE) return { ok: false };
      const wc = webContents.fromId(id);
      // Only <webview> tabs showing a web page, never MSP++'s own windows.
      if (!wc || wc.isDestroyed() || wc.getType() !== "webview" || !/^https?:/i.test(wc.getURL())) return { ok: false };
      await wc.executeJavaScriptInIsolatedWorld(WATCHER_WORLD, [{ code }], true);
      return { ok: true };
    });
  },

  defaultSettings: {
    cannedResponses: [],
    cannedResponsesAgentName: "",
    cannedResponsesExpander: true,
    cannedResponsesExpandAnywhere: false,
  },

  validateSettings: function (s) {
    if (s.cannedResponsesAgentName !== undefined) {
      if (typeof s.cannedResponsesAgentName !== "string" || s.cannedResponsesAgentName.length > MAX_NAME) return false;
    }
    if (s.cannedResponsesExpander !== undefined && typeof s.cannedResponsesExpander !== "boolean") return false;
    if (s.cannedResponsesExpandAnywhere !== undefined && typeof s.cannedResponsesExpandAnywhere !== "boolean") return false;
    if (s.cannedResponses !== undefined) {
      if (!Array.isArray(s.cannedResponses) || s.cannedResponses.length > MAX_RESPONSES) return false;
      const ids = new Set();
      for (const r of s.cannedResponses) {
        if (!isResponse(r) || ids.has(r.id)) return false;
        ids.add(r.id);
      }
      if (triggersConflict(s.cannedResponses)) return false;
    }
    return true;
  },

  // For the tests.
  MAX_RESPONSES,
  MAX_TITLE,
  MAX_BODY,
  MIN_TRIGGER,
  MAX_TRIGGER,
  triggersConflict,
  WATCHER_WORLD,
};
