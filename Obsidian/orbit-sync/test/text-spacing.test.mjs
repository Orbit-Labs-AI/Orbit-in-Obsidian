import { test } from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-testkit/loader.cjs";

const { withSpacing } = createSandbox({}).source("orbit-sync/src/text-spacing.js");
const text = list => list.map(line => `${line}\n`).join("");

function spaced(merged, sides, { conflict = null, code = [] } = {}) {
  const versions = [[], ...sides].map(list => list.map(line => `${line}\n`)), at = conflict && text(merged.slice(0, conflict[0]).map(([line]) => line)).length;
  const conflicts = conflict ? [{ from: at, to: at + text(merged.slice(...conflict).map(([line]) => line)).length }] : [];
  const result = withSpacing({ text: text(merged.map(([line]) => line)), conflicts, origins: merged.map(([, ours = -1, theirs = -1]) => [-1, ours, theirs]) }, versions, versions.map(list => list.map(line => code.includes(line.trimEnd()))));
  return { lines: result.text.split("\n").slice(0, -1), quotes: result.conflicts.map(({ from, to }) => result.text.slice(from, to)), origins: result.origins.length };
}

test("two paragraphs that stood apart in every version get a blank line, and a conflict keeps its own words", () => {
  const sides = [["甲", "", "乙"], ["丙", "", "丁"]];
  for (const [conflict, quote] of [[[0, 1], "甲\n"], [[1, 2], "丁\n"]]) {
    const { lines, quotes, origins } = spaced([["甲", 0], ["丁", undefined, 2]], sides, { conflict });
    assert.deepEqual([lines, quotes, origins], [["甲", "", "丁"], [quote], 3]);
  }
  assert.deepEqual(spaced([["甲", 0], ["乙", 1]], [["甲", "乙"], []]).lines, ["甲", "乙"]);
  assert.deepEqual(spaced([["甲", 0], ["丁", undefined, 1]], [["甲"], ["丙", "丁"]]).lines, ["甲", "丁"]);
});

test("the items of a close list stay close, whoever wrote them, and those of a loose list stay loose", () => {
  const close = [["清单", "", "- 甲", "- 乙", "", "结尾"], ["清单", "", "- 丙", "- 丁", "", "结尾"]], loose = [["- 甲", "", "- 乙", "", "- 戊"], ["- 己", "", "- 丙", "", "- 丁"]];
  for (const mark of ["- ", "> - ", "1. "]) {
    const marked = list => list.map(line => line.replace(/^- /, mark)), pair = (first, second) => [[`${mark}乙`, first], [`${mark}丙`, undefined, second]];
    assert.deepEqual(spaced(pair(3, 2), close.map(marked)).lines, [`${mark}乙`, `${mark}丙`]);
    assert.deepEqual(spaced(pair(2, 2), loose.map(marked)).lines, [`${mark}乙`, "", `${mark}丙`]);
  }
});

test("of two blank lines that never stood together one goes, never the one inside a conflict, and none is left over at the end", () => {
  const sides = [["甲", "", "乙"], ["丙", "", "丁"]], merged = [["甲", 0], ["", 1], ["", undefined, 1], ["丁", undefined, 2]];
  assert.deepEqual(spaced(merged, sides).lines, ["甲", "", "丁"]);
  assert.deepEqual(spaced(merged, sides, { conflict: [2, 4] }).quotes, ["\n丁\n"]);
  assert.deepEqual(spaced(merged, sides, { conflict: [0, 4] }).lines, ["甲", "", "", "丁"]);
  assert.deepEqual(spaced([["甲", 0], ["", 1]], sides).lines, ["甲"]);
  assert.deepEqual(spaced([["甲", 0], ["", 1], ["", 2]], [["甲", "", ""], []]).lines, ["甲", "", ""]);
});

test("nothing is added to code or taken from it", () => {
  const sides = [["a = 1", "", "b = 2"], ["c = 3", "", "d = 4"]], code = ["a = 1", "", "b = 2", "c = 3", "d = 4"];
  assert.deepEqual(spaced([["a = 1", 0], ["d = 4", undefined, 2]], sides, { code }).lines, ["a = 1", "d = 4"]);
  assert.deepEqual(spaced([["a = 1", 0], ["", 1], ["", undefined, 1], ["d = 4", undefined, 2]], sides, { code }).lines, ["a = 1", "", "", "d = 4"]);
});
