import assert from "node:assert/strict"
import test from "node:test"
import { docmodelModule, getBlocks, intents, managedNotes, noteRegions, patchNote } from "../../../src/contracts/docmodel.ts"
import type { ManagedNotes, ManagedWrite, NoteText } from "../../../src/contracts/docmodel.ts"
import { contract, flag, give, implement, operation, Refusal, shape, switchModule, text } from "../../../src/kernel/index.ts"
import type { Module, Speaker } from "../../../src/kernel/index.ts"
import type { Cut } from "../../kit/world/world.ts"
import { DELTA, Desk, desk as openDesk, deskWithRuns, onEngine, registered, TEXT } from "./desk.ts"
import { FileText } from "../../../src/shared/markdown/text.ts"
import { minimalChange } from "../../../src/shared/markdown/tree.ts"
import { editYaml } from "../../../src/shared/markdown/yaml.ts"
import { Crash } from "./pages.ts"

const words = (id: string) => ({ en: id, zh: id })
/** What a module does with its notes. */
const operationOf = (id: string) => operation({
  id: `${id}.update`, feature: `${id}.lines` as const, does: "reach", agent: "may", name: words(id), what: words("Writes lines."), says: (_, language) => words(id)[language],
  input: shape({ what: text(100, words("What")) }), output: shape({ done: flag(words("Done")) }), example: { input: { what: "x" } },
})
/** A button in a note starts it: it writes the word that it is given. */
const pressed = operation({ ...operationOf("task"), id: "task.press", inNotes: true })
const updates = { task: operationOf("task"), vote: operationOf("vote"), property: operationOf("property") }
type Name = keyof typeof updates
/** A module that keeps the lines between its marks by itself, and is given its notes. */
function keeps(id: Name, given: (notes: ManagedNotes) => void): Module {
  const of = contract({
    id, name: words(id), what: words("Keeps lines."), needs: [docmodelModule], operations: { update: updates[id], ...(id === "task" && { press: pressed }) },
    gives: [give(noteRegions, { id: `${id}.regions`, feature: `${id}.lines`, data: { use: `${id}.update` } }), give(managedNotes, { id: `${id}.notes`, feature: `${id}.lines`, data: {} })],
  })
  const regions = (text: string) => { const from = text.indexOf(`<${id}>`), to = text.indexOf(`</${id}>`); return from < 0 || to < 0 ? [] : [{ from, to: to + id.length + 3 }] }
  let notes: ManagedNotes | undefined
  const press = { async run(input: { readonly what: string }, turn: Speaker) {
    await notes!.write({ file: PAGE, undo: "own step", make: now => [...swap("old", input.what)(now), ...swap("Mine.", input.what)(now)] }, { operation: pressed, input, turn })
    return { done: true }
  } }
  return { of, load: async () => ({ default: implement(of, () => ({
    operations: { update: { run: async () => ({ done: true }) }, ...(id === "task" && { press }) },
    gives: { [`${id}.regions`]: regions, [`${id}.notes`]: (own: ManagedNotes) => { notes = own; given(own) } },
  }) as never) }) }
}
const PAGE = "Shared/Tasks.md", KEPT = "# Tasks\n\n<task>\nold\n</task>\n\nMine.\n\n<vote>\n3\n</vote>\n"
type Doors = Partial<Record<Name, ManagedNotes>>
const modulesFor = (doors: Doors) => (Object.keys(updates) as Name[]).map(id => keeps(id, notes => { doors[id] = notes }))
async function start(texts: Readonly<Record<string, string>> = { [DELTA]: TEXT }) {
  const doors: Doors = {}, desk = await deskWithRuns(texts, modulesFor(doors))
  return { ...desk, doors: doors as Required<Doors>, notes: doors.task! }
}
const forWork = (turn: Speaker, what = "x", id: Name = "task") => ({ operation: updates[id], input: { what }, turn })
const swap = (was: string, insert: string) => ({ text }: NoteText) => { const from = text.indexOf(was); return [{ from, to: from + was.length, insert }] }
const asTask = (more: Pick<ManagedWrite, "make"> & Partial<ManagedWrite>): ManagedWrite => ({ file: DELTA, undo: "own step", ...more })
const intentsOf = (one: Desk) => [...one.orbit.me.all(intents)].map(({ state }) => state)
async function refused(one: Desk, call: Promise<unknown>): Promise<string> {
  const why = await one.world.finish(call.then(() => null, (error: unknown) => error))
  assert.ok(why instanceof Refusal, String(why))
  return why.code
}

test("an overlapping shared patch cannot hide a private note from its owner at the door or when starting a draft", { tags: ["docmodel.managed-regions", "docmodel.drafts"] }, async t => {
  const path = "Private/Diary.md", { one, notes, answers, run } = await start({ [path]: KEPT, [DELTA]: TEXT })
  t.after(() => one.close())
  const { file } = await registered(one, path), { me } = one.orbit
  const hold = Promise.withResolvers<void>(), original = one.pages.turn.bind(one.pages)
  let waiting = false
  one.pages.turn = async (...args) => {
    if (args[0] === DELTA) { waiting = true; await hold.promise }
    return original(...args)
  }
  const pending = run("ao").speaker.call(patchNote, { file: DELTA, edits: [{ do: "insert", text: "added" }] })
  await one.world.run(one.world.now + 25)
  try {
    assert.ok(waiting)
    assert.equal((await notes.read({ file }, me)).text, KEPT)
    const answer = await answers.begin({ file, at: "", where: "end", key: "answer" }, me)
    assert.ok("drop" in answer)
    answer.drop()
  } finally { hold.resolve(); await one.world.finish(pending) }
})

