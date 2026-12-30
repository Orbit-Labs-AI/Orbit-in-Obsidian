import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, listBoard, looks, moveCard, refusals, updateLook } from "../../../src/contracts/board.ts"
import { detailModule, type Act } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject } from "../../../src/contracts/project.ts"
import { archiveTask, cancelTask, createTask, deletedPlaces, deleteTask, finishTask, listDeleted, moveTask, nameOfAssignee, submitTask, taskItem, tasks, updateTask, type DeletedPlace, type InTrash, type Task, type TaskKey } from "../../../src/contracts/task.ts"
import { contract, implement, undo, type Module, type Orbit, type Refusal } from "../../../src/kernel/index.ts"
import { asAct, dropOf } from "../../../src/modules/board/moves.ts"
import { Board } from "../../../src/modules/board/view/board.ts"
import { actionsOf, stateWord, StepSlip } from "../../../src/modules/board/view/change.ts"
import { Rows } from "../../../src/modules/board/view/rows.ts"
import { dueOf, lineOf } from "../../../src/modules/board/view/words.ts"
import { Tasks, whenOf } from "../../../src/modules/board/tasks.ts"
import { addDays, localDay } from "../../../src/shared/day.ts"
import { dayWords, type Spot } from "../../../src/ui/index.ts"
import { footShelf } from "../../../src/ui/parts/toast/toast.ts"
import { around, boardOn } from "./stand.ts"
import { Hub } from "../../kit/world/carriers.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { anchor, Device as Member, module, project } from "../task/fixture.ts"
import { proofStandIn } from "../../../src/shared/record-proof.ts"

const proof = { proof: proofStandIn("proven") }

