import { collection, command, contract, either, files, flag, give, json, key, list, maybe, named, number, one, operation, orNull, point, shape, text, view, way, whole, writes } from "../kernel/index.ts"
import type { Draw, Key, Language, Look, Of, Rec, Revision, Stay, Stop, Type } from "../kernel/index.ts"
import { kinds as componentKinds } from "./component.ts"
import { detailModule, noRoom, type Act, type Line, type Mark } from "./detail.ts"
import { oldKinds, oldWriter } from "./old-records.ts"
import { touching, type CreationNames } from "./access-touches.ts"
import { noteName } from "./document.ts"
import { cardLines, GITHUB_LOGIN, personOfLogin } from "./identity.ts"
import { projects } from "./project.ts"
import { clipboard } from "./services.ts"
import { assignee, assignTask, limits as taskLimits, moveTask, priorities, reopenTask, statuses, submitTask, taskFields, taskModule, tasks, updateTask } from "./task.ts"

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
const parts = {
  layout: maybe(text(40, { zh: "布局：今天、列表、表格、分列或图谱", en: "The layout: today, list, table, columns or graph" })),
  search: maybe(text(200, { zh: "标题、标签或项目里的文字", en: "Words in title, tags or project" })),
  filters: maybe(named(filter, boardLimits.filters, field, { zh: "每个字段要满足什么；同一字段的值满足一个即可", en: "What each field has to be; one of its values is enough" })),
  group: maybe(orNull(field, { zh: "按哪个字段分组；分列时就是列", en: "The field of the groups; with columns, of the columns" })),
  swimlane: maybe(orNull(field, { zh: "分列时横向再按哪个字段分", en: "With columns, the field of the bands across them" })),
  order: maybe(list(shape({ field, direction: maybe(one(["asc", "desc"])) }), boardLimits.order, { zh: "排序；rank 是手动顺序", en: "The order; rank is the order by hand" })),
  fields: maybe(list(field, boardLimits.columns, { zh: "显示哪些字段，按这个顺序；空的就只显示标题", en: "Which fields are shown, in this order; with none, only the title" })),
  levels: maybe(flag({ zh: "子任务缩进在父任务下", en: "Subtasks stand below their parent" })),
  done: maybe(either(one(["all"]), whole(0, 100_000)), { zh: "显示多少已完成的，最近完成的在先", en: "How many finished ones are shown, the latest first" }),
  showCanceled: maybe(flag({ zh: "显示已取消的", en: "Show canceled ones" })),
  showArchived: maybe(flag({ zh: "显示已归档的", en: "Show archived ones" })),
  checkboxes: maybe(one(checkboxChoices, { zh: "是否列出笔记里的复选框", en: "Whether checkboxes of notes are listed" })),
  density: maybe(one(densities)),
}
export type ViewField = keyof typeof parts
export const viewFields = Object.keys(parts) as [ViewField, ...ViewField[]]
export const boardView = shape(parts)
export type BoardView = Of<typeof boardView>

/** A layout that another module draws. A view names it in `layout`, beside the board's own: today, list, table and columns. */
export interface LayoutData {
  readonly layout: string
  readonly name: Name
  readonly of: readonly string[]
  /** How it looks until somebody chooses otherwise. */
  readonly begins: BoardView
  /** What of a view has an effect in it; Display doesn't offer the rest. */
  readonly takes: readonly ("group" | "order" | "levels" | "closed" | "fields")[]
  /** Chosen under Advanced in Display instead of beside the others. */
  readonly level?: "advanced"
}
/**
 * What the board hands to such a layout as the `input` of its screen. A contract can't name the types of src/ui and src/shared,
 * so both sides name them: `Rows` is `Live<Entries<…>>`, `Read` is `Live<TaskIndex<Task, DeletedPlace>>`.
 */
export interface LayoutSeat<Rows, Read> {
  /** What the view shows, as List, Table and Columns get it. The `id` of a row is the key of its record, as in `read`. */
  readonly rows: Rows
  /** The one reading of all tasks, also of those that the view leaves out. */
  readonly read: Read
  /** Makes a change as the board does: a refusal is said in words, and what was done has Undo, also by Mod+Z. False when nothing was written. */
  does(about: { readonly key: string; readonly title: string }, what: Act, says: Name, event: unknown): Promise<boolean>
}
export const boardLayouts = point<LayoutData, Draw>({ id: "board.layouts", feature: "board.layouts", name: { zh: "看板的其他布局", en: "Other layouts of the board" } })

