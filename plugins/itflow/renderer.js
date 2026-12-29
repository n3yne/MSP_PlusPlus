// ITFlow plugin — main window renderer
//
// Registers a site adapter for your own ITFlow server (the address in Settings),
// so Note Backup, Canned Responses, AI Summarize, Ticket Search, Quick Actions,
// Recent Tickets and Follow-ups work on its ticket pages.
//
// ITFlow is open source and changes often: every page selector and request it
// relies on is in this file, so a change there is one small plugin update. They
// were read from ITFlow 26.12.14.
//
// Search and Quick Actions run a same-origin fetch inside an ITFlow tab that is
// signed in, the same requests ITFlow's own pages make. The CSRF token they need
// is read and used inside the page script and never comes back to MSP++.
//
// Ticket notes are filed under "ITF-<ticket number>". The number people see is
// not the ticket_id in the address.
//
// The pure helpers are exported for tests when loaded under Node.
/* global module */
(function () {
  "use strict";

  const TICKET_PREFIX = "ITF-";
  const WATCHER_PREFIX = "[ITF-SYNC] ";
  const RESOLVED_STATUS = 4;
  const OPEN_STATUS = 2;
  const PRIORITIES = ["Low", "Medium", "High", "Urgent"];
  const MAX_SCRAPE_CHARS = 15000;
  const MAX_READ_HTML = 8 * 1024 * 1024;
  const MAX_WATCH_HTML = 1024 * 1024;
  const HOST_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
  const OTHER_SITE_HOST_PATTERN = /(?:^|\.)(?:freshservice|freshworks|myfreshworks|myconnectwise)\.(?:com|net)$/;

  // window.pluginAPI in the app; null when loaded under Node for tests.
  let api = null;

  // ==================== Pure helpers ====================

  // The https origin of the address setting, "" until one is set.
  let siteOrigin = "";

  // Mirrors normalizeUrl in main.js and settings.js.
  function normalizeUrl(raw) {
    let value = String(raw == null ? "" : raw).trim();
    if (!value) return "";
    if (value.length > 2048) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "https://" + value;
    let url;
    try { url = new URL(value); } catch { return null; }
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if ((url.pathname && url.pathname !== "/") || url.search || url.hash) return null;
    const host = url.hostname.toLowerCase();
    if (!HOST_PATTERN.test(host) || OTHER_SITE_HOST_PATTERN.test(host)) return null;
    return url.origin;
  }

  function setSiteUrl(raw) {
    siteOrigin = normalizeUrl(raw) || "";
  }

  // The whole origin must match (scheme, host and port).
  function matchesUrl(url) {
    if (!siteOrigin) return false;
    try { return new URL(url).origin === siteOrigin; } catch { return false; }
  }

  // ticket_id of an agent ticket page on the server, or null. The client portal
  // and guest pages never count.
  function ticketIdFromUrl(url) {
    if (!matchesUrl(url)) return null;
    const parsed = new URL(url);
    if (parsed.pathname !== "/agent/ticket.php") return null;
    const id = parsed.searchParams.get("ticket_id") || "";
    return /^\d{1,12}$/.test(id) ? id : null;
  }

  function recordLink(url) {
    const id = ticketIdFromUrl(url);
    return id ? siteOrigin + "/agent/ticket.php?ticket_id=" + id : null;
  }

  // Address-bar quick-open: "ITF-1042" opens ITFlow's search for that number; a
  // bare "1042" does too when an ITFlow tab is active.
  const QUICK_OPEN_PATTERN = /^(ITF-?)?#?(\d{1,12})$/i;
  function ticketUrl(query, ctx) {
    const m = QUICK_OPEN_PATTERN.exec(String(query || "").trim());
    if (!siteOrigin || !m || (!m[1] && !(ctx && ctx.active))) return null;
    // "#7" is how ITFlow looks a number up (it ignores anything under 2 characters).
    return siteOrigin + "/agent/global_search.php?query=%23" + Number(m[2]);
  }

  // ==================== Page scripts ====================

  // Finds the open ticket. Returns { ticket, kind, id, label, source } or null.
  // Notes are never filed under ticket_id: with no ticket number on the page,
  // there is no record.
  const RECORD_SCRIPT = `(function() {
    if (window.location.pathname !== '/agent/ticket.php') return null;
    var m = window.location.search.match(/[?&]ticket_id=(\\d{1,12})(?:&|$)/);
    if (!m || !document.querySelector('.ticket-layout')) return null;
    var reference = '', source = 'copy-button';
    var btn = document.querySelector('[data-copy-text][data-copy-said*="Ticket number"]');
    if (btn) reference = (btn.getAttribute('data-copy-text') || '').trim();
    if (!/\\d$/.test(reference)) {
      var t = /^\\s*([A-Za-z]{0,10}-?\\d+) - /.exec(document.title || '');
      reference = t ? t[1] : '';
      source = 'title';
    }
    var n = /(\\d{1,12})$/.exec(reference);
    if (!n) return null;
    return { ticket: ${JSON.stringify(TICKET_PREFIX)} + n[1], kind: 'ticket', id: m[1], label: reference, source: source };
  })()`;

  // The request and the conversation, for AI Summarize.
  const SCRAPE_SCRIPT = `(function() {
    function text(el) { return el ? (el.innerText || el.textContent || '').replace(/\\u00a0/g, ' ').trim() : ''; }
    var parts = [];
    var subject = text(document.querySelector('.ticket-subject'));
    if (subject) parts.push('Subject: ' + subject);
    var found = false;
    document.querySelectorAll('.ticket-msg').forEach(function(msg) {
      var body = text(msg.querySelector('.ticket-msg-body'));
      if (!body) return;
      var when = msg.querySelector('.ticket-msg-when');
      var header = [
        msg.classList.contains('ticket-msg-internal') ? 'Internal note' : '',
        msg.classList.contains('ticket-msg-request') ? 'Request' : '',
        text(msg.querySelector('.ticket-msg-name')),
        when ? (when.getAttribute('title') || text(when)) : ''
      ].filter(Boolean).join(' - ');
      parts.push('[' + header + ']\\n' + body);
      found = true;
    });
    if (!found) {
      var details = text(document.querySelector('#ticketDetails'));
      if (details) parts.push(details);
    }
    return parts.join('\\n\\n---\\n\\n').substring(0, ${MAX_SCRAPE_CHARS});
  })()`;

  // The reply box is TinyMCE, in an iframe, so it is read through TinyMCE. It
  // counts as open only while the composer is shown, which is after the person
  // picks Internal, Public or Email. The plugin never picks a type or sends.
  const EDITOR_HELPERS = `
    function itfEditor() {
      var box = document.querySelector('#replyComposer');
      if (!box || !box.getClientRects().length || !window.tinymce) return null;
      var ed = window.tinymce.get('ticket_reply');
      return ed && ed.initialized !== false ? ed : null;
    }
    // The same normalisation as the Notes tab, so panel and page text compare equal.
    function itfNormalize(text) {
      return String(text || '').replace(/\\r\\n?/g, '\\n').replace(/\\u00a0/g, ' ').trim().replace(/\\n{3,}/g, '\\n\\n');
    }
    function itfRead(ed, max) {
      var out = { text: itfNormalize(ed.getContent({ format: 'text' })) };
      var html = ed.getContent();
      if (html && html.length <= max) out.html = html;
      return out;
    }
    function itfEscape(text) {
      return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    // Blank lines become paragraphs, single line breaks <br>.
    function itfToHtml(text) {
      return itfEscape(text).split(/\\n\\s*\\n/).map(function(p) {
        return '<p>' + (p.replace(/\\n/g, '<br>') || '&nbsp;') + '</p>';
      }).join('');
    }
  `;

  const NOTES_READ_SCRIPT = `(function() {
    ${EDITOR_HELPERS}
    var ed = itfEditor();
    if (!ed) return null;
    var out = itfRead(ed, ${MAX_READ_HTML});
    out.type = 'editor';
    return out;
  })()`;

  function buildPushScript(plainText, richHtml) {
    return `(function() {
      var text = ${JSON.stringify(String(plainText == null ? "" : plainText))};
      var richHtml = ${JSON.stringify(typeof richHtml === "string" && richHtml ? richHtml : null)};
      ${EDITOR_HELPERS}
      var ed = itfEditor();
      if (!ed) return null;
      // The watcher ignores what this writes.
      window.__itflowSyncPushing = true;
      try {
        ed.undoManager.transact(function() { ed.setContent(richHtml || itfToHtml(text)); });
        ed.save();
      } finally { window.__itflowSyncPushing = false; }
      return { type: 'editor' };
    })()`;
  }

  // Installed once per page load. The page draws itself again after a change
  // ('ticket:refreshed'), and the editor may not exist yet, so it keeps looking.
  const WATCHER_SCRIPT = `(function() {
    if (window.__itflowSyncWatcherInstalled) return;
    window.__itflowSyncWatcherInstalled = true;
    ${EDITOR_HELPERS}

    function emit(payload) {
      console.log(${JSON.stringify(WATCHER_PREFIX)} + JSON.stringify(payload));
    }

    var attached = null;
    var currentType = null;
    var inputDebounce = null;
    var scanTimer = null;

    function changed() {
      if (window.__itflowSyncPushing) return;
      clearTimeout(inputDebounce);
      inputDebounce = setTimeout(function() {
        var ed = itfEditor();
        if (!ed) return;
        var out = itfRead(ed, ${MAX_WATCH_HTML});
        out.kind = 'input';
        out.field = 'editor';
        emit(out);
      }, 150);
    }

    function scan() {
      scanTimer = null;
      var ed = itfEditor();
      if (ed && ed !== attached) {
        attached = ed;
        ed.on('input change undo redo', changed);
        ed.on('focus', function() { emit({ kind: 'focus', focused: true }); });
        ed.on('blur', function() { emit({ kind: 'focus', focused: false }); });
      }
      var type = ed ? 'editor' : null;
      if (type !== currentType) {
        currentType = type;
        emit({ kind: 'fields', type: type });
      }
    }

    function scheduleScan() {
      if (!scanTimer) scanTimer = setTimeout(scan, 250);
    }

    scan();
    new MutationObserver(scheduleScan).observe(document.body, {
      childList: true, subtree: true,
      attributes: true, attributeFilter: ['style', 'class']
    });
    document.addEventListener('ticket:refreshed', scheduleScan);
  })()`;

  // Inserts a canned response at the cursor. Never replaces what is there.
  function buildReplyInsertScript(plainText) {
    return `(function() {
      var text = ${JSON.stringify(String(plainText == null ? "" : plainText))};
      ${EDITOR_HELPERS}
      var ed = itfEditor();
      if (!ed) return null;
      var html = text.indexOf('\\n') === -1 ? itfEscape(text) : itfToHtml(text);
      // An editor never clicked into has its cursor at the very start: go to the end.
      var range = ed.selection.getRng();
      if (!ed.hasFocus() && range && range.collapsed && range.startOffset === 0 && itfNormalize(ed.getContent({ format: 'text' }))) {
        ed.selection.select(ed.getBody(), true);
        ed.selection.collapse(false);
      }
      ed.undoManager.transact(function() { ed.insertContent(html); });
      ed.save();
      return { type: 'editor' };
    })()`;
  }

  const REPLY_CONTEXT_SCRIPT = `(function() {
    function clean(el) { return el ? String(el.textContent || '').replace(/\\s+/g, ' ').trim().substring(0, 200) : ''; }
    var requester = clean(document.querySelector('[data-ticket-contact] a.fw-bold'));
    return {
      requester: requester,
      requesterFirstName: requester.split(' ')[0],
      subject: clean(document.querySelector('.ticket-subject'))
    };
  })()`;

  async function readReplyContext(ctx) {
    if (!ctx || !ctx.webview || !matchesUrl(ctx.url || "")) return {};
    try {
      const out = await ctx.webview.executeJavaScript(REPLY_CONTEXT_SCRIPT);
      return out && typeof out === "object" ? out : {};
    } catch { return {}; }
  }

  // ==================== Requests made in the ITFlow tab ====================

  const SIGN_IN = "Sign in to ITFlow in that tab, then try again.";
  const DIFFERENT = "This ITFlow version answers differently, so nothing was changed. Check for an update of the ITFlow plugin.";
  // The same, once something may already have been written.
  const DIFFERENT_AFTER = "This ITFlow version answers differently. Check for an update of the ITFlow plugin.";
  const CHECK = "Check the ticket in ITFlow before trying again";

  // Shared by the page scripts below. Every one first checks it is still on the
  // ITFlow server, and only takes an answer in the shape it expects.
  function pageHelpers(origin) {
    return `
      var ORIGIN = ${JSON.stringify(origin)};
      var SIGN_IN = ${JSON.stringify(SIGN_IN)};
      var DIFFERENT = ${JSON.stringify(DIFFERENT)};
      function fail(message) { var e = new Error(message); e.itflow = true; throw e; }
      async function send(path, init) {
        if (window.location.origin !== ORIGIN) fail('That tab is no longer on ITFlow.');
        var res = await fetch(path, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, init || {}));
        if (/\\/login[^\\/]*\\.php$/.test(new URL(res.url || path, ORIGIN).pathname)) fail(SIGN_IN);
        return res;
      }
      async function json(path, init) {
        var res = await send(path, init);
        var body = await res.text(), data = null;
        try { data = JSON.parse(body); } catch (e) { /* not JSON */ }
        if (data && typeof data.error === 'string') fail(data.error.replace(/<[^>]*>/g, ''));
        if (!data) fail(res.status === 403 || /type="password"/i.test(body) ? SIGN_IN : DIFFERENT);
        if (!res.ok) fail('ITFlow answered ' + res.status + '.');
        return data;
      }
      async function answer(work) {
        try { return await work(); }
        catch (e) { return { error: e && e.itflow ? e.message : 'ITFlow did not answer: ' + ((e && e.message) || e) }; }
      }
    `;
  }

  // The ticket's page, read and parsed without touching the one on screen.
  const TICKET_PAGE_HELPERS = `
    async function readTicket(id) {
      var res = await send('/agent/ticket.php?ticket_id=' + id);
      var doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      var status = doc.querySelector('[data-ticket-status-for="' + id + '"]');
      if (!status) fail(doc.querySelector('input[type="password"]') ? SIGN_IN : DIFFERENT);
      function current(field) {
        var el = doc.querySelector('[data-quick-pick="' + field + '"][data-quick-id="' + id + '"]');
        return el ? el.getAttribute('data-quick-current') : null;
      }
      var priority = current('priority'), agent = current('assignee');
      if (priority === null || agent === null) fail('This ticket is closed or read only in ITFlow.');
      var subject = doc.querySelector('.ticket-subject');
      var token = doc.querySelector('input[name="csrf_token"]');
      var picker = doc.querySelector('[data-csrf]');
      return {
        state: {
          status: Number(status.getAttribute('data-status-id')),
          statusName: String(status.textContent || '').replace(/\\s+/g, ' ').trim(),
          priority: priority,
          agentId: Number(agent) || null,
          subject: subject ? String(subject.textContent || '').replace(/\\s+/g, ' ').trim() : ''
        },
        token: (picker && picker.getAttribute('data-csrf')) || (token && token.getAttribute('value')) || ''
      };
    }
  `;

  function buildSearchScript(origin, term) {
    return `(function() {
      ${pageHelpers(origin)}
      return answer(async function() {
        var data = await json('/agent/ajax.php?global_search=1&q=' + encodeURIComponent(${JSON.stringify(String(term))}));
        if (!Array.isArray(data.groups)) fail(DIFFERENT);
        var group = data.groups.find(function(g) { return g && g.key === 'tickets'; });
        return { items: group && Array.isArray(group.items) ? group.items : [] };
      });
    })()`;
  }

  function buildOptionsScript(origin) {
    return `(function() {
      ${pageHelpers(origin)}
      return answer(async function() {
        async function list(field) {
          var data = await json('/agent/ajax.php?quick_pick_options=1&field=' + field);
          if (!Array.isArray(data.options)) fail(DIFFERENT);
          return data.options.map(function(o) { return { value: String(o.value), label: String(o.label) }; });
        }
        return { statuses: await list('status'), agents: await list('assignee') };
      });
    })()`;
  }

  function buildStateScript(origin, id) {
    return `(function() {
      ${pageHelpers(origin)}
      ${TICKET_PAGE_HELPERS}
      return answer(async function() {
        return { state: (await readTicket(${JSON.stringify(String(id))})).state };
      });
    })()`;
  }

  // changes: { status?, priority? ("High"), agentId? (number, 0 for nobody) }.
  // Resolve and reopen are the ticket page's own links. A change is only
  // reported as saved when reading the ticket again shows it.
  function buildUpdateScript(origin, id, changes) {
    return `(function() {
      ${pageHelpers(origin)}
      ${TICKET_PAGE_HELPERS}
      var id = ${JSON.stringify(String(id))};
      var changes = ${JSON.stringify(changes)};
      var RESOLVED = ${RESOLVED_STATUS}, OPEN = ${OPEN_STATUS};
      var DIFFERENT_AFTER = ${JSON.stringify(DIFFERENT_AFTER)}, CHECK = ${JSON.stringify(CHECK)};
      // Set before the first request that changes anything.
      var wrote = false;
      return answer(async function() {
        if (window.location.pathname !== '/agent/ticket.php' ||
            !new RegExp('[?&]ticket_id=' + id + '(&|$)').test(window.location.search)) {
          fail('The tab moved to another page, so nothing was changed.');
        }
        var before = await readTicket(id);
        var token = before.token;
        if (!token) fail(DIFFERENT);
        async function set(field, value) {
          var form = new URLSearchParams();
          form.append('quick_pick_set', '1');
          form.append('field', field);
          form.append('value', String(value));
          form.append('ids[]', id);
          form.append('csrf_token', token);
          wrote = true;
          var data = await json('/agent/ajax.php', { method: 'POST', body: form });
          if (!data.records) fail(DIFFERENT);
        }
        async function follow(action) {
          wrote = true;
          var res = await send('/agent/post.php?' + action + '=' + id + '&csrf_token=' + encodeURIComponent(token));
          if (res.status === 403) fail(SIGN_IN);
          if (!res.ok) fail('ITFlow answered ' + res.status + '.');
        }
        var status = changes.status, error = '';
        try {
          if (status !== undefined && status !== RESOLVED && before.state.status === RESOLVED) {
            await follow('reopen_ticket');
          }
          if (changes.priority !== undefined) await set('priority', changes.priority);
          if (changes.agentId !== undefined) await set('assignee', changes.agentId);
          if (status === RESOLVED && before.state.status !== RESOLVED) await follow('resolve_ticket');
          else if (status !== undefined && status !== RESOLVED &&
                   !(before.state.status === RESOLVED && status === OPEN)) await set('status', status);
        } catch (e) {
          error = e && e.message ? e.message : String(e);
        }
        if (wrote && error === DIFFERENT) error = DIFFERENT_AFTER;
        var after = null;
        try { after = (await readTicket(id)).state; } catch (e) {
          if (!wrote) throw e;
        }
        var live = window.itflowLive;
        var refreshed = !!(live && live.refresh);
        if (refreshed) live.refresh();
        if (!after) {
          return { error: (error ? error + ' ' : '') + CHECK + ': part or all of the change may have been saved.' };
        }
        var missed = '';
        if (status !== undefined && after.status !== status) {
          missed = status === RESOLVED
            ? 'ITFlow did not resolve the ticket. It refuses while the ticket has open tasks.'
            : 'ITFlow did not change the status.';
        } else if (changes.priority !== undefined && after.priority !== changes.priority) missed = 'ITFlow did not change the priority.';
        else if (changes.agentId !== undefined && (after.agentId || 0) !== changes.agentId) missed = 'ITFlow did not change the agent.';
        error = error || missed;
        if (!error) return { ok: true, state: after, refreshed: refreshed };
        // Say what did get saved, and hand back the ticket as it is now.
        var saved = [];
        if (after.status !== before.state.status) saved.push('status');
        if (after.priority !== before.state.priority) saved.push('priority');
        if (after.agentId !== before.state.agentId) saved.push('agent');
        if (saved.length) error = 'Saved the ' + saved.join(' and ') + ' only. ' + error;
        return { error: error, state: after };
      });
    })()`;
  }

  // ==================== Search and Quick Actions ====================

  // The open ITFlow tabs, the active one first.
  function itflowTabs() {
    let list;
    try { list = api.browser.getTabs(); } catch { return []; }
    return list.filter(function (t) { return matchesUrl(t.url) && t.webview; })
      .sort(function (a, b) { return (b.active ? 1 : 0) - (a.active ? 1 : 0); });
  }

  async function runInTab(webview, script) {
    try {
      const res = await webview.executeJavaScript(script);
      return res && typeof res === "object" ? res : { error: DIFFERENT };
    } catch (err) {
      return { error: "Couldn't reach the ITFlow page: " + ((err && err.message) || String(err)), unreached: true };
    }
  }

  function noTab() {
    if (!siteOrigin) return { error: "Enter your ITFlow address in Settings → ITFlow.", skipped: true };
    return { error: "Open an ITFlow tab and sign in first." };
  }

  function formatSearchResults(items, term, origin) {
    const words = String(term).trim().toLowerCase();
    return items.map(function (item) {
      let url;
      try { url = new URL(String(item.url), origin); } catch { return null; }
      const id = url.searchParams.get("ticket_id") || "";
      if (url.origin !== origin || url.pathname !== "/agent/ticket.php" || !/^\d{1,12}$/.test(id)) return null;
      const subject = String(item.title || "");
      const matches = /^(?:[a-z]+-?|#)?\d+$/i.test(words) ? ["number"] : subject.toLowerCase().includes(words) ? ["subject"] : [];
      return {
        id: id,
        label: String(item.ref || "#" + id),
        subject: subject,
        requester: String(item.context || ""),
        requesterEmail: "",
        status: (item.badge && String(item.badge.text || "")) || "",
        priority: "",
        updatedAt: "",
        matches: matches,
        url: url.href,
      };
    }).filter(Boolean);
  }

  // ITFlow doesn't know "ITF-", and ignores anything under 2 characters, so those
  // are asked as "#<number>". Longer bare numbers stay, to match partial ones too.
  function searchQuery(term) {
    const words = String(term).trim();
    const m = /^(?:ITF-?\s*#?(\d{1,12})|(\d))$/i.exec(words);
    return m ? "#" + Number(m[1] || m[2]) : words;
  }

  async function searchTickets(term) {
    const tab = itflowTabs()[0];
    if (!tab) return noTab();
    const res = await runInTab(tab.webview, buildSearchScript(siteOrigin, searchQuery(term)));
    if (res.error) return res;
    return {
      tickets: formatSearchResults(res.items || [], term, siteOrigin),
      note: "ITFlow shows its 5 best matches by number, subject, client or tag.",
      warnings: [],
    };
  }

  function agentName(label) {
    return String(label).replace(/\s*\(me\)$/, "");
  }

  // ITFlow's own status list leaves out Resolved, which Resolve sets.
  function formatOptions(res) {
    const statuses = (res.statuses || []).map(function (s) { return { value: Number(s.value), label: s.label }; })
      .filter(function (s) { return s.value !== RESOLVED_STATUS; });
    statuses.push({ value: RESOLVED_STATUS, label: "Resolved", closed: true });
    const agents = (res.agents || []).filter(function (a) { return Number(a.value) > 0; });
    const me = agents.find(function (a) { return /\(me\)$/.test(a.label); });
    return {
      statuses: statuses,
      priorities: PRIORITIES.map(function (p, i) { return { value: i + 1, label: p }; }),
      agents: agents.map(function (a) { return { id: Number(a.value), name: agentName(a.label), email: "" }; }),
      groups: [],
      me: me ? Number(me.value) : null,
    };
  }

  // The choices, kept for ten minutes. Per tab: two sign-in profiles are two
  // agents, so "me" must not carry over.
  let optionsCache = new WeakMap(); // webview -> { origin, at, value }
  async function loadOptions(force, webview) {
    const target = webview || (itflowTabs()[0] || {}).webview;
    if (!target) return noTab();
    const hit = optionsCache.get(target);
    if (!force && hit && hit.origin === siteOrigin && Date.now() - hit.at < 10 * 60 * 1000) return hit.value;
    const res = await runInTab(target, buildOptionsScript(siteOrigin));
    if (res.error) return res;
    const value = formatOptions(res);
    optionsCache.set(target, { origin: siteOrigin, at: Date.now(), value: value });
    return value;
  }

  function formatTicket(id, state, options) {
    const statuses = ((options && options.statuses) || []).slice();
    if (state.status && !statuses.some(function (s) { return s.value === state.status; })) {
      statuses.unshift({ value: state.status, label: state.statusName || "Status " + state.status });
    }
    const priority = PRIORITIES.indexOf(state.priority);
    return {
      id: Number(id),
      subject: state.subject || "",
      status: state.status || null,
      priority: priority === -1 ? null : priority + 1,
      groupId: null,
      agentId: state.agentId,
      updatedAt: "",
      statuses: statuses,
    };
  }

  // The tab must still be on the ticket the caller is showing.
  function ticketContext(ctx) {
    const id = ctx && ctx.record && String(ctx.record.id || "");
    let url = "";
    try { url = ctx.webview.getURL(); } catch { /* tab gone */ }
    if (!id || ticketIdFromUrl(url) !== id) return { error: "Open the ticket in an ITFlow tab first." };
    return { id: id, webview: ctx.webview };
  }

  // What the panel shows: the ticket number people see (not ticket_id), and
  // which agent "me" is in this tab.
  function panelTicket(ctx, id, state, options) {
    const out = formatTicket(id, state, options);
    if (ctx.record.label) out.label = ctx.record.label;
    if (options) out.me = options.me;
    return out;
  }

  async function actionGet(ctx) {
    const at = ticketContext(ctx);
    if (at.error) return at;
    const res = await runInTab(at.webview, buildStateScript(siteOrigin, at.id));
    if (res.error) return res;
    const options = await loadOptions(false, at.webview);
    return { ticket: panelTicket(ctx, at.id, res.state, options.error ? null : options) };
  }

  async function actionUpdate(ctx, changes) {
    const at = ticketContext(ctx);
    if (at.error) return at;
    const options = await loadOptions(false, at.webview);
    if (options.error) return options;
    const c = changes || {};
    const send = {};
    if (Number.isInteger(c.status)) send.status = c.status;
    if (Number.isInteger(c.priority) && PRIORITIES[c.priority - 1]) send.priority = PRIORITIES[c.priority - 1];
    if (c.agentId === "me") {
      if (options.me == null) return { error: "Couldn't tell which ITFlow agent you are." };
      send.agentId = options.me;
    } else if (c.agentId === null) send.agentId = 0;
    else if (Number.isInteger(c.agentId)) send.agentId = c.agentId;
    if (!Object.keys(send).length) return { error: "ITFlow has nothing to change there." };
    const res = await runInTab(at.webview, buildUpdateScript(siteOrigin, at.id, send));
    if (res.unreached) return { error: res.error + " " + CHECK + "." };
    if (!res.ok) {
      const failed = { error: res.error || DIFFERENT };
      if (res.state) failed.ticket = panelTicket(ctx, at.id, res.state, options);
      return failed;
    }
    return { ok: true, ticket: panelTicket(ctx, at.id, res.state, options), pageRefreshed: !!res.refreshed };
  }

  const adapter = Object.freeze({
    id: "itflow",
    name: "ITFlow",
    shortName: "ITF",
    matchesUrl: matchesUrl,
    recordLink: recordLink,
    ticketUrl: ticketUrl,
    recordScript: RECORD_SCRIPT,
    scrapeScript: SCRAPE_SCRIPT,
    notes: Object.freeze({
      readScript: NOTES_READ_SCRIPT,
      buildPushScript: buildPushScript,
      watcherScript: WATCHER_SCRIPT,
      watcherPrefix: WATCHER_PREFIX,
      fieldTypes: Object.freeze(["editor"]),
      fieldTypeLabel: function () { return "reply box"; },
    }),
    reply: Object.freeze({
      label: "reply box",
      buildInsertScript: buildReplyInsertScript,
      readContext: readReplyContext,
    }),
    ticketSearch: Object.freeze({
      placeholder: "Ticket number, subject, client or tag",
      search: searchTickets,
      // Never opens a tab just to search.
      ready: function () {
        try { return !!siteOrigin && itflowTabs().length > 0; } catch { return false; }
      },
    }),
    ticketActions: Object.freeze({
      options: function (opts) { return loadOptions(!!(opts && opts.force)); },
      get: actionGet,
      update: actionUpdate,
    }),
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      adapter, normalizeUrl, setSiteUrl, matchesUrl, ticketIdFromUrl, recordLink, ticketUrl,
      buildPushScript, buildReplyInsertScript, buildSearchScript, buildOptionsScript, buildStateScript, buildUpdateScript,
      formatSearchResults, formatOptions, formatTicket,
      setApiForTests: function (a) { api = a; optionsCache = new WeakMap(); },
      RECORD_SCRIPT, SCRAPE_SCRIPT, NOTES_READ_SCRIPT, WATCHER_SCRIPT, REPLY_CONTEXT_SCRIPT, WATCHER_PREFIX,
    };
    return;
  }

  api = window.pluginAPI;
  if (!api || !api.sites || typeof api.sites.register !== "function") {
    console.warn("[ITFlow] This app version has no site adapter API; plugin inactive.");
    return;
  }
  // Set before registering so the first tab check already sees the address.
  try { setSiteUrl((api.getSettings() || {}).itflowUrl); } catch { /* no settings yet */ }
  if (api.events && typeof api.events.on === "function") {
    api.events.on("settings:changed", function (s) { setSiteUrl(s && s.itflowUrl); });
  }
  api.sites.register(adapter);
})();
