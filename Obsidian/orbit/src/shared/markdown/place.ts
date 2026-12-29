import type { Block, MarkdownTree, Span } from "./tree.ts"
import { cellByColumn, columnName, columnOf } from "./table.ts"
import { outlast } from "./edits.ts"
import { agree, byWhole, containment, hash, isLandmark, isTelling, isUnit, keyOf, likeness, likenessIn, rivalOf, sketchOf, SLOTS, tokens, undress, unitsOf, wholeOf, wordsOf } from "./units.ts"
import type { Unit, Units } from "./units.ts"

declare const made: unique symbol
declare const shownBrand: unique symbol
type Text<K extends string> = string & { readonly [made]: K }

export type FileKey = `file:${string}`
export type Version = Text<"version">
export type Place = Text<"place">

export interface Spot {
  readonly blocks: readonly [Block, ...Block[]]
  readonly section: boolean
  readonly words: Span | null
  readonly core?: Span
}
export type How = "edits" | "id" | "text" | "neighbours"
export type Found =
  | { readonly [shownBrand]: true; readonly state: "same" | "changed"; readonly at: Spot; readonly by: How }
  | { readonly [shownBrand]: true; readonly state: "unsure"; readonly candidates: readonly [Spot, ...Spot[]] }
  | { readonly [shownBrand]: true; readonly state: "gone"; readonly near: Block | null }

export interface Shift { mapPos(at: number, side?: number): number; readonly invertedDesc: Shift }
export interface Step extends Shift { iterChanges(each: (from: number, to: number, start: number, end: number, insert: { toString(): string }) => void, individual?: boolean): void }

export interface Places {
  placeOf(tree: MarkdownTree, file: FileKey, spot: Spot | null): Place
  nameOf(tree: MarkdownTree, block: Block): Place
  find(tree: MarkdownTree, place: Place, isSource?: boolean): Found
  follow(before: MarkdownTree, after: MarkdownTree, spot: Spot, moves: Moves | null): Found
  spanOf(tree: MarkdownTree, spot: Spot): Span
  versionOf(tree: MarkdownTree): Version
  linkTo(place: Place): string
  fromLink(link: string, file: (path: string) => FileKey | null): { readonly place: Place; readonly heading?: string } | null
}

export const spotOf = (blocks: readonly Block[], section = false, words: Span | null = null): Spot => ({ blocks: blocks as [Block, ...Block[]], section, words })
type PlainFound =
  | { readonly state: "same" | "changed"; readonly at: Spot; readonly by: How }
  | { readonly state: "unsure"; readonly candidates: readonly [Spot, ...Spot[]] }
  | { readonly state: "gone"; readonly near: Block | null }
