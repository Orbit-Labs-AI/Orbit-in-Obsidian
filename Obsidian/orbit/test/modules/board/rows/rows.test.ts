import { strict as assert } from "node:assert"
import { test } from "node:test"
import { boardRows, type RowView } from "../../../../src/modules/board/rows/rows.ts"
import type { RowSource } from "../../../../src/contracts/board.ts"

interface Task {
  id: string
  parent?: string
  status: string
  project?: string
  estimate: number
  waiting?: boolean
  files?: string[]
}

const source: RowSource<Task> = {
  id: task => task.id,
  parent: task => task.parent,
  fields: {
    status: {
      read: task => task.status,
      values: ["open", "waiting", "done"].map(value => ({ value, label: value })),
    },
    project: { read: task => task.project, none: "No project" },
    estimate: { read: task => task.estimate, sum: true },
    waiting: { read: task => task.waiting },
    files: { read: task => task.files },
  },
  states: { done: { status: ["done"] }, canceled: { status: ["canceled"] }, archived: { status: ["archived"] } },
  match: (task, search) => task.id === search || (search === "ren" && task.id === "人"),
}

const tasks: Task[] = [
  { id: "guide", status: "open", project: "book", estimate: 8 },
  { id: "photos", parent: "guide", status: "waiting", project: "book", estimate: 3 },
  { id: "人", parent: "photos", status: "waiting", project: "book", estimate: 2, waiting: true, files: ["a", "b"] },
  { id: "map", parent: "guide", status: "open", project: "book", estimate: 5 },
  { id: "other", status: "done", estimate: 9 },
]

test("A part stands in its own cell, its parents travel as context and each thing counts once", () => {
  const view: RowView = { group: "project", swimlane: "status", order: [{ field: "estimate" }] }
  const result = boardRows(tasks, source, view)
  assert.deepEqual(result.rows.map(row => row.kind === "item" ? [row.id, row.level, row.context] : row.label), [
    "book", "open", ["guide", 0, false], ["map", 1, false],
    "waiting", ["guide", 0, true], ["photos", 1, false], ["人", 2, false],
  ])
  assert.deepEqual(result.groups.map(g => [g.label, g.count, g.sums.estimate]), [["book", 4, 18], ["No project", 0, 0]])
  assert.deepEqual(result.swimlanes.map(l => [l.value, l.count, l.empty]), [["open", 2, false], ["waiting", 2, false], ["done", 0, true]])
  const [open, waiting] = result.cells
  assert.deepEqual(open!.rows[0]!.elsewhere, [{ id: "photos", group: "book", swimlane: "waiting" }])
  assert.deepEqual(waiting!.rows[2]!.path, ["guide", "photos"])
  assert.deepEqual(waiting!.cards.map(c => [c.row.id, c.parts.map(p => p.id)]), [["photos", ["人"]]])
  assert.ok(waiting!.cards[0]!.row === result.rows[6])
  assert.equal(result.hidden.done, 1)
})

test("Waiting, no parent and of this page are ordinary filters; a hidden parent gives context, not another match", () => {
  const result = boardRows(tasks, source, {
    filters: { files: ["b"], waiting: [true] }, search: "ren",
  })
  assert.deepEqual(result.cells[0]!.rows.map(r => [r.id, r.context]), [["guide", true], ["photos", true], ["人", false]])
  assert.equal(result.count, 1)
  const roots = boardRows(tasks, source, { filters: { parent: [null] }, done: "all" })
  assert.deepEqual(roots.cells[0]!.rows.map(row => row.id), ["guide", "other"])
})

test("Inclusive ranges on dates or numbers and everything but a named value work in notes and on the board", () => {
  const result = boardRows(tasks, { ...source, fields: {
    ...source.fields, due: { read: task => task.id === "map" ? "2027-01-03" : undefined },
  } }, { filters: {
    status: { not: ["waiting"] }, estimate: { from: 5 }, due: { from: "2026-12-29", to: "2027-01-03" },
  } })
  assert.deepEqual(result.cells[0]!.rows.map(r => r.id), ["guide", "map"])
  assert.equal(result.count, 1)
})

