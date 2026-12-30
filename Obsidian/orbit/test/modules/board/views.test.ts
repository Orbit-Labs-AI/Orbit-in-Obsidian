import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardModule, copyViewLink, createView, deleteOwnView, deleteView, listBoard, listViews, looks, ownViews, updateLook, updateView, views, type BoardAnswer, type BoardView, type ViewKey } from "../../../src/contracts/board.ts"
import { privateFolder } from "../../../src/contracts/guard.ts"
import { surroundings } from "../../../src/contracts/services.ts"
import { transport, type CarrierState, type HeldWhy, type Transport } from "../../../src/contracts/sync.ts"
import { start as startTransfer } from "../../../src/contracts/transfer.ts"
import { files as vaultFiles, offer, updateSettings, type FileInfo, type Files, type Setup } from "../../../src/kernel/index.ts"
import { modules } from "../../../src/modules/index.ts"
import { hostDevice } from "../../../src/platform/host/form.ts"
import { legacyVault } from "../../../src/platform/services/transfer.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject } from "../../../src/contracts/project.ts"
import { archiveTask, cancelTask, createTask, deleteTask, finishTask, tasks, type TaskKey } from "../../../src/contracts/task.ts"
import { contract, implement, type Module, type Orbit, type Refusal } from "../../../src/kernel/index.ts"
import { Board } from "../../../src/modules/board/view/board.ts"
import { changedBetween, patchBetween, rebase, startOf, unsupportedIn, viewOf } from "../../../src/modules/board/views.ts"
import { viewActs, viewBeside, viewsLines } from "../../../src/modules/board/view/views.ts"
import { boardOn } from "./stand.ts"
import { Hub } from "../../kit/world/carriers.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { anchor, Device as Member, module as taskMod, project as projectMod } from "../task/fixture.ts"
import { data, type Data } from "./world.ts"

const board: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
]
const code = (wanted: string) => (error: Refusal) => { strictEqual(error.code, wanted); return true }

async function desk(Kind: typeof Alone = Alone, person = "ada") {
  const world = new World(7), device = new Kind(world, [projectMod, anchor, taskMod, ...beside, board], person), orbit = await device.open()
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks[0] as TaskKey
  return { world, device, orbit, me: orbit.me, make }
}

async function teamPair() {
  const world = new World(11), hub = new Hub(world)
  const pair: { readonly name: string; readonly device: Member; readonly orbit: Orbit }[] = []
  for (const name of ["ada", "bob"]) {
    const device = new Member(world, [projectMod, anchor, taskMod, ...beside, board], name), orbit = await device.open()
    await world.finish(orbit.part("board").start())
    pair.push({ name, device, orbit })
  }
  const sync = async () => {
    for (let round = 0; round < 2; round++) {
      for (const one of pair) {
        await world.finish(hub.meet(one.device, "git"))
        await world.run()
      }
    }
  }
  return { world, hub, ada: pair[0]!, bob: pair[1]!, sync }
}

test("a saved view keeps every choice, also that only the title is shown and that there are no groups, and gives each back when it is cleared", async () => {
  const { world, me } = await desk(), whole: BoardView = { layout: "table", search: "ink", filters: { priority: ["high"], due: { ref: "today" } }, group: null, order: [{ field: "title", direction: "desc" }], fields: [], levels: false, done: 5, showCanceled: true, showArchived: true, swimlane: "priority", checkboxes: "marked", density: "compact" }
  const starts = async () => (await world.finish(me.call(listViews, {}))).out.views.map(one => one.start), built = await starts()
  const { out: { view: key } } = await world.finish(me.call(createView, { name: " Only titles ", view: whole }))
  deepStrictEqual([me.get(views, key)!.name, changedBetween(viewOf(me.get(views, key)!), whole).size], ["Only titles", 0])
  deepStrictEqual(await starts(), [...built, key])
  await world.finish(me.call(updateView, { view: key, set: { fields: ["due"], search: "press" }, clear: ["group", "showArchived"], drop: ["priority"] }))
  const now = viewOf(me.get(views, key)!)
  deepStrictEqual([now.fields, now.search, "group" in now, "showArchived" in now, now.filters], [["due"], "press", false, false, { due: { ref: "today" } }])
  await world.finish(me.call(updateView, { view: key, clear: ["filters", "fields"] }))
  deepStrictEqual(["filters", "fields"].map(field => field in viewOf(me.get(views, key)!)), [false, false])
  deepStrictEqual(unsupportedIn(now).map(one => one.en), ["swimlanes"])
  deepStrictEqual(unsupportedIn({ layout: "canvas" }).map(one => one.en), ["canvas layout"])
  deepStrictEqual(unsupportedIn({ layout: "columns", swimlane: "priority" }), [])
  deepStrictEqual(unsupportedIn({ layout: "table", swimlane: "priority" }).map(one => one.en), ["swimlanes"])
  deepStrictEqual(unsupportedIn({ layout: "list", swimlane: "priority" }).map(one => one.en), ["swimlanes"])
})

test("a view has a name of its own, neither one that is there already nor that of a view which is always there", async () => {
  const { world, me } = await desk(), make = (name: string) => world.finish(me.call(createView, { name, view: { layout: "list" } })), { out: { view: key } } = await make("Weekly")
  for (const name of ["weekly ", "ＷＥＥＫＬＹ", "All tasks", "全部任务", "today"]) await rejects(make(name), code("taken"), name)
  await rejects(make("  "), code("unnamed"))
  await rejects(world.finish(me.call(updateView, { view: key, name: "Today" })), code("taken"))
  await rejects(world.finish(me.call(createView, { name: "Ours", view: {}, shared: true })), code("not-shared"))
  await rejects(world.finish(me.call(deleteView, { view: key })), code("unseen"))
  await world.finish(me.call(deleteView, { view: key }, { expect: [me.get(views, key)!.$.revision] }))
  strictEqual(me.get(views, key), undefined)
})

