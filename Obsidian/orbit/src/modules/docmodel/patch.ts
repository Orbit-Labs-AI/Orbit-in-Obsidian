import { conflictsIn } from "../../shared/markdown/conflict.ts"
import { Edits } from "../../shared/markdown/edits.ts"
import { parse, reparse } from "../../shared/markdown/parser.ts"
import { between, climbQuotes, limitOf, placeOf, siblings, spanOf, spotOf } from "../../shared/markdown/place.ts"
import type { Place, Spot } from "../../shared/markdown/place.ts"
import { cellByColumn, columnOf } from "../../shared/markdown/table.ts"
import { areSafeChanges, splitsCharacter } from "../../shared/markdown/text.ts"
import type { Block, Change, MarkdownTree, Span } from "../../shared/markdown/tree.ts"
import { dress, hash, isUnit, undress, unitsOf } from "../../shared/markdown/units.ts"
import { blockId } from "./pin.ts"
import { asCandidates, candidatesFor, clip, HERE, proveInSource, spotText, unitAt } from "./prove.ts"
import type { Edit, Guard, Proven, Refused as Refusal, Where } from "./types.ts"

interface FileWrite { readonly raw: string; readonly undo?: readonly Change[]; readonly rawBack?: readonly Change[] }
export interface Plan { readonly changes: readonly Change[]; readonly moves: Edits; readonly after: MarkdownTree; readonly back: readonly Edit[]; readonly file?: FileWrite }

class Refused extends Error { readonly refusal: Refusal; constructor(refusal: Refusal) { super(refusal.why); this.refusal = refusal } }


/** What one edit does: the changes, the ranges it may touch, and how it is taken back once the new tree is known. */
interface Step {
  readonly changes: readonly Change[]
  readonly named: readonly Span[]
  readonly inside: Span | null
  readonly holds?: (after: MarkdownTree, moves: Edits) => boolean
  readonly cellCheck?: { readonly row: Span; readonly col: string; readonly beforeCells: readonly string[] }
  readonly fresh: readonly { readonly of: Change; readonly alone: MarkdownTree; readonly path: string; readonly ownIds?: ReadonlySet<string> }[]
  back(after: MarkdownTree, moves: Edits, landed: Landed): readonly Edit[]
}
type Landed = (change: Change) => Span

export const unix = (text: string) => text.replace(/\r\n?/g, "\n")
/** Without the blank lines around it. Everything else is written as it was given. */
const bare = (text: string) => text.replace(/^(?:[ \t]*\n)+/, "").replace(/(?:\n[ \t]*)+$/, "")
const pathOf = (tree: MarkdownTree, block: Block | null): string => { let path = ""; for (let at = block; at; at = tree.locate(at).parent) path += `${at.kind}/`; return path }
const isRows = (text: string) => text.split("\n").every(line => /^[ \t]*\|.*\|[ \t]*$/.test(line))
const readAlone = (alone: MarkdownTree, path: string) => (path.startsWith("row/") ? alone.text.split("\n").map(() => path) : unitsOf(alone).all.map(({ block }) => pathOf(alone, block) + path))
const isBroken = (tree: MarkdownTree, alone: MarkdownTree, ownIds?: ReadonlySet<string>) =>
  alone.issues.length > 0 || [...alone.blocks(0, alone.text.length)].some(block => alone.marks(block).some(({ kind, value }) => kind !== "orbit-task" && !ownIds?.has(value) && tree.named(value).length > 0))
const parentPath = (tree: MarkdownTree, block: Block) => { const { parent } = tree.locate(block); return pathOf(tree, block.kind === "item" && parent ? tree.locate(parent).parent : parent) }
const idsInSpan = (tree: MarkdownTree, { from, to }: Span): ReadonlySet<string> => {
  const ids = new Set<string>()
  for (const block of tree.blocks(from, to))
    for (const mark of tree.marks(block)) if (mark.kind !== "orbit-task" && mark.from >= from && mark.to <= to) ids.add(mark.value)
  return ids
}

function targetOf(tree: MarkdownTree, resolve: (place: Place) => Proven, at: Place, edit: number, exact: boolean): Spot {
  const found = resolve(at)
  if (found.state === "gone") {
    const candidates = candidatesFor(tree, at)
    throw new Refused({ edit, why: "gone", ...(candidates.length && { candidates }) })
  }
  if (found.state === "unsure") throw new Refused({ edit, why: "unsure", candidates: asCandidates(tree, found.candidates) })
  if (exact && found.state !== "same")
    throw new Refused({ edit, why: "changed", now: { at: placeOf(tree, HERE, found.at), text: spotText(tree, found.at) } })
  const { blocks } = found.at, table = blocks[0].kind === "row" ? tree.locate(blocks[0]).parent! : null
  return table && !found.at.words && !found.at.core && blocks.length === table.children.length ? spotOf([table]) : found.at
}

function afterBlock(tree: MarkdownTree, block: Block): number {
  const { to } = tree.locate(block)
  if (block.kind !== "row" || !block.header) return to
  const end = tree.text.indexOf("\n", to + 1)
  return end < 0 ? tree.text.length : end
}

