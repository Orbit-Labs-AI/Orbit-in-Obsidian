import assert from "node:assert/strict"
import test from "node:test"
import { isolateHistory } from "@codemirror/commands"
import { Transaction } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { Draft } from "../../../src/modules/docmodel/draft.ts"
import type { DraftRequest } from "../../../src/modules/docmodel/draft.ts"
import type { Refused } from "../../../src/modules/docmodel/types.ts"
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import type { Place } from "../../../src/shared/markdown/place.ts"
import { unitsOf } from "../../../src/shared/markdown/units.ts"
import { growingIn } from "../../../src/ui/note-layer/index.ts"
import { dice, FILE } from "../../shared/markdown/world.ts"
import { AGENT, Crash, MemoryPages, notesOn, PATH, reading } from "./pages.ts"
import type { TestPane } from "./pages.ts"

const runs = Number(process.env.WORLDS ?? 60), seed = Number(process.env.SEED ?? 1)
const TEXT = "# Delta\n\nThe first paragraph says why the coast retreats each year.\n\n@ao how much sediment is lost since the dam was built?\n\n- [ ] call Anna\n- [ ] ask for the figures of last winter\n\nThe last paragraph stands here.\n"
const ANSWER = "About a third is held back by the dam.\n\n- 1990: 120 million tonnes\n- 2020: 80 million tonnes"

async function desk(panes: number, text = TEXT) {
  const pages = new MemoryPages(), notes = notesOn(pages)
  pages.files.set(PATH, text)
  const open = () => { const pane = pages.open(PATH); notes.opened(pane); return pane }
  const all = Array.from({ length: panes }, open), { tree, version } = await reading(notes)
  const at = (start: string) => placeOf(tree, FILE, spotOf([unitsOf(tree).all.find(unit => tree.text.slice(unit.from, unit.to).startsWith(start))!.block]))
  const request = (start: string, key: string, more: Partial<DraftRequest> = {}): DraftRequest => ({ path: PATH, at: at(start), since: version, where: "after", by: AGENT, key, ...more })
  const draft = async (start: string, key: string, more: Partial<DraftRequest> = {}) => { const made = await notes.begin(request(start, key, more)); assert.ok(made instanceof Draft, JSON.stringify(made)); return made }
  return { pages, notes, open, panes: all, at, version, request, draft }
}
const typeAfter = (pane: TestPane, words: string, insert: string) => { const at = pane.text.indexOf(words) + words.length; pane.type({ from: at, to: at, insert }) }
const boxesIn = (pane: TestPane) => { const at: number[] = []; for (const set of pane.state.facet(EditorView.decorations)) if (typeof set !== "function") set.between(0, pane.text.length, from => { at.push(from) }); return at }
const refused = (answer: { readonly refused: readonly Refused[] } | object): Refused => { assert.ok("refused" in answer, JSON.stringify(answer)); return (answer.refused as Refused[])[0]! }
const written = (answer: object) => assert.ok(!("refused" in answer), JSON.stringify(answer))

