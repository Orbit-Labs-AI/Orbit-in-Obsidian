import type { Name, Place, RowSource, Value } from "../../../contracts/board.ts"
import { fieldOf, first, positionOf } from "./fields.ts"
import type { RowView } from "./rows.ts"
import { givenRank, rankBetween } from "../../../shared/rank.ts"

export type DropTarget =
  | { kind: "group" | "swimlane"; value: Value }
  | ({ kind: "cell" } & Place)
  | { kind: "onto"; id: string | null; cell?: Place }
  | { kind: "end"; group: Value; after: string | null; changeId: string }
  | { kind: "between"; after: string | null; before: string | null; changeId: string }

export type DropRefusal = "missing-id" | "ambiguous-id" | "cycle" | "read-only" | "no-gap" | "sorted"
  | "different-parents" | "different-cells" | "no-group" | "would-clear-others" | "no-change"

export type DropPlan =
  | { ok: true; id: string; set: Readonly<Record<string, Value | readonly Value[]>> }
  | { ok: false; reason: DropRefusal; field?: string; says?: Name }

export function indexForDrop<T>(items: readonly T[], source: RowSource<T>) {
  const index = new Map<string, T>()
  const duplicates = new Set<string>()
  for (const item of items) {
    const key = source.id(item)
    if (index.has(key)) duplicates.add(key)
    index.set(key, item)
  }
  return { index, duplicates }
}

export function planDrop<T>(items: readonly T[] | ReturnType<typeof indexForDrop<T>>, source: RowSource<T>, view: RowView, id: string, target: DropTarget): DropPlan {
  const { index, duplicates } = "index" in items ? items : indexForDrop(items, source)
  function unavailable(key: string): DropRefusal | undefined {
    return duplicates.has(key) ? "ambiguous-id" : index.has(key) ? undefined : "missing-id"
  }
  const fault = unavailable(id)
  if (fault) return { ok: false, reason: fault }
  const item = index.get(id)!
  const requested = new Map<string, Value>()
  const axes = ["group", "swimlane"] as const
  if (target.kind === "between" || target.kind === "end") {
    const { after, changeId } = target, before = target.kind === "end" ? null : target.before
    if ((target.kind === "between" && after === before) || !changeId) throw new TypeError("Invalid drop target")
    if (view.order?.[0]?.field !== "rank") return { ok: false, reason: "sorted" }
    if (after === id || before === id) return { ok: false, reason: "no-change" }
    const neighbours: T[] = []
    for (const key of [after, before]) {
      if (key === null) continue
      const reason = unavailable(key)
      if (reason) return { ok: false, reason }
      neighbours.push(index.get(key)!)
    }
    if (target.kind === "end") {
      if (view.group) requested.set(view.group, target.group)
      if (view.group !== "parents") requested.set("parent", null)
    } else if (view.levels !== false) {
      const parent = (other: T) => source.parent?.(other) || null
      const into = parent(neighbours[0]!)
      if (neighbours.some(other => parent(other) !== into)) return { ok: false, reason: "different-parents" }
      requested.set("parent", into)
    }
    if (target.kind === "between") for (const axis of axes) {
      const name = view[axis]
      if (!name) continue
      const field = fieldOf(source, name)
      if (!field) return { ok: false, reason: "read-only", field: name }
      const value = first(field.read(neighbours[0]!))
      if (neighbours.some(other => first(field.read(other)) !== value)) return { ok: false, reason: "different-cells" }
      requested.set(name, value)
    }
    const rank = fieldOf(source, "rank")
    if (!rank?.writable || requested.has("rank")) return { ok: false, reason: "read-only", field: "rank" }
    function position(key: string | null) {
      if (key === null) return null
      return positionOf(rank!.read(index.get(key)!), key)
    }
    const reverse = view.order[0].direction === "desc"
    const low = position(reverse ? before : after)
    const high = position(reverse ? after : before)
    const place = rankBetween(low, high, changeId)
    if (place === null || !givenRank(place)) return { ok: false, reason: "no-gap" }
    requested.set("rank", place)
  } else if (target.kind === "onto") {
    requested.set("parent", target.id)
    if (target.cell) for (const axis of axes) {
      const name = view[axis]
      if (name && name !== "parents" && name !== "parent") requested.set(name, target.cell[axis])
    }
  }
  else {
    for (const axis of axes) {
      if (target.kind !== "cell" && target.kind !== axis) continue
      const name = view[axis]
      const value = target.kind === "cell" ? target[axis] : target.value
      if (!name) {
        if (target.kind === "cell" && value === null) continue
        return { ok: false, reason: "no-group" }
      }
      if (requested.has(name) && requested.get(name) !== value) return { ok: false, reason: "different-cells" }
      requested.set(name, value)
    }
  }

  const changes = new Map<string, Value | readonly Value[]>()
  for (const [name, value] of requested) {
    const field = fieldOf(source, name)
    if (!field) return { ok: false, reason: "read-only", field: name }
    const current = field.read(item)
    if (first(current) === value) continue
    if (!field.writable) return { ok: false, reason: "read-only", field: name }
    const allowed = source.mayEdit?.(item, name, value)
    if (allowed !== undefined && allowed !== true) return { ok: false, reason: "read-only", field: name, says: allowed }
    if (name === "parent" || name === "parents") {
      if (value !== null) {
        if (typeof value !== "string") return { ok: false, reason: "missing-id" }
        const reason = unavailable(value)
        if (reason) return { ok: false, reason }
        const visited = new Set([id])
        let parent: string | null = value
        while (parent !== null) {
          if (visited.has(parent)) return { ok: false, reason: "cycle" }
          if (duplicates.has(parent) || !index.has(parent)) break
          visited.add(parent)
          parent = source.parent?.(index.get(parent)!) || null
        }
      }
    }
    if (field.multiple || Array.isArray(current)) {
      const rest = Array.isArray(current) ? current.slice(1).filter(v => v !== value) : []
      if (value === null && rest.length) return { ok: false, reason: "would-clear-others", field: name }
      changes.set(name, value === null ? [] : [value, ...rest])
    } else changes.set(name, value)
  }
  if (!changes.size) return { ok: false, reason: "no-change" }
  return { ok: true, id, set: Object.fromEntries(changes) }
}
