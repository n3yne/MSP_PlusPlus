// Bookmarks Bar plugin — Settings window panel
// Lists the bookmarks and folders as a tree, with add, edit (and move to
// another folder), delete (with a confirmation), move up and down, and drag to
// reorder or drop onto a folder. Imports from Chrome or Edge on this PC, or
// from a bookmarks file, into a new folder. Saves the whole tree to
// bookmarksBarItems (see main.js for its shape).
(function () {
  const settingsAPI = window.pluginSettingsAPI;
  if (!settingsAPI) return;

  const MAX_ITEMS = 2000;
  const MAX_DEPTH = 8;
  const MAX_TITLE = 200;
  const MAX_FILE = 20 * 1024 * 1024;
  // A bookmark's sign-in profile (app 0.8.13+): a profile id or "temp".
  const PROFILE_PATTERN = /^(?:[a-z0-9]{8}|temp)$/;

  // The sign-in profiles a bookmark can open in, from the settings: Default,
  // the user's profiles, Temporary. Empty before app 0.8.13 (no profiles).
  function signInProfileChoices(s) {
    if (!s || !Array.isArray(s.profiles)) return [];
    return [{ id: "", label: "Default profile" }]
      .concat(s.profiles.filter(function (p) { return p && PROFILE_PATTERN.test(p.id) && typeof p.name === "string"; })
        .map(function (p) { return { id: p.id, label: p.name + " profile" }; }))
      .concat([{ id: "temp", label: "Temporary profile" }]);
  }

  function signInProfileName(s, id) {
    if (!id) return "";
    if (id === "temp") return "Temporary";
    const p = s && Array.isArray(s.profiles) ? s.profiles.find(function (x) { return x && x.id === id; }) : null;
    return p ? p.name : "";
  }

  function isWebUrl(url) {
    try {
      const p = new URL(url);
      return (p.protocol === "http:" || p.protocol === "https:") && Boolean(p.hostname);
    } catch { return false; }
  }

  // "example.com" → "https://example.com/". Returns null when it isn't a web address.
  function parseUrl(text) {
    const t = String(text || "").trim();
    if (!t || t.length > 2048 || /\s/.test(t)) return null;
    if (isWebUrl(t)) return new URL(t).href;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return null; // some other scheme
    const host = t.split(/[/?#]/)[0].replace(/:\d+$/, "");
    const local = /^(localhost|127(\.\d{1,3}){3})$/i.test(host);
    if (!local && !/^[^.\s]+(\.[^.\s]+)+$/.test(host)) return null;
    const url = (local ? "http://" : "https://") + t;
    return isWebUrl(url) ? new URL(url).href : null;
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

  function hostOf(url) {
    try { return new URL(url).hostname; } catch { return url; }
  }

  function nameOf(n) { return n.title || (isFolder(n) ? "Folder" : hostOf(n.url)); }

  function clone(list) { return JSON.parse(JSON.stringify(list)); }

  function countAll(list) {
    return list.reduce(function (sum, n) { return sum + 1 + (isFolder(n) ? countAll(n.children) : 0); }, 0);
  }

  function countBookmarks(list) {
    return list.reduce(function (sum, n) { return sum + (isFolder(n) ? countBookmarks(n.children) : 1); }, 0);
  }

  function folderDepth(n) {
    if (!isFolder(n)) return 0;
    return 1 + n.children.reduce(function (m, c) { return Math.max(m, folderDepth(c)); }, 0);
  }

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

  // See moveNode in renderer.js: null when the move isn't allowed.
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

  settingsAPI.addPanel("bookmarks-bar", "Bookmarks Bar", function (panel) {
    // The latest settings, for the sign-in profile names (kept by populate).
    let currentSettings = settingsAPI.getSettings();
    panel.innerHTML =
      '<div class="settings-section">' +
      '  <h3 class="settings-section-title">Bookmarks Bar</h3>' +
      '  <label class="settings-toggle">' +
      '    <input type="checkbox" id="plugin-bm-visible" />' +
      '    <span class="settings-toggle-slider"></span>' +
      '    <span class="settings-toggle-label">Show the bookmarks bar</span>' +
      "  </label>" +
      '  <p class="settings-description">' +
      "    The bar sits under the address bar. Click a bookmark to open it in the current tab, middle-click for a new tab, " +
      "    or right-click for more. Click a folder to see what's in it. Drag bookmarks on the bar, or here, to change their " +
      "    order, or drop them on a folder. To bookmark a page, right-click its tab and choose <strong>Save to Bookmarks Bar</strong>." +
      "  </p>" +
      '  <label class="settings-toggle settings-toggle-spaced">' +
      '    <input type="checkbox" id="plugin-bm-click-background" />' +
      '    <span class="settings-toggle-slider"></span>' +
      '    <span class="settings-toggle-label">Middle-click opens bookmarks in background</span>' +
      "  </label>" +
      '  <p class="settings-description">' +
      "    Middle-click (or Ctrl+click) a bookmark to open it in a new tab but stay on the tab you're on. Turn it off to " +
      "    switch to the new tab straight away. Links on pages follow <strong>General → Middle-Click Opens Links in Background</strong>." +
      "  </p>" +
      "</div>" +
      '<div class="settings-section">' +
      '  <h3 class="settings-section-title">Bookmarks</h3>' +
      '  <div class="bm-settings-tools">' +
      '    <span id="plugin-bm-count" class="settings-description bm-settings-count"></span>' +
      '    <button type="button" id="plugin-bm-expand" class="btn btn-small">Expand all</button>' +
      '    <button type="button" id="plugin-bm-collapse" class="btn btn-small">Collapse all</button>' +
      "  </div>" +
      '  <ul id="plugin-bm-list" class="bm-settings-list" role="tree"></ul>' +
      '  <p id="plugin-bm-empty" class="settings-description" hidden>No bookmarks yet.</p>' +
      '  <div class="bm-settings-add">' +
      '    <label class="bm-settings-add-label">Add to<select id="plugin-bm-new-folder" class="settings-text-input bm-settings-select"></select></label>' +
      "  </div>" +
      '  <div class="bm-settings-add">' +
      '    <input type="text" id="plugin-bm-new-title" class="settings-text-input" placeholder="Name" maxlength="' + MAX_TITLE + '" spellcheck="false" autocomplete="off" />' +
      '    <input type="text" id="plugin-bm-new-url" class="settings-text-input" placeholder="https://example.com" maxlength="2048" spellcheck="false" autocomplete="off" />' +
      '    <button type="button" id="plugin-bm-add" class="btn btn-small btn-primary">Add bookmark</button>' +
      "  </div>" +
      '  <div class="bm-settings-add">' +
      '    <input type="text" id="plugin-bm-new-folder-name" class="settings-text-input" placeholder="Folder name" maxlength="' + MAX_TITLE + '" spellcheck="false" autocomplete="off" />' +
      '    <button type="button" id="plugin-bm-add-folder" class="btn btn-small">Add folder</button>' +
      "  </div>" +
      '  <p id="plugin-bm-status" class="settings-description bm-settings-status" role="status"></p>' +
      "</div>" +
      '<div class="settings-section">' +
      '  <h3 class="settings-section-title">Import from Chrome or Edge</h3>' +
      '  <p class="settings-description">' +
      "    Copies a browser's bookmarks into a new folder at the end of the bar, so nothing you already have changes. " +
      "    The browser's own bookmarks are only read, never changed. Only web addresses (http and https) come across." +
      "  </p>" +
      '  <ul id="plugin-bm-profiles" class="bm-settings-list bm-settings-profiles"></ul>' +
      '  <p id="plugin-bm-no-profiles" class="settings-description" hidden>No Chrome or Edge bookmarks were found on this PC.</p>' +
      '  <div class="bm-settings-add">' +
      '    <button type="button" id="plugin-bm-import-file" class="btn btn-small">Import from a file…</button>' +
      '    <button type="button" id="plugin-bm-refresh" class="btn btn-small">Look again</button>' +
      '    <input type="file" id="plugin-bm-file" accept=".html,.htm,.json,text/html,application/json" hidden />' +
      "  </div>" +
      '  <p class="settings-description">' +
      "    A file can be the HTML file any browser saves with <em>Export bookmarks</em> (Chrome, Edge, Firefox, Safari), " +
      "    or Chrome's or Edge's own <code>Bookmarks</code> file." +
      "  </p>" +
      '  <p id="plugin-bm-import-status" class="settings-description bm-settings-status" role="status"></p>' +
      "</div>";

    const visibleInput = panel.querySelector("#plugin-bm-visible");
    const clickBackgroundInput = panel.querySelector("#plugin-bm-click-background");
    const listEl = panel.querySelector("#plugin-bm-list");
    const emptyEl = panel.querySelector("#plugin-bm-empty");
    const countEl = panel.querySelector("#plugin-bm-count");
    const newFolderSelect = panel.querySelector("#plugin-bm-new-folder");
    const newTitle = panel.querySelector("#plugin-bm-new-title");
    const newUrl = panel.querySelector("#plugin-bm-new-url");
    const addBtn = panel.querySelector("#plugin-bm-add");
    const newFolderName = panel.querySelector("#plugin-bm-new-folder-name");
    const addFolderBtn = panel.querySelector("#plugin-bm-add-folder");
    const statusEl = panel.querySelector("#plugin-bm-status");
    const profilesEl = panel.querySelector("#plugin-bm-profiles");
    const noProfilesEl = panel.querySelector("#plugin-bm-no-profiles");
    const fileInput = panel.querySelector("#plugin-bm-file");
    const importStatus = panel.querySelector("#plugin-bm-import-status");

    let items = [];
    let editingId = null;
    let confirmingId = null;
    let importing = false;
    const expanded = new Set(); // folder ids shown open

    function setStatus(text, isError) {
      statusEl.textContent = text || "";
      statusEl.classList.toggle("bm-settings-error", !!isError);
    }

    function setImportStatus(text, isError) {
      importStatus.textContent = text || "";
      importStatus.classList.toggle("bm-settings-error", !!isError);
    }

    function save(next) {
      const previous = items;
      items = next;
      render();
      return Promise.resolve(settingsAPI.saveSettings({ bookmarksBarItems: items })).then(function (res) {
        if (res && res.success === false) throw new Error(res.error || "rejected");
        setStatus("");
        return true;
      }).catch(function (err) {
        console.error("[Bookmarks Bar] Save failed:", err);
        items = previous;
        render();
        setStatus("The bookmarks couldn't be saved.", true);
        return false;
      });
    }

    function parentIdOf(id) {
      const found = locate(items, id);
      return found && found.parents.length ? found.parents[found.parents.length - 1].id : "";
    }

    // Moves within the same folder by one place.
    function step(id, delta) {
      const found = locate(items, id);
      if (!found) return;
      const to = found.index + delta;
      if (to < 0 || to >= found.list.length) return;
      const next = clone(items);
      const f = locate(next, id);
      const moved = f.list.splice(f.index, 1)[0];
      f.list.splice(to, 0, moved);
      save(next);
    }

    function tryMove(id, folderId, targetId, after) {
      const next = moveNode(items, id, folderId, targetId, after);
      if (!next) { setStatus("That can't go there: folders can be up to " + MAX_DEPTH + " levels deep, and not inside themselves.", true); return; }
      if (folderId) expanded.add(folderId);
      save(next);
    }

    function button(label, title, onClick, extra) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-small" + (extra ? " " + extra : "");
      b.textContent = label;
      b.title = title;
      b.addEventListener("click", onClick);
      return b;
    }

    // [{ id, label }] of places a node can go ("" is the bar itself).
    function folderChoices(excludeId, extraDepth) {
      const out = [{ id: "", label: "Bookmarks bar" }];
      (function walk(list, depth, path) {
        list.forEach(function (n) {
          if (!isFolder(n) || n.id === excludeId) return;
          const label = path.concat([nameOf(n)]);
          if (depth + 1 + extraDepth <= MAX_DEPTH) out.push({ id: n.id, label: label.join(" › ") });
          walk(n.children, depth + 1, label);
        });
      })(items, 0, []);
      return out;
    }

    function fillSelect(select, choices, selected) {
      select.textContent = "";
      choices.forEach(function (c) {
        const o = document.createElement("option");
        o.value = c.id;
        o.textContent = c.label;
        select.appendChild(o);
      });
      select.value = choices.some(function (c) { return c.id === selected; }) ? selected : "";
    }

    function textInput(value, placeholder, maxLength) {
      const t = document.createElement("input");
      t.type = "text";
      t.className = "settings-text-input";
      t.value = value;
      t.maxLength = maxLength;
      t.placeholder = placeholder;
      t.spellcheck = false;
      return t;
    }

    function renderEditRow(li, n) {
      li.classList.add("bm-settings-editing");
      li.draggable = false;
      const folder = isFolder(n);
      const t = textInput(n.title, folder ? "Folder name" : "Name", MAX_TITLE);
      const u = folder ? null : textInput(n.url, "https://example.com", 2048);
      const where = document.createElement("select");
      where.className = "settings-text-input bm-settings-select";
      where.title = "Folder";
      fillSelect(where, folderChoices(folder ? n.id : null, folderDepth(n)), parentIdOf(n.id));
      // Which sign-in profile the bookmark opens in (app 0.8.13+).
      const profileChoices = folder ? [] : signInProfileChoices(currentSettings);
      let profileSelect = null;
      if (profileChoices.length) {
        profileSelect = document.createElement("select");
        profileSelect.className = "settings-text-input bm-settings-select";
        profileSelect.title = "Sign-in profile it opens in";
        // A profile that was deleted shows as Default.
        fillSelect(profileSelect, profileChoices, n.profile || "");
      }
      function commit() {
        let url = "";
        if (u) {
          url = parseUrl(u.value);
          if (!url) { u.classList.add("invalid"); setStatus("Enter a web address, such as https://example.com", true); u.focus(); return; }
        }
        editingId = null;
        let next = clone(items);
        const f = locate(next, n.id);
        if (!f) { render(); return; }
        f.node.title = t.value.trim().slice(0, MAX_TITLE);
        if (u) f.node.url = url;
        if (profileSelect) {
          if (profileSelect.value) f.node.profile = profileSelect.value;
          else delete f.node.profile;
        }
        if (where.value !== parentIdOf(n.id)) {
          next = moveNode(next, n.id, where.value, null, false) || next;
          if (where.value) expanded.add(where.value);
        }
        save(next);
      }
      function cancel() { editingId = null; setStatus(""); render(); }
      [t, u, where, profileSelect].filter(Boolean).forEach(function (input) {
        input.addEventListener("keydown", function (e) {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          else if (e.key === "Escape") { e.preventDefault(); cancel(); }
        });
      });
      const fields = document.createElement("div");
      fields.className = "bm-settings-fields";
      fields.appendChild(t);
      if (u) fields.appendChild(u);
      fields.appendChild(where);
      if (profileSelect) fields.appendChild(profileSelect);
      const actions = document.createElement("div");
      actions.className = "bm-settings-actions";
      actions.appendChild(button("Save", "Save changes", commit, "btn-primary"));
      actions.appendChild(button("Cancel", "Discard changes", cancel));
      li.appendChild(fields);
      li.appendChild(actions);
      setTimeout(function () { t.focus(); t.select(); }, 0);
    }

    function renderRow(n, i, siblings, depth) {
      const li = document.createElement("li");
      li.className = "bm-settings-row" + (isFolder(n) ? " bm-settings-folder" : "");
      li.dataset.id = n.id;
      li.setAttribute("role", "treeitem");
      li.style.paddingLeft = (8 + depth * 20) + "px";
      listEl.appendChild(li);

      if (n.id === editingId) { renderEditRow(li, n); return; }

      li.draggable = true;
      const handle = document.createElement("span");
      handle.className = "bm-settings-handle";
      handle.textContent = "⋮⋮";
      handle.title = "Drag to reorder, or onto a folder";
      li.appendChild(handle);

      if (isFolder(n)) {
        const open = expanded.has(n.id);
        li.setAttribute("aria-expanded", open ? "true" : "false");
        const toggle = document.createElement("button");
        toggle.type = "button";
        toggle.className = "bm-settings-toggle";
        toggle.textContent = open ? "▾" : "▸";
        toggle.title = open ? "Collapse" : "Expand";
        toggle.addEventListener("click", function () {
          if (expanded.has(n.id)) expanded.delete(n.id); else expanded.add(n.id);
          render();
        });
        li.appendChild(toggle);
      }

      const text = document.createElement("div");
      text.className = "bm-settings-text";
      const name = document.createElement("div");
      name.className = "bm-settings-name";
      name.textContent = nameOf(n);
      const sub = document.createElement("div");
      sub.className = "bm-settings-url";
      if (isFolder(n)) {
        const c = countBookmarks(n.children);
        sub.textContent = c === 1 ? "1 bookmark" : c + " bookmarks";
        text.addEventListener("dblclick", function () {
          if (expanded.has(n.id)) expanded.delete(n.id); else expanded.add(n.id);
          render();
        });
      } else {
        const profileName = signInProfileName(currentSettings, n.profile);
        sub.textContent = (profileName ? "[" + profileName + "] " : "") + n.url;
      }
      text.appendChild(name);
      text.appendChild(sub);
      li.appendChild(text);

      const actions = document.createElement("div");
      actions.className = "bm-settings-actions";
      if (n.id === confirmingId) {
        const q = document.createElement("span");
        q.className = "bm-settings-confirm";
        if (isFolder(n)) {
          const c = countBookmarks(n.children);
          q.textContent = c ? "Delete this folder and its " + (c === 1 ? "bookmark" : c + " bookmarks") + "?" : "Delete this folder?";
        } else {
          q.textContent = "Delete this bookmark?";
        }
        actions.appendChild(q);
        actions.appendChild(button("Delete", "Delete it", function () {
          confirmingId = null;
          const next = clone(items);
          const f = locate(next, n.id);
          if (f) f.list.splice(f.index, 1);
          save(next);
        }, "btn-warning"));
        actions.appendChild(button("Cancel", "Keep it", function () { confirmingId = null; render(); }));
      } else {
        const up = button("↑", "Move up", function () { step(n.id, -1); });
        up.disabled = i === 0;
        const down = button("↓", "Move down", function () { step(n.id, 1); });
        down.disabled = i === siblings.length - 1;
        actions.appendChild(up);
        actions.appendChild(down);
        actions.appendChild(button(isFolder(n) ? "Rename" : "Edit", isFolder(n) ? "Rename or move this folder" : "Edit or move this bookmark", function () {
          editingId = n.id; confirmingId = null; render();
        }));
        actions.appendChild(button("Delete", "Delete this " + (isFolder(n) ? "folder" : "bookmark"), function () {
          confirmingId = n.id; editingId = null; render();
        }));
      }
      li.appendChild(actions);

      if (isFolder(n) && expanded.has(n.id)) {
        if (!n.children.length) {
          const empty = document.createElement("li");
          empty.className = "bm-settings-row bm-settings-empty-folder";
          empty.style.paddingLeft = (8 + (depth + 1) * 20) + "px";
          empty.textContent = "Empty folder. Drop bookmarks on its name to put them here.";
          listEl.appendChild(empty);
        }
        n.children.forEach(function (c, ci) { renderRow(c, ci, n.children, depth + 1); });
      }
    }

    function render() {
      listEl.textContent = "";
      emptyEl.hidden = items.length > 0;
      items.forEach(function (n, i) { renderRow(n, i, items, 0); });
      const total = countAll(items);
      const bookmarks = countBookmarks(items);
      const folders = total - bookmarks;
      countEl.textContent = items.length
        ? bookmarks + (bookmarks === 1 ? " bookmark" : " bookmarks") + (folders ? ", " + folders + (folders === 1 ? " folder" : " folders") : "")
        : "";
      const selected = newFolderSelect.value;
      fillSelect(newFolderSelect, folderChoices(null, 0), selected);
      // "Add folder" needs one more level than a bookmark; it's checked when added.
    }

    // Drag rows to reorder, or onto the middle of a folder row to put it inside.
    let draggedId = null;
    function clearMarks() {
      listEl.querySelectorAll(".bm-drop-before, .bm-drop-after, .bm-drop-into").forEach(function (el) {
        el.classList.remove("bm-drop-before", "bm-drop-after", "bm-drop-into");
      });
    }
    function zoneFor(li, e) {
      const rect = li.getBoundingClientRect();
      const y = (e.clientY - rect.top) / Math.max(1, rect.height);
      if (li.classList.contains("bm-settings-folder") && y > 0.25 && y < 0.75) return "into";
      return y < 0.5 ? "before" : "after";
    }
    listEl.addEventListener("dragstart", function (e) {
      const li = e.target.closest(".bm-settings-row");
      if (!li || !li.draggable || !li.dataset.id) return;
      draggedId = li.dataset.id;
      li.classList.add("bm-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", draggedId);
    });
    listEl.addEventListener("dragend", function (e) {
      const li = e.target.closest(".bm-settings-row");
      if (li) li.classList.remove("bm-dragging");
      draggedId = null;
      clearMarks();
    });
    listEl.addEventListener("dragover", function (e) {
      if (!draggedId) return;
      const li = e.target.closest(".bm-settings-row");
      if (!li || !li.dataset.id) return;
      e.preventDefault();
      clearMarks();
      if (li.dataset.id === draggedId) return;
      li.classList.add("bm-drop-" + zoneFor(li, e));
    });
    listEl.addEventListener("drop", function (e) {
      if (!draggedId) return;
      e.preventDefault();
      const li = e.target.closest(".bm-settings-row");
      const fromId = draggedId;
      draggedId = null;
      clearMarks();
      if (!li || !li.dataset.id || li.dataset.id === fromId) return;
      const zone = zoneFor(li, e);
      if (zone === "into") tryMove(fromId, li.dataset.id, null, false);
      else tryMove(fromId, parentIdOf(li.dataset.id), li.dataset.id, zone === "after");
    });

    function roomLeft() { return MAX_ITEMS - countAll(items); }

    function addTo(node, folderId) {
      const next = clone(items);
      let dest = next;
      if (folderId) {
        const f = locate(next, folderId);
        if (f && isFolder(f.node)) dest = f.node.children;
        expanded.add(folderId);
      }
      dest.push(node);
      return save(next);
    }

    function add() {
      const url = parseUrl(newUrl.value);
      if (!url) {
        newUrl.classList.add("invalid");
        setStatus("Enter a web address, such as https://example.com", true);
        newUrl.focus();
        return;
      }
      if (roomLeft() <= 0) { setStatus("You can have up to " + MAX_ITEMS + " bookmarks and folders.", true); return; }
      newUrl.classList.remove("invalid");
      const title = newTitle.value.trim().slice(0, MAX_TITLE);
      newTitle.value = "";
      newUrl.value = "";
      addTo({ id: newId(), title: title, url: url }, newFolderSelect.value);
      newTitle.focus();
    }
    addBtn.addEventListener("click", add);
    [newTitle, newUrl].forEach(function (input) {
      input.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); add(); }
      });
    });
    newUrl.addEventListener("input", function () { newUrl.classList.remove("invalid"); });

    function addFolder() {
      const title = newFolderName.value.trim().slice(0, MAX_TITLE) || "New folder";
      if (roomLeft() <= 0) { setStatus("You can have up to " + MAX_ITEMS + " bookmarks and folders.", true); return; }
      const parent = newFolderSelect.value;
      if (parent) {
        const f = locate(items, parent);
        if (f && f.parents.length + 2 > MAX_DEPTH) { setStatus("Folders can be up to " + MAX_DEPTH + " levels deep.", true); return; }
      }
      newFolderName.value = "";
      const folder = { id: newId(), title: title, type: "folder", children: [] };
      expanded.add(folder.id);
      addTo(folder, parent).then(function (ok) {
        if (ok) { newFolderSelect.value = folder.id; setStatus('Added the folder "' + title + '". New bookmarks will go in it.'); }
      });
    }
    addFolderBtn.addEventListener("click", addFolder);
    newFolderName.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); addFolder(); }
    });

    panel.querySelector("#plugin-bm-expand").addEventListener("click", function () {
      (function walk(list) { list.forEach(function (n) { if (isFolder(n)) { expanded.add(n.id); walk(n.children); } }); })(items);
      render();
    });
    panel.querySelector("#plugin-bm-collapse").addEventListener("click", function () {
      expanded.clear();
      render();
    });

    // ---------- import ----------

    function invoke(action, data) {
      return window.backupAPI.pluginInvoke("plugin:bookmarks-bar:" + action, data);
    }

    // A folder name not already on the bar: "Chrome – Work", "Chrome – Work (2)".
    function uniqueName(base) {
      const taken = new Set(items.map(function (n) { return n.title; }));
      if (!taken.has(base)) return base;
      for (let i = 2; ; i++) if (!taken.has(base + " (" + i + ")")) return base + " (" + i + ")";
    }

    function finishImport(res, name) {
      if (!res || res.error) { setImportStatus((res && res.error) || "The import failed.", true); return; }
      if (!res.nodes || !res.nodes.length) {
        setImportStatus("No web bookmarks were found to import" + (res.skipped ? " (" + res.skipped + " skipped: not web addresses)." : "."), true);
        return;
      }
      const title = uniqueName(String(name || "Imported").slice(0, MAX_TITLE));
      const folder = { id: newId(), title: title, type: "folder", children: res.nodes };
      const next = items.concat([folder]);
      expanded.add(folder.id);
      save(next).then(function (ok) {
        if (!ok) { setImportStatus("The imported bookmarks couldn't be saved.", true); return; }
        let msg = "Imported " + res.bookmarks + (res.bookmarks === 1 ? " bookmark" : " bookmarks") +
          (res.folders ? " in " + res.folders + (res.folders === 1 ? " folder" : " folders") : "") +
          ' into "' + title + '" at the end of the bar.';
        if (res.skipped) msg += res.skipped === 1 ? " Skipped 1 that isn't a web address." : " Skipped " + res.skipped + " that aren't web addresses.";
        if (res.dropped) msg += " " + res.dropped + " didn't fit (" + MAX_ITEMS + " bookmarks and folders at most).";
        setImportStatus(msg, false);
      });
    }

    function beginImport() {
      if (importing) return false;
      if (roomLeft() < 2) { setImportStatus("The bookmarks bar is full (" + MAX_ITEMS + " bookmarks and folders at most). Delete some first.", true); return false; }
      importing = true;
      profilesEl.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
      setImportStatus("Importing…", false);
      return true;
    }

    function endImport() {
      importing = false;
      profilesEl.querySelectorAll("button").forEach(function (b) { b.disabled = false; });
    }

    function importProfile(p) {
      if (!beginImport()) return;
      invoke("import-browser", { id: p.id, room: roomLeft() - 1 }).then(function (res) {
        finishImport(res, res && res.name);
      }).catch(function (err) {
        console.error("[Bookmarks Bar] Import failed:", err);
        setImportStatus("The import failed.", true);
      }).then(endImport);
    }

    function loadProfiles() {
      profilesEl.textContent = "";
      noProfilesEl.hidden = true;
      invoke("browser-profiles", {}).then(function (res) {
        const list = (res && Array.isArray(res.profiles)) ? res.profiles : [];
        noProfilesEl.hidden = list.length > 0;
        list.forEach(function (p) {
          const li = document.createElement("li");
          li.className = "bm-settings-row";
          const text = document.createElement("div");
          text.className = "bm-settings-text";
          const name = document.createElement("div");
          name.className = "bm-settings-name";
          name.textContent = p.browser + " – " + p.profile;
          const sub = document.createElement("div");
          sub.className = "bm-settings-url";
          sub.textContent = p.count === 1 ? "1 bookmark" : p.count + " bookmarks";
          text.appendChild(name);
          text.appendChild(sub);
          li.appendChild(text);
          const actions = document.createElement("div");
          actions.className = "bm-settings-actions";
          const b = button("Import", "Copy these bookmarks into a new folder", function () { importProfile(p); }, "btn-primary");
          b.disabled = importing || !p.count;
          actions.appendChild(b);
          li.appendChild(actions);
          profilesEl.appendChild(li);
        });
      }).catch(function (err) {
        console.error("[Bookmarks Bar] Couldn't look for browsers:", err);
        noProfilesEl.hidden = false;
      });
    }

    panel.querySelector("#plugin-bm-refresh").addEventListener("click", function () { setImportStatus(""); loadProfiles(); });
    panel.querySelector("#plugin-bm-import-file").addEventListener("click", function () {
      fileInput.value = "";
      fileInput.click();
    });
    fileInput.addEventListener("change", function () {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (file.size > MAX_FILE) { setImportStatus("That file is too large to be a bookmarks file.", true); return; }
      if (!beginImport()) return;
      file.text().then(function (text) {
        return invoke("import-file", { text: text, room: roomLeft() - 1 });
      }).then(function (res) {
        const base = String(file.name || "").replace(/\.[^.]+$/, "");
        finishImport(res, "Imported" + (base && base !== "Bookmarks" ? " – " + base : ""));
      }).catch(function (err) {
        console.error("[Bookmarks Bar] Import failed:", err);
        setImportStatus("That file couldn't be read.", true);
      }).then(endImport);
    });

    // ---------- the toggles ----------

    visibleInput.addEventListener("change", function () {
      settingsAPI.saveSettings({ bookmarksBarVisible: visibleInput.checked });
    });

    clickBackgroundInput.addEventListener("change", function () {
      settingsAPI.saveSettings({ bookmarksBarClickBackground: clickBackgroundInput.checked });
    });

    function populate(s) {
      if (!s) return;
      currentSettings = s;
      visibleInput.checked = s.bookmarksBarVisible !== false;
      clickBackgroundInput.checked = s.bookmarksBarClickBackground !== false;
      if (Array.isArray(s.bookmarksBarItems)) {
        items = sanitize(s.bookmarksBarItems, 0);
        // A row being edited or confirmed may have been removed elsewhere.
        if (editingId && !locate(items, editingId)) editingId = null;
        if (confirmingId && !locate(items, confirmingId)) confirmingId = null;
        render();
      }
    }

    populate(currentSettings);
    settingsAPI.onSettingsChanged(populate);
    loadProfiles();
  });
})();
