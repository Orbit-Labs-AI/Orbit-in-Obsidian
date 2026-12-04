import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

test("Obsidian 1.15 regression: installPeleWrapper wraps getter-only ES-module-namespace globalThis.pele without TypeError", async () => {
  const beforePele = Object.getOwnPropertyDescriptor(globalThis, "pele");
  const dom = createDomHarness();
  let origMountCalls = 0;
  let origRenderCalls = 0;

  const origMount = (el, source) => {
    origMountCalls += 1;
    const svg = dom.doc.createElement("svg");
    svg.setAttribute("class", "pele");
    el.appendChild(svg);
    return {
      source,
      result: { svg: "<svg class=\"pele\"></svg>", width: 240, height: 120, mermaidType: "flowchart-v2" },
      error: null,
      update() {},
      refresh() {},
      destroy() {},
    };
  };
  const origRender = (text) => {
    origRenderCalls += 1;
    return { svg: `<svg class="pele"><title>${text}</title></svg>`, mermaidType: "flowchart-v2" };
  };
  const origParse = () => true;

  const namespacePele = Object.create(null);
  Object.defineProperties(namespacePele, {
    mount: { get() { return origMount; }, enumerable: true, configurable: false },
    render: { get() { return origRender; }, enumerable: true, configurable: false },
    parse: { get() { return origParse; }, enumerable: true, configurable: false },
    [Symbol.toStringTag]: { value: "Module", enumerable: false, writable: false, configurable: false },
  });
  Object.preventExtensions(namespacePele);

  Object.defineProperty(globalThis, "pele", {
    value: namespacePele,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom });
  try {
    const plugin = new DiagramsPlugin(createFakeApp(), { id: "orbit-diagrams", version: "0.1.0-dev.20" });
    await plugin.onload();

    assert.equal(plugin.peleOriginal, namespacePele);
    assert.equal(plugin.peleCapabilities.canMount, true);
    assert.equal(plugin.peleCapabilities.canWrapGlobal, true);
    assert.notEqual(globalThis.pele, namespacePele);
    assert.equal(Object.getPrototypeOf(globalThis.pele), namespacePele);
    assert.notEqual(globalThis.pele.mount, origMount);
    assert.notEqual(globalThis.pele.render, origRender);
    assert.equal(globalThis.pele.parse, origParse);

    const hostDiv = dom.doc.createElement("div");
    hostDiv.className = "mermaid";
    dom.doc.body.appendChild(hostDiv);
    const handle = globalThis.pele.mount(hostDiv, "flowchart LR\n  A --> B", { zoom: false });
    assert.ok(handle);
    assert.equal(origMountCalls, 1);

    const r1 = globalThis.pele.render("flowchart LR\n  A --> B", {});
    const r2 = globalThis.pele.render("flowchart LR\n  A --> B", {});
    assert.equal(origRenderCalls, 1);
    assert.match(r1.svg, /<svg/);
    assert.match(r2.svg, /<svg/);

    plugin.onunload();
    assert.equal(globalThis.pele, namespacePele);
  } finally {
    restoreGlobals();
    if (beforePele) Object.defineProperty(globalThis, "pele", beforePele);
    else delete globalThis.pele;
  }
});