test("A matching descendant keeps five levels; sorting never drags a whole branch below one of its parts", () => {
  const deep: Task[] = Array.from({ length: 6 }, (_, i) => ({
    id: String(i), status: "open", parent: i ? String(i - 1) : "", estimate: 6 - i,
  }))
  const tree = boardRows(deep.slice().reverse(), source, { order: [{ field: "estimate" }] })
  assert.deepEqual(tree.cells[0]!.rows.map(r => r.level), [0, 1, 2, 3, 4, 5])
  const flat = boardRows(deep, source, { search: "5", levels: false })
  assert.deepEqual(flat.cells[0]!.rows.map(r => [r.id, r.level, r.path]), [["5", 0, ["0", "1", "2", "3", "4"]]])
})

test("The first failing filter accounts for each hidden thing, including a filter the source does not know", () => {
  const missing = boardRows(tasks, source, { filters: { permission: [true], project: ["book"] } })
  assert.deepEqual(missing.issues, [{ kind: "unknown-field", field: "permission" }])
  assert.equal(missing.hidden.filters.permission, 5)
  assert.equal(missing.count, 0)
  const result = boardRows(tasks, source, { filters: { files: { not: ["a"] }, parent: [null] } })
  assert.deepEqual(result.hidden, { done: 1, canceled: 0, archived: 0, search: 0, filters: { files: 1, parent: 2 }, collapsed: 0 })
})

test("Closed work stays out of the way until requested or selected by status; the count limit follows the chosen order", () => {
  const records = ["done", "done", "canceled", "archived"].map((status, i) => ({ id: String(i), status, estimate: i }))
  const some = boardRows(records, source, { done: 1, order: [{ field: "estimate", direction: "desc" }] })
  assert.deepEqual(some.cells[0]!.rows.map(r => r.id), ["1"])
  assert.deepEqual(some.hidden, { done: 1, canceled: 1, archived: 1, search: 0, filters: {}, collapsed: 0 })
  const all = boardRows(records, source, { filters: { status: ["done", "canceled", "archived"] } })
  assert.equal(all.count, 4)
})

test("Missing parents, cycles and duplicate IDs cannot hide a thing, even after grouping", () => {
  const records = [["a", "b"], ["b", "a"], ["c", "c"], ["x", "gone"], ["y", "x"], ["d", ""], ["d", ""], ["e", "d"]]
    .map(([id, parent]) => ({ id: id!, parent: parent!, status: "unknown", estimate: 1 }))
  const result = boardRows(records, source, { group: "status" })
  assert.equal(result.count, records.length)
  assert.equal(new Set(result.rows.map(r => r.key)).size, records.length + 1)
  assert.deepEqual(result.issues.map(i => i.kind).sort(), ["ambiguous-parent", "cycle", "cycle", "cycle", "duplicate-id", "missing-parent"])
  assert.equal(result.groups.at(-1)!.value, "unknown")
})

test("Collapsing a branch hides just its cell's descendants; collapsing a group does not change counts and sums", () => {
  const view: RowView = { group: "status" }
  const initial = boardRows(tasks, source, view)
  const collapsed = { [initial.cells[0]!.rows[0]!.key]: true }
  const result = boardRows(tasks, source, { ...view, collapsed }, initial)
  assert.deepEqual(result.cells.map(c => c.rows.map(r => r.id)), [["guide"], ["guide", "photos", "人"]])
  assert.equal(result.hidden.collapsed, 1)
  collapsed[result.groups[1]!.key] = true
  const closed = boardRows(tasks, source, { ...view, collapsed }, result)
  assert.equal(closed.hidden.collapsed, 3)
  assert.equal(closed.count, 4)
  assert.equal(closed.sums.estimate, 18)
})