test("the owner can still read a note outside the register while a shared reader cannot use creation to discover it", { tags: ["docmodel.managed-regions"] }, async t => {
  const file = "Orbit-Ob/Tasks.md", { one, notes, bounded } = await start({ [file]: KEPT })
  t.after(() => one.close())
  const turn = bounded("ao", () => true).speaker
  for (const path of [file, "Orbit-Ob/Absent.md"]) {
    assert.equal(await refused(one, notes.read({ file: path }, turn)), "no-note")
    assert.equal(await refused(one, notes.create({ path, text: "new" }, forWork(turn))), "no-note")
  }
  assert.equal(one.pages.origins.length, 0)
  assert.equal((await one.world.finish(notes.read({ file }, one.orbit.me))).text, KEPT)
  assert.equal(one.pages.files.has("Orbit-Ob/Absent.md"), false)
})

for (const way of ["before", "read", "make", "wrote"] as const) test(`a module sees no private text or undo through a shared run: hidden at ${way}`, { tags: ["docmodel.managed-regions"] }, async t => {
  const { one, notes, bounded } = await start()
  t.after(() => one.close())
  const { file, hide } = await registered(one, DELTA), turn = bounded("ao", () => true, { at: "comment:shared" }).speaker
  const seen: string[] = []
  if (way === "before") hide()
  one.pages.meanwhile = moment => { if (moment === (way === "wrote" ? "replaced" : "read")) hide() }
  if (way === "before" || way === "read") assert.equal(await refused(one, notes.read({ file }, turn)), "no-note")
  if (way !== "read") assert.equal(await refused(one, notes.write(asTask({ file, make: now => { seen.push(now.text); return swap("Anna", "Bo")(now) } }), forWork(turn))), "no-note")
  assert.deepEqual(seen, way === "wrote" ? [TEXT] : [])
  if (way === "before") {
    assert.equal(one.pages.origins.length, 0)
    const own = bounded("ao", () => true, { at: "own-chat" }).speaker
    assert.equal((await one.world.finish(notes.read({ file: DELTA }, own))).text, TEXT)
  }
})

for (const writer of ["patch", "remove", "managed", "growing", "properties", "block ID"]) {
  test(writer + " and its inverse preserve line ends and the byte order mark, open or closed", { tags: ["docmodel.patch", "docmodel.managed-regions", "docmodel.drafts", "docmodel.block-id"] }, async () => {
    const windows = "---\r\ntitle: old\r\nsort: 1\r\n---\r\n\r\nOne\r\nTwo\r\nThree\r\n\r\nLast\r\n"
    const mixed = windows.replace("old\r\n", "old\n").replace("Two\r\n", "Two\n").replace("Last\r\n", "Last\n")
    for (const raw of [windows, mixed, "\uFEFF" + mixed]) for (const open of [false, true]) {
      const { one, notes, doors, answers } = await start({ [DELTA]: raw })
      try {
        const me = one.orbit.me, pane = open ? one.pages.open(DELTA) : null
        const { blocks, version: since } = await one.read({ file: DELTA, words: "One" })
        const { at, text } = blocks[0]!
        assert.equal(text, "One\nTwo\nThree")
        const change = text.replace("One", "Uno").replace("Three", "Tres")
        const wanted = writer === "properties" ? raw.replace("old", "new")
          : writer === "block ID" ? raw.replace("Three", "Three ^named")
          : writer === "growing" ? raw.replace("Three", "Three\r\n\r\nFirst\r\nSecond")
          : writer === "remove" ? raw.replace(/One[\s\S]+Last/, "Last")
          : raw.replace("One", "Uno").replace("Three", "Tres")
        const done = await (async () => {
          if (writer === "managed") return one.world.finish(notes.write(asTask({ make: swap(text, change) }), forWork(me)))
          if (writer === "properties") return one.world.finish(doors.property.write(asTask({ make: ({ text }) => {
            const result = editYaml(text, [{ kind: "set", key: "title", value: "new" }])
            assert.ok(result.ok)
            return [minimalChange(text, result.text)]
          } }), forWork(me, "title", "property")))
          if (writer === "growing") {
            const answer = await one.world.finish(answers.begin({ file: DELTA, at, since, where: "after", key: "add" }, me))
            assert.ok("push" in answer)
            answer.push("First\nSecond")
            return one.world.finish(answer.finish())
          }
          return one.patch({ file: DELTA, since, edits: [writer === "remove" ? { do: "remove", at }
            : writer === "block ID" ? { do: "words", at, find: "Three", text: "Three ^named" }
            : { do: "replace", at, text: change }] })
        })()
        assert.ok("back" in done)
        assert.equal(one.pages.files.get(DELTA), wanted)
        if (pane) assert.equal(pane.text, new FileText(wanted).text)
        await one.patch({ file: DELTA, since: done.version, edits: done.back })
        assert.equal(one.pages.files.get(DELTA), raw)
        if (pane) assert.equal(pane.text, new FileText(raw).text)
      } finally { await one.close() }
    }
  })
}

