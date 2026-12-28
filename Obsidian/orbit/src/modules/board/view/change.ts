import type { ItemNow, Seen, Step } from "../../../contracts/detail.ts"
import { archiveTask, priorities, restoreTask, statuses, taskFields, type Status } from "../../../contracts/task.ts"
import { act } from "../../../contracts/detail.ts"
import { asWritten, Button, component, DateField, EditableWord, fill, h, ItemLink, menu, PickerList, PlainField, popover, s, Segmented, sentence, state, StateMark, Toolbar, type Child, type From, type Opens, type PickerOption, type ToolbarAction, type Words } from "../../../ui/index.ts"
import { taskKind } from "../../../contracts/board.ts"
import type { Item } from "../tasks.ts"
import { pair, type Board, type Row } from "./board.ts"

const words = {
  state: ["改变状态", "Change the state"], due: ["设置截止日期", "Set the due date"], priority: ["设置优先级", "Set the priority"], project: ["移到项目", "Move to a project"], who: ["交给谁做", "Give it to somebody"], agent: ["交给 Agent", "Give it to an agent"],
  open: ["打开任务", "Open the task"], archive: ["归档", "Archive"], unarchive: ["取回", "Take it out of the archive"],
  cancel: ["取消", "Cancel"], together: ["{name}：", "{name}:"], finishAll: ["全部完成（{n} 项）", "Finish all {n}"], acceptAll: ["全部验收通过（{n} 项）", "Accept all {n}"], openOne: ["打开“{title}”", "Open {title}"],
} as const satisfies Record<string, Words>

const StepSlip = component({
  id: "board-steps", name: ["任务的下一步", "Steps of a task"], purpose: ["任务现在能进入的状态；还有未完成的子任务时，先写出它们的名称。", "The states that a task can go to now. Where open subtasks go along, they are named first."],
  props: { board: s.own<Board>(), item: s.own<Item>(), close: s.own<() => void>(), to: s.optional(s.own<Status>()) }, words, role: "group", keys: [], states: { rest: ["几个步骤", "Some steps"], asks: ["先确认", "Asks first"] },
}, ui => {
  const { board, item, close, to } = ui.props.peek(), now = state<ItemNow | null>(null), asks = state<string | null>(to === "done" ? item.row.status === "in-review" ? "accept" : "finish" : null), typed = state("")
  const code = board.code.peek()
  if (code) ui.life.own(code.watch(item.key, board.stay, next => { now.value = next }))
  const stepsNow = () => now.value?.fate === "here" ? now.value.steps : []
  const go = (step: Step, along: readonly Seen[], event: Event) => {
    const { id } = step, answer = { words: typed.peek().trim(), along }
    close()
    return board.act(item, () => (stepsNow().find(one => one.id === id) ?? step).act(answer), event, board.isNow(item))
  }
  return () => {
    const steps = stepsNow(), asked = steps.find(step => step.id === asks.value)
    if (!asked) return h(Toolbar, { label: words.state, along: "column", edge: "start", words: "shown", actions: steps.map((step): ToolbarAction => ({
      id: step.id, icon: step.icon, label: pair(step.name), onPress: from => { if (step.along?.items.length || step.words?.needed) asks.value = step.id; else return go(step, [], from.event) },
    })) })
    const along = asked.along?.items ?? [], blocked = asked.words?.needed && !typed.value.trim() ? pair(asked.words.name) : undefined
    return [
      along.length > 0 && sentence(fill(words.together, { name: pair(asked.along!.name) }), {}),
      along.map(one => h(ItemLink, { key: one.key, title: one.title, to: "task", onOpen: () => { const found = board.tasks.peek()?.byKey.get(one.key); if (found) void board.open(found) } })),
      asked.words && h(PlainField, { label: pair(asked.words.name), value: typed }),
      h(Button, { label: along.length ? fill(asked.id === "accept" ? words.acceptAll : words.finishAll, { n: along.length + 1 }) : pair(asked.name), tone: "main", blocked, onPress: (from: From) => go(asked, along, from.event) }),
      h(Button, { label: words.cancel, onPress: close }),
    ]
  }
})

const Pick = component({
  id: "board-pick", name: ["选择", "Choice"], purpose: ["给任务选择项目或负责人。", "Chooses a project or an assignee for a task."],
  props: { board: s.own<Board>(), item: s.own<Item>(), field: s.own<"project" | "assignees">(), close: s.own<() => void>() }, words: {}, role: "group", keys: [], states: { rest: ["一列选项", "A list of choices"] },
}, ui => {
  const query = state(""), id = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value)
  return ({ board, item, field, close }) => {
    const now = () => board.tasks.value?.byKey.get(item.key) ?? item, chosen = () => field === "project" ? [now().project].filter(one => one !== null) : now().assignees.map(id)
    const found = new Map<string, unknown>()
    const options = (): readonly PickerOption[] => (board.code.value?.choices(field, item.key, board.stay) ?? []).map(one => { found.set(id(one.value), one.value); return { id: id(one.value), label: asWritten(one.title) } })
    return h(PickerList, { spec: {
      label: pair(taskFields[field]), options, kind: "generic", workspace: board.alone ? "personal" : "team", wakeableOnly: false, multiple: field === "assignees", query, showSearch: true, inline: false, selectedIds: chosen, onClose: close,
      onSelect: option => {
        const had = chosen().includes(option.id), value = found.get(option.id)
        if (field === "project") { close(); void board.write(item, field, had ? null : value) } else void board.write(now(), field, had ? { remove: [value] } : { add: [value] })
      },
    } })
  }
})