function removal(tree: MarkdownTree, spot: Spot, loose: boolean): { change: Change; beside: { block: Block; where: Where } | null } {
  let first = spot.blocks[0], last = lastOf(tree, spot)
  for (;;) {
    const a = tree.locate(first), b = tree.locate(last), all = a.parent?.children ?? tree.roots, previous = all[a.index - 1], next = all[b.index + 1]
    if (next) return { change: { from: a.from, to: tree.locate(next).from, insert: loose && a.from > 0 ? `\n${tree.prefix(first)}` : "" }, beside: previous ? { block: previous, where: "after" } : { block: next, where: "before" } }
    if (previous) return { change: { from: afterBlock(tree, previous), to: b.to, insert: "" }, beside: { block: previous, where: "after" } }
    if (!a.parent) return { change: { from: a.from, to: b.to, insert: "" }, beside: null }
    if (isUnit(tree, a.parent)) return { change: { from: tree.locate(a.parent).own.to, to: b.to, insert: "" }, beside: { block: a.parent, where: "end" } }
    first = last = a.parent
  }
}
const lastOf = (tree: MarkdownTree, spot: Spot): Block => {
  if (!spot.section || spot.blocks[0].kind !== "heading") return spot.blocks.at(-1)!
  const { to } = tree.section(spot.blocks[0])
  return tree.roots.findLast(root => tree.locate(root).to <= to)!
}

function insertion(tree: MarkdownTree, edit: number, spot: Spot | null, where: Where, text: string, loose: boolean): { change: Change; start: number; path: string } {
  const listed = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(text)
  if (!spot) {
    const head = tree.roots[0]?.kind === "properties" ? tree.locate(tree.roots[0]).to : -1, at = where === "end" ? tree.text.trimEnd().length : head < 0 ? 0 : head
    const before = at > 0 ? "\n\n" : ""
    return { change: { from: at, to: at, insert: before + text + (where === "end" ? "" : "\n\n") }, start: at + before.length, path: "" }
  }
  const beside = (block: Block) => (block.kind === "row" && !isRows(text) ? tree.locate(block).parent! : block)
  const first = beside(spot.blocks[0]), last = beside(lastOf(tree, spot))
  const put = (at: number, prefix: string, tight: boolean, path: string) => {
    const blank = `\n${prefix.trimEnd()}`, open = /^[^\n]*\n[ \t>]*(?:\n|$)|^[^\n]*$/.test(tree.text.slice(at)), before = `${tight ? "" : blank}\n${prefix}`
    return { change: { from: at, to: at, insert: before + dress(text, prefix) + (loose || (!tight && !open) ? blank : "") }, start: at + before.length, path }
  }
  if (where === "end" && first === last && first.kind === "table" && !isRows(text)) throw new Refused({ edit, why: "spills" })
  if (where === "end" && first === last && first.kind === "table") return put(tree.locate(first).to, tree.prefix(first), true, pathOf(tree, first.children[0]!))
  if (where === "end" && !spot.section && first === last && first.kind !== "table" && first.children.length + Number(first.kind === "item" || first.kind === "callout") > 0) {
    const inner = first.children[0], { to } = tree.locate(first), own = tree.prefix(first)
    const prefix = inner ? tree.prefix(inner) : own + (first.kind === "callout" ? "> " : " ".repeat(/^[^ \t]*[ \t]*/.exec(tree.source(first))![0].length))
    return put(to, prefix, listed || first.kind === "list" || (first.kind === "callout" && !inner), first.kind === "list" ? parentPath(tree, first) : pathOf(tree, first))
  }
  const rows = first.kind === "row" && last.kind === "row" && isRows(text), tight = rows || (listed && first.kind === "item" && last.kind === "item"), path = rows ? pathOf(tree, first) : parentPath(tree, first)
  if (where !== "before") return put(afterBlock(tree, last), tree.prefix(last), tight, path)
  /** Properties count only on the first line, so nothing blank stays above the first block. */
  const from = first === tree.roots[0] ? 0 : tree.locate(first).from, prefix = tree.prefix(first), lead = loose ? `\n${prefix}` : ""
  return { change: { from, to: from, insert: `${lead}${dress(text, prefix)}${tight ? "" : `\n${prefix.trimEnd()}`}\n${prefix}` }, start: from + lead.length, path }
}

function fillings(tree: MarkdownTree, from: number, to: number): readonly [Spot, ...Spot[]] {
  const runs: Block[][] = [], top = (block: Block): Block => { const { parent } = tree.locate(block); if (!parent) return block; const at = tree.locate(parent); return at.from >= from && at.to <= to ? top(parent) : block }
  for (const unit of unitsIn(tree, from, to)) {
    const block = top(unit), run = runs.at(-1), last = run?.at(-1)
    if (last && tree.locate(block).from < tree.locate(last).to) continue
    if (run && last && tree.locate(last).parent === tree.locate(block).parent) run.push(block); else runs.push([block])
  }
  const [first, ...rest] = runs
  if (!first) throw new Error("No block fills this range.")
  return [spotOf(first), ...rest.map(run => spotOf(run))]
}

