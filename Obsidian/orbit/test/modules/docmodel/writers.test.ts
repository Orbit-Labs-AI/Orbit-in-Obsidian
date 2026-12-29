import assert from "node:assert/strict"
import test from "node:test"
import type { ChangeSet } from "@codemirror/state"
import { parse } from "../../../src/shared/markdown/parser.ts"
import type { Change } from "../../../src/shared/markdown/tree.ts"
import type { Edit } from "../../../src/modules/docmodel/types.ts"
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import { FileText } from "../../../src/shared/markdown/text.ts"
import { unitsOf, wholeOf } from "../../../src/shared/markdown/units.ts"
import type { Place, Version } from "../../../src/shared/markdown/place.ts"
import { AGENT, MemoryPages, notesOn, PATH, reading } from "./pages.ts"
import { dice, FILE, seatOf, sentence, World } from "../../shared/markdown/world.ts"
import type { Seat, Unit } from "../../shared/markdown/world.ts"

const runs = Number(process.env.WORLDS ?? 60), seed = Number(process.env.SEED ?? 1), each = 60

interface Job { readonly place: Place; readonly since: Version; origin: number; readonly was: Seat; readonly whole: string; readonly words: string; readonly due: number; readonly kind: Edit["do"]; readonly arrivals: number; readonly hasId: boolean }

function named(world: World, kind: Edit["do"], { from, to, insert }: Change): readonly Unit[] {
  const units = world.units(), end = ({ block }: Unit) => { const { to, parent } = world.tree.locate(block); return block.kind === "row" && !/^\s*\|/.test(insert.trimStart()) ? world.tree.locate(parent!).to : to }
  if (kind === "insert") { const behind = units.filter(unit => end(unit) === from); return behind.length ? behind : units.filter(unit => unit.to <= from).slice(-1) }
  const inside = units.filter(unit => unit.from >= from && unit.to <= to)
  return inside.length ? inside.slice(0, 1) : units.filter(unit => unit.from <= from && unit.to >= to).slice(-1)
}

/**
 * Strict hidden-identity write oracle: a copy or a new block in the old seat counts as WRONG.
 * For words: every overwritten character must belong to the true original block.
 * For replace/remove: the replaced/removed unit must be the true original block.
 * For insert: the block behind which text is inserted must contain characters of the true original block.
 */
function strictRight(world: World, job: Job, change: Change, units: readonly Unit[]): boolean {
  if (!units.length) return false
  if (job.kind === "words") {
    let mine = false
    for (let i = change.from; i < change.to; i++) {
      const o = world.owner[i]!
      if (o === job.origin) mine = true
      else if (o !== 0) return false
    }
    return mine
  }
  if (job.kind === "insert") return units.some(unit => world.owns(spotOf([unit.block]), job.origin))
  return units.every(unit => world.origin(unit) === job.origin)
}

