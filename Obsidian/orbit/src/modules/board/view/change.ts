import type { ItemNow, Step } from "../../../contracts/detail.ts"
import { priorities, statuses, taskFields } from "../../../contracts/task.ts"
import { authorLabel, authorOf } from "../../../shared/author.ts"
import { AlertBar, asWritten, Button, component, dateSlip, derived, EditableWord, fill, h, PickerList, PlainField, popover, s, Segmented, sentence, state, StateMark, Native, WritingField, type Life, type State, Toolbar, type Child, type From, type Opens, type PickerOption, type ToolbarAction, type Words } from "../../../ui/index.ts"
import { refusals, taskKind } from "../../../contracts/board.ts"
import { archived, type Item } from "../tasks.ts"
import { pair, type Board, type EditField, type Row } from "./board.ts"
import { noneOf, wordsOf } from "./words.ts"

const words = {
  state: ["改变状态", "Change the state"], due: ["设置截止日期", "Set the due date"], priority: ["设置优先级", "Set the priority"], project: ["移到项目", "Move to a project"], assignees: ["交给谁做", "Give it to somebody"], agent: ["交给 Agent", "Give it to an agent"],
  whoChanged: ["{who}刚改为：{now}", "{who} has just changed it to: {now}"], changed: ["刚在别处改为：{now}", "Just changed elsewhere to: {now}"], keep: ["保留：{now}", "Keep: {now}"], put: ["改为：{mine}", "Change to: {mine}"],
  open: ["打开任务", "Open the task"], archive: ["归档", "Archive"], unarchive: ["取回", "Take it out of the archive"],
  cancel: ["取消", "Cancel"], delete: ["删除", "Delete"],
  overtaken: ["刚在别处改过，请看过再决定。", "It has just been changed elsewhere. Look at it before you decide."], over: ["现在无法执行这项操作，因为它的状态已经变化。", "This can’t be done anymore because its state has changed."], seen: ["我看过了", "I have seen it"],
} as const satisfies Record<string, Words>

export const StepSlip = component({
  id: "board-steps", name: ["任务的下一步", "Steps of a task"], purpose: ["任务现在能进入的状态，按一下就做。只有离不开原因的一步，先写原因。", "The states that a task can go to now, each with one press. Only a step that is nothing without its reason asks for that first."],
  props: { board: s.own<Board>(), item: s.own<Item>(), close: s.own<() => void>() }, words, role: "group", keys: [], states: { rest: ["几个步骤", "Some steps"], asks: ["先写原因", "Asks for the reason"], changed: ["写原因时被别处改过", "Changed elsewhere while the reason is written"] },
}, ui => {
  const { board, item, close } = ui.props.peek(), now = state<ItemNow | null>(null), asked = state<Step | null>(null), reason = state("")
  const code = board.code.peek()
  if (code) ui.life.own(code.watch(item.key, board.stay, next => { now.value = next }))
  const begin = (step: Step, { event }: From) => {
    if (step.words?.needed) { asked.value = step; return }
    const came = board.take(item, step, event)
    close()
    return came
  }
  const send = async (step: Step, { event }: From) => { if (await board.take(item, step, event, { words: reason.peek().trim(), asks: true }) !== "changed") close() }
  return () => {
    if (now.value && now.value.fate !== "here") return sentence(pair(refusals[now.value.fate === "deleted" ? "missing-id" : "read-only"]), {})
    const step = asked.value, steps = now.value?.steps.filter(one => !one.destroys) ?? []
    if (!step) return steps.length ? h(Toolbar, { label: words.state, along: "column", edge: "start", words: "shown", actions: steps.map((one): ToolbarAction => ({ id: one.id, icon: one.icon, label: pair(one.name), onPress: from => begin(one, from) })) }) : now.value && sentence(pair(refusals["read-only"]), {})
    const fresh = steps.find(one => one.id === step.id), old = fresh?.item.revision !== step.item.revision, name = pair(step.words!.name)
    return [
      old && h(AlertBar, { tone: "warn", text: fresh ? words.overtaken : words.over, exits: fresh ? [{ label: words.seen, onPress: () => { asked.value = fresh } }] : [] }),
      h(WritingField, { label: name, value: reason, first: true }),
      h(Native, { key: "begin", mount: (element: HTMLElement, life: Life) => { life.frame(() => { element.parentElement?.querySelector<HTMLElement>("[data-first]")?.focus(); }); } }),
      h(Button, { label: pair(step.name), tone: "main", blocked: old ? fresh ? words.overtaken : words.over : reason.value.trim() ? undefined : name, onPress: (from: From) => send(step, from) }),
      h(Button, { label: words.cancel, onPress: close }),
    ]
  }
})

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
    const proven = stamp ? board.stampProof(stamp, Boolean(item.row.$.private)).state === "proven" : false
    const named = stamp && by && proven ? board.author(stamp) : null
    const who = named && !named.you ? authorLabel(named) : null
    return who ? fill(words.whoChanged, { who, now: said(now.value) }) : fill(words.changed, { now: said(now.value) })
  }
  return () => {
    const { value: theirs } = now, { value: draft } = mine, keep = { label: fill(words.keep, { now: said(theirs) }), onPress: close }
    return [
      theirs !== first && h(AlertBar, { tone: "warn", text: byWhom(), exits: draft ? [{ label: fill(words.put, { mine: said(draft.value) }), onPress: (from: From) => send(draft.value, from.event, theirs) }, keep] : [keep] }),
      field === "priority" ? h(Segmented, { label, along: "column", value: typed, options: priorityOptions, onPick: (value: string, event: Event) => send(value, event) })
        : field === "estimate" ? h(PlainField, { label: pair(taskFields.estimate), placeholder: pair(taskFields.estimate), value: typed, kind: "number", min: 0, max: 1000, onCommit: (raw: string) => send(raw.trim() ? Number(raw) : null) })
        : dateSlip({ label, value: typed.value, today: board.today.peek(), onClose: why => { if (why !== "done") close() }, onCommit: day => { typed.value = day; void send(day || null) } }),
    ]
  }
})

