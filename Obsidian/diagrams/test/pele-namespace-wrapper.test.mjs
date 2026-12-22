import test from "node:test";
import assert from "node:assert/strict";
import { createDiagrams } from "./load-plugin.mjs";

test("Obsidian 1.15 wraps a getter-only Pele module namespace without changing its exports", async t => {
  const { doc, win, load, unload } = await createDiagrams(t, { apiVersion: "1.15.1" });
  let origMountCalls = 0;
  let origRenderCalls = 0;

  const origMount = (el, source) => {
    origMountCalls += 1;
    const svg = doc.createElement("svg");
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

  Object.defineProperty(win, "pele", {
    value: namespacePele,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  const plugin = await load();
  assert.equal(plugin.peleOriginal, namespacePele);
  assert.equal(plugin.peleCapabilities.canMount, true);
  assert.equal(plugin.peleCapabilities.canWrapGlobal, true);
  assert.notEqual(win.pele, namespacePele);
  assert.equal(Object.getPrototypeOf(win.pele), namespacePele);
  assert.notEqual(win.pele.mount, origMount);
  assert.notEqual(win.pele.render, origRender);
  assert.equal(win.pele.parse, origParse);

  const hostDiv = doc.createElement("div");
  hostDiv.className = "mermaid";
  doc.body.appendChild(hostDiv);
  const handle = win.pele.mount(hostDiv, "flowchart LR\n  A --> B", { zoom: false });
  assert.ok(handle);
  assert.equal(origMountCalls, 1);

  const r1 = win.pele.render("flowchart LR\n  A --> B", {});
  const r2 = win.pele.render("flowchart LR\n  A --> B", {});
  assert.equal(origRenderCalls, 1);
  assert.match(r1.svg, /<svg/);
  assert.match(r2.svg, /<svg/);

  await unload();
  assert.equal(win.pele, namespacePele);
});

test("checks use read-only Pele directly and a writable non-configurable Pele global can be wrapped and restored", async t => {
  const files = {
    "CheckA.md": "```mermaid\nflowchart LR\n  A --> B\n```\n",
    "CheckB.md": "```mermaid\nflowchart LR\n  X --> Y\n```\n",
  };
  const shim = { render: async () => ({}), detectType: () => "flowchart-v2" };
  const { doc, win, load, unload } = await createDiagrams(t, { files, mermaid: shim });
  const nonWritablePele = {
    mount(el, source) { return { source, result: { width: 320, height: 160 }, error: null, update() {}, refresh() {}, destroy() {} }; },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
  Object.defineProperty(win, "pele", { value: nonWritablePele, configurable: true, writable: false });

  const pluginA = await load();
  assert.equal(pluginA.peleCapabilities.canWrapGlobal, false);
  assert.equal(pluginA.peleOriginal, nonWritablePele);
  const resA = await pluginA.check("CheckA.md");
  assert.equal(resA.blocks, 1);
  assert.equal(resA.failed, 0);
  await unload();

  let mountedCount = 0;
  const writablePele = {
    mount(el, source) {
      mountedCount++;
      const svg = doc.createElement("svg");
      svg.setAttribute("class", "pele");
      el.appendChild(svg);
      return { source, result: { width: 320, height: 160 }, error: null, update() {}, refresh() {}, destroy() {} };
    },
    render() { return { mermaidType: "flowchart-v2" }; },
  };
  Object.defineProperty(win, "pele", { value: writablePele, configurable: false, writable: true });
  const pluginB = await load();
  assert.equal(pluginB.peleCapabilities.canWrapGlobal, true);
  assert.notEqual(win.pele, writablePele, "a writable global can be wrapped even if it cannot be reconfigured");

  const hostDiv = doc.body.createDiv("mermaid");
  win.pele.mount(hostDiv, "flowchart LR\n  X --> Y");
  assert.equal(mountedCount, 1);
  const resB = await pluginB.check("CheckB.md");
  assert.equal(resB.blocks, 1);
  assert.equal(resB.failed, 0);
  await unload();
  assert.equal(win.pele, writablePele, "unload restores the original Pele renderer");
});
