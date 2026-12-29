import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { signs } from "../../src/ui/brand.ts";
import { fit, place, stretch, type Box, type Want } from "../../src/ui/place.ts";
import { Heights, seen } from "../../src/ui/rows.ts";
import { flatten, landing, type Item } from "../../src/ui/tree.ts";
import { asWritten, fill, inLanguage } from "../../src/ui/words.ts";

const room: Box = { left: 0, top: 0, width: 1000, height: 800 };
const want: Want = { anchor: { left: 100, top: 100, width: 80, height: 30 }, size: { width: 200, height: 300 }, room, side: "below", align: "start", gap: 4, edge: 8 };

test("the mark of Orbit is the round O of the brand, drawn into the box of a sign", () => {
  const svg = readFileSync(new URL("../../../../docs/assets/readme/orbit-o-icon.svg", import.meta.url), "utf8"), mark = signs["orbit-mark"], pathOf = (text: string) => / d="([^"]+)"/.exec(text)![1]!;
  assert.equal(pathOf(mark), pathOf(svg));
  const [, x, y, scale] = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(mark)!.map(Number), numbers = pathOf(mark).match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const across = numbers.filter((_, index) => index % 2 === 0).map(one => x! + one * scale!), along = numbers.filter((_, index) => index % 2 === 1).map(one => y! + one * scale!);
  const wide = Math.max(...across) - Math.min(...across), high = Math.max(...along) - Math.min(...along);
  assert.ok(Math.min(...across, ...along) >= 0 && Math.max(...across, ...along) <= 24, "nothing is cut off");
  assert.ok(Math.abs(wide / high - 1) < 0.03, `it is round: ${wide} by ${high}`);
});

test("words are filled in both languages at once, and a missing value is an error", () => {
  const words = fill(["删除“{title}”", "Delete “{title}”"], { title: asWritten("计划 A") });
  assert.equal(inLanguage(words, "zh"), "删除“计划 A”");
  assert.equal(inLanguage(words, "en"), "Delete “计划 A”");
  assert.throws(() => fill(["{a}", "{a}"], {}), /No value for \{a\}/);
});

test("a layer lies beside its anchor and turns to the other side only when that one has more space", () => {
  assert.deepEqual(place(want), { side: "below", left: 100, top: 134, width: 200, height: 300 });
  const low = place({ ...want, anchor: { ...want.anchor, top: 700 } });
  assert.deepEqual([low.side, low.top], ["above", 396]);
  const tight = place({ ...want, room: { ...room, height: 300 }, anchor: { ...want.anchor, top: 60 } });
  assert.deepEqual([tight.side, tight.height], ["below", 198], "it stays where there is more space and gets lower");
});

test("a layer stays inside the seen room for every anchor, also above the keyboard of a phone", () => {
  const seenRoom: Box = { left: 0, top: 120, width: 360, height: 300 };
  for (let left = -50; left < 420; left += 47) for (let top = 60; top < 500; top += 41) for (const side of ["below", "above", "after", "before"] as const) for (const align of ["start", "center", "end"] as const) {
    const at = place({ ...want, room: seenRoom, side, align, anchor: { left, top, width: 40, height: 24 } });
    assert.ok(at.left >= 8 && at.left + at.width <= 352.001 && at.top >= 128 && at.top + at.height <= 412.001, JSON.stringify({ left, top, side, align, at }));
  }
});

test("a window that was remembered on a larger screen comes back whole", () => {
  assert.deepEqual(fit({ left: 1500, top: -40, width: 1400, height: 300 }, room, { width: 320, height: 200 }), { left: 0, top: 0, width: 1000, height: 300 });
});

test("pulling one edge never moves the opposite one and stops at the least size and at the room", () => {
  const box: Box = { left: 200, top: 200, width: 400, height: 300 }, least = { width: 320, height: 200 };
  for (const edge of ["n", "e", "s", "w", "ne", "se", "sw", "nw"] as const) for (const [dx, dy] of [[-900, -900], [900, 900], [-30, 20], [15, -25]] as const) {
    const at = stretch(box, edge, dx, dy, room, least);
    if (!edge.includes("w")) assert.equal(at.left, 200); else assert.equal(at.left + at.width, 600);
    if (!edge.includes("n")) assert.equal(at.top, 200); else assert.equal(at.top + at.height, 500);
    assert.ok(at.width >= 320 && at.height >= 200 && at.left >= 0 && at.top >= 0 && at.left + at.width <= 1000 && at.top + at.height <= 800, edge);
  }
});

