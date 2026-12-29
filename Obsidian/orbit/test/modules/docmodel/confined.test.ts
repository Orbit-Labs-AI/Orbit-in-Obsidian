import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { docmodelModule, getBlocks, getOutline, intents, managedNotes, noteMoments, patchNote } from "../../../src/contracts/docmodel.ts"
import type { GrowingAnswer, ManagedNotes, NoteMoments } from "../../../src/contracts/docmodel.ts"
import { registeredFiles } from "../../../src/contracts/document.ts"
import { contract, flag, give, implement, operation, Refusal, shape } from "../../../src/kernel/index.ts"
import type { Key, Module, Speaker } from "../../../src/kernel/index.ts"
import { growingIn } from "../../../src/ui/note-layer/index.ts"
import { DELTA, deskWithRuns, onEngine, registered, TEXT } from "./desk.ts"
import type { App } from "obsidian"
import { guardModule, transferGuard, type Guard } from "../../../src/contracts/guard.ts"
import { protection } from "../../../src/platform/host/protection.ts"

const DIARY = "Private/Diary.md", SECRET = "# Diary\n\nMedical details. ^visit\n", RIVER = "Shared/River.md", WORDS = "Words of the agent."
const words = (id: string) => ({ en: id, zh: id })
const list = operation({
  id: "list.update", feature: "list.lines", does: "reach", agent: "may", name: words("list"), what: words("Writes a line."), says: () => "list", input: shape({}), output: shape({ done: flag(words("Done")) }), example: { input: {} },
})
const listed = contract({ id: "list", name: words("list"), what: words("Writes lines."), needs: [docmodelModule], operations: { list }, gives: [give(managedNotes, { id: "list.notes", feature: "list.lines", data: {} })] })

async function start(t: TestContext, texts: Readonly<Record<string, string>> = { [DIARY]: SECRET, [DELTA]: TEXT, [RIVER]: TEXT }, more: readonly Module[] = []) {
  let door!: ManagedNotes
  const writer: Module = { of: listed, load: async () => ({ default: implement(listed, () => ({ operations: { list: { run: async () => ({ done: true }) } }, gives: { "list.notes": (notes: ManagedNotes) => { door = notes } } })) }) }
  const desk = await deskWithRuns(texts, [writer, ...more]), { one, bounded, answers, entry } = desk
  t.after(() => one.close())
  const files = new Map<string, Awaited<ReturnType<typeof registered>>>()
  for (const path of Object.keys(texts)) files.set(path, await registered(one, path))
  const open = (at: "own-chat" | Key = "own-chat") => bounded("ao", () => true, { at })
  const finish = <T>(work: Promise<T>) => one.world.finish(work)
  const begin = async (turn: Speaker, file: string, key = "answer") => {
    const answer = await finish(answers.begin({ file, at: "", where: "end", key }, turn))
    assert.ok("push" in answer, JSON.stringify(answer))
    answer.push(WORDS)
    return answer
  }
  const work = (turn: Speaker) => ({ operation: list, input: {}, turn })
  /** Every way in which the words of an agent get into a note. */
  const ways: Record<string, (turn: Speaker, file: string) => Promise<unknown>> = {
    patch: (turn, file) => one.finish(turn.call(patchNote, { file, key: "patch " + file, edits: [{ do: "insert", text: WORDS }] })),
    preview: (turn, file) => one.finish(turn.call(patchNote, { file, dryRun: true, edits: [{ do: "insert", text: WORDS }] })),
    write: (turn, file) => finish(door.write({ file, key: "write " + file, undo: "own step", make: ({ text }) => [{ from: text.length, to: text.length, insert: "\n" + WORDS + "\n" }] }, work(turn))),
    create: (turn, file) => finish(door.create({ path: file.replace(/[^/]+$/, "New.md"), key: "create " + file, text: WORDS + "\n" }, work(turn))),
    answer: async (turn, file) => finish((await begin(turn, file, "answer " + file)).finish()),
  }
  const read = (turn: Speaker, file = DIARY) => one.finish(turn.call(getBlocks, { file }))
  const everything = () => JSON.stringify([...one.pages.files])
  return { ...desk, door, files, open, finish, begin, ways, read, everything }
}
async function protectedDesk(t: TestContext, privateName = "Plan.md") {
  const assigned = "- [ ] send the report\n"
  const folders = ["Private", "Archive", "Templates", "Memory", "Guides", "Tools", "Ignored"]
  const files = folders.map(folder => folder + "/" + (folder === "Private" ? privateName : "Plan.md"))
  const kit = await start(t, Object.fromEntries(files.map(file => [file, assigned])), [
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
  ])
  const { one } = kit
  let guard: Guard | undefined
  one.orbit.me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code })
  await one.world.finish(one.orbit.still())
  assert.ok(guard)
  const app = { vault: {}, metadataCache: { isUserIgnored: (file: string) => file.startsWith("Ignored/") } } as unknown as App
  const rules = protection(app, () => undefined, () => 0, path => guard!.excluded(path))
  const engine = onEngine(one, rules)
  t.after(() => engine.host.dispose())
  return { ...kit, engine, rules, assigned, paths: files }
}

