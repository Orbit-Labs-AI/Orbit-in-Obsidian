import type { ItemNow, Seen, Step } from "../../../contracts/detail.ts"
import { priorities, statuses, taskFields, type Task } from "../../../contracts/task.ts"
import { authorLabel, authorOf } from "../../../shared/author.ts"
import { asking, compared, looked, newsOf, questionWords, unsure, type Question } from "../../../shared/question.ts"
import { AlertBar, asWritten, Button, component, confirm, dateSlip, derived, EditableWord, fill, h, ItemLink, PickerList, PlainField, popover, s, Segmented, sentence, state, StateMark, type State, Toolbar, type Child, type From, type Opens, type PickerOption, type ToolbarAction, type Words } from "../../../ui/index.ts"
import { refusals, taskKind } from "../../../contracts/board.ts"
import { archived, type Item } from "../tasks.ts"
import { pair, type Board, type EditField, type Row } from "./board.ts"
import { noneOf, wordsOf } from "./words.ts"

const words = {
  state: ["改变状态", "Change the state"], due: ["设置截止日期", "Set the due date"], priority: ["设置优先级", "Set the priority"], project: ["移到项目", "Move to a project"], assignees: ["交给谁做", "Give it to somebody"], agent: ["交给 Agent", "Give it to an agent"],
  estimate: ["预计工作日", "Estimate (working days)"], whoChanged: ["{who}刚改为：{now}", "{who} has just changed it to: {now}"], changed: ["刚在别处改为：{now}", "Just changed elsewhere to: {now}"], keep: ["保留：{now}", "Keep: {now}"], put: ["改为：{mine}", "Change to: {mine}"],
  open: ["打开任务", "Open the task"], archive: ["归档", "Archive"], unarchive: ["取回", "Take it out of the archive"],
  cancel: ["取消", "Cancel"], finishAll: ["全部完成（{n} 项）", "Finish all {n}"], acceptAll: ["全部验收通过（{n} 项）", "Accept all {n}"], archiveAll: ["全部归档（{n} 项）", "Archive all {n}"], delete: ["删除", "Delete"], deleteTitle: ["删除“{title}”？", "Delete {title}?"], deleteAll: ["全部删除（{n} 项）", "Delete all {n}"],
} as const satisfies Record<string, Words>

export const StepSlip = component({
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
    const confirmed = { ...item, title: step.item.title }
    const came = await board.act(confirmed, () => step.act({ words: typed.peek().trim(), along }), event, board.isNow(confirmed), { asks: true })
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
      !again && h(Button, { label: along.length ? fill(step.id === "accept" ? words.acceptAll : step.id === "archive" ? words.archiveAll : words.finishAll, { n: along.length + 1 }) : pair(step.name), tone: "main", blocked, onPress: (from: From) => go(step, along, from.event) }),
      !again && h(Button, { label: words.cancel, onPress: close }),
    ]
  }
})

const DeleteNews = component({
  id: "board-delete-news", name: ["删除前的变化", "Changes before deleting"], purpose: ["确认删除时，任务或子任务又变了，就写出来，看过才能删除。", "Names what has changed in the task or its subtasks while the question stands; it can be deleted only after a look."],
  props: { board: s.own<Board>(), item: s.own<Item>(), question: s.own<State<Question>>(), sending: s.own<() => boolean>() }, words, role: "none", keys: [], states: { rest: ["没有变化", "Nothing has changed"], changed: ["有变化", "Something has changed"] },
}, ui => {
  const { board, item, question, sending } = ui.props.peek(), code = board.code.peek()
  if (code) ui.life.own(code.watch(item.key, board.stay, now => { if (!sending()) question.value = compared(question.peek(), now.fate === "here" ? now.steps.find(step => step.id === "delete") : undefined) }))
  return () => question.value.gone ? h(AlertBar, { tone: "warn", text: pair(questionWords.gone), exits: [] })
    : question.value.again && h(AlertBar, { tone: "warn", text: pair(newsOf(question.value)), exits: [{ label: pair(questionWords.seen), onPress: () => { question.value = looked(question.peek()) } }] })
})
/** What is deleted is what the question showed, also when it changes while it stands there. */
const deleting = (board: Board, item: Item, step: Step): Opens => Object.assign((from: From) => {
  const question = state(asking(step))
  let sending = false
  return confirm(() => {
    const { step, again, gone } = question.value, along = step.along?.items ?? [], said = [...(step.says ?? []).map(one => fill(pair(one.words), one.with ?? {})), ...along.length ? [pair(step.along!.name)] : []]
    return {
      title: fill(words.deleteTitle, { title: step.item.title }), says: [said.map(one => one[0]).join(""), said.map(one => one[1]).join(" ")], items: along.map(one => one.title), also: h(DeleteNews, { board, item, question, sending: () => sending }),
      act: { label: along.length ? fill(words.deleteAll, { n: along.length + 1 }) : pair(step.name), blocked: gone ? pair(questionWords.gone) : again ? pair(questionWords.unsure) : undefined, onPress: async ({ event }: From) => {
        const confirmed = { ...item, title: step.item.title }
        sending = true
        const came = await board.act(confirmed, () => step.act({ words: "", along }), event, board.isNow(confirmed), { asks: true })
        sending = false
        if (came === "changed") question.value = unsure(question.peek())
        return came !== "changed"
      } },
    }
  })(from)
}, { opens: "dialog" } as const)

