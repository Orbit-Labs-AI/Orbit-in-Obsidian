import type { BlockAt, BlockChange, BlocksChanged } from "../../contracts/docmodel.ts"
import type { PageChange } from "../../contracts/services.ts"
import { parse, reparse } from "../../shared/markdown/parser.ts"
import { idOf, rising } from "../../shared/markdown/place.ts"
import { minimalChange, type MarkdownTree } from "../../shared/markdown/tree.ts"
import { unitsOf, type Unit } from "../../shared/markdown/units.ts"

const address = ({ index, block, from, to }: Unit): BlockAt => ({ index, kind: block.kind, from, to })

function rows(tree: MarkdownTree) {
  return unitsOf(tree).all.map(unit => {
    const id = idOf(tree, unit.block), named = id && tree.named(id).length === 1
    const { block, from } = unit
    const to = block.kind === "row" && block.header ? tree.text.indexOf("\n", unit.to + 1) : unit.to
    const source = tree.prefix(block) + tree.text.slice(from, to === -1 ? undefined : to)
    return { unit, source, named, key: named ? "^" + id : unit.block.kind + ":" + source }
  })
}

function differences(before: string, after: string): BlockChange[] {
  const tree = parse(before)
  const old = rows(tree), next = rows(reparse(tree, [minimalChange(before, after)]))
  const available = new Map<string, number[]>()
  for (let i = old.length - 1; i >= 0; i--) {
    const key = old[i]!.key
    if (!available.has(key)) available.set(key, [])
    available.get(key)!.push(i)
  }
  const matches = next.flatMap((row, now) => {
    const was = available.get(row.key)?.pop()
    return was === undefined ? [] : [{ was, now }]
  })
  const order = rising(matches.map(row => row.was))
  const used = new Set(matches.map(row => row.was)), kept = new Set(matches.map(row => row.now))
  const result: BlockChange[] = []
  let left = 0, right = 0
  function gap(end: number, until: number) {
    if (left === end && right === until) return
    const gone: typeof old = [], added: typeof next = []
    for (; left < end; left++) if (!used.has(left)) gone.push(old[left]!)
    for (; right < until; right++) if (!kept.has(right)) added.push(next[right]!)
    if (gone.length === added.length && gone.every((a, i) => !a.named && !added[i]!.named)) {
      gone.forEach((a, i) => result.push({ is: "changed", was: address(a.unit), now: address(added[i]!.unit), moved: false }))
    } else {
      for (const row of gone) result.push({ is: "removed", was: address(row.unit) })
      for (const row of added) result.push({ is: "added", now: address(row.unit) })
    }
  }
  matches.forEach(({ was, now }, index) => {
    const moved = !order.has(index), a = old[was]!, b = next[now]!
    if (!moved) { gap(was, now); left++; right++ }
    const changed = a.source !== b.source || a.unit.block.kind !== b.unit.block.kind
    if (changed || moved) result.push({ is: changed ? "changed" : "moved", was: address(a.unit), now: address(b.unit), moved })
  })
  gap(old.length, next.length)
  return result
}

export function notification({ path, saved, origin, before, after }: PageChange): BlocksChanged {
  let changes: readonly BlockChange[] | undefined
  return { path, saved, origin, get changes() { return changes ??= differences(before ?? "", after) } }
}