test("inserting before a list preserves a lone CR and undo restores the original spacing", { tags: ["docmodel.patch"] }, async t => {
  const raw = "Intro\r- first\n- second\n"
  const one = await openDesk({ [DELTA]: raw })
  t.after(() => one.close())
  const { blocks, version } = await one.read({ file: DELTA })
  const list = blocks.find(block => block.kind === "list")
  assert.ok(list)
  const done = await one.patch({ file: DELTA, since: version, edits: [{ do: "insert", at: list.at, where: "before", text: "New paragraph" }] })
  const written = one.pages.files.get(DELTA)!
  await one.patch({ file: DELTA, since: done.version, edits: done.back })
  assert.equal(written, "Intro\r\r\nNew paragraph\n\n- first\n- second\n")
  assert.equal(one.pages.files.get(DELTA), raw)
})

test("the same key and its inverse restore two different ends between blocks but not a new ending on disk", { tags: ["docmodel.patch"] }, async () => {
  const raw = "Alpha\r\n\nBeta\n\nGamma\r\n"
  for (const changed of [false, true]) {
    const { one } = await start({ [DELTA]: raw })
    try {
      const { blocks, version: since } = await one.read({ file: DELTA, words: "Alpha" })
      const input = { file: DELTA, since, key: "between", edits: [{ do: "insert" as const, at: blocks[0]!.at, text: "New" }] }
      await one.patch(input)
      const done = await one.patch(input)
      assert.ok(done.already)
      const written = raw.replace("Alpha", "Alpha\r\n\r\nNew")
      assert.equal(one.pages.files.get(DELTA), written)
      if (changed) one.pages.files.set(DELTA, written.replace("Gamma\r\n", "Gamma\n"))
      await one.patch({ file: DELTA, since: done.version, edits: done.back })
      assert.equal(one.pages.files.get(DELTA), changed ? raw.replace("Gamma\r\n", "Gamma\n") : raw)
    } finally { await one.close() }
  }
})

test("the raw inverse of a managed removal survives a restart, also if power failed before the journal was updated", { tags: ["docmodel.managed-regions"] }, async () => {
  for (const crash of [false, true]) {
    const raw = "\uFEFFOne\r\nTwo\nThree\r\n", original = new FileText(raw).text
    const { one, notes } = await start({ [DELTA]: raw })
    const request = asTask({ key: "take", make: swap(original, "") })
    if (crash) {
      one.pages.meanwhile = moment => { if (moment === "replaced") { one.cut("power"); throw new Crash() } }
      await assert.rejects(one.world.finish(notes.write(request, forWork(one.orbit.me))))
      one.pages.meanwhile = () => {}
    } else {
      const done = await one.world.finish(notes.write(request, forWork(one.orbit.me)))
      assert.ok(done.rawBack?.length)
      await one.close()
    }
    assert.equal(one.pages.files.get(DELTA), "\uFEFF")
    const doors: Doors = {}, again = new Desk(one.world, one.pages, true, modulesFor(doors))
    again.disk = one.disk
    again.local = one.local
    await again.open()
    try {
      await again.world.finish(again.orbit.part("docmodel").start())
      await again.world.run()
      const work = forWork(again.orbit.me)
      const replay = await again.world.finish(doors.task!.write(request, work))
      assert.ok(replay.already && replay.rawBack?.length)
      const rawBack = JSON.parse(JSON.stringify(replay.rawBack))
      await again.world.finish(doors.task!.write(asTask({ key: "restore", rawBack, make: swap("", original) }), work))
      assert.equal(again.pages.files.get(DELTA), raw)
    } finally { await again.close() }
  }
})

test("a raw inverse cannot change any other words, split a character, or exceed the receipt limit", { tags: ["docmodel.managed-regions"] }, async t => {
  const raw = "Ship🌊\r\n", { one, notes } = await start({ [DELTA]: raw })
  t.after(() => one.close())
  for (const change of [
    { from: 0, to: 4, insert: "Other" }, { from: 0, to: 5, insert: "Changed" },
    { from: -1, to: 4, insert: "Changed" }, { from: 0, to: 4, insert: "x".repeat(1_000_000) },
  ]) {
    const request = asTask({ make: swap("Ship", "Boat"), rawBack: [change] })
    assert.equal(await refused(one, notes.write(request, forWork(one.orbit.me))), "changed")
    assert.equal(one.pages.files.get(DELTA), raw)
  }
})

test("an oversized inverse is omitted; the checked edit still succeeds", { tags: ["docmodel.managed-regions"] }, async t => {
  const raw = "a".repeat(1_000_000) + "\r\n", { one, notes } = await start({ [DELTA]: raw })
  t.after(() => one.close())
  const done = await one.world.finish(notes.write(asTask({ make: () => [{ from: 0, to: 1_000_000, insert: "short" }] }), forWork(one.orbit.me)))
  assert.equal(done.rawBack, undefined)
  assert.equal(one.pages.files.get(DELTA), "short\r\n")
})

test("tidying a property cannot overwrite a note in conflict, including a pull while waiting for the turn", { tags: ["docmodel.managed-regions"] }, async t => {
  const title = "---\ntitle: pending\n---\n\n", raw = title + "<<<<<<< HEAD\nA\n=======\nB\n>>>>>>> branch\n"
  const { one, doors } = await start({ [DELTA]: title + "Before\n" })
  t.after(() => one.close())
  let reads = 0
  one.pages.meanwhile = moment => { if (moment === "read" && ++reads === 2) one.pages.outside(DELTA, raw) }
  const request = asTask({ key: "tidy", make: swap("title: pending", "title: clear") })
  assert.equal(await refused(one, doors.property.write(request, forWork(one.orbit.me, "title", "property"))), "in-conflict")
  assert.equal(one.pages.files.get(DELTA), raw)
})

