import assert from "node:assert/strict"
import test from "node:test"
import { dropIntent, getBlocks, getExcerpt, getOutline, growingAnswers, intents, keepIntent, noteRegions, patchNote } from "../../../src/contracts/docmodel.ts"
import type { GrowingAnswer, GrowingAnswers, NoteRefusal } from "../../../src/contracts/docmodel.ts"
import { ensureFile } from "../../../src/contracts/document.ts"
import { contract, give, implement, Refusal } from "../../../src/kernel/index.ts"
import type { Module } from "../../../src/kernel/index.ts"
import { growingIn } from "../../../src/ui/note-layer/index.ts"
import type { Cut } from "../../kit/world/world.ts"
import { DELTA, Desk, desk, deskWithRuns, onEngine, TEXT } from "./desk.ts"
import { dice } from "../../shared/markdown/world.ts"
import { Crash } from "./pages.ts"
import type { Moment } from "./pages.ts"

/** A module that keeps a part of notes by itself, and is only loaded when somebody asks. */
const keeper = contract({ id: "keeper", name: { en: "Keeper", zh: "看护" }, what: { en: "Keeps a line.", zh: "看护一行。" }, gives: [give(noteRegions, { id: "keeper.line", feature: "keeper.line", data: { use: "keeper.update" } })] })
const keeperModule: Module = { of: keeper, load: async () => ({ default: implement(keeper, () => ({ gives: { "keeper.line": (text: string) => { const from = text.indexOf("KEPT"); return from < 0 ? [] : [{ from, to: from + 4 }] } } })) }) }
test("an agent reads the outline, then one section, and changes what it has read", { tags: ["docmodel.read-by-places", "docmodel.patch", "docmodel.insert"] }, async () => {
  const one = await desk(), outline = await one.finish(one.agent.call(getOutline, { file: DELTA }))
  assert.deepEqual(outline.headings.map(({ title, level, blocks }) => [title, level, blocks]), [["Delta", 1, 6], ["Sediment", 2, 2], ["Money", 2, 1]])
  const { blocks, version, next } = await one.read({ file: DELTA, at: outline.headings[1]!.at, since: outline.version })
  assert.deepEqual(blocks.map(({ kind, text }) => [kind, text]), [["heading", "## Sediment"], ["paragraph", "The dam holds back 120 million tonnes."], ["list", "- [ ] call Anna\n- [ ] ask for the figures"]])
  assert.equal(next, null)
  const done = await one.patch({ file: DELTA, since: version, edits: [
    { do: "words", at: blocks[1]!.at, find: "120", text: "118" },
    { do: "insert", at: blocks[1]!.at, text: "Checked against the survey of 2025." },
    { do: "insert", text: "Written by an agent." },
  ] })
  const wanted = TEXT.replace("120 million tonnes.", "118 million tonnes.\n\nChecked against the survey of 2025.") + "\nWritten by an agent.\n"
  assert.equal(one.pages.files.get(DELTA), wanted)
  assert.ok(done.saved && !done.already)
  await one.patch({ file: DELTA, since: done.version, edits: done.back })
  assert.equal(one.pages.files.get(DELTA), TEXT)
  const [origin] = one.pages.origins.slice(-1)
  assert.deepEqual(origin, { is: "orbit", by: { person: "ada", agent: { id: "alphaino" } }, module: "docmodel" })
  await one.close()
})

