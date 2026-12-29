import assert from "node:assert/strict"
import test from "node:test"
import { getExcerpt } from "../../../src/contracts/docmodel.ts"
import { parse } from "../../../src/shared/markdown/parser.ts"
import { closing } from "../../../src/shared/markdown/close.ts"
import { DELTA, desk } from "./desk.ts"

test("a block ID names exactly the task, quotation, table, heading, code or passage requested, and its undo is exact", { tags: ["docmodel.block-id"] }, async () => {
  for (const [kind, source] of [["paragraph", "River  "], ["item", "- [ ] River"], ["quote", "> River"], ["table", "| Bank |\n| --- |\n| River |"], ["heading", "## River"], ["code", "~~~js\nRiver\n~~~"]] as const) {
    const raw = "\uFEFF" + source.replaceAll("\n", "\r\n") + "\r\n\r\nKeep\n"
    for (const open of [false, true]) {
      const one = await desk({ [DELTA]: raw })
      try {
        if (open) one.pages.open(DELTA)
        const { blocks, version: since } = await one.read({ file: DELTA })
        const input = { file: DELTA, since, edits: [{ do: "pin" as const, at: blocks[0]!.at, text: "orbit-river" }] }
        await one.patch({ ...input, dryRun: true })
        assert.equal(one.pages.files.get(DELTA), raw)
        const done = await one.patch(input), saved = one.pages.files.get(DELTA)!
        assert.equal(parse(saved.slice(1).replaceAll("\r\n", "\n")).named("orbit-river")[0]?.kind, kind)
        assert.equal(saved.replace(/(?: |\r\n\r\n)\^orbit-river/, ""), raw, kind)
        assert.equal((await one.read({ file: DELTA, at: "/^orbit-river" })).blocks[0]!.text.includes("River"), true)
        await one.patch({ file: DELTA, since: done.version, edits: done.back })
        assert.equal(one.pages.files.get(DELTA), raw, kind)
      } finally { await one.close() }
    }
  }
})

test("an ID cannot conceal an existing name, name an unread block, or add syntax", { tags: ["docmodel.block-id"] }, async t => {
  const raw = "A ^same\n\nB ^same\n\nC\n\n" + "Long".repeat(80)
  const one = await desk({ [DELTA]: raw })
  t.after(() => one.close())
  const { blocks, version: since } = await one.read({ file: DELTA })
  const pin = async (at: string, text: string) => one.refused({ file: DELTA, since, edits: [{ do: "pin", at, text }] })
  assert.equal((await pin(blocks[2]!.at, "same")).code, "duplicate-id")
  assert.equal((await pin(blocks[0]!.at, "other")).code, "duplicate-id")
  assert.equal((await pin(blocks[2]!.at, "x\n\nOutside")).code, "bad-id")
  const short = await one.read({ file: DELTA, budget: 200, words: "Long" })
  assert.equal((await pin(short.blocks[0]!.at, "long")).code, "cut")
  assert.equal(one.pages.files.get(DELTA), raw)
})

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
