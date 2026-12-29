import { collection, command, contract, dialog, each, either, flag, json, key, list, maybe, named, number, one, operation, orNull, shape, text, view, way, whole, writes } from "../kernel/index.ts"
import type { Key, Language, Of, Rec, Type } from "../kernel/index.ts"
import { detailModule } from "./detail.ts"
import { clipboard } from "./services.ts"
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

export const densities = { comfortable: { zh: "宽松", en: "Comfortable" }, compact: { zh: "紧凑", en: "Compact" } } as const satisfies Record<string, Name>
export const checkboxChoices = { none: { zh: "不显示", en: "None" }, marked: { zh: "带人、日期或优先级的", en: "Those with a name, a day or a priority" }, all: { zh: "全部", en: "All" } } as const satisfies Record<string, Name>
export const viewFields = ["layout", "search", "filters", "group", "swimlane", "order", "fields", "levels", "done", "showCanceled", "showArchived", "checkboxes", "density"] as const
export type ViewField = (typeof viewFields)[number]

export type HiddenState = "done" | "canceled" | "archived"

export interface Field<T> {
  read(item: T): Value | readonly Value[] | undefined
  /** What it is sorted by, where that is finer than what is read, such as the moment of a day. */
  order?(item: T): Value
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
  readonly values: Readonly<Record<string, readonly { readonly value: Value; readonly label: string; readonly count: number }[]>>
}

const plain = either(text(300), number(-1e9, 1e9), flag(), orNull(text(0)))
const choice = either(plain, shape({ ref: one(["me", "my-agents", "note", "today"]) }))
const edge = either(text(40), number(-1e9, 1e9))
const amount = whole(1, 1_000)
export const boardLimits = { views: 500, filters: 40, order: 3, columns: 30, page: 500 } as const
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
const layoutType = text(40, { zh: "布局：今天、列表、表格、分列或图谱", en: "The layout: today, list, table, columns or graph" })
const searchType = text(200, { zh: "标题、标签或项目里的文字", en: "Words in title, tags or project" })
const filtersType = named(filter, boardLimits.filters, field, { zh: "每个字段要满足什么；同一字段的值满足一个即可", en: "What each field has to be; one of its values is enough" })
const groupType = orNull(field, { zh: "按哪个字段分组；分列时就是列", en: "The field of the groups; with columns, of the columns" })
const swimlaneType = orNull(field, { zh: "分列时横向再按哪个字段分", en: "With columns, the field of the bands across them" })
const orderType = list(shape({ field, direction: maybe(one(["asc", "desc"])) }), boardLimits.order, { zh: "排序；rank 是手动顺序", en: "The order; rank is the order by hand" })
const fieldsType = list(field, boardLimits.columns, { zh: "显示哪些字段，按这个顺序", en: "Which fields are shown, in this order" })
const levelsType = flag({ zh: "子任务缩进在父任务下", en: "Subtasks stand below their parent" })
const doneType = either(one(["all"]), whole(0, 100_000))
const showCanceledType = flag({ zh: "显示已取消的", en: "Show canceled ones" })
const showArchivedType = flag({ zh: "显示已归档的", en: "Show archived ones" })
const checkboxesType = one(checkboxChoices, { zh: "是否列出笔记里的复选框", en: "Whether checkboxes of notes are listed" })
const densityType = one(densities)

