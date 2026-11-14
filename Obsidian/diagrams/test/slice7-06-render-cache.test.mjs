import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

test("SLICE7-06: renderCache key isolates heatmap renders by container width while reusing identical widths", async () => {
  const dom = createDomHarness();
  const renderedCalls = [];
  const fakeMermaid = {
    detectType(src) {
      return /^\s*heatmap\b/i.test(src) ? "heatmap" : "flowchart-v2";
    },
    initialize() {},
    registerExternalDiagrams() {},
    async render(id, text, container) {
      renderedCalls.push({ id, text, width: parseFloat(container?.style?.width) || container?.clientWidth || 0 });
      return {
        svg: `<svg id="${id}" width="${container?.clientWidth || 300}" height="180"></svg>`,
        diagramType: this.detectType(text),
      };
    },
  };

  const { DiagramsPlugin, restoreGlobals } = loadDiagrams(["DiagramsPlugin"], { dom, mermaid: fakeMermaid });
  try {
    const app = createFakeApp();
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();

    const hmSource = "heatmap\n  columns [A, B]\n  row R1 [1, 2]";
    const makeContainer = (w) => {
      const el = dom.doc.createElement("div");
      el.clientWidth = w;
      return el;
    };

    // 1. Render heatmap in narrow 400px pane.
    const r1 = await plugin.mermaid.render("id-aaaaaaaa", hmSource, makeContainer(400));
    assert.equal(renderedCalls.length, 1);
    assert.match(r1.svg, /width="400"/);

    // 2. Render SAME heatmap in wide 800px pane — must NOT serve the 400px cached SVG!
    const r2 = await plugin.mermaid.render("id-bbbbbbbb", hmSource, makeContainer(800));
    assert.equal(renderedCalls.length, 2, "wide heatmap must bypass narrow cache entry");
    assert.match(r2.svg, /width="800"/);

    // 3. Re-render in 400px pane — hits cache and rewrites id cleanly.
    const r3 = await plugin.mermaid.render("id-cccccccc", hmSource, makeContainer(400));
    assert.equal(renderedCalls.length, 2, "same-width heatmap should hit renderCache");
    assert.match(r3.svg, /id="id-cccccccc"/);
    assert.match(r3.svg, /width="400"/);

    // 4. Non-width-driven flowchart reuses cache across container widths.
    const flow = "flowchart LR\n  A --> B";
    await plugin.mermaid.render("flow-11111111", flow, makeContainer(350));
    await plugin.mermaid.render("flow-22222222", flow, makeContainer(750));
    assert.equal(renderedCalls.length, 3, "non-width-driven flowchart stays cached across widths");

    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});
