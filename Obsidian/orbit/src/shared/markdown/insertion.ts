import { findTrailingId } from "./inline.ts"
import { splitsCharacter } from "./text.ts"
import type { Inline, MarkdownTree, Span } from "./tree.ts"

const ASCII_PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/

function oddBackslashesBefore(text: string, at: number): boolean {
  let slashes = 0
  while (at > slashes && text[at - 1 - slashes] === "\\") slashes++
  return (slashes & 1) === 1
}

function splitsEscape(text: string, at: number): boolean {
  return at < text.length && ASCII_PUNCT.test(text[at]!) && oddBackslashesBefore(text, at)
}

function delimiterWidth(part: Inline): number {
  if (part.kind === "highlight") return 2
  if (part.kind === "emphasis") return part.style === "italic" ? 1 : 2
  return 0
}

export function insertion(tree: MarkdownTree, from: number, to = from): Span | null {
  const { text } = tree
  if (from < 0 || to < from || to > text.length || splitsCharacter(text, from) || splitsCharacter(text, to)) return null
  const start = from ? text.lastIndexOf("\n", from - 1) + 1 : 0
  const next = text.indexOf("\n", from), rawEnd = next < 0 ? text.length : next
  const end = rawEnd > start && text[rawEnd - 1] === "\r" ? rawEnd - 1 : rawEnd
  if (to > end) return null
  const row = [...tree.blocks(start, Math.max(start + 1, end))]
  if (row.some(b => ["properties", "code", "formula", "comment", "html", "footnote", "linkDefinition", "rule"].includes(b.kind))) return null

  const cells = row.filter(b => b.kind === "cell")
  const block = cells.find(b => tree.locate(b).to >= from) ?? cells.at(-1)
    ?? row.filter(b => b.kind === "paragraph" || b.kind === "heading" || b.kind === "callout").at(-1)
  if (!block) return text.slice(start, end).trim() ? null : { from, to }
  const loc = tree.locate(block)
  let left = Math.max(start, loc.from), right = Math.min(end, loc.to)
  if (block.kind === "heading" || block.kind === "callout") {
    if (!block.title) return null
    const limit = Math.min(end, loc.own.to)
    if (from > limit) return null
    left = text.lastIndexOf(block.title, limit - block.title.length)
    if (left < loc.from) return null
    const titleEnd = left + block.title.length
    let after = titleEnd
    while (after < limit && (text[after] === " " || text[after] === "\t")) after++
    right = after === limit ? limit : Math.max(titleEnd, after - 1)
  }
  const raw = text.slice(left, right)
  const id = findTrailingId(raw)
  if (id) {
    if (id.hideFrom === 0) return null
    right = left + id.caret - 1
  } else if (block.kind === "paragraph" && loc.to > end && raw.endsWith("  ")) {
    let cut = raw.length
    while (cut > 0 && raw[cut - 1] === " ") cut--
    right = left + cut
  }
  if (from !== to && (from < left || to > right)) return null

  const parts = tree.inline(block)
  if (from !== to) {
    if (splitsEscape(text, from) || splitsEscape(text, to)) return null
    for (const part of parts) {
      const width = delimiterWidth(part)
      if (width) {
        if (part.from >= to || part.to <= from) continue
        if ((from < part.from + width || to > part.to - width) && !(from <= part.from && to >= part.to)) return null
        continue
      }
      const angle = part.kind === "address" && text[part.from - 1] === "<" && text[part.to] === ">" ? 1 : 0
      const before = part.from - angle, after = part.to + angle
      if (before >= to || after <= from) continue
      if (part.kind === "code" || part.kind === "formula" || part.kind === "comment") return null
      if (from > before || to < after) return null
    }
    return tree.literals(block).some(s => s.from < to && s.to > from) ? null : { from, to }
  }

  let at = from <= left || from > right ? right : from
  if (at === right && oddBackslashesBefore(text, at)) at--
  for (let changed = true; changed; ) {
    changed = false
    if (splitsEscape(text, at)) { at += 1; changed = true }
    for (const part of parts) {
      const width = delimiterWidth(part)
      if (width) {
        if (at > part.from && at < part.from + width) { at = part.from + width; changed = true }
        else if (at > part.to - width && at < part.to) { at = part.to; changed = true }
        continue
      }
      const angle = part.kind === "address" && text[part.from - 1] === "<" && text[part.to] === ">" ? 1 : 0
      const before = part.from - angle, after = part.to + angle
      if (before >= at || after <= at) continue
      if (part.kind === "code" || part.kind === "formula" || part.kind === "comment") return null
      if (after > at) { at = after; changed = true }
    }
  }
  return tree.literals(block).some(s => s.from < at && s.to > at) ? null : { from: at, to: at }
}
