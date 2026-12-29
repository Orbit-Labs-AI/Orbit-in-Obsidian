import type { MarkdownTree } from "../../markdown/tree.ts"
import { each, type Three } from "../types.ts"

export function banner(s: string, tree: MarkdownTree, who: string[] | null) {
  const banners = Array.from(tree.blocks()).filter(b => b.kind === "callout" && b.type.includes("|orbit-review-"))
  if (who?.length && banners.length === 1) {
    const pos = tree.locate(banners[0]!), line = s.slice(pos.from, pos.own.to)
    const m = /^> \[!(info|danger|success|warning)\|orbit-review-([a-f0-9]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})\]([+-]?) Agent 撰写 · (.+)$/.exec(line)
    if (m) {
      const [, type, id, fold, title] = m, names = who.join("、")
      const yes = type === "success", no = type === "warning"
      if (yes || no ? who.some(w => title === w + (yes ? " 已审阅通过" : " 要求修改"))
        : title === (type === "info" ? "已修改，待 " + names + " 复审" : "待 " + names + " 审阅"))
        return { line, key: id! + fold, verdict: yes || no, no, at: pos.from - tree.properties!.to - 1 }
    }
  }
}

type Page = { body: string; review?: ReturnType<typeof banner> }

export function verdict(pages: Three<Page>) {
  const [old, x, y] = each(pages, p => p.review)
  if (old && !old.verdict && x?.verdict && y?.verdict && old.key === x.key && x.key === y.key) {
    const winner = y.no ? y : x
    for (const p of pages) {
      const { at, line } = p.review!
      p.body = p.body.slice(0, at) + winner.line + p.body.slice(at + line.length)
    }
  }
}
