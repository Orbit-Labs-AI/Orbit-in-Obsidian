import assert from "node:assert/strict"
import {test} from "node:test"
import {apply, merge} from "../../../src/shared/merge/index.ts"

test("the canonical winner may change from one passage to the next without replacing either recorded version", () => {
  const input = {base: "Header\nSame\nReport is due Friday\n", ours: "A\nSame\nReport is due Thursday\n", theirs: "B\nSame\nReport is due Monday\n"}
  for (const kind of ["note", "text"] as const) {
    const {text, clashes} = merge(kind, input)
    const c = clashes[1]!
    assert.equal(c.ours, "Report is due Thursday\n")
    assert.equal(c.theirs, "Report is due Monday\n")
    assert.ok(apply(text, c, "ours")!.includes("Thursday"))
    assert.ok(apply(text, c, "theirs")!.includes("Monday"))
  }
})

test("a quoted fence without a closing marker still protects the lazy continuation that Obsidian renders as code", () => {
  const base = "> ~~~js\n> let n = 1;\n今年预算净利润为 1000 元。\n"
  assert.equal(merge("note", {base, ours: base.replace("今年","去年"), theirs: base.replace("1000","2000")}).clashes.length, 1)
})

test("an invalid JSON document, duplicate keys and decimals that cannot round-trip stay on record", () => {
  for (const ours of ['{"x":0, "x":2}', '{"x":9007199254740993}', '{"x":1.234567890123456789}', '{']) {
    const result = merge("json", {base:'{"x":1}', ours, theirs:'{"x":3}'})
    assert.equal(result.clashes[0]?.reason, "unsafe")
    assert.equal(result.clashes[0]?.ours, ours)
  }
})

test("JSON keys and canvas stacking order do not change again if independent edits arrived with new records", () => {
  for (const kind of ["json", "canvas"] as const) {
    const base = '{"a":1,"b":2,"nodes":[],"edges":[]}'
    const ours = '{"a":2,"b":2,"nodes":[{"id":"x"}],"edges":[],"added":1}'
    const theirs = '{"a":1,"b":3,"nodes":[{"id":"y"}],"edges":[],"extra":1}'
    const {text} = merge(kind, {base, ours, theirs})
    for (const side of [ours, theirs]) assert.equal(merge(kind,{base,ours:text,theirs:side}).text, text)
  }
})

test("a missing origin and consecutive saves never create two copies of what was typed", () => {
  for (const base of [null, "", "Old note"]) {
    const result = merge("note", {base, ours: "We ship\n", theirs: "We ship on Friday\n"})
    assert.equal(result.text, "We ship on Friday\n")
  }
})

test("a task page cannot be rewritten as ordinary prose without its format rules", () => {
  const base = "<!-- orbit-tasks:begin -->\nold\n<!-- orbit-tasks:end -->"
  const result = merge("note", {base,ours:base.replace("old","first"),theirs:base.replace("old","second")})
  assert.equal(result.clashes[0]!.reason, "managed")
  assert.equal(apply(result.text, result.clashes[0]!, "theirs"), null)
})
