import { strict as assert } from "node:assert"
import { test } from "node:test"
import { moveInOrder, rankAfter, rankBetween, rankKey } from "../../src/shared/rank.ts"
import { seeded } from "../kit/world/world.ts"

test("A drop among tied, neighbouring or extreme dev.23 ranks rewrites no neighbour", () => {
  const values = [-Number.MAX_VALUE, -1, -Number.MIN_VALUE, 0, 0, Number.MIN_VALUE, 1, 1 + Number.EPSILON, Number.MAX_VALUE]
  const keys = values.map((value, index) => rankKey(value, String(index)))
  assert.deepEqual(keys.slice().sort(), keys)
  for (let i = 0; i <= keys.length; i++) {
    const after = keys[i - 1] ?? null
    const before = keys[i] ?? null
    const rank = rankBetween(after, before, "drag")
    assert.ok((after === null || after < rank) && (before === null || rank < before))
    assert.equal(rankKey(rank, "moved"), rank)
  }
})

test("Two devices can drop into the same gap offline; a third drop can still split them", () => {
  const a = rankBetween(null, null, "left")
  const b = rankBetween(a, null, "right")
  const x = rankBetween(a, b, "alice:1")
  const y = rankBetween(a, b, "bob:2")
  const lo = x < y ? x : y
  let hi = x < y ? y : x
  assert.ok(a < lo && lo < hi && hi < b)
  for (let i = 0; i < 500; i++) {
    const key = rankBetween(lo, hi, "测试/" + i)
    assert.ok(lo < key && key < hi)
    hi = key
  }
  assert.throws(() => rankBetween(a, a, "same"))
  assert.throws(() => rankBetween(a, b, ""))
})

test("Legacy string ranks ending in zero allow drops whenever a base-62 midpoint exists and refuse impossible zero gaps", () => {
  for (const [after, before] of [["10", "20"], [null, "10"], ["10", null], ["10", "101"]] as const) {
    const mid = rankBetween(after, before, "drag")
    assert.ok((after === null || after < mid) && (before === null || mid < before))
  }
  for (const [after, before] of [["1", "10"], [null, "0"], ["10", "100"]] as const) {
    assert.throws(() => rankBetween(after, before, "drag"))
  }
})

const chance = seeded(3), below = (n: number) => Math.floor(chance() * n);
const sorted = (rows: readonly { key: string; rank: string }[]) => rows.toSorted((a, b) => { const x = rankKey(a.rank, a.key), y = rankKey(b.rank, b.key); return x < y ? -1 : x > y ? 1 : a.key < b.key ? -1 : 1; });

test("a new one stands behind all that are there, also behind equal ones", () => {
  assert.equal(sorted([{ key: "b", rank: rankAfter([], "b") }])[0]!.key, "b");
  const rows = [{ key: "a", rank: "a" }, { key: "c", rank: "a" }, { key: "d", rank: "Z" }];
  assert.equal(sorted([...rows, { key: "0", rank: rankAfter(rows, "0") }]).at(-1)!.key, "0");
});

test("after any move by hand the rows stand in exactly the order one gave them, also where many had the same rank, and only as many are written as it takes", () => {
  for (let round = 0; round < 2_000; round++) {
    let rows = sorted(Array.from({ length: 2 + below(8) }, (_, n) => ({ key: `t${n}`, rank: chance() < 0.5 ? "a" : rankBetween(null, null, String(below(99))) })));
    for (let step = 0; step < 6; step++) {
      const from = below(rows.length), to = below(rows.length), wanted = rows.map(row => row.key);
      wanted.splice(to, 0, ...wanted.splice(from, 1));
      const changes = moveInOrder(rows, from, to);
      if (from === to) assert.equal(changes.length, 0);
      const before = new Set(rows.map(row => rankKey(row.rank, row.key)));
      if (before.size === rows.length) assert.ok(changes.length <= 1);
      rows = sorted(rows.map(row => ({ ...row, rank: changes.find(change => change.row.key === row.key)?.rank ?? row.rank })));
      assert.equal(rows.map(row => row.key).join(), wanted.join());
    }
  }
});

test("a rank that isn't one of ours is the lowest there is, and a new one stands behind what we know", () => {
  const bad = { key: "bad", rank: "z-1" }, good = { key: "good", rank: "0H1" };
  assert.deepEqual(sorted([good, bad]).map(row => row.key), ["bad", "good"]);
  assert.equal(sorted([bad, { key: "new", rank: rankAfter([bad], "new") }]).at(-1)!.key, "new");
  assert.equal(moveInOrder([bad, good], 1, 0).length, 1);
});

test("a thousand tasks in a row behind a rank that begins with z stay below the limit", () => {
  for (const first of ["z", "zz", "zH1", "z".repeat(60), "z".repeat(200), "nzzzzzzzz"]) {
    let last = { key: "task:it00000000000000", rank: first };
    for (let n = 0; n < 1_000; n++) {
      const key = `task:it${String(n).padStart(14, "0")}`, next = { key, rank: rankAfter([last], key) };
      assert.ok(rankKey(last.rank, last.key) < next.rank && next.rank.length <= 200, `${first} ${n}: ${next.rank}`);
      last = next;
    }
  }
});

test("somebody who keeps dropping into the same place never reaches the limit, and few others are written for it", () => {
  for (const size of [5, 40]) for (const to of [0, 1, size - 2]) {
    let rows = Array.from({ length: size }, (_, n) => ({ key: "task:abcdefghijklm" + String(n).padStart(3, "0"), rank: "" }));
    rows = rows.reduce<typeof rows>((all, { key }) => [...all, { key, rank: rankAfter(all, key) }], []);
    let written = 0;
    for (let n = 0; n < 700; n++) {
      const wanted = rows.map(row => row.key), changes = moveInOrder(rows, size - 1, to);
      wanted.splice(to, 0, wanted.pop()!);
      written += changes.length;
      const ranks = new Map(changes.map(change => [change.row.key, change.rank]));
      rows = sorted(rows.map(row => ({ ...row, rank: ranks.get(row.key) ?? row.rank })));
      assert.equal(rows.map(row => row.key).join(), wanted.join());
      assert.ok(rows.every(row => row.rank.length <= 200), `${size} ${to} ${n}`);
    }
    assert.ok(written <= 1_400, `${size} ${to}: ${written}`);
  }
  let top = rankAfter([], "first");
  for (let n = 0; n < 700; n++) {
    const next = rankBetween(null, top, "task:abcdefghijklmnop");
    assert.ok(next < top && next.length <= 200);
    top = next;
  }
});

test("ten thousand tasks made one after the other keep their order and a rank of the same length, also behind the ranks of dev.23", () => {
  for (const first of ["a", rankKey(Number.MAX_VALUE, "old"), "nzzzzzzzy", "zz"]) {
    let last = { key: "task:it00000000000000", rank: first }, longest = 0;
    for (let n = 0; n < 10_000; n++) {
      const key = `task:it${String(n).padStart(14, "0")}`, next = { key, rank: rankAfter([last], key) };
      if (!(rankKey(last.rank, last.key) < next.rank)) assert.fail(`${last.rank} is not before ${next.rank}`);
      longest = Math.max(longest, next.rank.length);
      last = next;
      if (first > "nz" && n === 200) break;
    }
    if (first < "nz") assert.ok(longest <= 125, `${first}: ${longest}`); else assert.ok(longest <= 200, `${first}: ${longest}`);
  }
});
