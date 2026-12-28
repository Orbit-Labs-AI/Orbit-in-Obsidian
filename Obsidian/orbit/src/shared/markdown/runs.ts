import { scan, standalone } from "./blocks.ts"
import type { Entry, Position, Work } from "./source.ts"
import type { Change } from "./tree.ts"

interface Run {
  entries: Entry[]
  start: number
  offset: number
  lines: number
}

function floor<T>(items: readonly T[], at: number, value: (item: T, index: number) => number): number {
  let left = 0,
    right = items.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (value(items[mid]!, mid) <= at) left = mid + 1
    else right = mid
  }
  return left - 1
}

export function childIndex(parent: Entry, at: number): number {
  return floor(parent.children, at, (entry, index) => entry.from + parent.shift(index))
}

export function child(pos: Position, index: number): Position {
  return {
    entry: pos.entry.children[index]!,
    parent: pos.entry.block,
    index,
    offset: pos.offset + pos.entry.shift(index),
    lines: pos.lines,
  }
}

export class Runs {
  private runs: Run[] = []
  count = 0

  append(entries: Entry[], offset = 0, lines = 0) {
    if (entries.length) {
      this.runs.push({ entries, start: this.count, offset, lines })
      this.count += entries.length
    }
  }

  get(index: number): Position {
    const run = this.runs[floor(this.runs, index, (r) => r.start)]!
    const entry = run.entries[index - run.start]!
    return { entry, index, parent: null, offset: run.offset, lines: run.lines }
  }

  before(at: number): number {
    const run = this.runs[floor(this.runs, at, (r) => r.entries[0]!.from + r.offset)]
    return run ? run.start + floor(run.entries, at - run.offset, (entry) => entry.from) : -1
  }

  replace(start: number, stop: number, entries: Entry[], offset: number, lines: number, base?: Position) {
    const result = new Runs()
    let added = false
    for (const run of this.runs) {
      const end = run.start + run.entries.length
      if (end <= start) {
        result.append(run.entries, run.offset, run.lines)
        continue
      }
      if (run.start < start) result.append(run.entries.slice(0, start - run.start), run.offset, run.lines)
      if (!added) {
        result.append(entries, base?.offset, base?.lines)
        added = true
      }
      if (end > stop)
        result.append(
          run.start >= stop ? run.entries : run.entries.slice(stop - run.start),
          run.offset + offset,
          run.lines + lines,
        )
    }
    if (!added) result.append(entries)
    return result
  }
}

function each(entries: Entry[], visit: (entry: Entry, shift: number) => void) {
  const stack = entries.map((entry) => ({ entry, shift: 0 }))
  while (stack.length) {
    const { entry, shift } = stack.pop()!
    visit(entry, shift)
    for (let i = 0; i < entry.children.length; i++)
      stack.push({ entry: entry.children[i]!, shift: shift + entry.shift(i) })
  }
}

function share(roots: Runs, start: number, stop: number, entries: Entry[], change: Change, delta: number) {
  const index = new Map<string, Entry>()
  const key = (entry: Entry, offset: number) => entry.from + offset + ":" + (entry.to + offset) + ":" + entry.block.kind
  for (let i = start; i < stop; i++) {
    const { entry, offset } = roots.get(i)
    each([entry], (old, shift) => {
      const absolute = offset + shift
      if (old.to + absolute <= change.from) index.set(key(old, absolute), old)
      else if (old.from + absolute >= change.to) index.set(key(old, absolute + delta), old)
    })
  }
  const order: Entry[] = []
  each(entries, (entry) => order.push(entry))
  for (let i = order.length - 1; i >= 0; i--) {
    const entry = order[i]!
    const old = index.get(key(entry, 0))
    if (
      old &&
      old.prefix === entry.prefix &&
      old.problem === entry.problem &&
      (old.block.kind !== "row" || (entry.block.kind === "row" && old.block.header === entry.block.header)) &&
      old.children.length === entry.children.length &&
      old.children.every((c, j) => c.block === entry.children[j]!.block)
    ) {
      entry.block = old.block
    } else if (entry.children.length) entry.syncChildren()
  }
}

const word = /^[\p{L}\p{M}\d .,!?;，。！？、；]*$/u

function insideWord(roots: Runs, old: string, change: Change, work: Work, delta: number) {
  const { from, to, insert } = change
  if (!from || !/\p{L}/u.test(old[from - 1]!) || !word.test(insert) || !word.test(old.slice(from, to))) return null
  const index = roots.before(from - 1)
  if (index < 0) return null
  const root = roots.get(index),
    path = [root]
  let pos = root
  while (pos.entry.children.length) {
    const i = childIndex(pos.entry, from - 1 - pos.offset)
    if (i < 0) return null
    pos = child(pos, i)
    path.push(pos)
  }
  const { entry, offset } = pos
  if (entry.block.kind !== "cell" && entry.block.kind !== "paragraph") return null
  if (to > entry.firstEnd + offset || from <= entry.from + offset) return null
  const lead = old.slice(entry.from + offset, entry.from + offset + 4)
  if (/^ {0,3}[<\[^]/.test(lead)) return null
  if (entry.block.kind === "cell" && to === entry.to + offset && insert.endsWith(" ")) return null
  work.characters += lead.length + 1 + (to - from) + insert.length
  work.blocks += path.length
  let edited = entry.edited(from - offset, delta, -1)
  for (let i = path.length - 2; i >= 0; i--) {
    const parent = path[i]!
    edited = parent.entry.edited(from - parent.offset, delta, path[i + 1]!.index, edited)
  }
  return roots.replace(index, index + 1, [edited], delta, 0, root)
}

export function update(roots: Runs, old: string, text: string, change: Change, work: Work): Runs {
  const delta = change.insert.length - (change.to - change.from)
  const fast = insideWord(roots, old, change, work, delta)
  if (fast) return fast
  let start = Math.max(0, roots.before(change.from) - 2)
  if (start && /^\ufeff?---(?:\r\n?|\n)/.test(text) && roots.get(0).entry.block.kind !== "properties") start = 0
  const anchor = start ? roots.get(start) : null
  const from = anchor ? anchor.entry.from + anchor.offset : 0
  const line = anchor ? anchor.entry.line + anchor.lines : 0
  let stop = roots.count,
    lines = 0
  const entries = scan(text, from, line, work, (row) => {
    if (row.from < change.from + change.insert.length || row.from === from || (start === 0 && row.line === 0))
      return false
    const index = roots.before(row.from - delta)
    if (index < start) return false
    const old = roots.get(index)
    if (old.entry.from + old.offset + delta !== row.from) return false
    if (old.entry.block.kind === "properties" && row.line !== 0) return false
    if (old.entry.block.kind === "paragraph" && index === 0 && standalone.test(row.text)) return false
    stop = index
    lines = row.line - old.entry.line - old.lines
    return true
  })
  share(roots, start, stop, entries, change, delta)
  return roots.replace(start, stop, entries, delta, lines)
}
