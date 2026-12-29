import assert from "node:assert/strict";
import { test } from "node:test";
import { World } from "../kit/world/world.ts";
import { applyDecisions, computeDiff, rowsOf, tokenizeWords, wordRanges, type Decision } from "../../src/ui/parts/diff/engine.ts";

test("tokenizes Chinese text without spaces, mixed Latin words, and emoji cleanly", () => {
  const toks = tokenizeWords("崇明东滩2026年观测🌊记录");
  assert.deepEqual(toks, ["崇", "明", "东", "滩", "2026", "年", "观", "测", "🌊", "记", "录"]);

  const { removed, added } = wordRanges("崇明东滩秋季迁徙观测记录", "崇明东滩冬季越冬观测报告");
  assert.deepEqual(
    removed.map(([s, e]) => "崇明东滩秋季迁徙观测记录".slice(s, e)),
    ["秋", "迁徙", "记录"],
  );
  assert.deepEqual(
    added.map(([s, e]) => "崇明东滩冬季越冬观测报告".slice(s, e)),
    ["冬", "越冬", "报告"],
  );
});

test("folds long unchanged regions into expandable context gaps while keeping surrounding lines", () => {
  const before = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行观测记录`);
  const after = [...before];
  after[1] = "第 2 行修订记录";
  after[38] = "第 39 行修订记录";

  const result = computeDiff(before.join("\n"), after.join("\n"));
  assert.equal(result.identical, false);
  assert.equal(result.additions, 2);
  assert.equal(result.deletions, 2);
  assert.equal(result.hunks.length, 2);
  const foldedGaps = rowsOf(result, new Set()).filter(b => b.kind === "folded");
  assert.equal(foldedGaps.length, 1);
  assert.ok(foldedGaps[0]!.count >= 25);
});

test("a line ending, a nested property, a table cell and an unclosed header are all part of the note", () => {
  for (const [a, b] of [["a", "a\n"], ["a\r\n", "a\n"], ["", "\r"], ["---\nmeta:\n  who: A\n---", "---\nmeta:\n  who: B\n---"], ["---\nkey: ", "---\nkey:"], ["| 鸟 | 4 |", "| 鸟 | 8 |"]] as const) {
    const diff = computeDiff(a, b);
    assert.equal(diff.identical, false);
    assert.equal(diff.hunks.length, 1);
    assert.equal(diff.beforeLines.join(""), a);
    assert.equal(diff.afterLines.join(""), b);
    assert.ok(computeDiff(b, b).identical);
  }
});

test("the same words at another place, or new words at the same place, cannot inherit a decision", () => {
  const before = "a\nx\na\n", after = "b\nx\nb\n";
  const { passage } = computeDiff(before, after).hunks[1]!;
  const choices = [{ passage, choice: "after" }] as const;
  assert.equal(applyDecisions(before, after, choices), "a\nx\nb\n");
  assert.equal(applyDecisions(before, "a\nx\nb\n", choices), "a\nx\nb\n");
  assert.equal(applyDecisions(before, "b\nx\nc\n", choices), before);
  assert.equal(applyDecisions(before, "b\nx\na\n", choices), before);
  assert.equal(applyDecisions(before, "bb\nx\nb\n", choices), before);
  assert.equal(applyDecisions("aaaa\nx\na\n", after, choices), "aaaa\nx\na\n");
});

test("generated whole notes, edits and partial decisions keep every unchosen byte", () => {
  const world = new World(24);
  const line = () => world.pick(["", "  ", "🌊", "\uFEFF---", "---", "tags:", " - 甲", "  note: |", "# 字", "x", "| A | B |", "e\u0301"]) + world.pick(["\n", "\r\n", "\r", ""]);
  for (let round = 0; round < 800; round++) {
    const original = Array.from({ length: world.below(60) }, line);
    const edited = [...original];
    for (let i = world.below(15); i; i--) edited.splice(world.below(edited.length + 1), world.below(4), ...Array.from({ length: world.below(4) }, line));
    const before = original.join(""), after = edited.join("");
    const { identical, hunks } = computeDiff(before, after);
    assert.equal(identical, before === after);
    assert.equal(hunks.length === 0, identical);
    const decisions: Decision[] = [];
    let expected = before;
    for (const { passage } of hunks.toReversed()) {
      for (const side of ["before", "after"] as const) {
        const { from, text } = passage[side];
        assert.equal((side === "before" ? before : after).slice(from, from + text.length), text);
      }
      const choice = world.pick(["before", "after", null] as const);
      if (choice) decisions.push({ passage, choice });
      if (choice === "after") {
        const { from, text } = passage.before;
        expected = expected.slice(0, from) + passage.after.text + expected.slice(from + text.length);
      }
    }
    assert.equal(applyDecisions(before, after, decisions), expected);
    const changed = line() + after + line();
    const live = computeDiff(before, changed);
    const retained = decisions.filter(({ passage }) => live.hunks.some(h => JSON.stringify(h.passage) === JSON.stringify(passage)));
    assert.equal(applyDecisions(before, changed, decisions), applyDecisions(before, changed, retained));
    assert.equal(applyDecisions(before, after, []), before);
    assert.equal(applyDecisions(before, after, hunks.map(({ passage }) => ({ passage, choice: "after" }))), after);
  }
});
