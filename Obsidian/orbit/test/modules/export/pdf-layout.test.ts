import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { cjkFallbackFonts, fontList } from "../../../src/modules/export/pdf/fonts.ts";
import {
  BASE_CSS,
  computeGeometry,
  fitZoom,
  parsePageRange,
  rewriteCssText,
  tplContent,
} from "../../../src/modules/export/pdf/layout.ts";
import { DEFAULT_SETTINGS, PAPER } from "../../../src/modules/export/pdf/settings.ts";

describe("PDF layout geometry, ranges, fonts, templates and print CSS repairs", () => {
  it("computes paper geometry for all 7 standard sizes, landscape, custom size, single page and margins", { tags: ["export.pdf-paper"] }, () => {
    assert.equal(Object.keys(PAPER).length, 7);
    const a4 = computeGeometry({ ...DEFAULT_SETTINGS }, 700);
    assert.deepEqual([a4.width, a4.height, a4.top, a4.right, a4.bottom, a4.left, a4.scale], [210, 297, 20, 18, 20, 18, 1]);

    const landscape = computeGeometry({ ...DEFAULT_SETTINGS, pageSize: "Letter", landscape: true }, 700);
    assert.deepEqual([landscape.width, landscape.height], [279.4, 215.9]);

    const custom = computeGeometry({ ...DEFAULT_SETTINGS, pageSize: "Custom", customWidth: 150, customHeight: 220, landscape: true }, 700);
    assert.deepEqual([custom.width, custom.height], [150, 220]);

    const matched = computeGeometry({ ...DEFAULT_SETTINGS, zoomMode: "match" }, 700);
    assert.ok(Math.abs(matched.layoutWidth - 700) < 0.01);

    const clamped = computeGeometry({ ...DEFAULT_SETTINGS, margin: "custom", marginLeft: 999, marginRight: 999 }, 700);
    assert.equal(clamped.left, 95);
    assert.equal(clamped.right, 95);
  });

  it("shrinks wide content iteratively until it fits without dropping below 0.2", { tags: ["export.pdf-paper"] }, () => {
    const tried: number[] = [];
    const widthAt = (zoom: number) => {
      tried.push(zoom);
      return 1786 * zoom * (1 + (1 - zoom) / 40) + 21 * (1 - zoom);
    };
    const zoom = fitZoom(657, widthAt);
    assert.ok(widthAt(zoom) <= 657 && widthAt(zoom) > 640);
    assert.equal(tried.at(-3), zoom);
    assert.equal(fitZoom(657, () => 90_000), 0.2);
  });

  it("parses page ranges including open-ended ranges and Chinese IME full-width digits and separators", () => {
    assert.deepEqual(parsePageRange("3-", 0), { ok: true, ranges: [[3, Infinity]], text: "3-", count: 0 });
    assert.deepEqual(parsePageRange("3-", 10), { ok: true, ranges: [[3, 10]], text: "3-10", count: 8 });
    assert.deepEqual(parsePageRange("1-", 5), { ok: true, ranges: [], text: "", count: 5 });
    assert.equal(parsePageRange("12-", 10).ok, false);
    for (const typed of ["２－３，５", "2～3、5", "2到3；5", "2–3, 5"]) {
      assert.equal(parsePageRange(typed, 9).text, "2-3, 5", typed);
    }
  });

  it("quotes custom font names safely and picks CJK fallbacks on macOS", { tags: ["export.pdf-fonts"] }, () => {
    assert.equal(cjkFallbackFonts("M+ 1p", true), '"M+ 1p"');
    assert.equal(fontList('Lato 2.0, \'Songti SC\', "PingFang SC", serif'), '"Lato 2.0", \'Songti SC\', "PingFang SC", serif');
    assert.equal(fontList('"Half typed; }'), '"Half typed"');
    assert.equal(fontList(" , "), "");
    assert.match(cjkFallbackFonts("", true, ["ja-JP"]), /^"Hiragino Sans"/);
    assert.equal(cjkFallbackFonts("", false, ["zh-CN"]), "");
  });

  it("prefers an installed Chinese font on Windows and Linux, with a custom font first", { tags: ["export.pdf-fonts"] }, () => {
    const display = (...names: string[]) => {
      const context = {
        font: "",
        measureText() {
          return { width: names.some(name => this.font.includes('"' + name + '"')) ? 90 : 100 };
        },
      };
      return { createElement: () => ({ getContext: () => context }) } as unknown as Document;
    };
    const windows = display("Microsoft YaHei", "SimSun");
    const linux = display("Noto Sans CJK SC", "Noto Serif CJK SC");
    assert.equal(cjkFallbackFonts("", false, ["zh-CN"], windows), '"Microsoft YaHei", "SimSun"');
    assert.equal(cjkFallbackFonts("", false, ["en"], linux), '"Noto Sans CJK SC", "Noto Serif CJK SC"');
    assert.equal(cjkFallbackFonts("My Font", false, ["zh-CN"], linux), '"My Font", "Noto Sans CJK SC", "Noto Serif CJK SC"');
    assert.equal(cjkFallbackFonts("SimSun", false, ["zh-CN"], windows), '"SimSun", "Microsoft YaHei"');
  });

  it("renders header and footer templates with title, date, time, vault, page and pages counters", { tags: ["export.pdf-header"] }, () => {
    const vars = { title: "Demo", date: "2026-12-29", time: "03:00", vault: "Main" };
    assert.equal(tplContent("{{title}} · {{page}} / {{pages}}", vars), '"Demo" " · " counter(page) " / " counter(pages)');
    assert.equal(tplContent("{{date}} {{vault}}", vars), '"2026-12-29" " " "Main"');
    assert.equal(tplContent("   ", vars), null);
  });

  it("rewrites @media screen to all and strips @media print unless keepPrint is enabled", () => {
    const css = "@media screen { .a { color: red; } } @media print { .b { display: none; } }";
    const withoutPrint = rewriteCssText(css, false);
    assert.match(withoutPrint, /@media all\{/);
    assert.doesNotMatch(withoutPrint, /\.b/);
    const withPrint = rewriteCssText(css, true);
    assert.match(withPrint, /@media print\{/);
    assert.match(withPrint, /\.b/);
  });

  it("hides failed link card Retry buttons and prevents orphaned embedded note titles in BASE_CSS (survey rows 7 and 8)", () => {
    assert.match(BASE_CSS, /\.orbit-card__retry/);
    assert.match(BASE_CSS, /\.tweet-card__retry/);
    assert.match(BASE_CSS, /\.markdown-embed-title\)\{break-after:avoid/);
    assert.match(BASE_CSS, /\.markdown-embed-title\).*break-inside:avoid/);
  });
});
