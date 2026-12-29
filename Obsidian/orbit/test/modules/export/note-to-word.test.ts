import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ExportModule, type ExportRunOutput } from "../../../src/modules/export/index.ts";
import { fromNote, type NoteExportWays } from "../../../src/modules/export/note.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import type { Still, StillRun, StillText } from "../../../src/shared/still.ts";
import { createMockPdfWorld } from "./helpers/pdf-host.ts";
import { createMockWordAdapter, tinyPng } from "./helpers/word-host.ts";
import { collectText, validateDocxPackage, walkXml, type XmlNode } from "./word/ooxml-validator.ts";

async function still(md: string, ways: NoteExportWays = {}) {
  const { doc, omissions } = await fromNote(parse(md), { title: "T", ...ways });
  return { blocks: doc.blocks, doc, omissions };
}

function shown(content: StillText): string {
  if (typeof content === "string") return content;
  return content.map(run => {
    switch (run.is) {
      case "text": return run.text;
      case "break": return "⏎";
      case "link": return "<" + run.to + ">" + shown(run.runs) + "</>";
      case "footnote": return "[^" + run.id + "]";
      case "math": return "$" + run.latex + "$";
      case "picture": return "[picture " + run.says + "]";
      default: return run satisfies never;
    }
  }).join("");
}

function outline(blocks: readonly Still[]): string[] {
  return blocks.flatMap(block => {
    if (block.is === "paragraph" || block.is === "heading") return [shown(block.content)];
    if (block.is === "list") {
      return block.items.flatMap(item => ["* " + shown(item.content), ...outline(item.blocks ?? []).map(line => "  " + line)]);
    }
    if (block.is === "callout") return ["! " + shown(block.title ?? ""), ...outline(block.blocks)];
    if (block.is === "quote") return outline(block.blocks).map(line => "> " + line);
    if (block.is === "table") {
      return [block.head, ...block.rows].map(row =>
        "| " + row.map(cell => typeof cell === "object" && "content" in cell ? shown(cell.content) : shown(cell)).join(" | "),
      );
    }
    if (block.is === "code") return ["code " + block.code];
    return [block.is];
  });
}

const notes = (files: Record<string, string>): Pick<NoteExportWays, "note"> => ({
  note: ref => {
    const text = files[ref.target];
    return text === undefined ? null : { key: ref.target, title: ref.target, tree: parse(text) };
  },
});

interface Exported extends ExportRunOutput {
  readonly parts: ReadonlyMap<string, Uint8Array>;
  readonly xml: ReadonlyMap<string, XmlNode>;
  readonly text: string;
}

async function exportFiles(
  files: Record<string, string>,
  picked: readonly string[],
  options: { config?: Record<string, unknown>; word?: Parameters<typeof createMockWordAdapter>[0] } = {},
): Promise<Exported> {
  const world = await createMockPdfWorld({ files, ...(options.config ? { vaultConfig: options.config } : {}) });
  const word = createMockWordAdapter(options.word);
  const module = new ExportModule(world.adapter, word.adapter);
  try {
    const result = await module.run({ files: picked, format: "docx", title: "Whole", destination: "/out/whole.docx" });
    const checked = validateDocxPackage(word.written.get("/out/whole.docx")!);
    assert.deepEqual(checked.errors, []);
    return { ...result, parts: checked.parts, xml: checked.xml, text: collectText(checked.xml.get("word/document.xml")!) };
  } finally {
    module.stop();
    world.dispose();
  }
}

