import { deepStrictEqual, strictEqual } from "node:assert/strict"
import { test } from "node:test"
import { effect } from "@preact/signals"
import { boardModule, refreshBoard, type BoardView } from "../../../src/contracts/board.ts"
import { ensureFile, type FileKey } from "../../../src/contracts/document.ts"
import { createProject } from "../../../src/contracts/project.ts"
import { createTask, tasks } from "../../../src/contracts/task.ts"
import type { Module } from "../../../src/kernel/index.ts"
import { boxesOf, countOf, rowsOf, shownOf, tickOf, type Box } from "../../../src/modules/board/boxes.ts"
import { BoxReading } from "../../../src/modules/board/view/boxes.ts"
import { desk } from "../docmodel/desk.ts"
import { taskModules } from "../task/fixture.ts"
import { boardOn } from "./stand.ts"

const board: Module = { of: boardModule, load: () => import("../../../src/modules/board/index.ts") }
const tagged = { tags: ["board.checkboxes"] }
const box = (file: string, title: string, more: Partial<Box> = {}): Box => ({ file: `file:${file}` as FileKey, at: `at ${title}`, position: 0, flipped: `next ${title}`, title, ticked: false, repeats: false, priority: "none", due: null, names: [], parent: null, ...more })

async function look(texts: Readonly<Record<string, string>>, view: BoardView, registered: readonly string[] = Object.keys(texts), hasPages = true) {
  const one = await desk(texts, hasPages, [...taskModules, board]), { orbit, world, pages } = one, { me } = orbit, stops: (() => void)[] = []
  await world.finish(orbit.part("board").start())
  const keys = new Map<string, FileKey>()
  for (const path of registered) keys.set(path, (await one.finish(me.call(ensureFile, { path }))).file)
  await world.finish(orbit.still())
  const shown = boardOn(orbit, me, new AbortController().signal, stops, { start: "all", view }), life = { own: (stop: () => void) => { stops.push(stop) }, effect: (run: () => void) => { stops.push(effect(run)) } }
  const reading = new BoxReading(shown, life as never), titles = () => reading.rows.value.map(({ box }) => `${box.ticked ? "x " : ""}${box.title}`)
  await world.finish(orbit.still())
  const next = async () => { await world.finish(reading.next()) }
  return { one, orbit, me, world, pages, keys, shown, reading, titles, next, close: async () => { for (const stop of stops) stop(); await one.close() } }
}

test("alone no checkbox is listed until one asks for it, in a team those that carry a name, a day or a priority", tagged, () => {
  deepStrictEqual([boxesOf({}, "solo"), boxesOf({}, "team"), boxesOf({ checkboxes: "all" }, "solo"), boxesOf({ checkboxes: "none" }, "team")], ["none", "marked", "all", "none"])
})

test("two lines that read the same are two rows; ticked ones are left out unless they were ticked just now; a search keeps what holds all its words", tagged, () => {
  const rows = rowsOf([box("a", "Buy seeds"), box("a", "Buy seeds"), box("a", "Water", { ticked: true }), box("b", "Sow the seeds")])
  strictEqual(new Set(rows.map(row => row.id)).size, 4)
  const ticked = new Set([tickOf(rows[2]!.box)]), all = () => true, names = (some: ReturnType<typeof shownOf>) => some.map(row => row.box.title)
  deepStrictEqual(names(shownOf(rows, new Set(), all)), ["Buy seeds", "Buy seeds", "Sow the seeds"])
  deepStrictEqual(names(shownOf(rows, ticked, all)), ["Buy seeds", "Buy seeds", "Water", "Sow the seeds"])
  deepStrictEqual(names(shownOf(rows, new Set(), file => file === "file:b")), ["Sow the seeds"])
  deepStrictEqual(names(shownOf(rows, new Set(), all, "SEEDS sow")), ["Sow the seeds"])
  deepStrictEqual(countOf(shownOf(rows, ticked, all)), { boxes: 3, notes: 2 })
})

