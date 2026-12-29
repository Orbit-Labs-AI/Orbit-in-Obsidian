import { closing } from "../../shared/markdown/close.ts"
import { splitsCharacter } from "../../shared/markdown/text.ts"
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts"

function display(tree: MarkdownTree, blocks: readonly Block[], from: number, to: number) {
  const hide = [...tree.blocks(from, to)].flatMap(block => tree.marks(block))
    .filter(mark => mark.from >= from && mark.to <= to && (mark.kind !== "id" || mark.value.startsWith("orbit-")))
    .sort((a, b) => a.from - b.from)
  let text = "", start = from
  for (const mark of hide) {
    text += tree.text.slice(start, mark.from).replace(/[ \t]+$/, "")
    start = mark.to
  }
  text += tree.text.slice(start, to)
  if (blocks[0]?.kind === "properties" && tree.properties) {
    const { body } = tree.properties
    const yaml = tree.text.slice(body.from, body.to).trimEnd()
    let width = 3
    for (const match of yaml.matchAll(/^`+/gm)) width = Math.max(width, match[0].length + 1)
    const fence = "`".repeat(width)
    text = fence + "yaml\n" + yaml + "\n" + fence + text.slice(tree.properties.to - from)
  }
  if (blocks.every(block => block.kind === "quote" || block.kind === "callout")) {
    text = text.replace(/^ {0,3}>[ \t]?/gm, "").replace(/^\[!([\w-]+)\][+-]?[ \t]*(.*)$/gm, (_, type, name) => "**" + (name || type) + "**")
  }
  return text.trimEnd()
}

function shortened(source: string, budget: number) {
  const whole = source.length <= budget ? closing(source) : null
  if (whole !== null && source.length + whole.length <= budget) return { markdown: source + whole, cut: false }
  const more = "\n\n…"
  let limit = budget - more.length
  for (let attempt = 0; attempt < 3 && limit > 0; attempt++) {
    const line = source.lastIndexOf("\n", limit)
    const end = line > limit / 2 ? line : limit - Number(splitsCharacter(source, limit))
    const part = source.slice(0, end).trimEnd(), close = closing(part)
    if (close === null) { limit = line; continue }
    if (part.length + close.length + more.length <= budget) return { markdown: part + close + more, cut: true }
    limit = budget - more.length - close.length
  }
  return { markdown: "…", cut: true }
}

export function excerptOf(tree: MarkdownTree, line: number, endLine = line, budget = 4_000) {
  const blocks = tree.roots.filter(root => {
    const span = tree.locate(root)
    return span.endLine >= line && span.line <= Math.max(line, endLine)
  })
  if (!blocks.length) return null
  const first = tree.locate(blocks[0]!), last = tree.locate(blocks.at(-1)!)
  const text = display(tree, blocks, first.from, last.to)
  if (!text.trim()) return null
  return { line: first.line, endLine: last.endLine, from: first.from, to: last.to, ...shortened(text, budget) }
}
