import assert from "node:assert/strict";
import { test } from "node:test";
import type { StillDocument } from "../../../../src/shared/still.ts";
import {
  academicPaperTheme,
  enReportTheme,
  exportWord,
  mergeTheme,
  zhGridTheme,
  zhReportTheme,
} from "../../../../src/modules/export/word/index.ts";
import { collectText, validateDocxPackage, walkXml, type XmlNode } from "./ooxml-validator.ts";

function tinyPng(): Uint8Array {
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
    0x0c, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0xc9, 0xfe, 0x92, 0xef, 0x00, 0x00, 0x00,
    0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

function findAll(root: XmlNode, tag: string): XmlNode[] {
  const hits: XmlNode[] = [];
  walkXml(root, (n) => {
    if (n.tag === tag) hits.push(n);
  });
  return hits;
}

test("Chinese report uses named styles, CJK typography, font fallbacks, TOC, header, footer, and core metadata", async () => {
  const doc: StillDocument = {
    meta: {
      title: "季度研发效能分析报告",
      subtitle: "2026 年第四季度总结",
      author: "林清远",
      date: "2026-12-28",
      language: "zh-CN",
      subject: "研发效能",
      keywords: ["研发", "效能", "报告"],
      summary: "本报告汇总第四季度核心指标、关键架构改造与质量基准结果。",
    },
    blocks: [
      { is: "heading", level: 1, content: "一、执行摘要", id: "exec-summary" },
      {
        is: "paragraph",
        content: [
          { is: "text", text: "第四季度团队交付了 " },
          { is: "text", text: "Orbit 0.1.0", bold: true },
          { is: "text", text: " 核心内核，延迟从 " },
          { is: "text", text: "120ms", code: true },
          { is: "text", text: " 降至 " },
          { is: "text", text: "18ms", highlight: true },
          { is: "text", text: "，并移除旧方案" },
          { is: "text", text: "轮询同步", struck: true },
          { is: "footnote", id: "fn1" },
          { is: "text", text: "。详见" },
          { is: "link", to: "https://example.org/report", runs: [{ is: "text", text: "公开基准" }] },
          { is: "text", text: "或跳转至" },
          { is: "link", to: "exec-summary", internal: true, runs: [{ is: "text", text: "执行摘要" }] },
          { is: "text", text: "。" },
        ],
      },
      { is: "heading", level: 2, content: "1.1 核心指标" },
      {
        is: "numbers",
        items: [
          { value: "99.94%", label: "同步成功率", aside: "环比 +0.12%" },
          { value: "18 ms", label: "中位延迟", aside: "目标 < 30 ms" },
          { value: "42", label: "上线模块" },
        ],
      },
      {
        is: "state",
        label: "审批状态",
        value: "已通过",
        asOf: "2026-12-28",
        tone: "ok",
      },
      { is: "paragraph", content: "统计口径：全部已完成任务，不含已归档草稿（截至 2026-12-28）。", quiet: true },
    ],
    footnotes: [
      {
        id: "fn1",
        blocks: [
          {
            is: "paragraph",
            content: [
              { is: "text", text: "事件驱动模型取代了旧版 " },
              { is: "text", text: "500ms", code: true },
              { is: "text", text: " 定时轮询。" },
            ],
          },
        ],
      },
    ],
  };

  const res = await exportWord(doc, { theme: zhReportTheme });
  assert.equal(res.warnings.length, 0, JSON.stringify(res.warnings));
  const report = validateDocxPackage(res.bytes);
  assert.equal(report.ok, true, report.errors.join("\n"));

  const stylesRoot = report.xml.get("word/styles.xml")!;
  const stylesText = new TextDecoder().decode(report.parts.get("word/styles.xml")!);
  assert.match(stylesText, /<w:kinsoku\/>/);
  assert.match(stylesText, /<w:overflowPunct\/>/);
  assert.match(stylesText, /<w:topLinePunct\/>/);
  assert.match(stylesText, /<w:autoSpaceDE\/>/);
  assert.match(stylesText, /<w:autoSpaceDN\/>/);
  assert.match(stylesText, /w:eastAsia="zh-CN"/);
  assert.match(stylesText, /w:firstLineChars="200"/);

  const heading1 = findAll(stylesRoot, "w:style").find((s) => s.attrs["w:styleId"] === "Heading1");
  assert.ok(heading1, "Heading1 style must exist");
  assert.ok(findAll(heading1, "w:outlineLvl").some((n) => n.attrs["w:val"] === "0"));
  assert.ok(findAll(heading1, "w:keepNext").length > 0);
  assert.ok(findAll(heading1, "w:keepLines").length > 0);
  assert.ok(findAll(heading1, "w:rFonts").some((n) => Boolean(n.attrs["w:eastAsia"]) && Boolean(n.attrs["w:ascii"])));

  const fontTableText = new TextDecoder().decode(report.parts.get("word/fontTable.xml")!);
  assert.match(fontTableText, /w:name="Songti SC"/);
  assert.match(fontTableText, /w:altName w:val="SimSun"/);
  assert.match(fontTableText, /w:name="PingFang SC"/);
  assert.match(fontTableText, /w:altName w:val="Microsoft YaHei"/);
  assert.match(fontTableText, /w:name="Menlo"/);
  assert.match(fontTableText, /w:altName w:val="Consolas"/);

  const settingsText = new TextDecoder().decode(report.parts.get("word/settings.xml")!);
  assert.match(settingsText, /<w:updateFields/);

  const coreText = new TextDecoder().decode(report.parts.get("docProps/core.xml")!);
  assert.match(coreText, /<dc:title>季度研发效能分析报告<\/dc:title>/);
  assert.match(coreText, /<dc:creator>林清远<\/dc:creator>/);

  const docRoot = report.xml.get("word/document.xml")!;
  const body = docRoot.children.find((c) => c.tag === "w:body")!;
  const topParagraphs = body.children.filter((c) => c.tag === "w:p");
  assert.ok(topParagraphs.length > 0);
  for (const p of topParagraphs) {
    const pStyle = findAll(p, "w:pStyle");
    assert.ok(pStyle.length > 0, "Every top-level paragraph must use a named style");
  }

  const docText = new TextDecoder().decode(report.parts.get("word/document.xml")!);
  assert.match(docText, /TOC\s+[^<]*\\o/);
  assert.match(docText, /<w:titlePg\/>/);
  assert.match(docText, /<w:footnoteReference w:id="1"/);

  const headerParts = [...report.parts.keys()].filter((k) => /^word\/header\d+\.xml$/.test(k));
  const footerParts = [...report.parts.keys()].filter((k) => /^word\/footer\d+\.xml$/.test(k));
  assert.ok(headerParts.length > 0, "Header part must exist");
  assert.ok(footerParts.length > 0, "Footer part must exist");
  const allHeaders = headerParts.map((k) => new TextDecoder().decode(report.parts.get(k)!)).join("\n");
  const allFooters = footerParts.map((k) => new TextDecoder().decode(report.parts.get(k)!)).join("\n");
  assert.match(allHeaders, /季度研发效能分析报告/);
  assert.match(allFooters, /PAGE/);
  assert.match(allFooters, /NUMPAGES/);
});

test("English report uses English typography (no first-line indent, en-US language, grid table)", async () => {
  const doc: StillDocument = {
    meta: {
      title: "Architecture Evaluation",
      author: "Alex Chen",
      date: "2026-12-28",
      language: "en-US",
    },
    blocks: [
      { is: "heading", level: 1, content: "Overview" },
      { is: "paragraph", content: "English reports separate paragraphs with vertical space rather than first-line indentation." },
      {
        is: "table",
        head: ["Metric", "Before", "After"],
        align: ["left", "right", "right"],
        rows: [
          ["Cold start", "840 ms", "120 ms"],
          ["Memory", "142 MB", "64 MB"],
        ],
      },
    ],
  };

  const res = await exportWord(doc, { theme: enReportTheme });
  const report = validateDocxPackage(res.bytes);
  assert.equal(report.ok, true, report.errors.join("\n"));

  const stylesText = new TextDecoder().decode(report.parts.get("word/styles.xml")!);
  assert.match(stylesText, /w:val="en-US"/);
  assert.doesNotMatch(stylesText, /w:firstLineChars="200"/);

  const docText = new TextDecoder().decode(report.parts.get("word/document.xml")!);
  assert.match(docText, /<w:tblHeader\/>/);
  assert.match(docText, /<w:cantSplit\/>/);
  assert.match(docText, /<w:insideV w:val="single"/);
});

test("Equations emit native Word OMML and fall back cleanly with warnings when unsupported", async () => {
  const png = tinyPng();
  const doc: StillDocument = {
    meta: { title: "Math Verification", language: "en-US" },
    blocks: [
      {
        is: "paragraph",
        content: [
          { is: "text", text: "Inline Euler identity: " },
          { is: "math", latex: "e^{i\\pi} + 1 = 0" },
          { is: "text", text: " and bad inline: " },
          { is: "math", latex: "\\nonexistentInlineCmd{x}" },
        ],
      },
      { is: "math", latex: "\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}", number: "(1)" },
      { is: "math", latex: "\\sum_{k=1}^{n} k^2 = \\frac{n(n+1)(2n+1)}{6}" },
      { is: "math", latex: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}" },
      { is: "math", latex: "f(x) = \\begin{cases} x^2 & \\text{if } x \\ge 0 \\\\ -x & \\text{otherwise} \\end{cases}" },
      { is: "math", latex: "\\begin{aligned} y &= mx + b \\\\ y' &= m \\end{aligned}", number: "(2)" },
      { is: "math", latex: "\\alpha + \\beta = \\gamma \\tag{3}" },
      {
        is: "math",
        latex: "\\completelyUnknownMacro{a}{b}",
        fallback: { data: { kind: "png", bytes: png }, widthPx: 120, heightPx: 32 },
      },
      { is: "math", latex: "\\anotherUnknownMacro{z}" },
    ],
  };

  const res = await exportWord(doc, { theme: academicPaperTheme });
  const report = validateDocxPackage(res.bytes);
  assert.equal(report.ok, true, report.errors.join("\n"));

  const docRoot = report.xml.get("word/document.xml")!;
  const oMaths = findAll(docRoot, "m:oMath");
  const oMathParas = findAll(docRoot, "m:oMathPara");
  assert.ok(oMaths.length >= 7, "Expected >= 7 m:oMath nodes, got " + oMaths.length);
  assert.ok(oMathParas.length >= 6, "Expected >= 6 m:oMathPara nodes, got " + oMathParas.length);

  const docText = new TextDecoder().decode(report.parts.get("word/document.xml")!);
  assert.match(docText, /m:f>/);
  assert.match(docText, /m:rad>/);
  assert.match(docText, /m:nary>/);
  assert.match(docText, /m:m>/);
  assert.match(docText, /\(1\)/);
  assert.match(docText, /\(2\)/);
  assert.match(docText, /\(3\)/);
  assert.match(docText, /anotherUnknownMacro/);
  assert.match(docText, /nonexistentInlineCmd/);

  const mathWarnings = res.warnings.filter((w) => w.code === "math-fallback");
  assert.equal(mathWarnings.length, 3);
  assert.equal(res.stats.formulaFallbacks, 3);

  const mediaParts = [...report.parts.keys()].filter((k) => k.startsWith("word/media/"));
  assert.equal(mediaParts.length, 1, "Fallback image for unsupported display math must be embedded");
});

test("Tables support three-line borders, row levels, smart CJK widths, colSpan, and wide tables", async () => {
  const doc: StillDocument = {
    meta: { title: "Tables Test", language: "zh-CN" },
    blocks: [
      {
        is: "table",
        caption: "表 1：模块层级与性能预算",
        head: ["模块路径", "说明", "耗时"],
        align: ["left", "left", "right"],
        levels: [0, 1, 2],
        rows: [
          ["kernel", "核心事件总线与调度器，负责协调全部模块的生命周期与消息投递", "4 ms"],
          ["export/word", "将 Still 结构转换为符合 OOXML 规范的原生 Word 文档", "12 ms"],
          ["export/word/math", "LaTeX 公式到 OMML 原生公式树的转换与兜底处理", "3 ms"],
        ],
      },
      {
        is: "table",
        caption: "Table 2: Wide 12-column matrix",
        head: ["ID", "C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8", "C9", "C10", "Notes"],
        align: ["left", "right", "right", "right", "right", "right", "right", "right", "right", "right", "right", "left"],
        rows: [
          ["R1", "10", "20", "30", "40", "50", "60", "70", "80", "90", "100", "Wide row data for landscape layout"],
          ["R2", "11", "21", "31", "41", "51", "61", "71", "81", "91", "101", "Second wide row"],
        ],
      },
    ],
  };

  const res = await exportWord(doc, { theme: zhReportTheme });
  const report = validateDocxPackage(res.bytes);
  assert.equal(report.ok, true, report.errors.join("\n"));

  const docRoot = report.xml.get("word/document.xml")!;
  const tables = findAll(docRoot, "w:tbl");
  assert.equal(tables.length, 2);

  const t1 = tables[0]!;
  const t1Cols = findAll(t1, "w:gridCol").map((c) => Number(c.attrs["w:w"]));
  assert.equal(t1Cols.length, 3);
  assert.ok(t1Cols[1]! > t1Cols[2]!, "Long Chinese prose column must be wider than short numeric column");

  const t1Xml = new TextDecoder().decode(report.parts.get("word/document.xml")!);
  assert.match(t1Xml, /<w:tblHeader\/>/);
  assert.match(t1Xml, /<w:cantSplit\/>/);
  assert.match(t1Xml, /w:orient="landscape"/, "12-column ultra-wide table should get a landscape section");
  const landscapePgSz = findAll(docRoot, "w:pgSz").find((n) => n.attrs["w:orient"] === "landscape");
  assert.ok(landscapePgSz, "Landscape w:pgSz must exist");
  assert.ok(Number(landscapePgSz.attrs["w:w"]) > Number(landscapePgSz.attrs["w:h"]), "Landscape w:pgSz width must exceed height");
});

test("Code highlighting, callouts, nested lists with checkboxes, pictures clamped to text width, and component Still groups", async () => {
  const png = tinyPng();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#2563eb"/></svg>';
  const doc: StillDocument = {
    meta: { title: "Rich Blocks", language: "en-US" },
    blocks: [
      { is: "code", language: "ts", title: "example.ts", code: "export function add(a: number, b: number) {\n  // sum two numbers\n  return a + b;\n}" },
      {
        is: "callout",
        kind: "warning",
        title: "Heads up",
        blocks: [{ is: "paragraph", content: "Never edit generated XML by hand." }],
      },
      {
        is: "quote",
        blocks: [{ is: "paragraph", content: "Good typography is invisible." }],
        attribution: "Beatrice Warde",
      },
      {
        is: "list",
        items: [
          {
            content: "Top unordered item",
            blocks: [
              {
                is: "list",
                ordered: true,
                items: [
                  { content: "Nested ordered step 1" },
                  { content: "Nested ordered step 2" },
                ],
              },
            ],
          },
          { content: "Done task", ticked: true },
          { content: "Pending task", ticked: false },
        ],
      },
      {
        is: "picture",
        data: { kind: "png", bytes: png },
        widthPx: 2400,
        heightPx: 1200,
        says: "Oversized raster figure",
        caption: "Figure 1: Clamped to text width",
      },
      {
        is: "group",
        keepTogether: true,
        label: "Quarterly velocity chart",
        state: "Frozen",
        asOf: "2026-12-28",
        blocks: [
          { is: "title", text: "Velocity Trend" },
          {
            is: "picture",
            data: { kind: "svg", svg },
            widthPx: 800,
            heightPx: 400,
            says: "Velocity bar chart",
            table: {
              head: ["Sprint", "Points"],
              align: ["left", "right"],
              rows: [
                ["S1", "34"],
                ["S2", "42"],
              ],
            },
          },
          { is: "paragraph", content: "Filter: status != archived (2 items omitted)", quiet: true },
        ],
      },
      { is: "rule" },
      { is: "page-break" },
      { is: "paragraph", content: "After page break." },
    ],
  };

  const res = await exportWord(doc, { theme: mergeTheme(zhGridTheme, { cover: { enabled: false }, contents: { enabled: false } }) });
  const report = validateDocxPackage(res.bytes);
  assert.equal(report.ok, true, report.errors.join("\n"));

  const docRoot = report.xml.get("word/document.xml")!;
  const extents = findAll(docRoot, "wp:extent");
  assert.ok(extents.length >= 2);
  const maxAllowedEmu = 6_000_000;
  for (const ext of extents) {
    const cx = Number(ext.attrs["cx"]);
    assert.ok(cx > 0 && cx <= maxAllowedEmu, "Image width exceeds text width limit: " + cx);
  }

  const codeColors = new Set(
    findAll(docRoot, "w:p")
      .filter((p) => findAll(p, "w:pStyle").some((s) => s.attrs["w:val"] === "CodeBlock"))
      .flatMap((p) => findAll(p, "w:color").map((c) => c.attrs["w:val"])),
  );
  assert.ok(codeColors.size >= 3, "Code block should have multiple syntax highlight colors");

  const fullText = collectText(docRoot);
  assert.match(fullText, /Velocity Trend/);
  assert.match(fullText, /Frozen/);
  assert.match(fullText, /2026-12-28/);
  assert.match(fullText, /S2/);
  assert.ok(res.warnings.some((w) => w.code === "svg-without-fallback"));
});

test("Empty document, very long document, and hostile strange input all produce valid OOXML packages", async () => {
  const emptyRes = await exportWord({ meta: {}, blocks: [] });
  const emptyVal = validateDocxPackage(emptyRes.bytes);
  assert.equal(emptyVal.ok, true, emptyVal.errors.join("\n"));

  const evil = "A\x00B\x07C\x08D\x0BE\x0CF\x1FH\uFFFEI\uFFFFJ\uD800K\uDFFFL ]]> <tag attr=\"x\">&amp; 🎉 𠀀 مرحبا";
  const hostileDoc: StillDocument = {
    meta: {
      title: evil,
      author: "Author\x00Name",
      date: "2026-12-28",
      language: "zh-CN",
    },
    blocks: [
      { is: "heading", level: 1, content: evil, id: "dup-id" },
      { is: "heading", level: 2, content: "Duplicate & Long ID", id: "dup-id" },
      { is: "heading", level: 3, content: "Long ID", id: "x".repeat(120) },
      {
        is: "paragraph",
        content: [
          { is: "text", text: evil },
          { is: "link", to: "javascript:alert(1)", runs: [{ is: "text", text: "unsafe link" }] },
          { is: "link", to: "https://example.org/?a=1&b=2#sec", runs: [{ is: "text", text: "safe link" }] },
          { is: "footnote", id: "missing-fn" },
          { is: "footnote", id: "dup-fn" },
        ],
      },
      {
        is: "list",
        items: Array.from({ length: 12 }, (_, i) => ({
          content: "Item " + i + ": " + evil.slice(0, 20),
        })),
      },
      {
        is: "table",
        head: [],
        align: [],
        rows: [[], ["only one cell", "extra cell", "third cell"]],
      },
      {
        is: "picture",
        data: { kind: "png", bytes: new Uint8Array(0) },
        widthPx: 0,
        heightPx: 0,
        says: "Broken empty image",
      },
      { is: "math", latex: "\\frac{1}{" },
    ],
    footnotes: [
      { id: "dup-fn", blocks: [{ is: "paragraph", content: "First definition" }] },
      { id: "dup-fn", blocks: [{ is: "paragraph", content: "Second duplicate definition" }] },
    ],
  };

  const hostileRes = await exportWord(hostileDoc, { theme: zhReportTheme });
  const hostileVal = validateDocxPackage(hostileRes.bytes);
  assert.equal(hostileVal.ok, true, hostileVal.errors.join("\n"));
  assert.ok(hostileRes.warnings.some((w) => w.code === "invalid-url"));
  assert.ok(hostileRes.warnings.some((w) => w.code === "missing-footnote"));
  assert.ok(hostileRes.warnings.some((w) => w.code === "duplicate-footnote"));
  assert.ok(hostileRes.warnings.some((w) => w.code === "empty-image"));
  assert.ok(hostileRes.warnings.some((w) => w.code === "math-fallback"));

  const longBlocks = [];
  for (let i = 1; i <= 40; i++) {
    longBlocks.push({ is: "heading" as const, level: 1 as const, content: "第 " + i + " 章 系统运行与演进记录" });
    for (let p = 0; p < 10; p++) {
      longBlocks.push({
        is: "paragraph" as const,
        content: "第 " + i + " 章第 " + (p + 1) + " 段：在多设备协作场景下，Orbit 通过事件日志与确定性合并算法保证数据一致性，并维持毫秒级响应。",
      });
    }
  }
  const longRes = await exportWord(
    { meta: { title: "超长基准文档", language: "zh-CN" }, blocks: longBlocks },
    { theme: mergeTheme(zhReportTheme, { cover: { enabled: false }, contents: { enabled: false } }) },
  );
  const longVal = validateDocxPackage(longRes.bytes);
  assert.equal(longVal.ok, true, longVal.errors.join("\n"));
  assert.equal(longRes.stats.headings, 40);
});

test("Cover titles break cleanly between words, tables keep two rows together with lining digits and baseline alignment, wide tables carry lead-in headings without blank pages, and math preserves qquad spacing", async () => {
  const autoTitleDoc: StillDocument = {
    meta: {
      title: "星轨协作平台 2026 年度架构演进与效能评估报告",
      language: "zh-CN",
    },
    blocks: [
      { is: "heading", level: 1, content: "章节一" },
      {
        is: "table",
        head: ["模块", "体积", "耗时", "状态"],
        align: ["left", "right", "right", "center"],
        rows: [
          ["kernel", "14 KB", "3.2 ms", "稳定"],
          ["docmodel", "18 KB", "4.8 ms", "稳定"],
          ["component", "22 KB", "2.1 ms", "稳定"],
          ["sync/git", "21 KB", "19.0 ms", "稳定"],
        ],
      },
      { is: "heading", level: 1, content: "宽表章节" },
      { is: "paragraph", content: "本节汇总全年度十二个月的核心指标。" },
      {
        is: "table",
        head: ["ID", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "M9", "M10"],
        align: ["left", "right", "right", "right", "right", "right", "right", "right", "right", "right", "right"],
        rows: [
          ["A", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"],
          ["B", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20"],
        ],
      },
      { is: "math", latex: "x = \\frac{1}{2}, \\qquad y = \\frac{3}{4}", number: "(1)" },
    ],
  };

  const res = await exportWord(autoTitleDoc, { theme: zhReportTheme });
  const report = validateDocxPackage(res.bytes);
  assert.equal(report.ok, true, report.errors.join("\n"));

  const docRoot = report.xml.get("word/document.xml")!;
  const stylesXml = new TextDecoder().decode(report.parts.get("word/styles.xml")!);
  const docXml = new TextDecoder().decode(report.parts.get("word/document.xml")!);

  const coverPara = findAll(docRoot, "w:p").find((p) =>
    findAll(p, "w:pStyle").some((s) => s.attrs["w:val"] === "CoverTitle"),
  );
  assert.ok(coverPara, "CoverTitle paragraph must exist");
  const coverRuns = findAll(coverPara, "w:t").map((t) => t.text);
  assert.equal(coverRuns.length, 2, "Long Chinese cover title should break into 2 balanced lines");
  assert.ok(!coverRuns[0]!.endsWith("效") && !coverRuns[1]!.startsWith("能"), "Cover title must not split inside 效能");

  const manualTitleRes = await exportWord(
    { meta: { title: "Line One\nLine Two", language: "en-US" }, blocks: [{ is: "paragraph", content: "Body" }] },
    { theme: enReportTheme },
  );
  const manualVal = validateDocxPackage(manualTitleRes.bytes);
  assert.equal(manualVal.ok, true, manualVal.errors.join("\n"));
  const headerEntry = [...manualVal.parts.entries()].find(([k]) => /^word\/header\d+\.xml$/.test(k) && new TextDecoder().decode(manualVal.parts.get(k)!).includes("Line One"));
  assert.ok(headerEntry, "Running header should contain collapsed title");
  const headerText = new TextDecoder().decode(headerEntry[1]);
  assert.match(headerText, /Line One Line Two/, "Header should collapse manual newline into a space");

  const tableCellStyle = stylesXml.match(/<w:style[^>]*styleId="TableCell"[\s\S]*?<\/w:style>/)?.[0] ?? "";
  assert.ok(tableCellStyle.length > 0, "TableCell style must exist");
  assert.match(tableCellStyle, /<w:spacing[^>]*w:lineRule="exact"/);
  assert.match(tableCellStyle, /<w:textAlignment w:val="baseline"\/>/);
  assert.match(tableCellStyle, /<w14:numForm w14:val="lining"\/>/);
  assert.match(tableCellStyle, /<w14:numSpacing w14:val="tabular"\/>/);
  assert.doesNotMatch(tableCellStyle, /w:ascii="Georgia"/);

  const tables = findAll(docRoot, "w:tbl");
  const firstDataRows = findAll(tables[0]!, "w:tr").slice(1);
  assert.equal(firstDataRows.length, 4);
  assert.ok(findAll(firstDataRows[0]!, "w:keepNext").length > 0, "Row 0 should keepNext so at least 2 rows start together");
  assert.ok(findAll(firstDataRows[2]!, "w:keepNext").length > 0, "Second-to-last row should keepNext so final row never orphans");
  assert.equal(findAll(firstDataRows[3]!, "w:keepNext").length, 0, "Final row should not force keepNext");

  assert.match(docXml, /<m:nor m:val="1"\/><\/m:rPr><m:t>\u00A0\u00A0\u00A0\u00A0<\/m:t>/, "qquad should emit normal-text non-breaking spaces");

  const leadWideRes = await exportWord(
    {
      meta: { language: "en-US" },
      blocks: [
        { is: "heading", level: 1, content: "Wide Metrics" },
        { is: "paragraph", content: "Summary table across twelve months." },
        {
          is: "table",
          head: ["ID", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "M9", "M10"],
          align: ["left", "right", "right", "right", "right", "right", "right", "right", "right", "right", "right"],
          rows: [["A", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]],
        },
      ],
    },
    { theme: mergeTheme(enReportTheme, { cover: { enabled: false }, contents: { enabled: false } }) },
  );
  const leadWideVal = validateDocxPackage(leadWideRes.bytes);
  assert.equal(leadWideVal.ok, true, leadWideVal.errors.join("\n"));
  const leadWideRoot = leadWideVal.xml.get("word/document.xml")!;
  const sectPrs = findAll(leadWideRoot, "w:sectPr");
  assert.equal(sectPrs.length, 1, "Leading heading + wide table should produce a single landscape section with zero blank portrait page");
  assert.equal(findAll(sectPrs[0]!, "w:pgSz")[0]!.attrs["w:orient"], "landscape");
});
