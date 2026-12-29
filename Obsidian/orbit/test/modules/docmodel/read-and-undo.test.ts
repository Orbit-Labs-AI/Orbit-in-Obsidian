import assert from "node:assert/strict"
import test from "node:test"
import { anchorModule, anchors, type Anchors } from "../../../src/contracts/anchor.ts"
import { getOutline, type NoteEdit } from "../../../src/contracts/docmodel.ts"
import { editYaml } from "../../../src/shared/markdown/yaml.ts"
import { DELTA as file, desk, deskWithRuns, onEngine, registered, type Desk } from "./desk.ts"

const plain = (raw: string) => raw.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n")
const mixed = "\uFEFF# 停靠\r\n\r\nDock one\r\ncontinues here\r\n\r\nLater\nlines\nuse\nLF\n"

async function edit(one: Desk, word: string, text: string, key?: string) {
  const { blocks, version } = await one.read({ file })
  const block = blocks.find(b => b.text.includes(word))
  assert.ok(block)
  const edits: NoteEdit[] = [{ do: "words", at: block.at, find: word, text }]
  const input = { file, since: version, edits, ...(key && { key }) }
  return { input, receipt: await one.patch(input) }
}

test("A cut paragraph authorises changing visible words but not a unique phrase beyond the cut", async t => {
  const raw = "\uFEFFVisible " + "cargo ".repeat(50) + "private cargo\r\n"
  const one = await desk({ [file]: raw })
  t.after(() => one.close())
  const { blocks: [block], version } = await one.read({ file, budget: 200 })
  assert.ok(block?.cut && !block.text.includes("private"))
  const change = (find: string) => ({ file, since: version, edits: [{ do: "words" as const, at: block.at, find, text: "Public" }] })
  await one.refused(change("private"))
  assert.equal(one.pages.files.get(file), raw)
  await one.patch(change("Visible"))
  assert.equal(one.pages.files.get(file), raw.replace("Visible", "Public"))
})

test("A table on the second page cannot lose its last cell when the page budget cuts the table or row", async t => {
  const raw = "Arrival\r\n\r\n| City | Cost |\r\n| --- | --- |\r\n| " + "Quay ".repeat(70) + " | 680 |\r\n"
  const one = await desk({ [file]: raw })
  t.after(() => one.close())
  const first = await one.read({ file, budget: 200 })
  assert.ok(first.next)
  const page = await one.read({ file, budget: 200, after: first.next })
  const block = page.blocks.find(b => b.cut)
  assert.ok(block && !block.text.includes("680"))
  await one.refused({ file, since: page.version, edits: [{ do: "remove", at: block.at }] })
  assert.equal(one.pages.files.get(file), raw)
})

test("Finishing a section after a clipped first page does not authorise replacing the unseen middle", async t => {
  const raw = "# Sailing\r\n\r\n" + "port ".repeat(60) + "unread\r\n\r\nLast line\r\n"
  const one = await desk({ [file]: raw })
  t.after(() => one.close())
  const { headings: [heading], version } = await one.finish(one.agent.call(getOutline, { file }))
  assert.ok(heading)
  const input = { file, at: heading.at, since: version, budget: 200 }
  let page = await one.read(input)
  let clipped = false
  for (let i = 0; i < 5; i++) {
    clipped ||= page.blocks.some(b => Boolean(b.cut))
    assert.equal(page.section, undefined)
    if (!page.next) break
    page = await one.read({ ...input, after: page.next })
  }
  assert.ok(clipped && !page.next)
  await one.refused({ file, since: version, edits: [{ do: "replace", at: heading.at, text: "# Revised" }] })
  assert.equal(one.pages.files.get(file), raw)
  const complete = await one.read({ ...input, budget: 2000 })
  assert.ok(complete.section)
  await one.patch({ file, since: version, edits: [{ do: "replace", at: complete.section, text: "# Revised" }] })
  assert.equal(plain(one.pages.files.get(file)!).trim(), "# Revised")
})

test("Taking back a join restores the only LF among CRLFs, including when the note was closed", async t => {
  const raw = "\uFEFF# Ships\r\n\r\nCoal\nbarge\r\n\r\nNext ship\r\n"
  for (const opened of [false, true]) {
    const one = await desk({ [file]: raw })
    const { host, open } = onEngine(one)
    t.after(async () => { await one.close(); host.dispose() })
    const pane = opened ? open(file, "fleet") : null
    const { receipt } = await edit(one, "Coal\nbarge", "Tanker")
    assert.equal(host.readRaw(file), raw.replace("Coal\nbarge", "Tanker"))
    if (pane) {
      assert.ok(pane.undo())
      await one.world.finish(host.save(file))
    } else {
      await one.patch({ file, since: receipt.version, edits: receipt.back })
    }
    assert.equal(host.readRaw(file), raw, opened ? "editor undo" : "docmodel.patch back")
  }
})