test("a cut place keeps the unseen end, also in a section, a row or the next page", { tags: ["docmodel.patch", "docmodel.read-by-places"] }, async () => {
  for (const form of ["block", "section", "row", "after"]) {
    const long = "start " + "河".repeat(290) + " hidden"
    const body = form === "row" ? "| A | B |\n| - | - |\n| " + long + " | C |" : long
    const text = (form === "section" ? "# Title\n\n" : form === "after" ? "Earlier\n\n" : "") + body + "\n"
    const one = await desk({ [DELTA]: text })
    const section = form === "section" ? (await one.finish(one.agent.call(getOutline, { file: DELTA }))).headings[0]!.at : undefined
    const first = await one.read({ file: DELTA, ...(section && { at: section }), budget: 200 })
    assert.equal(first.section, undefined)
    const { version: since, blocks } = first.next ? await one.read({ file: DELTA, budget: 200, after: first.next }) : first
    const { at, cut, text: shown } = blocks[0]!
    assert.ok(cut && shown.includes("start") && !shown.includes("hidden"), form)
    for (const edit of [{ do: "replace", at, text: "short" }, { do: "remove", at }, { do: "words", at, find: "hidden", text: "" }] as const) {
      const no = await one.refused({ file: DELTA, since, edits: [edit] })
      assert.match(no.says.en, /budget.*words/)
      assert.match(no.says.zh, /budget.*words/)
    }
    if (section) {
      await one.refused({ file: DELTA, since, edits: [{ do: "remove", at: section }] })
      const full = await one.read({ file: DELTA, since, at: section })
      assert.ok(full.section)
      await one.patch({ file: DELTA, since, dryRun: true, edits: [{ do: "replace", at: full.section, text: "# Short" }] })
    }
    assert.equal(one.pages.files.get(DELTA), text)
    const again = await one.read({ file: DELTA, at, since, budget: 1000 })
    assert.equal(again.blocks[0]!.cut, undefined)
    assert.ok(again.blocks[0]!.text.includes("hidden"))
    assert.notEqual(at, again.blocks[0]!.at)
    await one.patch({ file: DELTA, since, edits: [{ do: "words", at, find: "start", text: "begin" }] })
    assert.equal(one.pages.files.get(DELTA), text.replace("start", "begin"))
    await one.close()
  }
})

test("one edit at a random budget never takes unseen characters", { tags: ["docmodel.patch", "docmodel.read-by-places"] }, async () => {
  const d = dice(9030)
  for (let i = 0; i < 40; i++) {
    const budget = 200 + d.below(300)
    const text = "River " + "河🌊".repeat(10 + d.below(210)) + " end\n"
    const one = await desk({ [DELTA]: text })
    const { blocks, version: since } = await one.read({ file: DELTA, budget })
    const { at, text: seen } = blocks[0]!
    const input = { file: DELTA, since, edits: [{ do: "replace", at, text: "Short" } as const] }
    if (seen === text.trimEnd()) {
      await one.patch(input)
      assert.equal(one.pages.files.get(DELTA), "Short\n")
    } else {
      await one.refused(input)
      assert.equal(one.pages.files.get(DELTA), text)
      await one.patch({ file: DELTA, since, edits: [{ do: "insert", at, text: "After" }] })
      assert.equal(one.pages.files.get(DELTA), text + "\nAfter\n")
    }
    await one.close()
  }
})

test("a refusal says in words what stands there now, and with what it says the second try gets through", { tags: ["docmodel.patch"] }, async () => {
  for (const [later, why] of [
    [TEXT.replace("The coast", "By the way.\n\nThe coast"), "unsure"],
    [TEXT.replace("120 million", "121 million"), "unsure"],
  ] as const) {
    const one = await desk(), { version, blocks } = await one.read({ file: DELTA, words: "tonnes" })
    one.pages.outside(DELTA, later)
    const no = await one.refused({ file: DELTA, since: version, edits: [{ do: "replace", at: blocks[0]!.at, text: "The dam holds back a third." }] })
    assert.equal(no.code, why)
    assert.equal(one.pages.files.get(DELTA), later)
    for (const words of [no.says.en, no.says.zh]) {
      const since = /since "([^"]+)"/.exec(words)![1]!, at = /^\/\S+(?=\nThe dam holds back)/m.exec(words)![0]
      const again = one.pages.files.get(DELTA) === later ? await one.patch({ file: DELTA, since, edits: [{ do: "replace", at, text: "The dam holds back a third." }] }) : null
      assert.ok(again === null || again.saved)
    }
    assert.equal(one.pages.files.get(DELTA), later.replace(/The dam holds back 12\d million tonnes\./, "The dam holds back a third."))
    await one.close()
  }
})

