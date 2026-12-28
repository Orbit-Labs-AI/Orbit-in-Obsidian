import { parse } from "../markdown/parser.ts"
import { type Draft, type Three, type Kind, type Work, each, newline } from "./types.ts"
import { count, raw, read, recount, type Part, type Row } from "./rows.ts"
import { plan } from "./plan.ts"
import { preserve, space } from "./keep.ts"

function narrow([b, a, t]: Three<string>, work: Work, note: boolean) {
  const limit = Math.min(b.length, a.length, t.length)
  function common(n: number, prefix: boolean) {
    let lo = 0, hi = n + 1
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      work.steps++
      const hit = prefix ? a.startsWith(b.slice(0, mid)) && t.startsWith(b.slice(0, mid))
        : a.endsWith(b.slice(-mid)) && t.endsWith(b.slice(-mid))
      if (hit) lo = mid
      else hi = mid
    }
    return lo
  }
  const start = b.slice(0, common(limit, true)).lastIndexOf("\n") + 1
  const end = b.indexOf("\n", b.length - common(limit - start, false))
  const tail = end < 0 ? 0 : b.length - end - 1
  const rows = each([b, a, t], s => s.slice(start, s.length - tail))
  if (note) {
    const prefix = b.slice(0, start)
    if (/^[ \t>\d.)*+-]*<[a-z!?/]/im.test(prefix)) return null
    const last = Math.max(...["```", "~~~", "$$", "%%"].map(mark => prefix.lastIndexOf(mark)))
    if (last >= 0) {
      const proof = prefix.slice(0, prefix.indexOf("\n", last) + 1)
      work.steps += proof.split("\n").length
      if (parse(proof).issues.some(i => i.kind.startsWith("unclosed"))) return null
    }
  }
  return rows.every(s => s.trim() && !s.trimEnd().includes("\n") && !/^[ \t>#+*<~-]|^\d+[.)]|^(?:```|\$\$|%%)/.test(s)) ?
    { start, rows, tail: b.slice(b.length - tail) } : null
}

function guard(parts: Part[]) {
  const empty = (p: Part) => p.v.flat().every(r => !r.text.trim())
  const missing = (p: Part) => !p.v[1].length ? 1 : !p.v[2].length ? 2 : 0
  const hold = (p: Part) => { p.rows = p.v[1]; p.clash = true }
  for (const [n, p] of parts.entries()) {
    const prev = parts[n - 1]
    if (!prev) continue
    if (missing(p) && missing(p) === missing(prev)) {
      if (p.clash && empty(prev)) hold(prev)
      if (prev.clash && empty(p)) hold(p)
    }
    if (!p.clash && (p.v[0].length || !p.rows.some(r => r.kind === "-"))) continue
    let i = n - 1
    while (i && empty(parts[i]!)) i--
    const before = parts[i]!
    if (!(before.clash && p.clash && (p.held || before.held))) {
      while (i >= 0 && !parts[i]!.rows.length && !p.rows.every(r => parts[i]!.v[r.side]!.some(q => q.kind && q.rank < r.rank))) i--
      if (i < 0 || parts[i]!.rows.length || !p.rows.length) continue
    }
    for (; i <= n; i++) hold(parts[i]!)
  }
}

function render(parts: Part[], nl: boolean, byLine: boolean): Draft {
  const rows = parts.flatMap(p => p.rows)
  const changes = byLine ? new Map<Row, string>() : space(rows, new Set(parts.flatMap(p => p.clash ? p.rows : [])))
  recount(rows)
  const conflicts: Draft["conflicts"] = []
  let text = ""
  for (const p of parts) {
    const from = text.length
    let after = ""
    for (const r of p.rows) {
      text += after
      const edit = changes.get(r)
      if (edit !== "") text += r.text
      after = edit ?? ""
    }
    if (p.clash) {
      const [base, ours, theirs] = each(p.v, raw), last = conflicts.at(-1)
      if (last && last.to === from) {
        last.to = text.length
        last.base += base
        last.ours += ours
        last.theirs += theirs
      } else conflicts.push({ kind: "text", from, to: text.length, base, ours, theirs })
    }
    text += after
  }
  if (!nl && text.endsWith("\n")) text = text.slice(0, -1)
  for (const c of conflicts) {
    c.from = Math.min(text.length, c.from)
    c.to = Math.min(text.length, c.to)
  }
  return { text, conflicts }
}

export function mergeText(input: Three<string>, kind: Kind, work: Work): Draft {
  const [base, a] = input, note = kind === "note", byLine = kind === "lines"
  const window = base.length > 8192 ? narrow(input, work, note) : null
  const v = each(window?.rows ?? input, (s, side) => read(s, side, note))
  if (note) count(v)
  const parts = plan(v, work, byLine)
  preserve(parts, byLine)
  guard(parts)
  const result = render(parts, work.local && !a || newline(window?.rows ?? input, work), byLine)
  if (window) {
    result.text = base.slice(0, window.start) + result.text + window.tail
    for (const c of result.conflicts) { c.from += window.start; c.to += window.start }
  }
  return result
}
