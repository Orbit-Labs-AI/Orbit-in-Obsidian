import { boardView, taskKind, todayParts, type BoardView, type Layout } from "../../contracts/board.ts"

const TODAY: BoardView = {
  layout: "today", group: "today", levels: false, done: "all", order: [{ field: "due" }, { field: "priority" }, { field: "rank" }],
  filters: { today: Object.keys(todayParts).filter(part => part !== "later") },
}

export function lookOf(kept: unknown): BoardView {
  if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {}
  const read: BoardView = Object.fromEntries(Object.entries(kept).filter(([name, value]) => boardView.check({ [name]: value }).ok))
  return "layout" in kept && !read.layout ? { ...read, layout: "list" } : read
}
export const layoutOf = (view: BoardView) => (view.layout ?? "today") as Layout
export const askedOf = (view: BoardView): BoardView => layoutOf(view) === "today" ? TODAY : { ...taskKind.views[layoutOf(view)], ...view }
export const countedIn = (view: BoardView): BoardView => askedOf(layoutOf(view) === "today" ? { ...view, layout: "list" } : view)
