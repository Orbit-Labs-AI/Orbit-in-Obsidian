import { perObject } from "../memo.ts"
import type { Block, MarkdownTree } from "./tree.ts"

const DIGITS = "0123456789abcdefghjkmnpqrstvwxyz"
const mix = (seed: number, text: string) => {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return 4294967296 * (2097151 & b) + (a >>> 0)
}

/** 5 bits a character, at most 10 characters. */
export function hash(text: string, length = 8, seed = 0): string {
  let rest = mix(seed, text), out = ""
  for (let i = 0; i < length; i++) { out += DIGITS[rest % 32]; rest = Math.floor(rest / 32) }
  return out
}

/** A block that has words of its own. Lists, tables and quotes are only the units inside them; the text of an item and the cells of a row belong to the item and the row. */
export interface Unit {
  readonly block: Block
  readonly index: number
  /** Own words, without what is nested in the block. */
  readonly from: number
  readonly to: number
  readonly key: string
}

const AROUND = new Set(["list", "table", "quote"]), WITH_TEXT = new Set(["item", "footnote"])
const standsAlone = (block: Block, parent: Block | null, index: number) =>
  !(AROUND.has(block.kind) && (block.kind !== "quote" || block.children.length > 0)) && parent?.kind !== "row" && !(parent && WITH_TEXT.has(parent.kind) && index === 0 && block.kind === "paragraph")
export function isUnit(tree: MarkdownTree, block: Block): boolean {
  const { parent, index } = tree.locate(block)
  return standsAlone(block, parent, index)
}

/** Text of a nested block as if it stood alone, and back. */
export const undress = (text: string, prefix: string) => {
  if (!prefix || !text.includes("\n")) return text
  const end = prefix.trimEnd()
  return text.split("\n").map((line, i) => (!i ? line : line.startsWith(prefix) ? line.slice(prefix.length) : line.trimEnd() === end ? "" : line)).join("\n")
}
export const dress = (text: string, prefix: string) => (prefix ? text.split("\n").map((line, i) => (i ? (line ? prefix + line : prefix.trimEnd()) : line)).join("\n") : text)
/** The number of an item belongs to its list, not to its words: an item above moves it on. */
const settled = (block: Block, text: string) => (block.kind === "item" && block.number !== null ? text.replace(/^\d+/, "1") : text)
/** A tick changes an item, but it doesn't make another one of it. */
const unticked = (block: Block, text: string) => (block.kind === "item" && block.checkbox !== null ? text.replace(/\[.\]/, "[ ]") : text)

// Unchanged blocks retain their identity across versions. Only their text, never their position, is reusable.
function perBlock<T>(derive: (tree: MarkdownTree, block: Block) => T) {
  const known = perObject((block: Block, tree: MarkdownTree) => derive(tree, block))
  return (tree: MarkdownTree, block: Block) => known(block, tree)
}

export function ownText(tree: MarkdownTree, block: Block): string {
  const { own } = tree.locate(block)
  return settled(block, undress(tree.text.slice(own.from, own.to), tree.prefix(block)))
}
export const wholeOf = perBlock((tree, block) => hash(settled(block, tree.source(block))))
export const keyOf = perBlock((tree, block) => hash(unticked(block, ownText(tree, block))))

export interface Units { readonly tree: MarkdownTree; readonly all: readonly Unit[]; readonly of: ReadonlyMap<Block, Unit>; readonly by: ReadonlyMap<string, readonly Unit[]>; near?: Map<string, Unit[]> }

