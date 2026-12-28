import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import {
  boardModule, boardView, boardViewPatch, copyViewLink, createView, deleteView, listBoard, listViews, looks, ownViews, updateLook, updateView, views,
  type BoardAnswer, type BoardView,
} from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createProject } from "../../../src/contracts/project.ts"
import { archiveTask, cancelTask, createTask, finishTask, tasks, type TaskKey } from "../../../src/contracts/task.ts"
import { offer, type Module, type Orbit, type Refusal, type Setup } from "../../../src/kernel/index.ts"
import { clipboard } from "../../../src/platform/services/contract.ts"
import { importDev23Views, parseViewLink, patchBetween, sameView, unsupportedIn } from "../../../src/modules/board/views.ts"
import { Hub } from "../../kit/world/carriers.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { Device as Member, module as taskMod, project as projectMod } from "../task/fixture.ts"
import { data, type Data } from "./world.ts"

const board: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
]
const code = (wanted: string) => (error: Refusal) => { strictEqual(error.code, wanted); return true }

function clipService() {
  const written: string[] = []
  return {
    written,
    entry: offer(clipboard, { async write(item) { written.push(item.text) } }),
  }
}

async function desk(Kind: typeof Alone = Alone, person = "ada") {
  const world = new World(7), clip = clipService()
  class DeskDevice extends Kind {
    override setup(): Setup {
      const base = super.setup()
      return { ...base, services: [...(base.services ?? []), clip.entry] }
    }
  }
  const device = new DeskDevice(world, [projectMod, taskMod, ...beside, board], person)
  const orbit = await device.open()
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks[0] as TaskKey
  return { world, device, orbit, me: orbit.me, make, clip }
}

