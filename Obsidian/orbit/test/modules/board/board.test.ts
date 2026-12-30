import { deepEqual, equal, ok } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, boardView, moveCard, refusals, taskKind, todayParts, type BoardView, type Put, type Value } from "../../../src/contracts/board.ts"
import { estimateWords, finishTask, limits, statuses, steps, taskItem, taskModule, type Assignee, type Status, type Task, type TaskKey } from "../../../src/contracts/task.ts"
import { begunIn } from "../../../src/modules/board/begin.ts"
import { askedOf, fieldsOf, lookOf } from "../../../src/modules/board/looks.ts"
import { orderOf, sortOf } from "../../../src/modules/board/view/table.ts"
import { callsOf, dropOf, stepsTo } from "../../../src/modules/board/moves.ts"
import { planDrop } from "../../../src/modules/board/rows/drop.ts"
import { boardRows, tally } from "../../../src/modules/board/rows/rows.ts"
import { localDay } from "../../../src/shared/day.ts"
import { proofStandIn } from "../../../src/shared/record-proof.ts"
import { knownIn, Tasks, whenOf } from "../../../src/modules/board/tasks.ts"
import { partsOfToday, type ForToday } from "../../../src/modules/board/today.ts"
import { Lanes } from "../../../src/modules/board/view/lanes.ts"
import { Rows } from "../../../src/modules/board/view/rows.ts"
import { dueOf, wordsOf } from "../../../src/modules/board/view/words.ts"
import { older } from "../../../src/modules/board/view/trash.ts"
import { data, reading } from "./world.ts"

const all = Object.keys(statuses) as Status[], key = "task:one" as TaskKey
const after: Record<string, Status> = { plan: "todo", start: "in-progress", submit: "in-review", finish: "done", accept: "done", cancel: "canceled", reopen: "todo" }

test("Repeats filters the shared row source used by every layout", { tags: ["task.repeat"] }, () => {
  const sample = data("solo")
  const { items, source } = reading(sample, sample.workspace.me, rows => rows.map((row, i) => i ? row : { ...row, repeat: { rule: { frequency: "daily" }, from: "due" } }))
  const { filters } = taskKind.chips.repeat
  for (const layout of ["list", "table", "columns"] as const) {
    const shown = boardRows(items, source, { layout, filters, done: "all" })
    equal(shown.count, 1)
    deepEqual(shown.rows.flatMap(row => "item" in row ? [row.item.key] : []), items.filter(item => item.row.repeat).map(item => item.key))
  }
})

test("a card goes from every column into every other, by steps that task allows from there; only a closed one has to be reopened before it is closed otherwise", () => {
  for (const from of all) for (const to of all) {
    const way = stepsTo(from, to)
    if (!way) { deepEqual([from, to].sort(), ["canceled", "done"]); continue }
    let at = from
    for (const name of way) {
      ok((steps[name].from as readonly string[]).includes(at), `${name} from ${at}`)
      at = after[name] ?? to
    }
    equal(at, to, `${from} to ${to}`)
  }
})

test("each drop is one call that its operation takes, and moveCard names every operation behind it", () => {
  const byId = new Map<string, { readonly input: { check(value: unknown): { readonly ok: boolean } } }>([...Object.values(taskModule.operations), moveCard].map(one => [one.id, one as never])), named = new Set<string>(moveCard.with.map(one => one.id))
  for (const from of all) for (const to of all) for (const more of [{}, { project: null, rank: "a5" }, { parent: "task:book" as TaskKey, priority: "high" as const }, { assignees: { add: [{ to: "person" as const, person: "bob" as never }] } }]) {
    const drop = dropOf({ key, status: from }, { status: to, ...more }, ["task:two" as TaskKey])
    if ("refused" in drop) { ok(refusals[drop.refused]); continue }
    const checked = byId.get(drop.by.id)!.input.check(drop.input)
    ok(checked.ok, `${drop.by.id}: ${JSON.stringify(checked)}`)
    if (to === "done") deepEqual([drop.by.id, drop.input], ["task.finish", { tasks: [key, "task:two"] }])
    if (drop.by.id !== moveCard.id) continue
    const calls = callsOf({ key, status: from }, { status: to as Exclude<Status, "done" | "canceled">, ...more })
    ok(calls.length > 1)
    for (const { by, input } of calls) { ok(named.has(by.id), by.id); ok(byId.get(by.id)!.input.check(input).ok, by.id) }
  }
})