test("When just one thing changes, the table reuses every unchanged row; the cards point to those very rows", () => {
  const view: RowView = { group: "status" }
  const first = boardRows(tasks, source, view)
  const changed = tasks.map(task => task.id === "人" ? { ...task, waiting: false } : task)
  const second = boardRows(changed, source, view, first)
  assert.deepEqual(second.rows.filter((r, index) => r !== first.rows[index]).map(r => r.kind === "item" && r.id), ["人"])
  assert.ok(second.cells[1]!.cards[0]!.parts[0] === second.rows.at(-1))
})

test("A part returning across columns stays under the nearest matching ancestor in table order", () => {
  const records = tasks.map(task => task.id === "人" ? { ...task, status: "open" } : task)
  const result = boardRows(records, source, { group: "status" })
  assert.deepEqual(result.cells[0]!.cards.map(card => [card.row.id, card.parts.map(p => p.id)]), [
    ["guide", ["map", "人"]],
  ])
})

test("Reordering flat rows keeps unchanged rows by key, not by index, even with punctuation in IDs", () => {
  const records = ["item:0:x", "x", "context:⟨,⟩"].map((id, estimate) => ({ id, estimate, status: "open" }))
  const first = boardRows(records, source, { order: [{ field: "estimate", direction: "asc" }] })
  const next = boardRows(records, source, { order: [{ field: "estimate", direction: "desc" }] }, first)
  assert.ok(first.rows.every((row, i) => row === next.rows.at(-1 - i)))
})

test("A saved note filter cannot expand a list when its context is unavailable, even for an exclusion", () => {
  const view: RowView = { filters: { files: { not: [{ ref: "note" }] } } }
  const unavailable = boardRows(tasks, source, view)
  assert.equal(unavailable.count, 0)
  assert.deepEqual(unavailable.issues, [{ kind: "unresolved-filter", field: "files", ref: "note" }])
  assert.equal(unavailable.hidden.filters.files, 5)
  const available = boardRows(tasks, { ...source, context: { note: "a" } }, view)
  assert.equal(available.count, 3)
})

test("A parent declaration gives human labels and unparented rows keep the source's name for none", () => {
  const declared: RowSource<Task> = {
    ...source,
    fields: { ...source.fields, parent: {
      read: task => task.parent, values: [{ value: "guide", label: "Field guide" }], none: "Top level",
    } },
  }
  const result = boardRows(tasks, declared, { group: "parent" })
  assert.deepEqual(result.groups.map(g => [g.label, g.count]), [["Field guide", 2], ["photos", 1], ["Top level", 1]])
})

test("Reloading plain data after an edit does not redraw unaffected records or conceal nested field edits", () => {
  const view: RowView = { group: "status" }
  const first = boardRows(tasks, source, view)
  const copy = structuredClone(tasks)
  copy[2]!.files!.push("c")
  const next = boardRows(copy, source, view, first)
  const changed = next.rows.filter((r, i) => first.rows[i] !== r)
  assert.equal(changed.length, 1)
  assert.ok(changed[0]?.kind === "item" && changed[0].id === "人")
})

