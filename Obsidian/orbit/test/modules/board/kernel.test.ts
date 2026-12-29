import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, countWaiting, looks, moveCard, updateLook } from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject } from "../../../src/contracts/project.ts"
import { archiveTask, cancelTask, createTask, deletedPlaces, deleteTask, finishTask, listDeleted, submitTask, tasks, updateTask, type DeletedPlace, type InTrash, type Task, type TaskKey } from "../../../src/contracts/task.ts"
import { contract, implement, undo, type Module, type Orbit, type Refusal } from "../../../src/kernel/index.ts"
import { asAct, dropOf } from "../../../src/modules/board/moves.ts"
import { Board } from "../../../src/modules/board/view/board.ts"
import { actionsOf, stateWord, StepSlip } from "../../../src/modules/board/view/change.ts"
import { lineOf } from "../../../src/modules/board/view/rows.ts"
import { RestoreSlip } from "../../../src/modules/board/view/trash.ts"
import { Tasks } from "../../../src/modules/board/tasks.ts"
import { footShelf } from "../../../src/ui/parts/toast/toast.ts"
import { Hub } from "../../kit/world/carriers.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { Device as Member, docmodel, module, project } from "../task/fixture.ts"

const board: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [docmodel, { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") }, { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") }]
const code = (wanted: string) => (error: Refusal) => { strictEqual(error.code, wanted); return true }

async function desk(Kind: typeof Alone = Alone) {
  const world = new World(5), device = new Kind(world, [project, module, ...beside, board], "ada"), orbit: Orbit = await device.open(), { me } = orbit
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(me.call(createTask, input as never))).out.tasks[0] as TaskKey, row = (key: TaskKey) => me.get(tasks, key)!
  const seen = () => new Tasks([...me.all(tasks)], { look: me, me: me.me, device: orbit.store.device, workspace: me.workspace.kind, today: "2026-12-29" })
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

test("moveCard refuses what is not here, what is archived and what changes nothing", async () => {
  const { world, orbit, me, make, row } = await desk(), key = await make({ title: "One" }), move = (task: TaskKey, to: object) => world.finish(me.call(moveCard, { task, to }, { press: orbit.press() }))
  await rejects(move("task:nowhere" as TaskKey, { priority: "high" }), code("missing"))
  await rejects(move(key, {}), code("no-change"))
  await rejects(move(key, { status: "todo" }), code("no-change"))
  await world.finish(me.call(archiveTask, { tasks: [key] }, { press: orbit.press() }))
  await rejects(move(key, { status: "in-progress" }), code("archived"))
  deepStrictEqual([row(key).status, row(key).archived], ["todo", true])
})

test("no agent moves a card, whatever it changes", async () => {
  const { orbit, world, make } = await desk(), key = await make({ title: "One" }), agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent")
  await rejects(world.finish(agent.call(moveCard, { task: key, to: { priority: "high" } })))
})

test("what waits for a person is counted without a board, and in a team only what he accepts himself", async () => {
  const { world, me, make } = await desk(Member), key = await make({ title: "Mine to accept" })
  await make({ title: "Something else" })
  strictEqual((await world.finish(me.call(countWaiting, {}))).out.count, 0)
  await world.finish(me.call(submitTask, { tasks: [key] }))
  strictEqual((await world.finish(me.call(countWaiting, {}))).out.count, 1)
})

test("the board remembers on this device how it looked, and forgets it on demand", async () => {
  const { world, me } = await desk(), place = "ada/all", changed = { layout: "columns", filters: { overdue: [true] } }
  await world.finish(me.call(updateLook, { place, changed }))
  deepStrictEqual(me.get(looks, place)!.changed, changed)
  await world.finish(me.call(updateLook, { place, changed: null }))
  strictEqual(me.get(looks, place)!.changed, null)
})

async function apart() {
  const world = new World(9), hub = new Hub(world), desks: { readonly device: Member; readonly orbit: Orbit }[] = []
  for (const name of ["ada", "bob"]) {
    const device = new Member(world, [project, module, ...beside, board], name), orbit = await device.open()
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
  const lines = () => desks.map(({ orbit: { me, store } }) => { const { items } = new Tasks([...me.all(tasks)], { look: me, me: me.me, device: store.device, workspace: "team", today: "2026-12-29" }); return lineOf({ stay: me, today: { value: "2026-12-29" } } as unknown as Board, items[0]!) })
  await at(ada.orbit, "2027-01-05")
  await at(bob.orbit, "2027-01-10")
  deepStrictEqual(lines(), [null, null])
  await meet()
  for (const line of lines()) deepStrictEqual([line?.state, line?.label[1]], ["failed", "Due date: changed differently on two devices; open the task and choose"])
  await at(ada.orbit, "2027-01-08")
  await meet()
  deepStrictEqual(lines(), [null, null])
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
  const items = () => new Tasks([...me.all(tasks)], { look: me, me: me.me, device: orbit.store.device, workspace: "solo", today: "2026-12-29", deleted: places }).byKey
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
  const of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true })
  const guard: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: { sees: (by, _, key) => by.person !== "bob" || !hidden.has(key), may: () => ({ yes: true }) } })) }) }
  const device = new Member(world, [project, module, ...beside, board, guard], "ada")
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
    const { items } = new Tasks([...me.all(tasks)], { look: me, me: me.me, device: orbit.store.device, workspace: mode, today: "2026-12-29" })
    const line = lineOf({ alone: mode === "solo", stay: me, today: { value: "2026-12-29" }, personOf: (id: string) => id } as unknown as Board, items[0]!)
    strictEqual(line?.label[1], mode === "team" ? "Waits for acceptance; acceptor unknown" : "Waits for you to accept")
  }
})