const parts = {
  layout: maybe(layoutType),
  search: maybe(searchType),
  filters: maybe(filtersType),
  group: maybe(groupType),
  swimlane: maybe(swimlaneType),
  order: maybe(orderType),
  fields: maybe(fieldsType),
  levels: maybe(levelsType),
  done: maybe(doneType, { zh: "显示多少已完成的，最近完成的在先", en: "How many finished ones are shown, the latest first" }),
  showCanceled: maybe(showCanceledType),
  showArchived: maybe(showArchivedType),
  checkboxes: maybe(checkboxesType),
  density: maybe(densityType),
}
export const boardView = shape(parts)
export type BoardView = Of<typeof boardView>
export const boardViewPatch = shape({
  layout: maybe(orNull(layoutType)),
  search: maybe(orNull(searchType)),
  filters: maybe(orNull(named(orNull(filter), boardLimits.filters, field))),
  group: maybe(groupType),
  swimlane: maybe(swimlaneType),
  order: maybe(orNull(orderType)),
  fields: maybe(orNull(fieldsType)),
  levels: maybe(orNull(levelsType)),
  done: maybe(orNull(doneType)),
  showCanceled: maybe(orNull(showCanceledType)),
  showArchived: maybe(orNull(showArchivedType)),
  checkboxes: maybe(orNull(checkboxesType)),
  density: maybe(orNull(densityType)),
})
export type BoardViewPatch = Of<typeof boardViewPatch>