test("Archived and closed states come from the source, never hardcoded literals; explicit filters unlock them", () => {
  interface RecordItem { id: string; status: string; archived: boolean }
  const items: RecordItem[] = [
    { id: "o1", status: "open", archived: false },
    { id: "d1", status: "closed", archived: false },
    { id: "c1", status: "dropped", archived: false },
    { id: "a1", status: "closed", archived: true },
  ]
  const declared: RowSource<RecordItem> = {
    id: r => r.id,
    fields: {
      status: { read: r => r.status },
      archived: { read: r => r.archived },
    },
    states: {
      done: { status: ["closed"] },
      canceled: { status: ["dropped"] },
      archived: { archived: [true] },
    },
  }
  const initial = boardRows(items, declared, {})
  assert.deepEqual(initial.cells[0]!.rows.map(r => r.id), ["o1"])
  assert.equal(initial.hidden.done, 1)
  assert.equal(initial.hidden.canceled, 1)
  assert.equal(initial.hidden.archived, 1)

  const onlyArchived = boardRows(items, declared, { filters: { archived: [true] } })
  assert.deepEqual(onlyArchived.cells[0]!.rows.map(r => r.id), ["a1"])
  assert.equal(onlyArchived.hidden.archived, 0)

  const onlyClosed = boardRows(items, declared, { filters: { status: ["closed"] } })
  assert.deepEqual(onlyClosed.cells[0]!.rows.map(r => r.id), ["d1"])
  assert.equal(onlyClosed.hidden.done, 0)
  assert.equal(onlyClosed.hidden.archived, 1)

  const statusArchived: RowSource<{ id: string; status: string }> = {
    id: r => r.id,
    fields: { status: { read: r => r.status } },
    states: { done: { status: ["done"] }, archived: { status: ["archived"] } },
  }
  assert.deepEqual(
    boardRows([{ id: "a", status: "archived" }, { id: "b", status: "todo" }], statusArchived, { filters: { status: ["archived"] } }).cells[0]!.rows.map(r => r.id),
    ["a"],
  )

  const excluded = boardRows(items, declared, { filters: { status: { not: ["open"] } } })
  assert.equal(excluded.count, 0)
  assert.equal(excluded.hidden.done, 1)
  assert.equal(excluded.hidden.canceled, 1)
  assert.equal(excluded.hidden.archived, 1)

  const plainSource: RowSource<RecordItem> = {
    id: r => r.id,
    fields: { status: { read: r => r.status }, archived: { read: r => r.archived } },
  }
  const plain = boardRows([
    { id: "x1", status: "done", archived: false },
    { id: "x2", status: "archived", archived: true },
  ], plainSource, {})
  assert.equal(plain.count, 2)
})

test("Input order never leaks: empty order sorts by id, duplicate IDs tie-break by content, issues have fixed order", () => {
  const items: Task[] = [
    { id: "z", status: "done", estimate: 1 },
    { id: "a", status: "done", estimate: 1 },
    { id: "dup", status: "open", estimate: 2, project: "beta" },
    { id: "dup", status: "open", estimate: 2, project: "alpha" },
    { id: "dup2", status: "open", estimate: 2, project: "delta" },
    { id: "dup2", status: "open", estimate: 2, project: "gamma" },
    { id: "cy2", parent: "cy1", status: "open", estimate: 1 },
    { id: "cy1", parent: "cy2", status: "open", estimate: 1 },
    { id: "orph", parent: "missing", status: "open", estimate: 1 },
    { id: "amb", parent: "dup", status: "open", estimate: 1 },
  ]
  const reversed = items.slice().reverse()
  const view: RowView = { done: 1 }
  const left = boardRows(items, source, view)
  const right = boardRows(reversed, source, view)
  assert.deepEqual(left.rows.map(r => r.kind === "item" ? [r.key, r.item.project ?? null] : r.key),
    right.rows.map(r => r.kind === "item" ? [r.key, r.item.project ?? null] : r.key))
  assert.deepEqual(left.issues, right.issues)
  const sortedView: RowView = { order: [{ field: "estimate" }] }
  const leftSorted = boardRows(items, source, sortedView)
  const rightSorted = boardRows(reversed, source, sortedView)
  assert.deepEqual(leftSorted.rows.map(r => r.kind === "item" ? [r.key, r.item.project ?? null] : r.key),
    rightSorted.rows.map(r => r.kind === "item" ? [r.key, r.item.project ?? null] : r.key))
  assert.deepEqual(leftSorted.issues, rightSorted.issues)
})