const board: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [{ of: detailModule, load: () => import("../../../src/modules/detail/index.ts") }, { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") }]
const code = (wanted: string) => (error: Refusal) => { strictEqual(error.code, wanted); return true }

async function desk(Kind: typeof Alone = Alone) {
  const world = new World(5), device = new Kind(world, [project, anchor, module, ...beside, board], "ada"), orbit: Orbit = await device.open(), { me } = orbit
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(me.call(createTask, input as never))).out.tasks[0] as TaskKey, row = (key: TaskKey) => me.get(tasks, key)!
  const seen = (today = "2026-12-29") => new Tasks([...me.all(tasks)], { look: me, me: me.me, device: orbit.store.device, workspace: me.workspace.kind, today, identity: proof })
  const drop = (key: TaskKey, to: Parameters<typeof dropOf>[1], shown = seen(), along = shown.openBelow(key)) => {
    const found = dropOf({ key, status: shown.byKey.get(key)!.row.status }, to, to.status === "done" ? along.map(one => one.key) : [])
    if ("refused" in found) throw new Error(found.refused)
    const { by, input, expect } = asAct(found, [shown.byKey.get(key)!.row.$.revision, ...to.status === "done" ? along.map(one => one.revision) : []])
    return world.finish(me.call(by, input, { expect, press: orbit.press() }))
  }
  return { world, orbit, me, make, row, seen, drop }
}

test("a card goes out of Done into another column, project and priority in one act, and one Undo takes all of it back", async () => {
  const { world, orbit, me, make, row, drop } = await desk(), guide = (await world.finish(me.call(createProject, { name: "Guide" }))).out.project, key = await make({ title: "Print the book" })
  await drop(key, { status: "done" })
  strictEqual(row(key).status, "done")
  const { act } = await drop(key, { status: "in-progress", project: guide, priority: "high" })
  deepStrictEqual([row(key).status, row(key).project, row(key).priority], ["in-progress", guide, "high"])
  await world.finish(me.call(undo, { act: act! }, { press: orbit.press() }))
  deepStrictEqual([row(key).status, row(key).project, row(key).priority], ["done", null, "none"])
})

test("a card with open subtasks goes to Done only together with those that were shown, and nothing is written when one of them has changed since", async () => {
  const { world, me, make, row, seen, drop } = await desk(), book = await make({ title: "Book" }), page = await make({ title: "Page", parent: book }), shown = seen()
  deepStrictEqual(shown.openBelow(book).map(one => one.title), ["Page"])
  await rejects(drop(book, { status: "done" }, shown, []), code("open-below"))
  await world.finish(me.call(updateTask, { tasks: [page], set: { title: "Another page" } }))
  await rejects(drop(book, { status: "done" }, shown), code("changed"))
  deepStrictEqual([row(book).status, row(page).status], ["todo", "todo"])
  await drop(book, { status: "done" })
  deepStrictEqual([row(book).status, row(page).status], ["done", "done"])
})

test("when a task was closed is one value for its heading and its card, also in the archive: canceled today is not an earlier one, and what is finished is never late again", async () => {
  const { world, orbit, me, make, row, seen } = await desk(), due = "2024-03-07", closed: Record<string, readonly Act["by"][]> = {
    "Finished Today": [finishTask], "Finished Today, archived": [finishTask, archiveTask], "Canceled Today": [cancelTask], "Canceled Today, archived": [cancelTask, archiveTask],
  }
  for (const [title, acts] of Object.entries(closed)) {
    const key = await make({ title, due })
    for (const by of acts) await world.finish(me.call(by, { tasks: [key] }, { expect: row(key).$.revision, press: orbit.press() }))
    const day = localDay(me.wrote(tasks, key, "status")!.at!), item = seen(day).byKey.get(key)!, said = title.split(",")[0]!
    deepStrictEqual([title, whenOf(item, day), whenOf(item, addDays(day, 6)), whenOf(item, addDays(day, 7)), dueOf(item, day)], [title, "just", "just", "before", { said: [said.startsWith("Finished") ? "今天完成" : "今天取消", said], late: false }])
    deepStrictEqual([title, dueOf(item, day, true), item.finished !== null], [title, { said: dayWords(due, day), late: false }, said.startsWith("Finished")])
  }
  const put = await make({ title: "Put off", due }), today = localDay(row(put).$.made.at!)
  strictEqual(whenOf(seen(today).byKey.get(put)!, today), "overdue")
  await world.finish(me.call(archiveTask, { tasks: [put] }, { expect: row(put).$.revision, press: orbit.press() }))
  deepStrictEqual([whenOf(seen(today).byKey.get(put)!, today), dueOf(seen(today).byKey.get(put)!, today).late], ["before", false])
})

test("moveCard refuses what is not here, what is archived and what changes nothing", async () => {
  const { world, orbit, me, make, row } = await desk(), key = await make({ title: "One" }), move = (task: TaskKey, to: object) => world.finish(me.call(moveCard, { task, to }, { press: orbit.press() }))
  await rejects(move("task:nowhere" as TaskKey, { priority: "high" }), code("missing"))
  await rejects(move(key, {}), code("no-change"))
  await rejects(move(key, { status: "todo" }), code("no-change"))
  await world.finish(me.call(archiveTask, { tasks: [key] }, { press: orbit.press() }))
  await rejects(move(key, { status: "in-progress" }), code("archived"))
  deepStrictEqual([row(key).status, row(key).archived], ["todo", true])
})

test("an agent may move an open card with Undo, but cannot move a card to Done or reopen accepted work", async () => {
  const { orbit, world, me, make, row } = await desk(), key = await make({ title: "One" }), agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent")
  const { act } = await world.finish(agent.call(moveCard, { task: key, to: { status: "in-progress", priority: "high" } }, { expect: [row(key)!.$.revision] }))
  deepStrictEqual([row(key)!.status, row(key)!.priority], ["in-progress", "high"])
  await world.finish(agent.call(undo, { act: act! }, { expect: [row(key)!.$.revision] }))
  deepStrictEqual([row(key)!.status, row(key)!.priority], ["todo", "none"])
  await rejects(world.finish(agent.call(moveCard, { task: key, to: { status: "done" } }, { expect: [row(key)!.$.revision] })), code("person-only"))
  strictEqual(row(key)!.status, "todo")
  await world.finish(me.call(submitTask, { tasks: [key] }))
  await world.finish(me.call(finishTask, { tasks: [key] }, { press: orbit.press(), expect: [row(key)!.$.revision] }))
  strictEqual(row(key)!.accepted, true)
  await rejects(world.finish(agent.call(moveCard, { task: key, to: { status: "todo" } }, { expect: [row(key)!.$.revision] })), code("person-only"))
  strictEqual(row(key)!.status, "done")
})

test("board.count-waiting is retired and items awaiting acceptance live in Inbox rather than Today", { tags: ["board.waiting"] }, async () => {
  strictEqual("countWaiting" in boardModule.operations, false)
  const { world, me, make } = await desk(Member), key = await make({ title: "Mine to accept" })
  await make({ title: "Something else" })
  await world.finish(me.call(submitTask, { tasks: [key] }))
  const today = (await world.finish(me.call(listBoard, { start: "today" }))).out
  strictEqual(today.rows.some(r => r.kind === "item" && r.id === key), false)
})

test("the board remembers on this device how it looked, including table fields, grouping, order and levels, and forgets it on demand", async () => {
  const { world, me } = await desk(), start = "all", place = "ada/all", changed = { layout: "table", group: "priority", order: [{ field: "title", direction: "desc" as const }], fields: ["status", "due", "estimate", "tags"], levels: false, done: "all" as const, showCanceled: true, showArchived: true, filters: { overdue: [true] } }
  await world.finish(me.call(updateLook, { start, changed }))
  deepStrictEqual(me.get(looks, place)!.changed, changed)
  await world.finish(me.call(updateLook, { start, changed: null }))
  strictEqual(me.get(looks, place)!.changed, null)
})

test("in-place table field writes (project, start, estimate, tags, parent) go through task operations and undo cleanly", async () => {
  const { world, orbit, me, make, row } = await desk(), guide = (await world.finish(me.call(createProject, { name: "Guide" }))).out.project
  const parent = await make({ title: "Book" }), key = await make({ title: "Chapter" })
  const write = async <F extends keyof typeof taskItem.fields>(field: F, value: unknown) => {
    const cur = row(key), built = (taskItem.fields[field]!.write as (seen: { key: TaskKey; title: string; revision: Task["$"]["revision"] }, value: unknown) => ReturnType<typeof asAct>)({ key, title: cur.title, revision: cur.$.revision }, value)
    return world.finish(me.call(built.by, built.input, { expect: built.expect, press: orbit.press() }))
  }
  await write("project", guide)
  strictEqual(row(key).project, guide)
  await write("start", "2027-01-02")
  await write("estimate", 3.5)
  await write("tags", { add: ["print"] })
  const { act } = await write("parent", parent)
  deepStrictEqual([row(key).start, row(key).estimate, row(key).tags, row(key).parent], ["2027-01-02", 3.5, ["print"], parent])
  await world.finish(me.call(undo, { act: act! }, { press: orbit.press() }))
  strictEqual(row(key).parent, null)
})

async function apart() {
  const world = new World(9), hub = new Hub(world), desks: { readonly device: Member; readonly orbit: Orbit }[] = []
  for (const name of ["ada", "bob"]) {
    const device = new Member(world, [project, anchor, module, ...beside, board], name), orbit = await device.open()
    await world.finish(orbit.part("board").start())
    desks.push({ device, orbit })
  }
  const meet = async () => { for (let round = 0; round < 2; round++) for (const { device } of desks) { await world.finish(hub.meet(device, "git")); await world.run() } }
  const [ada, bob] = desks as [typeof desks[0], typeof desks[0]], key = (await world.finish(ada.orbit.me.call(createTask, { title: "Print the book" }))).out.tasks[0]!
  await meet()
  return { world, desks, meet, ada, bob, key }
}

test("a day that two people have set apart from each other is marked on the row, before anything else, until one of them sets it again", async () => {
  const { world, desks, meet, ada, bob, key } = await apart(), at = ({ me }: Orbit, due: Task["due"]) => world.finish(me.call(updateTask, { tasks: [key], set: { due } }, { expect: [me.get(tasks, key)!.$.revision] }))
  const lines = () => desks.map(({ orbit: { me, store } }) => { const { items } = new Tasks([...me.all(tasks)], { look: me, me: me.me, device: store.device, workspace: "team", today: "2026-12-29", identity: proof }); return lineOf({ stay: me, today: { value: "2026-12-29" } } as unknown as Board, items[0]!) })
  await at(ada.orbit, "2027-01-06")
  await at(bob.orbit, "2027-01-10")
  deepStrictEqual(lines(), [null, null])
  await meet()
  for (const line of lines()) deepStrictEqual([line?.state, line?.label[1]], ["failed", "Due date changed differently on two devices; open the task to choose"])
  await at(ada.orbit, "2027-01-08")
  await meet()
  deepStrictEqual(lines(), [null, null])
})

test("two devices drop different rows into the same gap offline; both remain there after a restart", { tags: ["board.order"] }, async () => {
  const { world, desks, meet, ada, bob, key: first } = await apart()
  const add = async (title: string) => (await world.finish(ada.orbit.me.call(createTask, { title }))).out.tasks[0]!
  const second = await add("Second"), left = await add("Left"), right = await add("Right")
  await meet()
  const anchors = (orbit: Orbit) => [first, second].map(key => orbit.me.get(tasks, key)!.$.revision)
  const original = anchors(ada.orbit)
  const place = async (orbit: Orbit, key: TaskKey) => {
    const ctrl = new AbortController(), stops: (() => void)[] = []
    try {
      const board = boardOn(orbit, orbit.me, ctrl.signal, stops, { view: { layout: "list", group: null, order: [{ field: "rank" }] } }), rows = new Rows(board)
      await world.run()
      const at = (id: TaskKey) => rows.items().find(one => one.id === id)!
      await world.finish(Promise.resolve(rows.moves.onMove(at(key), { at: "between", before: at(second).key, after: null }, {} as Event)))
    } finally { ctrl.abort(); for (const stop of stops) stop() }
  }
  await place(ada.orbit, left)
  await place(bob.orbit, right)
  await meet()
  for (const { device } of desks) {
    await device.close()
    const orbit = await device.open()
    await world.finish(orbit.part("board").start())
    const rank = (key: TaskKey) => orbit.me.get(tasks, key)!.rank
    deepStrictEqual(anchors(orbit), original)
    ok(rank(left) !== rank(right))
    for (const key of [left, right]) ok(rank(first) < rank(key) && rank(key) < rank(second))
    await device.close()
  }
})

test("two people apart: one moves a card, the other renames it; both hold, and the Undo of the move leaves the new name", async () => {
  const { world, desks, meet, ada, bob, key } = await apart()
  const move = dropOf({ key, status: "todo" }, { status: "in-progress", priority: "high" })
  ok(!("refused" in move))
  const { by, input, expect } = asAct(move, [ada.orbit.me.get(tasks, key)!.$.revision]), { act } = await world.finish(ada.orbit.me.call(by, input, { expect, press: ada.orbit.press() }))
  await world.finish(bob.orbit.me.call(updateTask, { tasks: [key], set: { title: "Print both books" } }))
  await meet()
  const now = () => desks.map(({ orbit }) => { const row = orbit.me.get(tasks, key)!; return [row.title, row.status, row.priority] })
  deepStrictEqual(now(), [["Print both books", "in-progress", "high"], ["Print both books", "in-progress", "high"]])
  await world.finish(ada.orbit.me.call(undo, { act: act! }, { press: ada.orbit.press() }))
  await meet()
  deepStrictEqual(now(), [["Print both books", "todo", "none"], ["Print both books", "todo", "none"]])
})

test("a card that somebody else has moved since it was drawn is not moved again without a look", async () => {
  const { world, me, make, row, seen, drop } = await desk(), key = await make({ title: "One" }), shown = seen()
  await world.finish(me.call(updateTask, { tasks: [key], status: "in-progress" }))
  await rejects(drop(key, { status: "backlog" }, shown), code("changed"))
  strictEqual(row(key).status, "in-progress")
  await drop(key, { status: "backlog" })
  strictEqual(row(key).status, "backlog")
})

test("a task whose parent was deleted stands at the top level, says so and is ready; the board takes the deleted ones from task", async () => {
  const { world, me, make, orbit } = await desk(), book = await make({ title: "Book" }), page = await make({ title: "Page", parent: book }), waits = await make({ title: "Send", prerequisites: [book] })
  let places: ReadonlyMap<string, DeletedPlace> = new Map(), all = 0
  me.answer(deletedPlaces, {}, out => { all = out.all; places = new Map(out.places.map(one => [one.key, one])) })
  await world.run()
  const items = () => new Tasks([...me.all(tasks)], { look: me, me: me.me, device: orbit.store.device, workspace: "solo", today: "2026-12-29", deleted: places, identity: proof }).byKey
  strictEqual(all, 0)
  const { act } = await world.finish(me.call(deleteTask, { tasks: [book] }, { expect: [me.get(tasks, book)!.$.revision] }))
  await world.run()
  strictEqual(all, 1)
  const orphan = items().get(page)!
  deepStrictEqual([orphan.parent, orphan.goneAbove, orphan.ready, orphan.waiting, items().get(waits)!.ready], [null, "Book", true, [], true])
  await world.finish(me.call(undo, { act: act! }, { press: orbit.press() }))
  await world.run()
  deepStrictEqual([all, items().get(page)!.parent, items().get(page)!.goneAbove, items().get(waits)!.ready], [0, book, null, false])
})

test("moveCard refuses a hidden task as missing without leaking archived state and keeps using tx.do for visible moves", async () => {
  const world = new World(7), hidden = new Set<string>()
  const of = contract({ id: "access", name: { en: "Access", zh: "权限" }, guards: true })
  const guard: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: { sees: (by, _, key) => by.person !== "bob" || !hidden.has(key), may: () => ({ yes: true }) } })) }) }
  const device = new Member(world, [project, anchor, module, ...beside, board, guard], "ada")
  const orbit = await device.open(), bob = orbit.as({ person: "bob" }, "window")
  await world.finish(orbit.part("board").start())
  const secret = (await world.finish(orbit.me.call(createTask, { title: "Secret" }))).out.tasks[0]!
  await world.finish(orbit.me.call(archiveTask, { tasks: [secret] }, { press: orbit.press() }))
  hidden.add(secret)
  await rejects(world.finish(bob.call(moveCard, { task: secret, to: { priority: "high" } }, { press: orbit.press() })), code("missing"))
  const visible = (await world.finish(orbit.me.call(createTask, { title: "Open" }))).out.tasks[0]!
  const { out: { project: proj } } = await world.finish(orbit.me.call(createProject, { name: "Board" }))
  await world.finish(bob.call(moveCard, { task: visible, to: { status: "in-progress", project: proj, assignees: { add: [{ to: "person", person: "bob" }] } } }, { press: orbit.press() }))
  const row = orbit.me.get(tasks, visible)!
  deepStrictEqual([row.status, row.project, row.assignees.map(one => one.person)], ["in-progress", proj, ["bob"]])
  await device.close()
})