test("a module changes one line of a note at the text of the moment: words that are not saved stay, every other byte too, in one step of undo", { tags: ["docmodel.managed-regions"] }, async () => {
  const raw = TEXT.replaceAll("\n", "\r\n"), { one, notes } = await start({ [DELTA]: raw }), pane = one.pages.open(DELTA), me = one.orbit.me
  pane.type({ from: 0, to: 0, insert: "Typed.\n\n" })
  const now = await one.world.finish(notes.read({ file: DELTA }, me))
  assert.deepEqual([now.path, now.text], [DELTA, "Typed.\n\n" + TEXT])
  assert.deepEqual(now.headings.map(({ level, title, from, to }) => [level, title, now.text.slice(from, to).split("\n")[0]]), [[1, "Delta", "# Delta"], [2, "Sediment", "## Sediment"], [2, "Money", "## Money"]])
  const steps = pane.steps, done = await one.world.finish(notes.write(asTask({ make: swap("[ ] call Anna", "[x] call Anna\r\n- [ ] call Cy") }), forWork(me)))
  assert.ok(done.saved && !done.already)
  assert.equal(one.pages.files.get(DELTA), "Typed.\r\n\r\n" + raw.replace("[ ] call Anna", "[x] call Anna\r\n- [ ] call Cy"))
  assert.equal(pane.steps, steps + 1)
  await one.world.finish(notes.write(asTask({ undo: "none", make: swap("[x] call Anna", "[ ] call Anna") }), forWork(me)))
  assert.equal(pane.steps, steps + 1, "upkeep is no step of the person")
  await one.close()
})

test("of the regions that modules keep only its own is open to a module", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, doors } = await start({ [PAGE]: KEPT }), me = one.orbit.me, at = (was: string, now: string) => asTask({ file: PAGE, make: swap(was, now) })
  await one.world.finish(notes.write(at("old", "new\nlines"), forWork(me)))
  assert.equal(await refused(one, notes.write(at("3", "4"), forWork(me))), "managed")
  await one.world.finish(notes.write(at("Mine.", "Ours."), forWork(me)))
  one.pages.files.set("Vote.md", "One <vote>3</vote> two.\n")
  assert.equal(await refused(one, notes.write(asTask({ file: "Vote.md", make: swap("two", "more") }), forWork(me))), "spills", "docmodel.patch can't say it without the region")
  assert.equal(one.pages.files.get(PAGE), KEPT.replace("old", "new\nlines").replace("Mine.", "Ours."))
  assert.equal(await refused(one, notes.create({ path: "Orbit-Ob/Votes.md", text: "<vote>\n9\n</vote>\n" }, forWork(me))), "managed")
  assert.equal(one.pages.files.has("Orbit-Ob/Votes.md"), false)
  assert.equal(await refused(one, notes.write(asTask({ file: PAGE, make: () => [{ from: 0, to: 0, insert: "<poll>\n" }, { from: 9, to: 9, insert: "<property>\n9\n</property>\n\n" }] }), forWork(me))), "managed", "nor does a new one come into a note that is there")
  assert.equal(await refused(one, notes.write(at("new", "x"), forWork(me, "x", "vote"))), "not-allowed", "the operation of another module")
  assert.ok((await one.world.finish(doors.vote.write(at("3", "4"), forWork(me, "x", "vote")))).saved)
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
  assert.equal(await refused(one, notes.write(asTask({ make }), forWork(me))), "changed")
  assert.deepEqual([seen.length, new Set(seen).size], [2, 2])
  assert.equal(one.pages.files.get(DELTA), TEXT.replace("- [ ] call Anna", "- [x] call Anna"))
  one.pages.meanwhile = () => {}
  assert.ok((await one.world.finish(notes.write(asTask({ make: swap("call Anna", "call Cy") }), forWork(me)))).saved, "the note is free again")
  for (const changes of [[{ from: 0, to: 9999, insert: "x" }], [{ from: 5, to: 2, insert: "x" }], [{ from: 0, to: 0, insert: "~~~\n" }]]) assert.equal(await refused(one, notes.write(asTask({ make: () => changes }), forWork(me))), "broken")
  await one.close()
})

test("a key belongs to the module and to the one for whom it writes", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, doors } = await start(), me = one.orbit.me
  const add = (id: Name, turn: Speaker = me, what = "x") => doors[id].write({ file: DELTA, undo: "own step", key: "k", make: ({ text }) => [{ from: text.length, to: text.length, insert: "\nBy " + id + ".\n" }] }, forWork(turn, what, id))
  const twice = [await one.world.finish(add("task")), await one.world.finish(add("task")), await one.world.finish(add("vote")), await one.world.finish(add("task", one.agent))]
  assert.deepEqual(twice.map(({ already }) => already), [false, true, false, false])
  assert.equal(await refused(one, add("task", me, "something else")), "reused")
  assert.equal(one.pages.files.get(DELTA), TEXT + "\nBy task.\n\nBy vote.\n\nBy task.\n")
  await one.close()
})

