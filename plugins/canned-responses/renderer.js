// Canned Responses plugin — main window renderer
//
// A "Replies" tab in the side panel lists the saved responses (managed in
// Settings → Canned Responses). Clicking one fills in its placeholders and
// inserts it at the cursor in the reply box of the ticket open in the active tab.
// The reply box is reached through the tab's site plugin (pluginAPI.sites, the
// adapter's "reply" part), so it works on any site that supports it: Freshservice
// and ConnectWise Manage today. Copy puts the filled-in text on the clipboard for
// anywhere else.
//
// Text expander: a response can have a trigger such as ";vpn". It works in the
// app's editors marked data-text-expand (the Notes tab) and in web pages, where a small script in
// the tab's page watches what is typed (nothing leaves the page and no keystrokes
// are stored) and, when a trigger is typed at the end of a word, reports it here
// through a console message (the script runs in an isolated world, so the page
// can read neither the triggers nor the token). This side then removes the trigger and types the
// filled-in reply in its place. Local only: no API calls beyond the ones the
// placeholders already use, and no polling.
//
// The pure helpers at the top are exported for tests when loaded under Node.
/* global module */
(function () {
  "use strict";

  // {{ name }} placeholders, case-insensitive, spaces allowed inside the braces.
  const PLACEHOLDER_PATTERN = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;
  const KNOWN_PLACEHOLDERS = [
    "requester", "requester_first", "subject", "ticket", "agent", "agent_first", "date", "time", "site",
  ];
  // Placeholders that need the site to read the ticket.
  const CONTEXT_PLACEHOLDERS = new Set(["requester", "requester_first", "subject"]);

  function firstWord(name) {
    return String(name || "").trim().split(/\s+/)[0] || "";
  }

  // Placeholder names used in a body (lowercase, known ones only, no repeats).
  function placeholdersIn(body) {
    const out = [];
    String(body || "").replace(PLACEHOLDER_PATTERN, function (whole, name) {
      const key = name.toLowerCase();
      if (KNOWN_PLACEHOLDERS.includes(key) && !out.includes(key)) out.push(key);
      return whole;
    });
    return out;
  }

  function needsContext(body) {
    return placeholdersIn(body).some(function (k) { return CONTEXT_PLACEHOLDERS.has(k); });
  }

  // The values placeholders are filled with. ctx: { record, context, agentName,
  // siteName, now }. Missing values are left out.
  function placeholderValues(ctx) {
    const c = (ctx && ctx.context) || {};
    const record = (ctx && ctx.record) || {};
    const now = (ctx && ctx.now) || new Date();
    const values = {};
    const set = function (k, v) { const s = String(v || "").trim(); if (s) values[k] = s; };
    set("requester", c.requester);
    set("requester_first", c.requesterFirstName || firstWord(c.requester));
    set("subject", c.subject);
    set("ticket", record.id || record.ticket);
    set("agent", ctx && ctx.agentName);
    set("agent_first", firstWord(ctx && ctx.agentName));
    set("site", ctx && ctx.siteName);
    set("date", now.toLocaleDateString());
    set("time", now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    return values;
  }

  // Fills the known placeholders. Ones with no value stay in the text, so they
  // stand out in the reply box, and are listed in `missing`. Unknown names are
  // left alone.
  function fillPlaceholders(body, values) {
    const missing = [];
    const text = String(body || "").replace(PLACEHOLDER_PATTERN, function (whole, name) {
      const key = name.toLowerCase();
      if (!KNOWN_PLACEHOLDERS.includes(key)) return whole;
      if (values && Object.prototype.hasOwnProperty.call(values, key)) return values[key];
      if (!missing.includes(key)) missing.push(key);
      return whole;
    });
    return { text: text, missing: missing };
  }

  function sanitize(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (r) {
      return r && typeof r.id === "string" && typeof r.title === "string" && typeof r.body === "string";
    }).map(function (r) {
      return {
        id: r.id, title: r.title, body: r.body,
        category: typeof r.category === "string" ? r.category.trim() : "",
        trigger: typeof r.trigger === "string" ? r.trigger.trim() : "",
      };
    });
  }

  // Responses matching every word of the query (in title, category or body),
  // grouped by category in the order categories first appear. Uncategorised first.
  function filterAndGroup(list, query) {
    const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
    const hits = list.filter(function (r) {
      if (!words.length) return true;
      const hay = (r.title + "\n" + (r.category || "") + "\n" + (r.trigger || "") + "\n" + r.body).toLowerCase();
      return words.every(function (w) { return hay.includes(w); });
    });
    const groups = [];
    const byName = new Map();
    const none = { category: "", items: [] };
    hits.forEach(function (r) {
      const cat = r.category || "";
      if (!cat) { none.items.push(r); return; }
      let g = byName.get(cat.toLowerCase());
      if (!g) { g = { category: cat, items: [] }; byName.set(cat.toLowerCase(), g); groups.push(g); }
      g.items.push(r);
    });
    if (none.items.length) groups.unshift(none);
    return groups;
  }

  function preview(body) {
    const line = String(body || "").replace(/\s+/g, " ").trim();
    return line.length > 90 ? line.substring(0, 90) + "…" : line;
  }


  // ---------- Text expander ----------

  const EXPAND_PREFIX = "__mspCannedExpand__:";

  // { "<lowercase trigger>": "<response id>" } for the responses that have one.
  function buildTriggerMap(list) {
    const map = {};
    (Array.isArray(list) ? list : []).forEach(function (r) {
      const t = r && typeof r.trigger === "string" ? r.trigger.trim().toLowerCase() : "";
      if (t.length >= 2 && !/\s/.test(t) && !Object.prototype.hasOwnProperty.call(map, t)) map[t] = r.id;
    });
    return map;
  }

  // textBefore, findTrigger, removeTrigger and typeText run both in web pages
  // (their source is put into the scripts below) and directly in the app's own
  // editors, so each only uses its arguments and the standard page globals.

  // The text before the caret in a text field or rich editor, or null.
  function textBefore(el) {
    const TEXT_TYPES = { text: 1, search: 1, email: 1, url: 1, tel: 1 };
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      if (el.tagName === 'INPUT' && !TEXT_TYPES[String(el.type || 'text').toLowerCase()]) return null;
      let pos;
      try { pos = el.selectionStart; } catch { pos = null; }
      if (typeof pos !== 'number' || pos !== el.selectionEnd) return null;
      return el.value.slice(0, pos);
    }
    if (!el.isContentEditable) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
    const node = sel.anchorNode;
    if (!node || node.nodeType !== 3 || !el.contains(node)) return null;
    return node.data.slice(0, sel.anchorOffset);
  }

  // The trigger just typed at the end of `before`, after a space or at the start.
  function findTrigger(before, map) {
    if (!before) return null;
    const lower = before.toLowerCase();
    for (const key in map) {
      if (!Object.prototype.hasOwnProperty.call(map, key) || lower.length < key.length) continue;
      if (lower.slice(lower.length - key.length) !== key) continue;
      const prev = before.charAt(before.length - key.length - 1);
      if (prev && !/\s/.test(prev)) continue;
      return key;
    }
    return null;
  }

  // Finds the field being typed in, checks that `trigger` is still just before
  // the caret and deletes it. Returns { kind } or null if it can't.
  function removeTrigger(trigger) {
    const el = document.activeElement;
    if (!el) return null;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      let pos;
      try { pos = el.selectionStart; } catch { return null; }
      if (typeof pos !== 'number' || pos !== el.selectionEnd || pos < trigger.length) return null;
      if (el.value.slice(pos - trigger.length, pos).toLowerCase() !== trigger.toLowerCase()) return null;
      el.setRangeText('', pos - trigger.length, pos, 'end');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return { kind: 'field' };
    }
    if (!el.isContentEditable) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
    const node = sel.anchorNode;
    const end = sel.anchorOffset;
    if (!node || node.nodeType !== 3 || !el.contains(node) || end < trigger.length) return null;
    if (node.data.slice(end - trigger.length, end).toLowerCase() !== trigger.toLowerCase()) return null;
    const range = document.createRange();
    range.setStart(node, end - trigger.length);
    range.setEnd(node, end);
    sel.removeAllRanges();
    sel.addRange(range);
    let ok;
    try { ok = document.execCommand('delete'); } catch { ok = false; }
    if (!ok) { range.deleteContents(); el.dispatchEvent(new Event('input', { bubbles: true })); }
    return { kind: 'editable' };
  }

  // Types `text` at the caret of the focused field. Returns true if it went in.
  function typeText(text) {
    const el = document.activeElement;
    if (!el) return false;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (typeof start !== 'number') return false;
      el.setRangeText(text, start, end, 'end');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    if (!el.isContentEditable) return false;
    try { return !!document.execCommand('insertText', false, text); } catch { return false; }
  }

  // The script that runs in the page. It reports `EXPAND_PREFIX + token + JSON`
  // with { trigger } through console.debug when a trigger has just been typed.
  // Running it again only swaps in the new trigger map and token.
  function buildWatcherScript(map, token) {
    return `(function() {
      var state = window.__mspCannedExpander;
      if (state) { state.map = ${JSON.stringify(map)}; state.token = ${JSON.stringify(token)}; return true; }
      state = window.__mspCannedExpander = { map: ${JSON.stringify(map)}, token: ${JSON.stringify(token)} };
      var log = console.debug.bind(console);
      var textBefore = ${textBefore.toString()};
      var findTrigger = ${findTrigger.toString()};
      // A page can make "trusted" insertText input with document.execCommand,
      // but not a real key press: only expand soon after one.
      var lastKey = 0;
      document.addEventListener('keydown', function(e) {
        if (e.isTrusted) lastKey = Date.now();
      }, true);
      document.addEventListener('input', function(e) {
        if (!e.isTrusted || e.inputType !== 'insertText') return;
        if (Date.now() - lastKey > 1000) return;
        var el = e.target;
        if (!el || el.nodeType !== 1) return;
        var key = findTrigger(textBefore(el), state.map);
        if (key) log(${JSON.stringify(EXPAND_PREFIX)} + state.token + ':' + JSON.stringify({ trigger: key }));
      }, true);
      return true;
    })()`;
  }

  function buildRemoveTriggerScript(trigger) {
    return `(${removeTrigger.toString()})(${JSON.stringify(String(trigger))})`;
  }

  function buildTypeTextScript(text) {
    return `(${typeText.toString()})(${JSON.stringify(String(text == null ? "" : text))})`;
  }

  // The trigger named in a console message, or null if the message isn't ours.
  function parseExpandMessage(message, token) {
    const head = EXPAND_PREFIX + token + ":";
    if (typeof message !== "string" || !message.startsWith(head)) return null;
    try {
      const data = JSON.parse(message.slice(head.length));
      return data && typeof data.trigger === "string" ? data.trigger.toLowerCase() : null;
    } catch { return null; }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      placeholdersIn, needsContext, placeholderValues, fillPlaceholders, sanitize, filterAndGroup, preview,
      KNOWN_PLACEHOLDERS,
      buildTriggerMap, buildWatcherScript, buildRemoveTriggerScript, buildTypeTextScript, parseExpandMessage,
      EXPAND_PREFIX,
    };
    return;
  }

  // ==================== Side panel tab ====================

  const api = window.pluginAPI;
  const PLUGIN_ID = "canned-responses";
  if (!api || !api.ui || typeof api.ui.addSidePanelTab !== "function") return;

  let settings = api.getSettings();
  let responses = sanitize(settings.cannedResponses);

  const tab = api.ui.addSidePanelTab({
    id: "canned-responses",
    label: "Replies",
    icon: "💬",
    title: "Canned Responses: insert a saved reply into the ticket",
    order: 30,
  });
  const panel = tab.element;
  panel.classList.add("cr-panel");
  panel.innerHTML =
    '<div class="cr-header">' +
    '  <input type="search" id="cr-search" class="cr-search" placeholder="Search replies… (Enter inserts)" spellcheck="false" autocomplete="off" />' +
    '  <button type="button" id="cr-manage" class="btn btn-small btn-secondary" title="Add and edit replies in Settings">Manage</button>' +
    "</div>" +
    '<div id="cr-list" class="cr-list" role="listbox" aria-label="Canned responses"></div>' +
    '<div id="cr-status" class="cr-status" aria-live="polite"></div>';

  const elSearch = panel.querySelector("#cr-search");
  const elList = panel.querySelector("#cr-list");
  const elStatus = panel.querySelector("#cr-status");
  let highlightId = null;
  let busy = false;

  function setStatus(text, kind) {
    elStatus.textContent = text || "";
    elStatus.className = "cr-status" + (kind ? " cr-status-" + kind : "");
  }

  function visibleItems() {
    return Array.prototype.slice.call(elList.querySelectorAll(".cr-item"));
  }

  function openSettings() {
    if (window.backupAPI && typeof window.backupAPI.openSettingsWindow === "function") {
      window.backupAPI.openSettingsWindow();
    }
  }

  function render() {
    elList.innerHTML = "";
    if (!responses.length) {
      const empty = document.createElement("div");
      empty.className = "cr-empty";
      empty.innerHTML = "<p>No canned responses yet.</p><p>Add replies you send often in " +
        "<strong>Settings → Canned Responses</strong>, then click one here to put it in the reply box.</p>";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-small btn-primary";
      btn.textContent = "Add replies";
      btn.addEventListener("click", openSettings);
      empty.appendChild(btn);
      elList.appendChild(empty);
      return;
    }
    const groups = filterAndGroup(responses, elSearch.value);
    if (!groups.length) {
      const none = document.createElement("div");
      none.className = "cr-empty";
      none.textContent = "No replies match.";
      elList.appendChild(none);
      return;
    }
    const ids = [];
    groups.forEach(function (g) {
      if (g.category) {
        const h = document.createElement("div");
        h.className = "cr-group";
        h.textContent = g.category;
        elList.appendChild(h);
      }
      g.items.forEach(function (r) {
        ids.push(r.id);
        const row = document.createElement("div");
        row.className = "cr-row";

        const item = document.createElement("button");
        item.type = "button";
        item.className = "cr-item";
        item.dataset.id = r.id;
        item.setAttribute("role", "option");
        item.title = "Insert into the reply box\n\n" + r.body.substring(0, 600);
        const t = document.createElement("span");
        t.className = "cr-item-title";
        t.textContent = r.title;
        const p = document.createElement("span");
        p.className = "cr-item-preview";
        p.textContent = preview(r.body);
        if (r.trigger) {
          const trg = document.createElement("code");
          trg.className = "cr-item-trigger";
          trg.textContent = r.trigger;
          t.appendChild(trg);
        }
        item.appendChild(t);
        item.appendChild(p);
        item.addEventListener("click", function () { insert(r); });

        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "btn btn-small btn-secondary cr-copy";
        copy.textContent = "Copy";
        copy.title = "Copy to the clipboard with the placeholders filled in";
        copy.addEventListener("click", function () { copyResponse(r); });

        row.appendChild(item);
        row.appendChild(copy);
        elList.appendChild(row);
      });
    });
    if (!ids.includes(highlightId)) highlightId = elSearch.value.trim() ? ids[0] : null;
    applyHighlight();
  }

  function applyHighlight() {
    visibleItems().forEach(function (el) {
      const on = el.dataset.id === highlightId;
      el.classList.toggle("cr-item-active", on);
      el.setAttribute("aria-selected", on ? "true" : "false");
      if (on) el.scrollIntoView({ block: "nearest" });
    });
  }

  function findResponse(id) {
    return responses.find(function (r) { return r.id === id; }) || null;
  }

  function label(name) { return "{{" + name + "}}"; }

  // Fills a response's placeholders for a tab (the active one unless `target`,
  // { site, webview }, is given). Returns { text, missing, at }.
  async function prepare(r, target) {
    const at = target || (api.sites && typeof api.sites.forActiveTab === "function" ? api.sites.forActiveTab() : null);
    let record = null;
    let context = {};
    if (at && at.site.recordScript) {
      try { record = await at.webview.executeJavaScript(at.site.recordScript); } catch { record = null; }
    }
    if (at && at.site.reply && typeof at.site.reply.readContext === "function" && needsContext(r.body)) {
      try {
        let url = "";
        try { url = at.webview.getURL(); } catch { /* no url */ }
        context = (await at.site.reply.readContext({ webview: at.webview, url: url, record: record })) || {};
      } catch (e) { console.warn("[Canned Responses] readContext:", e); context = {}; }
    }
    const values = placeholderValues({
      record: record && record.ticket ? record : null,
      context: context,
      agentName: settings.cannedResponsesAgentName,
      siteName: at ? at.site.name : "",
    });
    const filled = fillPlaceholders(r.body, values);
    return { text: filled.text, missing: filled.missing, at: at };
  }

  function missingNote(missing) {
    if (!missing.length) return "";
    return " Fill in " + missing.map(label).join(", ") + " before sending" +
      (missing.some(function (k) { return k.startsWith("agent"); }) ? " (set your name in Settings → Canned Responses)" : "") + ".";
  }

  async function insert(r) {
    if (busy) return;
    busy = true;
    highlightId = r.id;
    applyHighlight();
    try {
      const at = api.sites && typeof api.sites.forActiveTab === "function" ? api.sites.forActiveTab() : null;
      if (!at || !at.site.reply) {
        setStatus("This tab isn't a ticket on a site that supports inserting replies. Use Copy instead.", "error");
        return;
      }
      setStatus("Inserting…");
      const prepared = await prepare(r);
      let result = null;
      try {
        result = await at.webview.executeJavaScript(at.site.reply.buildInsertScript(prepared.text));
      } catch (e) {
        console.error("[Canned Responses] insert:", e);
        setStatus("Couldn't insert into the page. Use Copy instead.", "error");
        return;
      }
      if (!result) {
        setStatus("No " + at.site.reply.label + " is open. Open it on the ticket (for example click Reply), then try again.", "error");
        return;
      }
      setStatus("Inserted “" + r.title + "”." + missingNote(prepared.missing), prepared.missing.length ? "warn" : "ok");
      try { at.webview.focus(); } catch { /* ignore */ }
    } finally {
      busy = false;
    }
  }

  async function copyResponse(r) {
    try {
      const prepared = await prepare(r);
      await navigator.clipboard.writeText(prepared.text);
      setStatus("Copied “" + r.title + "”." + missingNote(prepared.missing), prepared.missing.length ? "warn" : "ok");
    } catch (e) {
      console.error("[Canned Responses] copy:", e);
      setStatus("Couldn't copy to the clipboard.", "error");
    }
  }

  elSearch.addEventListener("input", function () { highlightId = null; render(); });
  elSearch.addEventListener("keydown", function (e) {
    const items = visibleItems();
    if (!items.length) return;
    let idx = items.findIndex(function (el) { return el.dataset.id === highlightId; });
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      idx = e.key === "ArrowDown" ? Math.min(items.length - 1, idx + 1) : Math.max(0, idx - 1);
      highlightId = items[idx].dataset.id;
      applyHighlight();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = findResponse(highlightId || items[0].dataset.id);
      if (r) insert(r);
    } else if (e.key === "Escape" && elSearch.value) {
      e.preventDefault();
      elSearch.value = "";
      highlightId = null;
      render();
    }
  });
  panel.querySelector("#cr-manage").addEventListener("click", openSettings);
  tab.onShow(function () { setTimeout(function () { elSearch.focus(); }, 0); });

  api.events.on("settings:changed", function (s) {
    settings = s || {};
    responses = sanitize(settings.cannedResponses);
    render();
    refreshWatchers();
  });


  // ==================== Text expander ====================

  const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const watched = new Map(); // tabId -> { webview, injected, onReady, onMessage }
  let triggerMap = buildTriggerMap(responses);
  let expanding = false;

  function siteTarget(webview) {
    const site = api.sites && typeof api.sites.forWebview === "function" ? api.sites.forWebview(webview) : null;
    return site ? { site: site, webview: webview } : null;
  }

  // Ticket sites only, unless "Expand in any web page" is on.
  function mayExpandIn(webview) {
    if (settings.cannedResponsesExpander === false || !Object.keys(triggerMap).length) return false;
    return settings.cannedResponsesExpandAnywhere === true || !!siteTarget(webview);
  }

  function injectWatcher(entry) {
    const on = mayExpandIn(entry.webview);
    if (!on && !entry.injected) return;
    let url;
    try { url = entry.webview.getURL(); } catch { return; /* not attached yet */ }
    if (!/^https?:/i.test(url)) return;
    let wcId;
    try { wcId = entry.webview.getWebContentsId(); } catch { return; /* not attached yet */ }
    // Runs in an isolated world (main.js), never the page's own, so the page
    // can't read the triggers or the token, or fake a typed trigger. If the
    // watcher can't be injected that way, nothing is injected.
    Promise.resolve(api.invoke(PLUGIN_ID, "inject-watcher", { webContentsId: wcId, code: buildWatcherScript(on ? triggerMap : {}, token) }))
      .then(function (res) { if (res && res.ok) entry.injected = true; })
      .catch(function () { /* page not ready or gone; dom-ready tries again */ });
  }

  async function expand(webview, trigger) {
    const id = triggerMap[trigger];
    const r = id ? findResponse(id) : null;
    if (!r || expanding || !mayExpandIn(webview)) return;
    expanding = true;
    try {
      const prepared = await prepare(r, siteTarget(webview));
      const removed = await webview.executeJavaScript(buildRemoveTriggerScript(trigger));
      if (!removed) return; // moved on, or typed more: leave what was typed alone
      let typed = await webview.executeJavaScript(buildTypeTextScript(prepared.text));
      if (!typed) {
        // The field wouldn't take typed text; try the site's own reply insert.
        const at = siteTarget(webview);
        if (at && at.site.reply) {
          try { typed = !!(await webview.executeJavaScript(at.site.reply.buildInsertScript(prepared.text))); } catch { typed = false; }
        }
      }
      if (typed) {
        setStatus("Expanded " + trigger + " to “" + r.title + "”." + missingNote(prepared.missing), prepared.missing.length ? "warn" : "ok");
      } else {
        setStatus("Couldn't expand " + trigger + " here. Click “" + r.title + "” to insert it instead.", "error");
      }
    } catch (e) {
      console.error("[Canned Responses] expand:", e);
    } finally {
      expanding = false;
    }
  }

  // The app's own editors (side panel) aren't web pages in a tab. A plugin opts
  // one in with a data-text-expand attribute; Note Backup's Notes tab does.
  async function expandHere(el, trigger) {
    const r = findResponse(triggerMap[trigger]);
    if (!r || expanding) return;
    expanding = true;
    try {
      const prepared = await prepare(r);
      // Moved to another field, or typed more: leave what was typed alone.
      if (document.activeElement !== el || !removeTrigger(trigger)) return;
      if (typeText(prepared.text)) {
        setStatus("Expanded " + trigger + " to “" + r.title + "”." + missingNote(prepared.missing), prepared.missing.length ? "warn" : "ok");
      } else {
        setStatus("Couldn't expand " + trigger + " here. Use Copy on “" + r.title + "” instead.", "error");
      }
    } catch (e) {
      console.error("[Canned Responses] expand:", e);
    } finally {
      expanding = false;
    }
  }

  document.addEventListener("input", function (e) {
    if (!e.isTrusted || e.inputType !== "insertText" || settings.cannedResponsesExpander === false) return;
    const el = e.target;
    if (!el || typeof el.closest !== "function" || !el.closest("[data-text-expand]")) return;
    const trigger = findTrigger(textBefore(el), triggerMap);
    if (trigger) expandHere(el, trigger);
  }, true);

  function watchTab(info) {
    if (!info || !info.webview || watched.has(info.tabId)) return;
    const entry = { webview: info.webview, injected: false };
    entry.onReady = function () { injectWatcher(entry); };
    entry.onMessage = function (e) {
      const trigger = parseExpandMessage(e && e.message, token);
      if (trigger) expand(entry.webview, trigger);
    };
    info.webview.addEventListener("dom-ready", entry.onReady);
    info.webview.addEventListener("console-message", entry.onMessage);
    watched.set(info.tabId, entry);
    injectWatcher(entry);
  }

  function unwatchTab(info) {
    const entry = info && watched.get(info.tabId);
    if (!entry) return;
    entry.webview.removeEventListener("dom-ready", entry.onReady);
    entry.webview.removeEventListener("console-message", entry.onMessage);
    watched.delete(info.tabId);
  }

  function refreshWatchers() {
    triggerMap = buildTriggerMap(responses);
    watched.forEach(injectWatcher);
  }

  if (api.browser && typeof api.browser.getTabs === "function") {
    api.browser.getTabs().forEach(watchTab);
    api.events.on("tab:created", watchTab);
    api.events.on("tab:closed", unwatchTab);
  }

  render();
})();