function step(tree: MarkdownTree, resolve: (place: Place) => Proven, asked: Edit, index: number, loose: boolean): Step {
  const edit = asked.do === "words" ? { ...asked, find: unix(asked.find), text: unix(asked.text) } : "text" in asked ? { ...asked, text: unix(asked.text) } : asked
  const limit = limitOf(edit.at)
  if (limit && (edit.do === "replace" || edit.do === "remove" || edit.do === "pin" || edit.do === "unpin")) throw new Refused({ edit: index, why: "cut" })
  const target = (at: Place, exact: boolean) => (at.includes("/") ? targetOf(tree, resolve, at, index, exact) : null)
  const beside = (after: MarkdownTree, moves: Edits, at: { block: Block; where: Where } | null): { at: Place; where: Where } => {
    if (!at) return { at: HERE as string as Place, where: "end" }
    const words = !isUnit(tree, at.block) && [...tree.blocks(tree.locate(at.block).from, tree.locate(at.block).to)].every(block => !isUnit(tree, block) || tree.locate(block).from < tree.locate(at.block).from)
    const block = words ? tree.locate(at.block).parent! : at.block, { from, to } = words ? tree.locate(block).own : tree.locate(block)
    const now = fillings(after, moves.mapPos(from, 1), moves.mapPos(to, -1)), where = words ? "end" : at.where
    return { at: placeOf(after, HERE, where === "before" ? now[0] : now.at(-1)!), where }
  }
  if (edit.do === "words") {
    if (!edit.find.isWellFormed() || !edit.text.isWellFormed()) throw new Refused({ edit: index, why: "broken" })
    const spot = target(edit.at, false)
    if (!spot) throw new Refused({ edit: index, why: "gone" })
    const isCell = spot.blocks.length === 1 && spot.blocks[0].kind === "cell"
    if (isCell) {
      const cell = spot.blocks[0], col = columnOf(tree, cell), loc = tree.locate(cell), row = loc.parent!
      if (!col || !row) throw new Refused({ edit: index, why: "spills" })
      const rowOwn = tree.locate(row).own, scope = spot.words ?? loc.own, wanted = edit.find
      const hits: number[] = []
      if (wanted) for (let at = tree.text.indexOf(wanted, scope.from); at >= 0 && at + wanted.length <= scope.to; at = tree.text.indexOf(wanted, at + 1)) hits.push(at)
      const [from, more] = hits
      if (!wanted || from === undefined || more !== undefined) throw new Refused({ edit: index, why: "words", now: { at: placeOf(tree, HERE, spot), text: tree.text.slice(scope.from, scope.to) } })
      if (splitsCharacter(tree.text, from) || splitsCharacter(tree.text, from + wanted.length)) throw new Refused({ edit: index, why: "broken" })
      if (edit.text.includes("\n")) throw new Refused({ edit: index, why: "spills" })
      const change = { from, to: from + wanted.length, insert: edit.text }
      return {
        changes: [change], named: [rowOwn], inside: rowOwn,
        cellCheck: { row: rowOwn, col, beforeCells: row.children.map(c => tree.source(c)) },
        fresh: [],
        back(after, moves, landed) {
          const rowNow = fillings(after, moves.mapPos(rowOwn.from, -1), moves.mapPos(rowOwn.to, 1))[0].blocks[0]
          const looked = cellByColumn(after, rowNow, col)
          if (looked.state !== "ok") throw new Error("Cell vanished after verified write.")
          const cellNow = looked.cell, cellSpan = after.locate(cellNow).own, { from: start, to: end } = landed(change)
          const text = after.text.slice(cellSpan.from, cellSpan.to)
          let left = start - cellSpan.from, right = end - cellSpan.from
          const once = () => right > left && text.indexOf(text.slice(left, right)) === text.lastIndexOf(text.slice(left, right))
          while (!once() && (left > 0 || right < text.length)) { left = Math.max(0, left - 1); right = Math.min(text.length, right + 1) }
          const now = text.slice(left, right), was = text.slice(left, start - cellSpan.from) + wanted + text.slice(end - cellSpan.from, right)
          return [{ do: "words", at: placeOf(after, HERE, spotOf([cellNow])), find: now, text: was }]
        },
      }
    }
    const multi = spot.section || spot.blocks.length > 1 || !isUnit(tree, spot.blocks[0])
    const unitOwn = tree.locate(spot.blocks[0]).own
    /** `words` never looks beyond the surviving core of the named block, also after blocks were joined. */
    const scopes: readonly { readonly span: Span; readonly prefix: string; readonly named: Span }[] = spot.words
      ? [{ span: spot.core ? clip(spot.words, spot.core) : spot.words, prefix: tree.prefix(spot.blocks[0]), named: multi ? spanOf(tree, spot) : unitOwn }]
      : multi
        ? unitsIn(tree, spanOf(tree, spot).from, spanOf(tree, spot).to).flatMap(unit => {
            const own = tree.locate(unit).own, span = spot.core ? clip(own, spot.core) : own
            return span.to > span.from ? [{ span, prefix: tree.prefix(unit), named: own }] : []
          })
        : [{ span: spot.core ? clip(unitOwn, spot.core) : unitOwn, prefix: tree.prefix(spot.blocks[0]), named: unitOwn }]
    const shownSpan = spot.words ?? spot.core ?? (multi ? spanOf(tree, spot) : unitOwn)
    const hits: { from: number; wanted: string; written: string; prefix: string; named: Span }[] = []
    if (edit.find) for (const { span, prefix, named } of scopes) {
      const wanted = dress(edit.find, prefix), written = dress(edit.text, prefix)
      for (let at = tree.text.indexOf(wanted, span.from); at >= 0 && at + wanted.length <= span.to; at = tree.text.indexOf(wanted, at + 1)) hits.push({ from: at, wanted, written, prefix, named })
    }
    const [hit, more] = hits
    if (!edit.find || !hit || more) throw new Refused({ edit: index, why: "words", now: { at: placeOf(tree, HERE, spot), text: tree.text.slice(shownSpan.from, shownSpan.to) } })
    const { from, wanted, written, prefix, named } = hit
    if (limit) {
      const start = spanOf(tree, spot).from, end = start + limit.length
      if (from + wanted.length > end || hash(tree.text.slice(start, end)) !== limit.proof) throw new Refused({ edit: index, why: "cut" })
    }
    if (splitsCharacter(tree.text, from) || splitsCharacter(tree.text, from + wanted.length)) throw new Refused({ edit: index, why: "broken" })
    const change = { from, to: from + wanted.length, insert: written }
    return {
      changes: [change], named: [named], inside: named, fresh: [],
      back(after, moves, landed) {
        const all = { from: moves.mapPos(named.from, -1), to: moves.mapPos(named.to, 1) }, { from: start, to: end } = landed(change), text = after.text.slice(all.from, all.to)
        let left = start - all.from, right = end - all.from
        const once = () => right > left && text.indexOf(text.slice(left, right)) === text.lastIndexOf(text.slice(left, right))
        while (!once() && (left > 0 || right < text.length)) { left = Math.max(0, left - 1); right = Math.min(text.length, right + 1) }
        const now = text.slice(left, right), was = text.slice(left, start - all.from) + wanted + text.slice(end - all.from, right)
        return [{ do: "words", at: placeOf(after, HERE, fillings(after, all.from, all.to)[0]), find: undress(now, prefix), text: undress(was, prefix) }]
      },
    }
  }
  if (edit.do === "insert") {
    if (!edit.text.isWellFormed()) throw new Refused({ edit: index, why: "broken" })
    const dest = target(edit.at, false)
    if (dest && dest.blocks.length === 1 && dest.blocks[0].kind === "cell") throw new Refused({ edit: index, why: "spills" })
    const text = bare(edit.text), { change, start, path } = insertion(tree, index, dest, edit.where, text, loose)
    if (!text.trim()) throw new Refused({ edit: index, why: "broken" })
    return {
      changes: [change], named: [{ from: change.from, to: change.from }], inside: null, fresh: [{ of: change, alone: parse(text), path }],
      back: (after, _, landed) => { const { from, to } = landed(change); return fillings(after, from + start - change.from, to).map(spot => ({ do: "remove", at: placeOf(after, HERE, spot) })) },
    }
  }
  const spot = target(edit.at, true)
  if (!spot) throw new Refused({ edit: index, why: "gone" })
  if (edit.do === "pin" || edit.do === "unpin") {
    const result = blockId(tree, spot, edit.text, edit.do)
    if ("why" in result) throw new Refused({ edit: index, why: result.why })
    return { ...result, inside: null, fresh: [] }
  }
  if (spot.blocks.length === 1 && spot.blocks[0].kind === "cell") {
    if (edit.do !== "replace") throw new Refused({ edit: index, why: "spills" })
    if (!edit.text.isWellFormed()) throw new Refused({ edit: index, why: "broken" })
    const cell = spot.blocks[0], col = columnOf(tree, cell), loc = tree.locate(cell), row = loc.parent!
    if (!col || !row) throw new Refused({ edit: index, why: "spills" })
    const rowOwn = tree.locate(row).own, span = spot.words ?? { from: loc.from, to: loc.to }, source = tree.text.slice(span.from, span.to)
    const text = spot.words ? edit.text : bare(edit.text).replace(/^[ \t]+|[ \t]+$/g, "")
    if (text.includes("\n")) throw new Refused({ edit: index, why: "spills" })
    if (!spot.words && text !== text.trim()) throw new Refused({ edit: index, why: "broken" })
    const change = { ...span, insert: text }
    return {
      changes: [change], named: [rowOwn], inside: rowOwn,
      cellCheck: { row: rowOwn, col, beforeCells: row.children.map(c => tree.source(c)) },
      fresh: [],
      back(after, moves, landed) {
        const rowNow = fillings(after, moves.mapPos(rowOwn.from, -1), moves.mapPos(rowOwn.to, 1))[0].blocks[0]
        const looked = cellByColumn(after, rowNow, col)
        if (looked.state !== "ok") throw new Error("Cell vanished after verified write.")
        const words = spot.words ? landed(change) : null
        return [{ do: "replace", at: placeOf(after, HERE, spotOf([looked.cell], false, words)), text: source }]
      },
    }
  }
  const span = spot.words ?? { from: tree.locate(spot.blocks[0]).from, to: tree.locate(lastOf(tree, spot)).to }, prefix = tree.prefix(spot.blocks[0])
  const source = spot.words || spot.section || spot.blocks.length > 1 ? undress(tree.text.slice(span.from, span.to), prefix) : tree.source(spot.blocks[0])
  if (edit.do === "replace") {
    if (!edit.text.isWellFormed()) throw new Refused({ edit: index, why: "broken" })
    const block = spot.blocks[0], text = spot.words ? edit.text : bare(edit.text)
    if (!(spot.words ? text : text.trim())) throw new Refused({ edit: index, why: "broken" })
    const alone = spot.words ? null : parse(text)
    const from = !spot.words && alone?.roots[0]?.kind === "properties" && !tree.text.slice(0, span.from).trim() ? 0 : span.from
    const lead = loose && !spot.words && from > 0 ? `\n${prefix}` : ""
    const atEnd = !loose && alone && tree.text.endsWith("\n")
    const ending = atEnd && span.to === tree.text.length ? /\n+$/.exec(source)?.[0] ?? "" : ""
    const outside = atEnd && alone.issues.some(issue => issue.kind.startsWith("unclosed")) && /^\n+$/.test(tree.text.slice(span.to)) ? tree.text.slice(span.to) : ""
    const tail = loose && !spot.words ? `\n${prefix.trimEnd()}` : ending + outside
    const change = { from, to: span.to + outside.length, insert: `${lead}${dress(text, prefix)}${tail}` }, own = tree.locate(block).own
    return {
      changes: [change], named: [spot.words ? own : change], inside: spot.words ? own : null, fresh: !alone ? [] : [{ of: change, alone, path: block.kind === "row" && isRows(text) ? pathOf(tree, block) : parentPath(tree, block), ownIds: idsInSpan(tree, span) }],
      back(after, moves, landed) {
        const words = landed(change), [now, ...more] = spot.words ? [{ ...fillings(after, moves.mapPos(own.from, -1), moves.mapPos(own.to, 1))[0], words }] : fillings(after, words.from, words.to)
        return [{ do: "replace", at: placeOf(after, HERE, now!), text: source }, ...more.map(spot => ({ do: "remove" as const, at: placeOf(after, HERE, spot) }))]
      },
    }
  }
  const { change, beside: neighbour } = removal(tree, spot, loose)
  if (edit.do === "remove") return { changes: [change], named: [span], inside: null, fresh: [], back: (after, moves) => [{ do: "insert", ...beside(after, moves, neighbour), text: source }] }
  const goal = target(edit.to, false), there = goal && spanOf(tree, goal)
  if (goal && goal.blocks.length === 1 && goal.blocks[0].kind === "cell") throw new Refused({ edit: index, why: "spills" })
  if (there && there.from >= span.from && there.to <= span.to) throw new Refused({ edit: index, why: "overlap" })
  const put = insertion(tree, index, goal, edit.where, source, loose)
  return {
    changes: [change, put.change], named: [span, { from: put.change.from, to: put.change.from }], inside: null, fresh: [{ of: put.change, alone: parse(source), path: put.path, ownIds: idsInSpan(tree, span) }],
    back(after, moves, landed) { const { from, to } = landed(put.change), { at, where } = beside(after, moves, neighbour); const [now, ...more] = fillings(after, from + put.start - put.change.from, to)
      if (!more.length) return [{ do: "move", at: placeOf(after, HERE, now), to: at, where }]
      return [...[now, ...more].map(spot => ({ do: "remove" as const, at: placeOf(after, HERE, spot) })), { do: "insert", at, where, text: source }]
    },
  }
}

