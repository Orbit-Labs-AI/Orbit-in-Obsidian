import assert from "node:assert/strict"
import test from "node:test"
import { intents, patchNote } from "../../../src/contracts/docmodel.ts"
import type { GrowingAnswer } from "../../../src/contracts/docmodel.ts"
import { growingIn } from "../../../src/ui/note-layer/index.ts"
import { DELTA, deskWithRuns, onEngine, TEXT } from "./desk.ts"
import type { Moment } from "./pages.ts"

const RIVER = "Projects/River.md", OTHER = "# River\n\nIt floods in spring.\n"
const count = (text: string, words: string) => text.split(words).length - 1
const insert = (file: string, text: string, key = "k") => ({ file, edits: [{ do: "insert" as const, text }], key })
type Desk = Awaited<ReturnType<typeof deskWithRuns>>
/** What the module has kept about its writes, by the module that owns it. */
const kept = ({ one }: Desk) => [...one.orbit.me.all(intents)].map(({ path, state }) => `${path} ${state}`).sort()

for (const places of ["two notes", "one note"]) test(`two runs write into ${places} at once: both are told the truth, and each key knows its own write`, { tags: ["docmodel.patch"] }, async () => {
  const desk = await deskWithRuns({ [DELTA]: TEXT, [RIVER]: OTHER }), { one, run } = desk, second = places === "one note" ? DELTA : RIVER
  const [ao, bo] = [run("ao"), run("bo")], calls = () => [ao.speaker.call(patchNote, insert(DELTA, "From Ao.")), bo.speaker.call(patchNote, insert(second, "From Bo."))]
  const done = await one.world.finish(Promise.all(calls()))
  assert.deepEqual(done.map(({ out }) => [out.saved, out.already]), [[true, false], [true, false]])
  const again = await one.world.finish(Promise.all(calls()))
  assert.deepEqual(again.map(({ out }) => [out.saved, out.already]), [[true, true], [true, true]])
  assert.deepEqual([count(one.pages.files.get(DELTA)!, "From Ao."), count(one.pages.files.get(second)!, "From Bo.")], [1, 1])
  assert.deepEqual(kept(desk), [`${DELTA} saved`, `${second} saved`])
  assert.deepEqual(one.pages.origins.map(origin => (origin.is === "orbit" ? origin.by.agent?.id : origin.is)).filter(id => id !== "ao" && id !== "bo"), [], "the words are written in the name of the run")
  await one.close()
})

for (const places of ["two notes", "one note"]) test(`two answers grow in ${places} while another run patches: all three stand there once`, { tags: ["docmodel.drafts"] }, async () => {
  const desk = await deskWithRuns({ [DELTA]: TEXT, [RIVER]: OTHER }), { one, run, answers } = desk, second = places === "one note" ? DELTA : RIVER
  const panes = new Map([[DELTA, one.pages.open(DELTA)], [RIVER, one.pages.open(RIVER)]]), [ao, bo, cy] = [run("ao"), run("bo"), run("cy")]
  const begin = async (file: string, who: typeof ao) => await one.world.finish(answers.begin({ file, at: "", where: "end", key: "k" }, who.speaker)) as GrowingAnswer
  const first = await begin(DELTA, ao), other = await begin(second, bo)
  let pushed = 0
  one.pages.meanwhile = moment => { if (moment === "read") { first.push(pushed ? "" : "From Ao."); other.push(pushed ? "" : "From Bo."); pushed++ } }
  const both = [cy.speaker.call(patchNote, insert(DELTA, "From Cy.")), run("di").speaker.call(patchNote, insert(RIVER, "From Di."))]
  await one.world.finish(Promise.all(both))
  assert.deepEqual([first.text, other.text], ["From Ao.", "From Bo."])
  const written = await one.world.finish(Promise.all([first.finish(), other.finish(), ao.speaker.call(patchNote, insert(RIVER, "By Ao.", "p")), bo.speaker.call(patchNote, insert(DELTA, "By Bo.", "p"))]))
  for (const answer of written) { const it = "out" in answer ? answer.out : answer; assert.ok("saved" in it && it.saved && !it.already, JSON.stringify(it)) }
  for (const [file, words] of [[DELTA, "From Ao."], [second, "From Bo."], [DELTA, "From Cy."], [RIVER, "From Di."], [RIVER, "By Ao."], [DELTA, "By Bo."]] as const) assert.deepEqual([count(one.pages.files.get(file)!, words), count(panes.get(file)!.text, words)], [1, 1], words)
  assert.equal(growingIn(panes.get(DELTA)!).length + growingIn(panes.get(RIVER)!).length, 0)
  assert.equal(kept(desk).filter(line => line.endsWith(" saved")).length, 6)
  await one.close()
})

