import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

test("dev9 (#199): non-configurable writable globalThis.pele wraps cleanly and non-writable pele still validates via peleOriginal", async () => {
  const dom = createDomHarness();
  const prevPeleDesc = Object.getOwnPropertyDescriptor(globalThis, "pele");

  // Subcase A: non-writable globalThis.pele (configurable: true so we can redefine afterwards) -> check() still works via peleOriginal!
  const nonWritablePele = {
    mount(el, source) { return { source, result: { width: 320, height: 160 }, error: null, update() {}, refresh() {}, destroy() {} }; },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
  Object.defineProperty(globalThis, "pele", { value: nonWritablePele, configurable: true, writable: false });

  const shim = { render: async () => ({}), detectType: () => "flowchart-v2" };
  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid: shim });
  try {
    const appA = createFakeApp({
      files: { "CheckA.md": "```mermaid\nflowchart LR\n  A --> B\n```\n" },
    });
    const pluginA = new DiagramsPlugin(appA, { id: "orbit-diagrams", version: "0.1.0" });
    await pluginA.onload();
    assert.equal(pluginA.peleCapabilities.canWrapGlobal, false);
    assert.equal(pluginA.peleOriginal, nonWritablePele);
    const resA = await pluginA.check("CheckA.md");
    assert.equal(resA.blocks, 1);
    assert.equal(resA.failed, 0);
    pluginA.onunload();

    // Subcase B: writable, non-configurable-style descriptor check (`writable: true`) -> canWrapGlobal === true, mounts & checks cleanly.
    // Note: in a shared Node process we keep configurable: true on globalThis so finally can clean up, while verifying the exact
    // descriptor logic (`!desc || desc.writable === true || Boolean(desc.set)`) against an isolated target via Object.getOwnPropertyDescriptor
    // proxy and against live plugin onload.
    let mountedCount = 0;
    const writablePele = {
      mount(el, source) {
        mountedCount++;
        const svg = dom.doc.createElement("svg");
        svg.setAttribute("class", "pele");
        el.appendChild(svg);
        return { source, result: { width: 320, height: 160 }, error: null, update() {}, refresh() {}, destroy() {} };
      },
      render() { return { mermaidType: "flowchart-v2" }; },
    };
    Object.defineProperty(globalThis, "pele", { value: writablePele, configurable: true, writable: true });
    const origGetDesc = Object.getOwnPropertyDescriptor;
    Object.getOwnPropertyDescriptor = function patchedGetDesc(target, prop) {
      const d = origGetDesc.call(Object, target, prop);
      if (target === globalThis && prop === "pele" && d) {
        return { ...d, configurable: false, writable: true };
      }
      return d;
    };
    try {
      const appB = createFakeApp({
        files: { "CheckB.md": "```mermaid\nflowchart LR\n  X --> Y\n```\n" },
      });
      const pluginB = new DiagramsPlugin(appB, { id: "orbit-diagrams", version: "0.1.0" });
      await pluginB.onload();
      assert.equal(pluginB.peleCapabilities.canWrapGlobal, true);
      assert.notEqual(globalThis.pele, writablePele, "globalThis.pele should be wrapped when writable === true even if configurable === false");

      const hostDiv = dom.doc.createElement("div");
      hostDiv.className = "mermaid";
      dom.doc.body.appendChild(hostDiv);
      globalThis.pele.mount(hostDiv, "flowchart LR\n  X --> Y");
      assert.equal(mountedCount, 1);

      const resB = await pluginB.check("CheckB.md");
      assert.equal(resB.blocks, 1);
      assert.equal(resB.failed, 0);
      pluginB.onunload();
      assert.equal(globalThis.pele, writablePele, "onunload restores original pele");
    } finally {
      Object.getOwnPropertyDescriptor = origGetDesc;
    }
  } finally {
    restoreGlobals();
    if (prevPeleDesc) Object.defineProperty(globalThis, "pele", prevPeleDesc);
    else delete globalThis.pele;
  }
});