test("#4371: an imported in-review task with unknown acceptor does not credit the viewer on a team board and stays quiet alone", async () => {
  for (const mode of ["team", "solo"] as const) {
    const { world, orbit, me } = await desk(mode === "team" ? Member : Alone), key = "task:old-review" as TaskKey
    const set = { title: "Old review", status: "in-review", priority: "none", rank: "s", archived: false }
    const sum = await orbit.store.hash(["book.md", null, null, null, set])
    await world.finish(orbit.store.commit({ by: { person: "ada" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place: "book.md", sum } }] }))
    const { items } = new Tasks([...me.all(tasks)], { look: me, me: me.me, device: orbit.store.device, workspace: mode, today: "2026-12-29", identity: proof })
    const line = lineOf({ alone: mode === "solo", stay: me, today: { value: "2026-12-29" }, personOf: (id: string) => id } as unknown as Board, items[0]!)
    strictEqual(line?.label[1], mode === "team" ? "Waits for acceptance; acceptor unknown" : "Waits for you to accept")
  }
})

test("quality-60: an imported authored team task keeps its asker, acceptor, assignees, and concerns on the board", async () => {
  const { world, orbit, me } = await desk(Member), key = "task:old-authored" as TaskKey
  const bob = { to: "person" as const, person: "bob" }
  const set = { title: "Imported review", status: "in-review", priority: "none", rank: "s", archived: false, askedBy: "ada", [`assignees/${nameOfAssignee(bob)}`]: bob }
  const sum = await orbit.store.hash(["book.md", "2026-09-01T10:00:00.000Z", { person: "ada" }, null, set])
  await world.finish(orbit.store.commit({ by: { person: "ada" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { from: "dev23", place: "book.md", at: "2026-09-01T10:00:00.000Z", by: { person: "ada" }, sum } }] }))
  const { items } = new Tasks([...me.all(tasks)], { look: me, me: me.me, device: orbit.store.device, workspace: "team", today: "2026-12-29", identity: proof })
  const item = items[0]!
  strictEqual(item.askedBy, "ada")
  strictEqual(item.acceptor, "ada")
  deepStrictEqual(item.assignees, [{ to: "person", person: "bob" }])
  deepStrictEqual(item.who, ["bob"])
  deepStrictEqual([...item.concerns].sort(), ["ada", "bob"])
})

