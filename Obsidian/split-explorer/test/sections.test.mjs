import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { sections } = loadPlugin(["sections"]);
const {
  followLayers, SectionLayout, SECTIONS_KEY, SECTIONS_ACCOUNT_KEY, receiverOf, visibleSizes, receiverGrows, moveBoundary,
  dimensionsFromVisible, unfoldDimensions, restoreDimensions, sameDimensions, sharesOf, mergeShares, readRecord,
} = sections;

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

test("a new device starts with the Agent pane folded", () => {
  const { plugin } = fixture();
  const layout = new SectionLayout(plugin);
  layout.load();
  assert.deepEqual(layout.foldedKeys(), ["agent"]);
});

function fixture({ storage = new Map(), login = null, dims = [30, 25, 45] } = {}) {
  const calls = { setDimension: [], saveLayout: 0 };
  const el = () => {
    const classes = new Set();
    const style = new Map();
    return { dataset: {}, toggleClass: (name, on) => (on ? classes.add(name) : classes.delete(name)), removeClass: (...names) => names.forEach((name) => classes.delete(name)), hasClass: (name) => classes.has(name),
      style: { setProperty: (key, value) => style.set(key, value), removeProperty: (key) => style.delete(key), getPropertyValue: (key) => style.get(key) ?? "" } };
  };
  const split = { children: [] };
  const types = ["file-explorer", "split-explorer-middle", "split-explorer-agent"];
  const leaves = {};
  const build = (values) => {
    split.children = values.map((dimension, at) => {
      const group = { dimension, parent: split, containerEl: el(), children: [], setDimension(value) { calls.setDimension.push([at, Math.round(value * 100) / 100]); this.dimension = value; } };
      const leaf = { parent: group, view: {} };
      group.children.push(leaf);
      leaves[types[at]] = [leaf];
      return group;
    });
  };
  build(dims);
  const plugin = {
    login, unloading: false, splitActive: true, rows: new Map(), isPanes: () => true, isUnified: () => false,
    app: {
      loadLocalStorage: (key) => (storage.has(key) ? storage.get(key) : null),
      saveLocalStorage: (key, value) => (value === null ? storage.delete(key) : storage.set(key, JSON.parse(JSON.stringify(value)))),
      workspace: { getLeavesOfType: (type) => leaves[type] ?? [], requestSaveLayout: () => { calls.saveLayout += 1; } },
    },
  };
  return { plugin, split, calls, storage, rebuild: build };
}

test("the sizes a member gave the panes come back after the sidebar is rebuilt with other sizes, and only then", () => {
  const { plugin, split, calls, storage, rebuild } = fixture({ login: "Bob" });
  const layout = new SectionLayout(plugin);
  layout.load();
  layout.apply();
  assert.deepEqual(calls.setDimension, [], "the first sizes seen are taken as the member's, without a write");
  assert.deepEqual(storage.get(`${SECTIONS_KEY}:bob`).sizes, { upper: 30, middle: 25, agent: 45 });
  assert.equal(storage.get(SECTIONS_ACCOUNT_KEY), "bob");
  layout.apply();
  assert.deepEqual(calls.setDimension, [], "nothing changed, nothing is written");
  split.children[0].dimension = 40;
  split.children[1].dimension = 15;
  layout.apply();
  assert.deepEqual(calls.setDimension, [], "a change of the same tab groups is the member's own and is kept");
  assert.deepEqual(storage.get(`${SECTIONS_KEY}:bob`).sizes, { upper: 40, middle: 15, agent: 45 });
  rebuild([70, 15, 15]);
  layout.apply();
  assert.deepEqual(split.children.map((group) => Math.round(group.dimension)), [40, 15, 45], "a rebuilt sidebar gets the member's sizes back");
  assert.equal(calls.saveLayout, 1);
});

test("each account on a device has its own sizes and folds, and a device remembers its last account until the login is known", () => {
  const storage = new Map();
  const first = fixture({ storage, login: "alice" });
  const alice = new SectionLayout(first.plugin);
  alice.load();
  alice.apply();
  alice.setFolded("agent", false);
  alice.setFolded("middle", true);
  const second = fixture({ storage, login: null, dims: [20, 20, 60] });
  const early = new SectionLayout(second.plugin);
  early.load();
  assert.deepEqual(early.foldedKeys(), ["middle"], "before the login is known the last account's choices apply");
  second.plugin.login = "carol";
  early.apply();
  assert.deepEqual(early.foldedKeys(), ["agent"], "another account starts from its own record, here the old build's default");
  assert.ok(storage.has(`${SECTIONS_KEY}:alice`) && storage.has(`${SECTIONS_KEY}:carol`));
});

