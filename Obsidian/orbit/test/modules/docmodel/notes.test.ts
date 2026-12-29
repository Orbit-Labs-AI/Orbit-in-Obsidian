import assert from "node:assert/strict"
import test from "node:test"
import type { Edit } from "../../../src/modules/docmodel/types.ts"
import { nameOf, placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import { FileText } from "../../../src/shared/markdown/text.ts"
import { unitsOf } from "../../../src/shared/markdown/units.ts"
import { FILE } from "../../shared/markdown/world.ts"
import { AGENT, Crash, MemoryPages, notesOn, PATH, reading } from "./pages.ts"
import type { TestPane } from "./pages.ts"

const TEXT = "# Delta\n\nThe first paragraph says why the coast retreats each year.\n\n@ao how much sediment is lost since the dam was built?\n\n- [ ] call Anna\n- [ ] ask for the figures of last winter\n\nThe last paragraph stands here.\n"
const SHORT = "Alice due today ^a\n\nBob waits ^b\n"

async function desk(panes: number, text = TEXT) {
  const pages = new MemoryPages(), notes = notesOn(pages)
  pages.files.set(PATH, text)
  const open = Array.from({ length: panes }, () => pages.open(PATH)), { tree, version } = await reading(notes)
  const at = (start: string) => placeOf(tree, FILE, spotOf([unitsOf(tree).all.find(unit => tree.text.slice(unit.from, unit.to).startsWith(start))!.block]))
  return { pages, notes, open, at, version }
}
const file = (pages: MemoryPages) => pages.files.get(PATH)!
const typeAfter = (pane: TestPane, words: string, insert: string) => { const at = pane.text.indexOf(words) + words.length; pane.type({ from: at, to: at, insert }) }
const words = (at: ReturnType<Awaited<ReturnType<typeof desk>>["at"]>, find: string, text: string): Edit => ({ do: "words", at, find, text })

test("a person types in the same paragraph while an agent changes a word of it: both stand, and one undo takes back only the agent's", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, open: [pane, second], at, version } = await desk(2)
  typeAfter(pane!, "each year", ", they say")
  let letters = 3
  pages.meanwhile = moment => { if (moment === "kept" && letters-- > 0) typeAfter(pane!, "The first", " long") }
  const done = await notes.patch({ path: PATH, since: version, edits: [words(at("The first"), "coast", "shore")], by: AGENT, key: "k" })
  assert.ok(done.ok && done.saved, JSON.stringify(done))
  const both = "The first long long long paragraph says why the shore retreats each year, they say."
  assert.ok(pane!.text.includes(both) && second!.text === pane!.text && file(pages) === pane!.text)
  pages.meanwhile = () => {}
  pane!.undo()
  assert.ok(pane!.text.includes(both.replace("shore", "coast")) && second!.text === pane!.text)
})

test("nothing is written while somebody composes a character", { tags: ["docmodel.patch"] }, async () => {
  const { notes, open: [pane], at, version } = await desk(1)
  pane!.composing = true
  let over = false
  const done = notes.patch({ path: PATH, since: version, edits: [words(at("The last"), "stands", "is")], by: AGENT }).then(result => { over = true; return result })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(!over && pane!.text === TEXT)
  pane!.composing = false
  assert.ok((await done).ok && pane!.text.includes("paragraph is here"))
})

for (const moment of ["read", "kept", "decided", "replaced"] as const) for (const kind of ["insert", "replace", "remove", "words", "move"] as const) test(`Orbit quits, ${moment}, during ${kind}: the same key writes once`, { tags: ["docmodel.patch"] }, async () => {
  const { pages, at, version } = await desk(0)
  const edit: Edit = kind === "insert" ? { do: kind, at: at("@ao"), where: "after", text: "The answer." } : kind === "replace" ? { do: kind, at: at("The first"), text: "Another beginning." }
    : kind === "remove" ? { do: kind, at: at("The first") } : kind === "words" ? words(at("- [ ] call"), "[ ] call", "[x] call") : { do: kind, at: at("The first"), to: at("The last"), where: "after" }
  const patch = { path: PATH, since: version, edits: [edit], by: AGENT, key: "k1" }
  pages.meanwhile = now => { if (now === moment) throw new Crash("quit") }
  await assert.rejects(notesOn(pages).patch(patch), Crash)
  const wrote = file(pages) !== TEXT
  assert.equal(wrote, moment === "replaced", "the file is the old one or the new one")
  assert.equal(pages.intents.has("k1"), moment === "decided" || moment === "replaced", "the intent stands on the disk before the first byte moves")
  pages.meanwhile = () => {}
  const twin = await desk(0), wanted = await twin.notes.patch({ ...patch, key: "other" }), done = await notesOn(pages).patch(patch)
  assert.ok(done.ok && wanted.ok, JSON.stringify(done))
  assert.equal(done.already, wrote)
  assert.equal(file(pages), file(twin.pages))
})

