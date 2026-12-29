import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangementOf, inOrder, isShown, moved, untouched, widened, type Arrangement } from "../../src/ui/parts/chart-grid/arrangement.ts";

const tiles = [{ id: "words", wide: 1 }, { id: "notes", wide: 1 }, { id: "year", wide: 4 }, { id: "trend" }, { id: "score", starts: "hidden" }] as const;
const ids = (arrangement: Arrangement, all: readonly { readonly id: string }[] = tiles) => inOrder(all, arrangement).map(({ id }) => id).join(" ");

test("a tile that the arrangement of a device doesn't know stands behind the one it follows in the list, and one that is away keeps its place", { tags: ["metrics.layout"] }, () => {
  const kept = moved(tiles, untouched, "trend", "words", false);
  assert.equal(ids(kept), "trend words notes year score");
  assert.equal(ids(kept, [tiles[0], tiles[1], { id: "comments" }, tiles[2], tiles[3], tiles[4]]), "trend words notes comments year score");
  const without = tiles.filter(({ id }) => id !== "notes"), again = moved(without, kept, "year", "trend", false);
  assert.equal(ids(again, without), "year trend words score");
  assert.equal(ids(again), "year trend words notes score");
  assert.equal(ids(moved(tiles, kept, "trend", "score", true)), "words notes year score trend");
  assert.equal(moved(tiles, kept, "trend", "trend", true), kept);
});

test("what starts hidden stays so until somebody adds it, also beside an arrangement of his own", { tags: ["metrics.layout"] }, () => {
  const kept = moved(tiles, untouched, "year", "words", false), shown = (arrangement: Arrangement) => tiles.filter(tile => isShown(tile, arrangement)).map(({ id }) => id).join(" ");
  assert.equal(shown(kept), "words notes year trend");
  assert.equal(shown({ ...kept, shown: { score: true, year: false } }), "words notes trend score");
});

test("only a number gets as narrow as one column, and nothing wider than six", { tags: ["metrics.layout"] }, () => {
  assert.deepEqual([widened(tiles[0], untouched, -1), widened(tiles[0], untouched, 1), widened(tiles[3], untouched, -1), widened(tiles[2], untouched, 1), widened(tiles[2], { ...untouched, wide: { year: 6 } }, 1)], [null, 2, null, 6, null]);
  assert.equal(widened(tiles[0], { ...untouched, wide: { words: 2 } }, -1), 1);
});

test("what the device has kept is taken as far as it can be read", { tags: ["metrics.layout"] }, () => {
  for (const nothing of [null, undefined, 7, "words", {}, { order: "words", shown: 3, wide: null }]) assert.deepEqual(arrangementOf(nothing), untouched);
  assert.deepEqual(arrangementOf({ order: ["year", 4, "year", "words"], shown: { year: false, words: "no" }, wide: { year: 6, words: 5 } }), { order: ["year", "words"], shown: { year: false }, wide: { year: 6 } });
});