test("what a drop does, act by act", () => {
  const ids = (from: Status, to: Put) => callsOf({ key, status: from }, to).map(one => one.by.id + ("status" in one.input ? ` ${one.input["status"]}` : ""))
  deepEqual(ids("done", { status: "in-progress", project: null }), ["task.reopen", "task.move", "task.update in-progress"])
  deepEqual(ids("canceled", { status: "todo" }), ["task.reopen"])
  deepEqual(ids("todo", { status: "in-review", rank: "a5", assignees: { add: [] } }), ["task.assign", "task.move", "task.submit"])
  deepEqual(ids("in-review", { status: "in-progress" }), ["task.update in-progress"])
  deepEqual(ids("backlog", { priority: "high" }), ["task.update"])
  const drop = (from: Status, to: Parameters<typeof dropOf>[1]) => { const did = dropOf({ key, status: from }, to); return "refused" in did ? did.refused : did.by.id }
  deepEqual([drop("in-review", { status: "done" }), drop("todo", { status: "canceled" }), drop("todo", { status: "in-progress" }), drop("todo", { project: null }), drop("done", { status: "in-progress" })], ["task.finish", "task.cancel", "task.update", "task.move", "board.move-card"])
  deepEqual([drop("done", { status: "canceled" }), drop("todo", { status: "todo" }), drop("todo", {}), drop("todo", { status: "done", project: null })], ["closed", "no-change", "no-change", "only-done"])
})

test("a card that is archived goes nowhere until it is out of the archive, and none is archived by dropping it", () => {
  for (const status of all) deepEqual(dropOf({ key, status: "todo", archived: true }, { status }), { refused: "archived" })
  ok(refusals.archived.en)
})

test("a look that this version can't read whole keeps what it can read, and a layout that isn't here is drawn as the list and kept as it was named", () => {
  const canvas = lookOf({ layout: "canvas", search: "ink", unknownProp: 9, filters: { status: ["todo"] } })
  deepEqual(canvas, { layout: "canvas", search: "ink", filters: { status: ["todo"] } })
  equal(askedOf(canvas).layout, "list")
  deepEqual(lookOf({ layout: "table", fields: ["due", "status"], group: null, order: [{ field: "title", direction: "desc" }], levels: false }), { layout: "table", fields: ["due", "status"], group: null, order: [{ field: "title", direction: "desc" }], levels: false })
  deepEqual(lookOf({ layout: "columns", done: "some", levels: false }), { layout: "columns", levels: false })
  for (const kept of [undefined, null, "list", 3, []]) deepEqual(lookOf(kept), {})
})

test("what judges stays with task: moveCard holds no Done and agents may move open cards only", () => {
  equal(finishTask.agent, "never")
  equal(moveCard.agent, "may")
  deepEqual(moveCard.writes, [])
  equal(moveCard.with.some(one => one.id === finishTask.id), false)
})

for (const name of ["ugly", "solo", "broken"] as const) for (const me of name === "solo" ? ["linche"] : ["linche", "muyuan", "yining", "nobody"]) test(`Today of ${me} in ${name}: every open task once or by name above a subtask, and "See all" shows what was counted`, () => {
  const { items, tasks, source } = reading(data(name), me), counted: Record<string, number> = {}
  const waitsForMe = (one: typeof items[number]) => (one.acceptance === "asked" || one.acceptance === "again") && one.acceptor === me
  const mine = items.filter(one => one.concerns.includes(me) && one.status !== "done" && one.status !== "canceled" && !waitsForMe(one)), above = new Set<string>()
  for (const one of items) if (one.today) {
    counted[one.today] = (counted[one.today] ?? 0) + 1
    for (const up of tasks.index.parents(one.key)) above.add(up)
  }
  for (const one of items) if (waitsForMe(one)) equal(one.today, null, `${one.key} waits for me in Inbox, not Today`)
  for (const one of mine) ok(one.today || above.has(one.key), `${one.key} ${one.status} stands nowhere`)
  equal(items.filter(one => one.today && !one.concerns.includes(me)).length, 0)
  for (const part of Object.keys(todayParts)) equal(boardRows(items, source, { filters: { today: [part] }, levels: true, done: "all" }).count, counted[part] ?? 0, part)
  if (me === "nobody") deepEqual(counted, {})
})

