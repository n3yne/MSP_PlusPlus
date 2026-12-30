"use strict";

// Which window may call each sensitive IPC channel. The preload script exposes
// every channel to every app window (main, Settings, pop-outs), and a pop-out
// holds a tab's page content, so the main process checks the sender itself.
// "main" is the main window, "settings" the Settings window; pop-out windows
// (child-window.js) only ever load settings, so they appear nowhere here.

const SENDERS = Object.freeze({
  "save-settings": ["main", "settings"],
  "export-settings": ["settings"],
  "import-settings": ["settings"],
  "import-settings-cancel": ["settings"],
  "backup-generate-password": ["settings"],
  "backup-copy-password": ["settings"],
  "clear-site-permissions": ["settings"],
  "copy-diagnostics": ["settings"],
  "download-app-update": ["main", "settings"],
  "install-app-update": ["main", "settings"],
  "open-in-new-window": ["main"],
  "sounds-list": ["main", "settings"],
  "sounds-read": ["main", "settings"],
  "sounds-pick": ["settings"],
  "sounds-add": ["settings"],
  "sounds-rename": ["settings"],
  "sounds-remove": ["settings"],
  "app-links-set": ["settings"],
  "app-links-choose": ["settings"],
  "repository-add": ["settings"],
  "repository-remove": ["settings"],
  "repository-accept-key": ["settings"],
  "repository-install": ["settings"],
});

// kind: "main", "settings" or null (any other sender).
function senderAllowed(channel, kind) {
  const allowed = SENDERS[channel];
  return Array.isArray(allowed) && typeof kind === "string" && allowed.includes(kind);
}

const warned = new Set();

// Logs a refusal once per channel (a warning, not an error: the smoke test fails on log errors).
function noteRefused(channel, logger = console) {
  if (warned.has(channel)) return;
  warned.add(channel);
  try { logger.warn("[IPC] Refused " + channel + " from another window"); } catch { /* ignore */ }
}

module.exports = { SENDERS, senderAllowed, noteRefused };
