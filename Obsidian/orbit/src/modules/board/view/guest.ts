import type { LayoutSeat } from "../../../contracts/board.ts"
import type { DeletedPlace, Task } from "../../../contracts/task.ts"
import type { Screen } from "../../../kernel/index.ts"
import type { TaskIndex } from "../../../shared/tasks.ts"
import { component, derived, FailedState, fill, h, Native, s, state, type Entries, type Life, type Live, type Words } from "../../../ui/index.ts"
import { pair, type Board, type Guest, type Row } from "./board.ts"

const words = {
  failed: ["“{layout}”没有显示出来，任务都还在。", "{layout} could not be shown; the tasks are all there."], again: ["再试一次", "Try again"], list: ["改看列表", "Show the list"],
} as const satisfies Record<string, Words>

export const seatOf = (board: Board, rows: Live<Entries<Row>>): LayoutSeat<Live<Entries<Row>>, Live<TaskIndex<Task, DeletedPlace>>> => ({
  rows, read: derived(() => board.tasks.value!.index), does: (about, what, says, event) => board.does(about, what, says, event),
})

export const GuestLayout = component({
  id: "board-guest", name: ["其他模块的布局", "Layout of another module"], purpose: ["让另一个模块用自己的方式画出看板里的条目；它出错时，看板其余部分照常。", "A place where another module draws the rows of the board in its own way; when that fails, the rest of the board goes on."],
  props: { board: s.own<Board>(), guest: s.own<Guest>(), rows: s.own<Live<Entries<Row>>>() }, words, role: "none", keys: [], states: { rest: ["画出来了", "Drawn"], failed: ["没有显示出来", "Could not be shown"] },
}, ui => {
  const { board, guest, rows } = ui.props.peek(), { surface: { screen, ground: { host } }, stay } = board, seat = seatOf(board, rows), failed = state(false)
  const mount = (el: HTMLElement, life: Life) => {
    const end = new AbortController(), place: Screen & { readonly host: typeof host } = { el, signal: end.signal, input: seat, host, title() {}, close() {}, pressed: event => screen.pressed(event) }
    life.own(() => { end.abort() })
    void guest.load().then(draw => end.signal.aborted ? undefined : draw(place, stay)).catch(error => { if (!end.signal.aborted) { host.report(error); failed.value = true } })
  }
  return () => !failed.value ? h(Native, { mount }) : h(FailedState, {
    cause: fill(words.failed, { layout: pair(guest.data.name) }), retry: { label: words.again, onPress: () => { failed.value = false } }, exits: [{ label: words.list, onPress: () => board.show("list") }],
  })
})
