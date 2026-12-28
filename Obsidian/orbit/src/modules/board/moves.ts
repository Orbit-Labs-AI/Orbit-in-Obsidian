import { moveCard, type MoveInput, type Put } from "../../contracts/board.ts"
import { act, type Act } from "../../contracts/detail.ts"
import { assignTask, cancelTask, finishTask, moveTask, reopenTask, submitTask, updateTask, type Status, type steps, type TaskKey } from "../../contracts/task.ts"
import type { AnyOperation, Revision } from "../../kernel/index.ts"

export type StepName = Exclude<keyof typeof steps, "accept-again" | "pause">
const closed = (status: Status) => status === "done" || status === "canceled"

export function stepsTo(from: Status, to: Status): readonly StepName[] | null {
  if (from === to) return []
  if (closed(from)) {
    if (closed(to)) return null
    const rest = stepsTo("todo", to)
    return rest && ["reopen", ...rest]
  }
  if (to === "canceled") return ["cancel"]
  if (to === "done") return [from === "in-review" ? "accept" : "finish"]
  if (to === "in-review") return ["submit"]
  if (from === "in-review") return ["send-back"]
  return [to === "in-progress" ? "start" : to === "backlog" ? "put-off" : from === "backlog" ? "plan" : "put-off"]
}

export interface Doing { readonly by: AnyOperation; readonly input: Readonly<Record<string, unknown>> }
export interface Moved { readonly key: TaskKey; readonly status: Status; readonly archived?: boolean }

export function callsOf(task: Moved, to: Put): readonly Doing[] {
  const tasks = [task.key], way = to.status === undefined ? [] : stepsTo(task.status, to.status) ?? [], calls: Doing[] = [], last = way.at(-1)
  if (way[0] === "reopen") calls.push({ by: reopenTask, input: { tasks } })
  if (to.assignees) calls.push({ by: assignTask, input: { tasks, ...to.assignees } })
  if (to.parent !== undefined || to.project !== undefined || to.rank !== undefined) {
    calls.push({ by: moveTask, input: { tasks, ...to.parent !== undefined && { parent: to.parent }, ...to.project !== undefined && { project: to.project }, ...to.rank !== undefined && { rank: to.rank } } })
  }
  if (to.priority !== undefined) calls.push({ by: updateTask, input: { tasks, set: { priority: to.priority } } })
  if (last === "submit") calls.push({ by: submitTask, input: { tasks } })
  else if (last && last !== "reopen") calls.push({ by: updateTask, input: { tasks, status: to.status } })
  return calls
}

export type Drop = Omit<Put, "status"> & { readonly status?: Status }
export type NoDrop = { readonly refused: "no-change" | "closed" | "only-done" | "archived" }
export function dropOf(task: Moved, to: Drop, along: readonly TaskKey[] = []): Doing | NoDrop {
  const { status, ...rest } = to
  if (task.archived) return { refused: "archived" }
  if (status === "done" || status === "canceled") {
    if (task.status === status) return { refused: "no-change" }
    if (closed(task.status)) return { refused: "closed" }
    if (Object.keys(rest).length) return { refused: "only-done" }
    return status === "done" ? { by: finishTask, input: { tasks: [task.key, ...along] } } : { by: cancelTask, input: { tasks: [task.key] } }
  }
  const put: Put = { ...rest, ...status !== undefined && { status } }, calls = callsOf(task, put)
  if (!calls.length) return { refused: "no-change" }
  return calls.length === 1 ? calls[0]! : { by: moveCard, input: { task: task.key, to: put } satisfies MoveInput }
}

export const asAct = ({ by, input }: Doing, expect: readonly Revision[]): Act => act(by, input, expect)