test("Today can't be saved as a view, and a view that has it from elsewhere opens as a list on the board and in board.list", async () => {
  const from = await desk(), { world, me } = from, key = await saved(from, "Mine", { layout: "list" })
  await from.make({ title: "Someday", status: "backlog" })
  await rejects(world.finish(me.call(createView, { name: "Day", view: { layout: "today" } })), code("today"))
  await rejects(world.finish(me.call(updateView, { view: key, set: { layout: "today" } })), code("today"))
  deepStrictEqual(viewOf({ ...me.get(views, key)!, layout: "today" }), { layout: "list" })
  const { opened, close } = await open(from, { start: key, view: { layout: "today" } })
  deepStrictEqual([opened.today.value, opened.start.value, opened.gone.value], [true, "all", null])
  await close()
})

test("in a team a private view stays on the device, a shared one belongs to its maker, and nobody sets the first one before there are maintainers", async () => {
  const { world, ada, bob, sync } = await teamPair(), create = async (name: string, view: BoardView, shared: boolean) => (await world.finish(ada.orbit.me.call(createView, { name, view, shared }))).out.view
  const secret = await create("Ada secret filter", { layout: "list", search: "confidential" }, false), sprint = await create("Team sprint", { layout: "columns", filters: { priority: ["high"] } }, true)
  ok(ada.orbit.me.get(ownViews, secret))
  await sync()
  for (const file of ada.device.disk.names("log")) for (const word of ["Ada secret filter", "confidential"]) strictEqual((ada.device.disk.peek(file) ?? "").includes(word), false, file)
  const seen = (await world.finish(bob.orbit.me.call(listViews, {}))).out.views
  deepStrictEqual(seen.map(one => [one.start, one.shared, one.mine]), [["today", false, false], ["all", false, false], ["mine", false, false], ["agents", false, false], [sprint, true, false]])
  await rejects(world.finish(bob.orbit.me.call(listBoard, { start: secret })), code("no-view"))
  await rejects(world.finish(bob.orbit.me.call(updateView, { view: sprint, name: "Hijacked" })), code("not-yours"))
  await rejects(world.finish(bob.orbit.me.call(deleteView, { view: sprint }, { expect: [bob.orbit.me.get(views, sprint)!.$.revision] })), code("not-yours"))
  for (const one of [ada, bob]) await rejects(world.finish(one.orbit.me.call(updateView, { view: sprint, first: true })), code("maintainers-only"))
  await rejects(world.finish(ada.orbit.me.call(deleteOwnView, { view: sprint }, { expect: [ada.orbit.me.get(ownViews, secret)!.$.revision] })), code("missing"))
  const adaAgent = ada.orbit.as({ person: ada.orbit.me.me, agent: { id: "alphaino" } }, "agent")
  const bobAgent = bob.orbit.as({ person: bob.orbit.me.me, agent: { id: "alphaino" } }, "agent")
  await world.finish(adaAgent.call(updateView, { view: sprint, name: "Sprint agent" }, { expect: [ada.orbit.me.get(views, sprint)!.$.revision] }))
  strictEqual(ada.orbit.me.get(views, sprint)?.name, "Sprint agent")
  await rejects(world.finish(bobAgent.call(deleteView, { view: sprint }, { expect: [bob.orbit.me.get(views, sprint)!.$.revision] })), code("not-yours"))
  await world.finish(adaAgent.call(deleteView, { view: sprint }, { expect: [ada.orbit.me.get(views, sprint)!.$.revision] }))
  strictEqual(ada.orbit.me.get(views, sprint), undefined)
  await world.finish(adaAgent.call(deleteOwnView, { view: secret }, { expect: [ada.orbit.me.get(ownViews, secret)!.$.revision] }))
  strictEqual(ada.orbit.me.get(ownViews, secret), undefined)
  strictEqual(copyViewLink.agent, "may")
})

test("my changes are laid over what a view has become, choice by choice and filter by filter, and only what both have changed differently clashes", () => {
  const base: BoardView = { layout: "list", search: "ink", filters: { priority: ["high"], status: ["todo"] } }, mine: BoardView = { layout: "columns", search: "ink", filters: { priority: ["low"] } }
  deepStrictEqual(rebase(base, mine, { ...base, search: "press" }), { view: { layout: "columns", search: "press", filters: { priority: ["low"] } }, clash: new Set() })
  deepStrictEqual(rebase(base, mine, { layout: "table", filters: { priority: ["low"], status: ["todo"], tags: ["x"] } }), { view: { layout: "columns", filters: { priority: ["low"], tags: ["x"] } }, clash: new Set(["layout"]) })
  deepStrictEqual(patchBetween(base, mine), { set: { layout: "columns", filters: { priority: ["low"] } }, drop: ["status"] })
  deepStrictEqual(patchBetween(base, { layout: "list", filters: { status: ["todo"], priority: ["high"] }, group: null, fields: [] }), { set: { group: null, fields: [] }, clear: ["search"] })
  strictEqual(changedBetween({ filters: { status: ["todo", "done"] } }, { filters: { status: ["done", "todo"] }, search: "" }).size, 0)
})

