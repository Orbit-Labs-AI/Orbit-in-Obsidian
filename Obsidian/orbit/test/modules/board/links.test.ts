import { deepStrictEqual, ok, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardLink, boardMain, boardModule, createView, openBoard, type BoardView } from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { assignTask, createTask, type TaskKey } from "../../../src/contracts/task.ts"
import { offer, Orbit, type Json, type Module } from "../../../src/kernel/index.ts"
import { startOf } from "../../../src/modules/board/views.ts"
import { Opened, type TabKeep } from "../../../src/modules/board/view/opened.ts"
import { screens } from "../../../src/ui/host.ts"
import { Looks } from "../../../src/ui/shell/looks.ts"
import { linkAddress, readLink } from "../../../src/ui/index.ts"
import { Device as Alone, World } from "../../kit/world/world.ts"
import { Device as Member, module as taskMod, project as projectMod } from "../task/fixture.ts"
import { boardOn } from "./stand.ts"
import { effect } from "@preact/signals"

const boardMod: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
]

async function desk(Kind: typeof Alone = Alone, person = "ada") {
  const world = new World(17), opened: unknown[] = [], mods = [projectMod, taskMod, ...beside, boardMod]
  const device = new Kind(world, mods, person)
  let orbit!: Orbit
  orbit = await world.finish(Orbit.open(device.host(), mods, {
    ...device.setup(),
    services: [...device.setup().services ?? [], offer(screens, {
      host: { life: { ended: false }, keep: { read: () => null, write: () => true }, language: { value: "en", peek: () => "en" } },
      here: {}, stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), again() {}, pressed: () => orbit.press(), lines: () => [],
      open: async (what: unknown, input?: Json) => { opened.push({ id: (what as { id: string }).id, input }) },
    } as never)],
  }))
  await world.finish(orbit.part("board").start())
  const make = async (input: object) => (await world.finish(orbit.me.call(createTask, input as never))).out.tasks[0] as TaskKey
  return { world, device, orbit, me: orbit.me, make, opened }
}

function openTab(from: Awaited<ReturnType<typeof desk>>, input: { readonly start?: string; readonly view?: BoardView; readonly person?: string } | undefined, tab?: TabKeep) {
  const ctrl = new AbortController(), stops: (() => void)[] = []
  const stay = from.orbit.stay(from.me, ctrl.signal)
  const own = (stop: () => void) => { stops.push(stop) }
  const opened = new Opened(stay, { own, effect: (run: () => void) => own(effect(run)), on: () => () => {}, seen() {}, after: () => () => {} } as never, async () => { throw new Error("unused") }, from.orbit.store.device, input, tab)
  return { opened, close: () => { ctrl.abort(); for (const stop of stops) stop() } }
}

test("two tabs keep independent looks over restart via screen.look/screen.keep, back/forward restores filter and layout, and no search word enters workspace.json or kept look", async () => {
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

test("board.open with person visits that member's tasks in a team without touching kept tab look, and ignores person when alone", async () => {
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