type Single = "due" | "start" | "estimate" | "priority"
type PickField = Exclude<EditField, Single>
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

const priorityOptions = Object.entries(priorities).reverse().map(([id, name]) => ({ id, label: pair(name) }))
const EditSlip = component({
  id: "board-edit", name: ["修改一个值", "Edit a value"], purpose: ["修改日期、预计用时或优先级；打开后被别处改过时，写出新的值，由本人决定。", "Changes a day, the estimate or the priority. When it was changed elsewhere since it was opened, the new value stands there and the person decides."],
  props: { board: s.own<Board>(), item: s.own<Item>(), field: s.own<Single>(), close: s.own<() => void>() }, words, role: "group", keys: [{ press: "Enter", does: ["保存", "Saves it"] }], states: { rest: ["输入框、日历或选项", "A field, a calendar or options"], changed: ["刚被别处改过", "Changed elsewhere meanwhile"] },
}, ui => {
  const { board, item, field, close } = ui.props.peek(), first = item.row[field], typed = state(first === null ? "" : String(first)), mine = state<{ readonly value: unknown } | null>(null)
  const now = derived(() => { const row = board.tasks.value?.byKey.get(item.key)?.row; return row ? row[field] : first }), said = (value: unknown) => wordsOf(field, value, board.today.value) ?? noneOf(board, field), label = pair(taskFields[field])
  let sending = false
  const send = async (value: unknown, event?: Event, seen: unknown = first) => {
    if (sending) return
    if (value === now.peek()) return close()
    sending = true
    try { if (await board.write(item, field, value, event, { seen, asks: !ui.life.ended }) === "changed") mine.value = { value }; else close() } finally { sending = false }
  }
  const byWhom = (): Words => {
    const stamp = board.changedStamp(item.key, field), by = authorOf(stamp)
    const named = stamp && by ? board.author(stamp) : null
    const who = named && !named.you ? authorLabel(named) : null
    return who ? fill(words.whoChanged, { who, now: said(now.value) }) : fill(words.changed, { now: said(now.value) })
  }
  return () => {
    const { value: theirs } = now, { value: draft } = mine, keep = { label: fill(words.keep, { now: said(theirs) }), onPress: close }
    return [
      theirs !== first && h(AlertBar, { tone: "warn", text: byWhom(), exits: draft ? [{ label: fill(words.put, { mine: said(draft.value) }), onPress: (from: From) => send(draft.value, from.event, theirs) }, keep] : [keep] }),
      field === "priority" ? h(Segmented, { label, along: "column", value: typed, options: priorityOptions, onPick: (value: string, event: Event) => send(value, event) })
        : field === "estimate" ? h(PlainField, { label: words.estimate, placeholder: words.estimate, value: typed, kind: "number", min: 0, max: 1000, onCommit: (raw: string) => send(raw.trim() ? Number(raw) : null) })
        : dateSlip({ label, value: typed.value, today: board.today.peek(), onClose: why => { if (why !== "done") close() }, onCommit: day => { typed.value = day; void send(day || null) } }),
    ]
  }
})

export const steps = (board: Board, item: Item, first?: string): Opens => popover({ title: words.state, head: "heard", draw: close => h(StepSlip, { board, item, close, first }) })
export const finishing = (board: Board, item: Item): Opens => steps(board, item, item.row.status === "in-review" ? "accept" : "finish")
export const slipOf = (board: Board, item: Item, field: EditField) => (close: () => void): Child =>
  field === "due" || field === "start" || field === "estimate" || field === "priority" ? h(EditSlip, { board, item, field, close }) : h(Pick, { board, item, field, close })
export const edit = (board: Board, item: Item, field: "due" | "priority" | "assignees" | "project"): Opens =>
  popover({ title: field === "assignees" && board.alone ? words.agent : words[field], head: "heard", draw: slipOf(board, item, field) })
export const stateWord = (board: Board, item: Item): Child => {
  if (item.status === "archived") return sentence(pair(archived), {})
  const label = pair(statuses[item.status])
  return !board.stepsOf(item).some(step => !step.destroys) ? sentence(label, {}) : h(EditableWord, { name: pair(taskFields.status), value: label, change: { slip: (close: () => void) => h(StepSlip, { board, item, close }) } })
}
export const mark = (item: Item) => h(StateMark, { state: item.row.status, words: "none" })

const SIGNS = { due: "calendar", priority: "flag", assignees: "user", project: "folder" } as const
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
    ...(["due", "priority", "assignees", "project"] as const).filter(field => (field !== "assignees" || board.people) && (field !== "project" || board.projects.peek().length) && board.mayField(item, field)).map((field): ToolbarAction => ({ id: field, icon: SIGNS[field], label: field === "assignees" && board.alone ? words.agent : words[field], onPress: at(edit(board, item, field)) })),
    ...giveBack ? [{ id: "give-back", icon: giveBack.icon, label: pair(giveBack.name), onPress: run(giveBack, () => pair(giveBack.after)) }] : [],
    ...archive ? [{ id: "archive", icon: "archive", label: words.archive, onPress: archive.along?.items.length ? at(steps(board, item, "archive")) : run(archive) }] : [],
    ...del ? [{ id: "delete", icon: "trash-2", label: words.delete, tone: "danger" as const, onPress: at(deleting(board, item, del)) }] : [],
  ]
}
