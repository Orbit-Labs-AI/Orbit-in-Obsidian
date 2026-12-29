import assert from "node:assert/strict";
import { test } from "node:test";
import { roomFor, standApart } from "../../src/ui/parts/margin/layout.ts";

const tops = (...given: Parameters<typeof standApart>) => [...standApart(...given)];

test("cards stand at their lines, move apart where they would overlap, and what speaks of the whole note comes first", () => {
  assert.deepEqual(tops([{ id: "a", line: 100, height: 60 }, { id: "b", line: 110, height: 40 }, { id: "c", line: 300, height: 30 }, { id: "note", line: null, height: 20 }]),
    [["note", 0], ["a", 100], ["b", 168], ["c", 300]]);
});
test("the first one stands exactly at its line and the others make room, but nobody leaves the top of the strip", () => {
  assert.deepEqual(tops([{ id: "a", line: 100, height: 60 }, { id: "b", line: 110, height: 40 }, { id: "c", line: 120, height: 30 }], { first: "b" }), [["a", 42], ["b", 110], ["c", 158]]);
  assert.deepEqual(tops([{ id: "a", line: 20, height: 60 }, { id: "b", line: 30, height: 40 }], { first: "b" }), [["a", 0], ["b", 68]]);
});
test("ten cards at neighbouring lines keep their order and never overlap, whichever is first", () => {
  const items = Array.from({ length: 10 }, (_, index) => ({ id: String(index), line: 400 + index * 24, height: 90 }));
  for (const first of [null, ...items.map(one => one.id)]) {
    const found = tops(items, { first });
    assert.deepEqual(found.map(([id]) => id), items.map(one => one.id));
    for (const [index, [, top]] of found.entries()) if (index) assert.ok(top - found[index - 1]![1] >= 98, `${first}: ${index}`);
    if (first) assert.ok(new Map(found).get(first)! >= items[Number(first)]!.line);
  }
});
test("cards stand free beside a narrow text in a wide pane, need room beside a wide text, and find none in a small pane", () => {
  assert.deepEqual([roomFor(1400, 700, 280), roomFor(1100, 700, 280), roomFor(1400, 1300, 280), roomFor(1400, null, 280), roomFor(600, 700, 280), roomFor(390, 700, 280)], ["free", "moves", "moves", "moves", "none", "none"]);
});
