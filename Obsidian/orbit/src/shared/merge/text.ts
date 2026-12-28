import { type Draft, type Three, type Kind, type Work, each } from "./types.ts"
import { count, raw, read, recount, type Part, type Row } from "./rows.ts"
import { plan } from "./plan.ts"
import { preserve, space } from "./keep.ts"

function narrow([b, a, t]: Three<string>, work: Work) {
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
  const start = b.lastIndexOf("\n", common(limit, true) - 1) + 1
  const end = b.indexOf("\n", b.length - common(limit - start, false))
  const tail = end < 0 ? 0 : b.length - end - 1
  const rows = each([b, a, t], s => s.slice(start, s.length - tail))
  return rows.every(s => s.trim() && !s.trimEnd().includes("\n") && !/^[ \t>#+*-]|^\d+[.)]/.test(s)) ?
    { start, rows, tail: b.slice(b.length - tail) } : null
}

function guard(parts: Part[]) {
  const out: Part[] = []
  const empty = (p: Part) => p.v.flat().every(r => !r.text.trim())
  const missing = (p: Part) => !p.v[1].length ? 1 : !p.v[2].length ? 2 : 0
  for (const p of parts) {
    const prev = out.at(-1), s = missing(p)
    if (prev && s && s === missing(prev) && (empty(p) && prev.clash || empty(prev) && p.clash)) {
      const gap = empty(p) ? p : prev
      gap.rows = gap.v[1]
      gap.clash = true
    }
    if (p.clash || p.rows.some(r => r.kind === "-" && !p.v[0].length)) {
      let i = out.length
      while (i && empty(out[i - 1]!)) i--
      const before = out[i - 1]
      const orphan = (b: Part) => p.rows.some(r => b.v[r.side]!.some(q => q.kind && q.rank < r.rank))
      while (i && !out[i - 1]!.rows.length && !orphan(out[i - 1]!)) i--
      if (before && p.clash && before.clash && (p.held || before.held) ||
          i && !out[i - 1]!.rows.length && orphan(out[i - 1]!)) {
        for (const gap of [...out.slice(i - 1), p]) { gap.rows = gap.v[1]; gap.clash = true }
      }
    }
    out.push(p)
  }
}

function render(parts: Part[], nl: boolean, byLine: boolean, local: boolean): Draft {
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
    if (local) c.ours = text.slice(c.from, c.to)
  }
  return { text, conflicts }
}

export function mergeText(input: Three<string>, kind: Kind, work: Work): Draft {
  const [base, a] = input, note = kind === "note", byLine = kind === "lines"
  const window = base.length > 8192 && (!note || !input.some(s => /[`~$<|]/.test(s))) ? narrow(input, work) : null
  const v = each(window?.rows ?? input, (s, side) => read(s, side, note))
  if (note) count(v)
  const parts = plan(v, work, byLine)
  preserve(parts, byLine)
  guard(parts)
  const result = render(parts, !a || (window?.rows[1] ?? a).endsWith("\n"), byLine, work.local)
  if (window) {
    result.text = base.slice(0, window.start) + result.text + window.tail
    for (const c of result.conflicts) { c.from += window.start; c.to += window.start }
  }
  return result
}
