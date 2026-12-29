import assert from "node:assert/strict"
import test from "node:test"
import { getExcerpt } from "../../../src/contracts/docmodel.ts"
import { closing } from "../../../src/shared/markdown/close.ts"
import { DELTA, desk } from "./desk.ts"

test("quote the whole blocks across a selection, without Orbit markers, from the unsaved note", { tags: ["docmodel.excerpt"] }, async t => {
  const note = "Title\n\nLine one\nline two ^orbit-id\n\nNext <!-- orbit-id:name -->\n\nLast\n"
  const one = await desk({ [DELTA]: note })
  t.after(() => one.close())
  const pane = one.pages.open(DELTA), at = note.indexOf("one")
  pane.type({ from: at, to: at + 3, insert: "one!" })
  const { passage } = await one.finish(one.agent.call(getExcerpt, { file: DELTA, line: 3, endLine: 5 }))
  assert.ok(passage)
  assert.deepEqual([passage.line, passage.endLine, passage.cut], [2, 5, false])
  assert.equal(passage.markdown, "Line one!\nline two\n\nNext")
  assert.equal(pane.text.slice(passage.from, passage.to), "Line one!\nline two ^orbit-id\n\nNext <!-- orbit-id:name -->")
  for (const line of [1, 20]) assert.equal((await one.finish(one.agent.call(getExcerpt, { file: DELTA, line }))).passage, null)
  assert.equal(one.pages.files.get(DELTA), note)
})

test("even a short excerpt closes a nested fence or formula and never halves an emoji", { tags: ["docmodel.excerpt"] }, async () => {
  for (const [start, end] of [["~~~ts", "~~~"], ["> ~~~ts", "> ~~~"], ["$$", "$$"]] as const) {
    const prefix = start.startsWith(">") ? "> " : ""
    const one = await desk({ [DELTA]: start + "\n" + prefix + "🌊".repeat(300) + "\n" + end + "\n" })
    try {
      const { passage } = await one.finish(one.agent.call(getExcerpt, { file: DELTA, line: 1, budget: 53 }))
      assert.ok(passage?.cut)
      assert.ok(passage.markdown.length <= 53 && passage.markdown.isWellFormed())
      assert.ok(passage.markdown.includes("🌊") && passage.markdown.endsWith("…"))
      assert.equal(closing(passage.markdown), "")
    } finally { await one.close() }
  }
})
