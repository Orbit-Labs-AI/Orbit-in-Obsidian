import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { Key } from "../../../src/kernel/index.ts";
import type { Desk } from "../../../src/modules/detail/desk.ts";
import { Pair, type Seat } from "../../../src/modules/detail/pair.ts";

interface Fake extends Seat { readonly name: string; items: Key[] }
function begin(roomy = true) {
  const seats: Fake[] = [], fronts: string[] = [];
  const seat = (name: string): Fake => {
    const one: Fake = {
      name, items: [], roomy, get open() { return one.items.length > 0 || name === "side"; }, front() { fronts.push(name); },
      desk: { holds: (item: Key) => one.items.includes(item), open: async ({ item }: { item: Key }, byAgent: boolean) => { if (byAgent) return "offered"; if (!one.items.includes(item)) one.items.push(item); return "dialog"; } } as unknown as Desk,
    };
    return one;
  };
  const pair: Pair = new Pair(() => { const one = seat("dialog " + (seats.length + 1)); seats.push(one); return one; });
  return { pair, seats, fronts, seat, stand: () => seats.map(({ items }) => [...items]) };
}
const [a, b, c, d]: Key[] = ["task:a", "task:b", "task:c", "decision:d"];

test("a second item opens beside the first, a third in place of nothing but in the one beside, and never the same item twice", { tags: ["detail.beside"] }, async () => {
  const { pair, seats, fronts, stand } = begin();
  await pair.open({ item: a!, beside: true });
  deepStrictEqual(stand(), [[a]]);
  await pair.open({ item: b!, beside: true });
  deepStrictEqual(stand(), [[a], [b]]);
  await pair.open({ item: c!, beside: true }, false, seats[0]!.desk);
  deepStrictEqual(stand(), [[a], [b, c]]);
  fronts.length = 0;
  await pair.open({ item: a! }, false, seats[1]!.desk);
  deepStrictEqual([stand(), fronts], [[[a], [b, c]], ["dialog 1"]]);
});

test("without room it opens in place, where one comes back from", { tags: ["detail.beside"] }, async () => {
  const { pair, stand } = begin(false);
  await pair.open({ item: a! });
  await pair.open({ item: b!, beside: true });
  deepStrictEqual(stand(), [[a, b]]);
});

test("what is opened from outside goes to the dialog used last, and to the other once that is closed", async () => {
  const { pair, seats, stand } = begin();
  await pair.open({ item: a! });
  await pair.open({ item: b!, beside: true });
  pair.use(seats[1]!.desk);
  await pair.open({ item: c! });
  deepStrictEqual(stand(), [[a], [b, c]]);
  seats[1]!.items = [];
  await pair.open({ item: d! });
  deepStrictEqual(stand(), [[a, d], []]);
  deepStrictEqual(pair.left(seats[1]!.desk), seats[0]!.desk);
});

test("while something is held at the side items open there, one beside it in a dialog, and an agent only offers", async () => {
  const { pair, seat, stand } = begin(), side = pair.side = seat("side");
  deepStrictEqual([await pair.open({ item: a! }), side.items, stand()], ["side", [a], []]);
  deepStrictEqual([await pair.open({ item: b!, beside: true }), stand()], ["dialog", [[b]]]);
  deepStrictEqual([await pair.open({ item: c! }, true), side.items], ["offered", [a]]);
  pair.side = null;
  await pair.open({ item: d! });
  deepStrictEqual(stand(), [[b, d]]);
});
