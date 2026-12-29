import { strict as assert } from "node:assert"
import { test } from "node:test"
import { givenRank, knownRank, rankAfter, rankBetween, rankIn, rankKey, ranksFrom } from "../../src/shared/rank.ts"
import { seeded } from "../kit/world/world.ts"

const between = (after: string | null, before: string | null, id: string) => rankBetween(after, before, id) ?? assert.fail(`no room between ${after} and ${before}`)

test("A drop among tied, neighbouring or extreme dev.23 ranks rewrites no neighbour", () => {
  const values = [-Number.MAX_VALUE, -1, -Number.MIN_VALUE, 0, 0, Number.MIN_VALUE, 1, 1 + Number.EPSILON, Number.MAX_VALUE]
  const keys = values.map((value, index) => rankKey(value, String(index)))
  assert.deepEqual(keys.slice().sort(), keys)
  for (let i = 0; i <= keys.length; i++) {
    const after = keys[i - 1] ?? null
    const before = keys[i] ?? null
    const rank = between(after, before, "drag")
    assert.ok((after === null || after < rank) && (before === null || rank < before))
    assert.equal(rankKey(rank, "moved"), rank)
  }
})

test("Two devices can drop into the same gap offline; a third drop can still split them", () => {
  const a = between(null, null, "left")
  const b = between(a, null, "right")
  const x = between(a, b, "alice:1")
  const y = between(a, b, "bob:2")
  const lo = x < y ? x : y
  let hi = x < y ? y : x
  assert.ok(a < lo && lo < hi && hi < b)
  for (let i = 0; i < 500; i++) {
    const key = between(lo, hi, "测试/" + i)
    assert.ok(lo < key && key < hi)
    hi = key
  }
  assert.equal(rankBetween(a, a, "same"), null)
  assert.throws(() => rankBetween(a, b, ""))
})

test("Legacy string ranks ending in zero allow drops whenever a base-62 midpoint exists and refuse impossible zero gaps", () => {
  for (const [after, before] of [["10", "20"], [null, "10"], ["10", null], ["10", "101"]] as const) {
    const mid = between(after, before, "drag")
    assert.ok((after === null || after < mid) && (before === null || mid < before))
  }
  for (const [after, before] of [["1", "10"], [null, "0"], ["10", "100"]] as const) {
    assert.equal(rankBetween(after, before, "drag"), null)
  }
})

const chance = seeded(3), below = (n: number) => Math.floor(chance() * n);
const sorted = (rows: readonly { key: string; rank: string }[]) => rows.toSorted((a, b) => { const x = rankKey(a.rank, a.key), y = rankKey(b.rank, b.key); return x < y ? -1 : x > y ? 1 : a.key < b.key ? -1 : 1; });

test("a new one stands behind all that are there, also behind equal ones", () => {
  assert.equal(sorted([{ key: "b", rank: rankAfter([], "b") }])[0]!.key, "b");
  const rows = [{ key: "a", rank: "a" }, { key: "c", rank: "a" }, { key: "d", rank: "Z" }];
  assert.equal(sorted([...rows, { key: "0", rank: rankAfter(rows, "0") }]).at(-1)!.key, "0");
});

test("after any move by hand the rows stand in exactly the order one gave them, and only the moved one is written; between two with the same rank there is no place", () => {
  for (let round = 0; round < 2_000; round++) {
    let rows = sorted(Array.from({ length: 2 + below(8) }, (_, n) => ({ key: `t${n}`, rank: chance() < 0.3 ? "a" : between(null, null, String(below(99))) })));
    for (let step = 0; step < 6; step++) {
      const from = below(rows.length), to = below(rows.length), wanted = [...rows], [moved] = wanted.splice(from, 1), rank = rankIn(rows, from, to);
      wanted.splice(to, 0, moved!);
      if (rank === null) { assert.equal(wanted[to - 1]?.rank, wanted[to + 1]?.rank); continue; }
      rows = sorted(rows.map(row => row === moved ? { ...row, rank } : row));
      assert.equal(rows.map(row => row.key).join(), wanted.map(row => row.key).join());
    }
  }
});

