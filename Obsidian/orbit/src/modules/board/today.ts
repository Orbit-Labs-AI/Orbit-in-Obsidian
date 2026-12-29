import type { TodayPart } from "../../contracts/board.ts"
import type { Status } from "../../contracts/task.ts"

export interface ForToday {
  readonly key: string
  readonly parent: string | null
  readonly status: Status
  readonly archived: boolean
  readonly concerns: readonly string[]
  readonly acceptor: string | null
  readonly acceptance: "asked" | "accepted" | "again" | null
  readonly overdue: boolean
  readonly waits: boolean
}

const LEVELS = 100

export function partOf(task: ForToday, me: string): TodayPart | null {
  if (!task.concerns.includes(me) || task.archived || task.status === "canceled") return null
  if ((task.acceptance === "asked" || task.acceptance === "again") && task.acceptor === me) return "for-me"
  if (task.status === "done") return null
  if (task.status === "in-review") return "waiting"
  if (task.overdue) return "overdue"
  if (task.status === "in-progress") return "going"
  if (task.status === "backlog") return "later"
  return task.waits ? "waiting" : "ready"
}

export function partsOfToday(tasks: readonly ForToday[], me: string): Map<string, TodayPart> {
  const parts = new Map<string, TodayPart>(), parentOf = new Map(tasks.map(task => [task.key, task.parent]))
  for (const task of tasks) {
    const part = partOf(task, me)
    if (part) parts.set(task.key, part)
  }
  const named = new Set<string>()
  for (const [key, part] of parts) {
    if (part === "later") continue
    for (let at = parentOf.get(key) ?? null, seen = 0; at && !named.has(at) && seen < LEVELS; at = parentOf.get(at) ?? null, seen++) named.add(at)
  }
  for (const key of named) if (parts.has(key) && parts.get(key) !== "for-me" && parts.get(key) !== "overdue") parts.delete(key)
  return parts
}