const one = (key: string, more: Partial<ForToday> = {}): ForToday => ({ key, parent: null, status: "todo", archived: false, concerns: ["ada"], acceptor: "bob", acceptance: null, overdue: false, waits: false, ...more })
const parts = (...tasks: ForToday[]) => Object.fromEntries(partsOfToday(tasks, "ada"))

test("which part a task stands in (items waiting for me stand in Inbox alone)", { tags: ["board.today", "board.waiting"] }, () => {
  deepEqual(parts(
    one("mine-to-accept", { status: "in-review", acceptance: "asked", acceptor: "ada", overdue: true }), one("changed-since", { status: "done", acceptance: "again", acceptor: "ada" }),
    one("submitted", { status: "in-review", acceptance: "asked", overdue: true }), one("late", { overdue: true, waits: true }), one("begun", { status: "in-progress", waits: true }), one("free"), one("held", { waits: true }), one("someday", { status: "backlog" }),
    one("over", { status: "done", acceptance: "accepted" }), one("away", { archived: true }), one("off", { status: "canceled" }), one("theirs", { concerns: ["bob"], overdue: true }),
  ), { submitted: "waiting", late: "overdue", begun: "going", free: "ready", held: "waiting", someday: "later" })
})

test("a parent steps back for its open subtask, however deep, except when overdue; waiting-for-me parents stand in Inbox", { tags: ["board.today"] }, () => {
  deepEqual(parts(one("book"), one("chapter", { parent: "book", concerns: ["bob"] }), one("page", { parent: "chapter" })), { page: "ready" })
  deepEqual(parts(one("book", { overdue: true }), one("page", { parent: "book" })), { book: "overdue", page: "ready" })
  deepEqual(parts(one("book", { status: "in-review", acceptance: "asked", acceptor: "ada" }), one("page", { parent: "book" })), { page: "ready" })
  deepEqual(parts(one("book"), one("page", { parent: "book", concerns: ["bob"] })), { book: "ready" })
  deepEqual(parts(one("book"), one("page", { parent: "book", status: "backlog" })), { book: "ready", page: "later" })
  deepEqual(parts(one("a", { parent: "b", overdue: true }), one("b", { parent: "a", overdue: true })), { a: "overdue", b: "overdue" })
})

test("a task from before the team appears under the founder on a second device and a colleague's board", () => {
  const { rows, asking, source } = reading({ ...data("solo"), workspace: { me: "me" }, tasks: [
    { id: "cover", title: "Check the cover", status: "todo", owner: "me" },
  ] })
  const identity = { proof: proofStandIn({ state: "proven", why: "before-team", person: "lin" }) }
  for (const me of ["lin", "kai"]) {
    const { items } = new Tasks(rows, { ...asking, me, device: "phone", identity })
    const [task] = items
    deepEqual([task!.askedBy, task!.acceptor, task!.who], ["lin", "lin", ["lin"]])
    equal(boardRows(items, source, { group: "assignees" }).groups.find(group => group.value === "lin")?.count, 1)
  }
  const [pending] = new Tasks(rows, { ...asking, identity: undefined }).items
  deepEqual([pending!.askedBy, pending!.acceptor, pending!.who], [null, null, []])
})

test("heads count tasks, done ones too, and a subtask that has a project of its own stands there with its whole path", () => {
  const { items, source } = reading(data("ugly")), rows = boardRows(items, source, { group: "status", done: "all", levels: true }), real = items.filter(one => one.status === "done").length
  equal(rows.groups.find(one => one.value === "done")!.count, real)
  const byProject = boardRows(items, source, taskKind.views.list), five = byProject.rows.find(one => one.kind === "item" && one.id === "task:U-005" && !one.context)
  ok(five?.kind === "item")
  equal(five.group, "project:rings")
  deepEqual(five.path, ["task:U-001", "task:U-002", "task:U-003", "task:U-004"])
})

test("a finished task moved to the archive is found by asking for the archive, and nowhere else", () => {
  const away = "task:U-001", { items, source } = reading(data("ugly"), "linche", rows => rows.map(row => row.key === away ? { ...row, archived: true } : row))
  const shown = (view: BoardView) => boardRows(items, source, { ...view, levels: false }).rows.flatMap(row => row.kind === "item" ? [row.id] : [])
  deepEqual(shown({ filters: { status: ["archived"] } }), [away])
  equal(shown({ done: "all", showCanceled: true }).includes(away), false)
})

