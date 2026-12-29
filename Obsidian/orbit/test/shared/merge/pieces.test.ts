import assert from "node:assert/strict"
import { test } from "node:test"
import { cut } from "../../../src/shared/merge/cut.ts"
import { apply, merge } from "../../../src/shared/merge/index.ts"

function join(base: string, ours: string, theirs: string) {
  const result = merge("note", { base, ours, theirs })
  assert.ok(result.text === merge("note", { base, ours: theirs, theirs: ours }).text)
  return result
}

test("each side can be rebuilt from its pieces after adjacent insertions, replacements and deletions", t => {
  let seed = 24024
  t.diagnostic("seed " + seed)
  const next = (n: number) => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n
  const lines = Array.from({ length: 140 }, (_, i) => `Paragraph ${i}: 周五 previous review.\n`)
  const base = lines.join("")
  for (let trial = 0; trial < 100; trial++) {
    const writes = () => {
      const copy = [...lines]
      for (let n = 0; n < 6; n++) {
        const at = next(copy.length + 1)
        copy.splice(at, next(3), ...["- [ ] 缺一项\n", "Chapter\n", "\n"].slice(next(4)))
      }
      return copy.join("").slice(0, -next(5) || undefined)
    }
    const input: [string, string, string] = [base, writes(), writes()]
    const parts = cut(input, true, { steps: 0 })
    for (const side of [0, 1, 2]) {
      let rebuilt = "", at = 0
      for (const p of parts) {
        rebuilt += base.slice(at, p.from) + p.v[side]
        at = p.to
      }
      assert.ok(rebuilt + base.slice(at) === input[side], "trial " + trial + ", side " + side)
    }
  }
})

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

test("choosing a disputed list item after an edit in the next section keeps both unrelated changes", () => {
  const base = "Intro.\n\n- Meeting on Monday\n- Lunch\n\n## Notes\n\nBackground.\n"
  const ours = base.replace("Intro", "Start").replace("Meeting", "Team meeting")
  const theirs = base.replace("Monday", "Monday in room 4").replace("Background", "Details")
  const { text, clashes } = join(base, ours, theirs)
  assert.equal(clashes.length, 1)
  for (const side of ["ours", "theirs"] as const) {
    const chosen = apply(text.replace("Details", "History"), clashes[0]!, side)
    assert.equal(chosen, "Start.\n\n" + clashes[0]![side] + "- Lunch\n\n## Notes\n\nHistory.\n")
  }
})

test("repeated table headers cannot misalign distant edits in mixed notes", () => {
  const part = (i: number) => "## Part " + i + "\n\nThe owner of part " + i + " writes about module " + i % 40 + " and milestone " + i % 12 + ". The review ends in week " + i % 52 + ".\n\n- [ ] Report " + i + "\n- [x] Budget " + i + "\n  - child " + i + "\n\n1. First " + i + "\n2. Second " + i + "\n\n| Name | State |\n| --- | --- |\n| Item " + i + " | draft |\n\n```ts\nconst part = " + i + "\n```\n\n"
  let base = "---\ntitle: Spec\ntags: [core]\n---\n\n", n = 0
  while (base.length < 200_000) base += part(n++)
  const edit = (s: string, i: number, a: string, b: string) => {
    const at = s.indexOf(a, s.indexOf("The owner of part " + i + " "))
    return s.slice(0, at) + b + s.slice(at + a.length)
  }
  let ours = base, theirs = base, expected = base
  for (let k = 0; k < 10; k++) {
    const a = 1 + Math.floor(k * n / 10), b = Math.floor((k + .5) * n / 10)
    ours = edit(ours, a, "module", "component")
    theirs = edit(theirs, b, "milestone", "release")
    expected = edit(edit(expected, a, "module", "component"), b, "milestone", "release")
  }
  const result = merge("note", { base, ours, theirs })
  assert.equal(result.clashes.length, 0)
  assert.ok(result.text === expected)
})

test("a deletion against a rewrite does not hold a heading or the other writer's addition", () => {
  const base = "Alpha. More.\n\n## Next\n\n- [ ] Work\n\nTable\n"
  const ours = base.replace(" More.", "").replace("Table", "## Added\n\nTable")
  const theirs = base.slice(base.indexOf("#"))
  const { text, clashes } = join(base, ours, theirs)
  assert.equal(clashes.length, 1)
  assert.ok(!clashes[0]!.quote.includes("Next"))
  assert.equal(apply(text, clashes[0]!, "theirs"), theirs.replace("Table", "## Added\n\nTable"))
})

test("a moved paragraph and its blank line can be chosen together without losing the next question", () => {
  const base = "Move me here.\n\nHeading\n\nItem A\nItem B\n"
  const ours = "Heading\n\nMove me here.\n"
  const theirs = "Move me later.\n\nHeading\n\nItem A\nItem C\n"
  const result = join(base, ours, theirs)
  assert.equal(result.clashes.length, 2)
  for (const side of ["ours", "theirs"] as const) {
    for (const list of [result.clashes, result.clashes.toReversed()]) {
      let text = result.text
      for (const c of list) text = apply(text, c, side)!
      assert.equal(text, side === "ours" ? ours : theirs)
    }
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
