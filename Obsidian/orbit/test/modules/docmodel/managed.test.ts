import assert from "node:assert/strict"
import test from "node:test"
import { getBlocks, managedNotes, noteRegions, patchNote } from "../../../src/contracts/docmodel.ts"
import type { ManagedNotes, ManagedWrite, NoteText } from "../../../src/contracts/docmodel.ts"
import { contract, give, implement, Refusal } from "../../../src/kernel/index.ts"
import type { Module, Speaker } from "../../../src/kernel/index.ts"
import type { Cut } from "../../kit/world/world.ts"
import { DELTA, Desk, deskWithRuns, TEXT } from "./desk.ts"
import { Crash } from "./pages.ts"

/** A module that keeps the lines between its marks by itself. */
function keeps(id: string): Module {
  const of = contract({ id, name: { en: id, zh: id }, what: { en: "Keeps lines.", zh: "看护几行。" }, gives: [give(noteRegions, { id: `${id}.lines`, feature: `${id}.lines`, data: { use: `${id}.update` } })] })
  const regions = (text: string) => { const from = text.indexOf(`<${id}>`), to = text.indexOf(`</${id}>`); return from < 0 || to < 0 ? [] : [{ from, to: to + id.length + 3 }] }
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { [`${id}.lines`]: regions } }) as never) }) }
}
const PAGE = "Orbit/Tasks.md", KEPT = "# Tasks\n\n<task>\nold\n</task>\n\nMine.\n\n<vote>\n3\n</vote>\n"
async function start(texts: Readonly<Record<string, string>> = { [DELTA]: TEXT }) {
  const desk = await deskWithRuns(texts, [keeps("task"), keeps("vote")])
  return { ...desk, notes: await notesOf(desk.one) }
}
async function notesOf(one: Desk): Promise<ManagedNotes> {
  let notes: ManagedNotes | undefined
  one.orbit.me.items(managedNotes, items => { notes = items[0]?.code })
  await one.world.finish(one.orbit.part("docmodel").start())
  await one.world.run()
  return notes!
}
const swap = (was: string, insert: string) => ({ text }: NoteText) => { const from = text.indexOf(was); return [{ from, to: from + was.length, insert }] }
const asTask = (more: Pick<ManagedWrite, "make"> & Partial<ManagedWrite>): ManagedWrite => ({ file: DELTA, module: "task", undo: "own step", ...more })
async function refused(one: Desk, call: Promise<unknown>): Promise<string> {
  const why = await one.world.finish(call.then(() => null, (error: unknown) => error))
  assert.ok(why instanceof Refusal, String(why))
  return why.code
}

test("a module changes one line of a note at the text of the moment: words that are not saved stay, every other byte too, in one step of undo", { tags: ["docmodel.managed-regions"] }, async () => {
  const raw = TEXT.replaceAll("\n", "\r\n"), { one, notes } = await start({ [DELTA]: raw }), pane = one.pages.open(DELTA), me = one.orbit.me
  pane.type({ from: 0, to: 0, insert: "Typed.\n\n" })
  const now = await one.world.finish(notes.read({ file: DELTA }, me))
  assert.deepEqual([now.path, now.text], [DELTA, "Typed.\n\n" + TEXT])
  assert.deepEqual(now.headings.map(({ level, title, from, to }) => [level, title, now.text.slice(from, to).split("\n")[0]]), [[1, "Delta", "# Delta"], [2, "Sediment", "## Sediment"], [2, "Money", "## Money"]])
  const steps = pane.steps, done = await one.world.finish(notes.write(asTask({ make: swap("[ ] call Anna", "[x] call Anna\r\n- [ ] call Cy") }), me))
  assert.ok(done.saved && !done.already)
  assert.equal(one.pages.files.get(DELTA), "Typed.\r\n\r\n" + raw.replace("[ ] call Anna", "[x] call Anna\r\n- [ ] call Cy"))
  assert.equal(pane.steps, steps + 1)
  await one.world.finish(notes.write(asTask({ undo: "none", make: swap("[x] call Anna", "[ ] call Anna") }), me))
  assert.equal(pane.steps, steps + 1, "upkeep is no step of the person")
  await one.close()
})

test("of the regions that modules keep only its own is open to a module", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start({ [PAGE]: KEPT }), me = one.orbit.me, at = (was: string, now: string) => asTask({ file: PAGE, make: swap(was, now) })
  await one.world.finish(notes.write(at("old", "new\nlines"), me))
  assert.equal(await refused(one, notes.write(at("3", "4"), me)), "managed")
  await one.world.finish(notes.write(at("Mine.", "Ours."), me))
  assert.equal(one.pages.files.get(PAGE), KEPT.replace("old", "new\nlines").replace("Mine.", "Ours."))
  assert.equal(await refused(one, notes.create({ path: "Orbit/Votes.md", module: "task", text: "<vote>\n9\n</vote>\n" }, me)), "managed")
  assert.equal(one.pages.files.has("Orbit/Votes.md"), false)
  await one.close()
})