function middle(before: MarkdownTree, after: MarkdownTree): [Span, Span] {
  const a = before.roots, b = after.roots
  let head = 0, tail = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const span = (tree: MarkdownTree, roots: readonly Block[]): Span => ({ from: roots[head] ? tree.locate(roots[head]!).from : tree.text.length, to: tail < roots.length ? tree.locate(roots[roots.length - 1 - tail]!).to : 0 })
  return [span(before, a), span(after, b)]
}

function spills(before: MarkdownTree, after: MarkdownTree, moves: Edits, named: readonly Span[]): boolean {
  const [was, now] = middle(before, after), ranges = named.map(({ from, to }) => ({ from: moves.mapPos(from, -1), to: moves.mapPos(to, 1) }))
  const rest = (tree: MarkdownTree, within: Span, spans: readonly Span[]) => {
    const seen: string[] = []
    for (const block of tree.blocks(within.from, within.to)) {
      if (!isUnit(tree, block)) continue
      const { own } = tree.locate(block)
      if (spans.some(({ from, to }) => own.from >= from && own.to <= to)) continue
      seen.push(`${pathOf(tree, block)} ${tree.text.slice(own.from, own.to)}`)
    }
    return seen
  }
  const a = rest(before, was, named.filter(({ from, to }) => to > from)), b = rest(after, now, ranges)
  return a.length !== b.length || a.some((unit, i) => unit !== b[i])
}