test("folding writes no pane size, and a folded pane draws at its header with the receiver's grow set", () => {
  const { plugin, split, calls } = fixture();
  const layout = new SectionLayout(plugin);
  layout.load();
  layout.setFolded("agent", false);
  layout.setFolded("agent", true);
  assert.deepEqual(calls.setDimension, []);
  assert.ok(split.children[2].containerEl.hasClass("split-explorer-pane-folded"));
  assert.equal(split.children[2].containerEl.style.getPropertyValue("--split-explorer-folded-height"), "36px");
  layout.dispose();
  assert.ok(!split.children[2].containerEl.hasClass("split-explorer-pane-folded"), "unloading removes the fold");
  assert.equal(split.children[2].containerEl.style.getPropertyValue("--split-explorer-folded-height"), "");
});

test("the dividers and the pane marks leave the tab order while a dialog, a menu or a popover covers them, and come back when it closes", () => {
  const names = ["modal-container", "menu", "suggestion-container", "orbit-ui-overlay"];
  const body = { children: [], querySelector(selector) { return this.children.find((child) => selector.includes(":scope > ." + child.cls)) ?? null; } };
  const separator = { inert: false }, mark = { inert: false };
  const doc = { body, querySelectorAll: () => [separator, mark] };
  assert.equal(followLayers(doc), false);
  for (const name of names) {
    body.children = [{ cls: name }];
    followLayers(doc);
    assert.deepEqual([separator.inert, mark.inert], [true, true], name + " covers them");
    body.children = [];
    followLayers(doc);
    assert.deepEqual([separator.inert, mark.inert], [false, false], name + " closed");
  }
  body.children = [{ cls: "workspace" }];
  assert.equal(followLayers(doc), false, "the workspace itself covers nothing");
  const observers = [];
  globalThis.MutationObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe(target, options) { this.target = target; this.options = options; } disconnect() { this.off = true; } };
  globalThis.document = doc;
  try {
    const { plugin } = fixture({ login: "bob" });
    const layout = new SectionLayout(plugin);
    layout.watchLayers();
    layout.watchLayers();
    assert.equal(observers.length, 1, "one observer");
    assert.equal(observers[0].target, body);
    assert.deepEqual(observers[0].options, { childList: true });
    body.children = [{ cls: "modal-container" }];
    observers[0].fn();
    assert.deepEqual([separator.inert, mark.inert], [true, true]);
    layout.dispose();
    assert.equal(observers[0].off, true);
    assert.deepEqual([separator.inert, mark.inert], [false, false], "an unload leaves nothing out of reach");
  } finally {
    delete globalThis.MutationObserver;
    delete globalThis.document;
  }
});

test("disposing SectionLayout mid-drag removes is-grabbing and is-active classes and aborts pointer listeners", () => {
  const { plugin, split } = fixture({ dims: [50, 50, 0] });
  const makeClassEl = () => {
    const classes = new Set();
    return {
      addClass: (...names) => names.forEach((n) => classes.add(n)),
      removeClass: (...names) => names.forEach((n) => classes.delete(n)),
      hasClass: (n) => classes.has(n),
    };
  };
  const body = makeClassEl();
  const winListeners = new Map();
  const win = {
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
      opts?.signal?.addEventListener("abort", () => winListeners.get(type)?.delete(fn), { once: true });
    },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    cancelAnimationFrame: () => {},
  };
  const doc = { body, defaultView: win };
  const handle = { ...makeClassEl(), ownerDocument: doc, setPointerCapture: () => {} };
  split.children[0].resizeHandleEl = handle;
  for (let i = 0; i < split.children.length; i++) {
    split.children[i].containerEl.getBoundingClientRect = () => ({ top: i * 300, height: 300 });
  }
  const layout = new SectionLayout(plugin);
  layout.folded.clear();
  let prevented = 0;
  layout.onPointerDown({
    button: 0,
    clientY: 300,
    pointerId: 1,
    target: handle,
    preventDefault: () => { prevented += 1; },
    stopPropagation: () => {},
    stopImmediatePropagation: () => {},
  });
  assert.equal(prevented, 1);
  assert.ok(layout.drag);
  assert.equal(handle.hasClass("is-active"), true);
  assert.equal(body.hasClass("is-grabbing"), true);
  assert.equal(winListeners.get("pointermove")?.size, 1);
  assert.equal(winListeners.get("pointerup")?.size, 1);

  layout.dispose();
  assert.equal(layout.drag, null);
  assert.equal(handle.hasClass("is-active"), false);
  assert.equal(body.hasClass("is-grabbing"), false);
  assert.equal(winListeners.get("pointermove")?.size, 0);
  assert.equal(winListeners.get("pointerup")?.size, 0);
  assert.equal(winListeners.get("pointercancel")?.size, 0);
});
