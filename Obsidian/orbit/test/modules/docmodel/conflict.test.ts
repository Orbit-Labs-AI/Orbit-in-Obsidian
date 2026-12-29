import assert from "node:assert/strict"
import test from "node:test"
import { getOutline } from "../../../src/contracts/docmodel.ts"
import { DELTA, desk } from "./desk.ts"

const marks = "<<<<<<< HEAD\nOurs\n||||||| base\nBefore\n=======\nTheirs\n>>>>>>> origin/main"
const note = "# Harbour\n\n- [ ] Load coal\n\n" + marks + "\n\n# Leave alone\n\nLast\n"

test("a tick, dry run and unrelated agent edit wait for a conflict choice, but a person can type", { tags: ["docmodel.patch"] }, async () => {
  for (const open of [false, true]) {
    const raw = "\uFEFF" + note.replaceAll("\n", "\r\n")
    const one = await desk({ [DELTA]: raw })
    try {
      const pane = open ? one.pages.open(DELTA) : null
      const { version: since, blocks } = await one.read({ file: DELTA, words: "Load coal" })
      const tick = { do: "words", at: blocks[0]!.at, find: "[ ]", text: "[x]" } as const
      for (const edit of [tick, { do: "insert", text: "Answer" } as const]) for (const dryRun of [true, false]) {
        const why = await one.refused({ file: DELTA, since, edits: [edit], dryRun })
        assert.equal(why.code, "in-conflict")
        assert.match(why.says.en, /conflict/i)
        assert.match(why.says.zh, /冲突/)
      }
      assert.equal(one.pages.files.get(DELTA), raw)
      if (pane) {
        pane.type({ from: 0, to: 0, insert: "Typed\n\n" })
        assert.equal(pane.text, "Typed\n\n" + note)
      }
    } finally { await one.close() }
  }
})

test("a complete section edit may choose a version; ordinary writing resumes immediately", { tags: ["docmodel.patch"] }, async t => {
  const one = await desk({ [DELTA]: note })
  t.after(() => one.close())
  const outline = await one.finish(one.agent.call(getOutline, { file: DELTA }))
  const { section, version: since } = await one.read({ file: DELTA, at: outline.headings[0]!.at })
  assert.ok(section)
  const done = await one.patch({ file: DELTA, since, edits: [{ do: "replace", at: section, text: "# Harbour\n\n- [ ] Load coal\n\nTheirs" }] })
  assert.equal(one.pages.files.get(DELTA), note.replace(marks, "Theirs"))
  await one.patch({ file: DELTA, since: done.version, edits: [{ do: "insert", text: "Answer" }] })
  assert.ok(one.pages.files.get(DELTA)!.includes("Answer"))
})

test("choosing one of two conflicts is allowed without unlocking the other", { tags: ["docmodel.patch"] }, async t => {
  const raw = note + "\n" + marks.replace("Ours", "Another")
  const one = await desk({ [DELTA]: raw })
  t.after(() => one.close())
  const outline = await one.finish(one.agent.call(getOutline, { file: DELTA }))
  const { section, version: since } = await one.read({ file: DELTA, at: outline.headings[0]!.at })
  assert.ok(section)
  const done = await one.patch({ file: DELTA, since, edits: [{ do: "replace", at: section, text: "# Harbour\n\n- [ ] Load coal\n\nOurs" }] })
  assert.equal(one.pages.files.get(DELTA), raw.replace(marks, "Ours"))
  const no = await one.refused({ file: DELTA, since: done.version, edits: [{ do: "insert", text: "Wait" }] })
  assert.equal(no.code, "in-conflict")
})

test("a fenced example, quoted message, setext underline and incomplete markers never block edits", { tags: ["docmodel.patch"] }, async () => {
  for (const example of ["~~~txt\n" + marks + "\n~~~", "> " + marks.replaceAll("\n", "\n> "), "=======\n<<<<<<< ours\n>>>>>>> theirs", "Project\n=======\n\n>>>>>>> a seven-level quote", "<<<<<<< ours\n======="]) {
    const one = await desk({ [DELTA]: example + "\n\nLast\n" })
    try {
      await one.patch({ file: DELTA, edits: [{ do: "insert", text: "Kept" }] })
      assert.ok(one.pages.files.get(DELTA)!.endsWith("Kept\n"))
    } finally { await one.close() }
  }
})