const unitsIn = (tree: MarkdownTree, from: number, to: number) => [...tree.blocks(from, to)].filter(block => isUnit(tree, block) && tree.locate(block).own.from >= from && tree.locate(block).own.to <= to)
const breaks = (before: MarkdownTree, after: MarkdownTree, inside: Span, now: Span) =>
  unitsIn(before, inside.from, inside.to).map(block => pathOf(before, block)).join() !== unitsIn(after, now.from, now.to).map(block => pathOf(after, block)).join()

/** A cell edit must keep the row's cell count, the column name unique, and every sibling cell unchanged. */
function cellSpills(after: MarkdownTree, now: Span, check: NonNullable<Step["cellCheck"]>): boolean {
  const units = unitsIn(after, now.from, now.to)
  const row = units.length === 1 ? units[0] : null
  if (!row || row.kind !== "row" || row.children.length !== check.beforeCells.length) return true
  const looked = cellByColumn(after, row, check.col)
  if (looked.state !== "ok") return true
  return row.children.some((cell, i) => cell !== looked.cell && after.source(cell) !== check.beforeCells[i])
}

/** Where a block is afterwards, without what the other edits have put directly before or behind it. */
function seatOf({ from, to }: Span, own: readonly Change[], all: readonly Change[], moves: Edits): Span {
  const beside = (at: number) => all.reduce((sum, change) => sum + (change.from === at && change.to === at && !own.includes(change) ? change.insert.length : 0), 0)
  return { from: moves.mapPos(from, -1) + beside(from), to: moves.mapPos(to, 1) - beside(to) }
}

/** The run of blocks that several edits have changed, as it was. */
function wayBack(before: MarkdownTree, after: MarkdownTree): Edit[] {
  const [was, now] = middle(before, after), text = was.to > was.from ? before.text.slice(was.from, was.to) : ""
  const run = after.roots.filter(root => { const { from, to } = after.locate(root); return from >= now.from && to <= now.to })
  if (run.length) { const at = placeOf(after, HERE, spotOf(run)); return [text ? { do: "replace", at, text } : { do: "remove", at }] }
  if (!text) return []
  const next = after.roots.findIndex(root => after.locate(root).from >= now.from), last = after.roots.at(next < 0 ? -1 : next - 1), isFirst = next === 0
  if (isFirst || !last) return [{ do: "insert", at: isFirst ? placeOf(after, HERE, spotOf([after.roots[0]!])) : HERE as string as Place, where: isFirst ? "before" : "end", text }]
  return [{ do: "insert", at: placeOf(after, HERE, spotOf([last])), where: "after", text }]
}

