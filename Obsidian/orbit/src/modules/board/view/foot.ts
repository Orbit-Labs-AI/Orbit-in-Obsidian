import { Button, component, fill, FootLine, h, s, sentence, StateMark, type Words } from "../../../ui/index.ts"
import type { Board } from "./board.ts"
import { TRASH_STEP, words as trashWords } from "./trash.ts"
import { unsupportedLine } from "./views.ts"

const words = {
  clear: ["全部清除", "Clear all"],
  backlog: ["另有 {n} 项待规划", "{n} more in the backlog"],
  shown: ["共 {n} 项", "{n} shown"],
  hiding: ["共 {n} 项，未显示：{parts}", "{n} shown, not shown: {parts}"],
  done: ["{n} 项已完成", "{n} done"],
  canceled: ["{n} 项已取消", "{n} canceled"],
  away: ["{n} 项已归档", "{n} archived"],
  filtered: ["{n} 项被筛选掉", "{n} left out by filters"],
  searched: ["{n} 项不含“{words}”", "{n} without “{words}”"],
  showDone: ["显示已完成的", "Show finished ones"],
  hideDone: ["隐藏已完成的", "Hide finished ones"],
  showCanceled: ["显示已取消的", "Show canceled ones"],
  hideCanceled: ["隐藏已取消的", "Hide canceled ones"],
  showArchived: ["显示已归档的", "Show archived ones"],
  hideArchived: ["隐藏已归档的", "Hide archived ones"],
  today: ["{n} 项在今天的页面上", "{n} on today’s page"],
  progress: ["已完成 {done}/{all}", "{done} of {all} done"],
  withProgress: ["{summary} · {progress}", "{summary} · {progress}"],
} as const satisfies Record<string, Words>

export const Foot = component({
  id: "board-foot",
  name: ["看板的最后一行", "Last line of the board"],
  purpose: ["说明显示了多少，没有显示的是什么，怎样看到。", "Says how much is shown, what isn’t, and how to see it."],
  props: { board: s.own<Board>() },
  words,
  role: "none",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, () => ({ board }) => {
  const shown = board.shown.value, today = board.layout.value === "today", { hidden } = shown ?? {}, view = board.view.value
  const later = board.tasks.value?.items.reduce((sum, item) => sum + Number(item.today === "later"), 0) ?? 0
  const extra = !today && unsupportedLine(board), guest = board.guest.value
  const closed = !guest || guest.data.takes.includes("closed")
  const lists = !!guest || board.layout.value === "list" || board.layout.value === "table"
  if (!shown || !hidden) return extra ? h(FootLine, {}, extra) : null
  const { all } = board.deleted.value
  const trash = all > 0 && h(Button, { key: "trash", icon: "trash-2", label: fill(trashWords.deleted, { n: all }), onPress: () => { board.trash.value = TRASH_STEP } })
  if (!board.tasks.value!.items.length) return trash || extra ? h(FootLine, {}, [trash, extra]) : null
  if (today) {
    if (shown.count === 0 && later === 0 && !trash && !extra) return null
    return h(FootLine, {}, [
      sentence(fill(words.today, { n: shown.count }), {}),
      later > 0 && h(Button, { label: fill(words.backlog, { n: later }), onPress: () => board.all("later") }),
      trash,
      extra,
    ])
  }
  const left = Object.values(hidden.filters).reduce((sum, n) => sum + n, 0)
  const parts = [
    hidden.done && fill(words.done, { n: hidden.done }),
    hidden.canceled && fill(words.canceled, { n: hidden.canceled }),
    hidden.archived && fill(words.away, { n: hidden.archived }),
    left && fill(words.filtered, { n: left }),
    hidden.search && fill(words.searched, { n: hidden.search, words: view.search ?? "" }),
  ].filter(one => typeof one === "object")
  const summary = parts.length ? fill(words.hiding, { n: shown.count, parts: [parts.map(one => one[0]).join("，"), parts.map(one => one[1]).join(", ")] }) : fill(words.shown, { n: shown.count })
  const progress = shown.all > 0 && h(StateMark, {
    state: shown.done === 0 ? "todo" : shown.done >= shown.all ? "done" : "in-progress",
    ...shown.done > 0 && shown.done < shown.all && { share: shown.done / shown.all },
    label: fill(words.progress, { done: shown.done, all: shown.all }),
  })
  return h(FootLine, {}, [
    progress ? sentence(words.withProgress, { summary: sentence(summary, {}), progress }) : sentence(summary, {}),
    closed && (hidden.done > 0 ? h(Button, { label: words.showDone, onPress: () => board.set({ done: "all" }) }) : lists && view.done === "all" && h(Button, { label: words.hideDone, onPress: () => board.set({ done: undefined }) })),
    closed && (hidden.canceled > 0 ? h(Button, { label: words.showCanceled, onPress: () => board.set({ showCanceled: true }) }) : lists && view.showCanceled && h(Button, { label: words.hideCanceled, onPress: () => board.set({ showCanceled: undefined }) })),
    closed && (hidden.archived > 0 ? h(Button, { label: words.showArchived, onPress: () => board.set({ showArchived: true }) }) : view.showArchived && h(Button, { label: words.hideArchived, onPress: () => board.set({ showArchived: undefined }) })),
    trash,
    (view.search !== undefined || view.filters !== undefined) && h(Button, { label: words.clear, onPress: () => board.clear() }),
    extra,
  ])
})