test("#4379 #4396 #4356: board actions match task steps and fields, offer give-back without full editing, hide actions on damaged rows, and respect stay.may", async () => {
  let denyDelete = false
  const of = contract({ id: "access", name: { en: "Access", zh: "权限" }, guards: true })
  const guard: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: () => true,
    may: ({ operation }) => denyDelete && operation === deleteTask ? { yes: false, code: "forbidden", says: { en: "Denied", zh: "禁止" } } : { yes: true },
  } })) }) }
  const world = new World(11), device = new Member(world, [project, anchor, module, ...beside, board, guard], "ada")
  const orbit = await device.open(), ctrl = new AbortController(), stops: (() => void)[] = []
  try {
    await world.finish(orbit.part("board").start())
    const { out: { tasks: [key] } } = await world.finish(orbit.me.call(createTask, { title: "Locked", editing: "asker", assignees: [{ to: "person", person: "bob" }, { to: "person", person: "chen" }] }))
    const mkBoard = (who: Parameters<typeof orbit.stay>[0]) => boardOn(orbit, who, ctrl.signal, stops)
    const bobBoard = mkBoard(orbit.as({ person: "bob" }, "window")), adaBoard = mkBoard(orbit.me)
    await world.run()
    const menuOf = (b: Board, id: TaskKey) => actionsOf(b, { key: id, item: b.tasks.peek()!.byKey.get(id)! } as never)
    deepStrictEqual(menuOf(bobBoard, key!).map(a => a.id), ["open", "state", "give-back"])
    deepStrictEqual([bobBoard.mayField(bobBoard.tasks.peek()!.byKey.get(key!)!, "due"), bobBoard.mayField(bobBoard.tasks.peek()!.byKey.get(key!)!, "assignees")], [false, false])
    deepStrictEqual(menuOf(adaBoard, key!).map(a => a.id), ["open", "state", "due", "priority", "assignees", "archive", "delete"])
    denyDelete = true
    orbit.rightsChanged()
    await world.run()
    deepStrictEqual(menuOf(adaBoard, key!).map(a => a.id), ["open", "state", "due", "priority", "assignees", "archive"])
    denyDelete = false
    orbit.rightsChanged()
    await world.run()
    await world.finish(orbit.me.call(finishTask, { tasks: [key!] }, { expect: orbit.me.get(tasks, key!)!.$.revision, press: orbit.press() }))
    await world.run()
    deepStrictEqual(menuOf(bobBoard, key!).map(a => a.id), ["open", "give-back"])
    await world.finish(orbit.me.call(archiveTask, { tasks: [key!] }, { expect: orbit.me.get(tasks, key!)!.$.revision, press: orbit.press() }))
    await world.run()
    const bobArchived = menuOf(bobBoard, key!)
    deepStrictEqual(bobArchived.map(a => a.id), ["open", "give-back"])
    await world.finish(bobArchived.find(a => a.id === "give-back")!.onPress({ event: {} as Event } as never) as Promise<unknown>)
    await world.run()
    deepStrictEqual(orbit.me.get(tasks, key!)!.assignees.map(one => one.person), ["chen"])
    deepStrictEqual(menuOf(bobBoard, key!).map(a => a.id), ["open"])
    const { encode } = await import("../../kernel/store/adapter.ts")
    const damagedKey = (await world.finish(orbit.me.call(createTask, { title: "Broken" }))).out.tasks[0]!
    await world.finish(orbit.me.call(updateTask, { tasks: [damagedKey], set: { due: "2027-01-06" } }))
    const lastAct = device.disk.names("log").flatMap(name => device.disk.peek(name)!.trim().split("\n").map(line => JSON.parse(line))).filter(one => one.do?.some((each: { id?: string; set?: object }) => each.id === damagedKey && each.set && "due" in each.set)).at(-1)
    const [path, text] = encode([{ ...lastAct, act: "stranger0001.1", n: lastAct.n + 1, do: [{ ...lastAct.do[0], seen: [lastAct.act], set: { due: 7 } }] }], "log/import/stranger0001-1-1")
    device.disk.put(path, text)
    await world.run()
    const damagedItem = adaBoard.tasks.peek()!.byKey.get(damagedKey)!
    deepStrictEqual(menuOf(adaBoard, damagedKey).map(a => a.id), ["open"])
    strictEqual(adaBoard.stepsOf(damagedItem).length, 0)
    strictEqual((stateWord(adaBoard, damagedItem) as { props?: { change?: unknown } })?.props?.change, undefined)
  } finally {
    for (const f of stops.reverse()) f()
    ctrl.abort()
    await device.close()
  }
})

