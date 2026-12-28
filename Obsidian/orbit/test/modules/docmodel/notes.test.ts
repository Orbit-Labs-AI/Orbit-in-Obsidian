import assert from "node:assert/strict"
import test from "node:test"
import type { Edit } from "../../../src/modules/docmodel/types.ts"
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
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

test("a write that was answered is known for good, also after others have changed the note", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, at, version } = await desk(0, SHORT), patch = { path: PATH, since: version, edits: [{ do: "insert", at: at("Alice"), where: "after", text: "New order" } as const], by: AGENT, key: "k" }
  const first = await notes.patch(patch)
  assert.ok(first.ok && !first.already)
  pages.outside(PATH, file(pages).replace("New order", "Approved order"))
  const again = await notesOn(pages).patch(patch)
  assert.ok(again.ok && again.already && again.saved)
  assert.deepEqual(again.back, first.back)
  assert.equal(file(pages).match(/order/g)!.length, 1)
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

test("a key belongs to one note and one request", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, at, version } = await desk(0, SHORT), edits = (text: string) => [{ do: "insert", at: at("Alice"), where: "after", text } as const], patch = { path: PATH, since: version, edits: edits("New order"), by: AGENT, key: "k" }
  assert.ok((await notes.patch(patch)).ok)
  pages.files.set("Other.md", SHORT)
  for (const other of [{ ...patch, edits: edits("Other order") }, { ...patch, path: "Other.md" }]) {
    const no = await notesOn(pages).patch(other)
    assert.ok(!no.ok && no.refused[0]!.why === "reused")
  }
  assert.equal(pages.files.get("Other.md"), SHORT)
})

test("saved is said only of what the file has", { tags: ["docmodel.patch"] }, async () => {
  const { pages, notes, open: [pane], at, version } = await desk(1, SHORT), patch = { path: PATH, since: version, edits: [words(at("Bob"), "waits", "goes")], by: AGENT, key: "k" }
  pages.meanwhile = moment => { if (moment === "decided") pages.files.set(PATH, SHORT.replace("Alice", "Ann")) }
  const done = await notes.patch(patch)
  assert.ok(done.ok && !done.saved && pane!.text.includes("goes") && !file(pages).includes("goes"))
  pages.meanwhile = () => {}
  const again = await notesOn(pages).patch(patch)
  assert.ok(again.ok && again.already && again.saved)
  assert.equal(file(pages), "Ann due today ^a\n\nBob goes ^b\n")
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

test("a change that came from the disk carries a block only between the same neighbours; every other write is refused with what stands there now", { tags: ["docmodel.patch"] }, async () => {
  const text = "- Owner: Bo\n- Status: open\n\nThe plan of the delta.\n\nThe end of it.\n"
  for (const [later, holds] of [
    [text.replace("The end", "The very end"), true],
    ["- Status: open\n\nThe plan of the delta.\n\nThe end of it.\n\n- Owner: Bo\n", false],
    [text.replace("- Status: open", "- Status: open\n- Owner: Bo"), false],
    [text.replace("- Owner: Bo", "- Owner: Bob"), false],
  ] as const) {
    const { pages, notes, open: [pane], at, version } = await desk(1, text)
    pages.outside(PATH, later)
    const done = await notes.patch({ path: PATH, since: version, edits: [words(at("- Owner"), "Bo", "Eve")], by: AGENT, key: "k" })
    assert.equal(done.ok, holds, later)
    if (done.ok) continue
    assert.equal(pane!.text, later)
    const { candidates } = done.refused[0]!, again = await notes.patch({ path: PATH, since: done.version!, edits: [words(candidates![0]!.at as never, "Bo", "Eve")], by: AGENT, key: "again" })
    assert.ok(again.ok, "the second try gets through")
  }
})