async function open(from: Awaited<ReturnType<typeof desk>>, input?: object, who = from.me) {
  const stops: (() => void)[] = [], end = new AbortController(), shown = boardOn(from.orbit, who, end.signal, stops, input), event = {} as Event
  await from.world.run()
  return { board: shown, opened: shown.opened, event, async close() { shown.opened.keep(); await from.world.run(); for (const stop of stops.reverse()) stop(); end.abort() } }
}
const saved = async ({ world, me }: Awaited<ReturnType<typeof desk>>, name: string, view: BoardView, shared = false) => (await world.finish(me.call(createView, { name, view, ...shared && { shared } }))).out.view

test("Keep writes only what I have changed and leaves beside it what somebody else has written meanwhile", async () => {
  const from = await desk(Member), { world, me, orbit } = from, key = await saved(from, "High", { layout: "list", filters: { priority: ["high"] } }, true), { board, opened, event, close } = await open(from, undefined)
  opened.select(key)
  board.show("columns")
  await world.finish(orbit.me.call(updateView, { view: key, set: { search: "mudflat" } }))
  await world.run()
  deepStrictEqual([board.view.value.layout, board.view.value.search, opened.clash.value], ["columns", "mudflat", null])
  const back = await world.finish(opened.save(event))
  deepStrictEqual(viewOf(me.get(views, key)!), { layout: "columns", search: "mudflat", filters: { priority: ["high"] } })
  strictEqual(opened.changed.value, false)
  board.did("x", ["x", "x"], back!)
  await world.finish(board.undo(event))
  deepStrictEqual(viewOf(me.get(views, key)!), { layout: "list", search: "mudflat", filters: { priority: ["high"] } })
  await close()
})

test("what both of us have changed is asked, with who did it, before anything is written; theirs or mine is one press, also after a restart", async () => {
  const from = await desk(Member), { world, me } = from, key = await saved(from, "High", { layout: "list" }, true)
  for (const theirs of [true, false]) {
    const first = await open(from)
    first.opened.select(key)
    first.board.set({ search: "mine", levels: false })
    await first.close()
    await world.finish(me.call(updateView, { view: key, set: { search: `theirs ${theirs}` } }))
    const { board, opened, event, close } = await open(from)
    const { paths, wrote } = opened.clash.value!
    deepStrictEqual([opened.start.value, board.view.value.search, [...paths], wrote.by?.person], [key, "mine", ["search"], "ada"])
    strictEqual(wrote.act, me.get(views, key)!.$.last.act)
    strictEqual(await world.finish(opened.save(event)), null)
    strictEqual(viewOf(me.get(views, key)!).search, `theirs ${theirs}`)
    opened.settle(theirs)
    strictEqual(board.view.value.search, theirs ? `theirs ${theirs}` : "mine")
    await world.finish(opened.save(event))
    deepStrictEqual([viewOf(me.get(views, key)!).search, viewOf(me.get(views, key)!).levels], [theirs ? `theirs ${theirs}` : "mine", false])
    await world.finish(me.call(updateView, { view: key, clear: ["search", "levels"] }))
    await close()
  }
})

test("a clash that nobody has settled is asked again after every restart and holds back Keep; what is settled is not asked again", async () => {
  const from = await desk(Member), { world, me } = from, key = await saved(from, "High", { layout: "list" }, true), first = await open(from)
  first.opened.select(key)
  first.board.set({ search: "mine" })
  await world.finish(me.call(updateView, { view: key, set: { search: "theirs", levels: false } }))
  await world.run()
  deepStrictEqual([...first.opened.clash.value!.paths], ["search"])
  await first.close()
  await world.finish(me.call(updateView, { view: key, set: { levels: true } }))
  for (let round = 0; round < 2; round++) {
    const { board, opened, event, close } = await open(from)
    deepStrictEqual([[...opened.clash.value!.paths], board.view.value.search, board.view.value.levels, opened.seen().search], [["search"], "mine", true, "theirs"])
    strictEqual(await world.finish(opened.save(event)), null)
    if (round) opened.settle(false)
    await close()
  }
  const { board, opened, close } = await open(from)
  deepStrictEqual([opened.clash.value, board.view.value.search, opened.changed.value], [null, "mine", true])
  await close()
})

test("a draft whose view was deleted while the board was closed is offered as a new view, and All tasks opens plain", async () => {
  for (const change of [true, false]) {
    const from = await desk(), { world, me } = from, key = await saved(from, "High", { layout: "columns", filters: { priority: ["high"] } }), first = await open(from)
    first.opened.select(key)
    if (change) first.board.set({ search: "ink" })
    await first.close()
    await world.finish(me.call(deleteView, { view: key }, { expect: [me.get(views, key)!.$.revision] }))
    const { board, opened, close } = await open(from)
    deepStrictEqual([opened.start.value, board.view.value, opened.gone.value], ["all", { layout: "list" }, { draft: change ? { layout: "columns", filters: { priority: ["high"] }, search: "ink" } : null }])
    await close()
  }
})

test("Undo of a renamed or kept view takes back only that change: what another window wrote since stays, for a view of the space and for one of this device", async () => {
  for (const Kind of [Alone, Member]) {
    const from = await desk(Kind), { world, me } = from, key = await saved(from, "High", { layout: "list" }), { board, opened, event, close } = await open(from)
    opened.select(key)
    board.did("board.view", ["renamed", "renamed"], await world.finish(opened.rename(opened.saved.value!, "Mine", event)))
    await world.finish(me.call(updateView, { view: key, name: "Later" }))
    await world.finish(board.undo(event))
    strictEqual(opened.saved.value!.name, "Later")
    board.set({ search: "ink" })
    board.did("board.view", ["kept", "kept"], (await world.finish(opened.save(event)))!)
    await world.finish(me.call(updateView, { view: key, set: { search: "later" } }))
    await world.finish(board.undo(event))
    strictEqual(viewOf(opened.saved.value!).search, "later")
    await close()
  }
})

