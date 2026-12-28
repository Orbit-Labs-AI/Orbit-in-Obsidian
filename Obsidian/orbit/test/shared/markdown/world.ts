import type { Block, Change, MarkdownTree } from "../../../src/shared/markdown/tree.ts"
import { parse, reparse } from "../../../src/shared/markdown/parser.ts"
import { likeness, unitsOf, wordsOf } from "../../../src/shared/markdown/units.ts"
import type { Unit } from "../../../src/shared/markdown/units.ts"
import { spanOf } from "../../../src/shared/markdown/place.ts"
import type { FileKey, Spot, Step } from "../../../src/shared/markdown/place.ts"

export class TestStep implements Step {
  readonly #sections: readonly number[]
  private constructor(sections: readonly number[]) { this.#sections = sections }
  static of(spec: Change | readonly Change[], length: number): TestStep {
    const list = Array.isArray(spec) ? spec : [spec]
    const sorted = [...list].sort((a, b) => a.from - b.from || a.to - b.to)
    const sections: number[] = []
    const add = (len: number, ins: number) => {
      if (len === 0 && ins <= 0) return
      if (sections.length && ins < 0 && sections[sections.length - 1]! < 0) {
        sections[sections.length - 2] = sections[sections.length - 2]! + len
      } else {
        sections.push(len, ins)
      }
    }
    let pos = 0
    for (const { from, to, insert } of sorted) {
      if (from > pos) add(from - pos, -1)
      add(to - from, insert.length)
      pos = to
    }
    if (pos < length) add(length - pos, -1)
    return new TestStep(sections)
  }
  get invertedDesc(): Step {
    const out: number[] = []
    for (let i = 0; i < this.#sections.length; ) {
      const len = this.#sections[i++]!, ins = this.#sections[i++]!
      if (ins < 0) out.push(len, ins)
      else out.push(ins, len)
    }
    return new TestStep(out)
  }
  mapPos(pos: number, assoc = -1): number {
    let posA = 0, posB = 0
    for (let i = 0; i < this.#sections.length; ) {
      const len = this.#sections[i++]!, ins = this.#sections[i++]!, endA = posA + len
      if (ins < 0) {
        if (endA > pos) return posB + (pos - posA)
        posB += len
      } else {
        if (endA > pos || (endA === pos && assoc < 0 && !len))
          return pos === posA || assoc < 0 ? posB : posB + ins
        posB += ins
      }
      posA = endA
    }
    if (pos > posA) throw new RangeError(`Position ${pos} is out of range for changeset of length ${posA}`)
    return posB
  }
}

export function dice(seed: number) {
  let state = seed >>> 0
  const next = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const below = (n: number) => Math.floor(next() * n)
  return { next, below, chance: (p: number) => next() < p, pick: <V>(list: readonly V[]): V => list[below(list.length)]! }
}
export type Dice = ReturnType<typeof dice>

const EN = "river delta dam sediment coast retreat survey budget draft review boat harbour storm winter spring model pump level gauge flood plan team budget minutes archive export figure chapter license".split(" ")
const ZH = ["三角洲", "泥沙", "大坝", "海岸", "预算", "模型", "导出", "复核", "第三章", "水位", "闸门", "会议", "冬季", "验收", "讨论", "图表", "仓库", "同步"]
const NAMES = ["Anna", "Bo", "Chen", "Dana"]

export function sentence(d: Dice): string {
  if (d.chance(0.35)) return Array.from({ length: 2 + d.below(5) }, () => d.pick(ZH)).join(d.pick(["", "，", "的"])) + "。"
  const words = Array.from({ length: 3 + d.below(9) }, () => d.pick(EN))
  return words.join(" ").replace(/^./, sign => sign.toUpperCase()) + d.pick([".", "?", "!"])
}
/** Entries that look alike: the hard case of every real note with a template. */
const entry = (d: Dice) => d.pick([`Status: ${d.pick(["open", "done"])}`, `Owner: ${d.pick(NAMES)}`, `Review chapter ${d.below(9)} by ${d.pick(NAMES)}`, "TODO", `会议记录 ${d.below(4)} 待复核`])
let nextId = 0
export function newBlock(d: Dice): string {
  const roll = d.next()
  if (roll < 0.11) return `${"#".repeat(1 + d.below(3))} ${d.chance(0.4) ? d.pick(["Notes", "Plan", "结论"]) : sentence(d)}`
  if (roll < 0.28) return Array.from({ length: 1 + d.below(4) }, () => {
    const id = d.chance(0.12) ? ` ^id-${++nextId}` : ""
    const sub = d.chance(0.18) ? `\n  - ${entry(d)}` : d.chance(0.08) ? `\n  $$\n  ${d.pick(EN)} = ${d.below(9)}\n$$` : ""
    return `- ${d.chance(0.4) ? "[ ] " : ""}${d.chance(0.5) ? entry(d) : sentence(d)}${id}${sub}`
  }).join("\n")
  if (roll < 0.34) return `1. ${sentence(d)}\n2. ${entry(d)}`
  if (roll < 0.42) return `| Name | Metric | State |\n| --- | --- | --- |\n| ${d.pick(NAMES)} | ${d.below(99)} | ${d.pick(["open", "done"])} |\n| ${d.pick(NAMES)} | ${d.below(99)} | ${d.pick(["open", "done"])} |`
  if (roll < 0.47) return `\`\`\`js\nlet ${d.pick(EN)} = ${d.below(9)}\n\`\`\``
  if (roll < 0.53) return `$$\n${d.pick(EN)} + ${d.pick(EN)} = ${d.below(99)}\n$$`
  if (roll < 0.58) return `> ${sentence(d)}`
  if (roll < 0.72) return entry(d)
  const id = d.chance(0.15) ? ` ^id-${++nextId}` : ""
  return Array.from({ length: 1 + d.below(3) }, () => sentence(d)).join(d.chance(0.2) ? "\n" : " ") + id
}

/** A note of which every character knows which block it was born in. */
export class World {
  text: string
  owner: number[]
  tree: MarkdownTree
  born = 0
  /** A copy knows what it is a copy of, and which words that had at the time. */
  readonly copyOf = new Map<number, { readonly of: number; readonly key: string | undefined }>()
  readonly taken: { readonly unit: number; readonly as: number; readonly at: number }[] = []
  arrivals = 0
  readonly d: Dice
  constructor(d: Dice, blocks: number) {
    this.d = d
    const front = d.chance(0.35) ? `---\ntitle: ${d.pick(EN)}\nowner: ${d.pick(NAMES)}\n---\n\n` : ""
    this.text = front + Array.from({ length: blocks }, () => newBlock(d)).join("\n\n") + "\n"
    this.owner = new Array(this.text.length).fill(0)
    this.tree = parse(this.text)
    for (const unit of unitsOf(this.tree).all) this.owner.fill(++this.born, unit.from, unit.to)
  }
  units() { return unitsOf(this.tree).all }