for (const windows of [1, 2]) test(`the disk refuses a finished answer, ${windows === 1 ? "in one window" : "in two windows"}: it is shown again, the note and its undo know nothing of it, and the next finish writes it once`, { tags: ["docmodel.drafts"] }, async () => {
  const { one, run, answers } = await deskWithRuns({ [DELTA]: TEXT }), { host, open } = onEngine(one), panes = ["main", "second"].slice(0, windows).map(window => open(DELTA, window))
  const answer = await one.world.finish(answers.begin({ file: DELTA, at: "", where: "end", key: "k" }, run("ao").speaker)) as GrowingAnswer
  answer.push("From Ao.")
  host.fault = "write"
  await assert.rejects(one.world.finish(answer.finish()), /EBUSY/)
  assert.deepEqual([answer.state, answer.text], ["open", "From Ao."])
  assert.deepEqual(panes.map(pane => [pane.text, growingIn(pane).length, pane.undo()]), panes.map(() => [TEXT, 1, false]))
  const done = await one.world.finish(answer.finish())
  assert.ok("saved" in done && done.saved && !done.already)
  assert.deepEqual(panes.map(pane => [count(pane.text, "From Ao."), growingIn(pane).length]), panes.map(() => [1, 0]))
  await one.close()
})

for (const moment of ["read", "decided", "replaced"] as readonly Moment[]) for (const isOpen of [true, false]) test(`one of two runs is stopped, ${moment}, in ${isOpen ? "an open" : "a closed"} note: the other's write is whole, and the same call of the stopped one is told what became of it`, { tags: ["docmodel.patch"] }, async () => {
  const desk = await deskWithRuns({ [DELTA]: TEXT }), { one, run } = desk, [ao, bo] = [run("ao"), run("bo")]
  if (isOpen) one.pages.open(DELTA)
  one.pages.meanwhile = now => { if (now === moment) ao.stop.abort() }
  const [stopped, other] = await one.world.finish(Promise.allSettled([ao.speaker.call(patchNote, insert(DELTA, "From Ao.")), bo.speaker.call(patchNote, insert(DELTA, "From Bo."))]))
  await one.world.run()
  one.pages.meanwhile = () => {}
  assert.equal(stopped!.status, "rejected")
  assert.ok(other!.status === "fulfilled" && other!.value.out.saved && !other!.value.out.already, String(other!.status === "rejected" && other!.reason))
  const stands = count(one.pages.files.get(DELTA)!, "From Ao."), later = await one.world.finish(run("ao").speaker.call(patchNote, insert(DELTA, "From Ao.")))
  assert.equal(later.out.already, stands === 1)
  assert.deepEqual([count(one.pages.files.get(DELTA)!, "From Ao."), count(one.pages.files.get(DELTA)!, "From Bo.")], [1, 1])
  assert.deepEqual(kept(desk), [`${DELTA} saved`, `${DELTA} saved`])
  await one.close()
})

for (const isOpen of [true, false]) test(`a second run comes while the words of the first enter ${isOpen ? "an open" : "a closed"} note: the first is not told that nothing was written`, { tags: ["docmodel.patch"] }, async () => {
  const desk = await deskWithRuns({ [DELTA]: TEXT, [RIVER]: OTHER }), { one, run } = desk, ao = run("ao"), bo = run("bo")
  if (isOpen) one.pages.open(DELTA)
  let reads = 0, second: Promise<unknown> | undefined
  one.pages.meanwhile = (moment, path) => { if (path === DELTA && moment === "read" && ++reads === 2) second = Promise.allSettled([bo.speaker.call(patchNote, insert(RIVER, "From Bo."))]) }
  const [first] = await one.world.finish(Promise.allSettled([ao.speaker.call(patchNote, insert(DELTA, "From Ao."))]))
  await one.world.finish(second!)
  assert.equal(count(one.pages.files.get(DELTA)!, "From Ao."), 1)
  assert.ok(first!.status === "fulfilled" && first!.value.out.saved, String(first!.status === "rejected" && first!.reason))
  assert.deepEqual(kept(desk), [`${DELTA} saved`, `${RIVER} saved`])
  await one.close()
})

test("a person types and writes while two runs write: nothing of it is lost", { tags: ["docmodel.patch"] }, async () => {
  const desk = await deskWithRuns({ [DELTA]: TEXT }), { one, run } = desk, pane = one.pages.open(DELTA)
  let typed = 0
  one.pages.meanwhile = moment => { if (moment === "read" && typed < 3) pane.type({ from: 0, to: 0, insert: `Typed ${typed++}.\n\n` }) }
  const done = await one.world.finish(Promise.all([run("ao").speaker.call(patchNote, insert(DELTA, "From Ao.")), one.orbit.me.call(patchNote, insert(DELTA, "From Ada.")), run("bo").speaker.call(patchNote, insert(DELTA, "From Bo."))]))
  assert.ok(done.every(({ out }) => !out.already))
  one.pages.save(DELTA)
  for (const words of ["Typed 0.", "Typed 1.", "Typed 2.", "From Ao.", "From Ada.", "From Bo."]) assert.deepEqual([count(pane.text, words), count(one.pages.files.get(DELTA)!, words)], [1, 1], words)
  assert.equal(kept(desk).length, 3)
  await one.close()
})

test("what a run may not do is not written, however many others may", { tags: ["docmodel.patch"] }, async () => {
  const desk = await deskWithRuns({ [DELTA]: TEXT }), { one, run } = desk
  const [no, yes] = await one.world.finish(Promise.allSettled([run("ao", []).speaker.call(patchNote, insert(DELTA, "From Ao.")), run("bo").speaker.call(patchNote, insert(DELTA, "From Bo."))]))
  assert.deepEqual([no!.status === "rejected" && (no!.reason as { code: string }).code, yes!.status], ["not-allowed", "fulfilled"])
  assert.equal(count(one.pages.files.get(DELTA)!, "From Ao."), 0)
  await one.close()
})
