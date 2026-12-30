import { test } from "node:test"
import assert from "node:assert/strict"
import { apply, merge } from "../../../src/shared/merge/index.ts"

test("properties include gaps before, between and after keys, even when a key disappears", () => {
  const base = "---\n# about\na: 1\n\n# leave\nb: 2\nother line\n---\n正文\n"
  const ours = base.replace("a: 1\n", "")
  const theirs = base.replace("正文", "Body")
  const result = merge("note", { base, ours, theirs })
  assert.equal(result.text, ours.replace("正文", "Body"))
  assert.deepEqual(result.clashes, [])
})

test("deletion consumes just the property line; neighboring choices work in either order", () => {
  const base = "---\na: old\nb: old\nc: old\n---\nPlan old\n"
  const ours = base.replace("a: old\n", "").replaceAll("old", "owner")
  const theirs = base.replaceAll("old", "upstream")
  const { text, clashes } = merge("note", { base, ours, theirs })
  assert.equal(clashes.length, 4)
  for (const order of [clashes, clashes.toReversed(), [clashes[1]!, clashes[3]!, clashes[2]!, clashes[0]!]]) {
    for (const choice of ["ours", "theirs", "base"] as const) {
      let current = text
      for (const c of order) {
        const next = apply(current, c, choice)
        assert.notEqual(next, null)
        current = next!
      }
      assert.equal(current, { base, ours, theirs }[choice])
    }
  }
})

test("adjacent tasks can be settled in either order even if one replacement shifts the others", () => {
  const note = (s: string) => "- [ ] Start " + s + "\n- [ ] Middle " + s + "\n- [ ] End " + s + "\n"
  const base = note("old"), ours = note("earlier"), theirs = note("later on")
  const { text, clashes } = merge("note", { base, ours, theirs })
  assert.ok(clashes.length)
  for (const order of [clashes, clashes.toReversed()]) {
    let current = "Intro\n" + text
    for (const c of order) current = apply(current, c, "theirs")!
    assert.equal(current, "Intro\n" + theirs)
  }
})

test("repeated close quotes retain their position after another choice changes length", () => {
  const page = (a: string, b = a, c = a) => [a, "Keep", b, "Keep", c, ""].join("\n")
  const base = page("Para old"), ours = page("Para one"), theirs = page("Para two words")
  const result = merge("note", { base, ours, theirs })
  const clashes = JSON.parse(JSON.stringify(result.clashes))
  assert.equal(clashes.length, 3)
  for (const order of [[2, 0, 1], [0, 1, 2], [1, 2, 0]]) {
    let text = result.text
    for (const i of order) text = apply(text, clashes[i], i === 1 ? "base" : "theirs")!
    assert.equal(text, page("Para two words", "Para old"))
  }
  assert.equal(apply(result.text + result.text, clashes[0], "theirs"), null)
})

test("one common Han character is not evidence of ancestry, but an empty base is real", () => {
  const ours = "今天的会议", theirs = ours + "改为下午三点"
  for (const base of ["关于团队的计划", ""]) {
    const result = merge("note", { base, ours, theirs })
    assert.equal(result.origin, base ? "unrelated" : "given")
    assert.equal(result.text, theirs)
    assert.deepEqual(result.clashes, [])
  }
})

test("a shared replacement above an edited line does not hide a deletion against it", () => {
  for (const [base, edited, deleted] of [
    ["- 场地待定\n- 找供应商要报价\n", "- 周五全天验收\n- 找供应商要最低报价\n", "- 周五全天验收\n"],
    ["- 找供应商要报价\n- 场地待定\n", "- 找供应商要最低报价\n- 周五全天验收\n", "- 周五全天验收\n"]
  ] as const) for (const [ours, theirs] of [[edited, deleted], [deleted, edited]] as const) {
    const result = merge("note", { base, ours, theirs })
    assert.equal(result.origin, "given")
    assert.equal(result.clashes.length, 1)
    assert.equal(result.text, merge("note", { base, ours: theirs, theirs: ours }).text)
  }
})

test("numeric spelling can change, but losing significant digits still holds the entire document", () => {
  const base = '{"n":2,"t":true}', theirs = '{"n":2,"t":false}'
  for (const n of ["1.0", "1e5", "-0", "1.23400E-02", "0.00001", "-0.001e2", "2e+25", "1e-500", "1e500", "1.00000000000000001"]) {
    const ours = '{"n":' + n + ',"t":true}'
    const result = merge("json", { base, ours, theirs })
    if (["1e-500", "1e500", "1.00000000000000001"].includes(n)) assert.equal(result.clashes[0]?.reason, "unsafe", n)
    else {
      assert.deepEqual(result.clashes, [], n)
      assert.deepEqual(JSON.parse(result.text), { n: Number(n) || 0, t: false })
    }
  }
})