function reads(after: MarkdownTree, landed: Landed, fresh: Step["fresh"]): boolean {
  return fresh.every(({ of, alone, path }) => {
    const { from, to } = landed(of), wanted = readAlone(alone, path)
    const got = unitsIn(after, from, to).map(block => pathOf(after, block))
    return wanted.length === got.length && wanted.every((kind, i) => kind === got[i])
  })
}

export type PrepareRaw = (changes: readonly Change[], afterText: string) => FileWrite | "changed" | null

interface VerifyExtra {
  readonly named?: readonly Span[]
  readonly steps?: readonly Step[]
  readonly prepareRaw?: PrepareRaw
  readonly editOf?: readonly number[]
  readonly skipBackCheck?: boolean
  readonly original?: string | undefined
  /** No region of anybody else may come into being. */
  readonly isSealed?: boolean
}

/** One shared verification function for `patch` and `write` alike: nothing is mutated before every check passes. */
export function verify(tree: MarkdownTree, changes: readonly Change[], guards: readonly Guard[], extra: VerifyExtra = {}): Plan | { readonly refused: readonly [Refusal, ...Refusal[]] } {
  const ordered = changes.map((change, i) => ({ change, edit: extra.editOf?.[i] ?? 0 })).sort((a, b) => a.change.from - b.change.from || a.change.to - b.change.to)
  const refused: Refusal[] = []
  ordered.forEach(({ change, edit }, i) => { const last = ordered[i - 1]; if (last && last.change.to > change.from) refused.push({ edit, why: "overlap" }) })
  const sorted = ordered.map(({ change }) => change)
  if (!refused.length && !areSafeChanges(tree.text, sorted)) refused.push({ edit: 0, why: "broken" })

  const guarded = guards.map(guard => ({
    guard,
    before: [...guard.regions(tree)].map(span => ({ span, text: tree.text.slice(span.from, span.to), path: pathOf(tree, tree.blockAt(span.from)) })),
  }))
  for (const { guard, before } of guarded)
    for (const { span } of before)
      for (const { change, edit } of ordered)
        if (change.from < span.to && change.to > span.from) refused.push({ edit, why: "managed", use: guard.use })
  if (refused[0]) return { refused: refused as [Refusal, ...Refusal[]] }

  const moves = Edits.of(sorted), after = reparse(tree, sorted)
  const conflicts = extra.skipBackCheck ? 0 : conflictsIn(tree.text, tree).length
  if (conflicts && conflictsIn(after.text, after).length >= conflicts) return { refused: [{ edit: 0, why: "in-conflict" }] }
  const original = extra.original === after.text
  if (!original && extra.steps) {
    extra.steps.forEach(({ fresh }, edit) => { if (fresh.some(({ alone, ownIds }) => isBroken(tree, alone, ownIds))) refused.push({ edit, why: "broken" }) })
    if (refused[0]) return { refused: refused as [Refusal, ...Refusal[]] }
  }
  const beforeIssues = new Map<string, number>(), afterIssues = new Map<string, number>()
  for (const { kind } of tree.issues) beforeIssues.set(kind, (beforeIssues.get(kind) ?? 0) + 1)
  for (const { kind } of after.issues) afterIssues.set(kind, (afterIssues.get(kind) ?? 0) + 1)
  if (!original && [...afterIssues].some(([kind, count]) => count > (beforeIssues.get(kind) ?? 0))) return { refused: [{ edit: 0, why: "broken" }] }

  /** Every other module's region must still be recognised as the exact same region with its bytes and context. */
  for (const { guard, before } of guarded) {
    const nowRegions = [...guard.regions(after)]
    if ((extra.isSealed || guard.isSealed) && nowRegions.length > before.length) return { refused: [{ edit: 0, why: "managed", use: guard.use }] }
    for (const { span, text, path } of before) {
      const mapped = span.from === span.to ? { from: moves.mapPos(span.from, 1), to: moves.mapPos(span.to, 1) } : { from: moves.mapPos(span.from, 1), to: moves.mapPos(span.to, -1) }
      const kept = nowRegions.find(r => r.from === mapped.from && r.to === mapped.to)
      if (!kept || after.text.slice(kept.from, kept.to) !== text || pathOf(after, after.blockAt(kept.from)) !== path)
        return { refused: [{ edit: 0, why: "managed", use: guard.use }] }
    }
  }

  const named = extra.named ?? touchedSpans(tree, sorted)
  const seats = new Map<Change, Span>()
  let shift = 0
  for (const change of sorted) { seats.set(change, { from: change.from + shift, to: change.from + shift + change.insert.length }); shift += change.insert.length - (change.to - change.from) }
  const landed: Landed = change => seats.get(change)!
  if (spills(tree, after, moves, named)) return { refused: [{ edit: 0, why: "spills" }] }
  if (extra.steps) {
    if (extra.steps.some(step => step.holds && !step.holds(after, moves))) return { refused: [{ edit: 0, why: "no-id-place" }] }
    const isSpilt = ({ inside, changes: own, cellCheck }: Step) => {
      if (!inside) return false
      const now = seatOf(inside, own, sorted, moves)
      return breaks(tree, after, inside, now) || (cellCheck !== undefined && cellSpills(after, now, cellCheck))
    }
    if (!reads(after, landed, extra.steps.flatMap(s => s.fresh)) || extra.steps.some(isSpilt))
      return { refused: [{ edit: 0, why: "spills" }] }
  }

  let file: FileWrite | undefined
  if (extra.prepareRaw) {
    const built = extra.prepareRaw(sorted, after.text)
    if (built === null || built === "changed") return { refused: [{ edit: 0, why: built ?? "broken" }] }
    file = built
  }
  const [only, more] = extra.steps ?? []
  const guardedBack = !only || more ? wayBackAcross(tree, after, tree, after, moves, guards, true) : []
  const back = only && !more ? only.back(after, moves, landed) : guardedBack.length ? guardedBack : wayBack(tree, after)
  if (extra.steps && !extra.skipBackCheck && back.length) {
    const repair = tree.issues.length > after.issues.length
    const check = planInternal(after, back, place => proveInSource(after, place), guards, undefined, true, repair ? tree.text : undefined)
    if ("refused" in check || (repair && check.after.text !== tree.text)) return { refused: [{ edit: 0, why: "spills" }] }
  }
  return { changes: sorted, moves, after, back, ...(file && { file }) }
}

