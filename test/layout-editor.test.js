const { makePage, el, Event } = require("./page-dom");
const LayoutEditor = require("../src/shared/layout-editor");
const PanelLayout = require("../src/shared/panel-layout");

// A page with two side panel panes and the bar strip, and an editor wired to spies.
function setup(layout, options) {
  const opts = options || {};
  const tabs = ["a", "b", "c"].map((id) => el("button", { attrs: { id: "tab-" + id } }));
  const slots = ["metrics", "time"].map((id) => el("div", { attrs: { id: "slot-" + id } }));
  const mainTop = el("div", { attrs: { id: "pane-main-top" }, children: [tabs[0], tabs[1]] });
  const mainBottom = el("div", { attrs: { id: "pane-main-bottom" }, children: [tabs[2]] });
  const secondTop = el("div", { attrs: { id: "pane-second-top" } });
  const strip = el("div", { attrs: { id: "strip" }, children: slots });
  const page = makePage({ body: [mainTop, mainBottom, secondTop, strip] });

  const state = { layout: PanelLayout.snapshotLayout(layout || {}), previews: [], saves: [], editing: [] };
  const items = (list) => () => list.map((e) => ({ id: e.id.replace(/^(tab|slot)-/, ""), el: e }));
  const deps = {
    doc: page.document,
    getLayout: () => state.layout,
    previewLayout: (l) => { state.previews.push(l); state.layout = l; },
    saveLayout: (changes) => state.saves.push(changes),
    getRegions: () => ({
      panes: [
        { id: "main-top", el: mainTop, items: items(mainTop.children) },
        { id: "main-bottom", el: mainBottom, items: items(mainBottom.children) },
        ...(opts.noSecond ? [] : [{ id: "second-top", el: secondTop, items: items(secondTop.children) }]),
      ],
      strip: { el: strip, items: items(strip.children) },
      allTabIds: () => PanelLayout.applySavedOrder(["a", "b", "c"], state.layout.sidePanelTabOrder),
      allSlotIds: () => PanelLayout.applySavedOrder(["metrics", "time"], state.layout.barStripOrder),
    }),
    setEditing: (on) => state.editing.push(on),
    canUseSecondPanel: () => !opts.noSecond,
    sidePanelOn: () => true,
    setTabDragging: opts.setTabDragging,
  };
  const editor = LayoutEditor.create(deps);
  return { editor, page, state, tabs, slots, mainTop, mainBottom, secondTop, strip };
}

function drag(source, target, kind, clientX) {
  let prevented = false;
  source.dispatchEvent(new Event("dragstart", { bubbles: true }));
  const over = new Event("dragover", { bubbles: true, clientX, preventDefault: () => { prevented = true; } });
  target.dispatchEvent(over);
  const dropEvent = new Event("drop", { bubbles: true, clientX, preventDefault: () => {} });
  target.dispatchEvent(dropEvent);
  return prevented;
}