test("a note is made whole, once, and never over one that is there", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), me = one.orbit.me, page = (more: object = {}) => ({ path: PAGE, key: "page", text: "# Tasks\r\n\r\nNone.\r\n", ...more })
  const made = await one.world.finish(notes.create(page(), forWork(me)))
  assert.deepEqual([one.pages.files.get(PAGE), made.saved, made.already, made.back], ["# Tasks\n\nNone.\n", true, false, []])
  assert.ok((await one.world.finish(notes.create(page(), forWork(me)))).already)
  assert.equal(await refused(one, notes.create(page({ text: "Other.\n" }), forWork(me))), "reused")
  assert.equal(await refused(one, notes.create(page({ key: "p2" }), forWork(me))), "exists")
  assert.equal(await refused(one, notes.create(page({ path: "Orbit-Ob/Tasks", key: "p3" }), forWork(me))), "invalid")
  for (const text of ["\uFEFFMarked.\n", "~~~\nopen\n", "half \ud83d"]) assert.equal(await refused(one, notes.create(page({ path: "New.md", key: undefined, text }), forWork(me))), "broken")
  assert.equal(one.pages.files.has("New.md"), false)
  const next = await one.world.finish(notes.write(asTask({ file: PAGE, make: swap("None.", "One.") }), forWork(me)))
  assert.ok(next.saved && one.pages.files.get(PAGE) === "# Tasks\n\nOne.\n")
  await one.close()
})

test("a raw inverse must be exactly the approved note and binds the original bytes to the key", { tags: ["docmodel.managed-regions"] }, async t => {
  const { one, notes } = await start(), me = one.orbit.me, work = forWork(me)
  t.after(() => one.close())
  const restore = (raw: string) => notes.create({ path: PAGE, key: "restore", text: "Original.\n", raw }, work)
  assert.equal(await refused(one, restore("Unapproved.\n")), "broken")
  assert.equal(one.pages.files.has(PAGE), false)
  const raw = "\uFEFFOriginal.\r\n"
  await one.world.finish(restore(raw))
  assert.equal((await one.world.finish(notes.read({ file: PAGE, snapshot: true }, me))).raw, raw)
  assert.equal(await refused(one, restore("Original.\n")), "reused")
})

test("two make the same note at once: one stands, the other is told", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), make = (who: Speaker, text: string) => notes.create({ path: PAGE, key: "page", text }, forWork(who))
  const both = await one.world.finish(Promise.allSettled([make(one.orbit.me, "Ada.\n"), make(one.agent, "Agent.\n")]))
  assert.deepEqual(both.map(one => one.status === "rejected" ? (one.reason as Refusal).code : "made").sort(), ["exists", "made"])
  assert.equal(one.pages.files.get(PAGE), both[0]!.status === "fulfilled" ? "Ada.\n" : "Agent.\n")
  await one.close()
})

for (const how of ["killed", "power"] as readonly Cut[]) for (const later of ["", "Changed meanwhile.\n"]) test(`the device is ${how === "power" ? "without power" : how} once the new note stands${later && ", and somebody changes it"}: the same key ${later ? "doesn't claim it" : "finds it"}`, { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), request = { path: PAGE, key: "page", text: "# Tasks\n" }
  one.pages.meanwhile = (moment, path) => { if (moment === "replaced" && path === PAGE) { one.cut(how); throw new Crash() } }
  await assert.rejects(one.world.finish(notes.create(request, forWork(one.orbit.me))))
  one.pages.meanwhile = () => {}
  if (later) one.pages.files.set(PAGE, later)
  const doors: Doors = {}, again = new Desk(one.world, one.pages, true, modulesFor(doors))
  again.disk = one.disk
  again.local = one.local
  await again.open()
  await again.world.finish(again.orbit.part("docmodel").start())
  await again.world.run()
  const door = doors.task!
  if (later) assert.equal(await refused(again, door.create(request, forWork(again.orbit.me))), "conflict")
  else assert.ok((await again.world.finish(door.create(request, forWork(again.orbit.me)))).already)
  assert.equal(again.pages.files.get(PAGE), later || "# Tasks\n")
  await again.close()
})

test("the rights of the one for whom a module writes count, before it reads and until it writes", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, run } = await start(), make = swap("call Anna", "call Bo"), create = { path: PAGE, text: "x\n" }
  const reader = run("ao", [getBlocks]).speaker, none = run("bo", []).speaker, writer = run("cy", [getBlocks, updates.task, patchNote])
  assert.equal(await refused(one, notes.read({ file: DELTA }, none)), "not-allowed")
  assert.equal((await one.world.finish(notes.read({ file: DELTA }, reader))).text, TEXT)
  assert.equal(await refused(one, notes.write(asTask({ make }), forWork(reader))), "not-allowed")
  assert.equal(await refused(one, notes.create(create, forWork(reader))), "not-allowed")
  one.pages.meanwhile = moment => { if (moment === "read") writer.stop.abort() }
  assert.equal(await refused(one, notes.write(asTask({ make }), forWork(writer.speaker))), "stopped")
  one.pages.meanwhile = () => {}
  assert.equal(await refused(one, notes.create(create, forWork(writer.speaker))), "over")
  assert.deepEqual([one.pages.files.get(DELTA), one.pages.files.has(PAGE)], [TEXT, false])
  const all = [getBlocks, updates.task, patchNote], stopped = run("eve", all), late = notes.create(create, forWork(stopped.speaker))
  stopped.stop.abort()
  assert.equal(await refused(one, late), "over")
  assert.equal(one.pages.files.has(PAGE), false)
  const cy = run("di", all).speaker
  await one.world.finish(notes.write(asTask({ key: "k", make }), forWork(cy)))
  assert.deepEqual(one.pages.origins.at(-1), { is: "orbit", by: { person: "ada", agent: { id: "di" } }, module: "task" })
  await one.close()
})

