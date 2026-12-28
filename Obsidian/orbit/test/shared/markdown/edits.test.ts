import assert from "node:assert/strict"
import test from "node:test"
import { ChangeSet } from "@codemirror/state"
import { Edits } from "../../../src/shared/markdown/edits.ts"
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
