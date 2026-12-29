import { strict as assert } from "node:assert"
import { test } from "node:test"
import { planDrop } from "../../../../src/modules/board/rows/drop.ts"
import { boardRows, type RowView } from "../../../../src/modules/board/rows/rows.ts"
import type { RowSource } from "../../../../src/contracts/board.ts"
import { rankKey } from "../../../../src/shared/rank.ts"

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
const source: RowSource<Task> = {
  id: t => t.id, parent: t => t.parent, reparent: true,
  fields: {
    project: { read: t => t.project, writable: true },
    assignees: { read: t => t.assignees, writable: true, multiple: true },
    rank: { read: t => t.rank, writable: true },
    waiting: { read: () => true },
  },
}
const view: RowView = { group: "project", swimlane: "assignees", order: [{ field: "rank" }] }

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
  const cycle = planDrop(records, source, { group: "parent" }, "top", { kind: "group", value: "b" })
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
  const [here, there] = [changed, changed.slice().reverse()].map(input => boardRows(input, source, view).cells[0]!.rows.map(row => row.id))
  assert.deepEqual(here, there)
  assert.deepEqual([here!.slice(0, 2), here!.slice(2, 4).sort(), here!.slice(4)], [["top", "a"], ["x", "y"], ["b"]])
})

test("A protected task, derived column, ambiguous identity, stale gap or automatic order refuses with a reason", () => {
  const between = { kind: "between", after: "b", before: "a", changeId: "device:1" } as const
  const onto = { kind: "onto", id: "a" } as const
  const locked = { zh: "这条任务已锁定", en: "This task is locked" }
  const lockedResult = planDrop(records, { ...source, mayEdit: () => locked }, view, "x", onto)
  assert.deepEqual(lockedResult, { ok: false, reason: "read-only", field: "parent", says: locked })
  const attempts = [
    lockedResult,
    planDrop(records, source, { ...view, group: "waiting" }, "x", { kind: "group", value: false }),
    planDrop([...records, records[1]!], source, view, "x", onto),
    planDrop(records, source, view, "x", between),
    planDrop(records, source, { ...view, order: [{ field: "title" }] }, "x", between),
    planDrop(records, source, view, "x", { ...between, after: "top" }),
    planDrop(records, source, view, "x", { ...between, before: "gone" }),
    planDrop(records, source, view, "x", { ...between, before: "x" }),
    planDrop(records, source, view, "x", { ...between, after: "x" }),
  ]
  assert.deepEqual(attempts.map(result => result.ok || result.reason), [
    "read-only", "read-only", "ambiguous-id", "no-gap", "sorted", "different-parents", "missing-id", "no-change", "no-change",
  ])
  for (const bad of [
    { kind: "between", after: "a", before: "a", changeId: "c1" },
    { kind: "between", after: null, before: null, changeId: "c1" },
    { kind: "between", after: "a", before: "b", changeId: "" },
  ] as const) {
    assert.throws(() => planDrop(records, source, view, "x", bad), TypeError)
  }
})

test("A protected destination is refused with says and a drop above the first row honors descending manual order", () => {
  const restricted = { zh: "不能移到这个项目", en: "Cannot move to this project" }
  const protectedTarget = planDrop(records, {
    ...source, mayEdit: (_task, field, value) => field === "project" && value === "restricted" ? restricted : true,
  }, view, "x", { kind: "group", value: "restricted" })
  assert.deepEqual(protectedTarget, { ok: false, reason: "read-only", field: "project", says: restricted })
  const descending: RowView = { ...view, order: [{ field: "rank", direction: "desc" }] }
  const move = planDrop(records, source, descending, "x", {
    kind: "between", after: null, before: "b", changeId: "first",
  })
  assert.ok(move.ok)
  const next = records.map(t => t.id === move.id ? { ...t, ...move.set } as Task : t)
  const result = boardRows(next, source, descending)
  assert.deepEqual(result.cells[0]!.rows.map(row => row.id), ["top", "x", "b", "a"])
})

