import { scan } from "./blocks.ts"
import { readInline } from "./inline.ts"
import { catalog, properties } from "./metadata.ts"
import { Runs, childIndex, update } from "./runs.ts"
import { range, source } from "./source.ts"
import type { InlineContent } from "./inline.ts"
import type { Catalog } from "./metadata.ts"
import type { Position, Work } from "./source.ts"
import type { Block, Change, Heading, Location, MarkdownTree, Piece, Properties, Range } from "./tree.ts"

function counts(): Work {
  return { blocks: 0, characters: 0, steps: 0 }
}

function child(pos: Position, index: number): Position {
  return { entry: pos.entry.children[index]!, parent: pos.entry.block, index, offset: pos.offset, lines: pos.lines }
}

const empty: InlineContent = { parts: [], literals: [], plain: "" }
const literal = new Set(["code", "formula", "comment", "properties", "html", "linkDefinition"])

class Snapshot implements MarkdownTree {
  readonly text: string
  readonly runs: Runs
  readonly work: Work
  private positions = new Map<Block, Position>()
  private content = new Map<Block, InlineContent>()
  private definitions?: Set<string>
  private all?: Block[]
  private info?: Catalog
  private front?: Properties | null
  private indexed = false

  constructor(text: string, runs: Runs, work: Work) {
    this.text = text
    this.runs = runs
    this.work = work
  }

  private remember(pos: Position): Block {
    const block = pos.entry.block
    this.positions.set(block, pos)
    return block
  }

  get roots(): readonly Block[] {
    if (!this.all) this.all = Array.from({ length: this.runs.count }, (_, i) => this.remember(this.runs.get(i)))
    return this.all
  }

  private position(block: Block): Position {
    let found = this.positions.get(block)
    if (!found && !this.indexed) {
      for (const _ of this.blocks()) {
      }
      found = this.positions.get(block)
    }
    if (!found) throw new RangeError("Block is outside this snapshot")
    return found
  }

  locate(block: Block): Location {
    const pos = this.position(block)
    const { entry, offset, lines, index, parent } = pos
    const extent = range(pos)
    let own = extent
    if (entry.children.length || block.kind === "callout" || (block.kind === "heading" && block.setext)) {
      const lead = entry.children[0]
      if (block.kind === "item" && lead?.block.kind === "paragraph" && lead.line === entry.line) {
        own = { ...extent, to: lead.to + offset, endLine: lead.endLine + lines }
      } else own = { ...extent, to: entry.firstEnd + offset, endLine: extent.line }
    }
    return { ...extent, own, index, parent }
  }

  source(block: Block) {
    return source(this.text, this.position(block))
  }
  prefix(block: Block) {
    return this.position(block).entry.prefix
  }

  blockAt(offset: number): Block | null {
    const index = this.runs.before(offset)
    if (index < 0) return null
    let pos = this.runs.get(index)
    const at = offset - pos.offset
    if (at >= pos.entry.to) return null
    while (true) {
      const block = this.remember(pos)
      const kids = pos.entry.children
      const i = childIndex(kids, at)
      if (i < 0 || at >= kids[i]!.to) return block
      pos = child(pos, i)
    }
  }

  *blocks(from = 0, to = this.text.length): Iterable<Block> {
    if (from >= to) return
    const full = from === 0 && to === this.text.length
    const stack: Position[] = []
    for (let i = Math.max(0, this.runs.before(from)); i < this.runs.count; i++) {
      const root = this.runs.get(i)
      if (root.entry.from + root.offset >= to) break
      if (root.entry.to + root.offset <= from) continue
      stack.push(root)
      while (stack.length) {
        const pos = stack.pop()!
        yield this.remember(pos)
        const kids = pos.entry.children
        const first = full ? 0 : Math.max(0, childIndex(kids, from - pos.offset))
        const last = full ? kids.length - 1 : childIndex(kids, to - 1 - pos.offset)
        for (let j = last; j >= first; j--) {
          if (full || kids[j]!.to + pos.offset > from) stack.push(child(pos, j))
        }
      }
    }
    if (full) this.indexed = true
  }

  *pieces(): Iterable<Piece> {
    const stack: { block: Block; to: number }[] = []
    let at = 0
    for (const block of this.blocks()) {
      const pos = this.position(block)
      const start = pos.entry.from + pos.offset
      while (stack.length && stack.at(-1)!.block !== pos.parent) {
        const closed = stack.pop()!
        if (at < closed.to) yield { block: closed.block, from: at, to: closed.to }
        at = closed.to
      }
      if (at < start) yield { block: pos.parent, from: at, to: start }
      at = start
      stack.push({ block, to: pos.entry.to + pos.offset })
    }
    while (stack.length) {
      const closed = stack.pop()!
      if (at < closed.to) yield { block: closed.block, from: at, to: closed.to }
      at = closed.to
    }
    if (at < this.text.length) yield { block: null, from: at, to: this.text.length }
  }

