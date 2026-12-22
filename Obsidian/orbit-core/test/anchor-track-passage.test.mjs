import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { forAll } from "./helpers/model-check.mjs";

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

  const note = (...blocks) => `${blocks.join("\n\n")}\n`;

  it("a comment on a short word stays with its paragraph when the word goes, also when another paragraph gains the word in the same version", () => {
    const before = note("# Plan", "我们先访谈用户，再决定价格。", "中间一段保持不变。", "最后一段。");
    const after = note("# Plan", "先做市场调研，再决定价格。", "中间一段保持不变。", "最后一段。", "附录：新用户的注册流程见另一页。");
    const result = follow(before, "用户", [after]);
    assert.equal(result.passage, "先做市场调研，再决定价格。");
    assert.equal(result.rule, "C7");
  });

  it("a single character that was removed is not found again in new text elsewhere, in the same version or a later one", () => {
    const before = note("甲说好，乙说不好。", "第二段。", "第三段。");
    const removed = note("第二段。", "第三段。"), later = note("第二段。", "第三段。", "另外，还有一件事要记下来。");
    assert.equal(follow(before, "，", [later]).state, "ended");
    assert.equal(follow(before, "，", [removed, later]).state, "ended");
    assert.equal(follow(before, "乙说", [removed, note("第二段。", "第三段。", "丙和乙说的一样。")]).state, "ended");
  });

  it("a short word moves with its sentence when the sentence is cut and pasted elsewhere, at once or in a later version", () => {
    const sentence = "我们先访谈用户，再决定价格。", before = note("开头。", sentence, "中间。", "结尾。");
    const cut = note("开头。", "中间。", "结尾。"), pasted = note("开头。", "中间。", sentence, "结尾。");
    for (const later of [[pasted], [cut, pasted]]) {
      const result = follow(before, "用户", later);
      assert.equal(result.state, "unchanged");
      assert.equal(pasted.slice(0, result.from).split("\n").at(-1), "我们先访谈");
    }
  });

  it("a passage pasted at two places in one version is attached to neither", () => {
    const passage = "这一段文字会被剪切并粘贴到两个不同的位置。";
    const result = follow(note("开头。", passage, "中间一。", "中间二。", "结尾。"), passage, [note("开头。", "中间一。", passage, "中间二。", passage, "结尾。")]);
    assert.equal(result.state, "ended");
  });

  it("an untouched short paragraph keeps its comment while paragraphs around it are added and removed", () => {
    const short = "价格下周定。", old = "旧段落写着别的事。", added = ["新的一段。", "又一段。"];
    const cases = [
      [note("开头。", old, short, "结尾。"), note("开头。", short, ...added, "结尾。")],
      [note("开头。", old, short, "结尾。"), note("开头。", short, added[0], "结尾。")],
      [note("开头。", short, old, "结尾。"), note("开头。", ...added, short, "结尾。")],
      [note("开头。", short, old, "结尾。"), note("开头。", added[0], short, "结尾。")],
    ];
    for (const [before, after] of cases) {
      assert.equal(follow(before, short, [after], { mode: "structure", kind: "paragraph" }).passage, short);
      const word = follow(before, "下周", [after]);
      assert.equal(word.from, after.indexOf("下周"));
      assert.equal(word.state, "unchanged");
    }
  });

  it("two points that swap places keep their whole text, and a phrase in one of them stays that phrase", () => {
    const [one, two, three] = ["第一点：价格下周再定，先不要写进方案。", "第二点：先访谈十位用户，再决定做什么。", "第三点：上线前需要三个人一起检查。"];
    const before = note("背景。", one, two, three, "结尾。"), after = note("背景。", three, two, one, "结尾。");
    for (const needle of [one, "第一点：价格下周再定"]) {
      const result = follow(before, needle, [after]);
      assert.equal(result.passage, needle);
      assert.equal(result.state, "unchanged");
    }
  });

  it("a paragraph that was only moved into the place of a deleted passage is not taken for its rewrite", () => {
    const passage = "这一段被评论，随后整段删除。", moved = "这一段原来在后面，现在移到了前面。";
    const result = follow(note("开头。", passage, "中间。", moved, "结尾。"), passage, [note("开头。", moved, "中间。", "结尾。")], { mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "ended");
  });

  it("an edited paragraph keeps its comment when a longer new paragraph is written next to it in the same version", () => {
    const passage = "价格方案由市场部在下周给出。", edited = "价格方案由市场部在下周五给出。", added = "另外新增一段很长的说明，讲的是完全不同的事情，比如办公室搬家的安排和时间。";
    for (const blocks of [[edited, added], [added, edited]]) {
      const result = follow(note("开头。", passage, "结尾。"), passage, [note("开头。", ...blocks, "结尾。")], { mode: "structure", kind: "paragraph" });
      assert.equal(result.passage, edited);
    }
  });

  it("of two similar paragraphs the deleted one loses its comment and the edited one keeps it", () => {
    const first = "第一周：完成用户访谈并整理纪要。", second = "第二周：完成用户访谈并整理报告。", edited = "第二周：完成用户访谈并整理报告，发给团队。";
    const before = note("开头。", first, second, "结尾。"), after = note("开头。", edited, "结尾。");
    assert.equal(follow(before, second, [after], { mode: "structure", kind: "paragraph" }).passage, edited);
    assert.notEqual(follow(before, first, [after], { mode: "structure", kind: "paragraph" }).passage, edited);
  });

  it("a paragraph whose last line changes together with the paragraph below it stays that paragraph", () => {
    const before = note("开头。", "被评论的第一行。\n被评论的第二行。", "下一段。", "结尾。");
    const after = note("开头。", "被评论的第一行。\n第二行换了说法。", "下一段换成了长得多的内容，讲的是另外一件事情。", "还多了一段。", "结尾。");
    const result = follow(before, "被评论的第一行。\n被评论的第二行。", [after], { mode: "structure", kind: "paragraph" });
    assert.equal(result.passage, "被评论的第一行。\n第二行换了说法。");
  });

  it("a word or a whole paragraph that nobody touches keeps its comment, whatever is written, removed, edited, swapped or trimmed around it", async () => {
    const words = "用户 价格 访谈 上线 数据 模型 需要 确认 方案 问题 下周 完成 指标 增长 review plan launch cost team".split(" ");
    const paragraph = rng => ({ text: `${rng.bool(0.2) ? "## " : ""}${Array.from({ length: rng.int(1, 9) }, () => rng.pick(words)).join("")}${rng.int(100, 999)}` });
    const around = {
      write: (rng, list) => list.splice(rng.int(0, list.length), 0, paragraph(rng)),
      remove: (rng, list, at) => list.splice(at, 1),
      edit: (rng, list, at) => { const { text } = list[at], cut = rng.int(3, text.length); list[at] = { text: text.slice(0, cut) + rng.pick(words) + text.slice(cut) }; },
      trim: (rng, list, at) => { list[at] = { text: rng.bool() ? `${list[at].text.trimEnd()}  ` : list[at].text.trimEnd() }; },
      swap: (rng, list, at) => { if (at + 1 < list.length && !list[at + 1].kept) [list[at], list[at + 1]] = [list[at + 1], list[at]]; },
    };
    await forAll({
      name: "untouched-passage", trials: 600,
      gen: rng => {
        const list = Array.from({ length: rng.int(4, 9) }, () => paragraph(rng)), kept = rng.pick(list), before = note(...list.map(b => b.text)), later = [];
        kept.kept = true;
        const start = before.indexOf(kept.text), whole = rng.bool(), inside = whole ? 0 : rng.int(0, kept.text.length - 2), size = whole ? kept.text.length : rng.int(1, kept.text.length - inside);
        for (let version = rng.int(1, 3); version > 0; version--) {
          for (let step = rng.int(1, 3); step > 0; step--) {
            const at = rng.int(0, list.length - 1), change = rng.pick(Object.keys(around));
            if (change === "write" || !list[at].kept) around[change](rng, list, at);
          }
          later.push(note(...list.map(b => b.text)));
        }
        return { before, later, from: start + inside, to: start + inside + size, whole, want: later.at(-1).indexOf(kept.text) + inside };
      },
      check: ({ before, later, from, to, whole, want }) => {
        const kind = before[from] === "#" ? "heading" : "paragraph";
        if (whole && kind === "heading") return;
        const result = trackAnchor({ base: { id: "v0", text: before, from, to }, versions: later.map((text, index) => ({ id: `v${index + 1}`, text })), kind, mode: whole ? "structure" : "text" });
        assert.deepEqual([result.from, result.to], [want, want + to - from]);
      },
    });
  });
});