test("With levels off, between drops ignore parents and only set rank and target group fields", () => {
  const flatItems: Task[] = [
    { id: "p1", parent: null, project: "guide", assignees: ["mei"], rank: 1 },
    { id: "p2", parent: null, project: "guide", assignees: ["mei"], rank: 2 },
    { id: "a", parent: "p1", project: "guide", assignees: ["mei"], rank: 3 },
    { id: "b", parent: "p2", project: "guide", assignees: ["mei"], rank: 5 },
    { id: "c", parent: "p1", project: "guide", assignees: ["mei"], rank: 7 },
    { id: "x", parent: null, project: "map", assignees: ["mei"], rank: 6 },
  ]
  const flatView: RowView = { group: "project", levels: false, order: [{ field: "rank" }] }
  const crossParent = planDrop(flatItems, source, flatView, "x", { kind: "between", after: "a", before: "b", changeId: "c1" })
  assert.equal(crossParent.ok, true)
  if (crossParent.ok) {
    assert.equal("parent" in crossParent.set, false)
    assert.equal(crossParent.set.project, "guide")
    assert.equal(typeof crossParent.set.rank, "string")
  }
  const sameParent = planDrop(flatItems, source, flatView, "x", { kind: "between", after: "a", before: "c", changeId: "c2" })
  assert.equal(sameParent.ok, true)
  if (sameParent.ok) {
    assert.equal("parent" in sameParent.set, false)
    assert.equal(sameParent.set.project, "guide")
  }
})

test("Missing ancestor does not refuse drop; equal and impossible rank gaps refuse with no-gap; a rank of zeros has room before it; trailing-zero ranks and different-cells work", () => {
  const orphanItems: Task[] = [
    ...records,
    { id: "orphan", parent: "gone-999", project: "guide", assignees: ["mei"], rank: 5 },
  ]
  const ontoOrphan = planDrop(orphanItems, source, view, "x", { kind: "onto", id: "orphan" })
  assert.deepEqual(ontoOrphan, { ok: true, id: "x", set: { parent: "orphan" } })

  const tiedStrings: Task[] = [
    { id: "s1", parent: null, project: "guide", assignees: ["mei"], rank: "VH1006101" },
    { id: "s2", parent: null, project: "guide", assignees: ["mei"], rank: "VH1006101" },
    { id: "m", parent: null, project: "guide", assignees: ["mei"], rank: "VH1006201" },
  ]
  const tiedRes = planDrop(tiedStrings, source, view, "m", { kind: "between", after: "s1", before: "s2", changeId: "c1" })
  assert.deepEqual(tiedRes, { ok: false, reason: "no-gap" })

  for (const [r1, r2] of [["1", "10"], ["10", "100"]] as const) {
    const tight: Task[] = [
      { id: "n1", parent: null, project: "guide", assignees: ["mei"], rank: r1 },
      { id: "n2", parent: null, project: "guide", assignees: ["mei"], rank: r2 },
      { id: "m", parent: null, project: "guide", assignees: ["mei"], rank: "5" },
    ]
    assert.deepEqual(planDrop(tight, source, view, "m", { kind: "between", after: "n1", before: "n2", changeId: "c1" }), {
      ok: false, reason: "no-gap",
    })
  }
  const beforeZero: Task[] = [
    { id: "z0", parent: null, project: "guide", assignees: ["mei"], rank: "0" },
    { id: "m", parent: null, project: "guide", assignees: ["mei"], rank: "5" },
  ]
  const beforeZeroRes = planDrop(beforeZero, source, view, "m", { kind: "between", after: null, before: "z0", changeId: "c1" })
  assert.ok(beforeZeroRes.ok && String(beforeZeroRes.set.rank) < rankKey("0", "z0"))

  const zeroEnded: Task[] = [
    { id: "z1", parent: null, project: "guide", assignees: ["mei"], rank: "10" },
    { id: "z2", parent: null, project: "guide", assignees: ["mei"], rank: "20" },
    { id: "m", parent: null, project: "guide", assignees: ["mei"], rank: "30" },
  ]
  const zeroRes = planDrop(zeroEnded, source, view, "m", { kind: "between", after: "z1", before: "z2", changeId: "c2" })
  assert.equal(zeroRes.ok, true)
  if (zeroRes.ok) {
    assert.ok(typeof zeroRes.set.rank === "string" && "10" < zeroRes.set.rank && zeroRes.set.rank < "20")
  }

  const diffCells = planDrop(records, source, view, "y", { kind: "between", after: "top", before: "x", changeId: "c3" })
  assert.deepEqual(diffCells, { ok: false, reason: "different-cells" })
})