test("the block that changed under open eyes is shown as it is now", { tags: ["docmodel.patch"] }, async () => {
  const one = await desk(), pane = one.pages.open(DELTA), { version, blocks } = await one.read({ file: DELTA, words: "tonnes" }), at = pane.text.indexOf("120")
  pane.type({ from: at, to: at + 3, insert: "119" })
  const no = await one.refused({ file: DELTA, since: version, edits: [{ do: "replace", at: blocks[0]!.at, text: "Less." }] }), { refused, version: now } = no.detail as unknown as { refused: NoteRefusal[]; version: string }
  assert.equal(no.code, "changed")
  assert.equal(refused[0]!.now!.text, "The dam holds back 119 million tonnes.")
  assert.ok(no.says.en.includes(refused[0]!.now!.at) && no.says.en.includes(now))
  await one.patch({ file: DELTA, since: now, edits: [{ do: "replace", at: refused[0]!.now!.at, text: "Less." }] })
  assert.ok(pane.text.includes("\n\nLess.\n\n"))
  await one.close()
})

test("an edit that says too little or too much is not guessed at", { tags: ["docmodel.patch"] }, async () => {
  const one = await desk(), { version, blocks } = await one.read({ file: DELTA, words: "tonnes" }), { at } = blocks[0]!
  for (const [edit, en] of [
    [{ do: "replace", at, find: "120", text: "118" }, /edit 1 \(replace\) takes no find\. To change .* use "words"/],
    [{ do: "remove", at, find: "120" }, /takes no find.*use "words"/],
    [{ do: "words", at, text: "118" }, /edit 1 \(words\) lacks find/],
    [{ do: "replace", text: "Gone." }, /edit 1 \(replace\) lacks at/],
    [{ do: "move", at }, /edit 1 \(move\) lacks to/],
  ] as const) {
    const no = await one.refused({ file: DELTA, since: version, edits: [edit] })
    assert.equal(no.code, "invalid")
    assert.match(no.says.en, en)
    assert.match(no.says.zh, /没有写入任何内容：第 1 处/)
  }
  const two = await one.refused({ file: DELTA, since: version, edits: [{ do: "words", at, find: "nowhere", text: "x" }, { do: "words", at: "/00000000", find: "a", text: "b" }] })
  assert.match(two.says.en, /Edit 1: "find" has to stand exactly once[\s\S]*Edit 2: there is no such block/)
  assert.equal(one.pages.files.get(DELTA), TEXT)
  await one.close()
})

test("a note is found by its path, its name or its lasting key, and a place never leads into another note", { tags: ["docmodel.places"] }, async () => {
  const one = await desk({ [DELTA]: "Named here. ^a\n", "Archive/Delta.md": "Another one. ^a\n" })
  assert.equal((await one.read({ file: "Projects/Delta" })).path, DELTA)
  const { out: { file } } = await one.world.finish(one.agent.call(ensureFile, { path: DELTA })), { version, blocks } = await one.read({ file })
  assert.equal((await one.read({ file: "[[Projects/Delta]]" })).version, version)
  const no = await one.refused({ file: "Delta.md", edits: [{ do: "insert", text: "x" }] })
  assert.equal(no.code, "no-note")
  assert.match(no.says.en, /Did you mean "Projects\/Delta\.md" or "Archive\/Delta\.md"\?/)
  const wrong = await one.refused({ file: "Archive/Delta.md", edits: [{ do: "words", at: file + blocks[0]!.at, find: "one", text: "two" }] })
  assert.equal(wrong.code, "invalid")
  assert.equal(one.pages.files.get("Archive/Delta.md"), "Another one. ^a\n")
  assert.ok((await one.patch({ file: DELTA, edits: [{ do: "words", at: file + "/^a", find: "here", text: "there" }] })).saved)
  await one.close()
})

test("the very first question after Orbit has started knows a note by its lasting key, and the regions of other modules", { tags: ["docmodel.places", "docmodel.managed-regions"] }, async () => {
  const first = await desk({ [DELTA]: TEXT + "\nKEPT\n" }), { out: { file } } = await first.world.finish(first.agent.call(ensureFile, { path: DELTA }))
  await first.close()
  const start = async () => { const one = new Desk(first.world, first.pages, true, [keeperModule]); one.disk = first.disk; one.local = first.local; await one.open(); return one }
  const reader = await start()
  assert.equal((await reader.read({ file, words: "tonnes" })).path, DELTA)
  await reader.close()
  const writer = await start(), no = await writer.refused({ file, edits: [{ do: "insert", text: "x" }, { do: "words", at: "/^none", find: "KEPT", text: "GONE" }] })
  assert.equal(no.code, "gone")
  await writer.close()
  const other = await start(), { version, blocks } = await other.read({ file: DELTA, words: "KEPT" })
  await other.close()
  const patcher = await start(), kept = await patcher.refused({ file, since: version, edits: [{ do: "remove", at: blocks[0]!.at }] })
  assert.equal(kept.code, "managed")
  assert.match(kept.says.en, /keeper\.update/)
  await patcher.close()
})

