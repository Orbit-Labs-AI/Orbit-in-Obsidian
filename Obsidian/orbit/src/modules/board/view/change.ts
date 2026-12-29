import type { ItemNow, Seen, Step } from "../../../contracts/detail.ts"
import { priorities, statuses, taskFields, type Task } from "../../../contracts/task.ts"
import { asking, compared, looked, newsOf, questionWords, unsure, type Question } from "../../../shared/question.ts"
import { AlertBar, asWritten, Button, component, dateSlip, EditableWord, fill, h, ItemLink, menu, PickerList, PlainField, popover, s, Segmented, sentence, state, StateMark, Toolbar, type Child, type From, type Opens, type PickerOption, type ToolbarAction, type Words } from "../../../ui/index.ts"
import { refusals, taskKind } from "../../../contracts/board.ts"
import { archived, type Item } from "../tasks.ts"
import { pair, type Board, type Row } from "./board.ts"

const words = {
  state: ["改变状态", "Change the state"], due: ["设置截止日期", "Set the due date"], start: ["设置开始日期", "Set the start date"], priority: ["设置优先级", "Set the priority"], project: ["移到项目", "Move to a project"], who: ["交给谁做", "Give it to somebody"], agent: ["交给 Agent", "Give it to an agent"],
  estimate: ["预计用时（天）", "Estimate (days)"], days: ["{n} 天", "{n}d"],
  open: ["打开任务", "Open the task"], archive: ["归档", "Archive"], unarchive: ["取回", "Take it out of the archive"],
  cancel: ["取消", "Cancel"], finishAll: ["全部完成（{n} 项）", "Finish all {n}"], acceptAll: ["全部验收通过（{n} 项）", "Accept all {n}"], archiveAll: ["全部归档（{n} 项）", "Archive all {n}"], delete: ["删除", "Delete"], deleteAll: ["全部删除（{n} 项）", "Delete all {n}"],
  notYours: ["只有提出或创建它的人可以删除", "Only who asked for it or made it can delete it"],
} as const satisfies Record<string, Words>

const StepSlip = component({
  id: "board-steps", name: ["任务的下一步", "Steps of a task"], purpose: ["任务现在能进入的状态；还有未完成的子任务时，先写出它们的名称。", "The states that a task can go to now. Where open subtasks go along, they are named first."],
  props: { board: s.own<Board>(), item: s.own<Item>(), close: s.own<() => void>(), first: s.optional(s.text()) }, words, role: "group", keys: [], states: { rest: ["几个步骤", "Some steps"], asks: ["先确认", "Asks first"], changed: ["确认前被别处改过", "Changed elsewhere before it was confirmed"] },
}, ui => {
  const { board, item, close, first } = ui.props.peek(), now = state<ItemNow | null>(null), question = state<Question | null>(null), typed = state("")
  let waits = first, sending = false
  const code = board.code.peek(), stepsNow = () => now.value?.fate === "here" ? now.value.steps : []
  const compare = () => {
    const asked = question.peek(), steps = now.peek()?.fate === "here" ? stepsNow() : [], begins = waits && steps.find(step => step.id === waits)
    if (begins) { waits = undefined; question.value = asking(begins) } else if (asked && !sending) question.value = compared(asked, steps.find(step => step.id === asked.step.id))
  }
  if (code) ui.life.own(code.watch(item.key, board.stay, next => { now.value = next; compare() }))
  const go = async (step: Step, along: readonly Seen[], event: Event) => {
    if (sending) return
    sending = true
    const came = await board.act(item, () => step.act({ words: typed.peek().trim(), along }), event, board.isNow(item), true)
    sending = false
    if (came !== "changed") return close()
    question.value ??= asking(step)
    compare()
    question.value = unsure(question.value)
  }
  return () => {
    const asked = question.value, steps = stepsNow().filter(step => !step.destroys)
    if (asked?.gone) return [h(AlertBar, { tone: "warn", text: pair(questionWords.gone), exits: [{ label: pair(questionWords.close), onPress: close }] })]
    if (now.value && now.value.fate !== "here") return sentence(pair(refusals[now.value.fate === "deleted" ? "missing-id" : "read-only"]), {})
    if (!asked && first === "delete") return now.value && sentence(words.notYours, {})
    if (!asked) return steps.length ? h(Toolbar, { label: words.state, along: "column", edge: "start", words: "shown", actions: steps.map((step): ToolbarAction => ({
      id: step.id, icon: step.icon, label: pair(step.name), onPress: from => { if (step.along?.items.length || step.words?.needed || step.says) question.value = asking(step); else return go(step, [], from.event) },
    })) }) : now.value && sentence(pair(refusals["read-only"]), {})
    const { step, again } = asked, along = step.along?.items ?? [], blocked = step.words?.needed && !typed.value.trim() ? pair(step.words.name) : undefined
    return [
      again && h(AlertBar, { tone: "warn", text: pair(newsOf(asked)), exits: [{ label: pair(questionWords.seen), onPress: () => { question.value = looked(asked) } }, { label: pair(questionWords.drop), onPress: close }] }),
      along.length > 0 && sentence(pair(step.along!.name), {}),
      along.map(one => h(ItemLink, { key: one.key, title: one.title, to: "task", onOpen: () => { const found = board.tasks.peek()?.byKey.get(one.key); if (found) void board.open(found) } })),
      (step.says ?? []).map(({ words, with: values }) => sentence(fill(pair(words), values ?? {}), {})),
      step.words && h(PlainField, { label: pair(step.words.name), value: typed }),
      !again && h(Button, { label: along.length ? fill(step.id === "accept" ? words.acceptAll : step.id === "archive" ? words.archiveAll : step.destroys ? words.deleteAll : words.finishAll, { n: along.length + 1 }) : pair(step.name), tone: step.destroys ? "danger" : "main", blocked, onPress: (from: From) => go(step, along, from.event) }),
      !again && h(Button, { label: words.cancel, onPress: close }),
    ]
  }
})

