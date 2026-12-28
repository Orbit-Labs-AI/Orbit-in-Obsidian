import { collection, command, contract, either, flag, json, key, list, maybe, named, number, one, operation, orNull, shape, text, view, way, whole, writes } from "../kernel/index.ts"
import type { Of, Type } from "../kernel/index.ts"
import { detailModule } from "./detail.ts"
import { projects } from "./project.ts"
import { assignee, assignTask, limits as taskLimits, moveTask, priorities, reopenTask, statuses, submitTask, taskModule, tasks, updateTask } from "./task.ts"

export interface Name {
  readonly zh: string
  readonly en: string
}

export type Value = string | number | boolean | null
export type NamedValue = { readonly ref: "me" | "my-agents" | "note" | "today" }
export type DayFilter =
  | { readonly ref: "today" | "before-today" | "yesterday" | "tomorrow" | `${"this" | "last" | "next"}-${"week" | "month" | "year"}` }
  | { readonly ref: "last-days" | "next-days"; readonly days: number }
  | { readonly ref: "last-weeks" | "next-weeks"; readonly weeks: number }
  | { readonly ref: "last-months" | "next-months"; readonly months: number }

export type Filter =
  | readonly (Value | NamedValue)[]
  | { readonly not: readonly (Value | NamedValue)[] }
  | { readonly from: string | number; readonly to?: string | number }
  | { readonly from?: string | number; readonly to: string | number }
  | DayFilter

export type Filters = Readonly<Record<string, Filter>>

export interface FilterContext {
  readonly me?: string
  readonly myAgents?: readonly string[]
  readonly note?: string
  readonly today?: string
  readonly weekStartsOn?: 1 | 2 | 3 | 4 | 5 | 6 | 7
}

export interface Order {
  readonly field: string
  readonly direction?: "asc" | "desc"
}

export interface BoardView {
  readonly layout?: string
  readonly search?: string
  readonly filters?: Filters
  readonly group?: string | null
  readonly order?: readonly Order[]
  readonly fields?: readonly string[]
  readonly levels?: boolean
  readonly done?: "all" | number
  readonly showCanceled?: boolean
  readonly showArchived?: boolean
}

export type HiddenState = "done" | "canceled" | "archived"

export interface Field<T> {
  read(item: T): Value | readonly Value[] | undefined
  readonly values?: readonly { readonly value: Value; readonly label: string }[]
  readonly none?: string
  readonly sum?: boolean
  readonly writable?: boolean
  readonly multiple?: boolean
}

export interface RowSource<T> {
  id(item: T): string
  parent?(item: T): string | null | undefined
  readonly fields: Readonly<Record<string, Field<T>>>
  readonly context?: FilterContext
  match?(item: T, search: string): boolean
  readonly states?: Readonly<Partial<Record<HiddenState, Readonly<Record<string, readonly Value[]>>>>>
  readonly finished?: string
  readonly reparent?: boolean
  mayEdit?(item: T, field: string, value: Value): true | Name
}

export interface Place {
  readonly group: Value
  readonly swimlane: Value
}

export interface Totals {
  readonly count: number
  readonly all: number
  readonly done: number
  readonly sums: Readonly<Record<string, number>>
}

export interface Head extends Totals {
  readonly kind: "group" | "swimlane"
  readonly key: string
  readonly field: string
  readonly value: Value
  readonly label: string
  readonly empty: boolean
  readonly collapsed: boolean
}

export interface ItemRow<T> extends Place {
  readonly kind: "item"
  readonly key: string
  readonly id: string
  readonly item: T
  readonly context: boolean
  readonly home: Place | null
  readonly level: number
  readonly path: readonly string[]
  readonly children: readonly string[]
  readonly elsewhere: readonly (Place & { readonly id: string })[]
  readonly collapsed: boolean
}

