import { addDays, addMonths, isDay, weekday } from "./day.ts"
import type { Day, Weekday } from "./day.ts"

export type Value = string | number | boolean | null
export type FieldValue = Value | readonly Value[] | undefined
export type NamedValue = { readonly ref: "me" | "my-agents" | "note" | "today" }
type Direction = "last" | "next"
export type DayFilter =
  | { readonly ref: "today" | "before-today" | "yesterday" | "tomorrow" | `${"this" | Direction}-${"week" | "month" | "year"}` }
  | { readonly ref: `${Direction}-days`; readonly days: number }
  | { readonly ref: `${Direction}-weeks`; readonly weeks: number }
  | { readonly ref: `${Direction}-months`; readonly months: number }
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
  readonly myAgents?: readonly string[]
  readonly note?: string
  readonly today?: Day
  readonly weekStartsOn?: Weekday
}

export interface FieldInfo {
  readonly id: string
  readonly also?: readonly string[]
  readonly en: string
  readonly zh: string
  readonly type: "text" | "number" | "day" | "boolean" | "choice" | "person" | "file"
  readonly forms: readonly ("in" | "not" | "range")[]
}

function choices(v: unknown) {
  return Array.isArray(v) && v.every(item => item === null || typeof item === "string"
    || typeof item === "boolean" || Number.isFinite(item)
    || (typeof item === "object" && ["me", "my-agents", "note", "today"].includes(item.ref)))
}

function positive(n: unknown) {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0
}

export function isFilter(value: unknown): value is Filter {
  if (Array.isArray(value)) return choices(value)
  if (!value || typeof value !== "object") return false
  if ("not" in value) return choices(value.not) && !("from" in value || "to" in value || "ref" in value)
  if ("ref" in value) {
    if ("from" in value || "to" in value) return false
    if (typeof value.ref !== "string") return false
    if (/^(last|next)-days$/.test(value.ref)) return "days" in value && positive(value.days)
    if (/^(last|next)-weeks$/.test(value.ref)) return "weeks" in value && positive(value.weeks)
    if (/^(last|next)-months$/.test(value.ref)) return "months" in value && positive(value.months)
    return /^(today|tomorrow|yesterday|before-today|(this|next|last)-(week|month|year))$/.test(value.ref)
  }
  const from = "from" in value ? value.from : undefined
  const to = "to" in value ? value.to : undefined
  return (from !== undefined || to !== undefined)
    && [from, to].every(bound => bound === undefined || typeof bound === "string" || Number.isFinite(bound))
    && (from === undefined || to === undefined || typeof from === typeof to)
}

function period(filter: DayFilter, today: Day, weekStartsOn: Weekday): ResolvedFilter {
  const { ref } = filter
  if (ref === "today") return [today]
  if (ref === "tomorrow" || ref === "yesterday") return [addDays(today, ref === "tomorrow" ? 1 : -1)]
  if (ref === "before-today") return { to: addDays(today, -1) }
  const shift = ref.startsWith("next-") ? 1 : ref.startsWith("last-") ? -1 : 0
  if ("days" in filter || "weeks" in filter || "months" in filter) {
    const far = "months" in filter
      ? addDays(addMonths(today, shift * filter.months), -shift)
      : addDays(today, shift * (("weeks" in filter ? filter.weeks * 7 : filter.days) - 1))
    return shift > 0 ? { from: today, to: far } : { from: far, to: today }
  }
  if (ref.endsWith("-week")) {
    const from = addDays(today, shift * 7 - ((weekday(today) - weekStartsOn + 7) % 7))
    return { from, to: addDays(from, 6) }
  }
  const year = ref.endsWith("-year")
  const months = year ? 12 : 1
  const start = year ? today.slice(0, 4) + "-01-01" : today.slice(0, 7) + "-01"
  const from = addMonths(start, shift * months)
  return { from, to: addDays(addMonths(from, months), -1) }
}

export function resolveFilter(filter: Filter, context: FilterContext = {}): ResolvedFilter | FilterIssue {
  if ("ref" in filter) {
    const { ref } = filter
    const { today, weekStartsOn = 1 } = context
    const issue: FilterIssue = { kind: "unresolved-filter", ref }
    if (!isDay(today) || !isFilter(filter) || !Number.isInteger(weekStartsOn) || weekStartsOn < 1 || weekStartsOn > 7) return issue
    try {
      return period(filter, today, weekStartsOn)
    } catch (error) {
      if (error instanceof RangeError) return issue
      throw error
    }
  }
  if ("from" in filter || "to" in filter) return filter
  const values: Value[] = []
  for (const term of "not" in filter ? filter.not : filter) {
    if (term === null || typeof term !== "object") values.push(term)
    else if (term.ref === "my-agents") {
      if (!context.myAgents) return { kind: "unresolved-filter", ref: term.ref }
      for (const agent of context.myAgents) values.push(agent)
    } else {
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
    match = value => set.has(value)
  }
  const single = (v: Value | undefined) => match(v === "" || v === undefined ? null : v)
  return raw => {
    const hit = typeof raw === "object" && raw !== null ? (raw.length ? raw.some(single) : single(null)) : single(raw)
    return excluded !== hit
  }
}