for (const beside of [false, true]) test(`a crash after the write, then a colleague writes ${beside ? "beside it" : "elsewhere"}: nobody can tell any more, so nothing is written twice`, { tags: ["docmodel.patch"] }, async () => {
  const { pages, at, version } = await desk(0), patch = { path: PATH, since: version, edits: [{ do: "insert", at: at("@ao"), where: "after", text: "The answer is about a third of all the sediment." } as const], by: AGENT, key: "k1" }
  pages.meanwhile = moment => { if (moment === "replaced") throw new Crash("quit") }
  await assert.rejects(notesOn(pages).patch(patch), Crash)
  pages.meanwhile = () => {}
  const text = file(pages), from = text.indexOf(beside ? "- [ ] call" : "The last")
  pages.outside(PATH, `${text.slice(0, from)}Bo was here.\n\n${text.slice(from)}`)
  const done = await notesOn(pages).patch(patch)
  assert.ok(!done.ok && done.refused[0]!.why === "conflict")
  assert.equal(file(pages).split("The answer is about").length, 2)
})

test("a write that was saved is known for good: the answer names its version and the fresh one, and gives edits to undo only while exactly its text stands", { tags: ["docmodel.patch"] }, async () => {
  for (const later of [null, SHORT, SHORT.replace("Bob", "New order\n\nBob").replace("Alice", "Ann")]) {
    const { pages, notes, open: [pane], at, version } = await desk(1, SHORT), patch = { path: PATH, since: version, edits: [{ do: "insert", at: at("Alice"), where: "after", text: "New order" } as const], by: AGENT, key: "k" }
    const first = await notes.patch(patch)
    assert.ok(first.ok && first.saved && !first.already && first.wrote === undefined)
    if (later === SHORT) { pane!.undo(); pages.save(PATH) } else if (later) pages.outside(PATH, later)
    const text = pane!.text
    for (const service of [notes, notesOn(pages)]) {
      const again = await service.patch(patch)
      assert.ok(again.ok && again.already && again.saved, JSON.stringify(again))
      assert.deepEqual(again.back, later === null ? first.back : [])
      assert.equal(again.wrote === again.version, later === null)
      assert.equal(again.wrote, first.version)
    }
    assert.ok(pane!.text === text && file(pages) === text, "who has undone it since keeps his will")
  }
})

test("a note that comes back to an old text: who reads it now can write, and who read it then is asked again", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, at, version } = await desk(0), place = at("The first"), edits = [words(place, "coast", "shore")]
  pages.outside(PATH, TEXT.replace("The first", "Another"))
  await reading(notes)
  pages.outside(PATH, TEXT)
  const now = await reading(notes)
  assert.notEqual(now.version, version)
  const then = await notes.patch({ path: PATH, since: version, edits, by: AGENT })
  assert.ok(!then.ok && then.refused[0]!.why === "unsure" && then.version === now.version)
  assert.ok((await notes.patch({ path: PATH, since: now.version, edits, by: AGENT })).ok)
})

test("a colleague copies a table and changes a row of the old one: nobody can tell which row was read", { tags: ["docmodel.patch"] }, async () => {
  const table = "| Name | State |\n| --- | --- |\n| Bo | open |\n| Eve | done |\n", { pages, notes, open: [pane], at, version } = await desk(1, `${table}\nThe end of it.\n`), later = `${table}\n${table.replace("| Bo | open |", "| Bo | shut |")}\nThe end of it.\n`
  pages.outside(PATH, later)
  const no = await notes.patch({ path: PATH, since: version, edits: [{ do: "remove", at: at("| Bo") }], by: AGENT })
  assert.ok(!no.ok && no.refused[0]!.why === "unsure")
  assert.equal(pane!.text, later)
})

