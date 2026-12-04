import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { TRACK_RULES, trackAnchor } = require("../collab/anchor-track.js");

const FRONT = "---\nOwner: maint\n---\n";
const at = (text, needle) => { const from = text.indexOf(needle); assert.ok(from >= 0, needle); return { from, to: from + needle.length }; };
const versions = (...texts) => texts.map((text, index) => ({ id: "v" + (index + 1), text }));
const follow = (base, needle, later, options = {}) => { const range = at(base, needle); return trackAnchor({ base: { id: "v0", text: base, ...range }, versions: versions(...later), ...options }); };
const passage = (result, later) => result.from === null ? null : later.at(-1).slice(result.from, result.to);

describe("comment anchors follow the note's history by the decision table", () => {
  it("the table names fourteen rows: seven to continue, four to end, three to resume", () => {
    assert.deepEqual(Object.keys(TRACK_RULES), ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "E1", "E2", "E3", "E4", "R1", "R2", "R3"]);
  });

  it("C1: edits outside the passage shift it, and the passage is unchanged", () => {
    const base = FRONT + "Intro.\n\nThe commented paragraph stays as it is.\n\nEnd.\n";
    const later = [base.replace("Intro.", "A longer introduction.\n\nAnother paragraph."), base.replace("Intro.", "A longer introduction.\n\nAnother paragraph.").replace("End.", "The end changed.")];
    const result = follow(base, "The commented paragraph stays as it is.", later, { mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "unchanged"); assert.equal(passage(result, later), "The commented paragraph stays as it is.");
  });

  it("C2: edits inside the passage, up to a complete rewrite in place over several versions, keep it", () => {
    const base = FRONT + "Before.\n\n旧的段落说的是一件事情。\n\nAfter.\n";
    const v1 = base.replace("旧的段落说的是一件事情。", "旧的段落现在说的是两件事情。"), v2 = v1.replace("旧的段落现在说的是两件事情。", "完全重写后的段落，与原来的文字没有共同之处。");
    const result = follow(base, "旧的段落说的是一件事情。", [v1, v2], { mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "followed"); assert.equal(result.changed, true);
    assert.equal(passage(result, [v1, v2]), "完全重写后的段落，与原来的文字没有共同之处。");
    assert.ok(result.trail.some(step => step.rule === "C2"));
  });

  it("C3: a followed list or table grows with its items and rows", () => {
    const base = FRONT + "## List\n- one\n- two\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.\n";
    const later = [base.replace("- two\n", "- two\n- three\n- four\n").replace("| 1 | 2 |\n", "| 1 | 2 |\n| 3 | 4 |\n")];
    const list = follow(base, "- one\n- two", later, { mode: "structure", kind: "list" });
    assert.equal(list.state, "followed"); assert.equal(passage(list, later), "- one\n- two\n- three\n- four");
    const table = follow(base, "| a | b |\n| - | - |\n| 1 | 2 |", later, { mode: "structure", kind: "table" });
    assert.equal(passage(table, later), "| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |");
  });

  it("C4: a passage removed here and inserted elsewhere in the same version moves with it", () => {
    const base = FRONT + "First.\n\nThis paragraph will move down to the end of the note.\n\nSecond.\n\nThird.\n";
    const later = [FRONT + "First.\n\nSecond.\n\nThird.\n\nThis paragraph will move down to the end of the note.\n"];
    const result = follow(base, "This paragraph will move down to the end of the note.", later, { mode: "structure", kind: "paragraph" });
    assert.notEqual(result.state, "ended"); assert.equal(passage(result, later), "This paragraph will move down to the end of the note.");
  });

  it("C5: the versions of a renamed note, as the history source yields them, are followed like any other", () => {
    const base = FRONT + "Kept text across the rename.\n";
    const result = trackAnchor({ base: { id: "v0", text: base, ...at(base, "Kept text across the rename.") }, versions: [{ id: "v1", path: "New/place.md", text: base + "\nMore.\n" }], mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "unchanged"); assert.equal(result.version, "v1");
  });

  it("C6: a paragraph that becomes a list item stays the followed structure", () => {
    const base = FRONT + "Intro.\n\nA sentence that turns into a list item.\n\nEnd.\n";
    const later = [base.replace("A sentence that turns into a list item.", "- A sentence that turns into a list item.")];
    const result = follow(base, "A sentence that turns into a list item.", later, { mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "followed"); assert.equal(result.kind, "item"); assert.ok(result.trail.some(step => step.rule === "C6"));
  });

  it("E1: a passage removed with nothing inserted elsewhere ends, keeping its last text, the version and the reason", () => {
    const base = FRONT + "Keep.\n\nThis paragraph is deleted later.\n\nKeep too.\n";
    const v1 = base.replace("This paragraph is deleted later.", "This paragraph is deleted later, after one edit."), v2 = v1.replace("This paragraph is deleted later, after one edit.\n\n", "");
    const result = follow(base, "This paragraph is deleted later.", [v1, v2], { mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "ended"); assert.equal(result.rule, "E1"); assert.equal(result.endedAt, "v2"); assert.equal(result.reason, "removed");
    assert.equal(result.last.text, "This paragraph is deleted later, after one edit."); assert.equal(result.last.version, "v1");
  });

  it("E2 and R2: a table that loses its delimiter row ends as broken, and following resumes when the row comes back", () => {
    const base = FRONT + "| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.\n";
    const broken = base.replace("| - | - |\n", ""), repaired = base.replace("| 1 | 2 |", "| 1 | 2 |\n| 5 | 6 |");
    const ended = follow(base, "| a | b |\n| - | - |\n| 1 | 2 |", [broken], { mode: "structure", kind: "table" });
    assert.equal(ended.state, "ended"); assert.equal(ended.rule, "E2");
    const resumed = follow(base, "| a | b |\n| - | - |\n| 1 | 2 |", [broken, repaired], { mode: "structure", kind: "table" });
    assert.equal(resumed.state, "followed"); assert.ok(resumed.trail.some(step => step.rule === "R2"));
    assert.equal(passage(resumed, [broken, repaired]), "| a | b |\n| - | - |\n| 1 | 2 |\n| 5 | 6 |");
  });

  it("E2: a code block whose fence is removed is broken", () => {
    const base = FRONT + "```js\nconst a = 1;\n```\n\nEnd.\n";
    const result = follow(base, "```js\nconst a = 1;\n```", [base.replace("```js\n", "").replace("\n```\n", "\n")], { mode: "structure", kind: "code" });
    assert.equal(result.state, "ended"); assert.equal(result.rule, "E2");
  });

  it("E3 and R3: a deleted note ends following, and a restored note resumes it", () => {
    const base = FRONT + "A paragraph of a note that is deleted and restored.\n";
    const ended = follow(base, "A paragraph of a note that is deleted and restored.", [null], { mode: "structure", kind: "paragraph" });
    assert.equal(ended.state, "ended"); assert.equal(ended.rule, "E3");
    const later = [null, FRONT + "Restored with a new first line.\n\nA paragraph of a note that is deleted and restored.\n"];
    const resumed = trackAnchor({ base: { id: "v0", text: base, ...at(base, "A paragraph of a note that is deleted and restored.") }, versions: later.map((text, index) => ({ id: "v" + (index + 1), text })), mode: "structure", kind: "paragraph" });
    assert.equal(resumed.state, "unchanged"); assert.ok(resumed.trail.some(step => step.rule === "R3"));
  });

  it("R1: a removed passage that comes back exactly in a later version is followed again from there", () => {
    const base = FRONT + "One.\n\nThe paragraph that is cut and pasted back.\n\nTwo.\n";
    const v1 = base.replace("The paragraph that is cut and pasted back.\n\n", ""), v2 = v1 + "\nThe paragraph that is cut and pasted back.\n";
    const result = follow(base, "The paragraph that is cut and pasted back.", [v1, v2], { mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "unchanged"); assert.ok(result.trail.some(step => step.rule === "R1"));
    assert.equal(passage(result, [v1, v2]), "The paragraph that is cut and pasted back.");
  });

  it("characters: a selection retyped exactly in place keeps to its characters (C2)", () => {
    const base = FRONT + "A long sentence that holds 不断积累 in the middle and goes on.\n";
    const retyped = follow(base, "不断积累", [base.replace("不断积累", "持续沉淀")]);
    assert.equal(retyped.state, "followed"); assert.equal(retyped.widened, false); assert.equal(passage(retyped, [base.replace("不断积累", "持续沉淀")]), "持续沉淀");
  });

  it("C7: a selection whose characters are rewritten away continues on its enclosing paragraph, keeps the selection in the trail, and ends only with the paragraph", () => {
    const base = FRONT + "Intro.\n\nA long sentence that holds 不断积累 in the middle and goes on.\n\nEnd.\n";
    const v1 = base.replace("A long sentence that holds 不断积累 in the middle and goes on.", "完全重写的长句子，留下了别的意思，与原来无关。"), v2 = v1.replace("完全重写的长句子，留下了别的意思，与原来无关。\n\n", "");
    const widened = follow(base, "不断积累", [v1]);
    assert.equal(widened.state, "followed"); assert.equal(widened.rule, "C7"); assert.equal(widened.widened, true); assert.equal(widened.kind, "paragraph");
    assert.equal(passage(widened, [v1]), "完全重写的长句子，留下了别的意思，与原来无关。");
    assert.deepEqual(widened.trail.find(step => step.rule === "C7"), { version: "v1", rule: "C7", selection: "不断积累" });
    const ended = follow(base, "不断积累", [v1, v2]);
    assert.equal(ended.state, "ended"); assert.equal(ended.rule, "E1"); assert.equal(ended.reason, "removed"); assert.equal(ended.endedAt, "v2");
    assert.equal(ended.last.text, "完全重写的长句子，留下了别的意思，与原来无关。");
  });

  it("C7: a selection in a list item whose item is rewritten stays on the item, and one in a heading stays on the heading line", () => {
    const base = FRONT + "## 第一部分的内容\n\n- 第一项保持不变\n- 第二项提到不断积累的经验\n\nEnd.\n";
    const v1 = base.replace("第二项提到不断积累的经验", "这一项被整体改写为别的内容").replace("## 第一部分的内容", "## Overview of the plan");
    const item = follow(base, "不断积累", [v1]);
    assert.equal(item.rule, "C7"); assert.equal(item.kind, "item"); assert.equal(passage(item, [v1]), "- 这一项被整体改写为别的内容");
    const heading = follow(base, "第一部分", [v1]);
    assert.equal(heading.rule, "C7"); assert.equal(heading.kind, "heading"); assert.equal(passage(heading, [v1]), "## Overview of the plan");
  });

  it("C2 inside a replacing hunk: a hunk that removed exactly the block makes its inserted lines the passage", () => {
    const base = FRONT + "Keep.\n\nThe old paragraph says one thing.\n\nKeep too.\n";
    const later = [base.replace("The old paragraph says one thing.", "First new line.\nSecond new line.")];
    const result = follow(base, "The old paragraph says one thing.", later, { mode: "structure", kind: "paragraph" });
    assert.equal(result.state, "followed"); assert.equal(passage(result, later), "First new line.\nSecond new line.");
  });

  it("C2 inside a larger hunk: blocks pair in order by evidence, then by position when both sides count the same blocks, and a block without a partner ends as replaced", () => {
    const base = FRONT + "Top.\n\n第一段讲的是团队如何开始合作。\n\n第二段讲的是工具的选择和理由。\n\n第三段讲的是以后要做的事情。\n\nBottom.\n";
    const three = FRONT + "Top.\n\n- 开头换成了别的话\n- 第二段讲的是工具的选择和理由，补充一句\n- 结尾也换成了新的话\n\nBottom.\n";
    const byEvidence = follow(base, "第二段讲的是工具的选择和理由。", [three], { mode: "structure", kind: "paragraph" });
    assert.equal(byEvidence.state, "followed"); assert.equal(passage(byEvidence, [three]), "- 第二段讲的是工具的选择和理由，补充一句");
    const byPosition = follow(base, "第三段讲的是以后要做的事情。", [three], { mode: "structure", kind: "paragraph" });
    assert.equal(byPosition.state, "followed"); assert.equal(passage(byPosition, [three]), "- 结尾也换成了新的话");
    const two = FRONT + "Top.\n\n- 新的第一项\n- 第三段讲的是以后要做的事情，变成了一项\n\nBottom.\n";
    const alone = follow(base, "第一段讲的是团队如何开始合作。", [two], { mode: "structure", kind: "paragraph" });
    assert.equal(alone.state, "ended"); assert.equal(alone.rule, "E1"); assert.equal(alone.reason, "replaced");
    const paired = follow(base, "第三段讲的是以后要做的事情。", [two], { mode: "structure", kind: "paragraph" });
    assert.equal(paired.state, "followed"); assert.equal(paired.kind, "item"); assert.equal(passage(paired, [two]), "- 第三段讲的是以后要做的事情，变成了一项");
  });

  it("characters: an edit that straddles a selection's edge takes away the characters it replaced and adds nothing around them", () => {
    const base = FRONT + "开头的话，这里是被选中的几个字，后面接着说别的事情。\n";
    const v1 = base.replace("开头的话，这里是被选", "前面整句换成了另一段话，被选"), v2 = v1.replace("几个字，后面接着说别的事情。", "几个字和一大段新加的文字。");
    const result = follow(base, "这里是被选中的几个字", [v1, v2]);
    assert.equal(result.state, "followed"); assert.equal(result.widened, false); assert.equal(passage(result, [v1, v2]), "被选中的几个字");
  });

  it("E1: a block deleted together with its heading ends with the reason removed, not replaced", () => {
    const base = FRONT + "Intro.\n\n## 2.2 Section\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n## 2.3 Next\n\nText.\n";
    const later = [base.replace("## 2.2 Section\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n", "")];
    const result = follow(base, "| a | b |\n| - | - |\n| 1 | 2 |", later, { mode: "structure", kind: "table" });
    assert.equal(result.state, "ended"); assert.equal(result.rule, "E1"); assert.equal(result.reason, "removed");
  });

  it("a walk resumed from a checkpoint ends where a walk over all versions ends", () => {
    const base = FRONT + "Intro.\n\nA long sentence that holds 不断积累 in the middle and goes on.\n\nEnd.\n";
    const v1 = base.replace("Intro.", "Intro, longer."), v2 = v1.replace("A long sentence that holds 不断积累 in the middle and goes on.", "完全重写的长句子。"), v3 = v2.replace("End.", "The end.");
    const whole = follow(base, "不断积累", [v1, v2, v3]);
    const first = follow(base, "不断积累", [v1, v2]);
    const rest = trackAnchor({ base: { id: "v2", text: v2 }, versions: [{ id: "v3", text: v3 }], resume: first.checkpoint });
    assert.deepEqual({ ...rest, checkpoint: null }, { ...whole, checkpoint: null });
  });

  it("characters: a text selection inside a paragraph keeps its characters when the rest of the line changes, and follows an edit inside it", () => {
    const base = FRONT + "Start of the line, the selected words, end of the line.\n";
    const v1 = base.replace("Start of the line", "A new start of this line"), v2 = v1.replace("the selected words", "the selected and edited words");
    const kept = follow(base, "the selected words", [v1]);
    assert.equal(kept.state, "unchanged"); assert.equal(passage(kept, [v1]), "the selected words");
    const edited = follow(base, "the selected words", [v1, v2]);
    assert.equal(edited.state, "followed"); assert.equal(passage(edited, [v1, v2]), "the selected and edited words");
  });
});