test("dev9: defer() uses LAZY_MARGIN without ReferenceError, check() caches repeated blocks while preserving line offsets, and parseHeatmap clones cached models", async () => {
  const dom = createDomHarness();
  let observedMargin = null;
  dom.win.IntersectionObserver = class {
    constructor(_cb, opts) { observedMargin = opts?.rootMargin; }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  let renderCalls = 0;
  const mermaid = {
    detectType: () => "flowchart-v2",
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, src) {
      renderCalls++;
      if (src.includes("SYNTAX_ERR")) throw new Error("Parse error on line 2: unexpected token");
      return { svg: `<svg id="${id}" width="300" height="150"></svg>`, diagramType: "flowchart-v2" };
    },
  };
  const { DiagramsPlugin, parseHeatmap, restoreGlobals } = loadDiagrams(["DiagramsPlugin", "parseHeatmap"], { dom, mermaid });
  try {
    const note = [
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  SYNTAX_ERR",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  SYNTAX_ERR",
      "```",
    ].join("\n");
    const app = createFakeApp({ files: { "Note.md": note } });
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.1.0" });
    await plugin.onload();

    const div = dom.doc.createElement("div");
    dom.doc.body.appendChild(div);
    let began = 0;
    plugin.defer({ element: div, start() { began++; } });
    assert.equal(typeof observedMargin, "string");
    assert.equal(began, 0);

    const checkRes = await plugin.check("Note.md");
    assert.equal(checkRes.blocks, 4);
    assert.equal(checkRes.failed, 2);
    assert.equal(renderCalls, 2, "identical diagram sources should only invoke Mermaid validation once");
    assert.notEqual(checkRes.results[2].line, checkRes.results[3].line, "cached error results must preserve each block's own line number");

    const hmSrc = "heatmap\n  columns [A, B]\n  row R1 [1, 2]\n";
    const m1 = parseHeatmap(hmSrc);
    m1.columns.push("MUTATED");
    const m2 = parseHeatmap(hmSrc);
    assert.deepEqual(m2.columns, ["A", "B"]);

    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});

test("dev9: FullView guards zero-sized SVG and unmeasured stage, and FolderMap.onunload cleans up in-flight renders", async () => {
  const dom = createDomHarness();
  let resolveRender;
  let componentUnloaded = 0;
  const { DiagramsPlugin, FullView, FolderMap, restoreGlobals } = loadDiagrams(
    ["DiagramsPlugin", "FullView", "FolderMap"],
    {
      dom,
      markdownRenderer: {
        render: () => new Promise(resolve => { resolveRender = resolve; }),
      },
      host: {
        Component: class {
          load() {}
          unload() { componentUnloaded++; }
        },
      },
    },
  );
  try {
    const app = createFakeApp();
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.1.0" });
    await plugin.onload();

    // Zero-dimension SVG + zero-dimension stage rect must never produce NaN or Infinity in FullView.
    const zeroSvg = dom.doc.createElement("svg");
    zeroSvg.clientWidth = 0;
    zeroSvg.clientHeight = 0;
    zeroSvg.viewBox = { baseVal: { x: 0, y: 0, width: 0, height: 0 } };
    zeroSvg.cloneNode = () => {
      const copy = dom.doc.createElement("svg");
      copy.viewBox = { baseVal: { x: 0, y: 0, width: 0, height: 0 } };
      return copy;
    };

    const modal = new FullView(plugin, zeroSvg);
    modal.open();
    modal.stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 });
    modal.fitView();
    assert.equal(Number.isFinite(modal.scale), true);
    assert.equal(modal.scale, 1);
    modal.zoom(1000, 0, 0);
    assert.equal(modal.scale <= 8, true);
    modal.zoom(0.0001, 0, 0);
    assert.equal(modal.scale >= 0.1, true);
    modal.close();

    // FolderMap.onunload() while MarkdownRenderer.render is still pending unloads the temporary Component and leaves drawn === null.
    const container = dom.doc.createElement("div");
    dom.doc.body.appendChild(container);
    const fmap = new FolderMap(plugin, container, "depth: 2", "Folders.md");
    const drawPromise = fmap.draw();
    fmap.onunload();
    resolveRender();
    await drawPromise;
    assert.equal(fmap.drawn, null);
    assert.equal(componentUnloaded >= 1, true);

    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});
