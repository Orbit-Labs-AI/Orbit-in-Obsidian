import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { trackAnchor } = require("../collab/anchor-track.js");

const PASSAGE = "这一段是被评论的内容。";

function follow(before, needle, later, options = {}) {
  const from = before.indexOf(needle);
  assert.ok(from >= 0, needle);
  const versions = later.map((text, index) => ({ id: `v${index + 1}`, text }));
  const result = trackAnchor({ base: { id: "v0", text: before, from, to: from + needle.length }, versions, ...options });
  return { ...result, passage: result.from === null ? null : later.at(-1).slice(result.from, result.to) };
}

describe("a comment stays on its passage", () => {
  it("whitespace at line ends that is removed or added above a passage never shifts it", () => {
    const bare = `# 周会\n\n第一点\n第二点\n第三点\n\n${PASSAGE}\n\n结尾。\n`;
    const padded = `# 周会  \n\n第一点  \n第二点\t\n第三点   \n\n${PASSAGE}\n\n结尾。\n`;
    for (const mode of ["text", "structure"]) {
      for (const [before, after] of [[padded, bare], [bare, padded]]) {
        const result = follow(before, PASSAGE, [after], { mode, kind: "paragraph" });
        assert.equal(result.passage, PASSAGE, mode);
        assert.equal(result.state, "unchanged", mode);
        assert.equal(result.changed, false, mode);
      }
    }
  });

  it("whitespace at line ends and other edits in one version, over several versions, leave the passage where it is", () => {
    const start = `# 周会  \n\n第一点  \n第二点  \n\n${PASSAGE}\n\n尾声  \n结尾。\n`;
    const second = start.replace("第一点  ", "第一点").replace("结尾。", "结尾，加了几个字。");
    const third = second.replace("# 周会  ", "# 周会").replace("第二点  ", "第二点，补充。 ");
    const fourth = `新的开头  \n\n${third.replace("尾声  ", "尾声")}`;
    const result = follow(start, PASSAGE, [second, third, fourth]);
    assert.equal(result.passage, PASSAGE);
    assert.equal(result.state, "unchanged");
    assert.ok(result.to <= fourth.length);
  });

  it("whitespace that changes at the line ends inside a passage keeps the passage and nothing around it", () => {
    const lines = ["第一行的内容", "第二行的内容", "第三行的内容"];
    const before = `开头。\n\n${lines.join("  \n")}\n\n结尾。\n`, after = `开头。\n\n${lines.join("\n")}\n\n结尾。\n`;
    for (const mode of ["text", "structure"]) {
      const result = follow(before, lines.join("  \n"), [after], { mode, kind: "paragraph" });
      assert.equal(result.passage, lines.join("\n"), mode);
    }
  });

  it("a passage that ends at a line whose trailing whitespace changes keeps its last character", () => {
    const before = `开头。\n\n${PASSAGE}  \n下一行。\n`, after = `开头。\n\n${PASSAGE}\n下一行，改过。\n`;
    const result = follow(before, PASSAGE, [after]);
    assert.equal(result.passage, PASSAGE);
    assert.equal(result.state, "unchanged");
  });
});
