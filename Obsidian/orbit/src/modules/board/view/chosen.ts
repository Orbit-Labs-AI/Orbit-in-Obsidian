import { priorities, statuses, taskFields, type Priority, type Status, type TaskKey } from "../../../contracts/task.ts"
import { Refusal, type Day } from "../../../kernel/index.ts"
import { isDay } from "../../../shared/day.ts"
import {
  asWritten, Button, component, dateSlip, fill, FootLine, h, openDialog, PickerList, popover, s, sentence, state, toast, Toolbar,
  type From, type Opens, type PickerOption, type ToolbarAction, type Words,
} from "../../../ui/index.ts"
import { commitMany, planMany, type ManyChange, type ManyPlan, type ManyTarget } from "../many.ts"
import { pair, type Board } from "./board.ts"
import type { Rows } from "./rows.ts"

const words = {
  chosen: ["已选 {n} 项", "{n} chosen"],
  hidden: ["（另有 {n} 项不在当前筛选中）", " ({n} more hidden by filter)"],
  status: ["状态", "Status"],
  reopen: ["重新打开", "Reopen"],
  due: ["截止日期", "Due date"],
  assignee: ["负责人", "Assignee"],
  agent: ["Agent", "Agent"],
  project: ["项目", "Project"],
  noProject: ["无项目", "No project"],
  priority: ["优先级", "Priority"],
  archive: ["归档", "Archive"],
  del: ["删除", "Delete"],
  selectAll: ["全选当前", "Select all"],
  clear: ["取消选择", "Clear"],
  confirmTitle: ["确认批量修改", "Confirm batch edit"],
  confirmApply: ["修改可行的 {n} 项", "Change {n} allowed"],
  confirmDelete: ["删除 {n} 项", "Delete {n}"],
  confirmCancel: ["取消", "Cancel"],
  refusedOne: ["{title}：{why}", "{title}: {why}"],
  refusedHead: ["以下 {n} 项无法修改，将保留选中：", "{n} cannot be changed and will stay chosen:"],
} as const satisfies Record<string, Words>

const parseDay = (raw: string): Day | null => {
  if (!isDay(raw)) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  return m ? `${Number(m[1])}-${m[2]!}-${m[3]!}` : null
}

const asTarget = (item: { readonly key: TaskKey; readonly title: string; readonly row: { readonly $: { readonly revision: ManyTarget["revision"] }; readonly status: Status; readonly archived: boolean } }): ManyTarget => ({
  key: item.key, title: item.title, revision: item.row.$.revision, status: item.row.status, archived: item.row.archived,
})

function targetsOf(board: Board, rows: Rows) {
  const visibleKeys = new Set<TaskKey>(), visibleByKey = new Map<string, ManyTarget>(), selected: ManyTarget[] = []
  for (const row of rows.items()) {
    visibleKeys.add(row.item.key)
    visibleByKey.set(row.key, asTarget(row.item))
  }
  for (const id of board.chosen.peek()) {
    const match = visibleByKey.get(id) ?? (() => { const t = board.tasks.peek()?.byKey.get(id as TaskKey); return t ? asTarget(t) : undefined })()
    if (match) selected.push(match)
  }
  return { visibleKeys, selected }
}

const showWarn = (board: Board, text: Words) => toast(board.surface.ground, { key: "board.many", text, tone: "warn" })

async function applyPlan(board: Board, plan: ManyPlan, event?: Event): Promise<void> {
  try {
    const result = await commitMany(board.stay, plan, {
      workspace: board.stay.workspace.kind,
      currentPerson: () => board.actor(),
      press: event ? board.surface.screen.pressed(event) : undefined,
    })
    board.chosen.value = new Set(result.left.map(one => one.key))
    if (result.act) board.did("board.many", pair(result.summary), { act: result.act })
    else showWarn(board, pair(result.summary))
  } catch (error) {
    if (error instanceof Refusal) showWarn(board, pair(error.says))
    else throw error
  }
}

async function runBatch(board: Board, rows: Rows, change: ManyChange, event?: Event): Promise<void> {
  const { visibleKeys, selected } = targetsOf(board, rows)
  let plan: ManyPlan
  try {
    plan = await planMany(board.stay, visibleKeys, selected, change, { workspace: board.stay.workspace.kind, currentPerson: () => board.actor() })
  } catch (error) {
    if (error instanceof Refusal) { showWarn(board, pair(error.says)); return }
    throw error
  }
  if (!plan.goes.length) { showWarn(board, pair(plan.summary)); return }
  if (!plan.left.length && change.kind !== "delete") { await applyPlan(board, plan, event); return }
  openDialog(board.surface.ground, board.surface.life, {
    key: "board.many.confirm", title: words.confirmTitle, width: "small", start: {},
    draw: ({ layer }) => {
      const close = () => layer.close("done")
      return [
        sentence(pair(plan.summary), {}),
        plan.left.length > 0 && sentence(fill(words.refusedHead, { n: plan.left.length }), {}),
        ...plan.left.slice(0, 12).map(one => sentence(fill(words.refusedOne, { title: one.title, why: pair(one.why) }), {})),
        h(Button, {
          label: fill(change.kind === "delete" ? words.confirmDelete : words.confirmApply, { n: plan.goes.length }),
          tone: change.kind === "delete" ? "danger" : "main",
          onPress: ({ event: e }: From) => { close(); void applyPlan(board, plan, e) },
        }),
        h(Button, { label: words.confirmCancel, onPress: close }),
      ]
    },
  })
}