test("a person types around and inside the block while the answer grows, and one step of undo takes the answer back", { tags: ["docmodel.drafts"] }, async () => {
  for (let run = 0; run < runs; run++) {
    const d = dice(seed * 7001 + run), { pages, notes, draft } = await desk(1 + d.below(2)), one = await draft("@ao", "one")
    let mine = TEXT
    const typed = Array.from({ length: 40 }, () => d.pick(["a", "b", "，", " c", "\n\nNew thought.", "."]))
    for (const token of ANSWER.match(/\s*\S+/g)!) {
      one.push(token)
      const pane = d.pick(pages.panes(PATH)), letter = typed.pop()!
      const words = d.pick(["retreats", "was built?", "winter", "stands here"]), inside = pane.text.indexOf(words) + words.length
      const at = letter.startsWith("\n") || d.chance(0.5) ? pane.text.indexOf("\n", inside) : inside
      assert.equal(pane.text, mine, "what is shown is no part of the note")
      pane.type({ from: at, to: at, insert: letter })
      mine = mine.slice(0, at) + letter + mine.slice(at)
      if (d.chance(0.2)) notes.rested(PATH)
      if (d.chance(0.1)) pages.save(PATH)
    }
    const pane = pages.panes(PATH)[0]!, before = pane.steps
    written(await one.finish())
    assert.equal(pane.steps, before + 1)
    const block = /@ao [^\n]*(?:\n[^\n]+)*/.exec(mine)![0], at = mine.indexOf(block) + block.length
    assert.equal(pane.text, mine.slice(0, at) + "\n\n" + ANSWER + mine.slice(at), "directly behind its block, whatever was written meanwhile")
    assert.equal(pages.files.get(PATH), pane.text)
    assert.ok(pages.panes(PATH).every(other => other.text === pane.text && growingIn(other).length === 0))
    pane.undo()
    assert.equal(pane.text, mine, "one step, and only the answer")
    assert.ok(pages.panes(PATH).every(other => other.text === mine))
  }
})

test("the cursor stays where the person writes, also at the end of the block that gets the answer", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], draft } = await desk(1), one = await draft("@ao", "one"), end = pane!.text.indexOf("was built?") + "was built?".length
  pane!.dispatch({ selection: { anchor: end } })
  one.push(ANSWER)
  written(await one.finish())
  assert.equal(pane!.state.selection.main.head, end)
  pane!.type({ from: end, to: end, insert: " Please hurry." })
  assert.ok(pane!.text.includes("was built? Please hurry.\n\nAbout a third"))
})

test("what is typed at once before and directly behind an answer are steps of undo of their own", { tags: ["docmodel.drafts", "docmodel.undo-own"] }, async () => {
  const { panes: [pane], draft } = await desk(1), one = await draft("@ao", "one")
  typeAfter(pane!, "was built?", " Now")
  one.push("A third.")
  written(await one.finish())
  const answered = pane!.text
  typeAfter(pane!, "A third.", " Or so")
  pane!.undo()
  assert.equal(pane!.text, answered)
  pane!.undo()
  assert.equal(pane!.text, TEXT.replace("was built?", "was built? Now"))
  pane!.undo()
  assert.equal(pane!.text, TEXT)
})

test("several answers at once: at one place in the order in which they began, one dropped, one in another block", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], draft } = await desk(1), all = [await draft("@ao", "a"), await draft("@ao", "b"), await draft("@ao", "c"), await draft("The first", "d", { where: "instead" })] as const
  all.forEach((one, i) => one.push("Answer " + "ABCD"[i] + "."))
  const shown = () => growingIn(pane!).map(({ key }) => key)
  assert.deepEqual(shown(), ["a", "b", "c", "d"])
  all[1].drop()
  assert.deepEqual(shown(), ["a", "c", "d"])
  for (const one of [all[3], all[2], all[0]]) written(await one.finish())
  assert.match(pane!.text, /^# Delta\n\nAnswer D\.\n\n@ao [^\n]*\n\nAnswer A\.\n\nAnswer C\.\n\n- \[ \] call/)
})

test("the box of an answer hangs at the beginning of a line, where typing beside it costs no line break", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], draft } = await desk(1)
  for (const [i, where] of (["after", "before", "end"] as const).entries()) await draft("@ao", String(i), { where })
  const check = () => { for (const at of boxesIn(pane!)) assert.equal(pane!.state.doc.lineAt(at).from, at) }
  check()
  typeAfter(pane!, "was built?", " Tell me.\nAnd why?")
  check()
  assert.equal(boxesIn(pane!).length, 3)
})