export interface Tally {
  readonly chips: Readonly<Record<string, number>>
  readonly values: Readonly<Record<string, readonly { readonly value: Value; readonly label: string; readonly open: number; readonly overdue: number }[]>>
}

const plain = either(text(300), number(-1e9, 1e9), flag(), orNull(text(0)))
const choice = either(plain, shape({ ref: one(["me", "my-agents", "note", "today"]) }))
const edge = either(text(40), number(-1e9, 1e9))
const amount = whole(1, 1_000)
export const boardLimits = { filters: 40, order: 3, columns: 30 } as const
export const filter = either(
  list(choice, 200), shape({ not: list(choice, 200) }),
  shape({ from: edge, to: maybe(edge) }), shape({ from: maybe(edge), to: edge }),
  shape({ ref: one(["today", "before-today", "yesterday", "tomorrow", "this-week", "this-month", "this-year", "last-week", "last-month", "last-year", "next-week", "next-month", "next-year"]) }),
  shape({ ref: one(["last-days", "next-days"]), days: amount }), shape({ ref: one(["last-weeks", "next-weeks"]), weeks: amount }), shape({ ref: one(["last-months", "next-months"]), months: amount }),
) as Type<Filter>

export const layouts = {
  today: { zh: "今天", en: "Today" }, list: { zh: "列表", en: "List" }, table: { zh: "表格", en: "Table" }, columns: { zh: "分列", en: "Columns" },
} as const satisfies Record<string, Name>
export type Layout = keyof typeof layouts

const field = text(60)
export const boardView: Type<BoardView> = shape({
  layout: maybe(one(layouts, { zh: "布局：今天、列表、表格或分列", en: "The layout: today, list, table or columns" })),
  search: maybe(text(200, { zh: "标题、标签或项目里的文字", en: "Words in title, tags or project" })),
  filters: maybe(named(filter, boardLimits.filters, field, { zh: "每个字段要满足什么；同一字段的值满足一个即可", en: "What each field has to be; one of its values is enough" })),
  group: maybe(orNull(field, { zh: "按哪个字段分组；分列时就是列", en: "The field of the groups; with columns, of the columns" })),
  order: maybe(list(shape({ field, direction: maybe(one(["asc", "desc"])) }), boardLimits.order, { zh: "排序；rank 是手动顺序", en: "The order; rank is the order by hand" })),
  fields: maybe(list(field, boardLimits.columns, { zh: "显示哪些字段，按这个顺序", en: "Which fields are shown, in this order" })),
  levels: maybe(flag({ zh: "子任务缩进在父任务下", en: "Subtasks stand below their parent" })),
  done: maybe(either(one(["all"]), whole(0, 100_000)), { zh: "显示多少已完成的，最近完成的在先", en: "How many finished ones are shown, the latest first" }),
  showCanceled: maybe(flag({ zh: "显示已取消的", en: "Show canceled ones" })),
  showArchived: maybe(flag({ zh: "显示已归档的", en: "Show archived ones" })),
})

export const todayParts = {
  "for-me": { zh: "等我处理", en: "Waiting for you" }, overdue: { zh: "逾期", en: "Overdue" }, going: { zh: "接着做", en: "Go on with" }, ready: { zh: "可以开始", en: "Ready to begin" },
  waiting: { zh: "在等待", en: "Waiting" }, later: { zh: "待规划", en: "Backlog" },
} as const satisfies Record<string, Name>
export type TodayPart = keyof typeof todayParts

