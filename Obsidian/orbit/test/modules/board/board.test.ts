import { deepEqual, equal, ok } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, boardView, moveCard, refusals, taskKind, todayParts, type BoardView, type Put } from "../../../src/contracts/board.ts"
import { estimateWords, finishTask, limits, statuses, steps, taskModule, type Status, type Task, type TaskKey } from "../../../src/contracts/task.ts"
import { askedOf, countedIn, lookOf } from "../../../src/modules/board/looks.ts"
import { callsOf, dropOf, stepsTo } from "../../../src/modules/board/moves.ts"
import { planDrop } from "../../../src/modules/board/rows/drop.ts"
import { boardRows, tally } from "../../../src/modules/board/rows/rows.ts"
import { knownIn, lateIn, Tasks } from "../../../src/modules/board/tasks.ts"
import { partsOfToday, type ForToday } from "../../../src/modules/board/today.ts"
import { dueOf } from "../../../src/modules/board/view/rows.ts"
import { older } from "../../../src/modules/board/view/trash.ts"
import { data, reading } from "./world.ts"

const all = Object.keys(statuses) as Status[], key = "task:one" as TaskKey
const after: Record<string, Status> = { plan: "todo", start: "in-progress", submit: "in-review", finish: "done", accept: "done", cancel: "canceled", reopen: "todo" }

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

test("a look that this version can't read whole keeps what it can read, and an unknown layout is the list", () => {
  deepEqual(lookOf({ layout: "table", search: "ink", fields: ["due"], filters: { status: ["todo"] } }), { layout: "list", search: "ink", filters: { status: ["todo"] } })
  deepEqual(lookOf({ layout: "columns", done: "some", levels: false }), { layout: "columns", levels: false })
  for (const kept of [undefined, null, "list", 3, []]) deepEqual(lookOf(kept), {})
})

test("what judges stays with task: moveCard holds no Done, and no agent moves cards", () => {
  equal(finishTask.agent, "never")
  equal(moveCard.agent, "never")
  deepEqual(moveCard.writes, [])
  equal(moveCard.with.some(one => one.id === finishTask.id), false)
})

for (const name of ["ugly", "solo", "broken"] as const) for (const me of name === "solo" ? ["linche"] : ["linche", "muyuan", "yining", "nobody"]) test(`Today of ${me} in ${name}: every open task once or by name above a subtask, and "See all" shows what was counted`, () => {
  const { items, tasks, source } = reading(data(name), me), counted: Record<string, number> = {}
  const mine = items.filter(one => one.concerns.includes(me) && one.status !== "done" && one.status !== "canceled"), above = new Set<string>()
  for (const one of items) if (one.today) {
    counted[one.today] = (counted[one.today] ?? 0) + 1
    for (const up of tasks.index.parents(one.key)) above.add(up)
  }
  for (const one of mine) ok(one.today || above.has(one.key), `${one.key} ${one.status} stands nowhere`)
  equal(items.filter(one => one.today && !one.concerns.includes(me)).length, 0)
  for (const part of Object.keys(todayParts)) equal(boardRows(items, source, { filters: { today: [part] }, levels: true, done: "all" }).count, counted[part] ?? 0, part)
  if (me === "nobody") deepEqual(counted, {})
})

const one = (key: string, more: Partial<ForToday> = {}): ForToday => ({ key, parent: null, status: "todo", archived: false, concerns: ["ada"], acceptor: "bob", acceptance: null, overdue: false, waits: false, ...more })
const parts = (...tasks: ForToday[]) => Object.fromEntries(partsOfToday(tasks, "ada"))

test("which part a task stands in", { tags: ["board.today"] }, () => {
  deepEqual(parts(
    one("mine-to-accept", { status: "in-review", acceptance: "asked", acceptor: "ada", overdue: true }), one("changed-since", { status: "done", acceptance: "again", acceptor: "ada" }),
    one("submitted", { status: "in-review", acceptance: "asked", overdue: true }), one("late", { overdue: true, waits: true }), one("begun", { status: "in-progress", waits: true }), one("free"), one("held", { waits: true }), one("someday", { status: "backlog" }),
    one("over", { status: "done", acceptance: "accepted" }), one("away", { archived: true }), one("off", { status: "canceled" }), one("theirs", { concerns: ["bob"], overdue: true }),
  ), { "mine-to-accept": "for-me", "changed-since": "for-me", submitted: "waiting", late: "overdue", begun: "going", free: "ready", held: "waiting", someday: "later" })
})

