import { isDay } from "../day.ts"
import { banner, verdict } from "./old/review.ts"
import { parse } from "../markdown/parser.ts"
import { each, pick, newline, ordered, type Dispute, type Three } from "./types.ts"

const sets = new Set("tags tag aliases alias cssclasses cssclass author agent reviewer types orbit_reviewers orbit_assignees orbit_editors orbit_notify_senders sources orbit_related".split(" "))
const latest = /^(updated|modified|last_?modified|lastmod|date_?modified|date_?updated|updated_?at|modified_?at|mtime)$/i
const value = (s: string) => s.slice(s.indexOf(":") + 1).trim()
function time(raw: string) {
  const d = value(raw).replace(/^(["'])(.*)\1$/, "$2")
  return isDay(d.slice(0, 10)) && /^(T[\d:.]+Z)?$/.test(d.slice(10)) ? Date.parse(d) : NaN
}

function unquote(raw: string) {
  const s = raw.trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const parsed = JSON.parse(s)
      return typeof parsed === "string" ? parsed.trim() : null
    } catch { return null }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return /^'(?:[^']|'')*'$/.test(s) ? s.slice(1, -1).replaceAll("''", "'").trim() : null
  }
  return /["']/.test(s) ? null : s
}

function splitFlow(content: string) {
  const parts: string[] = []
  let start = 0, quote = ""
  for (let i = 0; i < content.length; i++) {
    const ch = content[i]!
    if (quote) {
      if (quote === '"' && ch === "\\") { i++; continue }
      if (quote === "'" && ch === "'" && content[i + 1] === "'") { i++; continue }
      if (ch === quote) quote = ""
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === ",") {
      parts.push(content.slice(start, i))
      start = i + 1
    }
  }
  if (quote) return null
  parts.push(content.slice(start))
  return parts
}

function items(raw = "", quoted = false) {
  const v = value(raw)
  if (!quoted && /["']/.test(v)) return null
  const flow = v.startsWith("[") && v.endsWith("]")
  const content = flow ? v.slice(1, -1).trim() : v
  if (!content) return []
  const parts = flow ? (quoted ? splitFlow(content) : content.split(",")) : content.startsWith("- ") ? content.slice(2).split(/\n[ \t]*- /) : [content]
  if (!parts) return null
  const names = parts.map(p => quoted ? unquote(p) : p.trim())
  return names.every((s): s is string => s !== null && /^[\p{L}\p{N}_][\p{L}\p{N}\p{M}_. /+-]*$/u.test(s)) ? names : null
}

function union(base?: string, a?: string, b?: string) {
  const old = items(base), x = items(a), y = items(b)
  if (!old || !x || !y) return null
  const before = new Set(old), left = new Set(x), right = new Set(y)
  const out = [...ordered(before, left, right)].filter(k => !before.has(k) || left.has(k) && right.has(k))
  if (!out.length && (!a || !b)) return
  const model = base ?? a ?? b!, head = model.slice(0, model.indexOf(":") + 1)
  return head + (out.length && !value(model).startsWith("[") ? "\n  - " + out.join("\n  - ") : " [" + out.join(", ") + "]")
}

function page(s: string) {
  const hasBanner = s.includes("|orbit-review-")
  const end = !hasBanner && s.startsWith("---") ? /\n---[ \t]*(?=\n|$)/.exec(s) : null
  const tree = s.startsWith("---") ? parse(end ? s.slice(0, end.index + end[0].length) : s) : null, props = tree?.properties
  const fields = new Map<string, string>()
  if (!tree || !props) return { fields, body: s }
  let cursor = props.body.from, duplicate = false
  for (const { key, from, to } of props.keys) {
    if (fields.has(key)) duplicate = true
    if (from > cursor) fields.set("\n" + key, s.slice(cursor, from - 1))
    fields.set(key, s.slice(from, to))
    cursor = to + 1
  }
  if (cursor < props.body.to) fields.set("\n\n", s.slice(cursor, props.body.to - 1))
  const review = hasBanner && !(fields.has("orbit_reviewers") && value(fields.get("origin") ?? "") === "agent")
    ? banner(s, tree, items(fields.get("Reviewer") ?? fields.get("orbit_reviewers"), true)) : undefined
  return { fields, body: s.slice(props.to + 1), review, props, duplicate }
}

export function header(input: Three<string>) {
  const pages = each(input, page)
  const conflicts: Dispute[] = []
  if (pages.some(p => p.duplicate)) {
    const body = each(pages, p => p.body)
    const headers = each(input, (s, i) => s.slice(0, s.length - body[i]!.length))
    const [base, ours, theirs] = headers, side = pick(...headers)
    const text = side ? headers[side] : ours && (!theirs || ours < theirs) ? ours : theirs
    if (!side) conflicts.push({ kind: "frontmatter", base, ours, theirs, from: 0, to: text.length })
    return { text, body, conflicts }
  }
  verdict(pages)
  const [base, a, b] = each(pages, p => p.fields)
  let text = "---\n"
  const keys = ordered(base.keys(), a.keys(), b.keys())
  const fields = [...keys].filter(k => !k.startsWith("\n")).flatMap(k => keys.has("\n" + k) ? ["\n" + k, k] : [k])
  if (keys.has("\n\n")) fields.push("\n\n")
  for (const key of fields) {
    const v = each(pages, p => p.fields.get(key))
    const [was, o, t] = v, side = pick(...v)
    let chosen: string | undefined | null = side ? v[side] : null
    if (o && t && latest.test(key)) {
      const x = time(o), y = time(t)
      if (Number.isFinite(x + y)) chosen = x >= y ? o : t
    }
    if (chosen === null && sets.has(key.toLowerCase())) chosen = union(was, o, t)
    if (chosen === null) {
      chosen = (o && (!t || o < t)) ? o : t
      const line = (s?: string) => s === undefined ? "" : s + "\n"
      conflicts.push({ kind: "frontmatter", from: text.length, to: text.length + line(chosen).length,
        base: line(was), ours: line(o), theirs: line(t) })
    }
    if (chosen !== undefined) text += chosen + "\n"
  }
  const body = each(pages, p => p.body)
  const keep = text !== "---\n" || (pages[0].props ? pages[1].props && pages[2].props : pages.some(p => p.props))
  return { text: keep ? text + (newline(input) || body.some(Boolean) ? "---\n" : "---") : "", conflicts, body }
}
