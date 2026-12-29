import { deepEqual, equal, ok } from "node:assert/strict"
import { test } from "node:test"
import type { DeletedPlace, Task, TieSources } from "../../../src/contracts/task.ts"
import type { Look } from "../../../src/kernel/index.ts"
import { Tasks, type Asking } from "../../../src/modules/board/tasks.ts"
import { seeded } from "../../kit/world/world.ts"
import { recordOf, type Raw } from "./world.ts"

const people = { agents: [{ id: "helper", name: "Helper", of: "ann" }], workspace: { me: "ann", solo: false } }
const statuses = ["todo", "todo", "backlog", "in-progress", "in-review", "done", "canceled"], days = [undefined, "2026-12-20", "2026-12-29", "2027-01-04"]

function desk(count: number, seed: number) {
  const random = seeded(seed), below = (n: number) => Math.floor(random() * n), pick = <T,>(from: readonly T[]): T => from[below(from.length)]!
  const key = (n: number) => "task:t" + n, near = (n: number) => key(Math.max(0, n - 1 - below(6)))
  const make = (n: number, more: Partial<Task> = {}) => {
    const raw: Raw = { id: "t" + n, title: "Task " + n, status: pick(statuses), project: pick([undefined, undefined, "p1", "p2"])!, due: pick(days)!, start: pick(days)!, owner: pick(["ann", "bob", "helper", undefined])! }
    const waits = [...random() < 0.3 ? [near(n)] : [], ...random() < 0.1 ? ["decision:d" + below(3)] : [], ...random() < 0.05 ? ["task:gone" + below(3)] : []]
    return recordOf(raw, people as never, { parent: random() < 0.5 ? random() < 0.1 ? "task:gone" + below(3) : near(n) : null, prerequisites: waits, archived: random() < 0.05, ...more } as Partial<Task>)
  }
  const deleted = new Map(["gone0", "gone1", "gone2"].map((id, n) => ["task:" + id, { key: "task:" + id, title: id, parent: n ? "task:t" + n : null, project: null, beforeMove: null } as unknown as DeletedPlace]))
  const work = { records: 0, touched: new Set<string>() }
  const look = {
    get: (_: unknown, key: string) => ({ key }),
    fate: (_: unknown, key: string) => deleted.has(key) ? "deleted" : "here",
    wrote: (_: unknown, key: string, field: string) => {
      work.touched.add(key)
      if (field === "askedBy" || field === "assignees") work.records++
      return { act: "a", n: 1, at: "2026-12-28T08:00:00Z", by: { person: "ann" }, device: "mac" }
    },
  } as unknown as Look
  const ties = { reader: () => (key: string) => key.startsWith("decision:") ? { title: key, state: key === "decision:d0" ? "finished" : "open" } : undefined } as unknown as TieSources
  const asking: Asking = { look, me: "ann", device: "mac", workspace: "team", today: "2026-12-29", ties, deleted }
  return { rows: Array.from({ length: count }, (_, n) => make(n)), make, asking, work, below, pick, near }
}

test("a changed, new, deleted or moved task gives what a reading of everything gives, 400 times in a row", { tags: ["board.long-lists"] }, () => {
  const { rows: first, make, asking, below, pick, near } = desk(120, 5)
  let rows = first, tasks = new Tasks(rows, asking), serial = rows.length
  const kinds: Record<string, number> = {}
  for (let turn = 0; turn < 400; turn++) {
    const at = below(rows.length), row = rows[at]!, kind = pick(["title", "status", "parent", "waits", "archive", "new", "delete", "several"]), change = (more: object) => ({ ...row, ...more }) as Task
    kinds[kind] = (kinds[kind] ?? 0) + 1
    rows = kind === "new" ? [...rows, make(serial++)] : kind === "delete" ? rows.filter((_, n) => n !== at)
      : kind === "several" ? rows.map(one => below(12) ? one : { ...one, status: pick(statuses) } as Task)
      : rows.map((one, n) => n !== at ? one : change(kind === "title" ? { title: "Rewritten " + turn } : kind === "status" ? { status: pick(statuses) } : kind === "archive" ? { archived: !row.archived }
        : kind === "parent" ? { parent: pick([null, near(at + 3), near(at), "task:gone1"]) } : { prerequisites: pick([[], [near(at)], [near(at + 4), "decision:d1"], ["task:gone2"]]) }))
    const before = tasks, whole = new Tasks(rows, asking)
    tasks = tasks.next(rows, asking)
    deepEqual(tasks.items, whole.items, `turn ${turn}: ${kind}`)
    deepEqual([...tasks.byKey.keys()].sort(), [...whole.byKey.keys()].sort())
    ok(tasks.items.every(item => tasks.byKey.get(item.key) === item))
    for (const item of tasks.items) { const old = before.byKey.get(item.key); if (old !== item && old) ok(JSON.stringify(old) !== JSON.stringify(item) || old.row !== item.row, item.key + " is made anew for nothing") }
  }
  ok(Object.values(kinds).every(count => count > 20), JSON.stringify(kinds))
})

test("among 5,000 tasks opening reads no facts eagerly and a change reads only the kin of what changed", { tags: ["board.long-lists"] }, () => {
  const { make, asking, work } = desk(0, 9), rows = Array.from({ length: 5_000 }, (_, n) => make(n, { parent: n % 5 ? "task:t" + (n - n % 5) as never : null, prerequisites: [] }))
  let tasks = new Tasks(rows, asking)
  equal(work.touched.size, 0)
  work.records = 0
  work.touched.clear()
  tasks = tasks.next(rows.map((row, n) => n === 2_501 ? { ...row, status: "in-progress" } as Task : row), asking)
  ok(work.touched.size <= 5, `${work.touched.size} tasks were read`)
  equal(tasks.items.length, 5_000)
})

test("an older reading that somebody still holds goes on by itself", () => {
  const { rows, asking } = desk(40, 3), first = new Tasks(rows, asking), rename = (n: number, title: string, from = rows) => from.map((row, at) => at === n ? { ...row, title } as Task : row)
  const one = rename(3, "One"), two = rename(4, "Two"), after = first.next(one, asking), beside = first.next(two, asking)
  deepEqual(after.items, new Tasks(one, asking).items)
  deepEqual(beside.items, new Tasks(two, asking).items)
  deepEqual(after.next(rename(5, "Three", [...one]), asking).items, new Tasks(rename(5, "Three", [...one]), asking).items)
})
