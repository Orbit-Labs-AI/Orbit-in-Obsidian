import assert from "node:assert/strict"
import test from "node:test"
import { fromLink, linkTo } from "../../../src/shared/markdown/link.ts"
import { parse } from "../../../src/shared/markdown/parser.ts"
import type { FileKey } from "../../../src/shared/markdown/place.ts"
import { find, nameOf, placeOf, spanOf, spotOf } from "../../../src/shared/markdown/place.ts"
import { outlineOf, readPage } from "../../../src/modules/docmodel/reading.ts"
import { unitsOf } from "../../../src/shared/markdown/units.ts"
import { AGENT, MemoryPages, notesOn, PATH, reading } from "./pages.ts"
import { dice, FILE, World } from "../../shared/markdown/world.ts"

test("page after page gives every block once, from one version, although the note changes meanwhile", { tags: ["docmodel.read-by-places"] }, async () => {
  let whole = 0, stale = 0
  for (let run = 0; run < 150; run++) {
    const d = dice(run), world = new World(d, 30), host = new MemoryPages(), notes = notesOn(host), first = world.tree
    host.files.set(PATH, world.text)
    const pane = host.open(PATH), { version } = await reading(notes), budget = 150 + d.below(1500), read: string[] = []
    let after: number | null = null, cut = 0, left = Infinity
    do {
      const tree = notes.told(PATH, version)
      if (!tree) { stale++; break }
      const page = readPage(tree, { budget, after })
      assert.ok(page.blocks.length > 0 && page.blocks.reduce((sum, { text }) => sum + text.length, 0) <= budget)
      assert.ok(page.left.blocks < left && (page.next === null) === (page.left.blocks === 0))
      left = page.left.blocks
      cut += page.blocks.reduce((sum, block) => sum + block.cut, 0)
      read.push(...page.blocks.map(({ text }) => text))
      after = page.next
      world.edit()
      pane.type(world.last)
      notes.rested(PATH)
      await reading(notes)
    } while (after !== null)
    if (after !== null) continue
    const all = read.join("\n")
    if (!cut) for (const { block } of unitsOf(first).all) assert.ok(all.includes(first.source(block).split("\n")[0]!), `run ${run}`)
    assert.ok(all.length <= first.text.length, "nothing comes twice")
    whole++
  }
  console.log(whole, "notes read to the end while they changed;", stale, "times the version was no longer kept, and the reader is told")
  assert.ok(whole > 100)
})

test("a survey forgets the oldest closed notes first; a recent version, open editor and growing answer stay", { tags: ["docmodel.read-by-places", "docmodel.drafts"] }, async () => {
  const pages = new MemoryPages(), notes = notesOn(pages)
  const read = async (name: string) => {
    pages.files.set(name, "The same paragraph.\n")
    return reading(notes, name)
  }
  const open = await read("Open.md"), pane = pages.open("Open.md")
  const growing = await read("Growing.md")
  const draft = await notes.begin({ path: "Growing.md", since: growing.version, at: nameOf(growing.tree, growing.tree.roots[0]!), where: "after", key: "answer", by: AGENT })
  assert.ok("drop" in draft)
  const recent = await read("Recent.md"), oldest = await read("Oldest.md")
  for (let i = 0; i < 100; i++) {
    if (i % 10 === 0) assert.ok(notes.told("Recent.md", recent.version))
    await read("Other " + i + ".md")
  }
  assert.ok(notes.told("Oldest.md", oldest.version) === null)
  assert.ok(notes.told("Recent.md", recent.version))
  assert.ok(notes.told("Open.md", open.version))
  assert.ok(notes.told("Growing.md", growing.version))
  const fresh = await read("Oldest.md")
  assert.notEqual(fresh.version, oldest.version)
  const edits = [{ do: "remove", at: nameOf(oldest.tree, oldest.tree.roots[0]!) } as const]
  assert.ok(!(await notes.patch({ by: AGENT, path: "Oldest.md", since: oldest.version, edits })).ok)
  assert.ok((await notes.patch({ by: AGENT, path: "Oldest.md", since: fresh.version, edits })).ok)
  pages.close(pane)
  draft.drop()
  for (let i = 0; i < 100; i++) await read("Other " + i + ".md")
  assert.ok(notes.told("Open.md", open.version) === null)
  assert.ok(notes.told("Growing.md", growing.version) === null)
})

test("a write waiting for its turn keeps the version that proves its target", { tags: ["docmodel.patch", "docmodel.read-by-places"] }, async () => {
  const pages = new MemoryPages(), notes = notesOn(pages)
  pages.files.set(PATH, "Before\n")
  const { tree, version } = await reading(notes)
  const turn = pages.turn.bind(pages), waiting = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  pages.turn = async (...args) => {
    if (args[0] === PATH) { waiting.resolve(); await resume.promise }
    return turn(...args)
  }
  const pending = notes.patch({ path: PATH, by: AGENT, key: "wait", since: version, edits: [{ do: "replace", at: nameOf(tree, tree.roots[0]!), text: "After" }] })
  await waiting.promise
  try {
    for (let i = 0; i < 80; i++) {
      const path = "Survey " + i + ".md"
      pages.files.set(path, "Other\n")
      await reading(notes, path)
    }
  } finally { resume.resolve() }
  assert.ok((await pending).ok)
  assert.equal(pages.files.get(PATH), "After\n")
})

