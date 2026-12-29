import type { Block, Issue, Range, Span } from "./tree.ts"

export const quoteContinuation = /^[ \t]*> ?/

export interface Work {
  characters: number
  blocks: number
  steps: number
}

export interface Line {
  from: number
  line: number
  text: string
  ruleFrom?: number | undefined
}

export function cut(row: Line, width: number): Line {
  return { from: row.from + width, line: row.line, text: row.text.slice(width), ruleFrom: row.ruleFrom }
}

export function end(row: Line): number {
  return row.from + row.text.length
}

export interface Lines {
  rows: Line[]
  at(index: number): Line | undefined
  prefix: string
}

export class Input implements Lines {
  prefix = ""
  rows: Line[] = []
  private boundary = /\r\n?|\n/g
  private text: string
  private offset: number
  private line: number
  private work: Work

  constructor(text: string, from: number, line: number, work: Work) {
    this.text = text
    this.offset = !from && text.charCodeAt(0) === 0xfeff ? 1 : from
    this.line = line
    this.work = work
  }

  at(index: number): Line | undefined {
    if (index < this.rows.length) return this.rows[index]
    while (index >= this.rows.length && this.offset <= this.text.length) {
      const from = this.offset
      this.boundary.lastIndex = from
      const next = this.boundary.exec(this.text)
      const to = next?.index ?? this.text.length
      this.rows.push({ from, line: this.line++, text: this.text.slice(from, to) })
      this.offset = next ? this.boundary.lastIndex : to + 1
      this.work.characters += Math.min(this.offset, this.text.length) - from
      this.work.steps++
    }
    return this.rows[index]
  }
}

export class Interior implements Lines {
  lazyTail?: Entry
  prefix: string
  rows: Line[]

  constructor(prefix: string, rows: Line[]) {
    this.prefix = prefix
    this.rows = rows
  }

  at(index: number): Line | undefined {
    return this.rows[index]
  }
}

type Shape<B extends Block = Block> = B extends Block ? Omit<B, "children"> : never

const empty: never[] = Object.freeze([]) as never[]

export class Entry implements Range {
  from: number
  to: number
  line: number
  endLine: number
  block: Block
  children: Entry[] = empty
  prefix: string
  skips: Span[] | null = null
  problem: Issue["kind"] | null = null
  firstEnd: number
  titleOffset = 0
  quoteDepth = 0
  private shifts?: { index: number; offset: number }[]

  constructor(shape: Shape, first: Line, last: Line, input: Lines, index: number, work: Work, outerQuote?: Entry) {
    work.blocks++
    this.block = { ...shape, children: empty } as Block
    this.from = first.from
    this.line = first.line
    this.firstEnd = end(first)
    this.to = end(last)
    this.endLine = last.line
    this.prefix = input.prefix
    if (outerQuote) {
      this.quoteDepth = outerQuote.quoteDepth + 1
      this.skips = outerQuote.skips
    } else if (input instanceof Interior && index === 0 && input.lazyTail?.endLine === last.line) {
      this.skips = input.lazyTail.skips
    } else if (this.prefix && first.line !== last.line) {
      const skips: Span[] = []
      let previous = first
      for (let i = index + 1; previous.line < last.line; i++) {
        const row = input.at(i)!
        work.steps++
        skips.push({ from: end(previous), to: row.from })
        previous = row
      }
      this.skips = skips
    }
  }

  append(child: Entry) {
    if (this.children === empty) {
      this.children = []
      Object.assign(this.block, { children: [] })
    }
    this.children.push(child)
    ;(this.block.children as Block[]).push(child.block)
  }

  shift(index: number): number {
    if (!this.shifts) return 0
    let lo = 0,
      hi = this.shifts.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.shifts[mid]!.index <= index) lo = mid + 1
      else hi = mid
    }
    return this.shifts[lo - 1]?.offset ?? 0
  }

  edited(at: number, delta: number, index: number, child?: Entry): Entry {
    const copy = Object.assign(Object.create(Entry.prototype) as Entry, this)
    copy.to += delta
    if (at <= this.firstEnd) copy.firstEnd += delta
    if (delta && this.skips)
      copy.skips = this.skips.map((s) => (s.from < at ? s : { from: s.from + delta, to: s.to + delta }))
    if (!child) copy.block = { ...this.block }
    else {
      copy.children = this.children.slice()
      copy.children[index] = child
      const children = this.block.children.slice()
      children[index] = child.block
      copy.block = { ...this.block, children }
      if (delta && index + 1 < this.children.length) {
        const shifts = (this.shifts ?? []).filter((s) => s.index <= index)
        shifts.push({ index: index + 1, offset: this.shift(index + 1) + delta })
        for (const s of this.shifts ?? [])
          if (s.index > index + 1) shifts.push({ index: s.index, offset: s.offset + delta })
        copy.shifts = shifts
      }
    }
    return copy
  }

  syncChildren() {
    const children = this.block.children as Block[]
    for (let i = 0; i < this.children.length; i++) children[i] = this.children[i]!.block
  }
}

export interface Position {
  entry: Entry
  offset: number
  lines: number
  index: number
  parent: Block | null
}

export function range({ entry, offset, lines }: Position): Range {
  return { from: entry.from + offset, to: entry.to + offset, line: entry.line + lines, endLine: entry.endLine + lines }
}

export function source(text: string, pos: Position): string {
  const { entry, offset } = pos
  let start = entry.from + offset
  if (!entry.skips && !entry.quoteDepth) return text.slice(start, entry.to + offset)
  const pieces = []
  for (const skip of entry.skips ?? []) {
    if (skip.from >= entry.to) break
    const at = skip.from + offset
    const eol = text.startsWith("\r\n", at) ? 2 : 1
    pieces.push(text.slice(start, at + eol))
    start = skip.to + offset
  }
  pieces.push(text.slice(start, entry.to + offset))
  const value = pieces.join("")
  if (!entry.quoteDepth) return value
  return value.replace(/(\r\n?|\n)([^\r\n]*)/g, (_, eol: string, line: string) => {
    for (let i = 0; i < entry.quoteDepth; i++) {
      const mark = quoteContinuation.exec(line)
      if (!mark) break
      line = line.slice(mark[0].length)
    }
    return eol + line
  })
}