export const steps = (board: Board, item: Item, to?: Status): Opens => popover({ title: words.state, head: "heard", draw: close => h(StepSlip, { board, item, close, to }) })
const dueSlip = (board: Board, item: Item, close: () => void): Child =>
  h(DateField, { label: pair(taskFields.due), value: state(item.due ?? ""), today: board.today.peek(), first: true, onCommit: (day: string) => { close(); void board.write(item, "due", day || null) } })
const pick = (board: Board, item: Item, field: "project" | "assignees") => (close: () => void): Child => h(Pick, { board, item, field, close })
export const due = (board: Board, item: Item): Opens => popover({ title: words.due, head: "heard", draw: close => dueSlip(board, item, close) })
export const who = (board: Board, item: Item): Opens => popover({ title: words.who, head: "heard", draw: pick(board, item, "assignees") })
export const project = (board: Board, item: Item): Opens => popover({ title: words.project, head: "heard", draw: pick(board, item, "project") })
const priorityOptions = Object.entries(priorities).reverse().map(([id, name]) => ({ id, label: pair(name) }))
export const priority = (board: Board, item: Item): Opens => menu(() => Object.entries(priorities).reverse().map(([value, name]) => ({
  id: `board.priority-${value}`, label: pair(name), checked: item.row.priority === value, onPress: (from: From) => board.write(item, "priority", value, from.event),
})))

export const stateWord = (board: Board, item: Item): Child => {
  const value = item.status === "archived" ? pair(statuses[item.row.status]) : pair(statuses[item.status])
  return item.status === "archived" ? sentence(value, {}) : h(EditableWord, { name: pair(taskFields.status), value, change: { slip: (close: () => void) => h(StepSlip, { board, item, close }) } })
}
export const dueWord = (board: Board, item: Item, value: Words | undefined, late: boolean): Child =>
  !board.mayEdit(item) ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.due), ...value && { value }, missing: pair(taskKind.fields.due.none), tone: late ? "crit" : "ink", change: { slip: (close: () => void) => dueSlip(board, item, close) } })
export const whoWord = (board: Board, item: Item): Child => {
  if (board.alone && !item.assignees.length) return null
  const names = item.assignees.map(one => board.person(one)), value: Words | undefined = names.length ? [names.join("、"), names.join(", ")] : undefined, name = pair(board.alone ? taskKind.fields.assignees.alone : taskKind.fields.assignees.name)
  return !board.mayEdit(item) ? value && sentence(value, {}) : h(EditableWord, { name, ...value && { value }, missing: pair(taskKind.fields.assignees.none), change: { slip: pick(board, item, "assignees") } })
}
export const priorityWord = (board: Board, item: Item): Child => {
  if (item.row.priority === "none") return null
  const value = pair(priorities[item.row.priority])
  return !board.mayEdit(item) ? sentence(value, {}) : h(EditableWord, { name: pair(taskFields.priority), value, tone: item.row.priority === "urgent" ? "warn" : "ink", change: { slip: (close: () => void) => h(Segmented, { label: pair(taskFields.priority), along: "column", value: state<string>(item.row.priority), options: priorityOptions, onPick: (value: string) => { close(); if (value !== item.row.priority) void board.write(item, "priority", value) } }) } })
}
export const mark = (item: Item) => h(StateMark, { state: item.row.status, words: "none" })

export function actionsOf(board: Board, { key, item }: Row): readonly ToolbarAction[] {
  const put = (by: typeof archiveTask | typeof restoreTask) => (from: From) => board.act(item, revision => act(by, { tasks: [item.key] }, [revision(item.key)]), from.event, board.isNow(item))
  const at = (opens: Opens) => ({ event }: From) => opens(board.from(key, event))
  const change: ToolbarAction[] = [
    { id: "due", icon: "calendar", label: words.due, onPress: at(due(board, item)) }, { id: "priority", icon: "flag", label: words.priority, onPress: at(priority(board, item)) },
    ...board.people ? [{ id: "who", icon: "user", label: board.alone ? words.agent : words.who, onPress: at(who(board, item)) }] : [],
    ...board.projects.peek().length ? [{ id: "project", icon: "folder", label: words.project, onPress: at(project(board, item)) }] : [],
  ]
  return [
    { id: "open", icon: "external-link", label: words.open, onPress: () => board.open(item) },
    ...item.status === "archived" ? [{ id: "unarchive", icon: "archive-restore", label: words.unarchive, onPress: put(restoreTask) }] : [
      { id: "state", icon: "circle-dot", label: words.state, onPress: at(steps(board, item)) }, ...board.mayEdit(item) ? change : [], { id: "archive", icon: "archive", label: words.archive, onPress: put(archiveTask) },
    ],
  ]
}