  /** Applies changes; `owners` gives the owner of each inserted character, or one for all of them. */
  apply(changes: readonly (Change & { owner: number | readonly number[] })[]) {
    const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to), length = this.text.length
    const moves = TestStep.of(sorted.map(({ from, to, insert }) => ({ from, to, insert })), length)
    const owner: number[] = []
    let done = 0
    for (const { from, to, insert, owner: whose } of sorted) {
      for (let i = done; i < from; i++) owner.push(this.owner[i]!)
      for (let i = 0; i < insert.length; i++) owner.push(typeof whose === "number" ? whose : whose[i]!)
      done = to
    }
    for (let i = done; i < length; i++) owner.push(this.owner[i]!)
    this.tree = reparse(this.tree, sorted)
    this.text = this.tree.text
    this.owner = owner
    return moves
  }

  /** Whether a reader who had only the texts of the versions since then may take the one for the other. */
  couldBe(unit: number, origin: number, since: number): boolean {
    const as = new Set([unit])
    for (let at = this.arrivals; at > since; at--) for (const one of this.taken.filter(one => one.at === at && as.has(one.unit))) as.add(one.as)
    return as.has(origin)
  }

  /** The block a unit was born as: the owner of most of its characters. */
  origin(unit: { from: number; to: number }) {
    const seen = new Map<number, number>()
    for (let i = unit.from; i < unit.to; i++) if (this.owner[i]) seen.set(this.owner[i]!, (seen.get(this.owner[i]!) ?? 0) + 1)
    return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
  }
  /** Grown together from several blocks: nobody can say which of them is meant. */
  isMixed(unit: { from: number; to: number }) { return new Set(this.owner.slice(unit.from, unit.to).filter(Boolean)).size > 1 }
  owns(spot: Spot, origin: number) {
    const { from, to } = spanOf(this.tree, spot)
    for (let i = from; i < to; i++) if (this.owner[i] === origin) return true
    return false
  }
  alive(origin: number) { return this.owner.includes(origin) }
  descends(from: number, origin: number): boolean { for (let at: number | undefined = from; at; at = this.copyOf.get(at)?.of) if (at === origin) return true; return false }
  /** Copied from it at a time when it had these words. */
  hasWords(from: number, key: string): boolean { for (let copy = this.copyOf.get(from); copy; copy = this.copyOf.get(copy.of)) if (copy.key === key) return true; return false }