/** Its position is looked up when somebody asks: most units of a long note are only counted. */
class Placed implements Unit {
  readonly #tree: MarkdownTree
  readonly block: Block
  readonly index: number
  readonly key: string
  constructor(tree: MarkdownTree, block: Block, index: number, key: string) { this.#tree = tree; this.block = block; this.index = index; this.key = key }
  get from() { return this.#tree.locate(this.block).own.from }
  get to() { return this.#tree.locate(this.block).own.to }
}

const unitsUnder = perObject((root: Block): readonly Block[] => {
  const units: Block[] = []
  const walk = (block: Block, parent: Block | null, index: number) => {
    if (standsAlone(block, parent, index)) units.push(block)
    block.children.forEach((child, i) => walk(child, block, i))
  }
  walk(root, null, 0)
  return units
})

function indexBy<T>(groups: Map<string, T[]>, key: string, item: T) {
  const group = groups.get(key)
  if (group) group.push(item)
  else groups.set(key, [item])
}

export const unitsOf = perObject((tree: MarkdownTree): Units => {
  const all: Unit[] = [], of = new Map<Block, Unit>(), by = new Map<string, Unit[]>()
  for (const root of tree.roots) for (const block of unitsUnder(root)) {
    const unit = new Placed(tree, block, all.length, keyOf(tree, block))
    all.push(unit)
    of.set(block, unit)
    indexBy(by, unit.key, unit)
  }
  return { tree, all, of, by }
})

export const byWhole = perObject((tree: MarkdownTree): ReadonlyMap<string, readonly Unit[]> => {
  const by = new Map<string, Unit[]>()
  for (const unit of unitsOf(tree).all) indexBy(by, wholeOf(tree, unit.block), unit)
  return by
})

const CJK = "\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}"
const WORD = new RegExp(`[${CJK}]+|[[\\p{L}\\p{N}_]--[${CJK}]]+`, "gv"), IS_CJK = new RegExp(`^[${CJK}]`, "u")
/** Words, and pairs of neighbours in Chinese, Japanese and Korean. */
export function* tokens(text: string): Iterable<string> {
  for (const [found] of text.matchAll(WORD)) {
    if (!IS_CJK.test(found)) { yield found.toLowerCase(); continue }
    const signs = [...found]
    if (signs.length === 1) yield found
    for (let i = 0; i + 1 < signs.length; i++) yield signs[i]! + signs[i + 1]!
  }
}

export const TELLING = 8
/** With fewer different words a text says nothing by itself: "Owner: Bo" can stand anywhere. */
export const isTelling = perBlock((tree, block) => {
  const seen = new Set<string>()
  for (const word of tokens(ownText(tree, block))) if (seen.add(word).size >= TELLING) return true
  return false
})
/** A landmark: its text says enough and stands only once in the note. */
export const isLandmark = ({ tree, by }: Units, unit: Unit) => by.get(unit.key)!.length === 1 && isTelling(tree, unit.block)

export const wordsOf = perBlock((tree, block): ReadonlySet<string> => new Set(tokens(ownText(tree, block))))

/** The share of words that two texts have in common, 0 to 1. */
export function likeness(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  return a.size && b.size ? (2 * common(a, b)) / (a.size + b.size) : 0
}
/** Share of a's words present in b, 0 to 1. */
export function containment(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  return a.size && b.size ? common(a, b) / a.size : 0
}
/**
 * How like each block of a note is to a text, by the index of the block. It goes once through the blocks that have a word of it,
 * so that comparing all blocks of two notes doesn't take the square of their number.
 */
export function likenessIn(units: Units): (words: ReadonlySet<string>) => { readonly like: (unit: Unit) => number; readonly holds: (unit: Unit) => number } {
  const { tree, all } = units, places = new Map<string, number[]>()
  for (const { block, index } of all) for (const word of wordsOf(tree, block)) indexBy(places, word, index)
  return words => {
    const shared = new Uint32Array(all.length)
    for (const word of words) for (const index of places.get(word) ?? []) shared[index]!++
    const sizeOf = ({ block }: Unit) => wordsOf(tree, block).size
    return { like: unit => (shared[unit.index] ? (2 * shared[unit.index]!) / (words.size + sizeOf(unit)) : 0), holds: unit => (shared[unit.index] ? shared[unit.index]! / words.size : 0) }
  }
}
function common(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const [few, many] = a.size < b.size ? [a, b] : [b, a]
  let shared = 0
  for (const word of few) if (many.has(word)) shared++
  return shared
}

export const SLOTS = 16
const turn = (base: number, slot: number) => { let v = Math.imul(base ^ Math.imul(slot + 1, 0x9e3779b1), 0x85ebca6b); v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35); return (v ^ (v >>> 16)) >>> 0 }
/**
 * One character for each of 16 smallest hashes: the share of equal ones estimates how many words two blocks share.
 * Short blocks carry no sketch; comparing across modes would collide by chance.
 */
export const sketchOf = perBlock((tree, block) => {
  if (!isTelling(tree, block)) return ""
  const least = new Float64Array(SLOTS).fill(Infinity)
  for (const word of wordsOf(tree, block)) {
    const base = mix(0, word) >>> 0
    for (let i = 0; i < SLOTS; i++) { const value = turn(base, i); if (value < least[i]!) least[i] = value }
  }
  return Array.from(least, value => DIGITS[value % 32]).join("")
})
export function agree(a: string, b: string): number {
  if (a.length < SLOTS || b.length < SLOTS) return 0
  let same = 0
  for (let i = 0; i < SLOTS; i++) if (a[i] === b[i]) same++
  return same
}

/** Per-tree cyclic 2-slot LSH index per kind group: finds the closest rival sketch in O(1) amortized instead of O(N). */
interface RivalIndex { readonly groups: Map<string, readonly Map<string, Unit[]>[]>; readonly rivals: Map<Block, number> }
const indexFor = perObject((_tree: MarkdownTree): RivalIndex => ({ groups: new Map(), rivals: new Map() }))
const groupOf = (block: Block) => (block.kind === "item" && block.checkbox !== null ? "box" : block.kind)

const BANDS = SLOTS / 2
function bandsFor(tree: MarkdownTree, group: string): readonly Map<string, Unit[]>[] {
  const index = indexFor(tree)
  let bands = index.groups.get(group)
  if (!bands) {
    bands = Array.from({ length: BANDS }, () => new Map<string, Unit[]>())
    for (const unit of unitsOf(tree).all) {
      if (groupOf(unit.block) !== group) continue
      const sk = sketchOf(tree, unit.block)
      if (sk.length < SLOTS) continue
      for (let b = 0; b < BANDS; b++) indexBy(bands[b]!, sk.slice(b * 2, b * 2 + 2), unit)
    }
    index.groups.set(group, bands)
  }
  return bands
}

export function rivalOf(tree: MarkdownTree, unit: Unit, sketch: string): number {
  if (sketch.length < SLOTS) return 0
  const { rivals } = indexFor(tree), cached = rivals.get(unit.block)
  if (cached !== undefined) return cached
  const bands = bandsFor(tree, groupOf(unit.block)), seen = new Set<Unit>([unit])
  let rival = 0
  for (let b = 0; b < BANDS; b++) {
    const bucket = bands[b]!.get(sketch.slice(b * 2, b * 2 + 2))
    if (!bucket) continue
    for (const other of bucket) {
      if (seen.has(other) || other.key === unit.key) continue
      seen.add(other)
      const hit = agree(sketch, sketchOf(tree, other.block))
      if (hit > rival) { rival = hit; if (rival >= SLOTS - 1) break }
    }
    if (rival >= SLOTS - 1) break
  }
  rivals.set(unit.block, rival)
  return rival
}