test("finished, canceled and archived tasks are each shown at a word, and counted as hidden until then", () => {
  const away = "task:U-001", { items, source } = reading(data("ugly"), "linche", rows => rows.map(row => row.key === away ? { ...row, archived: true } : row)), view = { ...taskKind.views.columns, levels: false }
  equal(boardRows(items, source, view).hidden.archived, 1)
  const shown = boardRows(items, source, { ...view, showArchived: true })
  deepEqual([shown.hidden.archived, shown.rows.some(row => row.kind === "item" && row.id === away)], [0, true])
  equal(tally(items, source, { ...taskKind.views.list, showArchived: true }, { chips: { all: {} } }).chips["all"], boardRows(items, source, { ...taskKind.views.list, showArchived: true }).count)
})

test("headings count overdue rows under every matching tag, and each has a column", () => {
  const { items, source } = reading(data("ugly")), rowsOf = (view: BoardView) => {
    const asked = askedOf({ layout: "columns", ...view }), shown = boardRows(items, source, asked)
    return new Rows({ shown: { value: shown }, asked: { value: asked }, view: { value: view }, projects: { value: [] }, tasks: { value: { items } }, at: { value: {} }, stay: { me: "linche" } } as never)
  }
  for (const group of ["status", "project", "tags", "assignees"]) {
    const rows = rowsOf({ group }), slow = new Map<unknown, number>()
    for (const row of rows.items()) if (row.item.overdue) slow.set(row.group, (slow.get(row.group) ?? 0) + 1)
    ok(slow.size > 0)
    deepEqual(new Map(rows.late.value), slow, group)
    const lanes = new Lanes(rows).all()
    for (const value of slow.keys()) ok(lanes.some(lane => lane.id === String(value ?? "")), `${group} ${String(value)}`)

  }
})

for (const name of ["ugly", "solo"] as const) test(`on Today of ${name} the number at a person or agent is what a press on it shows`, () => {
  const { items, source, known } = reading(data(name)), counts = tally(items, source, askedOf({ layout: "list" }), { fields: ["assignees"] }).values["assignees"]!
  ok(known.length > 1)
  for (const { value, count } of counts) equal(count, boardRows(items, source, askedOf({ layout: "list", filters: { assignees: [value] } })).count, String(value))
})

test("when a task is due can be filtered by several at once, and what is closed is due no more", () => {
  const { items, source, asking: { today } } = reading(data("ugly")), of = (...when: Value[]) => boardRows(items, source, { layout: "table", group: null, levels: false, done: "all", showCanceled: true, filters: { when } }).rows.flatMap(row => row.kind === "item" ? [row.item] : [])
  const open = items.filter(item => item.status !== "done" && item.status !== "canceled"), late = of("overdue"), dated = of("overdue", "today", "week", "later"), bare = of("none")
  deepEqual([late.length, dated.length, bare.length], [open.filter(item => item.due && item.due < today).length, open.filter(item => item.due).length, open.filter(item => !item.due).length])
  ok(dated.length)
  equal(of("overdue", "none").length, late.length + bare.length)
})

test("what a new task has when it is begun in a group, a column or a band, and where none can begin", () => {
  const ada: Assignee = { to: "person", person: "ada" as never }, helper: Assignee = { to: "agent", person: "ada" as never, agent: "alphaino" as never }
  const begun = (...places: [string, Value][]) => begunIn(places.map(([field, value]) => ({ field, value })), [ada, helper])
  deepEqual(begun(["status", "in-progress"], ["project", "project:guide"]), { status: "in-progress", project: "project:guide" })
  deepEqual([begun(["assignees", "ada/alphaino"]), begun(["parents", "task:book"], ["priority", "high"]), begun(["tags", "print"]), begun(["project", null])], [{ assignees: [helper] }, { parent: "task:book", priority: "high" }, { tags: ["print"] }, {}])
  deepEqual([begun(["due", null]), begun(["when", "none"]), begun(["due", "2027-01-05"])], [{ due: null }, { due: null }, { due: "2027-01-05" }])
  deepEqual([begun(["due", "bad"]), begun(["when", "overdue"]), begun(["status", "done"]), begun(["status", "in-review"]), begun(["assignees", "gone"]), begun(["askedBy", "ada"]), begun(["acceptor", "ada"]), begun(["files", "file:a"])], [null, null, null, null, null, null, null, null])
  const takes = taskItem.creates!.by.input as { check(value: unknown): { readonly ok: boolean } }
  for (const places of [["status", "todo"], ["project", "project:guide"], ["priority", "low"], ["parents", "task:book"], ["assignees", "ada"], ["tags", "print"]] as [string, Value][]) ok(takes.check({ title: "One", ...begun(places) }).ok, places[0])
})