test("three writers, strict hidden-identity oracle: zero wrong writes (no copy or seat exceptions)", { tags: ["docmodel.patch"] }, async () => {
  const count: Record<string, number> = {}, add = (key: string) => { count[key] = (count[key] ?? 0) + 1 }
  let untouchedWritten = 0, untouchedWrittenWithSince = 0, allowedByHuman = 0, allowedWithCandidate = 0, allowedRefusedUnseen = 0, allowedRefusedNoSince = 0, allowedRefusedOther = 0, noopArrivals = 0
  for (let run = 0; run < runs; run++) {
    const d = dice(seed * 15485863 + run), world = new World(d, 18), host = new MemoryPages()
    let job = null as Job | null
    const jobs: Job[] = []
    const heard = (changes: readonly Change[]) => {
      const ch = changes[0]!, units = named(world, job!.kind, ch), right = strictRight(world, job!, ch, units)
      add(right ? "agent, right" : "agent, wrong")
      if (!right) console.log(`WRONG run ${run}: ${job!.kind} of ${JSON.stringify(job!.words)} hit ${JSON.stringify(units.map(unit => world.text.slice(unit.from, unit.to)))}`)
      const owner = job!.kind === "insert" ? ++world.born : world.origin(units[0]!)
      if (job!.kind !== "insert") {
        const overwritten = new Set(world.owner.slice(ch.from, ch.to))
        for (const other of jobs) if (overwritten.has(other.origin) && !world.owner.slice(0, ch.from).includes(other.origin) && !world.owner.slice(ch.to).includes(other.origin)) other.origin = owner
      }
      world.apply(changes.map(change => ({ ...change, owner })))
    }
    host.wrote = heard
    const notes = notesOn(host)
    host.files.set(PATH, d.chance(0.3) ? "\uFEFF" + world.text.replaceAll("\n", "\r\n") : world.text)
    for (let panes = d.below(3); panes > 0; panes--) host.open(PATH)

    const other = () => {
      if (host.panes(PATH).length && d.chance(0.8)) {
        const pane = d.pick(host.panes(PATH))
        world.edit()
        pane.type(world.last)
        add("person")
        if (d.chance(0.3)) notes.rested(PATH)
        if (d.chance(0.1)) host.save(PATH)
      } else {
        host.save(PATH)
        const { text, owner } = world
        for (let edits = 1 + d.below(3); edits > 0; edits--) world.edit()
        world.arrivals++
        if (world.text === text) { world.owner = owner; noopArrivals++ }
        host.outside(PATH, world.text)
        assert.ok(host.panes(PATH).every(pane => pane.text === world.text), `run ${run}: the colleague's version in the editors`)
        assert.ok(new FileText(host.files.get(PATH)!).text === world.text, `run ${run}: the colleague's version`)
        add("colleague")
      }
    }
    let isWritten = false
    host.meanwhile = moment => { isWritten ||= moment === "replaced"; if (!isWritten && d.chance(0.15)) other() }

    for (let step = 0; step < each; step++) {
      other()
      const read = await reading(notes)
      if (read.tree.text === world.text && read.tree.roots.length && jobs.length < 6) {
        const unit = d.pick(unitsOf(read.tree).all), mine = unitsOf(world.tree).all[unit.index]!
        const hasId = read.tree.marks(unit.block).some(m => m.kind !== "orbit-task")
        if (!world.isMixed(mine)) jobs.push({ place: placeOf(read.tree, FILE, spotOf([unit.block])), since: read.version, origin: world.origin(mine), was: seatOf(world.tree, mine), whole: wholeOf(read.tree, unit.block), words: read.tree.text.slice(unit.from, unit.to), due: step + d.below(8), kind: d.pick(["replace", "words", "insert", "remove"] as const), arrivals: world.arrivals, hasId })
      }
      const at = jobs.findIndex(({ due }) => due <= step)
      if (at < 0) continue
      job = jobs.splice(at, 1)[0]!
      const text = job.words.startsWith("|") ? "| Eve | new |" : `${/^(?:[-*+]|\d+\.) /.test(job.words) ? "- " : ""}${sentence(d)}`
      const edit: Edit = job.kind === "replace" ? { do: "replace", at: job.place, text } : job.kind === "remove" ? { do: "remove", at: job.place }
        : job.kind === "insert" ? { do: "insert", at: job.place, where: "after", text } : { do: "words", at: job.place, find: job.words.slice(-6).trimStart(), text: "newly" }
      const knows = d.chance(0.7), untouched = world.units().some(unit => world.origin(unit) === job!.origin && wholeOf(world.tree, unit.block) === job!.whole)
      const unseenClosed = !host.panes(PATH).length && world.arrivals !== job.arrivals
      isWritten = false
      const done = await notes.patch({ path: PATH, ...(knows && { since: job.since }), edits: [edit], by: AGENT, key: `${run}.${step}` })
      if (done.ok) {
        if (!host.panes(PATH).length && done.changes.length) heard(done.changes)
        if (untouched) { untouchedWritten++; if (knows) untouchedWrittenWithSince++ }
      } else {
        const ref = done.refused[0]!, { why } = ref
        add(`refused, ${why}`)
        if (untouched && (why === "unsure" || why === "gone" || why === "changed")) {
          allowedByHuman++
          if (!knows) allowedRefusedNoSince++
          else if (unseenClosed) allowedRefusedUnseen++
          else allowedRefusedOther++
          if (ref.candidates?.[0]?.text === job.words || (ref.candidates?.[0] && world.text.includes(ref.candidates[0].text))) allowedWithCandidate++
        }
      }
    }
    if (host.panes(PATH).length) { assert.ok(host.panes(PATH).every(pane => pane.text === world.text), `run ${run}: panes`); host.save(PATH) }
    assert.ok(new FileText(host.files.get(PATH)!).text === world.text, `run ${run}: something is lost in the file`)
  }
  const all = Object.values(count).reduce((a, b) => a + b, 0)
  console.log(all, "acts:", JSON.stringify(Object.fromEntries(Object.entries(count).sort())))
  console.log(`untouched blocks written: ${untouchedWritten} (with since: ${untouchedWrittenWithSince}); refused untouched blocks a person might allow: ${allowedByHuman} (no since: ${allowedRefusedNoSince}, unseen closed sync: ${allowedRefusedUnseen}, other/aged: ${allowedRefusedOther}; with fresh candidate: ${allowedWithCandidate}); closed byte-identical noop arrivals: ${noopArrivals}`)
  assert.equal(count["agent, wrong"] ?? 0, 0)
  assert.ok((count["agent, right"] ?? 0) > runs * 4)
})

