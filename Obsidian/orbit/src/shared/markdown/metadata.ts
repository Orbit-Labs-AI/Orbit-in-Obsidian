import { findTrailingId } from "./inline.ts"
import type { Entry } from "./source.ts"
import type { Block, Issue, MarkdownTree, Mark, Properties, Range } from "./tree.ts"

const keyLine = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^\s#\[\]{}'"][^\r\n]*?)):(?=[ \t]|$)/

export function properties(text: string, span: Range): Properties {
  const keys: (Range & { key: string })[] = []
  let start = span.from
  const newline = /\r\n?|\n/g
  let first = 0
  let active: (Range & { key: string }) | undefined
  for (let line = span.line; line < span.endLine; line++) {
    newline.lastIndex = start
    const to = newline.exec(text)!.index
    if (line === span.line) first = newline.lastIndex
    else {
      const raw = text.slice(start, to)
      const match = keyLine.exec(raw)
      if (match && !/^-\s/.test(raw)) {
        const key = match[1]?.replace(/\\(["\\])/g, "$1") ?? match[2]?.replaceAll("''", "'") ?? match[3]!.trimEnd()
        active = { from: start, to, line, endLine: line, key }
        keys.push(active)
      } else if (active && raw.trim() && /^(?:[ \t]|-\s)/.test(raw)) {
        active = { ...active, to, endLine: line }
        keys[keys.length - 1] = active
      }
    }
    start = newline.lastIndex
  }
  return {
    ...span,
    body: { from: first, to: start, line: span.line + 1, endLine: Math.max(span.line + 1, span.endLine - 1) },
    keys,
  }
}

export interface Catalog {
  marks: Map<Block, Mark[]>
  names: Map<string, Block[]>
  issues: Issue[]
}

const orbit = /^<!--[ \t]*orbit-(id|container-id|task):([\s\S]*?)-->$/

export function catalog(tree: MarkdownTree, entryOf: (block: Block) => Entry): Catalog {
  const marks = new Map<Block, Mark[]>(),
    names = new Map<string, Block[]>(),
    issues: Issue[] = []
  const add = (block: Block, mark: Mark) => {
    let list = marks.get(block)
    if (!list) marks.set(block, (list = []))
    list.push(mark)
    if (mark.kind === "orbit-task") return
    let owners = names.get(mark.value)
    if (!owners) names.set(mark.value, (owners = []))
    if (owners.at(-1) === block) return
    if (owners.length && mark.kind === "id") issues.push({ ...mark, block, kind: "duplicate-id" })
    owners.push(block)
  }
  const owner = (block: Block, standalone: boolean, kind: string) => {
    const { parent, index, line } = tree.locate(block)
    if (kind === "obsidian") {
      if (previous?.kind !== "list") return previous ?? block
      for (let p = parent; p; p = tree.locate(p).parent) if (p.kind === "item") return p
      return block
    }
    if (kind === "container-id") {
      for (let p: Block | null = block; p; p = tree.locate(p).parent)
        if (p.kind === "quote" || p.kind === "callout") return p
      return block
    }
    const siblings = parent ? parent.children : tree.roots
    if (kind === "task" && standalone) {
      const next = siblings[index + 1]
      if (next?.kind === "list" && next.children[0] && tree.locate(next).line === line + 1) return next.children[0]
      return block
    }
    const before = siblings[index - 1]
    if (standalone && before && (parent?.kind !== "item" || before.kind === "table")) return before
    if (!parent) return block
    if (parent.kind === "item" && (standalone || (block.kind === "paragraph" && tree.locate(parent).line === line)))
      return parent
    if (standalone && (parent.kind === "quote" || parent.kind === "callout")) return parent
    return block
  }
  const markComment = (block: Block, span: Range, raw: string, standalone: boolean) => {
    const m = orbit.exec(raw)
    if (!m) return
    const kind = m[1]!,
      value = m[2]!.trim()
    if (!value || (kind === "task" && !(value.startsWith("{") && value.endsWith("}")))) return
    add(owner(block, standalone, kind), { ...span, kind: kind === "task" ? "orbit-task" : "orbit-id", value })
  }
  let previous: Block | null = null
  const gaps = (stop: number) => {
    if (!previous) return
    const { to, endLine } = tree.locate(previous)
    if (stop <= to + 1) return
    const gap = tree.text.slice(to, stop)
    if (!gap.includes("^")) return
    let line = endLine
    for (const token of gap.matchAll(/\r\n?|\n|\^([A-Za-z0-9-]+)/g)) {
      if (!token[1]) {
        line++
        continue
      }
      const from = to + token.index!
      add(previous, { kind: "id", value: token[1], from, to: from + token[0].length, line, endLine: line })
    }
  }
  for (const block of tree.blocks()) {
    const { from, to, line, endLine, parent } = tree.locate(block)
    const entry = entryOf(block)
    const issue = entry.problem
    if (issue) issues.push({ block, kind: issue, from, to, line, endLine })
    if (!parent) {
      gaps(from)
      previous = block
    }
    if (block.kind === "html") {
      const raw = tree.text.slice(from, to)
      if (raw.includes("orbit-")) {
        const start = from + raw.length - raw.trimStart().length
        markComment(block, { from: start, to: start + raw.trim().length, line, endLine }, raw.trim(), true)
      }
      continue
    }
    if (block.kind !== "heading" && block.kind !== "paragraph" && block.kind !== "cell" && block.kind !== "callout")
      continue
    const firstOnly = block.kind === "callout" || (block.kind === "heading" && block.setext)
    const raw = firstOnly
      ? tree.text.slice(from, tree.locate(block).own.to).split(/\r\n?|\n/, 1)[0]!
      : tree.text.slice(from, to)
    if (raw.includes("orbit-")) {
      let n = line,
        at = from
      for (const token of tree.inline(block)) {
        if (token.kind !== "comment") continue
        n += tree.text.slice(at, token.from).match(/\r\n?|\n/g)?.length ?? 0
        const text = tree.text.slice(token.from, token.to)
        const last = n + (text.match(/\r\n?|\n/g)?.length ?? 0)
        markComment(block, { from: token.from, to: token.to, line: n, endLine: last }, text, raw.trim() === text)
        at = token.to
        n = last
      }
    }
    if (!raw.includes("^")) continue
    const atx = block.kind === "heading" && !block.setext
    const idText = atx ? block.title : raw
    const idBase = atx ? from + entry.titleOffset : from
    const lastSkip = block.kind === "paragraph" ? entry.skips?.at(-1) : undefined
    const skipEnd = lastSkip ? lastSkip.to - entry.from : -1
    const m = findTrailingId(idText, skipEnd)
    if (!m || (!parent && block.kind === "paragraph" && raw.trim() === "^" + m.value)) continue
    const at = idBase + m.caret
    if (tree.literals(block).some((s) => s.from <= at && s.to > at)) continue
    const n = firstOnly ? line : endLine
    add(owner(block, raw.trim() === "^" + m.value, "obsidian"), {
      kind: "id",
      value: m.value,
      from: at,
      to: at + m.value.length + 1,
      line: n,
      endLine: n,
    })
  }
  gaps(tree.text.length)
  return { marks, names, issues }
}
