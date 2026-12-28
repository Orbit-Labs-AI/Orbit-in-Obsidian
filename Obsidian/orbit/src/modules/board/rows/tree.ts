import type { Place, RowSource, Value } from "../../../contracts/board.ts"
import type { BoardIssue } from "./rows.ts"
import { normalizeValue, type query } from "./fields.ts"

export interface Branch<T> {
  id: string
  item: T
  occurrence: number
  content: string
  order: Value[]
  parent: Branch<T> | undefined
  children: Branch<T>[]
  path: readonly string[]
  home: Place | null
  visited: 0 | 1 | 2
}

function canonicalValue(value: Value | undefined): string {
  const normalized = normalizeValue(value)
  if (normalized === null) return "null"
  if (typeof normalized === "boolean") return normalized ? "true" : "false"
  if (typeof normalized === "number") return Object.is(normalized, -0) ? "n:-0" : "n:" + String(normalized)
  return JSON.stringify(normalized)
}

function canonicalField(raw: Value | readonly Value[] | undefined): string {
  if (typeof raw === "object" && raw !== null) {
    return "[" + raw.map(canonicalValue).join(",") + "]"
  }
  return canonicalValue(raw)
}

export function forest<T>(items: readonly T[], source: RowSource<T>, order: ReturnType<typeof query<T>>["order"], issues: BoardIssue[]) {
  const index = new Map<string, Branch<T>>()
  const duplicateGroups = new Map<string, Branch<T>[]>()
  const nodes = items.map(item => {
    const id = source.id(item)
    const node: Branch<T> = {
      id, item, occurrence: 0, content: "", order: order.map(sort => sort.key(item, id)), parent: undefined,
      children: [], path: [], home: null, visited: 0,
    }
    const existing = index.get(id)
    if (!existing) index.set(id, node)
    else {
      let group = duplicateGroups.get(id)
      if (!group) {
        group = [existing]
        duplicateGroups.set(id, group)
      }
      group.push(node)
    }
    return node
  })
  if (duplicateGroups.size) {
    const fieldNames = Object.keys(source.fields).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
    for (const [id, group] of duplicateGroups) {
      issues.push({ kind: "duplicate-id", id })
      for (const node of group) {
        node.content = canonicalValue(source.parent?.(node.item) ?? null)
          + "|" + fieldNames.map(name => JSON.stringify(name) + ":" + canonicalField(source.fields[name]!.read(node.item))).join(",")
      }
      group.sort((a, b) => a.content === b.content ? 0 : a.content < b.content ? -1 : 1)
      for (let i = 0; i < group.length; i++) group[i]!.occurrence = i
    }
  }
  nodes.sort((a, b) => {
    for (let i = 0; i < order.length; i++) {
      const delta = order[i]!.compareValues(a.order[i]!, b.order[i]!)
      if (delta) return delta
    }
    if (a.id !== b.id) return a.id < b.id ? -1 : 1
    return a.content === b.content ? 0 : a.content < b.content ? -1 : 1
  })
  for (const node of nodes) {
    const parent = source.parent?.(node.item)
    if (!parent) continue
    if (duplicateGroups.has(parent)) issues.push({ kind: "ambiguous-parent", id: node.id, parent })
    else if (!index.has(parent)) issues.push({ kind: "missing-parent", id: node.id, parent })
    else node.parent = index.get(parent)
  }
  const trail: Branch<T>[] = []
  for (const start of nodes) {
    if (start.visited) continue
    let current: Branch<T> | undefined = start
    while (current && !current.visited) {
      current.visited = 1
      trail.push(current)
      current = current.parent
    }
    if (current?.visited === 1) {
      while (trail.length) {
        const member = trail.pop()!
        issues.push({ kind: "cycle", id: member.id, parent: member.parent!.id })
        member.parent = undefined
        member.visited = 2
        if (member === current) break
      }
    }
    for (const member of trail) member.visited = 2
    trail.length = 0
  }
  for (const node of nodes) node.parent?.children.push(node)
  return nodes
}

export function preorder<T>(nodes: Branch<T>[]): Branch<T>[] {
  const stack = nodes.filter(n => !n.parent).reverse()
  const ordered: Branch<T>[] = []
  while (stack.length) {
    const node = stack.pop()!
    ordered.push(node)
    if (!node.children.length) continue
    const path = [...node.path, node.id]
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i]!
      child.path = path
      stack.push(child)
    }
  }
  return ordered
}
