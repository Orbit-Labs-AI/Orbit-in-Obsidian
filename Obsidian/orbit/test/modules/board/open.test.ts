import { equal, ok } from "node:assert/strict"
import { test } from "node:test"
import { effect } from "@preact/signals"
import { projects as projectRecords, type Project, type ProjectKey } from "../../../src/contracts/project.ts"
import { deletedPlaces, tasks as taskRecords, type DeletedPlace, type Task, type TaskKey } from "../../../src/contracts/task.ts"
import { Board, type Around, type Row } from "../../../src/modules/board/view/board.ts"
import { collectFaults } from "../../../src/modules/board/view/faults.ts"
import { Rows } from "../../../src/modules/board/view/rows.ts"
import { taskReading } from "../../../src/shared/tasks.ts"
import { outline } from "../../../src/ui/outline.ts"
import { Heights, seen } from "../../../src/ui/rows.ts"
import { seeded } from "../../kit/world/world.ts"
import { recordOf, type Raw } from "./world.ts"
import { identityReads, type IdentityReads, type Wrote } from "../../../src/contracts/identity.ts"
import { proofStandIn } from "../../../src/shared/record-proof.ts"

const around: Around = { again() {}, lines: () => [], pressed: () => undefined, stay() { throw new Error("unused") } }
const identity = {
  proof: proofStandIn("proven"), author: (input: Wrote) => input.by?.person ?? null,
  byline: ({ by }: Wrote) => ({ you: by?.person === "ann" && !by?.agent, name: "", person: by?.person ?? null, agent: by?.agent ? { name: "", model: null, mine: by.person === "ann" } : null, sure: "known" }),
  mine: () => ["ann"], localAgents: () => [],
} as unknown as IdentityReads
const people = { agents: [{ id: "helper", name: "Helper", of: "ann" }], workspace: { me: "ann", solo: false } }

function makeProjects(): readonly Project[] {
  const stamp = { act: "a", n: 1, at: "2026-12-20T08:00:00Z", by: { person: "ann" } }
  return [
    { key: "project:p1" as ProjectKey, name: "Launch", description: "", note: null, archived: false, $: { revision: "r1", made: stamp, last: stamp, open: [], private: false } } as unknown as Project,
    { key: "project:p2" as ProjectKey, name: "Docs", description: "", note: null, archived: false, $: { revision: "r2", made: stamp, last: stamp, open: [], private: false } } as unknown as Project,
  ]
}

function makeTasks(count: number, seed: number): readonly Task[] {
  const random = seeded(seed), pick = <T,>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!
  const statuses = ["todo", "todo", "todo", "backlog", "in-progress"] as const
  const days = [undefined, "2026-12-30", "2027-01-03", "2027-01-10"] as const
  return Array.from({ length: count }, (_, n) => {
    const parent = n % 5 === 0 ? null : (`task:t${n - (n % 5)}` as TaskKey)
    const raw: Raw = {
      id: "t" + n,
      title: n === count - 1 ? "Needle at bottom " + n : "Task " + n,
      status: pick(statuses),
      project: "p1",
      due: pick(days)!,
      owner: n % 2 === 0 ? "ann" : "bob",
    }
    const prereqs = n % 25 === 4 ? [`task:t${n - 1}` as TaskKey] : []
    return recordOf(raw, people as never, { parent, prerequisites: prereqs, tags: ["tag" + (n % 6)] } as Partial<Task>)
  })
}

