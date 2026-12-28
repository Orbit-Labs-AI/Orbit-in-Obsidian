import type { BoardRows, Head, ItemRow, Place } from "./types.ts"

function samePlace(a: Place | null, b: Place | null) {
  return a === b || (a && b && a.group === b.group && a.swimlane === b.swimlane)
}

function sameIds(a: readonly string[], b: readonly string[]) {
  return a === b || (a.length === b.length && a.every((id, index) => id === b[index]))
}

function sameRow<T>(a: ItemRow<T>, b: ItemRow<T>) {
  return a.item === b.item && a.id === b.id && a.level === b.level && a.context === b.context
    && a.folded === b.folded && samePlace(a, b) && samePlace(a.home, b.home)
    && sameIds(a.path, b.path) && sameIds(a.children, b.children)
    && a.elsewhere.length === b.elsewhere.length
    && a.elsewhere.every((child, i) => child.id === b.elsewhere[i]!.id && samePlace(child, b.elsewhere[i]!))
}

export function reuseRows<T>(previous?: BoardRows<T>) {
  const heads = new Map<string, Head>()
  let items: Map<string, ItemRow<T>> | undefined
  if (previous) {
    for (const row of previous.rows) if (row.kind !== "item") heads.set(row.key, row)
    for (const head of previous.groups) heads.set(head.key, head)
    for (const head of previous.swimlanes) heads.set(head.key, head)
  }
  return {
    item(next: ItemRow<T>, index: number) {
      if (!previous) return next
      let old = previous.rows[index]
      if (old?.key !== next.key) {
        if (!items) {
          items = new Map()
          for (const row of previous.rows) if (row.kind === "item") items.set(row.key, row)
        }
        old = items.get(next.key)
      }
      return old?.kind === "item" && sameRow(old, next) ? old : next
    },
    head(next: Head) {
      const old = heads.get(next.key)
      if (!old || old.label !== next.label || old.count !== next.count || old.folded !== next.folded) return next
      const names = Object.keys(old.sums)
      return names.length === Object.keys(next.sums).length && names.every(name => old.sums[name] === next.sums[name]) ? old : next
    },
  }
}
