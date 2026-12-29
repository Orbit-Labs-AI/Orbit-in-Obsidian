import assert from "node:assert/strict"
import { test } from "node:test"
import { apply, merge } from "../../../src/shared/merge/index.ts"

function join(base: string, ours: string, theirs: string) {
  const result = merge("note", { base, ours, theirs })
  assert.ok(result.text === merge("note", { base, ours: theirs, theirs: ours }).text)
  return result
}

test("a short prefix is a deletion when the longer version contains the origin", () => {
  const result = join("天\n旧\n", "天\n", "天\n旧\n新\n")
  assert.equal(result.origin, "given")
  assert.equal(result.text, "天\n新\n")
  assert.deepEqual(result.clashes, [])
})

test("ticking a task and adding its owner leave both edits in the published note", () => {
  const base = "- [ ] 周报\n- [ ] 日报\n"
  const result = join(base, base.replace("[ ]", "[x]"), base.replace("周报", "周报（张三）"))
  assert.equal(result.text, "- [x] 周报（张三）\n- [ ] 日报\n")
  assert.deepEqual(result.clashes, [])
})

test("deleting all the original lines does not trim the ending of an independent addition", () => {
  const base = "- Parent\n  - Child\n"
  const ours = "- Parent\n  - Extra\n  - Child\n- Last\n"
  const { text, clashes } = join(base, ours, "")
  assert.ok(text.endsWith("- Last\n"))
  assert.equal(apply(text, clashes[0]!, "ours"), "- Parent\n  - Extra\n- Last\n")
})

test("a late choice leaves later edits in the next paragraph intact", () => {
  const base = "Budget: old\n\nReport.\n"
  const { text, clashes } = join(base, base.replace("old", "one"), base.replace("old", "two"))
  for (const side of ["ours", "theirs"] as const) {
    assert.equal(apply(text.replace("Report", "Review"), clashes[0]!, side), clashes[0]![side] + "\nReview.\n")
  }
})

test("a complete rewrite does not compare every word with every other word", () => {
  const lines = Array.from({ length: 290 }, (_, i) => "unique" + i + " " + "the next planned release ".repeat(15))
  const base = lines.join("\n")
  const ours = lines.map((line, i) => "mine" + i + " " + line).join("\n")
  const theirs = lines.map((line, i) => line + " remote" + i).join("\n")
  const { text, clashes, steps } = merge("note", { base, ours, theirs })
  assert.ok(steps < 1_000_000, String(steps))
  for (const [s, key] of [[ours, "mine"], [theirs, "remote"]] as const) {
    const all = [text, ...clashes.flatMap(c => [c.ours, c.theirs])].join("\n")
    assert.ok(lines.every((_, i) => s.includes(key + i) && all.includes(key + i)))
  }
})

test("two changed words in separate paragraphs do not align the rest of the note", t => {
  for (const size of [20_000, 200_000, 1_500_000]) {
    const part = "Another unchanged paragraph.\n\n".repeat(Math.floor(size / 90))
    for (const gap of ["", part]) {
      const base = part + "First paragraph.\n\n" + gap + "Last paragraph.\n\n" + part
      const result = merge("note", { base, ours: base.replace("First", "New"), theirs: base.replace("Last", "Final") })
      t.diagnostic(JSON.stringify({ bytes: base.length, gap: gap.length, steps: result.steps }))
      assert.ok(result.text === base.replace("First", "New").replace("Last", "Final"))
      assert.deepEqual(result.clashes, [])
      assert.ok(result.steps < 500)
    }
  }
})