test("Undo after Save as removes the new view and shows what was there before, not the change before it", async () => {
  for (const Kind of [Alone, Member]) {
    const from = await desk(Kind), { world } = from, high = await saved(from, "High", { layout: "list" }), { board, opened, event, close } = await open(from)
    opened.select(high)
    board.did("board.view", ["renamed", "renamed"], await world.finish(opened.rename(opened.saved.value!, "Renamed", event)))
    board.set({ search: "ink" })
    board.did("board.view", ["saved", "saved"], await world.finish(opened.create("Copy", board.view.value, false, event)))
    strictEqual(board.name.value[1], "Copy")
    await world.finish(board.undo(event))
    await world.run()
    deepStrictEqual([opened.all.value.own.map(one => one.name), opened.start.value, board.view.value.search, opened.changed.value, opened.gone.value], [["Renamed"], high, "ink", true, null])
    await close()
  }
})

test("Delete and Rename are about the revision that the question showed", async () => {
  const from = await desk(), { world, me } = from, key = await saved(from, "Delete me", { layout: "list" }), { opened, event, close } = await open(from)
  opened.select(key)
  const shown = opened.saved.value!
  await world.finish(me.call(updateView, { view: key, name: "Do not delete me" }))
  await rejects(world.finish(opened.delete(shown, event)), code("changed"))
  await rejects(world.finish(opened.rename(shown, "Mine", event)), code("changed"))
  deepStrictEqual([me.get(views, key)!.name, opened.start.value], ["Do not delete me", key])
  await close()
})

test("a view that somebody deletes while it is open leaves All tasks as it is, without its filters, and offers what I had changed", async () => {
  const from = await desk(), { world, me } = from, gone = async (change: boolean) => {
    const key = await saved(from, "High", { layout: "columns", filters: { priority: ["high"] } }), { board, opened, close } = await open(from)
    opened.select(key)
    if (change) board.set({ search: "ink" })
    await world.finish(me.call(deleteView, { view: key }, { expect: [me.get(views, key)!.$.revision] }))
    await world.run()
    const found = [opened.start.value, board.view.value, board.layout.value, opened.gone.value]
    await close()
    return found
  }
  deepStrictEqual(await gone(false), ["all", { layout: "list" }, "list", { draft: null }])
  deepStrictEqual(await gone(true), ["all", { layout: "list" }, "list", { draft: { layout: "columns", filters: { priority: ["high"] }, search: "ink" } }])
})

test("Undo after deleting a view brings back that view and not the change before it, for a view of the space and for one of this device", async () => {
  for (const Kind of [Alone, Member]) {
    const from = await desk(Kind), { world, me } = from, high = await saved(from, "High", { layout: "list" }), normal = await saved(from, "Normal", { layout: "table", search: "ink" }), { board, opened, event, close } = await open(from), names = () => opened.all.value.own.map(one => one.name).sort()
    opened.select(high)
    board.did("board.view", ["renamed", "renamed"], await world.finish(opened.rename(opened.saved.value!, "Renamed high", event)))
    opened.select(normal)
    board.did("board.view", ["deleted", "deleted"], await world.finish(opened.delete(opened.saved.value!, event)))
    deepStrictEqual([names(), opened.start.value, opened.gone.value], [["Renamed high"], "all", null])
    await world.finish(board.undo(event))
    await world.run()
    deepStrictEqual([names(), board.name.value[1], board.view.value], [["Normal", "Renamed high"], "Normal", { layout: "table", search: "ink" }])
    ok(me)
    await close()
  }
})

test("a visit by a link keeps nothing: neither reading, changing nor going back to the saved one touches what this device has", async () => {
  const from = await desk(), key = await saved(from, "High", { layout: "list", filters: { priority: ["high"] } }), first = await open(from)
  first.opened.select(key)
  first.board.show("columns")
  await first.close()
  const visit = await open(from, { start: key })
  strictEqual(visit.board.layout.value, "list")
  visit.board.set({ search: "visitor" })
  visit.opened.reset()
  await visit.close()
  const again = await open(from)
  deepStrictEqual([again.opened.start.value, again.board.layout.value, again.board.view.value.search, again.opened.changed.value], [key, "columns", undefined, true])
  await again.close()
  const lost = await open(from, { start: "view:nowhere" })
  deepStrictEqual([lost.opened.start.value, lost.board.view.value, lost.opened.gone.value], ["all", { layout: "list" }, { draft: null }])
  await lost.close()
})

test("what was changed a moment before the board is closed is there when it is opened again", { tags: ["board.unsaved-guard", "board.device-view"] }, async () => {
  const from = await desk(), end = new AbortController(), shown = boardOn(from.orbit, from.me, end.signal, [])
  await from.world.run()
  shown.show("columns")
  shown.set({ search: "ink" })
  await from.device.close()
  const again = await from.device.open()
  await from.world.finish(again.part("board").start())
  deepStrictEqual([again.me.get(looks, "ada")!.opened, again.me.get(looks, "ada/all")!.changed], ["all", { layout: "columns", search: "ink" }])
})

test("Today waits for no saved view: its search opens All tasks, and the saved view is as it was", async () => {
  const from = await desk(), key = await saved(from, "High", { layout: "table", filters: { priority: ["high"] } }), { board, opened, close } = await open(from)
  deepStrictEqual([board.layout.value, board.name.value[1]], ["today", "Today"])
  opened.select(key)
  board.show("today")
  deepStrictEqual([board.layout.value, board.name.value[1]], ["today", "Today"])
  board.search("ink")
  deepStrictEqual([opened.start.value, board.layout.value, board.view.value], ["all", "list", { layout: "list", search: "ink" }])
  board.search("")
  strictEqual(board.layout.value, "today")
  opened.select(key)
  strictEqual(opened.changed.value, false)
  await close()
})

