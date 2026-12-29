import type { BoardView, Value } from "../../../contracts/board.ts"
import { rankKey } from "../../../shared/rank.ts"
import type { Spot } from "../../../ui/index.ts"
import type { DropTarget } from "../rows/drop.ts"
import type { Item } from "../tasks.ts"
import type { Row } from "./board.ts"

interface Place {
  readonly row: Row
  readonly rank: string
  previous?: Place
  next?: Place
  below?: Place
}

export const byHand = (view: BoardView) => view.order?.[0]?.field === "rank"

/** A line between two rows is anchored to one sibling. In an automatic order the other visible neighbour is not necessarily next to it by hand. */
export function placesOf(rows: readonly Row[], view: BoardView) {
  const places = new Map<string, Place>(), groups = new Map<string, Place[]>()
  const cell = (group: Value, band: Value, parent: string | null) => JSON.stringify([group, band, view.levels === false ? null : parent])
  for (const row of rows) {
    const name = cell(row.group, row.swimlane, row.item.parent), family = groups.get(name) ?? []
    const one: Place = { row, rank: rankKey(row.item.row.rank, row.id) }
    const previous = family.at(-1)
    if (previous) previous.below = one
    family.push(one)
    groups.set(name, family)
    places.set(row.key, one)
  }
  for (const family of groups.values()) {
    if (!byHand(view)) family.sort((a, b) => a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0)
    for (let at = 1; at < family.length; at++) {
      family[at]!.previous = family[at - 1]!
      family[at - 1]!.next = family[at]!
    }
  }
  const itemOf = (id: string) => places.get(id)?.row.item
  const targetOf = (item: Item, to: Spot): DropTarget | undefined => {
    if (to.at === "group") {
      const group = to.id || null
      if (!to.end) return { kind: "group", value: group }
      const family = groups.get(cell(group, null, view.group === "parents" ? group : null))
      const last = family?.at(-1), after = last?.row.id === item.key ? last.previous : last
      return { kind: "end", group, after: after?.row.id ?? null, changeId: item.key }
    }
    if (to.at === "cell") return { kind: "cell", group: to.id || null, swimlane: to.band || null }
    if (to.at === "onto") {
      const row = places.get(to.id)?.row
      return row && { kind: "onto", id: row.id, cell: { group: row.group, swimlane: row.swimlane } }
    }
    let left = to.after === null ? undefined : places.get(to.after), right = to.before === null ? undefined : places.get(to.before)
    if (to.after !== null && !left || to.before !== null && !right || left === right) return
    if (!byHand(view) && !right) right = left?.below
    if (!byHand(view) && right) left = undefined
    if (left && !right) {
      right = left.next
      if (right?.row.id === item.key) right = right.next
    } else if (right && !left) {
      left = right.previous
      if (left?.row.id === item.key) left = left.previous
    }
    return { kind: "between", after: left?.row.id ?? null, before: right?.row.id ?? null, changeId: item.key }
  }
  return { itemOf, targetOf }
}
