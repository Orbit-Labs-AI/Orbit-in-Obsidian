import type { Place, RowSource, Value } from "../../../contracts/board.ts"
import type { BoardIssue } from "./rows.ts"
import type { query } from "./fields.ts"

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

function canonical(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null"
  if (value === undefined) return "undefined"
  if (typeof value === "boolean") return value ? "true" : "false"
  if (typeof value === "number") return Object.is(value, -0) ? "n:-0" : "n:" + String(value)
  if (typeof value === "bigint") return "bi:" + value.toString()
  if (typeof value === "string") return JSON.stringify(value)
  if (typeof value === "symbol") return "sym:" + String(value)
  if (typeof value !== "object") return "fn"
  if (seen.has(value)) return "[cycle]"
  seen.add(value)
  let text: string
  if (Array.isArray(value)) {
    text = "[" + value.map(item => canonical(item, seen)).join(",") + "]"
  } else if (value instanceof Date) {
    text = "date:" + String(value.getTime())
  } else {
    const keys = Object.keys(value).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
    text = "{" + keys.map(key => JSON.stringify(key) + ":" + canonical(Reflect.get(value, key), seen)).join(",") + "}"
  }
  seen.delete(value)
  return text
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
        node.content = canonical([
          source.parent?.(node.item) ?? null,
          fieldNames.map(name => [name, source.fields[name]!.read(node.item)]),
          node.item,
        ], new WeakSet())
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