test("a saved view that has only a filter opens alike on the board and in board.list", { tags: ["board.list"] }, async () => {
  const from = await desk(), { world, me, make } = from
  for (const priority of ["high", "low"]) await make({ title: priority, priority })
  const key = await saved(from, "High", { filters: { priority: ["high"] } }), { board, close } = await open(from, { start: key }), { out } = await world.finish(me.call(listBoard, { start: key }))
  deepStrictEqual([board.layout.value, board.shown.value!.count, out.count], ["list", 1, 1])
  strictEqual(startOf(me, { workspace: "solo", me: "ada", device: "x" }, { view: { layout: "today" } })!.start, "today")
  await rejects(world.finish(me.call(listBoard, { start: key, after: "task:gone" })), code("no-place"))
  await close()
})

async function seedDataset(orbit: Orbit, world: World, dataset: Data) {
  const projectMap = new Map<string, string>()
  for (const p of dataset.projects) {
    const { out: { project } } = await world.finish(orbit.me.call(createProject, { name: p.name }))
    projectMap.set(p.id, project)
  }
  const seen = new Set<string>(), states = new Set(["backlog", "todo", "in-progress", "in-review", "done", "canceled"])
  for (const raw of dataset.tasks) {
    if ((raw.kind ?? "task") !== "task" || !states.has(raw.status) || !raw.title.trim() || seen.has(raw.id)) continue
    seen.add(raw.id)
    const status = raw.status === "done" || raw.status === "canceled" || raw.status === "in-review" ? "todo" : raw.status
    const validDue = raw.due && /^\d{4}-\d{2}-\d{2}$/.test(raw.due) && !Number.isNaN(Date.parse(raw.due)) ? (raw.due as `${number}-${string}-${string}`) : undefined
    const projectKey = raw.project ? projectMap.get(raw.project) : undefined
    const { out: { tasks: [key] } } = await world.finish(orbit.me.call(createTask, {
      title: raw.title,
      status: status as "backlog" | "todo" | "in-progress",
      priority: (raw.priority ?? "none") as "none" | "low" | "medium" | "high" | "urgent",
      ...(projectKey && { project: projectKey as `project:${string}` }),
      ...(validDue && { due: validDue }),
      tags: raw.labels ?? [],
    }))
    const rev = orbit.me.get(tasks, key!)!.$.revision
    if (raw.status === "done") await world.finish(orbit.me.call(finishTask, { tasks: [key!] }, { expect: [rev], press: orbit.press() }))
    else if (raw.status === "canceled") await world.finish(orbit.me.call(cancelTask, { tasks: [key!] }, { expect: [rev], press: orbit.press() }))
  }
}

for (const name of ["ugly", "solo", "broken"] as const) {
  test(`board.list counts match slow direct counts and paginate cleanly on ${name}.json`, { tags: ["board.list"] }, async () => {
    const dataset = data(name)
    const { world, orbit, me } = await desk(dataset.workspace.solo ? Alone : Member, dataset.workspace.me)
    await seedDataset(orbit, world, dataset)

    const allTasks = [...me.all(tasks)]
    const openCount = allTasks.filter(t => !t.archived && t.status !== "done" && t.status !== "canceled").length
    const doneCount = allTasks.filter(t => !t.archived && t.status === "done").length
    const canceledCount = allTasks.filter(t => !t.archived && t.status === "canceled").length

    const listRes = (await world.finish(me.call(listBoard, { start: "all" }))).out
    strictEqual(listRes.count, openCount)
    strictEqual(listRes.hidden.done, doneCount)
    strictEqual(listRes.hidden.canceled, canceledCount)
    strictEqual(listRes.all, openCount + doneCount)
    strictEqual(listRes.done, doneCount)

    const pagedIds: string[] = []
    let cursor: string | null = null
    do {
      const page: BoardAnswer = (await world.finish(me.call(listBoard, { start: "all", limit: 7, ...(cursor ? { after: cursor } : {}) }))).out
      strictEqual(page.count, openCount)
      strictEqual(page.hidden.done, doneCount)
      for (const r of page.rows) if (r.kind === "item") pagedIds.push(r.id)
      cursor = page.more
    } while (cursor !== null)
    strictEqual(pagedIds.length, openCount)
    strictEqual(new Set(pagedIds).size, openCount)

    if (allTasks.length > 0) {
      const firstKey = allTasks[0]!.key
      await world.finish(me.call(archiveTask, { tasks: [firstKey] }, { press: orbit.press() }))
      const withArchived = (await world.finish(me.call(listBoard, { view: { layout: "list", showArchived: true, done: "all", showCanceled: true } }))).out
      strictEqual(withArchived.count, allTasks.length)
      strictEqual(withArchived.hidden.archived, 0)
      const withoutArchived = (await world.finish(me.call(listBoard, { view: { layout: "list", done: "all", showCanceled: true } }))).out
      strictEqual(withoutArchived.hidden.archived, 1)
    }
  })
}

