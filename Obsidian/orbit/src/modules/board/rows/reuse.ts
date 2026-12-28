import type { Head, ItemRow, Place } from "../../../contracts/board.ts"
import type { BoardRows } from "./rows.ts"

function samePlace(a: Place | null, b: Place | null) {
  return a === b || (a && b && a.group === b.group && a.swimlane === b.swimlane)
}

function sameIds(a: readonly string[], b: readonly string[]) {
  return a === b || (a.length === b.length && a.every((id, index) => id === b[index]))
}

function sameData(a: unknown, b: unknown, seen?: WeakMap<object, object>): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false
  const prototype = Object.getPrototypeOf(a)
  if (prototype !== Object.getPrototypeOf(b)) return false
  if (prototype !== Object.prototype && prototype !== Array.prototype && prototype !== null) return false
  if (Array.isArray(a) && (!Array.isArray(b) || a.length !== b.length)) return false
  if (seen?.has(a)) return seen.get(a) === b
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  for (const key of keys) {
    if (!Object.hasOwn(b, key)) return false
    const left = Reflect.get(a, key)
    const right = Reflect.get(b, key)
    if (Object.is(left, right)) continue
    if (left && typeof left === "object") {
      seen ??= new WeakMap()
      seen.set(a, b)
    }
    if (!sameData(left, right, seen)) return false
  }
  return true
}

function sameRow<T>(a: ItemRow<T>, b: ItemRow<T>) {
  return sameData(a.item, b.item) && a.id === b.id && a.level === b.level && a.context === b.context
    && a.collapsed === b.collapsed && samePlace(a, b) && samePlace(a.home, b.home)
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
      let old: Head | ItemRow<T> | undefined = previous.rows[index]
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
      if (!old || old.label !== next.label || old.count !== next.count || old.all !== next.all || old.done !== next.done || old.collapsed !== next.collapsed) return next
      const names = Object.keys(old.sums)
      return names.length === Object.keys(next.sums).length && names.every(name => old.sums[name] === next.sums[name]) ? old : next
    },
  }
}