export interface ShownField {
  readonly name: Name
  readonly alone?: Name
  readonly for?: "team"
  readonly none?: Name
  readonly noneAlone?: Name
  readonly can?: readonly ("column" | "group" | "order" | "filter")[]
  readonly width?: number
  readonly least?: number
  readonly rare?: true
}
export interface Chip { readonly name: Name; readonly filters: Filters; readonly tone?: "crit" | "warn" | "ai"; readonly for?: "team" }
const said = (zh: string, en: string): Name => ({ zh, en })
export const taskKind = {
  of: "task",
  name: said("任务", "Tasks"),
  fields: {
    title: { name: said("标题", "Title"), can: ["order", "filter"], width: 34, least: 26 },
    status: { name: said("状态", "Status"), none: said("状态无法读取", "State can't be read"), can: ["column", "group", "order", "filter"], width: 9 },
    due: { name: said("截止日期", "Due date"), none: said("没有日期", "No date"), can: ["column", "order", "filter"], width: 10 },
    assignees: { name: said("负责人", "Assignee"), alone: said("Agent", "Agent"), none: said("还没有人", "Nobody yet"), noneAlone: said("没有交给 Agent", "With no agent"), can: ["column", "group", "order", "filter"], width: 11 },
    project: { name: said("项目", "Project"), none: said("没有项目", "No project"), can: ["column", "group", "order", "filter"], width: 14 },
    priority: { name: said("优先级", "Priority"), can: ["column", "group", "order", "filter"], width: 7 },
    waits: { name: said("在等什么", "Waits for"), can: ["column", "filter"], width: 20 },
    files: { name: said("笔记", "Notes"), none: said("没有笔记", "No note"), can: ["column", "group", "filter"], width: 16 },
    tags: { name: said("标签", "Tags"), none: said("没有标签", "No tag"), can: ["column", "group", "filter"], width: 12 },
    subtasks: { name: said("子任务", "Subtasks"), can: ["column", "order"], width: 7 },
    acceptor: { name: said("验收人", "Acceptor"), for: "team", none: said("没有验收人", "No acceptor"), can: ["column", "group", "filter"], width: 10 },
    parents: { name: said("父任务", "Parent task"), none: said("没有父任务", "No parent task"), can: ["column", "group", "filter"], width: 18 },
    start: { name: said("开始日期", "Start date"), none: said("没有日期", "No date"), can: ["column", "order", "filter"], width: 10, rare: true },
    estimate: { name: said("预计用时", "Estimate"), can: ["column", "order", "filter"], width: 7, rare: true },
    askedBy: { name: said("提出人", "Asked by"), for: "team", none: said("不详", "Unknown"), can: ["column", "group", "filter"], width: 10, rare: true },
    created: { name: said("新建时间", "Created"), can: ["column", "order", "filter"], width: 10, rare: true },
    changed: { name: said("修改时间", "Changed"), can: ["column", "order", "filter"], width: 10, rare: true },
    finished: { name: said("完成时间", "Finished"), can: ["column", "order", "filter"], width: 10, rare: true },
    rank: { name: said("手动排序", "Manual order"), can: ["order"] },
    ready: { name: said("可开始", "Ready"), can: ["filter"] },
    overdue: { name: said("逾期", "Overdue"), can: ["filter"] },
    concerns: { name: said("与谁有关", "Concerns"), for: "team", can: ["filter"] },
    today: { name: said("今天的位置", "Place on Today"), can: ["filter"] },
  },
  chips: {
    overdue: { name: said("逾期", "Overdue"), tone: "crit", filters: { overdue: [true] } },
    accept: { name: said("待我验收", "Mine to accept"), filters: { status: ["in-review"], acceptor: [{ ref: "me" }] }, for: "team" },
    waiting: { name: said("在等待", "Waiting"), tone: "warn", filters: { waits: [true] } },
    ready: { name: said("可开始", "Ready"), filters: { ready: [true] } },
    agents: { name: said("交给了 Agent", "With my agents"), tone: "ai", filters: { assignees: [{ ref: "my-agents" }] } },
    loose: { name: said("没有项目", "No project"), filters: { project: [null] } },
  },
  views: {
    today: { layout: "today" },
    list: { layout: "list", group: "project", order: [{ field: "due" }, { field: "rank" }], fields: ["priority", "assignees", "status", "due"], levels: true, done: 0 },
    table: { layout: "table", group: "project", order: [{ field: "due" }, { field: "rank" }], fields: ["status", "assignees", "due", "priority", "project", "waits"], levels: true, done: 0 },
    columns: { layout: "columns", group: "status", order: [{ field: "due" }, { field: "rank" }], fields: ["waits", "assignees", "priority", "due"], levels: true, done: "all", showCanceled: true },
  },
} as const satisfies { readonly of: string; readonly name: Name; readonly fields: Readonly<Record<string, ShownField>>; readonly chips: Readonly<Record<string, Chip>>; readonly views: Readonly<Record<Layout, BoardView>> }
export type BoardField = keyof typeof taskKind.fields