test("what this device remembers of the board is written field by field, and by each person only for himself", { tags: ["board.device-view"] }, async () => {
  const { world, me, orbit } = await desk(Member), bob = orbit.as({ person: "bob" }, "window")
  await world.finish(me.call(updateLook, { opened: "all" }))
  await world.finish(me.call(updateLook, { changed: { layout: "columns", fields: [] } }))
  await world.finish(me.call(updateLook, { start: "view:one", changed: { search: "mine" } }))
  await world.finish(bob.call(updateLook, { start: "view:one", changed: { search: "his" } }))
  await rejects(world.finish(bob.call(updateLook, { place: "ada/view:one", changed: null } as never)), code("invalid"))
  const { opened, changed, base } = me.get(looks, "ada")!
  deepStrictEqual([opened, changed, base], ["all", { layout: "columns", fields: [] }, null])
  deepStrictEqual(["ada/view:one", "bob/view:one"].map(place => me.get(looks, place)!.changed), [{ search: "mine" }, { search: "his" }])
})

test("board.list cuts rows to what the caller may see for Ada, Bob, and an agent", { tags: ["board.list"] }, async () => {
  const { world, ada, bob, sync } = await teamPair()
  const { out: { tasks: [adaTask] } } = await world.finish(ada.orbit.me.call(createTask, {
    title: "Ada task", assignees: [{ to: "person", person: "ada" }],
  }))
  const { out: { tasks: [bobTask] } } = await world.finish(bob.orbit.me.call(createTask, {
    title: "Bob task", assignees: [{ to: "person", person: "bob" }],
  }))
  const { out: { tasks: [agentTask] } } = await world.finish(ada.orbit.me.call(createTask, {
    title: "Ada agent task", assignees: [{ to: "agent", person: "ada", agent: "codex" }],
  }))
  const { out: { view: privKey } } = await world.finish(ada.orbit.me.call(createView, {
    name: "Ada private list", view: { layout: "list", search: "Ada" }, shared: false,
  }))
  const { out: { view: sharedMeKey } } = await world.finish(ada.orbit.me.call(createView, {
    name: "Assigned to me", view: { layout: "list", filters: { assignees: [{ ref: "me" }] } }, shared: true,
  }))
  await sync()

  const idsOf = (ans: BoardAnswer) => ans.rows.flatMap(r => r.kind === "item" ? [r.id] : [])

  const adaMine = (await world.finish(ada.orbit.me.call(listBoard, { start: "mine" }))).out
  ok(idsOf(adaMine).includes(adaTask!))
  strictEqual(idsOf(adaMine).includes(bobTask!), false)

  const bobMine = (await world.finish(bob.orbit.me.call(listBoard, { start: "mine" }))).out
  ok(idsOf(bobMine).includes(bobTask!))
  strictEqual(idsOf(bobMine).includes(adaTask!), false)

  const adaShared = (await world.finish(ada.orbit.me.call(listBoard, { start: sharedMeKey }))).out
  deepStrictEqual(idsOf(adaShared), [adaTask!])
  const bobShared = (await world.finish(bob.orbit.me.call(listBoard, { start: sharedMeKey }))).out
  deepStrictEqual(idsOf(bobShared), [bobTask!])

  const adaPriv = (await world.finish(ada.orbit.me.call(listBoard, { start: privKey }))).out
  strictEqual(adaPriv.count, 2)
  await rejects(world.finish(bob.orbit.me.call(listBoard, { start: privKey })), code("no-view"))

  const adaAgent = ada.orbit.as({ person: "ada", agent: { id: "codex" } }, "agent")
  const agentRead = (await world.finish(adaAgent.call(listBoard, { start: "agents" }))).out
  deepStrictEqual(idsOf(agentRead), [agentTask!])
  const agentPriv = (await world.finish(adaAgent.call(listBoard, { start: privKey }))).out
  strictEqual(agentPriv.count, 2)
  const bobAgent = bob.orbit.as({ person: "bob", agent: { id: "codex" } }, "agent")
  await rejects(world.finish(bobAgent.call(listBoard, { start: privKey })), code("no-view"))
})

test("board.list places every task as the board does, also below a deleted one, and never tells a project that its caller may not see", { tags: ["board.list"] }, async () => {
  const world = new World(7), hidden = new Set<string>(), title = { en: "Access", zh: "权限" }, of = contract({ id: "access", name: title, what: title, guards: true })
  const guard: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: { sees: (by, _, key) => !by.agent || !hidden.has(key), may: () => ({ yes: true }) } })) }) }
  const device = new Member(world, [projectMod, anchor, taskMod, ...beside, board, guard], "ada"), orbit = await device.open(), { me } = orbit, agent = orbit.as({ person: "ada", agent: { id: "codex" } }, "agent")
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(me.call(createTask, input as never))).out.tasks[0]!
  const { out: { project } } = await world.finish(me.call(createProject, { name: "Quiet" })), top = await make({ title: "Top", project }), middle = await make({ title: "Middle", parent: top }), leaf = await make({ title: "Leaf", parent: middle })
  await world.finish(me.call(deleteTask, { tasks: [middle] }, { expect: [me.get(tasks, middle)!.$.revision], press: orbit.press() }))
  const stops: (() => void)[] = [], end = new AbortController(), screen = boardOn(orbit, me, end.signal, stops, { start: "all" })
  await world.run()
  const list = async () => (await world.finish(agent.call(listBoard, { start: "all", view: { layout: "list", group: "project" } }))).out
  const places = (rows: readonly { readonly kind: string; readonly item?: unknown }[]) => rows.flatMap(row => { const item = row.item as { key: string; parent: string | null; project: string | null } | undefined; return row.kind === "item" ? [[item!.key, item!.parent, item!.project]] : [] })
  deepStrictEqual(places((await list()).rows), [[top, null, project], [leaf, top, project]])
  deepStrictEqual(places((await list()).rows), places(screen.shown.value!.rows))
  hidden.add(project)
  orbit.rightsChanged()
  await world.run()
  strictEqual(JSON.stringify(await list()).includes(project), false)
  hidden.add(middle)
  orbit.rightsChanged()
  await world.run()
  strictEqual(JSON.stringify(await list()).includes(middle), false)
  for (const stop of stops.reverse()) stop()
  end.abort()
  await device.close()
})