export const todayParts = {
  "for-me": { zh: "等我处理", en: "Waiting for you" }, overdue: { zh: "逾期", en: "Overdue" }, going: { zh: "接着做", en: "Go on with" }, ready: { zh: "可开始", en: "Ready" },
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
  /** In pixels at a text of 16, for every layout; at most so wide until a person sets it. */
  readonly width?: number
  readonly rare?: true
}
export interface Chip { readonly name: Name; readonly filters: Filters; readonly tone?: "crit" | "warn" | "ai"; readonly for?: "team" }
const said = (zh: string, en: string): Name => ({ zh, en })
export const taskKind = {
  of: "task",
  name: said("任务", "Tasks"),
  fields: {
    title: { name: said("标题", "Title"), can: ["order", "filter"] },
    status: { name: said("状态", "Status"), none: said("状态无法读取", "State can't be read"), can: ["column", "group", "order", "filter"], width: 150 },
    due: { name: said("截止日期", "Due date"), none: said("没有日期", "No date"), can: ["column", "order", "filter"], width: 124 },
    assignees: { name: said("负责人", "Assignee"), alone: said("Agent", "Agent"), none: said("还没有人", "Nobody yet"), noneAlone: said("没有交给 Agent", "With no agent"), can: ["column", "group", "order", "filter"], width: 132 },
    project: { name: said("项目", "Project"), none: said("没有项目", "No project"), can: ["column", "group", "order", "filter"], width: 152 },
    priority: { name: said("优先级", "Priority"), none: priorities.none, can: ["column", "group", "order", "filter"], width: 84 },
    waits: { name: said("在等什么", "Waits for"), can: ["column", "order", "filter"], width: 230 },
    files: { name: said("笔记", "Notes"), none: said("没有笔记", "No note"), can: ["column", "group", "order", "filter"], width: 176 },
    tags: { name: said("标签", "Tags"), none: said("没有标签", "No tag"), can: ["column", "group", "order", "filter"], width: 140 },
    subtasks: { name: said("子任务", "Subtasks"), can: ["column", "order"], width: 84 },
    acceptor: { name: said("验收人", "Acceptor"), for: "team", none: said("没有验收人", "No acceptor"), can: ["column", "group", "order", "filter"], width: 124 },
    parents: { name: said("父任务", "Parent task"), none: said("没有父任务", "No parent task"), can: ["column", "group", "order", "filter"], width: 180 },
    start: { name: said("开始日期", "Start date"), none: said("没有日期", "No date"), can: ["column", "order", "filter"], width: 124, rare: true },
    estimate: { name: said("预计用时", "Estimate"), none: said("没有预计", "No estimate"), can: ["column", "order", "filter"], width: 88, rare: true },
    askedBy: { name: said("提出人", "Asked by"), for: "team", none: said("不详", "Unknown"), can: ["column", "group", "order", "filter"], width: 124, rare: true },
    created: { name: said("新建时间", "Created"), can: ["column", "order", "filter"], width: 124, rare: true },
    changed: { name: said("修改时间", "Changed"), can: ["column", "order", "filter"], width: 124, rare: true },
    finished: { name: said("完成时间", "Finished"), can: ["column", "order", "filter"], width: 124, rare: true },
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

export type ViewKey = Key<"view">
const viewRecordFields = {
  name: text(100, { zh: "视图的名称", en: "The name of the view" }),
  of: text(40, { zh: "显示哪一类", en: "What it shows: task, decision or review" }),
  layout: parts.layout,
  search: parts.search,
  filters: named(filter, boardLimits.filters, field),
  group: parts.group,
  swimlane: parts.swimlane,
  order: parts.order,
  fields: each(field, boardLimits.columns),
  levels: parts.levels,
  done: parts.done,
  showCanceled: parts.showCanceled,
  showArchived: parts.showArchived,
  checkboxes: parts.checkboxes,
  density: parts.density,
}
export const views = collection({
  id: "board.views", feature: "board.shared-views", name: { zh: "视图", en: "Views" },
  key: { view: key("view") }, shownAs: "name",
  fields: {
    ...viewRecordFields,
    shared: flag({ zh: "团队都能看到；否则只在自己的列表里", en: "Everybody sees it; otherwise it stands only in the list of whoever made it" }),
    first: flag({ zh: "还没有选过的人先看到它", en: "Whoever hasn't chosen yet begins with it" }),
  },
})
export const ownViews = collection({
  id: "board.own-views", feature: "board.shared-views", name: { zh: "个人视图", en: "Personal views" }, place: "device", most: 500,
  key: { view: key("view") }, shownAs: "name",
  fields: {
    ...viewRecordFields,
    owner: text(80, { zh: "谁的视图", en: "Whose view" }),
  },
})
export type SavedView = Rec<typeof views>
export type OwnSavedView = Rec<typeof ownViews>

export const viewRights = { create: ["member"], share: ["member"], update: ["made", "maintains"], first: ["maintains"], delete: ["made", "maintains"] } as const

const written = shape({ view: key("view") })
const called = text(100, { zh: "视图的名称", en: "The name of the view" })
const whichView = key("view", { zh: "哪个视图", en: "Which view" })
const share = maybe(flag({ zh: "让团队都看到", en: "Show it to everybody in the team" }))
const toEverybody = { yes: { zh: "团队都能看到", en: "for everybody in the team" }, no: { zh: "只在自己的列表里", en: "only in one's own list" } } as const
const firstForAll = { zh: "还没有选过的人先看到它", en: "whoever hasn't chosen yet begins with it" } as const
const saysView = (verb: Name) => <I extends { readonly view: string; readonly name?: string | undefined; readonly shared?: boolean | undefined; readonly first?: boolean | undefined }>({ view, name, shared, first }: I, language: Language, nameOf: (key: string) => string): string => {
  const more = [...name ? [name] : [], ...shared === undefined ? [] : [toEverybody[shared ? "yes" : "no"][language]], ...first ? [firstForAll[language]] : []].join(language === "zh" ? "，" : ", ")
  return language === "zh" ? `${verb.zh}“${nameOf(view)}”${more && `：${more}`}` : `${verb.en} ${nameOf(view)}${more && `: ${more}`}`
}
const updatedViewFields = ["name", "layout", "search", "filters", "group", "swimlane", "order", "fields", "levels", "done", "showCanceled", "showArchived", "checkboxes", "density"] as const

export const createView = operation({
  id: "board.create-view", feature: "board.shared-views", does: "write", agent: "may",
  name: { zh: "保存视图", en: "Save a view" }, what: { zh: "把现在的布局、筛选、分组和排序存成一个有名称的视图。", en: "Keeps layout, filters, groups and order under a name." },
  input: shape({ name: called, of: maybe(text(40)), view: boardView, shared: share }), output: written,
  writes: [writes(views, { create: true }), writes(ownViews, { create: true })],
  says: ({ name, shared }, language) => `${language === "zh" ? `保存视图“${name}”` : `Save the view ${name}`}${shared ? `${language === "zh" ? "，" : ", "}${toEverybody.yes[language]}` : ""}`,
  refuses: { taken: { zh: "已有这个名称的视图", en: "A view has this name already" }, unnamed: { zh: "请写名称", en: "It needs a name" } },
  example: { input: { name: "To the printer", view: { layout: "list", filters: { project: ["project:guide"], status: ["todo", "in-progress"] }, group: "assignees" } } },
})
export const updateView = operation({
  id: "board.update-view", feature: "board.shared-views", does: "write", agent: "asks",
  name: { zh: "修改视图", en: "Change a view" }, what: { zh: "改名、设为最先显示，或存入现在的样子；只写要改的，写空或用 clear 就去掉。", en: "Renames it, puts it first, or keeps how it looks now. Only what changes; null or clear takes it out." },
  input: shape({
    view: whichView, name: maybe(called), set: maybe(boardViewPatch),
    clear: maybe(list(one(viewFields), 20, { zh: "清空这些视图项，恢复默认", en: "Fields to clear back to unset" })),
    drop: maybe(list(field, boardLimits.filters, { zh: "去掉这些字段的筛选", en: "Filters that are taken out" })),
    shared: share, first: maybe(flag({ zh: "还没有选过的人先看到它", en: "Whoever hasn't chosen yet begins with it" })),
  }), output: written,
  writes: [writes(views, { fields: [...updatedViewFields, "shared", "first"] }), writes(ownViews, { fields: [...updatedViewFields] })],
  says: saysView({ zh: "修改视图", en: "Change the view" }),
  refuses: {
    taken: { zh: "已有这个名称的视图", en: "A view has this name already" },
    unnamed: { zh: "请写名称", en: "It needs a name" },
    "scope-fixed": { zh: "仅自己可见的视图和团队共享视图分开存放，不能直接互换，请另存为新视图", en: "Private and shared views are kept apart and cannot be switched in place; save a copy instead" },
    "not-shared": { zh: "只有团队共享视图可以设为团队首选", en: "Only a shared view can be the team's first view" },
  },
})
const deleteSpaceView = operation({
  id: "board.delete-shared-view", feature: "board.shared-views", does: "write", agent: "asks",
  name: { zh: "删除空间视图", en: "Delete a space view" }, what: { zh: "删除保存在空间里的视图。", en: "Deletes a view stored in the space." },
  input: shape({ view: whichView }), output: written,
  writes: [writes(views, { delete: true })],
  says: saysView({ zh: "删除视图", en: "Delete the view" }),
})
const deleteOwnView = operation({
  id: "board.delete-own-view", feature: "board.shared-views", does: "write", agent: "asks",
  name: { zh: "删除个人视图", en: "Delete a personal view" }, what: { zh: "删除仅保存在这台设备上的个人视图。", en: "Deletes a personal view stored on this device." },
  input: shape({ view: whichView }), output: written,
  writes: [writes(ownViews, { delete: true })],
  says: saysView({ zh: "删除视图", en: "Delete the view" }),
})
export const deleteView = operation({
  id: "board.delete-view", feature: "board.shared-views", does: "write", agent: "asks",
  with: [deleteOwnView, deleteSpaceView],
  name: { zh: "删除视图", en: "Delete a view" }, what: { zh: "只删除这种看法，里面的任务不变。", en: "Deletes this way of looking; the tasks in it stay." },
  input: shape({ view: whichView }), output: written,
  writes: [],
  says: saysView({ zh: "删除视图", en: "Delete the view" }),
})
export { deleteOwnView, deleteSpaceView }

export const looks = collection({
  id: "board.looks", feature: "board.device-view", name: { zh: "这台设备上的看板", en: "The board on this device" }, place: "device", most: 200,
  key: { place: text(300) },
  fields: {
    opened: maybe(text(200, { zh: "上次打开的视图", en: "The view that was open last" })),
    changed: maybe(json(20_000, { zh: "还没有保存的修改", en: "What was changed and not saved" })),
    at: maybe(text(400, { zh: "看到哪一行", en: "The row that was in sight" })),
  },
})
export const updateLook = operation({
  id: "board.update-look", feature: "board.device-view", does: "write", silent: true, agent: "may",
  name: { zh: "记住看板的样子", en: "Remember how the board looks" }, what: { zh: "在这台设备上记住上次的视图、看到哪里和还没保存的修改。", en: "Remembers on this device which view was open, how far one had read and what isn't saved yet." },
  input: shape({
    place: text(300, { zh: "谁的看板", en: "Whose board" }),
    opened: maybe(orNull(text(200))),
    changed: maybe(orNull(boardView, { zh: "现在的样子", en: "How it looks now" })),
    at: maybe(orNull(text(400))),
  }),
  writes: [writes(looks, { create: true, fields: ["opened", "changed", "at"] })],
})

const kindOf = maybe(text(40, { zh: "显示哪一类：task、decision 或 review；不写就是任务", en: "What is shown: task, decision or review; tasks without it" }))
const start = maybe(text(200, { zh: "已保存视图的编号，或自带视图的名称：today、all、mine、agents", en: "The key of a saved view, or one that is always there: today, all, mine, agents" }))

export const openBoard = operation({
  id: "board.open", feature: "board.open", does: "read", agent: "may",
  name: { zh: "打开看板", en: "Open the board" },
  what: { zh: "打开看板，可以指定视图或筛选；只影响这一次打开。", en: "Opens the board, with a view or filters if you like, for this visit only." },
  input: shape({
    of: kindOf, start, view: maybe(boardView, { zh: "这一次怎么显示", en: "How it looks this time" }),
    item: maybe(text<Key>(400, { zh: "停在哪一条", en: "The item that is in sight" })),
  }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { "no-view": { zh: "找不到这个视图", en: "This view can't be found" }, "no-kind": { zh: "没有启用能显示它的模块", en: "No module that shows it is on" } },
  example: { input: { view: { layout: "list", filters: { overdue: [true] } } }, output: { shown: "here" } },
})

const totals = { count: whole(0, 1e6), all: whole(0, 1e6), done: whole(0, 1e6), sums: named(number(-1e12, 1e12), boardLimits.columns) }
const row = either(
  shape({ kind: one(["group", "swimlane"]), key: text(1_000), field, value: plain, label: text(300), empty: flag(), collapsed: flag(), ...totals }),
  shape({
    kind: one(["item"]), key: text(1_000), id: text(400), group: plain, swimlane: plain, context: flag(), level: whole(0, 100), path: list(text(400), 100),
    item: json(8_000, { zh: "条目的字段：编号、标题、状态、版本，以及视图里的字段", en: "Its fields: key, title, state, revision, and those of the view" }),
  }),
)
export const listBoard = operation({
  id: "board.list", feature: "board.list", does: "read", agent: "may",
  name: { zh: "读取看板", en: "Read the board" },
  what: { zh: "给出一个视图里的分组、条目和数量，与屏幕上看到的一致。", en: "The groups, items and counts of a view, exactly as a person sees them." },
  input: shape({ of: kindOf, start, view: maybe(boardView), limit: maybe(whole(1, boardLimits.page, { zh: "最多几条；分组和数量总是完整的", en: "At most so many items; heads and counts are always whole" })), after: maybe(text(2_600)) }),
  output: shape({
    rows: list(row, 5_000), ...totals,
    hidden: shape({ done: whole(0, 1e6), canceled: whole(0, 1e6), archived: whole(0, 1e6), search: whole(0, 1e6), filters: named(whole(0, 1e6), boardLimits.filters) }),
    issues: list(shape({ kind: text(40), id: maybe(text(400)), parent: maybe(text(400)), field: maybe(text(60)), ref: maybe(text(40)) }), 100),
    more: orNull(text(2_600)),
  }),
  refuses: { "no-view": { zh: "找不到这个视图", en: "This view can't be found" }, "no-kind": { zh: "没有启用能显示它的模块", en: "No module that shows it is on" } },
  example: { input: { of: "task", view: { filters: { ready: [true] }, group: "project" }, limit: 20 } },
})
export type BoardAnswer = Of<typeof listBoard.output>
export type BoardIssue = BoardAnswer["issues"][number]

export const listViews = operation({
  id: "board.list-views", feature: "board.shared-views", does: "read", agent: "may",
  name: { zh: "列出视图", en: "List the views" }, what: { zh: "自带的、自己的和团队共享的视图。", en: "Those that are always there, one's own and those of the team." },
  input: shape({ of: kindOf }),
  output: shape({ views: list(shape({ start: text(200), name: text(100), of: text(40), shared: flag(), first: flag(), mine: flag(), view: boardView }), boardLimits.views) }),
  example: { input: {} },
})

export const countWaiting = operation({
  id: "board.count-waiting", feature: "board.waiting", does: "read", agent: "may",
  name: { zh: "统计等我处理的条目", en: "Count what waits for you" }, what: { zh: "等本人验收的任务数，不必打开看板。", en: "How many tasks wait for this person to accept, without opening the board." },
  input: shape({}), output: shape({ count: whole(0, 100_000) }), example: { input: {} },
})

export const copyViewLink = operation({
  id: "board.copy-link", feature: "board.visit-view", does: "reach", agent: "may", uses: [clipboard],
  name: { zh: "复制视图链接", en: "Copy a link to a view" }, what: { zh: "复制一个链接，点开后看到同样的筛选、分组和布局。", en: "Copies a link that opens the same filters, groups and layout." },
  input: shape({ of: kindOf, start, view: maybe(boardView) }), output: shape({ link: text(8_000) }),
  says: (_, language) => language === "zh" ? "复制这个视图的链接" : "Copy a link to this view", example: { input: { start: "mine" } },
})

export const boardMain = view({ id: "board.main", feature: "board.open", name: { zh: "看板", en: "Board" }, icon: "square-kanban", place: "main", input: openBoard.input, type: "orbit-board", replaces: ["personal/orbit-board/view/orbit-board", "team/orbit-board/view/orbit-board"] })
export const boardSaveView = dialog({ id: "board.save-view", feature: "board.shared-views", name: { zh: "保存视图", en: "Save the view" }, icon: "bookmark-plus", size: "small", input: createView.input, main: createView })

export const boardModule = contract({
  id: "board", name: { zh: "看板", en: "Board" }, what: { zh: "把任务显示为今天、列表、表格和分列。", en: "Tasks as Today, list, table and columns." },
  needs: [taskModule, detailModule], reads: [tasks, projects],
  collections: [looks, ownViews, views],
  operations: { copyViewLink, countWaiting, createView, deleteOwnView, deleteSpaceView, deleteView, listBoard, listViews, moveCard, openBoard, updateLook, updateView },
  gives: [
    way("link", openBoard, { id: "board.link", replaces: ["personal/orbit-board/link/obsidian://orbit-board", "team/orbit-board/link/obsidian://orbit-board"] }),
    boardMain,
    command(openBoard, { icon: "square-kanban", replaces: ["personal/orbit-board/command/open-board", "team/orbit-board/command/open-board"] }),
    way("ribbon", openBoard, { id: "board.ribbon", icon: "square-kanban" }),
    boardSaveView,
  ],
  labels: refusals,
  skill: {
    zh: "要知道一个人看到什么，用 board.list，数量和他屏幕上的一致；按条件查任务用 task.list。只有使用者想看时才用 board.open。改任务用 task 的操作，不要移动卡片。保存视图用 board.create-view，不要替团队设为共享。",
    en: "Use board.list for what a person sees; its counts are those on his screen. To find tasks by a condition use task.list. Use board.open only when the person wants to look. Change tasks with the operations of task, never by moving cards. Save a view with board.create-view, and share one with the team only when he says so.",
  },
})
