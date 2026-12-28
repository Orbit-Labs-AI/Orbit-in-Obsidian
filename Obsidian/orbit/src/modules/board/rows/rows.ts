import { first, query, valueOrder } from "./fields.ts"
import { reuseRows } from "./reuse.ts"
import { forest, preorder } from "./tree.ts"
import type { Branch } from "./tree.ts"
import type { BoardView, Field, Head, ItemRow, Place, RowSource, Totals, Value } from "../../../contracts/board.ts"
import type { FilterIssue } from "../../../shared/filter.ts"

export type RowView = BoardView & {
  readonly collapsed?: Readonly<Record<string, boolean>>
}

export interface Cell<T> extends Place, Totals {
  readonly rows: readonly ItemRow<T>[]
  readonly cards: readonly { readonly row: ItemRow<T>; readonly parts: readonly ItemRow<T>[] }[]
}

export type BoardIssue =
  | { readonly kind: "missing-parent" | "ambiguous-parent" | "cycle"; readonly id: string; readonly parent: string }
  | { readonly kind: "duplicate-id"; readonly id: string }
  | { readonly kind: "unknown-field"; readonly field: string }
  | (FilterIssue & { readonly field: string })

export interface BoardRows<T> extends Totals {
  readonly rows: readonly (Head | ItemRow<T>)[]
  readonly groups: readonly Head[]
  readonly swimlanes: readonly Head[]
  readonly cells: readonly Cell<T>[]
  readonly hidden: {
    readonly done: number
    readonly canceled: number
    readonly archived: number
    readonly search: number
    readonly filters: Readonly<Record<string, number>>
    readonly collapsed: number
  }
  readonly issues: readonly BoardIssue[]
}

type Count = { count: number; sums: Record<string, number> }

interface Bucket<T> extends Count {
  place: Place
  nodes: Branch<T>[]
  seen: Set<Branch<T>>
  children: Map<Branch<T>, string[]>
}

export function headKey(kind: Head["kind"], field: string, value: Value) {
  return JSON.stringify([kind, field, value])
}

export function itemKey(id: string, occurrence = 0) {
  return "item:" + occurrence + ":" + id
}

function axis<T>(field: Field<T> | undefined, totals: () => Count) {
  const labels = new Map(field?.values?.map(entry => [entry.value, entry.label]))
  if (field?.none !== undefined) labels.set(null, field.none)
  const buckets = new Map<Value, Count>()
  for (const value of labels.keys()) buckets.set(value, totals())
  const compare = field && valueOrder(field)
  return {
    labels,
    buckets,
    compare,
    value(item: T) {
      const value = field ? first(field.read(item)) : null
      if (!buckets.has(value)) buckets.set(value, totals())
      return value
    },
  }
}

function attach<T>(bucket: Bucket<T>, node: Branch<T>, levels: boolean, path: Branch<T>[]) {
  if (!levels || !node.parent) {
    bucket.nodes.push(node)
    bucket.seen.add(node)
    return
  }
  path.length = 0
  let next: Branch<T> | undefined = node
  while (next && !bucket.seen.has(next)) {
    path.push(next)
    bucket.seen.add(next)
    if (next.parent) {
      const ids = bucket.children.get(next.parent)
      if (ids) ids.push(next.id)
      else bucket.children.set(next.parent, [next.id])
    }
    next = next.parent
  }
  for (let i = path.length - 1; i >= 0; i--) bucket.nodes.push(path[i]!)
}

function issueTuple(issue: BoardIssue): readonly string[] {
  return [
    issue.kind,
    "id" in issue ? issue.id : "",
    "parent" in issue ? issue.parent : "",
    "field" in issue ? issue.field : "",
    "ref" in issue ? issue.ref : "",
  ]
}

function compareIssues(a: BoardIssue, b: BoardIssue): number {
  const left = issueTuple(a)
  const right = issueTuple(b)
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i]! < right[i]! ? -1 : 1
  }
  return 0
}