test("a value that somebody else has changed since it was shown is not written over: the draft comes back, and a second yes is about the new one", async () => {
  const { world, orbit, me, make, row } = await desk(Member), key = await make({ title: "Print the book", estimate: 2, due: "2027-01-04" }), ctrl = new AbortController(), stops: (() => void)[] = [], bob = orbit.as({ person: "bob" }, "window")
  try {
    const board = boardOn(orbit, me, ctrl.signal, stops), event = {} as Event
    await world.run()
    const shown = board.tasks.peek()!.byKey.get(key)!
    for (const [field, theirs, mine] of [["estimate", 4, 7], ["due", "2027-02-01", "2027-03-01"], ["priority", "high", "low"], ["start", "2027-01-02", "2027-01-03"]] as const) {
      await world.finish(bob.call(updateTask, { tasks: [key], set: { [field]: theirs } } as never))
      await world.run()
      strictEqual(await world.finish(board.write(shown, field, mine, event, { asks: true })), "changed", field)
      const stamp = board.changedStamp(key, field)
      deepStrictEqual([row(key)[field], stamp?.by?.person, board.credits(stamp, shown.row.$.private)], [theirs, "bob", true])
      strictEqual(await world.finish(board.write(shown, field, mine, event, { asks: true, seen: theirs })), "done")
      strictEqual(row(key)[field], mine)
    }
    await world.finish(bob.call(updateTask, { tasks: [key], set: { title: "Print the big book" } }))
    const again = board.tasks.peek()!.byKey.get(key)!
    await world.finish(bob.call(updateTask, { tasks: [key], set: { tags: { add: ["press"] } } } as never))
    strictEqual(await world.finish(board.write(again, "estimate", 9, event)), "done")
    deepStrictEqual([row(key).estimate, row(key).title, row(key).tags], [9, "Print the big book", ["press"]])
  } finally { for (const stop of stops.reverse()) stop(); ctrl.abort() }
})

