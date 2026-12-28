import type { FieldInfo, FieldValue, FilterContext, FilterIssue, Filters, Value } from "../../../shared/filter.ts"
export type { Filter, Filters, Value } from "../../../shared/filter.ts"

export type HiddenState = "done" | "canceled" | "archived"

export interface BoardView {
  readonly version: 1
  readonly search?: string
  readonly filters?: Filters
  readonly group?: string | null
  readonly swimlane?: string | null
  readonly order?: readonly Order[]
  readonly levels?: boolean
  readonly collapsed?: Readonly<Record<string, boolean>>
  readonly done?: "all" | number
  readonly showCanceled?: boolean
  readonly layout?: string
  readonly fields?: readonly string[]
  readonly density?: string
  readonly [extension: string]: unknown
}

export interface Order {
  readonly field: string
  readonly direction?: "asc" | "desc"
  readonly [extension: string]: unknown
}

export interface BoardSource<T> {
  id(item: T): string
  parent?(item: T): string | null | undefined
  readonly fields: Readonly<Record<string, Field<T>>>
  readonly context?: FilterContext
  match?(item: T, search: string): boolean
  state?(item: T): "open" | HiddenState
  readonly states?: Readonly<Partial<Record<HiddenState, Readonly<Record<string, readonly Value[]>>>>>
  readonly reparent?: boolean
  canEdit?(item: T, field: string, value: Value): boolean
}

export interface Field<T> {
  read(item: T): FieldValue
  readonly info?: FieldInfo
  readonly values?: readonly { value: Value; label: string }[]
  readonly none?: string
  readonly sum?: boolean
  readonly writable?: boolean
  readonly multiple?: boolean
}

export interface Place {
  readonly group: Value
  readonly swimlane: Value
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
  readonly elsewhere: readonly (Place & { id: string })[]
  readonly collapsed: boolean
}

export interface Totals {
  readonly count: number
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

export interface Cell<T> extends Place, Totals {
  readonly rows: readonly ItemRow<T>[]
  readonly cards: readonly { row: ItemRow<T>; parts: readonly ItemRow<T>[] }[]
}

export type BoardIssue =
  | { kind: "missing-parent" | "ambiguous-parent" | "cycle"; id: string; parent: string }
  | { kind: "duplicate-id"; id: string }
  | { kind: "unknown-field"; field: string }
  | (FilterIssue & { field: string })

export interface BoardRows<T> extends Totals {
  readonly rows: readonly (Head | ItemRow<T>)[]
  readonly groups: readonly Head[]
  readonly swimlanes: readonly Head[]
  readonly cells: readonly Cell<T>[]
  readonly hidden: {
    readonly done: number
    readonly canceled: number
    readonly archived: number
    readonly search: number
    readonly filters: Readonly<Record<string, number>>
    readonly collapsed: number
  }
  readonly issues: readonly BoardIssue[]
}