test("notes are read a page at a time and only when somebody looks, and it says how far it has come", tagged, async () => {
  const texts = Object.fromEntries(Array.from({ length: 45 }, (_, n) => [`Notes/${n}.md`, `- [ ] Box ${n}\n- [x] Done ${n}\n`]))
  const { orbit, pages, reading, next, close } = await look(texts, { layout: "list", checkboxes: "all" }), before = pages.origins.length, acts = orbit.store.log.waiting
  deepStrictEqual([reading.offered.value, reading.far.value, reading.rows.value.length, pages.origins.length - before], [true, null, 0, 0])
  await next()
  deepStrictEqual([reading.far.value, reading.rows.value.length, reading.more.value], [{ read: 20, notes: 45 }, 20, true])
  await next()
  await next()
  deepStrictEqual([reading.far.value, countOf(reading.rows.value), reading.more.value, orbit.store.log.waiting - acts], [{ read: 45, notes: 45 }, { boxes: 45, notes: 45 }, false, 0])
  const read = pages.origins.length
  await next()
  strictEqual(pages.origins.length, read, "there is nothing left to read")
  await close()
})

test("the board narrowed to a note reads that note alone; to a project, what lies in it or what its tasks are about; a filter for tasks leaves no checkbox", tagged, async () => {
  const { one, me, world, orbit, pages, keys, shown, reading, titles, next, close } = await look({ "Guide/Rings.md": "- [ ] Draw a ring\n", "Guide/Seeds.md": "- [ ] Sow\n", "Plan.md": "- [ ] Plan\n" }, { layout: "list", checkboxes: "all" })
  const guide = (await one.finish(me.call(createProject, { name: "Guide", files: [keys.get("Guide/Seeds.md")!] }))).project
  await one.finish(me.call(createTask, { title: "About rings", project: guide, files: [keys.get("Guide/Rings.md")!] }))
  await world.finish(orbit.still())
  shown.narrow({ note: keys.get("Plan.md")! })
  const before = pages.origins.length
  await next()
  deepStrictEqual([titles(), pages.origins.length - before, reading.far.value], [["Plan"], 1, { read: 1, notes: 1 }])
  shown.narrow({ project: guide })
  await next()
  deepStrictEqual(titles().sort(), ["Draw a ring", "Sow"])
  shown.narrow({ project: null })
  deepStrictEqual(titles(), ["Plan"])
  shown.narrow({ folder: "Guide" })
  deepStrictEqual(titles().sort(), ["Draw a ring", "Sow"])
  shown.search("ring")
  deepStrictEqual([titles(), reading.offered.value], [["Draw a ring"], true])
  shown.toggle("priority", "high")
  strictEqual(reading.offered.value, false)
  shown.clear()
  shown.show("columns")
  strictEqual(reading.offered.value, false)
  await close()
})

test("a tick is written into the note, stays in sight, and is taken back by Undo", tagged, async () => {
  const { world, pages, reading, titles, next, shown, close } = await look({ "Plan.md": "# Plan\n- [ ] Buy seeds\n- [ ] Water\n" }, { layout: "list", checkboxes: "all" })
  await next()
  await world.finish(reading.tick(reading.rows.value[0]!, true))
  deepStrictEqual([pages.files.get("Plan.md"), titles()], ["# Plan\n- [x] Buy seeds\n- [ ] Water\n", ["x Buy seeds", "Water"]])
  await world.finish(shown.undo({} as Event))
  deepStrictEqual([pages.files.get("Plan.md"), titles()], ["# Plan\n- [ ] Buy seeds\n- [ ] Water\n", ["Buy seeds", "Water"]])
  await close()
})

test("Undo only unticks the exact line that was ticked, even beside a ticked twin", tagged, async t => {
  const original = "- [x] Buy seeds 📅 2027-04-01\n- [ ] Buy seeds 📅 2027-04-02\n"
  const { world, pages, reading, next, shown, close } = await look({ "Plan.md": original }, { layout: "list", checkboxes: "all" })
  t.after(close)
  await next()
  await world.finish(reading.tick(reading.rows.value[0]!, true))
  await world.finish(shown.undo({} as Event))
  strictEqual(pages.files.get("Plan.md"), original)
})

test("Undo keeps a newly assigned person and changed date on a ticked checkbox", tagged, async t => {
  const { world, pages, reading, keys, next, shown, close } = await look({ "Plan.md": "- [ ] Water @ada 📅 2027-04-02\n" }, { layout: "list", checkboxes: "all" })
  t.after(close)
  await next()
  await world.finish(reading.tick(reading.rows.value[0]!, true))
  const changed = "- [x] Water @ben 📅 2027-04-03\n"
  pages.files.set("Plan.md", changed)
  await world.finish(reading.again(keys.get("Plan.md")!))
  await world.finish(shown.undo({} as Event))
  strictEqual(pages.files.get("Plan.md"), changed)
})

