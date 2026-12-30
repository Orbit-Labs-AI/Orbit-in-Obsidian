import { boardView, layouts, taskKind, todayParts, type BoardField, type BoardView, type Filter, type Layout, type LayoutData, type Order, type ShownField } from "../../contracts/board.ts"
import { isProject, type Place } from "./belongs.ts"
import type { NoteFiles } from "./notes.ts"

export type Guests = readonly LayoutData[]

const TODAY: BoardView = {
  layout: "today", group: "today", levels: false, done: "all", order: [{ field: "due" }, { field: "priority" }, { field: "rank" }],
  filters: { today: Object.keys(todayParts).filter(part => part !== "later") },
}

export function lookOf(kept: unknown): BoardView {
  if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {}
  return Object.fromEntries(Object.entries(kept).filter(([name, value]) => value !== undefined && boardView.check({ [name]: value }).ok))
}

export function stripSearch(view: BoardView | null | undefined): BoardView | null {
  if (!view) return null
  const { search: _, ...rest } = view
  return Object.keys(rest).length ? rest : null
}

const parts = { group: ["group"], order: ["order"], levels: ["levels"], closed: ["done", "showCanceled", "showArchived"], fields: ["fields"] } as const satisfies Record<LayoutData["takes"][number], readonly (keyof BoardView)[]>
/** What a layout of another module doesn't take has no effect in it; the view keeps it for the others. */
function takenBy({ takes }: LayoutData, view: BoardView): BoardView {
  const left = Object.entries(parts).filter(([part]) => !takes.includes(part as keyof typeof parts)).flatMap(([, names]) => names as readonly string[])
  return Object.fromEntries(Object.entries(view).filter(([name]) => !left.includes(name)))
}

const isOwn = (layout: string): layout is Layout => Object.hasOwn(layouts, layout)
const beginsOf = (layout: string, guests: Guests): BoardView => isOwn(layout) ? taskKind.views[layout] : guests.find(one => one.layout === layout)!.begins

/** One of the board's own or of another module; what nobody here draws is shown as the list. */
export const layoutOf = (view: BoardView, guests: Guests = []): string => {
  const raw = view.layout ?? "today"
  return isOwn(raw) || guests.some(one => one.layout === raw) ? raw : "list"
}

/** A view may name a note as it was known when it was made; the tasks go by the key that it has now. */
const byKey = (view: BoardView, notes: Pick<NoteFiles, "keyOf"> | undefined): BoardView => {
  const files = view.filters?.["files"], known = (values: readonly unknown[]) => [...new Set(values.map(one => typeof one === "string" ? notes!.keyOf(one) : one))]
  if (!notes || !files) return view
  const now = Array.isArray(files) ? known(files) : "not" in files ? { not: known(files.not) } : files
  return { ...view, filters: { ...view.filters, files: now as Filter } }
}

/** What is asked of the rows; `at` is the place that the title says already. */
export const askedOf = (asked: BoardView, guests: Guests = [], notes?: Pick<NoteFiles, "keyOf">, at: Place = {}): BoardView => {
  const view = byKey(asked, notes), layout = layoutOf(view, guests)
  if (layout === "today") return TODAY
  const { swimlane: _, ...rest } = view, guest = isOwn(layout) ? undefined : guests.find(one => one.layout === layout), merged = { ...beginsOf(layout, guests), ...guest ? takenBy(guest, rest) : layout === "columns" ? view : rest, layout }
  if (layout === "columns") return merged.group === null ? { ...merged, group: "status" } : merged
  return merged.group === "project" && view.group === undefined && isProject(at) ? { ...merged, group: null } : merged
}

export const orderBy = (field: string, down: boolean): readonly Order[] => field === "rank" ? [{ field }] : [{ field, direction: down ? "desc" : "asc" }, { field: "rank" }]

const teamOnly = (field: string) => field in taskKind.fields && (taskKind.fields[field as BoardField] as ShownField).for === "team"
const soloAssignee = (value: unknown) => value === null || typeof value === "string" && value.includes("/") || typeof value === "object" && value !== null && "ref" in value && value.ref === "my-agents"

export function forWorkspace(view: BoardView, workspace: "solo" | "team"): BoardView {
  if (workspace === "team") return view
  const out: Record<string, unknown> = { ...view }
  if (typeof view.group === "string" && teamOnly(view.group)) delete out.group
  if (typeof view.swimlane === "string" && teamOnly(view.swimlane)) delete out.swimlane
  if (view.order) {
    const order = view.order.filter(one => !teamOnly(one.field))
    if (order.length) out.order = order; else delete out.order
  }
  if (view.fields) out.fields = view.fields.filter(field => !teamOnly(field))
  if (view.filters) {
    const filters: Record<string, Filter> = {}
    for (const [field, condition] of Object.entries(view.filters)) {
      if (teamOnly(field)) continue
      if (field === "assignees") {
        if (Array.isArray(condition)) {
          const kept = condition.filter(soloAssignee)
          if (kept.length) filters[field] = kept
        } else if ("not" in condition) {
          const kept = condition.not.filter(soloAssignee)
          if (kept.length) filters[field] = { not: kept }
        }
        continue
      }
      filters[field] = condition
    }
    if (Object.keys(filters).length) out.filters = filters; else delete out.filters
  }
  return out as BoardView
}

export function canUse(field: BoardField, kind: "column" | "group" | "order" | "filter", workspace: "solo" | "team", people: boolean): boolean {
  const meta: ShownField = taskKind.fields[field]
  if (!meta.can?.includes(kind)) return false
  if (workspace === "solo" && meta.for === "team") return false
  if (field === "assignees" && !people) return false
  return true
}

export function fieldsOf(view: BoardView, workspace: "solo" | "team", people: boolean, guests: Guests = [], at: Place = {}): readonly BoardField[] {
  const layout = layoutOf(view, guests), raw = (layout === "today" ? view.fields ?? taskKind.views.list.fields : askedOf(view, guests).fields) ?? []
  const seen = new Set<BoardField>(), out: BoardField[] = []
  for (const id of raw) {
    if (!(id in taskKind.fields)) continue
    const field = id as BoardField
    if (!view.fields && (layout === "table" && id === "project" && isProject(at) || layout === "columns" && id === view.swimlane)) continue
    if (seen.has(field) || !canUse(field, "column", workspace, people)) continue
    seen.add(field)
    out.push(field)
  }
  return out
}