function boardSurface(orbit: Orbit) {
  const end = new AbortController(), cleanups: (() => void)[] = [], view = {}
  const life = {
    ended: false,
    after() { return () => {} },
    frame() { return () => {} },
    seen() {},
    own(stop: () => void) { cleanups.push(stop); return stop },
    effect(run: () => void | (() => void)) { const stop = run(); if (stop) cleanups.push(stop); return () => stop?.() },
    on() { return () => {} },
  }
  const host = { keep: { read: () => undefined, write() {} }, language: { value: "en" as const, peek: () => "en" as const }, life: { ended: false }, front: () => ({ dialog: false }) }
  const ground = { host, view, clock: { now: () => 0, after: () => () => {} }, win: { value: {}, peek: () => ({}) }, report: (error: unknown) => { throw error } }
  const shelf = footShelf(ground as never, life as never, () => true)
  const stay = orbit.stay(orbit.me, end.signal)
  const viewBoard = new Board({ stay, ground, life, screen: { el: {}, signal: end.signal, title() {}, close() {}, input: { view: { layout: "list" } }, pressed: (event: unknown) => event ? orbit.press() : undefined } } as never, orbit.store.device, around)
  return {
    board: viewBoard, ground, shelf,
    close() { host.life.ended = true; end.abort(); for (const stop of cleanups.splice(0).reverse()) stop() },
  }
}

const click = { type: "click" } as Event
test("a step is about what the menu showed: a task that somebody has renamed since stays as it is, the line says so, and the next press names it as it is now", async () => {
  const { world, meet, ada, bob, key } = await apart(), { board, shelf, close } = boardSurface(ada.orbit), said = () => shelf.notes.peek().at(-1)!.spec.text[1]
  await world.run()
  const shown = () => { const item = board.tasks.peek()!.byKey.get(key)!; return [item, board.stepsOf(item).find(one => one.id === "delete")!] as const }, before = shown()
  await world.finish(bob.orbit.me.call(updateTask, { tasks: [key], set: { title: "Changed by Bob" } }))
  await meet()
  strictEqual(await world.finish(board.take(...before, click)), "changed")
  deepStrictEqual([ada.orbit.me.fate(tasks, key), said()], ["here", "Print the book has just been changed, so nothing was done; look at it again"])
  strictEqual(await world.finish(board.take(...shown(), click)), "done")
  deepStrictEqual([ada.orbit.me.fate(tasks, key), said()], ["deleted", "Changed by Bob: Moved to the trash"])
  close()
  for (const one of [ada, bob]) await one.device.close()
})

test("what goes along with a step goes at once and is counted in its line; what this person may not read stays, unnamed and uncounted, also when it was hidden only now", async () => {
  const world = new World(7), hidden = new Set<string>(), of = contract({ id: "access", name: { en: "Access", zh: "权限" }, guards: true })
  const guard: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: { sees: (_by, _of, key) => !hidden.has(key), may: () => ({ yes: true }) } })) }) }
  const device = new Member(world, [project, anchor, module, ...beside, board, guard], "ada"), orbit = await device.open(), hide = (...keys: string[]) => { hidden.clear(); for (const key of keys) hidden.add(key); orbit.rightsChanged() }
  await world.finish(orbit.part("board").start())
  const { board: shown, shelf, close } = boardSurface(orbit), said = () => shelf.notes.peek().at(-1)!.spec.text
  const make = async (title: string, parent?: TaskKey) => (await world.finish(orbit.me.call(createTask, { title, ...parent && { parent } }))).out.tasks[0]!
  const report = await make("Report"), open = await make("Open line", report), secret = await make("Secret line", report), other = await make("Another plan")
  const step = (key: TaskKey, id: string) => { const item = shown.tasks.peek()!.byKey.get(key)!; return [item, shown.stepsOf(item).find(one => one.id === id)!] as const }
  hide(secret)
  await world.run()
  strictEqual(await world.finish(shown.take(...step(report, "delete"), click)), "done")
  deepStrictEqual(said(), ["“Report”：已移到回收站，连同 1 个子任务", "Report: Moved to the trash, with 1 subtask"])
  hide()
  deepStrictEqual([report, open, secret].map(key => orbit.me.fate(tasks, key)), ["deleted", "deleted", "here"])
  await world.finish(shown.undo(click))
  deepStrictEqual([report, open].map(key => orbit.me.fate(tasks, key)), ["here", "here"])
  await world.run()
  const late = step(other, "archive")
  hide(other)
  strictEqual(await world.finish(shown.take(...late, click)), "refused")
  ok(!said().some(one => one.includes("Another plan")) && said()[1].includes("you may not be able to see it"), said()[1])
  close()
  await device.close()
})

