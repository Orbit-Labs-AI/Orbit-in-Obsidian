import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  MAX_FRONTMATTER_LINE,
  bodyEquivalent,
  parseYamlKeyLine,
  splitFrontmatter,
} = require("../markdown/frontmatter.js");
const {
  digest,
  lineContext,
  patchBlock,
  scanMarkdown,
  splitTableCells,
  structuralBlocks,
} = require("../markdown/markdown.js");

describe("orbit-core markdown & frontmatter", () => {
  it("caps long frontmatter lines linearly without regex backtracking (PERF-04) and checks bodyEquivalent (V3-16)", () => {
    const longLine = `longkey: ${"a".repeat(MAX_FRONTMATTER_LINE + 50)}`;
    assert.equal(parseYamlKeyLine(longLine), null);
    assert.deepEqual(parseYamlKeyLine("status: in-progress"), { key: "status", rest: "in-progress" });

    const a = "\uFEFF---\r\ntitle: One\r\n---\r\nBody line\r\n\r\n";
    const b = "---\ntitle: Changed\n---\nBody line\n";
    assert.equal(bodyEquivalent(a, b), true);
  });

  it("parses GFM pipe tables cleanly and computes safe anchorLine outside fenced code blocks (V3-16, V3-30)", () => {
    assert.deepEqual(splitTableCells("| a \\| b | `c|d` | e |"), ["a | b", "`c|d`", "e"]);

    const md = [
      "> [!note] Callout Heading",
      "> Callout body",
      "",
      "| Col1 | Col2 |",
      "| :--- | ---: |",
      "| x | y |",
      "",
      "Intro paragraph before code",
      "```js",
      "const k = 1;",
      "```",
    ].join("\n");

    const blocks = structuralBlocks(md.split("\n"));
    const table = blocks.find(b => b.type === "table");
    assert.ok(table);
    assert.equal(table.start, 3);
    assert.equal(table.end, 5);

    const paraCtx = lineContext(md, 9); // inside ``` fence attached to paragraph
    assert.equal(paraCtx.line, 7);
    assert.equal(paraCtx.anchorLine, 7); // lands on prose line, never closing ```
  });

  it("never inserts block anchors inside or onto fenced code delimiters and preserves inline comments (V3-16, V3-30)", () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const raw = [
      "- [ ] First item <!-- keep-note -->",
      "  ```js",
      "  console.log(1);",
      "  ```",
    ].join("\n");

    const records = scanMarkdown("Notes/demo.md", raw);
    assert.equal(records.length, 1);
    const rec = { ...records[0], id };
    const patched = patchBlock(raw, rec, { title: "Updated item", status: "done" });
    const lines = patched.split("\n");
    assert.ok(lines[0].includes("- [x] Updated item <!-- keep-note -->"));
    assert.ok(lines[0].includes(`^orbit-${id}`));
    assert.equal(lines[3].trim(), "```");

    // Standalone fenced paragraph also never appends ^orbit-id onto closing fence ```.
    const pureCodeRaw = "```txt\nhello\n```";
    const codeRecord = {
      id,
      source: {
        line: 0,
        endLine: 2,
        primaryLine: 0,
        anchorLine: 2,
        blockId: "",
        documentHash: digest(pureCodeRaw),
        text: pureCodeRaw,
        hash: digest(pureCodeRaw),
      },
    };
    const patchedCode = patchBlock(pureCodeRaw, codeRecord, {});
    assert.deepEqual(patchedCode.split("\n"), ["```txt", "hello", "```", `^orbit-${id}`]);
  });
});