test("two people may both have an agent of the same name: each has a face, a count and a filter of its own, and the name says whose it is", async () => {
  for (const owners of [["ada", "bob"], ["bob", "ada"]]) {
    const from = await desk(Member), { board, opened, close } = await open(from), key: Record<string, TaskKey> = {}, rows = () => board.shown.value!.rows.flatMap(row => row.kind === "item" ? [row.item.key] : [])
    for (const person of owners) key[person] = await from.make({ title: person, assignees: [{ to: "agent", person, agent: "alphaino" }] })
    await from.world.run()
    opened.select("all")
    const faces = board.counts.value.values["assignees"]!.filter(one => one.count > 0)
    deepStrictEqual(faces.map(one => [one.value, one.label, one.count]).sort(), [["ada/alphaino", "AlphainO (Me)", 1], ["bob/alphaino", "AlphainO (Somebody not known yet)", 1]])
    board.only("assignees", "bob/alphaino")
    deepStrictEqual(rows(), [key["bob"]])
    opened.select("agents")
    deepStrictEqual(rows(), [key["ada"]])
    deepStrictEqual((await from.world.finish(from.me.call(listBoard, { start: "agents" }))).out.rows.flatMap(row => row.kind === "item" ? [row.key.includes(key["ada"]!)] : []), [true])
    await close()
  }
})

test("saved views and board.list stay responsive on 2,000 tasks", async () => {
  const { world, me } = await desk(Alone, "ada")
  const projectKeys: string[] = []
  for (let p = 0; p < 6; p++) {
    const { out: { project } } = await world.finish(me.call(createProject, { name: `Project ${p + 1}` }))
    projectKeys.push(project)
  }
  const priorities = ["none", "low", "medium", "high", "urgent"] as const
  const statuses = ["backlog", "todo", "in-progress"] as const
  const total = 2_000
  for (let batch = 0; batch < total; batch += 200) {
    const pending: PromiseLike<unknown>[] = []
    for (let i = batch; i < Math.min(batch + 200, total); i++) {
      pending.push(me.call(createTask, {
        title: `Scale task ${i + 1}`,
        status: statuses[i % statuses.length]!,
        priority: priorities[i % priorities.length]!,
        project: projectKeys[i % projectKeys.length]! as `project:${string}`,
      }))
    }
    await world.finish(Promise.all(pending))
  }
  strictEqual([...me.all(tasks)].length, total)

  const { out: { view: highKey } } = await world.finish(me.call(createView, {
    name: "High priority scale", view: { layout: "list", filters: { priority: ["high", "urgent"] }, group: "project" },
  }))
  const { out: { view: colsKey } } = await world.finish(me.call(createView, {
    name: "Columns scale", view: { layout: "columns", group: "status" },
  }))

  const samples: number[] = []
  for (let round = 0; round < 5; round++) {
    const start = performance.now()
    const res = (await world.finish(me.call(listBoard, { start: round % 2 === 0 ? highKey : colsKey, limit: 100 }))).out
    samples.push(performance.now() - start)
    strictEqual(res.count, round % 2 === 0 ? 800 : 2_000)
    ok(res.more !== null)
  }
  const sorted = [...samples].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]!
  ok(median < 250, `expected board.list median < 250 ms on 2,000 tasks, got ${median.toFixed(1)} ms`)
})

test("the title says who sees a saved view while it is unchanged, its menu holds what one can look at, and More what one does with the view", { tags: ["board.shared-views"] }, async () => {
  const from = await desk(Member), { world, me } = from
  const sharedKey = (await world.finish(me.call(createView, { name: "Sprint", view: { layout: "list" }, shared: true }))).out.view
  const ownKey = (await world.finish(me.call(createView, { name: "Mine", view: { layout: "list" }, shared: false }))).out.view
  const { board, close } = await open(from, { start: sharedKey })
  deepStrictEqual(viewBeside(board), ["已共享", "Shared"])
  board.set({ search: "sprint" })
  deepStrictEqual(viewBeside(board), ["已共享", "Shared"])
  board.set({ layout: "columns" })
  strictEqual(viewBeside(board), undefined)
  board.opened.select(ownKey)
  await world.run()
  deepStrictEqual(viewBeside(board), ["仅自己", "Only for me"])
  const views = viewsLines(board).filter(line => line.section === "open")
  deepStrictEqual(views.map(line => line.id.replace("board.view.", "")), ["today", "all", "mine", "agents", ownKey, sharedKey])
  ok(views.every(line => line.icon && line.icon !== "check"), "no line is without its sign")
  deepStrictEqual(views.filter(line => line.current).map(line => line.id), ["board.view." + ownKey])
  const acts = () => viewActs(board).map(line => line.id.replace("board.view.", ""))
  deepStrictEqual(acts(), ["save-as", "rename", "delete"])
  board.opened.select("today")
  await world.run()
  deepStrictEqual(acts(), [])
  close()
})

