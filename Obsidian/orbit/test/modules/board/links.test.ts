import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardLink, boardMain, boardModule, copyViewLink, createView, deleteView, openBoard, updateView, views, type BoardView } from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { clipboard } from "../../../src/contracts/services.ts"
import { assignTask, createTask, type TaskKey } from "../../../src/contracts/task.ts"
import { offer, Orbit, Refusal, type Json, type Module } from "../../../src/kernel/index.ts"
import { startOf } from "../../../src/modules/board/views.ts"
import { Opened, type TabKeep } from "../../../src/modules/board/view/opened.ts"
import { screens } from "../../../src/ui/host.ts"
import { Looks } from "../../../src/ui/shell/looks.ts"
import { linkAddress, readLink } from "../../../src/ui/index.ts"
import { Hub } from "../../kit/world/carriers.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { anchor, Device as Member, module as taskMod, project as projectMod, proven } from "../task/fixture.ts"
import { boardOn } from "./stand.ts"
import { effect } from "@preact/signals"

const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
]

async function desk(Kind: typeof Alone = Alone, person = "ada", options: { readonly world?: World; readonly withClipboard?: boolean } = {}) {
  const world = options.world ?? new World(17), opened: unknown[] = [], copied: string[] = [], mods = [projectMod, anchor, taskMod, ...beside, boardMod, proven(person)]
  const device = new Kind(world, mods, person, { privacy: { tell() {} } })
  let orbit!: Orbit
  const setup = device.setup()
  orbit = await world.finish(Orbit.open(device.host(), mods, {
    ...setup,
    workspace: { ...setup.workspace, name: setup.workspace.name || "Solo vault" },
    services: [
      ...setup.services ?? [],
      ...options.withClipboard === false ? [] : [offer(clipboard, { async write(data) { copied.push(data.text) } })],
      offer(screens, {
        host: { life: { ended: false }, keep: { read: () => null, write: () => true }, language: { value: "en", peek: () => "en" } },
        here: {}, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), again() {}, pressed: () => orbit.press(), lines: () => [],
        open: async (what: unknown, input?: Json) => { opened.push({ id: (what as { id: string }).id, input }) },
      } as never),
    ],
  }))
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks[0] as TaskKey
  return { world, device, orbit, me: orbit.me, make, opened, copied }
}

function openTab(from: Awaited<ReturnType<typeof desk>>, input: { readonly start?: string; readonly view?: BoardView; readonly person?: string } | undefined, tab?: TabKeep) {
  const ctrl = new AbortController(), stops: (() => void)[] = []
  const stay = from.orbit.stay(from.me, ctrl.signal)
  const own = (stop: () => void) => { stops.push(stop) }
  const opened = new Opened(stay, { own, effect: (run: () => void) => own(effect(run)), on: () => () => {}, seen() {}, after: () => () => {} } as never, async () => { throw new Error("unused") }, from.orbit.store.device, input, tab)
  return { opened, close: () => { ctrl.abort(); for (const stop of stops) stop() } }
}

test("two tabs keep independent looks over restart via screen.look/screen.keep, back/forward restores filter and layout, and no search word enters workspace.json or kept look", { tags: ["board.device-view"] }, async () => {
  const from = await desk(Member, "ada")
  const { out: { view: savedKey } } = await from.world.finish(from.me.call(createView, { name: "Sprint", view: { layout: "list", filters: { priority: ["high"] } }, shared: true }))
  const storage = new Map<string, unknown>(), keep = { read: (k: string) => storage.get(k) ?? null, write: (k: string, v: unknown) => { if (v === null) storage.delete(k); else storage.set(k, v); return true } }
  const looks = new Looks(keep)
  let saves = 0
  const lookA = looks.open(undefined, () => { saves++ })
  const lookB = looks.open(undefined, () => { saves++ })

  const tabA = openTab(from, undefined, { look: lookA.value, keep: v => lookA.keep(v) })
  const tabB = openTab(from, undefined, { look: lookB.value, keep: v => lookB.keep(v) })
  tabA.opened.select("all")
  tabA.opened.view.value = { layout: "columns", filters: { priority: ["urgent"] }, search: "top-secret-alpha" }
  tabB.opened.select(savedKey)
  tabB.opened.view.value = { ...tabB.opened.view.value, layout: "table", search: "private-query-beta" }

  const keyA = lookA.key!, keyB = lookB.key!
  ok(keyA && keyB && keyA !== keyB, "two tabs get distinct look keys")
  ok(saves >= 2)
  const dumped = JSON.stringify([...storage.entries()])
  ok(!dumped.includes("top-secret-alpha") && !dumped.includes("private-query-beta"), "search words never enter persisted tab looks")
  tabA.close(); lookA.end()
  tabB.close(); lookB.end()

  const restoredA = looks.open(keyA, () => {}), restoredB = looks.open(keyB, () => {})
  const reopenedA = openTab(from, undefined, { look: restoredA.value, keep: v => restoredA.keep(v) })
  const reopenedB = openTab(from, undefined, { look: restoredB.value, keep: v => restoredB.keep(v) })
  deepStrictEqual([reopenedA.opened.start.value, reopenedA.opened.today.value, reopenedA.opened.view.value], ["all", false, { layout: "columns", filters: { priority: ["urgent"] } }])
  deepStrictEqual([reopenedB.opened.start.value, reopenedB.opened.today.value, reopenedB.opened.view.value], [savedKey, false, { layout: "table", filters: { priority: ["high"] } }])
  reopenedA.close(); restoredA.end()
  reopenedB.close(); restoredB.end()
})