function makeBoard(initialTasks: readonly Task[], initialProjects: readonly Project[], view: Record<string, unknown> = { layout: "list", group: null }) {
  let taskRows = initialTasks
  let taskListener: ((rows: readonly Task[]) => void) | undefined
  const reads = new Map<string, number>()
  const wroteCounts = { total: 0, byField: new Map<string, number>() }
  const projectsByKey = new Map(initialProjects.map(p => [p.key as string, p]))
  const end = new AbortController()
  const stops: (() => void)[] = []
  const win = { CSS: { escape: (words: string) => words } }
  const stay = {
    signal: end.signal,
    me: "ann",
    by: { person: "ann" },
    workspace: { kind: "team" as const },
    all: () => [],
    get: (_of: unknown, key: string) => projectsByKey.get(key) ?? taskRows.find(row => row.key === key),
    deleted: () => undefined,
    fate: () => "here" as const,
    wrote: (_of: unknown, key: string, field: string) => {
      wroteCounts.total++
      wroteCounts.byField.set(field, (wroteCounts.byField.get(field) ?? 0) + 1)
      reads.set(key, (reads.get(key) ?? 0) + 1)
      return { act: "a", n: 1, at: "2026-12-28T08:00:00Z", by: { person: "ann" }, device: "mac" }
    },
    nameOf: (key: string) => key,
    may: () => ({ yes: true as const }),
    live: (of: unknown, _query: unknown, cb: (rows: readonly unknown[]) => void) => {
      if (of === taskRecords) { taskListener = cb as (rows: readonly Task[]) => void; cb(taskRows) }
      else if (of === projectRecords) cb(initialProjects)
      else cb([])
      return () => {}
    },
    answer: (op: unknown, _input: unknown, cb: (out: unknown) => void) => {
      if (op === deletedPlaces) cb({ all: 0, places: [] })
      return () => {}
    },
    items: (point: unknown, cb: (all: readonly unknown[]) => void) => { cb(point === identityReads ? [{ code: identity }] : []); return () => {} },
    rights: () => () => {},
    on: () => () => {},
    leaving: () => () => {},
  }
  const board = new Board({
    stay,
    screen: { input: { view }, el: {}, pressed: () => ({}), title() {} },
    life: { own: (stop: () => void) => { stops.push(stop) }, effect: (run: () => void) => { stops.push(effect(run)) }, on: () => () => {}, seen() {}, after: () => () => {} },
    ground: {
      host: {
        hands: { value: { form: "computer", keyboard: "keys" } },
        life: { ended: true },
        keep: { read: () => null, write() {} },
        language: { value: "en", peek: () => "en" },
      },
      clock: { now: () => Date.parse("2026-12-29T12:00:00Z") },
      win: { value: win, peek: () => win },
    },
  } as never, "mac", around)
  const updateTasks = (next: readonly Task[]) => { taskRows = next; taskListener?.(next) }
  const dispose = () => { for (const stop of stops) stop(); end.abort() }
  return { board, reads, wroteCounts, updateTasks, dispose }
}

function drawRowFacts(entries: ReturnType<Rows["entries"]>, row: Row) {
  entries.sign?.(row)
  for (const fact of entries.facts) fact.draw(row)
  entries.after?.(row)
  entries.belongs?.(row, false)
}

test("opening 1,000 tasks computes facts for at most the screen and one screen beyond, scrolling computes each once, and one edit recomputes only its kin", { tags: ["board.long-lists"] }, () => {
  const taskRows = makeTasks(1_000, 42)
  const projectRows = makeProjects()
  const { board, reads, wroteCounts, updateTasks, dispose } = makeBoard(taskRows, projectRows)
  try {
    const rows = new Rows(board)
    const shown = board.shown.value!
    equal(shown.count, 1_000)

    const chips = board.counts.value.chips
    equal(typeof chips["ready"], "number")
    equal(typeof chips["waiting"], "number")
    equal(collectFaults(board).length, 0)

    const items = rows.items()
    equal(items.length, 1_000)
    const entries = rows.entries(items, board.asked.value, null)
    const lines = outline({ rows: entries.rows, id: entries.id, parent: entries.parent, group: entries.group, groups: entries.groups, done: entries.done }, new Map())
    equal(lines.length, 1_000)

    const ROW_PX = 36, VIEW_PX = 720, MORE_ROWS = 6
    const screenRows = Math.ceil(VIEW_PX / ROW_PX)
    const heights = new Heights<string>(ROW_PX)
    heights.setKeys(lines.map(line => line.id))

    const [from0, to0] = seen(heights, 0, VIEW_PX, MORE_ROWS)
    for (let i = from0; i < to0; i++) {
      const line = lines[i]!
      if (line.row) drawRowFacts(entries, line.row)
    }
    const maxAllowedOnOpen = screenRows * 2
    ok(reads.size <= maxAllowedOnOpen, `opened 1,000 tasks and computed facts for ${reads.size} tasks (limit ${maxAllowedOnOpen})`)
    ok(reads.size >= screenRows, `expected visible rows to compute facts, got ${reads.size}`)

    const firstPassByKey = new Map(reads)
    for (let top = 0; top < heights.total; top += Math.floor(VIEW_PX / 2)) {
      const [from, to] = seen(heights, top, VIEW_PX, MORE_ROWS)
      for (let i = from; i < to; i++) {
        const line = lines[i]!
        if (line.row) drawRowFacts(entries, line.row)
      }
    }
    equal(reads.size, 1_000, "scrolling to the end computes every task's facts")
    for (const [key, count] of firstPassByKey) {
      equal(reads.get(key), count, `scrolling back/overlapping must not recompute facts for ${key}`)
    }
    const totalAfterFullScroll = wroteCounts.total
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!
      if (line.row) drawRowFacts(entries, line.row)
    }
    equal(wroteCounts.total, totalAfterFullScroll, "re-reading all rows after scroll causes zero extra fact work")

    reads.clear()
    wroteCounts.total = 0
    const nextRows = taskRows.map((row, i) => i === 501 ? { ...row, status: "in-progress" } as Task : row)
    updateTasks(nextRows)
    const nextShown = board.shown.value!
    equal(nextShown.count, 1_000)
    void board.counts.value.chips
    ok(reads.size <= 5, `changing 1 task touched ${reads.size} tasks (expected <= 5 kin)`)
  } finally {
    dispose()
  }
})