test("a rewrite is refused once somebody wrote in the block, and the answer stays to be seen", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], draft } = await desk(1), one = await draft("The first", "one", { where: "instead" })
  one.push("A better first paragraph.")
  typeAfter(pane!, "each year", ", they say")
  const { text } = pane!, no = refused(await one.finish())
  assert.equal(no.why, "changed")
  assert.equal(no.now!.text, "The first paragraph says why the coast retreats each year, they say.")
  assert.equal(pane!.text, text)
  assert.equal(one.state, "open")
  assert.equal(growingIn(pane!).length, 1)
})

test("a rewrite of a block that has changed since it was read doesn't even begin", { tags: ["docmodel.drafts"] }, async () => {
  const { pages, notes, panes: [pane], request } = await desk(1), asked = request("The first", "one", { where: "instead" })
  typeAfter(pane!, "each year", ", they say")
  const no = await notes.begin(asked)
  assert.ok(!(no instanceof Draft) && no.refused[0]!.why === "changed" && no.refused[0]!.now!.text.endsWith("they say."))
  assert.equal(growingIn(pages.panes(PATH)[0]!).length, 0)
})

for (const id of ["", " ^q1"]) test("a rewrite begun again after its block was changed in the closed note is refused, " + (id ? "also with an ^id" : "without an ^id") + ", and the change stands", { tags: ["docmodel.drafts"] }, async () => {
  const text = TEXT.replace("each year.", "each year." + id), later = text.replace("the coast retreats", "the EDITED coast retreats")
  for (const isRestarted of [false, true]) for (const isDropped of [true, false]) {
    const { pages, notes, panes: [pane], open, request, draft } = await desk(1, text), one = await draft("The first", "run:1", { where: "instead" })
    one.push("The saved answer.")
    if (isDropped) one.drop()
    pages.close(pane!)
    pages.outside(PATH, later)
    const service = isRestarted ? notesOn(pages) : notes, again = open(), begun = await service.begin(request("The first", "run:1", { where: "instead" }))
    assert.ok(!(begun instanceof Draft))
    if (!isDropped && !isRestarted) {
      assert.equal(begun.refused[0]!.why, "busy")
      assert.ok(["changed", "homeless"].includes(refused(await one.finish()).why))
    } else {
      assert.equal(begun.refused[0]!.why, id ? "changed" : "unsure")
      assert.match(begun.refused[0]!.now?.text ?? begun.refused[0]!.candidates![0]!.text, /EDITED coast/)
    }
    pages.close(again)
    assert.equal(pages.files.get(PATH), later)
  }
})

test("its paragraph deleted, an answer is homeless and enters nowhere; the undo of the deletion brings it home", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], notes, draft } = await desk(1), one = await draft("@ao", "one"), from = pane!.text.indexOf("@ao")
  one.push(ANSWER)
  pane!.type({ from, to: pane!.text.indexOf("- [ ] call"), insert: "" })
  notes.rested(PATH)
  assert.equal(one.state, "homeless")
  assert.ok(growingIn(pane!)[0]!.isLost)
  const { text } = pane!
  assert.equal(refused(await one.finish()).why, "homeless")
  assert.equal(pane!.text, text)
  pane!.undo()
  notes.rested(PATH)
  assert.equal(one.state, "open")
  assert.ok(!growingIn(pane!)[0]!.isLost)
  written(await one.finish())
  assert.equal(pane!.text, TEXT.replace("was built?\n", "was built?\n\n" + ANSWER + "\n"))
})

test("a colleague writes elsewhere in the open note while the answer grows: with an ^id all of it stands, without one the answer is refused and nothing is lost", { tags: ["docmodel.drafts"] }, async () => {
  for (const id of [" ^q1", ""]) {
    const text = TEXT.replace("was built?", "was built?" + id), { pages, panes: [pane], draft } = await desk(1, text), one = await draft("@ao", "one")
    one.push("A third.")
    typeAfter(pane!, "stands here", ", still")
    pages.save(PATH)
    pages.outside(PATH, pages.files.get(PATH)!.replace("# Delta", "# The delta"))
    const later = text.replace("# Delta", "# The delta").replace("stands here", "stands here, still"), done = await one.finish()
    if (id) written(done)
    else assert.ok(refused(done).why === "homeless" && refused(done).candidates![0]!.text.startsWith("@ao") && one.text === "A third." && growingIn(pane!)[0]!.isLost)
    assert.equal(pane!.text, id ? later.replace(id, id + "\n\nA third.") : later)
    assert.equal(pages.files.get(PATH), pane!.text)
  }
})

