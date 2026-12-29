import { word } from "./align.ts"
import type { Three, Work } from "./types.ts"

type Piece = { from: number; to: number; v: Three<string> }
type Change = { from: number; to: number; low: number; high: number }
const LEAF = 2048

function same(a: string, b: string, i: number, j: number, limit: number, back: boolean, work: Work) {
  let lo = 0, step = 64
  const equal = (n: number) => {
    work.steps++
    return back ? a.startsWith(b.slice(j - n, j - lo), i - n) : a.startsWith(b.slice(j + lo, j + n), i + lo)
  }
  while (lo < limit) {
    const n = Math.min(limit, lo + step)
    if (equal(n)) { lo = n; step *= 2 }
    else if (step === 1) break
    else step = Math.max(1, step >> 2)
  }
  return lo
}

function changes(a: string, b: string, work: Work): Change[] {
  const out: Change[] = [], todo: Change[] = [{ from: 0, to: a.length, low: 0, high: b.length }]
  const start = (n: number) => n && a[n - 1] !== "\n" ? a.lastIndexOf("\n", n - 1) + 1 : n
  while (todo.length) {
    let { from, to, low, high } = todo.pop()!
    const head = from + same(a, b, from, low, Math.min(to - from, high - low), false, work)
    const first = head === to && low + head - from === high ? head : Math.max(from, start(head))
    low += first - from
    from = first
    let tail = same(a, b, to, high, Math.min(to - from, high - low), true, work)
    if (tail && !(to - tail === from && high - tail === low)) {
      const p = a[to - tail - 1] === "\n" && b[high - tail - 1] === "\n" ? to - tail : a.indexOf("\n", to - tail) + 1
      tail = p && p <= to ? to - p : 0
    }
    to -= tail
    high -= tail
    if (from === to && low === high) continue
    let split = false
    if (Math.min(to - from, high - low) > LEAF) {
      for (let n = 1; n < 16; n++) {
        const i = start(from + Math.floor((to - from) * ((n * 7) % 16) / 16))
        const end = a.indexOf("\n", i) + 1
        if (end > to || end - i < 8) continue
        const line = a.slice(i, end)
        work.steps++
        const segment = b.slice(low, high), j = segment.indexOf(line)
        if (j < 0 || j !== segment.lastIndexOf(line) || (j && segment[j - 1] !== "\n")) continue
        todo.push({ from: end, to, low: low + j + line.length, high }, { from, to: i, low, high: low + j })
        split = true
        break
      }
    }
    if (!split) out.push({ from, to, low, high })
  }
  return out
}

const marked = /^(?:[ \t>|<+*=~`$%-]|\d+[.)])|\|/
const literal = /^[ \t>]*(?:(?:[-+*]|\d+[.)])[ \t]+)*(`{3,}|~{3,})[^\n]*(?:\n(?![ \t>]*\1)[^\n]*)*(?:\n[^\n]*)?|\$\$[^$]*(?:\$(?!\$)[^$]*)*(?:\$\$|(?![\s\S]))|%%[\s\S]*?(?:%%|(?![\s\S]))|<!--[\s\S]*?(?:-->|(?![\s\S]))|<(pre|script|style|textarea)\b[\s\S]*?(?:<\/\2>|(?![\s\S]))|<\?[\s\S]*?(?:\?>|(?![\s\S]))|<!\[CDATA\[[\s\S]*?(?:\]\]>|(?![\s\S]))|^[ \t>]*<[a-z!/][^\n]*(?:\n[^\n]+)*/gim

export function cut(v: Three<string>, note: boolean, work: Work): Piece[] {
  const base = v[0], lists = [changes(base, v[1], work), changes(base, v[2], work)] as const
  const all = [...lists[0], ...lists[1]].sort((p, q) => p.from - q.from || p.to - q.to)
  const spans: [number, number][] = []
  if (note) for (const m of base.matchAll(literal)) if (m[0].includes("\n")) { work.steps++; spans.push([base.lastIndexOf("\n", m.index - 1) + 1, m.index + m[0].length]) }
  const inside = (p: number) => {
    let lo = 0, hi = spans.length
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (spans[mid]![1] <= p) lo = mid + 1; else hi = mid }
    return spans[lo] && spans[lo]![0] < p ? spans[lo]! : null
  }
  const border = (p: number, ahead = false) => {
    if (!p || (ahead && p >= base.length)) return true
    work.steps++
    const above = p > 1 ? base.slice(base.lastIndexOf("\n", p - 2) + 1, p) : base.slice(0, p), end = base.indexOf("\n", p)
    const below = p < base.length ? base.slice(p, end < 0 ? base.length : end) : "end"
    const plain = (s: string) => word(s) && (!note || !marked.test(s))
    return !inside(p) && (note && /^#{1,6}[ \t]/.test(below) || plain(below) && (!above.trim() || plain(above)))
  }
  const back = (p: number) => {
    while (!border(p)) p = inside(p)?.[0] ?? (p > 1 ? base.lastIndexOf("\n", p - 2) + 1 : 0)
    return p
  }
  const ahead = (p: number) => {
    while (!border(p, true)) { const n = base.indexOf("\n", inside(p)?.[1] ?? p); p = n < 0 ? base.length : n + 1 }
    return p
  }
  const out: [number, number][] = []
  for (const { from, to } of all) {
    const last = out.at(-1)
    if (last && from <= last[1]) { if (to > last[1]) last[1] = ahead(to); continue }
    const low = back(from)
    if (last && low <= last[1]) last[1] = ahead(to)
    else out.push([low, ahead(to)])
  }
  const shift = [0, 0], next = [0, 0]
  const map = (s: 0 | 1, p: number, closing: boolean) => {
    const list = lists[s]
    while (next[s]! < list.length && (closing ? list[next[s]!]!.to <= p : list[next[s]!]!.to < p)) {
      const c = list[next[s]!]!
      shift[s] = c.high - c.to
      next[s]!++
    }
    return p + shift[s]!
  }
  return out.map(([from, to]) => {
    const a = map(0, from, false), t = map(1, from, false)
    return { from, to, v: [base.slice(from, to), v[1].slice(a, map(0, to, true)), v[2].slice(t, map(1, to, true))] }
  })
}
