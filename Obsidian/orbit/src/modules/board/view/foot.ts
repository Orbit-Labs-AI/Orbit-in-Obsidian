import { Button, component, fill, FootLine, h, s, type Words } from "../../../ui/index.ts"
import type { Board } from "./board.ts"
import { unsupportedLine } from "./views.ts"

const words = {
  backlog: ["另有 {n} 项待规划", "{n} more in the backlog"],
  showDone: ["显示 {n} 项已完成的", "Show {n} finished"],
  hideDone: ["隐藏已完成的", "Hide finished ones"],
  showCanceled: ["显示 {n} 项已取消的", "Show {n} canceled"],
  showArchived: ["显示 {n} 项已归档的", "Show {n} archived"],
} as const satisfies Record<string, Words>

export const Foot = component({
  id: "board-foot", name: ["看板的最后一行", "Last line of the board"],
  purpose: ["一句话打开没有显示的任务；表格里它在“更多”里。", "One action to see tasks that are not shown; in a table it waits under More."],
  props: { board: s.own<Board>() }, words, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, () => ({ board }) => {
  if (board.phone.value) return null
  const today = board.layout.value === "today"
  if (today && !board.shown.value?.count && !board.tasks.value?.items.some(item => item.today === "later")) return null
  const extra = !today && unsupportedLine(board)
  const act = board.layout.value !== "table" && !board.view.value.search && !board.view.value.filters && additionally(board)
  return h(FootLine, {}, extra || act && h(Button, act))
})

export function additionally(board: Board) {
  if (board.layout.value === "today") {
    const later = board.tasks.value?.items.reduce((sum, item) => sum + Number(item.today === "later"), 0)
    return later ? { label: fill(words.backlog, { n: later }), onPress: () => board.all("later") } : null
  }
  const shown = board.shown.value, guest = board.guest.value, view = board.view.value
  if (!shown?.count || guest && !guest.data.takes.includes("closed")) return null
  const { done, canceled, archived } = shown.hidden
  return done ? { label: fill(words.showDone, { n: done }), onPress: () => board.set({ done: "all" }) }
    : view.done === "all" ? { label: words.hideDone, onPress: () => board.set({ done: undefined }) }
    : canceled ? { label: fill(words.showCanceled, { n: canceled }), onPress: () => board.set({ showCanceled: true }) }
    : archived ? { label: fill(words.showArchived, { n: archived }), onPress: () => board.set({ showArchived: true }) } : null
}