test("a long section is read page by page from one version, also when the note changes in between", { tags: ["docmodel.read-by-places"] }, async () => {
  const lines = Array.from({ length: 40 }, (_, i) => "Paragraph " + i + " about the river and its delta."), one = await desk({ [DELTA]: "# One\n\n" + lines.join("\n\n") + "\n\n# Two\n\nNot this.\n" }), pane = one.pages.open(DELTA)
  const { headings, version } = await one.finish(one.agent.call(getOutline, { file: DELTA })), read: string[] = []
  let after: string | undefined, at: string | undefined = headings[0]!.at
  for (let page = 0; ; page++) {
    const { blocks, next, left, version: from } = await one.read({ file: DELTA, budget: 400, ...(at && { at, since: version }), ...(after && { after }) })
    assert.equal(from, version)
    read.push(...blocks.map(({ text }) => text))
    if (next === null) { assert.equal(left.blocks, 0); break }
    after = next
    at = undefined
    if (page < 3) pane.type({ from: 0, to: 0, insert: "New " + page + ".\n\n" })
  }
  assert.deepEqual(read, ["# One", ...lines])
  await assert.rejects(one.read({ file: DELTA, after: "0000000000.5." }), (why: Refusal) => why.code === "stale")
  await one.close()
})

for (const how of ["killed", "power"] as readonly Cut[]) for (const moment of ["decided", "replaced"] as readonly Moment[]) test("the device is " + (how === "power" ? "without power" : how) + ", " + moment + ": the same key writes once after the restart", { tags: ["docmodel.patch"] }, async () => {
  const one = await desk(), { version, blocks } = await one.read({ file: DELTA, words: "tonnes" })
  const input = { file: DELTA, since: version, edits: [{ do: "insert" as const, at: blocks[0]!.at, text: "The answer." }], key: "answer-1" }
  one.pages.meanwhile = now => { if (now === moment) { one.cut(how); throw new Crash() } }
  await assert.rejects(one.patch(input))
  one.pages.meanwhile = () => {}
  const again = new Desk(one.world, one.pages)
  again.disk = one.disk
  again.local = one.local
  await again.open()
  const done = await again.patch(input)
  assert.equal(done.already, moment === "replaced")
  assert.equal(one.pages.files.get(DELTA)!.split("The answer.").length, 2)
  assert.equal((await again.patch(input)).already, true)
  await again.close()
})

test("what became of a write is told while another one is at work", { tags: ["docmodel.patch"] }, async () => {
  const { one, run } = await deskWithRuns(), ao = run("ao"), input = { file: DELTA, edits: [{ do: "insert" as const, text: "The answer." }], key: "k" }
  one.pages.meanwhile = moment => { if (moment === "replaced") throw new Crash() }
  await assert.rejects(one.world.finish(ao.speaker.call(patchNote, input)))
  one.pages.meanwhile = () => {}
  const [other, told] = await one.world.finish(Promise.all([run("bo").speaker.call(patchNote, { file: DELTA, edits: [{ do: "insert", text: "Another one." }] }), ao.speaker.call(patchNote, { ...input, dryRun: true })]))
  assert.ok(other.out.saved)
  assert.deepEqual([told.out.kept, told.out.already, told.out.saved], ["meant", true, true])
  await one.close()
})

test("the same key of a person and of his agent are two pieces of work", { tags: ["docmodel.patch"] }, async () => {
  const one = await desk(), input = (text: string) => ({ file: DELTA, edits: [{ do: "insert" as const, text }], key: "k" })
  await one.patch(input("From the agent."))
  await one.finish(one.orbit.me.call(patchNote, input("From Ada.")))
  assert.ok(one.pages.files.get(DELTA)!.endsWith("From the agent.\n\nFrom Ada.\n"))
  assert.equal((await one.refused(input("Something else."))).code, "reused")
  await one.close()
})