test("only a step that is nothing without its reason asks for it, keeps what was written when somebody else was faster, and is taken after a look; every other one goes with one press", async () => {
  const { world, meet, ada, bob, key } = await apart(), { board, ground, close } = boardSurface(ada.orbit), status = () => ada.orbit.me.get(tasks, key)!.status
  type Node = { props?: { label?: readonly string[]; value?: { value: string }; blocked?: readonly string[]; onPress?: (from: object) => unknown; actions?: readonly { id: string; onPress: (from: object) => unknown }[]; exits?: readonly { label: readonly string[]; onPress: (from: object) => unknown }[] } }
  const slipOn = async () => {
    await world.run()
    let left = false
    const slip = new (StepSlip as unknown as new (props: object, ground: object) => { render(): unknown; componentWillUnmount(): void })({ board, item: board.tasks.peek()!.byKey.get(key)!, close() { left = true } }, ground)
    await world.run()
    const nodes = () => ([slip.render()].flat(3) as Node[]).filter(one => one?.props), button = (name: string) => nodes().find(one => one.props!.label?.[1] === name && one.props!.onPress)!.props!
    return { nodes, button, left: () => left, end: () => { slip.componentWillUnmount() }, step: (id: string) => world.finish(Promise.resolve(nodes().find(one => one.props!.actions)!.props!.actions!.find(one => one.id === id)!.onPress({ event: click }))) }
  }
  await world.finish(bob.orbit.me.call(submitTask, { tasks: [key] }))
  await meet()
  const back = await slipOn()
  await back.step("send-back")
  deepStrictEqual([status(), back.left(), back.button("Send back").blocked?.[1]], ["in-review", false, "What is missing"])
  back.nodes().find(one => one.props!.value)!.props!.value!.value = "Page 3"
  strictEqual(back.button("Send back").blocked, undefined)
  await world.finish(bob.orbit.me.call(updateTask, { tasks: [key], set: { title: "Changed by Bob" } }))
  await meet()
  strictEqual(back.button("Send back").blocked?.[1], "It has just been changed elsewhere. Look at it before you decide.")
  back.nodes().find(one => one.props!.exits?.length)!.props!.exits![0]!.onPress({ event: click })
  deepStrictEqual([back.button("Send back").blocked, back.nodes().find(one => one.props!.value)!.props!.value!.value], [undefined, "Page 3"])
  await world.finish(Promise.resolve(back.button("Send back").onPress!({ event: click })))
  deepStrictEqual([status(), back.left()], ["in-progress", true])
  back.end()
  const cancel = await slipOn()
  await cancel.step("cancel")
  deepStrictEqual([status(), cancel.left()], ["canceled", true])
  cancel.end()
  close()
  for (const one of [ada, bob]) await one.device.close()
})

test("in the trash list, Restore brings back a grandchild below a live middle at once, and names in its line what the live middle keeps back", async () => {
  const { world, meet, ada, bob, key: root } = await apart()
  const make = async (title: string, parent: TaskKey) => (await world.finish(ada.orbit.me.call(createTask, { title, parent }))).out.tasks[0] as TaskKey
  const middle = await make("Middle", root), sibling = await make("Sibling", root)
  await meet()
  const leaf = await make("Alice leaf", middle)
  await meet()
  const { board, ground, shelf, close } = boardSurface(ada.orbit)
  board.trash.value = 200
  await world.run()
  await world.finish(ada.orbit.me.call(deleteTask, { tasks: [root, middle, leaf, sibling] }, { expect: [root, middle, leaf, sibling].map(one => ada.orbit.me.get(tasks, one)!.$.revision), press: ada.orbit.press() }))
  await world.finish(bob.orbit.me.call(cancelTask, { tasks: [middle] }, { expect: [bob.orbit.me.get(tasks, middle)!.$.revision] }))
  await meet()
  const top = (await world.finish(ada.orbit.me.call(listDeleted, {}))).out.tasks.find((one: InTrash) => one.key === root) as InTrash
  deepStrictEqual([top.along.map(one => one.key), top.stays], [[sibling], [{ key: leaf, title: "Alice leaf" }]])
  board.inTrash.value = (await world.finish(ada.orbit.me.call(listDeleted, {}))).out
  strictEqual(await world.finish(board.restore(top, click)), "done")
  await meet()
  deepStrictEqual([root, middle, sibling, leaf].map(one => ada.orbit.me.fate(tasks, one)), ["here", "here", "here", "deleted"])
  strictEqual(shelf.notes.peek().at(-1)!.spec.text[1], "Print the book is back, with 1 of its subtasks; “Alice leaf” stayed in the trash")
  close()
  for (const one of [ada, bob]) await one.device.close()
})

