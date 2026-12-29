import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { isStillCellObject, stillTextToPlain, type Still, type StillDocument } from "../../../src/shared/still.ts";
import { exportWord } from "../../../src/modules/export/word/index.ts";
import { fromNote, type ExportOmission, type NoteExportWays } from "../../../src/modules/export/note.ts";
import { collectText, validateDocxPackage, walkXml, type XmlNode } from "./word/ooxml-validator.ts";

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

function allStillText(doc: StillDocument): string {
  const parts: string[] = [];
  const walk = (blocks: readonly Still[]) => {
    for (const b of blocks) {
      if (b.is === "title") parts.push(b.text);
      else if (b.is === "heading" || b.is === "paragraph") parts.push(stillTextToPlain(b.content));
      else if (b.is === "list") {
        for (const it of b.items) {
          parts.push(stillTextToPlain(it.content));
          if (it.blocks) walk(it.blocks);
        }
      } else if (b.is === "table") {
        for (const c of b.head) parts.push(isStillCellObject(c) ? stillTextToPlain(c.content) : stillTextToPlain(c));
        for (const row of b.rows) {
          for (const c of row) parts.push(isStillCellObject(c) ? stillTextToPlain(c.content) : stillTextToPlain(c));
        }
      } else if (b.is === "quote") {
        walk(b.blocks);
        if (b.attribution) parts.push(stillTextToPlain(b.attribution));
      } else if (b.is === "callout") {
        if (b.title) parts.push(stillTextToPlain(b.title));
        walk(b.blocks);
      } else if (b.is === "code") parts.push(b.code);
      else if (b.is === "math") parts.push(b.latex);
      else if (b.is === "picture") {
        parts.push(b.says);
        if (b.caption) parts.push(stillTextToPlain(b.caption));
      } else if (b.is === "state") parts.push(b.label, b.value, b.asOf ?? "");
      else if (b.is === "numbers") {
        for (const n of b.items) parts.push(n.value, n.label, n.aside ?? "");
      } else if (b.is === "group") {
        if (b.label) parts.push(b.label);
        walk(b.blocks);
      }
    }
  };
  walk(doc.blocks);
  for (const fn of doc.footnotes ?? []) walk(fn.blocks);
  return parts.join("\n");
}

function findOmission(omissions: readonly ExportOmission[], kind: ExportOmission["kind"]): ExportOmission | undefined {
  return omissions.find(o => o.kind === kind);
}

