import { taskKind, type BoardField, type Order } from "../../../contracts/board.ts"
import { localDay } from "../../../shared/day.ts"
import { asWritten, component, fill, h, s, sentence, state, StateMark, table, type Child, type Entries, type Fact, type Sort, type Words } from "../../../ui/index.ts"
import type { Item } from "../tasks.ts"
import { pair, type Board, type Row } from "./board.ts"
import { acceptorWord, dueWord, estimateWord, parentWord, priorityWord, projectWord, startWord, stateWord, tagsWord, whoWord } from "./change.ts"
import { dayWords, dueOf, lineOf } from "./rows.ts"

const words = {
  subtasks: ["{done}/{all}", "{done}/{all}"],
} as const satisfies Record<string, Words>

export function fieldLabel(board: Board, field: BoardField): Words {
  const meta = taskKind.fields[field]
  return pair(board.alone && "alone" in meta ? meta.alone : meta.name)
}

const sameSort = (a: Sort, b: Sort) => a === b || (a !== null && b !== null && a.id === b.id && a.down === b.down)
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one, at) => one === b[at])

export const sortOf = (order: readonly Order[] | undefined): Sort => {
  const first = order?.[0]
  if (!first || first.field === "rank") return null
  return { id: first.field === "title" ? "" : first.field, down: first.direction === "desc" }
}

export const orderOf = (sort: Sort): readonly Order[] => {
  if (!sort) return [{ field: "rank" }]
  return [{ field: sort.id === "" ? "title" : sort.id, direction: sort.down ? "desc" : "asc" }, { field: "rank" }]
}

const dayText = (value: string | null, today: string): Child => value ? sentence(dayWords(localDay(value), today), {}) : null

export function factOf(board: Board, id: BoardField, dense: boolean): Fact<Row> {
  const name = fieldLabel(board, id), make = (width: number, draw: (item: Item) => Child, more: Partial<Fact<Row>> = {}): Fact<Row> => ({ id, name, width, draw: row => draw(row.item), ...more })
  const zh = board.surface.ground.host.language.value === "zh"
  switch (id) {
    case "status": return make(zh ? 92 : 150, item => stateWord(board, item))
    case "assignees": return make(132, item => whoWord(board, item, dense))
    case "due": return make(124, item => { const { said, late } = dueOf(item, board.today.value); return dueWord(board, item, said, late) }, { end: true })
    case "priority": return make(dense ? 84 : 72, item => priorityWord(board, item, dense))
    case "project": return make(152, item => projectWord(board, item))
    case "waits": return make(220, item => { const line = lineOf(board, item); return line && h(StateMark, line) })
    case "files": return make(176, item => {
      const names = item.row.files.map(file => board.fileName(file))
      return names.length ? sentence([names.join("、"), names.join(", ")], {}) : null
    })
    case "tags": return make(140, item => tagsWord(board, item))
    case "subtasks": return make(84, item => item.subtasks.all > 0 ? sentence(fill(words.subtasks, item.subtasks), {}) : null, { end: true })
    case "acceptor": return make(124, item => acceptorWord(board, item))
    case "parents": return make(180, item => parentWord(board, item))
    case "start": return make(124, item => startWord(board, item, item.row.start ? dayWords(item.row.start, board.today.value) : undefined), { end: true })
    case "estimate": return make(88, item => estimateWord(board, item), { end: true })
    case "askedBy": return make(124, item => item.askedBy ? sentence(asWritten(board.personOf(item.askedBy)), {}) : null)
    case "created": return make(124, item => dayText(item.created, board.today.value), { end: true })
    case "changed": return make(124, item => dayText(item.changed, board.today.value), { end: true })
    case "finished": return make(124, item => dayText(item.finished, board.today.value), { end: true })
    default: return make(120, () => null)
  }
}

export function factsFor(board: Board, fields: readonly BoardField[], dense: boolean): readonly Fact<Row>[] {
  return fields.map(field => factOf(board, field, dense))
}

export const BoardTable = component({
  id: "board-table", name: ["任务表格", "Task table"], purpose: ["等高表格，列宽和列顺序可调，表头可排序，值可就地修改。", "Dense one-height table with resizable, reorderable, sortable columns and in-place editing."],
  props: { board: s.own<Board>(), entries: s.own<Entries<Row>>() }, words, role: "none", keys: [], states: { rest: ["表格", "Table"] },
}, ui => {
  const { board } = ui.props.peek()
  const sort = state<Sort>(sortOf(board.asked.peek().order))
  const order = state<readonly string[]>(board.view.peek().fields ?? board.fields.peek())
  ui.life.effect(() => { const next = sortOf(board.asked.value.order); if (!sameSort(next, sort.peek())) sort.value = next })
  ui.life.effect(() => { const next = sort.value; if (!sameSort(next, sortOf(board.asked.peek().order))) board.set({ order: orderOf(next) }) })
  ui.life.effect(() => { const next = board.view.value.fields ?? board.fields.value; if (!sameList(next, order.peek())) order.value = next })
  ui.life.effect(() => { const next = order.value, current = board.view.peek().fields ?? board.fields.peek(); if (!sameList(next, current)) board.set({ fields: next }) })
  return ({ entries }) => table<Row>({ ...entries, sort, order })
})