test("a drop is refused before it is let go", () => {
  const { items, source } = reading(data("ugly")), view = taskKind.views.columns
  const into = planDrop(items, source, view, "task:U-001", { kind: "onto", id: "task:U-005" })
  ok(!into.ok)
  equal(into.reason, "cycle")
  const done = planDrop(items, source, view, "task:U-005", { kind: "group", value: "done" })
  ok(done.ok)
  deepEqual(done.set, { status: "done" })
})

test("one changed record makes one new row, and every row that nothing happened to is the same object", { tags: ["board.long-lists"] }, () => {
  const { asking, rows, tasks } = reading(data("ugly")), next = new Tasks(rows.map(row => row.key === "task:U-020" ? { ...row, title: "Another name" } as Task : row), asking, tasks)
  deepEqual(next.items.filter((item, at) => item !== tasks.items[at]).map(item => item.key), ["task:U-020"])
})

test("the search finds every word of what was typed in title, tags and project, whatever its case and width", { tags: ["board.search"] }, () => {
  const { items, source } = reading(data("ugly")), found = (search: string) => boardRows(items, source, { search, done: "all", showCanceled: true }).count
  ok(found("tidelog") > 40)
  equal(found("ＴＩＤＥＬＯＧ"), found("tidelog"))
  ok(found("候鸟手册 印厂") >= 1 && found("候鸟手册 印厂") < found("候鸟手册"))
  equal(found("候鸟手册 zzz"), 0)
})

test("every view that is always there, every chip and every example is one that the schema and the source take", () => {
  const { items, source } = reading(data("ugly")), check = (view: unknown, where: string) => { const got = boardView.check(view); ok(got.ok, `${where}: ${JSON.stringify(got)}`) }
  for (const [name, view] of Object.entries(taskKind.views)) { check(view, name); deepEqual(boardRows(items, source, view).issues.filter(one => one.kind === "unknown-field"), [], name) }
  for (const [name, { filters }] of Object.entries(taskKind.chips)) { check({ filters }, name); deepEqual(boardRows(items, source, { filters }).issues.filter(one => one.kind === "unknown-field"), [], name) }
  const counts = tally(items, source, taskKind.views.list, { chips: taskKind.chips }).chips
  equal(counts["overdue"], items.filter(item => item.overdue).length)
  for (const operation of Object.values(boardModule.operations)) if ("example" in operation) { const got = operation.input.check((operation as { example: { input: unknown } }).example.input); ok(got.ok, `${operation.id}: ${JSON.stringify(got)}`) }
})

test("default board fields leave out the project in the title and the priority in a swimlane, but choices survive", () => {
  const table = { layout: "table" }, columns = { layout: "columns", swimlane: "priority" }
  deepEqual(fieldsOf(table, "team", true, [], { project: null }), ["status", "assignees", "due", "priority", "waits"])
  deepEqual(fieldsOf(table, "team", true), taskKind.views.table.fields)
  deepEqual(fieldsOf(columns, "team", true), ["waits", "assignees", "due"])
  for (const view of [table, columns]) deepEqual(fieldsOf({ ...view, fields: ["project", "priority"] }, "team", true, [], { project: null }), ["project", "priority"])
})

