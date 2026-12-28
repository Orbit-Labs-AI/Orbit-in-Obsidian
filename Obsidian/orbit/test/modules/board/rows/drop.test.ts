import { strict as assert } from "node:assert"
import { test } from "node:test"
import { planDrop } from "../../../../src/modules/board/rows/drop.ts"
import { boardRows } from "../../../../src/modules/board/rows/rows.ts"
import type { BoardSource, BoardView } from "../../../../src/modules/board/rows/types.ts"

interface Task {
  id: string
  parent: string | null
  project: string
  assignees: string[]
  rank: number | string
}

const records: Task[] = [
  { id: "top", parent: null, project: "guide", assignees: ["mei"], rank: 1 },
  { id: "a", parent: "top", project: "guide", assignees: ["mei"], rank: 2 },
  { id: "b", parent: "top", project: "guide", assignees: ["mei"], rank: 2 },
  { id: "x", parent: null, project: "map", assignees: ["lin", "qi"], rank: 3 },
  { id: "y", parent: null, project: "map", assignees: ["yun"], rank: 4 },
]
const source: BoardSource<Task> = {
  id: t => t.id, parent: t => t.parent, reparent: true,
  fields: {
    project: { read: t => t.project, writable: true },
    assignees: { read: t => t.assignees, writable: true, multiple: true },
    rank: { read: t => t.rank, writable: true },
    waiting: { read: () => true },
  },
}
const view: BoardView = { version: 1, group: "project", swimlane: "assignees", order: [{ field: "rank" }] }

test("A drop onto a group, a swimlane or both asks for just the changed fields, never discarding other assignees", () => {
  assert.deepEqual(planDrop(records, source, view, "x", { kind: "group", value: "guide" }), {
    ok: true, id: "x", set: { project: "guide" },
  })
  assert.deepEqual(planDrop(records, source, view, "x", { kind: "swimlane", value: "mei" }), {
    ok: true, id: "x", set: { assignees: ["mei", "qi"] },
  })
  assert.deepEqual(planDrop(records, source, view, "x", { kind: "cell", group: "guide", swimlane: "qi" }), {
    ok: true, id: "x", set: { project: "guide", assignees: ["qi"] },
  })
  assert.deepEqual(records[3]!.assignees, ["lin", "qi"])
  const refused = planDrop(records, source, view, "x", { kind: "swimlane", value: null })
  assert.ok(!refused.ok && refused.reason === "would-clear-others")
})

test("Dropping onto a thing nests it, onto the root frees it; neither way can make a parent cycle", () => {
  assert.deepEqual(planDrop(records, source, view, "x", { kind: "onto", id: "b" }), {
    ok: true, id: "x", set: { parent: "b" },
  })
  assert.deepEqual(planDrop(records, source, view, "a", { kind: "onto", id: null }), {
    ok: true, id: "a", set: { parent: null },
  })
  for (const id of ["a", "top"]) {
    const result = planDrop(records, source, view, "top", { kind: "onto", id })
    assert.ok(!result.ok && result.reason === "cycle")
  }
  const cycle = planDrop(records, source, { version: 1, group: "parent" }, "top", { kind: "group", value: "b" })
  assert.ok(!cycle.ok && cycle.reason === "cycle")
})

test("Concurrent drops between tied siblings land inside the same gap on both devices without touching neighbours", () => {
  const patches = ["x", "y"].map(id => planDrop(records, source, view, id, {
    kind: "between", after: "a", before: "b", changeId: "device:" + id,
  }))
  const changed = records.map(task => {
    const patch = patches.find(p => p.ok && p.id === task.id)
    if (!patch || !patch.ok) return task
    assert.deepEqual([patch.set.project, patch.set.parent], ["guide", "top"])
    return { ...task, ...patch.set } as Task
  })
  assert.notEqual(changed[3]!.rank, changed[4]!.rank)
  assert.deepEqual(records.map(task => task.rank), [1, 2, 2, 3, 4])
  for (const input of [changed, changed.slice().reverse()]) {
    const result = boardRows(input, source, view)
    assert.deepEqual(result.cells[0]!.rows.map(row => row.id), ["top", "a", "x", "y", "b"])
  }
})

test("A protected task, derived column, ambiguous identity, stale gap or automatic order refuses with a reason", () => {
  const between = { kind: "between", after: "b", before: "a", changeId: "device:1" } as const
  const onto = { kind: "onto", id: "a" } as const
  const attempts = [
    planDrop(records, { ...source, canEdit: () => false }, view, "x", onto),
    planDrop(records, source, { ...view, group: "waiting" }, "x", { kind: "group", value: false }),
    planDrop([...records, records[1]!], source, view, "x", onto),
    planDrop(records, source, view, "x", between),
    planDrop(records, source, { ...view, order: [{ field: "title" }] }, "x", between),
    planDrop(records, source, view, "x", { ...between, after: "top" }),
    planDrop(records, source, view, "x", { ...between, before: "gone" }),
    planDrop(records, source, view, "x", { ...between, before: "x" }),
  ]
  assert.deepEqual(attempts.map(result => result.ok || result.reason), [
    "read-only", "read-only", "ambiguous-id", "invalid-gap", "sorted", "different-parents", "missing-id", "invalid-gap",
  ])
})

test("A protected destination is refused and a drop above the first row honors descending manual order", () => {
  const protectedTarget = planDrop(records, {
    ...source, canEdit: (_task, field, value) => field !== "project" || value !== "restricted",
  }, view, "x", { kind: "group", value: "restricted" })
  assert.deepEqual(protectedTarget, { ok: false, reason: "read-only", field: "project" })
  const descending: BoardView = { ...view, order: [{ field: "rank", direction: "desc" }] }
  const move = planDrop(records, source, descending, "x", {
    kind: "between", after: null, before: "b", changeId: "first",
  })
  assert.ok(move.ok)
  const next = records.map(t => t.id === move.id ? { ...t, ...move.set } as Task : t)
  const result = boardRows(next, source, descending)
  assert.deepEqual(result.cells[0]!.rows.map(row => row.id), ["top", "x", "b", "a"])
})