test("A retried line insertion inherits the nearby CRLF once, with a single editor undo step", async t => {
  for (const opened of [false, true]) {
    const one = await desk({ [file]: mixed })
    const { host, open } = onEngine(one)
    t.after(async () => { await one.close(); host.dispose() })
    const pane = opened ? open(file, "harbour") : null
    const { input, receipt } = await edit(one, "Dock one", "Dock one\nDock two", "add-dock")
    assert.equal((await one.patch(input)).already, true)
    assert.equal(host.readRaw(file), mixed.replace("Dock one", "Dock one\r\nDock two"))
    if (pane) {
      assert.equal(pane.undoDepth, 1)
      assert.ok(pane.undo())
      await one.world.finish(host.save(file))
    } else {
      await one.patch({ file, since: receipt.version, edits: receipt.back })
    }
    assert.equal(host.readRaw(file), mixed)
  }
})

test("A list command with no userEvent keeps a later patch and a comment on the same words", async t => {
  const raw = "\uFEFFSchedule\r\n\r\n⛵ Plan A\r\n\r\n⛵ Plan B ^sail\n"
  const one = await desk({ [file]: raw }, true, [{ of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") }])
  const { host, open } = onEngine(one)
  t.after(async () => { await one.close(); host.dispose() })
  const pane = open(file, "deck")
  const { file: id } = await registered(one, file)
  await one.world.finish(one.orbit.part("anchor").start())
  let api: Anchors | undefined
  const stop = one.orbit.me.items(anchors, items => { api = items[0]?.code })
  t.after(stop)
  await one.world.run()
  assert.ok(api)
  const { blocks, version } = await one.read({ file })
  const target = blocks.find(b => b.text.includes("Plan B"))
  assert.ok(target)
  const seen = api.see(id, raw)
  const from = plain(raw).indexOf("Plan B")
  const { read } = await one.world.finish(api.read(id, seen.version, { from, to: from + "Plan B".length }))
  pane.dispatch({ changes: { from: 0, insert: "- [ ] " } })
  await one.patch({ file, since: version, edits: [{ do: "words", at: target.at, find: "⛵", text: "🚢" }] })
  const expected = raw.replace("Schedule", "- [ ] Schedule").replace("⛵ Plan B", "🚢 Plan B")
  assert.equal(host.readRaw(file), expected)
  const now = api.see(id, expected)
  const found = await one.world.finish(api.locate(id, now.version, read))
  assert.ok(found?.span)
  assert.equal(pane.text.slice(found.span.from, found.span.to), "Plan B")
})

test("An answer streamed instead of a block cannot overwrite a cut tail", async t => {
  const raw = "The estimate is " + "about ".repeat(50) + "pending approval\r\n"
  const { one, answers, run } = await deskWithRuns({ [file]: raw })
  t.after(() => one.close())
  const { host, open } = onEngine(one)
  t.after(() => host.dispose())
  const pane = open(file, "review")
  const { speaker } = run("estimate")
  const { version, blocks: [block] } = await one.read({ file, budget: 200 })
  assert.ok(block?.cut)
  const answer = await one.world.finish(answers.begin({ file, at: block.at, since: version, where: "instead", key: "review" }, speaker))
  if (!("refused" in answer)) {
    answer.push("Approved")
    const result = await one.world.finish(answer.finish())
    assert.ok("refused" in result)
  }
  assert.equal(host.readRaw(file), raw)
  assert.equal(pane.text, plain(raw))
})

test("Renaming a YAML key preserves line ends in comments, list values, closing fence and body", () => {
  const raw = "\uFEFF---\r\n# old manifest\nitems:\r\n  - 船\n  - 锚\r\nport: south # keep this\n---\r\nNotes\n"
  const renamed = editYaml(raw, [{ kind: "rename", from: "port", to: "harbour" }])
  assert.ok(renamed.ok)
  assert.equal(renamed.text, raw.replace("port:", "harbour:"))
  const back = editYaml(renamed.text, [{ kind: "rename", from: "harbour", to: "port" }])
  assert.ok(back.ok)
  assert.equal(back.text, raw)
})
