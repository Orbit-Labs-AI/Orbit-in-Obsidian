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

test("after takeover, an old task block is ordinary Markdown", () => {
  const base = "<!-- orbit-tasks:begin -->\nold\n<!-- orbit-tasks:end -->"
  const result = merge("note", {base,ours:base.replace("old","first"),theirs:base.replace("old","second")})
  assert.equal(result.clashes[0]!.reason, "changed")
  assert.equal(apply(result.text, result.clashes[0]!, "theirs"), base.replace("old","second"))
})

test("a horizontal rule is not a properties block; a property-only note retains its last line ending", () => {
  const note = merge("note", {base:"---\n\nbody",ours:"---\n\nchanged",theirs:"---\n\nbody\nmore"})
  assert.equal(note.text,"---\n\nchanged\nmore")
  const page = (n: number) => "---\na: " + n + "\n---"
  assert.equal(merge("note", {base:page(1),ours:page(2),theirs:page(3)}).text,page(2))
})

test("a document with its own constructor and prototype keys merges them as ordinary data", () => {
  const base = '{"constructor":"first","__proto__":{"x":1}}'
  const got = merge("json",{base,ours:base.replace("first","last"),theirs:base.replace("1","2")})
  assert.deepEqual(JSON.parse(got.text),JSON.parse('{"constructor":"last","__proto__":{"x":2}}'))
})

test("a late choice of a JSON field can remove it without treating JSON null as a deletion", () => {
  const input = {base:'{"keep":1,"x":1}',ours:'{"keep":1}',theirs:'{"keep":1,"x":null}'}
  const {text,clashes} = merge("json",input)
  assert.equal(apply(text,clashes[0]!,"ours"),input.ours)
  assert.equal(apply(text,clashes[0]!,"theirs"),input.theirs)
})

test("a new sibling must not become the parent of the other writer's child", () => {
  const base = "- A\n", ours = base + "  - one\n- B\n", theirs = base + "  - two\n"
  const result = merge("note",{base,ours,theirs})
  assert.equal(result.clashes.length,0)
  assert.ok(result.text.endsWith("- B\n"), result.text)
})

test("an unrelated edit above a conflict cannot flip the choice on a retry", () => {
  for (const kind of ["note","text","lines"] as const) {
    const base = "a\nanchor\nold\n", ours = "x\nanchor\nbar\n", theirs = "a\nanchor\nfoo\n"
    const {text} = merge(kind, {base,ours,theirs})
    for (const side of [ours,theirs]) assert.equal(merge(kind,{base,ours:text,theirs:side}).text,text)
  }
})
