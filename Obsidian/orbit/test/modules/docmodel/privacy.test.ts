import assert from "node:assert/strict"
import test from "node:test"
import { getBlocks, getExcerpt, getOutline, intents, patchNote } from "../../../src/contracts/docmodel.ts"
import { noNote } from "../../../src/modules/docmodel/words.ts"
import { growingIn } from "../../../src/ui/note-layer/index.ts"
import { DELTA, deskWithRuns, registered, TEXT } from "./desk.ts"

const diary = "Private/Diary.md", secret = "# Appointment\n\nMedical details. ^visit\n", hidden = "Orbit/Unknown.md"
const shared = { at: "comment:shared" } as const
const missing = (near: string[] = []) => ({
  code: "no-note",
  says: {
    en: "There is no such note." + (near.length ? " Did you mean " + near.map(name => '"' + name + '"').join(" or ") + "?" : ""),
    zh: "没有这篇笔记。" + (near.length ? "是不是" + near.map(name => "“" + name + "”").join("或") + "？" : ""),
  },
  detail: { near },
})

test("a shared run cannot list or open device receipts, even when given the key of a private undo", { tags: ["docmodel.patch"] }, async t => {
  const { one, bounded, entry, context } = await deskWithRuns({ [diary]: secret })
  t.after(() => one.close())
  const { file } = await registered(one, diary), { me } = one.orbit
  const { version, blocks } = await one.finish(me.call(getBlocks, { file }))
  await one.finish(me.call(patchNote, { file, since: version, key: "receipt", edits: [{ do: "replace", at: blocks[1]!.at, text: "Updated" }] }))
  const [row] = me.all(intents)
  assert.ok(row && row.path === diary && row.file === file && row.back.includes("Medical details"))
  const reader = bounded("ao", () => true, shared).speaker, eye = context.look(reader)
  assert.deepEqual([...eye.all(intents)], [])
  assert.equal(eye.get(intents, row.key), undefined)
  assert.equal(entry.get(reader, intents, row.key), undefined)
  assert.equal(entry.drew(reader), false)
})

test("one agent can reuse a work key across private and shared answers without probing the other receipt", { tags: ["docmodel.patch"] }, async t => {
  const { one, bounded } = await deskWithRuns()
  t.after(() => one.close())
  const own = bounded("ao", () => true, { at: "own-chat" }).speaker, team = bounded("ao", () => true, shared).speaker
  for (const [speaker, text] of [[own, "Private request"], [team, "Shared request"]] as const) {
    const put = () => one.finish(speaker.call(patchNote, { file: DELTA, key: "repeat", edits: [{ do: "insert", text }] }))
    assert.equal((await put()).already, false)
    assert.equal((await put()).already, true)
  }
  assert.equal([...one.orbit.me.all(intents)].length, 2)
})

test("a private draft does not reserve a shared draft key for the same agent", { tags: ["docmodel.drafts"] }, async t => {
  const { one, bounded, answers } = await deskWithRuns()
  t.after(() => one.close())
  const input = { file: DELTA, key: "draft", at: "", where: "end" } as const
  const own = bounded("ao", () => true, { at: "own-chat" }).speaker, team = bounded("ao", () => true, shared).speaker
  const first = await one.world.finish(answers.begin(input, own)), second = await one.world.finish(answers.begin(input, team))
  assert.ok("drop" in first && "drop" in second)
  first.drop()
  assert.equal(second.state, "open")
  second.drop()
})

test("a shared answer cannot read a private note by key, spelling, place or suggestion, while its owner and own chat still can", { tags: ["docmodel.read-by-places"] }, async t => {
  const { one, bounded, entry } = await deskWithRuns({ [diary]: secret, [hidden]: secret, [DELTA]: TEXT })
  t.after(() => one.close())
  const { file: key } = await registered(one, diary)
  const reader = bounded("ao", () => true, shared).speaker, own = bounded("ao", () => true, { at: "own-chat" }).speaker
  for (const file of [key, diary, "[[Private/Diary]]", hidden, "Diary", "Never/Existed.md"]) {
    await assert.rejects(one.finish(reader.call(getBlocks, { file })), missing())
    await assert.rejects(one.finish(reader.call(getOutline, { file })), missing())
    await assert.rejects(one.finish(reader.call(getExcerpt, { file, line: 0 })), missing())
  }
  assert.equal(one.pages.origins.length, 0)
  for (const file of [key, "Diary"]) {
    await assert.rejects(one.finish(reader.call(getBlocks, { file: DELTA, at: file + "/^visit" })), missing())
    await assert.rejects(one.finish(reader.call(patchNote, { file: DELTA, edits: [{ do: "move", at: "/^visit", to: file + "/^visit" }] })), missing())
  }
  assert.equal((await one.finish(reader.call(getOutline, { file: DELTA }))).headings[0]!.title, "Delta")
  assert.equal(entry.drew(reader), false)
  for (const speaker of [one.orbit.me, own]) {
    assert.equal((await one.finish(speaker.call(getBlocks, { file: key }))).blocks[1]!.text, "Medical details. ^visit")
    assert.equal((await one.finish(speaker.call(getOutline, { file: diary }))).headings[0]!.title, "Appointment")
    await assert.rejects(one.finish(speaker.call(getBlocks, { file: "Diary" })), speaker === one.orbit.me ? noNote("Diary", [diary]) : missing([diary]))
  }
  assert.equal(entry.drew(own), true)
})