test("what is written where the lost paragraph stood, or where the answer is shown, is a new paragraph, whatever its words", { tags: ["docmodel.drafts"] }, async () => {
  const QUESTION = "@ao how much sediment is lost since the dam was built?\n\n", END = "The last paragraph stands here.\n"
  for (const isMoved of [false, true]) for (const how of ["input.type", "input.paste", "orbit.sync", "undo", "another undo", "the undo, after a colleague"]) {
    const { pages, notes, panes: [pane], draft } = await desk(1), one = await draft("@ao", "one", { where: "instead" }), from = TEXT.indexOf("@ao"), later = TEXT.replace(QUESTION, ""), at = isMoved ? later.indexOf(END) : from
    one.push(ANSWER)
    if (how === "another undo") {
      pane!.type({ from, to: from + QUESTION.length, insert: "" }, { userEvent: "delete.cut" })
      pane!.type({ from: at, to: at, insert: QUESTION }, { userEvent: "input.paste" })
      pane!.type({ from: at, to: at + QUESTION.length, insert: "" }, { userEvent: "delete.selection", annotations: isolateHistory.of("full") })
      notes.rested(PATH)
      pane!.undo()
    } else {
      pane!.type([{ from, to: from + QUESTION.length, insert: "" }], { userEvent: "delete.cut" })
      notes.rested(PATH)
      assert.equal(one.state, "homeless")
      if (how.startsWith("the undo")) { pages.save(PATH); pages.outside(PATH, later.replace("# Delta", "# The delta")); pane!.undo() }
      else pane!.type({ from: at, to: at, insert: QUESTION }, { userEvent: how })
    }
    notes.rested(PATH)
    const { text } = pane!
    assert.equal(text.split(QUESTION).length, 2)
    assert.equal(one.state, "homeless", how)
    assert.equal(refused(await one.finish()).why, "homeless")
    assert.ok(pane!.text === text && one.text === ANSWER)
  }
})

const NOTE = "Top\n\nNorth wind\n\nSouth\n"
for (const [what, body, holds, ...edits] of [
  ["other words in one paste", "North wind", false, [[0, 10, "West"]]],
  ["the same words in one paste", "North wind", false, [[0, 10, "North wind"]]],
  ["one letter typed over everything", "North wind", false, [[0, 10, "W"]]],
  ["every word at once, not the space between them", "North wind", false, [[0, 5, "West"], [6, 10, "sea"]]],
  ["everything behind the bullet", "- North wind", false, [[2, 12, "West"]]],
  ["everything behind the number and the box", "1. [ ] North wind", false, [[7, 17, "North wind"]]],
  ["everything behind the #", "## North wind", false, [[3, 13, "West"]]],
  ["everything between the stars", "**North wind**", false, [[2, 12, "West"]]],
  ["everything inside the fence", "~~~js\nNorth wind\n~~~", false, [[6, 16, "West"]]],
  ["a part first, then everything", "North wind", false, [[0, 5, "West"]], [[0, 9, "West wind"]]],
  ["one word of two", "North wind", true, [[0, 5, "West"]]],
  ["one word after the other", "North wind", true, [[0, 5, "West"]], [[5, 9, "sea"]]],
  ["the mark alone", "- North wind", true, [[0, 1, "*"]]],
  ["nothing: words are typed at both ends", "North wind", true, [[0, 0, "The "], [10, 10, " blows"]]],
] as const) test("what a person writes in place of a paragraph is a new one, and in place of a part of it is not: " + what, { tags: ["docmodel.drafts", "docmodel.patch"] }, async () => {
  for (const id of body.startsWith("~~~") ? [""] : ["", " ^n"]) for (const how of ["draft", "patch"]) for (const isRested of [true, false]) {
    const { notes, panes: [pane], at, version, draft } = await desk(1, NOTE.replace("North wind", body + id)), start = body.split("\n")[0]!, one = how === "draft" ? await draft(start, "one") : null
    one?.push("New.")
    for (const changes of edits) {
      pane!.type(changes.map(([from, to, insert]) => ({ from: 5 + from, to: 5 + to, insert })), { userEvent: "input.paste" })
      if (isRested) notes.rested(PATH)
    }
    const { text } = pane!, done = await (one ? one.finish() : notes.patch({ path: PATH, since: version, edits: [{ do: "insert", at: at(start), where: "after", text: "New." }], by: AGENT })), may = holds || id !== ""
    assert.equal(!("refused" in done), may, JSON.stringify([how, id, text, done]))
    assert.equal(pane!.text, may ? text.replace("\n\nSouth", "\n\nNew.\n\nSouth") : text)
  }
})