export const todayParts = {
  overdue: { zh: "逾期", en: "Overdue" }, going: { zh: "接着做", en: "Go on with" }, ready: { zh: "可开始", en: "Ready" },
  waiting: { zh: "在等待", en: "Waiting" }, later: { zh: "待规划", en: "Backlog" },
} as const satisfies Record<string, Name>
export type TodayPart = keyof typeof todayParts

/** When an open task is due, in parts that don't overlap, so that several can be chosen. */
export const dueTimes = {
  overdue: { zh: "逾期", en: "Overdue" }, today: { zh: "今天", en: "Today" }, week: { zh: "7 天内", en: "Within 7 days" }, later: { zh: "以后", en: "Later" }, none: { zh: "没有日期", en: "No date" },
} as const satisfies Record<string, Name>
export type DueTime = keyof typeof dueTimes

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

/** One item of a kind as plain values. The board knows neither its record nor its rules: what can be changed, by whom and with which words comes from `detail.items`. */
export interface KindRow {
  readonly key: Key
  readonly title: string
  readonly revision: Revision
  readonly mark?: Mark
  readonly values: Readonly<Record<string, Value | readonly Value[]>>
  readonly parent?: Key | null
  /** The one line that matters below its title, such as whose turn it is. */
  readonly line?: Line
  /** What the search finds it by, besides its title. */
  readonly search?: string
}
export interface KindData {
  /** As in `detail.items`, such as "decision". */
  readonly of: string
  readonly name: Name
  readonly icon: string
  /** It has a page of its own among the places of Orbit, which leads to its board. */
  readonly page?: true
  readonly fields: Readonly<Record<string, ShownField>>
  readonly chips: Readonly<Record<string, Chip>>
  /** The layouts that make sense for it, each as it begins. */
  readonly views: Readonly<Partial<Record<Exclude<Layout, "today">, BoardView>>>
  readonly states?: RowSource<KindRow>["states"]
  readonly finished?: string
}
export interface KindCode {
  /** All that the caller may see, archived ones too; the same for the board, for `board.list` and for a block in a note. */
  rows(look: Look, today: string): readonly KindRow[]
  watch(stay: Stay, again: () => void): Stop
  /** The values of a field in their order, for headings and filters; without them those that occur. */
  values?(field: string, look: Look): readonly { readonly value: Value; readonly label: string }[]
}
export const kinds = point<KindData, KindCode>({ id: "board.kinds", feature: "board.kinds", name: { zh: "看板能显示的条目", en: "What the board can show" } })
/** The board of one kind, for the view of the module that owns it: the page Decisions is drawn with it and keeps its place, its command and its links. */
export const boardPage = point<Record<never, never>, (of: string) => Draw>({ id: "board.page", feature: "board.kinds", name: { zh: "只显示一类条目的看板", en: "The board of one kind" } })
const said = (zh: string, en: string): Name => ({ zh, en })
export const taskKind = {
  of: "task",
  name: said("任务", "Tasks"),
  fields: {
    title: { name: said("标题", "Title"), can: ["order", "filter"] },
    status: { name: said("状态", "Status"), none: said("状态无法读取", "State can't be read"), can: ["column", "group", "order", "filter"], width: 150 },
    due: { name: said("截止日期", "Due date"), none: said("没有日期", "No date"), can: ["column", "order", "filter"], width: 136 },
    assignees: { name: said("负责人", "Assignee"), alone: said("Agent", "Agent"), none: said("还没有人", "Nobody yet"), noneAlone: said("没有交给 Agent", "With no agent"), can: ["column", "group", "order", "filter"], width: 132 },
    project: { name: said("项目", "Project"), none: said("没有项目", "No project"), can: ["column", "group", "order", "filter"], width: 152 },
    priority: { name: said("优先级", "Priority"), none: priorities.none, can: ["column", "group", "order", "filter"], width: 84 },
    waits: { name: said("在等什么", "Waits for"), can: ["column", "order", "filter"], width: 230 },
    files: { name: said("笔记", "Notes"), none: said("没有笔记", "No note"), can: ["column", "group", "order", "filter"], width: 176 },
    folder: { name: said("笔记所在的文件夹", "Folder of its notes"), can: ["filter"] },
    tags: { name: said("标签", "Tags"), none: said("没有标签", "No tag"), can: ["column", "group", "order", "filter"], width: 140 },
    subtasks: { name: said("子任务", "Subtasks"), can: ["column", "order"], width: 84 },
    acceptor: { name: said("验收人", "Acceptor"), for: "team", none: said("没有验收人", "No acceptor"), can: ["column", "group", "order", "filter"], width: 124 },
    parents: { name: said("父任务", "Parent task"), none: said("没有父任务", "No parent task"), can: ["column", "group", "order", "filter"], width: 180 },
    start: { name: said("开始日期", "Start date"), none: said("没有日期", "No date"), can: ["column", "order", "filter"], width: 136, rare: true },
    estimate: { name: taskFields.estimate, none: said("没有预计", "No estimate"), can: ["column", "order", "filter"], width: 136, rare: true },
    askedBy: { name: said("提出人", "Asked by"), for: "team", none: said("不详", "Unknown"), can: ["column", "group", "order", "filter"], width: 124, rare: true },
    created: { name: said("新建时间", "Created"), can: ["column", "order", "filter"], width: 136, rare: true },
    changed: { name: said("修改时间", "Changed"), can: ["column", "order", "filter"], width: 136, rare: true },
    finished: { name: said("完成时间", "Finished"), can: ["column", "order", "filter"], width: 136, rare: true },
    rank: { name: said("手动排序", "Manual order"), can: ["order"] },
    ready: { name: said("可开始", "Ready"), can: ["filter"] },
    overdue: { name: said("逾期", "Overdue"), can: ["filter"] },
    when: { name: said("何时截止", "Due"), can: ["filter"] },
    repeat: { name: said("重复", "Repeats"), can: ["filter"] },
    concerns: { name: said("与谁有关", "Concerns"), for: "team", can: ["filter"] },
    today: { name: said("今天的位置", "Place on Today"), can: ["filter"] },
  },
  chips: {
    overdue: { name: said("逾期", "Overdue"), tone: "crit", filters: { overdue: [true] } },
    accept: { name: said("待我验收", "Mine to accept"), filters: { status: ["in-review"], acceptor: [{ ref: "me" }] }, for: "team" },
    waiting: { name: said("在等待", "Waiting"), tone: "warn", filters: { waits: [true] } },
    ready: { name: said("可开始", "Ready"), filters: { ready: [true] } },
    repeat: { name: said("重复", "Repeats"), filters: { repeat: [true] } },
    agents: { name: said("交给了我的 Agent", "With my agents"), tone: "ai", filters: { assignees: [{ ref: "my-agents" }] } },
    loose: { name: said("没有项目", "No project"), filters: { project: [null] } },
  },
  views: {
    today: { layout: "today" },
    list: { layout: "list", group: "project", order: [{ field: "due" }, { field: "rank" }], fields: ["status", "assignees", "due"], levels: true, done: 0 },
    table: { layout: "table", group: "project", order: [{ field: "due" }, { field: "rank" }], fields: ["status", "assignees", "due", "priority", "project", "waits"], levels: true, done: 0 },
    columns: { layout: "columns", group: "status", order: [{ field: "due" }, { field: "rank" }], fields: ["waits", "assignees", "priority", "due"], levels: true, done: "all", showCanceled: true },
  },
} as const satisfies { readonly of: string; readonly name: Name; readonly fields: Readonly<Record<string, ShownField>>; readonly chips: Readonly<Record<string, Chip>>; readonly views: Readonly<Record<Layout, BoardView>> }
export type BoardField = keyof typeof taskKind.fields