test("alone, no word of the board names a colleague and no field of the team can be filtered", () => {
  const team = /负责人|验收人|提出人|团队|同事|成员|Assignee|Acceptor|Asked by|\bteam\b|colleague|member/i
  for (const [id, field] of Object.entries(taskKind.fields)) if (!("for" in field)) { const name = "alone" in field ? field.alone : field.name; ok(!team.test(name.zh + name.en), id) }
  const nobody = /还没有人|nobody|somebody|谁/i, alone = reading(data("solo"))
  ok(alone.source.fields["assignees"]!.none && !nobody.test(alone.source.fields["assignees"]!.none))
  ok(alone.items.some(item => item.assignees.some(one => one.to === "person")) || alone.items.length > 0)
  deepEqual(knownIn([{ ...alone.items[0]!, assignees: [{ to: "person", person: "linche" as never }] }], "linche", "solo"), [])
  for (const chip of Object.values(taskKind.chips)) if (!("for" in chip)) ok(!team.test(chip.name.zh + chip.name.en), chip.name.en)
  const { source } = reading(data("solo"))
  deepEqual(["acceptor", "askedBy", "concerns"].filter(name => name in source.fields), [])
  deepEqual(fieldsOf({ layout: "table", fields: ["status", "acceptor", "askedBy", "assignees", "due"] }, "solo", false), ["status", "due"])
  deepEqual(fieldsOf({ layout: "table", fields: ["status", "acceptor", "askedBy", "assignees", "due"] }, "solo", true), ["status", "assignees", "due"])
})

test("Display grouping, sorting, fields and counts match a slow linear count on ugly, solo and broken", { tags: ["board.group-by", "board.sort"] }, () => {
  for (const name of ["ugly", "solo", "broken"] as const) {
    const { items, source } = reading(data(name))
    for (const group of ["project", "status", "priority", "assignees", "tags", "parents", null] as const) {
      for (const levels of [true, false]) {
        for (const done of [0, "all"] as const) {
          const view: BoardView = { layout: "table", group, levels, done, showCanceled: done === "all" }
          const result = boardRows(items, source, view)
          const expectedDone = items.filter(one => one.status === "done").length
          const expectedCanceled = items.filter(one => one.status === "canceled").length
          const expectedArchived = items.filter(one => one.status === "archived").length
          const expectedOpen = items.length - expectedDone - expectedCanceled - expectedArchived
          const expectedShown = expectedOpen + (done === "all" ? expectedDone + expectedCanceled : 0)
          equal(result.count, expectedShown, `${name} group=${String(group)} levels=${levels} done=${done}`)
          equal(result.hidden.done, done === "all" ? 0 : expectedDone, `${name} hidden.done`)
          equal(result.hidden.canceled, done === "all" ? 0 : expectedCanceled, `${name} hidden.canceled`)
          equal(result.hidden.archived, expectedArchived, `${name} hidden.archived`)
          equal(result.rows.filter(row => row.kind === "item" && !row.context).length, expectedShown, `${name} non-context rows`)
          if (group !== null) {
            equal(result.groups.reduce((sum, head) => sum + head.count, 0), expectedShown, `${name} group sum`)
          }
        }
      }
    }
    for (const field of ["title", "due", "priority", "status", "subtasks", "start", "created", "changed", "finished", "rank"] as const) {
      for (const direction of ["asc", "desc"] as const) {
        const ordered = boardRows(items, source, { layout: "table", group: null, levels: false, done: "all", showCanceled: true, order: [{ field, direction }] })
        deepEqual(ordered.issues.filter(one => one.kind === "unknown-field"), [], `${name} order ${field}`)
        equal(ordered.count, items.filter(one => one.status !== "archived").length, `${name} order ${field} count`)
      }
    }
  }
})

test("table sort, columns fallback when ungrouped, subtask counts and estimate sums hold", () => {
  equal(askedOf({ layout: "columns", group: null }).group, "status")
  equal(askedOf({ layout: "table", group: null }).group, null)
  equal(askedOf({ layout: "list", group: null }).group, null)
  deepEqual(sortOf([{ field: "title", direction: "desc" }]), { id: "", down: true })
  deepEqual(sortOf([{ field: "due" }, { field: "rank" }]), { id: "due", down: false })
  equal(sortOf([{ field: "rank" }]), null)
  deepEqual(orderOf({ id: "", down: false }), [{ field: "title", direction: "asc" }, { field: "rank" }])
  deepEqual(orderOf(null), [{ field: "rank" }])
  const { items, source } = reading(data("ugly"), "linche", rows => rows.map((row, at) => at < 3 ? { ...row, estimate: at + 1 } as Task : row))
  const parent = items.find(one => one.key === "task:U-001")!
  ok(parent.subtasks.all >= 1)
  const shown = boardRows(items, source, { layout: "table", group: null, done: "all", showCanceled: true, levels: false })
  equal(shown.sums["estimate"], 6)
  const day = (at: string) => new Date(`${at}T07:00:00`).toISOString(), is = (status: Status) => ({ ...items[0]!, status, row: { ...items[0]!.row, status } }), finishedOn = (at: string) => whenOf({ ...is("done"), finished: day(at) }, "2026-12-29")
  deepEqual(["2026-12-22", "2026-12-23", "2026-12-29"].map(finishedOn), ["before", "just", "just"])
  deepEqual(["2027-01-04", "2027-01-05"].map(due => whenOf({ ...is("todo"), overdue: false, due }, "2026-12-29")), ["week", "later"])
})

