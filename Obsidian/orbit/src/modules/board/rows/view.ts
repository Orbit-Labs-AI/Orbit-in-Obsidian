import { headKey, itemKey } from "./rows.ts"
import type { RowView } from "./rows.ts"
import { isFilter } from "../../../shared/filter.ts"

export type StoredView = RowView & { readonly [extension: string]: unknown }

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
  decisions: { sort: "priority", collapsed: { "decisions:archived": true } },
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

function whole(v: unknown): Data {
  if (v !== undefined && !record(v)) throw new TypeError("Invalid saved board view")
  return data(v)
}

function checked(v: Data): StoredView {
  const { search, filters, group, swimlane, order, levels, collapsed, done, showCanceled, layout, fields, density, checkboxes } = v
  if ((search !== undefined && typeof search !== "string")
      || (filters !== undefined && (!record(filters) || !Object.values(filters).every(isFilter)))
      || [group, swimlane].some(key => key != null && (typeof key !== "string" || !key))
      || (order !== undefined && (!Array.isArray(order) || !order.every(item =>
        record(item) && typeof item.field === "string" && item.field && (item.direction === undefined || item.direction === "asc" || item.direction === "desc"))))
      || [levels, showCanceled].some(flag => flag !== undefined && typeof flag !== "boolean")
      || (collapsed !== undefined && (!record(collapsed) || !Object.values(collapsed).every(flag => typeof flag === "boolean")))
      || (done !== undefined && done !== "all" && !(typeof done === "number" && Number.isSafeInteger(done) && done >= 0))
      || (layout !== undefined && typeof layout !== "string")
      || (density !== undefined && density !== "comfortable" && density !== "compact")
      || (checkboxes !== undefined && checkboxes !== "none" && checkboxes !== "marked" && checkboxes !== "all")
      || (fields !== undefined && (!Array.isArray(fields) || !fields.every(key => typeof key === "string")))) {
    throw new TypeError("Invalid board view")
  }
  return v as StoredView
}

export function readView(input: unknown): StoredView {
  if (!record(input)) throw new TypeError("Expected a board view")
  return checked(input)
}

function definedEntries(record: Data): [string, unknown][] {
  return Object.entries(record).filter(([, value]) => value !== undefined)
}

function preferences(input: unknown, tab: BoardTab): Data {
  const raw = data(input)
  if (record(raw.tabs)) {
    const tabOptions = Object.fromEntries(definedEntries(data(raw.tabs[tab])))
    if (typeof tabOptions.sort === "string" && !tabOptions.sort.trim()) delete tabOptions.sort
    return tabOptions
  }
  const { sortBy, sorts, directions, includeBroadcast, postsStatus, postsKind, archivedOpen, showSecondary, ...rest } = raw
  const options = Object.fromEntries(definedEntries(rest))
  if (sortBy !== undefined) options.sort = sortBy
  else if (record(sorts) && sorts[tab] !== undefined) options.sort = sorts[tab]
  if (typeof options.sort === "string" && !options.sort.trim()) delete options.sort
  if (record(directions) && directions[tab] !== undefined) options.dir = directions[tab]
  if (tab === "tasks") {
    if (options.showCanceled == null && typeof showSecondary === "boolean") options.showCanceled = showSecondary
  } else {
    for (const key of ["groupBy", "layout", "showDone", "showCanceled", "fields"]) delete options[key]
    if (tab === "mentions" && typeof includeBroadcast === "boolean") options.broadcast = includeBroadcast
    if (tab === "decisions" && typeof archivedOpen === "boolean") options.collapsed = { "decisions:archived": !archivedOpen }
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

function collapseName(key: string) {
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

function addFilter(target: Data, key: string, value: unknown) {
  const existing = target[key]
  if (Array.isArray(existing) && Array.isArray(value)) {
    const merged = [...existing]
    for (const entry of value) {
      const duplicate = merged.some(item => item === entry || (record(item) && record(entry) && item.ref === entry.ref))
      if (!duplicate) merged.push(entry)
    }
    target[key] = merged
  } else {
    target[key] = value
  }
}

function legacyFilters(raw: Data): Data {
  const result: Data = {}
  for (const [field, value] of Object.entries(raw)) {
    if (field === "query" || value === "" || value === undefined) continue
    const choices = typeof value === "string" ? value.split("\n").map(s => s.trim()).filter(Boolean) : value
    if (Array.isArray(choices) && !choices.length) continue
    if (field === "assignee" && Array.isArray(choices) && choices.length === 1 && choices[0] === "@me") {
      addFilter(result, "concerns", [{ ref: "me" }])
    } else if (field === "assignee" && Array.isArray(choices) && choices.length === 1 && choices[0] === "@involved") {
      addFilter(result, "involved", [{ ref: "me" }])
    } else if (field === "assignee" || field === "assignees") {
      const key = field === "assignee" && "assignees" in raw ? "member" : "assignees"
      if (Array.isArray(choices)) {
        const mapped: unknown[] = []
        for (const choice of choices) {
          if (choice === "@involved") addFilter(result, "involved", [{ ref: "me" }])
          else if (choice === "@me") mapped.push({ ref: "me" })
          else mapped.push(choice === "@unassigned" ? null : choice)
        }
        if (mapped.length) addFilter(result, key, mapped)
      } else {
        addFilter(result, key, choices)
      }
    } else {
      const [key, next] = oldChoice(field, choices, raw)
      addFilter(result, key, next)
    }
  }
  return result
}

export function migrateView({ team, device, saved, visit }: Dev23Views = {}, tab: BoardTab = "tasks"): StoredView {
  const shared = whole(saved)
  whole(shared.filters)
  whole(whole(shared.values).filters)
  const layers = [
    defaults[tab], preferences(team, tab), preferences(device, tab),
    preferences(shared.values ?? shared, tab), preferences(visit, tab),
  ]
  const options: Data = {
    density: "comfortable",
    ...Object.fromEntries(layers.flatMap(layer => definedEntries(layer))),
  }
  const { groupBy, sort, dir, showDone, filters, folded: _legacyFolded, collapsed: _legacyCollapsed, ...rest } = options
  const field = typeof sort === "string" && sort.trim() ? sort : String(defaults[tab].sort)
  const natural = ["priority", "created", "updated", "recent", "activity"].includes(field) ? "desc" : "asc"
  const direction = dir === "asc" || dir === "desc" ? dir : natural
  const collapsed = Object.fromEntries(layers.flatMap(layer => [
    ...definedEntries(data(layer.folded)),
    ...definedEntries(data(layer.collapsed)),
  ].map(([key, value]) => [collapseName(key), value])))
  const raw = data(filters)
  return checked({
    ...rest, collapsed, order: [{ field, direction }], filters: legacyFilters(raw),
    ...(typeof raw.query === "string" ? { search: raw.query } : {}),
    ...(tab === "tasks" ? {
      group: groupBy == null || groupBy === "" || groupBy === "none" ? null : groupField(String(groupBy)),
      done: showDone ? "all" : 0,
      fields: Array.isArray(rest.fields) ? rest.fields.map(name => name === "labels" ? "tags" : name) : [],
    } : {}),
  })
}