test("the changes are worked out again when the note has changed meanwhile, and what the module refuses then is not written", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), me = one.orbit.me, seen: string[] = []
  let isChanged = false
  one.pages.meanwhile = moment => { if (moment === "decided" && !isChanged) { isChanged = true; one.pages.outside(DELTA, TEXT.replace("- [ ] call Anna", "- [x] call Anna")) } }
  const make = (now: NoteText) => {
    seen.push(now.version)
    if (!now.text.includes("- [ ] call Anna")) throw new Refusal("changed", { en: "Somebody has ticked it.", zh: "已有人勾选。" })
    return swap("- [ ] call Anna", "- [ ] call Bo")(now)
  }
  assert.equal(await refused(one, notes.write(asTask({ make }), me)), "changed")
  assert.deepEqual([seen.length, new Set(seen).size], [2, 2])
  assert.equal(one.pages.files.get(DELTA), TEXT.replace("- [ ] call Anna", "- [x] call Anna"))
  one.pages.meanwhile = () => {}
  assert.ok((await one.world.finish(notes.write(asTask({ make: swap("call Anna", "call Cy") }), me))).saved, "the note is free again")
  for (const changes of [[{ from: 0, to: 9999, insert: "x" }], [{ from: 5, to: 2, insert: "x" }], [{ from: 0, to: 0, insert: "~~~\n" }]]) assert.equal(await refused(one, notes.write(asTask({ make: () => changes }), me)), "broken")
  await one.close()
})

test("a key belongs to the module and to the one for whom it writes", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), me = one.orbit.me, add = (module: string) => asTask({ module, key: "k", make: ({ text }) => [{ from: text.length, to: text.length, insert: "\nBy " + module + ".\n" }] })
  const twice = [await one.world.finish(notes.write(add("task"), me)), await one.world.finish(notes.write(add("task"), me)), await one.world.finish(notes.write(add("vote"), me)), await one.world.finish(notes.write(add("task"), one.agent))]
  assert.deepEqual(twice.map(({ already }) => already), [false, true, false, false])
  assert.equal(one.pages.files.get(DELTA), TEXT + "\nBy task.\n\nBy vote.\n\nBy task.\n")
  await one.close()
})

test("a note is made whole, once, and never over one that is there", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), me = one.orbit.me, page = (more: object = {}) => ({ path: PAGE, module: "task", key: "page", text: "# Tasks\r\n\r\nNone.\r\n", ...more })
  const made = await one.world.finish(notes.create(page(), me))
  assert.deepEqual([one.pages.files.get(PAGE), made.saved, made.already, made.back], ["# Tasks\n\nNone.\n", true, false, []])
  assert.ok((await one.world.finish(notes.create(page(), me))).already)
  assert.equal(await refused(one, notes.create(page({ text: "Other.\n" }), me)), "reused")
  assert.equal(await refused(one, notes.create(page({ key: "p2" }), me)), "exists")
  assert.equal(await refused(one, notes.create(page({ path: "Orbit/Tasks", key: "p3" }), me)), "invalid")
  for (const text of ["\uFEFFMarked.\n", "~~~\nopen\n", "half \ud83d"]) assert.equal(await refused(one, notes.create(page({ path: "New.md", key: undefined, text }), me)), "broken")
  assert.equal(one.pages.files.has("New.md"), false)
  const next = await one.world.finish(notes.write(asTask({ file: PAGE, make: swap("None.", "One.") }), me))
  assert.ok(next.saved && one.pages.files.get(PAGE) === "# Tasks\n\nOne.\n")
  await one.close()
})

test("two make the same note at once: one stands, the other is told", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), make = (who: Speaker, text: string) => notes.create({ path: PAGE, module: "task", key: "page", text }, who)
  const both = await one.world.finish(Promise.allSettled([make(one.orbit.me, "Ada.\n"), make(one.agent, "Agent.\n")]))
  assert.deepEqual(both.map(one => one.status === "rejected" ? (one.reason as Refusal).code : "made").sort(), ["exists", "made"])
  assert.equal(one.pages.files.get(PAGE), both[0]!.status === "fulfilled" ? "Ada.\n" : "Agent.\n")
  await one.close()
})

