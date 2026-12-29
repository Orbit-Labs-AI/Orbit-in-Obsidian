import { parse } from "../markdown/parser.ts"
import { link } from "./align.ts"
import type { Three, Work } from "./types.ts"

type Ref = { label: string; from: number; to: number; definition?: boolean }
type Line = { from: number; to: number; refs: { at: number; label: string }[]; plain: string }

function scan(text: string) {
  const tree = parse(text), definitions = new Map<string, string>()
  const refs = new Map<number, Ref>()
  for (const block of tree.blocks()) {
    if (block.kind === "footnote") {
      const from = text.indexOf("[^" + block.label + "]:", tree.locate(block).from)
      definitions.set(block.label, tree.source(block).trimEnd())
      refs.set(from, { from, to: from + block.label.length + 3, label: block.label, definition: true })
    }
    for (const mark of tree.inline(block)) if (mark.kind === "footnote" && !mark.inline) refs.set(mark.from, mark)
  }
  return { text, definitions, refs }
}

function lines(side: ReturnType<typeof scan>, names: Map<string, string>, rename: boolean) {
  const { text } = side, rows: Line[] = []
  let cursor = 0
  for (const ref of [...side.refs.values()].sort((a, b) => a.from - b.from)) {
    const name = names.get(ref.label)
    if (!name) continue
    let row = rows.at(-1)
    if (!row || ref.from >= row.to) {
      const end = text.indexOf("\n", ref.to)
      row = { from: text.lastIndexOf("\n", ref.from) + 1, to: end < 0 ? text.length : end, refs: [], plain: "" }
      const previous = rows.at(-1)
      if (previous) previous.plain += text.slice(cursor, previous.to)
      rows.push(row)
      cursor = row.from
    }
    row.plain += text.slice(cursor, ref.from)
    cursor = ref.to
    const label = rename ? name : ref.label
    if (ref.definition) row.plain += "[^" + label + "]"
    else row.refs.push({ label, at: row.plain.length })
  }
  const last = rows.at(-1)
  if (last) last.plain += text.slice(cursor, last.to)
  return rows
}

export function footnotes(v: Three<string>, work: Work): Three<string> {
  const [base, a, b] = v
  if (!a.includes("]:") || !b.includes("]:") || !a.includes("[^") || !b.includes("[^")) return v
  const left = scan(a), right = scan(b)
  const collisions = [...left.definitions].filter(([label, source]) => {
    const other = right.definitions.get(label)
    return other && other !== source
  })
  if (!collisions.length) return v
  const old = scan(base), names = new Map<string, string>()
  const used = new Set(v.flatMap(s => Array.from(s.matchAll(/\[\^([^\]\s]+)\]/g), m => m[1]!)))
  let numeric = 2
  for (const [label] of collisions) {
    if (old.definitions.has(label)) continue
    const prefix = /^\d+$/.test(label) ? "" : label + "-"
    let i = prefix ? 2 : numeric
    while (used.has(prefix + i)) i++
    if (!prefix) numeric = i + 1
    names.set(label, prefix + i)
    used.add(prefix + i)
  }
  if (!names.size) return v
  const x = lines(left, names, false), y = lines(right, names, true)
  const original = base.split("\n")
  function aligned(text: string, rows: Line[]) {
    const at = new Map(rows.map(row => [row.from, row])), sites = new Map<number, Line>()
    let from = 0
    const plain = text.split("\n").map((line, i) => {
      const row = at.get(from)
      from += line.length + 1
      if (row?.refs.length) sites.set(i, row)
      return row?.plain ?? line
    })
    return link(original, plain, work, true).map(i => sites.get(i))
  }
  const ours = aligned(a, x), theirs = aligned(b, y)
  for (const [i, row] of ours.entries()) {
    const peer = theirs[i]
    if (row && peer) row.refs = peer.refs = [...row.refs, ...peer.refs].sort((a, b) => a.at - b.at)
  }
  const apply = (s: string, rows: Line[]) => {
    let result = "", start = 0
    for (const { from, to, refs, plain } of rows) {
      result += s.slice(start, from)
      let cursor = 0
      for (const { at, label } of refs) {
        result += plain.slice(cursor, at) + "[^" + label + "]"
        cursor = at
      }
      result += plain.slice(cursor)
      start = to
    }
    return result + s.slice(start)
  }
  return [base, apply(a, x), apply(b, y)]
}