test("what was finished at seven in the morning counts for the day of the person, for a filter as for the last seven days, and is still sorted by the minute", () => {
  const { items, source } = reading(data("ugly")), today = localDay(Date.now()), at = (hour: number, back = 0) => { const day = new Date(); day.setHours(hour, 0, 0, 0); day.setDate(day.getDate() - back); return day.toISOString() }
  const three = [at(9), at(0), at(7), at(12, 6), at(12, 7)].map((finished, n) => ({ ...items[0]!, key: `task:${n}` as TaskKey, parent: null, status: "done" as const, row: { ...items[0]!.row, status: "done" as const }, finished })), here = { ...source, context: { ...source.context, today } }
  const shown = (filter: object, done: "all" | number = "all") => boardRows(three, here, { done, order: [{ field: "finished", direction: "desc" }], filters: { finished: filter as never } }).rows.flatMap(row => row.kind === "item" ? [row.id] : [])
  deepEqual(shown({ ref: "today" }), ["task:0", "task:2", "task:1"])
  deepEqual(shown({ ref: "last-days", days: 7 }), ["task:0", "task:2", "task:1", "task:3"])
  deepEqual(three.map(one => whenOf(one, today)), ["just", "just", "just", "just", "before"])
  deepEqual(boardRows(three, here, { done: 2, order: [{ field: "finished" }] }).rows.flatMap(row => row.kind === "item" ? [row.id] : []), ["task:2", "task:0"])
})

test("a task says its project where neither heading, column nor the row above it does, also without levels", { tags: ["board.layout-list"] }, () => {
  const { items, source } = reading(data("ugly")), { projects } = data("ugly"), named = (id: string, view: BoardView, apart = false) => {
    const asked = askedOf(view), rows = new Rows({ shown: { value: null }, asked: { value: asked }, at: { value: {} }, fields: { value: asked.fields }, projects: { value: projects.map(one => ({ key: `project:${one.id}`, name: one.name })) } } as never), row = boardRows(items, source, asked).rows.find(row => row.kind === "item" && row.id === `task:${id}`)
    const path = rows.belongs(row as never, apart) as { props: { steps: { id: string }[] } } | false
    return path ? path.props.steps.map(step => step.id) : []
  }
  const bare = { layout: "table", group: null, fields: ["status", "due"] } as const
  deepEqual(named("U-005", bare), ["project:rings"])
  deepEqual([named("U-002", bare), named("U-001", bare)], [[], ["project:guide"]])
  deepEqual(named("U-005", { ...bare, levels: false }), ["project:rings", "task:U-001", "task:U-002", "task:U-003", "task:U-004"])
  deepEqual(named("U-005", { ...bare, levels: false, fields: ["project"] }), ["task:U-001", "task:U-002", "task:U-003", "task:U-004"])
  deepEqual(named("U-005", { layout: "list" }, true), ["task:U-001", "task:U-002", "task:U-003", "task:U-004"])
})