test("With levels off, elsewhere stays empty; sibling context splits cards; head reuse checks sums", () => {
  const flat = boardRows(tasks, source, { group: "status", levels: false })
  const flatGuide = flat.cells.flatMap(c => c.rows).find(r => r.id === "guide")!
  assert.deepEqual(flatGuide.children, [])
  assert.deepEqual(flatGuide.elsewhere, [])

  const splitTasks: Task[] = [
    { id: "a", status: "open", estimate: 1 },
    { id: "b", status: "waiting", estimate: 2 },
    { id: "b1", parent: "b", status: "open", estimate: 3 },
  ]
  const split = boardRows(splitTasks, source, { group: "status" })
  assert.deepEqual(split.cells[0]!.cards.map(c => [c.row.id, c.parts.map(p => p.id)]), [
    ["a", []],
    ["b1", []],
  ])

  const first = boardRows(tasks, source, { group: "status" })
  const reEstimated = tasks.map(t => t.id === "map" ? { ...t, estimate: 50 } : t)
  const second = boardRows(reEstimated, source, { group: "status" }, first)
  assert.notEqual(second.groups[0], first.groups[0])
  assert.equal(second.groups[0]!.sums.estimate, 58)
  assert.equal(second.groups[1], first.groups[1])
})

test("With finished declared, view.done picks the latest-finished items regardless of view order and never leaks input order", () => {
  interface TimedTask { id: string; status: string; estimate: number; finished?: string | null }
  const timedSource: RowSource<TimedTask> = {
    id: t => t.id,
    states: { done: { status: ["done"] }, canceled: { status: ["canceled"] } },
    finished: "finished",
    fields: {
      status: { read: t => t.status },
      estimate: { read: t => t.estimate, sum: true },
      finished: { read: t => t.finished },
    },
  }
  const records: TimedTask[] = [
    { id: "open1", status: "open", estimate: 10 },
    { id: "old", status: "done", estimate: 1, finished: "2026-12-01" },
    { id: "mid", status: "done", estimate: 2, finished: "2026-12-15" },
    { id: "newest", status: "done", estimate: 50, finished: "2026-12-28" },
    { id: "recent", status: "done", estimate: 30, finished: "2026-12-25" },
    { id: "undated", status: "done", estimate: 0, finished: null },
  ]
  const view: RowView = { done: 2, order: [{ field: "estimate", direction: "asc" }] }
  const forward = boardRows(records, timedSource, view)
  const backward = boardRows(records.slice().reverse(), timedSource, view)
  assert.deepEqual(forward.cells[0]!.rows.map(r => r.id), ["open1", "recent", "newest"])
  assert.deepEqual(backward.cells[0]!.rows.map(r => r.id), ["open1", "recent", "newest"])
  assert.equal(forward.hidden.done, 3)

  const tied: TimedTask[] = [
    { id: "b", status: "done", estimate: 5, finished: "2026-12-20" },
    { id: "a", status: "done", estimate: 5, finished: "2026-12-20" },
    { id: "c", status: "done", estimate: 1, finished: null },
  ]
  const tieF = boardRows(tied, timedSource, { done: 1 })
  const tieR = boardRows(tied.slice().reverse(), timedSource, { done: 1 })
  assert.deepEqual(tieF.cells[0]!.rows.map(r => r.id), ["a"])
  assert.deepEqual(tieR.cells[0]!.rows.map(r => r.id), ["a"])

  const allByFilter = boardRows(records, timedSource, { done: 1, filters: { status: ["done"] } })
  assert.equal(allByFilter.count, 5)
  assert.equal(allByFilter.hidden.done, 0)
})

