import assert from "node:assert/strict"
import test from "node:test"
import { Draft } from "../../../src/modules/docmodel/draft.ts"
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import type { MarkdownTree } from "../../../src/shared/markdown/tree.ts"
import { ownText, unitsOf } from "../../../src/shared/markdown/units.ts"
import { growingIn } from "../../../src/ui/note-layer/index.ts"
import { FILE } from "../../shared/markdown/world.ts"
import { AGENT, MemoryPages, notesOn, PATH, reading } from "./pages.ts"

const ANSWER = "About a third is held back by the dam."

async function desk(text: string) {
  const pages = new MemoryPages(), notes = notesOn(pages)
  pages.files.set(PATH, text)
  const pane = pages.open(PATH)
  notes.opened(pane)
  const { tree, version } = await reading(notes)
  const blockOf = (of: MarkdownTree, needle: string) => unitsOf(of).all.find(unit => ownText(of, unit.block).includes(needle))!.block
  const at = (needle: string) => placeOf(tree, FILE, spotOf([blockOf(tree, needle)]))
  const draft = async (needle: string, key: string) => {
    const made = await notes.begin({ path: PATH, at: at(needle), since: version, where: "after", by: AGENT, key })
    assert.ok(made instanceof Draft, JSON.stringify(made))
    made.push(ANSWER)
    return made
  }
  const replaced = async (text: string) => { pages.outside(PATH, text); return (await reading(notes)).tree }
  return { notes, pane, version, blockOf, at, draft, replaced }
}

test("a telling block that was moved and edited is still read by the place it had", { tags: ["docmodel.places"] }, async () => {
  const { notes, version, at, replaced } = await desk("# Notes\n\nThe queue must stay ordered per note so that two agents never write at once.\n\n## Later\n\nA short line.\n")
  const now = await replaced("# Notes\n\n## Later\n\nA short line, edited.\n\nThe queue must stay ordered for every note so that two agents never write at once.\n")
  const found = notes.where(PATH, at("queue must stay"), version)
  if (!("blocks" in found)) assert.fail(JSON.stringify(found))
  assert.equal(ownText(now, found.blocks[0]), "The queue must stay ordered for every note so that two agents never write at once.")
})

test("a short block that is gone is never read as an unrelated telling block", { tags: ["docmodel.places"] }, async () => {
  const landmark = "A complex system that works is invariably found to have evolved from a simple system that worked."
  const { notes, version, at, replaced } = await desk(`${landmark}\n\nFast, cheap, good: pick two.\n`)
  await replaced(`${landmark}\n\nThe purpose of abstraction is not to be vague, but to create a new semantic level in which one can be absolutely precise.\n`)
  const found = notes.where(PATH, at("Fast, cheap"), version)
  if (!("refused" in found)) assert.fail(`read as ${ownText((await reading(notes)).tree, found.blocks[0])}`)
})

test("an answer on a footnote stays behind it when the footnote is rewritten and moved", { tags: ["docmodel.drafts", "docmodel.places"] }, async () => {
  const { pane, draft, replaced, blockOf } = await desk("Broder's law says the network is the computer.[^1]\n\n[^1]: The network is the computer, so the computer is everywhere, and that changes what a note is.\n\nA closing paragraph that stays where it is.\n")
  await draft("The network is the computer, so", "one")
  const now = await replaced("Broder's law says the network is the computer.[^1]\n\nA new paragraph came in between the two blocks.\n\n[^2]: Another footnote with a different label and enough words to count as telling.\n\nThe closing paragraph stays where it was, with one more word.\n\n[^1]: A wholly different sentence now stands under the same label, and nothing else is like it.\n")
  const [box] = growingIn(pane)
  assert.equal(box!.isLost, true)
  assert.equal(box!.to, now.locate(blockOf(now, "wholly different")).to)
})

const BLOCK = "Every subsystem met its latency and correctness targets before merge after running two isolated instances."
const changed = (alike: string) => `# Review\n\nA new opening paragraph that was not there before, with several words of its own.\n\n${alike}\n\nAnother paragraph that will be replaced as well, with more words.\n\n${BLOCK}\n`
for (const [alike, stands] of [
  ["Most of the subsystem words are here: latency and correctness targets before merge, and nothing else is like it.", true],
  ["Every subsystem met its latency and correctness targets before merge, after running three isolated instances of it.", false],
] as const) test(`an answer on a block that moved ${stands ? "follows it" : "does not follow it"} past a look-alike that shares ${stands ? "half" : "most"} of its words`, { tags: ["docmodel.drafts", "docmodel.places"] }, async () => {
  const { pane, draft, replaced, blockOf } = await desk(`# Review\n\n${BLOCK}\n\nA closing paragraph that will be replaced.\n\nAnother paragraph that will be replaced as well.\n`)
  await draft("Every subsystem met", "one")
  const now = await replaced(changed(alike))
  const [box] = growingIn(pane)
  assert.equal(box!.isLost, true)
  assert.equal(box!.to === now.locate(blockOf(now, "two isolated instances")).to, stands)
})