const shown = (value: PlainFound): Found => value as Found
const gone = (near: Block | null): Found => shown({ state: "gone", near })
const unsure = (blocks: readonly Block[]): Found => shown({ state: "unsure", candidates: blocks.map(block => spotOf([block])) as unknown as [Spot, ...Spot[]] })
const unsureSpots = (candidates: readonly [Spot, ...Spot[]]): Found => shown({ state: "unsure", candidates })
export const idOf = (tree: MarkdownTree, block: Block): string | undefined => tree.marks(block).find(mark => mark.kind !== "orbit-task")?.value
const encodeCol = (name: string) => encodeURIComponent(name).replace(/[*!':()~]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
const decodeCol = (raw: string): string | null => { try { return decodeURIComponent(raw) } catch { return null } }

export function spanOf(tree: MarkdownTree, spot: Spot): Span {
  if (spot.words) return spot.words
  const first = spot.blocks[0], last = spot.blocks.at(-1)!
  if (spot.section && first.kind === "heading") return { from: tree.locate(first).from, to: tree.section(first).to }
  return { from: tree.locate(first).from, to: tree.locate(last).to }
}
/** Hash of everything the spot covers; for one block without children it is the block's own. */
export function hashOf(tree: MarkdownTree, spot: Spot): string {
  if (spot.words) return hash(tree.text.slice(spot.words.from, spot.words.to))
  if (spot.section || spot.blocks.length > 1) { const { from, to } = spanOf(tree, spot); return hash(undress(tree.text.slice(from, to), tree.prefix(spot.blocks[0]))) }
  return wholeOf(tree, spot.blocks[0])
}

// ------------------------------------------------------------------ the written form

const KINDS = "heading paragraph item callout quote code formula comment html rule footnote linkDefinition properties row cell open done marked".split(" ")
const kindOf = (block: Block) => (block.kind !== "item" || block.checkbox === null ? block.kind : block.checkbox === " " ? "open" : /x/i.test(block.checkbox) ? "done" : "marked")
const BOXES = new Set(["open", "done", "marked"])
const sameKind = (block: Block, kind: string) => kindOf(block) === kind || (BOXES.has(kind) && BOXES.has(kindOf(block)))
const DIGITS = "0123456789abcdefghjkmnpqrstvwxyz"
/** A table or a list can have hundreds of short lines without a landmark. */
const NEAR = 4, REACH = 1023
const EDGE = "0000", NOBODY = "zzzz"

/** The nearest landmark on one side and how many units away it is. The beginning and the end of the note are landmarks. */
interface Side { readonly key: string; readonly steps: number }
interface Proof {
  readonly kind: string
  readonly before: Side
  readonly after: Side
  /** Of a text that says enough: the likeness of what came nearest to it, and its sketch. */
  readonly rival: number
  readonly sketch: string
  /** Of a text that says little: what stands between it and the landmark on either side. */
  readonly runs: readonly [string, string] | null
}
export interface Point { readonly id?: string; readonly key?: string; readonly twin?: boolean; readonly nth?: number; readonly proof?: Proof }
export interface Written { readonly file: string; readonly first: Point | null; readonly last: Point | null; readonly cell: string | null; readonly wrap: number; readonly whole: string | null; readonly words: { readonly length: number; readonly hash: string } | null }

function side(units: Units, at: number, step: 1 | -1): Side {
  for (let steps = 1; steps <= REACH; steps++) {
    const unit = units.all[at + step * steps]
    if (!unit) return { key: EDGE, steps }
    if (isLandmark(units, unit)) return { key: unit.key.slice(0, NEAR), steps }
  }
  return { key: NOBODY, steps: 0 }
}

const RUN = 3, LOCAL_WINDOW = 8
const runOf = ({ all }: Units, at: number, side: Side, step: 1 | -1) => {
  const steps = side.key === NOBODY ? LOCAL_WINDOW : side.steps
  return hash((step < 0 ? all.slice(Math.max(0, at - steps), at) : all.slice(at + 1, at + steps + 1)).map(unit => unit.key).join(), RUN)
}

function pointOf(tree: MarkdownTree, block: Block): string {
  const units = unitsOf(tree), unit = units.of.get(block)!, exact = wholeOf(tree, block), sketch = sketchOf(tree, block)
  const before = side(units, unit.index, -1), after = side(units, unit.index, 1), written = ({ key, steps }: Side) => key + DIGITS[steps >> 5]! + DIGITS[steps & 31]!
  const twins = units.by.get(unit.key)!.filter(other => wholeOf(tree, other.block) === exact), telling = isTelling(tree, block)
  const rival = telling ? rivalOf(tree, unit, sketch) : 0
  const rest = telling ? DIGITS[rival]! : runOf(units, unit.index, before, -1) + runOf(units, unit.index, after, 1)
  return `${exact}${twins.length > 1 ? "~" : ""}.${DIGITS[KINDS.indexOf(kindOf(block))]}${written(before)}${written(after)}${rest}${sketch}`
}

/** A list, a table or a quote is named by the first and the last unit in it. */
export function edgesOf(tree: MarkdownTree, { blocks }: Spot): [Block, Block] {
  const first = blocks[0], last = blocks.at(-1)!
  const inside = (block: Block) => { const { from, to } = tree.locate(block); return [...tree.blocks(from, to)].filter(unit => isUnit(tree, unit) && tree.locate(unit).from >= from && tree.locate(unit).to <= to) }
  return [isUnit(tree, first) ? first : inside(first)[0]!, isUnit(tree, last) && (last === first || last.children.length === 0) ? last : inside(last).at(-1)!]
}

export function placeOf(tree: MarkdownTree, file: FileKey, spot: Spot | null): Place {
  if (!spot) return file as Place
  const words = spot.words ? `!${hash(tree.text.slice(spot.words.from, spot.words.to), 5)}${(spot.words.to - spot.words.from).toString(36)}` : ""
  if (spot.blocks.length === 1 && spot.blocks[0].kind === "cell") {
    const cell = spot.blocks[0], row = tree.locate(cell).parent, rowId = row ? idOf(tree, row) : undefined
    const rowWhere = rowId && tree.named(rowId).length === 1 ? `^${rowId}` : pointOf(tree, row!)
    return `${file}/${rowWhere}:@${encodeCol(columnName(tree, cell))}*${wholeOf(tree, cell)}${words}` as Place
  }
  const ownId = spot.blocks.length === 1 && !spot.section ? idOf(tree, spot.blocks[0]) : undefined
  if (ownId && tree.named(ownId).length === 1) return `${file}/^${ownId}*${wholeOf(tree, spot.blocks[0])}${words}` as Place
  const [first, last] = edgesOf(tree, spot)
  const quoteWrap = spot.blocks.length === 1 && !spot.section && spot.blocks[0].kind === "quote" && spot.blocks[0].children.length > 0 ? quoteDepth(tree, first, spot.blocks[0]) : 0
  const id = !quoteWrap && last === first && !spot.section ? idOf(tree, first) : undefined
  const run = quoteWrap ? spot : spotOf(last === first ? [first] : between(tree, ...siblings(tree, first, last)) ?? [first, last], spot.section)
  const whole = quoteWrap > 0 || spot.section || last !== first || first.children.length > 0
  const wrapTag = quoteWrap > 1 ? `:q${quoteWrap}` : quoteWrap === 1 ? ":q" : ""
  const where = id && tree.named(id).length === 1 ? `^${id}*${wholeOf(tree, first)}`
    : pointOf(tree, first) + (last === first ? "" : `..${pointOf(tree, last)}`) + wrapTag + (whole ? `*${hashOf(tree, run)}` : "")
  return `${file}/${where}${words}` as Place
}

/** The name of a block inside one read: `/k3f9x2ab`, with `~2` for the second of two equal ones. It is good for the version that was read. */
export function nameOf(tree: MarkdownTree, block: Block): Place {
  const units = unitsOf(tree), unit = units.of.get(block)!, exact = wholeOf(tree, block), twins = units.by.get(unit.key)!.filter(other => wholeOf(tree, other.block) === exact)
  return `/${exact}${twins.length > 1 ? `~${twins.findIndex(twin => twin.block === block) + 1}` : ""}` as Place
}

const POINT = new RegExp(`^([${DIGITS}]{8})(~(\\d*))?(?:\\.([${DIGITS}])(.{4})(..)(.{4})(..)(?:(.)(.{${SLOTS}})|(.{${RUN}})(.{${RUN}})))?$`)
function readPoint(text: string): Point | null {
  if (text.startsWith("^")) return { id: text.slice(1) }
  const found = POINT.exec(text)
  if (!found) return null
  const [, key, tilde, nth, kind, before, stepsBefore, after, stepsAfter, rival, sketch, left, right] = found as unknown as string[]
  const value = (digits: string | undefined) => [...digits!].reduce((sum, digit) => 32 * sum + DIGITS.indexOf(digit), 0)
  return {
    key: key!, ...(tilde && { twin: true }), ...(nth && { nth: Number(nth) }),
    ...(kind && { proof: { kind: KINDS[value(kind)]!, before: { key: before!, steps: value(stepsBefore) }, after: { key: after!, steps: value(stepsAfter) }, rival: rival ? value(rival) : 0, sketch: sketch ?? "", runs: left ? [left, right!] : null } }),
  }
}
export function quoteDepth(tree: MarkdownTree, inner: Block, outer: Block): number {
  let depth = 0
  for (let at: Block | null = inner; at && at !== outer; at = tree.locate(at).parent) if (at.kind === "quote") depth++
  return outer.kind === "quote" ? depth + 1 : depth
}
export function climbQuotes(tree: MarkdownTree, block: Block, depth: number): Block | null {
  let at: Block | null = block
  for (let i = 0; i < depth; i++) {
    at = tree.locate(at).parent
    while (at && at.kind !== "quote") at = tree.locate(at).parent
    if (!at) return null
  }
  return at
}
export function limitedTo(place: Place, shown: string): Place {
  const start = place.indexOf("/") + 1
  return `${place.slice(0, start)}+${shown.length.toString(36)}.${hash(shown)}.${place.slice(start)}` as Place
}

export function limitOf(place: Place) {
  const start = place.indexOf("/") + 1
  if (!start || place[start] !== "+") return null
  const match = /^\+([0-9a-z]+)\.([0-9a-z]{8})\./.exec(place.slice(start))
  return match ? { length: parseInt(match[1]!, 36), proof: match[2]!, place: (place.slice(0, start) + place.slice(start + match[0].length)) as Place } : null
}

export function read(place: Place): Written | null {
  place = limitOf(place)?.place ?? place
  const slash = place.indexOf("/")
  if (slash < 0) return { file: place, first: null, last: null, cell: null, wrap: 0, whole: null, words: null }
  const parts = /^([^!*:]+)(?::(q\d*|@[^!*]*))?(?:\*([0-9a-z]{8}))?(?:!([0-9a-z]{5})([0-9a-z]+))?$/.exec(place.slice(slash + 1))
  if (!parts) return null
  const [a, b] = parts[1]!.split(".."), first = readPoint(a!), last = b === undefined ? null : readPoint(b)
  if (!first || (b !== undefined && !last)) return null
  const tag = parts[2], wrap = tag?.startsWith("q") ? (tag.length > 1 ? Number(tag.slice(1)) : 1) : 0
  const cell = tag?.startsWith("@") ? decodeCol(tag.slice(1)) : null
  if (tag?.startsWith("@") && cell === null) return null
  return { file: place.slice(0, slash), first, last, cell, wrap, whole: parts[3] ?? null, words: parts[4] ? { hash: parts[4], length: parseInt(parts[5]!, 36) } : null }
}

// ------------------------------------------------------------------ from the text alone

type Hit = { state: "same" | "changed"; block: Block; by: How } | { state: "unsure"; among: readonly Block[] } | { state: "gone"; near: Block | null }

const nearUnits = new WeakMap<Units, Map<string, Unit[]>>()

function landmarks(units: Units, prefix: string): readonly Unit[] {
  let byPrefix = nearUnits.get(units)
  if (!byPrefix) {
    byPrefix = new Map()
    for (const unit of units.all) {
      const key = unit.key.slice(0, NEAR), group = byPrefix.get(key)
      if (group) group.push(unit)
      else byPrefix.set(key, [unit])
    }
    nearUnits.set(units, byPrefix)
  }
  return byPrefix.get(prefix)?.filter(unit => isLandmark(units, unit)) ?? []
}

function findPoint(tree: MarkdownTree, point: Point, expectedWhole: string | null = null): Hit {
  if (point.id !== undefined) {
    const named = tree.named(point.id)
    return named.length === 1 ? { state: expectedWhole !== null && wholeOf(tree, named[0]!) === expectedWhole ? "same" : "changed", block: named[0]!, by: "id" } : named.length ? { state: "unsure", among: named } : { state: "gone", near: null }
  }
  const units = unitsOf(tree), { all } = units, { proof } = point
  const exact = (byWhole(tree).get(point.key!) ?? []).filter(unit => !proof || kindOf(unit.block) === proof.kind), among = exact.map(unit => unit.block)
  if (!proof) return exact.length === 1 && !point.twin && isTelling(tree, among[0]!) ? { state: "same", block: among[0]!, by: "text" } : exact.length ? { state: "unsure", among } : { state: "gone", near: null }

  const seat = (at: Side, step: 1 | -1): number => {
    if (at.key === EDGE) return step > 0 ? at.steps - 1 : all.length - at.steps
    const marks = at.key === NOBODY ? [] : landmarks(units, at.key)
    return marks.length === 1 ? marks[0]!.index + step * at.steps : -1
  }
  const left = seat(proof.before, 1), right = seat(proof.after, -1), seated = left === right ? all[left] : undefined
  const near = all[left]?.block ?? all[right]?.block ?? null
  const kept = (unit: Unit): Hit => ({ state: exact.includes(unit) ? "same" : "changed", block: unit.block, by: "neighbours" })

  if (proof.runs) {
    const [before, after] = proof.runs
    const matchesLeft = (unit: Unit) =>
      proof.before.key === NOBODY
        ? runOf(units, unit.index, proof.before, -1) === before
        : unit.index === left && runOf(units, left, proof.before, -1) === before
    const matchesRight = (unit: Unit) =>
      proof.after.key === NOBODY
        ? runOf(units, unit.index, proof.after, 1) === after
        : unit.index === right && runOf(units, right, proof.after, 1) === after
    const both = exact.filter(unit => sameKind(unit.block, proof.kind) && matchesLeft(unit) && matchesRight(unit))
    if (both.length === 1) return kept(both[0]!)
    /** One side is enough for a text that had no twin; a twin needs both unchanged sides. */
    const either = !point.twin ? exact.filter(unit => sameKind(unit.block, proof.kind) && (matchesLeft(unit) || matchesRight(unit))) : []
    return either.length === 1 ? kept(either[0]!) : exact.length ? { state: "unsure", among } : { state: "gone", near }
  }

  const stands = (unit: Unit) => (unit.index === left ? 1 : 0) + (unit.index === right ? 1 : 0)
  const score = (unit: Unit) => agree(proof.sketch, sketchOf(tree, unit.block))
  if (exact.length) {
    if (seated && exact.includes(seated)) return kept(seated)
    const [only, more] = exact
    /** Something that looks like it and wasn't there when the place was written: then one of the two is a copy. */
    const copied = all.some(unit => unit !== only && !exact.includes(unit) && score(unit) >= 8 && score(unit) > proof.rival + 1)
    return !more && !point.twin && !copied ? { state: "same", block: only!.block, by: "text" } : { state: "unsure", among }
  }
  const like = all.map(unit => ({ unit, score: score(unit) })).filter(({ score }) => score >= 5).sort((a, b) => b.score - a.score), [best, second] = like
  if (!best) return { state: "gone", near }
  const lead = best.score - Math.max(second?.score ?? 0, proof.rival), close = proof.before.steps === 1 && proof.after.steps === 1
  /** A sketch fits a twin just as well. */
  if (!point.twin && sameKind(best.unit.block, proof.kind)) {
    if (best.unit === seated && lead >= 2 && best.score >= (close ? 5 : 9)) return kept(seated)
    if (stands(best.unit) >= 1 && lead >= 3 && best.score >= 10) return kept(best.unit)
    if (lead >= 5 && best.score >= 13) return { state: "changed", block: best.unit.block, by: "text" }
  }
  return best.score >= 6 ? { state: "unsure", among: like.slice(0, 5).map(({ unit }) => unit.block) } : { state: "gone", near }
}

/** Every place where exactly these words stand in the text of a span. */
export function findWords(tree: MarkdownTree, within: Span, words: { length: number; hash: string }): Span[] {
  const found: Span[] = []
  for (let from = within.from; from + words.length <= within.to; from++)
    if (hash(tree.text.slice(from, from + words.length), 5) === words.hash) found.push({ from, to: from + words.length })
  return found
}

/** The siblings from one block to another, or null when they aren't siblings in this order. */
export function between(tree: MarkdownTree, first: Block, last: Block): readonly Block[] | null {
  if (first === last) return [first]
  const a = tree.locate(first), b = tree.locate(last)
  if (a.parent !== b.parent || a.index > b.index) return null
  return (a.parent?.children ?? tree.roots).slice(a.index, b.index + 1)
}

export function find(tree: MarkdownTree, place: Place, isSource = false): Found {
  const written = read(place)
  if (!written?.first) return gone(null)
  /** In the very version that gave out a short name the name is exact, also for twins and for texts that say little. */
  const { key, nth, proof } = written.first, named = isSource && key && !proof && !written.last && written.cell === null && !written.wrap && (byWhole(tree).get(key) ?? [])[(nth ?? 1) - 1]
  if (named) return shown({ state: "same", at: spotOf([named.block]), by: "text" })
  const a = findPoint(tree, written.first, written.last || written.cell !== null || written.wrap ? null : written.whole), b = written.last ? findPoint(tree, written.last) : a
  for (const hit of [a, b]) if (hit.state === "gone") return gone(hit.near)
  for (const hit of [a, b]) if (hit.state === "unsure") return unsure(hit.among)
  if (!("block" in a) || !("block" in b)) return gone(null)
  if (written.cell !== null) {
    const looked = cellByColumn(tree, a.block, written.cell)
    if (looked.state === "missing") return gone(a.block)
    if (looked.state === "duplicate") return looked.cells.length ? unsure(looked.cells) : gone(a.block)
    const cell = looked.cell, spot = spotOf([cell]), same = written.whole !== null && wholeOf(tree, cell) === written.whole
    if (!written.words) return shown({ state: same ? "same" : "changed", at: spot, by: a.by })
    const [here, other] = findWords(tree, spanOf(tree, spot), written.words)
    if (!here) return gone(cell)
    return other ? unsureSpots([spotOf([cell], false, here), spotOf([cell], false, other)]) : shown({ state: "same", at: spotOf([cell], false, here), by: a.by })
  }
  const run = between(tree, ...siblings(tree, a.block, b.block))
  if (!run) return unsure([a.block, b.block])
  const wrapped = written.wrap ? climbQuotes(tree, run[0]!, written.wrap) : null
  if (written.wrap && !wrapped) return gone(run[0]!)
  const spot = wrapped ? spotOf([wrapped]) : spotOf(run, written.first.id === undefined && a.block.kind === "heading" && !written.last && written.whole !== null)
  const more = spot.section || run.length > 1 || (a.block.kind !== "heading" && a.block.children.length > 0)
  const same = a.state === "same" && b.state === "same" && (more || written.whole !== null ? hashOf(tree, spot) === written.whole : true)
  if (!written.words) return shown({ state: same ? "same" : "changed", at: spot, by: a.by })
  const [here, other] = findWords(tree, spanOf(tree, spot), written.words)
  if (!here) return gone(a.block)
  return other ? unsureSpots([{ ...spot, words: here }, { ...spot, words: other }]) : shown({ state: "same", at: { ...spot, words: here }, by: a.by })
}

// ------------------------------------------------------------------ from one version to the next

/** The edits between two versions, one after the other: deleted and then written anew is not the same as rewritten. */
export class Moves<S extends Shift = Shift> {
  readonly steps: readonly S[]
  constructor(steps: readonly S[]) { this.steps = steps }
  at(position: number, side: 1 | -1): number { return this.steps.reduce((at, step) => step.mapPos(at, side), position) }
  /** Where the characters of a span stand afterwards; null when all of them are gone at some moment. */
  span({ from, to }: Span): Span | null {
    for (const step of this.steps) { from = step.mapPos(from, 1); to = step.mapPos(to, -1); if (to <= from) return null }
    return { from, to }
  }
  /** Where a passage stands afterwards; null as soon as one step leaves none of its words, whatever it puts there. */
  words(this: Moves<Step>, text: string, { from, to }: Span): Span | null {
    let now: (Span & { readonly text: string }) | null = { from, to, text: text.slice(from, to) }
    for (const step of this.steps) if (!(now = outlast(step, now))) return null
    return now
  }
  /** What the very step that deleted a span wrote in its place, and where that stands now. */
  instead({ from, to }: Span): Span | null {
    for (const [i, step] of this.steps.entries()) {
      const a = step.mapPos(from, 1), b = step.mapPos(to, -1)
      if (b > a) { from = a; to = b; continue }
      const put = { from: step.mapPos(from, -1), to: step.mapPos(to, 1) }
      return put.to > put.from ? new Moves(this.steps.slice(i + 1)).span(put) : null
    }
    return null
  }
  /** Where they stood before; null for what was written on the way. */
  back({ from, to }: Span): Span | null {
    for (let i = this.steps.length - 1; i >= 0; i--) { const { invertedDesc } = this.steps[i]!; from = invertedDesc.mapPos(from, 1); to = invertedDesc.mapPos(to, -1); if (to <= from) return null }
    return { from, to }
  }
}

const LITERAL = new Set(["code", "formula", "comment", "html", "properties"])

/** Innermost unit that owns the character at an offset. */
function unitAt(tree: MarkdownTree, at: number): Block | null {
  for (let block = tree.blockAt(at); block; block = tree.locate(block).parent) if (isUnit(tree, block)) return block
  return null
}

export function followEdits(before: MarkdownTree, after: MarkdownTree, moves: Moves, block: Block, core: Span): Found | null {
  const now = moves.span(core)
  if (!now) return null
  const { from, to } = now, first = unitAt(after, from), last = unitAt(after, to - 1)
  if (!first || !last) return null
  if ([first, last].some(now => LITERAL.has(now.kind) && now.kind !== block.kind)) return unsure([first])
  if (first !== last) {
    const run = between(after, ...siblings(after, first, last))
    return run ? shown({ state: "changed", at: { ...spotOf(run), core: { from, to } }, by: "edits" }) : unsure([first, last])
  }
  const { own } = after.locate(first), was = before.locate(block).own, origin = moves.back(own)
  /** Whatever was typed around it belongs to it; text that stood in another block before doesn't. */
  const grown = !origin || origin.from < was.from || origin.to > was.to || core.from > was.from || core.to < was.to
  const same = !grown && first.kind === block.kind && wholeOf(after, first) === wholeOf(before, block)
  return shown({ state: same ? "same" : "changed", at: grown ? { ...spotOf([first]), core: { from, to } } : spotOf([first]), by: "edits" })
}
/** The edits were seen and the block was deleted. Only what came in with the same edits can be it: all other blocks are known to be others. */
function followCut(before: MarkdownTree, after: MarkdownTree, moves: Moves, block: Block): Found {
  const id = idOf(before, block)
  if (id && before.named(id).length === 1) {
    const named = after.named(id)
    if (named.length === 1) return shown({ state: wholeOf(after, named[0]!) === wholeOf(before, block) ? "same" : "changed", at: spotOf([named[0]!]), by: "id" })
    if (named.length > 1) return unsure(named)
  }
  const exact = wholeOf(before, block), { own } = before.locate(block)
  const cut = (byWhole(before).get(exact) ?? []).filter(unit => !moves.span(unit))
  const came = unitsOf(after).all.filter(unit => unit.block.kind === block.kind && !moves.back(unit))
  const put = came.filter(unit => wholeOf(after, unit.block) === exact), [only, more] = put
  const like = (unit: Unit) => likeness(wordsOf(before, block), wordsOf(after, unit.block))
  if (only) {
    /** A short text was moved for certain if that was the only edit; another one if nothing like it came in too. */
    const moved = !more && cut.length === 1 && (isTelling(before, block) ? !came.some(unit => unit !== only && like(unit) >= 0.4) : moves.steps.length === 1)
    return moved ? shown({ state: "same", at: spotOf([only.block]), by: "text" }) : unsure(put.map(unit => unit.block))
  }
  const place = moves.instead(own), [here, other] = place ? came.filter(unit => unit.from >= place.from && unit.to <= place.to) : []
  if (here && !other && like(here) >= 0.5) return shown({ state: "changed", at: spotOf([here.block]), by: "edits" })
  return gone(here?.block ?? unitAt(after, Math.min(moves.at(own.from, -1), after.text.length)))
}
/** The two ancestors that are siblings, or the blocks themselves. */
export function siblings(tree: MarkdownTree, a: Block, b: Block): [Block, Block] {
  const chain = (from: Block) => { const blocks: Block[] = []; for (let at: Block | null = from; at; at = tree.locate(at).parent) blocks.unshift(at); return blocks }
  const one = chain(a), two = chain(b)
  let depth = 0
  while (one[depth] === two[depth] && depth < Math.min(one.length, two.length) - 1) depth++
  return [one[depth]!, two[depth]!]
}

/** Direct parent unit (item or callout) of a unit, if any. */
function parentUnit(units: Units, unit: Unit): Unit | null {
  for (let at = units.tree.locate(unit.block).parent; at; at = units.tree.locate(at).parent) {
    const owner = units.of.get(at)
    if (owner) return owner
  }
  return null
}

/** Enclosing heading and closing boundary (next heading of <= level, or null for EOF) for each unit index. */
function sectionsOf(units: Units): { readonly head: (Unit | null)[]; readonly end: (Unit | null)[] } {
  const n = units.all.length, head: (Unit | null)[] = new Array(n).fill(null), end: (Unit | null)[] = new Array(n).fill(null)
  const stack: Unit[] = []
  for (let i = 0; i < n; i++) {
    const u = units.all[i]!
    if (u.block.kind === "heading") {
      while (stack.length && (stack.at(-1)!.block as { level: number }).level >= u.block.level) {
        const closed = stack.pop()!
        for (let j = closed.index + 1; j < i; j++) if (head[j] === closed) end[j] = u
      }
      head[i] = stack.at(-1) ?? null
      stack.push(u)
    } else {
      head[i] = stack.at(-1) ?? null
    }
  }
  // Fill end for nested headings too
  for (let i = 0; i < n; i++) {
    const h = head[i]
    if (!h || end[i] !== null) continue
    const lvl = (h.block as { level: number }).level
    for (let j = h.index + 1; j < n; j++) {
      const other = units.all[j]!
      if (other.block.kind === "heading" && other.block.level <= lvl) { end[i] = other; break }
    }
  }
  return { head, end }
}

interface Pairing { readonly pairs: ReadonlyMap<Unit, { readonly unit: Unit; readonly by: How }>; readonly doubts: ReadonlyMap<Unit, readonly Unit[]>; readonly near: ReadonlyMap<Unit, Unit> }
const pairings = new WeakMap<MarkdownTree, WeakMap<MarkdownTree, Pairing>>()

/** Two texts and nobody who saw the edits between them. A pair is made only when nothing else could be meant. */
export function pair(before: MarkdownTree, after: MarkdownTree): Pairing {
  const cached = pairings.get(before)?.get(after)
  if (cached) return cached
  const a = unitsOf(before), b = unitsOf(after)
  const pairs = new Map<Unit, { unit: Unit; by: How }>(), doubts = new Map<Unit, readonly Unit[]>(), near = new Map<Unit, Unit>()
  const twinsOf = (was: Unit) => (b.by.get(was.key) ?? []).filter(now => now.block.kind === was.block.kind)
  const score = (was: Unit, now: Unit) => likeness(wordsOf(before, was.block), wordsOf(after, now.block))
  let inAfter: ReturnType<typeof likenessIn> | undefined, inBefore: ReturnType<typeof likenessIn> | undefined
  const among = (was: Unit) => (inAfter ??= likenessIn(b))(wordsOf(before, was.block)), amongOld = (now: Unit) => (inBefore ??= likenessIn(a))(wordsOf(after, now.block))
  const uniqueInBoth = (was: Unit): Unit | null => {
    if (a.by.get(was.key)!.length !== 1) return null
    const [now, more] = twinsOf(was)
    return now && !more && b.by.get(now.key)!.length === 1 ? now : null
  }

  // Step 1: Anchor backbone — landmarks, unique multi-block equal runs (>= 8 combined words), and unique multi-word headings.
  const marks: [Unit, Unit][] = [], backbonePairs: [Unit, Unit][] = [], known = new Set<Unit>()
  const addMark = (was: Unit, now: Unit, global: boolean) => { if (known.has(was)) return; known.add(was); backbonePairs.push([was, now]); if (global) marks.push([was, now]) }
  for (const was of a.all) {
    const now = uniqueInBoth(was)
    if (!now) continue
    if (isLandmark(a, was) && isLandmark(b, now)) addMark(was, now, true)
    else if (was.block.kind === "heading" && wordsOf(before, was.block).size >= 2) addMark(was, now, false)
  }
  // Unique consecutive runs of >= 2 unique units with >= 8 combined distinct words (tables, lists, changelogs).
  for (let i = 0; i < a.all.length; ) {
    const start = uniqueInBoth(a.all[i]!)
    if (!start) { i++; continue }
    let len = 1
    while (i + len < a.all.length && uniqueInBoth(a.all[i + len]!) === b.all[start.index + len]) len++
    if (len >= 2) {
      const seen = new Set<string>()
      for (let k = 0; k < len && seen.size < 8; k++) for (const w of wordsOf(before, a.all[i + k]!.block)) seen.add(w)
      if (seen.size >= 8) for (let k = 0; k < len; k++) addMark(a.all[i + k]!, b.all[start.index + k]!, false)
    }
    i += len
  }

  backbonePairs.sort((x, y) => x[0].index - y[0].index)
  const buildGaps = (anchors: readonly [Unit, Unit][]) => {
    const sorted = [...anchors].sort((x, y) => x[0].index - y[0].index)
    const order = rising(sorted.map(([, now]) => now.index)), from: number[] = [-1], to: number[] = [-1]
    sorted.forEach(([was, now], i) => { if (order.has(i)) { from.push(was.index); to.push(now.index) } })
    from.push(a.all.length); to.push(b.all.length)
    return { from, to, order, sorted }
  }
  const { from, to, order, sorted: sortedBackbone } = buildGaps(backbonePairs)
  const alone: [Unit, Unit, How][] = []
  const markSet = new Set(marks.map(([was]) => was))
  sortedBackbone.forEach(([was, now], i) => { if (!markSet.has(was) && order.has(i)) alone.push([was, now, "text"]) })

  // Step 2: Exact neighbour matches inside gaps.
  let gap = 0
  for (const was of a.all) {
    while (from[gap + 1]! <= was.index) gap++
    if (known.has(was)) continue
    const low = from[gap]!, high = from[gap + 1]!, start = to[gap]!, end = to[gap + 1]!, at = was.index - low, back = high - was.index
    const equal = (steps: number, side: 1 | -1) => { for (let i = 1; i < steps; i++) { const x = side > 0 ? a.all[low + i] : a.all[high - i], y = side > 0 ? b.all[start + i] : b.all[end - i]; if (x!.key !== y?.key) return false } return true }
    const ahead = start + at < end && equal(at, 1) ? b.all[start + at]! : null, behind = end - back > start && equal(back, -1) ? b.all[end - back]! : null
    const twins = twinsOf(was), seat = ahead && ahead === behind ? ahead : null
    if (seat) near.set(was, seat); else if (ahead ?? behind) near.set(was, (ahead ?? behind)!)
    const here = [ahead, behind].find(now => now?.key === was.key && now.block.kind === was.block.kind)
    if (here && here === seat) { pairs.set(was, { unit: here, by: "neighbours" }); continue }
    /** One unchanged side is enough for a text without a twin; a twin needs both. */
    if (here && twins.length === 1 && a.by.get(was.key)!.length === 1) { alone.push([was, here, "neighbours"]); continue }
  }

  // Copy-guard on landmarks and single-sided exact matches.
  const secA = sectionsOf(a), secB = sectionsOf(b)
  const sectionUnits = (units: Units, sec: { head: (Unit | null)[]; end: (Unit | null)[] }, h: Unit) => {
    const lvl = (h.block as { level: number }).level
    let stop = units.all.length
    for (let j = h.index + 1; j < units.all.length; j++) if (units.all[j]!.block.kind === "heading" && (units.all[j]!.block as { level: number }).level <= lvl) { stop = j; break }
    return units.all.slice(h.index + 1, stop)
  }
  const headingKeptBody = (was: Unit, now: Unit, other: Unit) => {
    if (was.block.kind !== "heading" || other.block.kind !== "heading") return false
    const aKeys = new Set(sectionUnits(a, secA, was).filter(u => a.by.get(u.key)!.length === 1).map(u => u.key))
    if (!aKeys.size) return false
    const nowHits = sectionUnits(b, secB, now).filter(u => aKeys.has(u.key)).length
    const otherHits = sectionUnits(b, secB, other).filter(u => aKeys.has(u.key)).length
    return nowHits >= 1 && otherHits === 0
  }
  const count = ({ by }: Units, unit: Unit | undefined) => (unit ? by.get(unit.key)!.length : 0)
  const stays = (was: Unit | undefined, now: Unit | undefined) => was?.key === now?.key && count(a, was) === count(b, now)
  const fresh = (now: Unit) => !a.by.has(now.key)
  for (const [was, now, by] of [...marks.map(([was, now]) => [was, now, "text"] as const), ...alone]) {
    if (pairs.has(was)) continue
    const beside = stays(a.all[was.index - 1], b.all[now.index - 1]) && stays(a.all[was.index + 1], b.all[now.index + 1])
    const { like } = beside ? { like: () => 0 } : among(was), copy = beside ? undefined : b.all.find(other => fresh(other) && like(other) >= 0.6 && !headingKeptBody(was, now, other))
    if (copy) { pairs.delete(was); doubts.set(was, [now, copy]) } else pairs.set(was, { unit: now, by })
  }

  // Step 3: Paired parent items and strictly bounded sections disambiguate sub-tasks and repeated sub-headings.
  const takenB = new Set([...pairs.values()].map(({ unit }) => unit))
  const exactGaps = buildGaps([...pairs.entries()].map(([was, { unit }]) => [was, unit] as [Unit, Unit]))
  let sGap = 0
  for (const was of a.all) {
    while (exactGaps.from[sGap + 1]! <= was.index) sGap++
    if (pairs.has(was) || doubts.has(was)) continue
    const pA = parentUnit(a, was), pB = pA ? pairs.get(pA)?.unit : undefined
    if (pA && pB) {
      const aAll = a.all.filter(u => parentUnit(a, u) === pA), bAll = b.all.filter(u => parentUnit(b, u) === pB)
      const aKids = aAll.filter(u => u.key === was.key && u.block.kind === was.block.kind)
      const bKids = bAll.filter(u => !takenB.has(u) && u.key === was.key && u.block.kind === was.block.kind)
      if (aKids.length === 1 && bKids.length === 1) { pairs.set(was, { unit: bKids[0]!, by: "neighbours" }); takenB.add(bKids[0]!); continue }
      if (!bKids.length && aKids.length === 1) {
        const cand = bAll.filter(u => !takenB.has(u) && u.block.kind === was.block.kind).map(u => ({ u, s: score(was, u) })).sort((x, y) => y.s - x.s)
        const [top, next] = cand
        if (top && top.s >= 0.65 && top.s - (next?.s ?? 0) >= 0.3) { pairs.set(was, { unit: top.u, by: "neighbours" }); takenB.add(top.u); continue }
      }
    }
    if (was.block.kind !== "heading") continue
    const hA = secA.head[was.index], eA = secA.end[was.index], hB = hA ? pairs.get(hA)?.unit : undefined
    const eB = eA ? pairs.get(eA)?.unit : null
    if (hA && hB && (hA.block as { level: number }).level === (hB.block as { level: number }).level && (eA === null ? secB.end[hB.index + 1] === null || hB.index + 1 >= b.all.length : eB !== undefined)) {
      const aEnd = eA ? eA.index : a.all.length, bEnd = eB ? eB.index : b.all.length
      const lvl = (hB.block as { level: number }).level
      let closedEarly = false
      for (let j = hB.index + 1; j < bEnd; j++) if (b.all[j]!.block.kind === "heading" && (b.all[j]!.block as { level: number }).level <= lvl) { closedEarly = true; break }
      if (!closedEarly) {
        const gStart = exactGaps.to[sGap]!, gEnd = exactGaps.to[sGap + 1]!
        const inA = a.all.slice(hA.index + 1, aEnd).filter(u => u.key === was.key && u.block.kind === was.block.kind)
        const inB = b.all.slice(hB.index + 1, bEnd).filter(u => !takenB.has(u) && u.key === was.key && u.block.kind === was.block.kind)
        if (inA.length === 1 && inB.length === 1 && inB[0]!.index > gStart && inB[0]!.index < gEnd) { pairs.set(was, { unit: inB[0]!, by: "neighbours" }); takenB.add(inB[0]!); continue }
      }
    }
  }

  // Step 4: Refined backbone with all exact pairs, then match remaining edited blocks against unclaimed targets.
  const refined = buildGaps([...pairs.entries()].map(([was, { unit }]) => [was, unit] as [Unit, Unit]))
  const unclaimed = (now: Unit) => !takenB.has(now)
  let rGap = 0
  for (const was of a.all) {
    while (refined.from[rGap + 1]! <= was.index) rGap++
    if (pairs.has(was) || doubts.has(was)) continue
    const low = refined.from[rGap]!, high = refined.from[rGap + 1]!, start = refined.to[rGap]!, end = refined.to[rGap + 1]!
    const at = was.index - low, back = high - was.index
    const equal = (steps: number, side: 1 | -1) => { for (let i = 1; i < steps; i++) { const x = side > 0 ? a.all[low + i] : a.all[high - i], y = side > 0 ? b.all[start + i] : b.all[end - i]; if (!y || (x!.key !== y.key && pairs.get(x!)?.unit !== y)) return false } return true }
    const ahead = start + at < end && equal(at, 1) ? b.all[start + at]! : null, behind = end - back > start && equal(back, -1) ? b.all[end - back]! : null
    const seat = ahead && ahead === behind ? ahead : null
    if (seat) near.set(was, seat); else if (ahead ?? behind) near.set(was, (ahead ?? behind)!)

    const { like, holds } = among(was), freeTwins = twinsOf(was).filter(unclaimed)
    if (freeTwins.length) {
      if (freeTwins.length === 1 && a.by.get(was.key)!.length === 1 && isTelling(before, was.block) && !b.all.some(other => unclaimed(other) && other !== freeTwins[0] && like(other) >= 0.6)) {
        pairs.set(was, { unit: freeTwins[0]!, by: "text" }); takenB.add(freeTwins[0]!); continue
      }
      doubts.set(was, freeTwins); continue
    }
    if (seat && unclaimed(seat) && seat.block.kind === was.block.kind && score(was, seat) >= 0.4) {
      pairs.set(was, { unit: seat, by: "neighbours" }); takenB.add(seat); continue
    }
    const alike = b.all.filter(now => unclaimed(now) && like(now) >= 0.3).map(now => ({ now, score: like(now) })).sort((x, y) => y.score - x.score), [best] = alike
    if (!best) continue
    const old = amongOld(best.now), rival = Math.max(b.all.reduce((most, now) => (now !== best.now && unclaimed(now) ? Math.max(most, like(now)) : most), 0), a.all.reduce((most, other) => (other !== was ? Math.max(most, old.like(other)) : most), 0))
    if (best.now.block.kind === was.block.kind && best.score - rival >= 0.3) {
      if ((best.now === ahead || best.now === behind) && (isTelling(before, was.block) || wordsOf(before, was.block).size >= 5) && best.score >= 0.65) { pairs.set(was, { unit: best.now, by: "neighbours" }); takenB.add(best.now); continue }
      if (isTelling(before, was.block) && best.score >= 0.72) { pairs.set(was, { unit: best.now, by: "text" }); takenB.add(best.now); continue }
      if (isTelling(before, was.block) && best.score >= 0.55 && containment(wordsOf(before, was.block), wordsOf(after, best.now.block)) >= 0.8) {
        const rivalCont = b.all.reduce((most, now) => (now !== best.now && unclaimed(now) ? Math.max(most, holds(now)) : most), 0)
        if (rivalCont < 0.6) { pairs.set(was, { unit: best.now, by: "text" }); takenB.add(best.now); continue }
      }
    }
    doubts.set(was, alike.slice(0, 5).map(({ now }) => now))
  }

  const result = { pairs, doubts, near }
  if (!pairings.has(before)) pairings.set(before, new WeakMap())
  pairings.get(before)!.set(after, result)
  return result
}
/** Positions of a longest rising run: the landmarks that kept their order. */
export function rising(values: readonly number[]): Set<number> {
  const tails: number[] = [], previous = new Int32Array(values.length)
  values.forEach((value, i) => {
    let low = 0, high = tails.length
    while (low < high) { const mid = (low + high) >>> 1; if (values[tails[mid]!]! < value) low = mid + 1; else high = mid }
    previous[i] = low ? tails[low - 1]! : -1
    tails[low] = i
  })
  const run = new Set<number>()
  for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]!) run.add(i)
  return run
}

