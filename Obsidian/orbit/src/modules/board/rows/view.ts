import { headKey, itemKey } from "./rows.ts"
import type { BoardView } from "./types.ts"
import { isFilter } from "../../../shared/filter.ts"

type Data = Record<string, unknown>
export type BoardTab = "tasks" | "decisions" | "mentions" | "reviews" | "posts" | "notices"

export interface Dev23Views {
  team?: unknown
  device?: unknown
  saved?: unknown
  visit?: unknown
}

const defaults: Record<BoardTab, Data> = {
  tasks: {
    layout: "list", groupBy: "status", sort: "created", showDone: false, showCanceled: false,
    fields: ["priority", "labels", "project", "due", "assignees"],
  },
  decisions: { sort: "priority", folded: { "decisions:archived": true } },
  mentions: { sort: "activity", broadcast: true },
  reviews: { sort: "updated" },
  posts: { sort: "activity", state: "unresolved" },
  notices: { sort: "recent", audience: [] },
}

function record(v: unknown): v is Data {
  return v !== null && typeof v === "object" && !Array.isArray(v)
}

function data(v: unknown): Data {
  return record(v) ? v : {}
}

function checked(v: Data): BoardView {
  const { search, filters, group, swimlane, order, levels, folded, done, showCanceled, layout, fields, density } = v
  if ((search !== undefined && typeof search !== "string")
      || (filters !== undefined && (!record(filters) || !Object.values(filters).every(isFilter)))
      || [group, swimlane].some(key => key != null && (typeof key !== "string" || !key))
      || (order !== undefined && (!Array.isArray(order) || !order.every(item =>
        record(item) && typeof item.field === "string" && item.field && (item.direction === undefined || item.direction === "asc" || item.direction === "desc"))))
      || [levels, showCanceled].some(flag => flag !== undefined && typeof flag !== "boolean")
      || (folded !== undefined && (!record(folded) || !Object.values(folded).every(flag => typeof flag === "boolean")))
      || (done !== undefined && done !== "all" && !(typeof done === "number" && Number.isSafeInteger(done) && done >= 0))
      || [layout, density].some(option => option !== undefined && typeof option !== "string")
      || (fields !== undefined && (!Array.isArray(fields) || !fields.every(key => typeof key === "string")))) {
    throw new TypeError("Invalid board view")
  }
  return v as BoardView
}

export function readView(input: unknown): BoardView {
  if (!record(input)) throw new TypeError("Expected a board view")
  if (!Object.hasOwn(input, "version")) return migrateView({ saved: input })
  if (input.version !== 1) throw new RangeError("Unsupported board view version")
  return checked(input)
}

function preferences(input: unknown, tab: BoardTab): Data {
  const raw = data(input)
  if (record(raw.tabs)) return data(raw.tabs[tab])
  const { sortBy, sorts, directions, includeBroadcast, postsStatus, postsKind, archivedOpen, showSecondary, ...options } = raw
  if (sortBy !== undefined) options.sort = sortBy
  else if (record(sorts) && tab in sorts) options.sort = sorts[tab]
  if (record(directions) && tab in directions) options.dir = directions[tab]
  if (tab === "tasks") {
    if (options.showCanceled == null && typeof showSecondary === "boolean") options.showCanceled = showSecondary
  } else {
    for (const key of ["groupBy", "layout", "showDone", "showCanceled", "fields"]) delete options[key]
    if (tab === "mentions" && typeof includeBroadcast === "boolean") options.broadcast = includeBroadcast
    if (tab === "decisions" && typeof archivedOpen === "boolean") options.folded = { "decisions:archived": !archivedOpen }
    if (tab === "posts") {
      if (typeof postsStatus === "string") options.state = postsStatus
      if (typeof postsKind === "string" && postsKind !== "all") options.filters = { kind: [postsKind] }
    }
  }
  return options
}

function groupField(name: string) {
  return name === "assignee" ? "assignees" : name
}

function foldName(key: string) {
  const colon = key.indexOf(":")
  if (colon < 0) return key
  const field = key.slice(0, colon)
  const value = key.slice(colon + 1)
  if (field === "children") return itemKey(value)
  if (!["status", "assignee", "priority", "project"].includes(field)) return key
  return headKey("group", groupField(field), value || null)
}

function interval(choice: string) {
  return /^(daily|weekdays|weekly|biweekly|monthly|every (?!0+ )\d{1,3} (day|week|month)s?)$/i.test(choice)
}

function oldChoice(field: string, values: unknown, raw: Data): [string, unknown] {
  if (field === "label" || field === "labels") return ["tags", values]
  if (field === "cycle" && Array.isArray(values) && values.every(v => typeof v === "string")) {
    if (values.every(interval)) return ["repeat", values]
    if (!values.some(interval) && !raw.label && !raw.labels && !raw.tags) return ["tags", values]
  }
  if (field === "due" && Array.isArray(values)) {
    if (values.every(v => v === "week" || v === "today")) {
      return ["due", values.includes("week") ? { ref: "next-days", days: 8 } : { ref: "today" }]
    }
    if (values.length === 1 && values[0] === "none") return ["due", [null]]
    if (values.length === 1 && values[0] === "overdue") return ["overdue", [true]]
    return ["dueWindow", values]
  }
  return [field, values]
}

function legacyFilters(raw: Data): Data {
  const entries: [string, unknown][] = []
  for (const [field, value] of Object.entries(raw)) {
    if (field === "query" || value === "") continue
    const choices = typeof value === "string" ? value.split("\n").map(s => s.trim()).filter(Boolean) : value
    if (Array.isArray(choices) && !choices.length) continue
    if (field === "assignee" && value === "@me") entries.push(["concerns", [{ ref: "me" }]])
    else if (field === "assignee" || field === "assignees") {
      const key = field === "assignee" && "assignees" in raw ? "member" : "assignees"
      entries.push([key, Array.isArray(choices) ? choices.map(v => v === "@unassigned" ? null : v) : choices])
    } else entries.push(oldChoice(field, choices, raw))
  }
  return Object.fromEntries(entries)
}

export function migrateView({ team, device, saved, visit }: Dev23Views = {}, tab: BoardTab = "tasks"): BoardView {
  const shared = data(saved)
  const layers = [
    defaults[tab], preferences(team, tab), preferences(device, tab),
    preferences(shared.values ?? shared, tab), preferences(visit, tab),
  ]
  const options: Data = { density: "comfortable", ...Object.fromEntries(layers.flatMap(layer => Object.entries(layer))) }
  const { groupBy, sort, dir, showDone, filters, ...rest } = options
  const field = String(sort)
  const natural = ["priority", "created", "updated", "recent", "activity"].includes(field) ? "desc" : "asc"
  const direction = dir === "asc" || dir === "desc" ? dir : natural
  const folded = Object.fromEntries(layers.flatMap(layer => Object.entries(data(layer.folded)).map(([key, value]) => [foldName(key), value])))
  const raw = data(filters)
  return checked({
    ...rest, version: 1, folded, order: [{ field, direction }], filters: legacyFilters(raw),
    ...(typeof raw.query === "string" ? { search: raw.query } : {}),
    ...(tab === "tasks" ? {
      group: groupBy === "none" ? null : groupField(String(groupBy)),
      done: showDone ? "all" : 0,
      fields: Array.isArray(rest.fields) ? rest.fields.map(name => name === "labels" ? "tags" : name) : [],
    } : {}),
  })
}
