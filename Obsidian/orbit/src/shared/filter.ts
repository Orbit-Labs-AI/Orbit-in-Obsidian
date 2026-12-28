import { addDays, isDay, weekday } from "./day.ts"
import type { Day, Weekday } from "./day.ts"

export type Value = string | number | boolean | null
export type FieldValue = Value | readonly Value[] | undefined
export type NamedValue = { readonly ref: "me" | "note" | "today" }
type DayFilter = { readonly ref: "today" | "this-week" | "before-today" } | { readonly ref: "next-days"; readonly days: number }
type Choices<T> = readonly T[] | { readonly not: readonly T[] }
type Range =
  | { readonly from: string | number; readonly to?: string | number }
  | { readonly from?: string | number; readonly to: string | number }

export type Filter = Choices<Value | NamedValue> | Range | DayFilter
export type Filters = Readonly<Record<string, Filter>>
export type ResolvedFilter = Choices<Value> | Range
export type FilterIssue = { readonly kind: "unresolved-filter"; readonly ref: NamedValue["ref"] | DayFilter["ref"] }

export interface FilterContext {
  readonly me?: string
  readonly note?: string
  readonly today?: Day
  readonly weekStartsOn?: Weekday
}

export interface FieldInfo {
  readonly id: string
  readonly en: string
  readonly zh: string
  readonly type: "text" | "number" | "day" | "boolean" | "choice" | "person" | "file"
  readonly forms: readonly ("in" | "not" | "range")[]
}

function choices(v: unknown) {
  return Array.isArray(v) && v.every(item => item === null || typeof item === "string"
    || typeof item === "boolean" || Number.isFinite(item)
    || (typeof item === "object" && ["me", "note", "today"].includes(item.ref)))
}

export function isFilter(value: unknown): value is Filter {
  if (Array.isArray(value)) return choices(value)
  if (!value || typeof value !== "object") return false
  if ("not" in value) return choices(value.not) && !("from" in value || "to" in value || "ref" in value)
  if ("ref" in value) {
    if ("from" in value || "to" in value) return false
    if (value.ref === "next-days") return "days" in value && typeof value.days === "number" && Number.isSafeInteger(value.days) && value.days > 0
    return value.ref === "today" || value.ref === "this-week" || value.ref === "before-today"
  }
  const from = "from" in value ? value.from : undefined
  const to = "to" in value ? value.to : undefined
  return (from !== undefined || to !== undefined)
    && [from, to].every(bound => bound === undefined || typeof bound === "string" || Number.isFinite(bound))
    && (from === undefined || to === undefined || typeof from === typeof to)
}

export function resolveFilter(filter: Filter, context: FilterContext = {}): ResolvedFilter | FilterIssue {
  if ("ref" in filter) {
    const { ref } = filter
    const { today, weekStartsOn = 1 } = context
    const issue: FilterIssue = { kind: "unresolved-filter", ref }
    if (!isDay(today)) return issue
    if (ref === "today") return [today]
    try {
      if (ref === "before-today") return { to: addDays(today, -1) }
      if (ref === "next-days") return filter.days > 0 ? { from: today, to: addDays(today, filter.days - 1) } : issue
      if (!Number.isInteger(weekStartsOn) || weekStartsOn < 1 || weekStartsOn > 7) return issue
      const from = addDays(today, -((weekday(today) - weekStartsOn + 7) % 7))
      return { from, to: addDays(from, 6) }
    } catch (error) {
      if (error instanceof RangeError) return issue
      throw error
    }
  }
  if ("from" in filter || "to" in filter) return filter
  const values: Value[] = []
  for (const term of "not" in filter ? filter.not : filter) {
    if (term === null || typeof term !== "object") values.push(term)
    else {
      const value = context[term.ref]
      if (!value || (term.ref === "today" && !isDay(value))) return { kind: "unresolved-filter", ref: term.ref }
      values.push(value)
    }
  }
  return "not" in filter ? { not: values } : values
}

function rangeTest({ from, to }: Range) {
  return (v: Value) => (typeof v === "number" || typeof v === "string")
    && (from === undefined || (typeof from === typeof v && v >= from))
    && (to === undefined || (typeof to === typeof v && v <= to))
}

export function compileFilter(filter: Filter, context?: FilterContext, onIssue?: (issue: FilterIssue) => void): (value: FieldValue) => boolean {
  const resolved = resolveFilter(filter, context)
  if ("kind" in resolved) {
    onIssue?.(resolved)
    return () => false
  }
  const excluded = "not" in resolved
  let match: (value: Value) => boolean
  if ("from" in resolved || "to" in resolved) match = rangeTest(resolved)
  else {
    const set = new Set(excluded ? resolved.not : resolved)
    if (!set.size) return () => true
    match = value => set.has(value)
  }
  const single = (v: Value | undefined) => match(v === "" || v === undefined ? null : v)
  return raw => {
    const hit = typeof raw === "object" && raw !== null ? (raw.length ? raw.some(single) : single(null)) : single(raw)
    return excluded !== hit
  }
}