test("a line that was changed meanwhile isn't ticked, and the list shows how it is now", tagged, async () => {
  const { world, pages, reading, titles, next, close } = await look({ "Plan.md": "- [ ] Buy seeds\n" }, { layout: "list", checkboxes: "all" })
  await next()
  pages.files.set("Plan.md", "- [ ] Buy oak seeds\n")
  await world.finish(reading.tick(reading.rows.value[0]!, true))
  deepStrictEqual([pages.files.get("Plan.md"), titles()], ["- [ ] Buy oak seeds\n", ["Buy oak seeds"]])
  await close()
})

test("a day makes a task of a checkbox: it leaves the list and stands on the board", tagged, async () => {
  const { me, reading, titles, next, shown, world, orbit, close } = await look({ "Plan.md": "- [ ] Buy seeds\n- [ ] Water\n" }, { layout: "list", checkboxes: "all" })
  await next()
  await world.finish(reading.make(reading.rows.value[0]!, { due: "2027-03-01" }))
  await world.finish(orbit.still())
  const [task] = [...me.all(tasks)]
  deepStrictEqual([task?.title, task?.due, task?.home?.as, titles()], ["Buy seeds", "2027-03-01", "line", ["Water"]])
  deepStrictEqual(shown.shown.value!.rows.flatMap(row => row.kind === "item" ? [row.item.title] : []), ["Buy seeds"])
  await close()
})

test("what was changed elsewhere is read again, and only that", tagged, async () => {
  const { orbit, pages, reading, titles, next, world, close } = await look({ "A.md": "- [ ] One\n", "B.md": "- [ ] Two\n" }, { layout: "list", checkboxes: "all" })
  await next()
  reading.look(true)
  const before = pages.origins.length
  pages.files.set("B.md", "- [ ] Two\n- [ ] Three\n")
  await world.finish(reading.changed(["B.md"]))
  await world.finish(orbit.still())
  deepStrictEqual([titles().sort(), pages.origins.length - before], [["One", "Three", "Two"], 1])
  await close()
})

test("an interrupted scan begins again instead of showing a partial list as complete", tagged, async t => {
  const texts = Object.fromEntries(Array.from({ length: 25 }, (_, n) => [`Notes/${String(n).padStart(2, "0")}.md`, `- [ ] Box ${n}\n`]))
  const { world, reading, titles, next, close } = await look(texts, { layout: "list", checkboxes: "all" })
  t.after(close)
  await next()
  strictEqual(reading.more.value, true, "the first page leaves notes to read")
  deepStrictEqual(reading.far.value, { read: 20, notes: 25 })
  const first = titles()
  strictEqual(first.length, 20)
  reading.begin()
  await next()
  deepStrictEqual(titles(), first, "after an interruption the scan starts over from the first page")
  strictEqual(reading.more.value, true)
  await next()
  strictEqual(reading.more.value, false)
  strictEqual(titles().length, 25)
})
test("a refused scan says why and is not an empty list", tagged, async t => {
  const { reading, next, close } = await look({ "Plan.md": "- [ ] Buy seeds\n" }, { layout: "list", checkboxes: "all" }, ["Plan.md"], false)
  t.after(close)
  await next()
  deepStrictEqual(reading.failed.value, ["当前无法读写笔记。", "Notes cannot be read or written here."], "the refusal is told")
  deepStrictEqual([reading.rows.value.length, reading.more.value, reading.far.value], [0, true, null], "rows empty with more left and a failure are not a finished empty list")
})
test("Refresh reads the notes anew, also one that was changed without a word", { tags: ["board.checkboxes", "board.refresh"] }, async () => {
  const { one, me, pages, reading, titles, next, close } = await look({ "Plan.md": "- [ ] Buy seeds\n" }, { layout: "list", checkboxes: "all" })
  await next()
  pages.files.set("Plan.md", "- [ ] Buy seeds\n- [ ] Water\n")
  reading.begin()
  await next()
  deepStrictEqual(titles(), ["Buy seeds"], "nobody has told that the note was changed")
  await one.finish(me.call(refreshBoard, {}))
  strictEqual(reading.far.value, null, "the list begins again")
  await next()
  deepStrictEqual(titles(), ["Buy seeds", "Water"])
  await close()
})