export function boardRows<T>(items: readonly T[], source: RowSource<T>, view: RowView, previous?: BoardRows<T>): BoardRows<T> {
  const issues: BoardIssue[] = []
  const { include, hidden, order, resolve } = query(source, view, issues)
  const reuse = reuseRows(previous)
  const levels = view.levels !== false
  const collapsed = (key: string) => view.collapsed?.[key] === true
  const sums = Object.entries(source.fields).filter(([, field]) => field.sum)
  const totals = (): Count => ({ count: 0, sums: Object.fromEntries(sums.map(([name]) => [name, 0])) })
  const total = totals()
  const groups = axis(view.group ? resolve(view.group) : undefined, totals)
  const lanes = axis(view.swimlane ? resolve(view.swimlane) : undefined, totals)
  const byGroup = new Map<Value, Map<Value, Bucket<T>>>()
  const nodes = forest(items, source, order, issues)
  for (const node of nodes) {
    if (!include(node.item)) continue
    const group = groups.value(node.item)
    const swimlane = lanes.value(node.item)
    let column = byGroup.get(group)
    if (!column) byGroup.set(group, column = new Map())
    let cell = column.get(swimlane)
    if (!cell) {
      cell = { ...totals(), place: { group, swimlane }, nodes: [], seen: new Set(), children: new Map() }
      column.set(swimlane, cell)
    }
    node.home = cell.place
    const columnTotal = groups.buckets.get(group)!
    const laneTotal = lanes.buckets.get(swimlane)!
    total.count++
    columnTotal.count++
    laneTotal.count++
    cell.count++
    for (const [name, field] of sums) {
      const value = field.read(node.item)
      if (typeof value !== "number" || !Number.isFinite(value)) continue
      total.sums[name]! += value
      columnTotal.sums[name]! += value
      laneTotal.sums[name]! += value
      cell.sums[name]! += value
    }
  }
  const tree = preorder(nodes)
  const path: Branch<T>[] = []
  for (const node of levels ? tree : nodes) {
    if (node.home) attach(byGroup.get(node.home.group)!.get(node.home.swimlane)!, node, levels, path)
  }

  function head(kind: Head["kind"], value: Value, totals: Count, parent?: Head): Head {
    const field = view[kind]!
    const axis = kind === "group" ? groups : lanes
    const label = axis.labels.get(value) ?? String(value ?? "")
    const axisKey = headKey(kind, field, value)
    const key = parent ? JSON.stringify([parent.key, axisKey]) : axisKey
    return reuse.head({
      kind, key, field, value, label, count: totals.count, sums: totals.sums,
      empty: !totals.count, collapsed: collapsed(key) || collapsed(axisKey),
    })
  }

  const rows: (Head | ItemRow<T>)[] = []
  const cells: Cell<T>[] = []
  const groupHeads: Head[] = []
  const swimlanes: Head[] = []
  if (view.swimlane) {
    for (const value of [...lanes.buckets.keys()].sort(lanes.compare)) {
      swimlanes.push(head("swimlane", value, lanes.buckets.get(value)!))
    }
  }
  for (const group of [...groups.buckets.keys()].sort(groups.compare)) {
    const groupHead = view.group ? head("group", group, groups.buckets.get(group)!) : undefined
    if (groupHead) {
      groupHeads.push(groupHead)
      if (!groupHead.empty) rows.push(groupHead)
    }
    const column = byGroup.get(group)
    if (!column) continue
    for (const swimlane of [...column.keys()].sort(lanes.compare)) {
      const cell = column.get(swimlane)!
      const laneHead = view.swimlane ? head("swimlane", swimlane, cell, groupHead) : undefined
      if (laneHead && !groupHead?.collapsed) rows.push(laneHead)
      const local: ItemRow<T>[] = []
      const cards: { row: ItemRow<T>; parts: ItemRow<T>[] }[] = []
      cells.push({ ...cell.place, count: cell.count, sums: cell.sums, rows: local, cards })
      if (groupHead?.collapsed || laneHead?.collapsed) {
        hidden.collapsed += cell.count
        continue
      }
      const contextKey = "context:" + JSON.stringify([view.group, group, view.swimlane, swimlane]) + ":"
      let collapsedAt = Infinity
      let cardLevel = Infinity
      for (const node of cell.nodes) {
        const level = levels ? node.path.length : 0
        const context = node.home !== cell.place
        if (level > collapsedAt) {
          if (!context) hidden.collapsed++
          continue
        }
        const key = context ? contextKey + node.occurrence + ":" + node.id : itemKey(node.id, node.occurrence)
        const children = cell.children.get(node) ?? []
        const elsewhere: (Place & { id: string })[] = []
        if (levels && !context) {
          for (const child of node.children) {
            if (child.home && child.home !== cell.place) elsewhere.push({ id: child.id, ...child.home })
          }
        }
        const row = reuse.item({
          group, swimlane, kind: "item", key, id: node.id, item: node.item, context, home: node.home,
          level, path: node.path, children, elsewhere, collapsed: !!children.length && collapsed(key),
        }, rows.length)
        collapsedAt = row.collapsed ? level : Infinity
        local.push(row)
        rows.push(row)
        if (context) {
          if (level <= cardLevel) cardLevel = Infinity
          continue
        }
        if (level > cardLevel) cards[cards.length - 1]!.parts.push(row)
        else {
          cards.push({ row, parts: [] })
          cardLevel = level
        }
      }
    }
  }
  if (issues.length > 1) issues.sort(compareIssues)
  return { ...total, rows, groups: groupHeads, swimlanes, cells, hidden, issues }
}