function touchedSpans(tree: MarkdownTree, changes: readonly Change[]): Span[] {
  const spans: Span[] = []
  for (const { from, to, insert } of changes) {
    if (to > from) {
      let start = from, end = to
      for (const block of tree.blocks(from, to)) if (isUnit(tree, block)) {
        const { own } = tree.locate(block)
        if (own.from < to && own.to > from) {
          spans.push(own)
          if (own.from < start) start = own.from
          if (own.to > end) end = own.to
        }
      }
      spans.push({ from: start, to: end })
    } else {
      spans.push({ from, to })
      const unit = unitAt(tree, from > 0 ? from - 1 : from) ?? unitAt(tree, from), own = unit && tree.locate(unit).own
      /** Whole lines at the edge of a block are a block of their own. */
      if (own && (insert.includes("\n") ? from > own.from && from < own.to : from >= own.from && from <= own.to)) spans.push(own)
    }
  }
  return spans
}

function planInternal(tree: MarkdownTree, edits: readonly Edit[], resolve: (place: Place) => Proven, guards: readonly Guard[] = [], prepareRaw?: PrepareRaw, skipBackCheck = false, original?: string, undo?: readonly Change[]): Plan | { readonly refused: readonly [Refusal, ...Refusal[]] } {
  let failure: Refusal = { edit: 0, why: "spills" }
  for (const loose of [false, true]) {
    const refused: Refusal[] = [], steps: Step[] = []
    edits.forEach((edit, i) => { try { steps.push(step(tree, resolve, edit, i, loose)) } catch (error) { if (!(error instanceof Refused)) throw error; refused.push(error.refusal) } })
    if (refused[0]) return { refused: refused as [Refusal, ...Refusal[]] }
    if (edits.length === 1 && edits[0]!.do === "remove" && undo?.length === 1) {
      const removed = steps[0]!.changes[0]!, inverse = undo[0]!
      if (!removed.insert && !inverse.insert && removed.to === inverse.to && removed.from === inverse.from + 1 && tree.text[inverse.from] === "\n")
        steps[0] = { ...steps[0]!, changes: undo }
    }
    const changes = steps.flatMap(s => s.changes), editOf = steps.flatMap((s, edit) => s.changes.map(() => edit))
    const verified = verify(tree, changes, guards, { named: steps.flatMap(s => s.named), steps, editOf, original, ...(prepareRaw && { prepareRaw }), ...(skipBackCheck && { skipBackCheck }) })
    if (!("refused" in verified)) return verified
    if (verified.refused.some(r => r.why === "overlap" || r.why === "managed" || r.why === "in-conflict")) return verified
    failure = verified.refused[0]!
  }
  return { refused: [failure] }
}

export function plan(tree: MarkdownTree, edits: readonly Edit[], resolve: (place: Place) => Proven, guards: readonly Guard[] = [], prepareRaw?: PrepareRaw, original?: string, undo?: readonly Change[]): Plan | { readonly refused: readonly [Refusal, ...Refusal[]] } {
  return planInternal(tree, edits, resolve, guards, prepareRaw, false, original, undo)
}

/** Module raw writes pass through the exact same pre-commit verification as `patch`. */
export const checked = (tree: MarkdownTree, changes: readonly Change[], guards: readonly Guard[], prepareRaw?: PrepareRaw): Plan | { readonly refused: readonly [Refusal, ...Refusal[]] } =>
  verify(tree, changes, guards, { isSealed: true, ...(prepareRaw && { prepareRaw }) })

const inWords = (tree: MarkdownTree) => unitsOf(tree).all.map(({ block }) => `${pathOf(tree, block)} ${tree.source(block)}`)
function overlapsGuard(span: Span, loc: Span): boolean {
  return span.from === span.to ? span.from >= loc.from && span.from <= loc.to : span.from < loc.to && span.to > loc.from
}

function keepsOthers(tree: MarkdownTree, outer: readonly Change[], wanted: MarkdownTree, others: readonly Guard[]): boolean {
  if (!others.length) return true
  const moves = Edits.of(outer)
  for (const guard of others) {
    const before = [...guard.regions(tree)], after = [...guard.regions(wanted)]
    if (after.length > before.length) return false
    for (const span of before) {
      if (outer.some(c => c.from < span.to && c.to > span.from)) return false
      const mapped = span.from === span.to ? { from: moves.mapPos(span.from, 1), to: moves.mapPos(span.to, 1) } : { from: moves.mapPos(span.from, 1), to: moves.mapPos(span.to, -1) }
      const kept = after.find(r => r.from === mapped.from && r.to === mapped.to)
      if (!kept || wanted.text.slice(kept.from, kept.to) !== tree.text.slice(span.from, span.to) || pathOf(wanted, wanted.blockAt(kept.from)) !== pathOf(tree, tree.blockAt(span.from))) return false
    }
  }
  return true
}

