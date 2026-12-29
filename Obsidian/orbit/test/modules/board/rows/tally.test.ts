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

test("the number at a value of a field is what a press on it shows, whatever the view shows of closed ones, in the order of the field", { tags: ["board.filter"] }, () => {
  const values = (view: BoardView, items = tasks) => tally(items, source, view, { fields: ["project", "assignees", "status", "missing"] }).values
  assert.deepEqual(values({}).project, [{ value: "book", label: "Book", count: 2 }, { value: "map", label: "Map", count: 1 }, { value: "extra", label: "extra", count: 1 }, { value: null, label: "No project", count: 1 }])
  assert.deepEqual(values({}).missing, [])
  assert.deepEqual(values({}, tasks.slice().reverse()), values({}))
  for (const view of [{}, { done: "all" }, { done: 1 }, { showCanceled: true }, { done: "all", showCanceled: true, showArchived: true }, { filters: { project: ["book"] } }, { filters: { status: ["done"] } }, { filters: { overdue: [true] }, done: "all" }] as BoardView[]) {
    for (const [field, found] of Object.entries(values(view))) for (const { value, count } of found) {
      assert.equal(count, boardRows(tasks, source, { ...view, filters: { ...view.filters, [field]: [value] } }).count, `${field} ${String(value)} in ${JSON.stringify(view)}`)
    }
  }
})
