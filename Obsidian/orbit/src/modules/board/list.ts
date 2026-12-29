import { boardLimits, type BoardAnswer, type BoardView, type Head, type ItemRow, type Name } from "../../contracts/board.ts"
import { projects as projectRecords } from "../../contracts/project.ts"
import { tasks as taskRecords } from "../../contracts/task.ts"
import type { Json, Look } from "../../kernel/index.ts"
import { localDay } from "../../shared/day.ts"
import { askedOf } from "./looks.ts"
import { boardRows } from "./rows/rows.ts"
import { knownIn, sourceOf, Tasks, valueOf, type Item } from "./tasks.ts"
import { resolveBoardView } from "./views.ts"

export interface ListContext {
  readonly workspace: "solo" | "team"
  readonly me: string
  readonly device: string
  readonly say: (name: Name) => string
  readonly now: number
}

function itemJson(item: Item): Json {
  return {
    key: item.key,
    title: item.title,
    status: item.status,
    priority: item.row.priority,
    due: item.due,
    project: item.project,
    parent: item.parent,
    assignees: item.who,
    tags: item.row.tags,
    archived: item.row.archived,
    revision: item.row.$.revision,
    overdue: item.overdue,
    ready: item.ready,
    waits: item.waits,
    ...(item.acceptor !== null && { acceptor: item.acceptor }),
    ...(item.today !== null && { today: item.today }),
  } as unknown as Json
}

function encodeHead(head: Head): BoardAnswer["rows"][number] {
  return {
    kind: head.kind,
    key: head.key,
    field: head.field,
    value: head.value,
    label: head.label,
    empty: head.empty,
    collapsed: head.collapsed,
    count: head.count,
    all: head.all,
    done: head.done,
    sums: head.sums,
  }
}

function encodeItem(row: ItemRow<Item>): BoardAnswer["rows"][number] {
  return {
    kind: "item",
    key: row.key,
    id: row.id,
    group: row.group,
    swimlane: row.swimlane,
    context: row.context,
    level: row.level,
    path: row.path,
    item: itemJson(row.item),
  }
}

export function listBoardRows(eye: Look, context: ListContext, input: {
  readonly of?: string | undefined
  readonly start?: string | undefined
  readonly view?: BoardView | undefined
  readonly limit?: number | undefined
  readonly after?: string | undefined
}): BoardAnswer {
  const { view } = resolveBoardView(eye, context, input)
  const today = localDay(context.now)
  const person = eye.by.person
  const taskRows = [...eye.all(taskRecords)]
  const projectRows = [...eye.all(projectRecords)]
  const built = new Tasks(taskRows, { look: eye, me: person, device: context.device, workspace: context.workspace, today })
  const known = knownIn(built.items, person, context.workspace)
  const source = sourceOf({
    say: context.say,
    person: one => {
      const id = valueOf(one)
      return eye.nameOf(id) || id
    },
    projects: projectRows,
    known,
  }, { me: person, today, workspace: context.workspace })
  const asked = askedOf(view.layout ? view : { layout: "list", ...view })
  const result = boardRows(built.items, source, asked)

  const limit = input.limit ?? boardLimits.page
  const allItems: { readonly index: number; readonly row: ItemRow<Item> }[] = []
  for (let i = 0; i < result.rows.length; i++) {
    const r = result.rows[i]!
    if (r.kind === "item" && !r.context) allItems.push({ index: i, row: r })
  }

  let startPos = 0
  if (input.after) {
    const at = allItems.findIndex(entry => entry.row.key === input.after)
    if (at >= 0) startPos = at + 1
  }
  const slice = allItems.slice(startPos, startPos + limit)
  const more = startPos + limit < allItems.length ? slice.at(-1)?.row.key ?? null : null
  const picked = new Set(slice.map(entry => entry.index))

  const rows: BoardAnswer["rows"][number][] = []
  let pendingGroup: Head | null = null
  let pendingSwimlane: Head | null = null
  for (let i = 0; i < result.rows.length; i++) {
    const entry = result.rows[i]!
    if (entry.kind === "swimlane") {
      pendingSwimlane = entry
      pendingGroup = null
      continue
    }
    if (entry.kind === "group") {
      pendingGroup = entry
      continue
    }
    if (entry.kind !== "item" || !picked.has(i)) continue
    if (pendingSwimlane) { rows.push(encodeHead(pendingSwimlane)); pendingSwimlane = null }
    if (pendingGroup) { rows.push(encodeHead(pendingGroup)); pendingGroup = null }
    rows.push(encodeItem(entry))
  }

  return {
    rows,
    count: result.count,
    all: result.all,
    done: result.done,
    sums: result.sums,
    hidden: {
      done: result.hidden.done,
      canceled: result.hidden.canceled,
      archived: result.hidden.archived,
      search: result.hidden.search,
      filters: result.hidden.filters,
    },
    issues: result.issues.slice(0, 100),
    more,
  }
}