const cardStatuses = { backlog: statuses.backlog, todo: statuses.todo, "in-progress": statuses["in-progress"], "in-review": statuses["in-review"], done: statuses.done } as const
const to = shape({
  status: maybe(one(cardStatuses)), priority: maybe(one(priorities)),
  project: maybe(orNull(key("project"))), parent: maybe(orNull(key("task", { zh: "放到哪项任务下面；写空就移到最上层", en: "Below which task; null makes it a top task" }))),
  rank: maybe(tasks.fields.rank),
  assignees: maybe(shape({ add: maybe(list(assignee, taskLimits.members)), remove: maybe(list(assignee, taskLimits.members)) })),
})
export type Put = Of<typeof to>
export const moveCard = operation({
  id: "board.move-card", feature: "board.drag-groups", does: "write", agent: "may", with: [assignTask, moveTask, reopenTask, submitTask, updateTask],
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
      ...(to.assignees?.add ?? []).map(one => {
        if (one.to === "agent") return `+ ${one.agent.toLowerCase() === "alphaino" ? "AlphainO" : "Agent"}`
        const who = nameOf(one.person)
        return `+ ${who !== one.person ? who : (language === "zh" ? "一位成员" : "a person")}`
      }),
      ...(to.assignees?.remove ?? []).map(one => {
        if (one.to === "agent") return `− ${one.agent.toLowerCase() === "alphaino" ? "AlphainO" : "Agent"}`
        const who = nameOf(one.person)
        return `− ${who !== one.person ? who : (language === "zh" ? "一位成员" : "a person")}`
      }),
      to.rank !== undefined && taskKind.fields.rank.name[language],
    ].filter(Boolean)
    return language === "zh" ? `移动“${nameOf(task)}”：${parts.join("，")}` : `Move ${nameOf(task)}: ${parts.join(", ")}`
  },
  refuses: {
    "no-change": { zh: "它已经在这里了", en: "It is here already" },
    archived: { zh: "它已归档，请先取回", en: "It is archived; take it out of the archive first" },
    "person-only": { zh: "移到已完成列属于完成或验收，只能由本人操作。", en: "Moving a card to Done finishes or accepts the task and can only be done by a person." },
  },
})
const noParent = said("没有父任务", "No parent task")
export type MoveInput = Of<typeof moveCard.input>