test("a cell is another one once all of its words were written over, and stays itself while its neighbour changes", { tags: ["docmodel.patch"] }, async () => {
  const table = "| Name | State |\n| --- | --- |\n| Bo | open |\n", from = table.indexOf("open"), name = table.indexOf("Bo")
  for (const [change, holds] of [[{ from, to: from + 4, insert: "open" }, false], [{ from, to: from + 4, insert: "" }, false], [{ from: name, to: name + 2, insert: "Eve" }, true], [{ from, to: from, insert: "re" }, true]] as const) {
    const { notes, open: [pane], version } = await desk(1, table), { tree } = await reading(notes), at = placeOf(tree, FILE, spotOf([tree.roots[0]!.children.at(-1)!.children[1]!]))
    pane!.type(change)
    const { text } = pane!, done = await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at, find: "open", text: "shut" }], by: AGENT })
    assert.equal(done.ok, holds, JSON.stringify([change, done]))
    assert.equal(pane!.text, holds ? text.replace("open", "shut") : text)
  }
})

test("an ^id names the block that carries it: cut and put elsewhere it is found, copied it is found nowhere until one is left", { tags: ["docmodel.patch", "docmodel.places"] }, async () => {
  const { notes, open: [pane], at, version } = await desk(1, SHORT), edits = [words(at("Alice"), "due", "paid")], line = "Alice due today ^a\n\n"
  pane!.type({ from: 0, to: line.length, insert: "" })
  pane!.type({ from: pane!.text.length, to: pane!.text.length, insert: `\n${line.trimEnd()}\n` })
  assert.ok((await notes.patch({ path: PATH, since: version, edits, by: AGENT, dryRun: true })).ok)
  pane!.type({ from: 0, to: 0, insert: line })
  const twice = await notes.patch({ path: PATH, edits, by: AGENT })
  assert.ok(!twice.ok && twice.refused[0]!.why === "unsure" && twice.refused[0]!.candidates!.length === 2)
  pane!.type({ from: 0, to: line.length, insert: "" })
  assert.ok((await notes.patch({ path: PATH, edits, by: AGENT })).ok)
  assert.equal(pane!.text, "Bob waits ^b\n\nAlice paid today ^a\n")
})

test("a key belongs to one note and one request, and what is refused leaves the first receipt as it was", { tags: ["docmodel.patch"] }, async () => {
  for (const moment of ["never", "decided", "replaced"]) {
    const { pages, notes, at, version } = await desk(0, SHORT), edits = (text: string, start = "Alice") => [{ do: "insert", at: at(start), where: "after", text } as const], patch = { path: PATH, since: version, edits: edits("New order"), by: AGENT, key: "k" }
    pages.meanwhile = now => { if (now === moment) throw new Crash("quit") }
    const first = notes.patch(patch)
    if (moment === "never") assert.ok((await first).ok); else await assert.rejects(first, Crash)
    pages.meanwhile = () => {}
    pages.files.set("Other.md", SHORT)
    const receipt = pages.intents.get("k"), text = file(pages)
    for (const other of [{ ...patch, edits: edits("Other order") }, { ...patch, edits: edits("New order", "Bob") }, { ...patch, since: "another" as never }, { ...patch, path: "Other.md" }]) {
      const no = await notesOn(pages).patch(other)
      assert.ok(!no.ok && no.refused[0]!.why === "reused", moment + JSON.stringify(no))
    }
    assert.ok(pages.intents.get("k") === receipt && file(pages) === text && pages.files.get("Other.md") === SHORT)
  }
})

test("asked for at once under one key: the same work is done once, and other work is refused", { tags: ["docmodel.patch"] }, async () => {
  for (const panes of [0, 2]) {
    const { pages, notes, at, version } = await desk(panes, SHORT), patch = (text: string) => notes.patch({ path: PATH, since: version, edits: [{ do: "insert", at: at("Alice"), where: "after", text }], by: AGENT, key: "k" })
    const [first, same, other, last] = await Promise.all([patch("New order"), patch("New order"), patch("Other order"), patch("New order")])
    assert.ok(first!.ok && !first!.already && !other!.ok && other!.refused[0]!.why === "reused")
    for (const again of [same!, last!]) assert.ok(again.ok && again.already && again.saved && again.wrote === first!.version)
    assert.equal(file(pages), SHORT.replace("^a\n", "^a\n\nNew order\n"))
    assert.equal(pages.intents.get("k")!.state, "saved")
  }
})

