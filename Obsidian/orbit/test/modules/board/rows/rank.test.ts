import { strict as assert } from "node:assert"
import { test } from "node:test"
import { rankBetween, rankKey } from "../../../../src/modules/board/rows/rank.ts"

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