export const refusals = {
  ...moveCard.refuses, "to-archive": { zh: "归档请用任务的“更多”", en: "Archive it under More of the task" },
  sorted: { zh: "按手动排序时才能调整先后", en: "The order can be changed only in manual order" },
  "different-parents": { zh: "这两行属于不同的父任务", en: "These two rows have different parents" }, "different-cells": { zh: "这两行在不同的分组里", en: "These two rows are in different groups" },
  "no-group": { zh: "这里没有分组", en: "There are no groups here" }, "would-clear-others": { zh: "它在这个字段里有几个值，请在任务里修改", en: "It has several values here; change them in the task" },
  closed: { zh: "它已经结束，请先重新打开", en: "It is closed; reopen it first" }, "only-done": { zh: "放到这里只会改状态，其他请另外修改", en: "Here only the state changes; change the rest by itself" },
  cycle: { zh: "不能放到它自己的子任务下面", en: "It can't go below its own subtask" }, "read-only": { zh: "这里不能修改", en: "This can't be changed here" },
  "missing-id": { zh: "它已不在这里", en: "It is no longer here" }, "ambiguous-id": { zh: "有两项用了同一个编号，请先处理", en: "Two items have the same ID; settle that first" },
  "no-gap": noRoom,
} as const satisfies Record<string, Name>

export type ViewKey = Key<"view">
const viewRecordFields = {
  name: text(100, { zh: "视图的名称", en: "The name of the view" }), of: text(40, { zh: "显示哪一类", en: "What it shows: task, decision or review" }),
  ...parts, filters: named(filter, boardLimits.filters, field),
}
export const views = collection({
  oldRights: {},
  id: "board.views", feature: "board.shared-views", name: { zh: "视图", en: "Views" },
  key: { view: key("view") }, shownAs: "name",
  fields: {
    ...viewRecordFields,
    shared: flag({ zh: "团队都能看到；否则只在自己的列表里", en: "Everybody sees it; otherwise it stands only in the list of whoever made it" }),
  },
})
export const oldViewWriter = oldWriter(views, "board.shared-views")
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

const written = shape({ view: key("view") })
const called = text(100, { zh: "视图的名称", en: "The name of the view" })
const whichView = key("view", { zh: "哪个视图", en: "Which view" })
const share = maybe(flag({ zh: "让团队都看到", en: "Show it to everybody in the team" }))
const toEverybody = { yes: { zh: "团队都能看到", en: "for everybody in the team" }, no: { zh: "只在自己的列表里", en: "only in one's own list" } } as const
const saysView = (verb: Name) => <I extends { readonly view: string; readonly name?: string | undefined }>({ view, name }: I, language: Language, nameOf: (key: string) => string): string =>
  language === "zh" ? `${verb.zh}“${nameOf(view)}”${name ? `：${name}` : ""}` : `${verb.en} ${nameOf(view)}${name ? `: ${name}` : ""}`
const taken = said("已有这个名称的视图", "A view has this name already"), unnamed = said("请写名称", "It needs a name"), noView = said("找不到这个视图", "This view can't be found"), noToday = said("“今天”是单独的一页，不能存成视图；请用列表、表格或分列", "Today is a page of its own and can't be saved as a view; use list, table or columns"), noKind = said("没有启用能显示它的模块", "No module that shows it is on")
const onlyMine = said("这个视图提到了只有你能看到的内容，所以不能共享；请去掉相关筛选，或只保存给自己", "This view names something that only you can see, so it can’t be shared; take out that filter, or keep the view for yourself")