test("another module lets an answer grow in a note, and a caller that ends takes an unfinished one with it", { tags: ["docmodel.drafts"] }, async () => {
  const one = await desk(), pane = one.pages.open(DELTA), { version, blocks } = await one.read({ file: DELTA, words: "tonnes" })
  let answers: GrowingAnswers | undefined
  one.orbit.me.items(growingAnswers, items => { answers = items[0]?.code })
  await one.world.finish(one.orbit.part("docmodel").start())
  await one.world.run()
  const begin = async (key: string, signal?: AbortSignal) => {
    const answer = await one.world.finish(answers!.begin({ file: DELTA, at: blocks[0]!.at, since: version, where: "after", key }, one.orbit.as({ person: "ada", agent: { id: "alphaino" } } as never, "tool", signal)))
    assert.ok("push" in answer, JSON.stringify(answer))
    return answer as GrowingAnswer
  }
  const answer = await begin("a")
  answer.push("A third of it.")
  assert.equal(pane.text, TEXT)
  assert.equal(growingIn(pane).length, 1)
  const done = await one.world.finish(answer.finish())
  assert.ok("saved" in done && done.saved)
  assert.equal(pane.text, TEXT.replace("tonnes.", "tonnes.\n\nA third of it."))
  const stop = new AbortController(), other = await begin("b", stop.signal)
  other.push("Half a sen")
  stop.abort()
  assert.equal(other.state, "dropped")
  await begin("c")
  await one.close()
  assert.equal(growingIn(pane).length, 0, "the module has ended")
  assert.equal(one.pages.files.get(DELTA)!.includes("Half"), false)
})

for (const isOpen of [true, false]) for (const moment of ["at once", "read", "kept", "decided", "replaced"]) test("its caller ends, " + moment + ", after the answer is finished, in " + (isOpen ? "an open" : "a closed") + " note: it stands there once, is reported as written, and its key knows it", { tags: ["docmodel.drafts"] }, async () => {
  const one = await desk(), pane = isOpen ? one.pages.open(DELTA) : null, { version, blocks } = await one.read({ file: DELTA, words: "tonnes" }), stop = new AbortController()
  let answers: GrowingAnswers | undefined
  one.orbit.me.items(growingAnswers, items => { answers = items[0]?.code })
  await one.world.finish(one.orbit.part("docmodel").start())
  await one.world.run()
  const begin = (signal?: AbortSignal) => one.world.finish(answers!.begin({ file: DELTA, at: blocks[0]!.at, since: version, where: "after", key: "k" }, one.orbit.as({ person: "ada", agent: { id: "alphaino" } } as never, "tool", signal))) as Promise<GrowingAnswer>
  const answer = await begin(stop.signal)
  answer.push("The whole answer.")
  let reads = 0
  one.pages.meanwhile = now => { if (now === moment || (moment === "kept" && now === "read" && ++reads === 2)) stop.abort() }
  const running = answer.finish()
  if (moment === "at once") stop.abort()
  const done = await one.world.finish(running)
  assert.ok(stop.signal.aborted && "saved" in done && done.saved && !done.already, JSON.stringify(done))
  assert.equal(answer.state, "written")
  one.pages.meanwhile = () => {}
  const again = await begin()
  again.push("The whole answer.")
  const known = await one.world.finish(again.finish())
  assert.ok("already" in known && known.already && known.saved)
  assert.equal(one.pages.files.get(DELTA), TEXT.replace("tonnes.", "tonnes.\n\nThe whole answer."))
  assert.ok(!pane || (pane.text === one.pages.files.get(DELTA) && growingIn(pane).length === 0))
  await one.close()
})

for (const moment of ["read", "decided", "replaced"]) test("a call with a key is stopped, " + moment + ": " + (moment === "replaced" ? "what it wrote stands once, its receipt is finished, and the same call is told so" : "it writes nothing and leaves no receipt, and the same call writes once"), { tags: ["docmodel.patch"] }, async () => {
  const one = await desk(), { version, blocks } = await one.read({ file: DELTA, words: "tonnes" }), stop = new AbortController()
  const input = { file: DELTA, since: version, edits: [{ do: "insert" as const, at: blocks[0]!.at, text: "The answer." }], key: "k" }
  one.pages.meanwhile = now => { if (now === moment) stop.abort() }
  await assert.rejects(one.finish(one.agent.call(patchNote, input, { signal: stop.signal })))
  await one.world.run()
  one.pages.meanwhile = () => {}
  const isWritten = one.pages.files.get(DELTA) !== TEXT
  assert.equal(isWritten, moment === "replaced")
  assert.deepEqual([...one.orbit.me.all(intents)].map(({ state }) => state), isWritten ? ["saved"] : [])
  const done = await one.patch(input)
  assert.ok(done.already === isWritten && done.saved && (done.wrote ?? done.version) === done.version && done.back.length === 1, JSON.stringify(done))
  assert.equal(one.pages.files.get(DELTA), TEXT.replace("tonnes.", "tonnes.\n\nThe answer."))
  await one.close()
})

