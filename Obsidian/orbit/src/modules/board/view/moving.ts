import { refusals, taskKind, type Name, type Value } from "../../../contracts/board.ts"
import type { Seen } from "../../../contracts/detail.ts"
import type { ProjectKey } from "../../../contracts/project.ts"
import { createTask, limits, moveTask, priorities, statuses, type Assignee, type Priority, type Status, type TaskKey } from "../../../contracts/task.ts"
import { asWritten, derived, fill, toast, type Moves, type Spot, type Words } from "../../../ui/index.ts"
import { asAct, dropOf, type Doing, type Drop } from "../moves.ts"
import { indexForDrop, planDrop, type DropTarget } from "../rows/drop.ts"
import { valueOf, type Item } from "../tasks.ts"
import { pair, type Board, type Row } from "./board.ts"
import { finishing } from "./change.ts"
import { moveMenu } from "./move-menu.ts"
import { byHand, placesOf } from "./places.ts"

const words = {
  to: ["移到“{place}”", "Move to {place}"], along: ["移到“{place}”，连同 {n} 项未完成的子任务", "Move to {place}, together with {n} open subtasks"],
  below: ["成为“{title}”的子任务", "Subtask of {title}"],
  again: ["已切换到手动排序。再按一次即可移动。", "Switched to manual order. Press again to move."],
  before: ["已将“{title}”移到“{other}”前面", "Moved {title} before {other}"],
  after: ["已将“{title}”移到“{other}”后面", "Moved {title} after {other}"],
  nested: ["“{title}”已成为“{other}”的子任务", "{title} is now a subtask of {other}"],
  manual: ["放在这里，列表将改为手动排序", "Put it here; the list will switch to manual order"],
  filtered: ["{what}（仅显示筛选结果）", "{what} (only matching tasks are shown)"],
  joined: ["{first} · {second}", "{first} · {second}"],
  here: ["放在这里", "Put it here"],
} as const satisfies Record<string, Words>

type Refused = { readonly refused: keyof typeof refusals; readonly says?: Name | undefined }
type Found = { readonly doing: Doing; readonly along: readonly Seen<TaskKey>[]; readonly says: Words; readonly state: boolean; readonly manual: boolean }

/** What was planned for the fields of a row, as what the operations of a task take. Null where a field is changed in the task only. */
function putOf(board: Board, item: Item, set: Readonly<Record<string, Value | readonly Value[]>>): Drop | null {
  const { status, priority, project, rank, assignees, parent = set["parents"], parents: _, ...others } = set
  if (Object.keys(others).length) return null
  const now = assignees && new Set(assignees as readonly string[]), known = new Map(board.known.peek().map(one => [valueOf(one), one]))
  const add = now ? [...now].filter(id => !item.who.includes(id)).map(id => known.get(id)) : [], remove = now ? item.assignees.filter(one => !now.has(valueOf(one))) : []
  if (add.includes(undefined)) return null
  const ends = status === "done" || status === "canceled"
  return {
    ...status !== undefined && { status: status as Status }, ...priority !== undefined && { priority: priority as Priority }, ...project !== undefined && { project: project as ProjectKey | null }, ...parent !== undefined && { parent: parent as TaskKey | null },
    ...rank !== undefined && !ends && { rank: rank as string }, ...now && { assignees: { ...add.length && { add: add as Assignee[] }, ...remove.length && { remove } } },
  }
}

function placeName(board: Board, field: string, value: Value): Words {
  if (field === "status" && typeof value === "string" && value in statuses) return pair(statuses[value as Status])
  if (field === "priority" && typeof value === "string" && value in priorities) return pair(priorities[value as Priority])
  const label = value === null ? undefined : board.source.peek().fields[field]?.values?.find(one => one.value === value)?.label ?? board.tasks.peek()?.byKey.get(String(value))?.title
  if (label !== undefined) return asWritten(label)
  const meta = field in taskKind.fields ? taskKind.fields[field as keyof typeof taskKind.fields] : undefined
  return pair(meta && "none" in meta ? meta.none : taskKind.fields.project.none)
}

function destination(put: Drop, field: string): Value {
  if (field === "parents") return put.parent ?? null
  if (field === "assignees") return put.assignees?.add?.[0] ? valueOf(put.assignees.add[0]) : null
  return put[field as "status" | "priority" | "project"] ?? null
}

function explain(board: Board, target: DropTarget, put: Drop, n: number, manual: boolean): Words {
  const view = board.asked.peek()
  const names = [view.group, view.swimlane].flatMap(field => field && (field === "parents" ? "parent" : field) in put && !(field === "parents" && target.kind === "onto") ? [placeName(board, field, destination(put, field))] : [])
  const join = (first: Words, second: Words) => fill(words.joined, { first, second })
  const moved = names.length ? fill(n ? words.along : words.to, { place: names.reduce(join), n }) : undefined
  const parent = target.kind === "onto" && target.id ? board.tasks.peek()?.byKey.get(target.id) : undefined
  const main = parent ? fill(words.below, { title: parent.title }) : manual ? words.manual : undefined
  const what = main && moved ? join(main, moved) : main ?? moved ?? words.here
  return view.filters || view.search ? fill(words.filtered, { what }) : what
}