const openStatuses = { backlog: statuses.backlog, todo: statuses.todo, "in-progress": statuses["in-progress"], "in-review": statuses["in-review"] } as const
const to = shape({
  status: maybe(one(openStatuses)), priority: maybe(one(priorities)),
  project: maybe(orNull(key("project"))), parent: maybe(orNull(key("task", { zh: "放到哪项任务下面；写空就移到最上层", en: "Below which task; null makes it a top task" }))),
  rank: maybe(tasks.fields.rank),
  assignees: maybe(shape({ add: maybe(list(assignee, taskLimits.members)), remove: maybe(list(assignee, taskLimits.members)) })),
})
export type Put = Of<typeof to>
export const moveCard = operation({
  id: "board.move-card", feature: "board.drag-groups", does: "write", agent: "never", with: [assignTask, moveTask, reopenTask, submitTask, updateTask],
  name: { zh: "移动卡片", en: "Move a card" },
  what: { zh: "把任务放到另一列、另一行或另一项任务下，一次改完，一次撤销。", en: "Puts a task into another column or place, or below another task: one act, one step to undo." },
  input: shape({ task: key("task", { zh: "哪一项", en: "Which task" }), to }),
  output: shape({ task: key("task") }),
  writes: [],
  says: ({ task, to }, language, nameOf) => {
    const parts = [
      to.status && statuses[to.status][language], to.priority && priorities[to.priority][language],
      to.project !== undefined && (to.project === null ? taskKind.fields.project.none[language] : nameOf(to.project)),
      to.parent !== undefined && (to.parent === null ? noParent[language] : nameOf(to.parent)),
      ...(to.assignees?.add ?? []).map(one => `+ ${nameOf(one.to === "agent" ? one.agent : one.person)}`), ...(to.assignees?.remove ?? []).map(one => `− ${nameOf(one.to === "agent" ? one.agent : one.person)}`),
      to.rank !== undefined && taskKind.fields.rank.name[language],
    ].filter(Boolean)
    return language === "zh" ? `移动“${nameOf(task)}”：${parts.join("，")}` : `Move ${nameOf(task)}: ${parts.join(", ")}`
  },
  refuses: { "no-change": { zh: "它已经在这里了", en: "It is here already" }, archived: { zh: "它已归档，请先取回", en: "It is archived; take it out of the archive first" } },
})
const noParent = said("没有父任务", "No parent task")
export type MoveInput = Of<typeof moveCard.input>

export const refusals = {
  ...moveCard.refuses, "to-archive": { zh: "归档请用任务的“更多”", en: "Archive it under More of the task" },
  sorted: { zh: "按手动排序时才能调整先后", en: "The order can be changed only in manual order" },
  "different-parents": { zh: "这两行属于不同的父任务", en: "These two rows have different parents" }, "different-cells": { zh: "这两行在不同的分组里", en: "These two rows stand in different groups" },
  "no-group": { zh: "这里没有分组", en: "There are no groups here" }, "would-clear-others": { zh: "它在这个字段里有几个值，请在任务里修改", en: "It has several values here; change them in the task" },
  closed: { zh: "它已经结束，请先重新打开", en: "It is closed; reopen it first" }, "only-done": { zh: "放到这里只会改状态，其他请另外修改", en: "Here only the state changes; change the rest by itself" },
  cycle: { zh: "不能放到它自己的子任务下面", en: "It can't go below its own subtask" }, "read-only": { zh: "这里不能修改", en: "This can't be changed here" },
  "missing-id": { zh: "它已不在这里", en: "It is no longer here" }, "ambiguous-id": { zh: "有两项用了同一个编号，请先处理", en: "Two items have the same ID; settle that first" },
  "no-gap": { zh: "两项的顺序相同，请先移动其中一项", en: "The two have the same place; move one of them first" },
} as const satisfies Record<string, Name>

