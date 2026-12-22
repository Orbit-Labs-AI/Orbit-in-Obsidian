import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createDomHarness, loadDiagrams } from "./load-plugin.mjs";

test("a heatmap with a title and a leading comment is recognized without loading the plugin", () => {
  const require = createRequire(import.meta.url);
  const sandbox = require("../../orbit-collab-core/test/load.cjs").createSandbox({});
  const constants = sandbox.require(require.resolve("../src/constants.js"));
  const body = "%% quiet\nheatmap\n";
  assert.deepEqual(constants.heatmapSource(`---\ntitle: "Work"\n---\n${body}`), { title: "Work", body });
  assert.equal(constants.heatmapSource("graph TD"), null);
});

function measuringDom() {
  const dom = createDomHarness();
  const state = { wide: false, measures: 0 };
  const create = dom.doc.createElement.bind(dom.doc);
  dom.doc.createElement = (tag) => {
    const el = create(tag);
    if (String(tag).toLowerCase() === "canvas") {
      el.getContext = () => ({ font: "", measureText(text) { state.measures++; return { width: text.length * (state.wide ? 11 : 5) }; } });
    }
    return el;
  };
  return { dom, state };
}

const PALETTE_THEME = {
  dark: false,
  bg: { r: 255, g: 255, b: 255, a: 1 },
  text: { r: 34, g: 34, b: 34, a: 1 },
  muted: { r: 92, g: 92, b: 92, a: 1 },
  faint: { r: 171, g: 171, b: 171, a: 1 },
  accent: { r: 120, g: 82, b: 238, a: 1 },
  font: "Inter",
  mono: "monospace",
};

test("heatmap labels are measured again once web fonts finish loading", () => {
  const { dom, state } = measuringDom();
  const { parseHeatmap, drawHeatmap, buildPalette, forgetTextWidths, restoreGlobals } = loadDiagrams(
    ["parseHeatmap", "drawHeatmap", "buildPalette", "forgetTextWidths"],
    { dom },
  );
  try {
    forgetTextWidths();
    const palette = buildPalette(PALETTE_THEME);
    const model = parseHeatmap("heatmap\n  columns [A, B]\n  row Engineering [1, 2]");
    const rowX = () => {
      const svg = dom.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.id = "h";
      drawHeatmap(model, svg, palette, 300);
      return Number(svg.querySelectorAll(".orbit-heatmap-row")[0].getAttribute("x"));
    };
    dom.doc.fonts = { status: "loading" };
    assert.equal(rowX(), 5 * 11 + 12 - 10);
    state.wide = true;
    dom.doc.fonts.status = "loaded";
    assert.equal(rowX(), Math.min(300 * 0.38, 11 * 11 + 12) - 10, "nothing measured while fonts loaded is kept");
    state.wide = false;
    assert.equal(rowX(), Math.min(300 * 0.38, 11 * 11 + 12) - 10, "widths measured with loaded fonts are kept");
    forgetTextWidths();
    assert.equal(rowX(), 5 * 11 + 12 - 10, "forgetting the widths measures again");
  } finally {
    restoreGlobals();
  }
});

test("shortening a label measures its prefixes without keeping them", () => {
  const { dom, state } = measuringDom();
  const { fitText, textWidth, forgetTextWidths, restoreGlobals } = loadDiagrams(["fitText", "textWidth", "forgetTextWidths"], { dom });
  try {
    forgetTextWidths();
    const label = "A rather long row label that does not fit";
    assert.equal(fitText(label, "13px Inter", 60), "A rather lo…");
    state.measures = 0;
    textWidth(label, "13px Inter");
    assert.equal(state.measures, 0, "the full label's width is kept");
    textWidth("A rather lo…", "13px Inter");
    assert.equal(state.measures, 1, "a probed prefix is not kept");
  } finally {
    restoreGlobals();
  }
});
