import { align, gaps, link, prose, word, words } from "./align.ts"
import { each, pick, type Three, type Work } from "./types.ts"
import { join, peers, type Part, type Row } from "./rows.ts"

type Region = Three<Row[]>
const keys = (rows: Row[]) => rows.map(r => r.key)
const close = (r: Row, q: Row) => r.kind === q.kind && r.id === q.id && !r.literal && !q.literal
const core = (s: string) => s.replace(/^(?:[>\s]*)(?:[-+*]|[\d\uFDD0]+[.)])\s+(?:\[.\]\s)?/u, "")
const empty = (r: Row) => !core(r.text).trim()
const blank = (r: Row) => !r.text.trim()
const identical = (v: Region) => pick(...each(v, join))
const slot = (v: Region, rows: Row[], clash = false): Part => ({ v, rows, clash })
const ask = (v: Region) => slot(v, v[1], true)
const kin = (r: Row, q: Row) => peers(r).includes(q)
function tie(group: Row[]) {
  for (const r of group) r.peers = group
}

function pair(base: Row[], own: Row[], work: Work, single: boolean) {
  const to = link(keys(base), keys(own), work)
  const used = new Set(to)
  const gone = base.filter((_, i) => to[i]! < 0), added = own.filter((_, i) => !used.has(i))
  const known = new Map<Row, string[]>()
  const terms = (r: Row) => {
    if (!known.has(r)) known.set(r, words(r.text))
    return known.get(r)!
  }
  const sure = new Set<number>()
  if (gone.length * added.length <= 90000) for (const [i, m, j, n] of gaps(to, own.length)) {
    const old = base.slice(i, m).filter(r => !blank(r)), fresh = own.slice(j, n).filter(r => !blank(r))
    const alone = old.length === 1 && fresh.length === 1
    for (const a of old) for (const b of fresh) {
      if (!close(a, b)) continue
      const x = terms(a), y = terms(b)
      if (!x.length || !y.length || x.length * y.length > 1e8) continue
      const common = align(x, y, work).filter(k => k >= 0).length
      if (common * 3 < x.length + y.length && !(common === x.length && (single || common >= 4))) continue
      const rival = (r: Row, other: Row) => {
        if (!close(r, other)) return false
        if (r.id) return true
        const all = terms(other), left = [...terms(r)]
        for (const w of all) {
          const k = left.indexOf(w)
          if (k >= 0) left.splice(k, 1)
        }
        return all.length && 2 * (terms(r).length - left.length) >= Math.min(all.length, terms(r).length)
      }
      if (added.some(r => r !== b && rival(a, r)) || gone.some(r => r !== a && rival(b, r))) continue
      const p = base.indexOf(a), q = own.indexOf(b)
      if (to.some((k, h) => k >= 0 && (p - h) * (q - k) <= 0)) continue
      to[p] = q
      if (alone) sure.add(p)
    }
  }
  for (const [i, m, j, n] of gaps(to, own.length)) {
    if (m - i !== n - j || m - i > 300) continue
    if (base.slice(i, m).every((r, k) => close(r, own[j + k]!) && blank(r) === blank(own[j + k]!))) {
      for (let k = 0; k < m - i; k++) to[i + k] = j + k
    }
  }
  return { to, sure }
}

function borders(to: number[], size: number) {
  const out: ([number, number] | null)[] = [[0, 0]]
  let low = 0
  for (let i = 0; i <= to.length; i++) {
    const high = to[i] ?? size
    if (high < 0) continue
    const prev = out.length - 1
    if (prev === i) out[i] = [low, high]
    else {
      for (let n = prev + 1; n < i; n++) out[n] = low === high ? [low, low] : null
      out[i] = [high, high]
    }
    low = high + 1
    out.push([low, low])
  }
  return out
}