test("saved is said only of what the file has: until then the same key has it saved, or can't tell", { tags: ["docmodel.patch"] }, async () => {
  for (const isBack of [true, false]) {
    const { pages, notes, open: [pane], at, version } = await desk(1, SHORT), patch = { path: PATH, since: version, edits: [words(at("Bob"), "waits", "goes")], by: AGENT, key: "k" }
    pages.meanwhile = moment => { if (moment === "decided") pages.files.set(PATH, SHORT.replace("Alice", "Ann")) }
    const done = await notes.patch(patch)
    assert.ok(done.ok && !done.saved && pane!.text.includes("goes") && !file(pages).includes("goes"))
    assert.equal(pages.intents.get("k")!.state, "pending")
    pages.meanwhile = () => {}
    if (isBack) pages.files.set(PATH, SHORT)
    const again = await notesOn(pages).patch(patch)
    if (isBack) {
      assert.ok(again.ok && again.already && again.saved && pages.intents.get("k")!.state === "saved")
      assert.equal(file(pages), SHORT.replace("waits", "goes"))
      continue
    }
    assert.ok(!again.ok && again.refused[0]!.why === "conflict" && again.version !== null)
    assert.equal(pages.intents.get("k")!.state, "pending")
    pages.close(pane!)
    assert.equal(file(pages), "Ann due today ^a\n\nBob goes ^b\n")
  }
})

test("a write that stood only in the open note is lost with the power: the same key says neither that it stands nor writes it again", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, at, version } = await desk(1, SHORT), patch = { path: PATH, since: version, edits: [words(at("Bob"), "waits", "goes")], by: AGENT, key: "k" }
  pages.meanwhile = moment => { if (moment === "decided") pages.files.set(PATH, SHORT.replace("Alice", "Ann")) }
  assert.ok((await notes.patch(patch)).ok)
  for (const text of [file(pages), SHORT]) {
    const after = new MemoryPages()
    after.files.set(PATH, text)
    after.intents.set("k", pages.intents.get("k")!)
    const again = await notesOn(after).patch(patch)
    assert.ok(!again.ok && again.refused[0]!.why === "conflict")
    assert.equal(file(after), text)
  }
})

test("the same place changed in the editor and on the disk: refused, and the disk keeps its words", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, open: [pane], at, version } = await desk(1, SHORT)
  pane!.type({ from: 6, to: 9, insert: "paid" })
  pages.files.set(PATH, SHORT.replace("due", "late"))
  const no = await notes.patch({ path: PATH, since: version, edits: [words(at("Bob"), "waits", "goes")], by: AGENT, key: "k" })
  assert.ok(!no.ok && no.refused[0]!.why === "busy")
  pages.close(pane!)
  assert.ok(file(pages).includes("late"))
})

for (const when of ["read", "decided"] as const) test(`the disk changes, ${when}, under a note that is open twice with unsaved words: everything stands`, { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, open: [first, second], at, version } = await desk(2, SHORT)
  second!.type({ from: 6, to: 9, insert: "paid" })
  pages.meanwhile = moment => { if (moment === when) pages.files.set(PATH, SHORT.replace("Bob waits", "Bob left")) }
  const done = await notes.patch({ path: PATH, since: version, edits: [words(at("Alice"), "Alice", "Ann")], by: AGENT, key: "k" })
  assert.ok(done.ok, JSON.stringify(done))
  pages.meanwhile = () => {}
  pages.close(second!)
  for (const text of [file(pages), first!.text]) assert.equal(text, "Ann paid today ^a\n\nBob left ^b\n")
})

test("a note that was deleted is not brought back", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, at, version } = await desk(0), waiting = notes.patch({ path: PATH, since: version, edits: [words(at("- [ ] call"), "[ ] call", "[x] call")], by: AGENT, key: "k" })
  pages.files.delete(PATH)
  const gone = await waiting
  assert.ok(!gone.ok && gone.refused[0]!.why === "no-note")
  assert.equal(pages.files.size, 0)
})

test("a renamed note keeps what was read of it", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, open, at, version } = await desk(0), later = "Archive/Delta 2026.md"
  pages.files.set(later, file(pages))
  pages.files.delete(PATH)
  notes.renamed("Delta.md", later)
  assert.ok(open.length === 0 && (await notes.patch({ path: later, since: version, edits: [words(at("- [ ] call"), "[ ] call", "[x] call")], by: AGENT, key: "k" })).ok)
  assert.equal(pages.files.get(later), TEXT.replace("[ ] call", "[x] call"))
})