const clip = (a: Span, b: Span): Span => ({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) })

function followText(before: MarkdownTree, after: MarkdownTree, block: Block): Found {
  const id = idOf(before, block)
  if (id && before.named(id).length === 1) {
    const named = after.named(id)
    if (named.length === 1) return shown({ state: wholeOf(after, named[0]!) === wholeOf(before, block) ? "same" : "changed", at: spotOf([named[0]!]), by: "id" })
    if (named.length > 1) return unsure(named)
  }
  if (block.kind === "footnote") {
    const pre = unitsOf(before).all.filter(u => u.block.kind === "footnote" && u.block.label === block.label)
    const post = unitsOf(after).all.filter(u => u.block.kind === "footnote" && u.block.label === block.label)
    if (pre.length === 1 && post.length === 1) return shown({ state: wholeOf(after, post[0]!.block) === wholeOf(before, block) ? "same" : "changed", at: spotOf([post[0]!.block]), by: "id" })
  }
  const was = unitsOf(before).of.get(block)!, { pairs, doubts, near } = pair(before, after), now = pairs.get(was), among = doubts.get(was)
  if (now) return shown({ state: wholeOf(after, now.unit.block) === wholeOf(before, block) ? "same" : "changed", at: spotOf([now.unit.block]), by: now.by })
  return among ? unsure(among.map(unit => unit.block)) : gone(near.get(was)?.block ?? null)
}

