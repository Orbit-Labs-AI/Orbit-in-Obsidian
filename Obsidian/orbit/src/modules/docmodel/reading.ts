import { nameOf, placeOf, spotOf } from "../../shared/markdown/place.ts"
import type { Place } from "../../shared/markdown/place.ts"
import type { Block, MarkdownTree, Span } from "../../shared/markdown/tree.ts"
import { isUnit } from "../../shared/markdown/units.ts"
import { HERE } from "./prove.ts"

export interface OutlineEntry { readonly at: Place; readonly level: number; readonly title: string; readonly blocks: number; readonly characters: number }
export interface ReadBlock {
  readonly at: Place
  readonly kind: Block["kind"]
  /** As if the block stood alone. */
  readonly text: string
  /** Characters beyond the budget. */
  readonly cut: number
}
export interface Page { readonly blocks: readonly ReadBlock[]; readonly left: { readonly blocks: number; readonly characters: number }; readonly next: number | null }

export function outlineOf(tree: MarkdownTree): OutlineEntry[] {
  const { roots } = tree
  const afterOffset = (start: number, offset: number) => {
    let low = start, high = roots.length
    while (low < high) { const mid = (low + high) >>> 1; if (tree.locate(roots[mid]!).from < offset) low = mid + 1; else high = mid }
    return low
  }
  return roots.flatMap((root, i) => {
    if (root.kind !== "heading") return []
    const { from, to } = tree.section(root), next = afterOffset(i + 1, to)
    return [{ at: placeOf(tree, HERE, spotOf([root], true)), level: root.level, title: root.title, blocks: next - i - 1, characters: to - from }]
  })
}

/** Lists, quotes and tables are read as one block while they fit; a longer one is read by its items or rows. */
function* pieces(tree: MarkdownTree, blocks: readonly Block[], budget: number): Iterable<Block> {
  for (const block of blocks) {
    const { from, to } = tree.locate(block)
    if (!isUnit(tree, block) && block.children.length > 1 && to - from > budget) yield* pieces(tree, block.children, budget)
    else yield block
  }
}

/** One page of a read. `after` is where the last one ended, and only means something in the same version. */
export function readPage(tree: MarkdownTree, { within, only, words, budget = 12_000, after = null }: { within?: Span; only?: Block | undefined; words?: string | undefined; budget?: number | undefined; after?: number | null }): Page {
  const span = within ?? { from: 0, to: tree.text.length }, start = after ?? span.from
  const roots = only ? [only] : tree.roots.filter(root => { const at = tree.locate(root); return at.to > span.from && at.from < span.to })
  const rest = [...pieces(tree, roots, budget)].filter(block => tree.locate(block).from >= start && (words === undefined || tree.source(block).includes(words)))
  const blocks: ReadBlock[] = []
  let used = 0
  for (const block of rest) {
    const text = tree.source(block), room = budget - used
    if (blocks.length && text.length > room) break
    const end = text.length <= budget ? text.length : budget - Number((text.charCodeAt(budget) & 0xfc00) === 0xdc00)
    blocks.push({ at: isUnit(tree, block) ? nameOf(tree, block) : placeOf(tree, HERE, spotOf([block])), kind: block.kind, text: text.slice(0, end), cut: text.length - end })
    used += end
  }
  const left = rest.slice(blocks.length)
  return { blocks, left: { blocks: left.length, characters: left.reduce((sum, block) => sum + tree.source(block).length, 0) }, next: left[0] ? tree.locate(left[0]).from : null }
}