export const createView = operation({
  id: "board.create-view", feature: "board.shared-views", does: "write", agent: "may",
  name: { zh: "保存视图", en: "Save a view" }, what: { zh: "把现在的布局、筛选、分组和排序存成一个有名称的视图。", en: "Keeps layout, filters, groups and order under a name." },
  input: shape({ name: called, of: maybe(text(40)), view: boardView, shared: share }), output: written,
  writes: [writes(views, { create: true }), writes(ownViews, { create: true })],
  says: ({ name, shared }, language) => `${language === "zh" ? `保存视图“${name}”` : `Save the view ${name}`}${shared ? `${language === "zh" ? "，" : ", "}${toEverybody.yes[language]}` : ""}`,
  saysField: "name",
  refuses: { taken, unnamed, today: noToday, "no-kind": noKind, "not-shared": { zh: "个人空间没有团队共享视图", en: "A personal workspace has no shared team views" }, private: onlyMine },
  example: { input: { name: "To the printer", view: { layout: "list", filters: { project: ["project:guide"], status: ["todo", "in-progress"] }, group: "assignees" } } },
})
export const updateView = operation({
  id: "board.update-view", feature: "board.shared-views", does: "write", agent: "may",
  name: { zh: "修改视图", en: "Change a view" }, what: { zh: "改名，或存入现在的样子；只写要改的，用 clear 或 drop 去掉。", en: "Renames it, or keeps how it looks now. Only what changes; clear and drop take things out." },
  input: shape({
    view: whichView, name: maybe(called), set: maybe(boardView),
    clear: maybe(list(one(viewFields), 20, { zh: "清空这些视图项，恢复默认", en: "Fields to clear back to unset" })),
    drop: maybe(list(field, boardLimits.filters, { zh: "去掉这些字段的筛选", en: "Filters that are taken out" })),
    first: maybe(flag({ zh: "还没有选过的人先看到它", en: "Whoever hasn't chosen yet begins with it" })),
  }), output: written,
  writes: [writes(views, { fields: ["name", ...viewFields] }), writes(ownViews, { fields: ["name", ...viewFields] })],
  says: saysView({ zh: "修改视图", en: "Change the view" }),
  saysField: "name",
  refuses: { taken, unnamed, today: noToday, missing: noView, "not-yours": { zh: "不能修改这个视图，请另存为自己的副本", en: "You cannot change this view; save a copy of your own instead" }, private: onlyMine, "maintainers-only": { zh: "团队先看到哪个视图由维护者决定，现在还没有维护者", en: "A maintainer decides which view the team sees first, and there is none yet" } },
})
const deletes = { feature: "board.shared-views", does: "write", agent: "may", input: shape({ view: whichView }), output: written, says: saysView({ zh: "删除视图", en: "Delete the view" }), refuses: { missing: noView, "not-yours": { zh: "不能删除这个视图", en: "You cannot delete this view" } } } as const
export const deleteView = operation({
  ...deletes, id: "board.delete-view", writes: [writes(views, { delete: true })],
  name: { zh: "删除视图", en: "Delete a view" }, what: { zh: "只删除这种看法，里面的任务不变。", en: "Deletes this way of looking; the tasks in it stay." },
})
export const deleteOwnView = operation({
  ...deletes, id: "board.delete-own-view", writes: [writes(ownViews, { delete: true })],
  name: { zh: "删除个人视图", en: "Delete a personal view" }, what: { zh: "在团队里，删除仅保存在这台设备上的个人视图。", en: "In a team, deletes a personal view that is kept on this device only." },
})

export const looks = collection({
  id: "board.looks", feature: "board.device-view", name: { zh: "这台设备上的看板", en: "The board on this device" }, place: "device", most: 200,
  key: { place: text(300) },
  fields: {
    opened: maybe(text(200, { zh: "上次打开的视图", en: "The view that was open last" })),
    changed: maybe(json(20_000, { zh: "现在的样子，含还没有保存的修改", en: "How it looks now, with what isn't saved yet" })),
    base: maybe(json(20_000, { zh: "修改从视图的哪个样子开始", en: "How the view looked when the changes began" })),
  },
})
export const updateLook = operation({
  id: "board.update-look", feature: "board.device-view", does: "write", silent: true, agent: "may",
  name: { zh: "记住看板的样子", en: "Remember how the board looks" }, what: { zh: "在这台设备上记住上次的视图和还没保存的修改。", en: "Remembers on this device which view was open and what isn't saved yet." },
  input: shape({
    start: maybe(text(200, { zh: "修改属于哪个视图；不写就是看板本身", en: "The view that the changes belong to; without one the board itself" })),
    opened: maybe(orNull(text(200))),
    changed: maybe(orNull(boardView, { zh: "现在的样子", en: "How it looks now" })),
    base: maybe(orNull(boardView)),
  }),
  writes: [writes(looks, { create: true, fields: ["opened", "changed", "base"] })],
})