test("the undo of the edit that wrote over a paragraph brings its answer home, and any other edit that puts the words back does not", { tags: ["docmodel.drafts"] }, async () => {
  for (const isRested of [true, false]) for (const isUndone of [true, false]) {
    const { notes, panes: [pane], draft } = await desk(1, NOTE), one = await draft("North", "one", { where: "instead" })
    one.push("New.")
    pane!.type({ from: 5, to: 15, insert: "West" }, { userEvent: "input.paste" })
    assert.ok(growingIn(pane!)[0]!.isLost, "the box says so at once")
    if (isRested) { notes.rested(PATH); assert.equal(one.state, "homeless") }
    if (isUndone) pane!.undo(); else pane!.type({ from: 5, to: 9, insert: "North wind" }, { userEvent: "input.paste" })
    assert.equal(pane!.text, NOTE)
    const done = await one.finish()
    if (isUndone) written(done); else assert.equal(refused(done).why, "homeless")
    assert.equal(pane!.text, isUndone ? NOTE.replace("North wind", "New.") : NOTE)
  }
})

test("the undo of exactly the deletion brings an answer home, whatever was typed in the paragraph before, also again and in another editor", { tags: ["docmodel.drafts"] }, async () => {
  for (const isRested of [true, false]) {
    const { notes, panes: [first, second], draft } = await desk(2), one = await draft("@ao", "one"), rest = () => { if (isRested) notes.rested(PATH) }
    one.push(ANSWER)
    typeAfter(second!, "was built", " in 1970")
    rest()
    for (let again = 0; again < 2; again++) {
      const from = second!.text.indexOf("@ao")
      second!.type({ from, to: second!.text.indexOf("- [ ] call"), insert: "" }, { userEvent: "delete.cut", annotations: isolateHistory.of("full") })
      rest()
      if (isRested) assert.equal(one.state, "homeless")
      second!.undo()
      notes.rested(PATH)
      assert.equal(one.state, "open")
    }
    written(await one.finish())
    assert.equal(first!.text, TEXT.replace("was built?\n", "was built in 1970?\n\n" + ANSWER + "\n"))
  }
})

