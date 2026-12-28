export interface Name {
  readonly zh: string
  readonly en: string
}

export type Value = string | number | boolean | null
export type NamedValue = { readonly ref: "me" | "my-agents" | "note" | "today" }
export type DayFilter =
  | { readonly ref: "today" | "before-today" | "yesterday" | "tomorrow" | `${"this" | "last" | "next"}-${"week" | "month" | "year"}` }
  | { readonly ref: "last-days" | "next-days"; readonly days: number }
  | { readonly ref: "last-weeks" | "next-weeks"; readonly weeks: number }
  | { readonly ref: "last-months" | "next-months"; readonly months: number }

export type Filter =
  | readonly (Value | NamedValue)[]
  | { readonly not: readonly (Value | NamedValue)[] }
  | { readonly from: string | number; readonly to?: string | number }
  | { readonly from?: string | number; readonly to: string | number }
  | DayFilter

export type Filters = Readonly<Record<string, Filter>>

export interface FilterContext {
  readonly me?: string
  readonly myAgents?: readonly string[]
  readonly note?: string
  readonly today?: string
  readonly weekStartsOn?: 1 | 2 | 3 | 4 | 5 | 6 | 7
}

export interface Order {
  readonly field: string
  readonly direction?: "asc" | "desc"
}

export type Density = "comfortable" | "compact"
export type CheckboxChoice = "none" | "marked" | "all"

export interface BoardView {
  readonly layout?: string
  readonly search?: string
  readonly filters?: Filters
  readonly group?: string | null
  readonly swimlane?: string | null
  readonly order?: readonly Order[]
  readonly fields?: readonly string[]
  readonly levels?: boolean
  readonly done?: "all" | number
  readonly showCanceled?: boolean
  readonly checkboxes?: CheckboxChoice
  readonly density?: Density
}

export type HiddenState = "done" | "canceled" | "archived"

export interface Field<T> {
  read(item: T): Value | readonly Value[] | undefined
  readonly values?: readonly { readonly value: Value; readonly label: string }[]
  readonly none?: string
  readonly sum?: boolean
  readonly writable?: boolean
  readonly multiple?: boolean
}

export interface RowSource<T> {
  id(item: T): string
  parent?(item: T): string | null | undefined
  readonly fields: Readonly<Record<string, Field<T>>>
  readonly context?: FilterContext
  match?(item: T, search: string): boolean
  readonly states?: Readonly<Partial<Record<HiddenState, Readonly<Record<string, readonly Value[]>>>>>
  readonly finished?: string
  readonly reparent?: boolean
  mayEdit?(item: T, field: string, value: Value): true | Name
}

export interface Place {
  readonly group: Value
  readonly swimlane: Value
}

export interface Totals {
  readonly count: number
  readonly all: number
  readonly done: number
  readonly sums: Readonly<Record<string, number>>
}

export interface Head extends Totals {
  readonly kind: "group" | "swimlane"
  readonly key: string
  readonly field: string
  readonly value: Value
  readonly label: string
  readonly empty: boolean
  readonly collapsed: boolean
}

export interface ItemRow<T> extends Place {
  readonly kind: "item"
  readonly key: string
  readonly id: string
  readonly item: T
  readonly context: boolean
  readonly home: Place | null
  readonly level: number
  readonly path: readonly string[]
  readonly children: readonly string[]
  readonly elsewhere: readonly (Place & { readonly id: string })[]
  readonly collapsed: boolean
}

export interface Tally {
  readonly chips: Readonly<Record<string, number>>
  readonly values: Readonly<Record<string, readonly { readonly value: Value; readonly label: string; readonly open: number; readonly overdue: number }[]>>
}