for (const open of [true, false]) for (const who of ["person", "private agent"] as const) {
  test(`a ${who} can tick, patch and finish an answer in a ${open ? "live" : "closed"} private note without sharing it`, { tags: ["guard.excluded-folders", "docmodel.patch", "docmodel.drafts"] }, async t => {
    const { one, open: run, begin, door, finish, engine, assigned, paths } = await protectedDesk(t)
    const file = paths[0]!, pane = open ? engine.open(file, "window") : undefined
    const mine = who === "person" ? one.orbit.me : run().speaker
    const shared = () => one.disk.names("log/").map(name => one.disk.peek(name)).join("")
    const before = shared()
    if (pane) pane.type("unsaved\n", assigned.length)
    const turn = { operation: list, input: {}, turn: mine }
    await finish(door.write({ file, undo: "own step", make: ({ text }) => {
      assert.equal(text, assigned + (open ? "unsaved\n" : ""))
      return [{ from: 3, to: 4, insert: "x" }]
    } }, turn))
    await one.finish(mine.call(patchNote, { file, key: "patch plan", edits: [{ do: "insert", text: "Patch kept" }] }))
    const reply = await begin(mine, file)
    assert.ok("saved" in await finish(reply.finish()))
    const text = pane?.text ?? one.pages.files.get(file)!
    assert.match(text, /\[x\] send the report/)
    assert.match(text, /Patch kept/)
    assert.ok(text.includes(WORDS))
    if (open) assert.ok(text.includes("unsaved"))
    assert.equal(shared(), before)
    const other = run("comment:shared").speaker
    await assert.rejects(one.finish(other.call(patchNote, { file, edits: [{ do: "insert", text: "not permitted" }] })))
    assert.equal(pane?.text ?? one.pages.files.get(file), text)
  })
}

test("a quiet update, automatic caller and pulled edit cannot use a person's exemption in any excluded folder", { tags: ["guard.excluded-folders"] }, async t => {
  const { one, door, finish, paths, assigned, rules, engine } = await protectedDesk(t)
  for (const file of paths) {
    assert.ok(rules.excluded(file), file)
    for (const owner of [one.orbit.me, one.orbit.as(one.orbit.me.by, "automatic")]) {
      const undo = owner === one.orbit.me ? "none" : "own step"
      await assert.rejects(finish(door.write({ file, undo, make: () => [{ from: 0, to: 0, insert: "automatic" }] }, { operation: list, input: {}, turn: owner })), { code: "forbidden" })
    }
    await assert.rejects(engine.host.service.turn(file, { is: "carrier" }, () => ({ write: "incoming", then() {} }), t.signal), { code: "forbidden" })
    assert.equal(one.pages.files.get(file), assigned)
  }
})

test("asked writes: a follower, a job, a remote act and upkeep leave every excluded folder alone", async t => {
  const { one, door, finish, paths, assigned, engine } = await protectedDesk(t)
  for (const file of paths) {
    for (const via of ["follower", "job", "carrier", "automatic", "upkeep"]) {
      const turn = via === "upkeep" ? one.orbit.me : one.orbit.as(one.orbit.me.by, via)
      const undo = via === "upkeep" ? "none" : "own step"
      await assert.rejects(finish(door.write({
        file, undo, make: () => [{ from: 0, to: 0, insert: "updated" }],
      }, { operation: list, input: {}, turn })), { code: "forbidden" })
    }
    await assert.rejects(engine.host.service.turn(file, { is: "carrier" },
      () => ({ write: "received", then() {} }), t.signal), { code: "forbidden" })
    assert.equal(one.pages.files.get(file), assigned)
  }
})

