import { limits, statuses, type InTrash } from "../../../contracts/task.ts"
import { localDay } from "../../../shared/day.ts"
import { questionWords } from "../../../shared/question.ts"
import { stayedInTrash } from "../../../shared/tasks.ts"
import { AlertBar, asWritten, Button, component, fill, FootLine, h, list, LoadingState, popover, s, sentence, state, StateMark, type Fact, type From, type Words } from "../../../ui/index.ts"
import { pair, type Board } from "./board.ts"
import { dayWords } from "./words.ts"

export const words = {
  title: ["回收站", "Trash"], back: ["回到任务", "Back to the tasks"], restore: ["恢复", "Restore"], restoreAll: ["全部恢复（{n} 项）", "Restore all {n}"], cancel: ["取消", "Cancel"],
  state: ["状态", "Status"], who: ["谁删除的", "Deleted by"], day: ["删除的日期", "Deleted on"],
  deleted: ["{n} 项已删除", "{n} deleted"], older: ["显示更早删除的", "Show older ones"], empty: ["回收站是空的", "The trash is empty"], unknown: ["未知", "Unknown"],
} as const satisfies Record<string, Words>

export const TRASH_STEP = 200
/** How many to ask for next; null where nothing older is left, or where the operation gives no more. */
export const older = (shown: number, more: boolean): number | null => more && shown < limits.trash ? Math.min(shown + TRASH_STEP, limits.trash) : null

const samePlan = (a: InTrash, b: InTrash) => a.revision === b.revision
  && a.along.length === b.along.length && a.along.every((one, at) => one.key === b.along[at]!.key && one.revision === b.along[at]!.revision)
  && a.stays.length === b.stays.length && a.stays.every((one, at) => one.key === b.stays[at]!.key && one.title === b.stays[at]!.title)

export const RestoreSlip = component({
  id: "board-restore", name: ["恢复确认", "Confirm restore"], purpose: ["恢复任务前说明哪些同一次删除的子任务不能一起恢复。", "Says before restoring which subtasks deleted with the task can’t come back."],
  props: { board: s.own<Board>(), row: s.own<InTrash>(), close: s.own<() => void>() }, words, role: "group", keys: [], states: { rest: ["先确认", "Asks first"], changed: ["确认前有变化", "Changed before confirmation"] },
}, ui => {
  const { board, row, close } = ui.props.peek(), shown = state(row)
  let sending = false
  const go = async (chosen: InTrash, event: Event) => {
    if (sending) return
    sending = true
    const came = await board.restore(chosen, event)
    sending = false
    if (came !== "changed") close()
  }
  return () => {
    const held = shown.value, live = board.inTrash.value?.tasks.find(one => one.key === held.key)
    if (!live) return [h(AlertBar, { tone: "warn", text: pair(questionWords.gone), exits: [{ label: pair(questionWords.close), onPress: close }] })]
    const again = !samePlan(held, live), left = held.stays.length ? stayedInTrash(held.stays) : null, n = held.along.length
    return [
      again && h(AlertBar, { tone: "warn", text: pair(questionWords.unsure), exits: [{ label: pair(questionWords.seen), onPress: () => { shown.value = live } }, { label: pair(questionWords.drop), onPress: close }] }),
      left && sentence(fill(pair(left.ask.words), left.ask.with), {}),
      !again && h(Button, { label: n ? fill(words.restoreAll, { n: n + 1 }) : words.restore, tone: "main", onPress: (from: From) => go(held, from.event) }),
      !again && h(Button, { label: words.cancel, onPress: close }),
    ]
  }
})

export const Trash = component({
  id: "board-trash", name: ["回收站", "The trash"], purpose: ["已删除的任务，最近删除的在先；可以查看，也可以恢复。", "Deleted tasks, the latest first, to be looked at or restored."],
  props: { board: s.own<Board>() }, words, role: "none", keys: [], states: { rest: ["几项任务", "Some tasks"], loading: ["正在读取", "Loading"], empty: ["空的", "Empty"] },
}, ui => {
  const { board } = ui.props.peek()
  const facts: readonly Fact<InTrash>[] = [
    { id: "state", name: words.state, width: 120, draw: row => pair(statuses[row.status]) },
    { id: "who", name: words.who, width: 140, draw: ({ by }) => by ? asWritten(board.person(by.agent ? { to: "agent", person: by.person, agent: by.agent } : { to: "person", person: by.person })) : board.alone ? null : words.unknown },
    { id: "day", name: words.day, width: 124, end: true, draw: row => row.at ? dayWords(localDay(row.at), board.today.value) : words.unknown },
  ]
  const own = {
    label: words.title, place: "board/trash", facts, empty: words.empty, id: (row: InTrash) => row.key, name: (row: InTrash) => row.title, parent: (row: InTrash) => row.parent, sign: (row: InTrash) => h(StateMark, { state: row.status, words: "none" }), onOpen: (row: InTrash) => board.open(row),
    actions: (row: InTrash) => board.mayRestore(row) ? [{ id: "restore", icon: "archive-restore", label: words.restore, onPress: row.stays.length ? popover({ title: words.restore, head: "heard", draw: close => h(RestoreSlip, { board, row, close }) }) : ({ event }: From) => board.restore(row, event) }] : [],
  }
  return () => {
    const found = board.inTrash.value
    return found ? list<InTrash>({ ...own, rows: found.tasks }) : h(LoadingState, { shape: "rows", count: 8 })
  }
})

export const TrashFoot = component({
  id: "board-trash-foot", name: ["回收站的最后一行", "Last line of the trash"], purpose: ["说明有多少已删除的任务，并带人回到看板。", "Says how many tasks were deleted, and leads back to the board."],
  props: { board: s.own<Board>() }, words, role: "none", keys: [], states: { rest: ["平时", "At rest"] },
}, () => ({ board }) => {
  const next = older(board.trash.value, !!board.inTrash.value?.more)
  return h(FootLine, {}, [
    sentence(fill(words.deleted, { n: board.deleted.value.all }), {}),
    next !== null && h(Button, { label: words.older, onPress: () => { board.trash.value = next } }),
    h(Button, { label: words.back, onPress: () => { board.trash.value = 0 } }),
  ])
})
