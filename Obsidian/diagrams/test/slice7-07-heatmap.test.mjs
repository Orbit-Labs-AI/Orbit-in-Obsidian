import test from "node:test";
import assert from "node:assert/strict";
import { createDomHarness, createFakeApp, loadDiagrams } from "./load-plugin.mjs";

test("SLICE7-07: parseHeatmap preserves quoted %%, rejects empty columns, supports spaced & bracketed row labels", () => {
  const dom = createDomHarness();
  const { parseHeatmap, restoreGlobals } = loadDiagrams(["parseHeatmap"], { dom });
  try {
    const model = parseHeatmap(`
      heatmap %% header comment
        title "SLA 99%% Target" %% trailing comment
        columns [Q1, Q2, Q3]
        row Team Alpha [10, 20, -] %% unquoted spaces in row name
        row "Task [v1] 50%%" [5, 15, 25]
        unit "%%"
    `);
    assert.equal(model.title, "SLA 99%% Target");
    assert.equal(model.unit, "%%");
    assert.deepEqual(model.rows.map((r) => r.label), ["Team Alpha", "Task [v1] 50%%"]);
    assert.deepEqual(model.rows[0].values, [10, 20, null]);

    assert.throws(() => parseHeatmap("heatmap\n  columns []\n  row A [1]"), /columns/i);
    assert.throws(() => parseHeatmap("heatmap\n  columns [  , ]\n  row A [1]"), /columns/i);
  } finally {
    restoreGlobals();
  }
});

test("SLICE7-07: drawHeatmap handles descending diverging scales and expands viewBox for rotated rightmost columns", () => {
  const dom = createDomHarness();
  const { parseHeatmap, drawHeatmap, buildPalette, restoreGlobals } = loadDiagrams(
    ["parseHeatmap", "drawHeatmap", "buildPalette"],
    { dom }
  );
  try {
    const palette = buildPalette({
      dark: false,
      bg: { r: 255, g: 255, b: 255, a: 1 },
      text: { r: 34, g: 34, b: 34, a: 1 },
      muted: { r: 92, g: 92, b: 92, a: 1 },
      faint: { r: 171, g: 171, b: 171, a: 1 },
      accent: { r: 120, g: 82, b: 238, a: 1 },
      font: "sans-serif",
      mono: "monospace",
    });

    const descModel = parseHeatmap(`
      heatmap
        columns [Hi, Mid, Lo]
        row Latency [10, 5, 0]
        scale 10 --> 0
        colors diverging
        center 5
    `);
    const svgDesc = dom.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svgDesc.id = "hm-desc";
    drawHeatmap(descModel, svgDesc, palette, 480);
    const cells = svgDesc.querySelectorAll(".orbit-heatmap-cell");
    assert.equal(cells.length, 3);
    const fills = cells.map((c) => c.getAttribute("fill"));
    assert.equal(new Set(fills).size, 3, "descending diverging scale cells must have 3 distinct colors");
    assert.equal(fills[0], palette.diverging[0], "start of descending scale maps to stop 0");
    assert.equal(fills[1], palette.diverging[2], "center maps to middle diverging stop");
    assert.equal(fills[2], palette.diverging[4], "end of descending scale maps to last stop");

    const longCol = "Extremely Long Rightmost Column Label Header Title";
    const wideLabelModel = parseHeatmap(`
      heatmap
        columns [C1, "Very Long Rightmost Column", "${longCol}"]
        row R1 [1, 2, 3]
    `);
    const svgRot = dom.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svgRot.id = "hm-rot";
    drawHeatmap(wideLabelModel, svgRot, palette, 320);
    const viewW = Number(svgRot.getAttribute("width"));
    assert.equal(viewW > 320, true, `viewBox width (${viewW}) must expand past 320 for rotated rightmost header`);
    const colTexts = svgRot.querySelectorAll(".orbit-heatmap-column");
    const lastColTitle = colTexts[2].querySelector("title");
    assert.equal(lastColTitle?.textContent, longCol, "truncated rotated column must carry full-text tooltip");
  } finally {
    restoreGlobals();
  }
});

test("SLICE7-07: heatmapDefinition isolates concurrent parser.parse and renderer.draw calls per diagram text", async () => {
  const dom = createDomHarness();
  const drawnModels = [];
  const { DiagramsPlugin, heatmapDefinition, restoreGlobals } = loadDiagrams(["DiagramsPlugin", "heatmapDefinition"], { dom });
  try {
    const app = createFakeApp();
    const plugin = new DiagramsPlugin(app, { id: "orbit-diagrams", version: "0.0.2" });
    await plugin.onload();
    plugin.drawHeatmap = (model, id) => { drawnModels.push({ id, title: model.title, row0: model.rows[0].label }); };

    const { diagram } = await heatmapDefinition().loader();
    const textA = "heatmap\n  title Chart A\n  columns [X]\n  row RowA [1]";
    const textB = "heatmap\n  title Chart B\n  columns [X]\n  row RowB [2]";

    diagram.db.clear();
    await diagram.parser.parse(textA);
    diagram.db.clear();
    await diagram.parser.parse(textB);
    diagram.renderer.draw(textA, "svg-a");
    diagram.renderer.draw(textB, "svg-b");

    assert.deepEqual(drawnModels, [
      { id: "svg-a", title: "Chart A", row0: "RowA" },
      { id: "svg-b", title: "Chart B", row0: "RowB" },
    ]);

    const body = "heatmap\ncolumns [A, B]\nrow R [1, 2]";
    for (const title of ["Sales", "Costs"]) {
      diagram.db.clear();
      diagram.db.setDiagramTitle(title);
      await diagram.parser.parse(body);
    }
    diagram.renderer.draw(body, "svg-sales", "1", diagram);
    diagram.renderer.draw(body, "svg-costs", "1", diagram);
    assert.deepEqual(drawnModels.slice(2).map(m => m.title), ["Sales", "Costs"]);

    plugin.onunload();
  } finally {
    restoreGlobals();
  }
});
