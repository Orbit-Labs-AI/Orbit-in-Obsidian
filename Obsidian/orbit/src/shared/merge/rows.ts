import { parse } from "../markdown/parser.ts"
import { each, type Three } from "./types.ts"
import { word } from "./align.ts"

export type Row = {
  text: string; raw: string; key: string; rank: number; kind: string; literal: boolean
  index: number; place?: number; side: number; source: Row[]; peers: Row[]; id?: string; num?: number; list?: Row[]
  fixed?: boolean; unsafe?: boolean
}
export type Part = { v: Three<Row[]>; rows: Row[]; clash: boolean; held?: boolean }
export const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? []
export const join = (rows: Row[]) => rows.map(r => r.text).join("")
export const raw = (rows: Row[]) => rows.map(r => r.raw).join("")
export const peers = (r: Row) => r.peers.length ? r.peers : [r]
const number = /^([>\s]*)\d{1,9}(?=[.)]\s)/
export const uncount = (s: string) => s.replace(number, "$1\uFDD0")

export function read(text: string, side: number, markdown: boolean) {
  const rows: Row[] = []
  for (const raw of lines(text)) {
    const s = raw.endsWith("\n") ? raw : raw + "\n"
    rows.push({ text: s, raw, key: s, index: rows.length, side, source: rows, peers: [], literal: false,
      kind: "", rank: s.trim() ? 7 + /^\s*/.exec(s)![0].replaceAll("\t", "    ").length : Infinity })
  }
  if (!markdown) return rows
  const tree = parse(text)
  for (const b of tree.blocks()) {
    const { line, endLine } = tree.locate(b), r = rows[line]
    if (!r) continue
    if (b.kind === "heading") { r.rank = b.level; r.kind = "#" }
    if (b.kind === "item") { r.kind = "-"; r.rank = 7 + /^[>\s]*/.exec(r.text)![0].length }
    if (b.kind === "list" && b.ordered) {
      const list: Row[] = []
      for (const item of b.children) if (item.kind === "item" && item.number !== null) {
        const row = rows[tree.locate(item).line]!
        row.num = item.number
        row.place = list.length
        row.list = list
        list.push(row)
      }
    }
    if (b.kind === "code" || b.kind === "formula" || b.kind === "html" || b.kind === "comment") {
      for (let i = line; i <= endLine && i < rows.length; i++) rows[i]!.literal = true
      r.unsafe = (b.kind === "code" && !b.closed) || tree.issues.some(issue => issue.block === b)
    }
    if (b.kind === "table") {
      for (let i = line; i <= endLine; i++) {
        const row = rows[i]!
        row.kind = "|"
        if (!/[\\`]/.test(row.text)) {
          row.key = row.text.split("|").map(c => c.trim()).join("|")
          if (i === line + 1) row.key = row.key.replace(/-+/g, "-")
        }
      }
    }
    for (const mark of tree.marks(b)) if (mark.kind === "id") rows[mark.line]!.id = mark.value
  }
  return rows
}

export function count(lists: Three<Row[]>) {
  const starts = new Map<string, number>()
  const [old, a, b] = each(lists, (list, s) => {
    const known = new Map<string, Set<number>>()
    for (const row of list) if (row.num !== undefined) {
      const key = uncount(row.text), numbers = known.get(key) ?? new Set()
      if (!s && row.list) starts.set(key, row.list[0]!.num!)
      numbers.add(row.num)
      known.set(key, numbers)
    }
    return known
  })
  for (const [s, list] of lists.entries()) {
    const mine = s === 1 ? a : b, other = s === 1 ? b : a
    const gone = new Set([...old].flatMap(([k, ns]) => mine.has(k) ? [] : [...ns]))
    for (const r of list) if (r.literal && old.has(uncount(r.text))) r.key = uncount(r.text)
    else if (r.list && r.num !== undefined) {
      const key = uncount(r.text), prev = r.list[r.place! - 1]
      const auto = prev ? r.num === prev.num! + 1 : r.num === 1 || r.num === starts.get(key)
      r.fixed = !!s && !auto && !(old.get(key) ?? gone).has(r.num) && (old.has(key) || !other.has(key))
      if (!r.fixed) r.text = key
      r.key = word(key) ? key : r.raw
    }
  }
}

function numbered(list: Row[]) {
  const src = list.map(peers)
  for (const s of [1, 2]) {
    const own = src.map(group => group.find(row => row.side === s))
    if (own.every((r, i) => r?.list?.length === list.length && r.list[i] === r) &&
      src.every((g, i) => g.length < 3 || g.some(r => r.side !== 3 - s && r.num === g.find(p => p.side === 3 - s)?.num))) {
      return own.map(r => r!.num!)
    }
  }
  const start = (s: number) => src.flat().find(r => r.side === s)?.list?.[0]?.num
  const base = start(0), a = start(1), b = start(2)
  let n = (base === a ? b : a) ?? a ?? b ?? 1
  const moved = src.some(g => g.some(r => !r.side) && new Set(g.map(r => r.num)).size > 1)
  return list.map((r, i) => {
    const g = src[i]!, same = g.every(p => p.num === r.num)
    const follows = g.map(p => p.list?.[p.place! - 1]?.num).filter(v => v !== undefined)
    if (r.fixed || (same && follows.some(v => v! + 1 !== r.num) && (!moved || !follows.includes(r.num! - 1)))) n = r.num!
    return n++
  })
}

export function recount(rows: Row[]) {
  if (!rows.some(r => r.list)) return
  const groups = new Map<string, Row[]>()
  const flush = (key: string, group: Row[]) => {
    numbered(group).forEach((n, i) => { const r = group[i]!; r.text = r.text.replace(/^([>\s]*)(?:\d+|\uFDD0)/, (_, lead) => lead + n) })
    groups.delete(key)
  }
  let apart = false
  for (const r of rows) {
    if (!r.text.trim()) { apart = true; continue }
    const lead = /^[>\s]*/.exec(r.text)![0]
    for (const [key, group] of groups) if (key.length > lead.length || (key === lead && !r.list && (apart || r.kind))) flush(key, group)
    if (r.list) {
      const group = groups.get(lead) ?? []
      group.push(r)
      groups.set(lead, group)
    }
    apart = false
  }
  groups.forEach((group, key) => flush(key, group))
}
