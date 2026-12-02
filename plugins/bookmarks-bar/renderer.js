// Bookmarks Bar plugin — main window renderer
// A row of bookmarked sites and folders under the address bar.
//   Left click: open in this tab (Ctrl+click: new tab, Shift+click: new window)
//   Middle click: open in a new tab, in the background unless the
//   bookmarksBarClickBackground setting is off (then it switches to the tab)
//   Right click: Open site / in new tab / in new window / in a profile / Edit / Delete
//   A bookmark can be tied to a sign-in profile (app 0.8.13+): it then opens
//   in a tab in that profile, and shows the profile's letter.
//   Click a folder: a menu of what's in it (folders inside open to the side).
//   Drag a bookmark along the bar to reorder it, or onto a folder to put it in.
// The tab menu gets "Save to Bookmarks Bar". The tree is the bookmarksBarItems
// setting (see main.js), also edited in Settings → Bookmarks Bar.
(function () {
  const api = window.pluginAPI;
  const addressBar = document.getElementById("address-bar");
  if (!api || !addressBar) return;

  const MAX_ITEMS = 2000;
  const MAX_DEPTH = 8;
  const MAX_TITLE = 200;
  const OPEN_ALL_ASK = 15; // ask before opening more tabs than this at once
  // A bookmark's sign-in profile: a profile id or "temp" (Temporary).
  const PROFILE_PATTERN = /^(?:[a-z0-9]{8}|temp)$/;
  // Sign-in profiles exist in this app (0.8.13+).
  const profilesOn = !!(api.features && api.features.profiles && typeof api.browser.getProfiles === "function");

  let settings = api.getSettings();
  let items = sanitize(settings.bookmarksBarItems, 0);
  let visible = settings.bookmarksBarVisible !== false;

  // ---------- helpers ----------

  function isWebUrl(url) {
    try {
      const p = new URL(url);
      return (p.protocol === "http:" || p.protocol === "https:") && Boolean(p.hostname);
    } catch { return false; }
  }

  function isFolder(n) { return !!n && n.type === "folder"; }

  function sanitize(list, depth) {
    if (!Array.isArray(list)) return [];
    return list.map(function (n) {
      if (!n || typeof n.id !== "string") return null;
      const title = typeof n.title === "string" ? n.title : "";
      if (n.type === "folder") {
        return depth < MAX_DEPTH ? { id: n.id, title: title, type: "folder", children: sanitize(n.children, depth + 1) } : null;
      }
      if (typeof n.url !== "string" || !isWebUrl(n.url)) return null;
      const b = { id: n.id, title: title, url: n.url };
      if (typeof n.profile === "string" && PROFILE_PATTERN.test(n.profile)) b.profile = n.profile;
      return b;
    }).filter(Boolean);
  }

  function newId() {
    return "bm-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  }

  function displayTitle(n) {
    if (n.title) return n.title;
    if (isFolder(n)) return "Folder";
    try { return new URL(n.url).hostname; } catch { return n.url; }
  }

  function clone(list) { return JSON.parse(JSON.stringify(list)); }

  // ---------- sign-in profiles ----------

  function profileList() {
    if (!profilesOn) return [];
    try { return api.browser.getProfiles() || []; } catch { return []; }
  }

  // The profile a bookmark opens in, if it has one that still exists:
  // { id, name, color, temporary }, else null (no profile, or it was deleted).
  function bookmarkProfile(b) {
    if (!b || !b.profile || !profilesOn) return null;
    return profileList().find(function (p) { return p.id === b.profile; }) || null;
  }

  // The coloured letter for a profile, using the app's own badge style.
  function profileBadge(profile) {
    const badge = document.createElement("span");
    badge.className = "profile-badge bm-profile-badge" + (profile.temporary ? " profile-badge-temp" : "");
    badge.textContent = (Array.from(String(profile.name || "").trim())[0] || "?").toUpperCase();
    badge.style.backgroundColor = profile.color;
    badge.title = profile.name + " profile";
    return badge;
  }

  function countAll(list) {
    return list.reduce(function (sum, n) { return sum + 1 + (isFolder(n) ? countAll(n.children) : 0); }, 0);
  }

  // How many folder levels a node takes up (a bookmark 0, an empty folder 1).
  function folderDepth(n) {
    if (!isFolder(n)) return 0;
    return 1 + n.children.reduce(function (m, c) { return Math.max(m, folderDepth(c)); }, 0);
  }

  // { node, list, index, parents: [folder, ...] } or null.
  function locate(list, id, parents) {
    parents = parents || [];
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.id === id) return { node: n, list: list, index: i, parents: parents };
      if (isFolder(n)) {
        const found = locate(n.children, id, parents.concat([n]));
        if (found) return found;
      }
    }
    return null;
  }

  function findNode(id) {
    const found = locate(items, id);
    return found ? found.node : null;
  }

  // Every bookmark with the folder names above it.
  function flatten(list, path, out) {
    out = out || [];
    list.forEach(function (n) {
      if (isFolder(n)) flatten(n.children, path.concat([displayTitle(n)]), out);
      else out.push({ node: n, path: path });
    });
    return out;
  }

  function bookmarksIn(folder) {
    return flatten(folder.children, []).map(function (x) { return x.node; });
  }

  // Every folder, as { id, label, depth } for a "Folder" list, leaving out
  // `exclude` and the folders inside it, and folders too deep to take
  // something `extraDepth` levels deep.
  function folderChoices(exclude, extraDepth) {
    const out = [{ id: "", label: "Bookmarks bar", depth: 0 }];
    (function walk(list, depth, path) {
      list.forEach(function (n) {
        if (!isFolder(n) || n.id === exclude) return;
        const label = path.concat([displayTitle(n)]);
        if (depth + 1 + extraDepth <= MAX_DEPTH) out.push({ id: n.id, label: label.join(" › "), depth: depth + 1 });
        walk(n.children, depth + 1, label);
      });
    })(items, 0, []);
    return out;
  }

  // Moves node `id` into folder `folderId` ("" or null: the bar), before or
  // after `targetId` when given, else at the end. Returns a new tree, or null
  // when the move isn't allowed (into itself, or too deep).
  function moveNode(list, id, folderId, targetId, after) {
    const next = clone(list);
    const from = locate(next, id);
    if (!from) return null;
    let dest = next;
    let destDepth = 0;
    if (folderId) {
      const f = locate(next, folderId);
      if (!f || !isFolder(f.node)) return null;
      if (f.node.id === id || f.parents.some(function (p) { return p.id === id; })) return null;
      dest = f.node.children;
      destDepth = f.parents.length + 1;
    }
    if (destDepth + folderDepth(from.node) > MAX_DEPTH) return null;
    from.list.splice(from.index, 1);
    let to = targetId ? dest.findIndex(function (n) { return n.id === targetId; }) : -1;
    if (to === -1) to = dest.length;
    else if (after) to += 1;
    dest.splice(to, 0, from.node);
    return next;
  }

  function sameOrder(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  // ---------- saving ----------

  function save(next) {
    const previous = items;
    items = next;
    render();
    // Send only this key: this window's copy of the other settings can be out of date.
    return window.backupAPI.saveSettings({ bookmarksBarItems: items }).then(function (res) {
      if (res && res.success === false) throw new Error((res && res.error) || "rejected");
    }).catch(function (err) {
      console.error("[Bookmarks Bar] Save failed:", err);
      items = previous;
      render();
      api.ui.notify({ type: "bookmarks-bar-save", title: "Bookmark not saved", desc: "The bookmarks couldn't be saved. Check the address and try again." });
    });
  }

  function hasRoom() {
    if (countAll(items) < MAX_ITEMS) return true;
    api.ui.notify({ type: "bookmarks-bar-full", title: "Bookmarks bar is full", desc: "Delete a bookmark or folder to make room (" + MAX_ITEMS + " at most)." });
    return false;
  }

  // Adds a node to folder `folderId` ("" for the bar), at the end.
  function addNode(node, folderId) {
    if (!hasRoom()) return Promise.resolve(null);
    const next = clone(items);
    let dest = next;
    if (folderId) {
      const f = locate(next, folderId);
      if (f && isFolder(f.node)) dest = f.node.children;
    }
    dest.push(node);
    return save(next).then(function () { return node; });
  }

  // profile: the sign-in profile id it opens in ("" or left out for none).
  function addBookmark(title, url, folderId, profile) {
    if (!isWebUrl(url)) return Promise.resolve(null);
    const node = { id: newId(), title: String(title || "").trim().slice(0, MAX_TITLE), url: url };
    if (typeof profile === "string" && PROFILE_PATTERN.test(profile)) node.profile = profile;
    return addNode(node, folderId);
  }

  // ---------- the bar ----------

  const bar = document.createElement("div");
  bar.id = "bookmarks-bar";
  bar.className = "bookmarks-bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Bookmarks");
  bar.innerHTML =
    '<div class="bm-items"></div>' +
    '<button type="button" class="bm-overflow" title="More bookmarks" hidden>&raquo;</button>';
  addressBar.insertAdjacentElement("afterend", bar);

  const itemsEl = bar.querySelector(".bm-items");
  const overflowBtn = bar.querySelector(".bm-overflow");
  let overflowIds = [];

  function faviconFor(url) {
    try { return new URL(url).origin + "/favicon.ico"; } catch { return ""; }
  }

  function makeIcon(node) {
    const icon = document.createElement("span");
    icon.className = "bm-icon";
    if (isFolder(node)) { icon.classList.add("bm-icon-folder"); return icon; }
    const src = faviconFor(node.url);
    if (src) {
      const img = document.createElement("img");
      img.alt = "";
      img.draggable = false;
      img.referrerPolicy = "no-referrer";
      img.addEventListener("error", function () { img.remove(); icon.classList.add("bm-icon-default"); });
      img.src = src;
      icon.appendChild(img);
    } else {
      icon.classList.add("bm-icon-default");
    }
    return icon;
  }

  function render() {
    bar.hidden = !visible;
    itemsEl.textContent = "";
    if (!items.length) {
      const hint = document.createElement("span");
      hint.className = "bm-empty";
      hint.textContent = "No bookmarks yet. Right-click a tab and choose Save to Bookmarks Bar, or right-click here to add one.";
      itemsEl.appendChild(hint);
    }
    items.forEach(function (n) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "bm-item" + (isFolder(n) ? " bm-folder" : "");
      el.dataset.id = n.id;
      el.draggable = true;
      if (isFolder(n)) {
        el.title = displayTitle(n) + "\n" + bookmarksIn(n).length + " bookmarks";
        el.setAttribute("aria-haspopup", "menu");
      } else {
        el.title = displayTitle(n) + "\n" + n.url;
      }
      el.appendChild(makeIcon(n));
      const profile = isFolder(n) ? null : bookmarkProfile(n);
      if (profile) {
        el.appendChild(profileBadge(profile));
        el.title += "\nOpens in the " + profile.name + " profile";
      }
      const label = document.createElement("span");
      label.className = "bm-label";
      label.textContent = displayTitle(n);
      el.appendChild(label);
      itemsEl.appendChild(el);
    });
    layout();
  }

  // Hides bookmarks that don't fit and lists them under the » button.
  function layout() {
    overflowIds = [];
    const buttons = itemsEl.querySelectorAll(".bm-item");
    buttons.forEach(function (el) { el.classList.remove("bm-hidden"); });
    if (bar.hidden || !buttons.length) { overflowBtn.hidden = true; return; }
    overflowBtn.hidden = false; // reserve its space while measuring
    // Measure everything first, then hide from the first one that doesn't fit,
    // so the bar keeps its order.
    const limit = itemsEl.clientWidth;
    const firstHidden = Array.prototype.findIndex.call(buttons, function (el) {
      return el.offsetLeft + el.offsetWidth > limit + 1;
    });
    if (firstHidden !== -1) {
      Array.prototype.slice.call(buttons, firstHidden).forEach(function (el) {
        el.classList.add("bm-hidden");
        overflowIds.push(el.dataset.id);
      });
    }
    overflowBtn.hidden = overflowIds.length === 0;
  }

  if (typeof ResizeObserver === "function") {
    new ResizeObserver(function () { layout(); }).observe(bar);
  } else {
    window.addEventListener("resize", layout);
  }

  // ---------- opening ----------

  // profileId (optional): open in this sign-in profile instead of the
  // bookmark's own. A bookmark tied to a profile opened "in this tab" from a
  // tab in another profile opens in a new tab instead, as a tab can't change
  // profile. One without a profile opens in this tab, or on Default in a new one.
  function open(b, where, profileId) {
    if (!b || isFolder(b) || !isWebUrl(b.url)) return;
    const own = bookmarkProfile(b);
    const profile = typeof profileId === "string" ? profileId : (own ? own.id : "");
    if (where === "click") where = settings.bookmarksBarClickBackground === false ? "tab" : "background";
    if (where === "current" && profilesOn && (profile || typeof profileId === "string")) {
      const active = api.browser.getActiveTab();
      const activeProfile = active && active.profile ? active.profile.id : "";
      if (!active || activeProfile !== profile) where = "tab";
    }
    const opts = profilesOn && profile ? { profile: profile } : {};
    if (where === "tab") api.browser.newTab(b.url, Object.assign({ activate: true }, opts));
    else if (where === "background") api.browser.newTab(b.url, Object.assign({ activate: false }, opts));
    else if (where === "window") api.browser.newWindow(b.url, opts);
    else api.browser.navigate(b.url);
  }

  // "Open in profile" submenu: every sign-in profile, the bookmark's own ticked.
  function profileEntries(b) {
    const own = bookmarkProfile(b);
    return profileList().map(function (p) {
      return {
        label: p.name + (own ? (own.id === p.id ? " ✓" : "") : (p.id === "" ? " ✓" : "")),
        onClick: function () { open(b, "tab", p.id); },
      };
    });
  }

  // Opens every bookmark in a folder (and the folders inside it) in new tabs:
  // the first one is switched to, the rest open behind it.
  function openAll(folder) {
    const list = bookmarksIn(folder);
    if (!list.length) return;
    const go = function () {
      list.forEach(function (b, i) { open(b, i === 0 ? "tab" : "background"); });
    };
    if (list.length <= OPEN_ALL_ASK) { go(); return; }
    api.ui.confirm('Open all ' + list.length + ' bookmarks in "' + displayTitle(folder) + '" in new tabs?').then(function (ok) {
      if (ok) go();
    });
  }

  function itemFromEvent(e) {
    const el = e.target.closest("[data-id]");
    return el ? findNode(el.dataset.id) : null;
  }

  bar.addEventListener("click", function (e) {
    if (e.button !== 0) return;
    if (e.target.closest(".bm-overflow")) { showOverflowMenu(); return; }
    const n = itemFromEvent(e);
    if (!n) return;
    if (isFolder(n)) { showFolderMenu(n, e.target.closest(".bm-item")); return; }
    if (e.ctrlKey || e.metaKey) open(n, "click");
    else if (e.shiftKey) open(n, "window");
    else open(n, "current");
  });

  // Stop the middle-button autoscroll cursor; auxclick does the work.
  bar.addEventListener("mousedown", function (e) {
    if (e.button === 1 && e.target.closest(".bm-item")) e.preventDefault();
  });
  bar.addEventListener("auxclick", function (e) {
    if (e.button !== 1) return;
    const n = itemFromEvent(e);
    if (!n) return;
    e.preventDefault();
    if (isFolder(n)) openAll(n);
    else open(n, "click");
  });

  bar.addEventListener("contextmenu", function (e) {
    e.preventDefault();
    const n = itemFromEvent(e);
    if (n) showNodeMenu(n, e.clientX, e.clientY);
    else if (!e.target.closest(".bm-overflow")) showBarMenu(e.clientX, e.clientY);
  });

  // ---------- drag to reorder, or into a folder ----------

  let draggedId = null;

  function clearDropMarks() {
    bar.querySelectorAll(".bm-drop-before, .bm-drop-after, .bm-drop-into").forEach(function (el) {
      el.classList.remove("bm-drop-before", "bm-drop-after", "bm-drop-into");
    });
    itemsEl.classList.remove("bm-drop-end");
  }

  // Where a drop on `el` lands: "before", "after", or "into" (the middle of a folder).
  function dropZone(el, e) {
    const rect = el.getBoundingClientRect();
    const x = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (el.classList.contains("bm-folder") && el.dataset.id !== draggedId && x > 0.25 && x < 0.75) return "into";
    return x < 0.5 ? "before" : "after";
  }

  itemsEl.addEventListener("dragstart", function (e) {
    const el = e.target.closest(".bm-item");
    if (!el) return;
    const n = findNode(el.dataset.id);
    draggedId = el.dataset.id;
    el.classList.add("bm-dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", n && !isFolder(n) ? n.url : "");
  });

  itemsEl.addEventListener("dragend", function (e) {
    const el = e.target.closest(".bm-item");
    if (el) el.classList.remove("bm-dragging");
    draggedId = null;
    clearDropMarks();
  });

  itemsEl.addEventListener("dragover", function (e) {
    if (!draggedId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const el = e.target.closest(".bm-item");
    clearDropMarks();
    if (!el) { itemsEl.classList.add("bm-drop-end"); return; }
    if (el.dataset.id === draggedId) return;
    el.classList.add("bm-drop-" + dropZone(el, e));
  });

  itemsEl.addEventListener("dragleave", function (e) {
    if (!itemsEl.contains(e.relatedTarget)) clearDropMarks();
  });

  itemsEl.addEventListener("drop", function (e) {
    if (!draggedId) return;
    e.preventDefault();
    const el = e.target.closest(".bm-item");
    const zone = el ? dropZone(el, e) : null;
    const fromId = draggedId;
    draggedId = null;
    clearDropMarks();
    let next;
    if (!el) next = moveNode(items, fromId, "", null, false);
    else if (el.dataset.id === fromId) return;
    else if (zone === "into") next = moveNode(items, fromId, el.dataset.id, null, false);
    else next = moveNode(items, fromId, "", el.dataset.id, zone === "after");
    if (!next) {
      api.ui.notify({ type: "bookmarks-bar-move", title: "Can't move that there", desc: "Folders can be up to " + MAX_DEPTH + " levels deep." });
      return;
    }
    if (!sameOrder(next, items)) save(next);
  });

  // ---------- menus ----------
  // Menus can open further menus to the side (folders inside folders). Each
  // level is its own element; a transparent layer under them catches clicks
  // anywhere else, including over a page (clicks in a webview never reach
  // this document).

  const backdrop = document.createElement("div");
  backdrop.className = "bm-backdrop";
  backdrop.hidden = true;
  document.body.appendChild(backdrop);
  const menus = []; // open menu elements, by level
  let submenuTimer = null;

  function closeMenusFrom(level) {
    clearTimeout(submenuTimer);
    while (menus.length > level) menus.pop().remove();
    if (!menus.length) backdrop.hidden = true;
  }

  function hideMenu() { closeMenusFrom(0); }

  backdrop.addEventListener("mousedown", function (e) { e.preventDefault(); hideMenu(); });
  backdrop.addEventListener("contextmenu", function (e) { e.preventDefault(); hideMenu(); });
  window.addEventListener("blur", hideMenu);
  window.addEventListener("resize", hideMenu);

  // entries: [{ label, onClick?, onMiddle?, onContext?, submenu?: () => entries,
  //             icon?: node, danger?, title?, disabled? } | "-" ]
  // `anchor` is { x, y } or, for a submenu, the row it opens from.
  function showMenu(entries, anchor, level) {
    level = level || 0;
    closeMenusFrom(level);
    const menu = document.createElement("div");
    menu.className = "context-menu bm-menu";
    menu.setAttribute("role", "menu");
    menu.dataset.level = String(level);
    entries.forEach(function (entry) {
      if (entry === "-") {
        const sep = document.createElement("div");
        sep.className = "context-menu-separator";
        menu.appendChild(sep);
        return;
      }
      const el = document.createElement("div");
      el.className = "context-menu-item" +
        (entry.danger ? " bm-menu-danger" : "") +
        (entry.disabled ? " disabled" : "") +
        (entry.submenu ? " bm-menu-sub" : "") +
        (entry.icon ? " bm-menu-with-icon" : "");
      el.setAttribute("role", "menuitem");
      if (entry.submenu) el.setAttribute("aria-haspopup", "menu");
      if (entry.icon) el.appendChild(makeIcon(entry.icon));
      const text = document.createElement("span");
      text.className = "bm-menu-label";
      text.textContent = entry.label;
      el.appendChild(text);
      if (entry.title) el.title = entry.title;
      if (!entry.disabled) {
        el.addEventListener("mouseenter", function () {
          clearTimeout(submenuTimer);
          if (entry.submenu) submenuTimer = setTimeout(function () { openSub(); }, 150);
          else submenuTimer = setTimeout(function () { closeMenusFrom(level + 1); }, 150);
        });
        const openSub = function () {
          menu.querySelectorAll(".bm-menu-open").forEach(function (x) { x.classList.remove("bm-menu-open"); });
          el.classList.add("bm-menu-open");
          showMenu(entry.submenu(), el, level + 1);
        };
        el.addEventListener("click", function () {
          if (entry.submenu) { clearTimeout(submenuTimer); openSub(); return; }
          hideMenu();
          try { entry.onClick(); } catch (err) { console.error("[Bookmarks Bar]", err); }
        });
        el.addEventListener("mousedown", function (e) { if (e.button === 1) e.preventDefault(); });
        el.addEventListener("auxclick", function (e) {
          if (e.button !== 1 || !entry.onMiddle) return;
          e.preventDefault();
          // The menu stays open, so several can be opened in a row.
          try { entry.onMiddle(); } catch (err) { console.error("[Bookmarks Bar]", err); }
        });
      }
      el.addEventListener("contextmenu", function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (entry.onContext && !entry.disabled) entry.onContext(e.clientX, e.clientY);
      });
      menu.appendChild(el);
    });
    document.body.appendChild(menu);
    menus.push(menu);
    backdrop.hidden = false;
    menu.classList.add("visible");
    // Place it: at the point, or beside the row it came from.
    let x;
    let y;
    if (anchor && typeof anchor.getBoundingClientRect === "function") {
      const r = anchor.getBoundingClientRect();
      x = r.right - 2;
      y = r.top - 4;
      menu.style.left = x + "px";
      menu.style.top = y + "px";
      const m = menu.getBoundingClientRect();
      if (m.right > window.innerWidth) x = Math.max(4, r.left - m.width + 2);
    } else {
      x = anchor ? anchor.x : 0;
      y = anchor ? anchor.y : 0;
    }
    menu.style.left = x + "px";
    menu.style.top = y + "px";
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) menu.style.left = Math.max(4, window.innerWidth - rect.width - 4) + "px";
    if (rect.bottom > window.innerHeight) menu.style.top = Math.max(4, window.innerHeight - rect.height - 4) + "px";
  }

  // The entry for one node inside a folder or overflow menu.
  function menuEntry(n) {
    if (isFolder(n)) {
      return {
        label: displayTitle(n),
        icon: n,
        submenu: function () { return folderEntries(n); },
        onMiddle: function () { openAll(n); },
        onContext: function (x, y) { hideMenu(); showNodeMenu(n, x, y); },
      };
    }
    return {
      label: displayTitle(n),
      icon: n,
      title: n.url,
      onClick: function () { open(n, "current"); },
      onMiddle: function () { open(n, "click"); },
      onContext: function (x, y) { hideMenu(); showNodeMenu(n, x, y); },
    };
  }

  function folderEntries(folder) {
    const current = findNode(folder.id) || folder;
    const entries = current.children.map(menuEntry);
    if (!entries.length) entries.push({ label: "(Empty)", disabled: true });
    const count = bookmarksIn(current).length;
    entries.push("-");
    if (count) entries.push({ label: "Open all (" + count + ") in new tabs", onClick: function () { openAll(current); } });
    entries.push({ label: "Add bookmark here…", onClick: function () { newBookmark(current.id); } });
    return entries;
  }

  function showFolderMenu(folder, buttonEl) {
    // A second click on an open folder closes it.
    if (menus.length && menus[0].dataset.folder === folder.id) { hideMenu(); return; }
    const rect = buttonEl.getBoundingClientRect();
    showMenu(folderEntries(folder), { x: rect.left, y: rect.bottom }, 0);
    menus[0].dataset.folder = folder.id;
  }

  function showNodeMenu(n, x, y) {
    if (isFolder(n)) {
      const count = bookmarksIn(n).length;
      showMenu([
        { label: "Open all (" + count + ") in new tabs", disabled: !count, onClick: function () { openAll(n); } },
        "-",
        { label: "Add bookmark here…", onClick: function () { newBookmark(n.id); } },
        { label: "New folder here…", onClick: function () { newFolder(n.id); } },
        { label: "Rename folder…", onClick: function () { editFolder(n); } },
        { label: "Delete folder", danger: true, onClick: function () { deleteNode(n); } },
      ], { x: x, y: y });
      return;
    }
    showMenu([
      { label: "Open site", onClick: function () { open(n, "current"); } },
      { label: "Open site in new tab", onClick: function () { open(n, "tab"); } },
      { label: "Open site in new window", onClick: function () { open(n, "window"); } },
    ].concat(profilesOn ? [{ label: "Open in profile", submenu: function () { return profileEntries(n); } }] : []).concat([
      "-",
      { label: "Edit bookmark…", onClick: function () { editBookmark(n); } },
      { label: "Delete bookmark", danger: true, onClick: function () { deleteNode(n); } },
    ]), { x: x, y: y });
  }

  function showBarMenu(x, y) {
    const active = api.browser.getActiveTab();
    let activeUrl = "";
    if (active) try { activeUrl = active.webview.getURL(); } catch { /* not ready */ }
    const entries = [];
    if (isWebUrl(activeUrl)) {
      entries.push({ label: "Bookmark this page", onClick: function () { saveTab(activeTabInfo()); } });
    }
    entries.push({ label: "Add bookmark…", onClick: function () { newBookmark(""); } });
    entries.push({ label: "Add folder…", onClick: function () { newFolder(""); } });
    entries.push("-");
    entries.push({ label: "Manage bookmarks…", onClick: function () { window.backupAPI.openSettingsWindow({ plugin: "bookmarks-bar" }); } });
    entries.push({ label: "Import from Chrome or Edge…", onClick: function () { window.backupAPI.openSettingsWindow({ plugin: "bookmarks-bar" }); } });
    entries.push({ label: "Hide bookmarks bar", onClick: hideBar });
    showMenu(entries, { x: x, y: y });
  }

  function showOverflowMenu() {
    const rect = overflowBtn.getBoundingClientRect();
    const entries = overflowIds.map(function (id) {
      const n = findNode(id);
      return n ? menuEntry(n) : null;
    }).filter(Boolean);
    if (entries.length) showMenu(entries, { x: rect.left, y: rect.bottom });
  }

  function hideBar() {
    visible = false;
    render();
    window.backupAPI.saveSettings({ bookmarksBarVisible: false });
    api.ui.notify({
      type: "bookmarks-bar-hidden",
      title: "Bookmarks bar hidden",
      desc: "Turn it back on in Settings → Bookmarks Bar.",
      action: { label: "Show it again", onClick: function () {
        visible = true;
        render();
        window.backupAPI.saveSettings({ bookmarksBarVisible: true });
      } },
    });
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && menus.length) closeMenusFrom(menus.length - 1);
  });

  // ---------- delete ----------

  function deleteNode(n) {
    let question = 'Delete the bookmark "' + displayTitle(n) + '"?';
    if (isFolder(n)) {
      const count = bookmarksIn(n).length;
      question = 'Delete the folder "' + displayTitle(n) + '"' +
        (count ? " and the " + (count === 1 ? "bookmark" : count + " bookmarks") + " in it?" : "?");
    }
    api.ui.confirm(question).then(function (ok) {
      if (!ok) return;
      const next = clone(items);
      const found = locate(next, n.id);
      if (!found) return;
      found.list.splice(found.index, 1);
      save(next);
    });
  }

  // ---------- add / edit dialog ----------

  const dialog = document.createElement("div");
  dialog.className = "confirm-overlay bm-dialog-overlay";
  dialog.innerHTML =
    '<div class="confirm-dialog bm-dialog" role="dialog" aria-modal="true">' +
    '  <h3 class="bm-dialog-title"></h3>' +
    '  <label class="bm-dialog-label">Name<input type="text" class="bm-dialog-input" name="title" maxlength="' + MAX_TITLE + '" spellcheck="false" /></label>' +
    '  <label class="bm-dialog-label bm-dialog-url-row">URL<input type="text" class="bm-dialog-input" name="url" maxlength="2048" spellcheck="false" placeholder="https://example.com" /></label>' +
    '  <p class="bm-dialog-error" hidden>Enter a web address, such as https://example.com</p>' +
    '  <label class="bm-dialog-label">Folder<select class="bm-dialog-input" name="folder"></select></label>' +
    '  <label class="bm-dialog-label bm-dialog-profile-row" hidden>Sign-in profile<select class="bm-dialog-input" name="profile"></select></label>' +
    '  <div class="confirm-buttons">' +
    '    <button type="button" class="btn btn-primary bm-dialog-save">Save</button>' +
    '    <button type="button" class="btn btn-secondary bm-dialog-cancel">Cancel</button>' +
    "  </div>" +
    "</div>";
  document.body.appendChild(dialog);
  const dialogTitle = dialog.querySelector(".bm-dialog-title");
  const titleInput = dialog.querySelector('input[name="title"]');
  const urlInput = dialog.querySelector('input[name="url"]');
  const urlRow = dialog.querySelector(".bm-dialog-url-row");
  const folderSelect = dialog.querySelector('select[name="folder"]');
  const profileRow = dialog.querySelector(".bm-dialog-profile-row");
  const profileSelect = dialog.querySelector('select[name="profile"]');
  const dialogError = dialog.querySelector(".bm-dialog-error");
  let dialogDone = null;
  let dialogIsFolder = false;

  function parseUrl(text) {
    if (window.AddressBar && typeof window.AddressBar.parseAddress === "function") {
      return window.AddressBar.parseAddress(text);
    }
    return isWebUrl(String(text || "").trim()) ? String(text).trim() : null;
  }

  function fillFolderSelect(choices, selected) {
    folderSelect.textContent = "";
    choices.forEach(function (c) {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = c.label;
      folderSelect.appendChild(o);
    });
    folderSelect.value = choices.some(function (c) { return c.id === selected; }) ? selected : "";
  }

  // opts: { heading, title, url, folderId, isFolder, nodeId }.
  // Resolves { title, url, folderId } or null when cancelled.
  function openDialog(opts) {
    if (dialogDone) dialogDone(null);
    dialogIsFolder = !!opts.isFolder;
    dialogTitle.textContent = opts.heading;
    titleInput.value = opts.title || "";
    urlInput.value = opts.url || "";
    urlRow.hidden = dialogIsFolder;
    dialogError.hidden = true;
    urlInput.classList.remove("invalid");
    const node = opts.nodeId ? findNode(opts.nodeId) : null;
    fillFolderSelect(folderChoices(node && isFolder(node) ? node.id : null, node ? folderDepth(node) : (dialogIsFolder ? 1 : 0)), opts.folderId || "");
    // Which sign-in profile the bookmark opens in (app 0.8.13+, not for folders).
    const profiles = dialogIsFolder ? [] : profileList();
    profileRow.hidden = profiles.length === 0;
    profileSelect.textContent = "";
    profiles.forEach(function (p) {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.id ? p.name : "Default (or this tab's profile)";
      profileSelect.appendChild(o);
    });
    profileSelect.value = profiles.some(function (p) { return p.id === opts.profile; }) ? opts.profile : "";
    dialog.classList.add("visible");
    // A focused page keeps keyboard focus unless the window takes it back.
    const active = api.browser.getActiveTab();
    if (active) try { active.webview.blur(); } catch { /* ignore */ }
    window.focus();
    (dialogIsFolder || opts.title || !opts.url ? titleInput : urlInput).focus();
    titleInput.select();
    return new Promise(function (resolve) { dialogDone = resolve; });
  }

  function closeDialog(result) {
    dialog.classList.remove("visible");
    const done = dialogDone;
    dialogDone = null;
    if (done) done(result);
  }

  function submitDialog() {
    let url = "";
    if (!dialogIsFolder) {
      url = parseUrl(urlInput.value);
      if (!url) {
        dialogError.hidden = false;
        urlInput.classList.add("invalid");
        urlInput.focus();
        return;
      }
    }
    closeDialog({
      title: titleInput.value.trim().slice(0, MAX_TITLE),
      url: url,
      folderId: folderSelect.value,
      profile: profileRow.hidden ? undefined : profileSelect.value,
    });
  }
  dialog.querySelector(".bm-dialog-save").addEventListener("click", submitDialog);
  dialog.querySelector(".bm-dialog-cancel").addEventListener("click", function () { closeDialog(null); });
  dialog.addEventListener("mousedown", function (e) { if (e.target === dialog) closeDialog(null); });
  dialog.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { e.stopPropagation(); closeDialog(null); }
    else if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submitDialog(); }
  });

  function parentId(id) {
    const found = locate(items, id);
    return found && found.parents.length ? found.parents[found.parents.length - 1].id : "";
  }

  // Applies an edit: new title (and url), and a move when the folder changed.
  function applyEdit(n, res) {
    let next = clone(items);
    const found = locate(next, n.id);
    if (!found) return;
    found.node.title = res.title;
    if (!isFolder(n)) found.node.url = res.url;
    if (!isFolder(n) && typeof res.profile === "string") {
      if (res.profile) found.node.profile = res.profile;
      else delete found.node.profile;
    }
    if (res.folderId !== parentId(n.id)) {
      next = moveNode(next, n.id, res.folderId, null, false) || next;
    }
    save(next);
  }

  function editBookmark(b) {
    openDialog({ heading: "Edit bookmark", title: b.title, url: b.url, folderId: parentId(b.id), nodeId: b.id, profile: b.profile || "" }).then(function (res) {
      if (res) applyEdit(b, res);
    });
  }

  function editFolder(f) {
    openDialog({ heading: "Rename folder", title: f.title, isFolder: true, folderId: parentId(f.id), nodeId: f.id }).then(function (res) {
      if (res) applyEdit(f, res);
    });
  }

  function newBookmark(folderId) {
    openDialog({ heading: "Add bookmark", folderId: folderId }).then(function (res) {
      if (res) addBookmark(res.title, res.url, res.folderId, res.profile);
    });
  }

  function newFolder(folderId) {
    openDialog({ heading: "Add folder", title: "New folder", isFolder: true, folderId: folderId }).then(function (res) {
      if (!res) return;
      addNode({ id: newId(), title: res.title || "New folder", type: "folder", children: [] }, res.folderId).then(function (f) {
        if (f && !res.folderId) flash(f.id);
      });
    });
  }

  // ---------- tab menu: Save to Bookmarks Bar ----------

  function activeTabInfo() {
    const active = api.browser.getActiveTab();
    if (!active) return null;
    let url = "";
    let title = "";
    try { url = active.webview.getURL(); title = active.webview.getTitle(); } catch { /* not ready */ }
    return { url: url, title: title, profile: active.profile || null };
  }

  // Highlights a bookmark, or the folder on the bar that holds it.
  function flash(id) {
    const found = locate(items, id);
    const topId = found && found.parents.length ? found.parents[0].id : id;
    const el = itemsEl.querySelector('[data-id="' + topId + '"]');
    if (!el) return;
    el.classList.add("bm-flash");
    setTimeout(function () { el.classList.remove("bm-flash"); }, 1200);
  }

  function saveTab(tab) {
    if (!tab || !isWebUrl(tab.url)) return;
    // A tab in a sign-in profile is bookmarked in that profile.
    const profile = tab.profile && tab.profile.id ? tab.profile.id : "";
    // Already bookmarked (in the same profile): point it out instead of adding it twice.
    const existing = flatten(items, []).find(function (x) { return x.node.url === tab.url && (x.node.profile || "") === profile; });
    if (existing) {
      flash(existing.node.id);
      if (existing.path.length) {
        api.ui.notify({ type: "bookmarks-bar-exists", title: "Already bookmarked", desc: "It's in " + existing.path.join(" › ") + "." });
      }
      return;
    }
    if (!visible) {
      visible = true;
      window.backupAPI.saveSettings({ bookmarksBarVisible: true });
    }
    addBookmark(tab.title, tab.url, "", profile).then(function (b) { if (b) flash(b.id); });
  }

  if (typeof api.ui.addTabMenuItem === "function") {
    api.ui.addTabMenuItem({
      id: "bookmarks-bar-save",
      icon: "⭐",
      label: "Save to Bookmarks Bar",
      isVisible: function (tab) { return !!tab && isWebUrl(tab.url); },
      onClick: saveTab,
    });
  }

  // ---------- command palette (Ctrl+K) ----------
  // Every bookmark, in folders too, is searchable there: Enter opens it in this
  // tab, Ctrl+Enter in a new tab. Folder names count as search words.
  if (api.commands && typeof api.commands.addProvider === "function") {
    api.commands.addProvider({
      id: "bookmarks-bar",
      group: "Bookmarks",
      items: function () {
        return flatten(items, []).map(function (x) {
          const b = x.node;
          let host = "";
          try { host = new URL(b.url).hostname; } catch { /* checked by sanitize */ }
          const profile = bookmarkProfile(b);
          return {
            id: b.id,
            title: displayTitle(b),
            subtitle: (profile ? profile.name + " profile · " : "") + (x.path.length ? x.path.join(" › ") + " · " : "") + b.url,
            keywords: (host ? [host, "bookmark"] : ["bookmark"]).concat(x.path),
            run: function () { open(b, "current"); },
            runInNewTab: function () { open(b, "tab"); },
          };
        });
      },
    });
  }

  // ---------- settings from other windows ----------

  api.events.on("settings:changed", function (s) {
    if (!s) return;
    settings = s;
    if (Array.isArray(s.bookmarksBarItems)) items = sanitize(s.bookmarksBarItems, 0);
    if (typeof s.bookmarksBarVisible === "boolean") visible = s.bookmarksBarVisible;
    render();
  });

  render();
})();
