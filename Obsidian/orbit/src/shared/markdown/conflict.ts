import { parse } from "./parser.ts"
import type { MarkdownTree, Span } from "./tree.ts"

export interface MergeConflict extends Span {
  readonly ours: Span
  readonly base: Span | null
  readonly theirs: Span
}

const markers = /^(<{7,}|\|{7,}|={7,}|>{7,})(?:[ \t]+([^\r\n]*))?(?:\r\n?|\n|$)/gm

export function conflictsIn(text: string, parsed?: MarkdownTree): MergeConflict[] {
  if (!text.includes("<<<<<<<") || !text.includes(">>>>>>>")) return []
  const skip = Number(text.startsWith("\uFEFF")), body = text.slice(skip), tree = parsed ?? parse(body)
  const found: MergeConflict[] = []
  let open: (Span & { width: number }) | undefined, base: Span | undefined, split: Span | undefined
  for (const match of body.matchAll(markers)) {
    const sign = match[1]!, from = match.index + skip, to = from + match[0].length
    if (sign[0] === "<") {
      const kind = tree.blockAt(parsed ? from : match.index)?.kind
      if (kind === "code" || kind === "formula" || kind === "comment") continue
      open = { from, to, width: sign.length }
      base = split = undefined
    } else if (open && sign.length === open.width) {
      if (sign[0] === "|" && !base && !split) base = { from, to }
      else if (sign[0] === "=" && !split && !match[2]?.trim()) split = { from, to }
      else if (sign[0] === ">" && split) {
        found.push({ from: open.from, to, ours: { from: open.to, to: (base ?? split).from },
          base: base ? { from: base.to, to: split.from } : null, theirs: { from: split.to, to: from } })
        open = base = split = undefined
      }
    }
  }
  return found
}

type Side = "both" | "ours" | "base" | "theirs" | "mark"

export function conflictSides(text: string, lines: readonly Span[]): Side[] {
  const conflicts = conflictsIn(text)
  let i = 0
  return lines.map(({ from, to }) => {
    while (i < conflicts.length && from >= conflicts[i]!.to) i++
    const group = conflicts[i]
    if (!group || to <= group.from) return "both"
    if (from >= group.theirs.from && from < group.theirs.to) return "theirs"
    if (group.base && from >= group.base.from && from < group.base.to) return "base"
    return from >= group.ours.from && from < group.ours.to ? "ours" : "mark"
  })
}
