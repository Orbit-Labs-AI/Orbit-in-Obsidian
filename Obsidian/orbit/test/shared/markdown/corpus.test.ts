import assert from "node:assert/strict"
import test from "node:test"
import type { Found, Spot } from "../../../src/shared/markdown/place.ts"
import { parse } from "../../../src/shared/markdown/parser.ts"
import type { Block, MarkdownTree } from "../../../src/shared/markdown/tree.ts"
import { find, follow, placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import { FileText } from "../../../src/shared/markdown/text.ts"
import { ownText, unitsOf } from "../../../src/shared/markdown/units.ts"
import { ALL_NOTES } from "./corpus/index.ts"
import { FILE } from "./world.ts"

function findUnit(tree: MarkdownTree, needle: string, occ = 0): Block {
  const hit = unitsOf(tree).all.filter(u => ownText(tree, u.block).includes(needle))[occ]
  if (!hit) throw new Error(`Missing needle ${needle} occ=${occ}`)
  return hit.block
}

test("30 realistic notes (154 versions, 87 anchors): zero wrong answers across find and follow", () => {
  const modes = ["find", "follow-direct", "follow-sparse", "follow-all"] as const
  const tally = Object.fromEntries(modes.map(m => [m, { liveFound: 0, liveAmbig: 0, liveMissed: 0, goneOk: 0, goneAmbig: 0, wrongBlock: 0, wrongAlive: 0, ambigOk: 0 }]))
  const wrong: string[] = []

  for (const note of ALL_NOTES) {
    const trees = note.versions.map(v => parse(new FileText(v.text).text))
    for (const a of note.anchors) {
      const v0 = a.startVersion ?? 0, b0 = findUnit(trees[v0]!, a.needle, a.occurrence ?? 0)
      const spot0: Spot = a.endNeedle ? (() => {
        const b1 = findUnit(trees[v0]!, a.endNeedle, a.endOccurrence ?? 0), u = unitsOf(trees[v0]!)
        return spotOf(u.all.slice(u.of.get(b0)!.index, u.of.get(b1)!.index + 1).map(x => x.block))
      })() : a.words ? (() => {
        const loc = trees[v0]!.locate(b0), rel = trees[v0]!.text.slice(loc.from, loc.to).indexOf(a.words)
        return spotOf([b0], false, { from: loc.from + rel, to: loc.from + rel + a.words.length })
      })() : spotOf([b0], Boolean(a.section))
      const pl0 = placeOf(trees[v0]!, FILE, spot0)

      const allRes = new Map<number, Found>(), spRes = new Map<number, Found>()
      let csA = spot0, ctA = trees[v0]!
      for (let k = v0 + 1; k < trees.length; k++) {
        const f = follow(ctA, trees[k]!, csA, null)
        allRes.set(k, f)
        if ("at" in f) { csA = f.at; ctA = trees[k]! }
      }
      const spSteps = [v0, ...note.sparseCheckpoints.filter(c => c > v0)]
      let csS = spot0, ctS = trees[v0]!
      for (let i = 1; i < spSteps.length; i++) {
        const k = spSteps[i]!, f = follow(ctS, trees[k]!, csS, null)
        spRes.set(k, f)
        if ("at" in f) { csS = f.at; ctS = trees[k]! }
      }

      for (const [kStr, v] of Object.entries(a.expect)) {
        const k = Number(kStr), tk = trees[k]!
        const tgt = v.kind === "same" || v.kind === "changed" ? findUnit(tk, v.needle, v.occurrence ?? 0) : null
        const runs: [typeof modes[number], Found][] = [
          ["find", find(tk, pl0)],
          ["follow-direct", follow(trees[v0]!, tk, spot0, null)],
          ["follow-all", allRes.get(k)!],
        ]
        if (spRes.has(k)) runs.push(["follow-sparse", spRes.get(k)!])
        for (const [m, res] of runs) {
          const b = tally[m]!
          if (v.kind === "ambiguous") { if (res.state === "unsure") b.ambigOk++; continue }
          if (v.kind === "gone") {
            if (res.state === "gone") b.goneOk++
            else if (res.state === "unsure") b.goneAmbig++
            else { b.wrongAlive++; wrong.push(`${m} ALIVE ${note.id}/${a.id}@v${k}`) }
            continue
          }
          if (res.state === "gone") b.liveMissed++
          else if (res.state === "unsure") b.liveAmbig++
          else if (res.at.blocks[0] === tgt) b.liveFound++
          else { b.wrongBlock++; wrong.push(`${m} WRONG ${note.id}/${a.id}@v${k}`) }
        }
      }
    }
  }

  console.log("30-note corpus:", JSON.stringify(tally))
  assert.deepEqual(wrong, [], "no wrong block or alive-on-gone answers")
  for (const m of modes) assert.equal(tally[m]!.wrongBlock + tally[m]!.wrongAlive, 0, m)
  assert.ok(tally.find!.liveFound >= 140, `find ${tally.find!.liveFound}/242`)
  assert.ok(tally["follow-direct"]!.liveFound >= 180, `follow-direct ${tally["follow-direct"]!.liveFound}/242`)
  assert.ok(tally["follow-sparse"]!.liveFound >= 100, `follow-sparse ${tally["follow-sparse"]!.liveFound}/138`)
  assert.ok(tally["follow-all"]!.liveFound >= 200, `follow-all ${tally["follow-all"]!.liveFound}/242`)
  assert.equal(tally.find!.ambigOk, 2)
  assert.equal(tally["follow-all"]!.ambigOk, 2)
})
