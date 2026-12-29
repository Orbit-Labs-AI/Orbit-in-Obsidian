import { priorities, statuses, taskFields, type Priority, type Status, type TaskKey } from "../../../contracts/task.ts"
import { Refusal } from "../../../kernel/index.ts"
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
  clearDue: ["清除日期", "Clear date"],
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
  refusedHead: ["以下 {n} 项无法修改，将保留选中：", "{n} cannot be changed and will stay chosen:"],
  noneAllowed: ["没有可修改的项目", "None of the chosen tasks can be changed"],
} as const satisfies Record<string, Words>

function targetsOf(board: Board, rows: Rows): { readonly visibleKeys: ReadonlySet<TaskKey>; readonly selected: readonly ManyTarget[]; readonly hiddenCount: number } {
  const chosenIds = board.chosen.peek()
  const shownItems = rows.items()
  const visibleKeys = new Set<TaskKey>()
  const visibleByKey = new Map<string, ManyTarget>()
  for (const row of shownItems) {
    visibleKeys.add(row.item.key)
    visibleByKey.set(row.key, {
      key: row.item.key,
      title: row.item.title,
      revision: row.item.row.$.revision,
      status: row.item.row.status,
      archived: row.item.row.archived,
    })
  }
  const selected: ManyTarget[] = []
  let hiddenCount = 0
  for (const id of chosenIds) {
    const match = visibleByKey.get(id)
    if (match) {
      selected.push(match)
      continue
    }
    const task = board.tasks.peek()?.byKey.get(id as TaskKey)
    if (task) {
      selected.push({
        key: task.key,
        title: task.title,
        revision: task.row.$.revision,
        status: task.row.status,
        archived: task.row.archived,
      })
    }
    hiddenCount += 1
  }
  return { visibleKeys, selected, hiddenCount }
}

async function applyPlan(board: Board, plan: ManyPlan, event?: Event): Promise<void> {
  try {
    const result = await commitMany(board.stay, plan, {
      workspace: board.stay.workspace.kind,
      currentPerson: () => board.actor(),
      press: event ? board.surface.screen.pressed(event) : undefined,
    })
    const remaining = new Set<string>()
    for (const one of result.left) remaining.add(one.key)
    board.chosen.value = remaining
    if (result.act) {
      board.did("board.many", pair(result.summary), { act: result.act })
    } else {
      toast(board.surface.ground, { key: "board.many", text: pair(result.summary), tone: "warn" })
    }
  } catch (error) {
    if (error instanceof Refusal) {
      toast(board.surface.ground, { key: "board.many", text: pair(error.says), tone: "warn" })
      return
    }
    throw error
  }
}

async function runBatch(board: Board, rows: Rows, change: ManyChange, event?: Event): Promise<void> {
  const { visibleKeys, selected } = targetsOf(board, rows)
  let plan: ManyPlan
  try {
    plan = await planMany(board.stay, visibleKeys, selected, change, {
      workspace: board.stay.workspace.kind,
      currentPerson: () => board.actor(),
    })
  } catch (error) {
    if (error instanceof Refusal) {
      toast(board.surface.ground, { key: "board.many", text: pair(error.says), tone: "warn" })
      return
    }
    throw error
  }
  if (!plan.goes.length) {
    toast(board.surface.ground, { key: "board.many", text: pair(plan.summary), tone: "warn" })
    return
  }
  if (!plan.left.length && change.kind !== "delete") {
    await applyPlan(board, plan, event)
    return
  }
  openDialog(board.surface.ground, board.surface.life, {
    key: "board.many.confirm",
    title: words.confirmTitle,
    width: "small",
    start: {},
    draw: ({ layer }) => {
      const close = () => layer.close("done")
      return [
        sentence(pair(plan.summary), {}),
        plan.left.length > 0 && sentence(fill(words.refusedHead, { n: plan.left.length }), {}),
        ...plan.left.slice(0, 12).map(one => sentence(asWritten(one.title + " — " + one.why.zh + " / " + one.why.en), {})),
        h(Button, {
          label: change.kind === "delete" ? fill(words.confirmDelete, { n: plan.goes.length }) : fill(words.confirmApply, { n: plan.goes.length }),
          tone: change.kind === "delete" ? "danger" : "main",
          onPress: ({ event: pressEvent }: From) => {
            close()
            void applyPlan(board, plan, pressEvent)
          },
        }),
        h(Button, { label: words.confirmCancel, onPress: close }),
      ]
    },
  })
}

function statusPopover(board: Board, rows: Rows): Opens {
  return popover({
    title: words.status,
    draw: close => {
      const actions: ToolbarAction[] = [
        ...Object.entries(statuses).map(([id, name]): ToolbarAction => ({
          id,
          icon: "circle-dot",
          label: pair(name),
          onPress: ({ event }: From) => {
            close()
            void runBatch(board, rows, { kind: "status", status: id as Status }, event)
          },
        })),
        {
          id: "reopen",
          icon: "rotate-ccw",
          label: words.reopen,
          onPress: ({ event }: From) => {
            close()
            void runBatch(board, rows, { kind: "reopen" }, event)
          },
        },
      ]
      return h(Toolbar, { label: words.status, along: "column", edge: "start", words: "shown", actions })
    },
  })
}