export const steps = (board: Board, item: Item): Opens => popover({ title: words.state, head: "heard", draw: close => h(StepSlip, { board, item, close }) })
export const finishing = (board: Board, item: Item) => ({ event }: From) => {
  const step = board.stepsOf(item).find(one => one.id === (item.row.status === "in-review" ? "accept" : "finish"))
  return step && board.take(item, step, event)
}
export const slipOf = (board: Board, item: Item, field: EditField) => (close: () => void): Child =>
  field === "due" || field === "start" || field === "estimate" || field === "priority" ? h(EditSlip, { board, item, field, close }) : h(Pick, { board, item, field, close })
export const edit = (board: Board, item: Item, field: "due" | "priority" | "assignees" | "project"): Opens =>
  popover({ title: field === "assignees" && board.alone ? words.agent : words[field], head: "heard", draw: slipOf(board, item, field) })
export const stateWord = (board: Board, item: Item): Child => {
  if (item.status === "archived") return sentence(pair(archived), {})
  if (!(item.status in statuses)) return sentence(pair(taskKind.fields.status.none), {})
  const label = pair(statuses[item.status])
  return !board.stepsOf(item).some(step => !step.destroys) ? sentence(label, {}) : h(EditableWord, { name: pair(taskFields.status), value: label, change: { slip: (close: () => void) => h(StepSlip, { board, item, close }) } })
}
export const mark = (item: Item) => h(StateMark, { state: item.row.status in statuses ? item.row.status : "failed", words: "none" })

const SIGNS = { due: "calendar", priority: "flag", assignees: "user", project: "folder" } as const
export function actionsOf(board: Board, { key, item }: Row): readonly ToolbarAction[] {
  const open: ToolbarAction = { id: "open", icon: "external-link", label: words.open, onPress: () => board.open(item) }
  const now = board.now(item)
  if (now?.fate !== "here") return [open]
  const all = board.stepsOf(item), stepOf = (id: string) => all.find(step => step.id === id)
  const run = (step: Step) => ({ event }: From) => board.take(item, step, event)
  const at = (opens: Opens) => ({ event }: From) => opens(board.from(key, event))
  const states = all.filter(step => !["archive", "unarchive", "delete", "give-back"].includes(step.id))
  const unarchive = stepOf("unarchive"), archive = stepOf("archive"), giveBack = stepOf("give-back"), del = stepOf("delete")
  return [
    open,
    ...unarchive ? [{ id: "unarchive", icon: "archive-restore", label: words.unarchive, onPress: run(unarchive) }] : [],
    ...states.length ? [{ id: "state", icon: "circle-dot", label: words.state, onPress: at(steps(board, item)) }] : [],
    ...(["due", "priority", "assignees", "project"] as const).filter(field => (field !== "assignees" || board.people) && (field !== "project" || board.projects.peek().length) && board.mayField(item, field)).map((field): ToolbarAction => ({ id: field, icon: SIGNS[field], label: field === "assignees" && board.alone ? words.agent : words[field], onPress: at(edit(board, item, field)) })),
    ...board.offeredFor(item),
    ...giveBack ? [{ id: "give-back", icon: giveBack.icon, label: pair(giveBack.name), onPress: run(giveBack) }] : [],
    ...archive ? [{ id: "archive", icon: "archive", label: words.archive, onPress: run(archive) }] : [],
    ...del ? [{ id: "delete", icon: "trash-2", label: words.delete, tone: "danger" as const, onPress: run(del) }] : [],
  ]
}