test("board.open with person visits that member's tasks in a team without touching kept tab look, and ignores person when alone", { tags: ["board.open"] }, async () => {
  const team = await desk(Member, "ada")
  const aliceTask = await team.make({ title: "Alice item" })
  await team.world.finish(team.me.call(assignTask, { tasks: [aliceTask], add: [{ to: "person", person: "gh-alice" }] }))
  await team.make({ title: "Ada item" })
  await team.world.finish(team.me.call(openBoard, { person: "gh-alice" }))
  deepStrictEqual(team.opened.at(-1), { id: boardMain.id, input: { person: "gh-alice" } })

  const kept: Json[] = []
  const visit = openTab(team, { person: "gh-alice" }, { look: { start: "today", changed: null, base: null }, keep: v => { kept.push(v) } })
  deepStrictEqual([visit.opened.today.value, visit.opened.start.value, visit.opened.view.value], [false, "all", { layout: "list", filters: { concerns: ["gh-alice"] } }])
  strictEqual(kept.length, 0, "visit by person writes nothing to kept tab look")
  visit.close()

  const ctrl = new AbortController(), stops: (() => void)[] = []
  const board = boardOn(team.orbit, team.me, ctrl.signal, stops, { person: "gh-alice" })
  await team.world.run()
  deepStrictEqual(board.shown.value!.rows.filter(r => r.kind === "item").map(r => r.item.key), [aliceTask])
  ctrl.abort(); for (const stop of stops) stop()

  const addr = linkAddress(boardLink, { person: "gh-alice" }, "Team Vault")
  deepStrictEqual(readLink(boardLink, addr), { person: "gh-alice" })
  deepStrictEqual(boardLink.data.readOld!({ member: "alice" }, "team"), { open: "board", person: "gh-alice" })

  const solo = await desk(Alone, "ada")
  await solo.world.finish(solo.me.call(openBoard, { person: "gh-alice" }))
  deepStrictEqual(solo.opened.at(-1), { id: boardMain.id, input: {} })
  const soloBegun = startOf(solo.me, { workspace: "solo", me: "ada", device: "d" }, { person: "gh-alice" })!
  deepStrictEqual(soloBegun.view, { layout: "list" })
  deepStrictEqual(boardLink.data.readOld!({ member: "alice" }, "solo"), { open: "board" })
})