  /** What stands around a root, so that a block can be put before or behind it with blank lines. */
  #root(): Block { return this.d.pick(this.tree.roots) }
  #cut(block: Block): Change {
    const { from, to } = this.tree.locate(block)
    const end = /^\n*/.exec(this.text.slice(to))![0].length
    return { from, to: to + end, insert: "" }
  }

  /** New owners for new characters: one for each owner they were copied from. */
  #given(length: number, whose: (at: number) => number, copied = false): number[] {
    const names = new Map<number, number>([[0, 0]]), owners: number[] = []
    for (let i = 0; i < length; i++) {
      const was = whose(i)
      if (!names.has(was)) { names.set(was, ++this.born); if (copied) this.copyOf.set(this.born, { of: was, key: this.units().find(unit => this.origin(unit) === was)?.key }) }
      owners.push(names.get(was)!)
    }
    return [...owners, 0, 0]
  }

  /** One edit as people make it. Returns what CodeMirror knows of it. */
  edit(): TestStep {
    const { d } = this, units = this.units()
    if (!units.length || this.text.trim().length < 40) return this.apply([{ from: 0, to: 0, insert: newBlock(d) + "\n\n", owner: ++this.born }])
    const unit = d.pick(units), whose = this.origin(unit) || ++this.born, inside = () => unit.from + d.below(unit.to - unit.from + 1)
    const safe = (at: number) => ((this.text.charCodeAt(at) & 0xfc00) === 0xdc00 ? at + 1 : at)
    const roll = d.next()
    if (roll < 0.3) return this.apply([{ from: unit.to, to: unit.to, insert: d.chance(0.5) ? " " + sentence(d) : d.pick([" and", "，", " 7", "s"]), owner: whose }])
    if (roll < 0.42) { const at = safe(inside()); return this.apply([{ from: at, to: at, insert: d.pick([" very ", "新", "x", " 12 "]), owner: whose }]) }
    if (roll < 0.52) { const a = safe(inside()), b = Math.min(unit.to, safe(a + d.below(12))); return this.apply([{ from: a, to: Math.max(a, b), insert: d.pick(["", "", "changed", "改"]), owner: whose }]) }
    if (roll < 0.6) { const at = this.tree.locate(this.#root()).from, block = newBlock(d); return this.apply([{ from: at, to: at, insert: block + "\n\n", owner: this.#given(block.length, () => 1) }]) }
    if (roll < 0.64) {
      const at = this.tree.locate(this.#root()).from, { from, to } = this.tree.locate(this.#root())
      const raw = this.text.slice(from, to), kept: number[] = []
      let body = ""
      for (let i = 0; i < raw.length; ) {
        const mark = /^ \^id-\d+/.exec(raw.slice(i))
        if (mark) { i += mark[0].length; continue }
        body += raw[i]!; kept.push(this.owner[from + i]!); i++
      }
      return this.apply([{ from: at, to: at, insert: body + "\n\n", owner: this.#given(body.length, i => kept[i]!, true) }])
    }
    if (roll < 0.74) return this.apply([{ ...this.#cut(this.#root()), owner: 0 }])
    if (roll < 0.86) {
      const block = this.#root(), other = this.#root(), cut = this.#cut(block), at = this.tree.locate(other).from
      if (block === other || (at >= cut.from && at < cut.to)) return this.apply([])
      const body = this.text.slice(cut.from, cut.to).replace(/\n*$/, ""), owner = this.owner.slice(cut.from, cut.from + body.length)
      return this.apply([{ ...cut, owner: 0 }, { from: at, to: at, insert: body + "\n\n", owner: [...owner, 0, 0] }])
    }
    if (roll < 0.9 && unit.block.kind === "paragraph") { const at = safe(inside()); return this.apply([{ from: at, to: at, insert: "\n\n", owner: 0 }]) }
    if (roll < 0.94) { const gap = /\n\n+(?=\p{L})/gu, gaps = [...this.text.matchAll(gap)]; if (gaps.length) { const { index, 0: found } = d.pick(gaps); return this.apply([{ from: index, to: index + found.length, insert: "\n", owner: 0 }]) } }
    if (roll < 0.97) { const box = units.filter(({ block }) => block.kind === "item" && block.checkbox !== null); if (box.length) { const { from, block } = d.pick(box), at = this.text.indexOf("[", from) + 1; return this.apply([{ from: at, to: at + 1, insert: block.kind === "item" && block.checkbox === " " ? "x" : " ", owner: this.owner[at]! }]) } }
    return this.apply([{ from: unit.from, to: unit.from, insert: unit.block.kind === "paragraph" ? d.pick(["# ", "- ", "> "]) : "", owner: whose }])
  }
}

export type { Unit }
export interface Seat { readonly key: string; readonly before: string | undefined; readonly after: string | undefined; readonly words: ReadonlySet<string>; readonly twin: boolean }
export const seatOf = (tree: MarkdownTree, unit: Unit): Seat => { const { all, by } = unitsOf(tree); return { key: unit.key, before: all[unit.index - 1]?.key, after: all[unit.index + 1]?.key, words: wordsOf(tree, unit.block), twin: by.get(unit.key)!.length > 1 } }
export type Verdict = "right" | "sight" | "seat" | "wrong"
/**
 * The world knows where every character was born, so it knows better than any reader. Two cases it counts apart, because
 * nobody can tell them from the plain ones who has only the texts:
 * sight: somebody copied the block and deleted or changed the original, so that the words that were read stand in the copy only;
 * or the same words were written again between the same neighbours (or beside one neighbour when it had no twin); or a version that nobody saw arrive allows both readings;
 * seat: it was deleted and something genuinely similar (>= 0.4 likeness) was written between the same two neighbours (it "changed").
 */
export function verdict(world: World, unit: Unit, origin: number, was: Seat, since = world.arrivals): Verdict {
  for (let at = unit.from; at < unit.to; at++) if (world.owner[at] === origin) return "right"
  if (world.couldBe(world.origin(unit), origin, since)) return "sight"
  const now = seatOf(world.tree, unit), sides = Number(now.before === was.before) + Number(now.after === was.after)
  const left = world.units().find(other => world.origin(other) === origin), rewritten = !left || (left.key !== was.key && (now.key === was.key || world.hasWords(world.origin(unit), was.key))) || likeness(wordsOf(world.tree, left.block), wordsOf(world.tree, unit.block)) < 0.4
  if ((now.key === was.key && (sides === 2 || (sides === 1 && !was.twin))) || (rewritten && world.descends(world.origin(unit), origin))) return "sight"
  return sides === 2 && likeness(was.words, wordsOf(world.tree, unit.block)) >= 0.4 ? "seat" : "wrong"
}

export const FILE: FileKey = "file:k7m2q9xd4p"