test("whole lines are added inside a block, and what they would do to its neighbours is still refused", { tags: ["docmodel.managed-regions"] }, async () => {
  const raw = "Before.\n\n```list\none\ntwo\n```\n\nAfter.\n", { one, notes } = await start({ [DELTA]: raw }), me = one.orbit.me
  const add = (before: string, insert: string) => notes.write(asTask({ make: ({ text }) => [{ from: text.indexOf(before), to: text.indexOf(before), insert }] }), forWork(me))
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
    const { one, doors } = await start({ [DELTA]: raw }), pane = isOpen ? one.pages.open(DELTA) : null
    const make = ({ text }: NoteText) => { const at = text.startsWith("---\n") ? text.indexOf("\n---") + 1 : 0; return [{ from: at, to: at, insert: at ? "status: open\n" : block }] }
    await one.world.finish(doors.property.write(asTask({ undo: "none", make }), forWork(one.orbit.me, "x", "property")))
    assert.equal(one.pages.files.get(DELTA), wanted, JSON.stringify(raw))
    assert.ok(!pane || pane.steps === 0)
    await one.close()
  }
})

for (const isOpen of [true, false]) for (const key of ["k", undefined]) for (const turnNumber of [1, 2]) test(`a run is stopped before turn ${turnNumber} of its write into ${isOpen ? "an open" : "a closed"} note, ${key ? "with" : "without"} a key: nothing is written, and the next one starts afresh`, { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, run } = await start(), all = [getBlocks, updates.task, patchNote], first = run("ao", all), pane = isOpen ? one.pages.open(DELTA) : null
  const write = (turn: Speaker) => notes.write(asTask({ key, make: swap("call Anna", "call Bo") }), forWork(turn))
  let reads = 0, isLate = false
  one.pages.meanwhile = moment => { if (moment === "read" && ++reads === turnNumber) { isLate = true; first.stop.abort() } }
  const done = one.world.finish(write(first.speaker).then(() => "written", (error: Refusal) => error.code))
  assert.equal(await done, isLate ? "stopped" : "written")
  assert.equal(isLate, turnNumber === 1 || key !== undefined)
  one.pages.meanwhile = () => {}
  if (!isLate) return one.close()
  assert.deepEqual([one.pages.files.get(DELTA), pane?.text ?? TEXT, intentsOf(one)], [TEXT, TEXT, []])
  assert.equal((await one.world.finish(write(run("ao", all).speaker))).already, false)
  assert.equal(one.pages.files.get(DELTA), TEXT.replace("call Anna", "call Bo"))
  await one.close()
})

test("a right that ends between the turns ends the write, also inside the module's own region and before a new note is made", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, bounded } = await start({ [PAGE]: KEPT }), loses = (id: string, right: unknown) => bounded(id, ({ operation }) => operation !== right || !intentsOf(one).length).speaker
  for (const right of [updates.task, getBlocks]) assert.equal(await refused(one, notes.write(asTask({ file: PAGE, key: "k", make: swap("old", "new") }), forWork(loses("ao", right)))), "not-allowed")
  assert.equal(await refused(one, notes.write(asTask({ file: PAGE, key: "k", make: swap("Mine.", "Ours.") }), forWork(loses("ao", patchNote)))), "not-allowed")
  assert.deepEqual([one.pages.files.get(PAGE), intentsOf(one)], [KEPT, []], "and its receipt is gone, because nothing was written")
  assert.equal(await refused(one, notes.create({ path: "New.md", key: "n", text: "x\n" }, forWork(loses("bo", patchNote)))), "not-allowed")
  assert.deepEqual([intentsOf(one), one.pages.files.has("New.md")], [["meant"], false])
  await one.close()
})

test("a run that is stopped while it waits for a note gets no text of it, and make never sees one that the caller may not read", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, run } = await start(), reader = run("ao", [getBlocks]), blind = run("bo", [updates.task, patchNote]).speaker, seen: string[] = []
  one.pages.meanwhile = moment => { if (moment === "read") reader.stop.abort() }
  assert.equal(await refused(one, notes.read({ file: DELTA }, reader.speaker)), "over")
  one.pages.meanwhile = () => {}
  assert.equal(await refused(one, notes.write(asTask({ make: ({ text }) => { seen.push(text); return [] } }), forWork(blind))), "not-allowed")
  assert.deepEqual(seen, [])
  await one.close()
})

test("what a module changes outside its regions is asked for as the edits of docmodel.patch, what it does inside them is its own affair", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, bounded } = await start({ [PAGE]: KEPT }), asked: string[] = []
  const appends = bounded("ao", ({ operation, input }) => {
    if (operation === patchNote && input) asked.push(...(input as { edits: { do: string; text?: string }[] }).edits.map(edit => [edit.do, edit.text].filter(Boolean).join(" ")))
    return operation === getBlocks || operation === updates.task || (operation === patchNote && (!input || (input as { edits: { do: string }[] }).edits.every(edit => edit.do === "insert")))
  }).speaker
  const write = (make: ManagedWrite["make"]) => notes.write(asTask({ file: PAGE, make }), forWork(appends)), text = () => one.pages.files.get(PAGE)!
  await one.world.finish(write(swap("old", "new\n\nlines")))
  assert.deepEqual(asked, [])
  const now = text()
  for (const [make, edit] of [[swap("Mine.", ""), "remove"], [swap("Mine.", "Yours."), "replace Yours."], [swap("# Tasks", "# All"), "replace # All"]] as const) {
    asked.length = 0
    assert.equal(await refused(one, write(make)), "not-allowed")
    assert.deepEqual(asked, [edit])
  }
  const region = now.slice(now.indexOf("<task>"), now.indexOf("</task>") + 7)
  for (const make of [swap("</task>", ""), swap(region, "Words that are nobody's."), swap("new", "</task>\n\nOut of it.\n\nnew"), ({ text }: NoteText) => [{ from: 0, to: text.length, insert: "" }]]) assert.notEqual(await refused(one, write(make)), "", "it leaves its region")
  assert.equal(text(), now)
  await one.world.finish(write(({ text }) => [...swap("lines", "words")({ text } as NoteText), { from: text.length, to: text.length, insert: "\nMore.\n" }]))
  assert.deepEqual(asked.slice(-2), ["insert More.", "insert More."])
  assert.equal(text(), now.replace("lines", "words") + "\nMore.\n")
  await one.close()
})

