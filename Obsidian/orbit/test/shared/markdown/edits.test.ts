import assert from "node:assert/strict"
import test from "node:test"
import { ChangeSet, EditorState } from "@codemirror/state"
import { Edits, outlast } from "../../../src/shared/markdown/edits.ts"
import type { Change } from "../../../src/shared/markdown/tree.ts"
import { dice } from "./world.ts"

test("a position goes through edits, and back through them, as in the editor", () => {
  for (let run = 0; run < 4_000; run++) {
    const d = dice(run), length = 1 + d.below(14), changes: Change[] = []
    for (let at = 0; at <= length;) {
      const from = at + d.below(4), to = from + (d.chance(0.4) ? 0 : d.below(4))
      if (to > length) break
      changes.push({ from, to, insert: "x".repeat(d.below(3)) })
      at = to
    }
    const mine = Edits.of(changes), theirs = ChangeSet.of(changes as Change[], length)
    for (const side of [-1, 1] as const) {
      for (let at = 0; at <= length; at++) assert.equal(mine.mapPos(at, side), theirs.mapPos(at, side), JSON.stringify({ changes, at, side }))
      for (let at = 0; at <= theirs.newLength; at++) assert.equal(mine.invertedDesc.mapPos(at, side), theirs.invertedDesc.mapPos(at, side), JSON.stringify({ changes, at, side, back: true }))
    }
    assert.equal(mine.invertedDesc.invertedDesc, mine)
  }
})

test("a passage after a step is the one that the editor maps, with its text, and is gone once none of its letters is left", () => {
  let gone = 0
  for (let run = 0; run < 6_000; run++) {
    const d = dice(run), write = (length: number) => Array.from({ length }, () => d.pick(["a", "b", "c", " ", "*"])).join(""), text = write(4 + d.below(14))
    const change = (length: number) => { const changes: Change[] = []; for (let at = 0; ;) { const from = at + d.below(5), to = from + (d.chance(0.4) ? 0 : d.below(6)); if (to > length) return changes; changes.push({ from, to, insert: write(d.below(3)) }); at = to + 1 } }
    const changes = change(text.length), one = ChangeSet.of(changes, text.length), step = d.chance(0.5) ? one.compose(ChangeSet.of(change(one.newLength), one.newLength)) : one
    const from = d.below(text.length), to = from + 1 + d.below(text.length - from), passage = { from, to, text: text.slice(from, to) }, about = JSON.stringify({ text, from, to, step })
    const after = step.apply(EditorState.create({ doc: text }).doc).toString(), found = outlast(step, passage)
    let kept = ""
    step.iterGaps((start, _, length) => { kept += text.slice(Math.max(from, start), Math.max(from, start, Math.min(to, start + length))) })
    const isLeft = kept === passage.text || (/[a-c]/.test(passage.text) ? /[a-c]/.test(kept) : kept.trim() !== "")
    assert.equal(found !== null, isLeft, about)
    if (step === one) assert.deepEqual(outlast(Edits.of(changes), passage), found, about)
    if (!found) { gone++; continue }
    assert.deepEqual([found.from, found.to], [step.mapPos(from, 1), step.mapPos(to, -1)], about)
    assert.equal(found.text, after.slice(found.from, found.to), about)
  }
  assert.ok(gone > 500)
})
