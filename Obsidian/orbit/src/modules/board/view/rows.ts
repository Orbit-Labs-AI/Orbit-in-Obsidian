import { todayParts, type BoardView, type Head, type TodayPart } from "../../../contracts/board.ts"
import { statuses, type Status } from "../../../contracts/task.ts"
import { repeatWords } from "../../../shared/days/repeat.ts"
import { asWritten, Button, Chip, Tooltip, counted, derived, fill, h, Path, StateMark, type Child, type Entries, type Fact, type Group, type Lane, type Live, type Step, type Words } from "../../../ui/index.ts"
import { archived, whenOf, type Item } from "../tasks.ts"
import { pair, type Board, type Row } from "./board.ts"
import { actionsOf, mark } from "./change.ts"
import { about, factsOf } from "./fields.ts"
import { noneOf } from "./words.ts"

const MANY = 200, SEVEN = 7
const words = {
  tasks: ["任务", "Tasks"], canceled: ["已取消 {count} 项", "{count} canceled"],
  progress: ["{all} 项中完成 {done} 项", "{done} of {all} done"], progressLate: ["{all} 项中完成 {done} 项，逾期 {late} 项", "{done} of {all} done, {late} overdue"], lateIn: ["逾期 {n}", "{n} overdue"],
  all: ["在列表中查看全部 {n} 项", "See all {n} in the list"],
} as const satisfies Record<string, Words>

export class Rows {
  readonly board: Board
  readonly facts: Live<readonly Fact<Row>[]>
  readonly late: Live<ReadonlyMap<unknown, number>>
  readonly projects: Live<readonly Group[]>
  constructor(board: Board) {
    this.board = board
    this.projects = derived(() => board.projects.value.map(one => ({ id: one.key as string, name: asWritten(one.name) })))
    this.facts = derived(() => factsOf(board, board.fields.value, board.layout.value))
    this.late = derived(() => {
      const found = new Map<unknown, number>()
      for (const { group, item } of this.items()) if (item.overdue) found.set(group, (found.get(group) ?? 0) + 1)
      return found
    })
  }

  id = (row: Row) => row.key
  name = (row: Row) => row.item.title
  sign = (row: Row) => mark(row.item)
  after = ({ item }: Row): Child => {
    const { repeat, due } = item.row
    if (!repeat) return null
    const label: Words = [repeatWords(repeat, "zh", due), repeatWords(repeat, "en", due)]
    return h(Tooltip, { says: label }, h(Chip, { icon: "repeat", label, words: "hidden" }))
  }
  done = (row: Row) => row.item.status === "canceled" ? words.canceled : row.item.status === "done"
  open = (row: Row) => this.board.open(row.item)
  actions = (row: Row) => actionsOf(this.board, row)
  group = (row: Row) => String(row.group ?? "")

  /** The way down to a task: whatever of it neither its heading, a column nor the row above it says. */
  belongs = ({ item }: Row, apart: boolean): Child => {
    const { board } = this, { layout, group, levels } = board.asked.value, own = apart || levels === false, named = layout === "columns" || layout !== "today" && (group === "project" || board.fields.value.includes("project"))
    const project = !named && (own || item.project !== (item.path.at(-1)?.project ?? null)) ? board.projects.value.find(one => one.key === item.project) : undefined
    const steps: Step[] = [
      ...project ? [{ id: project.key, name: asWritten(project.name) }] : [],
      ...own ? item.path.map(one => ({ id: one.key, name: asWritten(one.title), onOpen: () => { const found = board.tasks.peek()?.byKey.get(one.key); if (found) void board.open(found) } })) : [],
    ]
    return steps.length > 0 && h(Path, { steps })
  }
  about = (row: Row) => about(this.board, row.item)
  project = (row: Row) => String(row.item.project ?? "")