test("a colleague has put an equal paragraph in its place before the undo: the old text is back, and nobody can tell which of the two is meant", { tags: ["docmodel.drafts"] }, async () => {
  const text = "# T\n\nsame\n\nsame\n\nmid\n\nend\n", { notes, panes: [pane], version } = await desk(1, text), { tree } = await reading(notes)
  const one = await notes.begin({ path: PATH, at: placeOf(tree, FILE, spotOf([tree.roots[2]!])), since: version, where: "instead", by: AGENT, key: "one" })
  assert.ok(one instanceof Draft)
  one.push("New.")
  pane!.type({ from: 11, to: 17, insert: "" }, { userEvent: "delete.cut" })
  notes.rested(PATH)
  assert.equal(one.state, "homeless")
  for (const changes of [{ from: 16, to: 16, insert: "same\n\n" }, { from: 5, to: 16, insert: "" }, { from: 11, to: 11, insert: "mid\n\n" }]) pane!.dispatch({ changes, userEvent: "orbit.sync", annotations: Transaction.addToHistory.of(false) })
  pane!.undo()
  notes.rested(PATH)
  assert.equal(pane!.text, text)
  assert.equal(one.state, "homeless")
  assert.equal(refused(await one.finish()).why, "homeless")
  assert.equal(pane!.text, text)
})

test("the note is closed in the middle and changed elsewhere: by its ^id the answer finds home, without one it is refused with what may be meant", { tags: ["docmodel.drafts"] }, async () => {
  for (const id of [" ^q1", ""]) {
    const text = TEXT.replace("was built?", "was built?" + id), { pages, notes, open, panes: [pane], draft } = await desk(1, text), one = await draft("@ao", "one")
    one.push(ANSWER.slice(0, 20))
    pages.close(pane!)
    const later = text.replace("The first", "Bo writes above.\n\nThe first")
    pages.outside(PATH, later)
    one.push(ANSWER.slice(20))
    const again = open()
    assert.equal(growingIn(again)[0]!.isLost, id === "")
    assert.equal(one.text, ANSWER)
    pages.close(again)
    const done = await one.finish()
    if (id) { written(done); assert.equal(pages.files.get(PATH), later.replace(id + "\n", id + "\n\n" + ANSWER + "\n")); continue }
    const { why, candidates } = refused(done), { version } = done as { version: string }
    assert.equal(why, "homeless")
    assert.equal(candidates![0]!.text, "@ao how much sediment is lost since the dam was built?")
    assert.equal(pages.files.get(PATH), later)
    const placed = await notes.patch({ path: PATH, since: version as never, edits: [{ do: "insert", at: candidates![0]!.at as Place, where: "after", text: one.text }], by: AGENT })
    assert.ok(placed.ok, "and there it can be put at the next try")
    one.drop()
  }
})

test("an answer that ends inside a fence, a formula or a comment is refused as it is, and written once its writer has closed it", { tags: ["docmodel.drafts"] }, async () => {
  for (const [cut, mark] of [["Run this:\n\n~~~js\nconst a = 1", "~~~"], ["So:\n\n$$\na + b", "$$"], ["Hm.\n\n%%\nnot sure", "%%"]] as const) {
    const { panes: [pane], draft } = await desk(1), one = await draft("@ao", "one")
    one.push(cut)
    assert.equal(refused(await one.finish()).why, "broken")
    assert.deepEqual([one.text, pane!.text], [cut, TEXT])
    one.push("\n" + mark)
    written(await one.finish())
    assert.ok(pane!.text.includes(cut + "\n" + mark + "\n\n- [ ] call Anna"))
  }
})

test("an agent that is stopped leaves nothing behind, and neither does Orbit when it ends", { tags: ["docmodel.drafts"] }, async () => {
  const stop = new AbortController(), { pages, panes, draft } = await desk(2), one = await draft("@ao", "one", { from: { signal: stop.signal } as never })
  one.push("| a | b |\n| -")
  stop.abort()
  assert.equal(one.state, "dropped")
  assert.ok(panes.every(pane => pane.text === TEXT && growingIn(pane).length === 0 && pane.steps === 0))
  one.push(" late")
  assert.equal(refused(await one.finish()).why, "closed")
  assert.equal(pages.files.get(PATH), TEXT)
  const other = notesOn(pages), { version, tree } = await reading(other)
  const two = await other.begin({ path: PATH, at: placeOf(tree, FILE, spotOf([tree.roots[0]!])), since: version, where: "after", by: AGENT, key: "two" })
  assert.ok(two instanceof Draft && growingIn(panes[0]!).length === 1)
  other.end()
  assert.ok(two.state === "dropped" && growingIn(panes[0]!).length === 0)
})

