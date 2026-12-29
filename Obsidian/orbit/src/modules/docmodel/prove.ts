import { between, climbQuotes, edgesOf, find, findWords, hashOf, idOf, placeOf, quoteDepth, read, siblings, spanOf, spotOf } from "../../shared/markdown/place.ts"
import type { FileKey, Moves, Place, Point, Spot, Step } from "../../shared/markdown/place.ts"
import { cellByColumn, columnName, columnOf } from "../../shared/markdown/table.ts"
import type { Block, MarkdownTree, Span } from "../../shared/markdown/tree.ts"
import { byWhole, hash, isLandmark, isUnit, unitsOf, wholeOf } from "../../shared/markdown/units.ts"
import type { Units } from "../../shared/markdown/units.ts"
import type { Candidate, Proven } from "./types.ts"


type PlainProven =
  | { readonly state: "same" | "edited"; readonly at: Spot; readonly by: "edits" | "id" }
  | { readonly state: "unsure"; readonly candidates: readonly [Spot, ...Spot[]] }
  | { readonly state: "gone"; readonly near: Block | null }

export const asProven = (value: PlainProven): Proven => value as Proven
const goneP = (near: Block | null): Proven => asProven({ state: "gone", near })
const unsureP = (blocks: readonly Block[]): Proven => {
  const [first, ...rest] = blocks
  return first ? asProven({ state: "unsure", candidates: [spotOf([first]), ...rest.map(block => spotOf([block]))] }) : goneP(null)
}
const unsureSpotsP = (candidates: readonly [Spot, ...Spot[]]): Proven => asProven({ state: "unsure", candidates })

export const HERE = "" as FileKey
export const WHOLE_NOTE = HERE as string as Place

const LITERAL = new Set(["code", "formula", "comment", "html", "properties"])
const EDGE = "0000", NOBODY = "zzzz", RUN = 3
const kindOf = (block: Block) => (block.kind !== "item" || block.checkbox === null ? block.kind : block.checkbox === " " ? "open" : /x/i.test(block.checkbox) ? "done" : "marked")
export const clip = (a: Span, b: Span): Span => ({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) })

export function unitAt(tree: MarkdownTree, at: number): Block | null {
  for (let block = tree.blockAt(at); block; block = tree.locate(block).parent) if (isUnit(tree, block)) return block
  return null
}

const runOf = ({ all }: Units, at: number, steps: number, step: 1 | -1) =>
  hash((step < 0 ? all.slice(Math.max(0, at - steps), at) : all.slice(at + 1, at + steps + 1)).map(unit => unit.key).join(), RUN)

export const spotText = (tree: MarkdownTree, spot: Spot): string => {
  const { from, to } = spanOf(tree, spot)
  return spot.blocks.length > 1 || spot.section || spot.words ? tree.text.slice(from, to) : tree.source(spot.blocks[0])
}