test("a check writes nothing, and nothing after the module has ended", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, open: [pane], at, version } = await desk(1), edits = [words(at("- [ ] call"), "[ ] call", "[x] call")]
  const dry = await notes.patch({ path: PATH, since: version, edits, by: AGENT, key: "dry", dryRun: true })
  assert.ok(dry.ok && !dry.saved && dry.changes.length === 1 && dry.back.length === 1)
  const stop = new AbortController(), late = notesOn(pages, { stop }), { version: read } = await reading(late)
  stop.abort()
  const no = await late.patch({ path: PATH, since: read, edits, by: AGENT, key: "late" })
  assert.ok(!no.ok && no.refused[0]!.why === "stopped")
  assert.ok(pane!.text === TEXT && file(pages) === TEXT && pages.intents.size === 0)
})

test("mixed line ends and a byte order mark stay as they are around a change, with unsaved words in the editor", { tags: ["docmodel.patch"] }, async () => {
  const mixed = "\ufeffStart ^a\r\n\r\nUntouched e\u0301🙂\n\nFinish ^b\r\n", { pages, notes, open: [pane], at, version } = await desk(1, mixed)
  pane!.type({ from: 0, to: 0, insert: "New " })
  assert.ok((await notes.patch({ path: PATH, since: version, edits: [words(at("Finish"), "Finish", "End")], by: AGENT, key: "k" })).ok)
  assert.equal(file(pages), mixed.replace("Start", "New Start").replace("Finish", "End"))
})

test("a character is never cut in two, and one of several signs is changed as a whole", { tags: ["docmodel.patch"] }, async () => {
  for (const part of ["\ud83d", "🙂", "e\u0301", "👩🏽‍🔬", "🇬🇧"]) {
    const isWhole = part.isWellFormed(), raw = isWhole ? "\ufeffX🙂Ye\u0301 👩🏽‍🔬 🇬🇧 ^a\r\n" : "\ufeffX🙂Y ^a\r\n", { pages, notes, open, at, version } = await desk(2, raw)
    const done = await notes.patch({ path: PATH, since: version, edits: [words(at("X"), part, "OK")], by: AGENT, key: "k" })
    assert.equal(done.ok, isWhole)
    assert.equal(done.ok ? undefined : done.refused[0]!.why, isWhole ? undefined : "broken")
    const wanted = isWhole ? raw.replace(part, "OK") : raw
    assert.equal(file(pages), wanted)
    for (const pane of open) assert.equal(pane.text, new FileText(wanted).text)
    assert.equal(pages.intents.size, Number(isWhole))
  }
})

test("a change that came from the disk proves nothing, however alike the note looks: only an ^id that stands once is written, everything else is refused with what stands there now", { tags: ["docmodel.patch"] }, async () => {
  const text = "# Original\n\nshared a\n\n- Owner: Bo\n- Status: open\n\nshared b\n\n# End\n", withId = text.replace("Bo", "Bo ^o")
  for (const [was, later, holds] of [
    [text, text.replace("Original", "New topic").replace("End", "Different end"), false],
    [text, text.replace("End", "The very end"), false],
    [text, text.replace("- Owner: Bo\n", "").replace("# End\n", "# End\n\n- Owner: Bo\n"), false],
    [text, text.replace("Bo", "Bob"), false],
    [withId, withId.replace("Original", "New topic").replace("End", "Different end"), true],
    [withId, withId.replace("- Owner: Bo ^o\n", "").replace("# End\n", "# End\n\n- Owner: Bo ^o\n"), true],
    [withId, withId.replace("# End\n", "# End\n\n- Owner: Bo ^o\n"), false],
  ] as const) for (const isTyped of [false, true]) for (const isShort of [false, true]) {
    const { pages, notes, open: [pane], at, version } = await desk(1, was), { tree } = await reading(notes)
    const owner = isShort ? nameOf(tree, unitsOf(tree).all.find(({ block }) => tree.source(block).startsWith("- Owner"))!.block) : at("- Owner")
    if (isTyped) { typeAfter(pane!, "shared a", "!"); pages.save(PATH) }
    pages.outside(PATH, isTyped ? later.replace("shared a", "shared a!") : later)
    if (isTyped) typeAfter(pane!, "shared b", "!")
    const { text: stands } = pane!, done = await notes.patch({ path: PATH, since: version, edits: [words(owner, "Bo", "Eve")], by: AGENT, key: "k" })
    assert.equal(done.ok, holds, later)
    if (done.ok) { assert.equal(pane!.text, stands.replace("Bo", "Eve")); continue }
    assert.equal(pane!.text, stands)
    const { candidates } = done.refused[0]!, again = await notes.patch({ path: PATH, since: done.version!, edits: [words(candidates![0]!.at as never, "Bo", "Eve")], by: AGENT, key: "again" })
    assert.ok(again.ok, "the second try gets through")
  }
})