test("the rows drawn always cover the view, whatever heights were measured", () => {
  const heights = new Heights<number>(32), keys = Array.from({ length: 2000 }, (_, index) => index);
  heights.setKeys(keys);
  assert.equal(heights.total, 64000);
  heights.measure(keys.filter(key => key % 3 === 0).map(key => [key, 20 + (key * 7) % 90] as const), 0);
  for (let top = 0; top < heights.total; top += 777) {
    const [from, to] = seen(heights, top, 600, 0);
    assert.ok(heights.top(from) <= top && heights.top(to) >= Math.min(top + 600, heights.total), `at ${top}: ${from} to ${to}`);
    assert.ok(to - from < 60);
  }
  assert.equal(seen(heights, heights.total, 600, 0)[1], 2000, "the end can be reached");
  assert.deepEqual(seen(new Heights(32), 0, 600, 6), [0, 0]);
});

test("a row that is measured above the view tells by how much the view has to follow", () => {
  const heights = new Heights<string>(30);
  heights.setKeys(["a", "b", "c", "d"]);
  assert.deepEqual(heights.measure([["a", 50], ["d", 90]], 2), { changed: true, moved: 20 });
  assert.deepEqual(heights.measure([["a", 50]], 2), { changed: false, moved: 0 });
  heights.setKeys(["x", "a", "b"]);
  assert.equal(heights.top(2), 80, "a measured height follows its key");
});

type Task = { id: string; parent: string | null };
const task = (id: string, parent: string | null = null): Task => ({ id, parent });
const forest = [task("a"), task("a1", "a"), task("a2", "a"), task("a21", "a2"), task("b"), task("c")];
const lay = (rows: readonly Task[], closed: readonly string[] = []) => flatten(rows, row => row.id, row => row.parent, new Set(closed));
const line = (items: readonly Item<Task>[]) => items.map(item => "-".repeat(item.level) + item.id).join(" ");

test("rows stand below their parent in the order they came, and a closed one hides all below it", () => {
  assert.equal(line(lay(forest)), "a -a1 -a2 --a21 b c");
  assert.equal(line(lay([...forest].reverse())), "c b a -a2 --a21 -a1");
  assert.equal(line(lay(forest, ["a"])), "a b c");
  assert.deepEqual(lay(forest)[2], { row: forest[2], id: "a2", level: 1, parent: "a", open: true, position: 2, of: 2 });
  assert.equal(lay(forest)[1]!.open, null, "without children there is nothing to open");
});

test("a row whose parent is missing or above itself in a circle is still shown, once", () => {
  assert.equal(line(lay([task("x", "gone"), task("y", "z"), task("z", "y"), task("w", "w")])), "x w y -z");
});

test("a chain of fifty thousand levels is laid out like any other tree", () => {
  const chain = Array.from({ length: 50_000 }, (_, index) => task(`n${index}`, index ? `n${index - 1}` : null));
  const items = lay(chain);
  assert.deepEqual([items.length, items.at(-1)!.level], [50_000, 49_999]);
});

test("a dragged row lands where the line shows it, never inside itself", () => {
  const items = lay(forest);
  assert.deepEqual(landing(items, "b", 1, 1), { index: 1, level: 1, parent: "a", before: "a1" });
  assert.deepEqual(landing(items, "b", 4, 2), { index: 4, level: 2, parent: "a2", before: null });
  assert.deepEqual(landing(items, "b", 4, 9), { index: 4, level: 3, parent: "a21", before: null }, "at most one deeper than the row above");
  assert.deepEqual(landing(items, "a1", 6, 0), { index: 6, level: 0, parent: null, before: null });
  assert.deepEqual(landing(items, "c", 2, 0), { index: 2, level: 1, parent: "a", before: "a2" }, "not higher than the row below, or that one would change its parent");
  for (const index of [0, 1, 2, 3, 4]) assert.notEqual(landing(items, "a", index, 5)?.parent, "a");
  assert.equal(landing(items, "a", 2, 1), null);
});