function wayBackAcross(
  wanted: MarkdownTree,
  current: MarkdownTree,
  before: MarkdownTree,
  after: MarkdownTree,
  moves: Edits,
  guards: readonly Guard[],
  reverse: boolean,
): Edit[] {
  const spans = guards.flatMap(({ regions }) => [...regions(before)])
  if (!spans.length) return []
  const anchors: { readonly ci: number; readonly wi: number }[] = []
  let nextA = 0
  for (let bi = 0; bi < before.roots.length; bi++) {
    const root = before.roots[bi]!, loc = before.locate(root)
    if (!spans.some(span => overlapsGuard(span, loc))) continue
    const wantFrom = moves.mapPos(loc.from, 1), wantTo = moves.mapPos(loc.to, -1), src = before.text.slice(loc.from, loc.to)
    let ai = -1
    for (let j = nextA; j < after.roots.length; j++) {
      const aRoot = after.roots[j]!, aLoc = after.locate(aRoot)
      if (aLoc.from === wantFrom && aLoc.to === wantTo && aRoot.kind === root.kind && after.text.slice(aLoc.from, aLoc.to) === src) { ai = j; break }
      if (aLoc.from > wantFrom) break
    }
    if (ai < 0) return []
    anchors.push(reverse ? { ci: ai, wi: bi } : { ci: bi, wi: ai })
    nextA = ai + 1
  }
  if (!anchors.length) return []
  const edits: Edit[] = []
  const pushSegment = (cStart: number, cEnd: number, wStart: number, wEnd: number) => {
    const cSlice = current.roots.slice(cStart, cEnd), wSlice = wanted.roots.slice(wStart, wEnd)
    let head = 0, tail = 0
    while (head < cSlice.length && head < wSlice.length && cSlice[head] === wSlice[head]) head++
    while (tail < cSlice.length - head && tail < wSlice.length - head && cSlice[cSlice.length - 1 - tail] === wSlice[wSlice.length - 1 - tail]) tail++
    const cRun = cSlice.slice(head, cSlice.length - tail), wRun = wSlice.slice(head, wSlice.length - tail)
    if (!cRun.length && !wRun.length) return
    const text = wRun.length ? wanted.text.slice(wanted.locate(wRun[0]!).from, wanted.locate(wRun.at(-1)!).to) : ""
    if (cRun.length) {
      const at = placeOf(current, HERE, spotOf(cRun))
      edits.push(text ? { do: "replace", at, text } : { do: "remove", at })
      return
    }
    const atIndex = cStart + head
    if (atIndex === 0) edits.push({ do: "insert", at: placeOf(current, HERE, spotOf([current.roots[0]!])), where: "before", text })
    else edits.push({ do: "insert", at: placeOf(current, HERE, spotOf([current.roots[atIndex - 1]!])), where: "after", text })
  }
  let prevCi = -1, prevWi = -1
  for (const { ci, wi } of anchors) {
    pushSegment(prevCi + 1, ci, prevWi + 1, wi)
    prevCi = ci
    prevWi = wi
  }
  pushSegment(prevCi + 1, current.roots.length, prevWi + 1, wanted.roots.length)
  return edits
}

/**
 * What the changes do outside the regions of `own`, as edits that `plan` takes to the same blocks. null: they can't be said so.
 * Inside is only what lies in one of these regions before and after. No edit may span a region of `others`.
 */
export function editsOutside(tree: MarkdownTree, changes: readonly Change[], own: readonly Guard[], others: readonly Guard[] = []): readonly Edit[] | null {
  const spans = own.flatMap(({ regions }) => [...regions(tree)]), regionOf = ({ from, to }: Change) => spans.find(span => span.from <= from && to <= span.to && (to > from || (span.from < from && from < span.to)))
  const inner = changes.filter(change => regionOf(change)), moves = Edits.of(inner), kept = inner.length ? reparse(tree, inner) : tree, now = own.flatMap(({ regions }) => [...regions(kept)])
  const isInside = inner.every(change => { const span = regionOf(change)!, from = moves.mapPos(span.from, -1), to = moves.mapPos(span.to, 1); return from === to || now.some(region => region.from === from && region.to === to) })
  const outer = isInside ? changes.filter(change => !regionOf(change)) : changes
  if (!outer.length) return []
  const wanted = reparse(tree, outer)
  if (wanted.text === tree.text) return []
  const wantedWords = inWords(wanted).join("\0")
  const accept = (edits: readonly Edit[]): readonly Edit[] | null => {
    if (!edits.length) return null
    const said = plan(tree, edits, place => proveInSource(tree, place), others)
    return said && !("refused" in said) && inWords(said.after).join("\0") === wantedWords ? edits : null
  }
  const direct = accept(wayBack(wanted, tree))
  if (direct) return direct
  const split = accept(wayBackAcross(wanted, tree, tree, wanted, Edits.of(outer), others, false))
  if (split) return split
  if (inWords(tree).join("\0") === wantedWords && keepsOthers(tree, outer, wanted, others)) {
    const guardSpans = others.flatMap(({ regions }) => [...regions(tree)])
    const free = tree.roots.filter(root => !guardSpans.some(span => overlapsGuard(span, tree.locate(root))))
    if (free.length) {
      const pivot = outer[0]!.from
      const near = free.reduce((best, root) => Math.abs(tree.locate(root).from - pivot) < Math.abs(tree.locate(best).from - pivot) ? root : best)
      const sameBlock = accept([{ do: "replace", at: placeOf(tree, HERE, spotOf([near])), text: tree.source(near) }])
      if (sameBlock) return sameBlock
    }
    const whole = HERE as string as Place
    return [wanted.text ? (tree.text ? { do: "replace", at: whole, text: wanted.text } : { do: "insert", at: whole, where: "end", text: wanted.text }) : { do: "remove", at: whole }]
  }
  return null
}