test("a row goes between two others, below another, to another person and into a heading, each in one act that says before what it does, writes nobody else and is taken back", async () => {
  const { world, orbit, me, make, row } = await desk(Member), ctrl = new AbortController(), stops: (() => void)[] = [], event = {} as Event
  try {
    const guide = (await world.finish(me.call(createProject, { name: "Guide" }))).out.project, [a, b, c, d] = [await make({ title: "A" }), await make({ title: "B" }), await make({ title: "C", assignees: [{ to: "person", person: "bob" }] }), await make({ title: "D" })]
    const board = boardOn(orbit, me, ctrl.signal, stops, { view: { layout: "list", group: null, order: [{ field: "rank" }], levels: true } }), { moves } = new Rows(board)
    await world.run()
    const rows = () => board.shown.peek()!.rows.filter(one => one.kind === "item"), at = (key: TaskKey) => rows().find(one => one.id === key)!, order = () => rows().map(one => one.item.title).join("")
    const others = () => [a, b, d].map(key => row(key!).$.revision)
    const go = async (key: TaskKey, to: Spot) => { const said = moves.means(at(key), to); await world.finish(Promise.resolve(moves.onMove(at(key), to, event))); await world.run(); return "refused" in said ? said.refused[1] : said[1] }
    const between = (after: TaskKey | null, before: TaskKey | null): Spot => ({ at: "between", after: after && at(after).key, before: before && at(before).key })

    strictEqual(order(), "ABCD")
    const before = others()
    deepStrictEqual([await go(c, between(a, b)), order()], ["Put it here", "ACBD"])
    deepStrictEqual(others(), before)
    await world.finish(board.undo(event))
    await world.run()
    strictEqual(order(), "ABCD")
    deepStrictEqual([await go(a, between(d, null)), order(), await go(a, between(null, b)), order()], ["Put it here", "BCDA", "Put it here", "ABCD"])

    deepStrictEqual([await go(c, { at: "onto", id: at(a).key }), row(c).parent, order()], ["Subtask of A", a, "ACBD"])
    deepStrictEqual([await go(a, { at: "onto", id: at(c).key }), row(a).parent], [refusals.cycle.en, null])
    deepStrictEqual([await go(b, between(a, c)), row(b).parent], [refusals["different-parents"].en, null])
    deepStrictEqual([await go(c, between(b, d)), row(c).parent, order()], ["Put it here", null, "ABCD"])

    board.set({ order: [{ field: "title" }] })
    deepStrictEqual([await go(c, between(a, b)), order()], ["Put it here; the list will switch to manual order", "ACBD"])
    strictEqual(board.asked.peek().order?.[0]?.field, "rank")
    await world.finish(board.undo(event))
    await world.run()
    deepStrictEqual([order(), board.asked.peek().order?.[0]?.field], ["ABCD", "title"])
    board.set({ order: [{ field: "rank" }] })
    deepStrictEqual([await go(d, between(null, b)), order()], ["Put it here", "ADBC"])
    deepStrictEqual([await go(d, between(b, null)), order()], ["Put it here", "ABDC"])
    await world.finish(board.undo(event))
    await world.run()
    strictEqual(order(), "ADBC")
    await world.finish(me.call(moveTask, { tasks: [d], project: guide }))
    await world.run()
    board.set({ group: "project" })
    deepStrictEqual([await go(a, { at: "onto", id: at(d).key }), row(a).parent, row(a).project], ["Subtask of D · Move to Guide", d, guide])
    await world.finish(board.undo(event))
    await world.run()
    deepStrictEqual([row(a).parent, row(a).project], [null, null])
    board.set({ layout: "columns", group: "status", swimlane: "project" })
    strictEqual((moves.means(at(a), { at: "cell", id: "in-progress", band: guide }) as readonly string[])[1], "Move to In progress · Guide")
    board.set({ layout: "list", group: "project", swimlane: undefined })
    deepStrictEqual([await go(a, { at: "group", id: guide }), row(a).project, await go(d, { at: "group", id: "" }), row(d).project], ["Move to Guide", guide, "Move to No project", null])
    board.set({ group: "assignees" })
    deepStrictEqual([await go(c, { at: "group", id: "ada" }), row(c).assignees.map(one => one.person)], ["Move to Me", ["ada"]])
    deepStrictEqual([await go(c, { at: "group", id: "" }), row(c).assignees], ["Move to Nobody yet", []])
    deepStrictEqual(await go(c, { at: "onto", id: "gone" }), refusals["missing-id"].en)
    await world.finish(me.call(updateTask, { tasks: [b], set: { prerequisites: { add: [a] } } }))
    await world.run()
    const blocked = moves.means(at(b), { at: "onto", id: at(a).key })
    ok("refused" in blocked && blocked.refused[1] === moveTask.refuses!["circle"]!.en)
  } finally { ctrl.abort(); for (const stop of stops) stop() }
})
