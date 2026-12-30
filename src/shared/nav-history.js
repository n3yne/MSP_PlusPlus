"use strict";

// Right-click (or press and hold) on Back or Forward to see the tab's page
// history and jump straight to a page, as in other browsers. Loaded in the
// window (window.NavHistory) and by the tests. Site-agnostic: it only sees
// page titles and URLs.
(function (root) {
  const MAX_ITEMS = 20;
  const LONG_PRESS_MS = 500;

  function labelFor(entry) {
    const title = entry && typeof entry.title === "string" ? entry.title.trim() : "";
    const url = entry && typeof entry.url === "string" ? entry.url : "";
    return title || url || "(blank page)";
  }

  // Menu rows for a history of `entries` where `index` is the current page.
  // Newest first, at most MAX_ITEMS, windowed around the current page.
  // Returns [{ index, label, url, current }].
  function buildItems(entries, index) {
    if (!Array.isArray(entries) || entries.length === 0) return [];
    const cur = Number.isInteger(index) && index >= 0 && index < entries.length ? index : entries.length - 1;
    let start = 0;
    let end = entries.length; // exclusive
    if (entries.length > MAX_ITEMS) {
      // Keep the current page and favour the pages just before it.
      start = Math.max(0, Math.min(cur - Math.floor(MAX_ITEMS / 2), entries.length - MAX_ITEMS));
      end = start + MAX_ITEMS;
    }
    const items = [];
    for (let i = end - 1; i >= start; i--) {
      items.push({ index: i, label: labelFor(entries[i]), url: entries[i] && entries[i].url ? entries[i].url : "", current: i === cur });
    }
    return items;
  }

  // Hooks Back and Forward up. getHistory() resolves { entries, index } for the
  // active page (or null); goToIndex(i) jumps to that entry.
  function attach(opts) {
    const doc = opts.document || root.document;
    let menu = null;

    function hide() {
      if (menu) { menu.remove(); menu = null; }
    }

    // True when the pointer is still on Back or Forward. A menu moved up to fit
    // a small window can lie under it, and letting go there must not pick a row.
    function overButton(e) {
      return [opts.backBtn, opts.forwardBtn].some(function (b) {
        if (!b) return false;
        const r = b.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      });
    }

    async function show(button) {
      hide();
      let history;
      try { history = await opts.getHistory(); } catch { history = null; }
      if (!history) return;
      const items = buildItems(history.entries, history.index);
      if (items.length < 2) return;

      menu = doc.createElement("div");
      menu.className = "context-menu nav-history-menu visible";
      menu.setAttribute("role", "menu");
      items.forEach(function (item) {
        const row = doc.createElement("div");
        row.className = "context-menu-item nav-history-item" + (item.current ? " nav-history-current" : "");
        row.setAttribute("role", "menuitem");
        row.title = item.url;
        const mark = doc.createElement("span");
        mark.className = "nav-history-mark";
        mark.textContent = item.current ? "✓" : "";
        const text = doc.createElement("span");
        text.className = "nav-history-label";
        text.textContent = item.label;
        row.appendChild(mark);
        row.appendChild(text);
        function pick(e) {
          e.stopPropagation();
          hide();
          if (!item.current) { try { opts.goToIndex(item.index); } catch { /* ignore */ } }
        }
        // mouseup covers press and hold, drag to a page, let go: no click fires
        // there, since the press started on the button.
        row.addEventListener("mouseup", function (e) {
          if (e.button === 0 && !overButton(e)) pick(e);
        });
        row.addEventListener("click", pick);
        menu.appendChild(row);
      });
      doc.body.appendChild(menu);

      const r = button.getBoundingClientRect();
      const win = doc.defaultView || root;
      menu.style.left = r.left + "px";
      menu.style.top = (r.bottom + 2) + "px";
      const mr = menu.getBoundingClientRect();
      if (mr.right > win.innerWidth) menu.style.left = Math.max(4, win.innerWidth - mr.width - 4) + "px";
      if (mr.bottom > win.innerHeight) menu.style.top = Math.max(4, win.innerHeight - mr.height - 4) + "px";
    }

    [opts.backBtn, opts.forwardBtn].forEach(function (button) {
      if (!button) return;
      let timer = null;
      let fired = false;
      button.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        show(button);
      });
      button.addEventListener("mousedown", function (e) {
        if (e.button !== 0) return;
        fired = false;
        timer = setTimeout(function () { fired = true; show(button); }, LONG_PRESS_MS);
      });
      function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
      button.addEventListener("mouseup", cancel);
      button.addEventListener("mouseleave", cancel);
      // A long press opened the menu; don't also navigate when the button is released.
      button.addEventListener("click", function (e) {
        if (fired) { fired = false; e.stopImmediatePropagation(); e.preventDefault(); }
      }, true);
    });

    doc.addEventListener("click", function (e) {
      if (menu && !e.target.closest(".nav-history-menu")) hide();
    });
    doc.addEventListener("keydown", function (e) { if (e.key === "Escape") hide(); });
    (doc.defaultView || root).addEventListener("blur", hide);
    return { hide: hide };
  }

  const api = { buildItems, attach, labelFor, MAX_ITEMS, LONG_PRESS_MS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NavHistory = api;
})(typeof window !== "undefined" ? window : globalThis);