test("a run needs no right to docmodel.patch for the regions of the module whose operation it may call", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, run } = await start({ [PAGE]: KEPT }), ao = run("ao", [getBlocks, updates.task]).speaker, at = (was: string, now: string) => asTask({ file: PAGE, make: swap(was, now) })
  await one.world.finish(notes.write(at("old", "new"), forWork(ao)))
  assert.equal(await refused(one, notes.write(at("Mine.", "Ours."), forWork(ao))), "not-allowed")
  assert.equal(await refused(one, notes.create({ path: "New.md", text: "x\n" }, forWork(ao))), "not-allowed")
  assert.equal(one.pages.files.get(PAGE), KEPT.replace("old", "new"))
  await one.close()
})

test("somebody else makes the note first: the same key never claims it for words that stand only in an editor, also after the power is gone", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes } = await start(), request = { path: PAGE, key: "page", text: "body" }, create = () => notes.create(request, forWork(one.orbit.me))
  const files = one.pages.files, { set } = files
  one.pages.meanwhile = () => {}
  const has = files.has.bind(files)
  let isTaken = false
  files.has = path => { if (path === PAGE && !isTaken && intentsOf(one).length) { isTaken = true; set.call(files, PAGE, "") } return has(path) }
  assert.equal(await refused(one, create()), "exists")
  files.has = has
  const pane = one.pages.open(PAGE)
  pane.type({ from: 0, to: 0, insert: "body" })
  for (let time = 0; time < 2; time++) assert.equal(await refused(one, create()), "conflict")
  assert.deepEqual(intentsOf(one), ["meant"])
  one.pages.save(PAGE)
  assert.ok((await one.world.finish(create())).saved, "now the file has it")
  assert.deepEqual(intentsOf(one), ["saved"])
  await one.close()
})

test("the notes of a module end with it, and it gets new ones when it is back", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, doors } = await start(), me = one.orbit.me, turn = (on: boolean) => one.world.finish(me.call(switchModule, { module: "task", on, for: "person" }, { press: one.orbit.press() }))
  await turn(false)
  await one.world.run()
  assert.equal(await refused(one, notes.read({ file: DELTA }, me)), "off")
  await turn(true)
  await one.world.run()
  assert.notEqual(doors.task, notes)
  assert.equal(await refused(one, notes.read({ file: DELTA }, me)), "off")
  assert.equal((await one.world.finish(doors.task.read({ file: DELTA }, me))).text, TEXT)
  await one.close()
})

test("a refused start leaves notes pending until the holder runs, without reissuing anyone else's notes", { tags: ["docmodel.managed-regions"] }, async t => {
  const received: ManagedNotes[] = [], other: ManagedNotes[] = []
  const property = keeps("property", notes => received.push(notes))
  let ready = false, attempts = 0
  const one = await openDesk({ [DELTA]: TEXT }, true, [keeps("task", notes => other.push(notes)), {
    of: property.of, async load() {
      attempts++
      if (!ready) throw new Refusal("off", "The window is not ready")
      return property.load()
    },
  }])
  t.after(() => one.close())
  await one.world.finish(one.orbit.part("docmodel").start())
  await one.world.run()
  assert.equal(attempts, 1)
  assert.equal(received.length, 0)
  assert.equal(other.length, 1)
  ready = true
  await one.world.finish(one.orbit.part("property").start())
  await one.world.run()
  assert.equal(received.length, 1)
  assert.equal(other.length, 1)
  assert.equal((await one.world.finish(received[0]!.read({ file: DELTA }, one.orbit.me))).text, TEXT)
})

test("a module that needs docmodel gets its notes when it starts, whoever starts first", { tags: ["docmodel.managed-regions"] }, async () => {
  for (const id of ["task", "docmodel"]) {
    const doors: Doors = {}, one = await openDesk({ [DELTA]: TEXT }, true, modulesFor(doors))
    assert.equal(doors.task, undefined)
    await one.world.finish(one.orbit.part(id).start())
    await one.world.run()
    assert.equal((await one.world.finish(doors.task!.read({ file: DELTA }, one.orbit.me))).text, TEXT, id)
    await one.close()
  }
})