test("Every head, cell and total carry all and done beside count, including done left out by view.done alone", { tags: ["board.progress"] }, () => {
  interface Item { id: string; project: string; status: string; finished?: string }
  const src: RowSource<Item> = {
    id: x => x.id,
    states: { done: { status: ["done"] }, canceled: { status: ["canceled"] }, archived: { status: ["archived"] } },
    finished: "finished",
    fields: {
      project: { read: x => x.project, values: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }] },
      status: { read: x => x.status, values: [{ value: "todo", label: "Todo" }, { value: "done", label: "Done" }, { value: "canceled", label: "Canceled" }] },
      finished: { read: x => x.finished },
    },
  }
  const items: Item[] = [
    ...Array.from({ length: 33 }, (_, i) => ({ id: "o" + i, project: "a", status: "todo" })),
    ...Array.from({ length: 33 }, (_, i) => ({ id: "d" + i, project: "a", status: "done", finished: "2026-12-" + String(1 + (i % 28)).padStart(2, "0") })),
    { id: "c1", project: "a", status: "canceled" },
    { id: "ar1", project: "a", status: "archived" },
    { id: "b1", project: "b", status: "done", finished: "2026-12-20" },
  ]

  const zero = boardRows(items, src, { group: "project", done: 0 })
  assert.deepEqual([zero.count, zero.all, zero.done], [33, 67, 34])
  assert.deepEqual(zero.groups.map(g => [g.value, g.count, g.all, g.done, g.empty]), [
    ["a", 33, 66, 33, false],
    ["b", 0, 1, 1, true],
  ])
  assert.deepEqual(zero.cells.map(c => [c.group, c.count, c.all, c.done]), [["a", 33, 66, 33]])

  const twenty = boardRows(items, src, { group: "project", done: 20 })
  assert.deepEqual([twenty.count, twenty.all, twenty.done], [53, 67, 34])
  assert.equal(twenty.hidden.done, 14)
  assert.deepEqual(twenty.groups.map(g => [g.value, g.count, g.all, g.done]), [
    ["a", 52, 66, 33],
    ["b", 1, 1, 1],
  ])

  const byStatus = boardRows(items, src, { group: "status", done: 0 })
  assert.deepEqual(byStatus.groups.map(g => [g.value, g.count, g.all, g.done, g.empty]), [
    ["todo", 33, 33, 0, false],
    ["done", 0, 34, 34, true],
    ["canceled", 0, 0, 0, true],
  ])

  const filteredOut = boardRows(items, src, { group: "project", filters: { status: ["todo"] }, done: 0 })
  assert.deepEqual([filteredOut.count, filteredOut.all, filteredOut.done], [33, 33, 0])

  const withCanceled = boardRows(items, src, { group: "project", showCanceled: true, done: 0 })
  assert.deepEqual([withCanceled.count, withCanceled.all, withCanceled.done], [34, 67, 34])

  const bands = boardRows(items, src, { group: "status", swimlane: "project", done: 0 })
  assert.deepEqual(bands.swimlanes.map(g => [g.value, g.count, g.all, g.done]), [["a", 33, 66, 33], ["b", 0, 1, 1]])

  const reopened = boardRows(items.map(x => x.id === "b1" ? { ...x, status: "todo" } : x), src, { group: "project", done: "all" }, boardRows(items, src, { group: "project", done: "all" }))
  assert.deepEqual([reopened.groups[1]!.all, reopened.groups[1]!.done], [1, 0])

  const beforeReuse = boardRows(items, src, { group: "project", done: 0 })
  const moreDone = [...items, { id: "d-extra", project: "a", status: "done", finished: "2026-12-29" }]
  const afterReuse = boardRows(moreDone, src, { group: "project", done: 0 }, beforeReuse)
  assert.notEqual(afterReuse.groups[0], beforeReuse.groups[0])
  assert.deepEqual([afterReuse.groups[0]!.count, afterReuse.groups[0]!.all, afterReuse.groups[0]!.done], [33, 67, 34])
  assert.equal(afterReuse.groups[1], beforeReuse.groups[1])
})

