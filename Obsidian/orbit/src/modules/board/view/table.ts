import type { Order } from "../../../contracts/board.ts"
import { component, s, state, table, type Entries, type Sort } from "../../../ui/index.ts"
import { orderBy } from "../looks.ts"
import type { Board, Row } from "./board.ts"

const sameSort = (a: Sort, b: Sort) => a === b || (a !== null && b !== null && a.id === b.id && a.down === b.down)
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((one, at) => one === b[at])

export const sortOf = (order: readonly Order[] | undefined): Sort => {
  const first = order?.[0]
  return !first || first.field === "rank" ? null : { id: first.field === "title" ? "" : first.field, down: first.direction === "desc" }
}
export const orderOf = (sort: Sort): readonly Order[] => orderBy(sort ? sort.id || "title" : "rank", sort?.down ?? false)

export const BoardTable = component({
  id: "board-table", name: ["任务表格", "Task table"], purpose: ["等高表格，列宽和列顺序可调，表头可排序，值可就地修改。", "Dense one-height table with resizable, reorderable, sortable columns and in-place editing."],
  props: { board: s.own<Board>(), entries: s.own<Entries<Row>>() }, words: {}, role: "none", keys: [], states: { rest: ["表格", "Table"] },
}, ui => {
  const { board } = ui.props.peek(), sort = state<Sort>(sortOf(board.asked.peek().order)), chosen = (view: { readonly fields?: readonly string[] | undefined }) => view.fields ?? board.fields.peek(), order = state(chosen(board.view.peek()))
  ui.life.effect(() => { const next = sortOf(board.asked.value.order); if (!sameSort(next, sort.peek())) sort.value = next })
  ui.life.effect(() => { const next = sort.value; if (!sameSort(next, sortOf(board.asked.peek().order))) board.set({ order: orderOf(next) }) })
  ui.life.effect(() => { board.fields.value; const next = chosen(board.view.value); if (!sameList(next, order.peek())) order.value = next })
  ui.life.effect(() => { const next = order.value; if (!sameList(next, chosen(board.view.peek()))) board.set({ fields: next }) })
  return ({ entries }) => table<Row>({ ...entries, sort, order, chosen: board.chosen })
})
