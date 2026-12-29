import { boardView, layouts, taskKind, todayParts, type BoardField, type BoardView, type Layout, type Order, type ShownField } from "../../contracts/board.ts"

const TODAY: BoardView = {
  layout: "today", group: "today", levels: false, done: "all", order: [{ field: "due" }, { field: "priority" }, { field: "rank" }],
  filters: { today: Object.keys(todayParts).filter(part => part !== "later") },
}

export function lookOf(kept: unknown): BoardView {
  if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {}
  return Object.fromEntries(Object.entries(kept).filter(([name, value]) => value !== undefined && boardView.check({ [name]: value }).ok))
}

export const layoutOf = (view: BoardView): Layout => {
  const raw = view.layout ?? "today"
  return raw in layouts ? (raw as Layout) : "list"
}

export const askedOf = (view: BoardView): BoardView => {
  const layout = layoutOf(view)
  if (layout === "today") return TODAY
  const { swimlane: _, ...rest } = view, merged = { ...taskKind.views[layout], ...rest, layout }
  return layout === "columns" && merged.group === null ? { ...merged, group: "status" } : merged
}

export const orderBy = (field: string, down: boolean): readonly Order[] => field === "rank" ? [{ field }] : [{ field, direction: down ? "desc" : "asc" }, { field: "rank" }]

export function canUse(field: BoardField, kind: "column" | "group" | "order" | "filter", workspace: "solo" | "team", people: boolean): boolean {
  const meta: ShownField = taskKind.fields[field]
  if (!meta.can?.includes(kind)) return false
  if (workspace === "solo" && meta.for === "team") return false
  if (field === "assignees" && !people) return false
  return true
}

export function fieldsOf(view: BoardView, workspace: "solo" | "team", people: boolean): readonly BoardField[] {
  const layout = layoutOf(view), raw = view.fields ?? (layout === "today" ? taskKind.views.list.fields : taskKind.views[layout].fields) ?? []
  const seen = new Set<BoardField>(), out: BoardField[] = []
  for (const id of raw) {
    if (!(id in taskKind.fields)) continue
    const field = id as BoardField
    if (seen.has(field) || !canUse(field, "column", workspace, people)) continue
    seen.add(field)
    out.push(field)
  }
  return out
}