test("search, totals, and filter values stay complete over all 1,000 tasks without eagerly reading facts on open", { tags: ["board.long-lists"] }, () => {
  const taskRows = makeTasks(1_000, 77)
  const projectRows = makeProjects()
  const { board, reads, dispose } = makeBoard(taskRows, projectRows)
  try {
    equal(board.shown.value!.count, 1_000)
    void board.counts.value.chips
    equal(reads.size, 0, "computing list rows and toolbar chips does not force per-task assignees/acceptor facts")

    board.search("Needle at bottom 999")
    equal(board.shown.value!.count, 1)
    equal((board.shown.value!.rows.find(r => r.kind === "item" && !r.context) as Row | undefined)?.id, "task:t999")
    equal(reads.size, 0, "searching across all 1,000 tasks uses cheap index fields without forcing look.wrote")

    board.search("")
    const assigneeCounts = board.counts.value.values["assignees"]!
    const totalAssigned = assigneeCounts.reduce((sum, entry) => sum + entry.count, 0)
    equal(totalAssigned, 1_000)
    equal(reads.size, 1_000, "opening filter values lazily evaluates all 1,000 assignees on demand")
  } finally {
    dispose()
  }
})

test("default grouped board with 1,000 tasks and a few agent tasks skips human assignees during chip tally and group heads", { tags: ["board.long-lists"] }, () => {
  const base = makeTasks(1_000, 99)
  const taskRows = base.map((row, i) => i < 5 ? recordOf({ id: "t" + i, title: "Agent " + i, status: "todo", project: i % 2 === 0 ? "p1" : "p2", owner: "helper" }, people as never) : row)
  const projectRows = makeProjects()
  const { board, reads, dispose } = makeBoard(taskRows, projectRows, { layout: "list", group: "project" })
  try {
    const rows = new Rows(board)
    equal(board.shown.value!.count, 1_000)
    equal(board.counts.value.chips["agents"], 5)
    const entries = rows.entries(rows.items(), board.asked.value, null)
    ok((entries.groups?.length ?? 0) >= 1)
    ok(reads.size <= 10, `expected <= 10 tasks touched for 5 agent tasks + group heads, got ${reads.size}`)
  } finally {
    dispose()
  }
})

test("TaskIndex waits and isReady fast-paths match full graph across cycles, inherited waits, done parents and deleted tasks", { tags: ["board.long-lists"] }, () => {
  const random = seeded(123), pick = <T,>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!
  const statuses = ["todo", "backlog", "in-progress", "in-review", "done", "canceled"] as const
  const days = [undefined, "2026-12-20", "2026-12-29", "2027-01-05"] as const
  const rows: Task[] = Array.from({ length: 150 }, (_, n) => {
    const near = () => `task:t${Math.max(0, n - 1 - Math.floor(random() * 6))}` as TaskKey
    const raw: Raw = { id: "t" + n, title: "T" + n, status: pick(statuses), due: pick(days)!, start: pick(days)! }
    const prereqs = [...random() < 0.25 ? [near()] : [], ...random() < 0.08 ? ["decision:d1"] : [], ...random() < 0.05 ? ["task:gone0"] : []]
    return recordOf(raw, people as never, {
      parent: random() < 0.45 ? (random() < 0.1 ? "task:gone0" : near()) : null,
      prerequisites: prereqs,
      archived: random() < 0.08,
    } as Partial<Task>)
  })
  const deleted = new Map([["task:gone0", { key: "task:gone0" as TaskKey, title: "gone0", parent: null, project: null, beforeMove: null } as unknown as DeletedPlace]])
  const other = (key: string) => key === "decision:d1" ? { title: "D1", state: "open" as const } : undefined
  const index = taskReading(rows, { today: "2026-12-29", deleted, other })
  const waitingSet = new Set(index.graph.waiting)
  for (const row of rows) {
    equal(index.waits(row.key), waitingSet.has(row.key), `waits mismatch for ${row.key}`)
    equal(index.isReady(row.key), !row.archived && index.ready.has(row.key), `isReady mismatch for ${row.key}`)
    const list = index.waiting(row.key)
    if (!row.archived && row.status !== "done" && row.status !== "canceled") {
      equal(list.length > 0, waitingSet.has(row.key), `waiting length mismatch for ${row.key}`)
    }
  }
})