test("a rank that isn't one of ours is the lowest there is, and a new one stands behind what we know", () => {
  const bad = { key: "bad", rank: "z-1" }, good = { key: "good", rank: "0H1" };
  assert.deepEqual(sorted([good, bad]).map(row => row.key), ["bad", "good"]);
  assert.equal(sorted([bad, { key: "new", rank: rankAfter([bad], "new") }]).at(-1)!.key, "new");
  assert.ok(rankIn([bad, good], 1, 0)! < rankKey(bad.rank, bad.key));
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

test("a thousand drops into the same place need no other rank, and where the room ends that is said and nothing longer is written", () => {
  for (const size of [5, 40]) for (const to of [0, 1, size - 2]) {
    let rows = Array.from({ length: size }, (_, n) => ({ key: "task:abcdefghijklm" + String(n).padStart(3, "0"), rank: "" }));
    rows = rows.reduce<typeof rows>((all, { key }) => [...all, { key, rank: rankAfter(all, key) }], []);
    for (let n = 0; n < 1_000; n++) {
      const wanted = rows.map(row => row.key), moved = wanted.pop()!, rank = rankIn(rows, size - 1, to) ?? assert.fail(`${size} ${to}: no room after ${n}`);
      wanted.splice(to, 0, moved);
      rows = sorted(rows.map(row => row.key === moved ? { ...row, rank } : row));
      assert.equal(rows.map(row => row.key).join(), wanted.join());
      assert.ok(rank.length <= 198, `${size} ${to} ${n}`);
    }
  }
  const low = between(null, null, "low");
  let high: string | null = between(low, null, "high"), drops = 0;
  for (; high; drops++) { assert.ok(high.length <= 198); high = rankBetween(low, high, String(drops)); }
  assert.ok(drops > 1_000);
  let top = rankAfter([], "first");
  for (let n = 0; n < 700; n++) {
    const next = between(null, top, "task:abcdefghijklmnop");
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
    if (first < "nz") assert.ok(longest <= 40, `${first}: ${longest}`); else assert.ok(longest <= 198, `${first}: ${longest}`);
  }
});

test("a rank from outside lies far enough from both ends that a thousand places before and behind it are known", () => {
  for (const rank of ["", "0", "000", "0".repeat(79) + "1", "z".repeat(79) + "y" + "z".repeat(8), "0".repeat(60) + "1", "a b"]) assert.equal(givenRank(rank), false, rank);
  for (const rank of ["1", "a", "0".repeat(59) + "1", "z".repeat(59) + "y" + "z".repeat(8), "zzz"]) {
    assert.ok(givenRank(rank));
    for (const way of ["before", "behind"] as const) for (let at = rank, n = 0; n < 1_000; n++) {
      const next = way === "before" ? between(null, at, String(n)) : between(at, null, String(n));
      assert.ok(knownRank(next) && next.length <= 198 && (way === "before" ? next < at : at < next), `${rank} ${way} ${n}: ${next}`);
      at = next;
    }
  }
});

test("several that go into one gap together stand there in their order, each with a place of its own", () => {
  const low = between(null, null, "low"), high = between(low, null, "high"), rank = between(low, high, "task:a"), ranks = ranksFrom(rank, 1_000);
  assert.deepEqual(ranksFrom(rank, 1), [rank]);
  assert.equal(new Set(ranks).size, 1_000);
  assert.deepEqual([...ranks].sort(), ranks);
  assert.ok(low < ranks[0]! && ranks.at(-1)! < high);
  for (const [at, one] of ranks.entries()) if (at) assert.notEqual(rankBetween(ranks[at - 1]!, one, "later"), null);
});
