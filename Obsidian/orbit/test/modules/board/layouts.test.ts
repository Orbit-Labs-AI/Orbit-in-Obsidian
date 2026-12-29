import { deepStrictEqual, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { boardLayouts, boardModule, updateLook, type LayoutData } from "../../../src/contracts/board.ts"
import { act, detailModule } from "../../../src/contracts/detail.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { createTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts"
import { contract, give, implement, switchModule, type Module } from "../../../src/kernel/index.ts"
import { seatOf } from "../../../src/modules/board/view/guest.ts"
import { Rows } from "../../../src/modules/board/view/rows.ts"
import { unsupportedIn } from "../../../src/modules/board/views.ts"
import { derived } from "../../../src/ui/index.ts"
import { Device, World } from "../../kit/world/world.ts"
import { anchor, module, project } from "../task/fixture.ts"
import { boardOn } from "./stand.ts"

const data: LayoutData = { layout: "map", name: { zh: "地图", en: "Map" }, of: ["task"], begins: { layout: "map", fields: ["due"], done: 0 }, takes: ["closed", "fields"] }
const mapModule = contract({ id: "map", name: data.name, what: { zh: "测试用的布局", en: "A layout for a test" }, gives: [give(boardLayouts, { id: "map.layout", feature: "map.layout", data })] })
const map: Module = { of: mapModule, load: async () => ({ default: implement(mapModule, () => ({ gives: { "map.layout": screen => { screen.el.textContent = "drawn" } } })) }) }
const others: readonly Module[] = [
  project, anchor, module, { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") }, { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: boardModule, load: () => import("../../../src/modules/board/index.ts") },
]

async function desk(modules: readonly Module[]) {
  const world = new World(5), orbit = await new Device(world, modules, "ada").open(), { me } = orbit, end = new AbortController(), stops: (() => void)[] = []
  await world.finish(orbit.part("board").start())
  const make = async (title: string) => (await world.finish(me.call(createTask, { title }))).out.tasks[0] as TaskKey
  const open = async (input?: object, lines?: Parameters<typeof boardOn>[6]) => { const board = boardOn(orbit, me, end.signal, stops, input, undefined, lines); await world.run(); return board }
  return { world, orbit, me, make, open, close: () => { for (const stop of stops) stop(); end.abort() } }
}

test("a layout of another module begins with its own look, takes what the view says, and stays named in the view when its module is off", { tags: ["board.layouts"] }, async () => {
  const { world, orbit, me, open, close } = await desk([...others, map]), board = await open({ view: { layout: "map", search: "ink" } })
  deepStrictEqual([board.layout.value, board.guest.value?.data, board.asked.value.fields, board.asked.value.search, board.fields.value], ["map", data, ["due"], "ink", ["due"]])
  board.set({ fields: ["status"] })
  deepStrictEqual(board.fields.value, ["status"])
  board.set({ group: "assignees", levels: false, done: "all" })
  const { group, levels, done } = board.asked.value
  deepStrictEqual([group, levels, done, board.view.value.group], [undefined, undefined, "all", "assignees"])
  board.show("list")
  deepStrictEqual([board.guest.value, board.asked.value.group, board.asked.value.levels], [undefined, "assignees", false])
  board.show("map")
  await world.finish(me.call(switchModule, { module: "map", on: false, for: "person" }, { press: orbit.press() }))
  await world.run()
  deepStrictEqual([board.layout.value, board.view.value.layout, unsupportedIn(board.view.value, board.guests.value!.map(one => one.data)).map(one => one.en)], ["list", "map", ["“map” layout"]])
  close()
})

test("without the module the list stands there from the start, and the look of this device keeps the name", { tags: ["board.layouts"] }, async () => {
  const { world, me, open, close } = await desk(others)
  await world.finish(me.call(updateLook, { start: "all", changed: { layout: "map" }, opened: "all" }))
  const board = await open()
  deepStrictEqual([board.guests.value, board.layout.value, board.view.value.layout], [[], "list", "map"])
  close()
})

test("the seat hands over the rows that the view shows and the reading of all tasks, and its changes have the Undo of the board", { tags: ["board.layouts"] }, async () => {
  const { world, me, make, open, close } = await desk([...others, map]), ink = await make("Order ink"), paper = await make("Order paper"), board = await open({ view: { layout: "map", search: "ink" } })
  const rows = new Rows(board), seat = seatOf(board, derived(() => rows.entries(rows.items(), board.asked.value, null))), event = new Event("click"), titles = () => seat.rows.value.rows.map(row => [seat.rows.value.id(row), seat.rows.value.name(row)])
  deepStrictEqual([titles(), [...seat.read.value.rows.keys()].sort()], [[[ink, "Order ink"]], [ink, paper].sort()])
  const waits = act(updateTask, { tasks: [ink], set: { prerequisites: { add: [paper] } } }, [])
  strictEqual(await world.finish(seat.does({ key: ink, title: "Order ink" }, waits, { zh: "等纸", en: "Waits for the paper" }, event)), true)
  await world.run()
  deepStrictEqual([me.get(tasks, ink)!.prerequisites, seat.read.value.graph.task(ink)?.waitingFor.map(one => one.id)], [[paper], [paper]])
  const loop = act(updateTask, { tasks: [paper], set: { prerequisites: { add: [ink] } } }, [])
  strictEqual(await world.finish(seat.does({ key: paper, title: "Order paper" }, loop, { zh: "等墨", en: "Waits for the ink" }, event)), false)
  await world.finish(board.undo(event))
  await world.run()
  deepStrictEqual([me.get(tasks, ink)!.prerequisites, me.get(tasks, paper)!.prerequisites], [[], []])
  close()
})

test("what other modules offer on the board is given exactly what is shown", { tags: ["board.layouts"] }, async () => {
  const { make, open, close } = await desk(others), ink = await make("Order ink"), asked: unknown[] = []
  await make("Order paper")
  const board = await open({ view: { layout: "list", search: "ink" } }, (at, about) => { asked.push([at, about]); return [] })
  deepStrictEqual([board.menu(), asked], [[], [["board", { items: [ink] }]]])
  close()
})