test("quality-66: original author can rename and delete a migrated dev.23 team board view while non-authors, unauthored views, and team me remain refused", { tags: ["board.shared-views"] }, async t => {
  const viewId = "sprint-board-1", ev1 = "11111111-1111-4111-8111-111111111111", key = `view:${viewId}` as ViewKey
  const texts = new Map<string, string>([
    ["Collaboration/store.json", JSON.stringify({ schema: 1, layout: 2 })],
    ["Collaboration/team/members.json", JSON.stringify({ schema: 1, members: [{ id: "ada", label: "Ada" }, { id: "bob", label: "Bob" }] })],
    [`Collaboration/log/events/${ev1}.json`, JSON.stringify({ schema: 1, id: ev1, actor: "ada", at: "2026-09-01T10:00:00.000Z", entity: "view", entityId: viewId, parents: [], patch: { name: "Sprint", shared: true, owner: "ada", layout: "board" } })],
  ])
  const vault: Files = {
    *all(): Iterable<FileInfo> {
      const folders = new Set<string>()
      for (const path of texts.keys()) for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) folders.add(path.slice(0, i))
      for (const path of folders) yield { path, bytes: 0, changed: 1, folder: true }
      for (const [path, text] of texts) yield { path, bytes: Buffer.byteLength(text), changed: 1, folder: false }
    },
    get(path) { return [...this.all()].find(one => one.path === path) },
    async read(path) { return texts.get(path)! },
    async bytes(path) { return new TextEncoder().encode(texts.get(path)) },
    async write(path, seen, text) { if (seen === null && texts.has(path)) return false; texts.set(path, text); return true },
    async move() { return false },
    async trash() {},
  }
  const fakeApp = {
    appId: "q66-vault", loadLocalStorage: () => null,
    vault: {
      configDir: ".obsidian", getFiles: () => [...texts.keys()].map(path => ({ path })),
      adapter: {
        stat: async (path: string) => texts.has(path) ? { type: "file", size: Buffer.byteLength(texts.get(path)!) } : null,
        read: async (path: string) => texts.get(path)!,
        exists: async (path: string) => texts.has(path) || [...texts.keys()].some(name => name.startsWith(path + "/")),
        list: async (path: string) => {
          const children = [...texts.keys()].filter(name => name.startsWith(path + "/"))
          const top = (name: string) => name.split("/").slice(0, path.split("/").length + 1).join("/")
          return { files: children.filter(name => name === top(name)), folders: [...new Set(children.filter(name => name !== top(name)).map(top))] }
        },
      },
    },
  } as unknown as Parameters<typeof legacyVault>[0]
  const settled: CarrierState = { phase: "settled", waiting: 0, since: "2026-12-29T10:00:00.000Z", says: null, cause: null }
  const road: Transport = {
    state: settled, watch: () => () => {}, held: () => new Map<string, HeldWhy>(), choices: () => null,
    choose: async () => false, keepBranch: async () => false, followAgain: async () => false,
    place: () => null, use() {}, nudge() {}, suspend() {}, drained: async () => {}, now: async () => {},
  }
  const world = new World()
  const device = new Alone(world, modules, "gh-ada", { privacy: { git: async () => "excluded" } })
  device.setup = (): Setup => ({
    person: "gh-ada", language: () => "en", workspace: { kind: "team", name: "ProbeTeam" }, environment: { device: "computer", role: "maintainer" },
    services: [
      offer(vaultFiles, { for: () => vault }),
      offer(surroundings, { ...hostDevice({ isPhone: false }), app: "1.16", language: "en", dark: false, fontSize: 16, timeZone: "UTC", reducedMotion: false, online: true, carrier: "git" }),
      offer(transport, road),
      ...legacyVault(fakeApp, () => ({ me: "gh-ada", team: true })),
    ],
  })
  const orbit = await device.open()
  t.after(() => device.close())
  await world.finish(orbit.still())
  await world.finish(orbit.part("sync").start())
  await world.finish(orbit.part("guard").start())
  await world.finish(orbit.part("document").start())
  await world.finish(orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }))
  await world.finish(orbit.me.call(updateSettings, { set: { [privateFolder.id]: "Private" }, for: "team" }))
  await world.finish(orbit.still())
  await world.finish(orbit.me.call(startTransfer, {}, { press: orbit.press() }))
  strictEqual(orbit.me.get(views, key)?.name, "Sprint")

  const bob = orbit.as({ person: "gh-bob" }, "window")
  await rejects(world.finish(bob.call(updateView, { view: key, name: "Bob Hijack" })), code("not-yours"))
  await world.finish(orbit.me.call(updateView, { view: key, name: "Sprint Renamed" }))
  strictEqual(orbit.me.get(views, key)?.name, "Sprint Renamed")
  await world.finish(orbit.me.call(deleteView, { view: key }, { expect: [orbit.me.get(views, key)!.$.revision] }))
  strictEqual(orbit.me.get(views, key), undefined)

  const unauthored = "view:old-unauthored" as ViewKey, spoofedMe = "view:old-me" as ViewKey
  const baseSet = { name: "Unauthored", of: "task", shared: true, layout: "list", filters: {} }
  const sum1 = await orbit.store.hash(["old.json", null, null, null, baseSet])
  const sum2 = await orbit.store.hash(["old-me.json", null, { person: "me" }, null, { ...baseSet, name: "MeSpoof" }])
  await world.finish(orbit.store.commit({
    by: { person: "gh-ada" }, via: "window", op: "board.import-team-views",
    do: [
      { in: views.id, id: unauthored, made: true, seen: [], set: baseSet, old: { from: "team:view", place: "old.json", sum: sum1 } },
      { in: views.id, id: spoofedMe, made: true, seen: [], set: { ...baseSet, name: "MeSpoof" }, old: { from: "team:view", place: "old-me.json", by: { person: "me" }, sum: sum2 } },
    ],
  }))
  await rejects(world.finish(orbit.me.call(updateView, { view: unauthored, name: "Claimed" })), code("not-yours"))
  await rejects(world.finish(orbit.me.call(updateView, { view: spoofedMe, name: "ClaimedMe" })), code("not-yours"))
})
