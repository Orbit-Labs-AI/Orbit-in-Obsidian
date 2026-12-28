import { strict as assert } from "node:assert"
import { test } from "node:test"
import { readView, migrateView } from "../../../../src/modules/board/rows/view.ts"
import { boardRows } from "../../../../src/modules/board/rows/rows.ts"

test("A view written by an agent round-trips through JSON without version, keeping unknown fields and future order options", () => {
  const view = {
    search: "手册", group: "project", swimlane: "status", levels: false, done: 7, checkboxes: "marked" as const, density: "compact" as const,
    filters: { priority: { not: ["low"] }, due: { to: "2027-01-03" }, waiting: [true], future: [null] },
    order: [{ field: "rank", experimental: 42 }], extra: { "中文": [false, 3] },
  }
  assert.deepEqual(JSON.parse(JSON.stringify(readView(view))), view)
  assert.equal("version" in readView(view), false)
  for (const change of [
    { done: -1 }, { order: [{}] }, { filters: { priority: "not" } }, { filters: { due: {} } },
    { checkboxes: "invalid" }, { density: "wide" },
  ]) {
    assert.throws(() => readView({ ...view, ...change }), TypeError)
  }
})

test("Dev.23 saved task views keep query, member, cycle, newline choices, order, name and unknown fields", () => {
  const saved = {
    name: "本周", groupBy: "assignee", sortBy: "due", extra: 2,
    filters: { status: "todo\nin-progress", assignee: "bob", label: "a\nb", query: " q ", cycle: "周", project: "", addedByAnotherDevice: ["beta"] },
  }
  const view = migrateView({ saved })
  assert.equal("version" in view, false)
  assert.equal(view.name, "本周")
  assert.equal(view.extra, 2)
  assert.equal(view.search, " q ")
  assert.equal(view.group, "assignees")
  assert.deepEqual(view.order, [{ field: "due", direction: "asc" }])
  assert.deepEqual(view.filters, {
    status: ["todo", "in-progress"], assignees: ["bob"], tags: ["a", "b"], cycle: ["周"], addedByAnotherDevice: ["beta"],
  })
  assert.deepEqual(migrateView({ saved: { id: "view-1", values: saved } }).filters, view.filters)
  assert.deepEqual(migrateView({ saved: { filters: { assignee: "@me" } } }).filters, { concerns: [{ ref: "me" }] })
})

test("This visit wins over this account's device choices, then team defaults, per fold and option", () => {
  const team = {
    density: "comfortable", layout: "board", sorts: { tasks: "priority", decisions: "deadline" },
    directions: { tasks: "desc" }, fields: ["due", "project", "newField"], groupBy: "project",
    showDone: true, showSecondary: true, archivedOpen: true, includeBroadcast: false,
    postsKind: "document", postsStatus: "resolved",
  }
  const device = { v: 1, tabs: {
    tasks: { density: "compact", folded: { "project:kit:1": true, "children:abc": true }, filters: { due: ["week", "today"], assignees: ["@unassigned"] } },
    decisions: { folded: { "decisions:archived": true } },
  } }
  const view = migrateView({ team, device, visit: { density: "comfortable", folded: { "children:abc": false } } })
  assert.equal("version" in view, false)
  assert.equal(view.density, "comfortable")
  assert.equal(view.layout, "board")
  assert.deepEqual(view.order, [{ field: "priority", direction: "desc" }])
  assert.deepEqual(view.fields, team.fields)
  assert.deepEqual(view.filters, { due: { ref: "next-days", days: 8 }, assignees: [null] })
  assert.equal(view.done, "all")
  assert.equal(view.showCanceled, true)
  const result = boardRows(["abc", "child"], {
    id: item => item, parent: item => item === "child" ? "abc" : null,
    fields: { project: { read: () => "kit:1" } },
  }, { ...view, filters: {}, order: [] })
  assert.equal(result.hidden.collapsed, 2)
  assert.equal("folded" in view, false)
  const decisions = migrateView({ team, device, visit: { folded: { "decisions:archived": false } } }, "decisions")
  assert.equal(decisions.collapsed?.["decisions:archived"], false)
  assert.equal(migrateView({ team, device }, "decisions").collapsed?.["decisions:archived"], true)
  assert.equal(migrateView({ team }, "decisions").collapsed?.["decisions:archived"], false)
  assert.equal(migrateView({}, "decisions").collapsed?.["decisions:archived"], true)
  assert.equal(migrateView({ team }, "mentions").broadcast, false)
  assert.equal(migrateView({ team }, "posts").state, "resolved")
  assert.deepEqual(migrateView({ team }, "posts").filters, { kind: ["document"] })
})

test("Fresh tasks start in list order with no completed work; explicit saved choices survive an upgrade", () => {
  const fresh = migrateView()
  assert.equal(fresh.group, "status")
  assert.equal(fresh.layout, "list")
  assert.equal(fresh.done, 0)
  assert.deepEqual(fresh.order, [{ field: "created", direction: "desc" }])
  assert.equal(migrateView({ saved: { groupBy: "none", showDone: true } }).group, null)
  assert.equal(migrateView({ saved: { groupBy: "none", showDone: true } }).done, "all")
})