test("closed notes also have a character budget, and the one being read still has a next page", { tags: ["docmodel.read-by-places"] }, async () => {
  const pages = new MemoryPages(), notes = notesOn(pages)
  const text = "~~~\n" + "a".repeat(1_600_000) + "\n~~~\n\nLast\n"
  let first, last
  for (let i = 0; i < 6; i++) {
    const path = i + ".md"
    pages.files.set(path, text)
    const now = await notes.now(path, AGENT)
    assert.ok(now.ok)
    first ??= now.version
    last = now.version
  }
  assert.ok(first && last)
  assert.ok(notes.told("0.md", first) === null)
  assert.ok(notes.told("5.md", last))
})

test("the short name of a read is exact in its version: also for one of two equal lines, also after edits elsewhere", { tags: ["docmodel.read-by-places"] }, async () => {
  const text = "# A\n\n- [ ] call Anna\n- [ ] write minutes\n\n# B\n\n- [ ] call Anna\n\nThe end of it.\n", host = new MemoryPages(), notes = notesOn(host)
  host.files.set(PATH, text)
  const pane = host.open(PATH), { version, tree } = await reading(notes), firstPage = readPage(tree, { budget: 30 }).blocks
  assert.ok(firstPage.some(block => block.text === "- [ ] call Anna" && /^\/[0-9a-z]{8}~1$/.test(block.at)))
  const twins = unitsOf(tree).all.filter(({ block }) => tree.source(block) === "- [ ] call Anna")
  const name = nameOf(tree, twins[1]!.block)
  assert.match(name, /^\/[0-9a-z]{8}~2$/)
  pane.type({ from: 0, to: 0, insert: "New first line.\n\n" })
  const done = await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at: name, find: "[ ] call", text: "[x] call" }], by: AGENT, key: "k" })
  assert.ok(done.ok, JSON.stringify(done))
  assert.equal(pane.text, "New first line.\n\n" + text.replace("# B\n\n- [ ]", "# B\n\n- [x]"))
  const blind = await notes.patch({ path: PATH, edits: [{ do: "words", at: name, find: "[ ] call", text: "[x] call" }], by: AGENT, key: "k2" })
  assert.ok(!blind.ok, "without the version the name of a twin says nothing")
})

test("outline: every section with its place, its size, and the way to its end", { tags: ["docmodel.read-by-places"] }, () => {
  const tree = parse("# One\n\na\n\n## Two\n\nb\n\nc\n\n# Three\n\nd\n"), outline = outlineOf(tree)
  assert.deepEqual(outline.map(({ level, title, blocks }) => [level, title, blocks]), [[1, "One", 4], [2, "Two", 2], [1, "Three", 1]])
  const found = find(tree, outline[1]!.at)
  assert.ok("at" in found && found.state === "same")
  assert.equal(tree.text.slice(spanOf(tree, found.at).from, spanOf(tree, found.at).to), "## Two\n\nb\n\nc")
})

const busy = (work: () => void) => { const start = process.cpuUsage(); work(); const { user, system } = process.cpuUsage(start); return (user + system) / 1000 }
test("the outline of a note with 400 headings and 800,000 characters doesn't hold the window up", { tags: ["docmodel.read-by-places"] }, () => {
  const part = (i: number) => `## Heading ${i}\n\n${Array.from({ length: 24 }, (_, k) => `Paragraph ${i}.${k} says something about the river, its delta and the dam above it.`).join("\n\n")}`, tree = parse(Array.from({ length: 400 }, (_, i) => part(i)).join("\n\n"))
  let outline: ReturnType<typeof outlineOf> = []
  assert.ok(tree.text.length > 700_000 && busy(() => { outline = outlineOf(tree) }) < 700)
  assert.equal(outline.length, 400)
})

test("links: short enough for a text, whole again, and the ones that Obsidian writes", { tags: ["docmodel.read-by-places"] }, () => {
  const tree = parse("First says why the coast of the delta retreats a little each year.\n\n会议记录：三角洲的泥沙被大坝拦住了三分之一。\n\nNamed here. ^limit\n"), units = unitsOf(tree).all, key = (path: string): FileKey | null => (path === "Notes/Delta" ? FILE : null)
  for (const { block } of units) {
    const place = placeOf(tree, FILE, spotOf([block])), link = linkTo(place)
    assert.deepEqual(fromLink(link, key), { place })
    assert.ok(link.length <= 81, `${link.length}: ${link}`)
    assert.doesNotMatch(link, /[\s()<>[\]]/, "it can stand in a Markdown link as it is")
  }
  assert.match(linkTo(placeOf(tree, FILE, spotOf([units[2]!.block]))), /^obsidian:\/\/orbit\?block=file:k7m2q9xd4p\/\^limit\*[0-9a-z]{8}$/)
  assert.deepEqual(fromLink("[[Notes/Delta#^limit|the limit]]", key), { place: `${FILE}/^limit` })
  assert.deepEqual(fromLink("[[Notes/Delta#Two parts]]", key), { place: FILE, heading: "Two parts" })
  assert.equal(fromLink("[[Elsewhere]]", key), null)
  const words = placeOf(tree, FILE, spotOf([units[0]!.block], false, { from: 6, to: 38 })), later = parse(tree.text.replace("First", "At first")), found = find(later, words)
  assert.ok("at" in found && later.text.slice(found.at.words!.from, found.at.words!.to) === tree.text.slice(6, 38))
  console.log("lengths:", units.map(({ block }) => linkTo(placeOf(tree, FILE, spotOf([block]))).length).join(", "), "words:", linkTo(words).length)
})