test("asked writes: only the person's private run can finish an answer in the private plan", async t => {
  const { one, open, begin, finish, paths, assigned } = await protectedDesk(t)
  const file = paths[0]!
  const shared = open("comment:shared").speaker
  const other = one.orbit.as({ person: "bo", agent: { id: "other" } }, "agent")
  for (const who of [shared, other]) {
    await assert.rejects(one.finish(who.call(patchNote, {
      file, key: "answer " + who.by.person, edits: [{ do: "insert", text: WORDS }],
    })), Refusal)
    assert.equal(one.pages.files.get(file), assigned)
  }
  const answer = await begin(open().speaker, file)
  assert.ok("saved" in await finish(answer.finish()))
  assert.equal(one.pages.files.get(file)!.split(WORDS).length - 1, 1)
})

test("asked writes: no title, text or entry count appears in the common log or a shared reply", async t => {
  const { one, open, read, paths } = await protectedDesk(t, "OnlyMine-382.md")
  const file = paths[0]!
  const shared = () => one.disk.names("log/").map(key => [key, one.disk.peek(key)])
  const before = shared()
  await one.finish(one.orbit.me.call(patchNote, {
    file, key: "private patch", edits: [{ do: "insert", text: "private-words-382" }],
  }))
  assert.ok(one.pages.files.get(file)?.includes("private-words-382"))
  await assert.rejects(read(open("comment:shared").speaker, file), (why: Refusal) => {
    assert.doesNotMatch(JSON.stringify([why.says, why.detail]), /OnlyMine-382|private-words-382|Private\//)
    return why.code === "no-note"
  })
  assert.deepEqual(shared(), before)
})

const refusal = (code: string) => (why: unknown) => why instanceof Refusal && why.code === code

for (const place of ["own chat", "private note"] as const) for (const way of ["patch", "preview", "write", "create", "answer"]) test(`a run for the person's ${place} that has read something private writes into private notes and into no shared one: ${way}`, { tags: ["docmodel.patch", "docmodel.drafts", "docmodel.managed-regions"] }, async t => {
  const { one, entry, files, open, ways, read, everything } = await start(t), write = ways[way]!, pane = one.pages.open(RIVER)
  const speaker = () => open(place === "own chat" ? "own-chat" : files.get(DIARY)!.file).speaker, run = speaker()
  await write(speaker(), DELTA)
  await read(run)
  assert.equal(entry.drew(run), true)
  const before = everything(), kept = [...one.orbit.me.all(intents)].length
  await assert.rejects(write(run, RIVER), refusal("private"))
  assert.deepEqual([everything(), pane.text, growingIn(pane).length, [...one.orbit.me.all(intents)].length], [before, TEXT, 0, kept], "nothing of it is left anywhere")
  const shared = () => one.disk.names("log/").map(name => one.disk.peek(name)).join("")
  const log = shared()
  await write(run, DIARY)
  assert.equal(everything() !== before, way !== "preview")
  assert.equal(shared(), log, "a colleague's device hears nothing of it")
})

test("the moment of a note can be compared and tells nothing of its text", { tags: ["docmodel.read-by-places"] }, async t => {
  const { one, read, open } = await start(t)
  let moments!: NoteMoments
  one.orbit.me.items(noteMoments, items => { moments = items[0]!.code ?? moments })
  await one.world.run()
  const pane = one.pages.open(DIARY), then = moments.of(DIARY)
  assert.ok(then !== undefined && then === moments.of(DIARY))
  assert.ok(!String(then).includes("Medical") && !(JSON.stringify(then) ?? "").includes("Medical"))
  pane.type({ from: 0, to: 0, insert: "x" })
  assert.notEqual(moments.of(DIARY), then)
  one.pages.close(pane)
  assert.ok(!String(moments.of(DIARY)).includes("Diary"))
  assert.equal(typeof moments.of(RIVER), typeof moments.of("Never/Existed.md"))
  await assert.rejects(one.world.finish(moments.read({ file: DIARY }, open("comment:shared").speaker)), refusal("no-note"))
  assert.equal((await read(open().speaker)).path, DIARY)
})

test("what a run reads while its answer grows counts when the answer is finished", { tags: ["docmodel.drafts"] }, async t => {
  const { one, open, begin, finish, read } = await start(t), { speaker } = open(), pane = one.pages.open(DELTA)
  const answer = await begin(speaker, DELTA)
  await read(speaker)
  await assert.rejects(finish(answer.finish()), refusal("private"))
  assert.deepEqual([one.pages.files.get(DELTA), pane.text, answer.state, answer.text], [TEXT, TEXT, "open", WORDS], "the words are still there for whoever wants to place them")
  assert.equal(growingIn(pane).length, 1)
  answer.drop()
  assert.equal(growingIn(pane).length, 0)
})

test("a note that leaves the private folder while an answer grows in it takes the answer only once it is private again", { tags: ["docmodel.drafts"] }, async t => {
  const { one, open, begin, finish } = await start(t), { speaker } = open()
  const answer = await begin(speaker, DIARY)
  await one.move(DIARY, "Shared/Diary.md")
  await assert.rejects(finish(answer.finish()), refusal("private"))
  assert.deepEqual([one.pages.files.get("Shared/Diary.md"), answer.state, answer.text], [SECRET, "open", WORDS])
  await one.move("Shared/Diary.md", DIARY)
  assert.ok("saved" in await finish(answer.finish()))
  assert.equal(one.pages.files.get(DIARY), SECRET + "\n" + WORDS + "\n")
})

test("what a run has written into a private note is one step of undo, and what takes it back goes nowhere else", { tags: ["docmodel.patch", "docmodel.undo-own"] }, async t => {
  const { one, open, read } = await start(t), { speaker } = open(), pane = one.pages.open(DIARY), steps = pane.steps
  const { version, blocks } = await read(speaker)
  const remove = () => one.finish(speaker.call(patchNote, { file: DIARY, since: version, edits: [{ do: "replace", at: blocks[1]!.at, text: "Nothing." }] }))
  await remove()
  assert.deepEqual([pane.steps, pane.text.includes("Medical")], [steps + 1, false])
  pane.undo()
  assert.equal(pane.text, SECRET)
  one.pages.close(pane)
  const again = await read(speaker), done = await one.finish(speaker.call(patchNote, { file: DIARY, since: again.version, edits: [{ do: "replace", at: again.blocks[1]!.at, text: "Nothing." }] }))
  assert.ok(JSON.stringify(done.back).includes("Medical"))
  const back = (file: string) => one.finish(speaker.call(patchNote, { file, since: done.version, edits: done.back }))
  await one.move(DIARY, "Shared/Diary.md")
  await assert.rejects(back("Shared/Diary.md"), refusal("private"))
  await one.move("Shared/Diary.md", DIARY)
  await back(DIARY)
  assert.equal(one.pages.files.get(DIARY), SECRET)
})

for (const [at, path] of [["comment:shared", DELTA], ["own-chat", DELTA], ["own-chat", DIARY]] as const) test(`an answer that is finished is written although its run ends: for ${at}, into ${path}`, { tags: ["docmodel.drafts"] }, async t => {
  const { one, open, begin, finish } = await start(t), { speaker, stop } = open(at), text = one.pages.files.get(path)!
  const answer = await begin(speaker, path), running = answer.finish()
  stop.abort()
  const done = await finish(running)
  assert.ok("saved" in done && done.saved, JSON.stringify(done))
  assert.deepEqual([one.pages.files.get(path), answer.state], [text + "\n" + WORDS + "\n", "written"])
})

for (const moment of ["its note has become private", "its run has read something private"] as const) test(`the end of its run doesn't get an answer in where it may not stand: ${moment}`, { tags: ["docmodel.drafts"] }, async t => {
  const { one, open, begin, finish, files, entry } = await start(t), isHidden = moment === "its note has become private", { speaker, stop } = open(isHidden ? "comment:shared" : "own-chat")
  const answer = await begin(speaker, DELTA)
  one.pages.meanwhile = now => {
    if (now !== "read" || stop.signal.aborted) return
    if (isHidden) files.get(DELTA)!.hide()
    else assert.ok(entry.get(speaker, registeredFiles, files.get(DIARY)!.file))
    stop.abort()
  }
  await assert.rejects(finish(answer.finish()), refusal(isHidden ? "no-note" : "private"))
  assert.deepEqual([one.pages.files.get(DELTA), answer.state], [TEXT, "dropped"])
})

test("how an answer stands says nothing about a note that has become private, no more than about one that is gone", { tags: ["docmodel.drafts"] }, async t => {
  const states: GrowingAnswer["state"][] = []
  for (const end of ["private", "gone", "shared"] as const) {
    const { one, open, files, finish, answers, read } = await start(t), { speaker } = open("comment:shared"), pane = one.pages.open(DELTA)
    const { version, blocks } = await read(speaker, DELTA)
    const answer = await finish(answers.begin({ file: DELTA, at: blocks[1]!.at, since: version, where: "after", key: "answer" }, speaker))
    assert.ok("push" in answer)
    if (end === "private") files.get(DELTA)!.hide()
    if (end === "gone") one.pages.files.delete(DELTA)
    const from = pane.text.indexOf("The coast"), to = pane.text.indexOf("## Sediment")
    pane.type({ from, to, insert: "" })
    await one.finish(one.orbit.me.call(getOutline, { file: DELTA })).catch(() => {})
    states.push(answer.state)
  }
  assert.deepEqual(states, ["dropped", "dropped", "homeless"])
})

test("while an answer is being finished it doesn't say either that its paragraph has gone from a note that has become private", { tags: ["docmodel.drafts"] }, async t => {
  const { one, open, files, finish, answers, read } = await start(t), { speaker } = open("comment:shared"), pane = one.pages.open(DELTA)
  const { version, blocks } = await read(speaker, DELTA)
  const answer = await finish(answers.begin({ file: DELTA, at: blocks[1]!.at, since: version, where: "after", key: "answer" }, speaker))
  assert.ok("push" in answer)
  answer.push(WORDS)
  const hold = Promise.withResolvers<void>(), turn = one.pages.turn.bind(one.pages)
  let isHeld = false
  one.pages.turn = async (...args) => {
    if (!isHeld) { isHeld = true; await hold.promise }
    return turn(...args)
  }
  const done = answer.finish().then(() => "written", (why: Refusal) => why.code)
  await one.world.run(one.world.now + 25)
  assert.ok(isHeld)
  const from = pane.text.indexOf("The coast"), to = pane.text.indexOf("## Sediment")
  pane.type({ from, to, insert: "" })
  await one.finish(one.orbit.me.call(getOutline, { file: DELTA }))
  files.get(DELTA)!.hide()
  const state = answer.state
  hold.resolve()
  assert.deepEqual([state, await finish(done), answer.state], ["open", "no-note", "dropped"])
})

test("the person's own chat reads what isn't known to be shared, and is marked by it; an answer for others hears nothing of it", { tags: ["docmodel.read-by-places"] }, async t => {
  const unknown = "Orbit/Unknown.md", { one, open, read, entry } = await start(t, { [DELTA]: TEXT })
  one.pages.files.set(unknown, SECRET)
  one.pages.files.set("Private/Unregistered.md", SECRET)
  for (const file of [unknown, "Private/Unregistered.md", "Unregistered"]) {
    const { speaker } = open()
    if (file === "Unregistered") await assert.rejects(read(speaker, file), (why: Refusal) => why.code === "no-note" && JSON.stringify(why.detail).includes("Private/Unregistered.md"))
    else {
      assert.ok((await read(speaker, file)).blocks.some(({ text }) => text.startsWith("Medical details.")))
      assert.equal((await one.finish(speaker.call(getOutline, { file }))).headings[0]!.title, "Diary")
    }
    assert.equal(entry.drew(speaker), true, file)
    const others = open("comment:shared").speaker
    await assert.rejects(read(others, file), (why: Refusal) => why.code === "no-note" && !JSON.stringify([why.says, why.detail]).includes("Unregistered"))
    assert.equal(entry.drew(others), false)
  }
})
