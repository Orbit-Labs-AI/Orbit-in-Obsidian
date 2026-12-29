import assert from "node:assert/strict";
import { test } from "node:test";
import { computeDiff, rowsOf, tokenizeWords, wordRanges } from "../../src/ui/parts/diff/engine.ts";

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
