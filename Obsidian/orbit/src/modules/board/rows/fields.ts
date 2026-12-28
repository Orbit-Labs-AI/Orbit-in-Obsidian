import type { BoardIssue, BoardSource, BoardView, Field, Filter, Value } from "./types.ts"
import { rankKey } from "./rank.ts"

export function fieldOf<T>(source: BoardSource<T>, name: string): Field<T> | undefined {
  if (name === "parent") return { read: item => source.parent?.(item), writable: !!source.reparent }
  return Object.hasOwn(source.fields, name) ? source.fields[name] : undefined
}

export function first(value: ReturnType<Field<unknown>["read"]>): Value {
  const one = Array.isArray(value) ? value[0] : value
  return one === "" || one == null ? null : one
}

function compare(a: Value, b: Value): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  if (typeof a !== typeof b) return typeof a < typeof b ? -1 : 1
  return a < b ? -1 : 1
}

export function valueOrder<T>(field: Field<T>, reverse = false) {
  const index = new Map(field.values?.map(({ value }, i) => [value, i]))
  return (a: Value, b: Value) => {
    if (a === b) return 0
    const left = index.get(a)
    const right = index.get(b)
    if (left === undefined && right !== undefined) return 1
    if (left !== undefined && right === undefined) return -1
    const delta = left !== undefined && right !== undefined ? left - right : compare(a, b)
    return reverse && a !== null && b !== null ? -delta : delta
  }
}

function isList(value: Filter): value is readonly Value[] {
  return Array.isArray(value)
}

function accepts<T>(field: Field<T>, filter: Filter) {
  const excluded = !isList(filter) && "not" in filter
  const values = isList(filter) ? filter : excluded ? filter.not : null
  if (values?.length === 0) return () => true
  const choices = values && new Set(values)
  const match = (v: Value) => {
    if (choices) return choices.has(v)
    if (isList(filter) || "not" in filter || (typeof v !== "number" && typeof v !== "string")) return false
    const { from, to } = filter
    return (from === undefined || (typeof from === typeof v && v >= from))
      && (to === undefined || (typeof to === typeof v && v <= to))
  }
  return (item: T) => {
    const raw = field.read(item)
    const found = Array.isArray(raw) && raw.length ? raw.some(v => match(first(v))) : match(first(raw))
    return excluded !== found
  }
}

export function query<T>(source: BoardSource<T>, view: BoardView, issues: BoardIssue[]) {
  const unknown = new Set<string>()
  function resolve(name: string) {
    const field = fieldOf(source, name)
    if (!field && !unknown.has(name)) {
      issues.push({ kind: "unknown-field", field: name })
      unknown.add(name)
    }
    return field
  }
  const filters = Object.entries(view.filters ?? {}).map(([name, filter]) => {
    const field = resolve(name)
    return { name, test: field ? accepts(field, filter) : () => false }
  })
  const hidden = {
    done: 0, canceled: 0, archived: 0, search: 0, folded: 0,
    filters: Object.fromEntries(filters.map(f => [f.name, 0])),
  }
  const search = view.search?.trim()
  const match = source.match ?? ((item: T, term: string) => {
    const needle = term.toLowerCase()
    return source.id(item).toLowerCase().includes(needle)
      || Object.values(source.fields).some(f => String(f.read(item) ?? "").toLowerCase().includes(needle))
  })
  const status = fieldOf(source, "status")
  const explicit = view.filters?.status
  const requested = (state: string) => explicit && isList(explicit) && explicit.includes(state)
  const done = view.done === "all" || requested("done") ? Infinity : Math.max(0, Math.floor(view.done ?? 0))
  const canceled = view.showCanceled || requested("canceled")
  const archived = requested("archived")
  let shownDone = 0
  function include(item: T) {
    for (const filter of filters) {
      if (filter.test(item)) continue
      hidden.filters[filter.name]!++
      return false
    }
    if (search && !match(item, search)) {
      hidden.search++
      return false
    }
    const state = source.state ? source.state(item) : status?.read(item)
    if ((state === "done" && shownDone++ >= done) || (state === "canceled" && !canceled) || (state === "archived" && !archived)) {
      hidden[state]++
      return false
    }
    return true
  }
  const order = (view.order ?? []).flatMap(({ field: name, direction }) => {
    const field = resolve(name)
    if (!field) return []
    const compareValues = valueOrder(field, direction === "desc")
    const key = (item: T, id: string) => {
      const value = first(field.read(item))
      return name === "rank" ? rankKey(typeof value === "boolean" ? null : value, id) : value
    }
    return [{ key, compareValues }]
  })
  return { include, hidden, order, resolve }
}