test("what a person's press in a note may start may also write through the door, and nothing else may be started from there", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one } = await start({ [PAGE]: KEPT }), note = one.orbit.as({ person: "ada" }, "note"), input = { what: "pressed" }
  const patch = one.world.finish(note.call(patchNote, { file: PAGE, edits: [{ do: "insert", text: "x" }] }, { press: one.orbit.press() }))
  await assert.rejects(patch, { code: "not-allowed" })
  const press = one.orbit.press(), { plan } = await one.world.finish(note.call(pressed, input, { press, dry: true }))
  await one.world.finish(note.call(pressed, input, { press, plan: plan!.seal }))
  assert.equal(one.pages.files.get(PAGE), KEPT.replace("old", "pressed").replace("Mine.", "pressed"))
  await one.close()
})

for (const route of ["docmodel.patch", "a module"]) for (const windows of [0, 2]) test(`a run is stopped after the last question and before the file (${route}, ${windows} windows): no word gets anywhere, and the same call of the next run writes once`, { tags: ["docmodel.managed-regions"] }, async () => {
  for (const key of ["k", undefined]) {
    const { one, notes, run } = await start(), { host, open, beforeFile } = onEngine(one), all = [getBlocks, updates.task, patchNote], ao = run("ao", all), panes = Array.from({ length: windows }, (_, i) => open(DELTA, "window " + i))
    const { version, blocks } = await one.read({ file: DELTA, words: "call Anna" }), texts = () => [host.readRaw(DELTA), ...panes.map(({ text }) => text)]
    const write = async (turn: Speaker) => { await (route === "a module" ? notes.write(asTask({ ...(key && { key }), make: swap("call Anna", "call Bo") }), forWork(turn)) : turn.call(patchNote, { file: DELTA, since: version, ...(key && { key }), edits: [{ do: "words", at: blocks[0]!.at, find: "call Anna", text: "call Bo" }] })) }
    beforeFile(() => ao.stop.abort())
    await assert.rejects(one.world.finish(write(ao.speaker)))
    await one.world.run()
    assert.deepEqual([texts(), intentsOf(one)], [Array(windows + 1).fill(TEXT), []])
    await one.world.finish(write(run("ao", all).speaker))
    assert.deepEqual([texts(), intentsOf(one)], [Array(windows + 1).fill(TEXT.replace("call Anna", "call Bo")), key ? ["saved"] : []])
    host.dispose()
    await one.close()
  }
})

test("what a person sends is written although his dialog closes, whenever that is", { tags: ["docmodel.managed-regions", "docmodel.patch"] }, async () => {
  for (const windows of [0, 1]) for (const moment of ["at once", "before the file"]) for (const operation of [patchNote, pressed] as const) {
    const { one } = await start({ [PAGE]: KEPT }), { host, open, beforeFile } = onEngine(one), dialog = new AbortController(), view = one.orbit.stay(one.orbit.me, dialog.signal)
    if (windows) open(PAGE, "main")
    const sent = operation === pressed ? view.call(pressed, { what: "sent" }) : view.call(patchNote, { file: PAGE, key: "k", edits: [{ do: "insert", text: "sent" }] })
    if (moment === "at once") dialog.abort(); else beforeFile(() => dialog.abort())
    await one.world.finish(Promise.resolve(sent).then(() => {}, () => {}))
    await one.world.run()
    assert.ok(dialog.signal.aborted)
    assert.equal(host.readRaw(PAGE), operation === pressed ? KEPT.replace("old", "sent").replace("Mine.", "sent") : KEPT + "\nsent\n", `${operation.id}, ${moment}, ${windows} windows`)
    host.dispose()
    await one.close()
  }
})

for (const isOpen of [true, false]) test(`a write that finds ${isOpen ? "an open" : "a closed"} note as wanted has its key kept like any other: it never writes over what a person changes later, and no other request takes it`, { tags: ["docmodel.managed-regions"] }, async () => {
  const done = TEXT.replace("[ ] call Anna", "[x] call Anna"), later = done.replace("[x] call Anna", "[ ] ask Anna first"), { one, notes } = await start({ [DELTA]: done }), pane = isOpen ? one.pages.open(DELTA) : null
  const tick = (what = "x") => notes.write(asTask({ key: "k", make: now => (now.text.includes("[x] call Anna") ? [] : [{ from: now.text.indexOf("- [ ]"), to: now.text.indexOf("- [ ] ask for"), insert: "- [x] call Anna\n" }]) }), forWork(one.orbit.me, what))
  const first = await one.world.finish(tick())
  assert.deepEqual([first.saved, first.already, first.back, intentsOf(one)], [true, true, [], ["saved"]])
  if (pane) pane.type({ from: done.indexOf("- [x]"), to: done.indexOf("- [ ] ask"), insert: "- [ ] ask Anna first\n" })
  else one.pages.files.set(DELTA, later)
  const again = await one.world.finish(tick())
  assert.ok(again.already && again.version !== again.wrote)
  assert.equal(pane?.text ?? one.pages.files.get(DELTA), later)
  assert.equal(await refused(one, tick("something else")), "reused")
  await one.close()
})

test("a new note is asked for by the name that its file gets", { tags: ["docmodel.managed-regions"] }, async () => {
  const { one, notes, bounded } = await start(), asked = new Set<string>()
  const turn = bounded("ao", ({ input }) => { if (input && "file" in (input as object)) asked.add((input as { file: string }).file); return true }).speaker
  const made = await one.world.finish(notes.create({ path: "/Shared\\Cafe\u0301.md", text: "x\n" }, forWork(turn)))
  assert.deepEqual([made.path, [...asked], one.pages.files.get("Shared/Caf\u00e9.md")], ["Shared/Caf\u00e9.md", ["Shared/Caf\u00e9.md"], "x\n"])
  await one.close()
})
