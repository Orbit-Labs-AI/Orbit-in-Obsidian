import { findTrailingId } from "./inline.ts"
import { splitsCharacter } from "./text.ts"
import type { MarkdownTree, Span } from "./tree.ts"

export function insertion(tree: MarkdownTree, from: number, to = from): Span | null {
  const { text } = tree
  if (from < 0 || to < from || to > text.length || splitsCharacter(text, from) || splitsCharacter(text, to)) return null
  const start = from ? text.lastIndexOf("\n", from - 1) + 1 : 0
  const next = text.indexOf("\n", from), end = next < 0 ? text.length : next
  if (to > end) return null
  const row = [...tree.blocks(start, Math.max(start + 1, end))]
  if (row.some(b => ["properties", "code", "formula", "comment", "html", "footnote", "linkDefinition", "rule"].includes(b.kind))) return null

  const cells = row.filter(b => b.kind === "cell")
  const block = cells.find(b => tree.locate(b).to >= from) ?? cells.at(-1)
    ?? row.findLast(b => b.kind === "paragraph" || b.kind === "heading" || b.kind === "callout")
  if (!block) return text.slice(start, end).trim() ? null : { from, to }
  const loc = tree.locate(block)
  let left = Math.max(start, loc.from), right = Math.min(end, loc.to)
  if (block.kind === "heading" || block.kind === "callout") {
    if (!block.title) return null
    const limit = block.kind === "callout" ? loc.own.to : loc.to
    if (from > limit) return null
    left = text.lastIndexOf(block.title, limit - block.title.length)
    if (left < loc.from) return null
    right = left + block.title.length
  }
  const line = text.slice(left, right).trimEnd()
  const id = findTrailingId(line)
  right = left + (id?.hideFrom ?? line.length)
  if (id && right === left) return null
  if (from !== to && (from < left || to > right)) return null

  let at = from <= left || from > right ? right : from
  for (const part of tree.inline(block)) {
    if (part.kind === "emphasis" || part.kind === "highlight") continue
    const angle = part.kind === "address" && text[part.from - 1] === "<" && text[part.to] === ">" ? 1 : 0
    const before = part.from - angle, after = part.to + angle
    if (before >= to || after <= from) continue
    if (part.kind === "code" || part.kind === "formula" || part.kind === "comment") return null
    if (from !== to && (from > before || to < after)) return null
    at = Math.max(at, after)
  }
  const target = from === to ? { from: at, to: at } : { from, to }
  return tree.literals(block).some(s => s.from < target.to && s.to > target.from) ? null : target
}