function priorityPopover(board: Board, rows: Rows): Opens {
  return popover({
    title: words.priority,
    draw: close => {
      const actions: ToolbarAction[] = Object.entries(priorities).map(([id, name]) => ({
        id,
        icon: "flag",
        label: pair(name),
        onPress: ({ event }: From) => {
          close()
          void runBatch(board, rows, { kind: "priority", priority: id as Priority }, event)
        },
      }))
      return h(Toolbar, { label: words.priority, along: "column", edge: "start", words: "shown", actions })
    },
  })
}

function projectPopover(board: Board, rows: Rows): Opens {
  const query = state("")
  return popover({
    title: words.project,
    head: "heard",
    draw: close => {
      const options = (): readonly PickerOption[] => [
        { id: "", label: words.noProject },
        ...board.projects.value.map(one => ({ id: one.key, label: asWritten(one.name) })),
      ]
      return h(PickerList, {
        spec: {
          label: words.project,
          options,
          kind: "generic",
          workspace: board.alone ? "personal" : "team",
          wakeableOnly: false,
          multiple: false,
          query,
          showSearch: true,
          inline: false,
          selectedIds: () => [],
          onClose: close,
          onSelect: (option, event) => {
            const pickedProject = board.projects.peek().find(one => one.key === option.id)?.key ?? null
            close()
            void runBatch(board, rows, { kind: "project", project: pickedProject }, event)
          },
        },
      })
    },
  })
}

function assigneePopover(board: Board, rows: Rows): Opens {
  const query = state("")
  const label = board.alone ? words.agent : pair(taskFields.assignees)
  return popover({
    title: label,
    head: "heard",
    draw: close => {
      const known = board.known.value
      const options = (): readonly PickerOption[] => known.map((one, idx) => ({
        id: String(idx),
        label: asWritten(board.person(one)),
      }))
      return h(PickerList, {
        spec: {
          label,
          options,
          kind: "generic",
          workspace: board.alone ? "personal" : "team",
          wakeableOnly: false,
          multiple: false,
          query,
          showSearch: true,
          inline: false,
          selectedIds: () => [],
          onClose: close,
          onSelect: (option, event) => {
            const picked = known[Number(option.id)]
            close()
            if (picked) void runBatch(board, rows, { kind: "assignees", add: [picked] }, event)
          },
        },
      })
    },
  })
}

export const ChosenBar = component({
  id: "board-chosen",
  name: ["批量修改栏", "Batch edit bar"],
  purpose: ["对已选的多项任务一次修改状态、日期、负责人、项目、优先级、归档或删除。", "Changes state, due date, assignee, project, priority, archive or delete for chosen tasks in one act."],
  props: { board: s.own<Board>(), rows: s.own<Rows>() },
  words,
  role: "region",
  keys: [],
  states: { rest: ["已选任务", "Tasks chosen"] },
}, () => ({ board, rows }) => {
  const chosenIds = board.chosen.value
  const shownIds = new Set(rows.items().map(one => one.key))
  let hidden = 0
  for (const id of chosenIds) if (!shownIds.has(id)) hidden += 1
  const countText = fill(words.chosen, { n: chosenIds.size })
  const hiddenText = hidden > 0 ? fill(words.hidden, { n: hidden }) : null

  return h(FootLine, {}, [
    sentence(countText, {}),
    hiddenText && sentence(hiddenText, {}),
    h(Button, { label: words.status, icon: "circle-dot", onPress: statusPopover(board, rows) }),
    h(Button, {
      label: words.due,
      icon: "calendar",
      onPress: popover({
        title: words.due,
        head: "heard",
        draw: close => dateSlip({
          label: words.due,
          value: "",
          today: board.today.peek(),
          clearable: true,
          onClose: why => { if (why !== "done") close() },
          onCommit: next => {
            close()
            void runBatch(board, rows, { kind: "due", due: next || null })
          },
        }),
      }),
    }),
    board.people && h(Button, { label: board.alone ? words.agent : words.assignee, icon: "user", onPress: assigneePopover(board, rows) }),
    h(Button, { label: words.project, icon: "folder", onPress: projectPopover(board, rows) }),
    h(Button, { label: words.priority, icon: "flag", onPress: priorityPopover(board, rows) }),
    h(Button, { label: words.archive, icon: "archive", onPress: ({ event }: From) => { void runBatch(board, rows, { kind: "archive", archived: true }, event) } }),
    h(Button, { label: words.del, icon: "trash-2", tone: "danger", onPress: ({ event }: From) => { void runBatch(board, rows, { kind: "delete" }, event) } }),
    h(Button, { label: words.selectAll, onPress: () => { board.chosen.value = new Set(rows.items().map(one => one.key)) } }),
    h(Button, { label: words.clear, onPress: () => { board.chosen.value = new Set() } }),
  ])
})
