import { scan } from "./blocks.ts"
import type { Entry, Position, Work } from "./source.ts"
import type { Change } from "./tree.ts"

interface Run {
  entries: Entry[]
  start: number
  offset: number
  lines: number
}

function floor<T>(items: readonly T[], at: number, value: (item: T) => number): number {
  let left = 0,
    right = items.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (value(items[mid]!) <= at) left = mid + 1
    else right = mid
  }
  return left - 1
}

export function childIndex(entries: Entry[], at: number): number {
  return floor(entries, at, (entry) => entry.from)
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
    return run ? run.start + childIndex(run.entries, at - run.offset) : -1
  }

  replace(start: number, stop: number, entries: Entry[], offset: number, lines: number) {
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
        result.append(entries)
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

function each(entries: Entry[], visit: (entry: Entry) => void) {
  const stack = entries.slice()
  while (stack.length) {
    const next = stack.pop()!
    visit(next)
    for (const child of next.children) stack.push(child)
  }
}

function share(roots: Runs, start: number, stop: number, entries: Entry[], change: Change, delta: number) {
  const index = new Map<string, Entry>()
  const key = (entry: Entry, offset: number) => entry.from + offset + ":" + (entry.to + offset) + ":" + entry.block.kind
  for (let i = start; i < stop; i++) {
    const { entry, offset } = roots.get(i)
    each([entry], (old) => {
      if (old.to + offset <= change.from) index.set(key(old, offset), old)
      else if (old.from + offset >= change.to) index.set(key(old, offset + delta), old)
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

export function update(roots: Runs, text: string, change: Change, work: Work): Runs {
  const delta = change.insert.length - (change.to - change.from)
  let start = Math.max(0, roots.before(change.from) - 2)
  if (start && /^\ufeff?---(?:\r\n?|\n)/.test(text) && roots.get(0).entry.block.kind !== "properties") start = 0
  const anchor = start ? roots.get(start) : null
  const from = anchor ? anchor.entry.from + anchor.offset : 0
  const line = anchor ? anchor.entry.line + anchor.lines : 0
  let stop = roots.count,
    lines = 0
  const entries = scan(text, from, line, work, (row) => {
    if (row.from < change.from + change.insert.length || row.from === from) return false
    const index = roots.before(row.from - delta)
    if (index < start) return false
    const old = roots.get(index)
    if (old.entry.from + old.offset + delta !== row.from) return false
    stop = index
    lines = row.line - old.entry.line - old.lines
    return true
  })
  share(roots, start, stop, entries, change, delta)
  return roots.replace(start, stop, entries, delta, lines)
}
