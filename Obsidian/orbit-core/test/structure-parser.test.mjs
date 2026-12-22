import { describe, it } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const parser = () => loader.createSandbox({}).source("orbit-core/collab/structure.js");

const FENCE = "\x60\x60\x60";
const PIECES = ["", "", "# 标题", "## Heading", "Title\n===", "小标题\n---", "- 第一点", "  - 嵌套", "  ### 列表里的标题", "   ## 步骤说明", "1. 准备环境", "   继续说明。", "2) 运行", "> 引用", "> [!note] 提示", ">", FENCE + "js", FENCE, "~~~", "$$", "$$x$$", "%%", "%% 注释 %%", "| a | b |", "| - | - |", "| 1 | 2 |", "---", "***", "![[图.png]]", "[^1]: 脚注", "<div>", "</div>", "普通的一段文字。", "word word", "\t缩进", "👩‍👩‍👧 𠮷"];

describe("the structure parser", () => {
  it("a heading inside a list item is a section of its own line, whatever the marker and the way it is written", () => {
    const { parseStructure, extentOf, blockAt } = parser();
    for (const [text, title] of [
      ["1. 准备环境\n\n   ### 说明\n\n   先装好依赖。\n\n2. 运行\n", "说明"],
      ["- 第一点\n  ## 小标题\n  内容\n", "小标题"],
      ["- 第一点\n\n  小标题\n  ---\n  内容\n", "小标题"],
      ["- 第一点\n  - 第二层\n   ## 更深的标题\n", "更深的标题"],
    ]) {
      const heading = parseStructure(text).blocks.find(block => block.kind === "heading");
      assert.equal(heading.title, title);
      assert.deepEqual(extentOf(heading), { from: heading.from, to: heading.to, line: heading.line, endLine: heading.endLine });
      assert.equal(blockAt(parseStructure(text), 0).kind, "item");
    }
  });

  it("every document parses: its blocks are sorted, lie inside the text and inside their parents", async () => {
    const { parseStructure, extentOf } = parser();
    await forAll({
      name: "structure-parser", trials: 1500,
      gen: rng => (rng.bool(0.2) ? "---\na: 1\n---\n" : "") + Array.from({ length: rng.int(1, 40) }, () => rng.pick(PIECES)).join("\n"),
      check: text => {
        let last = 0;
        for (const block of parseStructure(text).blocks) {
          const { from, to, line, endLine } = extentOf(block);
          assert.ok(from >= last && from <= to && to <= text.length && line <= endLine, block.kind);
          if (block.parent && block.parent.kind !== "heading") assert.ok(block.parent.from <= from && to <= Math.max(block.parent.to, extentOf(block.parent).to), block.kind + " in " + block.parent.kind);
          last = from;
        }
      },
    });
  });
});