test("without a way into notes the operations say so", { tags: ["docmodel.patch"] }, async () => {
  const one = await desk({ [DELTA]: TEXT }, false)
  for (const call of [() => one.read({ file: DELTA }), () => one.patch({ file: DELTA, edits: [{ do: "insert", text: "x" }] })])
    await assert.rejects(call, (why: Refusal) => why instanceof Refusal && /cannot be read or written here/.test(why.says.en))
  await one.close()
})

const PUT = { file: DELTA, key: "put", edits: [{ do: "insert" as const, text: "The answer.\n\nIt has two parts." }] }
/** What docmodel says about a call that was made before, to whoever makes it again as a dry run. */
async function told(one: Desk, input: Parameters<Desk["patch"]>[0]) {
  return one.patch({ ...input, dryRun: true }).then(({ kept, already, saved }) => ({ kept, already, saved }), (error: unknown) => (error as Refusal).code)
}

test("an answer goes into an open note while another device changes it: on the page engine too, docmodel learns from the save that the file has it, and still knows after a restart", { tags: ["docmodel.patch"] }, async () => {
  for (const kind of ["answer", "undo"]) {
    const { one } = await deskWithRuns(), { host, open, beforeFile } = onEngine(one), pane = open(DELTA, "main"), far = (text: string) => text.replace("Nobody has paid yet.", "Somebody has paid.")
    let input: Parameters<Desk["patch"]>[0] = PUT
    if (kind === "undo") { const { version, back } = await one.patch(PUT); input = { file: DELTA, since: version, edits: back, key: "undo" } }
    beforeFile(() => host.files.set(DELTA, far(host.readRaw(DELTA)!)))
    const done = await one.patch(input)
    assert.deepEqual([done.saved, pane.text.includes("The answer.")], [false, kind === "answer"])
    assert.deepEqual(await told(one, input), { kept: "pending", already: true, saved: false })
    await one.world.finish(host.externalWrite(DELTA, host.readRaw(DELTA)!))
    pane.type(" indeed", pane.text.indexOf("retreats") + 8)
    await one.fileChanged(DELTA)
    assert.deepEqual(await told(one, input), { kept: "pending", already: true, saved: false }, "that was the save of the other device")
    await one.world.finish(host.save(DELTA))
    const file = host.readRaw(DELTA)!
    assert.ok(file.includes("retreats indeed") && file.includes("Somebody has paid.") && file.includes("The answer.") === (kind === "answer"))
    await one.fileChanged(DELTA)
    assert.deepEqual([...one.orbit.me.all(intents)].map(({ state }) => state), kind === "undo" ? ["saved", "saved"] : ["saved"])
    await one.close()
    host.dispose()
    const again = new Desk(one.world)
    again.pages.files.set(DELTA, file)
    again.disk = one.disk
    again.local = one.local
    await again.open()
    assert.deepEqual(await told(again, input), { kept: "saved", already: true, saved: true }, kind)
    await again.close()
  }
})

test("a dry run with the key says saved: the words have stood whole in the file, for a write and for its undo", { tags: ["docmodel.patch"] }, async () => {
  for (const isOpen of [true, false]) {
    const one = await desk()
    if (isOpen) one.pages.open(DELTA)
    const { version, back } = await one.patch(PUT), undo = { file: DELTA, since: version, edits: back, key: "undo" }
    assert.ok(one.pages.files.get(DELTA)!.includes(PUT.edits[0]!.text))
    assert.deepEqual(await told(one, PUT), { kept: "saved", already: true, saved: true })
    assert.deepEqual(await told(one, undo), { kept: undefined, already: false, saved: false })
    await one.patch(undo)
    assert.equal(one.pages.files.get(DELTA), TEXT)
    assert.deepEqual(await told(one, undo), { kept: "saved", already: true, saved: true })
    assert.deepEqual(await told(one, PUT), { kept: "saved", already: true, saved: true }, "it says that the file has had them, not that they stand there still")
    await one.close()
  }
})

