import type { LayoutSeat } from "../../../contracts/board.ts"
import type { DeletedPlace, Task } from "../../../contracts/task.ts"
import type { TaskIndex } from "../../../shared/tasks.ts"
import { component, Contribution, derived, fill, h, s, type Entries, type Live, type Words } from "../../../ui/index.ts"
import { pair, type Board, type Guest, type Row } from "./board.ts"

const words = { failed: ["“{layout}”没有显示出来，任务都还在。", "{layout} could not be shown; the tasks are all there."], list: ["改看列表", "Show the list"] } as const satisfies Record<string, Words>

export const seatOf = (board: Board, rows: Live<Entries<Row>>): LayoutSeat<Live<Entries<Row>>, Live<TaskIndex<Task, DeletedPlace>>> => ({
  rows, read: derived(() => board.tasks.value!.index), does: (about, what, says, event) => board.does(about, what, says, event),
})

export const GuestLayout = component({
  id: "board-guest", name: ["其他模块的布局", "Layout of another module"], purpose: ["让另一个模块用自己的方式画出看板里的条目。", "A place where another module draws the rows of the board in its own way."],
  props: { board: s.own<Board>(), guest: s.own<Guest>(), rows: s.own<Live<Entries<Row>>>() }, words, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, ui => {
  const { board, guest, rows } = ui.props.peek(), input = seatOf(board, rows), cause = fill(words.failed, { layout: pair(guest.data.name) }), exits = [{ label: words.list, onPress: () => board.show("list") }]
  return () => h(Contribution, { of: guest, ui: board.ui, input, cause, exits })
})