const choicePopover = (title: Words, list: (close: () => void) => readonly ToolbarAction[]): Opens => popover({
  title, draw: close => h(Toolbar, { label: title, along: "column", edge: "start", words: "shown", actions: [...list(close)] }),
})

const pickerPopover = (board: Board, title: Words, options: () => readonly PickerOption[], onPick: (option: PickerOption, event: Event) => void): Opens => Object.assign((from: From) => {
  const query = state("")
  return popover({
    title, head: "heard",
    draw: close => h(PickerList, {
      spec: {
        label: title, options, kind: "generic", workspace: board.alone ? "personal" : "team",
        wakeableOnly: false, multiple: false, query, showSearch: true, inline: false,
        selectedIds: () => [], onClose: close, onSelect: (option, event) => { close(); onPick(option, event) },
      },
    }),
  })(from)
}, { opens: "dialog" } as const)

export const ChosenBar = component({
  id: "board-chosen", name: ["批量修改栏", "Batch edit bar"],
  purpose: ["对已选的多项任务一次修改状态、日期、负责人、项目、优先级、归档或删除。", "Changes status, due date, assignee, project, priority, archive or delete for chosen tasks at once."],
  props: { board: s.own<Board>(), rows: s.own<Rows>() }, words, role: "region", keys: [], states: { rest: ["已选任务", "Tasks chosen"] },
}, () => ({ board, rows }) => {
  const chosenIds = board.chosen.value, shownIds = new Set(rows.items().map(one => one.key))
  let hidden = 0
  for (const id of chosenIds) if (!shownIds.has(id)) hidden += 1
  const run = (change: ManyChange) => ({ event }: From) => { void runBatch(board, rows, change, event) }
  const statusPop = choicePopover(words.status, close => [
    ...Object.entries(statuses).map(([id, name]): ToolbarAction => ({ id, icon: "circle-dot", label: pair(name), onPress: ({ event }: From) => { close(); void runBatch(board, rows, { kind: "status", status: id as Status }, event) } })),
    { id: "reopen", icon: "rotate-ccw", label: words.reopen, onPress: ({ event }: From) => { close(); void runBatch(board, rows, { kind: "reopen" }, event) } },
  ])
  const priorityPop = choicePopover(words.priority, close =>
    Object.entries(priorities).map(([id, name]): ToolbarAction => ({ id, icon: "flag", label: pair(name), onPress: ({ event }: From) => { close(); void runBatch(board, rows, { kind: "priority", priority: id as Priority }, event) } })))
  const projectPop = pickerPopover(board, words.project, () => [{ id: "", label: words.noProject }, ...board.projects.value.map(one => ({ id: one.key, label: asWritten(one.name) }))], (option, event) => {
    const picked = board.projects.peek().find(one => one.key === option.id)?.key ?? null
    void runBatch(board, rows, { kind: "project", project: picked }, event)
  })
  const assigneePop = pickerPopover(board, board.alone ? words.agent : pair(taskFields.assignees), () => board.known.value.map((one, idx) => ({ id: String(idx), label: asWritten(board.person(one)) })), (option, event) => {
    const picked = board.known.peek()[Number(option.id)]
    if (picked) void runBatch(board, rows, { kind: "assignees", add: [picked] }, event)
  })
  return h(FootLine, {}, [
    sentence(fill(words.chosen, { n: chosenIds.size }), {}),
    hidden > 0 && sentence(fill(words.hidden, { n: hidden }), {}),
    h(Button, { label: words.status, icon: "circle-dot", onPress: statusPop }),
    h(Button, { label: words.due, icon: "calendar", onPress: popover({ title: words.due, head: "heard", draw: close => dateSlip({ label: words.due, value: "", today: board.today.peek(), clearable: true, onClose: why => { if (why !== "done") close() }, onCommit: next => { close(); void runBatch(board, rows, { kind: "due", due: parseDay(next) }) } }) }) }),
    board.people && h(Button, { label: board.alone ? words.agent : words.assignee, icon: "user", onPress: assigneePop }),
    h(Button, { label: words.project, icon: "folder", onPress: projectPop }),
    h(Button, { label: words.priority, icon: "flag", onPress: priorityPop }),
    h(Button, { label: words.archive, icon: "archive", onPress: run({ kind: "archive", archived: true }) }),
    h(Button, { label: words.del, icon: "trash-2", tone: "danger", onPress: run({ kind: "delete" }) }),
    h(Button, { label: words.selectAll, onPress: () => { board.chosen.value = new Set(rows.items().map(one => one.key)) } }),
    h(Button, { label: words.clear, onPress: () => { board.chosen.value = new Set() } }),
  ])
})
