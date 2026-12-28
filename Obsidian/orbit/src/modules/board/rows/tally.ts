import type { BoardView, Field, Filters, RowSource, Tally, Value } from "../../../contracts/board.ts"
import { compileFilter, isFilter } from "../../../shared/filter.ts"
import { fieldOf, normalizeValue, searchMatcher, stateMatcher, stateRequested, valueOrder } from "./fields.ts"

export type ChipSpec = Filters | { readonly filters: Filters }

export interface TallyAsk {
  readonly chips?: Readonly<Record<string, ChipSpec>>
  readonly fields?: readonly string[]
  readonly overdue?: string
}

interface FieldTally<T> {
  readonly name: string
  readonly field: Field<T>
  readonly labels: Map<Value, string>
  readonly buckets: Map<Value, { open: number; overdue: number }>
  readonly compare: (a: Value, b: Value) => number
}

function chipFilters(spec: ChipSpec): Filters {
  if ("filters" in spec && spec.filters !== null && typeof spec.filters === "object" && !Array.isArray(spec.filters) && !isFilter(spec.filters)) {
    return spec.filters as Filters
  }
  return spec as Filters
}

function recordField<T>(entry: FieldTally<T>, item: T, late: boolean) {
  const bump = (value: Value) => {
    let bucket = entry.buckets.get(value)
    if (!bucket) entry.buckets.set(value, bucket = { open: 0, overdue: 0 })
    bucket.open++
    if (late) bucket.overdue++
  }
  const raw = entry.field.read(item)
  if (typeof raw === "object" && raw !== null) {
    if (!raw.length) {
      bump(null)
    } else if (raw.length === 1) {
      bump(normalizeValue(raw[0]))
    } else {
      const seen = new Set<Value>()
      for (const one of raw) {
        const value = normalizeValue(one)
        if (seen.has(value)) continue
        seen.add(value)
        bump(value)
      }
    }
  } else {
    bump(normalizeValue(raw))
  }
}

export function tally<T>(items: readonly T[], source: RowSource<T>, view: BoardView, ask: TallyAsk = {}): Tally {
  const search = view.search?.trim()
  const match = searchMatcher(source)
  const stateOf = stateMatcher(source)
  const viewFilters = Object.entries(view.filters ?? {}).map(([name, filter]) => {
    const field = fieldOf(source, name)
    const accepts = compileFilter(filter, source.context)
    return { name, test: (item: T) => !!field && accepts(field.read(item)) }
  })

  const compiledChips = Object.entries(ask.chips ?? {}).map(([name, spec]) => {
    const filters = chipFilters(spec)
    const clicked = { ...view.filters, ...filters }
    const tests = Object.entries(filters).map(([fieldName, filter]) => {
      const field = fieldOf(source, fieldName)
      const accepts = compileFilter(filter, source.context)
      return (item: T) => !!field && accepts(field.read(item))
    })
    return {
      name,
      tests,
      replaces: new Set(Object.keys(filters)),
      doneLimit: view.done === "all" || stateRequested(source, clicked, "done") ? Infinity : Math.max(0, Math.floor(view.done ?? 0)),
      canceled: view.showCanceled || stateRequested(source, clicked, "canceled"),
      archived: view.showArchived || stateRequested(source, clicked, "archived"),
      shown: 0,
      done: 0,
    }
  })

  const fieldEntries: FieldTally<T>[] = []
  const fieldByName = new Map<string, FieldTally<T>>()
  for (const name of ask.fields ?? []) {
    if (fieldByName.has(name)) continue
    const field = fieldOf(source, name)
    if (!field) continue
    const labels = new Map(field.values?.map(entry => [entry.value, entry.label]))
    if (field.none !== undefined) labels.set(null, field.none)
    const buckets = new Map<Value, { open: number; overdue: number }>()
    for (const value of labels.keys()) buckets.set(value, { open: 0, overdue: 0 })
    const entry: FieldTally<T> = { name, field, labels, buckets, compare: valueOrder(field) }
    fieldEntries.push(entry)
    fieldByName.set(name, entry)
  }

  const overdueField = fieldOf(source, ask.overdue ?? "overdue")
  const isOverdue = (item: T) => {
    if (!overdueField) return false
    const raw = overdueField.read(item)
    return typeof raw === "object" && raw !== null ? raw.includes(true) : raw === true
  }

  const failed: string[] = []
  for (const item of items) {
    if (search && !match(item, search)) continue
    failed.length = 0
    for (const filter of viewFilters) if (!filter.test(item)) failed.push(filter.name)
    const state = stateOf(item)
    for (const chip of compiledChips) {
      if ((state === "canceled" && !chip.canceled) || (state === "archived" && !chip.archived) || (state === "done" && chip.doneLimit === 0)) continue
      if (!failed.every(name => chip.replaces.has(name)) || !chip.tests.every(test => test(item))) continue
      if (state === "done") chip.done++
      else chip.shown++
    }
    if (state !== "open" || failed.length > 1 || !fieldEntries.length) continue
    if (!failed.length) {
      const late = isOverdue(item)
      for (const entry of fieldEntries) recordField(entry, item, late)
    } else {
      const own = fieldByName.get(failed[0]!)
      if (own) recordField(own, item, isOverdue(item))
    }
  }

  const chips: Record<string, number> = {}
  for (const chip of compiledChips) chips[chip.name] = chip.shown + Math.min(chip.done, chip.doneLimit)

  const values: Record<string, readonly { readonly value: Value; readonly label: string; readonly open: number; readonly overdue: number }[]> = {}
  for (const name of ask.fields ?? []) {
    const entry = fieldByName.get(name)
    if (!entry) {
      values[name] = []
      continue
    }
    values[name] = [...entry.buckets.keys()].sort(entry.compare).map(value => {
      const counts = entry.buckets.get(value)!
      return { value, label: entry.labels.get(value) ?? String(value ?? ""), open: counts.open, overdue: counts.overdue }
    })
  }
  return { chips, values }
}
