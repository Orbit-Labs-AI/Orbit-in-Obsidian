import { strict as assert } from "node:assert"
import { test } from "node:test"
import type { BoardView, Filter, RowSource } from "../../../../src/contracts/board.ts"
import { boardRows } from "../../../../src/modules/board/rows/rows.ts"
import { tally } from "../../../../src/modules/board/rows/tally.ts"

interface Task {
  id: string
  status: string
  project?: string | null
  assignees?: string[]
  acceptor?: string | null
  files?: string[]
  overdue?: boolean
  waits?: boolean
  ready?: boolean
  archived?: boolean
}

const source: RowSource<Task> = {
  id: t => t.id,
  context: { me: "alice", myAgents: ["bot-1"], note: "notes/plan.md" },
  states: {
    done: { status: ["done"] },
    canceled: { status: ["canceled"] },
    archived: { archived: [true] },
  },
  fields: {
    status: {
      read: t => t.status,
      values: [
        { value: "todo", label: "Todo" },
        { value: "in-progress", label: "In progress" },
        { value: "in-review", label: "In review" },
        { value: "done", label: "Done" },
        { value: "canceled", label: "Canceled" },
      ],
    },
    project: {
      read: t => t.project,
      values: [{ value: "book", label: "Book" }, { value: "map", label: "Map" }],
      none: "No project",
    },
    assignees: {
      read: t => t.assignees,
      values: [
        { value: "alice", label: "Alice" },
        { value: "bob", label: "Bob" },
        { value: "bot-1", label: "Bot 1" },
      ],
      none: "Nobody",
      multiple: true,
    },
    acceptor: { read: t => t.acceptor },
    files: { read: t => t.files, multiple: true },
    overdue: { read: t => t.overdue },
    waits: { read: t => t.waits },
    ready: { read: t => t.ready },
    archived: { read: t => t.archived },
  },
}

const tasks: Task[] = [
  { id: "t1", status: "todo", project: "book", assignees: ["alice", "bob"], overdue: true, ready: true, files: ["notes/plan.md"] },
  { id: "t2", status: "in-progress", project: "book", assignees: ["bot-1"], overdue: false, waits: true },
  { id: "t3", status: "in-review", project: "map", assignees: ["bob", "bob"], acceptor: "alice", overdue: true },
  { id: "t4", status: "todo", project: null, assignees: [], overdue: false, ready: true, files: ["notes/plan.md"] },
  { id: "t5", status: "done", project: "book", assignees: ["alice"], overdue: true, files: ["notes/plan.md"] },
  { id: "t6", status: "done", project: "book", assignees: ["bob"], overdue: false },
  { id: "t7", status: "done", project: "map", assignees: ["alice"], overdue: false },
  { id: "t8", status: "canceled", project: "book", assignees: ["alice"], overdue: true },
  { id: "t9", status: "todo", project: "book", assignees: ["alice"], overdue: true, archived: true },
  { id: "t10", status: "todo", project: "extra", assignees: ["carol"], overdue: true },
]

test("tally chip counts agree with boardRows across open, done limits, search, and ref filters", { tags: ["board.filter"] }, () => {
  const chipFilters: Record<string, Readonly<Record<string, Filter>>> = {
    overdue: { overdue: [true] },
    accept: { status: ["in-review"], acceptor: [{ ref: "me" }] },
    waiting: { waits: [true] },
    ready: { ready: [true] },
    agents: { assignees: [{ ref: "my-agents" }] },
    loose: { project: [null] },
    note: { files: [{ ref: "note" }] },
    finished: { status: ["done"] },
    book: { project: ["book"] },
    away: { archived: [true] },
  }
  const chipObjects = Object.fromEntries(Object.entries(chipFilters).map(([k, filters]) => [k, { filters }]))

  for (const view of [
    {},
    { done: 1 },
    { done: "all" },
    { showCanceled: true },
    { filters: { project: ["book"] }, done: 1 },
    { search: "t1" },
    { filters: { status: ["canceled"] } },
    { filters: { project: ["book"], status: ["done"] } },
  ] as BoardView[]) {
    const result = tally(tasks, source, view, { chips: chipFilters })
    const fromObjects = tally(tasks.slice().reverse(), source, view, { chips: chipObjects })
    assert.deepEqual(result, fromObjects)
    for (const [name, filters] of Object.entries(chipFilters)) {
      const expected = boardRows(tasks, source, { ...view, filters: { ...view.filters, ...filters } }).count
      assert.equal(result.chips[name], expected, name + " in " + JSON.stringify(view))
    }
  }
  assert.equal(tally(tasks, source, { filters: { project: ["book"] } }, { chips: { loose: { project: [null] } } }).chips.loose, 1)
  assert.deepEqual(tally(tasks, source, { done: 1 }, { chips: { book: { project: ["book"] }, away: { archived: [true] } } }).chips, { book: 3, away: 1 })
})

test("tally field values report open and overdue in field order, deduplicating multi-values and ignoring only own field filter", { tags: ["board.filter"] }, () => {
  const result = tally(tasks, source, {}, { fields: ["project", "assignees", "status", "missing"] })
  assert.deepEqual(result.values.project, [
    { value: "book", label: "Book", open: 2, overdue: 1 },
    { value: "map", label: "Map", open: 1, overdue: 1 },
    { value: "extra", label: "extra", open: 1, overdue: 1 },
    { value: null, label: "No project", open: 1, overdue: 0 },
  ])
  assert.deepEqual(result.values.assignees, [
    { value: "alice", label: "Alice", open: 1, overdue: 1 },
    { value: "bob", label: "Bob", open: 2, overdue: 2 },
    { value: "bot-1", label: "Bot 1", open: 1, overdue: 0 },
    { value: "carol", label: "carol", open: 1, overdue: 1 },
    { value: null, label: "Nobody", open: 1, overdue: 0 },
  ])
  assert.deepEqual(result.values.status, [
    { value: "todo", label: "Todo", open: 3, overdue: 2 },
    { value: "in-progress", label: "In progress", open: 1, overdue: 0 },
    { value: "in-review", label: "In review", open: 1, overdue: 1 },
    { value: "done", label: "Done", open: 0, overdue: 0 },
    { value: "canceled", label: "Canceled", open: 0, overdue: 0 },
  ])
  assert.deepEqual(result.values.missing, [])

  const filteredByProject = tally(tasks, source, { filters: { project: ["book"] } }, { fields: ["project", "assignees"] })
  assert.deepEqual(filteredByProject.values.project, result.values.project)
  assert.deepEqual(filteredByProject.values.assignees, [
    { value: "alice", label: "Alice", open: 1, overdue: 1 },
    { value: "bob", label: "Bob", open: 1, overdue: 1 },
    { value: "bot-1", label: "Bot 1", open: 1, overdue: 0 },
    { value: null, label: "Nobody", open: 0, overdue: 0 },
  ])

  const reversed = tally(tasks.slice().reverse(), source, {}, { fields: ["project", "assignees", "status"] })
  assert.deepEqual(reversed.values, {
    project: result.values.project,
    assignees: result.values.assignees,
    status: result.values.status,
  })
})
