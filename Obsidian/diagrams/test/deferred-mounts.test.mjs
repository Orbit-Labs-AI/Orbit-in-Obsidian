import test from "node:test";
import assert from "node:assert/strict";
import { startDiagrams } from "./load-plugin.mjs";

async function setUp(t, cost = 0) {
  const mounted = [];
  const pele = {
    mount(el, text) {
      clock.spend(cost);
      mounted.push(text);
      if (text.includes("BOOM")) throw new Error("boom");
      return {
        source: text, result: {}, error: undefined, updates: [],
        update(next, opts) {
          clock.spend(cost);
          this.updates.push({ next, opts });
          this.source = next;
        },
        refresh() {},
        destroy() { this.destroyed = true; },
      };
    },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
  const env = await startDiagrams(t, { pele });
  const { clock, dom, DiagramsPlugin } = env;
  dom.resize({ height: 900 });
  return { ...env, mounted, DiagramHandle: DiagramsPlugin.DiagramHandle };
}

const pane = doc => doc.body.createDiv("workspace-leaf-content").createDiv("markdown-preview-view");
const diagramIn = parent => parent.createDiv("mermaid");

test("only diagrams in a note pane wait; hover previews, canvases, prints, folder maps being drawn again and temporary renders draw at once", async t => {
  const { plugin, doc } = await setUp(t);
  const view = pane(doc);
  assert.equal(plugin.deferrable(diagramIn(view)), true);
  for (const cls of ["hover-popover", "canvas-node", "print", "orbit-diagrams-temp"]) {
    const box = view.createDiv(cls);
    assert.equal(plugin.deferrable(diagramIn(box)), false, cls);
  }
  const map = view.createDiv("orbit-folder-map-body is-pending");
  assert.equal(plugin.deferrable(diagramIn(map)), false);
  const loose = doc.body.createDiv("markdown-preview-view");
  assert.equal(plugin.deferrable(diagramIn(loose)), false);
});

test("a diagram that fails to start shows its error, and the diagrams that came into view with it still start", async t => {
  const { plugin, doc, DiagramHandle, clock, mounted, dom } = await setUp(t);
  const view = pane(doc);
  const a = new DiagramHandle(plugin, diagramIn(view), "flowchart LR\n  BOOM --> X", {});
  const b = new DiagramHandle(plugin, diagramIn(view), "flowchart LR\n  Y --> Z", {});
  assert.equal(plugin.deferred.size, 2);
  dom.place(a.element, { top: 10, width: 600, height: 100 });
  dom.place(b.element, { top: 110, width: 600, height: 100 });
  await clock.frame();
  assert.deepEqual(mounted, ["flowchart LR\n  BOOM --> X", "flowchart LR\n  Y --> Z"]);
  assert.equal(b.inner?.source, "flowchart LR\n  Y --> Z");
  assert.equal(a.error?.message, "boom");
  assert.equal(a.element.querySelector(".pele-error")?.textContent, "boom");
  assert.equal(plugin.deferred.size, 0);
  a.refresh();
  assert.equal(plugin.deferred.size, 0, "a failed diagram waits for new text instead of failing again on every refresh");
  a.update("flowchart LR\n  fixed --> X");
  assert.equal(plugin.deferred.has(a.element), true);
});

test("a heatmap whose values span more than the number range draws finite colours instead of failing", async t => {
  const { plugin, doc, DiagramHandle, unload } = await setUp(t);
  const div = diagramIn(doc.body);
  const handle = new DiagramHandle(plugin, div, "heatmap\n  columns [A, B]\n  row R [1e308, -1e308]", {});
  assert.equal(handle.error, undefined);
  const fills = Array.from(div.querySelectorAll(".orbit-heatmap-cell"), (cell) => cell.getAttribute("fill"));
  assert.equal(fills.length, 2);
  for (const fill of fills) assert.match(fill, /^#[0-9a-f]{6}$/);
  assert.equal(plugin.heatmaps.size, 1);
  plugin.refreshTheme();
  await unload();
  assert.equal(plugin.heatmaps.size, 0);
});

test("after unload a recycled heatmap element takes Obsidian's own drawing of its new text", async t => {
  const { plugin, doc, DiagramHandle, unload, mounted } = await setUp(t);
  const div = diagramIn(doc.body);
  const given = { zoom: true };
  const handle = new DiagramHandle(plugin, div, "heatmap\n  columns [A]\n  row R [1]", given);
  assert.equal(handle.heatmap, true);
  await unload();
  handle.update("flowchart LR\n  A --> B");
  assert.deepEqual(mounted, ["flowchart LR\n  A --> B"]);
  assert.equal(handle.heatmap, false);
  assert.equal(handle.source, "flowchart LR\n  A --> B");
});

test("diagrams that come into view together mount nearest first, a frame slice at a time", async t => {
  const { plugin, doc, win, DiagramHandle, clock, mounted } = await setUp(t, 5);
  const view = pane(doc);
  const tops = { far: 3000, near: 950, inView: 100, above: -700, middle: 1600, close: 1000 };
  const handles = Object.entries(tops).map(([name]) => new DiagramHandle(plugin, diagramIn(view), name, {}));
  const entries = handles.map((handle) => {
    const top = tops[handle.source];
    return { target: handle.element, isIntersecting: true, boundingClientRect: { top, bottom: top + 200 } };
  });
  plugin.lazyObservers.get(win).callback(entries);
  assert.deepEqual(mounted, ["inView", "near"], "the first slice ends when its frame budget is spent");
  await clock.drain();
  assert.deepEqual(mounted, ["inView", "near", "close", "above", "middle", "far"]);
  assert.equal(plugin.deferred.size, 0);
});

test("closed notes are not held: diagrams that left the page stop being watched within a frame, with one pass per frame", async t => {
  const { plugin, doc, win, DiagramHandle, clock, dom } = await setUp(t);
  const view = pane(doc);
  let reads = 0;
  const connected = Object.getOwnPropertyDescriptor(win.Node.prototype, "isConnected").get;
  const elements = Array.from({ length: 40 }, () => {
    const div = diagramIn(view);
    dom.place(div, { top: 4000, width: 600, height: 100 });
    Object.defineProperty(div, "isConnected", { get() { reads++; return connected.call(div); } });
    return div;
  });
  const handles = elements.map((div) => new DiagramHandle(plugin, div, "flowchart LR\n  A --> B", {}));
  assert.equal(plugin.deferred.size, 40);
  clock.idleSync();
  await clock.settle();
  assert.ok(reads <= 4 * elements.length, `${reads} connection checks for ${elements.length} diagrams`);
  for (const div of elements.slice(0, 10)) div.remove();
  plugin.app.workspace.trigger("layout-change");
  assert.equal(plugin.deferred.size, 30);
  assert.equal(plugin.lazyObservers.get(win).watched.has(elements[0]), false);
  for (const div of elements.slice(10, 20)) div.remove();
  handles[39].refresh();
  await clock.frame();
  assert.equal(plugin.deferred.size, 20);
});

test("a restyle draws the diagrams on screen at once in frame slices and the others when they come near view", async t => {
  const { plugin, doc, win, dom, clock } = await setUp(t);
  const view = pane(doc);
  const make = (top) => {
    const div = diagramIn(view);
    dom.place(div, { top, width: 600, height: 100 });
    const handle = win.pele.mount(div, `flowchart LR\n  N${top} --> X`, {});
    handle.start();
    return handle;
  };
  const shown = make(100);
  const below = make(4000);
  const above = make(-3000);
  plugin.restyleAll(false);
  await clock.frame();
  assert.equal(shown.inner.updates.length, 1);
  assert.equal(below.inner.updates.length, 0);
  assert.equal(above.inner.updates.length, 0);
  assert.equal(plugin.deferred.has(below.element), true);
  dom.place(below.element, { top: 950 });
  await clock.frame();
  assert.equal(below.inner.updates.length, 1);
  assert.equal(above.inner.updates.length, 0);
  assert.equal(plugin.deferred.has(below.element), false);
  above.element.remove();
  plugin.app.workspace.trigger("layout-change");
  assert.equal(plugin.deferred.has(above.element), false, "a stale diagram that left the page is let go");
  view.appendChild(above.element);
  above.refresh();
  assert.equal(plugin.deferred.has(above.element), true, "put back on the page, it waits for view again");
  dom.place(above.element, { top: 10 });
  await clock.frame();
  assert.equal(above.inner.updates.length, 1);
});

test("one near-view observer per window: a diagram of a popout window is watched by that window's own observer", async t => {
  const { plugin, doc, dom, win, DiagramHandle } = await setUp(t);
  const popout = dom.openWindow();
  const mainHandle = new DiagramHandle(plugin, diagramIn(pane(doc)), "flowchart LR\n  A --> B", {});
  const popoutHandle = new DiagramHandle(plugin, diagramIn(pane(popout.document)), "flowchart LR\n  C --> D", {});
  const observers = dom.observers().filter(entry => entry.kind === "IntersectionObserver");
  assert.equal(observers.length, 2);
  assert.ok(plugin.lazyObservers.get(win) instanceof win.IntersectionObserver);
  assert.ok(plugin.lazyObservers.get(popout) instanceof popout.IntersectionObserver);
  assert.ok(plugin.lazyObservers.get(win).watched.has(mainHandle.element));
  assert.ok(plugin.lazyObservers.get(popout).watched.has(popoutHandle.element));
  assert.ok(!plugin.lazyObservers.get(win).watched.has(popoutHandle.element));
});

test("unwatch parks popout heatmaps and drops popout mountedHandles, and pruneDeferred drops disconnected mountedHandles", async t => {
  const { plugin, doc, workspace, DiagramHandle } = await setUp(t);
  const leaf = workspace.getLeaf("window");
  const popoutDoc = leaf.view.containerEl.ownerDocument;
  const mainHmDiv = diagramIn(doc.body);
  const mainHmHandle = new DiagramHandle(plugin, mainHmDiv, "heatmap\n  columns [A]\n  row R [1]", {});
  const mainFlowDiv = diagramIn(doc.body);
  const mainFlowHandle = new DiagramHandle(plugin, mainFlowDiv, "flowchart LR\n  M1 --> M2", {});
  const orphanFlowDiv = diagramIn(doc.body);
  const orphanFlowHandle = new DiagramHandle(plugin, orphanFlowDiv, "flowchart LR\n  O1 --> O2", {});

  const popHmDiv = diagramIn(popoutDoc.body);
  const popHmHandle = new DiagramHandle(plugin, popHmDiv, "heatmap\n  columns [A]\n  row R [2]", {});
  const popFlowDiv = diagramIn(popoutDoc.body);
  const popFlowHandle = new DiagramHandle(plugin, popFlowDiv, "flowchart LR\n  P1 --> P2", {});

  assert.equal(plugin.heatmaps.size, 2);
  assert.equal(plugin.mountedHandles.has(popHmHandle), true);
  assert.equal(plugin.mountedHandles.has(popFlowHandle), true);
  assert.equal(popHmHandle.inner.parked, undefined);

  await leaf.detach();
  assert.equal(popHmHandle.inner.parked, true, "popout heatmap is parked on window close");
  assert.ok(popHmHandle.inner.observer === null, "popout heatmap ResizeObserver is stopped");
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
});

async function slicedPane(t) {
  const { plugin, doc, win, dom, clock, mounted } = await setUp(t, 10);
  const view = pane(doc);
  const block = text => {
    const el = diagramIn(view);
    dom.place(el, { top: 30, width: 600, height: 100 });
    return win.pele.mount(el, text, {});
  };
  return { plugin, win, dom, view, clock, block, mounted };
}

const tasks = "heatmap\n  columns [A]\n  row R [1]";

test("a queued mount skips detached and replaced blocks and a reattached heatmap can start later", async (t) => {
  const { plugin, win, dom, view, clock, block, mounted } = await slicedPane(t);
  block("first");
  const heatmap = block(tasks);
  const recycled = block("old");
  await clock.frame();
  assert.deepEqual(mounted, ["first"]);
  heatmap.element.remove();
  plugin.app.workspace.trigger("layout-change");
  dom.place(recycled.element, { top: 4000 });
  const fresh = win.pele.mount(recycled.element, "new", {});
  await clock.drain();
  assert.equal(plugin.heatmaps.size, 0);
  assert.ok(!heatmap.inner && !recycled.inner);
  assert.deepEqual(mounted, ["first"]);
  view.appendChild(heatmap.element);
  heatmap.refresh();
  dom.place(fresh.element, { top: 30 });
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
  const { plugin, win, view } = await slicedPane(t);
  const el = diagramIn(view);
  el.remove();
  const handle = win.pele.mount(el, tasks, {});
  assert.ok(handle.inner);
  assert.ok(!handle.inner.observer);
  assert.equal(plugin.heatmaps.size, 0);
  view.appendChild(el);
  handle.refresh();
  assert.ok(handle.inner.observer.watched.has(el));
  el.remove();
  plugin.app.workspace.trigger("layout-change");
  assert.equal(plugin.heatmaps.size, 0);
  assert.ok(!handle.inner.observer);
});