const kindOf = maybe(text(40, { zh: "显示哪一类：task、decision 或 review；不写就是任务", en: "What is shown: task, decision or review; tasks without it" }))
const start = maybe(text(200, { zh: "已保存视图的编号，或自带视图的名称：today、all、mine、agents", en: "The key of a saved view, or one that is always there: today, all, mine, agents" }))
const person = maybe(text(80, { zh: "只看这个人的任务", en: "Only the tasks of this person" }))

export const openBoard = operation({
  id: "board.open", feature: "board.open", does: "read", agent: "may",
  name: { zh: "打开看板", en: "Open the board" },
  what: { zh: "打开看板，可以指定视图或筛选；只影响这一次打开。", en: "Opens the board, with a view or filters if you like, for this visit only." },
  input: shape({
    of: kindOf, start, view: maybe(boardView, { zh: "这一次怎么显示", en: "How it looks this time" }),
    person, path: maybe(text(1_100, { zh: "只看与这篇笔记或这个文件夹有关的任务，写它在仓库中的路径", en: "Only the tasks about this note, or about the notes of this folder, by its path in the vault" })),
  }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: { "no-view": noView, "no-kind": noKind, "no-note": said("这里没有这篇笔记或这个文件夹", "There is no such note or folder here") },
  example: { input: { view: { layout: "list", filters: { overdue: [true] } } }, output: { shown: "here" } },
})

const totals = { count: whole(0, 1e6), all: whole(0, 1e6), done: whole(0, 1e6), sums: named(number(-1e12, 1e12), boardLimits.columns) }
const row = either(
  shape({ kind: one(["group"]), key: text(1_000), field, value: plain, label: text(300), empty: flag(), collapsed: flag(), ...totals }),
  shape({
    kind: one(["item"]), key: text(1_000), id: text(400), group: plain, level: whole(0, 100), path: list(text(400), 100),
    item: json(8_000, { zh: "条目的字段：编号、标题、状态、版本，以及视图里的字段", en: "Its fields: key, title, state, revision, and those of the view" }),
  }),
)
export const listBoard = operation({
  id: "board.list", feature: "board.list", does: "read", agent: "may",
  name: { zh: "读取看板", en: "Read the board" },
  what: { zh: "给出一个视图里的分组、条目和数量，与屏幕上看到的一致。", en: "The groups, items and counts of a view, exactly as a person sees them." },
  input: shape({ of: kindOf, start, view: maybe(boardView), shared: maybe(flag({ zh: "只包含共享记录，排除私密任务和私密项目", en: "Shared records only, excluding private tasks and projects" })), limit: maybe(whole(1, boardLimits.page, { zh: "最多几条；分组和数量总是完整的", en: "At most so many items; heads and counts are always whole" })), after: maybe(text(2_600)) }),
  output: shape({
    rows: list(row, 5_000), ...totals,
    hidden: shape({ done: whole(0, 1e6), canceled: whole(0, 1e6), archived: whole(0, 1e6), search: whole(0, 1e6), filters: named(whole(0, 1e6), boardLimits.filters) }),
    issues: list(shape({ kind: text(40), id: maybe(text(400)), parent: maybe(text(400)), field: maybe(text(60)), ref: maybe(text(40)) }), 100),
    more: orNull(text(2_600)),
  }),
  refuses: { "no-view": noView, "no-kind": noKind, "no-place": { zh: "上一页最后的条目已不在这里，请从头再读", en: "The last item of the page before is gone; read from the beginning" } },
  example: { input: { of: "task", view: { filters: { ready: [true] }, group: "project" }, limit: 20 } },
})
export type BoardAnswer = Of<typeof listBoard.output>
export type BoardIssue = BoardAnswer["issues"][number]

export const listViews = operation({
  id: "board.list-views", feature: "board.shared-views", does: "read", agent: "may",
  name: { zh: "列出视图", en: "List the views" }, what: { zh: "自带的、自己的和团队共享的视图。", en: "Those that are always there, one's own and those of the team." },
  input: shape({ of: kindOf }),
  output: shape({ views: list(shape({ start: text(200), name: text(100), of: text(40), shared: flag(), mine: flag(), view: boardView }), boardLimits.views) }),
  example: { input: {} },
})

export const copyViewLink = operation({
  id: "board.copy-link", feature: "board.visit-view", does: "reach", stays: "here", agent: "may", uses: [clipboard],
  name: { zh: "复制视图的链接", en: "Copy a link to the view" }, what: { zh: "返回视图链接，本人调用时也复制到剪贴板。未保存的视图会带上布局和可共享的筛选条件。", en: "Returns a view link and copies it to the clipboard for a person. Links to unsaved views include the layout and only filters that can be shared." },
  input: shape({ of: kindOf, start, view: maybe(boardView) }),
  output: shape({ link: text(100_000, { zh: "视图的链接", en: "The link to the view" }) }),
  says: (_, language) => language === "zh" ? "复制视图的链接" : "Copy a link to the view",
})

export const refreshBoard = operation({
  id: "board.refresh", feature: "board.refresh", does: "reach", agent: "may",
  name: { zh: "立即获取", en: "Fetch now" },
  what: { zh: "先同步一次，再重新读取这台设备的记录和笔记并更新看板；未开启同步或处于离线状态时，只重新读取这台设备上的记录和笔记。", en: "Syncs once, then rereads the records and notes on this device and updates the board. When sync is off or this device is offline, only local records and notes are reread without syncing." },
  input: shape({}),
  output: shape({ refreshed: flag(), at: number(0, 1e15) }),
  says: (_, language) => language === "zh" ? "立即获取看板的最新内容" : "Fetch the latest for the board",
})

export const createMemberNote = operation({
  id: "board.create-member-note", feature: "board.visit-view", does: "reach", stays: "here", agent: "may", uses: [files], when: { workspace: "team" },
  name: { en: "Create board note", zh: "新建看板笔记" },
  what: { en: "Creates a note with a link to a team member’s board and up to 50 open shared tasks. It excludes private tasks and never overwrites a note.", zh: "新建一篇笔记，包含团队成员的看板链接和最多 50 项未完成的共享任务。不列出私有任务，也不覆盖已有笔记。" },
  input: shape({
    person: text(80, { zh: "成员编号", en: "Member identity" }),
    name: maybe(text(120, { zh: "显示名称", en: "Display name" })),
    folder: maybe(text(400, { zh: "目标文件夹", en: "Target folder" })),
  }),
  output: shape({ path: text(1_000), link: text(100_000) }),
  refuses: {
    "team-only": { zh: "成员任务笔记仅在团队空间中可用", en: "Member board notes are only available in a team workspace" },
    missing: { zh: "请指定一位成员", en: "Specify a member" },
    "not-written": { zh: "无法写入成员任务笔记，请检查目标路径后重试", en: "Could not write the member board note; check the folder and try again" },
  },
  says: ({ name, person: who }, language) => language === "zh" ? "生成成员任务笔记：" + (name || who) : "Create member board note for " + (name || who),
  saysField: "name",
})

export function memberNoteTarget(input: Of<typeof createMemberNote.input>, names: CreationNames) {
  const person = input.person.trim()
  const displayName = (input.name?.trim() || names.nameOf(person) || person).replace(/[\r\n]+/g, " ")
  const parts = names.normalizeVaultPath(input.folder?.trim() ?? "").split("/").filter(Boolean)
  const folder = parts.map(part => names.portableFileName(part, "Members", 100)).join("/")
  const base = names.portableFileName(names.say({ en: `${displayName} Board`, zh: `${displayName}的看板` }), names.say({ en: "Member Board", zh: "成员看板" }), 120)
  return { parts, folder, base, displayName }
}

export const boardMain = view({ id: "board.main", feature: "board.open", name: { zh: "看板", en: "Board" }, icon: "square-kanban", place: "main", rank: 10, picture: true, input: openBoard.input, type: "orbit-board", replaces: ["personal/orbit-board/view/orbit-board", "team/orbit-board/view/orbit-board"] })

const aboutNote = said("这篇笔记的任务", "Tasks about this note")
const oldBoardKeys = new Set(["task", "decision", "choice", "review", "member", "panel", "tab"])
const oldUnsafe = /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}\u00AD\u180E\u200B\u2060-\u2064\u206A-\u206F\uFEFF\uFFF9-\uFFFB\uFFFD<>\\]/u
export const boardLink = way("link", openBoard, {
  id: "board.link", replaces: ["personal/orbit-board/link/obsidian://orbit-board", "team/orbit-board/link/obsidian://orbit-board"],
  readOld(p: Readonly<Record<string, string>>, workspace: "solo" | "team"): Readonly<Record<string, string>> | null {
    const keys = Object.keys(p)
    if (keys.some(key => !oldBoardKeys.has(key) || !p[key] || oldUnsafe.test(p[key]!))) return null
    if (p.task) return { open: "item", item: p.task.startsWith("task:") ? p.task : `task:${p.task}` }
    if (p.decision) return { open: "item", item: p.decision.startsWith("decision:") ? p.decision : `decision:${p.decision}` }
    if (p.choice) return { open: "item", item: p.choice.startsWith("decision:") ? p.choice : `decision:${p.choice}` }
    if (p.review) return { open: "review", path: p.review }
    if (p.member !== undefined && !GITHUB_LOGIN.test(p.member.trim().replace(/^@/, "").toLowerCase())) return null
    const panel = p.panel ?? p.tab ?? "tasks"
    if (panel === "tasks") return p.member && workspace === "team" ? { open: "board", person: personOfLogin(p.member) } : { open: "board" }
    if (panel === "decisions" || panel === "choices") return { open: "decision" }
    if (panel === "reviews") return { open: "review" }
    if (["mentions", "posts", "notices", "comments", "discussions"].includes(panel)) return { open: "inbox" }
    return null
  },
})