test("nobody writes into a note in which somebody is composing", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], draft } = await desk(1), one = await draft("@ao", "one")
  one.push("Done.")
  pane!.composing = true
  let over = false
  const done = one.finish().then(result => { over = true; return result })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(!over && !pane!.text.includes("Done."))
  pane!.composing = false
  written(await done)
  assert.ok(pane!.text.includes("Done."))
})

test("an answer has one owner: until it is over its key is refused, also for the same request, and closing one editor takes it from no other", { tags: ["docmodel.drafts"] }, async () => {
  for (const ending of ["finish", "drop", "end of the caller"]) {
    const { pages, notes, panes: [first, second], request, open } = await desk(2), stop = new AbortController(), other = new AbortController()
    const [one, twin] = await Promise.all([stop, other].map(({ signal }) => notes.begin(request("@ao", "k", { from: { signal } as never }))))
    assert.ok(one instanceof Draft && !(twin instanceof Draft) && twin!.refused[0]!.why === "busy")
    pages.close(first!)
    assert.equal(growingIn(second!).length, 1)
    assert.equal(growingIn(open()).length, 1)
    pages.files.set("Other.md", "Another note.\n")
    const others = [request("@ao", "k"), request("The first", "k"), request("@ao", "k", { where: "instead" }), { ...request("@ao", "k"), path: "Other.md", at: "" as Place }]
    for (const again of others) { const no = await notes.begin(again); assert.ok(!(no instanceof Draft) && no.refused[0]!.why === "busy") }
    other.abort()
    one.push("Once.")
    if (ending === "finish") { const [a, b] = await Promise.all([one.finish(), one.finish()]); written(a); assert.equal(a, b) } else if (ending === "drop") one.drop(); else stop.abort()
    const { text } = second!
    assert.equal(text.split("Once.").length, ending === "finish" ? 2 : 1)
    for (const again of others.slice(0, 2)) {
      const late = await notes.begin(again)
      assert.ok(late instanceof Draft && late !== one && late.text === "")
      if (ending !== "finish") { late.drop(); continue }
      late.push("Once.")
      const done = await late.finish()
      if (again === others[0]) assert.ok("already" in done && done.already); else assert.equal(refused(done).why, "reused")
    }
    assert.equal(second!.text, text)
  }
})

test("a rewrite that was saved is known by its key after a restart, though its paragraph is gone: the same text is there already, another is refused", { tags: ["docmodel.drafts"] }, async () => {
  for (const isKnown of [true, false]) for (const words of ["A better one.", "Another one."]) {
    const { pages, draft, request } = await desk(0), one = await draft("The first", "k", { where: "instead" })
    one.push("A better one.")
    if (!isKnown) pages.meanwhile = moment => { if (moment === "replaced") throw new Crash() }
    if (isKnown) written(await one.finish()); else await assert.rejects(one.finish(), Crash)
    pages.meanwhile = () => {}
    const text = pages.files.get(PATH)!, two = await notesOn(pages).begin(request("The first", "k", { where: "instead" }))
    assert.ok(two instanceof Draft && text.includes("A better one."), JSON.stringify(two))
    two.push(words)
    const done = await two.finish()
    if (words === "A better one.") assert.ok("already" in done && done.already && done.saved); else assert.equal(refused(done).why, "reused")
    assert.equal(pages.files.get(PATH), text)
  }
})

test("a caller that has ended before its answer is shown leaves nothing behind, also when it waited for the note", { tags: ["docmodel.drafts"] }, async () => {
  for (const when of ["before", "while it waits"]) {
    const { pages, notes, panes, request } = await desk(2), stop = new AbortController()
    if (when === "before") stop.abort(); else pages.meanwhile = () => stop.abort()
    const no = await notes.begin(request("@ao", "k", { from: { signal: stop.signal } as never }))
    assert.ok(!(no instanceof Draft) && no.refused[0]!.why === "stopped")
    assert.ok(panes.every(pane => growingIn(pane).length === 0))
    pages.meanwhile = () => {}
    assert.ok(await notes.begin(request("The first", "k")) instanceof Draft, "and its key is free")
  }
})