describe("a single line break", () => {
  const md = "时间：周一\n地点：三楼\n\n- one\n  two\n\n> [!note] 决定\n> 甲\n> **乙**\n> 丙";

  it("is a new line in a paragraph, a list item and a callout", async () => {
    assert.deepEqual(outline((await still(md)).blocks), ["时间：周一⏎地点：三楼", "* one⏎two", "! 决定", "甲⏎乙⏎丙"]);
  });

  it("joins the lines when the vault has strict line breaks, with a space only between words", async () => {
    assert.deepEqual(outline((await still(md, { strictLineBreaks: true })).blocks), [
      "时间：周一地点：三楼", "* one two", "! 决定", "甲乙丙",
    ]);
    assert.deepEqual(outline((await still("a  \nb\\\nc\nd", { strictLineBreaks: true })).blocks), ["a⏎b⏎c d"]);
  });

  it("follows the setting of the vault in the exported file", async () => {
    const lines = async (strictLineBreaks: boolean) => {
      const out = await exportFiles({ "A.md": "Room 4\nMonday" }, ["A.md"], { config: { strictLineBreaks } });
      let breaks = 0;
      walkXml(out.xml.get("word/document.xml")!, node => { if (node.tag === "w:br") breaks++; });
      return breaks;
    };
    assert.equal(await lines(false), 1);
    assert.equal(await lines(true), 0);
  });
});

describe("no block of a note vanishes", () => {
  const other = "intro\n\n1. first\n2. second ^li\n   - child\n\n| a | b |\n|---|---|\n| cell | x |\n\n^tab\n\n> quoted";

  it("shows a named list item with its number and its children", async () => {
    const { blocks } = await still("before\n![[Other#^li]]\nafter", notes({ Other: other }));
    assert.deepEqual(outline(blocks), ["before", "* second", "  * child", "after"]);
    const list = blocks.find(block => block.is === "list");
    assert.equal(list?.is === "list" && list.start, 2);
  });

  it("shows an embed in a table cell with all of its words", async () => {
    const { blocks } = await still("| h | i |\n|---|---|\n| see ![[Other]] | y |", notes({ Other: other }));
    assert.deepEqual(outline(blocks), [
      "| h | i", "| see⏎intro⏎1. first⏎2. second⏎• child⏎a | b⏎cell | x⏎quoted | y",
    ]);
  });

  it("shows an embed in a heading behind it and an embed in the title of a callout in its body", async () => {
    const ways = notes({ Other: "WORDS" });
    assert.deepEqual(outline((await still("## Head ![[Other]]\n\nx", ways)).blocks), ["Head", "WORDS", "x"]);
    assert.deepEqual(outline((await still("## ![[Other]]", ways)).blocks), ["Other", "WORDS"]);
    assert.deepEqual(outline((await still("> [!tip] Title ![[Other]]\n> body", ways)).blocks), ["! Title", "WORDS", "body"]);
  });

  it("keeps the order of text and embeds in a paragraph", async () => {
    const { blocks } = await still("one ![[Other]] two", notes({ Other: "WORDS" }));
    assert.deepEqual(outline(blocks), ["one", "WORDS", "two"]);
  });

  it("names a footnote that nothing refers to and shows a mark without a footnote as typed", async () => {
    const { blocks, omissions } = await still("Text[^none]\n\n[^u]: UNUSED words");
    assert.deepEqual(outline(blocks), ["Text[^none]"]);
    assert.match(omissions.find(item => item.kind === "footnote-unused")!.message.en, /UNUSED words/);
  });

  it("leaves nothing in place of a heading that holds only a comment", async () => {
    assert.deepEqual(outline((await still("## %%private%%\n\nx")).blocks), ["x"]);
  });

  it("strikes a cancelled task and gives it no open box", async () => {
    const { blocks } = await still("- [-] gone\n- [ ] open\n- [/] half\n- [x] done");
    const list = blocks[0]!;
    assert.ok(list.is === "list");
    assert.deepEqual(list.items.map(item => item.ticked), [undefined, false, false, true]);
    assert.deepEqual(list.items[0]!.content, [{ is: "text", text: "gone", struck: true }]);
  });
});