test("Astra targets.mjs #1 & generate.mjs: zero wrong writes across 800 adversarial unseen histories (copy, swap, duplicate)", { tags: ["docmodel.patch"] }, async () => {
  const canon = (text: string) => new FileText(text).text
  let s = 32487, counter = 0, tested = 0, written = 0, wrong = 0
  const rnd = (n: number) => ((s = Math.imul(s, 1664525) + 1013904223 >>> 0) % n)
  const item = (text: string, role = "paragraph") => ({ id: ++counter, s: text, role })
  const paragraph = (text: string) => item(text), copy = (x: { s: string; role: string }) => item(x.s, x.role), change = (x: { id: number; s: string; role: string }, text: string) => ({ ...x, s: text })

  for (let i = 0; i < 32; i++) {
    const name = ["Order", "任务", "Audit 👩🏽‍🔬", "cafe\u0301", "draft"][rnd(5)]! + " " + i
    const eol = i % 3 === 1 ? "\r\n" : "\n"
    const makeDoc = (blocks: { id: number; s: string; role: string }[]) => {
      let body = i % 4 === 3 ? "\uFEFF" : ""
      const spans = blocks.map((x, j) => { if (j) body += x.role === "row" ? eol : eol + eol; const from = body.length; body += x.s; return { ...x, from, to: body.length } })
      return { spans, body: body + eol }
    }
    const h1 = item("# May", "heading"), h2 = item("# July", "heading")
    const l = paragraph("Check " + name), r = paragraph("Release " + name)
    const t = paragraph(name + " on hold"), u = paragraph(name + " on file")
    const pre = [h1, l], post = [r, h2, u], base = [...pre, t, ...post]
    const equal = Array.from({ length: 20 }, () => paragraph("repeat")), ix = 1 + rnd(18)
    const rows = equal.map(() => item("| same | 1 |", "row"))
    const tr = item("| " + name + " | 4 |", "row"), tbl = [h1, item("| Name | N |"), item("| --- | --- |", "row"), rows[0]!, tr, rows[1]!, r]
    const scenarios = [
      ["replace", base, t, [...pre, paragraph(name + " on holds"), ...post]],
      ["translate-against-copy", base, t, [...pre, change(t, "稍后处理"), ...post, copy(t)]],
      ["quote-against-copy", base, t, [...pre, copy(t), ...post, change(t, "> " + t.s)]],
      ["move-against-copy", base, t, [...pre, copy(t), ...post, t]],
      ["split-against-copy", base, t, [...pre, copy(t), ...post, paragraph(name), paragraph("on hold")]],
      ["two-edits", base, t, [...pre, change(u, t.s), r, h2, change(t, "moved " + name)]],
      ["twenty-replace", [h1, ...equal, r], equal[ix]!, [h1, copy(equal[ix]!), ...equal.map((x, j) => j === ix ? change(x, "replaced") : x), r]],
      ["row-swap", tbl, tr, [h1, tbl[1]!, tbl[2]!, rows[0]!, change(rows[1]!, tr.s), change(tr, "| alice | 4 |"), r]],
    ] as const
    for (const [kind, xs, target, ys] of scenarios) {
      const a = makeDoc([...xs]), b = makeDoc([...ys])
      const src = a.spans.find(x => x.id === target.id)!, dest = b.spans.find(x => x.id === target.id)
      const host = new MemoryPages(), notes = notesOn(host)
      host.files.set(PATH, a.body)
      const { tree, version } = await reading(notes)
      const atOff = canon(a.body.slice(0, src.from)).length
      const unit = unitsOf(tree).all.find(x => x.from === atOff)
      if (!unit) continue
      const place = placeOf(tree, FILE, spotOf([unit.block]))
      host.files.set(PATH, b.body)
      const res = await notes.patch({ path: PATH, since: version, edits: [{ do: "replace", at: place, text: kind === "row-swap" ? "| approved | 4 |" : "UPDATED" }], by: AGENT, key: `${i}-${kind}` })
      tested++
      if (res.ok) {
        written++
        const destOff = dest ? canon(b.body.slice(0, dest.from)).length : -1
        if (res.changes[0]!.from !== destOff) wrong++
      } else {
        assert.ok(res.version !== null)
      }
    }
  }
  console.log("adversarial unseen histories:", JSON.stringify({ tested, written, wrong }))
  assert.equal(wrong, 0)
  assert.ok(tested >= 250)
})
