import { statuses, type Status } from "../../../contracts/task.ts"
import { asWritten, columns, fill, h, StateMark, type Child, type Entries, type Group, type Lane, type Words } from "../../../ui/index.ts"
import { archived, whenOf } from "../tasks.ts"
import { pair, type Row } from "./board.ts"
import type { Rows } from "./rows.ts"
import { noneOf } from "./words.ts"

const words = { late: ["逾期 {n}", "{n} overdue"] } as const satisfies Record<string, Words>
const WHEN: readonly Group[] = [
  { id: "overdue", name: ["逾期", "Overdue"] }, { id: "week", name: ["7 天内", "Within 7 days"] }, { id: "later", name: ["以后", "Later"] }, { id: "none", name: ["没有日期", "No date"] },
  { id: "just", name: ["最近 7 天", "In the last 7 days"] }, { id: "before", name: ["更早", "Earlier"] },
]

/** The tasks in columns: which there are, what stands in which, and where a card may go. */
export class Lanes {
  readonly rows: Rows
  constructor(rows: Rows) { this.rows = rows }

  get by() { return this.rows.board.asked.value.group ?? "status" }
  get swimlane() {
    const field = this.rows.board.asked.value.swimlane ?? null
    return field && field !== this.by ? field : null
  }
  all(): readonly Lane[] {
    const { rows, by } = this, { board } = rows, late = rows.late.value, lateIn = (value: unknown) => { const n = late.get(value) ?? 0; return n > 0 && { more: fill(words.late, { n }) } }
    if (by !== "status") return (board.shown.value?.groups ?? []).map((head): Lane => ({ id: String(head.value ?? ""), name: head.value === null ? noneOf(board, by) : asWritten(head.label), folded: head.empty, ...lateIn(head.value) }))
    const asked = !board.alone || board.people || rows.items().some(row => row.item.status === "in-review")
    const lanes = Object.entries(statuses).filter(([id]) => asked || id !== "in-review").map(([id, name]): Lane => ({ id, name: pair(name), sign: h(StateMark, { state: id as Status, words: "none" }), folded: id === "done" || id === "canceled", ...lateIn(id) }))
    return rows.items().some(row => row.item.status === "archived") ? [...lanes, { id: "archived", name: pair(archived) }] : lanes
  }
  bands(): readonly Lane[] {
    const field = this.swimlane
    if (!field) return []
    const { board } = this.rows
    const heads = board.shown.value?.swimlanes ?? []
    if (field === "status") {
      return heads.filter(head => !head.empty).map((head): Lane => {
        const id = String(head.value ?? "")
        const known = id in statuses ? statuses[id as Status] : undefined
        return {
          id,
          name: known ? pair(known) : asWritten(head.label),
          ...(known ? { sign: h(StateMark, { state: id as Status, words: "none" }) } : {}),
        }
      })
    }
    return heads.filter(head => !head.empty).map((head): Lane => ({
      id: String(head.value ?? ""),
      name: head.value === null ? noneOf(board, field) : asWritten(head.label),
    }))
  }
  of = (row: Row) => (this.rows.board.asked.peek().group ?? "status") === "status" ? row.item.status : String(row.group ?? "")
  bandOf = (row: Row) => this.swimlane === "status" ? row.item.status : String(row.swimlane ?? "")
  when = (row: Row) => whenOf(row.item, this.rows.board.today.peek())
  means = (row: Row, id: string) => this.rows.moves.means(row, { at: "group", id })
  move = (row: Row, id: string, event: Event) => this.rows.moves.onMove(row, { at: "group", id }, event)

  draw(entries: Entries<Row>): Child {
    const { rows, by } = this
    const bands = this.bands()
    return columns<Row>({
      ...entries,
      key: entries.place,
      lanes: this.all(),
      lane: this.of,
      by,
      ...(bands.length > 0 ? { bands, band: this.bandOf } : {}),
      chosen: rows.board.chosen,
      part: this.when,
      parts: WHEN,
      ...by !== "project" && { group: rows.project, groups: rows.projects.value },
      widths: rows.board.widths,
      moves: rows.moves,
      means: this.means,
      onMove: this.move,
    } as never)
  }
}