describe("folders of the vault", () => {
  it("occur in no part of the file", async () => {
    const md = [
      "---", "author: \"[[Clients/Secret Corp/Ann]]\"", "---", "",
      "![[Clients/Secret Corp/shot.png]]", "",
      "![](Clients/Secret%20Corp/pay.png)", "",
      "words ![[Clients/Secret Corp/shot.png|200]] and [](Clients/Secret%20Corp/plan.md)", "",
      "<img src=\"Clients/Secret Corp/shot.png\">", "",
      "<div><a href=\"Clients/Secret Corp/plan.md\">the plan</a></div>", "",
      "[[Clients/Secret Corp/plan]] obsidian://open?vault=Home&file=Clients%2FSecret%20Corp%2Fplan", "",
      "| a |", "|---|", "| ![[Clients/Secret Corp/shot.png]] |",
    ].join("\n");
    const assets = { "Clients/Secret Corp/shot.png": tinyPng(), "Clients/Secret Corp/pay.png": tinyPng() };
    const out = await exportFiles({ "Clients/Secret Corp/A.md": md }, ["Clients/Secret Corp/A.md"], { word: { assets } });
    for (const [name, bytes] of out.parts) {
      assert.doesNotMatch(new TextDecoder().decode(bytes), /Clients|Secret(?: |%20)Corp|Home&/, name);
    }
    const names: string[] = [];
    walkXml(out.xml.get("word/document.xml")!, node => { if (node.tag === "wp:docPr") names.push(String(node.attrs["descr"])); });
    assert.deepEqual(names, ["shot", "pay", "shot", "shot", "shot"]);
    assert.ok(out.text.includes("the plan"));
  });
});

describe("HTML and entities", () => {
  const cases: readonly [name: string, md: string, expected: readonly string[]][] = [
    ["tags without a meaning here", "<span style=\"color:red\">RED **bold**</span> <font color=\"#f00\">F</font> <small>S</small>", ["RED bold F S"]],
    ["a link", "<a href=\"https://x.org/a_b_c?q=1&amp;r=2\">A <b>B</b></a> end", ["<https://x.org/a_b_c?q=1&r=2>A B</> end"]],
    ["entities", "A&nbsp;B &amp; C &lt;tag&gt; &copy; 5 &times; 3 &#8212; &#x4E2D; &unknown; \\&amp;", ["A\u00a0B & C <tag> © 5 × 3 — 中 &unknown; &amp;"]],
    ["entities in code", "`&amp;`", ["&amp;"]],
    ["comparisons", "x<y and 1<2>0, \\<b>", ["x<y and 1<2>0, <b>"]],
    ["blocks inside a line", "one <div>two</div>three", ["one⏎two⏎three"]],
    ["a block", "<div align=\"center\">CENTER <i>it</i>\nsame</div>", ["CENTER it same"]],
    ["details", "<details><summary>SUM</summary>\n\nBODY\n\n</details>", ["SUM", "BODY"]],
    ["paragraphs and headings", "<h2>Head</h2><p>one<br>two</p><p>three &amp; four</p>", ["Head", "one⏎two", "three & four"]],
    ["a list", "<ol><li>one</li><li>two</li></ol>", ["1. one", "2. two"]],
    ["a table", "<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>", ["a | b", "1 | 2"]],
    ["preformatted text", "<pre>a\n  b &lt;</pre>", ["code a\n  b <"]],
    ["inline code element", "Call <code>fn()</code> and <code>a &lt; b</code> now.", ["Call fn() and a < b now."]],
    ["formatted link and break inside inline code element", "<code>a **b** <a href=\"https://x.y\">site</a><br>c</code>", ["a b <https://x.y>site</>⏎c"]],
  ];
  for (const [name, md, expected] of cases) {
    it("keep the text of " + name, async () => {
      const { blocks, omissions } = await still(md);
      assert.deepEqual(outline(blocks), expected);
      assert.deepEqual(omissions.filter(item => item.kind === "html-omitted"), []);
    });
  }

  it("marks reach over other marks until their tag is closed, including inline <code> in Word export", async () => {
    const { blocks } = await still("<u>a **b** <code>fn()</code> c</u> d <kbd>K</kbd>");
    assert.deepEqual(blocks[0]!.is === "paragraph" && blocks[0]!.content, [
      { is: "text", text: "a ", underline: true },
      { is: "text", text: "b", bold: true, underline: true },
      { is: "text", text: " ", underline: true },
      { is: "text", text: "fn()", code: true, underline: true },
      { is: "text", text: " c", underline: true },
      { is: "text", text: " d " },
      { is: "text", text: "K", code: true },
    ] satisfies StillRun[]);

    const out = await exportFiles(
      { "Code.md": "Call <code>fn()</code> and <code>a &lt; b</code> and <code><a href=\"https://x.y\">site</a></code>." },
      ["Code.md"],
    );
    assert.ok(out.text.includes("fn()"), out.text);
    assert.ok(out.text.includes("a &lt; b"), out.text);
    assert.ok(out.text.includes("site"), out.text);
    assert.equal(out.text.includes("&lt;code&gt;"), false, out.text);
    assert.equal(out.text.includes("<code>"), false, out.text);
    assert.equal(out.text.includes("&amp;lt;"), false, out.text);
  });

  it("drop scripts, styles and what needs a browser, and name them with a sample", async () => {
    const { blocks, omissions } = await still("<script>alert('EVIL')</script>\n\n<style>p{}</style>\n\n<iframe src=\"https://video.example/1\"></iframe>\n\nin <custom-thing>line</custom-thing>");
    assert.deepEqual(outline(blocks), ["in line"]);
    const said = omissions.find(item => item.kind === "html-omitted")!;
    assert.equal(said.count, 4);
    for (const words of ["EVIL", "p{}", "video.example", "custom-thing"]) assert.ok(said.message.en.includes(words), words);
  });
});