type PickField = "project" | "assignees" | "parent" | "acceptor" | "tags"
const Pick = component({
  id: "board-pick", name: ["选择", "Choice"], purpose: ["给任务选择项目、负责人、父任务、验收人或标签。", "Chooses a project, assignee, parent, acceptor or tags for a task."],
  props: { board: s.own<Board>(), item: s.own<Item>(), field: s.own<PickField>(), close: s.own<() => void>() }, words: {}, role: "group", keys: [], states: { rest: ["一列选项", "A list of choices"] },
}, ui => {
  const query = state(""), id = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value)
  return ({ board, item, field, close }) => {
    const now = () => board.tasks.value?.byKey.get(item.key) ?? item, multi = field === "assignees" || field === "tags"
    const chosen = (): string[] => {
      const one = now()
      if (field === "project") return one.project ? [one.project] : []
      if (field === "parent") return one.parent ? [one.parent] : []
      if (field === "acceptor") return one.acceptor ? [one.acceptor] : []
      if (field === "tags") return [...one.row.tags]
      return one.assignees.map(id)
    }
    const found = new Map<string, unknown>()
    const options = (): readonly PickerOption[] => (board.code.value?.choices(field, item.key, board.stay) ?? []).map(one => { found.set(id(one.value), one.value); return { id: id(one.value), label: asWritten(one.title) } })
    return h(PickerList, { spec: {
      label: pair(field === "assignees" && board.alone ? taskKind.fields.assignees.alone : taskFields[field]), options, kind: "generic", workspace: board.alone ? "personal" : "team", wakeableOnly: false, multiple: multi, query, showSearch: true, inline: false, selectedIds: chosen, onClose: close,
      onSelect: (option, event) => {
        const had = chosen().includes(option.id), value = found.get(option.id)
        if (!multi) { close(); void board.write(now(), field, had ? null : value, event) }
        else void board.write(now(), field, had ? { remove: [value] } : { add: [value] }, event)
      },
    } })
  }
})

const EstimateSlip = component({
  id: "board-estimate", name: ["预计用时", "Estimate"], purpose: ["修改任务的预计用时。", "Changes the estimate of a task."],
  props: { board: s.own<Board>(), item: s.own<Item>(), close: s.own<() => void>() }, words, role: "group", keys: [], states: { rest: ["输入框", "Input"] },
}, ui => {
  const { board, item, close } = ui.props.peek(), typed = state(item.row.estimate === null ? "" : String(item.row.estimate))
  return () => h(PlainField, { label: words.estimate, placeholder: words.estimate, value: typed, kind: "words", onCommit: (raw: string) => {
    const text = raw.trim()
    if (!text) { close(); void board.write(item, "estimate", null); return }
    const value = Number(text)
    if (!Number.isFinite(value) || value < 0 || value > 1000) return
    close()
    void board.write(item, "estimate", value)
  } })
})

