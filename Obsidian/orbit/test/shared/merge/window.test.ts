import assert from "node:assert/strict"
import { test } from "node:test"
import { merge } from "../../../src/shared/merge/index.ts"

const sentence = "Our next release is due Monday before lunch. The review ends in June.\n"
const row = "Another paragraph in the release notes belongs here.\n"
const head = "---\ntitle: Spec\n---\n\n| Name | Status |\n| --- | --- |\n| Orbit | draft |\n\nUse `git` | $5 < $9.\n\n"
const join = (base: string) => merge("note", {
  base, ours: base.replace("Monday", "Friday"), theirs: base.replace("June", "July")
})

test("a closed example and a Markdown header do not make a prose edit scan every row", t => {
  const intro = head + "```ts\nconst id = 1\n```\n\n"
  let first = 0
  for (const size of [20_000, 200_000, 1_500_000]) {
    const half = row.repeat(Math.floor((size - intro.length - sentence.length) / row.length / 2))
    const base = intro + half + sentence + half
    const result = join(base)
    t.diagnostic(JSON.stringify({ bytes: base.length, steps: result.steps }))
    assert.deepEqual(result.clashes, [])
    assert.ok(result.text === base.replace("Monday", "Friday").replace("June", "July"))
    first ||= result.steps
    assert.ok(result.steps < first * 2)
  }
})

test("a fence, formula or comment spanning the edit still protects its contents", () => {
  for (const open of ["```", "~~~", "$$", "%%", "<!--", "<div>", "<PRE>", "<?xml", "<![CDATA["]) {
    const half = row.repeat(100)
    const base = head + open + "\n" + half + sentence + half
    const result = join(base)
    assert.equal(result.clashes.length, 1, open)
    assert.ok(result.clashes[0]!.ours.includes("Friday"))
    assert.ok(result.clashes[0]!.theirs.includes("July"))
  }
})