test("Non-finite numbers count as nothing in sorting, grouping, filtering, and sums without leaking input order", () => {
  interface Dated { id: string; created: number }
  const datedSource: RowSource<Dated> = {
    id: d => d.id,
    fields: {
      created: { read: d => d.created, none: "Undated", sum: true },
    },
  }
  const records: Dated[] = [
    { id: "b", created: Date.parse("2026-10-02") },
    { id: "a", created: Date.parse("") },
    { id: "c", created: Date.parse("2026-10-01") },
    { id: "d", created: Infinity },
    { id: "e", created: -Infinity },
  ]
  const asc = boardRows(records, datedSource, { order: [{ field: "created", direction: "asc" }] })
  const ascRev = boardRows(records.slice().reverse(), datedSource, { order: [{ field: "created", direction: "asc" }] })
  assert.deepEqual(asc.cells[0]!.rows.map(r => r.id), ["c", "b", "a", "d", "e"])
  assert.deepEqual(ascRev.cells[0]!.rows.map(r => r.id), ["c", "b", "a", "d", "e"])
  const desc = boardRows(records, datedSource, { order: [{ field: "created", direction: "desc" }] })
  assert.deepEqual(desc.cells[0]!.rows.map(r => r.id), ["b", "c", "a", "d", "e"])
  assert.equal(asc.sums.created, Date.parse("2026-10-01") + Date.parse("2026-10-02"))

  const grouped = boardRows(records, datedSource, { group: "created" })
  assert.equal(grouped.groups.at(-1)!.value, null)
  assert.equal(grouped.groups.at(-1)!.label, "Undated")
  assert.equal(grouped.groups.at(-1)!.count, 3)

  const missingOnly = boardRows(records, datedSource, { filters: { created: [null] } })
  assert.deepEqual(missingOnly.cells[0]!.rows.map(r => r.id), ["a", "d", "e"])
})

test("Duplicate IDs are told apart by parent and declared fields alone, never walking cyclic object graphs", () => {
  interface Linked { id: string; parent: string | null; title: string; links: Linked[]; secret: string }
  const hub: Linked[] = Array.from({ length: 24 }, (_, i) => ({
    id: i < 2 ? "dup" : "n" + i,
    parent: null,
    title: i === 0 ? "second" : i === 1 ? "first" : "node-" + i,
    links: [],
    secret: i === 0 ? "z" : "a",
  }))
  for (const node of hub) node.links = hub.slice(0, 6)
  const linkedSource: RowSource<Linked> = {
    id: x => x.id,
    parent: x => x.parent,
    fields: { title: { read: x => x.title } },
  }
  const start = performance.now()
  const forward = boardRows(hub, linkedSource, {})
  const backward = boardRows(hub.slice().reverse(), linkedSource, {})
  const elapsed = performance.now() - start
  assert.ok(elapsed < 100, "Expected fast duplicate tie-break without graph traversal, took " + elapsed.toFixed(1) + " ms")
  const titles = (res: typeof forward) => res.cells[0]!.rows.filter(r => r.id === "dup").map(r => [r.key, r.item.title])
  assert.deepEqual(titles(forward), [["item:0:dup", "first"], ["item:1:dup", "second"]])
  assert.deepEqual(titles(backward), [["item:0:dup", "first"], ["item:1:dup", "second"]])

  const parentDiff: Linked[] = [
    { id: "dup", parent: "p2", title: "same", links: [], secret: "a" },
    { id: "dup", parent: "p1", title: "same", links: [], secret: "z" },
  ]
  const byParent = boardRows(parentDiff, linkedSource, {})
  assert.deepEqual(byParent.cells[0]!.rows.map(r => [r.key, r.item.parent]), [["item:0:dup", "p1"], ["item:1:dup", "p2"]])
})

test("Of tasks finished on the same day the same ones are shown, whatever the order of the view", () => {
  interface Item { id: string; status: string; finished: string }
  const src: RowSource<Item> = {
    id: x => x.id, finished: "finished", states: { done: { status: ["done"] } },
    fields: { status: { read: x => x.status }, finished: { read: x => x.finished }, title: { read: x => x.id } },
  }
  const items = Array.from({ length: 30 }, (_, i): Item => ({ id: "d" + String(i).padStart(2, "0"), status: "done", finished: i < 8 ? "2026-12-20" : "2026-12-12" }))
  const shown = (direction: "asc" | "desc") => boardRows(items, src, { done: 20, order: [{ field: "title", direction }] }).rows.map(row => row.kind === "item" ? row.id : "").sort()
  assert.deepEqual(shown("asc"), shown("desc"))
  assert.deepEqual(shown("asc"), items.slice(0, 20).map(x => x.id))
})
