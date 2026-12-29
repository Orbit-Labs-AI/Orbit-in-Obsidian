import { compileFilter, resolveFilter, type FieldValue, type FilterIssue, type ResolvedFilter } from "../../../shared/filter.ts"
import type { BoardView, Field, Filter, FilterContext, Filters, HiddenState, RowSource, Value } from "../../../contracts/board.ts"
import type { BoardIssue } from "./rows.ts"
import { rankKey } from "../../../shared/rank.ts"

const hiddenStates: readonly HiddenState[] = ["archived", "canceled", "done"]
const GUARD = Symbol("board.field.guard")

type Guarded<T> = Field<T> & { readonly [GUARD]?: (item: T, resolved: ResolvedFilter) => boolean }

export function guardField<T>(field: Field<T>, test: (item: T, resolved: ResolvedFilter) => boolean): Field<T> {
  return Object.defineProperty(field, GUARD, { value: test })
}

export function filterTest<T>(
  field: Field<T> | undefined,
  filter: Filter,
  context: FilterContext | undefined,
  onIssue?: (issue: FilterIssue) => void,
): (item: T) => boolean {
  const resolved = resolveFilter(filter, context)
  if ("kind" in resolved) {
    onIssue?.(resolved)
    return () => false
  }
  if (!field) return () => false
  if (Array.isArray(resolved) && resolved.length === 0) return () => false
  const accepts = compileFilter(filter, context)
  const may = (field as Guarded<T>)[GUARD]
  return may ? (item: T) => may(item, resolved) && accepts(field.read(item)) : (item: T) => accepts(field.read(item))
}

export function normalizeValue(value: Value | undefined): Value {
  return value === "" || value == null || (typeof value === "number" && !Number.isFinite(value)) ? null : value
}

export function fieldOf<T>(source: RowSource<T>, name: string): Field<T> | undefined {
  const field = Object.hasOwn(source.fields, name) ? source.fields[name] : undefined
  if (name !== "parent") return field
  return { ...field, read: item => source.parent?.(item), writable: !!source.reparent && field?.writable !== false }
}

export function first(value: FieldValue): Value {
  const one = Array.isArray(value) ? value[0] : value
  return normalizeValue(one)
}

export function positionOf(raw: FieldValue, id: string) {
  const value = first(raw)
  return rankKey(typeof value === "boolean" ? null : value, id)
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

export function query<T>(source: RowSource<T>, view: BoardView, issues: BoardIssue[]) {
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
    return { name, test: filterTest(field, filter, source.context, issue => issues.push({ ...issue, field: name })) }
  })
  const hidden = {
    done: 0, canceled: 0, archived: 0, search: 0, collapsed: 0,
    filters: Object.fromEntries(filters.map(f => [f.name, 0])),
  }
  const search = view.search?.trim()
  const match = searchMatcher(source)
  const stateOf = stateMatcher(source)
  const doneLimit = view.done === "all" || stateRequested(source, view.filters, "done") ? Infinity : Math.max(0, Math.floor(view.done ?? 0))
  const canceled = view.showCanceled || stateRequested(source, view.filters, "canceled")
  const archived = view.showArchived || stateRequested(source, view.filters, "archived")
  const finished = source.finished ? fieldOf(source, source.finished) : undefined
  function classify(item: T): "open" | HiddenState | null {
    for (const filter of filters) {
      if (filter.test(item)) continue
      hidden.filters[filter.name]!++
      return null
    }
    if (search && !match(item, search)) {
      hidden.search++
      return null
    }
    return stateOf(item)
  }
  const order = (view.order ?? []).flatMap(({ field: name, direction }) => {
    const field = resolve(name)
    if (!field) return []
    const compareValues = valueOrder(field, direction === "desc")
    const key = (item: T, id: string) => {
      const raw = field.order ? field.order(item) : field.read(item)
      return name === "rank" && !field.order ? positionOf(raw, id) : first(raw)
    }
    return [{ key, compareValues }]
  })
  return { classify, hidden, order, resolve, doneLimit, canceled, archived, finished }
}

export function searchMatcher<T>(source: RowSource<T>): (item: T, term: string) => boolean {
  return source.match ?? ((item: T, term: string) => {
    const needle = term.toLowerCase()
    return source.id(item).toLowerCase().includes(needle)
      || Object.values(source.fields).some(f => String(f.read(item) ?? "").toLowerCase().includes(needle))
  })
}

export function stateRequested<T>(source: RowSource<T>, filters: Filters | undefined, state: HiddenState): boolean {
  const rules = source.states?.[state]
  if (!rules || !filters) return false
  for (const [name, values] of Object.entries(rules)) {
    if (!Object.hasOwn(filters, name)) continue
    const resolved = resolveFilter(filters[name]!, source.context)
    if (Array.isArray(resolved) && resolved.some(value => values.includes(value))) return true
  }
  return false
}

export function stateMatcher<T>(source: RowSource<T>): (item: T) => "open" | HiddenState {
  const matchers = hiddenStates.flatMap(state => {
    const rules = source.states?.[state]
    if (!rules) return []
    const checks = Object.entries(rules).flatMap(([name, values]) => {
      const field = fieldOf(source, name)
      if (!field || !values.length) return []
      const set = new Set(values)
      const has = (value: Value | undefined) => set.has(normalizeValue(value))
      return [(item: T) => {
        const raw = field.read(item)
        return typeof raw === "object" && raw !== null ? (raw.length ? raw.some(has) : has(null)) : has(raw)
      }]
    })
    return checks.length ? [{ state, test: (item: T) => checks.some(check => check(item)) }] : []
  })
  return (item: T) => {
    for (const matcher of matchers) if (matcher.test(item)) return matcher.state
    return "open"
  }
}
