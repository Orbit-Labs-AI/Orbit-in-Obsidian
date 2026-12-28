import { parse } from "../markdown/parser.ts"
import { each, pick, type Dispute, type Three, type Work } from "./types.ts"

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
  const model = a ?? b!, head = model.slice(0, model.indexOf(":") + 1)
  const out = [...kept.values()]
  return head + (out.length && !value(model).startsWith("[") ? "\n  - " + out.join("\n  - ") : " [" + out.join(", ") + "]")
}

function page(s: string) {
  const tree = s.startsWith("---") ? parse(s) : null, props = tree?.properties
  const fields = new Map<string, string>()
  if (!tree || !props) return { fields, body: s }
  for (const { key, from, to } of props.keys) {
    if (fields.has(key)) return null
    fields.set(key, s.slice(from, to))
  }
  if ((props.keys[0]?.from ?? props.body.to) !== props.body.from) return null
  let review
  if (s.includes("|orbit-review-") && !(fields.has("orbit_reviewers") && value(fields.get("origin") ?? "") === "agent")) {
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
  const [, a, b] = each(pages, p => p!.fields)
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
  for (const key of new Set([...a.keys(), ...b.keys()])) {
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
      conflicts.push({ kind: "frontmatter", from: text.length, to: text.length + (chosen?.length ?? 0),
        base: was ?? "", ours: o ?? "", theirs: t ?? "" })
    }
    if (chosen !== undefined) text += chosen + "\n"
  }
  const body = each(pages, p => p!.body)
  const keep = text !== "---\n" || (pages[0]!.props ? pages[1]!.props && pages[2]!.props : pages.some(p => p!.props))
  return { text: keep ? text + (input[1].endsWith("\n") || body.some(Boolean) ? "---\n" : "---") : "", conflicts, body }
}
