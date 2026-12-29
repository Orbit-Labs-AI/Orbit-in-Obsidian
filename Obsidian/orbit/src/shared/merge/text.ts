import { word } from "./align.ts"
import { cut } from "./cut.ts"
import { type Draft, type Three, type Kind, type Work, each, newline } from "./types.ts"
import { count, raw, read, recount, type Part, type Row } from "./rows.ts"
import { plan } from "./plan.ts"
import { moves } from "./moves.ts"
import { footnotes } from "./footnotes.ts"
import { preserve, space } from "./keep.ts"

function guard(parts: Part[]) {
  const empty = (p: Part) => p.v.flat().every(r => !word(r.text))
  const missing = (p: Part) => !p.v[1].length || !p.v[2].length
  const hold = (p: Part) => { p.rows = p.v[1].length ? p.v[1] : p.v[2]; p.clash = true }
  for (const [n, p] of parts.entries()) {
    const prev = parts[n - 1]
    if (!prev) continue
    if (p.clash && missing(prev) && empty(prev)) hold(prev)
    if (prev.clash && missing(p) && empty(p)) {
      p.rows = p.v[prev.rows === prev.v[2] ? 2 : 1]
      p.clash = true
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

function render(parts: Part[], byLine: boolean, ending: "continued" | "newline" | "no-newline"): Draft {
  const rows = parts.flatMap(p => p.rows)
  const changes = byLine ? new Map<Row, string>() : space(rows, new Set(parts.flatMap(p => p.clash ? p.rows : [])), ending !== "continued")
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
  if (ending === "no-newline" && text.endsWith("\n")) text = text.slice(0, -1)
  for (const c of conflicts) {
    c.from = Math.min(text.length, c.from)
    c.to = Math.min(text.length, c.to)
  }
  return { text, conflicts }
}

export function mergeText(input: Three<string>, kind: Kind, work: Work): Draft {
  const base = input[0], note = kind === "note", byLine = kind === "lines"
  const conflicts: Draft["conflicts"] = []
  let text = "", from = 0
  const pieces = cut(note ? footnotes(input, work) : input, note, work)
  const sets = byLine ? [] : moves(pieces, note, work)
  for (const [i, piece] of pieces.entries()) {
    const v = sets[i] ?? each(piece.v, (s, side) => read(s, side, note))
    if (note) count(v)
    const parts = plan(v, work, byLine)
    preserve(parts, byLine)
    guard(parts)
    const ending = piece.to < base.length ? "continued" : newline(input) ? "newline" : "no-newline"
    const draft = render(parts, byLine, ending)
    text += base.slice(from, piece.from)
    for (const c of draft.conflicts) conflicts.push({ ...c, from: c.from + text.length, to: c.to + text.length })
    text += draft.text
    from = piece.to
  }
  return { text: text + base.slice(from), conflicts }
}