  section(heading: Heading): Range {
    const pos = this.position(heading)
    const own = range(pos)
    if (pos.parent) return own
    let last = own
    for (let i = pos.index + 1; i < this.runs.count; i++) {
      const next = this.runs.get(i),
        block = next.entry.block
      if (block.kind === "heading" && block.level <= heading.level) break
      last = range(next)
    }
    return { ...own, to: last.to, endLine: last.endLine }
  }

  get properties() {
    if (this.front === undefined) {
      const first = this.runs.count ? this.runs.get(0) : null
      this.front = first?.entry.block.kind === "properties" ? properties(this.text, range(first)) : null
    }
    return this.front
  }

  private catalog(): Catalog {
    return (this.info ??= catalog(this, (b) => this.position(b).entry.problem))
  }

  get issues() {
    return this.catalog().issues
  }
  named(id: string) {
    return this.catalog().names.get(id) ?? []
  }
  marks(block: Block) {
    return this.catalog().marks.get(block) ?? []
  }

  private defined = (id: string) => {
    if (!this.definitions) {
      this.definitions = new Set()
      for (const block of this.blocks())
        if (block.kind === "linkDefinition") this.definitions.add(block.label.toLowerCase())
    }
    return this.definitions.has(id.toLowerCase())
  }

  private inside(block: Block): InlineContent {
    const cached = this.content.get(block)
    if (cached) return cached
    const { from, to, own } = this.locate(block)
    let parsed = empty
    if (literal.has(block.kind)) {
      let plain = ""
      if (block.kind === "code" || block.kind === "formula") {
        plain = this.source(block)
        if (block.kind === "code" && block.fence) {
          const lines = plain.split(/\r\n?|\n/)
          plain = lines.slice(1, block.closed ? -1 : undefined).join("\n")
        }
      }
      parsed = { parts: [], literals: [{ from, to }], plain }
    } else if (
      block.kind === "paragraph" ||
      block.kind === "cell" ||
      block.kind === "heading" ||
      block.kind === "callout"
    ) {
      const title = block.kind === "heading" || block.kind === "callout"
      const text = title ? block.title : this.text.slice(from, to)
      const start = title ? from + this.text.slice(from, own.to).lastIndexOf(text) : from
      parsed = readInline(text, start, this.work, this.defined)
    }
    this.content.set(block, parsed)
    return parsed
  }

  inline(block: Block) {
    return this.inside(block).parts
  }
  literals(block: Block) {
    return this.inside(block).literals
  }

  plainText(block: Block): string {
    const pieces: string[] = []
    const stack = [this.position(block)]
    while (stack.length) {
      const pos = stack.pop()!
      const current = this.remember(pos)
      const plain = this.inside(current).plain
      if (plain) {
        const prefix = pos.entry.prefix
        const lines = plain.split(/\r\n?|\n/)
        for (let i = 1; i < lines.length && prefix; i++)
          if (lines[i]!.startsWith(prefix)) lines[i] = lines[i]!.slice(prefix.length)
        const value = lines
          .join("\n")
          .replace(/(?:^|[ \t])\^[A-Za-z0-9-]+[ \t]*$/, "")
          .trim()
        if (value) pieces.push(value)
      }
      for (let i = pos.entry.children.length - 1; i >= 0; i--) stack.push(child(pos, i))
    }
    return pieces.join("\n")
  }
}

export function parse(text: string): MarkdownTree {
  const work = counts(),
    runs = new Runs()
  runs.append(scan(text, 0, 0, work))
  return new Snapshot(text, runs, work)
}

export function reparse(tree: MarkdownTree, changes: Change | readonly Change[]): MarkdownTree {
  if (!(tree instanceof Snapshot)) throw new TypeError("Expected a parsed snapshot")
  const edits: readonly Change[] = Array.isArray(changes) ? changes : [changes as Change]
  const work = counts()
  let { text, runs } = tree
  let limit = text.length
  for (let i = edits.length - 1; i >= 0; i--) {
    const change = edits[i]!
    const { from, to, insert } = change
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > limit)
      throw new RangeError("Invalid or overlapping changes")
    limit = from
    if (to - from === insert.length && text.startsWith(insert, from)) continue
    text = text.slice(0, from) + insert + text.slice(to)
    runs = update(runs, text, change, work)
  }
  return runs === tree.runs ? tree : new Snapshot(text, runs, work)
}
