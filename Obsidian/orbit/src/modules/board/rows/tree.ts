import type { BoardIssue, BoardSource, Place, Value } from "./types.ts"
import type { query } from "./fields.ts"

export interface Branch<T> {
  id: string
  item: T
  occurrence: number
  order: Value[]
  parent: Branch<T> | undefined
  children: Branch<T>[]
  path: readonly string[]
  home: Place | null
  visited: 0 | 1 | 2
}

export function forest<T>(items: readonly T[], source: BoardSource<T>, order: ReturnType<typeof query<T>>["order"], issues: BoardIssue[]) {
  const index = new Map<string, Branch<T>>()
  const duplicates = new Map<string, number>()
  const nodes = items.map(item => {
    const id = source.id(item)
    const occurrence = index.has(id) ? (duplicates.get(id) ?? 0) + 1 : 0
    const node: Branch<T> = {
      id, item, occurrence, order: order.map(sort => sort.key(item, id)), parent: undefined,
      children: [], path: [], home: null, visited: 0,
    }
    if (!occurrence) index.set(id, node)
    else {
      if (occurrence === 1) issues.push({ kind: "duplicate-id", id })
      duplicates.set(id, occurrence)
    }
    return node
  })
  if (order.length) nodes.sort((a, b) => {
    for (let i = 0; i < order.length; i++) {
      const delta = order[i]!.compareValues(a.order[i]!, b.order[i]!)
      if (delta) return delta
    }
    return a.id === b.id ? 0 : a.id < b.id ? -1 : 1
  })
  for (const node of nodes) {
    const parent = source.parent?.(node.item)
    if (!parent) continue
    if (duplicates.has(parent)) issues.push({ kind: "ambiguous-parent", id: node.id, parent })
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
