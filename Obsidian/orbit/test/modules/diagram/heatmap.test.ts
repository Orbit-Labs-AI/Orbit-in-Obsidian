import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, test } from "node:test";
import {
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  HeatmapParseError,
  PRINT_THEME,
  buildHeatmapPalette,
  detectHeatmapSource,
  formatHeatmap,
  parseHeatmap,
  renderHeatmapSvg,
} from "../../../src/shared/diagram/heatmap.ts";
import { styles } from "../../ui/kit/serve.ts";

describe("heatmap parsing and headless SVG rendering", () => {
  test("reads Team mermaid-heatmap blocks with frontmatter, comments, quoted %%, spaces and brackets", { tags: ["diagram.heatmap"] }, () => {
    const raw = [
      "---",
      'title: "Work SLA"',
      "---",
      "%% leading comment",
      "heatmap %% header comment",
      '  title "SLA 99%% Target" %% trailing comment',
      "  columns [Q1, Q2, Q3]",
      "  row Team Alpha [10, 20, -] %% unquoted spaces in row name",
      '  row "Task [v1] 50%%" [5, 15, 25]',
      '  unit "%%"',
    ].join("\n");
    const detected = detectHeatmapSource(raw);
    assert.ok(detected);
    assert.equal(detected.title, "Work SLA");
    const model = parseHeatmap(raw, { requireHeader: true });
    assert.equal(model.title, "SLA 99%% Target");
    assert.equal(model.unit, "%%");
    assert.deepEqual(model.columns, ["Q1", "Q2", "Q3"]);
    assert.deepEqual(model.rows.map(r => r.label), ["Team Alpha", "Task [v1] 50%%"]);
    assert.deepEqual(model.rows[0]?.values, [10, 20, null]);
    assert.deepEqual(model.rows[1]?.values, [5, 15, 25]);
  });

  test("reads Personal standalone heatmap fence without leading keyword and without space before columns[...]", { tags: ["diagram.heatmap"] }, () => {
    const personal = [
      "title: Weekly Load",
      "columns[Mon, Tue, Wed]",
      "row Alice [1, 3, -]",
      'row "Bob, Jr." [2, 4, 6]',
      "colors risk",
      "values on",
      "unit h",
    ].join("\n");
    const model = parseHeatmap(personal, { requireHeader: false });
    assert.equal(model.title, "Weekly Load");
    assert.deepEqual(model.columns, ["Mon", "Tue", "Wed"]);
    assert.equal(model.rows.length, 2);
    assert.equal(model.rows[1]?.label, "Bob, Jr.");
    assert.equal(model.colors, "risk");
    assert.equal(model.values, true);
    assert.equal(model.unit, "h");

    const formatted = formatHeatmap(model);
    const reparsed = parseHeatmap(formatted, { requireHeader: true });
    assert.deepEqual(reparsed, model);
  });

  test("no stylesheet of Orbit reaches the parts of the picture, whose colors are written into it", { tags: ["diagram.heatmap", "diagram.theme"] }, () => {
    const { svg } = renderHeatmapSvg(parseHeatmap('heatmap\n  title "Tide"\n  columns [A, B]\n  row R [1, 2]\n  values on'), { theme: "light", width: 480 });
    const names = new Set([...svg.matchAll(/class="([^"]+)"/g)].flatMap(([, all]) => all!.split(" ")).filter(name => name !== "pele"));
    assert.ok(names.size >= 6, [...names].join(" "));
    const css = [styles(), readFileSync(resolve(import.meta.dirname, "../../../src/modules/diagram/styles.css"), "utf8")].join("\n");
    assert.deepEqual([...names].filter(name => new RegExp(`\\.${name}(?![\\w-])`).test(css)), []);
  });

  test("points at the number that is wrong, not at the beginning of its row", { tags: ["diagram.heatmap", "diagram.check"] }, () => {
    const row = "  row X [1, 1, nope]";
    assert.throws(() => parseHeatmap(`heatmap\n  columns [A, B, C]\n${row}`), (error: HeatmapParseError) => error.line === 3 && error.column === row.indexOf("nope") + 1);
  });

  test("rejects malformed heatmaps with line, column, and reason", { tags: ["diagram.heatmap", "diagram.check"] }, () => {
    const cases: readonly [string, boolean, number, RegExp][] = [
      ["graph TD\n  A --> B", true, 1, /heatmap/i],
      ["heatmap\n  columns []\n  row A [1]", true, 2, /column/i],
      ["heatmap\n  columns [  , ]\n  row A [1]", true, 2, /column/i],
      ['heatmap\n  columns ["unclosed]\n  row A [1]', true, 2, /quote/i],
      ["heatmap\n  columns [A, B]\n  row X [1, nope]", true, 3, /number|nope/i],
      ["heatmap\n  columns [A, B]\n  row X [1]", true, 3, /length|column|mismatch/i],
      ["heatmap\n  columns [A]\n  bogus line", true, 3, /bogus/i],
      ["heatmap\n  columns [A]", true, 2, /row/i],
    ];
    for (const [src, requireHeader, expectedLine, pattern] of cases) {
      assert.throws(
        () => parseHeatmap(src, { requireHeader }),
        err => {
          assert.ok(err instanceof HeatmapParseError, String(err));
          assert.equal(err.line, expectedLine, `expected line ${expectedLine}, got ${err.line} for: ${src}`);
          assert.ok(err.column >= 1);
          assert.match(err.message, pattern);
          return true;
        },
      );
    }
  });

  test("renders self-contained SVG in light, dark and print themes without a window, supporting descending scales and extreme numbers", { tags: ["diagram.heatmap", "diagram.theme", "diagram.fit", "diagram.no-trace"] }, () => {
    const descModel = parseHeatmap([
      "heatmap",
      "  title Latency",
      "  columns [Hi, Mid, Lo]",
      "  row Service [10, 5, 0]",
      "  scale 10 --> 0",
      "  colors diverging",
      "  center 5",
    ].join("\n"));

    const light = renderHeatmapSvg(descModel, { theme: "light", width: 480, idPrefix: "hm-light" });
    const dark = renderHeatmapSvg(descModel, { theme: "dark", width: 480, idPrefix: "hm-dark" });
    const paper = renderHeatmapSvg(descModel, { theme: "print", width: 480, idPrefix: "hm-print" });

    assert.match(light.svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.ok(light.width >= 220 && light.height > 60);
    assert.notEqual(light.svg, dark.svg);
    assert.ok(paper.svg.includes('id="hm-print-heat"'));
    assert.ok(light.svg.includes('id="hm-light-heat"'));

    const lightPalette = buildHeatmapPalette(DEFAULT_LIGHT_THEME);
    const fills = [...light.svg.matchAll(/class="orbit-diagrams-heat-cell"[^>]*fill="(#[0-9a-f]{6})"|fill="(#[0-9a-f]{6})"[^>]*class="orbit-diagrams-heat-cell"/g)]
      .map(m => m[1] || m[2]);
    assert.equal(fills.length, 3);
    assert.equal(fills[0], lightPalette.diverging[0]);
    assert.equal(fills[1], lightPalette.diverging[2]);
    assert.equal(fills[2], lightPalette.diverging[4]);

    const darkPalette = buildHeatmapPalette(DEFAULT_DARK_THEME);
    const printPalette = buildHeatmapPalette(PRINT_THEME);
    assert.equal(darkPalette.dark, true);
    assert.equal(printPalette.dark, false);

    const extreme = parseHeatmap("heatmap\n  columns [A, B]\n  row R [1e308, -1e308]");
    const extremeOut = renderHeatmapSvg(extreme, { theme: "light", width: 400, idPrefix: "hm-ext" });
    const extFills = [...extremeOut.svg.matchAll(/fill="(#[0-9a-f]{6})"/g)].map(m => m[1]);
    assert.ok(extFills.length >= 2);
    assert.doesNotMatch(extremeOut.svg, /NaN|undefined/);

    const longCol = "Extremely Long Rightmost Column Label Header Title";
    const rotated = renderHeatmapSvg(
      parseHeatmap(`heatmap\n  columns [C1, "Very Long Column", "${longCol}"]\n  row R1 [1, 2, 3]`),
      { theme: "light", width: 320, idPrefix: "hm-rot" },
    );
    assert.ok(rotated.width > 320);
    assert.ok(rotated.svg.includes(`<title>${longCol}</title>`));
  });
});
