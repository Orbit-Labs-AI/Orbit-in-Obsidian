import type { Value } from "../../contracts/board.ts"
import { taskItem, type Assignee } from "../../contracts/task.ts"
import { isDay } from "../../shared/day.ts"
import { valueOf } from "./tasks.ts"

const starts: Readonly<Record<string, unknown>> = taskItem.creates!.states!.options
const NAMES: Readonly<Record<string, string>> = { project: "project", priority: "priority", parents: "parent" }

/** What a new task has when it is begun under a heading, in a column, or where a column and a band cross. Null where none can begin: nothing is new and done, and nobody asks in somebody else's name. */
export function begunIn(places: readonly { readonly field: string; readonly value: Value }[], known: readonly Assignee[]): Readonly<Record<string, unknown>> | null {
  const found: Record<string, unknown> = {}
  for (const { field, value } of places) {
    if (field === "due") {
      if (value === null || typeof value === "string" && isDay(value)) { found["due"] = value; continue }
      return null
    }
    if (field === "when") {
      if (value === "none") { found["due"] = null; continue }
      return null
    }
    if (value === null) continue
    const one = field === "assignees" ? known.find(one => valueOf(one) === value) : undefined
    if (field === "status" && String(value) in starts) found["status"] = value
    else if (field === "tags") found["tags"] = [value]
    else if (one) found["assignees"] = [one]
    else if (NAMES[field]) found[NAMES[field]!] = value
    else return null
  }
  return found
}