describe("several notes in one file", () => {
  const md = (who: string) => [
    "| a | b |", "|---|---|", "| cell[^1] | [JUMP](#Head) $x$ |", "", "## Head", "", "body[^2]", "",
    "[^1]: CELLNOTE" + who, "[^2]: BODYNOTE" + who,
  ].join("\n");

  it("keep footnotes and links in table cells with their own note", async () => {
    const out = await exportFiles({ "A.md": md("A"), "B.md": md("B") }, ["A.md", "B.md"]);
    assert.deepEqual(out.warnings, []);
    const texts = new Map<string, string>();
    walkXml(out.xml.get("word/footnotes.xml")!, node => {
      if (node.tag === "w:footnote") texts.set(node.attrs["w:id"]!, collectText(node).trim());
    });
    const order: string[] = [];
    let jumps = 0;
    walkXml(out.xml.get("word/document.xml")!, node => {
      if (node.tag === "w:footnoteReference") order.push(texts.get(node.attrs["w:id"]!)!);
      if (node.tag === "w:hyperlink" && node.attrs["w:anchor"]) jumps++;
    });
    assert.deepEqual(order, ["CELLNOTEA", "BODYNOTEA", "CELLNOTEB", "BODYNOTEB"]);
    assert.equal(jumps, 2);
  });

  it("name what was left out of each of them", async () => {
    const out = await exportFiles({ "A.md": "![[gone-a]]", "B.md": "![[gone-b]]" }, ["A.md", "B.md"]);
    assert.match(out.omissions[0]!.message.en, /\(2\).*gone-a.*gone-b/);
  });
});

describe("WebP pictures", () => {
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

  it("go into the file as PNG", async () => {
    const asked: string[] = [];
    const out = await exportFiles({ "A.md": "![[photo.webp]]" }, ["A.md"], {
      word: {
        assets: { "photo.webp": webp },
        pictureToPng: async (_bytes, type) => {
          asked.push(type);
          return { png: tinyPng(), width: 4, height: 3 };
        },
      },
    });
    assert.deepEqual(asked, ["image/webp"]);
    assert.deepEqual(out.omissions, []);
    assert.ok([...out.parts.keys()].some(name => /^word\/media\/.*\.png$/.test(name)));
  });

  it("are named when this device can't read them", async () => {
    const out = await exportFiles({ "A.md": "x\n\n![[photo.webp]]" }, ["A.md"], {
      word: { assets: { "photo.webp": webp }, pictureToPng: async () => null },
    });
    assert.match(out.omissions[0]!.message.en, /photo\.webp/);
  });
});