export const tasksBlockKind = give(componentKinds, {
  id: "board.tasks-block", feature: "component.kinds", order: 45,
  data: {
    name: "tasks", icon: "list", words: { zh: "任务", en: "Tasks" },
    when: { zh: "一列会自己更新的任务，可以直接勾完成。", en: "A list of tasks that keeps itself up to date, with check boxes that work." },
    examples: [
      { zh: "tasks: 我没做完的\nassignee: me", en: "tasks: My open tasks\nassignee: me" },
      { zh: "tasks: 本周要交的\ndue: this week\ngroup: status", en: "tasks: Due this week\ndue: this week\ngroup: status" },
    ],
  },
})

export const boardModule = contract({
  id: "board", name: { zh: "看板", en: "Board" }, what: { zh: "把任务显示为今天、列表、表格和分列。", en: "Tasks as Today, list, table and columns." },
  needs: [taskModule, detailModule], reads: [tasks, projects],
  collections: [looks, ownViews, views],
  points: [kinds, boardLayouts, boardPage],
  operations: { copyViewLink, createMemberNote, createView, deleteOwnView, deleteView, importTeamViews: oldViewWriter.team, importSoloViews: oldViewWriter.solo, listBoard, listViews, moveCard, openBoard, refreshBoard, updateLook, updateView },
  gives: [
    way("menu", openBoard, { id: "board.about-folder", at: "file", only: ["folder"], group: "open", name: said("这个文件夹中笔记的任务", "Tasks about notes in this folder"), icon: "square-kanban", direct: true, menuOrder: 10 }),
    way("menu", openBoard, { id: "board.about-note", at: "file", only: ["note"], group: "open", name: aboutNote, icon: "square-kanban", direct: true, menuOrder: 10 }),
    give(cardLines, { id: "board.card", feature: "identity.member-card", data: { opens: openBoard } }),
    touching(createMemberNote, (input, names) => {
      const { folder, base } = memberNoteTarget(input, names)
      return [{ does: "create", path: noteName(base).at(folder) }]
    }),
    boardLink,
    boardMain,
    give(cardLines, { id: "board.member-note", feature: "board.visit-view", when: createMemberNote.when, data: { opens: createMemberNote } }),
    give(oldKinds, { id: "board.old-views", feature: "board.shared-views", data: { feature: "board.shared-views" } }),
    command(openBoard, { icon: "square-kanban", replaces: ["personal/orbit-board/command/open-board", "team/orbit-board/command/open-board"] }),
    command(openBoard, { id: "board.open-about-note", needs: "note", input: {}, name: aboutNote, icon: "square-kanban" }),
    give(boardPage, { id: "board.page-of", feature: "board.kinds", data: {} }),
    command(refreshBoard, { icon: "refresh-cw", replaces: ["personal/orbit-board/command/refresh-board", "team/orbit-board/command/refresh-board"] }),
    way("menu", refreshBoard, { id: "board.refresh-menu", at: "board", icon: "refresh-cw" }),
    way("ribbon", openBoard, { id: "board.ribbon", icon: "square-kanban" }),
    tasksBlockKind,
  ],
  labels: refusals,
  skill: {
    zh: "要了解使用者看到什么，用 board.list，数量与屏幕上的显示一致；按条件查任务用 task.list。只有使用者想看时才用 board.open。改任务用 task 的操作，不要移动卡片。保存视图用 board.create-view，不要擅自替团队设为共享。",
    en: "Use board.list for what a person sees; its counts match what is on their screen. To find tasks by a condition, use task.list. Use board.open only when the person wants to view it. Change tasks with task operations rather than moving cards. Save a view with board.create-view, and share it with the team only when they ask.",
  },
})
