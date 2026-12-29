import { noteTitle } from "../../shared/path.ts";
import type { FileKey, FileRegister } from "../../contracts/document.ts"
import type { Files, Look } from "../../kernel/index.ts"
import { limitedTo, nameOf, placeOf, spotOf } from "../../shared/markdown/place.ts"
import type { Place } from "../../shared/markdown/place.ts"
import type { Block, MarkdownTree, Span } from "../../shared/markdown/tree.ts"
import { isUnit } from "../../shared/markdown/units.ts"
import { HERE } from "./prove.ts"
import { noNote, onItsWay } from "./words.ts"

const titleOf = (path: string) => noteTitle(path).toLowerCase()
const typed = (asked: string) => asked.trim().replace(/^\[\[|\]\]$/g, "").replaceAll("\\", "/").replace(/^\.?\/+/, "").normalize("NFC")

export type ResolvedNote = ReturnType<typeof resolveNote>

/** The note that somebody asks for, as he may know it. `check` is asked again whenever something of it is told, because it can become private or go meanwhile. */
export function resolveNote(asked: string, vault: Files | undefined, register: FileRegister | undefined, eye: Look, isNew = false) {
  const isAgent = eye.by.agent !== undefined
  const readersOf = (path: string) => register?.privacy(path, eye) ?? "unknown"
  /** What isn't known to be shared is there only for whoever may read what is private. */
  const sees = (path: string) => readersOf(path) === "shared" || eye.readPrivate()
  /** The same for a note that isn't there and for one that he may not know: an agent isn't even given back the name that it asked for. */
  const missing = (file: string) => {
    const near: string[] = []
    if (!file.startsWith("file:")) {
      const name = titleOf(typed(file))
      for (const info of vault?.all() ?? []) {
        if (info.folder || !/\.md$/i.test(info.path) || titleOf(info.path) !== name || !sees(info.path)) continue
        near.push(info.path)
        if (near.length === 5) break
      }
    }
    return noNote(isAgent ? undefined : file, near)
  }
  function pathOf(file: string) {
    if (file.startsWith("file:")) {
      const state = register?.about(file as FileKey, eye)
      if (state?.is === "here" && sees(state.path)) return state.path
      throw state?.is === "on-its-way" ? onItsWay() : missing(file)
    }
    const name = typed(file), info = vault?.get(/\.md$/i.test(name) ? name : name + ".md")
    if (!info || info.folder || !sees(info.path)) throw missing(file)
    return info.path
  }
  const path = isNew ? asked : pathOf(asked)
  let last = { path, key: isAgent && !isNew ? register?.keyOf(path, eye) : undefined }
  /** Gives the lasting key of the note at this path. Whoever has followed the note through a new name asks for that; where no name has changed, another note may have taken the place. */
  function check(current = path): string | null {
    if (!sees(current) || isAgent && !isNew && !vault?.get(current)) throw missing(asked)
    const key = register?.keyOf(current, eye)
    if (isAgent && last.key && last.path === current && last.key !== key) {
      const state = register?.about(last.key, eye)
      if (state?.is !== "here" || state.path !== current) throw missing(asked)
    }
    last = { path: current, key }
    return key ?? null
  }
  return { path, pathOf, readersOf, check }
}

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
    const place = placeOf(tree, HERE, spotOf([root], true)), blocks = next - i - 1
    return [{ at: blocks ? limitedTo(place, tree.source(root)) : place, level: root.level, title: root.title, blocks, characters: to - from }]
  })
}

function rawPrefix(tree: MarkdownTree, block: Block, source: string, end: number) {
  const { from, to } = tree.locate(block)
  if (to - from === source.length) return source.slice(0, end)
  let line = from
  for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) {
    const next = tree.text.indexOf("\n", line)
    if (i >= end) return tree.text.slice(from, next - (i - end))
    line = next + 1
  }
  return tree.text.slice(from, to - (source.length - end))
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
    const place = isUnit(tree, block) ? nameOf(tree, block) : placeOf(tree, HERE, spotOf([block]))
    const at = end < text.length ? limitedTo(place, rawPrefix(tree, block, text, end)) : place
    blocks.push({ at, kind: block.kind, text: text.slice(0, end), cut: text.length - end })
    used += end
  }
  const left = rest.slice(blocks.length)
  return { blocks, left: { blocks: left.length, characters: left.reduce((sum, block) => sum + tree.source(block).length, 0) }, next: left[0] ? tree.locate(left[0]).from : null }
}
