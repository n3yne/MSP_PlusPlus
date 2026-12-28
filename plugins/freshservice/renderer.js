// Freshservice site plugin — main window renderer
//
// Registers the Freshservice site adapter (pluginAPI.sites, see docs/sites.md).
// Everything that knows what a Freshservice page looks like lives here: which
// hosts are Freshservice, how a record's number is found in the URL or header,
// how the Froala note editor is read, watched and written, how a record's text is
// read for the AI features (REST API first, then the page). Feature plugins (Note Backup, AI Features, Solutions Chat) only
// talk to the adapter, so they work the same way on other sites.
(function () {
  "use strict";

  const api = window.pluginAPI;
  if (!api || !api.sites || typeof api.sites.register !== "function") return;

  const PLUGIN_ID = "freshservice";

  // Freshservice instances (*.freshservice.com) and Freshworks accounts / org SSO
  // (*.freshworks.com, *.myfreshworks.com). Keep in step with manifest.json "site.hosts".
  const FRESHWORKS_HOSTNAME_PATTERN = /(?:^|\.)(?:freshservice|freshworks|myfreshworks)\.com$/i;

  let settings = api.getSettings();
  api.events.on("settings:changed", function (s) { settings = s; });

  // A custom helpdesk domain set up for the API counts as Freshservice too.
  function apiHost() {
    const d = String(settings.fsApiDomain || "").trim().toLowerCase();
    return d && !/[/:]/.test(d) ? d : "";
  }

  // The company alias of the instance (Settings → Freshservice → Alias Host). The app
  // redirects it to the Freshservice host, but a tab can show it while that starts.
  function aliasHost() {
    const d = String(settings.fsAliasHost || "").trim().toLowerCase();
    return d && settings.fsAliasTarget && !/[/:]/.test(d) ? d : "";
  }

  function homeHost() {
    try {
      const u = new URL(settings.defaultUrl || "");
      return u.protocol === "https:" || u.protocol === "http:" ? u.hostname.toLowerCase() : "";
    } catch { return ""; }
  }

  // True when another registered site claims the URL. Guarded so two adapters that
  // ask each other can't recurse.
  let checkingOthers = false;
  function claimedByAnotherSite(url) {
    if (checkingOthers) return false;
    checkingOthers = true;
    try {
      return api.sites.list().some(function (si) {
        if (si.id === PLUGIN_ID) return false;
        try { return si.matchesUrl(url) === true; } catch { return false; }
      });
    } finally {
      checkingOthers = false;
    }
  }

  function matchesUrl(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return false; }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (FRESHWORKS_HOSTNAME_PATTERN.test(host) || (!!apiHost() && host === apiHost())) return true;
    if (!!aliasHost() && host === aliasHost()) return true;
    // A custom helpdesk domain set as the Home URL counts as Freshservice too,
    // unless another site plugin claims it (it could be that site's home page).
    return !!homeHost() && host === homeHost() && !claimedByAnotherSite(url);
  }

  // ==================== Notes field ====================
  //
  // Reads from / writes to whichever Freshservice notes field is currently on screen.
  // Supported field types:
  //   - 'editor'   — rich-text contenteditable (Froala .fr-element, used for ticket
  //                  notes and replies; legacy Redactor and other editors as fallbacks)
  //   - 'textarea' — plain textarea whose name/id/placeholder/label mentions "note"
  //                  (e.g. the note field on the Add Time Entry form)
  //
  // When several fields are visible, the focused one wins, then the one the user
  // last focused (tagged with data-fspp-sync by the watcher), then the first visible.
  // Reads give the field's text and, for the rich editor, its HTML. Pushes write
  // Note Backup's HTML to the rich editor when it sends some, else plain text,
  // and use the Froala API when available so the editor's model and
  // Freshservice's form bindings see the change.

  const FS_FIELD_HELPERS = `
    var FS_RICH_SELECTORS = [
      '.fr-element[contenteditable="true"]',
      '.redactor-editor[contenteditable="true"]',
      '.redactor_editor[contenteditable="true"]',
      '.ql-editor[contenteditable="true"]',
      '.ProseMirror[contenteditable="true"]'
    ];

    function fsIsVisible(el) {
      return !!(el && el.isConnected && el.getClientRects().length > 0);
    }

    function fsIsRichEditor(el) {
      if (!el || el.nodeType !== 1) return false;
      for (var i = 0; i < FS_RICH_SELECTORS.length; i++) {
        if (el.matches(FS_RICH_SELECTORS[i])) return true;
      }
      return false;
    }

    function fsIsNoteTextarea(el) {
      if (!el || el.tagName !== 'TEXTAREA' || el.disabled || el.readOnly) return false;
      var hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' ');
      return /note/i.test(hint);
    }

    function fsIsField(el) {
      return fsIsRichEditor(el) || fsIsNoteTextarea(el);
    }

    // Resolve an arbitrary node (e.g. an event target inside an editor) to its field.
    function fsFieldFor(node) {
      var el = node && node.nodeType === 1 ? node : (node && node.parentElement);
      if (!el) return null;
      if (fsIsNoteTextarea(el)) return el;
      var rich = el.closest(FS_RICH_SELECTORS.join(','));
      return rich || null;
    }

    function fsFindField() {
      var active = fsFieldFor(document.activeElement);
      if (active && fsIsVisible(active)) return active;
      var marked = document.querySelector('[data-fspp-sync]');
      if (marked && fsIsField(marked) && fsIsVisible(marked)) return marked;
      for (var i = 0; i < FS_RICH_SELECTORS.length; i++) {
        var els = document.querySelectorAll(FS_RICH_SELECTORS[i]);
        for (var j = 0; j < els.length; j++) {
          if (fsIsVisible(els[j])) return els[j];
        }
      }
      var tas = document.querySelectorAll('textarea');
      for (var k = 0; k < tas.length; k++) {
        if (fsIsNoteTextarea(tas[k]) && fsIsVisible(tas[k])) return tas[k];
      }
      return null;
    }

    function fsFieldType(el) {
      return el.tagName === 'TEXTAREA' ? 'textarea' : 'editor';
    }

    function fsNormalize(text) {
      return (text || '').replace(/\\u00a0/g, ' ').trim().replace(/\\n{3,}/g, '\\n\\n');
    }

    function fsReadField(el) {
      return fsNormalize(el.tagName === 'TEXTAREA' ? el.value : el.innerText);
    }

    // The rich editor's HTML, so Note Backup can keep formatting and pictures.
    // None for a textarea, or when it's longer than max characters (a picture
    // pasted as data: that Freshservice hasn't uploaded yet can be huge).
    function fsReadHtml(el, max) {
      if (!el || el.tagName === 'TEXTAREA') return undefined;
      var html = el.innerHTML;
      return typeof html === 'string' && html.length <= max ? html : undefined;
    }
  `;

  const FS_NOTES_READ_SCRIPT = `(function() {
    ${FS_FIELD_HELPERS}
    var el = fsFindField();
    if (!el) return null;
    return { type: fsFieldType(el), text: fsReadField(el), html: fsReadHtml(el, ${8 * 1024 * 1024}) };
  })()`;

  // Injected once per page load. Uses console.log as the outbound channel: the
  // Note Backup plugin filters the webview's console messages by the [FS-SYNC]
  // prefix. Freshservice is a single-page app, so the watcher stays installed
  // across in-page navigation and keeps re-detecting fields as editors open and close.
  const FS_WATCHER_SCRIPT = `(function() {
    if (window.__fsSyncWatcherInstalled) return;
    window.__fsSyncWatcherInstalled = true;
    ${FS_FIELD_HELPERS}

    function emit(payload) {
      console.log('[FS-SYNC] ' + JSON.stringify(payload));
    }

    var currentField = null;
    var currentType = null;
    var inputDebounce = null;
    var scanTimer = null;

    function mark(el) {
      var prev = document.querySelectorAll('[data-fspp-sync]');
      for (var i = 0; i < prev.length; i++) {
        if (prev[i] !== el) prev[i].removeAttribute('data-fspp-sync');
      }
      if (el) el.setAttribute('data-fspp-sync', '1');
    }

    function scan() {
      scanTimer = null;
      var el = fsFindField();
      var type = el ? fsFieldType(el) : null;
      if (el !== currentField || type !== currentType) {
        currentField = el;
        currentType = type;
        if (el) mark(el);
        emit({ kind: 'fields', type: type });
      }
    }

    function scheduleScan() {
      if (!scanTimer) scanTimer = setTimeout(scan, 250);
    }

    document.addEventListener('focusin', function(e) {
      var field = fsFieldFor(e.target);
      if (!field) return;
      mark(field);
      scan();
      emit({ kind: 'focus', focused: true });
    }, true);

    document.addEventListener('focusout', function(e) {
      if (fsFieldFor(e.target)) emit({ kind: 'focus', focused: false });
    }, true);

    document.addEventListener('input', function(e) {
      var field = fsFieldFor(e.target);
      if (!field) return;
      clearTimeout(inputDebounce);
      inputDebounce = setTimeout(function() {
        emit({ kind: 'input', field: fsFieldType(field), text: fsReadField(field), html: fsReadHtml(field, ${1024 * 1024}) });
      }, 150);
    }, true);

    scan();

    var obs = new MutationObserver(scheduleScan);
    obs.observe(document.body, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ['style', 'class', 'contenteditable']
    });
  })()`;

  // The agent's signature as plain text, the way the reply editor shows it:
  // a line break for <br> and between block elements, tags dropped. Parsed with
  // DOMParser, which never runs scripts or loads images.
  function signatureHtmlToText(html) {
    if (typeof html !== "string" || !html.trim()) return "";
    const marked = html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table)\s*>/gi, "$&\n");
    let text;
    try {
      text = new DOMParser().parseFromString(marked, "text/html").body.textContent || "";
    } catch { return ""; }
    return text.replace(/\u00a0/g, " ").trim().replace(/\n{3,}/g, "\n\n");
  }

  async function agentSignatureTexts() {
    const res = await api.invoke(PLUGIN_ID, "agent-signature");
    const text = signatureHtmlToText(res && res.signature);
    return text ? [text] : [];
  }

  // richHtml (optional, Note Backup 0.8.12.1+): the notes as HTML, header and
  // footer included, already cleaned by Note Backup. Used for the rich editor;
  // a textarea always gets the plain text.
  function buildPushScript(plainText, richHtml) {
    return `(function() {
      var text = ${JSON.stringify(plainText)};
      var richHtml = ${JSON.stringify(typeof richHtml === "string" && richHtml ? richHtml : null)};
      ${FS_FIELD_HELPERS}

      var el = fsFindField();
      if (!el) return null;

      if (el.tagName === 'TEXTAREA') {
        el.focus();
        // Use the native setter so framework bindings (Ember/React) see a real change.
        var setter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype, 'value'
        ).set;
        setter.call(el, text);
        el.dispatchEvent(new Event('input',  { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { type: 'textarea' };
      }

      // Single paragraph with <br> line breaks: its innerText round-trips to the
      // same plain text, so live-sync echo detection stays stable. Note Backup's
      // HTML, when given, keeps the formatting, pictures and signature instead.
      var html = richHtml || '<p>' + (text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\\n/g, '<br>') || '<br>') + '</p>';

      // Prefer the Froala API (v3/v4 global, then the v2 jQuery plugin) so Froala's
      // model, undo stack, and Freshservice's contentChanged bindings all update.
      try {
        var inst = null;
        if (window.FroalaEditor && Array.isArray(window.FroalaEditor.INSTANCES)) {
          inst = window.FroalaEditor.INSTANCES.find(function(i) {
            return i && i.el === el;
          }) || null;
        }
        if (!inst && window.jQuery) {
          var box = window.jQuery(el).closest('.fr-box').prev();
          var data = box.length ? box.data('froala.editor') : null;
          if (data && data.html) inst = data;
        }
        if (inst && inst.html && typeof inst.html.set === 'function') {
          inst.html.set(html);
          if (inst.undo && typeof inst.undo.saveStep === 'function') inst.undo.saveStep();
          if (inst.events && typeof inst.events.trigger === 'function') {
            inst.events.trigger('contentChanged');
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return { type: 'editor' };
        }
      } catch (froalaErr) { /* fall through to the DOM path */ }

      // Generic contenteditable path: select everything inside the editor and
      // replace it via execCommand so the browser fires native input events.
      el.focus();
      var range = document.createRange();
      range.selectNodeContents(el);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      var ok = false;
      try { ok = document.execCommand('insertHTML', false, html); } catch (cmdErr) { ok = false; }
      if (!ok) {
        el.innerHTML = html;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      // Some editors only sync their model on key events.
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
      return { type: 'editor' };
    })()`;
  }

  // ==================== Reply box (canned responses) ====================
  //
  // Inserts text into the reply or note editor at the cursor, for plugins such as
  // Canned Responses. Uses the same field finder as note sync (the focused editor,
  // then the one last clicked into, then the first visible one). When the caret
  // isn't in the field, the text goes at the end. Never replaces what's there.
  function buildReplyInsertScript(plainText) {
    return `(function() {
      var text = ${JSON.stringify(String(plainText == null ? "" : plainText))};
      ${FS_FIELD_HELPERS}

      var el = fsFindField();
      if (!el) return null;

      if (el.tagName === 'TEXTAREA') {
        el.focus();
        var start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
        var end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
        var next = el.value.slice(0, start) + text + el.value.slice(end);
        var setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(el, next);
        try { el.setSelectionRange(start + text.length, start + text.length); } catch (e) { /* ignore */ }
        el.dispatchEvent(new Event('input',  { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { type: 'textarea' };
      }

      // Blank lines become paragraphs, single line breaks <br>, like the editor's own.
      var escaped = text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      var paras = escaped.split(/\\n\\s*\\n/);
      var html = paras.length > 1
        ? paras.map(function(p) { return '<p>' + (p.replace(/\\n/g, '<br>') || '<br>') + '</p>'; }).join('')
        : escaped.replace(/\\n/g, '<br>');

      // Keep the caret where the user left it; otherwise move it to the end.
      el.focus();
      var sel = window.getSelection();
      var inside = sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer);
      if (!inside && sel) {
        var range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }

      // Froala first (v3/v4 global, then the v2 jQuery plugin) so its model, undo
      // stack and Freshservice's bindings see the change.
      try {
        var inst = null;
        if (window.FroalaEditor && Array.isArray(window.FroalaEditor.INSTANCES)) {
          inst = window.FroalaEditor.INSTANCES.find(function(i) { return i && i.el === el; }) || null;
        }
        if (!inst && window.jQuery) {
          var box = window.jQuery(el).closest('.fr-box').prev();
          var data = box.length ? box.data('froala.editor') : null;
          if (data && data.html) inst = data;
        }
        if (inst && inst.html && typeof inst.html.insert === 'function') {
          inst.html.insert(html);
          if (inst.undo && typeof inst.undo.saveStep === 'function') inst.undo.saveStep();
          if (inst.events && typeof inst.events.trigger === 'function') inst.events.trigger('contentChanged');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return { type: 'editor' };
        }
      } catch (froalaErr) { /* fall through to the DOM path */ }

      var ok = false;
      try { ok = document.execCommand('insertHTML', false, html); } catch (cmdErr) { ok = false; }
      if (!ok) {
        el.insertAdjacentHTML('beforeend', html);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
      return { type: 'editor' };
    })()`;
  }

  // Requester name and subject for placeholders such as {{requester_first}}.
  // Read through the API when it's set up, else from the page.
  const REPLY_CONTEXT_SCRIPT = `(function() {
    function txt(el) { return el ? String(el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() : ''; }
    function first(selectors) {
      for (var i = 0; i < selectors.length; i++) {
        var el = document.querySelector(selectors[i]);
        var t = txt(el);
        if (t && t.length <= 200) return t;
      }
      return '';
    }
    return {
      subject: first(['[data-test-id="ticket-subject"]', '.ticket-subject-heading', '.ticket-subject', 'h1']),
      requester: first([
        '[data-test-id="requester-name"]', '[data-test-id*="requester"] a',
        '.requester-name', '.requester-info a', '.ticket-requester a', 'a[href*="/requesters/"]'
      ])
    };
  })()`;

  async function readReplyContext(ctx) {
    const out = {};
    const record = ctx && ctx.record;
    if (record && record.kind === "ticket" && record.id) {
      let host = "";
      try { host = new URL(ctx.url).hostname; } catch { /* no host */ }
      try {
        const res = await api.invoke(PLUGIN_ID, "get-ticket-fields", { ticketId: record.id, host: host });
        if (res && !res.error) {
          if (res.subject) out.subject = res.subject;
          if (res.requester) out.requester = res.requester;
          if (res.requesterFirstName) out.requesterFirstName = res.requesterFirstName;
        }
      } catch { /* fall back to the page */ }
    }
    if ((!out.subject || !out.requester) && ctx && ctx.webview) {
      try {
        const page = await ctx.webview.executeJavaScript(REPLY_CONTEXT_SCRIPT);
        if (page && !out.subject && page.subject) out.subject = page.subject;
        if (page && !out.requester && page.requester) out.requester = page.requester;
      } catch { /* nothing more to read */ }
    }
    return out;
  }

  // ==================== Ticked tickets in the list ====================
  //
  // Which tickets are ticked in the ticket list, for Canned Responses' "send
  // from the list". Read once when a response is clicked; nothing watches the
  // page. A ticket number only ever comes from a ticket link next to the tick:
  // data- attributes, ids and input values can be internal database ids, which
  // would send to the wrong ticket. A tick that can't be tied to exactly one
  // ticket is counted in `unreadable`, so nothing is sent.
  const TICKET_SELECTION_SCRIPT = `(function() {
    ${FS_FIELD_HELPERS}
    var path = window.location.pathname;
    var onList = /^\\/(?:a|helpdesk)\\/tickets(?:\\/|$)/i.test(path) &&
      !/^\\/(?:a|helpdesk)\\/tickets\\/\\d+(?:\\/|$)/i.test(path);
    var out = { onList: onList, editorOpen: !!fsFindField(), tickets: [], unreadable: 0 };
    if (!onList) return out;

    var ROWS = 'tr, [role="row"]';
    var CHECKS = 'input[type="checkbox"], [role="checkbox"]';
    function links(node) {
      var found = [];
      var all = node.querySelectorAll('a[href]');
      for (var i = 0; i < all.length; i++) {
        var u;
        try { u = new URL(all[i].getAttribute('href'), window.location.href); } catch (e) { continue; }
        var m = u.origin === window.location.origin &&
          /^\\/(?:a|helpdesk)\\/tickets\\/(\\d{1,12})(?:\\/|$)/i.exec(u.pathname);
        if (m) found.push({ id: String(Number(m[1])), text: String(all[i].textContent || '').replace(/\\s+/g, ' ').trim() });
      }
      return found;
    }
    function ids(list) {
      var seen = [];
      list.forEach(function (l) { if (seen.indexOf(l.id) < 0) seen.push(l.id); });
      return seen;
    }
    function headerRow(row) {
      if (row.closest('thead')) return true;
      return !!row.querySelector('th, [role="columnheader"]') && !row.querySelector('th[scope="row"]') &&
        !row.querySelector('td, [role="cell"], [role="gridcell"]');
    }
    // The row a tick is in: a table or grid row, else an item of a list of tickets.
    function rowOf(c) {
      var row = c.closest(ROWS);
      if (row) return row;
      var item = c.closest('li');
      return item && item.parentElement && links(item.parentElement).length ? item : null;
    }
    // The box that ticks every row: not a ticket's own.
    function selectsAll(c) {
      var hint = [c.getAttribute('aria-label'), c.getAttribute('title'), c.getAttribute('name'), c.getAttribute('id')].join(' ');
      return /(?:select|check)[-_ ]?all/i.test(hint);
    }

    var controls = document.querySelectorAll(CHECKS);
    // Whether the list is made of rows: then a box outside them isn't a ticket's.
    var hasListRows = Array.prototype.some.call(document.querySelectorAll(ROWS), function (row) {
      return !headerRow(row) && !!row.querySelector(CHECKS) && links(row).length > 0;
    });
    var byId = {};
    var bad = [];
    for (var i = 0; i < controls.length; i++) {
      var c = controls[i];
      var ticked = c.tagName === 'INPUT' ? c.checked === true : c.getAttribute('aria-checked') === 'true';
      if (!ticked) continue;
      var row = rowOf(c);
      // The box is often hidden behind a styled label, and a row can have no
      // box of its own (display: contents): either being on screen will do.
      if (!(row && fsIsVisible(row)) && !fsIsVisible(c.parentElement)) continue;
      var node = row;
      if (row) {
        if (headerRow(row)) continue;
      } else {
        if (hasListRows || selectsAll(c)) continue;
        node = c.parentElement;
        while (node && node !== document.body && !links(node).length) node = node.parentElement;
      }
      var found = node && node !== document.body ? links(node) : [];
      var own = ids(found).length === 1;
      // Without a row, a wrapper with other check boxes in it isn't this tick's own.
      if (own && !row) {
        own = Array.prototype.every.call(node.querySelectorAll(CHECKS), function (other) {
          return other === c || c.contains(other) || other.contains(c);
        });
      }
      if (!own) {
        var at = row || c;
        if (bad.indexOf(at) < 0) bad.push(at);
        continue;
      }
      var id = found[0].id;
      var subject = found.reduce(function (best, l) { return l.text.length > best.length ? l.text : best; }, '').substring(0, 200);
      if (!byId[id]) { byId[id] = { id: id, subject: subject }; out.tickets.push(byId[id]); }
      else if (subject.length > byId[id].subject.length) byId[id].subject = subject;
    }
    out.unreadable = bad.length;
    return out;
  })()`;

  function listTicket(ctx) {
    return { ticketId: String(ctx.id), host: hostOf(ctx.url) };
  }

  async function listPrepare(ctx) {
    const res = await api.invoke(PLUGIN_ID, "get-reply-target", listTicket(ctx));
    if (!res || res.error) {
      return {
        error: (res && res.error) || "Freshservice didn't send the ticket.",
        stop: !!(res && res.stop), retryAfter: res ? res.retryAfter : undefined,
      };
    }
    return { ticket: Object.assign({}, res, { id: String(ctx.id) }) };
  }

  function listSend(ctx) {
    return api.invoke(PLUGIN_ID, "add-conversation",
      Object.assign(listTicket(ctx), { kind: ctx.kind, text: ctx.text, signature: ctx.signature === true }));
  }

  // Whose name replies and notes go out under: the API key's agent.
  async function listSender() {
    const res = await api.invoke(PLUGIN_ID, "current-agent");
    if (!res || res.error || !res.agent) {
      return { error: (res && res.error) || "Freshservice didn't say who the API key belongs to.", skipped: !!(res && res.skipped) };
    }
    return { name: res.agent.name || res.agent.email };
  }

  // ==================== Record detection ====================
  //
  // Freshservice is a single-page app whose record URLs carry the numeric ID:
  //   /a/tickets/123   (/helpdesk/tickets/123 on the legacy UI) → "123"
  //   /a/changes/45    (/itil/changes/45)                        → "CHN-45"
  //   /a/problems/67   (/itil/problems/67)                       → "PRB-67"
  //   /a/releases/89   (/itil/releases/89)                       → "RL-89"
  // Tickets (incidents and service requests share one number sequence) keep a
  // bare number so "Ticket Number" sorting works; other modules are prefixed so
  // they can't collide with ticket numbers. If the URL doesn't match (custom
  // portal routes, etc.) the page title and record header are checked for a
  // display ID such as "INC-123" or "SR-123". List pages intentionally return
  // nothing — they show many IDs and none of them is "the" open record.
  const TICKET_GRAB_SCRIPT = `(function() {
  var routes = [
    { re: /\\/(?:a|helpdesk)\\/tickets\\/(\\d+)(?:[/?#]|$)/i, prefix: "", kind: "ticket" },
    { re: /\\/(?:a|itil)\\/changes\\/(\\d+)(?:[/?#]|$)/i, prefix: "CHN-", kind: "change" },
    { re: /\\/(?:a|itil)\\/problems\\/(\\d+)(?:[/?#]|$)/i, prefix: "PRB-", kind: "problem" },
    { re: /\\/(?:a|itil)\\/releases\\/(\\d+)(?:[/?#]|$)/i, prefix: "RL-", kind: "release" }
  ];
  var path = window.location.pathname + window.location.hash.replace(/^#/, "");
  for (var i = 0; i < routes.length; i++) {
    var m = path.match(routes[i].re);
    if (m) return found(routes[i].prefix + m[1], routes[i].kind, m[1], "url", path);
  }

  function found(ticket, kind, id, source, text) {
    return { ticket: ticket, kind: kind, id: id, label: kind + " #" + id, source: source, text: String(text || "").substring(0, 100) };
  }

  var KINDS = { CHN: "change", PRB: "problem", RL: "release" };
  function fromDisplayId(text, source) {
    var t = (text || "").match(/\\b(INC|SR)-(\\d+)\\b/);
    if (t) return found(t[2], "ticket", t[2], source, text);
    var o = (text || "").match(/\\b(CHN|PRB|RL)-(\\d+)\\b/);
    if (o) return found(o[1] + "-" + o[2], KINDS[o[1]], o[2], source, text);
    return null;
  }

  // Only trust the title/header on record pages, not list views, and not on
  // pages of other modules (a Solutions article or a dashboard can mention a
  // ticket without being it).
  var onListPage = /\\/(?:a|helpdesk|itil)\\/(?:tickets|changes|problems|releases)\\/?(?:[?#]|$)/i.test(path);
  var onOtherModule = /\\/(?:a|helpdesk|itil|support)\\/(?:solutions|dashboard|reports|analytics|admin|assets|cmdb|contracts|purchase_orders|software|users|requesters|agents|groups|search|projects|announcements|service_catalog|catalog)(?:[/?#]|$)/i.test(path);
  if (!onListPage && !onOtherModule) {
    var fromTitle = fromDisplayId(document.title, "title");
    if (fromTitle) return fromTitle;
    var headers = document.querySelectorAll("h1, h2, [class*=display-id], [class*=displayId], [class*=ticket-id], [class*=ticketId]");
    var maxScan = Math.min(headers.length, 5000);
    for (var h = 0; h < maxScan; h++) {
      var text = headers[h].innerText || headers[h].textContent || "";
      var hit = fromDisplayId(text, "header");
      if (hit) return hit;
    }
  }

  return {
    ticket: null,
    source: "not-found",
    debug: {
      title: document.title,
      url: window.location.href,
      h1: (document.querySelector("h1") || {}).innerText || ""
    }
  };
  })()`;

  // ==================== Record text (AI features) ====================
  //
  // Freshservice renders stored rich text with Froala's read-only ".fr-view" class,
  // so those blocks are gathered first (skipping any open editors), after the
  // record's subject. If none are found, falls back to the main content area's text.
  const SCRAPE_SCRIPT = "(function() {" +
    "var parts = []; var seen = [];" +
    "document.querySelectorAll('.fr-view').forEach(function(el) {" +
    "  if (el.isContentEditable || el.closest('[contenteditable=\"true\"]')) return;" +
    "  if (seen.some(function(s) { return s.contains(el); })) return;" +
    "  var text = (el.innerText || el.textContent || '').trim();" +
    "  if (!text) return; seen.push(el); parts.push(text);" +
    "});" +
    "if (!parts.length) {" +
    "  var main = document.querySelector('main, [role=main], #main-content, .page-content') || document.body;" +
    "  parts.push((main.innerText || '').trim());" +
    "}" +
    "var title = (document.querySelector('h1, [data-test-id=\"ticket-subject\"]') || {}).innerText || '';" +
    "return ((title ? title.trim() + '\\n\\n' : '') + parts.join('\\n\\n---\\n\\n')).substring(0, 15000);" +
    "})()";

  // Tickets are read through the REST API when it's set up; anything else (the API
  // off or not configured, a change/problem/release, another account, an API
  // error) returns null so the page is scraped instead.
  async function readRecord(ctx) {
    const record = ctx && ctx.record;
    if (!record || record.kind !== "ticket" || !record.id) return null;
    let host = "";
    try { host = new URL(ctx.url).hostname; } catch { /* no host — the API checks nothing */ }
    const res = await api.invoke(PLUGIN_ID, "get-ticket", { ticketId: record.id, host: host });
    if (res && typeof res.text === "string" && res.text.trim()) return { text: res.text, source: "api" };
    if (res && res.error && !res.skipped) console.warn("[Freshservice] API:", res.error);
    return null;
  }

  // A clean link to the record open at `url` (for the tab menu's "Copy Ticket
  // Link"): the record's own page with no view, filter or tab parameters, e.g.
  // https://acme.freshservice.com/a/tickets/123. Null on list and other pages.
  const RECORD_LINK_PATTERN = /\/(a|helpdesk|itil)\/(tickets|changes|problems|releases)\/(\d+)(?=[/?#]|$)/i;
  function recordLink(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const m = (parsed.pathname + parsed.hash).match(RECORD_LINK_PATTERN);
    return m ? parsed.origin + "/" + m[1].toLowerCase() + "/" + m[2].toLowerCase() + "/" + m[3] : null;
  }

  // Logs time from the Time Tracker plugin as a Freshservice time entry, through
  // the REST API, for the agent the API key belongs to.
  async function logTimeEntry(ctx) {
    const record = ctx && ctx.record;
    if (!record || !record.id) return { error: "Open a ticket to log time on." };
    let host = "";
    try { host = new URL(ctx.url).hostname; } catch { /* no host — the API checks nothing */ }
    const data = {
      kind: record.kind || "ticket",
      id: record.id,
      minutes: ctx.minutes,
      note: ctx.note,
      billable: ctx.billable,
      host: host,
    };
    // The entry of a Freshservice timer the Time Tracker ran: finish that one.
    if (ctx.entryId) {
      data.entryId = ctx.entryId;
      data.timerRunning = ctx.timerRunning === true;
    }
    const res = await api.invoke(PLUGIN_ID, "add-time-entry", data);
    if (res && res.ok) {
      return {
        ok: true,
        message: (res.finished ? "Finished the Freshservice timer's time entry on " + (record.label || "the ticket") + " at " + res.timeSpent + "."
          : "Added a " + res.timeSpent + " time entry to " + (record.label || "the ticket") + " in Freshservice."),
      };
    }
    return { error: (res && res.error) || "Freshservice didn't save the time entry." };
  }

  // Freshservice timers (time entries with timer_running), for the Time
  // Tracker's "Sync timers with Freshservice timers". ctx: { url, record,
  // entryId?, billable? }. Each is one or two API calls, made only when the
  // agent acts or opens a ticket.
  function timerData(ctx) {
    const record = (ctx && ctx.record) || {};
    let host = "";
    try { host = new URL(ctx.url).hostname; } catch { /* no host — the API checks nothing */ }
    return { kind: record.kind || "ticket", id: record.id, host: host, entryId: ctx && ctx.entryId ? ctx.entryId : undefined, minutes: ctx && ctx.minutes ? ctx.minutes : undefined };
  }
  const siteTimer = {
    name: "Freshservice",
    get: function (ctx) { return api.invoke(PLUGIN_ID, "timer-get", timerData(ctx)); },
    start: function (ctx) {
      return api.invoke(PLUGIN_ID, "timer-start", Object.assign(timerData(ctx),
        typeof ctx.billable === "boolean" ? { billable: ctx.billable } : {}));
    },
    stop: function (ctx) { return api.invoke(PLUGIN_ID, "timer-stop", timerData(ctx)); },
  };

  // Ticket quick-open (typing a number in the address bar): a link to that record
  // on the Freshservice instance in use. Accepts "12345", "#12345", "INC-12345",
  // "SR-12345", "FS-12345" for tickets and "CHN-45", "PRB-67", "RL-89" for
  // changes, problems and releases. The instance comes from an open Freshservice
  // tab (active tab first), then the API domain, then the Home URL. Freshworks
  // sign-in hosts (freshworks.com, myfreshworks.com) aren't instances, so skipped.
  const QUICK_OPEN_PATTERN = /^#?(?:(INC|SR|FS|CHN|PRB|RL)-?)?(\d{1,12})$/i;
  const QUICK_OPEN_KINDS = { CHN: "changes", PRB: "problems", RL: "releases" };
  const SIGN_IN_HOSTNAME_PATTERN = /(?:^|\.)(?:freshworks|myfreshworks)\.com$/i;

  function instanceBase(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    if (!matchesUrl(parsed.href) || SIGN_IN_HOSTNAME_PATTERN.test(parsed.hostname)) return null;
    const portal = /^\/(helpdesk|itil)\//i.exec(parsed.pathname);
    return { origin: parsed.origin, portal: portal ? portal[1].toLowerCase() : "a" };
  }

  function ticketUrl(query, ctx) {
    const m = QUICK_OPEN_PATTERN.exec(String(query || "").trim());
    if (!m) return null;
    const c = ctx || {};
    const candidates = (Array.isArray(c.tabUrls) ? c.tabUrls : []).slice();
    if (apiHost()) candidates.push("https://" + apiHost() + "/");
    candidates.push(c.homeUrl || settings.defaultUrl || "");
    let base = null;
    for (const u of candidates) { base = instanceBase(u); if (base) break; }
    if (!base) return null;
    const kind = QUICK_OPEN_KINDS[(m[1] || "").toUpperCase()] || "tickets";
    // The old /helpdesk portal has no changes/problems/releases; use /a there.
    const portal = kind === "tickets" || base.portal !== "helpdesk" ? base.portal : "a";
    return base.origin + "/" + portal + "/" + kind + "/" + Number(m[2]);
  }

  // Results from the API account link to an open tab's host only when that tab
  // is the same account (the alias pair counts); else to the API domain.
  // res is { domain, accountHosts? }; tabUrls are the open tabs, active first.
  function accountTicketLinker(res, tabUrls) {
    const account = Array.isArray(res.accountHosts) && res.accountHosts.length ? res.accountHosts : [res.domain];
    let base = null;
    for (const u of tabUrls || []) {
      const b = instanceBase(u);
      let host = "";
      try { host = new URL(u).hostname.toLowerCase(); } catch { /* not a URL */ }
      if (b && account.includes(host)) { base = b; break; }
    }
    return function (id) {
      return base ? base.origin + "/" + base.portal + "/tickets/" + id : "https://" + res.domain + "/a/tickets/" + id;
    };
  }

  function openTabUrls() {
    try {
      const list = api.browser.getTabs();
      list.sort(function (a, b) { return (b.active ? 1 : 0) - (a.active ? 1 : 0); });
      return list.map(function (t) { return t.url; });
    } catch { return []; }
  }

  // Ticket search (the Ticket Search plugin's side panel tab, and anything else
  // that wants it, such as a command palette): by number, subject or requester,
  // through the REST API. Each result links to the account the API searched, on
  // an open tab's host when one is that account (alias or Freshservice host).
  async function searchTickets(term, options) {
    const opts = options || {};
    const res = await api.invoke(PLUGIN_ID, "search-tickets", { term: term, days: opts.days });
    if (!res || res.error) return { error: (res && res.error) || "Freshservice didn't answer the search.", skipped: !!(res && res.skipped) };
    const tabUrls = openTabUrls();
    const linkFor = accountTicketLinker(res, tabUrls);
    const tickets = (res.tickets || []).map(function (t) {
      return {
        id: String(t.id),
        label: "#" + t.id,
        subject: t.subject || "",
        requester: t.requester || "",
        requesterEmail: t.requesterEmail || "",
        status: t.statusLabel || "",
        priority: t.priorityLabel || "",
        updatedAt: t.updatedAt || "",
        matches: t.matches || [],
        url: linkFor(Number(t.id)),
      };
    });
    let note = "";
    if (res.scanned) {
      note = "Subjects are matched against the " + (res.scanFull ? res.scanned + " most recent tickets" : res.scanned + " tickets") +
        " updated in the last " + res.days + " days.";
    }
    return { tickets: tickets, note: note, warnings: res.warnings || [] };
  }

  // Quick actions (the Quick Actions plugin's side panel tab): read and change
  // a ticket's status, priority, group and agent through the REST API, without
  // the ticket form. Tickets only; changes, problems and releases say so.
  function actionTicketId(ctx) {
    const record = ctx && ctx.record;
    if (!record || record.kind !== "ticket" || !/^\d{1,12}$/.test(String(record.id || ""))) return null;
    return String(record.id);
  }

  function hostOf(url) {
    try { return new URL(url).hostname; } catch { return ""; }
  }

  async function actionGet(ctx) {
    const id = actionTicketId(ctx);
    if (!id) return { error: "Quick actions work on Freshservice tickets only.", unsupported: true };
    return api.invoke(PLUGIN_ID, "get-ticket-state", { ticketId: id, host: hostOf(ctx.url) });
  }

  async function actionUpdate(ctx, changes) {
    const id = actionTicketId(ctx);
    if (!id) return { error: "Quick actions work on Freshservice tickets only." };
    return api.invoke(PLUGIN_ID, "update-ticket", { ticketId: id, host: hostOf(ctx.url), changes: changes });
  }

  // Ticket preview (the hover card in Ticket Search and Recent Tickets): status,
  // requester, agent and the latest reply, through the REST API. ref is
  // { id?, key?, kind?, url? }; only tickets can be previewed, and only on the
  // configured API domain (a ticket number means a different ticket elsewhere).
  function previewId(ref) {
    const r = ref || {};
    if (r.kind && r.kind !== "ticket") return "";
    const raw = String(r.id || r.key || "").replace(/^#/, "");
    return /^\d{1,12}$/.test(raw) ? String(Number(raw)) : "";
  }

  async function previewTicket(ref) {
    const id = previewId(ref);
    if (!id) return { skipped: true, error: "Only tickets can be previewed." };
    let host = "";
    try { host = ref && ref.url ? new URL(ref.url).hostname : ""; } catch { /* no host — the API checks nothing */ }
    const res = await api.invoke(PLUGIN_ID, "preview-ticket", { ticketId: id, host: host });
    if (!res || res.error || !res.preview) {
      return { error: (res && res.error) || "Freshservice didn't send the ticket.", skipped: !!(res && res.skipped) };
    }
    return { preview: Object.assign({}, res.preview, { label: "#" + id }) };
  }

  // SLA countdown (the SLA Countdown plugin's tab badges and side panel tab):
  // due times for first response and resolution, through the REST API.
  // Tickets only, and only on the configured API account.
  function slaRefForUrl(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    if (!matchesUrl(parsed.href) || SIGN_IN_HOSTNAME_PATTERN.test(parsed.hostname)) return null;
    const m = (parsed.pathname + parsed.hash).match(RECORD_LINK_PATTERN);
    if (!m || m[2].toLowerCase() !== "tickets" || m[3].length > 12) return null;
    const id = String(Number(m[3]));
    return { id: id, label: "#" + id, url: parsed.href, host: parsed.hostname.toLowerCase() };
  }

  async function slaGet(ref) {
    const r = ref || {};
    if (!/^\d{1,12}$/.test(String(r.id || ""))) return { skipped: true, error: "SLA times are read for tickets only." };
    const res = await api.invoke(PLUGIN_ID, "ticket-sla", { ticketId: String(r.id), host: r.host || hostOf(r.url) });
    if (!res || res.error || !res.ticket) {
      return { error: (res && res.error) || "Freshservice didn't send the ticket.", skipped: !!(res && res.skipped) };
    }
    return { ticket: Object.assign({}, res.ticket, { label: "#" + res.ticket.id }) };
  }

  async function slaListMine() {
    const res = await api.invoke(PLUGIN_ID, "my-sla-tickets", {});
    if (!res || res.error) return { error: (res && res.error) || "Freshservice didn't send your tickets.", skipped: !!(res && res.skipped) };
    const linkFor = accountTicketLinker(res, openTabUrls());
    const tickets = (res.tickets || []).map(function (t) {
      return Object.assign({}, t, { label: "#" + t.id, url: linkFor(Number(t.id)) });
    });
    return { tickets: tickets, total: res.total || tickets.length, warnings: res.warnings || [] };
  }

  // Work queue (the Work Queue plugin's side panel tab): my open tickets with
  // priority, urgency and due times, through the REST API.
  async function queueListMine(opts) {
    const res = await api.invoke(PLUGIN_ID, "my-queue-tickets", { force: !!(opts && opts.force) });
    if (!res || res.error) return { error: (res && res.error) || "Freshservice didn't send your tickets.", skipped: !!(res && res.skipped) };
    const linkFor = accountTicketLinker(res, openTabUrls());
    const tickets = (res.tickets || []).map(function (t) {
      return Object.assign({}, t, { id: String(t.id), label: "#" + t.id, url: linkFor(Number(t.id)) });
    });
    return { tickets: tickets, account: res.account, accountHosts: res.accountHosts || [], complete: res.complete === true, warnings: res.warnings || [] };
  }

  // ==================== Register ====================

  api.sites.register({
    id: PLUGIN_ID,
    name: "Freshservice",
    shortName: "FS",
    matchesUrl: matchesUrl,
    recordLink: recordLink,
    ticketUrl: ticketUrl,
    recordScript: TICKET_GRAB_SCRIPT,
    scrapeScript: SCRAPE_SCRIPT,
    readRecord: readRecord,
    notes: {
      readScript: FS_NOTES_READ_SCRIPT,
      buildPushScript: buildPushScript,
      watcherScript: FS_WATCHER_SCRIPT,
      watcherPrefix: "[FS-SYNC] ",
      fieldTypes: ["editor", "textarea"],
      fieldTypeLabel: function (type) { return type === "editor" ? "note editor" : "notes field"; },
      // Rich-text editors push after a slightly longer pause than plain textareas.
      pushDelay: function (type) { return type === "editor" ? 500 : 300; },
      // Text Freshservice adds to a reply by itself: the agent's signature, from
      // the API. Note Backup cuts it off the notes it reads.
      boilerplate: agentSignatureTexts,
    },
    timeEntry: {
      label: "Log in Freshservice",
      billable: true,
      log: logTimeEntry,
      timer: siteTimer,
    },
    ticketList: {
      selectionScript: TICKET_SELECTION_SCRIPT,
      prepare: listPrepare,
      send: listSend,
      sender: listSender,
    },
    reply: {
      label: "reply or note editor",
      buildInsertScript: buildReplyInsertScript,
      readContext: readReplyContext,
    },
    ticketSearch: {
      placeholder: "Ticket #, subject, or requester name/email",
      search: searchTickets,
    },
    ticketActions: {
      options: function (opts) { return api.invoke(PLUGIN_ID, "get-ticket-options", { force: !!(opts && opts.force) }); },
      get: actionGet,
      update: actionUpdate,
    },
    ticketPreview: {
      supports: function (ref) { return !!previewId(ref); },
      preview: previewTicket,
    },
    ticketSla: {
      refForUrl: slaRefForUrl,
      get: slaGet,
      listMine: slaListMine,
    },
    ticketQueue: {
      refForUrl: slaRefForUrl,
      listMine: queueListMine,
    },
  });
}());