/** Where a spot of one version stands in the next. `moves` when the edits were seen, null when a file was replaced. */
export function follow(before: MarkdownTree, after: MarkdownTree, spot: Spot, moves: Moves | null): Found {
  if (before === after) return shown({ state: "same", at: spot, by: "edits" })
  if (spot.blocks.length === 1 && spot.blocks[0].kind === "cell") {
    const cell = spot.blocks[0], row = before.locate(cell).parent
    if (!row) return gone(null)
    const col = columnOf(before, cell)
    if (!col) {
      const raw = columnName(before, cell), dup = raw ? cellByColumn(before, row, raw) : null
      return dup?.state === "duplicate" && dup.cells.length ? unsure(dup.cells) : gone(null)
    }
    const followedRow = follow(before, after, spotOf([row]), moves)
    if (!("at" in followedRow)) return followedRow
    const afterRow = followedRow.at.blocks[0], looked = cellByColumn(after, afterRow, col)
    if (looked.state === "missing") return gone(afterRow)
    if (looked.state === "duplicate") return looked.cells.length ? unsure(looked.cells) : gone(afterRow)
    const afterCell = looked.cell
    if (moves) {
      const own = before.locate(cell).own, mapped = own.to > own.from ? moves.span(own) : null
      if (mapped) {
        const span = after.locate(afterCell)
        if (mapped.from < span.from || mapped.to > span.to) {
          const landed = afterRow.children.find(c => { const s = after.locate(c); return mapped.from >= s.from && mapped.to <= s.to })
          return landed && landed !== afterCell ? unsure([afterCell, landed]) : gone(afterRow)
        }
      }
    }
    const next = spotOf([afterCell])
    if (spot.words) return followWords(before, after, spot, next, moves, followedRow.by)
    return shown({ state: wholeOf(after, afterCell) === wholeOf(before, cell) ? "same" : "changed", at: next, by: followedRow.by })
  }
  if (!moves && !spot.core && spot.blocks.length === 1 && !spot.section && !isUnit(before, spot.blocks[0])) {
    const id = idOf(before, spot.blocks[0])
    if (id && before.named(id).length === 1) {
      const named = after.named(id)
      if (named.length === 1) {
        const next = spotOf([named[0]!])
        if (spot.words) return followWords(before, after, spot, next, moves, "id")
        return shown({ state: wholeOf(after, named[0]!) === wholeOf(before, spot.blocks[0]) ? "same" : "changed", at: next, by: "id" })
      }
      if (named.length > 1) return unsure(named)
    }
  }
  const tracked = spot.words && spot.blocks.length > 2 ? [spot.blocks[0], spot.blocks.at(-1)!] : spot.blocks
  const parts = tracked.flatMap(block => (isUnit(before, block) ? [block] : [...before.blocks(before.locate(block).from, before.locate(block).to)].filter(inner => isUnit(before, inner))))
    .map(block => {
      if (!moves) { const res = followText(before, after, block); return spot.core ? ("at" in res ? unsure(res.at.blocks) : res) : res }
      const { own } = before.locate(block)
      return followEdits(before, after, moves, block, spot.core ? clip(own, spot.core) : own) ?? (spot.core ? gone(null) : followCut(before, after, moves, block))
    })
  const lost = parts.find(part => part.state === "unsure") ?? parts.find(part => part.state === "gone")
  if (lost) return lost
  const blocks = [...new Set(parts.flatMap(part => ("at" in part ? part.at.blocks : [])))]
  const run = between(after, ...siblings(after, blocks[0]!, blocks.at(-1)!))
  if (!run) return unsure(blocks)
  const wrap = spot.blocks.length === 1 && !spot.section && spot.blocks[0].kind === "quote" && spot.blocks[0].children.length > 0 ? quoteDepth(before, edgesOf(before, spot)[0], spot.blocks[0]) : 0
  const wrapped = wrap ? climbQuotes(after, run[0]!, wrap) : null
  if (wrap && !wrapped) return gone(run[0]!)
  const cores = parts.flatMap(part => ("at" in part && part.at.core ? [part.at.core] : []))
  const next: Spot = wrapped ? spotOf([wrapped]) : { ...spotOf(run, spot.section && run.length === 1 && run[0]!.kind === "heading"), ...(cores.length && { core: { from: cores[0]!.from, to: cores.at(-1)!.to } }) }
  const by = parts.map(part => ("by" in part ? part.by : "edits")).find(by => by !== "edits") ?? "edits"
  if (spot.words) return followWords(before, after, spot, next, moves, by)
  const same = parts.every(part => part.state === "same") && hashOf(before, spot) === hashOf(after, next)
  return shown({ state: same ? "same" : "changed", at: next, by })
}

