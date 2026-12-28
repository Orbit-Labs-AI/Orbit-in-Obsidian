import { each, pick, style, type Clash, type Draft, type Kind, type Result, type Three, type Versions, type Work } from "./types.ts"
import { context } from "./tasks.ts"
import { structured, jsonChoice } from "./json.ts"
import { header } from "./note.ts"
import { mergeText } from "./text.ts"
import { words } from "./align.ts"
import { uncount } from "./rows.ts"
export type { Kind, Versions, Result, Clash } from "./types.ts"

function places(s: string, c: Clash) {
  const hits = new Set<number>()
  for (const q of [c.quote, c.ours, c.theirs, c.base]) {
    const key = c.prefix + q + c.suffix
    if (key) for (let i = s.indexOf(key); i >= 0; i = s.indexOf(key, i + 1)) hits.add(i)
  }
  return [...hits].sort((a, b) => a - b)
}

export function apply(text: string, clash: Clash, choice: "ours" | "theirs" | "base") {
  if (clash.reason === "managed") return null
  const { prefix, quote, suffix } = clash, value = clash[choice]
  if (clash.kind === "json" && clash.pointer) return jsonChoice(text, clash, value)
  const needle = prefix + quote + suffix
  let at = text.indexOf(needle)
  if (clash.repeat) {
    const hits = places(text, clash)
    const [index, count] = clash.repeat
    at = hits[index] ?? -1
    if (at < 0 || hits.length !== count || !text.startsWith(needle, at)) return null
  } else if (at < 0 || at !== text.lastIndexOf(needle)) return null
  const start = at + prefix.length
  return text.slice(0, start) + value + text.slice(start + quote.length)
}

export function locate(text: string, from: number, to: number, left = 0, right = text.length) {
  return { from, to, quote: text.slice(from, to), prefix: text.slice(Math.max(left, from - 64), from),
    suffix: text.slice(to, Math.min(right, to + 64)), line: text.slice(0, from).split("\n").length - 1 }
}

function body(v: Three<string>, kind: Kind, work: Work): Draft | null {
  if (kind === "json" || kind === "canvas") return structured(v, work)
  if (kind === "note" && v.some(s => s.startsWith("---"))) {
    const h = header(v, work)
    if (!h) return null
    const rest = mergeText(h.body, kind, work), n = h.text.length
    return { text: h.text + rest.text, conflicts: [...h.conflicts, ...rest.conflicts.map(c => ({ ...c, from: c.from + n, to: c.to + n }))] }
  }
  return mergeText(v, kind, work)
}

const clean = (v: string) => v.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
const covers = (a: string, b: string) => {
  if (a.startsWith(b.trimEnd()) || a.endsWith(b)) return true
  const rows = b.split("\n").map(uncount)
  let i = 0
  for (const s of a.split("\n")) if (rows[i] === uncount(s)) i++
  return i === rows.length
}

export const merge = (kind: Kind, input: Versions) => run(kind, input, false)
export const preview = (kind: Kind, input: Versions) => run(kind, input, true)

function run(kind: Kind, { base, ours, theirs, unrelated, tasks }: Versions, local: boolean, verify = !local): Result {
  const work = { steps: 0, local }
  let origin: Result["origin"] = base === null ? "missing" : unrelated ? "unrelated" : "given"
  const done = (text: string, clashes: Clash[] = []): Result => ({ text, clashes, origin, steps: work.steps })
  const side = pick(base, ours, theirs)
  if (side && (!unrelated || ours === theirs)) return done(side === 1 ? ours : theirs)
  const swap = !local && theirs < ours, first = swap ? theirs : ours, second = swap ? ours : theirs
  const hold = (reason: Clash["reason"]) => done(first, [{ ...locate(first, 0, first.length), base: base ?? "",
    ours, theirs, kind: "text", reason }])
  const json = kind === "json" || kind === "canvas"
  const raw: Three<string> = [base ?? "", first, second], v = each(raw, clean)
  if (!json && !local && origin === "given" && v[1] && v[2] &&
      (v[1].startsWith(v[2].trimEnd()) || v[2].startsWith(v[1].trimEnd()))) {
    const longer = v[1].length > v[2].length
    if (!v[0]) return done(longer ? first : second)
    const old = new Set(words(v[0])), shared = new Set(words(longer ? v[2] : v[1]).filter(s => old.has(s)))
    if (shared.size < 2 && [...shared].every(s => /^\p{Script=Han}$/u.test(s))) origin = "unrelated"
  }
  if (origin !== "given") {
    if (!json && covers(v[1], v[2])) return done(first)
    if (!json && covers(v[2], v[1])) return done(second)
    return hold(origin)
  }
  const managed = kind === "note" && v.some(s => s.includes("<!-- orbit-tasks:"))
  const draft = managed ? tasks?.codec.mergeTaskNotes(...v, context(tasks.path, work, rows => body(rows, kind, work))) : body(v, kind, work)
  if (!draft) return hold(managed ? "managed" : "unsafe")
  const bom = style(raw, work, s => s.startsWith("\uFEFF")) ? "\uFEFF" : "", cr = style(raw, work, s => s.includes("\r\n"))
  const show = (s: string) => cr ? s.replaceAll("\n", "\r\n") : s
  const text = bom + show(draft.text)
  if (!verify && !local) return done(text)
  if (verify && !managed && text !== ours && text !== theirs) for (const side of [first, second]) {
    const replay = run(kind, { base, ours: text, theirs: side }, false, false)
    work.steps += replay.steps
    if (replay.text !== text) return hold("unsafe")
  }
  const at = (n: number) => bom.length + (cr ? show(draft.text.slice(0, n)).length : n)
  return done(text, draft.conflicts.map((c, i, all) => {
    const pos = locate(text, at(c.from), at(c.to), at(all[i - 1]?.to ?? 0), at(all[i + 1]?.from ?? draft.text.length))
    if (c.kind === "json") pos.quote = local || (c.ours && (!c.theirs || c.ours < c.theirs)) ? c.ours : c.theirs
    const a = local ? pos.quote : show(c.ours), b = show(c.theirs)
    const clash: Clash = { ...c, ...pos, base: local ? c.base : show(c.base), ours: swap ? b : a, theirs: swap ? a : b, reason: managed ? "managed" : !a || !b ? "deletion" : "changed" }
    if (!json && all.length > 1) {
      const hits = places(text, clash)
      if (hits.length > 1) clash.repeat = [hits.indexOf(pos.from - pos.prefix.length), hits.length]
    }
    return clash
  }))
}