test("a dry run with a key tells what became of the write that had it, by the file on the disk, and touches nothing", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, open: [pane], at, version } = await desk(1, SHORT), patch = { path: PATH, since: version, edits: [words(at("Bob"), "waits", "goes")], by: AGENT, key: "k" }
  const ask = async (on = notes, more = {}) => {
    const before = [pages.intents.get("k"), file(pages), pane!.text, pane!.steps], now = await on.patch({ ...patch, dryRun: true, ...more })
    assert.deepEqual([pages.intents.get("k"), file(pages), pane!.text, pane!.steps], before, "nothing is touched")
    return now.ok ? { kept: now.kept, already: now.already, saved: now.saved } : now.refused[0]!.why
  }
  assert.deepEqual(await ask(), { kept: undefined, already: false, saved: false }, "not begun")
  pages.meanwhile = moment => { if (moment === "decided") pages.files.set(PATH, SHORT.replace("Alice", "Ann")) }
  const done = await notes.patch(patch)
  assert.ok(done.ok && !done.saved && done.kept === undefined)
  pages.meanwhile = () => {}
  pages.files.set(PATH, SHORT)
  for (const on of [notes, notesOn(pages)]) assert.deepEqual(await ask(on), { kept: "pending", already: true, saved: false }, "in the open note only")
  pane!.type({ from: 0, to: 0, insert: "x" })
  assert.deepEqual(await ask(), { kept: "pending", already: true, saved: false }, "typed on before it was saved")
  pane!.type({ from: 0, to: 1, insert: "" })
  pages.save(PATH)
  for (const on of [notes, notesOn(pages)]) assert.deepEqual(await ask(on), { kept: "pending", already: true, saved: true }, "saved with the note, which is still open")
  pane!.type({ from: 0, to: 0, insert: "Typed on. " })
  assert.deepEqual(await ask(), { kept: "pending", already: true, saved: true }, "the file has it, whatever is typed since")
  assert.equal(await ask(notes, { edits: [words(at("Bob"), "waits", "stays")] }), "reused")
  const again = await notes.patch(patch)
  assert.ok(again.ok && again.already && again.saved && again.back.length === 0)
  assert.deepEqual(await ask(), { kept: "saved", already: true, saved: true })
  pages.save(PATH)
  assert.equal(file(pages), "Typed on. " + SHORT.replace("waits", "goes"))
})

for (const isOpen of [true, false]) test(`a write that ended in the middle of ${isOpen ? "an open" : "a closed"} note: a dry run tells whether the file has it`, { tags: ["docmodel.patch"] }, async () => {
  for (const moment of ["decided", "replaced"]) {
    const { pages, notes, at, version } = await desk(0, SHORT), patch = { path: PATH, since: version, edits: [words(at("Bob"), "waits", "goes")], by: AGENT, key: "k" }
    pages.meanwhile = now => { if (now === moment) throw new Crash("quit") }
    await assert.rejects(notes.patch(patch), Crash)
    pages.meanwhile = () => {}
    const pane = isOpen ? pages.open(PATH) : null, has = moment === "replaced", receipt = pages.intents.get("k"), later = notesOn(pages)
    await reading(later)
    const now = await later.patch({ ...patch, edits: patch.edits, dryRun: true })
    if (has) assert.ok(now.ok && now.kept === "meant" && now.already && now.saved, JSON.stringify(now))
    else assert.ok(now.ok ? now.kept === "meant" && !now.already && !now.saved : now.refused[0]!.why === "unsure", JSON.stringify(now))
    pane?.type({ from: 0, to: 0, insert: "Typed on. " })
    if (!pane) pages.files.set(PATH, "Other.\n")
    const then = await later.patch({ ...patch, dryRun: true })
    if (has && pane) assert.ok(then.ok && then.already && then.saved)
    else if (!has && pane) assert.ok(!then.ok && then.refused[0]!.why === "conflict")
    else assert.ok(!then.ok && then.refused[0]!.why === "conflict")
    assert.equal(pages.intents.get("k"), receipt)
  }
})