async function teamPair() {
  const world = new World(11), hub = new Hub(world)
  const pair: { readonly name: string; readonly device: Member; readonly orbit: Orbit; readonly clip: ReturnType<typeof clipService> }[] = []
  for (const name of ["ada", "bob"]) {
    const clip = clipService()
    class TeamDevice extends Member {
      override setup(): Setup {
        const base = super.setup()
        return { ...base, services: [...(base.services ?? []), clip.entry] }
      }
    }
    const device = new TeamDevice(world, [projectMod, taskMod, ...beside, board], name)
    const orbit = await device.open()
    await world.finish(orbit.part("board").start())
    pair.push({ name, device, orbit, clip })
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

test("boardView accepts optional future fields and boardViewPatch clears any field with null", () => {
  const rich: BoardView = {
    layout: "canvas", search: "guide", filters: { status: ["todo"] }, group: "project", swimlane: "priority",
    order: [{ field: "due", direction: "asc" }], fields: ["status", "due", "assignees"], levels: false,
    done: 20, showCanceled: true, showArchived: true, checkboxes: "marked", density: "compact",
  }
  strictEqual(boardView.check(rich).ok, true)
  const cleared = boardViewPatch.check({
    layout: null, search: null, filters: { status: null }, group: null, swimlane: null,
    order: null, fields: null, levels: null, done: null, showCanceled: null, showArchived: null,
    checkboxes: null, density: null,
  })
  strictEqual(cleared.ok, true)
  strictEqual(boardViewPatch.check({ filters: null }).ok, true)
})

test("solo saved views: create, list without Mine, update including clearing fields and showArchived, delete with revision", async () => {
  const { world, orbit, me, make } = await desk(Alone, "ada")
  const t1 = await make({ title: "Print cover" })
  const initial = (await world.finish(me.call(listViews, {}))).out.views
  deepStrictEqual(initial.map(v => v.start), ["today", "all", "agents"])

  await rejects(world.finish(me.call(createView, { name: "   ", view: { layout: "list" } })), code("unnamed"))
  await rejects(world.finish(me.call(createView, { name: "Team only", view: { layout: "list" }, shared: true })), code("not-allowed"))

  const savedView: BoardView = {
    layout: "list", search: "cover", filters: { status: ["todo", "in-progress"], priority: ["high"] },
    group: "project", order: [{ field: "due", direction: "asc" }], fields: ["status", "due"],
    levels: false, done: 10, showCanceled: true, showArchived: true,
  }
  const { out: { view: key } } = await world.finish(me.call(createView, { name: "Cover sprint", view: savedView }))
  await rejects(world.finish(me.call(createView, { name: "  cover sprint ", view: { layout: "list" } })), code("taken"))

  const afterCreate = (await world.finish(me.call(listViews, {}))).out.views
  const found = afterCreate.find(v => v.start === key)!
  ok(found)
  strictEqual(found.name, "Cover sprint")
  strictEqual(found.shared, false)
  strictEqual(found.first, false)
  strictEqual(found.mine, true)
  strictEqual(sameView(found.view, savedView), true)

  await rejects(world.finish(me.call(updateView, { view: key, first: true })), code("not-shared"))

  await world.finish(me.call(updateView, {
    view: key, name: "Cover clean",
    set: { search: null, showArchived: null, order: null, fields: null, filters: { priority: null } },
    clear: ["group"],
    drop: ["status"],
  }))
  const afterUpdate = (await world.finish(me.call(listViews, {}))).out.views.find(v => v.start === key)!
  strictEqual(afterUpdate.name, "Cover clean")
  strictEqual(afterUpdate.view.search, undefined)
  strictEqual(afterUpdate.view.showArchived, undefined)
  strictEqual(afterUpdate.view.order, undefined)
  strictEqual(afterUpdate.view.fields, undefined)
  strictEqual(afterUpdate.view.group, undefined)
  strictEqual(afterUpdate.view.filters, undefined)
  strictEqual(afterUpdate.view.showCanceled, true)
  strictEqual(afterUpdate.view.done, 10)

  await world.finish(me.call(updateView, { view: key, set: { group: null } }))
  const ungrouped = (await world.finish(me.call(listViews, {}))).out.views.find(v => v.start === key)!
  strictEqual(ungrouped.view.group, null)

  const rev = me.get(views, key)!.$.revision
  await rejects(world.finish(me.call(deleteView, { view: key })), code("unseen"))
  await world.finish(me.call(deleteView, { view: key }, { expect: [rev], press: orbit.press() }))
  strictEqual(me.get(views, key), undefined)
  ok(me.get(tasks, t1), "deleting a view leaves tasks untouched")
})

test("team views keep private views off the common log, sync shared views, enforce rights, and keep one team first view", async () => {
  const { world, ada, bob, sync } = await teamPair()

  const adaBuiltins = (await world.finish(ada.orbit.me.call(listViews, {}))).out.views
  deepStrictEqual(adaBuiltins.map(v => v.start), ["today", "all", "mine", "agents"])

  const { out: { view: privKey } } = await world.finish(ada.orbit.me.call(createView, {
    name: "Ada secret filter", view: { layout: "list", search: "confidential" }, shared: false,
  }))
  ok(ada.orbit.me.get(ownViews, privKey))
  strictEqual(ada.orbit.me.get(views, privKey), undefined)

  const { out: { view: sharedA } } = await world.finish(ada.orbit.me.call(createView, {
    name: "Team sprint", view: { layout: "columns", filters: { priority: ["high"] }, showArchived: true }, shared: true,
  }))
  const { out: { view: sharedB } } = await world.finish(ada.orbit.me.call(createView, {
    name: "Team triage", view: { layout: "list", group: "status" }, shared: true,
  }))

  await world.finish(ada.orbit.me.call(updateView, { view: sharedA, first: true }))
  strictEqual(ada.orbit.me.get(views, sharedA)!.first, true)
  await world.finish(ada.orbit.me.call(updateView, { view: sharedB, first: true }))
  strictEqual(ada.orbit.me.get(views, sharedA)!.first, false)
  strictEqual(ada.orbit.me.get(views, sharedB)!.first, true)

  await rejects(world.finish(ada.orbit.me.call(updateView, { view: privKey, first: true })), code("not-shared"))
  await rejects(world.finish(ada.orbit.me.call(updateView, { view: privKey, shared: true })), code("scope-fixed"))
  await rejects(world.finish(ada.orbit.me.call(updateView, { view: sharedA, shared: false })), code("scope-fixed"))

  await sync()

  const commonFiles = ada.device.disk.names("log")
  for (const file of commonFiles) {
    const content = ada.device.disk.peek(file) ?? ""
    strictEqual(content.includes("Ada secret filter"), false, `private view leaked to ${file}`)
    strictEqual(content.includes("confidential"), false, `private search leaked to ${file}`)
  }

  const bobViews = (await world.finish(bob.orbit.me.call(listViews, {}))).out.views
  strictEqual(bobViews.some(v => v.start === privKey), false)
  const bobSharedA = bobViews.find(v => v.start === sharedA)
  const bobSharedB = bobViews.find(v => v.start === sharedB)
  ok(bobSharedA && bobSharedA.shared && !bobSharedA.mine && !bobSharedA.first)
  ok(bobSharedB && bobSharedB.shared && !bobSharedB.mine && bobSharedB.first)

  await rejects(world.finish(bob.orbit.me.call(listBoard, { start: privKey })), code("no-view"))
  await rejects(world.finish(bob.orbit.me.call(updateView, { view: sharedA, name: "Hijacked" })), code("not-allowed"))
  const revA = bob.orbit.me.get(views, sharedA)!.$.revision
  await rejects(world.finish(bob.orbit.me.call(deleteView, { view: sharedA }, { expect: [revA], press: bob.orbit.press() })), code("not-allowed"))

  const privRev = ada.orbit.me.get(ownViews, privKey)!.$.revision
  await rejects(world.finish(ada.orbit.me.call(deleteView, { view: privKey })), code("unseen"))
  await world.finish(ada.orbit.me.call(deleteView, { view: privKey }, { expect: [privRev], press: ada.orbit.press() }))
  strictEqual(ada.orbit.me.get(ownViews, privKey), undefined)
})

test("dev.23 views migrate one at a time, isolating bad records, and unsupported fields are reported", () => {
  const records = [
    { name: "Weekly board", layout: "board", groupBy: "assignee", sortBy: "due", filters: { status: "todo\nin-progress", query: "print" }, showDone: true },
    null,
    { name: "Broken filters", filters: "not-an-object" },
    { name: "Future canvas", layout: "canvas", swimlane: "priority", checkboxes: "marked", density: "compact", groupBy: "project" },
  ]
  const { migrated, failed } = importDev23Views(records)
  strictEqual(failed.length, 2)
  deepStrictEqual(failed.map(f => f.index), [1, 2])
  strictEqual(migrated.length, 2)

  strictEqual(migrated[0]!.name, "Weekly board")
  strictEqual(migrated[0]!.view.layout, "columns")
  strictEqual(migrated[0]!.view.group, "assignees")
  strictEqual(migrated[0]!.view.search, "print")
  strictEqual(migrated[0]!.view.done, "all")
  strictEqual(boardView.check(migrated[0]!.view).ok, true)

  strictEqual(migrated[1]!.name, "Future canvas")
  strictEqual(migrated[1]!.view.layout, "canvas")
  strictEqual(migrated[1]!.view.swimlane, "priority")
  strictEqual(migrated[1]!.view.checkboxes, "marked")
  strictEqual(migrated[1]!.view.density, "compact")
  strictEqual(boardView.check(migrated[1]!.view).ok, true)

  const missing = unsupportedIn(migrated[1]!.view, new Set(["today", "list", "columns"]))
  deepStrictEqual(missing.map(m => m.kind), ["layout", "swimlane", "checkboxes", "density"])
})

test("copyViewLink writes an obsidian://orbit link that round-trips cleanly back to openBoard input", async () => {
  const { world, me, clip } = await desk(Alone, "ada")
  const view: BoardView = { layout: "columns", search: "地图", filters: { priority: ["high"] }, showArchived: true }
  const { out: { link } } = await world.finish(me.call(copyViewLink, { start: "all", view }))
  ok(link.startsWith("obsidian://orbit?"))
  deepStrictEqual(clip.written, [link])
  const parsed = parseViewLink(link)
  ok(parsed)
  strictEqual(parsed.start, "all")
  strictEqual(sameView(parsed.view ?? {}, view), true)
  strictEqual(parseViewLink("https://example.com"), null)
  strictEqual(parseViewLink("obsidian://orbit?board=1&view=not-json"), null)
})

test("patchBetween produces minimal updates and clears removed fields", () => {
  const before: BoardView = { layout: "list", search: "abc", filters: { status: ["todo"], priority: ["high"] }, group: "project", showArchived: true }
  const after: BoardView = { layout: "columns", filters: { status: ["in-progress"] }, group: null, done: "all" }
  const diff = patchBetween(before, after)
  strictEqual(diff.set?.layout, "columns")
  strictEqual(diff.set?.search, null)
  strictEqual(diff.set?.showArchived, null)
  strictEqual(diff.set?.group, null)
  strictEqual(diff.set?.done, "all")
  deepStrictEqual(diff.set?.filters, { status: ["in-progress"] })
  deepStrictEqual(diff.drop, ["priority"])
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
  test(`board.list counts match slow direct counts and paginate cleanly on ${name}.json`, async () => {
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
      for (const r of page.rows) if (r.kind === "item" && !r.context) pagedIds.push(r.id)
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

test("updateLook stores opened, changed, and at independently without wiping other fields", async () => {
  const { world, me } = await desk(Alone, "ada")
  await world.finish(me.call(updateLook, { place: "ada", opened: "all" }))
  await world.finish(me.call(updateLook, { place: "ada", at: "item:0:task:1" }))
  const row = me.get(looks, "ada")!
  strictEqual(row.opened, "all")
  strictEqual(row.at, "item:0:task:1")
  await world.finish(me.call(updateLook, { place: "ada/all", changed: { layout: "columns", showArchived: true } }))
  deepStrictEqual(me.get(looks, "ada/all")!.changed, { layout: "columns", showArchived: true })
})

test("board.list cuts rows to what the caller may see for Ada, Bob, and an agent", async () => {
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

  const idsOf = (ans: BoardAnswer) => ans.rows.flatMap(r => r.kind === "item" && !r.context ? [r.id] : [])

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
