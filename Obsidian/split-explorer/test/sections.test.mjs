import assert from "node:assert/strict";
import test from "node:test";
import { sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";
import { loadModules } from "./modules.mjs";
import { identityWith, PANES, PLUGIN_ID, team } from "./vault-device.mjs";

const {
  SECTIONS_KEY, SECTIONS_ACCOUNT_KEY, receiverOf, visibleSizes, receiverGrows, moveBoundary,
  dimensionsFromVisible, unfoldDimensions, restoreDimensions, sameDimensions, sharesOf, mergeShares, readRecord,
} = loadModules().core("sections");

const close = (actual, expected, tolerance = 0.01) => assert.ok(actual.every((value, at) => Math.abs(value - expected[at]) <= tolerance), `${JSON.stringify(actual)} ≉ ${JSON.stringify(expected)}`);

function flex({ grows, folded, heads, total }) {
  const overrides = receiverGrows({ grows, folded, heads, total });
  const effective = grows.map((grow, at) => (folded[at] ? 0 : overrides[at] ?? grow));
  const free = total - heads.reduce((sum, head, at) => sum + (folded[at] ? head : 0), 0);
  const all = effective.reduce((sum, grow) => sum + grow, 0);
  return grows.map((_, at) => (folded[at] ? heads[at] : (free * effective[at]) / all));
}

test("a folded pane gives its space to the nearest open pane below it, else to the nearest open pane above it, else to none", () => {
  assert.equal(receiverOf(2, [false, false, true]), 1);
  assert.equal(receiverOf(1, [false, true, false]), 2);
  assert.equal(receiverOf(0, [true, false, false]), 1);
  assert.equal(receiverOf(0, [true, true, false]), 2);
  assert.equal(receiverOf(2, [false, true, true]), 0);
  assert.equal(receiverOf(1, [true, true, true]), -1);
});

test("folding a pane moves only the boundary between it and the pane that takes its space; the stored sizes stay", () => {
  const grows = [30, 25, 45], heads = [76, 36, 36], total = 800;
  const open = visibleSizes({ grows, folded: [false, false, false], heads, total });
  close(open, [240, 200, 360]);
  const agent = visibleSizes({ grows, folded: [false, false, true], heads, total });
  close(agent, [240, 524, 36]);
  const middle = visibleSizes({ grows, folded: [false, true, false], heads, total });
  close(middle, [240, 36, 524]);
  const upper = visibleSizes({ grows, folded: [true, false, false], heads, total });
  close(upper, [76, 364, 360]);
});

test("the receiver's flex grow draws exactly those sizes, at any height of the sidebar", () => {
  for (const total of [520, 800, 1400]) {
    for (const folded of [[false, false, true], [false, true, false], [true, false, false], [true, false, true], [true, true, false]]) {
      const grows = [30, 25, 45], heads = [76, 36, 36];
      close(flex({ grows, folded, heads, total }), visibleSizes({ grows, folded, heads, total }), 0.001);
    }
  }
});

test("a boundary drag moves the nearest open pane on each side, shrinks panes no further than the minimum and never moves a folded pane", () => {
  close(moveBoundary({ sizes: [300, 300, 200], folded: [false, false, false], index: 0, delta: 50, min: 200 }), [350, 250, 200]);
  close(moveBoundary({ sizes: [300, 300, 300], folded: [false, false, false], index: 0, delta: 250, min: 200 }), [500, 200, 200]);
  close(moveBoundary({ sizes: [250, 514, 36], folded: [false, false, true], index: 0, delta: 400, min: 200 }), [564, 200, 36]);
  close(moveBoundary({ sizes: [300, 300, 200], folded: [false, false, false], index: 1, delta: -500, min: 200 }), [200, 200, 400]);
  close(moveBoundary({ sizes: [150, 300, 350], folded: [false, false, false], index: 1, delta: -100, min: 200 }), [150, 200, 450]);
});

test("a drag while a pane is folded keeps the folded pane's own size; only a receiver squeezed below its header takes from it", () => {
  const grows = [30, 25, 45], heads = [76, 36, 36], total = 800;
  const visible = moveBoundary({ sizes: visibleSizes({ grows, folded: [false, false, true], heads, total }), folded: [false, false, true], index: 0, delta: 40, min: 200 });
  const dims = dimensionsFromVisible({ visible, folded: [false, false, true], heads, grows, total });
  close(dims.map((dim) => (dim * total) / 100), [280, 160, 360]);
  const squeezed = dimensionsFromVisible({ visible: [564, 200, 36], folded: [false, false, true], heads, grows, total });
  close(squeezed.map((dim) => (dim * total) / 100), [564, 36, 200]);
});

test("unfolding restores the pane's own size, and gives a fair share only to a pane whose size was lost", () => {
  assert.equal(unfoldDimensions({ grows: [30, 25, 45], folded: [false, false, false], index: 2, total: 800, head: 36 }), null);
  assert.equal(unfoldDimensions({ grows: [40, 45, 15], folded: [false, false, false], index: 2, total: 800, head: 36 }), null);
  const lost = unfoldDimensions({ grows: [52.9, 42.35, 4.75], folded: [false, false, false], index: 2, total: 758, head: 36 });
  const sizes = lost.map((dim) => (dim * 758) / 100);
  assert.ok(sizes[2] >= 200 && sizes[1] >= 200 && sizes[0] >= 200, JSON.stringify(sizes));
  assert.equal(unfoldDimensions({ grows: [40, 45, 15], folded: [false, false, true], index: 2, total: 800, head: 36 }), null);
});

test("stored sizes go back to the panes they belong to, inside the space other tab groups keep", () => {
  close(restoreDimensions({ keys: ["upper", "middle", "agent"], grows: [70, 15, 15], stored: { upper: 30, middle: 25, agent: 45 } }), [30, 25, 45]);
  close(restoreDimensions({ keys: ["upper", null, "middle", "agent"], grows: [35, 20, 20, 25], stored: { upper: 30, middle: 25, agent: 45 } }), [24, 20, 20, 36]);
  close(restoreDimensions({ keys: ["upper", "agent"], grows: [1, 1], stored: { upper: 30, middle: 25, agent: 45 } }), [40, 60]);
  assert.equal(restoreDimensions({ keys: ["upper", null], grows: [1, 1], stored: { upper: 30, agent: 70 } }), null);
});

test("a member's sizes keep the share of a pane that is gone for now", () => {
  assert.deepEqual(mergeShares({ upper: 30, middle: 25, agent: 45 }, { upper: 50, agent: 50 }), { upper: 37.5, middle: 25, agent: 37.5 });
  assert.deepEqual(mergeShares(null, { upper: 40, agent: 60 }), { upper: 40, agent: 60 });
  assert.deepEqual(sharesOf(["upper", null, "agent"], [20, 50, 30]), { upper: 40, agent: 60 });
  assert.ok(sameDimensions([1, 1, 1], [33.33, 33.33, 33.34]));
  assert.ok(!sameDimensions([30, 25, 45], [30, 30, 40]));
});

test("a stored record is read only in its own version and shape; anything else is ignored", () => {
  assert.equal(readRecord(null), null);
  assert.equal(readRecord("not json"), null);
  assert.equal(readRecord({ v: 2, sizes: { upper: 50, agent: 50 } }), null);
  const record = readRecord(JSON.stringify({ v: 1, sizes: { upper: 50, agent: 50, evil: 1, middle: -3 }, folded: ["agent", "nope"] }));
  assert.deepEqual(record.sizes, { upper: 50, agent: 50 });
  assert.deepEqual([...record.folded], ["agent"]);
  assert.equal(readRecord({ v: 1, sizes: { upper: 50 }, folded: [] }).sizes, null);
});

const layoutWith = sizes => sidebarWith(...Object.values(PANES).map((type, at) => [type, sizes[at]]));
const FOLDED = "split-explorer-pane-folded";
const HEIGHT = "--split-explorer-folded-height";

async function sidebar(t, { login = null, sizes = [30, 25, 45], ...options } = {}) {
  const calls = { dimensions: 0, saves: 0 };
  const { d, identity } = await team(t, {
    identity: identityWith({ actor: login }), layout: layoutWith(sizes), settings: { switcher: "Work\n\nOther" },
    onProgram({ app: { workspace } }) {
      const { prototype } = workspace.classes.WorkspaceSplit;
      const save = workspace.requestSaveLayout.bind(workspace);
      prototype.setDimension = function (value) { calls.dimensions += 1; return Object.getPrototypeOf(prototype).setDimension.call(this, value); };
      workspace.requestSaveLayout = () => { calls.saves += 1; save(); };
    },
    ...options,
  });
  const groups = () => d.app.workspace.leftSplit.children;
  const written = () => { const { dimensions, saves } = calls; Object.assign(calls, { dimensions: 0, saves: 0 }); return [dimensions, saves]; };
  const stored = account => d.app.loadLocalStorage(SECTIONS_KEY + (account ? ":" + account : ""));
  return { d, identity, groups, written, stored, sizes: () => groups().map(group => Math.round(group.dimension)) };
}

test("a new device starts with the Agent pane folded", async t => {
  const { d } = await sidebar(t);
  assert.deepEqual(d.plugin.sections.foldedKeys(), ["agent"]);
  assert.ok(d.view("agent").leaf.parent.containerEl.hasClass(FOLDED));
});

test("the sizes a member gave the panes come back after the sidebar is rebuilt with other sizes, and only then", async t => {
  const { d, groups, written, stored, sizes } = await sidebar(t, { login: "Bob" });
  assert.deepEqual(sizes(), [30, 25, 45]);
  assert.equal(written()[1], 0, "the first sizes seen are taken as the member's, without a write");
  assert.deepEqual(stored().sizes, { upper: 30, middle: 25, agent: 45 }, "remembered for the device while the login is still being read");
  d.plugin.applySections();
  assert.deepEqual(written(), [0, 0], "nothing changed, nothing is written");
  groups()[0].setDimension(40);
  groups()[1].setDimension(15);
  written();
  d.plugin.applySections();
  assert.deepEqual(written(), [0, 0], "a change of the same tab groups is the member's own and is kept");
  assert.deepEqual(stored("bob").sizes, { upper: 40, middle: 15, agent: 45 });
  assert.equal(d.app.loadLocalStorage(SECTIONS_ACCOUNT_KEY), "bob");
  await d.on(d.app.workspace.changeLayout(layoutWith([70, 15, 15])));
  assert.deepEqual(sizes(), [40, 15, 45], "a rebuilt sidebar gets the member's sizes back");
  assert.equal(written()[1], 1);
});

test("each account on a device has its own sizes and folds, and a device remembers its last account until the login is known", async t => {
  const { d, identity, stored } = await sidebar(t, { login: "alice" });
  const folded = () => d.plugin.sections.foldedKeys();
  d.plugin.setSectionFolded("agent", false);
  d.plugin.setSectionFolded("middle", true);
  identity.state.actor = null;
  await d.restart();
  assert.deepEqual(folded(), ["middle"], "before the login is known the last account's choices apply");
  identity.state.actor = "carol";
  d.app.workspace.trigger("orbit-identity:changed");
  await d.settle();
  assert.deepEqual(folded(), ["agent"], "another account starts from the device's first record, not from the last account's");
  d.plugin.setSectionFolded("upper", true);
  assert.deepEqual([stored("alice").folded, stored("carol").folded], [["middle"], ["agent", "upper"]]);
});

test("folding writes no pane size, and a folded pane draws at its header with the receiver's grow set", async t => {
  const { d, groups, written } = await sidebar(t);
  const el = groups()[2].containerEl;
  const row = el.querySelector(".split-explorer-row");
  const box = (top, height) => ({ left: 0, top, width: 200, height });
  groups().forEach((group, at) => d.dom.place(group.containerEl, box(at * 300, 300)));
  d.dom.place(row, box(600, 34));
  d.plugin.setSectionFolded("agent", false);
  assert.ok(!el.hasClass(FOLDED));
  written();
  d.plugin.setSectionFolded("agent", true);
  assert.deepEqual(written(), [0, 0]);
  assert.ok(el.hasClass(FOLDED));
  assert.equal(el.style.getPropertyValue(HEIGHT), "36px");
  assert.ok(groups()[1].containerEl.hasClass("split-explorer-pane-receiver"));
  await d.host.unload(PLUGIN_ID);
  assert.ok(!el.hasClass(FOLDED), "unloading removes the fold");
  assert.equal(el.style.getPropertyValue(HEIGHT), "");
});

for (const [version, place] of [["1.15.1", "with the list in one box"], ["1.16.2", "beside the box of the list"]]) {
  test(`a pane has one toolbar, the plugin's own, and folds to its height when Obsidian ${version} puts its toolbar ${place}`, async t => {
    const { d, groups } = await sidebar(t, { version, styled: true });
    d.dom.document.head.createEl("style", { text: ".nav-header { padding: 8px; } .nav-buttons-container { height: 24px; } .search-input-container { height: 30px; }" });
    const parts = groups().map(({ containerEl }) => ({
      group: containerEl, row: containerEl.querySelector(".split-explorer-row"), list: containerEl.querySelector(".nav-files-container"),
      header: containerEl.querySelector(".nav-header"), buttons: containerEl.querySelector(".nav-buttons-container"),
    }));
    const top = el => el.getBoundingClientRect().top;
    const height = el => el.getBoundingClientRect().height;
    assert.equal(parts[0].header.parentElement === parts[0].list.parentElement, version === "1.15.1");
    d.plugin.setSectionFolded("agent", false);
    for (const { group, row, header, buttons } of parts) {
      assert.ok(!d.dom.isShown(buttons), "Obsidian's buttons are hidden");
      assert.equal(height(header), 0);
      assert.equal(top(row), top(group), "nothing stands above the pane's own row");
    }

    const { group, row, header, list } = parts[1];
    const search = header.createDiv("search-input-container");
    assert.ok(top(row) < top(search) && top(search) < top(list), "the search field opens between the row and the list");
    const head = Math.ceil(height(row)) + 2 + "px";
    for (const round of ["the first fold", "a fold measured again", "a second fold"]) {
      if (round === "a fold measured again") d.plugin.applySections();
      else d.plugin.setSectionFolded("middle", true);
      assert.equal(group.style.getPropertyValue(HEIGHT), head, round);
      assert.ok(!d.dom.isShown(search) && !d.dom.isShown(list), round);
      if (round !== "the first fold") d.plugin.setSectionFolded("middle", false);
    }

    await d.host.unload(PLUGIN_ID);
    assert.ok(d.dom.isShown(parts[0].buttons), "an unload gives Obsidian's toolbar back");
  });
}

test("each change between panes and lists on Obsidian 1.16.2 shows one toolbar: the plugin's row in a pane, Obsidian's buttons in the lists", async t => {
  const { d } = await sidebar(t, { version: "1.16.2", styled: true });
  const toolbars = () => {
    const { containerEl } = d.view("upper");
    return { rows: containerEl.querySelectorAll(".split-explorer-row").length, buttons: d.dom.isShown(containerEl.querySelector(".nav-buttons-container")) };
  };
  assert.deepEqual(toolbars(), { rows: 1, buttons: false });
  for (const round of [1, 2]) {
    await d.on(d.plugin.updateSettings({ layout: "lists" }));
    await d.settle();
    assert.deepEqual(toolbars(), { rows: 0, buttons: true }, `lists, round ${round}`);
    await d.on(d.plugin.updateSettings({ layout: "panes" }));
    await d.settle();
    assert.deepEqual(toolbars(), { rows: 1, buttons: false }, `panes, round ${round}`);
  }
});

test("the dividers and the pane marks leave the tab order while a dialog, a menu or a popover covers them, and come back when it closes", async t => {
  const { d, groups } = await sidebar(t);
  const { Menu, Modal } = d.host.obsidian;
  const { document } = d.dom;
  d.plugin.setSectionFolded("agent", false);
  const parts = [...groups().slice(0, 2).map(group => group.resizeHandleEl), ...document.querySelectorAll(".split-explorer-pane-mark")];
  assert.equal(parts.length, 5);
  const inert = async expected => {
    await d.clock.settle();
    const shown = parts.filter(part => part.isConnected);
    return shown.length > 0 && shown.every(part => part.inert === expected);
  };
  assert.ok(await inert(false));
  const plain = name => () => { const el = document.body.createDiv(name); return () => el.remove(); };
  for (const [name, open] of Object.entries({
    dialog: () => { const dialog = new Modal(d.app); dialog.open(); return () => dialog.close(); },
    menu: () => { const menu = new Menu(); menu.showAtPosition({ x: 0, y: 0 }); return () => menu.hide(); },
    suggestions: plain("suggestion-container"),
    popover: plain("orbit-ui-overlay"),
  })) {
    const close = open();
    assert.ok(await inert(true), name + " covers them");
    close();
    assert.ok(await inert(false), name + " closed");
  }
  plain("workspace")();
  assert.ok(await inert(false), "the workspace itself covers nothing");
  assert.equal(d.dom.observers().filter(({ kind, targets }) => kind === "MutationObserver" && targets[0] === document.body).length, 1, "one observer");
  new Modal(d.app).open();
  assert.ok(await inert(true));
  await d.host.unload(PLUGIN_ID);
  assert.ok(await inert(false), "an unload leaves nothing out of reach");
});

test("disposing SectionLayout mid-drag removes is-grabbing and is-active classes and aborts pointer listeners", async t => {
  const { d, groups } = await sidebar(t);
  const { document, window } = d.dom;
  const moving = () => d.dom.listeners().filter(({ type }) => ["pointermove", "pointerup", "pointercancel"].includes(type)).length;
  d.plugin.setSectionFolded("agent", false);
  groups().forEach((group, at) => d.dom.place(group.containerEl, { left: 0, top: at * 300, width: 200, height: 300 }));
  const handle = groups()[0].resizeHandleEl;
  const before = moving();
  const event = new window.PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientY: 300, pointerId: 1 });
  handle.dispatchEvent(event);
  assert.ok(event.defaultPrevented);
  assert.ok(handle.hasClass("is-active"));
  assert.ok(document.body.hasClass("is-grabbing"));
  assert.equal(moving(), before + 3);
  await d.host.unload(PLUGIN_ID);
  assert.ok(!handle.hasClass("is-active"));
  assert.ok(!document.body.hasClass("is-grabbing"));
  assert.equal(moving(), before);
});
