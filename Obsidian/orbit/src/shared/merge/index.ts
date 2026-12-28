import { each, pick, type Clash, type Draft, type Kind, type Result, type Three, type Versions, type Work } from "./types.ts"
import { context } from "./tasks.ts"
import { structured, jsonChoice } from "./json.ts"
import { header } from "./note.ts"
import { mergeText } from "./text.ts"
import { words } from "./align.ts"
import { uncount } from "./rows.ts"
export type { Kind, Versions, Result, Clash } from "./types.ts"

export function apply(text: string, clash: Clash, choice: "ours" | "theirs" | "base") {
  if (clash.reason === "managed") return null
  const { prefix, quote, suffix } = clash, value = clash[choice]
  if (clash.kind === "json" && clash.pointer) return jsonChoice(text, clash, value)
  const needle = prefix + quote + suffix
  const at = text.indexOf(needle)
  if (at < 0 || at !== text.lastIndexOf(needle) || (!quote && !needle && text)) return null
  const start = at + prefix.length
  return text.slice(0, start) + value + text.slice(start + quote.length)
}

export function locate(text: string, from: number, to: number) {
  return { from, to, quote: text.slice(from, to), prefix: text.slice(Math.max(0, from - 64), from),
    suffix: text.slice(to, to + 64), line: text.slice(0, from).split("\n").length - 1 }
}

function body(v: Three<string>, kind: Kind, work: Work): Draft | null {
  if (kind === "json" || kind === "canvas") return structured(v, work)
  if (kind === "note" && v.some(s => s.startsWith("---"))) {
    const h = header(v, work)
    if (!h) return null
    const rest = mergeText(h.body, kind, work)
    const n = h.text.length
    return { text: h.text + rest.text, conflicts: [...h.conflicts, ...rest.conflicts.map(c => ({ ...c, from: c.from + n, to: c.to + n }))] }
  }
  return mergeText(v, kind, work)
}

const clean = (v: string) => v.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
const covers = (a: string, b: string) => {
  if (a.startsWith(b.trimEnd()) || a.endsWith(b)) return true
  const left = a.split("\n").map(uncount), right = b.split("\n").map(uncount)
  let i = 0
  for (const s of left) if (right[i] === s) i++
  return i === right.length
}

export function merge(kind: Kind, input: Versions): Result {
  return run(kind, input, false)
}

export function preview(kind: Kind, input: Versions): Result {
  return run(kind, input, true)
}

function run(kind: Kind, { base, ours, theirs, unrelated, tasks }: Versions, local: boolean): Result {
  const work = { steps: 0, local }
  let origin: Result["origin"] = base === null ? "missing" : unrelated ? "unrelated" : "given"
  const done = (text: string, clashes: Clash[] = []): Result => ({ text, clashes, origin, steps: work.steps })
  const side = pick(base, ours, theirs)
  if (side && (!unrelated || ours === theirs)) return done(side === 1 ? ours : theirs)
  const swap = !local && theirs < ours, first = swap ? theirs : ours, second = swap ? ours : theirs
  const hold = (reason: Clash["reason"]) => done(first, [{ ...locate(first, 0, first.length), base: base ?? "",
    ours, theirs, kind: "text", reason }])
  const json = kind === "json" || kind === "canvas"
  const v = each([base ?? "", first, second], clean)
  if (!json && !local && origin === "given" && v[1] && v[2] &&
      (v[1].startsWith(v[2].trimEnd()) || v[2].startsWith(v[1].trimEnd()))) {
    const old = new Set(words(v[0]))
    if (!words(v[1] + "\n" + v[2]).some(s => old.has(s))) origin = "unrelated"
  }
  if (origin !== "given") {
    if (!json && covers(v[1], v[2])) return done(first)
    if (!json && covers(v[2], v[1])) return done(second)
    return hold(origin)
  }
  const managed = kind === "note" && v.some(s => s.includes("<!-- orbit-tasks:"))
  const draft = managed ? tasks?.codec.mergeTaskNotes(...v, context(tasks.path, work, rows => body(rows, kind, work))) : body(v, kind, work)
  if (!draft) return hold(managed ? "managed" : "unsafe")
  const bom = first.startsWith("\uFEFF") ? "\uFEFF" : "", cr = first.includes("\r\n")
  const show = (s: string) => cr ? s.replaceAll("\n", "\r\n") : s
  const text = bom + show(draft.text)
  const at = (n: number) => bom.length + (cr ? show(draft.text.slice(0, n)).length : n)
  return done(text, draft.conflicts.map(c => {
    const pos = locate(text, at(c.from), at(c.to))
    if (c.kind === "json") pos.quote = local || (c.ours && (!c.theirs || c.ours < c.theirs)) ? c.ours : c.theirs
    const a = c.pointer ? c.ours : show(c.ours), b = c.pointer ? c.theirs : show(c.theirs)
    return { ...c, ...pos, ours: swap ? b : a, theirs: swap ? a : b, reason: managed ? "managed" : c.reason ?? (!a || !b ? "deletion" : "changed") }
  }))
}
