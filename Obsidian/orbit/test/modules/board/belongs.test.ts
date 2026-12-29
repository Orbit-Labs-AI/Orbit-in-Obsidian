import { deepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict"
import { test } from "node:test"
import { boardLink, boardModule, copyViewLink, listBoard, openBoard, refreshBoard, type BoardView } from "../../../src/contracts/board.ts"
import { detailModule } from "../../../src/contracts/detail.ts"
import { ensureFile } from "../../../src/contracts/document.ts"
import { editorModule } from "../../../src/contracts/editor.ts"
import { archiveProject, createProject, projects } from "../../../src/contracts/project.ts"
import { clipboard } from "../../../src/contracts/services.ts"
import { syncModule, transport, type CarrierState, type Transport } from "../../../src/contracts/sync.ts"
import { createTask, finishSeen, finishTask, tasks, type TaskKey } from "../../../src/contracts/task.ts"
import { offer, updateSettings, ways, type Json, type Module, type Refusal } from "../../../src/kernel/index.ts"
import { foldersOf, loadsOf, placed, placeOf, pressed } from "../../../src/modules/board/belongs.ts"
import { belongsLines } from "../../../src/modules/board/view/belongs.ts"
import { Rows } from "../../../src/modules/board/view/rows.ts"
import { createSavedView } from "../../../src/modules/board/views.ts"
import { calledOf, noteFiles } from "../../../src/modules/board/notes.ts"
import { notesOf } from "../../../src/shared/tasks.ts"
import { screens } from "../../../src/ui/host.ts"
import { goes, linesOf, type AnyWay } from "../../../src/ui/shell/ways.ts"
import { readLink, type Ground } from "../../../src/ui/index.ts"
import { World } from "../../kit/world/world.ts"
import { domHost } from "../../ui/dom-host.ts"
import { VaultDevice } from "../document/harness.ts"
import { anchor, module, project } from "../task/fixture.ts"
import { boardOn } from "./stand.ts"
import { data, reading } from "./world.ts"

const board: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const beside: readonly Module[] = [{ of: detailModule, load: () => import("../../../src/modules/detail/index.ts") }, { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") }]
const sync: Module = { of: syncModule, load: () => import("../../../src/modules/sync/index.ts") }
const code = (wanted: string) => (error: Refusal) => { strictEqual(error.code, wanted); return true }

class Road implements Transport {
  readonly state: CarrierState = { phase: "settled", waiting: 0, since: null, says: null, cause: null }
  rounds = 0
  readonly #pull: () => void
  constructor(pull: () => void) { this.#pull = pull }
  watch() { return () => {} }
  held() { return [] }
  choices() { return null }
  async choose() { return false }
  async keepBranch() { return false }
  async followAgain() { return false }
  place() { return null }
  use() {}
  nudge() {}
  async now() { this.rounds += 1; this.#pull() }
  suspend() {}
  async drained() {}
}

class Desk extends VaultDevice {
  readonly opened: { readonly view?: BoardView }[] = []
  readonly copied: string[] = []
  readonly ground: Ground | undefined
  readonly road: Road | undefined
  constructor(world: World, ground?: Ground, more: readonly Module[] = [], road?: Road) { super(world, [project, anchor, module, ...beside, board, ...more], "ada"); this.ground = ground; this.road = road }
  override setup() {
    const base = super.setup(), here = { here: this.ground ?? { host: { life: { ended: true } } }, open: async (_: unknown, input: Json) => { this.opened.push(input as object) } }
    return { ...base, ...this.road && { environment: { device: "computer" as const } }, workspace: { ...base.workspace, name: "Guide" }, services: [...base.services ?? [], offer(screens, here as never), offer(clipboard, { write: async data => { this.copied.push(data.text) } }), ...this.road ? [offer(transport, this.road)] : []] }
  }
}

async function desk(ground?: Ground, more: readonly Module[] = [], road?: Road) {
  const world = new World(11), device = new Desk(world, ground, more, road)
  for (const path of ["Guide", "Guide/Parts", "Empty"]) device.vault.seedFolder(path)
  for (const path of ["Guide/Rings.md", "Guide/Parts/Seeds.md", "Plan.md", "Quiet.md"]) device.vault.seed(path, `The words of ${path}`)
  const orbit = await device.open(), { me } = orbit, call = async (operation: object, input: object, options: object = {}) => (await world.finish(me.call(operation as never, input as never, options as never))) as { out: any }
  await world.finish(orbit.part("board").start())
  const file = async (path: string) => (await call(ensureFile, { path })).out.file as string
  const make = async (title: string, more: object = {}) => (await call(createTask, { title, ...more })).out.tasks[0] as TaskKey
  const show = async (path: string) => { await call(openBoard, { path }); return device.opened.at(-1)! }
  const window = async (input?: object) => {
    const stops: (() => void)[] = [], shown = boardOn(orbit, me, new AbortController().signal, stops, input)
    await world.finish(orbit.still())
    const titles = () => shown.shown.value!.rows.flatMap(row => row.kind === "item" && !row.context ? [row.item.title] : []).sort()
    return { shown, titles, title: () => shown.name.value[1], lines: () => belongsLines(shown).map(line => `${line.level ? "  " : ""}${line.label[1]}: ${line.note?.[1] ?? ""}${line.icon === "check" ? " *" : ""}`), close: () => { for (const stop of stops) stop() } }
  }
  return { world, device, orbit, me, call, file, make, show, window }
}

test("a task has to do with the note it lives in, with those it is about and with those that its words point to, each once", { tags: ["board.about-note"] }, () => {
  const files = ["file:b", "file:a"], names = { one: { to: "file", file: "file:c" }, two: { to: "place", place: "file:d/p/k3f9x2ab" }, three: { to: "place", place: "file:a/p/zz" }, four: { to: "person", person: "ada" } }
  deepStrictEqual(notesOf({ home: { file: "file:a", as: "line", at: "", words: "" }, files, names } as never), ["file:a", "file:b", "file:c", "file:d"])
  deepStrictEqual(notesOf({ home: null, files: [], names: {} } as never), [])
})

test("the numbers of a project count what is open and overdue, and leave out what was canceled or archived", { tags: ["board.belongs"] }, () => {
  const { items } = reading(data("solo")), loads = loadsOf(items, item => [item.project])
  for (const [key, load] of loads) {
    const own = items.filter(item => item.project === key && item.status !== "canceled" && item.status !== "archived")
    deepStrictEqual(load, { all: own.length, done: own.filter(item => item.status === "done").length, overdue: own.filter(item => item.overdue).length })
  }
  ok(loads.size > 1)
})

test("a press narrows the board, a second one leads back, a note stays within its project, and other filters are left alone", { tags: ["board.belongs"] }, () => {
  const view: BoardView = { layout: "list", filters: { priority: ["high"], project: ["project:a", "project:b"] } }
  deepStrictEqual(placeOf(view), {}, "two projects at once are a filter, not a place")
  deepStrictEqual(placed(view, { project: "project:a" }), { layout: "list", filters: { priority: ["high"], project: ["project:a"] } })
  deepStrictEqual(pressed({ project: "project:a" }, { note: "file:x" }), { project: "project:a", note: "file:x" })
  deepStrictEqual(pressed({ project: "project:a", note: "file:x" }, { note: "file:x" }), { project: "project:a" })
  deepStrictEqual(pressed({ project: "project:a", note: "file:x" }, { project: "project:a" }), { project: "project:a" }, "from a note back to its whole project")
  deepStrictEqual(pressed({ project: "project:a" }, { project: "project:a" }), {})
  deepStrictEqual(pressed({ project: "project:a", note: "file:x" }, { project: null }), { project: null }, "the note of another project doesn't come along")
  deepStrictEqual(placed({ layout: "table", filters: { project: [null] } }, {}), { layout: "table" })
  deepStrictEqual(foldersOf("Guide/Parts/Seeds.md"), ["Guide", "Guide/Parts"])
})

test("tasks about this note: those that are about it, live in it or point into it; it keeps them when it is renamed, and says when it was deleted", { tags: ["board.about-note"] }, async () => {
  const { world, device, orbit, file, make, show, window } = await desk(), rings = await file("Guide/Rings.md"), seeds = await file("Guide/Parts/Seeds.md")
  await make("Draw the rings", { files: [rings] })
  await make("Tick it here", { home: { file: rings, as: "line", at: "", words: "Tick it here" } })
  await make("Ask about the ring", { names: { "@Rings": { to: "place", place: `${rings}/p/k3f9x2ab` } } })
  await make("Sow the seeds", { files: [seeds] })
  await make("Nothing to do with notes")
  const { shown, titles, title, close } = await window(await show("Guide/Rings.md"))
  deepStrictEqual(titles(), ["Ask about the ring", "Draw the rings", "Tick it here"])
  strictEqual(title(), "About Rings")
  device.vault.rename("Guide/Rings.md", "Archive/Growth rings.md")
  await world.finish(orbit.still())
  deepStrictEqual([title(), titles().length], ["About Growth rings", 3])
  device.vault.remove("Archive/Growth rings.md")
  await world.finish(orbit.still())
  deepStrictEqual([title(), titles()], ["About Growth rings (deleted)", ["Ask about the ring", "Draw the rings"]], "what lived in the note went with it")
  shown.narrow({})
  deepStrictEqual([title(), titles().length], ["All tasks", 4])
  close()
})

test("a folder shows the tasks about all notes in it, and what isn't there is refused", { tags: ["board.about-note"] }, async () => {
  const { file, make, show, window, call } = await desk()
  await make("Draw the rings", { files: [await file("Guide/Rings.md")] })
  await make("Sow the seeds", { files: [await file("Guide/Parts/Seeds.md")] })
  await make("Plan the year", { files: [await file("Plan.md")] })
  const { titles, title, close } = await window(await show("Guide"))
  deepStrictEqual([title(), titles()], ["Notes in Guide", ["Draw the rings", "Sow the seeds"]])
  close()
  const empty = await window(await show("Empty"))
  deepStrictEqual([empty.title(), empty.titles()], ["Notes in Empty", []])
  empty.close()
  await rejects(call(openBoard, { path: "Guide/Nowhere.md" }), code("no-note"))
})

test("a note to which no task refers is shown empty without being registered, and the first task that is begun there is about it", { tags: ["board.about-note"] }, async () => {
  const { world, orbit, file, make, window, device } = await desk(), acts = await device.countActs()
  let entries: readonly AnyWay[] = []
  const stop = orbit.me.items(ways, items => { entries = items })
  const offers = { orbit, dialogs: [], open: async () => {} }
  const menu = linesOf(offers, entries.filter(({ data }) => !data.only || data.only.includes("note")), "file", { path: "Quiet.md" }, async (way, input) => {
    const go = goes(offers, way, input)
    ok(typeof go === "function")
    await go(undefined)
  })
  stop()
  const about = menu.filter(line => line.id === "board.about-note")
  deepStrictEqual(about.map(line => line.label), [["这篇笔记的任务", "Tasks about this note"]])
  await world.finish(Promise.resolve(about[0]!.onPress({ event: new Event("click") } as never)))
  const { shown, titles, title, close } = await window(device.opened.at(-1)!)
  deepStrictEqual([title(), titles(), await device.countActs()], ["About Quiet", [], acts])
  const known = await world.finish(shown.here())
  deepStrictEqual(known, { files: [await file("Quiet.md")] })
  await make("Be quiet", known)
  await world.finish(orbit.still())
  deepStrictEqual([title(), titles()], ["About Quiet", ["Be quiet"]])
  close()
})

test("the list at the title: each project with what is open and overdue, the notes of the chosen one below it, what has no project last, archived ones apart", { tags: ["board.belongs"] }, async () => {
  const { world, orbit, me, call, file, make, window } = await desk(), rings = await file("Guide/Rings.md")
  const guide = (await call(createProject, { name: "Field guide" })).out.project, atlas = (await call(createProject, { name: "Atlas" })).out.project, old = (await call(createProject, { name: "Old book" })).out.project
  await make("Draw the rings", { project: guide, files: [rings], due: "2020-01-01" })
  await make("Sow the seeds", { project: guide })
  await make("Lost", { due: null })
  await make("Forgotten", { project: old })
  const done = finishSeen([me.get(tasks, await make("Done long ago", { project: guide }))!])
  await call(finishTask, done.input, { ...done.options, press: orbit.press() })
  await call(archiveProject, { project: old }, { expect: [me.get(projects, old)!.$.revision], press: orbit.press() })
  await world.finish(orbit.still())
  const { shown, lines, titles, title, close } = await window({ start: "all" })
  deepStrictEqual(lines(), ["Atlas: ", "Field guide: 2 open, 1 overdue", "No project: 1 open", "Archived projects: "])
  shown.narrow({ project: guide })
  deepStrictEqual([title(), titles()], ["Field guide", ["Draw the rings", "Sow the seeds"]])
  deepStrictEqual(lines(), ["Atlas: ", "Field guide: 2 open, 1 overdue *", "  Rings: 1 open, 1 overdue", "No project: 1 open", "Archived projects: "])
  shown.narrow({ project: guide, note: rings })
  deepStrictEqual([title(), titles()], ["About Rings", ["Draw the rings"]])
  shown.narrow({ project: null })
  deepStrictEqual([title(), titles()], ["No project", ["Lost"]])
  shown.narrow({ project: atlas })
  deepStrictEqual([title(), titles()], ["Atlas", []])
  close()
})

test("a note that is a task as a whole says how many open tasks there are in it besides, and nothing where there are none", { tags: ["board.about-note"] }, async () => {
  const { me, make, file, window, call, orbit, world } = await desk(), rings = await file("Guide/Rings.md"), quiet = await file("Quiet.md")
  await make("The rings", { home: { file: rings, as: "note", at: "", words: "The rings" } })
  await make("The quiet", { home: { file: quiet, as: "note", at: "", words: "The quiet" } })
  await make("Draw the rings", { files: [rings] })
  await make("Colour the rings", { files: [rings] })
  const done = finishSeen([me.get(tasks, await make("Measure the rings", { files: [rings] }))!])
  await call(finishTask, done.input, { ...done.options, press: orbit.press() })
  await world.finish(orbit.still())
  const { shown, close } = await window({ start: "all" }), rows = new Rows(shown)
  const said = (title: string) => JSON.stringify(rows.after(rows.items().find(row => row.item.title === title)!), (key, value: unknown) => key === "onPress" ? undefined : value)
  ok(said("The rings").includes("2 tasks in it"), said("The rings"))
  ok(!said("The quiet").includes("in it") && !said("Draw the rings").includes("in it"))
  close()
})

test("in one project the title says its name, so neither a heading nor a row repeats it; a kept view of that project has another title and keeps the heading", { tags: ["board.belongs"] }, async () => {
  const { make, window, call, world, orbit } = await desk(), guide = (await call(createProject, { name: "Field guide" })).out.project
  await make("Draw the rings", { project: guide })
  const { shown, title, close } = await window({ start: "all" }), rows = new Rows(shown)
  const heads = () => shown.shown.value!.rows.flatMap(row => row.kind === "group" ? [row.label] : []), path = () => { const [row] = rows.items(); return Boolean(rows.belongs(row!, false)) }
  deepStrictEqual([title(), heads(), path()], ["All tasks", ["Field guide"], false])
  shown.narrow({ project: guide })
  deepStrictEqual([title(), heads(), path()], ["Field guide", [], false])
  await world.finish(shown.opened.create("This week", { layout: "list", filters: { project: [guide] } }, false) as Promise<unknown>)
  await world.finish(orbit.still())
  deepStrictEqual([title(), heads(), path()], ["This week", ["Field guide"], false])
  close()
})

test("notes are called as Obsidian writes them; another kind of file keeps its ending, and two of one name say their folders", { tags: ["board.about-note"] }, () => {
  const paths = new Map([["file:a", "Guide/README.md"], ["file:b", "Plan/README.md"], ["file:c", "Guide/Waders.md"], ["file:d", "Guide/Waders.pdf"], ["file:e", "README.txt"]]), files = { pathOf: (note: string) => paths.get(note) ?? null }
  deepStrictEqual([...calledOf(["file:a", "file:b", "file:c", "file:d", "file:e", "file:gone"], files, "elsewhere").values()], ["README (Guide)", "README (Plan)", "Waders", "Waders.pdf", "README.txt", "elsewhere"])
})

test("an agent reads the same tasks about a note as the screen shows, also by a path that had no key when the view was kept", { tags: ["board.about-note"] }, async () => {
  const { orbit, world, file, make } = await desk(), agent = orbit.as({ person: "ada", agent: { id: "alphaino" } } as never, "agent")
  const read = async (filters: object) => (await world.finish(agent.call(listBoard, { view: { layout: "list", group: null, filters } } as never)) as { out: { count: number } }).out.count
  strictEqual(await read({ files: ["Plan.md"] }), 0)
  const plan = await file("Plan.md")
  await make("Plan the year", { files: [plan] })
  deepStrictEqual([await read({ files: [plan] }), await read({ files: ["Plan.md"] }), await read({ folder: ["Guide"] })], [1, 1, 0])
})

test("Refresh reads what lies on this device again, also a record and a move of which nobody told, without going online", { tags: ["board.refresh"] }, async () => {
  const from = await desk(), { world, device, orbit, me, file, make, show, window, call } = from, rings = await file("Guide/Rings.md")
  await make("Draw the rings", { files: [rings] })
  const { titles, title, close } = await window(await show("Guide/Rings.md")), other = new Desk(world), names = device.disk.names("log")
  for (const name of names) other.disk.put(name, device.disk.peek(name)!)
  other.vault.seed("Guide/Rings.md", "The words of Guide/Rings.md")
  const far = await other.open()
  await world.finish(far.me.call(createTask, { title: "Colour the rings", files: [rings] } as never))
  await world.finish(far.still())
  device.disk.tell = () => {}
  for (const name of other.disk.names("log")) if (!names.includes(name)) device.disk.put(name, other.disk.peek(name)!)
  device.vault.renameSilent("Guide/Rings.md", "Guide/Growth rings.md")
  await world.finish(orbit.still())
  deepStrictEqual([title(), titles()], ["About Rings", ["Draw the rings"]], "nobody has told the board")
  await call(refreshBoard, {})
  await world.finish(orbit.still())
  deepStrictEqual([title(), titles()], ["About Growth rings", ["Colour the rings", "Draw the rings"]])
  strictEqual([...me.all(tasks)].length, 2)
  close()
})

test("board.copy-link leaves private notes, folders and unknown keys out of included and excluded filters and tells the person once", { tags: ["board.visit-view", "board.about-note"] }, async t => {
  const ui = domHost()
  t.after(ui.dispose)
  const { device, orbit, file, call } = await desk(ui.ground)
  t.after(() => device.close())
  const folder = "Guide/Private", path = folder + "/Diary.md"
  device.vault.seedFolder(folder)
  device.vault.seedFolder("Private")
  device.vault.seed(path, "Personal")
  const mine = await file(path), shared = await file("Guide/Rings.md")
  const copy = async (filters: object) => {
    const { out } = await call(copyViewLink, { view: { layout: "list", filters } }, { press: orbit.press() })
    strictEqual(device.copied.at(-1), out.link)
    ui.flushFrames()
    const messages = [...ui.dom.document.querySelectorAll(".orbit-toast-text")].map(one => one.textContent)
    return [readLink(boardLink, out.link), messages]
  }
  const omitted = ["View link copied without private filters"]
  for (const exclude of [false, true]) await t.test(exclude ? "excluded" : "chosen", async () => {
    const values = (...terms: string[]) => exclude ? { not: terms } : terms
    const empty = [{ view: { layout: "list" } }, omitted]
    const mixed = { folder: values("Guide"), files: values(shared) }
    const results = [
      await copy({ files: values(path, mine) }),
      await copy({ folder: values(folder) }),
      await copy({ folder: values("Guide"), files: values(shared, mine, path) }),
      await copy({ files: values("file:missing"), folder: values(".hidden") }),
      await copy({ files: values(folder, "Private", "Absent") }),
      await copy({ another: values(mine, path, folder) }),
      await copy(mixed),
    ]
    deepStrictEqual(results, [
      empty, empty, [{ view: { layout: "list", filters: mixed } }, omitted], empty, empty, empty,
      [{ view: { layout: "list", filters: mixed } }, ["View link copied"]],
    ])
  })
  const register = await device.register()
  const tx = { by: orbit.me.by, all: () => [], create: () => "view:1" }
  const privateFilters: NonNullable<BoardView["filters"]>[] = [{ files: [folder] }, { files: { not: ["Private"] } }, { another: { not: [folder] } }]
  for (const filters of privateFilters) {
    throws(() => createSavedView(tx as never, { workspace: "team", me: "ada", device: "mac", notes: noteFiles(register, orbit.me) }, { name: "Team", shared: true, view: { filters } }), code("private"))
  }
  deepStrictEqual(await copy({ files: { from: path, to: "Guide/Rings.md" } }), [{ view: { layout: "list" } }, omitted])
})

test("a view for the whole team names no note, folder, project or task that only its maker can see", { tags: ["board.shared-views"] }, () => {
  const made: object[] = [], hidden = new Set(["project:mine", "task:mine"]), tx = { by: { person: "ada" }, all: () => [], get: (_: unknown, key: string) => ({ key, $: { private: hidden.has(key) } }), create: (_: unknown, fields: object) => { made.push(fields); return "view:1" } }
  const notes = { isShared: (note: string) => !note.startsWith("Private") && note !== "file:mine" }, context = { workspace: "team", me: "ada", device: "mac", notes } as never
  const share = (filters: object, shared = true) => createSavedView(tx as never, context, { name: `View ${made.length}`, view: { layout: "list", filters } as never, shared })
  for (const filters of [{ files: ["file:mine"] }, { files: ["file:guide", "file:mine"] }, { files: { not: ["file:mine"] } }, { folder: ["Private/Diary"] }, { project: ["project:mine"] }, { parents: ["task:mine"] }]) {
    throws(() => share(filters), code("private"), JSON.stringify(filters))
    share(filters, false)
  }
  share({ files: ["file:guide", null], folder: ["Guide"], project: ["project:guide", null], priority: ["high"] })
  strictEqual(made.length, 7)
})

test("opening the board in a vault of 2,000 notes reads none of them", { tags: ["board.about-note"] }, async () => {
  const { device, file, make, show, window } = await desk()
  for (let n = 0; n < 2_000; n++) device.vault.seed(`Vault/${n % 40}/Note ${n}.md`, "- [ ] a box")
  await make("One of many", { files: [await file("Vault/7/Note 7.md")] })
  const before = device.vault.counts.reads, { titles, lines, close } = await window(await show("Vault/7/Note 7.md"))
  lines()
  deepStrictEqual([titles(), device.vault.counts.reads - before], [["One of many"], 0])
  close()
})

test("Fetch now syncs once and then rereads this device: a record that lies only at the other device is on the board after one press", { tags: ["board.refresh"] }, async () => {
  let far: Desk | undefined
  const road = new Road(() => { for (const name of far!.disk.names("log")) if (!names.includes(name)) device.disk.put(name, far!.disk.peek(name)!) })
  const from = await desk(undefined, [sync], road), { world, device, orbit, file, make, show, window, call } = from, names = device.disk.names("log"), rings = await file("Guide/Rings.md")
  await world.finish(orbit.part("sync").start())
  await call(updateSettings, { set: { "sync.git": true }, for: "device" })
  await make("Draw the rings", { files: [rings] })
  const { titles, close } = await window(await show("Guide/Rings.md"))
  far = new Desk(world)
  for (const name of names) far.disk.put(name, device.disk.peek(name)!)
  far.vault.seed("Guide/Rings.md", "The words of Guide/Rings.md")
  const other = await far.open()
  await world.finish(other.me.call(createTask, { title: "Colour the rings", files: [rings] } as never))
  await world.finish(other.still())
  device.disk.tell = () => {}
  deepStrictEqual(titles(), ["Draw the rings"], "nobody has told the board")
  await call(refreshBoard, {})
  await world.finish(orbit.still())
  deepStrictEqual([road.rounds, titles()], [1, ["Colour the rings", "Draw the rings"]])
  close()
})