describe("fromNote(tree, ways)", () => {
  it("extracts title, author, date, summary and language from properties and omits private properties from body", async () => {
    const md = [
      "---",
      "title: 季度项目复盘",
      "subtitle: 2026 第四季度",
      "author:",
      "  - 林清远",
      "  - 陈致远",
      "date: 2026-12-29",
      "summary: 汇总核心交付与质量指标。",
      "secret_internal_token: TOP_SECRET_999",
      "---",
      "",
      "# 季度项目复盘",
      "",
      "## 一、背景",
      "",
      "正文内容。",
    ].join("\n");

    const res = await fromNote(parse(md), { today: () => "2026-12-28" });
    assert.equal(res.doc.meta.title, "季度项目复盘");
    assert.equal(res.doc.meta.subtitle, "2026 第四季度");
    assert.equal(res.doc.meta.author, "林清远、陈致远");
    assert.equal(res.doc.meta.date, "2026-12-29");
    assert.equal(res.doc.meta.summary, "汇总核心交付与质量指标。");
    assert.equal(res.doc.meta.language, "zh-CN");

    const headings = res.doc.blocks.filter(b => b.is === "heading");
    assert.equal(headings.length, 1);
    assert.equal(stillTextToPlain(headings[0]!.content), "一、背景");

    const serialized = JSON.stringify(res.doc);
    assert.ok(!serialized.includes("TOP_SECRET_999"), "private frontmatter field must not leak");
    assert.ok(!serialized.includes("secret_internal_token"));

    const propOmission = findOmission(res.omissions, "properties");
    assert.ok(propOmission);
    assert.equal(propOmission.count, 6);
    assert.match(propOmission.message.zh, /属性/);
    assert.match(propOmission.message.en, /properties/i);
  });

  it("converts headings, nested marks, lists with levels/numbers/boxes, tables with alignment, quotes, callouts, code, formulas, pictures, footnotes, rules, and links", async () => {
    const png = tinyPng();
    const md = [
      "# Main Heading",
      "",
      "Text with **bold**, *italic*, ***both***, ~~struck~~, ==highlight==, `inline code`, <u>under</u>, x<sup>2</sup>, H<sub>2</sub>O, and $e^{i\\pi}+1=0$.",
      "",
      "See [External](https://example.org/spec \"Spec\"), [Ref Link][r1], bare https://example.org/bare, same-note [[#Tables]], and footnote[^1] plus inline^[Inline note text].",
      "",
      "[r1]: https://example.org/ref \"Reference\"",
      "",
      "- Top bullet",
      "  - Nested bullet",
      "    1. Deep ordered",
      "    2. Second ordered",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "## Tables",
      "",
      "| Metric | Score | Notes |",
      "| :--- | :---: | ---: |",
      "| Latency | **18 ms** | ==Fast== |",
      "| Errors | `0` | Clean |",
      "",
      "> A quoted line",
      "> continued cleanly.",
      "",
      "> [!tip]- Helpful **Tip**",
      "> Body inside callout with `code`.",
      "",
      "```ts",
      "export const answer = 42;",
      "```",
      "",
      "$$",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "$$",
      "",
      "![[chart.png|Architecture Diagram|360]]",
      "",
      "![Diagram|240x120](assets/mini.png)",
      "",
      "---",
      "",
      "[^1]: Footnote body with [link](https://example.org/fn).",
    ].join("\n");

    const requestedPictures: { target: string; width?: number; height?: number }[] = [];
    const ways: NoteExportWays = {
      title: "Fallback Title",
      today: () => "2026-12-29",
      picture: ref => {
        requestedPictures.push({
          target: ref.target,
          ...(ref.width !== undefined ? { width: ref.width } : {}),
          ...(ref.height !== undefined ? { height: ref.height } : {}),
        });
        return { data: { kind: "png", bytes: png }, width: 720, height: 360, says: ref.alt || ref.target };
      },
    };

    const { doc, omissions } = await fromNote(parse(md), ways);
    assert.equal(doc.meta.language, "en-US");
    assert.equal(doc.meta.date, "2026-12-29");
    assert.equal(omissions.length, 0);

    const h1 = doc.blocks.find((b): b is Extract<Still, { is: "heading" }> => b.is === "heading" && b.level === 1);
    const h2 = doc.blocks.find((b): b is Extract<Still, { is: "heading" }> => b.is === "heading" && b.level === 2);
    assert.ok(h1 && h2 && h2.id);

    const firstPara = doc.blocks.find(b => b.is === "paragraph");
    assert.ok(firstPara && firstPara.is === "paragraph" && Array.isArray(firstPara.content));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.bold && r.text === "bold"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.italic && r.text === "italic"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.bold && r.italic && r.text === "both"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.struck && r.text === "struck"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.highlight && r.text === "highlight"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.code && r.text === "inline code"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.underline && r.text === "under"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.sup && r.text === "2"));
    assert.ok(firstPara.content.some(r => r.is === "text" && r.sub && r.text === "2"));
    assert.ok(firstPara.content.some(r => r.is === "math" && r.latex === "e^{i\\pi}+1=0"));

    const linkPara = doc.blocks.filter(b => b.is === "paragraph")[1]!;
    assert.ok(linkPara.is === "paragraph" && Array.isArray(linkPara.content));
    assert.ok(linkPara.content.some(r => r.is === "link" && r.to === "https://example.org/spec" && !r.internal));
    assert.ok(linkPara.content.some(r => r.is === "link" && r.to === "https://example.org/ref"));
    assert.ok(linkPara.content.some(r => r.is === "link" && r.to === "https://example.org/bare"));
    assert.ok(linkPara.content.some(r => r.is === "link" && r.internal && r.to === h2.id));
    assert.equal(linkPara.content.filter(r => r.is === "footnote").length, 2);

    const list = doc.blocks.find(b => b.is === "list");
    assert.ok(list && list.is === "list" && !list.ordered);
    assert.equal(list.items.length, 3);
    assert.deepEqual(
      list.items.map(it => it.ticked),
      [undefined, true, false],
    );
    const sub1 = list.items[0]!.blocks?.[0];
    assert.ok(sub1 && sub1.is === "list" && !sub1.ordered && sub1.items.length === 1);
    const sub2 = sub1.items[0]!.blocks?.[0];
    assert.ok(sub2 && sub2.is === "list" && sub2.ordered && sub2.items.length === 2);

    const table = doc.blocks.find(b => b.is === "table");
    assert.ok(table && table.is === "table");
    assert.deepEqual(table.align, ["left", "center", "right"]);
    assert.equal(table.head.length, 3);
    assert.equal(table.rows.length, 2);

    const quote = doc.blocks.find(b => b.is === "quote");
    assert.ok(quote && quote.is === "quote");
    assert.ok(!stillTextToPlain((quote.blocks[0] as Extract<Still, { is: "paragraph" }>).content).includes(">"));

    const callout = doc.blocks.find(b => b.is === "callout");
    assert.ok(callout && callout.is === "callout");
    assert.equal(callout.kind, "tip");
    assert.equal(callout.folded, true);
    assert.equal(stillTextToPlain(callout.title!), "Helpful Tip");

    const code = doc.blocks.find(b => b.is === "code");
    assert.ok(code && code.is === "code");
    assert.equal(code.language, "ts");
    assert.equal(code.code, "export const answer = 42;");

    const math = doc.blocks.find(b => b.is === "math");
    assert.ok(math && math.is === "math");
    assert.ok(math.latex.includes("\\int_0^1"));

    const pics = doc.blocks.filter(b => b.is === "picture");
    assert.equal(pics.length, 2);
    assert.equal(pics[0]!.widthPx, 360);
    assert.equal(pics[0]!.heightPx, 180);
    assert.equal(stillTextToPlain(pics[0]!.caption!), "Architecture Diagram");
    assert.equal(pics[1]!.widthPx, 240);
    assert.equal(pics[1]!.heightPx, 120);
    assert.deepEqual(requestedPictures, [
      { target: "chart.png", width: 360 },
      { target: "assets/mini.png", width: 240, height: 120 },
    ]);

    assert.ok(doc.blocks.some(b => b.is === "rule"));
    assert.equal(doc.footnotes?.length, 2);
  });

  it("strips all private comments, HTML comments, ^ids, Orbit hidden marks, and vault paths and lists omissions", async () => {
    const md = [
      "---",
      "private_note: DO_NOT_SHOW_FRONTMATTER",
      "---",
      "",
      "%%",
      "SECRET_BLOCK_COMMENT",
      "%%",
      "",
      "Visible paragraph %%SECRET_INLINE_COMMENT%% with <!-- SECRET_HTML_COMMENT --> and <!-- orbit-id:SECRET_ORBIT_ID --> end. ^secret-block-id",
      "",
      "<!-- orbit-task:{\"id\":\"SECRET_TASK_JSON\"} -->",
      "- [ ] Task line ^orbit-task-99",
      "",
      "Links to [[PrivateFolder/SecretTarget]], [[Hidden/Doc|Public Label]], [Local](folder/secret.md), and obsidian://open?vault=MyPrivateVault&file=Secret.",
      "",
      "Standalone block id:",
      "",
      "^standalone-secret-id",
    ].join("\n");

    const { doc, omissions } = await fromNote(parse(md));
    const full = allStillText(doc);
    const json = JSON.stringify(doc);

    for (const leaked of [
      "DO_NOT_SHOW_FRONTMATTER",
      "SECRET_BLOCK_COMMENT",
      "SECRET_INLINE_COMMENT",
      "SECRET_HTML_COMMENT",
      "SECRET_ORBIT_ID",
      "SECRET_TASK_JSON",
      "secret-block-id",
      "orbit-task-99",
      "standalone-secret-id",
      "PrivateFolder",
      "Hidden/Doc",
      "folder/secret.md",
      "MyPrivateVault",
      "obsidian://",
      "%%",
      "<!--",
    ]) {
      assert.ok(!json.includes(leaked), "leaked private text: " + leaked);
    }

    assert.ok(full.includes("SecretTarget"));
    assert.ok(full.includes("Public Label"));
    assert.ok(full.includes("Local"));

    assert.ok(findOmission(omissions, "properties"));
    assert.ok(findOmission(omissions, "comment"));
    assert.ok(findOmission(omissions, "html-comment"));
    assert.ok(findOmission(omissions, "orbit-mark"));
    assert.ok(findOmission(omissions, "block-id"));
    assert.ok(findOmission(omissions, "vault-link"));
    for (const o of omissions) {
      assert.ok(o.message.zh.length > 0 && o.message.en.length > 0);
      assert.ok(o.count >= 1);
    }
  });

  it("resolves note, section, and block embeds through ways while bounding depth and cycles", async () => {
    const notes: Record<string, string> = {
      "root.md": [
        "# Root",
        "",
        "![[child#Target Section]]",
        "",
        "![[child#^cited-line]]",
        "",
        "![[cycleA]]",
        "",
        "![[deep1]]",
        "",
        "![[missing-note]]",
      ].join("\n"),
      "child.md": [
        "# Intro",
        "Ignored intro.",
        "",
        "## Target Section",
        "Included section paragraph.",
        "",
        "## Other Section",
        "Cited fact line. ^cited-line",
      ].join("\n"),
      "cycleA.md": "From A\n\n![[cycleB]]",
      "cycleB.md": "From B\n\n![[cycleA]]",
      "deep1.md": "Level 1\n\n![[deep2]]",
      "deep2.md": "Level 2\n\n![[deep3]]",
      "deep3.md": "Level 3 should be cut",
    };

    const { doc, omissions } = await fromNote(parse(notes["root.md"]!), {
      path: "root.md",
      maxEmbedDepth: 2,
      note: ref => {
        const key = ref.target + ".md";
        const content = notes[key];
        if (!content) return null;
        return { key, title: ref.target, tree: parse(content) };
      },
    });

    const text = allStillText(doc);
    assert.ok(text.includes("Included section paragraph."));
    assert.ok(!text.includes("Ignored intro."));
    assert.ok(text.includes("Cited fact line."));
    assert.ok(text.includes("From A"));
    assert.ok(text.includes("From B"));
    assert.ok(text.includes("Level 1"));
    assert.ok(text.includes("Level 2"));
    assert.ok(!text.includes("Level 3 should be cut"));

    assert.ok(findOmission(omissions, "embed-cycle"));
    assert.ok(findOmission(omissions, "embed-depth"));
    assert.ok(findOmission(omissions, "embed-missing"));
  });

  it("resolves diagrams, heatmaps and orbit blocks through ways and records fallbacks when unavailable", async () => {
    const png = tinyPng();
    const md = [
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```heatmap",
      "columns [Mon, Tue]",
      "row Pier [1, 2]",
      "```",
      "",
      "```orbit",
      "tasks: Sprint 24",
      "```",
    ].join("\n");

    const resolved = await fromNote(parse(md), {
      diagram: language => ({ data: { kind: "png", bytes: png }, width: 400, height: 200, says: language === "heatmap" ? "Week" : "Flowchart" }),
      orbit: () => [{ is: "state", label: "Sprint 24", value: "3/4 done", tone: "ok" }],
    });
    assert.equal(resolved.omissions.length, 0);
    assert.deepEqual(resolved.doc.blocks.flatMap(b => b.is === "picture" ? b.says : []), ["Flowchart", "Week"]);
    assert.ok(resolved.doc.blocks.some(b => b.is === "state" && b.label === "Sprint 24"));

    const fallback = await fromNote(parse(md));
    assert.equal(findOmission(fallback.omissions, "diagram-fallback")?.count, 2);
    assert.ok(findOmission(fallback.omissions, "orbit-block-fallback"));
    assert.deepEqual(fallback.doc.blocks.flatMap(b => b.is === "code" ? b.language : []), ["mermaid", "heatmap"]);
    assert.ok(!allStillText(fallback.doc).includes("tasks: Sprint 24"));
  });

  it("round-trips a rich note through exportWord and verifies the written .docx package", async () => {
    const png = tinyPng();
    const md = [
      "---",
      "title: 端到端导出验证",
      "author: 测试作者",
      "date: 2026-12-29",
      "secret_key: NEVER_IN_DOCX",
      "---",
      "",
      "## 概述",
      "",
      "这是一段包含 **加粗**、==高亮==、$a^2 + b^2 = c^2$ 和脚注[^1] 的正文。%%NEVER_IN_DOCX_COMMENT%% ^hidden-id",
      "",
      "| 项目 | 数值 |",
      "| --- | ---: |",
      "| 吞吐 | 1,240 |",
      "",
      "![[diagram.png|示例图|320]]",
      "",
      "[^1]: 脚注说明文字。",
    ].join("\n");

    const { doc, omissions } = await fromNote(parse(md), {
      picture: () => ({ data: { kind: "png", bytes: png }, width: 640, height: 320, says: "示例图" }),
    });
    assert.ok(omissions.length >= 3);

    const exported = await exportWord(doc);
    const validated = validateDocxPackage(exported.bytes);
    assert.deepEqual(validated.errors, []);

    const documentXml = validated.xml.get("word/document.xml")!;
    assert.ok(documentXml);
    const docXmlText = collectText(documentXml);
    assert.ok(docXmlText.includes("端到端导出验证"));
    assert.ok(docXmlText.includes("吞吐"));
    assert.ok(docXmlText.includes("示例图"));
    assert.ok(!docXmlText.includes("NEVER_IN_DOCX"));
    assert.ok(!docXmlText.includes("NEVER_IN_DOCX_COMMENT"));
    assert.ok(!docXmlText.includes("hidden-id"));

    const maths: XmlNode[] = [];
    walkXml(documentXml, n => {
      if (n.tag === "m:oMath") maths.push(n);
    });
    assert.ok(maths.length >= 1, "expected native OMML formula in exported docx");
    assert.ok(validated.xml.get("word/footnotes.xml"), "expected footnotes part in exported docx");
  });

  it("handles randomized Obsidian notes without throwing or leaking private sentinels", async () => {
    let seed = 20261229;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;

    const fragments = [
      "# Heading %i ^id-%i",
      "Paragraph **bold** *em* ==mark== ~~del~~ `code` $x_%i$ %%PRIV_CMT_%i%% <!-- PRIV_HTML_%i -->",
      "- item A\n  - [x] nested done\n  - [ ] nested open ^task-%i",
      "| A | B |\n| --- | ---: |\n| %i | **ok** |",
      "> [!note] Callout %i\n> Line 1\n> Line 2 <!-- orbit-id:PRIV_ORBIT_%i -->",
      "```js\nconst x = %i;\n```",
      "$$\\sum_{k=1}^{%i} k$$",
      "Link [[SecretDir_%i/Page_%i|Visible_%i]] and [ext](https://example.org/%i)",
      "Footnote ref[^fn%i].\n\n[^fn%i]: Note %i.",
      "---",
    ];

    const started = performance.now();
    for (let n = 0; n < 80; n++) {
      const count = 4 + Math.floor(rand() * 8);
      const lines = ["---", "title: Fuzz " + n, "secret: PRIV_PROP_" + n, "---", ""];
      for (let k = 0; k < count; k++) {
        lines.push(pick(fragments).replaceAll("%i", String(n * 100 + k)), "");
      }
      const res = await fromNote(parse(lines.join("\n")));
      const dump = JSON.stringify(res.doc);
      assert.ok(!dump.includes("PRIV_CMT_"));
      assert.ok(!dump.includes("PRIV_HTML_"));
      assert.ok(!dump.includes("PRIV_ORBIT_"));
      assert.ok(!dump.includes("PRIV_PROP_"));
      assert.ok(!dump.includes("SecretDir_"));
    }
    assert.ok(performance.now() - started < 10_000, "random fuzzing must stay fast");
  });

  it("handles setext headings, single-line display formulas, hard breaks, escapes, self-embeds, inline images, and multi-block list items", async () => {
    const png = tinyPng();
    const md = [
      "Setext Title",
      "============",
      "",
      "Line one\\",
      "Line two  ",
      "Line three<br>Line four with \\*literal\\* and \\$5.",
      "",
      "$$E = mc^2$$",
      "",
      "Inline icon ![[icon.png|24]] inside text.",
      "",
      "5. Fifth item",
      "",
      "   ```py",
      "   print(5)",
      "   ```",
      "",
      "6. Sixth item",
      "",
      "## Reusable",
      "Shared paragraph.",
      "",
      "## Consumer",
      "![[#Reusable]]",
    ].join("\n");

    const { doc, omissions } = await fromNote(parse(md), {
      path: "self.md",
      picture: () => ({ data: { kind: "png", bytes: png }, width: 48, height: 48, says: "icon" }),
    });
    assert.equal(omissions.length, 0);

    const h1 = doc.blocks.find((b): b is Extract<Still, { is: "heading" }> => b.is === "heading" && b.level === 1);
    assert.ok(h1 && stillTextToPlain(h1.content) === "Setext Title");

    const breakPara = doc.blocks.find((b): b is Extract<Still, { is: "paragraph" }> => b.is === "paragraph");
    assert.ok(breakPara && Array.isArray(breakPara.content));
    assert.equal(breakPara.content.filter(r => r.is === "break").length, 3);
    const plain = stillTextToPlain(breakPara.content);
    assert.ok(plain.includes("*literal*"));
    assert.ok(plain.includes("$5."));

    const displayMath = doc.blocks.find((b): b is Extract<Still, { is: "math" }> => b.is === "math");
    assert.ok(displayMath && displayMath.latex === "E = mc^2");

    const inlineImgPara = doc.blocks.find(
      (b): b is Extract<Still, { is: "paragraph" }> =>
        b.is === "paragraph" && Array.isArray(b.content) && b.content.some(r => r.is === "picture"),
    );
    assert.ok(inlineImgPara && Array.isArray(inlineImgPara.content));
    const imgRun = inlineImgPara.content.find(r => r.is === "picture")!;
    assert.equal(imgRun.is, "picture");
    assert.equal(imgRun.widthPx, 24);
    assert.equal(imgRun.heightPx, 24);

    const firstList = doc.blocks.find((b): b is Extract<Still, { is: "list" }> => b.is === "list");
    assert.ok(firstList && firstList.ordered && firstList.start === 5 && firstList.items.length === 2);
    assert.ok(firstList.items[0]!.blocks?.some(b => b.is === "code" && b.language === "py"));

    const text = allStillText(doc);
    assert.equal(text.split("Shared paragraph.").length - 1, 2);
  });

  it("never leaks vault name from empty-label links to obsidian:// or file://", async () => {
    const md = [
      "Single file: [](obsidian://open?vault=TopSecretVaultName&file=SingleFile.md).",
      "Vault only: [](obsidian://open?vault=AnotherSecretVault).",
      "Subfolder: [](obsidian://open?vault=TopSecretVaultName&file=Private%2FSub%2FReport.md).",
    ].join("\n\n");
    const { doc, omissions } = await fromNote(parse(md));
    const text = allStillText(doc);
    assert.ok(!text.includes("TopSecretVaultName"), text);
    assert.ok(!text.includes("AnotherSecretVault"), text);
    assert.ok(!text.includes("open?vault="), text);
    assert.ok(!text.includes("Private/Sub"), text);
    assert.ok(text.includes("SingleFile"), text);
    assert.ok(text.includes("Report"), text);
    assert.equal(findOmission(omissions, "vault-link")?.count, 3);
  });

  it("embeds a heading and its section when the heading sits inside a blockquote or callout", async () => {
    const quoted = [
      "> ## Quoted Heading",
      ">",
      "> Quoted body paragraph.",
      ">",
      "> ### Nested Sub",
      ">",
      "> Nested body.",
      ">",
      "> ## Sibling Heading",
      ">",
      "> Must not appear.",
    ].join("\n");
    const callout = [
      "> [!note] Outer",
      "> ## Callout Heading",
      ">",
      "> Callout body.",
    ].join("\n");
    const { doc, omissions } = await fromNote(
      parse("![[Quoted#Quoted Heading]]\n\n![[Callout#Callout Heading]]"),
      {
        note: ref => {
          if (ref.target === "Quoted") return { key: "Quoted.md", title: "Quoted", tree: parse(quoted) };
          if (ref.target === "Callout") return { key: "Callout.md", title: "Callout", tree: parse(callout) };
          return null;
        },
      },
    );
    const text = allStillText(doc);
    assert.ok(text.includes("Quoted Heading"), text);
    assert.ok(text.includes("Quoted body paragraph."), text);
    assert.ok(text.includes("Nested body."), text);
    assert.ok(!text.includes("Sibling Heading"), text);
    assert.ok(!text.includes("Must not appear."), text);
    assert.ok(text.includes("Callout Heading"), text);
    assert.ok(text.includes("Callout body."), text);
    assert.equal(findOmission(omissions, "embed-missing"), undefined);
  });

  it("keeps footnotes in first-reference document order when named and inline footnotes are mixed", async () => {
    const md = [
      "First[^1], then inline^[Inline footnote body], then second[^2], and repeat[^1].",
      "",
      "[^2]: Second named body.",
      "[^1]: First named body.",
    ].join("\n");
    const { doc } = await fromNote(parse(md));
    assert.deepEqual(
      (doc.footnotes ?? []).map(fn => fn.id),
      ["1", "inline-1", "2"],
    );
    const exported = await exportWord(doc);
    const validated = validateDocxPackage(exported.bytes);
    assert.deepEqual(validated.errors, []);
    const refIds: string[] = [];
    walkXml(validated.xml.get("word/document.xml")!, node => {
      if (node.tag === "w:footnoteReference" && node.attrs["w:id"]) refIds.push(node.attrs["w:id"]!);
    });
    assert.deepEqual(refIds, ["1", "2", "3", "1"]);
    const fnBodies: string[] = [];
    walkXml(validated.xml.get("word/footnotes.xml")!, node => {
      if (node.tag === "w:footnote" && Number(node.attrs["w:id"]) >= 1) fnBodies.push(collectText(node).trim());
    });
    assert.deepEqual(fnBodies, ["First named body.", "Inline footnote body", "Second named body."]);
  });

  it("reads YAML frontmatter through the shared markdown YAML parser and stays safe on malformed YAML", async () => {
    const md = [
      "---",
      "title: \"Quarter: 2026\"",
      "author: [\"Lin, Qingyuan\", \"Chen, Zhiyuan\"]",
      "summary: >",
      "  Folded summary",
      "  across lines.",
      "language: en-US",
      "---",
      "",
      "Body text.",
    ].join("\n");
    const res = await fromNote(parse(md));
    assert.equal(res.doc.meta.title, "Quarter: 2026");
    assert.equal(res.doc.meta.author, "Lin, Qingyuan, Chen, Zhiyuan");
    assert.equal(res.doc.meta.summary, "Folded summary across lines.");

    const broken = await fromNote(parse("---\ntitle: [unclosed\n---\n\nFallback body.\n"), { title: "Safe Title" });
    assert.equal(broken.doc.meta.title, "Safe Title");
    assert.ok(allStillText(broken.doc).includes("Fallback body."));
    assert.ok(findOmission(broken.omissions, "properties"));
  });
});
