import { parse } from "../markdown/parser.ts"
import { each, pick, newline, ordered, type Dispute, type Three, type Work } from "./types.ts"

const sets = new Set("tags tag aliases alias cssclasses cssclass author agent reviewer types orbit_reviewers orbit_assignees orbit_editors orbit_notify_senders sources orbit_related".split(" "))
const latest = /^(updated|modified|last_?modified|lastmod|date_?modified|date_?updated|updated_?at|modified_?at|mtime)$/i
const value = (s: string) => s.slice(s.indexOf(":") + 1).trim()
const plain = (s: string) => s.replace(/^(["'])(.*)\1$/, "$2")

function items(raw = "") {
  const v = value(raw)
  if (!v) return []
  if (v.startsWith("[") && v.endsWith("]")) {
    const rest = v.slice(1, -1)
    if (!rest.trim()) return []
    const parts = rest.match(/(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"'\[\]{},#])+/g)
    if (parts?.join(",") === rest && parts.every(p => p.trim())) return parts.map(s => s.trim())
  } else if (/^- .+(?:\n[ \t]*- .+)*$/.test(v) && !/[#\[\]{},]|:\s/.test(v)) return v.slice(2).split(/\n\s*- /)
  else if (!/[\n,#\[\]{}]|:\s/.test(v)) return [v]
  return null
}

function union(base?: string, a?: string, b?: string) {
  const old = items(base), x = items(a), y = items(b)
  if (!old || !x || !y) return null
  const kept = new Map<string, string>()
  const before = new Set(old.map(plain)), other = new Set(y.map(plain))
  for (const s of x) if (!before.has(plain(s)) || other.has(plain(s))) kept.set(plain(s), s)
  for (const s of y) if (!before.has(plain(s)) && !kept.has(plain(s))) kept.set(plain(s), s)
  if (!kept.size && (!a || !b)) return
  const model = base ?? a ?? b!, head = model.slice(0, model.indexOf(":") + 1)
  const out = [...ordered(before, kept.keys(), [])].flatMap(k => kept.get(k) ?? [])
  return head + (out.length && !value(model).startsWith("[") ? "\n  - " + out.join("\n  - ") : " [" + out.join(", ") + "]")
}

function page(s: string) {
  const banner = s.includes("|orbit-review-")
  const end = !banner && s.startsWith("---") ? /\n---[ \t]*(?=\n|$)/.exec(s) : null
  const tree = s.startsWith("---") ? parse(end ? s.slice(0, end.index + end[0].length) : s) : null, props = tree?.properties
  const fields = new Map<string, string>()
  if (!tree || !props) return { fields, body: s }
  let cursor = props.body.from
  for (const { key, from, to } of props.keys) {
    if (fields.has(key)) return null
    if (from > cursor) fields.set("\n" + key, s.slice(cursor, from - 1))
    fields.set(key, s.slice(from, to))
    cursor = to + 1
  }
  if (cursor < props.body.to) fields.set("\n\n", s.slice(cursor, props.body.to - 1))
  let review
  if (banner && !(fields.has("orbit_reviewers") && value(fields.get("origin") ?? "") === "agent")) {
    const who = items(fields.get("Reviewer") ?? fields.get("orbit_reviewers"))?.map(plain)
    const banners = Array.from(tree.blocks()).filter(b => b.kind === "callout" && b.type.includes("|orbit-review-"))
    if (who?.length && banners.length === 1) {
      const pos = tree.locate(banners[0]!), line = s.slice(pos.from, pos.own.to)
      const m = /^> \[!(info|danger|success|warning)\|orbit-review-([a-f0-9]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})\]([+-]?) Agent 撰写 · (.+)$/.exec(line)
      if (m) {
        const [, type, id, fold, title] = m, names = who.join("、")
        const yes = type === "success", no = type === "warning"
        if (yes || no ? who.some(w => title === w + (yes ? " 已审阅通过" : " 要求修改"))
          : title === (type === "info" ? "已修改，待 " + names + " 复审" : "待 " + names + " 审阅"))
          review = { line, key: id! + fold, verdict: yes || no, no, at: pos.from - props.to - 1 }
      }
    }
  }
  return { fields, body: s.slice(props.to + 1), review, props }
}

export function header(input: Three<string>, work: Work) {
  const pages = each(input, page)
  if (pages.some(v => !v)) return null
  const [base, a, b] = each(pages, p => p!.fields)
  const [old, x, y] = each(pages, p => p!.review)
  if (old && !old.verdict && x?.verdict && y?.verdict && old.key === x.key && x.key === y.key) {
    const winner = y.no ? y : x
    for (const p of pages) {
      const { at, line } = p!.review!
      p!.body = p!.body.slice(0, at) + winner.line + p!.body.slice(at + line.length)
    }
  }
  let text = "---\n"
  const conflicts: Dispute[] = []
  const keys = ordered(base.keys(), a.keys(), b.keys())
  const fields = [...keys].filter(k => !k.startsWith("\n")).flatMap(k => keys.has("\n" + k) ? ["\n" + k, k] : [k])
  if (keys.has("\n\n")) fields.push("\n\n")
  for (const key of fields) {
    const v = each(pages, p => p!.fields.get(key))
    const [was, o, t] = v, side = pick(...v)
    let chosen: string | undefined | null = side ? v[side] : null
    if (o && t && latest.test(key)) {
      const dates = [o, t].map(s => plain(value(s)))
      if (dates.every(d => /^\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?$/.test(d))) chosen = dates[0]! >= dates[1]! ? o : t
    }
    if (chosen === null && sets.has(key.toLowerCase())) chosen = union(was, o, t)
    if (chosen === null) {
      chosen = work.local || (o && (!t || o < t)) ? o : t
      const line = (s?: string) => s === undefined ? "" : s + "\n"
      conflicts.push({ kind: "frontmatter", from: text.length, to: text.length + line(chosen).length,
        base: line(was), ours: line(o), theirs: line(t) })
    }
    if (chosen !== undefined) text += chosen + "\n"
  }
  const body = each(pages, p => p!.body)
  const keep = text !== "---\n" || (pages[0]!.props ? pages[1]!.props && pages[2]!.props : pages.some(p => p!.props))
  return { text: keep ? text + (newline(input, work) || body.some(Boolean) ? "---\n" : "---") : "", conflicts, body }
}
