import { nameOf, placeOf, spotOf, type Shift, type Spot } from "../../shared/markdown/place.ts"
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts"
import { isUnit } from "../../shared/markdown/units.ts"
import { HERE } from "./prove.ts"
import type { Edit } from "./types.ts"

function owner(tree: MarkdownTree, spot: Spot) {
  if (spot.words || spot.section || spot.core) return null
  const [first] = spot.blocks
  if (spot.blocks.length === 1) return first
  const { parent } = tree.locate(first)
  return parent?.kind === "list" && parent.children.every((item, i) => item === spot.blocks[i]) && parent.children.length === spot.blocks.length ? parent : null
}

export function blockId(tree: MarkdownTree, spot: Spot, id: string, action: "pin" | "unpin") {
  const nowhere = { why: "no-id-place" } as const
  if (!/^[a-zA-Z0-9-]{1,128}$/.test(id)) return { why: "bad-id" } as const
  const target = owner(tree, spot)
  if (!target) return nowhere
  const { from, to, own, parent } = tree.locate(target)
  const inline = target.kind === "paragraph" || target.kind === "item"
  if (!inline && (parent || !["heading", "quote", "callout", "table", "list", "code", "formula"].includes(target.kind))) return nowhere
  const named = tree.named(id), marks = tree.marks(target).filter(mark => mark.kind !== "orbit-task")
  if (named.length > 1 || named.some(block => block !== target) || marks.some(mark => mark.value !== id)) return { why: "duplicate-id" } as const
  const adding = action === "pin", marker = (inline ? " " : "\n\n") + "^" + id
  if (adding && named.length) return { changes: [], named: [], back: () => [] }
  const mark = marks.find(mark => mark.kind === "id")
  if (!adding && (!mark || tree.text.slice(mark.to - marker.length, mark.to) !== marker)) return nowhere
  const at = inline ? from + tree.text.slice(from, own.to).trimEnd().length : to
  const change = adding ? { from: at, to: at, insert: marker } : { from: mark!.to - marker.length, to: mark!.to, insert: "" }
  const locate = (after: MarkdownTree, moves: Shift): Block | null => {
    const start = moves.mapPos(from, 1)
    for (let block = after.blockAt(start); block; block = after.locate(block).parent) {
      if (block.kind === target.kind && after.locate(block).from === start) return block
    }
    return null
  }
  return {
    changes: [change], named: [{ from, to }],
    holds(after: MarkdownTree, moves: Shift) {
      const block = locate(after, moves), matches = after.named(id)
      return !!block && (adding ? matches.length === 1 && matches[0] === block : !matches.length)
    },
    back(after: MarkdownTree, moves: Shift): Edit[] {
      const block = locate(after, moves)!
      const at = isUnit(after, block) ? nameOf(after, block) : placeOf(after, HERE, spotOf([block]))
      return [{ do: adding ? "unpin" : "pin", at, text: id }]
    },
  }
}