function tooDeep(board: Board, item: Item, parent: TaskKey) {
  const tasks = board.tasks.peek()!, above = tasks.index.parents(parent).length + 1
  const pending = [{ key: item.key, depth: above }], seen = new Set<TaskKey>()
  for (const { key, depth } of pending) {
    if (depth >= limits.levels) return true
    if (seen.has(key)) continue
    seen.add(key)
    for (const child of tasks.index.children.get(key) ?? []) pending.push({ key: child, depth: depth + 1 })
  }
  return false
}

function action(board: Board, item: Item, target: DropTarget, put: Drop, manual: boolean): Refused | Found {
  if (put.parent) {
    const reason = board.tasks.peek()!.index.graph.relations.refusal("parent", put.parent, item.key)
    if (reason?.code === "cycle" || reason?.code === "family") return { refused: "cycle", says: moveTask.refuses!["circle"] }
    if (reason) return { refused: "read-only" }
    const targetParent = put.parent ? board.tasks.peek()?.byKey.get(put.parent) : undefined
    if (!item.row.$.private && targetParent?.row.$.private) return { refused: "read-only", says: createTask.refuses!["hidden"] }
    if (tooDeep(board, item, put.parent)) return { refused: "read-only", says: moveTask.refuses!["too-deep"] }
  }
  const along = put.status === "done" ? board.tasks.peek()!.openBelow(item.key) : []
  const doing = dropOf({ key: item.key, status: item.row.status }, put, along.map(one => one.key))
  if ("refused" in doing) return { refused: doing.refused }
  const may = board.stay.may(doing.by, doing.input)
  if (!may.yes) return { refused: "read-only", says: may.says }
  const says = explain(board, target, put, along.length, manual)
  return { doing, along, says, state: put.status !== undefined, manual }
}

const hand = [{ field: "rank" }] as const

export function movesOf(board: Board): Moves<Row> {
  const index = derived(() => indexForDrop(board.tasks.value?.items ?? [], board.source.value))
  const places = derived(() => placesOf(board.shown.value?.rows.filter((row): row is Row => row.kind === "item" && !row.context) ?? [], board.asked.value))
  const find = ({ item, key }: Row, to: Spot): Refused | Found => {
    if (item.row.$.open.some(one => one.is === "unreadable") || board.now(item)?.fate === "damaged") return { refused: "read-only" }
    if (item.status === "archived") return { refused: "archived" }
    const view = board.asked.peek(), here = places.peek(), target = here.targetOf(item, to)
    if (!target || here.itemOf(key)?.row.$.revision !== item.row.$.revision) return { refused: "missing-id" }
    if ("value" in target && view.group === "status" && target.value === "archived") return { refused: "to-archive" }
    const order = (target.kind === "between" || target.kind === "end") && !byHand(view)
    const plan = planDrop(index.peek(), board.source.peek(), order ? { ...view, order: hand } : view, item.key, target)
    if (!plan.ok) return { refused: plan.reason, says: plan.says }
    if (plan.set["status"] === "archived") return { refused: "to-archive" }
    const put = putOf(board, item, plan.set)
    if (!put || !Object.keys(put).length) return { refused: "read-only" }
    return action(board, item, target, put, order && put.rank !== undefined)
  }
  const reason = (found: Refused) => pair(found.says ?? refusals[found.refused])
  const moves: Moves<Row> = {
    stamp: ({ item }) => item.row.$.revision,
    onMenu: (row, event) => moveMenu(board, row, moves)(board.from(row.key, event)),
    beginOrder() {
      if (byHand(board.asked.peek())) return false
      const { order } = board.view.peek()
      board.set({ order: hand })
      board.did("board-order", words.again, { run: async () => { if (board.view.peek().order === hand) board.set({ order }) } })
      return true
    },
    means(row, to) {
      const found = find(row, to)
      return "refused" in found ? { refused: reason(found) } : found.says
    },
    async onMove(row, to, event) {
      const found = find(row, to), { key, item } = row
      if ("refused" in found) return toast(board.surface.ground, { key, text: reason(found), tone: "warn" })
      if (found.along.length) return finishing(board, item)(board.from(key, event))
      const before = board.view.peek()
      const after = () => { if (board.view.peek().order === hand) board.set({ order: before.order }) }
      const anchor = to.at === "onto" ? to.id : to.at === "between" ? to.before ?? to.after : null
      const other = anchor && places.peek().itemOf(anchor)?.title
      const said = other && (to.at === "between" || to.at === "onto")
        ? () => fill(to.at === "onto" ? words.nested : to.before ? words.before : words.after, { title: item.title, other })
        : found.state ? board.isNow(item) : board.isChanged(item)
      const came = await board.act(item, () => asAct(found.doing, [item.row.$.revision]), event, said, {
        holds: current => current.$.revision === item.row.$.revision,
        ...found.manual && { after },
      })
      if (came === "done" && found.manual && board.view.peek() === before) board.set({ order: hand })
      return came
    },
  }
  return moves
}
