import type { BoardView, Field, Filters, HiddenState, RowSource, Tally, Value } from "../../../contracts/board.ts"
import { isFilter } from "../../../shared/filter.ts"
import { fieldOf, filterTest, normalizeValue, searchMatcher, stateMatcher, stateRequested, valueOrder } from "./fields.ts"

export type ChipSpec = Filters | { readonly filters: Filters }

export interface TallyAsk {
  readonly chips?: Readonly<Record<string, ChipSpec>>
  readonly fields?: readonly string[]
}

type Counts = Record<"open" | HiddenState, number>

interface FieldTally<T> {
  readonly name: string
  readonly field: Field<T>
  readonly labels: Map<Value, string>
  readonly buckets: Map<Value, Counts>
  readonly compare: (a: Value, b: Value) => number
}

function chipFilters(spec: ChipSpec): Filters {
  if ("filters" in spec && spec.filters !== null && typeof spec.filters === "object" && !Array.isArray(spec.filters) && !isFilter(spec.filters)) {
    return spec.filters as Filters
  }
  return spec as Filters
}

const counts = (): Counts => ({ open: 0, done: 0, canceled: 0, archived: 0 })

function recordField<T>(entry: FieldTally<T>, item: T, state: keyof Counts) {
  const bump = (value: Value) => {
    let bucket = entry.buckets.get(value)
    if (!bucket) entry.buckets.set(value, bucket = counts())
    bucket[state]++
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
  const viewFilters = Object.entries(view.filters ?? {}).map(([name, filter]) => ({
    name,
    test: filterTest(fieldOf(source, name), filter, source.context),
  }))

  const shows = (filters: Filters | undefined) => ({
    doneLimit: view.done === "all" || stateRequested(source, filters, "done") ? Infinity : Math.max(0, Math.floor(view.done ?? 0)),
    canceled: view.showCanceled || stateRequested(source, filters, "canceled"),
    archived: view.showArchived || stateRequested(source, filters, "archived"),
  })
  const compiledChips = Object.entries(ask.chips ?? {}).map(([name, spec]) => {
    const filters = chipFilters(spec)
    const clicked = { ...view.filters, ...filters }
    const tests = Object.entries(filters).map(([fieldName, filter]) => filterTest(fieldOf(source, fieldName), filter, source.context))
    return {
      name,
      tests,
      replaces: new Set(Object.keys(filters)),
      ...shows(clicked),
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
    const buckets = new Map<Value, Counts>()
    for (const value of labels.keys()) buckets.set(value, counts())
    const entry: FieldTally<T> = { name, field, labels, buckets, compare: valueOrder(field) }
    fieldEntries.push(entry)
    fieldByName.set(name, entry)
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
    if (failed.length > 1 || !fieldEntries.length) continue
    if (!failed.length) {
      for (const entry of fieldEntries) recordField(entry, item, state)
    } else {
      const own = fieldByName.get(failed[0]!)
      if (own) recordField(own, item, state)
    }
  }

  const chips: Record<string, number> = {}
  for (const chip of compiledChips) chips[chip.name] = chip.shown + Math.min(chip.done, chip.doneLimit)

  const values: Record<string, readonly { readonly value: Value; readonly label: string; readonly count: number }[]> = {}
  for (const name of ask.fields ?? []) {
    const entry = fieldByName.get(name)
    if (!entry) {
      values[name] = []
      continue
    }
    values[name] = [...entry.buckets.keys()].sort(entry.compare).map(value => {
      const found = entry.buckets.get(value)!, { doneLimit, canceled, archived } = shows({ ...view.filters, [name]: [value] })
      const count = found.open + Math.min(found.done, doneLimit) + (canceled ? found.canceled : 0) + (archived ? found.archived : 0)
      return { value, label: entry.labels.get(value) ?? String(value ?? ""), count }
    })
  }
  return { chips, values }
}

export function lazyTally<T>(items: readonly T[], source: RowSource<T>, view: BoardView, ask: TallyAsk = {}): Tally {
  const { chips } = ask.chips ? tally(items, source, view, { chips: ask.chips }) : { chips: {} }
  let values: Tally["values"] | undefined
  return {
    chips,
    get values() {
      return values ??= ask.fields?.length ? tally(items, source, view, { fields: ask.fields }).values : {}
    },
  }
}