  entries(rows: readonly Row[], view: BoardView, empty: Child): Entries<Row> {
    const { board } = this, { layout } = view, today = layout === "today", cell = (row: Row, id: string) => layout === "columns" ? id : `${String(row.group)}\n${id}`, keys = new Map(rows.map(row => [cell(row, row.id), row.key]))
    return {
      label: words.tasks, place: board.place(layout ?? "list"), rows, empty, facts: this.facts.value, ...!board.fields.value.includes("waits") && layout !== "table" && { more: this.about }, id: this.id, name: this.name, sign: this.sign, after: this.after, done: today ? undefined : this.done, actions: this.actions, onOpen: this.open,
      ...view.levels !== false && { parent: row => row.item.parent && (keys.get(cell(row, row.item.parent)) ?? "\naway") },
      belongs: this.belongs,
      ...view.group && { group: this.group, groups: today ? this.parts(rows) : this.heads(board.shown.value?.groups ?? [], rows) },
    }
  }

  heads(groups: readonly Head[], rows: readonly Row[] = []): readonly Group[] {
    const { board } = this, by = board.asked.value.group ?? "project", late = this.late.value, { search, filters } = board.view.value
    const folds = !search && !filters && (board.shown.value?.count ?? 0) > MANY, mine = new Set(folds ? rows.filter(row => row.item.concerns.includes(board.stay.me) && (row.item.overdue || row.item.status === "in-progress")).map(row => row.group) : [])
    return groups.filter(head => !head.empty).map(head => {
      const { all, done } = head, overdue = late.get(head.value) ?? 0, name: Words = head.value === null ? noneOf(this.board, by) : asWritten(head.label)
      return { id: String(head.value ?? ""), name, more: overdue ? fill(words.progressLate, { all, done, late: overdue }) : fill(words.progress, { all, done }), folded: folds && !mine.has(head.value) }
    })
  }

  parts(rows: readonly Row[]): readonly Group[] {
    return Object.entries(todayParts).map(([id, name]) => ({ id, name: pair(name), ...this.#more(id as TodayPart, rows) }))
  }
  #more(part: TodayPart, rows: readonly Row[]) {
    const all = this.board.shown.value?.groups.find(head => head.value === part)?.count ?? 0, shown = rows.reduce((sum, row) => sum + Number(row.group === part), 0)
    return { more: all > shown ? h(Button, { label: fill(words.all, { n: all }), onPress: () => this.board.all(part) }) : counted(all, "项", "task", "tasks") }
  }
  today(): readonly Row[] {
    const seen = new Map<unknown, number>()
    return this.items().filter(row => { const n = (seen.get(row.group) ?? 0) + 1; seen.set(row.group, n); return row.group === "for-me" || n <= SEVEN })
  }
  items(): readonly Row[] { return this.board.shown.value?.rows.filter((row): row is Row => row.kind === "item" && !row.context) ?? [] }

  lanes(): readonly Lane[] {
    const by = this.board.asked.value.group ?? "status", late = this.late.value, lateIn = (value: unknown) => { const n = late.get(value) ?? 0; return n > 0 && { more: fill(words.lateIn, { n }) } }
    if (by === "status") {
      const asked = !this.board.alone || this.board.people || this.items().some(row => row.item.status === "in-review")
      const lanes = Object.entries(statuses).filter(([id]) => asked || id !== "in-review").map(([id, name]): Lane => ({ id, name: pair(name), sign: h(StateMark, { state: id as Status, words: "none" }), folded: id === "done" || id === "canceled", ...lateIn(id) }))
      return this.items().some(row => row.item.status === "archived") ? [...lanes, { id: "archived", name: pair(archived) }] : lanes
    }
    return (this.board.shown.value?.groups ?? []).map((head): Lane => ({ id: String(head.value ?? ""), name: head.value === null ? noneOf(this.board, by) : asWritten(head.label), folded: head.empty, ...lateIn(head.value) }))
  }
  lane = (row: Row) => (this.board.asked.peek().group ?? "status") === "status" ? row.item.status : String(row.group ?? "")
  part = (row: Row) => whenOf(row.item, this.board.today.peek())
}
export const whens: readonly Group[] = [
  { id: "overdue", name: ["逾期", "Overdue"] }, { id: "week", name: ["7 天内", "Within 7 days"] }, { id: "later", name: ["以后", "Later"] }, { id: "none", name: ["没有日期", "No date"] },
  { id: "just", name: ["最近 7 天", "In the last 7 days"] }, { id: "before", name: ["更早", "Earlier"] },
]