test("a dry run with the key says not already: nothing of it has been written, whether it was never begun, refused, stopped or cut off before the file", { tags: ["docmodel.patch"] }, async () => {
  for (const isOpen of [true, false]) for (const how of ["never begun", "refused", "stopped at the note", "stopped at the file", "cut off"]) {
    const one = await desk(), stop = new AbortController(), fails = how === "refused" ? { ...PUT, edits: [{ do: "insert" as const, text: "~~~\nopen" }] } : PUT
    if (isOpen) one.pages.open(DELTA)
    one.pages.meanwhile = moment => {
      if (how === "stopped at the note" && moment === "read" || how === "stopped at the file" && moment === "decided") stop.abort()
      if (how === "cut off" && moment === "decided") { one.cut("killed"); throw new Crash() }
    }
    if (how !== "never begun") await assert.rejects(one.finish(one.agent.call(patchNote, fails, { signal: stop.signal })))
    await one.world.run()
    one.pages.meanwhile = () => {}
    let now = one
    if (how === "cut off") { now = new Desk(one.world); now.pages.files.set(DELTA, one.pages.files.get(DELTA)!); now.disk = one.disk; now.local = one.local; await now.open() }
    assert.equal(now.pages.files.get(DELTA), TEXT, how)
    assert.deepEqual(await told(now, PUT), { kept: how === "cut off" ? "meant" : undefined, already: false, saved: false }, how)
    if (how !== "cut off") now.pages.files.set(DELTA, TEXT + "\nSomebody else writes.\n")
    assert.ok(!(await now.patch(PUT)).already, how)
    assert.equal(now.pages.files.get(DELTA)!.split("The answer.").length, 2, how)
    await now.close()
  }
})

test("conflict means that nobody can tell: Orbit ended while it wrote, and the note reads otherwise now", { tags: ["docmodel.patch"] }, async () => {
  for (const moment of ["decided", "replaced"] as readonly Moment[]) {
    const one = await desk()
    one.pages.meanwhile = now => { if (now === moment) { one.cut("killed"); throw new Crash() } }
    await assert.rejects(one.patch(PUT))
    const again = new Desk(one.world)
    again.pages.files.set(DELTA, one.pages.files.get(DELTA)!.replace("Nobody", "Somebody"))
    again.disk = one.disk
    again.local = one.local
    await again.open()
    const text = again.pages.files.get(DELTA)
    assert.equal(text!.includes("The answer."), moment === "replaced")
    assert.equal(await told(again, PUT), "conflict")
    assert.equal((await again.refused(PUT)).code, "conflict")
    assert.equal(again.pages.files.get(DELTA), text)
    await again.close()
  }
})

test("what docmodel notes for itself is no tool: no agent sees it or may call it, and a run needs no right to it", { tags: ["docmodel.patch"] }, async () => {
  const { one, run } = await deskWithRuns(), ao = run("ao", [getBlocks, patchNote, keepIntent, dropIntent]).speaker
  const offered = new Set(one.orbit.offered({ person: "ada", agent: { id: "ao" } } as never, "tool").map(({ id }) => id))
  assert.deepEqual([getBlocks, patchNote, getExcerpt, keepIntent, dropIntent].map(({ id }) => offered.has(id)), [true, true, true, false, false])
  assert.equal(ao.may(getExcerpt, { file: DELTA, line: 0 }).yes, false)
  assert.equal((await one.finish(run("quote", [getExcerpt]).speaker.call(getExcerpt, { file: DELTA, line: 0 }))).passage?.markdown, "# Delta")
  assert.deepEqual([ao.may(keepIntent).yes, ao.may(dropIntent).yes], [false, false])
  assert.ok((await one.world.finish(run("bo").speaker.call(patchNote, PUT))).out.saved)
  assert.deepEqual([...one.orbit.me.all(intents)].map(({ state }) => state), ["saved"])
  await one.close()
})