test("#4379 #4396 #4356: board actions match task steps and fields, offer give-back without full editing, hide actions on damaged rows, and respect stay.may", async () => {
  let denyDelete = false
  const of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true })
  const guard: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: () => true,
    may: ({ operation }) => denyDelete && operation === deleteTask ? { yes: false, code: "forbidden", says: { en: "Denied", zh: "禁止" } } : { yes: true },
  } })) }) }
  const world = new World(11), device = new Member(world, [project, module, ...beside, board, guard], "ada")
  const orbit = await device.open(), ctrl = new AbortController(), stops: (() => void)[] = []
  try {
    await world.finish(orbit.part("board").start())
    const { out: { tasks: [key] } } = await world.finish(orbit.me.call(createTask, { title: "Locked", editing: "asker", assignees: [{ to: "person", person: "bob" }, { to: "person", person: "chen" }] }))
    const mkBoard = (who: Parameters<typeof orbit.stay>[0]) => {
      const stay = orbit.stay(who, ctrl.signal)
      return new Board({ stay, screen: { input: undefined, el: {}, pressed: () => orbit.press() }, life: { own: (f: () => void) => stops.push(f), effect() {}, seen() {}, after: () => () => {} }, ground: { host: { life: { ended: true }, keep: { read: () => null }, language: { value: "en" } }, clock: { now: () => Date.now() }, win: { value: { CSS: { escape: (s: string) => s } }, peek: () => ({ CSS: { escape: (s: string) => s } }) } } } as never, orbit.store.device)
    }
    const bobBoard = mkBoard(orbit.as({ person: "bob" }, "window")), adaBoard = mkBoard(orbit.me)
    await world.run()
    const menuOf = (b: Board, id: TaskKey) => actionsOf(b, { key: id, item: b.tasks.peek()!.byKey.get(id)! } as never)
    deepStrictEqual(menuOf(bobBoard, key!).map(a => a.id), ["open", "state", "give-back"])
    deepStrictEqual([bobBoard.mayField(bobBoard.tasks.peek()!.byKey.get(key!)!, "due"), bobBoard.mayField(bobBoard.tasks.peek()!.byKey.get(key!)!, "assignees")], [false, false])
    deepStrictEqual(menuOf(adaBoard, key!).map(a => a.id), ["open", "state", "due", "priority", "who", "archive", "delete"])
    denyDelete = true
    orbit.rightsChanged()
    await world.run()
    deepStrictEqual(menuOf(adaBoard, key!).map(a => a.id), ["open", "state", "due", "priority", "who", "archive"])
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
  const viewBoard = new Board({ stay, ground, life, screen: { el: {}, signal: end.signal, title() {}, close() {}, input: { view: { layout: "list" } }, pressed: (event: unknown) => event ? orbit.press() : undefined } } as never, orbit.store.device)
  return {
    board: viewBoard, ground, shelf,
    close() { host.life.ended = true; end.abort(); for (const stop of cleanups.splice(0).reverse()) stop() },
  }
}

test("after a rename while Delete is open, the message beside Undo names the title that was confirmed", async () => {
  const { world, meet, ada, bob, key } = await apart()
  const { board, ground, shelf, close } = boardSurface(ada.orbit)
  await world.run()
  const item = board.tasks.peek()!.byKey.get(key)!, click = { type: "click" }
  const slip = new (StepSlip as unknown as new (props: object, ground: object) => { render(): unknown[]; componentWillUnmount(): void })({ board, item, close() {}, first: "delete" }, ground)
  await world.run()
  const buttons = () => (slip.render().flat() as { props?: { exits?: { label: readonly string[]; onPress: (from: object) => unknown }[]; label?: readonly string[]; onPress?: (from: object) => unknown } }[])
    .filter(one => one?.props).flatMap(one => one.props!.exits ?? [one.props!]).filter(one => one.label && one.onPress)
  const press = (name: string) => world.finish(Promise.resolve(buttons().find(one => one.label![1] === name)!.onPress!({ event: click })))
  await world.finish(bob.orbit.me.call(updateTask, { tasks: [key], set: { title: "Changed by Bob" } }))
  await meet()
  strictEqual(buttons().some(one => one.label![1] === "Delete"), false)
  await press("I have seen it")
  await press("Delete")
  strictEqual(shelf.notes.peek().at(-1)!.spec.text[1], "Changed by Bob is in the trash")
  slip.componentWillUnmount()
  close()
  for (const one of [ada, bob]) await one.device.close()
})

test("in the trash list, Restore brings back a grandchild below a live middle, and asks and reports by name when the live middle blocks it", async () => {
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
  const slip = new (RestoreSlip as unknown as new (props: object, ground: object) => { render(): unknown[]; componentWillUnmount(): void })({ board, row: top, close() {} }, ground)
  const nodes = slip.render().flat() as { props?: { text?: readonly string[]; label?: readonly string[]; onPress?: (from: object) => unknown } }[]
  ok(nodes.some(one => one?.props?.text?.[1] === "“Alice leaf” can’t come back with it and stays in the trash."))
  const restoreBtn = nodes.find(one => one?.props?.label?.[1] === "Restore all 2")!
  await world.finish(Promise.resolve(restoreBtn.props!.onPress!({ event: { type: "click" } })))
  await meet()
  deepStrictEqual([root, middle, sibling, leaf].map(one => ada.orbit.me.fate(tasks, one)), ["here", "here", "here", "deleted"])
  strictEqual(shelf.notes.peek().at(-1)!.spec.text[1], "Print the book is back, with 1 of its subtasks; “Alice leaf” stayed in the trash")
  slip.componentWillUnmount()
  close()
  for (const one of [ada, bob]) await one.device.close()
})
