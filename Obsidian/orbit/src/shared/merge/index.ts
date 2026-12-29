import { each, pick, style, type Clash, type Draft, type Kind, type Result, type Three, type Versions, type Work } from "./types.ts"
import { context } from "./old/tasks.ts"
import { structured, jsonChoice } from "./json.ts"
import { header } from "./note.ts"
import { mergeText } from "./text.ts"
import { words } from "./align.ts"
import { uncount } from "./rows.ts"
export type { Kind, Versions, Result, Clash } from "./types.ts"

function places(s: string, c: Clash, values = [c.quote, c.ours, c.theirs, c.base]) {
  const hits = new Set<number>()
  for (const q of values) {
    const key = c.prefix + q + c.suffix
    if (key) for (let i = s.indexOf(key); i >= 0; i = s.indexOf(key, i + 1)) hits.add(i)
  }
  return [...hits].sort((a, b) => a - b)
}

export function reviewedPassage(text: string, clash: Clash, both?: string) {
  if (clash.reason === "managed") return null
  const { prefix, suffix, repeat } = clash
  const values = [...new Set([clash.quote, clash.ours, clash.theirs, clash.base, ...(both ? [both] : [])])]
  if (clash.kind === "json") {
    if (!clash.pointer) return null
    for (const quote of values) {
      if (jsonChoice(text, { ...clash, quote }, quote) !== null) return { quote, from: 0 }
    }
    return null
  }
  if (!prefix && !suffix && !repeat) return values.includes(text) ? { quote: text, from: 0 } : null
  const hits = places(text, clash, values)
  const [index, count] = repeat ?? [0, 1]
  const at = hits[index]
  if (hits.length !== count || at === undefined) return null
  const matched = values.filter(q => text.startsWith(prefix + q + suffix, at))
  return matched.length === 1 ? { quote: matched[0]!, from: at + prefix.length } : null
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
  const quote = text.slice(from, to)
  let prefix = text.slice(Math.max(left, from - 64), from), suffix = text.slice(to, Math.min(right, to + 64))
  if (!left && right === text.length && quote && text.indexOf(quote) === text.lastIndexOf(quote)) {
    prefix = prefix.replace(/^.*\n(?=\r?\n)/s, "")
    suffix = suffix.replace(/((?:^|\n)\r?\n).*/s, "$1")
  }
  return { from, to, quote, prefix, suffix, line: text.slice(0, from).split("\n").length - 1 }
}

function body(v: Three<string>, kind: Kind, work: Work): Draft | null {
  if (kind === "json" || kind === "canvas") return structured(v, work)
  if (kind === "note" && v.some(s => s.startsWith("---"))) {
    const h = header(v)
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

export function merge(kind: Kind, { base, ours, theirs, unrelated, tasks }: Versions): Result {
  const work = { steps: 0 }
  let origin: Result["origin"] = base === null ? "missing" : unrelated ? "unrelated" : "given"
  const done = (text: string, clashes: Clash[] = []): Result => ({ text, clashes, origin, steps: work.steps })
  const side = pick(base, ours, theirs)
  if (side && (!unrelated || ours === theirs)) return done(side === 1 ? ours : theirs)
  const swap = theirs < ours, first = swap ? theirs : ours, second = swap ? ours : theirs
  const hold = (reason: Clash["reason"]) => done(first, [{ ...locate(first, 0, first.length), base: base ?? "",
    ours, theirs, kind: "text", reason }])
  const json = kind === "json" || kind === "canvas"
  const raw: Three<string> = [base ?? "", first, second], v = each(raw, clean)
  const [original, a, b] = v, longer = a.length > b.length
  const [short, long] = longer ? [b, a] : [a, b]
  if (!json && origin === "given" && short && long.startsWith(short.trimEnd())) {
    if (!original) return done(longer ? first : second)
    if (!long.includes(original.trimEnd())) {
      const old = new Set(words(original)), shared = new Set(words(short).filter(s => old.has(s)))
      if (shared.size < 2 && [...shared].every(s => /^\p{Script=Han}$/u.test(s))) origin = "unrelated"
    }
  }
  if (origin !== "given") {
    if (!json && covers(a, b)) return done(first)
    if (!json && covers(b, a)) return done(second)
    return hold(origin)
  }
  const managed = !!tasks && kind === "note" && v.some(s => s.includes("<!-- orbit-tasks:"))
  const draft = managed ? tasks?.codec.mergeTaskNotes(...v, context(tasks.path, work, rows => body(rows, kind, work))) : body(v, kind, work)
  if (!draft) return hold(managed ? "managed" : "unsafe")
  const bom = style(raw, s => s.startsWith("\uFEFF")) ? "\uFEFF" : "", cr = style(raw, s => s.includes("\r\n"))
  const show = (s: string) => cr ? s.replaceAll("\n", "\r\n") : s
  const text = bom + show(draft.text)
  const at = (n: number) => bom.length + (cr ? show(draft.text.slice(0, n)).length : n)
  return done(text, draft.conflicts.map((c, i, all) => {
    const pos = locate(text, at(c.from), at(c.to), at(all[i - 1]?.to ?? 0), at(all[i + 1]?.from ?? draft.text.length))
    if (c.kind === "json") pos.quote = (c.ours && (!c.theirs || c.ours < c.theirs)) ? c.ours : c.theirs
    const a = show(c.ours), b = show(c.theirs)
    const clash: Clash = { ...c, ...pos, base: show(c.base), ours: swap ? b : a, theirs: swap ? a : b, reason: managed ? "managed" : !a || !b ? "deletion" : "changed" }
    if (!json && all.length > 1) {
      const hits = places(text, clash)
      if (hits.length > 1) clash.repeat = [hits.indexOf(pos.from - pos.prefix.length), hits.length]
    }
    return clash
  }))
}