export const steps = (board: Board, item: Item, first?: string): Opens => popover({ title: words.state, head: "heard", draw: close => h(StepSlip, { board, item, close, first }) })
export const finishing = (board: Board, item: Item): Opens => steps(board, item, item.row.status === "in-review" ? "accept" : "finish")
const dueSlip = (board: Board, item: Item, close: () => void): Child =>
  dateSlip({ label: pair(taskFields.due), value: item.due ?? "", today: board.today.peek(), onClose: close, onCommit: day => { close(); void board.write(item, "due", day || null) } })
const startSlip = (board: Board, item: Item, close: () => void): Child =>
  dateSlip({ label: pair(taskFields.start), value: item.row.start ?? "", today: board.today.peek(), onClose: close, onCommit: day => { close(); void board.write(item, "start", day || null) } })
const pick = (board: Board, item: Item, field: PickField) => (close: () => void): Child => h(Pick, { board, item, field, close })
export const due = (board: Board, item: Item): Opens => popover({ title: words.due, head: "heard", draw: close => dueSlip(board, item, close) })
export const who = (board: Board, item: Item): Opens => popover({ title: board.alone ? words.agent : words.who, head: "heard", draw: pick(board, item, "assignees") })
export const project = (board: Board, item: Item): Opens => popover({ title: words.project, head: "heard", draw: pick(board, item, "project") })
const priorityOptions = Object.entries(priorities).reverse().map(([id, name]) => ({ id, label: pair(name) }))
export const priority = (board: Board, item: Item): Opens => menu(() => Object.entries(priorities).reverse().map(([value, name]) => ({
  id: `board.priority-${value}`, label: pair(name), checked: item.row.priority === value, onPress: (from: From) => board.write(item, "priority", value, from.event),
})))

export const stateWord = (board: Board, item: Item): Child => {
  if (item.status === "archived") return sentence(pair(archived), {})
  const label = pair(statuses[item.status])
  return !board.stepsOf(item).some(step => !step.destroys) ? sentence(label, {}) : h(EditableWord, { name: pair(taskFields.status), value: label, change: { slip: (close: () => void) => h(StepSlip, { board, item, close }) } })
}
export const dueWord = (board: Board, item: Item, value: Words | undefined, late: boolean): Child =>
  !board.mayField(item, "due") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.due), ...value && { value }, missing: pair(taskKind.fields.due.none), tone: late ? "crit" : "ink", change: { slip: (close: () => void) => dueSlip(board, item, close) } })
export const whoWord = (board: Board, item: Item, showEmpty = false): Child => {
  const some = board.alone ? item.assignees.filter(one => one.to === "agent") : item.assignees
  if (board.alone && !some.length && !showEmpty) return null
  const names = some.map(one => board.person(one)), value: Words | undefined = names.length ? [names.join("、"), names.join(", ")] : undefined, name = pair(board.alone ? taskKind.fields.assignees.alone : taskKind.fields.assignees.name)
  const missing = pair(board.alone ? taskKind.fields.assignees.noneAlone : taskKind.fields.assignees.none)
  return !board.mayField(item, "assignees") ? value && sentence(value, {}) : h(EditableWord, { name, ...value && { value }, missing, change: { slip: pick(board, item, "assignees") } })
}
export const priorityWord = (board: Board, item: Item, showEmpty = false): Child => {
  if (item.row.priority === "none" && !showEmpty) return null
  const value = item.row.priority === "none" ? undefined : pair(priorities[item.row.priority])
  return !board.mayField(item, "priority") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.priority), ...value && { value }, missing: pair(priorities.none), tone: item.row.priority === "urgent" ? "warn" : "ink", change: { slip: (close: () => void) => h(Segmented, { label: pair(taskFields.priority), along: "column", value: state<string>(item.row.priority), options: priorityOptions, onPick: (value: string, event: Event) => { close(); if (value !== item.row.priority) void board.write(item, "priority", value, event) } }) } })
}
export const projectWord = (board: Board, item: Item): Child => {
  const title = item.project && board.projects.value.find(one => one.key === item.project)?.name, value = title ? asWritten(title) : undefined
  return !board.mayField(item, "project") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.project), ...value && { value }, missing: pair(taskKind.fields.project.none), change: { slip: pick(board, item, "project") } })
}
export const startWord = (board: Board, item: Item, value: Words | undefined): Child =>
  !board.mayField(item, "start") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.start), ...value && { value }, missing: pair(taskKind.fields.start.none), change: { slip: (close: () => void) => startSlip(board, item, close) } })