function followWords(before: MarkdownTree, after: MarkdownTree, spot: Spot, next: Spot, moves: Moves | null, by: How): Found {
  const words = spot.words!, text = before.text.slice(words.from, words.to)
  if (moves && by === "edits") {
    const now = moves.span(words)
    if (now) return shown({ state: after.text.slice(now.from, now.to) === text ? "same" : "changed", at: { ...next, words: now }, by })
  }
  const within = spanOf(after, next), [here, more] = findWords(after, within, { length: text.length, hash: hash(text, 5) })
  if (here) return more ? unsureSpots([{ ...next, words: here }, { ...next, words: more }]) : shown({ state: "same", at: { ...next, words: here }, by })
  /** Exact words changed inside a surviving block: locate the edited phrase by unique surrounding context within the block. */
  const bSpan = spanOf(before, { ...spot, words: null })
  const pre = before.text.slice(Math.max(bSpan.from, words.from - 16), words.from), suf = before.text.slice(words.to, Math.min(bSpan.to, words.to + 16))
  /** Of several blocks the beginning is looked for in the first one and the end in the last one. */
  const uniqueAt = (needle: string, start: boolean) => {
    const block = next.blocks.length > 1 ? after.locate(start ? next.blocks[0] : next.blocks.at(-1)!) : within, text = after.text.slice(block.from, block.to)
    if (!needle) return start ? block.from : block.to
    const first = text.indexOf(needle)
    return first >= 0 && text.indexOf(needle, first + 1) < 0 ? block.from + first + (start ? needle.length : 0) : -1
  }
  const from = uniqueAt(pre, true), to = uniqueAt(suf, false)
  if (from >= 0 && to > from && likeness(new Set(tokens(text)), new Set(tokens(after.text.slice(from, to)))) >= 0.5)
    return shown({ state: "changed", at: { ...next, words: { from, to } }, by })
  return unsureSpots([next])
}
export { keyOf }