export function asCandidates(tree: MarkdownTree, spots: readonly Spot[]): Candidate[] {
  const seen = new Set<string>(), out: Candidate[] = []
  for (const spot of spots) {
    const { from, to } = spanOf(tree, spot), key = `${from}:${to}:${spot.section ? 1 : 0}:${spot.blocks[0].kind}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ at: placeOf(tree, HERE, spot), text: spotText(tree, spot) })
    if (out.length >= 5) break
  }
  return out
}

/** Fresh candidates for a refused write: any block with the same exact words comes first, then showing evidence. */
export function candidatesFor(tree: MarkdownTree, place: Place): Candidate[] {
  const written = read(place), spots: Spot[] = []
  if (written?.first?.key && !written.last && !written.wrap) {
    for (const unit of byWhole(tree).get(written.first.key) ?? []) {
      if (written.cell !== null) {
        const looked = cellByColumn(tree, unit.block, written.cell)
        if (looked.state === "ok") spots.push(spotOf([looked.cell]))
        else if (looked.state === "duplicate") spots.push(...looked.cells.map(c => spotOf([c])))
      } else spots.push(spotOf([unit.block]))
    }
  }
  const shown = find(tree, place)
  if ("at" in shown) spots.push(shown.at)
  else if (shown.state === "unsure") spots.push(...shown.candidates)
  else if (shown.near) spots.push(spotOf([shown.near]))
  return asCandidates(tree, spots)
}

/** Proves a target solely by a unique author `^id`. Works across unseen edits and without `since`. */
export function proveById(tree: MarkdownTree, place: Place): Proven | null {
  const written = read(place)
  if (!written?.first?.id || written.last || written.wrap) return null
  const named = tree.named(written.first.id)
  if (!named.length) return goneP(null)
  if (named.length > 1) return unsureP(named)
  const block = named[0]!
  if (written.cell !== null) {
    const looked = cellByColumn(tree, block, written.cell)
    if (looked.state === "missing") return goneP(block)
    if (looked.state === "duplicate") return looked.cells.length ? unsureP(looked.cells) : goneP(block)
    const cell = looked.cell, spot = spotOf([cell])
    if (written.words) {
      const [here, more] = findWords(tree, spanOf(tree, spot), written.words)
      if (!here) return goneP(cell)
      return more ? unsureSpotsP([spotOf([cell], false, here), spotOf([cell], false, more)]) : asProven({ state: "same", at: spotOf([cell], false, here), by: "id" })
    }
    return asProven({ state: written.whole !== null && wholeOf(tree, cell) === written.whole ? "same" : "edited", at: spot, by: "id" })
  }
  const spot = spotOf([block])
  if (written.words) {
    const [here, more] = findWords(tree, spanOf(tree, spot), written.words)
    if (!here) return goneP(block)
    return more ? unsureSpotsP([{ ...spot, words: here }, { ...spot, words: more }]) : asProven({ state: "same", at: { ...spot, words: here }, by: "id" })
  }
  return asProven({ state: written.whole !== null && wholeOf(tree, block) === written.whole ? "same" : "edited", at: spot, by: "id" })
}

type ExactHit = { state: "same" | "edited"; block: Block; by: "edits" | "id" } | { state: "unsure"; among: readonly Block[] } | { state: "gone"; near: Block | null }

function resolveInSourcePoint(tree: MarkdownTree, point: Point, expectedWhole: string | null): ExactHit {
  if (point.id !== undefined) {
    const named = tree.named(point.id)
    if (!named.length) return { state: "gone", near: null }
    if (named.length > 1) return { state: "unsure", among: named }
    return { state: expectedWhole !== null && wholeOf(tree, named[0]!) === expectedWhole ? "same" : "edited", block: named[0]!, by: "id" }
  }
  const units = unitsOf(tree), { all } = units, { proof } = point
  const exact = (byWhole(tree).get(point.key!) ?? []).filter(unit => !proof || kindOf(unit.block) === proof.kind)
  if (!exact.length) return { state: "gone", near: null }
  if (exact.length === 1) return { state: "same", block: exact[0]!.block, by: "edits" }
  if (proof) {
    const seat = (at: { key: string; steps: number }, dir: 1 | -1): number => {
      if (at.key === EDGE) return dir > 0 ? at.steps - 1 : all.length - at.steps
      const marks = at.key === NOBODY ? [] : all.filter(unit => unit.key.startsWith(at.key) && isLandmark(units, unit))
      return marks.length === 1 ? marks[0]!.index + dir * at.steps : -1
    }
    const left = seat(proof.before, 1), right = seat(proof.after, -1), seated = left === right ? all[left] : undefined
    if (seated && exact.includes(seated) && (!proof.runs || (runOf(units, left, proof.before.steps, -1) === proof.runs[0] && runOf(units, right, proof.after.steps, 1) === proof.runs[1])))
      return { state: "same", block: seated.block, by: "edits" }
  }
  return { state: "unsure", among: exact.map(unit => unit.block) }
}

/** Proves a place inside the exact version that was read (`since === versionOf(tree)`). Zero likeness. */
export function proveInSource(tree: MarkdownTree, place: Place): Proven {
  const written = read(place)
  if (!written?.first) return goneP(null)
  const { key, nth, proof } = written.first
  if (key && !proof && !written.last && written.cell === null && !written.wrap) {
    const exact = byWhole(tree).get(key) ?? []
    if (nth !== undefined) return exact[nth - 1] ? asProven({ state: "same", at: spotOf([exact[nth - 1]!.block]), by: "edits" }) : goneP(null)
    return exact.length === 1 ? asProven({ state: "same", at: spotOf([exact[0]!.block]), by: "edits" }) : exact.length ? unsureP(exact.map(u => u.block)) : goneP(null)
  }
  if (written.first.id !== undefined && !written.last && !written.wrap) return proveById(tree, place)!
  const a = resolveInSourcePoint(tree, written.first, written.last || written.cell !== null || written.wrap ? null : written.whole)
  const b = written.last ? resolveInSourcePoint(tree, written.last, null) : a
  for (const hit of [a, b]) if (hit.state === "gone") return goneP(hit.near)
  for (const hit of [a, b]) if (hit.state === "unsure") return unsureP(hit.among)
  if (!("block" in a) || !("block" in b)) return goneP(null)
  if (written.cell !== null) {
    const looked = cellByColumn(tree, a.block, written.cell)
    if (looked.state === "missing") return goneP(a.block)
    if (looked.state === "duplicate") return looked.cells.length ? unsureP(looked.cells) : goneP(a.block)
    const cell = looked.cell, spot = spotOf([cell]), same = written.whole !== null && wholeOf(tree, cell) === written.whole
    if (!written.words) return asProven({ state: same ? "same" : "edited", at: spot, by: a.by })
    const [here, more] = findWords(tree, spanOf(tree, spot), written.words)
    if (!here) return goneP(cell)
    return more ? unsureSpotsP([spotOf([cell], false, here), spotOf([cell], false, more)]) : asProven({ state: "same", at: spotOf([cell], false, here), by: a.by })
  }
  const run = between(tree, ...siblings(tree, a.block, b.block))
  if (!run) return unsureP([a.block, b.block])
  const wrapped = written.wrap ? climbQuotes(tree, run[0]!, written.wrap) : null
  if (written.wrap && !wrapped) return goneP(run[0]!)
  const spot = wrapped ? spotOf([wrapped]) : spotOf(run, written.first.id === undefined && a.block.kind === "heading" && !written.last && written.whole !== null)
  const more = spot.section || run.length > 1 || (a.block.kind !== "heading" && a.block.children.length > 0)
  const same = a.state === "same" && b.state === "same" && (more || written.whole !== null ? hashOf(tree, spot) === written.whole : true)
  if (!written.words) return asProven({ state: same ? "same" : "edited", at: spot, by: a.by })
  const [here, other] = findWords(tree, spanOf(tree, spot), written.words)
  if (!here) return goneP(a.block)
  return other ? unsureSpotsP([{ ...spot, words: here }, { ...spot, words: other }]) : asProven({ state: "same", at: { ...spot, words: here }, by: a.by })
}

function cellSlot(tree: MarkdownTree, row: Block, index: number): Span {
  const { from: rowFrom, to: rowTo } = tree.locate(row), cells = row.children
  const prev = index > 0 ? tree.text.indexOf("|", tree.locate(cells[index - 1]!).to) : -1
  const next = index + 1 < cells.length ? tree.text.indexOf("|", tree.locate(cells[index]!).to) : -1
  return { from: prev >= 0 ? prev + 1 : rowFrom, to: next >= 0 ? next : rowTo }
}

/** Strictly follows a proven spot through seen edits ONLY. No likeness, no copy/seat guessing. */
export function proveFollow(before: MarkdownTree, after: MarkdownTree, spot: Spot, moves: Moves<Step>): Proven {
  if (before === after && !moves.steps.length) return asProven({ state: "same", at: spot, by: "edits" })
  if (spot.blocks.length === 1 && spot.blocks[0].kind === "cell") {
    const cell = spot.blocks[0], row = before.locate(cell).parent
    if (!row) return goneP(null)
    const col = columnOf(before, cell)
    if (!col) {
      const raw = columnName(before, cell), dup = raw ? cellByColumn(before, row, raw) : null
      return dup?.state === "duplicate" && dup.cells.length ? unsureP(dup.cells) : goneP(null)
    }
    const followedRow = proveFollow(before, after, spotOf([row]), moves)
    if (!("at" in followedRow)) return followedRow
    const afterRow = followedRow.at.blocks[0], looked = cellByColumn(after, afterRow, col)
    if (looked.state === "missing") return goneP(afterRow)
    if (looked.state === "duplicate") return looked.cells.length ? unsureP(looked.cells) : goneP(afterRow)
    const afterCell = looked.cell, cellSpan = after.locate(afterCell)
    const own = before.locate(cell).own, mapped = own.to > own.from ? moves.words(before.text, own) : null
    if (mapped) {
      if (mapped.from < cellSpan.from || mapped.to > cellSpan.to) {
        const landed = afterRow.children.find(c => { const s = after.locate(c); return mapped.from >= s.from && mapped.to <= s.to })
        return landed && landed !== afterCell ? unsureP([afterCell, landed]) : goneP(afterRow)
      }
    } else if (own.to > own.from) return unsureP([afterCell])
    else {
      const pos = moves.at(own.from, 1), slot = cellSlot(after, afterRow, cellSpan.index)
      if (pos < slot.from || pos > slot.to) {
        const landed = afterRow.children.find((_, i) => { const s = cellSlot(after, afterRow, i); return pos >= s.from && pos <= s.to })
        return landed && landed !== afterCell ? unsureP([afterCell, landed]) : goneP(afterRow)
      }
    }
    if (spot.words) {
      const nowWords = moves.words(before.text, spot.words)
      if (!nowWords || nowWords.from < cellSpan.from || nowWords.to > cellSpan.to) return goneP(afterCell)
      const sameW = after.text.slice(nowWords.from, nowWords.to) === before.text.slice(spot.words.from, spot.words.to)
      return asProven({ state: sameW ? "same" : "edited", at: spotOf([afterCell], false, nowWords), by: followedRow.by })
    }
    return asProven({ state: wholeOf(after, afterCell) === wholeOf(before, cell) ? "same" : "edited", at: spotOf([afterCell]), by: followedRow.by })
  }
  const tracked = spot.words && spot.blocks.length > 2 ? [spot.blocks[0], spot.blocks.at(-1)!] : spot.blocks
  const parts = tracked.flatMap(block => (isUnit(before, block) ? [block] : [...before.blocks(before.locate(block).from, before.locate(block).to)].filter(inner => isUnit(before, inner))))
    .map((block): Proven => {
      const was = before.locate(block).own, core = spot.core ? clip(was, spot.core) : was
      const now = core.to > core.from ? moves.words(before.text, core) : null
      if (!now) {
        const id = idOf(before, block)
        if (id && before.named(id).length === 1) {
          const named = after.named(id)
          if (named.length === 1) return asProven({ state: wholeOf(after, named[0]!) === wholeOf(before, block) ? "same" : "edited", at: spotOf([named[0]!]), by: "id" })
          if (named.length > 1) return unsureP(named)
        }
        const put = moves.span(core), there = put && unitAt(after, put.from)
        return there ? unsureP([there]) : goneP(null)
      }
      const { from, to } = now, first = unitAt(after, from), last = unitAt(after, to - 1)
      if (!first || !last) return goneP(null)
      if ([first, last].some(u => LITERAL.has(u.kind) && u.kind !== block.kind)) return unsureP([first])
      if (first !== last) return unsureP([first, last])
      const { own } = after.locate(first), origin = moves.back(own)
      const grown = !origin || origin.from < was.from || origin.to > was.to || from > own.from || to < own.to || core.from > was.from || core.to < was.to
      const same = !grown && first.kind === block.kind && wholeOf(after, first) === wholeOf(before, block)
      return asProven({ state: same ? "same" : "edited", at: grown ? { ...spotOf([first]), core: { from, to } } : spotOf([first]), by: "edits" })
    })
  const lost = parts.find(part => part.state === "unsure") ?? parts.find(part => part.state === "gone")
  if (lost) return lost
  const blocks = [...new Set(parts.flatMap(part => ("at" in part ? part.at.blocks : [])))]
  const run = between(after, ...siblings(after, blocks[0]!, blocks.at(-1)!))
  if (!run) return unsureP(blocks)
  const wrap = spot.blocks.length === 1 && !spot.section && spot.blocks[0].kind === "quote" && spot.blocks[0].children.length > 0 ? quoteDepth(before, edgesOf(before, spot)[0], spot.blocks[0]) : 0
  const wrapped = wrap ? climbQuotes(after, run[0]!, wrap) : null
  if (wrap && !wrapped) return goneP(run[0]!)
  const cores = parts.flatMap(part => ("at" in part && part.at.core ? [part.at.core] : []))
  const next: Spot = wrapped ? spotOf([wrapped]) : { ...spotOf(run, spot.section && run.length === 1 && run[0]!.kind === "heading"), ...(cores.length && { core: { from: cores[0]!.from, to: cores.at(-1)!.to } }) }
  const by: "edits" | "id" = parts.some(part => "by" in part && part.by === "id") ? "id" : "edits"
  if (spot.words) {
    const nowWords = moves.words(before.text, spot.words), bound = next.core ?? spanOf(after, next)
    if (!nowWords || nowWords.from < bound.from || nowWords.to > bound.to) return goneP(run[0]!)
    const sameW = after.text.slice(nowWords.from, nowWords.to) === before.text.slice(spot.words.from, spot.words.to)
    return asProven({ state: sameW ? "same" : "edited", at: { ...next, words: nowWords }, by })
  }
  const same = parts.every(part => part.state === "same") && hashOf(before, spot) === hashOf(after, next)
  return asProven({ state: same ? "same" : "edited", at: next, by })
}
