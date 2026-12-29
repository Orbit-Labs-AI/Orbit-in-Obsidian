import { refusals, taskKind, type Name, type Value } from "../../../contracts/board.ts"
import type { Seen } from "../../../contracts/detail.ts"
import type { ProjectKey } from "../../../contracts/project.ts"
import { priorities, statuses, type Assignee, type Priority, type Status, type TaskKey } from "../../../contracts/task.ts"
import { asWritten, fill, type Moves, type Spot, type Words } from "../../../ui/index.ts"
import { asAct, dropOf, type Doing, type Drop } from "../moves.ts"
import { planDrop, type DropTarget } from "../rows/drop.ts"
import { valueOf, type Item } from "../tasks.ts"
import { pair, type Board, type Row } from "./board.ts"
import { finishing } from "./change.ts"

const words = {
  to: ["移到“{place}”", "Move to {place}"], along: ["移到“{place}”，连同 {n} 项未完成的子任务", "Move to {place}, together with {n} open subtasks"],
  below: ["成为“{title}”的子任务", "Subtask of {title}"], here: ["放在这里", "Put it here"],
} as const satisfies Record<string, Words>

type Refused = { readonly refused: keyof typeof refusals; readonly says?: Name | undefined }
type Found = { readonly doing: Doing; readonly along: readonly Seen<TaskKey>[]; readonly says: Words; readonly state: boolean }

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

/** Moving rows of the board, in every layout: the plan comes from `planDrop`, the call from `dropOf`, the right from the operation itself. */
export function movesOf(board: Board): Moves<Row> {
  const itemOf = (id: string) => board.shown.peek()?.rows.find((row): row is Row => row.kind === "item" && row.key === id)?.item
  const targetOf = (item: Item, to: Spot): DropTarget | undefined => {
    if (to.at === "group") return { kind: "group", value: to.id || null }
    if (to.at === "cell") return { kind: "cell", group: to.id || null, swimlane: to.band || null }
    if (to.at === "onto") { const onto = itemOf(to.id); return onto && { kind: "onto", id: onto.key } }
    const after = to.after === null ? null : itemOf(to.after)?.key, before = to.before === null ? null : itemOf(to.before)?.key
    return after === undefined || before === undefined || after === before ? undefined : { kind: "between", after, before, changeId: item.key }
  }
  const placeName = (field: string, value: Value): Words => {
    if (field === "status" && typeof value === "string" && value in statuses) return pair(statuses[value as Status])
    if (field === "priority" && typeof value === "string" && value in priorities) return pair(priorities[value as Priority])
    const label = value === null ? undefined : board.source.peek().fields[field]?.values?.find(one => one.value === value)?.label ?? board.tasks.peek()?.byKey.get(String(value))?.title
    if (label !== undefined) return asWritten(label)
    const meta = field in taskKind.fields ? taskKind.fields[field as keyof typeof taskKind.fields] : undefined
    return pair(meta && "none" in meta ? meta.none : taskKind.fields.project.none)
  }
  const find = (item: Item, to: Spot): Refused | Found => {
    const view = board.asked.peek(), target = targetOf(item, to)
    if (item.row.$.open.some(one => one.is === "unreadable") || board.now(item)?.fate === "damaged") return { refused: "read-only" }
    if (item.status === "archived") return { refused: "archived" }
    if (!target) return { refused: "missing-id" }
    if ("value" in target && view.group === "status" && target.value === "archived") return { refused: "to-archive" }
    const plan = planDrop(board.tasks.peek()!.items, board.source.peek(), view, item.key, target)
    if (!plan.ok) return { refused: plan.reason, says: plan.says }
    const put = putOf(board, item, plan.set)
    if (!put || !Object.keys(put).length) return { refused: "read-only" }
    const along = put.status === "done" ? board.tasks.peek()!.openBelow(item.key) : [], doing = dropOf({ key: item.key, status: item.row.status }, put, along.map(one => one.key))
    if ("refused" in doing) return { refused: doing.refused }
    const field = [view.group, view.swimlane].find(name => name && (name === "parents" ? "parent" : name) in put), place = to.at !== "onto" && field ? placeName(field, field === "parents" ? put.parent! : field === "assignees" ? put.assignees?.add?.[0] ? valueOf(put.assignees.add[0]) : null : put[field as "status" | "priority" | "project"] ?? null) : undefined
    const says = place ? along.length ? fill(words.along, { place, n: along.length }) : fill(words.to, { place }) : to.at === "onto" ? fill(words.below, { title: itemOf(to.id)!.title }) : words.here
    return { doing, along, says, state: put.status !== undefined }
  }
  return {
    stamp: ({ item }) => item.row.$.revision,
    means({ item }, to) {
      const found = find(item, to)
      if ("refused" in found) return { refused: pair(found.says ?? refusals[found.refused]) }
      const may = board.stay.may(found.doing.by, found.doing.input)
      return may.yes ? found.says : { refused: pair(may.says) }
    },
    onMove({ key, item }, to, event) {
      const found = find(item, to)
      if ("refused" in found) return
      if (found.along.length) return finishing(board, item)(board.from(key, event))
      return board.act(item, revision => asAct(found.doing, [revision(item.key)]), event, found.state ? board.isNow(item) : board.isChanged(item))
    },
  }
}