test("hidden names do not consume a suggestion, even for an exact private path", { tags: ["docmodel.read-by-places", "docmodel.patch"] }, async t => {
  const names = ["One", "Two", "Three", "Four", "Five", "Six"]
  const files = Object.fromEntries(names.flatMap(name => [[`Private/${name}/Diary.md`, secret], [`${name}/Diary.md`, TEXT]]))
  const { one, run } = await deskWithRuns({ [diary]: secret, ...files })
  t.after(() => one.close())
  const reader = run("ao").speaker
  for (const file of ["Diary", diary]) {
    const near = names.slice(0, 5).map(name => name + "/Diary.md")
    await assert.rejects(one.finish(reader.call(getBlocks, { file })), missing(near))
    await assert.rejects(one.finish(reader.call(patchNote, { file, dryRun: true, edits: [{ do: "replace", at: "/^visit", text: "x" }] })), missing(near))
  }
  assert.equal(one.pages.origins.length, 0)
})

test("a private patch, preview or growing answer gives neither candidates nor a version, and does not touch the page", { tags: ["docmodel.patch", "docmodel.drafts"] }, async t => {
  const { one, run, answers } = await deskWithRuns({ [diary]: secret })
  t.after(() => one.close())
  const { file: key } = await registered(one, diary), reader = run("ao").speaker
  for (const file of [diary, key]) {
    for (const dryRun of [true, false]) await assert.rejects(one.finish(reader.call(patchNote, { file, dryRun, edits: [{ do: "remove", at: "/^visit" }] })), missing())
    await assert.rejects(one.world.finish(answers.begin({ file, at: "", where: "end", key: "answer" }, reader)), missing())
  }
  assert.equal(one.pages.origins.length, 0)
  assert.equal(one.pages.files.get(diary), secret)
})

for (const way of ["outline", "blocks", "page", "preview", "changed", "patched", "begin", "finish", "finished"] as const) test(`a note becomes private during ${way}: the answer is the same as for an absent note`, { tags: ["docmodel.read-by-places", "docmodel.patch", "docmodel.drafts"] }, async t => {
  const { one, bounded, answers } = await deskWithRuns({ [DELTA]: TEXT.repeat(4) })
  t.after(() => one.close())
  const { file, hide } = await registered(one, DELTA), reader = bounded("ao", () => true, shared).speaker
  const since = await one.finish(reader.call(getBlocks, { file, budget: 400 }))
  const begin = () => one.world.finish(answers.begin({ file, at: "", where: "end", key: "answer" }, reader))
  const draft = way === "finish" || way === "finished" ? await begin() : undefined, pane = way === "begin" ? one.pages.open(DELTA) : null
  if (way === "changed") one.pages.outside(DELTA, "The private replacement.\n")
  if (way === "finish" || way === "finished" || way === "patched") {
    one.pages.meanwhile = moment => { if (moment === (way === "finish" ? "read" : "replaced")) hide() }
  } else {
    const original = one.pages.turn.bind(one.pages)
    one.pages.turn = async (...args) => {
      const result = await original(...args)
      hide()
      return result
    }
  }
  if (way === "outline") await assert.rejects(one.finish(reader.call(getOutline, { file })), missing())
  else if (way === "blocks" || way === "page") await assert.rejects(one.finish(reader.call(getBlocks, { file, ...(way === "page" && { after: since.next! }) })), missing())
  else if (way === "begin") {
    await assert.rejects(begin(), missing())
    assert.equal(growingIn(pane!).length, 0, "nobody has it, so it is gone")
  }
  else if (way === "finish" || way === "finished") {
    assert.ok(draft && "push" in draft)
    draft.push("new words")
    await assert.rejects(one.world.finish(draft.finish()), missing())
    if (way === "finish") assert.equal(one.pages.files.get(DELTA), TEXT.repeat(4))
    assert.equal(draft.state, "dropped")
  } else await assert.rejects(one.finish(reader.call(patchNote, { file, since: since.version, dryRun: way === "preview", edits: [{ do: "replace", at: since.blocks[1]!.at, text: "new" }] })), missing())
})