describe("layout editor", () => {
  test("enter turns editing on, makes tabs and slots draggable and shows the toolbar", () => {
    const t = setup();
    t.editor.enter();
    expect(t.editor.isActive()).toBe(true);
    expect(t.state.editing).toEqual([true]);
    expect(t.tabs[0].getAttribute("draggable")).toBe("true");
    expect(t.slots[1].getAttribute("draggable")).toBe("true");
    const toolbar = t.page.document.getElementById("layout-edit-toolbar");
    expect(toolbar.style.display).toBe("");
    expect(toolbar.querySelectorAll("button").map((b) => b.textContent)).toEqual(["Swap Sides", "Reset Layout", "Cancel", "Done"]);
  });

  test("Cancel draws the starting layout again and saves nothing", () => {
    const t = setup({ sidePanelTabOrder: ["a", "b", "c"] });
    t.editor.enter();
    drag(t.tabs[0], t.secondTop, "tab", 500);
    expect(t.state.previews.length).toBe(1);
    t.page.document.getElementById("layout-edit-toolbar").querySelectorAll("button")[2].dispatchEvent(new Event("click"));
    expect(t.editor.isActive()).toBe(false);
    expect(t.state.saves).toEqual([]);
    expect(t.state.previews[1].sidePanelPanes).toEqual({});
    expect(t.state.editing).toEqual([true, false]);
    expect(t.slots[0].getAttribute("draggable")).toBeNull();
  });

  test("Escape cancels", () => {
    const t = setup();
    t.editor.enter();
    t.page.body.dispatchEvent(new Event("keydown", { bubbles: true, key: "Escape", preventDefault: () => {} }));
    expect(t.editor.isActive()).toBe(false);
    expect(t.state.saves).toEqual([]);
  });

  test("dropping a tab on another pane moves it there and saves only the changed keys on Done", () => {
    const t = setup();
    t.editor.enter();
    drag(t.tabs[1], t.secondTop, "tab", 500);
    expect(t.state.previews[0].sidePanelPanes).toEqual({ b: "second-top" });
    expect(t.state.previews[0].sidePanelActive).toEqual({ "second-top": "b" });
    t.page.document.getElementById("layout-edit-toolbar").querySelectorAll("button")[3].dispatchEvent(new Event("click"));
    expect(t.state.saves).toHaveLength(1);
    expect(Object.keys(t.state.saves[0]).sort()).toEqual(["sidePanelActive", "sidePanelPanes", "sidePanelTabOrder"]);
    expect(t.state.saves[0].sidePanelPanes).toEqual({ b: "second-top" });
  });

  test("Done with no changes saves nothing", () => {
    const t = setup();
    t.editor.enter();
    t.page.document.getElementById("layout-edit-toolbar").querySelectorAll("button")[3].dispatchEvent(new Event("click"));
    expect(t.state.saves).toEqual([]);
    expect(t.editor.isActive()).toBe(false);
  });

  test("dropping a tab before the first tab of its pane reorders the tabs", () => {
    const t = setup();
    t.editor.enter();
    // page-dom items sit at x=25 (middle), so x=0 lands first
    drag(t.tabs[1], t.mainTop, "tab", 0);
    expect(t.state.previews[0].sidePanelTabOrder).toEqual(["b", "a", "c"]);
    expect(t.state.previews[0].sidePanelPanes).toEqual({});
  });

  test("slots reorder within the strip", () => {
    const t = setup();
    t.editor.enter();
    drag(t.slots[1], t.strip, "slot", 0);
    expect(t.state.previews[0].barStripOrder).toEqual(["time", "metrics"]);
  });

  test("a slot can't be dropped on a tab pane and a tab can't be dropped on the strip", () => {
    const t = setup();
    t.editor.enter();
    expect(drag(t.slots[0], t.mainTop, "slot", 0)).toBe(false);
    expect(drag(t.tabs[0], t.strip, "tab", 0)).toBe(false);
    expect(t.state.previews).toEqual([]);
  });

  test("Ctrl+Right moves the focused tab one place", () => {
    const t = setup();
    t.editor.enter();
    t.tabs[0].focus();
    t.tabs[0].dispatchEvent(new Event("keydown", { bubbles: true, key: "ArrowRight", ctrlKey: true, preventDefault: () => {} }));
    expect(t.state.previews[0].sidePanelTabOrder).toEqual(["b", "a", "c"]);
    // at the end of its pane nothing more happens
    const count = t.state.previews.length;
    t.tabs[1].focus();
    t.tabs[1].dispatchEvent(new Event("keydown", { bubbles: true, key: "ArrowRight", ctrlKey: true, preventDefault: () => {} }));
    expect(t.state.previews.length).toBe(count);
  });

  test("Swap Sides and Reset Layout change the draft", () => {
    const t = setup({ sidePanelSide: "left", sidePanelPanes: { a: "second-top" } });
    t.editor.enter();
    const buttons = t.page.document.getElementById("layout-edit-toolbar").querySelectorAll("button");
    buttons[0].dispatchEvent(new Event("click"));
    expect(t.state.previews[0].sidePanelSide).toBe("right");
    buttons[1].dispatchEvent(new Event("click"));
    expect(t.state.previews[1]).toEqual(PanelLayout.layoutDefaults());
    expect(t.editor.draft()).toEqual(PanelLayout.layoutDefaults());
  });

  test("shows a note when the window has no room for a second panel", () => {
    const t = setup({}, { noSecond: true });
    t.editor.enter();
    expect(t.page.document.getElementById("layout-edit-toolbar").querySelector(".layout-edit-note").textContent).toMatch(/wider/);
  });

  test("keys and drops do nothing when not editing", () => {
    const t = setup();
    t.page.body.dispatchEvent(new Event("keydown", { bubbles: true, key: "Escape" }));
    expect(drag(t.tabs[0], t.secondTop, "tab", 500)).toBe(false);
    expect(t.state.previews).toEqual([]);
    expect(t.editor.draft()).toBeNull();
  });

  test("a tab dragged outside Edit Mode moves and is saved at once", () => {
    const t = setup();
    t.editor.wireRegions();
    expect(drag(t.tabs[1], t.secondTop, "tab", 500)).toBe(true);
    expect(t.state.saves).toHaveLength(1);
    expect(t.state.saves[0].sidePanelPanes).toEqual({ b: "second-top" });
    expect(t.editor.isActive()).toBe(false);
    expect(t.editor.draft()).toBeNull();
  });

  test("the drop places show only while a tab is dragged outside Edit Mode", () => {
    const shown = [];
    const t = setup({}, { setTabDragging: (on) => shown.push(on) });
    t.editor.wireRegions();
    t.tabs[0].dispatchEvent(new Event("dragstart", { bubbles: true }));
    t.tabs[0].dispatchEvent(new Event("dragend", { bubbles: true }));
    expect(shown).toEqual([true, false]);
    expect(t.state.saves).toEqual([]);
  });

  test("a slot can't be dragged outside Edit Mode", () => {
    const t = setup();
    t.editor.wireRegions();
    expect(drag(t.slots[1], t.strip, "slot", 0)).toBe(false);
    expect(t.state.saves).toEqual([]);
  });

  test("tabs stay draggable after leaving Edit Mode, slots don't", () => {
    const t = setup();
    t.editor.enter();
    t.editor.exit(false);
    expect(t.tabs[0].getAttribute("draggable")).toBe("true");
    expect(t.slots[0].getAttribute("draggable")).toBeNull();
  });
});