test("board.copy-link names saved views by ID only, strips search and team fields when alone, and syncs across devices without leaking private views", async () => {
  const world = new World(29), hub = new Hub(world)
  const alice = await desk(Member, "ada", { world }), bob = await desk(Member, "bob", { world })
  const meet = async () => {
    for (let turn = 0; turn < 2; turn++) {
      await world.finish(hub.meet(alice.device, "git"))
      await world.finish(hub.meet(bob.device, "git"))
      await world.run()
    }
  }

  const { out: { view: sharedKey } } = await world.finish(alice.me.call(createView, { name: "Sprint", view: { layout: "columns", filters: { priority: ["high"] } }, shared: true }))
  const { out: { view: privateKey } } = await world.finish(alice.me.call(createView, { name: "Alice Secret", view: { layout: "table", filters: { priority: ["urgent"] } }, shared: false }))
  const { out: { view: deletedKey } } = await world.finish(alice.me.call(createView, { name: "Gone", view: { layout: "table" }, shared: true }))
  await world.finish(alice.me.call(deleteView, { view: deletedKey }, { expect: [alice.me.get(views, deletedKey)!.$.revision] }))

  const { out: savedOut } = await world.finish(alice.me.call(copyViewLink, { start: sharedKey, view: { layout: "columns", filters: { priority: ["high"] }, search: "secret-search-term" } }, { press: alice.orbit.press() }))
  const savedAddr = alice.copied.at(-1)!
  strictEqual(savedOut.link, savedAddr)
  ok(savedAddr.startsWith("obsidian://orbit?open=board&"))
  ok(!savedAddr.includes("secret-search-term"), "search never enters saved view link")
  ok(!savedAddr.includes("view="), "saved view link names view by ID only")
  deepStrictEqual(readLink(boardLink, savedAddr), { start: sharedKey })

  const { out: unsavedOut } = await world.finish(alice.me.call(copyViewLink, { view: { layout: "table", filters: { priority: ["urgent"] }, search: "must-not-leak" } }, { press: alice.orbit.press() }))
  const unsavedAddr = alice.copied.at(-1)!
  strictEqual(unsavedOut.link, unsavedAddr)
  ok(!unsavedAddr.includes("must-not-leak"), "search never enters unsaved view link")
  deepStrictEqual(readLink(boardLink, unsavedAddr), { view: { layout: "table", filters: { priority: ["urgent"] } } })

  const { out: todayOut } = await world.finish(alice.me.call(copyViewLink, { start: "today" }, { press: alice.orbit.press() }))
  strictEqual(todayOut.link, alice.copied.at(-1)!)
  deepStrictEqual(readLink(boardLink, alice.copied.at(-1)!), { start: "today" })

  const clipBeforeAgent = alice.copied.length
  const agent = alice.orbit.as({ person: "ada", agent: { id: "claude", model: "test" } }, "agent")
  const { out: agentSaved } = await world.finish(agent.call(copyViewLink, { start: sharedKey, view: { layout: "columns", filters: { priority: ["high"] }, search: "agent-secret" } }))
  strictEqual(agentSaved.link, savedAddr)
  const { out: agentUnsaved } = await world.finish(agent.call(copyViewLink, { view: { layout: "table", filters: { priority: ["urgent"] }, search: "agent-query" } }))
  strictEqual(agentUnsaved.link, unsavedAddr)
  strictEqual(alice.copied.length, clipBeforeAgent, "agent copyViewLink returns the link and never writes to the local clipboard")

  await rejects(world.finish(alice.me.call(updateView, { view: sharedKey, first: true })), (err: unknown) => err instanceof Refusal && err.code === "maintainers-only")

  await meet()
  const bobKept: Json[] = []
  const bobShared = openTab(bob, readLink(boardLink, savedAddr)!, { look: { start: "today", changed: null, base: null }, keep: v => { bobKept.push(v) } })
  deepStrictEqual([bobShared.opened.start.value, bobShared.opened.view.value, bobShared.opened.gone.value], [sharedKey, { layout: "columns", filters: { priority: ["high"] } }, null])
  strictEqual(bobKept.length, 0, "opening a copied view link on a second device keeps tab look untouched")
  bobShared.close()

  for (const hidden of [privateKey, deletedKey, "view:neverexisted"]) {
    const visit = openTab(bob, { start: hidden })
    deepStrictEqual([visit.opened.start.value, visit.opened.view.value, visit.opened.gone.value], ["all", { layout: "list" }, { draft: null }])
    visit.close()
  }

  const solo = await desk(Alone, "ada")
  await world.finish(solo.me.call(copyViewLink, { view: { layout: "list", filters: { priority: ["high"], concerns: ["gh-alice"] }, group: "acceptor", search: "solo-secret" } }, { press: solo.orbit.press() }))
  const soloAddr = solo.copied.at(-1)!
  ok(!soloAddr.includes("solo-secret") && !soloAddr.includes("gh-alice") && !soloAddr.includes("acceptor"))
  deepStrictEqual(readLink(boardLink, soloAddr), { view: { layout: "list", filters: { priority: ["high"] } } })

  const noClip = await desk(Alone, "ada", { withClipboard: false })
  strictEqual(noClip.me.may(copyViewLink, { start: "all" }).yes, false)
})

test("board.copy-link refuses private saved views and strips private task filters from copied view links", { tags: ["board.visit-view", "board.shared-views"] }, async () => {
  const team = await desk(Member, "ada")
  const sharedTask = await team.make({ title: "Team work" })
  const privateTask = await team.make({ title: "Personal work", private: true })
  const { out: { view: privateView } } = await team.world.finish(team.me.call(createView, { name: "My private view", view: { layout: "list", filters: { parent: [privateTask] } }, shared: false }))
  const { out: { view: sharedView } } = await team.world.finish(team.me.call(createView, { name: "Team sprint", view: { layout: "list", filters: { parent: [sharedTask] } }, shared: true }))

  await rejects(team.world.finish(team.me.call(copyViewLink, { start: privateView }, { press: team.orbit.press() })), (err: unknown) => err instanceof Refusal && err.code === "private")
  strictEqual(team.copied.length, 0)

  const { out: unsaved } = await team.world.finish(team.me.call(copyViewLink, {
    view: { layout: "list", filters: { parent: [sharedTask, privateTask], related: { not: [privateTask] } } },
  }, { press: team.orbit.press() }))
  ok(!unsaved.link.includes(privateTask), "private task key is stripped from unsaved view link")
  deepStrictEqual(readLink(boardLink, unsaved.link), { view: { layout: "list", filters: { parent: [sharedTask] } } })

  const { out: onlyPriv } = await team.world.finish(team.me.call(copyViewLink, {
    start: sharedView,
    view: { layout: "list", filters: { parent: [sharedTask, privateTask] } },
  }, { press: team.orbit.press() }))
  ok(!onlyPriv.link.includes(privateTask), "private filter override is stripped before comparing with saved view")
  deepStrictEqual(readLink(boardLink, onlyPriv.link), { start: sharedView })
})
