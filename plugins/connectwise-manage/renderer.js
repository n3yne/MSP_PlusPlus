// ConnectWise Manage plugin — main window renderer
//
// Registers a site adapter for ConnectWise Manage (*.myconnectwise.net, plus the
// Custom URL set in Settings for a self-hosted or custom-domain server) so the
// Note Backup and AI Features plugins work on CW tabs the same way they do on
// Freshservice tabs. The adapter supplies:
//   - recordScript   — finds the open ticket number (URL first, then the page)
//   - scrapeScript   — collects the ticket's notes for AI Summarize
//   - notes          — read / push / watch the CW notes field for live sync
//   - with API keys (main.js): ticketSearch, ticketActions, ticketPreview,
//     readRecord, reply context and real time entries; without them the page
//     is read and the time entry's hours are filled in instead
//
// CW has two notes fields, ported from ConnectWise Manage++:
//   - 'draft'    — the Draft.js time-entry editor (.public-DraftEditor-content)
//   - 'textarea' — the GWT stopwatch notes textarea (.cw_PsaResizableTextArea),
//                  which only exists while the stopwatch popup is open. Reads and
//                  pushes open the popup hidden, use it, then Save as Draft and close.
//
// Ticket notes are stored under "CW-<number>" so they never collide with
// Freshservice ticket numbers in the shared note store.
//
// The pure helpers are exported for tests when loaded under Node.
/* global module */
(function () {
  "use strict";

  const TICKET_PREFIX = "CW-";
  const CW_HOSTNAME_PATTERN = /(?:^|\.)myconnectwise\.net$/i;
  // A host name of one or more labels ("cw.acme.com", "cw.acme.local", "cwserver")
  // or an IPv4 address.
  const CUSTOM_HOST_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
  const MAX_GRAB_ELEMENTS = 5000;

  const PUSH_DELAY_DRAFT = 500;          // ms — Draft.js push debounce
  const PUSH_DELAY_TA_VISIBLE = 100;     // ms — stopwatch popup visible
  const PUSH_DELAY_TA_HIDDEN = 2000;     // ms — stopwatch hidden (avoids rapid popup open/hide)

  const WATCHER_PREFIX = "[CW-SYNC] ";
  const PLUGIN_ID = "connectwise-manage";

  // window.pluginAPI in the app; null when loaded under Node for tests.
  let api = null;

  // ==================== Pure helpers ====================

  // The host of the Custom URL setting (cwCustomHost), kept in step with settings
  // by the browser part below. Pages on exactly this host count as ConnectWise.
  let customHost = "";

  // A Custom URL as typed ("https://cw.acme.com/v4_6_release/…", "cw.acme.com",
  // "cw.acme.com:8443") → its bare lower-case host name, "" when empty, or null
  // when it isn't a usable http(s) host. Mirrored in main.js and settings.js.
  function normalizeCustomHost(raw) {
    let value = String(raw == null ? "" : raw).trim();
    if (!value) return "";
    if (value.length > 2048) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
    let url;
    try { url = new URL(value); } catch { return null; }
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    return CUSTOM_HOST_PATTERN.test(host) ? host : null;
  }

  function setCustomHost(raw) {
    customHost = normalizeCustomHost(raw) || "";
  }

  function matchesUrl(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
      if (CW_HOSTNAME_PATTERN.test(parsed.hostname)) return true;
      return !!customHost && parsed.hostname.toLowerCase().replace(/\.$/, "") === customHost;
    } catch { return false; }
  }

  // Ticket number → note-store key, and back.
  function ticketKey(number) {
    const n = String(number || "").trim();
    return /^\d+$/.test(n) ? TICKET_PREFIX + n : null;
  }

  function ticketNumberFromKey(key) {
    const m = String(key || "").match(/^CW-(\d+)$/);
    return m ? m[1] : null;
  }

  // Ticket number from a CW URL. Classic screens carry it as service_recid /
  // srRecID in the query or hash; the SR record id is the ticket number.
  function ticketFromUrl(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    const haystack = parsed.search + "&" + parsed.hash.replace(/^#/, "");
    const m = haystack.match(/[?&#](?:service_recid|srRecID|sr_recid|ticketId|ticket_id)=(\d+)/i);
    return m ? m[1] : null;
  }

  // A clean link to the ticket open at `url` (for the tab menu's "Copy Ticket
  // Link"): ConnectWise's standard service ticket link, keeping only the ticket
  // number and the company id (companyName) when the URL has one. Null when the
  // URL doesn't carry a ticket number (the newer screens keep it in an encoded
  // hash).
  function recordLink(url) {
    if (!matchesUrl(url)) return null;
    const n = ticketFromUrl(url);
    return n ? ticketLinkOn(url, n) : null;
  }

  // ConnectWise's service ticket link for ticket n on the instance `url` is on,
  // carrying the company id (companyName) when `url` has one.
  function ticketLinkOn(url, n) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    const params = new URLSearchParams(parsed.search);
    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ""));
    let company = "";
    for (const [k, v] of params) if (k.toLowerCase() === "companyname") company = v;
    if (!company) for (const [k, v] of hashParams) if (k.toLowerCase() === "companyname") company = v;
    let link = parsed.origin + "/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=" + n;
    if (company) link += "&companyName=" + encodeURIComponent(company);
    return link;
  }

  // Ticket quick-open (typing in the address bar): "CW-12345" or "CW12345" opens
  // that ticket; a bare "12345" does too when a ConnectWise tab is active. The
  // instance comes from the open ConnectWise tabs (active first), so one must be
  // open; null otherwise.
  const QUICK_OPEN_PATTERN = /^(CW-?)?#?(\d{1,12})$/i;
  function ticketUrl(query, ctx) {
    const m = QUICK_OPEN_PATTERN.exec(String(query || "").trim());
    const c = ctx || {};
    if (!m || (!m[1] && !c.active)) return null;
    const tabUrls = Array.isArray(c.tabUrls) ? c.tabUrls : [];
    const onCw = tabUrls.find(function (u) { return matchesUrl(u); });
    return onCw ? ticketLinkOn(onCw, String(Number(m[2]))) : null;
  }

  function fieldTypeLabel(type) {
    if (type === "draft") return "time entry";
    if (type === "textarea") return "stopwatch";
    return "notes field";
  }

  function pushDelay(type, siteState) {
    if (type === "draft") return PUSH_DELAY_DRAFT;
    if (type === "textarea") {
      return siteState && siteState.popupVisible ? PUSH_DELAY_TA_VISIBLE : PUSH_DELAY_TA_HIDDEN;
    }
    return undefined;
  }

  // CW tab titles start with "Manage: ".
  function formatTitle(title) {
    return String(title || "").replace(/^Manage:\s*/i, "");
  }

  // Watcher messages the core sync engine doesn't know about.
  function onWatcherMessage(msg, siteState) {
    if (!msg || !siteState) return;
    if (msg.kind === "popup") siteState.popupVisible = !!msg.visible;
  }

  // ==================== Page scripts ====================

  // Shared by the read and push scripts.
  const CW_FIELD_HELPERS = `
    // GWT hides components with inline style.display='none'. Temporarily reveal
    // any such ancestors so innerText and focus() work, then restore.
    function withVisible(el, fn) {
      var chain = [];
      var p = el;
      while (p && p !== document.documentElement) {
        if (p.style.display === 'none') { chain.push(p); p.style.display = 'block'; }
        p = p.parentElement;
      }
      try { return fn(); } finally {
        chain.forEach(function(n) { n.style.display = 'none'; });
      }
    }

    function makeClickFn(el) {
      var rect = el.getBoundingClientRect();
      var mx = rect.left + rect.width / 2, my = rect.top + rect.height / 2;
      return function() {
        ['mousedown', 'mouseup', 'click'].forEach(function(type) {
          el.dispatchEvent(new MouseEvent(type, {
            bubbles: true, cancelable: true, view: window, clientX: mx, clientY: my
          }));
        });
      };
    }

    // Makes sure the stopwatch textarea is in the DOM, opening the stopwatch
    // popup hidden if needed. An !important rule beats any inline style GWT
    // sets while the popup initialises.
    async function ensureTextarea() {
      var ta = document.querySelector('textarea.cw_PsaResizableTextArea');
      if (ta) return { ta: ta, wasHidden: false };
      var stopwatch = document.querySelector('.mm_stopwatch');
      if (!stopwatch) return null;
      var firstCwsvg = stopwatch.querySelector('div.cwsvg');
      var toggle = firstCwsvg ? firstCwsvg.parentElement : null;
      if (!toggle) return null;
      var styleTag = document.createElement('style');
      styleTag.textContent = '.cw-gxt-wnd.cw-sync-hidden { visibility: hidden !important; }';
      document.head.appendChild(styleTag);
      var popup = null;
      var obs = new MutationObserver(function(muts) {
        for (var mi = 0; mi < muts.length; mi++) {
          for (var ni = 0; ni < muts[mi].addedNodes.length; ni++) {
            var n = muts[mi].addedNodes[ni];
            if (n.nodeType !== 1) continue;
            var w = n.classList.contains('cw-gxt-wnd') ? n
                  : (n.querySelector && n.querySelector('.cw-gxt-wnd'));
            if (w) { w.classList.add('cw-sync-hidden'); popup = w; obs.disconnect(); return; }
          }
        }
      });
      obs.observe(document.body, { childList: true, subtree: true });
      makeClickFn(toggle)();
      for (var i = 0; i < 10; i++) {
        await new Promise(function(r) { setTimeout(r, 200); });
        ta = document.querySelector('textarea.cw_PsaResizableTextArea');
        if (ta) break;
      }
      obs.disconnect();
      if (!ta) { styleTag.remove(); return null; }
      if (!popup) { popup = ta.closest('.cw-gxt-wnd'); if (popup) popup.classList.add('cw-sync-hidden'); }
      return { ta: ta, wasHidden: true, popup: popup, styleTag: styleTag };
    }

    // Un-hide FIRST so GWT handles the clicks, then Save as Draft and close.
    function restoreState(info) {
      if (!info.wasHidden || !info.popup) return;
      info.popup.classList.remove('cw-sync-hidden');
      if (info.styleTag) info.styleTag.remove();
      var saveBtn = info.popup.querySelector('.cw_confirmButton .mm_button');
      var closeBtn = info.popup.querySelector('.cwsvg.mm_icon');
      if (saveBtn) makeClickFn(saveBtn)();
      if (closeBtn) makeClickFn(closeBtn)();
    }

    // Same normalisation as the Notes tab, so panel and page text compare equal.
    function cwNormalize(text) {
      return (text || '').replace(/\\u00a0/g, ' ').trim().replace(/\\n{3,}/g, '\\n\\n');
    }

    function findDraft() {
      return document.querySelector('.public-DraftEditor-content[contenteditable="true"]');
    }
  `;

  const NOTES_READ_SCRIPT = `(async function() {
    ${CW_FIELD_HELPERS}
    var draftEl = findDraft();
    if (draftEl) {
      // innerText is "" on hidden elements, so reveal before reading.
      var text = withVisible(draftEl, function() { return cwNormalize(draftEl.innerText); });
      return { type: 'draft', text: text };
    }
    var info = await ensureTextarea();
    if (!info) return null;
    var taText = info.ta.value;
    restoreState(info);
    return { type: 'textarea', text: cwNormalize(taText) };
  })()`;

  function buildPushScript(plainText) {
    return `(async function() {
      var text = ${JSON.stringify(String(plainText == null ? "" : plainText))};
      ${CW_FIELD_HELPERS}

      var draftEl = findDraft();
      if (draftEl) {
        withVisible(draftEl, function() { draftEl.focus(); });

        // Draft.js debounces selectionchange, so DOM selection tricks don't reach
        // _latestEditorState before the paste fires. Reach into the React fiber
        // and make getSelection() return an all-blocks selection, so the paste
        // replaces the content instead of inserting at the cursor.
        try {
          var fiberKey = Object.keys(draftEl).find(function(k) {
            return k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance');
          });
          var inst = null;
          if (fiberKey) {
            var f = draftEl[fiberKey];
            while (f) {
              if (f.stateNode && f.stateNode._latestEditorState) { inst = f.stateNode; break; }
              f = f.return;
            }
          }
          if (inst) {
            var es = inst._latestEditorState;
            var curSel = es.getSelection();
            // Block keys are encoded in data-offset-key="blockKey-decoratorIdx-leafIdx".
            var blockEls = draftEl.querySelectorAll('[data-block="true"]');
            var keyRe = /^(.+)-\\d+-\\d+$/;
            var firstKey = blockEls.length > 0
              && (keyRe.exec(blockEls[0].getAttribute('data-offset-key') || '') || [])[1];
            var lastEl = blockEls[blockEls.length - 1];
            var lastKey = lastEl && (keyRe.exec(lastEl.getAttribute('data-offset-key') || '') || [])[1];
            var lastLen = lastEl ? lastEl.textContent.length : 0;
            if (curSel && firstKey && lastKey) {
              var spec = {
                anchorKey: firstKey, anchorOffset: 0,
                focusKey: lastKey, focusOffset: lastLen,
                isBackward: false, hasFocus: true
              };
              var newSel;
              try { newSel = new curSel.constructor(spec); } catch (e) { newSel = spec; }
              inst._latestEditorState = new Proxy(es, {
                get: function(target, prop) {
                  if (prop === 'getSelection') return function() { return newSel; };
                  var val = target[prop];
                  if (val === curSel) return newSel;
                  if (typeof val === 'function') {
                    return function() {
                      var r = val.apply(target, arguments);
                      return r === curSel ? newSel : r;
                    };
                  }
                  return val;
                }
              });
            }
          }
        } catch (fiberErr) { /* paste will insert at the cursor instead */ }

        // A paste (insertFragment) avoids the NoteRichTextEditor unmount that
        // execCommand('insertText') causes.
        try {
          var dt = new DataTransfer();
          dt.setData('text/plain', text);
          draftEl.dispatchEvent(new ClipboardEvent('paste', {
            bubbles: true, cancelable: true, clipboardData: dt
          }));
        } catch (pasteErr) {
          withVisible(draftEl, function() {
            document.execCommand('selectAll', false, null);
            document.execCommand('insertText', false, text);
          });
        }

        if (!draftEl.isConnected) {
          var fresh = findDraft();
          if (fresh) fresh.focus();
        }
        return { type: 'draft' };
      }

      var info = await ensureTextarea();
      if (!info) return null;
      withVisible(info.ta, function() {
        info.ta.focus();
        var setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(info.ta, text);
        info.ta.dispatchEvent(new Event('input',  { bubbles: true }));
        info.ta.dispatchEvent(new Event('change', { bubbles: true }));
      });
      restoreState(info);
      return { type: 'textarea' };
    })()`;
  }

  // Inserts text at the cursor in the time-entry / ticket note editor (Draft.js),
  // for plugins such as Canned Responses. Unlike buildPushScript it never replaces
  // what's there: a paste goes in at Draft.js's own selection. Falls back to the
  // stopwatch notes textarea only when its popup is already open on screen.
  function buildReplyInsertScript(plainText) {
    return `(function() {
      var text = ${JSON.stringify(String(plainText == null ? "" : plainText))};
      function visible(el) { return !!(el && el.isConnected && el.getClientRects().length > 0); }

      var draftEl = document.querySelector('.public-DraftEditor-content[contenteditable="true"]');
      if (visible(draftEl)) {
        draftEl.focus();
        try {
          var dt = new DataTransfer();
          dt.setData('text/plain', text);
          draftEl.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
        } catch (pasteErr) {
          document.execCommand('insertText', false, text);
        }
        return { type: 'draft' };
      }

      var ta = document.querySelector('textarea.cw_PsaResizableTextArea');
      if (visible(ta)) {
        ta.focus();
        var start = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
        var end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : start;
        var setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, ta.value.slice(0, start) + text + ta.value.slice(end));
        try { ta.setSelectionRange(start + text.length, start + text.length); } catch (e) { /* ignore */ }
        ta.dispatchEvent(new Event('input',  { bubbles: true }));
        ta.dispatchEvent(new Event('change', { bubbles: true }));
        return { type: 'textarea' };
      }
      return null;
    })()`;
  }

  // Contact name and summary of the open ticket, for reply placeholders. CW's
  // ticket screen labels its fields, so look for the input next to "Contact"
  // and "Summary" labels.
  const REPLY_CONTEXT_SCRIPT = `(function() {
    function clean(v) { return String(v || '').replace(/\\s+/g, ' ').trim().substring(0, 200); }
    function valueNear(labelRe) {
      var labels = document.querySelectorAll('label, [class*="label"], [class*="Label"]');
      var max = Math.min(labels.length, 3000);
      for (var i = 0; i < max; i++) {
        var t = clean(labels[i].innerText || labels[i].textContent);
        if (!labelRe.test(t)) continue;
        var scope = labels[i].parentElement;
        for (var up = 0; up < 3 && scope; up++) {
          var input = scope.querySelector('input[type="text"], input:not([type]), textarea');
          if (input && clean(input.value)) return clean(input.value);
          scope = scope.parentElement;
        }
      }
      return '';
    }
    return { requester: valueNear(/^contact:?$/i), subject: valueNear(/^summary( description)?:?$/i) };
  })()`;

  async function readReplyContextFromPage(ctx) {
    if (!ctx || !ctx.webview) return {};
    try {
      const out = await ctx.webview.executeJavaScript(REPLY_CONTEXT_SCRIPT);
      return out && typeof out === "object" ? out : {};
    } catch { return {}; }
  }

  // Injected once per page load. Talks to the app through console.log lines
  // that start with WATCHER_PREFIX, using the shared watcher protocol:
  //   {kind:'fields', type}  {kind:'focus', focused}  {kind:'input', field, text}
  // plus {kind:'popup', visible} for the stopwatch popup (see onWatcherMessage).
  const WATCHER_SCRIPT = `(function() {
    if (window.__cwSyncWatcherInstalled) return;
    window.__cwSyncWatcherInstalled = true;

    function emit(payload) {
      console.log(${JSON.stringify(WATCHER_PREFIX)} + JSON.stringify(payload));
    }

    var draftEl = null;
    var textareaEl = null;
    var popupVisible = false;
    var inputDebounce = null;

    function cwNormalize(text) {
      return (text || '').replace(/\\u00a0/g, ' ').trim().replace(/\\n{3,}/g, '\\n\\n');
    }

    function emitFields() {
      emit({ kind: 'fields', type: draftEl && draftEl.isConnected ? 'draft' : (textareaEl && textareaEl.isConnected ? 'textarea' : null) });
    }

    function onInput(field) {
      clearTimeout(inputDebounce);
      inputDebounce = setTimeout(function() {
        if (field === 'draft' && draftEl) {
          emit({ kind: 'input', field: 'draft', text: cwNormalize(draftEl.innerText) });
        } else if (field === 'textarea' && textareaEl) {
          emit({ kind: 'input', field: 'textarea', text: cwNormalize(textareaEl.value) });
        }
      }, 150);
    }

    function attach(el, field) {
      el.addEventListener('focus', function() { emit({ kind: 'focus', field: field, focused: true }); });
      el.addEventListener('blur',  function() { emit({ kind: 'focus', field: field, focused: false }); });
      el.addEventListener('input', function() { onInput(field); });
    }

    function checkPopupVisibility() {
      var popup = document.querySelector('.cw-gxt-wnd');
      var visible = !!(popup && popup.offsetParent !== null && !popup.classList.contains('cw-sync-hidden'));
      if (visible !== popupVisible) {
        popupVisible = visible;
        emit({ kind: 'popup', visible: visible });
      }
    }

    function scan() {
      var changed = false;
      var draft = document.querySelector('.public-DraftEditor-content[contenteditable="true"]');
      if (draft && draft !== draftEl) { draftEl = draft; attach(draft, 'draft'); changed = true; }
      var ta = document.querySelector('textarea.cw_PsaResizableTextArea');
      if (ta && ta !== textareaEl) { textareaEl = ta; attach(ta, 'textarea'); changed = true; }
      if (changed) emitFields();
      checkPopupVisibility();
    }

    scan();
    var obs = new MutationObserver(scan);
    obs.observe(document.body, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ['style', 'class']
    });
  })()`;

  // Fills the hours field of the time entry open on the page with `hours`
  // (decimal hours, e.g. 1.25) for the Time Tracker plugin. ConnectWise keeps
  // its time entry fields in several screen generations, so this looks for an
  // input labelled or named like "Actual Hours" / "Hours" rather than one fixed
  // selector. Returns { field } with the label it used, or { error }.
  function buildTimeEntryFillScript(hours) {
    const value = (Math.round(Number(hours) * 100) / 100).toFixed(2);
    return `(function() {
      var value = ${JSON.stringify(value)};
      var LABEL_RE = /^\\s*(actual\\s+hours|hours\\s+worked|billable\\s+hours|hours)\\s*:?\\s*\\*?\\s*$/i;
      var ATTR_RE = /(actual_?hours|hoursactual|hours_?worked|^hours$)/i;
      function visible(el) { return !!(el && el.offsetParent !== null && !el.disabled && !el.readOnly); }
      function isTextInput(el) {
        return el && el.tagName === 'INPUT' && /^(text|number|tel|)$/i.test(el.type || '');
      }
      var target = null, used = '';
      var inputs = Array.prototype.slice.call(document.querySelectorAll('input'));
      for (var i = 0; i < inputs.length && !target; i++) {
        var inp = inputs[i];
        if (!isTextInput(inp) || !visible(inp)) continue;
        var attrs = [inp.name, inp.id, inp.getAttribute('aria-label'), inp.getAttribute('placeholder'), inp.getAttribute('data-testid')];
        for (var a = 0; a < attrs.length; a++) {
          if (attrs[a] && (ATTR_RE.test(attrs[a]) || LABEL_RE.test(attrs[a]))) { target = inp; used = attrs[a]; break; }
        }
      }
      if (!target) {
        var labels = document.querySelectorAll('label, span, div, td');
        for (var j = 0; j < labels.length && j < 20000 && !target; j++) {
          var el = labels[j];
          if (el.children.length > 2) continue;
          var text = (el.textContent || '').trim();
          if (text.length > 25 || !LABEL_RE.test(text)) continue;
          var forId = el.tagName === 'LABEL' ? el.getAttribute('for') : null;
          var cand = forId ? document.getElementById(forId) : null;
          var box = el;
          for (var up = 0; up < 4 && !(isTextInput(cand) && visible(cand)) && box; up++) {
            box = box.parentElement;
            if (!box) break;
            var found = Array.prototype.slice.call(box.querySelectorAll('input')).filter(function(x) { return isTextInput(x) && visible(x); });
            if (found.length === 1) cand = found[0];
          }
          if (isTextInput(cand) && visible(cand)) { target = cand; used = text; }
        }
      }
      if (!target) return { error: 'Open a new time entry on the ticket first. No hours field was found on the page.' };
      target.focus();
      var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(target, value);
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      target.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
      target.blur();
      return { field: used.replace(/\\s+/g, ' ').trim().substring(0, 40) };
    })()`;
  }

  // Time Tracker: fills the open time entry's hours in the tab. The note itself
  // is left to Note Backup's live sync, which already writes the time entry's
  // notes field, so the two plugins don't fight over it.
  async function fillTimeEntry(ctx) {
    const webview = ctx && ctx.webview;
    if (!webview || !matchesUrl(ctx.url || "")) return { error: "Switch to the ConnectWise tab with the time entry open." };
    const minutes = Number(ctx.minutes) || 0;
    let res;
    try {
      res = await webview.executeJavaScript(buildTimeEntryFillScript(minutes / 60));
    } catch (err) {
      return { error: "Couldn't reach the ConnectWise page: " + (err && err.message ? err.message : String(err)) };
    }
    if (!res || res.error) return { error: (res && res.error) || "No hours field was found on the page." };
    return { ok: true, message: "Filled " + (minutes / 60).toFixed(2) + " hours into " + (res.field || "the hours field") + ". Check it and save the time entry in ConnectWise." };
  }

  // Finds the open ticket. Returns { ticket, kind, id, label, source } or null.
  const RECORD_SCRIPT = `(function() {
    var PREFIX = ${JSON.stringify(TICKET_PREFIX)};
    function found(n, source) {
      return { ticket: PREFIX + n, kind: 'ticket', id: n, label: 'Ticket #' + n, source: source };
    }

    var loc = window.location.search + '&' + window.location.hash.replace(/^#/, '');
    var u = loc.match(/[?&#](?:service_recid|srRecID|sr_recid|ticketId|ticket_id)=(\\d+)/i);
    if (u) return found(u[1], 'url');

    var selectors = [
      ".cw-header-ticket-number", ".ticket-number",
      "[class*=ticketNumber]", "[class*=ticket-number]", "[class*=TicketNumber]",
      "[data-testid*=ticket]", ".sr-number", "[class*=srNumber]",
      "[class*=recordId]", "[class*=record-id]",
      ".cw-breadcrumb", ".breadcrumb",
      ".tab-label.active", ".cw-tab.active", "[class*=activeTab]", ".selected-tab",
      ".panel-title", ".card-header", "h1", "h2", "h3"
    ];
    for (var i = 0; i < selectors.length; i++) {
      var els = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < els.length; j++) {
        var text = els[j].innerText || els[j].textContent || "";
        var match = text.match(/#\\s*([0-9]{4,})/);
        if (match) return found(match[1], selectors[i]);
      }
    }

    var body = (document.body && document.body.innerText) || "";
    var patterns = [/(?:Service\\s*Ticket|Ticket|SR)\\s*#\\s*([0-9]{4,})/i, /#([0-9]{5,})/];
    for (var p = 0; p < patterns.length; p++) {
      var m = body.match(patterns[p]);
      if (m) return found(m[1], 'body-scan');
    }

    var all = document.querySelectorAll("input, [contenteditable], span, div");
    var maxInputs = Math.min(all.length, ${MAX_GRAB_ELEMENTS});
    for (var k = 0; k < maxInputs; k++) {
      var el = all[k];
      var label = (el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("placeholder") || "").toLowerCase();
      if (/ticket|sr\\s*#|record\\s*id|ticket\\s*number/.test(label)) {
        var val = el.value || el.innerText || el.textContent || "";
        var num = val.match(/([0-9]{4,})/);
        if (num) return found(num[1], 'input-label');
      }
    }
    return null;
  })()`;

  // Ticket notes for AI Summarize (author, date and text of each note).
  const SCRAPE_SCRIPT = `(function() {
    var parts = [];
    document.querySelectorAll('.TicketNote-noteLabel').forEach(function(label) {
      var text = (label.innerText || label.textContent || '').trim();
      if (!text) return;
      var row = label.closest('.TicketNote-rowWrap') || label.closest('.TicketNote-row');
      var author = '';
      var date = '';
      if (row) {
        var authorEl = row.querySelector('.TicketNote-clickableName') || row.querySelector('.TicketNote-basicName');
        if (authorEl) author = (authorEl.innerText || '').trim();
        var dateEl = row.querySelector('.TimeText-date');
        if (dateEl) {
          date = Array.from(dateEl.childNodes)
            .filter(function(n) { return n.nodeType === 3; })
            .map(function(n) { return n.textContent.trim(); })
            .join(' ').trim();
        }
      }
      var header = [author, date].filter(Boolean).join(' — ');
      parts.push((header ? '[' + header + ']\\n' : '') + text);
    });
    return parts.join('\\n\\n---\\n\\n').substring(0, 15000);
  })()`;

  // ==================== REST API (main.js) ====================
  //
  // Everything below asks main.js, which holds the API keys. When the API isn't
  // set up the answers say so ({ skipped: true }) and the page-based features
  // above carry on as before.

  function hostOf(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
  }

  // The company id a CW URL names (companyName=…, in the query or hash), or "".
  function companyFromUrl(url) {
    let parsed;
    try { parsed = new URL(url); } catch { return ""; }
    const lists = [new URLSearchParams(parsed.search), new URLSearchParams(parsed.hash.replace(/^#/, ""))];
    for (const params of lists) {
      for (const [k, v] of params) if (k.toLowerCase() === "companyname" && v) return v;
    }
    return "";
  }

  // What main.js needs to check a tab is the instance the API is set up for.
  function instanceOf(url) {
    return { host: hostOf(url), company: companyFromUrl(url) };
  }

  // The page host for an API site ("api-na.myconnectwise.net" → "na.…").
  function pageHost(site) {
    return String(site || "").replace(/^api-([a-z0-9-]+\.myconnectwise\.net)$/, "$1");
  }

  // Ticket links for API results: on an open ConnectWise tab of the same site
  // (active tab first), else ConnectWise's standard link on the API site.
  // res is { site, company }; tabUrls are the open tabs, active first.
  function apiTicketLinker(res, tabUrls) {
    const host = pageHost(res.site);
    const company = String(res.company || "").toLowerCase();
    const onSite = (tabUrls || []).find(function (u) {
      if (!matchesUrl(u) || pageHost(hostOf(u)) !== host) return false;
      const c = companyFromUrl(u).toLowerCase();
      return !c || c === company;
    });
    return function (id) {
      if (onSite) return ticketLinkOn(onSite, String(id));
      return "https://" + host + "/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=" + id +
        (res.company ? "&companyName=" + encodeURIComponent(res.company) : "");
    };
  }

  function openTabUrls() {
    try {
      const list = api.browser.getTabs();
      list.sort(function (a, b) { return (b.active ? 1 : 0) - (a.active ? 1 : 0); });
      return list.map(function (t) { return t.url; });
    } catch { return []; }
  }

  function recordTicketId(record) {
    if (!record || (record.kind && record.kind !== "ticket")) return null;
    const id = String(record.id || ticketNumberFromKey(record.ticket) || "");
    return /^\d{1,12}$/.test(id) ? id : null;
  }

  // Mirrors BUILT_IN_CLIENT_ID in main.js.
  const BUILT_IN_CLIENT_ID = "";

  // True when the API settings look complete (main.js has the final say). Lets
  // Ticket Search pick another site instead of offering an unset-up one.
  function apiReady(s) {
    const v = s || {};
    return v.cwApiEnabled !== false && !!v.cwApiPrivateKeySet && !!v.cwApiCompany && !!v.cwApiPublicKey &&
      !!(v.cwApiSite || v.cwCustomHost) && !!(v.cwApiClientId || BUILT_IN_CLIENT_ID);
  }

  function callApi(handler, data) {
    if (!api || typeof api.invoke !== "function") return Promise.resolve({ skipped: true, error: "No API in this app." });
    return api.invoke(PLUGIN_ID, handler, data).catch(function (err) {
      return { error: (err && err.message) || String(err) };
    });
  }

  // AI features: the ticket and its notes through the API, else null so the
  // page is scraped instead.
  async function readRecord(ctx) {
    const id = recordTicketId(ctx && ctx.record);
    if (!id) return null;
    const res = await callApi("get-ticket", Object.assign({ ticketId: id }, instanceOf(ctx.url)));
    if (res && typeof res.text === "string" && res.text.trim()) return { text: res.text, source: "api" };
    if (res && res.error && !res.skipped) console.warn("[ConnectWise Manage] API:", res.error);
    return null;
  }

  // Canned Responses placeholders: Contact and Summary through the API, else
  // from the page.
  async function readReplyContext(ctx) {
    const id = recordTicketId(ctx && ctx.record);
    if (id && api) {
      const res = await callApi("reply-context", Object.assign({ ticketId: id }, instanceOf(ctx.url)));
      if (res && !res.error && (res.requester || res.subject)) return res;
    }
    return readReplyContextFromPage(ctx);
  }

  // Time Tracker: a real time entry through the API; when the API isn't set
  // up, the hours are filled into the time entry open on the page instead.
  async function logTimeEntry(ctx) {
    const id = recordTicketId(ctx && ctx.record);
    if (id && api) {
      const res = await callApi("add-time-entry", Object.assign({
        ticketId: id, minutes: ctx.minutes, note: ctx.note, billable: ctx.billable,
      }, instanceOf(ctx.url || "")));
      if (res && res.ok) {
        return { ok: true, message: "Added a " + res.timeSpent + " time entry to " + ((ctx.record && ctx.record.label) || "ticket #" + id) + " in ConnectWise." };
      }
      if (res && !res.skipped) return { error: res.error || "ConnectWise didn't save the time entry." };
    }
    return fillTimeEntry(ctx);
  }

  async function searchTickets(term) {
    const res = await callApi("search-tickets", { term: term });
    if (!res || res.error) return { error: (res && res.error) || "ConnectWise didn't answer the search.", skipped: !!(res && res.skipped) };
    const linkFor = apiTicketLinker(res, openTabUrls());
    const tickets = (res.tickets || []).map(function (t) {
      return {
        id: String(t.id),
        label: "#" + t.id,
        subject: t.subject || "",
        requester: [t.requester, t.company].filter(Boolean).join(" · "),
        requesterEmail: t.requesterEmail || "",
        status: t.statusLabel || "",
        priority: t.priorityLabel || "",
        updatedAt: t.updatedAt || "",
        matches: t.matches || [],
        url: linkFor(t.id),
      };
    });
    return { tickets: tickets, warnings: [] };
  }

  async function actionGet(ctx) {
    const id = recordTicketId(ctx && ctx.record);
    if (!id) return { error: "Quick actions work on ConnectWise service tickets only.", unsupported: true };
    return callApi("get-ticket-state", Object.assign({ ticketId: id }, instanceOf(ctx.url)));
  }

  async function actionUpdate(ctx, changes) {
    const id = recordTicketId(ctx && ctx.record);
    if (!id) return { error: "Quick actions work on ConnectWise service tickets only." };
    return callApi("update-ticket", Object.assign({ ticketId: id, changes: changes }, instanceOf(ctx.url)));
  }

  // Hover previews. ref is { id?, key?, kind?, url? }: Ticket Search passes the
  // number, Recent Tickets the note key ("CW-123").
  function previewId(ref) {
    const r = ref || {};
    if (r.kind && r.kind !== "ticket") return "";
    const raw = String(r.id || r.key || "").replace(/^CW-/i, "").replace(/^#/, "");
    return /^\d{1,12}$/.test(raw) ? String(Number(raw)) : "";
  }

  async function previewTicket(ref) {
    const id = previewId(ref);
    if (!id) return { skipped: true, error: "Only tickets can be previewed." };
    const res = await callApi("preview-ticket", Object.assign({ ticketId: id }, instanceOf((ref && ref.url) || "")));
    if (!res || res.error || !res.preview) {
      return { error: (res && res.error) || "ConnectWise didn't send the ticket.", skipped: !!(res && res.skipped) };
    }
    return { preview: Object.assign({}, res.preview, { label: "#" + id }) };
  }

  const adapter = Object.freeze({
    id: "connectwise-manage",
    name: "ConnectWise Manage",
    shortName: "CW",
    matchesUrl: matchesUrl,
    formatTitle: formatTitle,
    recordLink: recordLink,
    ticketUrl: ticketUrl,
    recordScript: RECORD_SCRIPT,
    scrapeScript: SCRAPE_SCRIPT,
    readRecord: readRecord,
    timeEntry: Object.freeze({
      label: "Log in ConnectWise",
      billable: true,
      log: logTimeEntry,
    }),
    notes: Object.freeze({
      readScript: NOTES_READ_SCRIPT,
      buildPushScript: buildPushScript,
      watcherScript: WATCHER_SCRIPT,
      watcherPrefix: WATCHER_PREFIX,
      fieldTypes: Object.freeze(["draft", "textarea"]),
      fieldTypeLabel: fieldTypeLabel,
      pushDelay: pushDelay,
      onWatcherMessage: onWatcherMessage,
    }),
    reply: Object.freeze({
      label: "notes editor",
      buildInsertScript: buildReplyInsertScript,
      readContext: readReplyContext,
    }),
    ticketSearch: Object.freeze({
      placeholder: "Ticket #, summary, contact or company",
      search: searchTickets,
      ready: function () {
        try { return apiReady(api && api.getSettings()); } catch { return true; }
      },
    }),
    ticketActions: Object.freeze({
      options: function (opts) { return callApi("get-ticket-options", { force: !!(opts && opts.force) }); },
      get: actionGet,
      update: actionUpdate,
    }),
    ticketPreview: Object.freeze({
      supports: function (ref) { return !!previewId(ref); },
      preview: previewTicket,
    }),
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      adapter, matchesUrl, normalizeCustomHost, setCustomHost, formatTitle, ticketKey, ticketNumberFromKey, ticketFromUrl, recordLink, ticketUrl,
      fieldTypeLabel, pushDelay, onWatcherMessage, buildPushScript, buildReplyInsertScript, buildTimeEntryFillScript, fillTimeEntry,
      companyFromUrl, pageHost, apiReady, apiTicketLinker, recordTicketId, previewId, readReplyContext, logTimeEntry,
      setApiForTests: function (a) { api = a; },
      NOTES_READ_SCRIPT, REPLY_CONTEXT_SCRIPT, WATCHER_SCRIPT, RECORD_SCRIPT, SCRAPE_SCRIPT, WATCHER_PREFIX,
    };
    return;
  }

  api = window.pluginAPI;
  if (!api || !api.sites || typeof api.sites.register !== "function") {
    console.warn("[ConnectWise Manage] This app version has no site adapter API; plugin inactive.");
    return;
  }
  // Custom URL (Settings → Plugins → ConnectWise Manage). Set before registering so
  // the first tab check already sees it.
  try { setCustomHost((api.getSettings() || {}).cwCustomHost); } catch { /* no settings yet */ }
  if (api.events && typeof api.events.on === "function") {
    api.events.on("settings:changed", function (s) { setCustomHost(s && s.cwCustomHost); });
  }
  api.sites.register(adapter);
})();
