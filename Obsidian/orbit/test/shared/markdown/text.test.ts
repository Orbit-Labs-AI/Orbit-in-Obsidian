import assert from "node:assert/strict"
import test from "node:test"
import { apply, areSafeChanges, FileText } from "../../../src/shared/markdown/text.ts"
import { dice } from "./world.ts"

const plain = (raw: string) => raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")

test("offsets of the text and of the file: byte order mark, CR LF, a lone CR, characters outside the BMP", () => {
  const file = new FileText("\uFEFF甲\r\n🚀乙\rc\nd\r\n"), raw = (at: number) => file.toRaw(at) as unknown as number
  assert.equal(file.text, "甲\n🚀乙\nc\nd\n")
  assert.deepEqual([0, 1, 2, 4, 5, 6, 7, 8, 9, 10].map(raw), [1, 2, 4, 6, 7, 8, 9, 10, 11, 13])
  assert.throws(() => file.toRaw(3), /inside a character/)
  assert.throws(() => file.with([{ from: 3, to: 4, insert: "" }]), /inside a character/)
  assert.throws(() => file.with([{ from: 0, to: 0, insert: "\ud83d" }]), /lone surrogate/)
  assert.equal(areSafeChanges(file.text, [{ from: 3, to: 4, insert: "" }]), false)
  assert.equal(areSafeChanges(file.text, [{ from: 0, to: 0, insert: "\ud83d" }]), false)
  assert.equal(areSafeChanges(file.text, [{ from: 0, to: 0, insert: "\ude80\ude80" }]), false, "second halves of a sign alone")
  assert.throws(() => file.with([{ from: 0, to: 0, insert: "\ude80\ude80" }]), /lone surrogate/)
  assert.equal(areSafeChanges(file.text, [{ from: 2, to: 4, insert: "OK" }]), true)
  assert.equal(file.toText(3 as never), 2, "between CR and LF the next line begins")
  /** The words that a comment of dev.23 names by offsets in this text are the same words in the file. */
  assert.equal(file.raw.slice(raw(2), raw(5)), "🚀乙")
})

test("inserted newlines after a lone CR do not consume it or each other", () => {
  const raw = "A\rB\n", file = new FileText(raw)
  for (const insert of ["\n", "\n\n", "\nnew\n"]) {
    const changes = [{ from: 2, to: 2, insert }]
    const next = new FileText(file.with(changes))
    assert.equal(next.text, apply(file.text, changes))
    assert.equal(next.raw.slice(0, Number(next.toRaw(2))), "A\r")
    assert.equal(next.with(file.inverse(changes), "original"), raw)
  }
})

test("a change leaves every other byte of the file as it was", () => {
  for (let run = 0; run < 3000; run++) {
    const d = dice(run), ends = d.pick([["\n"], ["\r\n"], ["\n", "\r\n", "\r"]]), raw = (d.chance(0.3) ? "\uFEFF" : "") + Array.from({ length: 1 + d.below(9) }, () => d.pick(["", "word", "甲乙", "🚀 go"]) + d.pick(ends)).join("")
    const file = new FileText(raw), at = () => { let at = d.below(file.text.length + 1); if ((file.text.charCodeAt(at) & 0xfc00) === 0xdc00) at--; return at }
    const [a, b, c, e] = [at(), at(), at(), at()].sort((x, y) => x - y) as [number, number, number, number], changes = [{ from: a, to: b, insert: "x\ny" }, { from: c, to: e, insert: "" }], out = file.with(changes)
    assert.equal(plain(out), apply(file.text, changes))
    const start = file.toRaw(a) as unknown as number, end = file.toRaw(e) as unknown as number
    assert.equal(out.slice(0, Math.max(0, start - 1)), raw.slice(0, Math.max(0, start - 1)), "at most the CR right before is another line end")
    assert.ok(out.endsWith(raw.slice(end)))
    for (const offset of [a, b, c, e]) assert.equal(file.toText(file.toRaw(offset)), offset)
    if (ends.length === 1) assert.ok(!out.replaceAll(ends[0]!, "").match(/[\r\n]/), "new lines end as the lines around them")
  }
})