test("a crash while the answer is written: the same answer under its key is written once, and another one is refused", { tags: ["docmodel.drafts"] }, async () => {
  for (const moment of ["decided", "replaced"] as const) for (const words of ["The first wording.", "Another wording."]) {
    const text = TEXT.replace("was built?", "was built? ^q1"), { pages, draft, request } = await desk(0, text), more = { since: undefined }, one = await draft("@ao", "k", more)
    one.push("The first wording.")
    pages.meanwhile = now => { if (now === moment) throw new Crash() }
    await assert.rejects(one.finish(), Crash)
    pages.meanwhile = () => {}
    const two = await notesOn(pages).begin(request("@ao", "k", more)), stood = pages.files.get(PATH)!
    assert.ok(two instanceof Draft)
    two.push(words)
    const done = await two.finish()
    if (words.startsWith("Another")) { assert.equal(refused(done).why, "reused"); assert.equal(pages.files.get(PATH), stood); continue }
    written(done)
    assert.equal("already" in done && done.already, moment === "replaced")
    assert.equal(pages.files.get(PATH), text.replace("^q1", "^q1\n\nThe first wording."))
  }
})

test("an answer to the note as a whole stands at its end, whatever is written there meanwhile", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], notes } = await desk(1), one = await notes.begin({ path: PATH, at: "" as Place, where: "end", by: AGENT, key: "end" })
  assert.ok(one instanceof Draft)
  one.push("Summary.")
  typeAfter(pane!, "stands here.", "\n\nAnd one more.")
  notes.rested(PATH)
  written(await one.finish())
  assert.ok(pane!.text.endsWith("And one more.\n\nSummary.\n"))
})

test("after its end a handle does nothing, also to a new answer under the same key", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], draft } = await desk(1), old = await draft("@ao", "x")
  old.push("OLD")
  old.drop()
  const fresh = await draft("@ao", "x")
  fresh.push("LIVE")
  old.push(" late")
  old.drop()
  assert.equal(growingIn(pane!).length, 1)
  assert.equal(refused(await old.finish()).why, "closed")
  assert.equal(fresh.text, "LIVE")
  const same = await draft("The last", "same", { where: "instead" })
  same.push("The last paragraph stands here.")
  written(await same.finish())
  assert.equal(growingIn(pane!).length, 1, "a rewrite that changes nothing is over too")
  assert.equal(same.state, "written")
})

test("a finished answer is refused after its caller has ended: it is taken out of the editors, and its words can still be read", { tags: ["docmodel.drafts"] }, async () => {
  const stop = new AbortController(), { panes, draft } = await desk(2), one = await draft("The first", "one", { where: "instead", from: { signal: stop.signal } as never })
  one.push("A better first paragraph.")
  typeAfter(panes[0]!, "each year", ", they say")
  const done = one.finish()
  stop.abort()
  assert.ok(!one.isOver)
  assert.equal(refused(await done).why, "changed")
  assert.ok(one.state === "dropped" && one.text === "A better first paragraph." && panes.every(pane => growingIn(pane).length === 0))
})

test("an answer that was dropped stays dropped, also once another one under its key is written", { tags: ["docmodel.drafts"] }, async () => {
  const { panes: [pane], draft } = await desk(1), old = await draft("@ao", "x"), fresh = (old.push("Same."), old.drop(), await draft("@ao", "x"))
  fresh.push("Same.")
  written(await fresh.finish())
  assert.equal(refused(await old.finish()).why, "closed")
  assert.equal(old.state, "dropped")
  assert.equal(pane!.text.split("Same.").length, 2)
})