test("clamped nested rows beyond DEEPEST show parent Path in list and table for wide and phone widths", { tags: ["board.layout-list"] }, () => {
  const { items, source } = reading(data("ugly")), base = items[0]!
  const chain = ["L1", "L2", "L3", "L4", "L5", "L6", "L7"].map((id, index) => {
    const parent = index === 0 ? null : (`task:L${index}` as TaskKey)
    const path = Array.from({ length: index }, (_, at) => ({ key: `task:L${at + 1}` as TaskKey, title: `Level ${at + 1}`, project: base.project }))
    return { ...base, key: `task:${id}` as TaskKey, title: `Level ${index + 1}`, parent, path, status: "todo" as const, row: { ...base.row, key: `task:${id}` as TaskKey, title: `Level ${index + 1}`, parent, status: "todo" as const } }
  })
  const check = (id: string, view: BoardView, opts: { phone?: boolean; slim?: boolean }) => {
    const asked = askedOf(view)
    const rows = new Rows({ shown: { value: null }, asked: { value: asked }, at: { value: {} }, fields: { value: asked.fields }, projects: { value: [] }, ...(opts.phone !== undefined ? { phone: { value: opts.phone } } : {}), ...(opts.slim !== undefined ? { slim: { value: opts.slim } } : {}) } as never)
    const row = boardRows(chain, source, asked).rows.find(one => one.kind === "item" && one.id === `task:${id}`)
    const path = rows.belongs(row as never, false) as { props: { steps: { id: string }[]; most?: number; line?: boolean } } | false
    return path ? { steps: path.props.steps.map(step => step.id), most: path.props.most, line: path.props.line } : null
  }
  for (const layout of ["list", "table"] as const) {
    deepEqual(["L1", "L2", "L3", "L4", "L5", "L6"].map(id => check(id, { layout, group: "project" }, { phone: false, slim: false })), [null, null, null, null, null, null])
    deepEqual(check("L7", { layout, group: "project" }, { phone: false, slim: false }), { steps: ["task:L6"], most: 1, line: true })
    for (const narrow of [{ phone: true }, { phone: false, slim: true }]) {
      deepEqual(["L1", "L2", "L3", "L4"].map(id => check(id, { layout, group: "project" }, narrow)), [null, null, null, null])
      deepEqual(check("L5", { layout, group: "project" }, narrow), { steps: ["task:L4"], most: 1, line: true })
      deepEqual(check("L6", { layout, group: "project" }, narrow), { steps: ["task:L5"], most: 1, line: true })
      deepEqual(check("L7", { layout, group: "project" }, narrow), { steps: ["task:L6"], most: 1, line: true })
    }
  }
  equal(check("L7", { layout: "columns", group: "status" }, { phone: true }), null)
})

test("the trash asks for older ones up to what the operation gives, and offers no more than that", () => {
  const asked = [200]
  for (let next; (next = older(asked.at(-1)!, true)) !== null;) asked.push(next)
  deepEqual([asked.at(-1), Math.max(...asked) <= limits.trash, older(200, false)], [limits.trash, true, null])
})

test("work-18: estimateWords and board wordsOf format working days in both languages with singular and plural", () => {
  deepEqual(estimateWords(1), { zh: "1 个工作日", en: "1 working day" })
  deepEqual(estimateWords(90), { zh: "90 个工作日", en: "90 working days" })
  deepEqual(wordsOf("estimate", 1, "2026-12-29"), ["1 个工作日", "1 working day"])
  deepEqual(wordsOf("estimate", 90, "2026-12-29"), ["90 个工作日", "90 working days"])
})

test("dueOf shows finished/canceled date in list/cards and quiet due date in dense table, never overdue", () => {
  const { items } = reading(data("ugly")), open = items.find(one => one.overdue)!
  const doneItem = { ...open, status: "done" as const, row: { ...open.row, status: "done" as const }, overdue: false, finished: "2026-12-20T10:00:00Z", canceled: null }
  const canceledItem = { ...open, status: "canceled" as const, row: { ...open.row, status: "canceled" as const }, overdue: false, finished: null, canceled: "2026-12-21T10:00:00Z" }
  const doneDue = dueOf(doneItem, "2026-12-29"), canceledDue = dueOf(canceledItem, "2026-12-29")
  equal(doneDue.late, false)
  ok(doneDue.said && doneDue.said[0].endsWith("完成") && doneDue.said[1].startsWith("Finished ") && !/逾期|overdue/i.test(doneDue.said.join(" ")))
  equal(canceledDue.late, false)
  ok(canceledDue.said && canceledDue.said[0].endsWith("取消") && canceledDue.said[1].startsWith("Canceled ") && !/逾期|overdue/i.test(canceledDue.said.join(" ")))
  const denseDone = dueOf(doneItem, "2026-12-29", true), denseCanceled = dueOf(canceledItem, "2026-12-29", true)
  equal(denseDone.late, false)
  ok(denseDone.said && !/完成|Finished|逾期|overdue/i.test(denseDone.said.join(" ")))
  equal(denseCanceled.late, false)
  ok(denseCanceled.said && !/取消|Canceled|逾期|overdue/i.test(denseCanceled.said.join(" ")))
})
