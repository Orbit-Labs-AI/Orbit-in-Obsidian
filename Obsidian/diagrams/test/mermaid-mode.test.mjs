import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeMermaid(calls) {
  return {
    detectType: (text) => (/^\s*heatmap\b/i.test(text) ? "heatmap" : "flowchart-v2"),
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, text, container) {
      calls.push({ id, width: container?.clientWidth || 0 });
      return { svg: `<svg id="${id}" width="300" height="180"></svg>`, diagramType: this.detectType(text) };
    },
  };
}

test("in Obsidian 1.14 a tooltip, menu or notice added to the body costs no query of the whole document, while popovers are still watched", async () => {
  const dom = createDomHarness();
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid: fakeMermaid([]) });
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    await plugin.loadRenderer();
    plugin.app.workspace.flushLayoutReady();
    let documentQueries = 0;
    const query = dom.doc.body.querySelectorAll;
    dom.doc.body.querySelectorAll = (selector) => { documentQueries++; return query(selector); };
    for (const cls of ["tooltip", "menu", "notice-container"]) {
      const node = dom.doc.createElement("div");
      node.className = cls;
      dom.doc.body.appendChild(node);
      node.remove();
    }
    assert.equal(documentQueries, 0);
    const queued = [];
    const queue = plugin.queue.bind(plugin);
    plugin.queue = (div) => { queued.push(div); queue(div); };
    const popover = dom.doc.createElement("div");
    popover.className = "hover-popover";
    dom.doc.body.appendChild(popover);
    const diagram = dom.doc.createElement("div");
    diagram.className = "mermaid";
    popover.appendChild(diagram);
    assert.deepEqual(queued, [diagram]);
    popover.remove();
    assert.equal([...plugin.watchers.get(dom.doc).containers.keys()].includes(popover), false, "a removed popover is no longer watched");
    assert.equal(documentQueries, 0);
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("a kept Mermaid drawing is keyed by its source, and by its width only for width-driven charts while fitting is on", async () => {
  const dom = createDomHarness();
  const calls = [];
  const mermaid = fakeMermaid(calls);
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid });
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    plugin._saved = { fit: false };
    await plugin.onload();
    await plugin.loadRenderer();
    const container = (width) => { const el = dom.doc.createElement("div"); el.clientWidth = width; return el; };
    const heatmap = "heatmap\n  columns [A, B]\n  row R [1, 2]";
    await mermaid.render("id-aaaaaaaa", heatmap, container(400));
    await mermaid.render("id-bbbbbbbb", heatmap, container(800));
    assert.equal(calls.length, 1, "without fitting a heatmap is drawn the same at any width");
    for (const key of plugin.renderCache.keys()) assert.equal(key.includes(plugin.signature), false, "the palette signature is not part of the key");
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("Mermaid layout runs in the next frame of the diagram's own window", async () => {
  const dom = createDomHarness();
  const popout = createDomHarness();
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid: fakeMermaid([]) });
  try {
    dom.win.requestAnimationFrame = () => 0;
    globalThis.requestAnimationFrame = () => 0;
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    await plugin.loadRenderer();
    const laidOut = [];
    plugin.layoutAll = (list) => laidOut.push(...list);
    const view = popout.doc.createElement("div");
    view.className = "markdown-preview-view";
    popout.doc.body.appendChild(view);
    const diagram = popout.doc.createElement("div");
    diagram.className = "mermaid";
    view.appendChild(diagram);
    plugin.queue(diagram);
    plugin.queue(diagram);
    await tick();
    await tick();
    assert.deepEqual(laidOut, [diagram]);
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("a layout waiting for the frame of a popout window that closes runs on the main window instead, so later layouts are not held up", async () => {
  const dom = createDomHarness();
  const popout = createDomHarness();
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid: fakeMermaid([]) });
  try {
    popout.win.requestAnimationFrame = () => 0;
    popout.win.setTimeout = () => 0;
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "x" });
    await plugin.onload();
    await plugin.loadRenderer();
    const laidOut = [];
    plugin.layoutAll = (list) => laidOut.push(...list);
    const inPopout = popout.doc.createElement("div");
    inPopout.className = "mermaid";
    const popoutView = popout.doc.createElement("div");
    popoutView.className = "markdown-preview-view";
    popout.doc.body.appendChild(popoutView);
    popoutView.appendChild(inPopout);
    plugin.queue(inPopout);
    await tick();
    assert.deepEqual(laidOut, []);
    plugin.app.workspace.trigger("window-close", { doc: popout.doc, win: popout.win });
    await tick();
    await tick();
    assert.deepEqual(laidOut, [inPopout]);
    const view = dom.doc.createElement("div");
    view.className = "markdown-preview-view";
    dom.doc.body.appendChild(view);
    const inMain = dom.doc.createElement("div");
    inMain.className = "mermaid";
    view.appendChild(inMain);
    plugin.queue(inMain);
    await tick();
    await tick();
    assert.deepEqual(laidOut, [inPopout, inMain]);
    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});
