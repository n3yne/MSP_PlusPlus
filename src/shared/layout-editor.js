// Customize Layout (Edit Mode): drag side panel tabs between the side panels' halves and reorder bar
// strip slots, then keep (Done) or throw away (Cancel) the changes. Only
// predefined regions are editable; nothing is placed freely.
//
// Side panel tabs can also be dragged without Edit Mode: the drop is saved at once.
// Bar strip slots move only in Edit Mode.
//
// The editor works on a draft copy of the layout settings (panel-layout.js,
// LAYOUT_KEYS) and shows every change live through deps.previewLayout(), which
// draws the layout without saving it. Done saves only the keys that changed;
// Cancel draws the first copy again. Everything about the page is injected
// (deps), so the rules can be tested with test/page-dom.js.
//
// deps:
//   doc                 the document
//   getLayout()         the current layout settings (an object with LAYOUT_KEYS)
//   previewLayout(l)    draw layout l without saving it
//   saveLayout(changes) save { key: value } for the keys that changed
//   getRegions()        { panes: [{ id, el, items() }], strip: { el, items() } | null,
//                         allTabIds(), allSlotIds() }; items() is [{ id, el }] in
//                         display order, el is what the user drags
//   setEditing(on)      turn the page's editing look on or off
//   setTabDragging(on)  show (or hide) every place a tab can be dropped while one is
//                       dragged outside Edit Mode (optional)
//   canUseSecondPanel() whether the window has room for a second side panel
//   sidePanelOn()       whether the side panel is turned on in Settings
(function (root) {
  "use strict";

  const PanelLayout = typeof module !== "undefined" && module.exports ? module.require("./panel-layout") : root.PanelLayout;
  const DRAG_TYPE = "application/x-msp-layout";

  function create(deps) {
    const doc = deps.doc;
    let active = false;
    let snapshot = null;
    let draft = null;
    let dragging = null; // { kind: "tab" | "slot", id, quick }; quick means outside Edit Mode
    let toolbar = null;
    let note = null;
    const wired = new Set();

    function preview() { deps.previewLayout(PanelLayout.snapshotLayout(draft)); }

    // ---- regions ----

    function allRegions() {
      const r = deps.getRegions();
      const list = r.panes.map(function (p) { return { kind: "tab", id: p.id, el: p.el, items: p.items }; });
      if (r.strip) list.push({ kind: "slot", id: "strip", el: r.strip.el, items: r.strip.items });
      return { list: list, info: r };
    }

    function findItem(region, target) {
      return region.items().find(function (it) { return it.el === target || (it.el.contains && it.el.contains(target)); }) || null;
    }

    // Where in `items` a drop at the pointer lands; items may wrap onto several rows.
    function indexAt(items, e) {
      return PanelLayout.dropIndexRows(items.map(function (it) { return it.el.getBoundingClientRect(); }), e.clientX, e.clientY);
    }

    function clearMarkers() {
      allRegions().list.forEach(function (region) {
        region.el.classList.remove("layout-drop-target");
        region.items().forEach(function (it) { it.el.classList.remove("layout-drop-before"); });
      });
    }

    function showMarker(region, index) {
      clearMarkers();
      region.el.classList.add("layout-drop-target");
      const others = region.items().filter(function (it) { return !dragging || it.id !== dragging.id; });
      if (others[index]) others[index].el.classList.add("layout-drop-before");
    }

    // ---- changes ----

    // Puts an item at `index` among the other items of a region (a pane or the strip).
    function place(region, info, kind, id, index) {
      const peers = region.items().map(function (it) { return it.id; }).filter(function (x) { return x !== id; });
      if (kind === "tab") {
        draft.sidePanelPanes = PanelLayout.moveTab(draft.sidePanelPanes, id, region.id);
        draft.sidePanelTabOrder = PanelLayout.reorderWithin(info.allTabIds(), peers, id, index);
        draft.sidePanelActive = Object.assign({}, draft.sidePanelActive, { [region.id]: id });
      } else {
        draft.barStripOrder = PanelLayout.reorderWithin(info.allSlotIds(), peers, id, index);
      }
      preview();
      if (active) markDraggable();
    }

    function save() {
      const changes = PanelLayout.changedLayoutKeys(snapshot, draft);
      if (Object.keys(changes).length) deps.saveLayout(changes);
    }

    // Ends a drag, whether it was dropped or given up.
    function endDrag() {
      const quick = !!dragging && dragging.quick;
      dragging = null;
      clearMarkers();
      if (quick && deps.setTabDragging) deps.setTabDragging(false);
    }

    // Whether a drag in progress may land in region r.
    function accepts(r) {
      return !!r && !!dragging && dragging.kind === r.kind && (active || dragging.quick);
    }

    // Listens on every region there is now; safe to call again.
    function wireRegions() {
      allRegions().list.forEach(wire);
    }

    function markDraggable() {
      allRegions().list.forEach(function (region) {
        region.items().forEach(function (it) { it.el.setAttribute("draggable", "true"); });
      });
    }

    function wire(region) {
      if (wired.has(region.el)) return;
      wired.add(region.el);
      // The region object is rebuilt on every call, so look it up again by element.
      const current = function () { return allRegions().list.find(function (r) { return r.el === region.el; }) || null; };
      region.el.addEventListener("dragstart", function (e) {
        const r = current();
        if (!r || (!active && r.kind !== "tab")) return;
        const it = findItem(r, e.target);
        if (!it) return;
        dragging = { kind: r.kind, id: it.id, quick: !active };
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind: r.kind, id: it.id }));
        }
        if (!active && deps.setTabDragging) deps.setTabDragging(true);
      });
      region.el.addEventListener("dragover", function (e) {
        const r = current();
        if (!accepts(r)) return;
        e.preventDefault();
        const others = r.items().filter(function (it) { return it.id !== dragging.id; });
        showMarker(r, indexAt(others, e));
      });
      region.el.addEventListener("drop", function (e) {
        const r = current();
        if (!accepts(r)) return;
        e.preventDefault();
        const others = r.items().filter(function (it) { return it.id !== dragging.id; });
        const index = indexAt(others, e);
        const drag = dragging;
        const info = allRegions().info;
        if (drag.quick) {
          snapshot = PanelLayout.snapshotLayout(deps.getLayout());
          draft = PanelLayout.snapshotLayout(snapshot);
        }
        endDrag();
        place(r, info, drag.kind, drag.id, index);
        if (drag.quick) save();
      });
      region.el.addEventListener("dragend", endDrag);
    }

    // Ctrl+Left / Ctrl+Right on a focused tab or slot moves it one place.
    function moveByKey(delta) {
      const focused = doc.activeElement;
      if (!focused) return false;
      const all = allRegions();
      for (const region of all.list) {
        const items = region.items();
        const at = items.findIndex(function (it) { return it.el === focused || (it.el.contains && it.el.contains(focused)); });
        if (at === -1) continue;
        const target = at + delta;
        if (target < 0 || target >= items.length) return true;
        const item = items[at];
        place(region, all.info, region.kind, item.id, target);
        if (item.el.focus) item.el.focus();
        return true;
      }
      return false;
    }

    // ---- toolbar ----

    function button(label, title, onClick, extraClass) {
      const b = doc.createElement("button");
      b.setAttribute("type", "button");
      b.className = "btn " + (extraClass || "btn-secondary") + " layout-edit-btn";
      b.textContent = label;
      b.setAttribute("title", title);
      b.addEventListener("click", onClick);
      return b;
    }

    function buildToolbar() {
      toolbar = doc.createElement("div");
      toolbar.setAttribute("id", "layout-edit-toolbar");
      toolbar.className = "layout-edit-toolbar";
      toolbar.setAttribute("role", "toolbar");
      toolbar.setAttribute("aria-label", "Customize layout");
      const title = doc.createElement("span");
      title.className = "layout-edit-title";
      title.textContent = "Customize Layout";
      note = doc.createElement("span");
      note.className = "layout-edit-note";
      toolbar.appendChild(title);
      toolbar.appendChild(note);
      toolbar.appendChild(button("Swap Sides", "Put the main side panel on the other side of the window", function () {
        if (!active) return;
        draft.sidePanelSide = PanelLayout.otherSide(draft.sidePanelSide);
        preview();
      }));
      toolbar.appendChild(button("Reset Layout", "Go back to the default layout", function () {
        if (!active) return;
        draft = PanelLayout.layoutDefaults();
        preview();
        markDraggable();
      }));
      toolbar.appendChild(button("Cancel", "Throw away these changes (Esc)", function () { exit(false); }));
      toolbar.appendChild(button("Done", "Keep these changes", function () { exit(true); }, "btn-primary"));
      doc.body.appendChild(toolbar);
    }

    function noteText() {
      if (!deps.sidePanelOn()) return "The side panel is turned off in Settings, so only the bar can be changed.";
      if (!deps.canUseSecondPanel()) return "Make the window wider to use a second side panel.";
      return "Drag tabs and bar items. Ctrl+Left and Ctrl+Right move the focused one.";
    }

    // ---- enter and exit ----

    function enter() {
      if (active) return;
      endDrag();
      snapshot = PanelLayout.snapshotLayout(deps.getLayout());
      draft = PanelLayout.snapshotLayout(snapshot);
      active = true;
      dragging = null;
      deps.setEditing(true);
      if (!toolbar) buildToolbar();
      note.textContent = noteText();
      toolbar.style.display = "";
      wireRegions();
      markDraggable();
    }

    function exit(keep) {
      if (!active) return;
      if (keep) {
        save();
      } else {
        deps.previewLayout(PanelLayout.snapshotLayout(snapshot));
      }
      active = false;
      dragging = null;
      clearMarkers();
      allRegions().list.forEach(function (region) {
        if (region.kind === "slot") region.items().forEach(function (it) { it.el.removeAttribute("draggable"); });
      });
      if (toolbar) toolbar.style.display = "none";
      deps.setEditing(false);
    }

    // Esc cancels. Returns true when the key was used.
    function handleKey(e) {
      if (!active) return false;
      if (e.key === "Escape") {
        if (e.preventDefault) e.preventDefault();
        exit(false);
        return true;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const used = moveByKey(e.key === "ArrowLeft" ? -1 : 1);
        if (used && e.preventDefault) e.preventDefault();
        return used;
      }
      return false;
    }

    doc.addEventListener("keydown", handleKey);

    return {
      enter: enter,
      exit: exit,
      wireRegions: wireRegions,
      isActive: function () { return active; },
      // The layout being edited (null when not editing).
      draft: function () { return active ? PanelLayout.snapshotLayout(draft) : null; },
      handleKey: handleKey,
    };
  }

  const api = { create: create, DRAG_TYPE: DRAG_TYPE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.LayoutEditor = api;
})(typeof window !== "undefined" ? window : globalThis);
