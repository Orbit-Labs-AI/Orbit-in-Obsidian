import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) await tick();
}

function recordingPele(log) {
  return {
    mount(el, text) {
      log.push(text);
      if (text.includes("BOOM")) throw new Error("boom");
      const inner = { source: text, result: {}, error: undefined, updates: [], update(next, opts) { inner.updates.push({ next, opts }); inner.source = next; }, refresh() {}, destroy() { inner.destroyed = true; } };
      return inner;
    },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
}

function setUp({ observers = [], extra = {} } = {}) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "pele");
  const dom = createDomHarness();
  const Base = dom.win.IntersectionObserver;
  dom.win.IntersectionObserver = class extends Base {
    constructor(callback, options) { super(callback, options); this.options = options; observers.push(this); }
  };
  const mounted = [];
  globalThis.pele = recordingPele(mounted);
  const loaded = loadDiagrams(["DiagramsPlugin", "DiagramHandle"], { dom, ...extra });
  const restore = () => {
    loaded.restoreGlobals();
    if (before) Object.defineProperty(globalThis, "pele", before);
    else delete globalThis.pele;
  };
  return { dom, mounted, observers, restore, ...loaded };
}

function pane(dom, doc = dom.doc) {
  const leaf = doc.createElement("div");
  leaf.className = "workspace-leaf-content";
  const view = doc.createElement("div");
  view.className = "markdown-preview-view";
  leaf.appendChild(view);
  doc.body.appendChild(leaf);
  return view;
}

function diagramIn(parent) {
  const div = parent.ownerDocument.createElement("div");
  div.className = "mermaid";
  parent.appendChild(div);
  return div;
}

test("only diagrams in a note pane wait; hover previews, canvases, prints, folder maps being drawn again and temporary renders draw at once", async () => {
  const env = setUp();
  try {
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const view = pane(env.dom);
    assert.equal(plugin.deferrable(diagramIn(view)), true);
    for (const cls of ["hover-popover", "canvas-node", "print", "orbit-diagrams-temp"]) {
      const box = env.dom.doc.createElement("div");
      box.className = cls;
      view.appendChild(box);
      assert.equal(plugin.deferrable(diagramIn(box)), false, cls);
    }
    const map = env.dom.doc.createElement("div");
    map.className = "orbit-folder-map-body is-pending";
    view.appendChild(map);
    assert.equal(plugin.deferrable(diagramIn(map)), false);
    const loose = env.dom.doc.createElement("div");
    loose.className = "markdown-preview-view";
    env.dom.doc.body.appendChild(loose);
    assert.equal(plugin.deferrable(diagramIn(loose)), false);
    plugin.onunload();
  } finally {
    env.restore();
  }
});

test("a diagram that fails to start shows its error, and the diagrams that came into view with it still start", async () => {
  const env = setUp();
  try {
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const view = pane(env.dom);
    const a = new env.DiagramHandle(plugin, diagramIn(view), "flowchart LR\n  BOOM --> X", {});
    const b = new env.DiagramHandle(plugin, diagramIn(view), "flowchart LR\n  Y --> Z", {});
    assert.equal(plugin.deferred.size, 2);
    env.observers[0].callback([{ target: a.element, isIntersecting: true }, { target: b.element, isIntersecting: true }]);
    await settle();
    assert.deepEqual(env.mounted, ["flowchart LR\n  BOOM --> X", "flowchart LR\n  Y --> Z"]);
    assert.equal(b.inner?.source, "flowchart LR\n  Y --> Z");
    assert.equal(a.error?.message, "boom");
    assert.equal(a.element.querySelector(".pele-error")?.textContent, "boom");
    assert.equal(plugin.deferred.size, 0);
    a.refresh();
    assert.equal(plugin.deferred.size, 0, "a failed diagram waits for new text instead of failing again on every refresh");
    a.update("flowchart LR\n  fixed --> X");
    assert.equal(plugin.deferred.has(a.element), true);
    plugin.onunload();
  } finally {
    env.restore();
  }
});