export const estimateWord = (board: Board, item: Item): Child => {
  const value = item.row.estimate !== null ? fill(words.days, { n: item.row.estimate }) : undefined
  return !board.mayField(item, "estimate") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.estimate), ...value && { value }, missing: asWritten("–"), change: { slip: (close: () => void) => h(EstimateSlip, { board, item, close }) } })
}
export const acceptorWord = (board: Board, item: Item): Child => {
  const value = item.acceptor ? asWritten(board.personOf(item.acceptor)) : undefined
  return !board.mayField(item, "acceptor") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.acceptor), ...value && { value }, missing: pair(taskKind.fields.acceptor.none), change: { slip: pick(board, item, "acceptor") } })
}
export const parentWord = (board: Board, item: Item): Child => {
  const title = item.path.at(-1)?.title, value = title ? asWritten(title) : undefined
  return !board.mayField(item, "parent") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskKind.fields.parents.name), ...value && { value }, missing: pair(taskKind.fields.parents.none), change: { slip: pick(board, item, "parent") } })
}
export const tagsWord = (board: Board, item: Item): Child => {
  const value: Words | undefined = item.row.tags.length ? [item.row.tags.join("、"), item.row.tags.join(", ")] : undefined
  return !board.mayField(item, "tags") ? value && sentence(value, {}) : h(EditableWord, { name: pair(taskFields.tags), ...value && { value }, missing: pair(taskKind.fields.tags.none), change: { slip: pick(board, item, "tags") } })
}
export const mark = (item: Item) => h(StateMark, { state: item.row.status, words: "none" })

export function actionsOf(board: Board, { key, item }: Row): readonly ToolbarAction[] {
  const open: ToolbarAction = { id: "open", icon: "external-link", label: words.open, onPress: () => board.open(item) }
  const now = board.now(item)
  if (now?.fate !== "here") return [open]
  const all = board.stepsOf(item), stepOf = (id: string) => all.find(step => step.id === id)
  const run = (step: Step, said: (row: Task | undefined) => Words = board.isNow(item)) => (from: From) =>
    board.act(item, () => step.act({ words: "", along: [] }), from.event, said)
  const at = (opens: Opens) => ({ event }: From) => opens(board.from(key, event))
  const states = all.filter(step => !["archive", "unarchive", "delete", "give-back"].includes(step.id))
  const unarchive = stepOf("unarchive"), archive = stepOf("archive"), giveBack = stepOf("give-back"), del = stepOf("delete")
  return [
    open,
    ...unarchive ? [{ id: "unarchive", icon: "archive-restore", label: words.unarchive, onPress: run(unarchive) }] : [],
    ...states.length ? [{ id: "state", icon: "circle-dot", label: words.state, onPress: at(steps(board, item)) }] : [],
    ...board.mayField(item, "due") ? [{ id: "due", icon: "calendar", label: words.due, onPress: at(due(board, item)) }] : [],
    ...board.mayField(item, "priority") ? [{ id: "priority", icon: "flag", label: words.priority, onPress: at(priority(board, item)) }] : [],
    ...board.people && board.mayField(item, "assignees") ? [{ id: "who", icon: "user", label: board.alone ? words.agent : words.who, onPress: at(who(board, item)) }] : [],
    ...board.projects.peek().length && board.mayField(item, "project") ? [{ id: "project", icon: "folder", label: words.project, onPress: at(project(board, item)) }] : [],
    ...giveBack ? [{ id: "give-back", icon: giveBack.icon, label: pair(giveBack.name), onPress: run(giveBack, () => pair(giveBack.after)) }] : [],
    ...archive ? [{ id: "archive", icon: "archive", label: words.archive, onPress: archive.along?.items.length ? at(steps(board, item, "archive")) : run(archive) }] : [],
    ...del ? [{ id: "delete", icon: "trash-2", label: words.delete, tone: "danger" as const, onPress: at(steps(board, item, "delete")) }] : [],
  ]
}
