// Note Backup plugin — main window renderer
//
// Adds the Notes tab to the side panel: a rich-text note editor bound to the
// ticket open in the active browser tab, with autosave, snapshots and history,
// note search, templates, a signature, and live sync with the note editor of the
// site open in the tab (Freshservice, ConnectWise Manage, … — whichever site plugin
// claims the page through pluginAPI.sites; see docs/sites.md). It also registers as the app's notes provider, so other plugins'
// pluginAPI.notes calls (AI Features, Solutions Chat) read and write this editor.
//
// Files on disk are handled by this plugin's main.js (see its handlers below).
(function () {
  "use strict";

  const api = window.pluginAPI;
  if (!api || !api.ui || typeof api.ui.addSidePanelTab !== "function") return;

  const PLUGIN_ID = "note-backup";
  // This script's own file:// URL, for loading strip.js from the same folder.
  const SCRIPT_SRC = (document.currentScript && document.currentScript.src) || "";

  // Note HTML comes from the clipboard, the site's own editor, backup files and
  // AI replies. It is cleaned down to plain formatting before it goes on screen
  // (safe-html.js), so a frame or other active content can never ride along.
  const sanitizeNoteHtml = window.SafeHtml.sanitize;

  // ==================== Main-process calls ====================
  const store = {
    // Rejects when the note was not written, so no caller can mistake a refused
    // save (a note over the size limit, a plugin error) for a saved note.
    saveNote: async (data) => {
      const result = await api.invoke(PLUGIN_ID, "save-note", data);
      if (!result || result.success !== true) {
        const err = new Error((result && result.error) || "The note could not be saved");
        err.code = (result && result.code) || "save-failed";
        throw err;
      }
      return result;
    },
    loadAutosave: () => api.invoke(PLUGIN_ID, "load-autosave"),
    getHistory: (ticketId) => api.invoke(PLUGIN_ID, "get-history", ticketId),
    getAllTickets: () => api.invoke(PLUGIN_ID, "get-all-tickets"),
    deleteAutosave: (ticketId) => api.invoke(PLUGIN_ID, "delete-autosave", ticketId),
    deleteTicket: (ticketId) => api.invoke(PLUGIN_ID, "delete-ticket", ticketId),
    searchNotes: (query) => api.invoke(PLUGIN_ID, "search-notes", query),
    checkBackupSize: () => api.invoke(PLUGIN_ID, "check-backup-size"),
    loadEditorState: () => api.invoke(PLUGIN_ID, "load-editor-state"),
    openBackupFolder: () => api.invoke(PLUGIN_ID, "open-backup-folder"),
    legacyImportResult: () => api.invoke(PLUGIN_ID, "legacy-import-result"),
  };

  // ==================== Panel DOM ====================
  const sidePanelTab = api.ui.addSidePanelTab({
    id: "notes",
    label: "Notes",
    icon: "📋",
    title: "Note Backup: draft and back up ticket notes",
    order: 10,
  });
  sidePanelTab.element.innerHTML = `
<div id="note-backup-content">
  <!-- Ticket ID -->
  <div class="form-group">
    <label for="ticket-id">Ticket / Reference ID</label>
    <div class="input-with-button">
      <input
        type="text"
        id="ticket-id"
        placeholder="e.g. SR-123456 or any label"
      />
      <button
        id="btn-grab-ticket"
        class="btn btn-small"
        title="Grab the ticket number from the record open in the current tab"
      >
        🎯 Grab
      </button>
    </div>
  </div>

  <!-- Note Editor -->
  <div class="form-group note-group">
    <label>Notes</label>
    <!-- Formatting Toolbar -->
    <div id="editor-toolbar">
      <button
        class="toolbar-btn"
        data-command="bold"
        title="Bold (Ctrl+B)"
      >
        <b>B</b>
      </button>
      <button
        class="toolbar-btn"
        data-command="italic"
        title="Italic (Ctrl+I)"
      >
        <i>I</i>
      </button>
      <button
        class="toolbar-btn"
        data-command="underline"
        title="Underline (Ctrl+U)"
      >
        <u>U</u>
      </button>
      <button
        class="toolbar-btn"
        data-command="strikeThrough"
        title="Strikethrough"
      >
        <s>S</s>
      </button>
      <span class="toolbar-sep"></span>
      <button
        class="toolbar-btn"
        data-command="insertUnorderedList"
        title="Bullet List"
      >
        &#8226; List
      </button>
      <button
        class="toolbar-btn"
        data-command="insertOrderedList"
        title="Numbered List"
      >
        1. List
      </button>
      <span class="toolbar-sep"></span>
      <button
        class="toolbar-btn"
        data-command="formatBlock"
        data-value="h3"
        title="Heading"
      >
        H
      </button>
      <button
        class="toolbar-btn"
        data-command="formatBlock"
        data-value="blockquote"
        title="Quote"
      >
        &ldquo;
      </button>
      <button
        class="toolbar-btn"
        data-command="removeFormat"
        title="Clear Formatting"
      >
        &oslash;
      </button>
      <span class="toolbar-sep"></span>
      <button
        class="toolbar-btn toolbar-btn-sig"
        id="btn-insert-signature"
        title="Insert signature at end of note"
      >
        Sig
      </button>
      <span class="toolbar-sep"></span>
      <button
        type="button"
        class="toolbar-btn toolbar-btn-tmpl"
        id="btn-insert-template"
        title="Insert a note template"
      >
        Tmpl &#9662;
      </button>
      <span class="toolbar-sep"></span>
      <button
        type="button"
        class="toolbar-btn toolbar-btn-html"
        id="btn-html-toggle"
        title="Toggle HTML source view"
      >
        HTML
      </button>
    </div>
    <!-- Rich Text Editor -->
    <div
      id="note-content"
      contenteditable="true"
      data-text-expand
      data-placeholder="Type or paste your ticket notes here. You can use formatting and paste images..."
    ></div>
    <!-- HTML Source Editor (shown when HTML toggle is active) -->
    <textarea
      id="note-html-source"
      class="note-html-source"
      spellcheck="false"
      autocomplete="off"
      aria-label="HTML source"
    ></textarea>
  </div>

  <!-- Status Bar -->
  <div id="status-bar">
    <span id="autosave-status">Ready</span>
    <span id="sync-status" class="sync-status sync-off">⇅ No notes field</span>
  </div>

  <!-- Site Notes Sync (labels follow the active tab's site) -->
  <div id="fs-sync-buttons">
    <button
      type="button"
      id="btn-pull-from-fs"
      class="btn btn-small"
      title="Load the page's open note editor into this panel"
    >⬇ Pull from page</button>
    <button
      type="button"
      id="btn-push-to-fs"
      class="btn btn-small"
      title="Send panel notes to the page's open note editor"
    >⬆ Push to page</button>
  </div>

  <!-- Action Buttons -->
  <div id="action-buttons">
    <button
      id="btn-save"
      class="btn btn-primary"
      title="Save a timestamped backup"
    >
      💾 Save Snapshot
    </button>
    <button
      id="btn-clear"
      class="btn btn-warning"
      title="Clear current note"
    >
      🗑️ Clear
    </button>
    <button
      id="btn-copy"
      class="btn btn-secondary"
      title="Copy notes to clipboard"
    >
      📋 Copy
    </button>
  </div>

  <!-- Divider -->
  <hr class="divider" />

  <!-- Note Search -->
  <div id="note-search">
    <input
      type="text"
      id="note-search-input"
      class="note-search-input"
      placeholder="Search all notes (every word)…"
      autocomplete="off"
      spellcheck="false"
    />
    <div id="note-search-results" class="note-search-results"></div>
  </div>

  <!-- History / Restore Section -->
  <div id="history-section">
    <div id="history-header">
      <h3>📂 Saved Snapshots</h3>
      <button
        id="btn-open-folder"
        class="btn btn-small"
        title="Open backup folder"
      >
        📁 Open Folder
      </button>
    </div>

    <!-- Saved Tickets List -->
    <div id="saved-tickets">
      <label>Saved Tickets:</label>
      <select id="ticket-select" title="Select a saved ticket">
        <option value="">-- Select a ticket --</option>
      </select>
      <button id="btn-load-history" class="btn btn-small">
        Load History
      </button>
      <button
        id="btn-delete-ticket"
        class="btn btn-small btn-delete"
        title="Delete all saved data for the selected ticket"
      >
        🗑️ Delete
      </button>
    </div>

    <div id="history-list">
      <!-- Populated dynamically -->
    </div>
  </div>
</div>`;

  const overlayHost = document.createElement("div");
  overlayHost.innerHTML = `
<div id="diff-overlay" class="diff-overlay">
  <div class="diff-dialog">
    <div class="diff-dialog-header">
      <h3>Compare Snapshot</h3>
      <button type="button" id="btn-diff-close" class="settings-close" title="Close">&times;</button>
    </div>
    <div class="diff-meta">
      <span id="diff-snapshot-name" class="diff-snapshot-name"></span>
      <div class="diff-legend">
        <span class="diff-legend-item diff-remove-legend">&#x2212; Current</span>
        <span class="diff-legend-item diff-add-legend">+ Snapshot</span>
      </div>
    </div>
    <div id="diff-body" class="diff-body"></div>
    <div class="diff-dialog-footer">
      <button type="button" id="btn-diff-restore" class="btn btn-primary">Restore this snapshot</button>
      <button type="button" id="btn-diff-cancel" class="btn btn-secondary">Cancel</button>
    </div>
  </div>
</div>
<div id="template-dropdown" class="context-menu"></div>`;
  while (overlayHost.firstElementChild) document.body.appendChild(overlayHost.firstElementChild);

  // --- Element References ---
  const ticketIdInput = document.getElementById("ticket-id");
  const noteContent = document.getElementById("note-content");
  const autosaveStatus = document.getElementById("autosave-status");
  const btnSave = document.getElementById("btn-save");
  const btnClear = document.getElementById("btn-clear");
  const btnCopy = document.getElementById("btn-copy");
  const btnPullFromFs = document.getElementById("btn-pull-from-fs");
  const btnPushToFs = document.getElementById("btn-push-to-fs");
  const btnOpenFolder = document.getElementById("btn-open-folder");
  const ticketSelect = document.getElementById("ticket-select");
  const btnLoadHistory = document.getElementById("btn-load-history");
  const historyList = document.getElementById("history-list");
  const btnGrabTicket = document.getElementById("btn-grab-ticket");
  const btnDeleteTicket = document.getElementById("btn-delete-ticket");
  const syncStatus = document.getElementById("sync-status");
  const btnInsertSignature = document.getElementById("btn-insert-signature");
  const btnInsertTemplate = document.getElementById("btn-insert-template");
  const templateDropdown = document.getElementById("template-dropdown");
  const btnHtmlToggle = document.getElementById("btn-html-toggle");
  const noteHtmlSource = document.getElementById("note-html-source");
  let htmlEditMode = false;
  const noteSearchInput = document.getElementById("note-search-input");
  const noteSearchResults = document.getElementById("note-search-results");
  const diffOverlay = document.getElementById("diff-overlay");
  const diffSnapshotName = document.getElementById("diff-snapshot-name");
  const diffBody = document.getElementById("diff-body");
  const btnDiffClose = document.getElementById("btn-diff-close");
  const btnDiffRestore = document.getElementById("btn-diff-restore");
  const btnDiffCancel = document.getElementById("btn-diff-cancel");

  // ==================== Constants ====================
  const MENU_EDGE_PADDING = 4; // px — dropdown window-edge padding
  const PREVIEW_MAX_LENGTH = 100; // chars — history preview truncation
  const MAX_IMAGE_SIZE = 2 * 1024 * 1024; // 2 MB — max pasted/dropped image size

  // ==================== Settings ====================
  let appSettings = api.getSettings();

  // An emptied editor keeps a line break or an empty paragraph or list behind,
  // so "no signature" means no text and nothing else to see.
  function isBlankSignature(html) {
    const s = String(html || "");
    return !/<(img|hr|table)\b/i.test(s) && !s.replace(/<[^>]*>|&nbsp;|\u200b/g, "").trim();
  }

  function applySettings(settings) {
    appSettings = settings;
    stripMatchers = null; // patterns may have changed; rebuilt on the next read
    btnInsertSignature.style.display = isBlankSignature(settings.signatureHtml) ? "none" : "";
    btnInsertTemplate.style.display = (settings.noteTemplates && settings.noteTemplates.length > 0) ? "inline-block" : "none";
    refreshTicketList();
    updateSyncPill();
  }

  api.events.on("settings:changed", applySettings);

  // ==================== App helpers ====================
  function showConfirm(message, defaultYes = false) {
    return api.ui.confirm(message, { defaultYes });
  }

  // The name a ticket's notes are stored under. Mirrors sanitizeTicketId in
  // main.js: an ID such as "SR#12" or "INC 7" is saved as "SR_12" / "INC_7", so
  // drafts and the ticket list have to be looked up by that name, not the raw ID.
  function storageKey(ticketId) {
    return String(ticketId || "no-ticket").replace(/[^a-zA-Z0-9_-]/g, "_");
  }

  // What to tell the person when a note could not be written to disk.
  const NOTE_TOO_LARGE = "This note is too large to save (over 10 MB). Remove some pictures from it.";
  function saveFailureText(err) {
    return err && err.code === "too-large"
      ? NOTE_TOO_LARGE
      : "The note could not be saved to disk. Check that the backup folder is accessible.";
  }

  function notify(type, title, desc, action) {
    api.ui.notify({ type, title, desc, action });
  }

  // ==================== Browser Tabs ====================
  // Mirrors the app's browser tabs (pluginAPI tab:* events) so live sync and
  // ticket detection can follow the active one.
  const tabs = []; // { id, webview, listeners: [{ event, fn }] }
  let activeTabId = null;

  function getActiveWebview() {
    const tab = tabs.find(function (t) { return t.id === activeTabId; });
    return tab ? tab.webview : null;
  }

  btnInsertSignature.addEventListener("click", function () {
    const sigHtml = appSettings.signatureHtml;
    if (isBlankSignature(sigHtml)) {
      autosaveStatus.textContent =
        "No signature configured - set one in Settings → Note Backup";
      autosaveStatus.className = "";
      return;
    }

    // Leading <br> adds a blank line before the signature; no trailing <br> so
    // the cursor stays at the end of the signature content, not a blank line after.
    const block = "<br>" + sanitizeNoteHtml(sigHtml);

    noteContent.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(noteContent);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("insertHTML", false, block);

    autosaveStatus.textContent = "Signature inserted";
    autosaveStatus.className = "saved";
  });


  // ==================== Site Notes Sync ====================
  //
  // Reads from / writes to whichever notes field is on screen in the active tab,
  // through the site adapter that claims the tab's URL (pluginAPI.sites). The
  // adapter supplies the page scripts: notes.readScript returns { type, text },
  // notes.buildPushScript(text) writes plain text and returns { type }, and
  // notes.watcherScript reports field, focus and input changes (see docs/sites.md).
  //
  // Pull: page field → panel (asks for confirmation if panel already has content)
  // Push: panel → page field (plain text)
  //
  // Live sync, ticket detection and pushes only run on pages a site plugin claims.
  // Any other site open in a tab could otherwise feed the panel fake notes or a
  // fake ticket number through the watcher's console channel.

  function siteForUrl(url) {
    return api.sites ? api.sites.forUrl(url) : null;
  }

  function siteForTab(tab) {
    try { return siteForUrl(tab.webview.getURL()); } catch { return null; }
  }

  function siteForWebview(webview) {
    try { return webview ? siteForUrl(webview.getURL()) : null; } catch { return null; }
  }

  // The site adapter for a webview, but only one that supports notes sync.
  function notesSiteFor(webview) {
    const site = siteForWebview(webview);
    return site && site.notes ? site : null;
  }

  function siteName(site) { return site ? site.name : "the page"; }

  // Updates the Pull/Push buttons to name the active tab's site.
  function updateSyncButtons() {
    const site = notesSiteFor(getActiveWebview());
    const short = site ? site.shortName : "page";
    btnPullFromFs.textContent = "⬇ Pull from " + short;
    btnPushToFs.textContent = "⬆ Push to " + short;
    btnPullFromFs.title = "Load the open " + (site ? site.name + " " : "") + "note editor into this panel";
    btnPushToFs.title = "Send panel notes to the open " + (site ? site.name + " " : "") + "note editor";
  }

  // Site read scripts should normalise text the same way, so panel text and page
  // text compare equal (see docs/sites.md).
  function normalizeSyncText(text) {
    return (text || "").replace(/\u00a0/g, " ").trim().replace(/\n{3,}/g, "\n\n");
  }

  // ==================== Header and footer stripping ====================
  //
  // Text the site puts into a reply by itself (a reply template's greeting, the
  // agent's signature) is cut off the top and bottom of what the Notes tab reads
  // from the page, and put back around the notes when the tab pushes (strip.js).
  // The pieces cut from each tab's field are kept in its sync state.

  const BOILERPLATE_TTL = 10 * 60 * 1000; // ms — how long a site's boilerplate list is reused
  let stripLib = null;            // window.NoteBackupStrip once strip.js has loaded
  let stripMatchers = null;       // { siteId → matchers } built from settings + site boilerplate
  const boilerplateCache = new Map(); // siteId → { at, sources }

  function stripEnabled() { return appSettings.noteStripEnabled !== false; }

  // Loads a helper script from this plugin's folder (strip.js, rich.js) once.
  const scriptLoads = new Map(); // file → Promise<lib | null> while loading
  function loadScriptLib(file, globalName) {
    if (window[globalName]) return Promise.resolve(window[globalName]);
    if (scriptLoads.has(file)) return scriptLoads.get(file);
    const loading = new Promise(function (resolve) {
      let src;
      try { src = new URL(file, SCRIPT_SRC).href; } catch { resolve(null); return; }
      const el = document.createElement("script");
      el.src = src;
      el.onload = function () { resolve(window[globalName] || null); };
      el.onerror = function () { resolve(null); };
      document.head.appendChild(el);
    }).finally(function () { scriptLoads.delete(file); });
    scriptLoads.set(file, loading);
    return loading;
  }

  function loadStripLib() {
    if (stripLib) return Promise.resolve(stripLib);
    return loadScriptLib("strip.js", "NoteBackupStrip").then(function (lib) {
      if (!lib) console.error("[Notes] strip.js could not be loaded; header and footer stripping is off");
      stripLib = lib;
      return lib;
    });
  }

  let richLib = null; // window.NoteBackupRich once rich.js has loaded
  function loadRichLib() {
    if (richLib) return Promise.resolve(richLib);
    return loadScriptLib("rich.js", "NoteBackupRich").then(function (lib) {
      if (!lib) console.error("[Notes] rich.js could not be loaded; sync is plain text only");
      richLib = lib;
      return lib;
    });
  }

  // Literal texts the site says it adds by itself (notes.boilerplate()), as
  // pattern sources. Cached for a while; a failing site gives none.
  async function siteBoilerplateSources(site, lib) {
    if (!site || !site.notes || typeof site.notes.boilerplate !== "function") return [];
    const hit = boilerplateCache.get(site.id);
    if (hit && Date.now() - hit.at < BOILERPLATE_TTL) return hit.sources;
    let texts = [];
    try {
      const got = await site.notes.boilerplate();
      if (Array.isArray(got)) texts = got.filter(function (t) { return typeof t === "string" && t.trim(); }).slice(0, 10);
    } catch (e) { console.error("[Notes] " + site.id + " boilerplate:", e); }
    const sources = texts.map(lib.literalSource).filter(Boolean);
    boilerplateCache.set(site.id, { at: Date.now(), sources });
    return sources;
  }

  async function matchersFor(site) {
    const lib = await loadStripLib();
    if (!lib) return null;
    const key = site ? site.id : "";
    if (stripMatchers && stripMatchers[key]) return { lib, matchers: stripMatchers[key] };
    const user = lib.compilePatterns(appSettings.noteStripPatterns || []).sources;
    const fromSite = await siteBoilerplateSources(site, lib);
    // Longer site texts first, so a whole signature is cut before a pattern
    // that only matches its last line.
    const matchers = lib.buildMatchers(fromSite.concat(user));
    if (!stripMatchers) stripMatchers = {};
    stripMatchers[key] = matchers;
    return { lib, matchers };
  }

  // Splits normalised page text into { header, body, footer }. With stripping
  // off (or strip.js missing), body is the whole text.
  async function splitPageText(site, text) {
    const plain = { header: "", body: text, footer: "" };
    if (!stripEnabled()) return plain;
    const m = await matchersFor(site);
    if (!m || !m.matchers.length) return plain;
    return m.lib.split(text, m.matchers);
  }

  // Remembers the header and footer last seen in a tab's page field, as text and
  // (when the site sent the field's HTML) as HTML.
  function rememberBoilerplate(tabId, parts) {
    if (!tabId) return;
    const state = getSyncState(tabId);
    state.pageHeader = parts.header || "";
    state.pageFooter = parts.footer || "";
    state.pageHeaderHtml = typeof parts.headerHtml === "string" ? parts.headerHtml : null;
    state.pageFooterHtml = typeof parts.footerHtml === "string" ? parts.footerHtml : null;
  }

  // The text to write to the page for these notes: the tab's remembered header
  // and footer put back around them.
  function wrapForPage(tabId, plainText) {
    if (!stripEnabled() || !stripLib || !tabId) return plainText;
    const state = getSyncState(tabId);
    if (!state.pageHeader && !state.pageFooter) return plainText;
    return stripLib.wrap(plainText, state.pageHeader, state.pageFooter);
  }

  // The HTML to write to the page for these notes, or null to push plain text:
  // when formatting is off, or when a header or footer was cut whose HTML isn't
  // known (pushing HTML without it would drop the signature).
  function wrapHtmlForPage(tabId, bodyHtml) {
    if (!richSyncEnabled() || !richLib || typeof bodyHtml !== "string") return null;
    if (!stripEnabled() || !tabId) return bodyHtml;
    const state = getSyncState(tabId);
    if (state.pageHeader && typeof state.pageHeaderHtml !== "string") return null;
    if (state.pageFooter && typeof state.pageFooterHtml !== "string") return null;
    return richLib.wrapHtml(bodyHtml,
      state.pageHeader ? state.pageHeaderHtml : "",
      state.pageFooter ? state.pageFooterHtml : "");
  }

  // Re-reads a tab's page field to learn its header and footer, e.g. when a new
  // reply editor opens with the site's template already in it.
  async function captureBoilerplate(tabId, webview, site) {
    if (!stripEnabled() || !site || !site.notes) return;
    let result;
    try { result = await webview.executeJavaScript(site.notes.readScript); } catch { return; }
    if (!result || typeof result.text !== "string") return;
    rememberBoilerplate(tabId, await readPageParts(site, normalizeSyncText(result.text), result.html));
  }

  // ==================== Formatting and pictures ====================
  //
  // When the site plugin sends the field's HTML along with its text (Freshservice
  // 0.8.12.1 and later), the Notes tab keeps the notes' formatting and pictures:
  //   - rich.js cuts the HTML at the same places the header/footer strip cut the
  //     text, and the header and footer HTML are put back as they were on push,
  //     so the signature keeps its look.
  //   - Pictures from the page are copied into the note as data: addresses, so
  //     they show in the Notes tab (which isn't signed in to the site) and stay
  //     in the backups after the site's links expire. The copy is made by the
  //     page itself (signed in), else by this plugin's main process (links that
  //     need no sign-in). On push, a copied picture goes back as its original
  //     address.
  // Change detection and echo suppression stay on the plain text.

  const MAX_PAGE_HTML = 8 * 1024 * 1024;          // chars of field HTML read at most
  const MAX_IMAGE_DATA_CHARS = 7 * 1024 * 1024;   // chars of one picture as data: (about 5 MB)
  const MAX_IMAGES_PER_READ = 30;
  const IMAGE_CACHE_CHARS = 60 * 1024 * 1024;     // chars of copied pictures kept in memory
  const imageCache = new Map();    // absolute address → data: address (oldest first)
  const imageOrigin = new Map();   // data: address → address as the page wrote it
  let imageCacheChars = 0;

  function richSyncEnabled() { return appSettings.noteRichSyncEnabled !== false; }

  function parseHtmlContainer(html) {
    return new DOMParser().parseFromString("<!doctype html><body>" + html, "text/html").body;
  }
  function serializeContainer(container) { return container.innerHTML; }

  // Splits normalised page text into { header, body, footer } (strip.js) and,
  // with the field's HTML, adds headerHtml / bodyHtml / footerHtml. Those stay
  // null when formatting is off or the HTML doesn't line up with the text.
  async function readPageParts(site, text, html) {
    const parts = await splitPageText(site, text);
    const out = { header: parts.header, body: parts.body, footer: parts.footer, headerHtml: null, bodyHtml: null, footerHtml: null };
    if (!richSyncEnabled() || typeof html !== "string" || html.length > MAX_PAGE_HTML) return out;
    const lib = await loadRichLib();
    if (!lib) return out;
    const split = lib.splitHtml(html, parts, parseHtmlContainer, serializeContainer);
    if (!split) return out;
    out.headerHtml = split.header;
    out.bodyHtml = split.body;
    out.footerHtml = split.footer;
    return out;
  }

  function rememberImage(absolute, original, data) {
    if (imageCache.has(absolute)) return;
    imageCache.set(absolute, data);
    if (!imageOrigin.has(data)) imageOrigin.set(data, original);
    imageCacheChars += data.length;
    while (imageCacheChars > IMAGE_CACHE_CHARS && imageCache.size > 1) {
      const oldest = imageCache.keys().next().value;
      imageCacheChars -= imageCache.get(oldest).length;
      imageCache.delete(oldest);
    }
    // Origins outlive the cache (a note can still hold the picture), but not forever.
    while (imageOrigin.size > 500) imageOrigin.delete(imageOrigin.keys().next().value);
  }

  // A page script that copies pictures as data: addresses, using the page's own
  // sign-in: fetch with cookies, else the loaded <img> drawn on a canvas (only
  // works for pictures the page may read). Returns { address: data | null }.
  function buildImageCopyScript(urls) {
    return `(async function() {
      var urls = ${JSON.stringify(urls)};
      var MAX_BYTES = ${Math.floor(MAX_IMAGE_DATA_CHARS * 3 / 4)};
      function viaCanvas(url) {
        try {
          var imgs = document.images;
          for (var i = 0; i < imgs.length; i++) {
            var img = imgs[i];
            if (img.src !== url || !img.complete || !img.naturalWidth) continue;
            var c = document.createElement('canvas');
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            c.getContext('2d').drawImage(img, 0, 0);
            return c.toDataURL('image/png');
          }
        } catch (e) { /* a picture the page may not read */ }
        return null;
      }
      async function one(url) {
        try {
          var r = await fetch(url, { credentials: 'include' });
          var type = ((r.headers.get('content-type') || '').split(';')[0] || '').trim().toLowerCase();
          if (r.ok && /^image\\/(png|jpeg|gif|webp|bmp)$/.test(type)) {
            var blob = await r.blob();
            if (blob.size <= MAX_BYTES) {
              return await new Promise(function(resolve) {
                var fr = new FileReader();
                fr.onload = function() { resolve(typeof fr.result === 'string' ? fr.result : null); };
                fr.onerror = function() { resolve(null); };
                fr.readAsDataURL(blob);
              });
            }
          }
        } catch (e) { /* fall back to the canvas */ }
        return viaCanvas(url);
      }
      var out = {};
      for (var i = 0; i < urls.length; i++) out[urls[i]] = await one(urls[i]);
      return out;
    })()`;
  }

  // Copies the pictures in a list of addresses into the cache: through the page
  // first, then the main process for the rest.
  async function copyImages(webview, urls) {
    const wanted = urls.filter(function (u) { return !imageCache.has(u.absolute); });
    if (!wanted.length) return;
    let fromPage;
    try {
      fromPage = (await webview.executeJavaScript(buildImageCopyScript(wanted.map(function (u) { return u.absolute; })))) || {};
    } catch { fromPage = {}; }
    for (const u of wanted) {
      let data = fromPage[u.absolute];
      if (!richLib.isSafeDataImage(data, MAX_IMAGE_DATA_CHARS)) {
        try {
          const res = await api.invoke(PLUGIN_ID, "fetch-image", u.absolute);
          data = res && res.dataUrl;
        } catch { data = null; }
      }
      if (richLib.isSafeDataImage(data, MAX_IMAGE_DATA_CHARS)) rememberImage(u.absolute, u.original, data);
    }
  }

  // Page HTML → HTML for the Notes tab: links and pictures made absolute against
  // the page's address (a relative one would point into the app), pictures
  // copied in as data: addresses where possible. The result is still cleaned by
  // setEditorContent before it goes on screen.
  async function pageHtmlForPanel(webview, html) {
    let base = "";
    try { base = webview.getURL(); } catch { base = ""; }
    const container = parseHtmlContainer(html);
    const abs = function (value) {
      try { return new URL(value, base || undefined).href; } catch { return null; }
    };
    container.querySelectorAll("a[href]").forEach(function (a) {
      const href = a.getAttribute("href");
      if (href && !href.startsWith("#")) { const u = abs(href); if (u) a.setAttribute("href", u); }
    });
    const pictures = [];
    container.querySelectorAll("img[src]").forEach(function (img) {
      const original = img.getAttribute("src") || "";
      if (/^data:/i.test(original)) return;
      const absolute = abs(original);
      if (!absolute || !/^https?:/i.test(absolute)) return;
      img.setAttribute("src", absolute);
      pictures.push({ img, original, absolute });
    });
    if (pictures.length) {
      const unique = [];
      const seen = new Set();
      pictures.forEach(function (p) {
        if (!seen.has(p.absolute) && unique.length < MAX_IMAGES_PER_READ) { seen.add(p.absolute); unique.push(p); }
      });
      await copyImages(webview, unique);
      pictures.forEach(function (p) {
        const data = imageCache.get(p.absolute);
        if (data) p.img.setAttribute("src", data);
      });
    }
    return container.innerHTML;
  }

  // The Notes tab's HTML for the page: cleaned, with pictures copied from the
  // page put back as the address the page wrote. Pictures pasted into the Notes
  // tab go as they are (data: addresses).
  function panelHtmlForPage() {
    const container = parseHtmlContainer(sanitizeNoteHtml(getEditorContent()));
    container.querySelectorAll("img[src]").forEach(function (img) {
      const original = imageOrigin.get(img.getAttribute("src"));
      if (original) img.setAttribute("src", original);
    });
    return container.innerHTML;
  }

  // Plain text → HTML for the Notes tab, as pulls did before formatting was kept.
  function textToPanelHtml(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\n/g, "<br>");
  }

  // The HTML to show for what was read from the page: its formatting when known,
  // else the plain text.
  async function panelHtmlFromParts(webview, parts) {
    if (typeof parts.bodyHtml === "string") {
      try { return await pageHtmlForPanel(webview, parts.bodyHtml); } catch (e) {
        console.error("[Notes Sync] Could not keep the page's formatting:", e);
      }
    }
    return textToPanelHtml(parts.body);
  }

  // Echo check: the page's editor and the Notes tab break lines differently once
  // formatting is pushed, so spacing differences don't count.
  function sameSyncText(a, b) {
    if (a === b) return true;
    return richLib ? richLib.sameText(a, b) : false;
  }

  function countImages(html) {
    const m = String(html || "").match(/<img\b/gi);
    return m ? m.length : 0;
  }

  // Replacing the panel with fewer pictures than it holds always gets a
  // snapshot first, whatever the text length says.
  function losesPictures(incomingHtml) {
    return countImages(getEditorContent()) > countImages(incomingHtml);
  }

  function fieldTypeLabel(site, type) {
    try { return site && site.notes ? String(site.notes.fieldTypeLabel(type)) : "notes field"; } catch { return "notes field"; }
  }

  btnPullFromFs.addEventListener("click", async function () {
    const webview = getActiveWebview();
    if (!webview) {
      autosaveStatus.textContent = "No active tab";
      autosaveStatus.className = "";
      return;
    }

    const site = notesSiteFor(webview);
    if (!site) {
      autosaveStatus.textContent = "This page isn't a supported site";
      autosaveStatus.className = "";
      return;
    }

    let result;
    try {
      result = await webview.executeJavaScript(site.notes.readScript);
    } catch (err) {
      autosaveStatus.textContent = "Error reading " + site.name + " notes field";
      autosaveStatus.className = "";
      console.error("[Notes Sync] Pull error:", err);
      return;
    }

    if (!result || typeof result.text !== "string") {
      autosaveStatus.textContent = "No " + site.name + " notes field found — open a note or reply first";
      autosaveStatus.className = "";
      return;
    }

    const pulledParts = await readPageParts(site, normalizeSyncText(result.text), result.html);
    rememberBoilerplate(activeTabId, pulledParts);
    const pulledText = pulledParts.body;
    const pulledHasPictures = countImages(pulledParts.bodyHtml) > 0;

    if (pulledText.trim() === "" && !pulledHasPictures) {
      autosaveStatus.textContent = site.name + " notes field is empty" +
        (pulledParts.header || pulledParts.footer ? " apart from its header and footer" : "");
      autosaveStatus.className = "";
      return;
    }

    if (!isEditorEmpty()) {
      const confirmed = await showConfirm(
        "Replace the current panel notes with content pulled from " + site.name + "?"
      );
      if (!confirmed) return;
    }

    // The page's formatting and pictures when the site sent them, else plain text
    const html = await panelHtmlFromParts(webview, pulledParts);

    // Snapshot current content before overwriting if the change is substantial
    if (!(await snapshotBeforeBulkImport(pulledText, losesPictures(html)))) {
      autosaveStatus.textContent = "Not pulled: the current note could not be backed up first";
      autosaveStatus.className = "";
      return;
    }

    setEditorContent(html);

    // Auto-grab ticket number from the same page if the field is empty
    if (!ticketIdInput.value.trim() && site.recordScript) {
      try {
        const grabResult = await webview.executeJavaScript(site.recordScript);
        if (grabResult && grabResult.ticket) {
          ticketIdInput.value = grabResult.ticket;
          refreshTicketList(grabResult.ticket);
        }
      } catch { /* grab failure is non-fatal */ }
    }

    autosaveStatus.textContent = "Pulled from " + site.name + " (" + fieldTypeLabel(site, result.type) + ")";
    autosaveStatus.className = "saved";

    // Queue an autosave so the pulled content is persisted
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(performAutosave, AUTOSAVE_DELAY);
    autosavePending = true;
  });

  btnPushToFs.addEventListener("click", async function () {
    const webview = getActiveWebview();
    if (!webview) {
      autosaveStatus.textContent = "No active tab";
      autosaveStatus.className = "";
      return;
    }

    const site = notesSiteFor(webview);
    if (!site) {
      autosaveStatus.textContent = "This page isn't a supported site";
      autosaveStatus.className = "";
      return;
    }

    if (isEditorEmpty()) {
      autosaveStatus.textContent = "Nothing to push";
      autosaveStatus.className = "";
      return;
    }

    // Plain text with line breaks preserved, plus the formatted HTML when the
    // site takes it
    const plainText = getEditorPlainText();
    await loadRichLib();
    const bodyHtml = richSyncEnabled() && richLib ? panelHtmlForPage() : null;

    // Suppress the live sync echo for this push: mark the text as already-pushed
    // so the watcher's input events don't trigger a pull-then-repush feedback loop.
    if (activeTabId) {
      const state = getSyncState(activeTabId);
      state.lastPushedText = plainText;
      state.lastPushedHtml = bodyHtml;
      clearTimeout(state.pushTimer);
      clearTimeout(state.pullTimer);
    }

    try {
      await loadStripLib();
      const result = await webview.executeJavaScript(site.notes.buildPushScript(
        wrapForPage(activeTabId, plainText), wrapHtmlForPage(activeTabId, bodyHtml)));
      if (!result) {
        autosaveStatus.textContent = "No " + site.name + " notes field found — open a note or reply first";
        autosaveStatus.className = "";
        return;
      }
      autosaveStatus.textContent = "Pushed to " + site.name + " (" + fieldTypeLabel(site, result.type) + ")";
      autosaveStatus.className = "saved";
    } catch (err) {
      autosaveStatus.textContent = "Error pushing to " + site.name + " notes field";
      autosaveStatus.className = "";
      console.error("[Notes Push] manual push error:", err);
    }
  });

  // ==================== Live Sync Engine ====================
  //
  // Three subsystems:
  //   1. the site's watcher script — injected into each page the site claims; it
  //      reports field/focus/input changes as console messages with the site's prefix
  //   2. syncEngine   — per-tab state machine driving push (panel→page) and pull (page→panel)
  //   3. ticketSwapper — auto-loads content when the detected ticket changes
  //
  // Watcher messages are JSON after the prefix: { kind: "fields", type },
  // { kind: "focus", focused }, { kind: "input", field, text }. Any other kind is
  // passed to the site's notes.onWatcherMessage(msg, siteState).

  const SYNC_PUSH_EDITOR = 500;          // ms — default push debounce for rich-text editors ("editor")
  const SYNC_PUSH_TEXTAREA = 300;        // ms — default push debounce for every other field type
  const SYNC_PUSH_MAX = 10000;           // ms — longest delay a site's pushDelay() may ask for
  const SYNC_PULL_DEBOUNCE = 300;        // ms — incoming page change pull
  const SYNC_WATCHER_MIN_INTERVAL = 50;  // ms — minimum gap between processed watcher messages per tab

  function installWatcher(webview, site) {
    if (!site || !site.notes) return;
    webview.executeJavaScript(site.notes.watcherScript).catch(function () {});
  }

  const syncStates = new Map();

  function getSyncState(tabId) {
    if (!syncStates.has(tabId)) {
      syncStates.set(tabId, {
        fsFieldType: null,     // one of the site's notes.fieldTypes, or null
        siteId: null,          // site whose watcher reported the field
        siteState: {},         // owned by the site's onWatcherMessage/pushDelay; reset on navigation
        fsFocused: false,
        panelFocused: false,
        lastPushedText: null,  // echo suppression: text we last wrote to FS
        lastPulledText: null,  // change detection: text we last read from FS
        lastPulledHtml: null,  // change detection: notes HTML we last read (null when unknown)
        pageHeader: "",        // header cut from the page field's text (put back on push)
        pageFooter: "",        // footer cut from the page field's text
        pageHeaderHtml: null,  // the same header as HTML, when the site sent the field's HTML
        pageFooterHtml: null,  // the same footer as HTML
        lastPushedHtml: null,  // notes HTML we last wrote (a formatting-only change still pushes)
        pushTimer: null,
        pullTimer: null,
        pushInFlight: false,
        pullInFlight: false,
        lastWatcherMsgAt: 0,
        queuedWatcherMsgs: new Map(), // kind → newest message that arrived too soon
        watcherFlushTimer: null,
        consecutivePushFailures: 0,
      });
    }
    return syncStates.get(tabId);
  }

  function clearSyncState(tabId) {
    const s = syncStates.get(tabId);
    if (s) {
      clearTimeout(s.pushTimer);
      clearTimeout(s.watcherFlushTimer);
      clearTimeout(s.pullTimer);
      syncStates.delete(tabId);
    }
  }

  function updateSyncPill() {
    if (!syncStatus) return;
    if (!appSettings.liveSyncEnabled) {
      syncStatus.textContent = "⇅ Sync off";
      syncStatus.className = "sync-status sync-off";
      return;
    }
    const state = activeTabId ? syncStates.get(activeTabId) : null;
    if (!state || !state.fsFieldType) {
      syncStatus.textContent = "⇅ No notes field";
      syncStatus.className = "sync-status sync-off";
    } else if (state.pushInFlight) {
      syncStatus.textContent = "⇅ Pushing…";
      syncStatus.className = "sync-status sync-active";
    } else {
      syncStatus.textContent = "⇅ Synced";
      syncStatus.className = "sync-status sync-idle";
    }
  }

  function handleWatcherMessage(tabId, msg, site) {
    if (!appSettings.liveSyncEnabled) return;
    if (tabId !== activeTabId) return;
    if (!msg || typeof msg !== "object") return;

    const state = getSyncState(tabId);
    if (state.siteId !== site.id) {
      state.siteId = site.id;
      state.siteState = {};
    }

    switch (msg.kind) {
      case "fields":
        state.fsFieldType = site.notes.fieldTypes.includes(msg.type) ? msg.type : null;
        // A different field (or none) is now the target — forget what we last wrote/read
        // so the next push isn't skipped as a duplicate of text sent to the old field.
        state.lastPushedText = null;
        state.lastPulledText = null;
        state.lastPulledHtml = null;
        state.pageHeader = "";
        state.pageFooter = "";
        state.pageHeaderHtml = null;
        state.pageFooterHtml = null;
        state.lastPushedHtml = null;
        if (state.fsFieldType) {
          const webview = getActiveWebview();
          if (webview) captureBoilerplate(tabId, webview, site);
        }
        updateSyncPill();
        break;
      case "focus":
        state.fsFocused = msg.focused === true;
        break;
      case "input":
        // Page field changed while panel is not focused → schedule a pull
        if (!state.panelFocused && typeof msg.text === "string") {
          clearTimeout(state.pullTimer);
          state.pullTimer = setTimeout(function () {
            executePull(tabId, normalizeSyncText(msg.text), msg.field, site, typeof msg.html === "string" ? msg.html : null);
          }, SYNC_PULL_DEBOUNCE);
        }
        break;
      default:
        if (typeof site.notes.onWatcherMessage === "function") {
          try { site.notes.onWatcherMessage(msg, state.siteState); } catch (e) {
            console.error("[Notes Sync] " + site.id + " onWatcherMessage:", e);
          }
        }
        break;
    }
  }

  async function executePull(tabId, pageText, field, site, pageHtml) {
    if (tabId !== activeTabId) return;
    const state = getSyncState(tabId);
    if (state.panelFocused) return;
    const parts = await readPageParts(site, pageText, pageHtml);
    if (tabId !== activeTabId || state.panelFocused) return;
    rememberBoilerplate(tabId, parts);
    const text = parts.body;
    const htmlKey = parts.bodyHtml;
    // No change: same text, and same formatting when the HTML is known.
    if (text === state.lastPulledText && (htmlKey === null || htmlKey === state.lastPulledHtml)) return;
    if (sameSyncText(text, state.lastPushedText)) return;  // echo from our own push
    if (state.pullInFlight) return;             // previous pull not yet complete

    state.pullInFlight = true;
    const previousPulledText = state.lastPulledText;
    const previousPulledHtml = state.lastPulledHtml;
    state.lastPulledText = text;
    state.lastPulledHtml = htmlKey;
    try {
      const webview = getActiveWebview();
      const html = webview ? await panelHtmlFromParts(webview, parts) : textToPanelHtml(text);
      if (tabId !== activeTabId || state.panelFocused) {
        state.lastPulledText = previousPulledText;
        state.lastPulledHtml = previousPulledHtml;
        return;
      }
      if (!(await snapshotBeforeBulkImport(text, losesPictures(html)))) {
        // Keep the panel as it is rather than replace a note that has no backup.
        state.lastPulledText = previousPulledText;
        state.lastPulledHtml = previousPulledHtml;
        autosaveStatus.textContent = "Not pulled: the current note could not be backed up first";
        autosaveStatus.className = "";
        return;
      }
      setEditorContent(html);

      if (syncStatus) {
        syncStatus.textContent = "⇅ Pulled (" + fieldTypeLabel(site, field) + ")";
        syncStatus.className = "sync-status sync-active";
        setTimeout(updateSyncPill, 1500);
      }

      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(performAutosave, AUTOSAVE_DELAY);
      autosavePending = true;
    } finally {
      state.pullInFlight = false;
    }
  }

  function schedulePush(tabId) {
    if (!appSettings.liveSyncEnabled) return;
    if (tabId !== activeTabId) return;
    const state = getSyncState(tabId);
    if (!state.fsFieldType) return;

    const delay = pushDelayFor(notesSiteFor(getActiveWebview()), state);

    clearTimeout(state.pushTimer);
    state.pushTimer = setTimeout(function () { executePush(tabId); }, delay);
  }

  // The site's pushDelay(type, siteState) when it gives a usable number, else the default.
  function pushDelayFor(site, state) {
    const fallback = state.fsFieldType === "editor" ? SYNC_PUSH_EDITOR : SYNC_PUSH_TEXTAREA;
    if (!site || typeof site.notes.pushDelay !== "function") return fallback;
    try {
      const ms = site.notes.pushDelay(state.fsFieldType, state.siteState);
      if (typeof ms === "number" && isFinite(ms) && ms >= 0) return Math.min(ms, SYNC_PUSH_MAX);
    } catch (e) { console.error("[Notes Sync] " + site.id + " pushDelay:", e); }
    return fallback;
  }

  async function executePush(tabId) {
    if (tabId !== activeTabId) return;
    const state = getSyncState(tabId);
    if (state.pushInFlight) return;

    await loadRichLib();
    if (tabId !== activeTabId || state.pushInFlight) return;
    const plainText = getEditorPlainText();
    const bodyHtml = richSyncEnabled() && richLib ? panelHtmlForPage() : null;
    if (!plainText && countImages(bodyHtml) === 0) return;
    if (plainText === state.lastPushedText && bodyHtml === state.lastPushedHtml) return;

    const webview = getActiveWebview();
    if (!webview) return;
    const site = notesSiteFor(webview);
    if (!site) return;

    state.pushInFlight = true;
    updateSyncPill();

    let pushScript;
    try {
      await loadStripLib();
      pushScript = site.notes.buildPushScript(wrapForPage(tabId, plainText), wrapHtmlForPage(tabId, bodyHtml));
    } catch (e) {
      console.error("[Notes Push] " + site.id + " buildPushScript:", e);
      state.pushInFlight = false;
      updateSyncPill();
      return;
    }
    try {
      const result = await webview.executeJavaScript(pushScript);
      if (result) {
        state.lastPushedText = plainText;
        state.lastPushedHtml = bodyHtml;
        state.consecutivePushFailures = 0;
        if (syncStatus) {
          syncStatus.textContent = "⇅ Synced";
          syncStatus.className = "sync-status sync-idle";
        }
      }
    } catch (pushErr) {
      console.error("[Notes Push] auto push error:", pushErr);
      state.consecutivePushFailures = (state.consecutivePushFailures || 0) + 1;
      if (state.consecutivePushFailures === 1) {
        notify("sync-failure", "Live Sync Push Failed",
          "Could not write notes to the " + siteName(site) + " notes field. Your " + siteName(site) +
          " session may have expired or the note editor is no longer open on this page.");
      }
    } finally {
      state.pushInFlight = false;
      updateSyncPill();
    }
  }


  // ==================== Ticket Swapper ====================
  //
  // Runs on tab activation and did-finish-load. When the detected ticket differs
  // from currentPanelTicket: snapshot the outgoing content (if changed), then
  // load the incoming ticket from the page's open notes field first, falling
  // back to local backup.

  let currentPanelTicket = null;  // ticket currently bound to the panel
  let userTypedTicket = false;    // set when the user types in ticketIdInput — suppresses auto-swap
  const lastSnapshotContent = new Map();  // ticketId → html — skips saves when content is unchanged
  const swapQueue = new Map();            // tabId → Promise — serializes swaps so rapid navigation doesn't race

  function ticketSwapRun(tabId) {
    if (!appSettings.liveSyncEnabled) return;
    const prev = swapQueue.get(tabId) || Promise.resolve();
    const next = prev
      .then(function () { return doTicketSwap(tabId); })
      .catch(function () {});
    swapQueue.set(tabId, next);
  }

  async function doTicketSwap(tabId) {
    if (tabId !== activeTabId) return;

    const tab = tabs.find(function (t) { return t.id === tabId; });
    if (!tab) return;
    const site = siteForTab(tab);
    if (!site || !site.recordScript) return;

    let grabResult;
    try {
      grabResult = await tab.webview.executeJavaScript(site.recordScript);
    } catch { return; }

    if (!grabResult || !grabResult.ticket) return;

    const newTicket = String(grabResult.ticket);

    if (userTypedTicket && ticketIdInput.value.trim() && ticketIdInput.value.trim() !== newTicket) return;
    if (newTicket === currentPanelTicket) return;
    if (tabId !== activeTabId) return;

    // A pending autosave reads the ticket field and the panel when it fires. Left
    // running, it could fire after the panel holds the incoming ticket's notes but
    // before the field changes, and save them under the outgoing ticket's number.
    // The outgoing content is saved just below instead.
    clearTimeout(autosaveTimer);

    if (currentPanelTicket && !isEditorEmpty()) {
      const outgoingHtml = getEditorContent();
      if (outgoingHtml !== lastSnapshotContent.get(currentPanelTicket)) {
        try {
          await store.saveNote({
            ticketId: currentPanelTicket,
            noteContent: outgoingHtml,
            isManual: true,
          });
          lastSnapshotContent.set(currentPanelTicket, outgoingHtml);
        } catch (err) {
          // Loading the next ticket would replace notes that are not on disk.
          console.error("[Notes] Could not save the note before switching tickets:", err);
          autosaveStatus.textContent = "Still on #" + currentPanelTicket + ": " + saveFailureText(err);
          autosaveStatus.className = "";
          return;
        }
      }
    }

    // Each await below can let the user switch tabs; stop before touching the
    // panel if this tab is no longer the active one.
    if (tabId !== activeTabId) return;

    let fsResult = null;
    if (site.notes) {
      try {
        fsResult = await tab.webview.executeJavaScript(site.notes.readScript);
      } catch { /* page read failed — fall through to local */ }
      if (fsResult && (typeof fsResult.text !== "string" || !site.notes.fieldTypes.includes(fsResult.type))) fsResult = null;
    }
    if (tabId !== activeTabId) return;

    const state = getSyncState(tabId);
    let pageNotes = "";
    let pageParts = null;
    if (fsResult) {
      pageParts = await readPageParts(site, normalizeSyncText(fsResult.text), fsResult.html);
      if (tabId !== activeTabId) return;
      rememberBoilerplate(tabId, pageParts);
      pageNotes = pageParts.body;
    }
    if (fsResult && (pageNotes.trim() || countImages(pageParts.bodyHtml) > 0)) {
      const html = await panelHtmlFromParts(tab.webview, pageParts);
      if (tabId !== activeTabId) return;
      if (!(await snapshotBeforeBulkImport(pageNotes, losesPictures(html)))) return;
      if (tabId !== activeTabId) return;
      setEditorContent(html);
      state.fsFieldType = fsResult.type;
      state.lastPulledText = pageNotes;
      state.lastPulledHtml = pageParts.bodyHtml;
      state.lastPushedText = null;
      state.lastPushedHtml = null;
    } else {
      const localHtml = await readLocalTicketContent(newTicket);
      if (tabId !== activeTabId) return;
      setEditorContent(localHtml);
      // Still record the field type for sync even if the page field was empty
      if (fsResult) state.fsFieldType = fsResult.type;
    }

    // Bind the panel to the new ticket in the same step as its content, so an
    // autosave can never pair one ticket's number with another ticket's notes.
    const ticketChange = { ticketId: newTicket, previous: currentPanelTicket, site: site.id };
    api.events.emit("ticket:changed", ticketChange);
    ticketIdInput.value = newTicket;
    currentPanelTicket = newTicket;
    userTypedTicket = false;
    lastSavedTicketId = newTicket;
    hasAttemptedAutoGrab = true;

    autosaveStatus.textContent = "Loaded ticket #" + newTicket;
    autosaveStatus.className = "saved";
    updateSyncPill();

    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(performAutosave, AUTOSAVE_DELAY);
    autosavePending = true;

    await refreshTicketList(newTicket);
  }

  // Save a snapshot before any bulk import that changes the panel beyond the configured threshold.
  // Prevents losing panel content when live sync or a manual pull overwrites it.
  // force skips the size check — used before replacing the note with a rewrite of
  // similar length (e.g. an AI suggestion), which the threshold would let through.
  // Resolves to false when a snapshot was needed and could not be saved; the
  // caller must then leave the panel alone. True otherwise.
  async function snapshotBeforeBulkImport(incomingPlainText, force) {
    if (isEditorEmpty()) return true;
    const currentText = getEditorPlainText();
    const threshold = appSettings.snapshotThreshold ?? 5;
    if (!force && Math.abs(currentText.length - incomingPlainText.length) < threshold) return true;
    const ticketId = ticketIdInput.value.trim() || "general";
    try {
      const html = getEditorContent();
      if (html !== lastSnapshotContent.get(ticketId)) {
        await store.saveNote({ ticketId, noteContent: html, isManual: true });
        lastSnapshotContent.set(ticketId, html);
        refreshTicketList();
      }
      return true;
    } catch (err) {
      console.error("[Notes] Snapshot before replacing the note failed:", err);
      notify("autosave-failure", "Note Not Backed Up", saveFailureText(err));
      return false;
    }
  }

  // Returns the saved HTML for a ticket: its autosaved draft, else its newest
  // snapshot, else "".
  async function readLocalTicketContent(ticketId) {
    try {
      const autosaveData = await store.loadAutosave();
      const key = storageKey(ticketId);
      if (Object.prototype.hasOwnProperty.call(autosaveData, key) && autosaveData[key] && autosaveData[key].content) {
        return autosaveData[key].content;
      }
      const history = await store.getHistory(ticketId);
      return history.length > 0 ? history[0].content : "";
    } catch {
      return "";
    }
  }


  // ==================== Note Templates (insert into panel) ====================

  function insertTemplate(content) {
    noteContent.focus();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) {
      const range = document.createRange();
      range.selectNodeContents(noteContent);
      range.collapse(false);
      if (sel) { sel.removeAllRanges(); sel.addRange(range); }
    }
    const html = content
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\n/g, "<br>");
    document.execCommand("insertHTML", false, html);
  }

  btnInsertTemplate.addEventListener("click", function (e) {
    e.stopPropagation();
    if (templateDropdown.classList.contains("visible")) {
      templateDropdown.classList.remove("visible");
      return;
    }

    templateDropdown.innerHTML = "";
    const templates = appSettings.noteTemplates || [];
    if (templates.length === 0) {
      templateDropdown.classList.remove("visible");
      return;
    }
    templates.forEach(function (tmpl) {
      const item = document.createElement("div");
      item.className = "context-menu-item";
      item.textContent = tmpl.name;
      item.addEventListener("click", function () {
        insertTemplate(tmpl.content);
        templateDropdown.classList.remove("visible");
      });
      templateDropdown.appendChild(item);
    });

    const rect = btnInsertTemplate.getBoundingClientRect();
    templateDropdown.style.left = rect.left + "px";
    templateDropdown.style.top = (rect.bottom + 2) + "px";
    templateDropdown.classList.add("visible");

    const menuRect = templateDropdown.getBoundingClientRect();
    if (menuRect.right > window.innerWidth) {
      templateDropdown.style.left = (window.innerWidth - menuRect.width - MENU_EDGE_PADDING) + "px";
    }
    if (menuRect.bottom > window.innerHeight) {
      templateDropdown.style.top = (rect.top - menuRect.height - 2) + "px";
    }
  });

  // ==================== Note Search ====================

  let noteSearchTimer = null;
  const NOTE_SEARCH_DELAY = 300;

  noteSearchInput.addEventListener("input", function () {
    clearTimeout(noteSearchTimer);
    const query = noteSearchInput.value.trim();
    if (!query) {
      noteSearchResults.innerHTML = "";
      noteSearchResults.style.display = "none";
      return;
    }
    noteSearchTimer = setTimeout(function () {
      runNoteSearch(query);
    }, NOTE_SEARCH_DELAY);
  });

  async function runNoteSearch(query) {
    try {
      const results = await store.searchNotes(query);
      noteSearchResults.innerHTML = "";

      if (results.length === 0) {
        const msg = document.createElement("div");
        msg.className = "search-no-results";
        msg.textContent = "No matching notes found";
        noteSearchResults.appendChild(msg);
        noteSearchResults.style.display = "block";
        return;
      }

      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);

      results.forEach(function (r) {
        const item = document.createElement("div");
        item.className = "search-result-item";

        const ticketEl = document.createElement("div");
        ticketEl.className = "search-result-ticket";
        ticketEl.textContent = r.ticketId;

        const metaEl = document.createElement("span");
        metaEl.className = "search-result-meta";
        const when = r.updatedAt ? new Date(r.updatedAt).toLocaleDateString() : "";
        metaEl.textContent =
          (r.kind === "snapshot" ? "Snapshot" : "Draft") + (when ? " · " + when : "") +
          (r.matches > 1 ? " · " + r.matches + " matches" : "");
        ticketEl.appendChild(metaEl);

        const previewEl = document.createElement("div");
        previewEl.className = "search-result-preview";
        appendHighlighted(previewEl, r.preview, terms);

        item.appendChild(ticketEl);
        item.appendChild(previewEl);

        item.addEventListener("click", function () {
          if (r.kind === "snapshot" && r.filename) openSearchSnapshot(r.ticketId, r.filename);
          else loadAutosaveForTicket(r.ticketId);
          noteSearchInput.value = "";
          noteSearchResults.innerHTML = "";
          noteSearchResults.style.display = "none";
        });

        noteSearchResults.appendChild(item);
      });

      noteSearchResults.style.display = "block";
    } catch (err) {
      console.error("[Search] Error:", err);
    }
  }

  // Adds text to an element with the searched words wrapped in <mark>.
  function appendHighlighted(el, text, terms) {
    const lower = text.toLowerCase();
    const spans = [];
    terms.forEach(function (t) {
      let from = 0;
      let idx;
      while ((idx = lower.indexOf(t, from)) !== -1) {
        spans.push([idx, idx + t.length]);
        from = idx + t.length;
      }
    });
    spans.sort(function (a, b) { return a[0] - b[0]; });
    let pos = 0;
    spans.forEach(function (sp) {
      if (sp[1] <= pos) return;
      const start = Math.max(sp[0], pos);
      if (start > pos) el.appendChild(document.createTextNode(text.slice(pos, start)));
      const mark = document.createElement("mark");
      mark.textContent = text.slice(start, sp[1]);
      el.appendChild(mark);
      pos = sp[1];
    });
    if (pos < text.length) el.appendChild(document.createTextNode(text.slice(pos)));
  }

  // Opens a snapshot found by search in the same compare-and-restore view as History.
  async function openSearchSnapshot(ticketId, filename) {
    try {
      const items = await store.getHistory(ticketId);
      const item = items.find(function (i) { return i.filename === filename; });
      if (!item) return;
      showDiffOverlay(filename.replace(".html", "").replace(".txt", ""), item.content, function () {
        setEditorContent(item.content);
        ticketIdInput.value = ticketId;
        lastSavedTicketId = ticketId;
        ticketSelect.value = ticketId;
        autosaveStatus.textContent = "Restored from snapshot";
        autosaveStatus.className = "saved";
      });
    } catch (err) {
      console.error("[Search] Error opening snapshot:", err);
    }
  }

  async function loadAutosaveForTicket(ticketId) {
    try {
      const data = await store.loadAutosave();
      if (data[ticketId]) {
        setEditorContent(data[ticketId].content || "");
        ticketIdInput.value = ticketId === "general" ? "" : ticketId;
        lastSavedTicketId = ticketId;
        autosaveStatus.textContent = "Loaded from search";
        autosaveStatus.className = "saved";
        ticketSelect.value = ticketId;
      }
    } catch (err) {
      console.error("[Search] Error loading ticket:", err);
    }
  }

  // ==================== Rich Text Editor Helpers ====================

  function getEditorContent() {
    if (htmlEditMode) return noteHtmlSource.value;
    return noteContent.innerHTML;
  }

  function setEditorContent(html) {
    if (htmlEditMode) exitHtmlMode(false);
    noteContent.innerHTML = sanitizeNoteHtml(html);
  }

  function isEditorEmpty() {
    let text, hasImg;
    if (htmlEditMode) {
      const tmp = document.createElement("div");
      tmp.innerHTML = noteHtmlSource.value;
      text = tmp.innerText.trim();
      hasImg = !!tmp.querySelector("img");
    } else {
      text = noteContent.innerText.trim();
      hasImg = !!noteContent.querySelector("img");
    }
    return text.length === 0 && !hasImg;
  }

  function getEditorPlainText() {
    let el;
    if (htmlEditMode) {
      el = document.createElement("div");
      el.innerHTML = noteHtmlSource.value;
    } else {
      el = noteContent;
    }
    return el.innerText.trim().replace(/\n{3,}/g, "\n\n");
  }

  function enterHtmlMode() {
    noteHtmlSource.value = noteContent.innerHTML;
    noteContent.style.display = "none";
    noteHtmlSource.style.display = "block";
    btnHtmlToggle.classList.add("active");
    htmlEditMode = true;
    document.querySelectorAll("#editor-toolbar .toolbar-btn:not(#btn-html-toggle)").forEach(function (b) { b.disabled = true; });
  }

  function exitHtmlMode(saveContent) {
    if (!htmlEditMode) return;
    if (!noteHtmlSource) return;
    if (saveContent !== false) noteContent.innerHTML = sanitizeNoteHtml(noteHtmlSource.value);
    noteHtmlSource.style.display = "none";
    noteContent.style.display = "";
    btnHtmlToggle.classList.remove("active");
    htmlEditMode = false;
    document.querySelectorAll("#editor-toolbar .toolbar-btn:not(#btn-html-toggle)").forEach(function (b) { b.disabled = false; });
    if (saveContent !== false) {
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(performAutosave, AUTOSAVE_DELAY);
      autosavePending = true;
    }
  }

  btnHtmlToggle.addEventListener("click", function () {
    if (htmlEditMode) {
      exitHtmlMode();
    } else {
      enterHtmlMode();
    }
  });

  // ==================== Formatting Toolbar ====================

  document
    .getElementById("editor-toolbar")
    .addEventListener("click", function (e) {
      const btn = e.target.closest(".toolbar-btn");
      if (!btn) return;

      const command = btn.dataset.command;
      const value = btn.dataset.value || null;

      noteContent.focus();
      document.execCommand(command, false, value);
      updateToolbarState();
    });

  function updateToolbarState() {
    document
      .querySelectorAll(".toolbar-btn[data-command]")
      .forEach(function (btn) {
        const command = btn.dataset.command;
        if (
          [
            "bold",
            "italic",
            "underline",
            "strikeThrough",
            "insertUnorderedList",
            "insertOrderedList",
          ].indexOf(command) !== -1
        ) {
          btn.classList.toggle("active", document.queryCommandState(command));
        }
      });
  }

  document.addEventListener("selectionchange", function () {
    if (document.activeElement === noteContent) {
      updateToolbarState();
    }
  });

  // Chromium pastes and drops rich text itself and can keep a frame from the
  // source. Take those out as soon as they land; the caret is left alone.
  noteContent.addEventListener("input", function (e) {
    if (e.inputType && e.inputType.indexOf("insertFrom") === 0) {
      window.SafeHtml.removeActiveContent(noteContent);
    }
  });

  // ==================== Image Paste Handler ====================

  noteContent.addEventListener("paste", function (e) {
    const items = (e.clipboardData || {}).items;
    if (!items) return;

    const imageItems = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.indexOf("image/") === 0) {
        imageItems.push(items[i]);
      }
    }

    if (imageItems.length > 0) {
      e.preventDefault();

      imageItems.forEach(function (imageItem) {
        const blob = imageItem.getAsFile();
        if (blob.size > MAX_IMAGE_SIZE) {
          autosaveStatus.textContent = `Image too large (${(blob.size / 1024 / 1024).toFixed(1)} MB — max 2 MB)`;
          autosaveStatus.className = "";
          return;
        }
        const reader = new FileReader();
        reader.onload = function (event) {
          const img = document.createElement("img");
          img.src = event.target.result;
          img.style.maxWidth = "100%";

          const selection = window.getSelection();
          if (selection.rangeCount > 0) {
            const range = selection.getRangeAt(0);
            range.deleteContents();
            range.insertNode(img);
            range.setStartAfter(img);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
          } else {
            noteContent.appendChild(img);
          }

          noteContent.dispatchEvent(new Event("input"));
        };
        reader.readAsDataURL(blob);
      });
    }
  });

  // Drag-and-drop images
  noteContent.addEventListener("dragover", function (e) {
    e.preventDefault();
  });

  noteContent.addEventListener("drop", function (e) {
    const files = e.dataTransfer.files;
    if (!files || files.length === 0) return;

    const imageFiles = [];
    for (let i = 0; i < files.length; i++) {
      if (files[i].type.indexOf("image/") === 0) {
        imageFiles.push(files[i]);
      }
    }

    if (imageFiles.length > 0) {
      e.preventDefault();

      imageFiles.forEach(function (file) {
        if (file.size > MAX_IMAGE_SIZE) {
          autosaveStatus.textContent = `Image too large (${(file.size / 1024 / 1024).toFixed(1)} MB — max 2 MB)`;
          autosaveStatus.className = "";
          return;
        }
        const reader = new FileReader();
        reader.onload = function (event) {
          const img = document.createElement("img");
          img.src = event.target.result;
          img.style.maxWidth = "100%";
          noteContent.appendChild(img);
          noteContent.dispatchEvent(new Event("input"));
        };
        reader.readAsDataURL(file);
      });
    }
  });



  // ==================== Auto-Grab on First Typing ====================
  // Fires once per tab context (reset on tab switch and Clear).
  // Runs fully asynchronously — never focuses the editor or blocks typing.
  let hasAttemptedAutoGrab = false;

  function backgroundAutoGrab() {
    const webview = getActiveWebview();
    if (!webview) return;
    const site = siteForWebview(webview);
    if (!site || !site.recordScript) return;

    webview
      .executeJavaScript(site.recordScript)
      .then(function (result) {
        // Abort if the user has already typed a ticket ID while the scan was running.
        if (ticketIdInput.value.trim()) return;
        if (result && result.ticket) {
          ticketIdInput.value = result.ticket;
          autosaveStatus.textContent = "Auto-grabbed ticket #" + result.ticket;
          autosaveStatus.className = "saved";
          refreshTicketList(result.ticket);
        }
      })
      .catch(function () {});
  }

  // ==================== Autosave (Debounced) ====================
  let autosaveTimer = null;
  const AUTOSAVE_DELAY = 1500;
  let lastSavedTicketId = null;
  // True while a change is waiting for the autosave timer. If the window closes
  // in that gap, the note is written straight away instead (see beforeunload).
  let autosavePending = false;

  async function performAutosave() {
    autosavePending = false;
    const ticketId = ticketIdInput.value.trim() || "general";
    const content = getEditorContent();

    if (isEditorEmpty() && !ticketIdInput.value.trim()) {
      autosaveStatus.textContent = "Nothing to save";
      autosaveStatus.className = "";
      return;
    }

    try {
      if (lastSavedTicketId && lastSavedTicketId !== ticketId) {
        await store.deleteAutosave(lastSavedTicketId);
      }

      const result = await store.saveNote({
        ticketId: ticketId,
        noteContent: content,
        isManual: false,
      });
      lastSavedTicketId = ticketId;
      autosaveStatus.textContent =
        "Auto-saved at " + new Date(result.timestamp).toLocaleTimeString();
      autosaveStatus.className = "saved";
      api.events.emit("note:saved", { ticketId, timestamp: result.timestamp });
    } catch (err) {
      autosaveStatus.textContent = err && err.code === "too-large" ? "Not saved: note too large" : "Auto-save error!";
      autosaveStatus.className = "";
      console.error("Autosave error:", err);
      notify("autosave-failure", "Auto-save Failed", saveFailureText(err));
    }
  }

  noteContent.addEventListener("focus", function () {
    if (activeTabId) getSyncState(activeTabId).panelFocused = true;
  });

  noteContent.addEventListener("blur", function () {
    if (activeTabId) getSyncState(activeTabId).panelFocused = false;
  });

  noteContent.addEventListener("input", function () {
    if (!ticketIdInput.value.trim() && !hasAttemptedAutoGrab) {
      hasAttemptedAutoGrab = true;
      backgroundAutoGrab();
    }
    autosaveStatus.textContent = "Typing...";
    autosaveStatus.className = "saving";
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(performAutosave, AUTOSAVE_DELAY);
    autosavePending = true;
    if (activeTabId) schedulePush(activeTabId);
  });

  ticketIdInput.addEventListener("input", function () {
    userTypedTicket = true;
  });

  ticketIdInput.addEventListener("blur", function () {
    if (!isEditorEmpty()) {
      clearTimeout(autosaveTimer);
      performAutosave();
    }
  });

  btnGrabTicket.addEventListener("click", async function () {
    const webview = getActiveWebview();
    if (!webview) {
      autosaveStatus.textContent = "No active tab";
      return;
    }

    const site = siteForWebview(webview);
    if (!site || !site.recordScript) {
      autosaveStatus.textContent = "This page isn't a supported site";
      autosaveStatus.className = "";
      return;
    }

    try {
      const result = await webview.executeJavaScript(site.recordScript);

      if (result && result.ticket) {
        ticketIdInput.value = result.ticket;
        autosaveStatus.textContent = "Grabbed ticket #" + result.ticket;
        autosaveStatus.className = "saved";
        refreshTicketList(result.ticket);
        if (!isEditorEmpty()) {
          performAutosave();
        }
      } else {
        autosaveStatus.textContent =
          "Could not detect ticket # - open a ticket first";
        autosaveStatus.className = "";
      }
    } catch (err) {
      autosaveStatus.textContent = "Error grabbing ticket";
      console.error("Grab error:", err);
    }
  });

  // ==================== Manual Save ====================
  btnSave.addEventListener("click", async function () {
    const ticketId = ticketIdInput.value.trim() || "general";
    const content = getEditorContent();

    if (isEditorEmpty()) {
      autosaveStatus.textContent = "Nothing to save!";
      autosaveStatus.className = "";
      return;
    }

    try {
      const result = await store.saveNote({
        ticketId: ticketId,
        noteContent: content,
        isManual: true,
      });
      lastSavedTicketId = ticketId;
      autosaveStatus.textContent =
        "Snapshot saved at " + new Date(result.timestamp).toLocaleTimeString();
      autosaveStatus.className = "saved";

      if (ticketSelect.value === storageKey(ticketId)) {
        loadHistory(ticketId);
      }
      refreshTicketList();
    } catch (err) {
      autosaveStatus.textContent = err && err.code === "too-large" ? "Not saved: note too large (over 10 MB)" : "Save error!";
      autosaveStatus.className = "";
      console.error("Save error:", err);
    }
  });


  // ==================== Clear ====================
  btnClear.addEventListener("click", async function () {
    if (!isEditorEmpty()) {
      const confirmed = await showConfirm(
        "Clear the current note? A snapshot will be saved before clearing.",
        true,
      );
      if (!confirmed) return;
    }
    clearTimeout(autosaveTimer);
    autosavePending = false;

    const snapTicketId = ticketIdInput.value.trim() || "general";
    try {
      await store.saveNote({ ticketId: snapTicketId, noteContent: getEditorContent(), isManual: true });
      refreshTicketList();
    } catch (err) {
      console.error("[Clear] Auto-snapshot error:", err);
      // Without the snapshot, clearing throws the note away for good. Ask first.
      const anyway = isEditorEmpty() || await showConfirm(
        saveFailureText(err) + " No snapshot was saved. Clear the note anyway? It cannot be brought back."
      );
      if (!anyway) {
        autosaveStatus.textContent = "Not cleared: the note could not be backed up";
        autosaveStatus.className = "";
        return;
      }
    }

    // Delete the autosave entry so the next launch doesn't restore a note the user explicitly cleared.
    if (lastSavedTicketId) {
      await store.deleteAutosave(lastSavedTicketId);
    }

    setEditorContent("");
    ticketIdInput.value = "";
    hasAttemptedAutoGrab = false;
    lastSavedTicketId = null;
    currentPanelTicket = null;
    userTypedTicket = false;
    if (activeTabId) {
      const cs = getSyncState(activeTabId);
      cs.lastPushedText = null;
      cs.lastPulledText = null;
      cs.lastPushedHtml = null;
      cs.lastPulledHtml = null;
    }
    autosaveStatus.textContent = "Cleared";
    autosaveStatus.className = "";
    updateSyncPill();
  });

  // ==================== Copy to Clipboard ====================
  btnCopy.addEventListener("click", function () {
    if (isEditorEmpty()) {
      autosaveStatus.textContent = "Nothing to copy";
      return;
    }

    const htmlContent = getEditorContent();
    const plainText = getEditorPlainText();

    const htmlBlob = new Blob([htmlContent], { type: "text/html" });
    const textBlob = new Blob([plainText], { type: "text/plain" });
    const clipItem = new ClipboardItem({
      "text/html": htmlBlob,
      "text/plain": textBlob,
    });
    navigator.clipboard
      .write([clipItem])
      .then(function () {
        autosaveStatus.textContent = "Copied to clipboard (with formatting)";
        autosaveStatus.className = "saved";
      })
      .catch(function () {
        navigator.clipboard
          .writeText(plainText)
          .then(function () {
            autosaveStatus.textContent = "Copied to clipboard (plain text)";
            autosaveStatus.className = "saved";
          })
          .catch(function (err) {
            autosaveStatus.textContent = "Failed to copy to clipboard";
            autosaveStatus.className = "";
            console.error("Clipboard error:", err);
          });
      });
  });

  // ==================== Open Backup Folder ====================
  btnOpenFolder.addEventListener("click", function () {
    store.openBackupFolder();
  });

  // ==================== History ====================
  let refreshTicketListTimer = null;
  function debouncedRefreshTicketList() {
    clearTimeout(refreshTicketListTimer);
    refreshTicketListTimer = setTimeout(refreshTicketList, 500);
  }

  function splitTicketKey(key) {
    const m = /^(.*?)(\d+)$/.exec(String(key || ""));
    return m ? { prefix: m[1].toUpperCase(), num: Number(m[2]) } : { prefix: String(key || "").toUpperCase(), num: NaN };
  }

  function compareTicketKeys(a, b) {
    const ka = splitTicketKey(a);
    const kb = splitTicketKey(b);
    if (ka.prefix !== kb.prefix) return ka.prefix.localeCompare(kb.prefix);
    const na = isNaN(ka.num);
    const nb = isNaN(kb.num);
    if (na || nb) return na === nb ? String(a).localeCompare(String(b)) : (na ? 1 : -1);
    return ka.num - kb.num || String(a).localeCompare(String(b));
  }

  async function refreshTicketList(selectTicketId = null) {
    try {
      const tickets = await store.getAllTickets();
      const sortField = appSettings.ticketSortField || "lastUpdated";
      const sortDir = appSettings.ticketSortDirection || "desc";

      tickets.sort(function (a, b) {
        let result;
        if (sortField === "lastUpdated") {
          const timeA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
          const timeB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
          result = timeA - timeB;
        } else {
          // ticketNumber — keys are a bare number (Freshservice tickets) or a
          // prefix and a number (CW-123, CHN-45). Group by prefix, bare numbers
          // first, then compare the numbers as numbers, so CW-999 < CW-1000.
          result = compareTicketKeys(a.ticketId, b.ticketId);
        }
        return sortDir === "desc" ? -result : result;
      });

      if (selectTicketId) selectTicketId = storageKey(selectTicketId);
      const previousValue = selectTicketId || ticketSelect.value;
      ticketSelect.innerHTML =
        '<option value="">-- Select a ticket --</option>';
      tickets.forEach(function (t) {
        const opt = document.createElement("option");
        opt.value = t.ticketId;
        let dateLabel = "";
        if (t.updatedAt) {
          const d = new Date(t.updatedAt);
          dateLabel =
            " (" + d.toLocaleDateString() + " " + d.toLocaleTimeString() + ")";
        }
        opt.textContent = t.ticketId + dateLabel;
        ticketSelect.appendChild(opt);
      });

      if (previousValue) {
        ticketSelect.value = previousValue;
        if (selectTicketId && ticketSelect.value === selectTicketId) {
          loadHistory(selectTicketId);
        }
      }
    } catch (err) {
      console.error("Error refreshing ticket list:", err);
    }
  }

  async function loadHistory(ticketId) {
    historyList.innerHTML = "";
    if (!ticketId) return;

    try {
      const items = await store.getHistory(ticketId);
      if (items.length === 0) {
        historyList.innerHTML =
          '<div style="font-size:11px; color:var(--text-muted); padding:8px;">No snapshots yet. Use "Save Snapshot" to create one.</div>';
        return;
      }

      items.forEach(function (item) {
        const div = document.createElement("div");
        div.className = "history-item";

        const preview = new DOMParser()
          .parseFromString(item.content, "text/html")
          .body.innerText.substring(0, PREVIEW_MAX_LENGTH);

        const displayName = item.filename
          .replace(".html", "")
          .replace(".txt", "");

        const timeDiv = document.createElement("div");
        timeDiv.className = "history-time";
        timeDiv.textContent = displayName;

        const previewDiv = document.createElement("div");
        previewDiv.className = "history-preview";
        previewDiv.textContent = preview || "(empty)";

        div.appendChild(timeDiv);
        div.appendChild(previewDiv);

        div.addEventListener("click", function () {
          showDiffOverlay(displayName, item.content, function () {
            setEditorContent(item.content);
            ticketIdInput.value = ticketId;
            lastSavedTicketId = ticketId;
            autosaveStatus.textContent = "Restored from snapshot";
            autosaveStatus.className = "saved";
          });
        });

        historyList.appendChild(div);
      });
    } catch (err) {
      console.error("Error loading history:", err);
    }
  }

  btnLoadHistory.addEventListener("click", function () {
    loadHistory(ticketSelect.value);
  });

  ticketSelect.addEventListener("change", function () {
    loadHistory(ticketSelect.value);
  });

  // ==================== Snapshot Diff Overlay ====================

  function computeLineDiff(oldLines, newLines) {
    const m = oldLines.length;
    const n = newLines.length;
    if (m > 500 || n > 500) return null;
    const dp = [];
    for (let i = 0; i <= m; i++) {
      dp.push(new Array(n + 1).fill(0));
    }
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (oldLines[i - 1] === newLines[j - 1]) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }
    const result = [];
    let i = m;
    let j = n;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
        result.unshift({ type: "equal", text: oldLines[i - 1] });
        i--;
        j--;
      } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
        result.unshift({ type: "add", text: newLines[j - 1] });
        j--;
      } else {
        result.unshift({ type: "remove", text: oldLines[i - 1] });
        i--;
      }
    }
    return result;
  }

  const DIFF_CONTEXT = 3;

  function renderDiff(currentText, snapshotText) {
    const oldLines = currentText.split("\n");
    const newLines = snapshotText.split("\n");
    const hunks = computeLineDiff(oldLines, newLines);

    if (!hunks) {
      diffBody.innerHTML = '<div class="diff-identical">Notes are too large to compare — click Restore to apply anyway.</div>';
      return;
    }
    if (!hunks.some(function (h) { return h.type !== "equal"; })) {
      diffBody.innerHTML = '<div class="diff-identical">Snapshot is identical to the current content.</div>';
      return;
    }

    const visible = new Array(hunks.length).fill(false);
    for (let k = 0; k < hunks.length; k++) {
      if (hunks[k].type !== "equal") {
        const lo = Math.max(0, k - DIFF_CONTEXT);
        const hi = Math.min(hunks.length - 1, k + DIFF_CONTEXT);
        for (let c = lo; c <= hi; c++) visible[c] = true;
      }
    }

    const frag = document.createDocumentFragment();
    let k = 0;
    while (k < hunks.length) {
      if (!visible[k]) {
        let end = k;
        while (end < hunks.length && !visible[end]) end++;
        const count = end - k;
        const sep = document.createElement("div");
        sep.className = "diff-hunk-sep";
        sep.textContent = "… " + count + " unchanged line" + (count === 1 ? "" : "s") + " …";
        frag.appendChild(sep);
        k = end;
      } else {
        const h = hunks[k];
        const line = document.createElement("div");
        if (h.type === "equal") {
          line.className = "diff-line diff-line-equal";
          line.textContent = "  " + h.text;
        } else if (h.type === "remove") {
          line.className = "diff-line diff-line-remove";
          line.textContent = "- " + h.text;
        } else {
          line.className = "diff-line diff-line-add";
          line.textContent = "+ " + h.text;
        }
        frag.appendChild(line);
        k++;
      }
    }
    diffBody.innerHTML = "";
    diffBody.appendChild(frag);
  }

  let pendingDiffRestore = null;

  // Parsed in an inert document (DOMParser), so images in an old note aren't
  // loaded just by comparing it.
  function htmlToText(html) {
    const doc = new DOMParser().parseFromString("<!doctype html><body></body>", "text/html");
    const div = doc.body;
    div.innerHTML = html;
    div.querySelectorAll("br").forEach(function (br) {
      br.replaceWith(doc.createTextNode("\n"));
    });
    div.querySelectorAll("div, p, li, blockquote, h1, h2, h3, h4, h5, h6").forEach(function (el) {
      el.prepend(doc.createTextNode("\n"));
    });
    return (div.textContent || "").replace(/^\n/, "").replace(/\n{3,}/g, "\n\n");
  }

  function showDiffOverlay(snapshotName, snapshotContent, onRestore) {
    const currentText = noteContent.innerText;
    const snapshotText = htmlToText(snapshotContent);
    diffSnapshotName.textContent = snapshotName;
    renderDiff(currentText, snapshotText);
    pendingDiffRestore = onRestore;
    diffOverlay.classList.add("visible");
  }

  function closeDiffOverlay() {
    diffOverlay.classList.remove("visible");
    pendingDiffRestore = null;
  }

  btnDiffClose.addEventListener("click", closeDiffOverlay);
  btnDiffCancel.addEventListener("click", closeDiffOverlay);
  diffOverlay.addEventListener("click", function (e) {
    if (e.target === diffOverlay) closeDiffOverlay();
  });
  btnDiffRestore.addEventListener("click", function () {
    if (pendingDiffRestore) pendingDiffRestore();
    closeDiffOverlay();
  });

  // ==================== Delete Saved Ticket ====================
  btnDeleteTicket.addEventListener("click", async function () {
    const selectedTicket = ticketSelect.value;
    if (!selectedTicket) {
      autosaveStatus.textContent = "Select a ticket to delete first";
      autosaveStatus.className = "";
      return;
    }

    const confirmed = await showConfirm(
      'Delete ALL saved data for ticket "' +
        selectedTicket +
        '"? This will remove the autosave entry and all snapshot history. This cannot be undone.',
    );
    if (!confirmed) return;

    try {
      await store.deleteTicket(selectedTicket);
      autosaveStatus.textContent = "Deleted ticket " + selectedTicket;
      autosaveStatus.className = "saved";
      historyList.innerHTML = "";
      await refreshTicketList();
    } catch (err) {
      autosaveStatus.textContent = "Error deleting ticket";
      console.error("Delete error:", err);
    }
  });

  // ==================== Load Autosaved Data on Start ====================
  async function loadAutosaved() {
    try {
      // If the user cleared the editor before closing, don't restore the previous draft.
      const editorState = await store.loadEditorState();
      if (editorState && editorState.blankAtClose) {
        return;
      }

      const data = await store.loadAutosave();
      const keys = Object.keys(data);
      if (keys.length > 0) {
        let latestKey = keys[0];
        let latestTimeMs = data[keys[0]].updatedAt
          ? new Date(data[keys[0]].updatedAt).getTime()
          : 0;
        keys.forEach(function (k) {
          const timeMs = data[k].updatedAt
            ? new Date(data[k].updatedAt).getTime()
            : 0;
          if (timeMs > latestTimeMs) {
            latestTimeMs = timeMs;
            latestKey = k;
          }
        });

        ticketIdInput.value = latestKey === "general" ? "" : latestKey;
        setEditorContent(data[latestKey].content || "");
        lastSavedTicketId = latestKey;
        autosaveStatus.textContent =
          "Restored draft from " + new Date(latestTimeMs).toLocaleString();
        autosaveStatus.className = "saved";
      }
    } catch (err) {
      console.error("Error loading autosave:", err);
    }
  }

  // ==================== Browser Tab Hooks ====================

  function attachTab(tabId, webview) {
    if (tabs.some(function (t) { return t.id === tabId; })) return;
    const tabData = { id: tabId, webview, listeners: [] };
    function on(event, fn) {
      webview.addEventListener(event, fn);
      tabData.listeners.push({ event, fn });
    }
    tabs.push(tabData);

    // Messages emitted by the site's injected watcher arrive here. Only the prefix
    // of the site that claims the tab's current URL is accepted.
    on("console-message", function (e) {
      const msg = e.message || "";
      const site = siteForTab(tabData);
      if (!site || !site.notes || !msg.startsWith(site.notes.watcherPrefix)) return;
      const wState = getSyncState(tabId);
      let payload;
      try { payload = JSON.parse(msg.slice(site.notes.watcherPrefix.length)); } catch { return; /* malformed payload */ }
      const now = Date.now();
      const wait = SYNC_WATCHER_MIN_INTERVAL - (now - wState.lastWatcherMsgAt);
      if (wait <= 0 && wState.queuedWatcherMsgs.size === 0) {
        wState.lastWatcherMsgAt = now;
        handleWatcherMessage(tabId, payload, site);
        return;
      }
      // Too soon after the last one. Dropping it could lose the only "fields" or
      // final "input" message, leaving sync stuck or a step behind, so keep the
      // newest message of each kind and handle them when the gap has passed.
      const kind = String(payload && payload.kind);
      if (!wState.queuedWatcherMsgs.has(kind) && wState.queuedWatcherMsgs.size >= 8) return;
      wState.queuedWatcherMsgs.set(kind, payload);
      if (wState.watcherFlushTimer) return;
      wState.watcherFlushTimer = setTimeout(function () {
        wState.watcherFlushTimer = null;
        const queued = Array.from(wState.queuedWatcherMsgs.values());
        wState.queuedWatcherMsgs.clear();
        wState.lastWatcherMsgAt = Date.now();
        const siteNow = siteForTab(tabData);
        if (!siteNow || siteNow !== site || !tabs.includes(tabData)) return;
        queued.forEach(function (p) { handleWatcherMessage(tabId, p, site); });
      }, Math.max(wait, 1));
    });

    on("did-navigate", function () {
      debouncedRefreshTicketList();
      // Reset sync state so the watcher re-detects the fields on the new page.
      const navState = syncStates.get(tabId);
      if (navState) {
        navState.fsFieldType = null;
        navState.lastPushedText = null;
        navState.lastPulledText = null;
        navState.lastPushedHtml = null;
        navState.lastPulledHtml = null;
        navState.fsFocused = false;
        navState.siteId = null;
        navState.siteState = {};
        // Messages still waiting belong to the page that was just left.
        clearTimeout(navState.watcherFlushTimer);
        navState.watcherFlushTimer = null;
        navState.queuedWatcherMsgs.clear();
      }
      if (activeTabId === tabId) updateSyncButtons();
    });

    on("did-finish-load", function () {
      installWatcher(webview, siteForTab(tabData));
      if (activeTabId === tabId) ticketSwapRun(tabId);
    });

    on("did-navigate-in-page", function () {
      debouncedRefreshTicketList();
      if (activeTabId === tabId) ticketSwapRun(tabId);
    });

    // Clicks inside a webview don't bubble to document, so close the dropdown on webview focus.
    on("focus", function () {
      templateDropdown.classList.remove("visible");
    });

    return tabData;
  }

  function detachTab(tabId) {
    const idx = tabs.findIndex(function (t) { return t.id === tabId; });
    if (idx === -1) return;
    const tab = tabs[idx];
    tab.listeners.forEach(function (l) {
      try { tab.webview.removeEventListener(l.event, l.fn); } catch { /* ignore */ }
    });
    tabs.splice(idx, 1);
    clearSyncState(tabId);
  }

  function onTabActivated(tabId) {
    activeTabId = tabId;
    // Each tab has its own page context, so the previous auto-grab result doesn't apply.
    hasAttemptedAutoGrab = false;
    updateSyncPill();
    updateSyncButtons();
    ticketSwapRun(tabId);
  }

  api.events.on("tab:created", function (e) { attachTab(e.tabId, e.webview); });
  api.events.on("tab:activated", function (e) {
    attachTab(e.tabId, e.webview);
    onTabActivated(e.tabId);
  });
  api.events.on("tab:closed", function (e) { detachTab(e.tabId); });

  // Tabs restored at startup may already exist (and have loaded) by the time this
  // script runs: attach them, and install the watcher in pages that finished loading.
  api.browser.getTabs().forEach(function (t) {
    const tabData = attachTab(t.tabId, t.webview);
    if (!tabData) return;
    try {
      if (!t.webview.isLoading()) installWatcher(t.webview, siteForTab(tabData));
    } catch { /* webview not ready yet — did-finish-load will install it */ }
  });

  // A site plugin that registers after this script ran (a user-installed one, say):
  // install its watcher in pages it claims that have already loaded.
  api.events.on("site:registered", function () {
    tabs.forEach(function (t) {
      try {
        if (!t.webview.isLoading()) installWatcher(t.webview, siteForTab(t));
      } catch { /* webview not ready — did-finish-load will install it */ }
    });
    updateSyncButtons();
    if (activeTabId) ticketSwapRun(activeTabId);
  });

  document.addEventListener("click", function (e) {
    if (!e.target.closest("#template-dropdown") && !e.target.closest("#btn-insert-template")) {
      templateDropdown.classList.remove("visible");
    }
  });

  // ==================== Keyboard Shortcuts ====================
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      templateDropdown.classList.remove("visible");
      if (diffOverlay.classList.contains("visible")) closeDiffOverlay();
    }
    if (e.ctrlKey && e.shiftKey && (e.key === "S" || e.key === "s")) {
      e.preventDefault();
      btnSave.click();
    }
    // Paste as plain text into the note.
    if (e.ctrlKey && e.shiftKey && (e.key === "V" || e.key === "v")) {
      if (document.activeElement === noteContent || noteContent.contains(document.activeElement)) {
        e.preventDefault();
        navigator.clipboard.readText().then(function (text) {
          if (text) document.execCommand("insertText", false, text);
        }).catch(function () { /* clipboard access denied */ });
      }
    }
  });

  window.addEventListener("beforeunload", function () {
    // The last second or so of typing is still waiting for the autosave timer.
    // Hand it to the main process now, which writes it before the app exits.
    if (autosavePending && !(isEditorEmpty() && !ticketIdInput.value.trim())) {
      autosavePending = false;
      api.send(PLUGIN_ID, "save-note-now", {
        ticketId: ticketIdInput.value.trim() || "general",
        noteContent: getEditorContent(),
      });
    }
    // Persisted so the next launch can skip draft restoration when the user closed cleanly.
    const blankAtClose = isEditorEmpty() && !ticketIdInput.value.trim();
    api.send(PLUGIN_ID, "save-editor-state", { blankAtClose });
  });

  // ==================== Storage Warning ====================
  async function checkBackupSize() {
    const warningMb = appSettings.backupStorageWarningMb ?? 100;
    if (!warningMb) return;
    try {
      const result = await store.checkBackupSize();
      if (result.error || result.totalMb === undefined) return;
      if (result.totalMb < warningMb) return;
      notify("storage-warning", "Backup Storage Warning",
        `Your note backups are using ${result.totalMb} MB (threshold: ${warningMb} MB). Consider reducing the backup retention period or clearing old snapshots.`,
        { label: "Open Backup Folder", onClick: function () { store.openBackupFolder(); } });
    } catch {
      // Silently skip
    }
  }

  // ==================== Imported Notes ====================
  // Notes copied over from ConnectWise Manage++ at startup (see legacy-import.js).
  async function showLegacyImport() {
    let results;
    try { results = await store.legacyImportResult(); } catch { return; }
    if (!Array.isArray(results)) return;
    for (const r of results) {
      if (r.error) {
        notify("legacy-import", "Old Notes Not Imported",
          `Notes from ${r.source} could not be copied: ${r.error}`);
        continue;
      }
      const notes = (r.drafts || 0) + (r.draftsAsSnapshots || 0) + (r.snapshots || 0);
      if (!notes) continue;
      notify("legacy-import", `Notes Imported from ${r.source}`,
        `Copied ${notes} saved note${notes === 1 ? "" : "s"} for ${r.tickets} ticket${r.tickets === 1 ? "" : "s"}. ` +
        "ConnectWise tickets are listed as CW-<number>. Nothing already in MSP++ was replaced.",
        { label: "Open Backup Folder", onClick: function () { store.openBackupFolder(); } });
      refreshTicketList();
    }
  }

  // ==================== Notes Provider ====================
  // Backs pluginAPI.notes for every plugin.
  api.notes.registerProvider({
    toolbar: document.getElementById("editor-toolbar"),
    actionsRow: document.getElementById("fs-sync-buttons"),
    getContent: function () { return getEditorContent(); },
    setContent: function (html) {
      setEditorContent(html);
      clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(performAutosave, AUTOSAVE_DELAY);
      autosavePending = true;
      // Setting innerHTML fires no input event, so live sync is told here.
      if (activeTabId) schedulePush(activeTabId);
    },
    getTicketId: function () { return ticketIdInput.value.trim() || null; },
    getPlainText: function () { return getEditorPlainText(); },
    saveSnapshot: function (incomingText, options) {
      return snapshotBeforeBulkImport(incomingText, !!(options && options.force));
    },
    focusTab: function () { sidePanelTab.activate(); },
  });

  // ==================== Init ====================
  applySettings(appSettings);
  loadAutosaved();
  checkBackupSize();
  showLegacyImport();
  const active = api.browser.getActiveTab();
  if (active) onTabActivated(active.tabId);
}());