for (const how of ["killed", "power"] as readonly Cut[]) for (const later of ["", "Changed meanwhile.\n"]) test(`the device is ${how === "power" ? "without power" : how} once the new note stands${later && ", and somebody changes it"}: the same key ${later ? "doesn't claim it" : "finds it"}`, { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), request = { path: PAGE, module: "task", key: "page", text: "# Tasks\n" }
  one.pages.meanwhile = (moment, path) => { if (moment === "replaced" && path === PAGE) { one.cut(how); throw new Crash() } }
  await assert.rejects(one.world.finish(notes.create(request, one.orbit.me)))
  one.pages.meanwhile = () => {}
  if (later) one.pages.files.set(PAGE, later)
  const again = new Desk(one.world, one.pages)
  again.disk = one.disk
  again.local = one.local
  await again.open()
  const door = await notesOf(again)
  if (later) assert.equal(await refused(again, door.create(request, again.orbit.me)), "conflict")
  else assert.ok((await again.world.finish(door.create(request, again.orbit.me))).already)
  assert.equal(again.pages.files.get(PAGE), later || "# Tasks\n")
  await again.close()
})

test("the rights of the one for whom a module writes count, before it reads and until it writes", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, run } = await start(), make = swap("call Anna", "call Bo"), create = { path: PAGE, module: "task", text: "x\n" }
  const reader = run("ao", [getBlocks]).speaker, none = run("bo", []).speaker, writer = run("cy", [getBlocks, patchNote])
  assert.equal(await refused(one, notes.read({ file: DELTA }, none)), "not-allowed")
  assert.equal((await one.world.finish(notes.read({ file: DELTA }, reader))).text, TEXT)
  assert.equal(await refused(one, notes.write(asTask({ make }), reader)), "not-allowed")
  assert.equal(await refused(one, notes.create(create, reader)), "not-allowed")
  one.pages.meanwhile = moment => { if (moment === "read") writer.stop.abort() }
  assert.equal(await refused(one, notes.write(asTask({ make }), writer.speaker)), "over")
  one.pages.meanwhile = () => {}
  assert.equal(await refused(one, notes.create(create, writer.speaker)), "over")
  assert.deepEqual([one.pages.files.get(DELTA), one.pages.files.has(PAGE)], [TEXT, false])
  const stopped = run("eve"), late = notes.create(create, stopped.speaker)
  stopped.stop.abort()
  assert.equal(await refused(one, late), "over")
  assert.equal(one.pages.files.has(PAGE), false)
  const cy = run("di").speaker
  await one.world.finish(notes.write(asTask({ key: "k", make }), cy))
  assert.deepEqual(one.pages.origins.at(-1), { is: "orbit", by: { person: "ada", agent: { id: "di" } }, module: "task" })
  await one.close()
})

test("whole lines are added inside a block, and what they would do to its neighbours is still refused", { tags: ["docmodel.managed-regions"] }, async () => {
  const raw = "Before.\n\n```list\none\ntwo\n```\n\nAfter.\n", { one, notes } = await start({ [DELTA]: raw }), me = one.orbit.me
  const add = (before: string, insert: string) => notes.write(asTask({ make: ({ text }) => [{ from: text.indexOf(before), to: text.indexOf(before), insert }] }), me)
  await one.world.finish(add("two", "new\n"))
  const now = raw.replace("two", "new\ntwo")
  assert.equal(one.pages.files.get(DELTA), now)
  assert.equal(await refused(one, add("two", "```\n")), "broken")
  assert.equal(await refused(one, add("Before", "~~~\n")), "broken")
  assert.equal(await refused(one, add("After", "- item\n")), "spills")
  assert.equal(one.pages.files.get(DELTA), now)
  await one.close()
})

test("a module writes the properties of a note, also of one that has none or no words, outside the person's undo", { tags: ["docmodel.managed-regions"] }, async () => {
  const block = "---\nstatus: open\n---\n"
  for (const [raw, wanted] of [["# River\n\nIt floods.\n", block + "# River\n\nIt floods.\n"], ["\nIt floods.\n", block + "\nIt floods.\n"], ["- [ ] a\n- b\n", block + "- [ ] a\n- b\n"], ["", block], ["\uFEFFIt floods.\r\n", "\uFEFF" + block.replaceAll("\n", "\r\n") + "It floods.\r\n"], ["---\ntitle: a\n---\nIt floods.\n", "---\ntitle: a\nstatus: open\n---\nIt floods.\n"]] as const) for (const isOpen of [true, false]) {
    const { one, notes } = await start({ [DELTA]: raw }), pane = isOpen ? one.pages.open(DELTA) : null
    const make = ({ text }: NoteText) => { const at = text.startsWith("---\n") ? text.indexOf("\n---") + 1 : 0; return [{ from: at, to: at, insert: at ? "status: open\n" : block }] }
    await one.world.finish(notes.write(asTask({ module: "property", undo: "none", make }), one.orbit.me))
    assert.equal(one.pages.files.get(DELTA), wanted, JSON.stringify(raw))
    assert.ok(!pane || pane.steps === 0)
    await one.close()
  }
})
