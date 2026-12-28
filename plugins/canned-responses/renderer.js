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
// With tickets ticked in a site's ticket list (the adapter's "ticketList" part)
// and no editor open, a click instead opens a box that sends the response to
// each of them as a reply or a note, after confirmation.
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

  // ---------- Sending to tickets ticked in the list ----------

  const MAX_SEND_TICKETS = 30;
  // Longer waits than this end the run instead.
  const MAX_RETRY_WAIT_SECONDS = 60;
  const REPEAT_WINDOW_MS = 10 * 60 * 1000;
  const LEFTOVER_PATTERN = /\{\{\s*[\w.-]+\s*\}\}/g;
  const KINDS = {
    reply: { label: "Reply", help: "Emailed to the requester.", noun: "reply" },
    public: { label: "Public note", help: "The requester can see it on the portal.", noun: "public note" },
    private: { label: "Internal note", help: "Only agents can see it.", noun: "internal note" },
  };

  function needsDetails(body, kind) { return kind === "reply" || needsContext(body); }

  // One ticket's text. env: { agentName, siteName, now }. `missing` lists the
  // names of every {{placeholder}} still in the text, unknown ones included.
  function ticketText(body, ticket, env) {
    const details = ticket.details || {};
    const values = placeholderValues(Object.assign({}, env, {
      record: { id: ticket.id },
      context: {
        subject: details.subject || ticket.subject,
        requester: details.requester,
        requesterFirstName: details.requesterFirstName,
      },
    }));
    const text = fillPlaceholders(body, values).text;
    const missing = [];
    (text.match(LEFTOVER_PATTERN) || []).forEach(function (m) {
      const name = m.replace(/[{}\s]/g, "").toLowerCase();
      if (!missing.includes(name)) missing.push(name);
    });
    return { text: text, missing: missing };
  }

  function actionLabel(kind, count) {
    if (kind === "reply") return count === 1 ? "Email the requester" : "Email " + count + " requesters";
    const noun = KINDS[kind].noun;
    return count === 1 ? "Add " + noun : "Add " + count + " " + noun + "s";
  }

  // Whether the box can send. tickets: [{ id, details, missing, recentMinutes }].
  // options: { needsDetails, unreadable, confirmed }. Returns { block (why
  // nothing can be sent), problems: { id: why }, needsConfirm, canSend, label }.
  function sendState(tickets, kind, options) {
    const o = options || {};
    const count = tickets.length;
    let block = "";
    if (o.unreadable > 0) {
      block = "MSP++ couldn't tell which ticket " + o.unreadable + " of the ticked rows " +
        (o.unreadable === 1 ? "is" : "are") + ". Nothing can be sent from here.";
    } else if (count > MAX_SEND_TICKETS) {
      block = count + " tickets are ticked. Send to " + MAX_SEND_TICKETS + " at most: tick fewer, or remove some here.";
    } else if (!count) {
      block = "No tickets left.";
    }
    const problems = {};
    let waiting = false;
    tickets.forEach(function (t) {
      const d = t.details;
      if (o.needsDetails && !d) { waiting = true; return; }
      const why = [];
      if (kind === "reply" && d) {
        if (d.gone) why.push("The ticket is deleted or marked as spam.");
        if (!d.requesterEmail) why.push("The requester has no email address.");
      }
      if (t.missing && t.missing.length) why.push("No value for " + t.missing.map(function (n) { return "{{" + n + "}}"; }).join(", ") + ".");
      if (why.length) problems[t.id] = why.join(" ");
    });
    const needsConfirm = (count >= 2 && kind !== "private") ||
      tickets.some(function (t) { return t.recentMinutes !== null && t.recentMinutes !== undefined; });
    return {
      block: block,
      problems: problems,
      needsConfirm: needsConfirm,
      canSend: !block && !waiting && !Object.keys(problems).length && (!needsConfirm || !!o.confirmed),
      label: actionLabel(kind, count),
    };
  }

  // Makes one API call, waiting out one rate limit answer (429, which
  // Freshservice refused, so trying again is safe). `halt`: don't go on.
  async function attempt(call, onError, wait, shouldStop) {
    const run = async function () {
      try { return (await call()) || onError(new Error("Freshservice gave no answer.")); } catch (e) { return onError(e); }
    };
    let res = await run();
    if (res.retryAfter === undefined) return { res: res, halt: !!res.stop };
    if (res.retryAfter > MAX_RETRY_WAIT_SECONDS || shouldStop()) return { res: res, halt: true };
    await wait(res.retryAfter);
    if (shouldStop()) return { res: res, halt: true };
    res = await run();
    return { res: res, halt: !!res.stop || res.retryAfter !== undefined };
  }

  // Sends to the items whose status is "waiting", one at a time and in order,
  // setting each to "sent", "failed", "check" (may have been sent: never sent
  // again) or "notstarted". o: { send(item), wait(seconds), onUpdate(),
  // shouldStop() }.
  async function runSend(items, o) {
    const stopped = o.shouldStop || function () { return false; };
    let halted = false;
    for (const item of items.filter(function (i) { return i.status === "waiting"; })) {
      if (halted || stopped()) { item.status = "notstarted"; continue; }
      item.status = "sending";
      item.error = "";
      o.onUpdate();
      const out = await attempt(function () { return o.send(item); }, function (e) {
        // The call itself failed: there's no telling whether it went.
        return { error: (e && e.message) || String(e), outcome: "unknown", stop: true };
      }, o.wait, stopped);
      const res = out.res;
      if (res.ok) item.status = "sent";
      else {
        item.status = res.outcome === "not-sent" ? "failed" : "check";
        item.error = res.error || "";
      }
      halted = out.halt || item.status === "check";
      o.onUpdate();
    }
    o.onUpdate();
  }

  // Reads the details of the items that have none yet. o: { read(item), wait,
  // onUpdate, shouldStop }. Returns false when it had to give up early.
  async function runRead(items, o) {
    const stopped = o.shouldStop || function () { return false; };
    for (const item of items.slice()) {
      if (item.details) continue;
      if (stopped()) return false;
      const out = await attempt(function () { return o.read(item); }, function (e) {
        return { error: (e && e.message) || String(e) };
      }, o.wait, stopped);
      if (out.res.ticket) { item.details = out.res.ticket; item.readError = ""; }
      else item.readError = out.res.error || "Couldn't read the ticket.";
      o.onUpdate();
      if (out.halt) return false;
    }
    return true;
  }

  function summary(items) {
    const count = function (s) { return items.filter(function (i) { return i.status === s; }).length; };
    let text = "Sent to " + count("sent") + " of " + items.length + ".";
    const rest = [];
    if (count("failed")) rest.push(count("failed") + " failed");
    if (count("check")) rest.push(count("check") + " to check");
    if (count("notstarted")) rest.push(count("notstarted") + " not started");
    if (rest.length) text += " " + rest.join(", ") + ".";
    return text;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      placeholdersIn, needsContext, placeholderValues, fillPlaceholders, sanitize, filterAndGroup, preview,
      KNOWN_PLACEHOLDERS,
      buildTriggerMap, buildWatcherScript, buildRemoveTriggerScript, buildTypeTextScript, parseExpandMessage,
      EXPAND_PREFIX,
      needsDetails, ticketText, sendState, runSend, runRead, summary, MAX_SEND_TICKETS,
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
      window.backupAPI.openSettingsWindow({ plugin: PLUGIN_ID });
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
    if (busy || box) return;
    busy = true;
    highlightId = r.id;
    applyHighlight();
    try {
      const at = api.sites && typeof api.sites.forActiveTab === "function" ? api.sites.forActiveTab() : null;
      if (await sendFromList(r, at)) return;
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

  // ==================== Send from the ticket list ====================

  // When each response was last sent to each ticket, to warn about repeats.
  const recentSends = new Map(); // "host|response|ticket|kind" → time
  let box = null;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(className, text, onClick) {
    const b = element("button", className, text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  function recentKey(item) { return box.host + "|" + box.response.id + "|" + item.id + "|" + box.kind; }

  function recentMinutes(item) {
    const at = recentSends.get(recentKey(item));
    return at && Date.now() - at < REPEAT_WINDOW_MS ? Math.floor((Date.now() - at) / 60000) : null;
  }

  // The tickets as sendState wants them, each with its filled-in text.
  function views() {
    const env = {
      agentName: settings.cannedResponsesAgentName,
      siteName: box.site.name,
      now: box.openedAt,
    };
    return box.items.map(function (item) {
      const filled = ticketText(box.response.body, item, env);
      // Placeholders that only reading the ticket can fill don't count yet.
      const waiting = needsDetails(box.response.body, box.kind) && !item.details;
      return {
        id: item.id, item: item, details: item.details, text: filled.text,
        missing: waiting ? [] : filled.missing,
        recentMinutes: item.status ? null : recentMinutes(item),
      };
    });
  }

  function currentState(list) {
    return sendState(list, box.kind, {
      needsDetails: needsDetails(box.response.body, box.kind),
      unreadable: box.unreadable,
      confirmed: box.confirmed,
    });
  }

  function ticketLink(id) {
    let path = "a";
    try { if (/^\/helpdesk\//i.test(new URL(box.url).pathname)) path = "helpdesk"; } catch { /* keep /a */ }
    try { return new URL("/" + path + "/tickets/" + id, box.url).href; } catch { return ""; }
  }

  function statusLabel(item) {
    return { waiting: "Waiting", sending: "Sending…", sent: "Sent", failed: "Failed", check: "Check ticket", notstarted: "Not started" }[item.status] || "";
  }

  function closeBox() {
    if (!box || box.phase === "sending") return;
    const closing = box;
    box = null;
    closing.closed = true;
    closing.wake();
    closing.overlay.remove();
    elSearch.focus();
  }

  // A rate limit countdown that Stop or closing the box ends early.
  function countdown(current) {
    return function (seconds) {
      return new Promise(function (resolve) {
        let left = Math.max(1, Math.ceil(seconds));
        const show = function () {
          current.countdown = "Freshservice's rate limit was reached. Trying again in " + left + " s.";
          paint();
        };
        const done = function () {
          clearInterval(timer);
          current.countdown = "";
          current.wake = function () {};
          resolve();
        };
        const timer = setInterval(function () { left -= 1; if (left <= 0) done(); else show(); }, 1000);
        current.wake = done;
        show();
      });
    };
  }

  // Reads the tickets the box still needs details for.
  async function readTickets() {
    const current = box;
    if (!current || current.reading || current.readStopped || current.phase !== "edit") return;
    if (!needsDetails(current.response.body, current.kind)) return;
    if (current.unreadable || current.items.length > MAX_SEND_TICKETS) return;
    if (!current.items.some(function (i) { return !i.details && !i.readError; })) return;
    current.reading = true;
    paint();
    const complete = await runRead(current.items.filter(function (i) { return !i.readError; }), {
      read: function (item) {
        return current.site.ticketList.prepare({ url: current.url, id: item.id, kind: current.kind });
      },
      wait: countdown(current),
      onUpdate: paint,
      shouldStop: function () { return current.closed; },
    });
    current.reading = false;
    if (!complete) current.readStopped = true;
    paint();
    // Tickets added back or a type change while reading.
    if (complete) readTickets();
  }

  async function send() {
    const current = box;
    if (!current || current.phase !== "edit" || current.reading) return;
    const list = views();
    const state = currentState(list);
    if (!state.canSend) return;
    // Fixed from here on: what was on screen is what goes.
    current.phase = "sending";
    current.sendKind = current.kind;
    current.sendSignature = current.kind === "reply" && current.signature;
    list.forEach(function (v) { v.item.text = v.text; v.item.status = "waiting"; });
    await deliver(current);
  }

  async function deliver(current) {
    current.phase = "sending";
    current.stop = false;
    paint();
    current.stopButton.focus();
    await runSend(current.items, {
      send: async function (item) {
        const key = recentKey(item);
        let res;
        try {
          res = await current.site.ticketList.send({
            url: current.url, id: item.id, kind: current.sendKind, text: item.text, signature: current.sendSignature,
          });
          return res;
        } finally {
          // Remembered unless it certainly didn't go (a lost call may have).
          if (!res || res.outcome !== "not-sent") recentSends.set(key, Date.now());
        }
      },
      wait: countdown(current),
      onUpdate: paint,
      shouldStop: function () { return current.stop; },
    });
    current.phase = "done";
    paint();
    setStatus(summary(current.items), current.items.every(function (i) { return i.status === "sent"; }) ? "ok" : "warn");
    current.closeButton.focus();
  }

  function retryRest() {
    if (!box || box.phase !== "done") return;
    box.items.forEach(function (i) { if (i.status === "failed" || i.status === "notstarted") i.status = "waiting"; });
    deliver(box);
  }

  function changeSelection() {
    box.confirmed = false;
    paint();
    readTickets();
  }

  function paintTickets(list, state) {
    const active = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : "";
    box.list.textContent = "";
    list.forEach(function (v) {
      const item = v.item;
      const row = element("li", "cr-send-row" + (item.id === box.selected ? " cr-send-row-selected" : ""));
      const main = element("div", "cr-send-row-main");
      const head = element("div", "cr-send-row-head");
      const link = button("cr-send-link", "#" + item.id, function () {
        const url = ticketLink(item.id);
        if (url) api.browser.newTab(url, { activate: false, profile: box.profile });
      });
      link.title = "Open the ticket in a new tab";
      link.dataset.key = "link-" + item.id;
      const pick = button("cr-send-pick", (item.details && item.details.subject) || item.subject || "(no subject)", function () {
        box.selected = item.id;
        paint();
      });
      pick.title = "Preview this ticket's message";
      pick.dataset.key = "pick-" + item.id;
      head.appendChild(link);
      head.appendChild(pick);
      main.appendChild(head);
      const d = item.details;
      if (d) {
        const who = (d.requester || "Unknown requester") +
          (box.kind === "reply" && d.requesterEmail ? " <" + d.requesterEmail + ">" : "");
        main.appendChild(element("div", "cr-send-who", who));
        if (box.kind === "reply" && d.ccCount > 0) {
          main.appendChild(element("div", "cr-send-note", (d.ccCount === 1 ? "1 person" : d.ccCount + " people") +
            " copied on this ticket won't get this."));
        }
      }
      if (v.recentMinutes !== null) {
        main.appendChild(element("div", "cr-send-problem", "Sent to #" + item.id + " " +
          (v.recentMinutes < 1 ? "less than a minute" : v.recentMinutes + (v.recentMinutes === 1 ? " minute" : " minutes")) +
          " ago (or may have been)."));
      }
      if (box.phase === "edit") {
        if (state.problems[item.id]) {
          main.appendChild(element("div", "cr-send-problem", state.problems[item.id]));
          if (v.missing.some(function (n) { return n.startsWith("agent"); })) {
            main.appendChild(button("cr-send-link", "Set your name in Settings → Canned Responses", openSettings));
          }
        }
        if (!item.details && item.readError) main.appendChild(element("div", "cr-send-problem", item.readError));
      }
      if (item.status === "check") {
        main.appendChild(element("div", "cr-send-problem", "May have been sent. Check the ticket. " + item.error));
      } else if (item.status === "failed") {
        main.appendChild(element("div", "cr-send-problem", item.error));
      }
      row.appendChild(main);
      if (item.status) {
        row.appendChild(element("span", "cr-send-status cr-send-status-" + item.status, statusLabel(item)));
      } else {
        const remove = button("cr-send-remove", "✕", function () {
          box.items = box.items.filter(function (i) { return i !== item; });
          if (box.selected === item.id) box.selected = box.items.length ? box.items[0].id : "";
          changeSelection();
        });
        remove.title = "Leave this ticket out";
        remove.setAttribute("aria-label", "Leave out ticket " + item.id);
        remove.dataset.key = "remove-" + item.id;
        row.appendChild(remove);
      }
      box.list.appendChild(row);
    });
    if (active) {
      const again = box.list.querySelector('[data-key="' + active + '"]');
      if (again) again.focus();
      else if (active.startsWith("remove-")) box.closeButton.focus();
    }
  }

  function paint() {
    if (!box || box.closed) return;
    const list = views();
    const state = currentState(list);
    const editing = box.phase === "edit";
    const count = box.items.length;
    box.title.textContent = "Send “" + box.response.title + "” to " +
      (count === 1 ? "ticket #" + box.items[0].id : count + " tickets");

    box.radios.forEach(function (r) { r.checked = r.value === box.kind; r.disabled = !editing; });
    paintTickets(list, state);

    const shown = list.find(function (v) { return v.id === box.selected; }) || list[0];
    box.previewLabel.textContent = shown ? "Preview for #" + shown.id : "";
    box.preview.textContent = shown ? (editing ? shown.text : shown.item.text) : "";

    box.signatureRow.hidden = box.kind !== "reply";
    box.signatureBox.checked = box.signature;
    box.signatureBox.disabled = !editing;

    const sender = box.sender;
    box.senderLine.textContent = !sender ? "" : sender.name ? "Sent as " + sender.name + " (the API key's agent)." : sender.error;

    const showConfirm = editing && state.needsConfirm && !state.block;
    box.confirmRow.hidden = !showConfirm;
    box.confirmBox.checked = box.confirmed;
    box.confirmText.textContent = state.label;

    let message;
    if (editing) {
      const read = box.items.filter(function (i) { return i.details; }).length;
      message = state.block || box.countdown || (box.reading ? "Reading tickets: " + read + " of " + count + "…" : "") ||
        (sender && sender.skipped ? sender.error : "");
    } else if (box.phase === "sending") {
      message = box.countdown || (box.stop ? "Stopping after this ticket…" : "Sending… Anything already sent can't be recalled.");
    } else {
      message = summary(box.items);
    }
    box.message.textContent = message;

    const readFailed = editing && !box.reading && needsDetails(box.response.body, box.kind) &&
      box.items.some(function (i) { return !i.details && (i.readError || box.readStopped); });
    box.readAgain.hidden = !readFailed;
    box.sendButton.hidden = !editing;
    box.sendButton.textContent = state.label;
    box.sendButton.disabled = !state.canSend || box.reading || !!(sender && sender.skipped);
    box.stopButton.hidden = box.phase !== "sending";
    box.stopButton.disabled = !!box.stop;
    box.retryButton.hidden = box.phase !== "done" ||
      !box.items.some(function (i) { return i.status === "failed" || i.status === "notstarted"; });
    box.closeButton.hidden = box.phase === "sending";
    box.closeButton.textContent = box.phase === "done" ? "Close" : "Cancel";
  }

  function trapKeys(e) {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      // Escape cancels only before anything is sent.
      if (box && box.phase !== "sending") closeBox();
    } else if (e.key === "Enter") {
      // Enter never sends.
      const t = e.target;
      if (t === box.sendButton || t === box.retryButton || (t && t.tagName === "INPUT")) e.preventDefault();
    } else if (e.key === "Tab") {
      const stops = Array.prototype.filter.call(box.overlay.querySelectorAll("button, input"), function (n) {
        return !n.disabled && n.offsetParent !== null;
      });
      if (!stops.length) return;
      const at = stops.indexOf(document.activeElement);
      const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at < 0 || at === stops.length - 1 ? 0 : at + 1);
      e.preventDefault();
      stops[next].focus();
    }
  }

  // found: the selection the site read from its ticket list.
  function openSendBox(response, at, url, found) {
    let host = "";
    try { host = new URL(url).hostname; } catch { /* no host */ }
    const info = api.browser && typeof api.browser.getTabs === "function"
      ? api.browser.getTabs().find(function (t) { return t.tabId === at.tabId; }) : null;
    const current = {
      response: response, site: at.site, url: url, host: host,
      profile: info && info.profile ? info.profile.id : "",
      openedAt: new Date(),
      // Internal note first, so a hurried click never emails anyone.
      kind: "private", signature: true, confirmed: false, phase: "edit",
      items: found.tickets.map(function (t) {
        return { id: String(t.id), subject: String(t.subject || ""), details: null, readError: "", status: "", error: "", text: "" };
      }),
      unreadable: Number(found.unreadable) || 0,
      sender: null, reading: false, readStopped: false, countdown: "", stop: false, closed: false,
      wake: function () {},
    };
    current.selected = current.items.length ? current.items[0].id : "";

    const overlay = element("div", "confirm-overlay visible cr-send-overlay");
    const dialog = element("div", "confirm-dialog cr-send-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "cr-send-title");
    const title = element("h3", "cr-send-title");
    title.id = "cr-send-title";
    const body = element("div", "cr-send-body");

    const kinds = element("div", "cr-send-kinds");
    kinds.setAttribute("role", "radiogroup");
    kinds.setAttribute("aria-label", "How to send it");
    current.radios = Object.keys(KINDS).map(function (key) {
      const label = element("label", "cr-send-kind");
      const radio = element("input");
      radio.type = "radio";
      radio.name = "cr-send-kind";
      radio.value = key;
      radio.addEventListener("change", function () {
        if (!radio.checked || current.phase !== "edit") return;
        current.kind = key;
        changeSelection();
      });
      label.appendChild(radio);
      label.appendChild(element("strong", "", KINDS[key].label));
      label.appendChild(element("span", "cr-send-help", KINDS[key].help));
      kinds.appendChild(label);
      return radio;
    });

    const tickets = element("ul", "cr-send-list");
    const previewLabel = element("div", "cr-send-help");
    const previewText = element("div", "cr-send-preview");

    const checkRow = function (onChange) {
      const row = element("label", "cr-send-check");
      const input = element("input");
      input.type = "checkbox";
      input.addEventListener("change", function () { onChange(input.checked); });
      const text = element("span");
      row.appendChild(input);
      row.appendChild(text);
      return { row: row, input: input, text: text };
    };
    const signature = checkRow(function (on) { current.signature = on; paint(); });
    signature.text.textContent = "Add my Freshservice signature";
    const confirm = checkRow(function (on) { current.confirmed = on; paint(); });

    const senderLine = element("div", "cr-send-help");
    [kinds, tickets, previewLabel, previewText, signature.row, senderLine].forEach(function (n) { body.appendChild(n); });

    const message = element("div", "cr-send-message");
    message.setAttribute("aria-live", "polite");
    const buttons = element("div", "confirm-buttons cr-send-buttons");
    const readAgain = button("btn btn-secondary", "Read again", function () {
      current.readStopped = false;
      current.items.forEach(function (i) { i.readError = ""; });
      readTickets();
    });
    const closeButton = button("btn btn-secondary", "Cancel", closeBox);
    const sendButton = button("btn btn-primary", "", send);
    const stopButton = button("btn btn-secondary", "Stop", function () {
      current.stop = true;
      current.wake();
      paint();
    });
    const retryButton = button("btn btn-primary", "Try the rest again", retryRest);
    [readAgain, closeButton, stopButton, retryButton, sendButton].forEach(function (n) { buttons.appendChild(n); });

    [title, body, confirm.row, message, buttons].forEach(function (n) { dialog.appendChild(n); });
    overlay.appendChild(dialog);
    overlay.addEventListener("keydown", trapKeys);

    Object.assign(current, {
      overlay: overlay, title: title, list: tickets, previewLabel: previewLabel, preview: previewText,
      signatureRow: signature.row, signatureBox: signature.input, senderLine: senderLine,
      confirmRow: confirm.row, confirmBox: confirm.input, confirmText: confirm.text,
      message: message, readAgain: readAgain, closeButton: closeButton, sendButton: sendButton,
      stopButton: stopButton, retryButton: retryButton,
    });
    box = current;
    document.body.appendChild(overlay);
    paint();
    closeButton.focus();
    readTickets();

    Promise.resolve()
      .then(function () { return at.site.ticketList.sender(); })
      .catch(function (e) { return { error: (e && e.message) || String(e) }; })
      .then(function (sender) { current.sender = sender || null; if (box === current) paint(); });
  }

  // Opens the box when the tab shows a ticket list with ticked tickets.
  // Returns true when the click has been dealt with.
  async function sendFromList(r, at) {
    if (!at || !at.site.ticketList) return false;
    let found, url;
    try {
      url = at.webview.getURL();
      found = await at.webview.executeJavaScript(at.site.ticketList.selectionScript);
    } catch (e) {
      console.warn("[Canned Responses] ticket selection:", e);
      return false;
    }
    if (!found || !found.onList || found.editorOpen) return false;
    if (!(found.tickets && found.tickets.length) && !found.unreadable) {
      setStatus("Tick one or more tickets in the list, or open a ticket and its reply box.", "error");
      return true;
    }
    setStatus("");
    openSendBox(r, at, url, found);
    return true;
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
    // A name set from the box's link fills {{agent}} in.
    paint();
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