test("a parent steps back for its open subtask, however deep, but never when it is late or waits for me", { tags: ["board.today"] }, () => {
  deepEqual(parts(one("book"), one("chapter", { parent: "book", concerns: ["bob"] }), one("page", { parent: "chapter" })), { page: "ready" })
  deepEqual(parts(one("book", { overdue: true }), one("page", { parent: "book" })), { book: "overdue", page: "ready" })
  deepEqual(parts(one("book", { status: "in-review", acceptance: "asked", acceptor: "ada" }), one("page", { parent: "book" })), { book: "for-me", page: "ready" })
  deepEqual(parts(one("book"), one("page", { parent: "book", concerns: ["bob"] })), { book: "ready" })
  deepEqual(parts(one("book"), one("page", { parent: "book", status: "backlog" })), { book: "ready", page: "later" })
  deepEqual(parts(one("a", { parent: "b", overdue: true }), one("b", { parent: "a", overdue: true })), { a: "overdue", b: "overdue" })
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

test("the overdue number of a column counts the cards that stand in it", () => {
  const { items, source } = reading(data("ugly")), shown = (view: BoardView) => boardRows(items, source, { ...taskKind.views.columns, ...view }).rows.flatMap(row => row.kind === "item" && !row.context ? [row.item] : [])
  ok(lateIn(shown({})).get("in-progress")! > 0)
  deepEqual([...lateIn(shown({ filters: { status: ["todo"] } })).keys()], ["todo"])
})

for (const name of ["ugly", "solo"] as const) test(`on Today of ${name} the number at a person or agent is what a press on it shows`, () => {
  const { items, source, known } = reading(data(name)), counts = tally(items, source, countedIn({ layout: "today" }), { fields: ["assignees"] }).values["assignees"]!
  ok(known.length > 1)
  for (const { value, open } of counts) equal(open, boardRows(items, source, askedOf({ layout: "list", filters: { assignees: [value] } })).count, String(value))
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

test("alone, no word of the board names a colleague and no field of the team can be filtered", () => {
  const team = /负责人|验收人|提出人|团队|同事|成员|Assignee|Acceptor|Asked by|\bteam\b|colleague|member/i
  for (const [id, field] of Object.entries(taskKind.fields)) if (!("for" in field)) { const name = "alone" in field ? field.alone : field.name; ok(!team.test(name.zh + name.en), id) }
  const nobody = /还没有人|nobody|somebody|谁/i, alone = reading(data("solo"))
  ok(alone.source.fields["assignees"]!.none && !nobody.test(alone.source.fields["assignees"]!.none))
  ok(alone.items.some(item => item.assignees.some(one => one.to === "person")) || alone.items.length > 0)
  deepEqual(knownIn([{ ...alone.items[0]!, assignees: [{ to: "person", person: "linche" as never }] }], "linche", "solo"), [])
  for (const chip of Object.values(taskKind.chips)) if (!("for" in chip)) ok(!team.test(chip.name.zh + chip.name.en), chip.name.en)
  const { source } = reading(data("solo"))
  deepEqual(["acceptor", "concerns"].filter(name => name in source.fields), [])
})

test("the trash asks for older ones up to what the operation gives, and offers no more than that", () => {
  const asked = [200]
  for (let next; (next = older(asked.at(-1)!, true)) !== null;) asked.push(next)
  deepEqual([asked.at(-1), Math.max(...asked) <= limits.trash, older(200, false)], [limits.trash, true, null])
})

test("work-18: estimateWords formats working days in both languages with singular and plural", () => {
  deepEqual(estimateWords(1), { zh: "1 个工作日", en: "1 working day" })
  deepEqual(estimateWords(90), { zh: "90 个工作日", en: "90 working days" })
})

test("dueOf shows when a finished or canceled task ended instead of overdue or due date", () => {
  const { items } = reading(data("ugly")), open = items.find(one => one.overdue)!
  const doneItem = { ...open, status: "done" as const, row: { ...open.row, status: "done" as const }, overdue: false, finished: "2026-12-20T10:00:00Z" }
  const canceledItem = { ...open, status: "canceled" as const, row: { ...open.row, status: "canceled" as const }, overdue: false, finished: "2026-12-21T10:00:00Z" }
  const doneDue = dueOf(doneItem, "2026-12-29"), canceledDue = dueOf(canceledItem, "2026-12-29")
  equal(doneDue.late, false)
  ok(doneDue.said && doneDue.said[0].endsWith("完成") && doneDue.said[1].startsWith("Finished ") && !/逾期|overdue/i.test(doneDue.said.join(" ")))
  equal(canceledDue.late, false)
  ok(canceledDue.said && canceledDue.said[0].endsWith("取消") && canceledDue.said[1].startsWith("Canceled ") && !/逾期|overdue/i.test(canceledDue.said.join(" ")))
})