function added(v: Region, work: Work): Part[] {
  const [, a, b] = v
  const pair = link(keys(a), keys(b), work)
  let i = 0, j = 0
  const parts: Part[] = []
  function put(x: number, y: number) {
    if (x === i && y === j) return
    const left = a.slice(i, x), right = b.slice(j, y), own: Region = [[], left, right]
    const first = (rows: Row[]) => rows.find(r => !blank(r))
    const key = (r: Row) => r.id ?? r.text.replace(/(\[).\](?= .+)/u, "$1]")
    const taken = new Set(left.filter(r => key(r) !== r.text).map(key))
    if (right.some(r => taken.has(key(r)))) parts.push(ask(own))
    else {
      const order = (first(left)?.rank ?? 0) < (first(right)?.rank ?? 0)
      parts.push(slot(own, order ? [...right, ...left] : [...left, ...right]))
    }
  }
  for (const [x, y] of pair.entries()) {
    if (y < 0) continue
    const r = a[x]!, q = b[y]!
    const parent = (rows: Row[], n: number) => {
      for (let k = n - 1; k >= 0; k--) if (rows[k]!.rank < rows[n]!.rank) return rows[k]
    }
    const p = parent(a, x), t = parent(b, y)
    if (p && t && !kin(p, t) && !blank(r)) continue
    put(x, y)
    tie([r, q])
    parts.push(slot([[], [r], [q]], [r]))
    i = x + 1
    j = y + 1
  }
  put(a.length, b.length)
  return parts
}

function changes(v: Region, work: Work, single: boolean) {
  const [base, a, b] = v
  const x = pair(base, a, work, single), y = pair(base, b, work, single)
  const left = borders(x.to, a.length), right = borders(y.to, b.length)
  const out: Part[] = []
  let pos: Three<number> = [0, 0, 0]
  function put(at: Three<number>) {
    const own = each(v, (list, s) => list.slice(pos[s], at[s]))
    const p = pos[0], [old, mine, other] = own
    pos = at
    if (!old.length && !mine.length && !other.length) return
    const line = old.length === 1 && mine.length === 1 && other.length === 1
    if (line) tie([old[0]!, mine[0]!, other[0]!])
    const side = identical(own)
    if (side) return out.push(slot(own, own[side]))
    if (old.every(empty) && (!old.length || (mine.some(r => !empty(r)) && other.some(r => !empty(r))))) {
      for (const part of added(own, work)) out.push(part)
      return
    }
    if (line) {
      const key = pick(...each(own, rows => rows[0]!.key))
      if (key && old[0]!.num === undefined) return out.push(slot(own, own[key]))
      if (x.sure.has(p) && y.sure.has(p)) {
        const [u, w] = [mine[0]!, other[0]!], flip = !work.local && w.text < u.text
        const [b, o, t] = each(own, join)
        const result = prose(flip ? [b, t, o] : [b, o, t], work)
        return out.push(slot(own, [{ ...u, text: result.text }], result.clash))
      }
    }
    out.push(ask(own))
  }
  for (let i = 0; i <= base.length; i++) {
    const u = left[i], w = right[i]
    if (!u || !w) continue
    put([i, u[0], w[0]])
    put([i, u[1], w[1]])
  }
  return out
}

function repeated(v: Region) {
  const sets = each(v, rows => {
    const counts = new Map<string, number>()
    for (const r of rows) if (word(r.key)) counts.set(r.key, 1 + (counts.get(r.key) ?? 0))
    return counts
  })
  return new Set([...sets[0]].filter(([key, n]) => {
    const x = sets[1].get(key) ?? 0, y = sets[2].get(key) ?? 0
    return Math.max(n, x, y) > 1 && (n !== x || n !== y)
  }).map(([k]) => k))
}

export function plan(v: Region, work: Work, lines: boolean): Part[] {
  const [base, a, b] = v
  const x = link(keys(base), keys(a), work), y = link(keys(base), keys(b), work)
  const repeats = repeated(v)
  let pos: Three<number> = [0, 0, 0]
  const result: Part[] = []
  for (let i = 0; i <= base.length; i++) {
    const j = x[i] ?? a.length, k = y[i] ?? b.length
    const r = base[i], u = a[j], w = b[k]
    if (r && (!u || !w || r.text !== u.text || r.text !== w.text || repeats.has(r.key))) continue
    const at = [i, j, k]
    if (at.some((n, s) => n !== pos[s])) {
      const seg = each(v, (list, s) => list.slice(pos[s], at[s]))
      const side = identical(seg)
      const literal = seg.map(rows => rows.some(row => row.literal))
      const block = lines || literal[0] || (literal[1] && literal[2]) || seg.some(rows => rows.some(q => q.unsafe))
      if (side && (block || !seg[0].length)) result.push(slot(seg, seg[side]))
      else if (block || repeated(seg).size) result.push(ask(seg))
      else for (const part of changes(seg, work, v.every(s => s.length === 1))) result.push(part)
    }
    if (r && u && w) {
      tie([r, u, w])
      result.push(slot([[r], [u], [w]], [r]))
    }
    pos = [i + 1, j + 1, k + 1]
  }
  return result
}