test("A visit overrides the saved sort and preserves new options on a dev.23 tab without renaming its fields twice", () => {
  const view = migrateView({
    team: { sorts: { tasks: "rank" } },
    device: { v: 1, tabs: { tasks: { fields: ["labels", "priority"], experimental: { pinned: true } } } },
    saved: { values: { sortBy: "due", name: "Desk", filters: { label: "maps" } } },
    visit: { sort: "title" },
  })
  assert.deepEqual(view.order, [{ field: "title", direction: "asc" }])
  assert.deepEqual(view.fields, ["tags", "priority"])
  assert.deepEqual(view.experimental, { pinned: true })
  assert.deepEqual(readView(view).filters, { tags: ["maps"] })
})

test("Dev.23 picker intervals become repeats; arbitrary text becomes a tag without losing an independent label constraint", () => {
  assert.deepEqual(migrateView({ saved: { filters: { cycle: "weekly\nevery 3 months" } } }).filters, { repeat: ["weekly", "every 3 months"] })
  assert.deepEqual(migrateView({ saved: { filters: { cycle: "Spring edition" } } }).filters, { tags: ["Spring edition"] })
  assert.deepEqual(migrateView({ saved: { filters: { cycle: "Spring edition", label: "Blue" } } }).filters, {
    tags: ["Blue"], cycle: ["Spring edition"],
  })
})

test("Legacy due filters use current facts and calendar names; dev.23 included today and the following seven days", () => {
  const due = (...names: string[]) => migrateView({ saved: { filters: { due: names } } }).filters
  assert.deepEqual(due("today"), { due: { ref: "today" } })
  assert.deepEqual(due("week"), { due: { ref: "next-days", days: 8 } })
  assert.deepEqual(due("none"), { due: [null] })
  assert.deepEqual(due("overdue"), { overdue: [true] })
  assert.deepEqual(due("today", "none"), { dueWindow: ["today", "none"] })
})

test("migrateView repairs null groupBy, undefined overrides, empty sortBy, label+labels merging and @involved", () => {
  assert.equal(migrateView({ saved: { groupBy: null } }).group, null)
  assert.equal(migrateView({ saved: { groupBy: "" } }).group, null)
  assert.deepEqual(migrateView({ saved: { sortBy: "" } }).order, [{ field: "created", direction: "desc" }])

  const layered = migrateView({
    team: { sorts: { tasks: "due" }, groupBy: "project", density: "compact" },
    visit: { sort: undefined, groupBy: undefined, density: undefined },
  })
  assert.deepEqual(layered.order, [{ field: "due", direction: "asc" }])
  assert.equal(layered.group, "project")
  assert.equal(layered.density, "compact")

  assert.deepEqual(migrateView({ saved: { filters: { label: "a\nb", labels: ["b", "c"] } } }).filters, { tags: ["a", "b", "c"] })

  const involvedView = migrateView({ saved: { filters: { assignee: "@involved" } } })
  assert.deepEqual(involvedView.filters, { involved: [{ ref: "me" }] })
  assert.equal(JSON.stringify(involvedView).includes("@involved"), false)

  const noField = boardRows(["a"], { id: x => x, fields: { assignees: { read: () => ["alice"] } }, context: { me: "alice" } }, { ...involvedView, group: null, order: [] })
  assert.equal(noField.count, 0)
  assert.deepEqual(noField.issues, [{ kind: "unknown-field", field: "involved" }])

  const withField = boardRows(
    [{ id: "a", people: ["alice"] }, { id: "b", people: ["bob"] }],
    { id: x => x.id, fields: { involved: { read: x => x.people } }, context: { me: "alice" } },
    { ...involvedView, group: null, order: [] },
  )
  assert.deepEqual(withField.cells[0]!.rows.map(r => r.id), ["a"])
  assert.deepEqual(migrateView({ saved: { filters: { assignees: ["@involved", "bob"] } } }).filters, {
    involved: [{ ref: "me" }], assignees: ["bob"],
  })
})

test("Migrating old saved views one at a time isolates a corrupt record without losing valid ones", () => {
  const records = [
    { name: "Good A", groupBy: "project" },
    { name: "Bad", search: null },
    { name: "Good B", groupBy: "status", showDone: true },
  ]
  const loaded: ReturnType<typeof migrateView>[] = []
  const failed: number[] = []
  for (const [i, saved] of records.entries()) {
    try { loaded.push(migrateView({ saved })) } catch { failed.push(i) }
  }
  assert.deepEqual(failed, [1])
  assert.deepEqual(loaded.map(v => [v.name, v.group, v.done]), [["Good A", "project", 0], ["Good B", "status", "all"]])
})

test("A saved view that is no record, or whose values or filters are none, is refused instead of becoming an ordinary view", () => {
  for (const saved of [null, "garbage", 7, [], { filters: "x" }, { values: "x" }, { values: { filters: [] } }]) assert.throws(() => migrateView({ saved }), TypeError, JSON.stringify(saved))
  assert.deepEqual(migrateView({ saved: { filters: { status: "todo" } } }).filters, { status: ["todo"] })
})
