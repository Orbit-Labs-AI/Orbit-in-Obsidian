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

  const block = { mode: "structure", kind: "paragraph" };
  const linesOf = (count, name) => Array.from({ length: count }, (_, index) => name + (index + 1) + "行，内容各不相同。").join("\n");

  it("when a paragraph is rewritten and unrelated paragraphs are written beside it, a comment on one of its words goes to none of them", () => {
    const before = note("# Plan", "我们先访谈用户，再决定价格。", "中间一段保持不变。"), rewrite = "先做市场调研，再决定价格。", appendix = "附录：新用户的注册流程以及联系我们的电话请见另一页。";
    for (const blocks of [[rewrite, appendix], [appendix, rewrite], [appendix, "另外一段也写着用户两个字，但说的是完全不同的事情。"]]) {
      for (const options of [{}, block]) {
        const result = follow(before, options.mode ? "我们先访谈用户，再决定价格。" : "用户", [note("# Plan", ...blocks, "中间一段保持不变。")], options);
        assert.ok(result.passage === null || result.passage === rewrite, result.passage);
      }
    }
  });

  it("paragraphs that are rewritten one by one in place keep their comments, each its own", () => {
    const old = ["成功的经验留不住，也看不见。", "模型一更新，调好的方法就要重来。", "效果也不能凭感觉判断。"], anew = ["一次任务做完，有效做法埋在记录里。", "换了工具以后，原来那套还得再验证。", "好不好用，需要拿数据来说话。"];
    old.forEach((text, index) => {
      const result = follow(note("# 背景", ...old, "结尾。"), text, [note("# 背景", ...anew, "结尾。")], block);
      assert.equal(result.passage, anew[index]);
      assert.equal(result.changed, true);
    });
    assert.equal(follow(note("# 背景", ...old, "结尾。"), old[1], [note("# 背景", anew[0], anew[1], "结尾。")], block).state, "ended");
  });

  it("a passage cut and pasted at two places is ambiguous, also when one copy has a preface or both stand on neighbouring lines, and is followed again once only one is left", () => {
    const passage = "The project is ready for review.", before = note("Intro.", passage, "Middle part.", "Closing words.");
    const alone = "Longer preface by the team: " + passage;
    for (const [needle, options] of [[passage, block], [passage, {}], ["ready for review", {}]]) {
      for (const blocks of [["Intro.", "Middle part.", passage, "Closing words.", alone], ["Intro.", "Middle part.", passage + "\n" + passage, "Closing words."]]) {
        const twice = note(...blocks), once = twice.replace(blocks.includes(alone) ? "\n\n" + alone : "\n" + passage, "");
        const result = follow(before, needle, [twice], options);
        assert.equal(result.state, "ended", needle);
        assert.equal(result.reason, "ambiguous", needle);
        assert.equal(follow(before, needle, [twice, once], options).passage, needle);
      }
    }
  });

  it("two points that swap places keep their comments, also when they open and close with the same lines and are edited on the way", () => {
    const point = (text, open, close) => [open && "重点如下：", text, close && "请各位确认。"].filter(Boolean).join("\n"), one = "第一点：价格下周再定，先不要写进方案。", three = "第三点：上线前需要三个人一起检查。";
    for (const [open, close] of [[true, false], [false, true], [true, true]]) {
      const [a, b, c] = [point(one, open, close), "第二点：先访谈十位用户，再决定做什么。", point(three, open, close)], before = note("背景。", a, b, c, "结尾。");
      for (const [needle, options] of [[a, block], [a, {}], [one, {}], ["下周再定", {}]]) {
        const result = follow(before, needle, [note("背景。", c, b, a, "结尾。")], options);
        assert.equal(result.passage, needle);
        assert.equal(result.state, "unchanged");
        assert.equal(result.from, note("背景。", c, b, a, "结尾。").lastIndexOf(needle));
      }
      const edited = a.replace("先不要写进方案", "暂时不写进方案"), swapped = note("背景。", c, b, edited, "结尾。");
      assert.equal(follow(before, a, [swapped], block).passage, edited);
      assert.equal(follow(before, "下周再定", [swapped]).from, swapped.indexOf("下周再定"));
    }
  });

  it("a short untouched line keeps its comment when hundreds of lines around it are replaced, and is followed from there", () => {
    for (const count of [400, 501, 900]) {
      const before = note("开头。", "定价。", linesOf(count, "旧的第"), "结尾。"), after = note("开头。", linesOf(count, "新的第"), "定价。", "结尾。"), later = after.replace("定价。", "定价调整。");
      for (const options of [{}, block]) {
        assert.equal(follow(before, "定价。", [after], options).from, after.indexOf("定价。"));
        assert.equal(follow(before, "定价。", [after, later], options).passage.replace("。", ""), "定价调整");
      }
    }
  });

  it("a selection that ends with the note's last line break never reaches beyond the note, and text typed there later stays outside", () => {
    const before = "Header.  \n\nPassage.\n", trimmed = "Header.\n\nPassage.", result = follow(before, "Passage.\n", [trimmed]);
    assert.deepEqual([result.from, result.to, result.state], [9, 17, "unchanged"]);
    assert.equal(follow(before, "Passage.\n", [trimmed, trimmed + " Extra."]).passage, "Passage.");
    assert.equal(follow(before, "Passage.\n", [trimmed, trimmed + "\n\nExtra paragraph.\n"]).passage.trim(), "Passage.");
  });

  it("splitting a paragraph and joining two keeps a comment on its words, its sentence and the whole paragraph", () => {
    const [first, second] = ["我们先访谈十位用户，整理出最常见的问题。", "然后再决定价格，并写进方案。"], apart = note("开头。", first, second, "结尾。"), whole = note("开头。", first + second, "结尾。"), lines = note("开头。", first + "\n" + second, "结尾。");
    for (const needle of ["用户", "价格", "然后再", "问题。", first, second]) {
      for (const [from, to] of [[apart, whole], [whole, apart], [whole, lines], [lines, whole], [lines, apart]]) {
        const result = follow(from, needle, [to]);
        assert.deepEqual([result.passage, result.from, result.state], [needle, to.indexOf(needle), "unchanged"]);
      }
    }
    assert.equal(follow(whole, first + second, [apart], block).passage, first);
    assert.equal(follow(apart, second, [whole], block).passage, first + second);
  });

  it("a list item keeps its comment when items are numbered anew, ticked, indented, quoted or turned into a paragraph", () => {
    const item = "- [ ] 联系三位设计师", before = note("清单", "1. 先准备环境\n2. 再运行脚本\n3. 最后核对结果", "- [ ] 订会议室\n" + item + "\n- [ ] 发邀请");
    const after = note("清单", "1. 新增的一步\n2. 先准备环境\n3. 再运行脚本\n4. 最后核对结果", "- [x] 订会议室\n  - [x] 联系三位设计师\n- [ ] 发邀请");
    assert.equal(follow(before, "2. 再运行脚本", [after], { mode: "structure", kind: "item" }).passage, "3. 再运行脚本");
    assert.equal(follow(before, item, [after], { mode: "structure", kind: "item" }).passage, "  - [x] 联系三位设计师");
    assert.equal(follow(before, "三位", [after]).from, after.indexOf("三位"));
    for (const form of ["> 联系三位设计师", "联系三位设计师"]) assert.equal(follow(before, "三位设计师", [before.replace(item, form)]).passage, "三位设计师");
  });

  it("a comment on a section goes with its heading, and says that the section is broken when only the heading is removed", () => {
    const section = "## 二、价格\n\n价格下周再定，先不写进方案。", before = note("# 方案", "## 一、背景", "背景说明。", section, "## 三、上线", "上线前检查。");
    const heading = { mode: "structure", kind: "heading" }, bare = before.replace("## 二、价格\n\n", "");
    const broken = follow(before, section, [bare], heading);
    assert.deepEqual([broken.state, broken.rule], ["ended", "E2"]);
    assert.equal(follow(before, section, [bare, before], heading).passage, section);
    assert.equal(follow(before, section, [bare, bare.replace("价格下周", "## 定价\n\n价格下周")], heading).passage, section.replace("二、价格", "定价"));
    assert.equal(follow(before, section, [before.replace("二、价格", "二、定价与报价").replace("背景说明。", "新的说明。")], heading).passage, section.replace("二、价格", "二、定价与报价"));
    assert.equal(follow(before, section, [note("# 方案", section, "## 一、背景", "背景说明。", "## 三、上线", "上线前检查。")], heading).passage, section);
  });

  it("an edit and a split in the same sentence keep a word with the fragment it belongs to", () => {
    const before = note("开头。", "用户同意。下周确认供应商。", "结尾。");
    for (const after of [before.replace("用户同意。", "用户代表同意。\n\n"), before.replace("用户同意。", "经用户同意。\n\n")]) {
      const place = follow(before, "用户", [after]);
      assert.deepEqual([place.passage, place.from], ["用户", after.indexOf("用户")]);
    }
  });

  it("equal rows follow their own sections through a swap and a rewrite, not the old row number", () => {
    const [p, q, r] = ["产品上线计划", "招聘岗位安排", "预算审批结果"].map(x => "## " + x + "\n\n状态：待定。\n\n备注：" + x);
    const before = note("# 方案", p, q, r, "页尾。");
    for (const after of [note("# 方案", r, q, p, "页尾。"), note("# 方案", r, p, q, "页尾。")]) {
      const later = after.replace(p, p.replace("待定", "星期五"));
      assert.equal(follow(before, "待定", [after]).from, after.indexOf("待定", after.indexOf(p)));
      assert.equal(follow(before, "待定", [after, later]).passage, "星期五");
      assert.equal(follow(before, "状态：待定。", [after], block).from, after.indexOf("状态：待定。", after.indexOf(p)));
    }
  });

  it("copying a selected row together with its whole context leaves its last certain text and an ambiguous place", () => {
    const inner = note("开头。".repeat(25), "状态：待定。", "结束。".repeat(25)), before = note("# 方案", inner), after = note("# 方案", inner, inner);
    const result = follow(before, "待定", [after]);
    assert.deepEqual([result.state, result.reason, result.last.text, result.last.version], ["ended", "ambiguous", "待定", "v0"]);
  });

  it("the existing parent or previous sibling is not a restored section heading", () => {
    const title = "## 价格安排", body = "价格下周再定，先不写进方案。", section = note(title, body).trim(), heading = { mode: "structure", kind: "heading" };
    for (const above of ["# 方案", "## 背景"]) {
      const before = note(above, section, "## 上线", "上线前检查。"), bare = before.replace(title + "\n\n", "");
      const later = bare.replace("上线前检查。", "上线前由团队检查。"), restored = later.replace(body, "## 费用\n\n" + body);
      const broken = follow(before, section, [bare, later], heading);
      assert.deepEqual([broken.state, broken.rule, broken.last.text], ["ended", "E2", section]);
      const fixed = follow(before, section, [bare, later, restored], heading);
      assert.deepEqual([fixed.rule, fixed.passage], ["R2", section.replace(title, "## 费用")]);
    }
  });

  it("a list that Markdown joins with its neighbour stays the comment's own list, and still grows with new items", () => {
    const [mine, other] = ["- 完成十位用户的访谈\n- 整理访谈纪要", "- 预订下周的会议室\n- 发出邀请邮件"], list = { mode: "structure", kind: "list" };
    for (const [blocks, joined] of [[[mine, "中间一段。", other], mine + "\n\n" + other], [[other, "中间一段。", mine], other + "\n\n" + mine]]) {
      const before = note("开头。", ...blocks, "结尾。"), together = note("开头。", joined, "结尾。");
      assert.equal(follow(before, mine, [together], list).passage, mine);
      assert.equal(follow(before, mine, [together, before], list).passage, mine);
      assert.equal(follow(before, mine, [before.replace("整理访谈纪要", "整理访谈纪要\n- 发给团队确认")], list).passage, mine + "\n- 发给团队确认");
    }
  });

  it("a code block or paragraph that is deleted between look-alikes ends, and the look-alikes keep their comments", () => {
    const code = (...lines) => ["\x60\x60\x60js", ...lines, "\x60\x60\x60"].join("\n"), [first, second] = [code("run(1);", "stop();"), code("walk(2);", "stop();")];
    for (const [a, b, options] of [[first, second, { mode: "structure", kind: "code" }], ["重点如下：\n价格下周再定。\n请各位确认。", "重点如下：\n上线前要检查。\n请各位确认。", block]]) {
      const before = note("开头。", a, b, "结尾。");
      assert.equal(follow(before, a, [note("开头。", b, "结尾。")], options).state, "ended");
      assert.equal(follow(before, b, [note("开头。", a, "结尾。")], options).state, "ended");
      assert.equal(follow(before, a, [note("开头。", a, "结尾。")], options).state, "unchanged");
      assert.equal(follow(before, b, [note("开头。", b, "结尾。")], options).state, "unchanged");
    }
  });

  it("of equal lines, a comment stays on the one below the line that it stood below", () => {
    const before = note("甲：", "待定", "乙：", "待定", "丙：", "待定"), at = (text, label) => text.indexOf("待定", text.indexOf(label));
    const spot = (label, later) => trackAnchor({ base: { id: "v0", text: before, from: at(before, label), to: at(before, label) + 2 }, versions: [{ id: "v1", text: later }], mode: "text" });
    const removed = note("甲：", "待定", "丙：", "待定"), added = note("甲：", "待定", "丁：", "待定", "乙：", "待定", "丙：", "待定");
    assert.equal(spot("甲", removed).from, at(removed, "甲"));
    assert.equal(spot("丙", removed).from, at(removed, "丙"));
    assert.equal(spot("乙", removed).state, "ended");
    for (const label of ["甲", "乙", "丙"]) assert.equal(spot(label, added).from, at(added, label));
  });

  it("a comment on a table cell stays in its row when every row is padded anew, a column is added or the rows are sorted", () => {
    const table = (rows, width = 2, column = "") => ["说明。", "", ...[["事项", "状态"], ["-".repeat(width), "--"], ...rows].map(([name, state]) => `| ${name.padEnd(width)} | ${state} |${column}`)].join("\n") + "\n";
    const rows = [["预算", "完成"], ["合同", "待定"], ["人员", "待定"]];
    for (const after of [table(rows, 9), table(rows, 2, " 甲 |"), table([...rows].reverse())]) {
      const result = follow(table(rows), "待定", [after]);
      assert.equal(result.passage, "待定");
      assert.ok(after.slice(after.lastIndexOf("\n", result.from) + 1).startsWith("| 合同"));
    }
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