test("a heatmap whose values span more than the number range draws finite colours instead of failing", async () => {
  const env = setUp();
  try {
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const div = diagramIn(env.dom.doc.body);
    const handle = new env.DiagramHandle(plugin, div, "heatmap\n  columns [A, B]\n  row R [1e308, -1e308]", {});
    assert.equal(handle.error, undefined);
    const fills = div.querySelectorAll(".orbit-heatmap-cell").map((cell) => cell.getAttribute("fill"));
    assert.equal(fills.length, 2);
    for (const fill of fills) assert.match(fill, /^#[0-9a-f]{6}$/);
    assert.equal(plugin.heatmaps.size, 1);
    plugin.refreshTheme();
    plugin.onunload();
    assert.equal(plugin.heatmaps.size, 0);
  } finally {
    env.restore();
  }
});

test("after unload a recycled heatmap element takes Obsidian's own drawing of its new text", async () => {
  const env = setUp();
  try {
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const div = diagramIn(env.dom.doc.body);
    const given = { zoom: true };
    const handle = new env.DiagramHandle(plugin, div, "heatmap\n  columns [A]\n  row R [1]", given);
    assert.equal(handle.heatmap, true);
    plugin.onunload();
    handle.update("flowchart LR\n  A --> B");
    assert.deepEqual(env.mounted, ["flowchart LR\n  A --> B"]);
    assert.equal(handle.heatmap, false);
    assert.equal(handle.source, "flowchart LR\n  A --> B");
  } finally {
    env.restore();
  }
});

test("diagrams that come into view together mount nearest first, a frame slice at a time", async () => {
  const env = setUp();
  try {
    let clock = 0;
    env.dom.win.performance = { now: () => clock };
    const pele = globalThis.pele;
    const mount = pele.mount;
    pele.mount = (el, text, options) => { clock += 5; return mount(el, text, options); };
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const view = pane(env.dom);
    const tops = { far: 3000, near: 950, inView: 100, above: -700, middle: 1600, close: 1000 };
    const handles = Object.entries(tops).map(([name]) => new env.DiagramHandle(plugin, diagramIn(view), name, {}));
    const entries = handles.map((handle) => {
      const top = tops[handle.source];
      return { target: handle.element, isIntersecting: true, boundingClientRect: { top, bottom: top + 200 } };
    });
    env.observers[0].callback(entries);
    assert.deepEqual(env.mounted, ["inView", "near"], "the first slice ends when its frame budget is spent");
    await settle();
    assert.deepEqual(env.mounted, ["inView", "near", "close", "above", "middle", "far"]);
    assert.equal(plugin.deferred.size, 0);
    plugin.onunload();
  } finally {
    env.restore();
  }
});

test("closed notes are not held: diagrams that left the page stop being watched within a frame, with one pass per frame", async () => {
  const env = setUp();
  try {
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const view = pane(env.dom);
    let reads = 0;
    const elements = [];
    for (let i = 0; i < 40; i++) {
      const div = diagramIn(view);
      const connected = Object.getOwnPropertyDescriptor(div, "isConnected").get;
      Object.defineProperty(div, "isConnected", { get() { reads++; return connected.call(div); } });
      elements.push(div);
    }
    const handles = elements.map((div) => new env.DiagramHandle(plugin, div, "flowchart LR\n  A --> B", {}));
    assert.equal(plugin.deferred.size, 40);
    await settle();
    assert.ok(reads <= 4 * elements.length, `${reads} connection checks for ${elements.length} diagrams`);
    for (const div of elements.slice(0, 10)) div.remove();
    plugin.app.workspace.trigger("layout-change");
    assert.equal(plugin.deferred.size, 30);
    assert.equal(env.observers[0].observed.has(elements[0]), false);
    for (const div of elements.slice(10, 20)) div.remove();
    handles[39].refresh();
    await settle();
    assert.equal(plugin.deferred.size, 20);
    plugin.onunload();
  } finally {
    env.restore();
  }
});

test("a restyle draws the diagrams on screen at once in frame slices and the others when they come near view", async () => {
  const env = setUp();
  try {
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const view = pane(env.dom);
    const make = (top) => {
      const div = diagramIn(view);
      div.getBoundingClientRect = () => ({ top, bottom: top + 100, width: 600, height: 100, left: 0, right: 600 });
      const handle = globalThis.pele.mount(div, `flowchart LR\n  N${top} --> X`, {});
      handle.start();
      return handle;
    };
    const shown = make(100);
    const below = make(4000);
    const above = make(-3000);
    plugin.restyleAll(false);
    await settle();
    assert.equal(shown.inner.updates.length, 1);
    assert.equal(below.inner.updates.length, 0);
    assert.equal(above.inner.updates.length, 0);
    assert.equal(plugin.deferred.has(below.element), true);
    env.observers[0].callback([{ target: below.element, isIntersecting: true, boundingClientRect: { top: 950, bottom: 1050 } }]);
    await settle();
    assert.equal(below.inner.updates.length, 1);
    assert.equal(above.inner.updates.length, 0);
    assert.equal(plugin.deferred.has(below.element), false);
    above.element.remove();
    plugin.app.workspace.trigger("layout-change");
    assert.equal(plugin.deferred.has(above.element), false, "a stale diagram that left the page is let go");
    view.appendChild(above.element);
    above.refresh();
    assert.equal(plugin.deferred.has(above.element), true, "put back on the page, it waits for view again");
    env.observers[0].callback([{ target: above.element, isIntersecting: true, boundingClientRect: { top: 10, bottom: 110 } }]);
    await settle();
    assert.equal(above.inner.updates.length, 1);
    plugin.onunload();
  } finally {
    env.restore();
  }
});

test("one near-view observer per window: a diagram of a popout window is watched by that window's own observer", async () => {
  const env = setUp();
  try {
    const plugin = new env.DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const popout = createDomHarness();
    const popoutObservers = [];
    const Base = popout.win.IntersectionObserver;
    popout.win.IntersectionObserver = class extends Base {
      constructor(callback, options) { super(callback, options); popoutObservers.push(this); }
    };
    const mainHandle = new env.DiagramHandle(plugin, diagramIn(pane(env.dom)), "flowchart LR\n  A --> B", {});
    const popoutHandle = new env.DiagramHandle(plugin, diagramIn(pane(popout, popout.doc)), "flowchart LR\n  C --> D", {});
    assert.equal(env.observers.length, 1);
    assert.equal(popoutObservers.length, 1);
    assert.equal(env.observers[0].observed.has(mainHandle.element), true);
    assert.equal(popoutObservers[0].observed.has(popoutHandle.element), true);
    assert.equal(env.observers[0].observed.has(popoutHandle.element), false);
    plugin.onunload();
  } finally {
    env.restore();
  }
});

test("unwatch parks popout heatmaps and drops popout mountedHandles, and pruneDeferred drops disconnected mountedHandles", async () => {
  const env = setUp();
  try {
    const app = createFakeApp();
    const plugin = new env.DiagramsPlugin(app, { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    const popout = createDomHarness();
    app.workspace.trigger("window-open", { doc: popout.doc, win: popout.win }, popout.win);

    const mainHmDiv = diagramIn(env.dom.doc.body);
    const mainHmHandle = new env.DiagramHandle(plugin, mainHmDiv, "heatmap\n  columns [A]\n  row R [1]", {});
    const mainFlowDiv = diagramIn(env.dom.doc.body);
    const mainFlowHandle = new env.DiagramHandle(plugin, mainFlowDiv, "flowchart LR\n  M1 --> M2", {});
    const orphanFlowDiv = diagramIn(env.dom.doc.body);
    const orphanFlowHandle = new env.DiagramHandle(plugin, orphanFlowDiv, "flowchart LR\n  O1 --> O2", {});

    const popHmDiv = diagramIn(popout.doc.body);
    const popHmHandle = new env.DiagramHandle(plugin, popHmDiv, "heatmap\n  columns [A]\n  row R [2]", {});
    const popFlowDiv = diagramIn(popout.doc.body);
    const popFlowHandle = new env.DiagramHandle(plugin, popFlowDiv, "flowchart LR\n  P1 --> P2", {});

    assert.equal(plugin.heatmaps.size, 2);
    assert.equal(plugin.mountedHandles.has(popHmHandle), true);
    assert.equal(plugin.mountedHandles.has(popFlowHandle), true);
    assert.equal(popHmHandle.inner.parked, undefined);

    app.workspace.trigger("window-close", { doc: popout.doc, win: popout.win }, popout.win);
    assert.equal(popHmHandle.inner.parked, true, "popout heatmap is parked on window close");
    assert.equal(popHmHandle.inner.observer, null, "popout heatmap ResizeObserver is stopped");
    assert.equal(plugin.heatmaps.size, 1, "only main heatmap stays tracked");
    assert.equal(plugin.heatmaps.has(mainHmHandle.inner), true);
    assert.equal(plugin.mountedHandles.has(popHmHandle), false);
    assert.equal(plugin.mountedHandles.has(popFlowHandle), false);
    assert.equal(plugin.mountedHandles.has(mainHmHandle), true);
    assert.equal(plugin.mountedHandles.has(mainFlowHandle), true);

    orphanFlowDiv.remove();
    plugin.pruneDeferred();
    assert.equal(plugin.mountedHandles.has(orphanFlowHandle), false, "disconnected handle is pruned from mountedHandles");
    assert.equal(plugin.mountedHandles.has(mainFlowHandle), true, "connected handle stays in mountedHandles");

    plugin.onunload();
  } finally {
    env.restore();
  }
});

async function slicedPane(t) {
  const env = setUp();
  const clock = createClock();
  Object.assign(env.dom.win, clock.globals());
  const mount = globalThis.pele.mount;
  globalThis.pele.mount = (...args) => {
    clock.spend(10);
    const inner = mount(...args);
    const update = inner.update;
    inner.update = (...values) => { clock.spend(10); update(...values); };
    return inner;
  };
  const plugin = new env.DiagramsPlugin(createFakeApp());
  await plugin.onload();
  t.after(() => { plugin.onunload(); clock.dispose(); env.restore(); });
  const view = pane(env.dom);
  const block = text => {
    const el = diagramIn(view);
    el.getBoundingClientRect = () => ({ top: 30, bottom: 130, width: 600 });
    return globalThis.pele.mount(el, text, {});
  };
  const near = (...handles) => env.observers[0].callback(handles.map(({ element }) => ({ target: element, isIntersecting: true })));
  return { plugin, view, clock, block, near, mounted: env.mounted };
}

const tasks = "heatmap\n  columns [A]\n  row R [1]";

test("a queued mount skips detached and replaced blocks and a reattached heatmap can start later", async (t) => {
  const { plugin, view, clock, block, near, mounted } = await slicedPane(t);
  const first = block("first");
  const heatmap = block(tasks);
  const recycled = block("old");
  near(first, heatmap, recycled);
  assert.deepEqual(mounted, ["first"]);
  heatmap.element.remove();
  plugin.app.workspace.trigger("layout-change");
  const fresh = globalThis.pele.mount(recycled.element, "new", {});
  await clock.drain();
  assert.equal(plugin.heatmaps.size, 0);
  assert.ok(!heatmap.inner && !recycled.inner);
  assert.deepEqual(mounted, ["first"]);
  view.appendChild(heatmap.element);
  heatmap.refresh();
  near(heatmap, fresh);
  await clock.drain();
  assert.equal(plugin.heatmaps.size, 1);
  assert.deepEqual(mounted, ["first", "new"]);
});

test("a new redraw cancels the old frame slices and neither redraw reaches a destroyed mount", async (t) => {
  const { plugin, clock, block } = await slicedPane(t);
  const [first, last, removed] = ["first", "last", "removed"].map(block);
  for (const handle of [first, last, removed]) handle.start();
  const old = removed.inner;
  plugin.redrawAll(true);
  assert.equal(first.inner.updates.length, 1);
  assert.equal(last.inner.updates.length, 0);
  removed.destroy();
  removed.element.remove();
  plugin.redrawAll(true);
  await clock.drain();
  assert.equal(old.updates.length, 0);
  assert.equal(last.inner.updates.length, 1);
  assert.ok(!removed.inner);
});

test("a detached heatmap can render temporarily without retaining an observer and parks again on removal", async (t) => {
  const { plugin, view } = await slicedPane(t);
  const el = diagramIn(view);
  el.remove();
  const handle = globalThis.pele.mount(el, tasks, {});
  assert.ok(handle.inner);
  assert.ok(!handle.inner.observer);
  assert.equal(plugin.heatmaps.size, 0);
  view.appendChild(el);
  handle.refresh();
  assert.ok(handle.inner.observer.observed.has(el));
  el.remove();
  plugin.app.workspace.trigger("layout-change");
  assert.equal(plugin.heatmaps.size, 0);
  assert.ok(!handle.inner.observer);
});