export const looks = collection({
  id: "board.looks", feature: "board.device-view", name: { zh: "这台设备上的看板", en: "The board on this device" }, place: "device", most: 200,
  key: { place: text(300) },
  fields: {
    changed: maybe(json(20_000, { zh: "上次的布局、搜索和筛选", en: "Layout, search and filters as they were last" })),
  },
})
export const updateLook = operation({
  id: "board.update-look", feature: "board.device-view", does: "write", silent: true, agent: "may",
  name: { zh: "记住看板的样子", en: "Remember how the board looks" }, what: { zh: "在这台设备上记住上次的布局、搜索和筛选。", en: "Remembers on this device the last layout, search and filters." },
  input: shape({
    place: text(300, { zh: "谁的看板", en: "Whose board" }), changed: maybe(orNull(boardView, { zh: "现在的样子", en: "How it looks now" })),
  }),
  writes: [writes(looks, { create: true, fields: ["changed"] })],
})

export const openBoard = operation({
  id: "board.open", feature: "board.open", does: "read", agent: "may",
  name: { zh: "打开看板", en: "Open the board" },
  what: { zh: "打开看板，可以指定布局和筛选；只影响这一次打开。", en: "Opens the board, with a layout and filters if you like, for this visit only." },
  input: shape({ view: maybe(boardView, { zh: "这一次怎么显示", en: "How it looks this time" }) }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  example: { input: { view: { layout: "list", filters: { overdue: [true] } } }, output: { shown: "here" } },
})
export const countWaiting = operation({
  id: "board.count-waiting", feature: "board.waiting", does: "read", agent: "may",
  name: { zh: "统计等我处理的条目", en: "Count what waits for you" }, what: { zh: "等本人验收的任务数，不必打开看板。", en: "How many tasks wait for this person to accept, without opening the board." },
  input: shape({}), output: shape({ count: whole(0, 100_000) }), example: { input: {} },
})

export const boardMain = view({ id: "board.main", feature: "board.open", name: { zh: "看板", en: "Board" }, icon: "square-kanban", place: "main", input: openBoard.input, type: "orbit-board", replaces: ["personal/orbit-board/view/orbit-board", "team/orbit-board/view/orbit-board"] })

export const boardModule = contract({
  id: "board", name: { zh: "看板", en: "Board" }, what: { zh: "把任务显示为今天、列表、表格和分列。", en: "Tasks as Today, list, table and columns." },
  needs: [taskModule, detailModule], reads: [tasks, projects],
  collections: [looks],
  operations: { countWaiting, moveCard, openBoard, updateLook },
  gives: [
    way("link", openBoard, { id: "board.link", replaces: ["personal/orbit-board/link/obsidian://orbit-board", "team/orbit-board/link/obsidian://orbit-board"] }),
    boardMain,
    command(openBoard, { icon: "square-kanban", replaces: ["personal/orbit-board/command/open-board", "team/orbit-board/command/open-board"] }),
    way("ribbon", openBoard, { id: "board.ribbon", icon: "square-kanban" }),
  ],
  labels: refusals,
  skill: {
    zh: "只有使用者想看时才用 board.open。按条件查任务用 task.list。改任务用 task 的操作，不要移动卡片。",
    en: "Use board.open only when the person wants to look. To find tasks by a condition use task.list. Change tasks with the operations of task, never by moving cards.",
  },
})
