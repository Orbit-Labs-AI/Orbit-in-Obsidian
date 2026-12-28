import { boardView, layouts, taskKind, todayParts, type BoardView, type Layout } from "../../contracts/board.ts"

const TODAY: BoardView = {
  layout: "today", group: "today", levels: false, done: "all", order: [{ field: "due" }, { field: "priority" }, { field: "rank" }],
  filters: { today: Object.keys(todayParts).filter(part => part !== "later") },
}

export function dayOf(now: number): string {
  const date = new Date(now)
  return new Date(now - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

export function lookOf(kept: unknown): BoardView {
  if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {}
  const read: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) continue
    if (name === "layout") {
      if (typeof value === "string" && value in layouts) read[name] = value
      else read[name] = "list"
      continue
    }
    if (boardView.check({ [name]: value }).ok) read[name] = value
  }
  return read as BoardView
}

export const layoutOf = (view: BoardView): Layout => {
  const raw = view.layout ?? "today"
  return raw in layouts ? (raw as Layout) : "list"
}

export function definedView(view: BoardView): BoardView {
  return Object.fromEntries(Object.entries(view).filter(([, value]) => value !== undefined)) as BoardView
}

export const askedOf = (view: BoardView): BoardView => {
  const layout = layoutOf(view)
  if (layout === "today") return TODAY
  const { swimlane: _, ...rest } = definedView(view)
  return { ...taskKind.views[layout], ...rest, layout }
}

export const countedIn = (view: BoardView): BoardView =>
  askedOf(layoutOf(view) === "today" ? { ...definedView(view), layout: "list" } : view)
