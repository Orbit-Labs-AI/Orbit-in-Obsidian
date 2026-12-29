import { align, end, gaps, tokens, word, words } from "./align.ts"
import { join, peers, type Part, type Row } from "./rows.ts"

function phrases(rows: Row[], pauses = false) {
  const out: string[][] = []
  for (const row of rows) {
    const list = tokens(row.text.replace(/^[>\s]*(?:[-*+]|[\d\uFDD0]+[.)])\s+(?:\[.\]\s)?/u, ""))
    let group: string[] = []
    for (const [i, w] of list.entries()) {
      if (word(w)) group.push(w)
      if (end(w, list[i + 1]) || (pauses && /^[，、,]$/.test(w))) {
        if (group.length) out.push(group)
        group = []
      }
    }
  }
  return out
}
const phrase = (a: string[]) => " " + a.join(" ") + " "
const spoken = (rows: Row[]) => rows.map(r => phrase(words(r.text))).join("\n")
function hold(p: Part) {
  p.clash = p.held = true
  p.rows = p.v[1]
}

export function preserve(all: Part[], lines: boolean) {
  const parts = lines ? all.filter(p => p.rows[0]?.side !== 0) : all
  const counts = new Map<string, number[]>()
  const replaced = [new Set<string>(), new Set<string>(), new Set<string>()]
  const spokenBy = parts.map(p => {
    const said = [...p.v, p.rows].map((rows, s) => phrases(rows).map(group => {
      const key = phrase(group)
      const nums = counts.get(key) ?? [0, 0, 0, 0]
      nums[s] = nums[s]! + 1
      counts.set(key, nums)
      return key
    }))
    for (const s of [1, 2]) if (said[s]!.length >= said[0]!.length && p.v[s]!.filter(r => word(r.text)).length >= p.v[0].filter(r => word(r.text)).length)
      for (const key of said[0]!) if (!said[s]!.includes(key)) replaced[s]!.add(key)
    return said
  })
  for (const [i, p] of parts.entries()) {
    const said = spokenBy[i]!
    if (join(p.rows) === join(p.v[1])) continue
    for (const key of said[1]!) {
      const [b, a, t, n] = counts.get(key) as [number, number, number, number]
      if (n >= Math.max(Math.min(a, t, a + t - b), replaced[1]!.has(key) && replaced[2]!.has(key) ? 0 : Math.min(1, a, t))) continue
      hold(p)
      for (const key of said[1]!) counts.get(key)![3]!++
      for (const key of said[3]!) counts.get(key)![3]!--
      break
    }
  }
  const disputes = parts.filter(p => p.clash).map(p => [spoken(p.v[0]), spoken(p.v[2])] as const)
  if (!disputes.length || lines) return
  let current = spoken(parts.flatMap(p => p.rows))
  for (const p of parts) {
    if (join(p.rows) === join(p.v[1]) || p.v.flat().some(r => r.literal)) continue
    const left = words(join(p.rows)), mine = words(join(p.v[1]))
    const lost = [...gaps(align(mine, left, {steps: 0}), left.length)].flatMap(([a,b,c,d]) => c === d ? mine.slice(a,b) : [])
    const nearby = parts.some(q => q.clash && Math.abs((q.v[1][0]?.index ?? Infinity) - (p.v[1][0]?.index ?? 0)) <= 2)
    const runs = phrases(p.v[1], nearby).flatMap(group => {
      const n = Math.max(4, Math.ceil(group.length / 2))
      return group.length < 2 || group.length > 1000 ? [] : [group, ...group.slice(n).map((_, i) => group.slice(i, i + n)), group.slice(-n)]
    })
    if (lost.length >= 2) runs.push(lost)
    for (const [, other] of disputes) for (const line of other.split("\n")) if (spoken(p.v[1]).includes(line)) runs.push(line.trim().split(" "))
    if (runs.some(run => {
      const key = phrase(run)
      return !current.includes(key) && ((p.clash && spoken(p.v[2]).includes(key)) ||
        run.filter(w => lost.includes(w)).length * 2 >= run.length && disputes.some(([base, other]) => !base.includes(key) && other.includes(key)))
    })) {
      hold(p)
      current += "\n" + spoken(p.rows)
    }
  }
}

export function space(rows: Row[], disputes: Set<Row>, endOfNote = true) {
  const changes = new Map<Row, string>()
  const beside = (r: Row, step: number) => peers(r).flatMap(p => p.source[p.index + step] ?? [])
  const blank = (r: Row) => !r.text.trim()
  for (const [i, r] of rows.entries()) {
    const next = rows[i + 1]
    if (r.literal || next?.literal || peers(r).some(p => next ? peers(next).includes(p.source[p.index + 1]!) : p.index + 1 === p.source.length)) continue
    if (r.definition && next && !next.definition && !blank(next)) changes.set(r, "\n")
    else if (blank(r) && (next ? blank(next) : endOfNote)) {
      const spare = next && !disputes.has(next) ? next : r
      if (!disputes.has(spare)) changes.set(spare, "")
    } else if (!blank(r) && next && !blank(next)) {
      const between = [...beside(r, 1), ...beside(next, -1)]
      if (between.length && between.every(blank) && (!r.kind || r.kind === "#" || r.kind !== next.kind ||
        [...beside(r, 2), ...beside(next, -2)].some(q => q.kind === r.kind))) changes.set(r, "\n")
    }
  }
  return changes
}
