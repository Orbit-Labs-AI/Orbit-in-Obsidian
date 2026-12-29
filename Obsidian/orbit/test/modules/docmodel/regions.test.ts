import assert from "node:assert/strict"
import test from "node:test"
import { parse } from "../../../src/shared/markdown/parser.ts"
import type { Guard } from "../../../src/modules/docmodel/types.ts"
import { placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import type { Place } from "../../../src/shared/markdown/place.ts"
import { unitsOf } from "../../../src/shared/markdown/units.ts"
import { AGENT, MemoryPages, notesOn, PATH, reading } from "./pages.ts"
import { FILE } from "../../shared/markdown/world.ts"

const TEXT = "# Decision\n\nWhy we ask.\n\n```orbit-decision\nid: 7\n```\n\nAfter it.\n"
const guard: Guard = { owner: "decision", use: "decision.update", *regions(tree) { for (const block of tree.roots) if (block.kind === "code" && block.info.startsWith("orbit-decision")) yield tree.locate(block) } }
function desk(raw = TEXT) {
  const host = new MemoryPages(), notes = notesOn(host, { guards: [guard] })
  host.files.set(PATH, raw)
  return { host, notes, pane: host.open(PATH) }
}

test("a region that a module writes: refused for everybody else with the operation to use, open to its owner, free around it", { tags: ["docmodel.managed-regions"] }, async () => {
  const { notes, pane } = desk(), { tree, version } = await reading(notes), at = (start: string) => placeOf(tree, FILE, spotOf([unitsOf(tree).all.find(unit => tree.text.slice(unit.from).startsWith(start))!.block]))
  for (const edit of [{ do: "remove", at: at("```") }, { do: "words", at: at("```"), find: "id: 7", text: "id: 8" }] as const) {
    const done = await notes.patch({ path: PATH, since: version, edits: [edit], by: AGENT, key: edit.do })
    assert.ok(!done.ok && done.refused[0]!.why === "managed" && done.refused[0]!.use === "decision.update")
  }
  const opens = await notes.patch({ path: PATH, since: version, edits: [{ do: "insert", at: at("Why we"), where: "after", text: "```js\nnever closed" }], by: AGENT, key: "open" })
  assert.ok(!opens.ok && opens.refused[0]!.why === "broken", "a fence above it that would swallow it")
  assert.equal(pane.text, TEXT)
  const free = { work: "upkeep", ask() {}, askFor() {} }, change = { ...free, path: PATH, by: AGENT, undo: "none" as const, make: (now: { text: string }) => [{ from: now.text.indexOf("7"), to: now.text.indexOf("7") + 1, insert: "8" }] }
  const other = await notes.write({ ...change, key: "a", module: "task" })
  assert.ok(!other.ok && other.refused[0]!.why === "managed")
  assert.ok((await notes.write({ ...change, key: "b", module: "decision" })).ok)
  assert.equal(pane.text, TEXT.replace("id: 7", "id: 8"))
  assert.equal(pane.steps, 0, "upkeep is no step of the person's undo")
  assert.ok((await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at: at("After it"), find: "it", text: "the vote" }], by: AGENT, key: "c" })).ok)
  assert.equal(pane.steps, 1)
  // Without since (and without ^id), a write is refused with fresh places & texts (exact match first), so one retry succeeds
  const blind = await notes.patch({ path: PATH, edits: [{ do: "words", at: at("Why we"), find: "ask", text: "check" }], by: AGENT, key: "blind" })
  assert.ok(!blind.ok && blind.refused[0]!.why === "unsure" && blind.version !== null)
  assert.equal(blind.refused[0]!.candidates?.[0]?.text, "Why we ask.")
  const retry = await notes.patch({ path: PATH, since: blind.version!, edits: [{ do: "words", at: blind.refused[0]!.candidates![0]!.at as Place, find: "ask", text: "check" }], by: AGENT, key: "blind-retry" })
  assert.ok(retry.ok && pane.text.includes("Why we check."))
})

test("Astra structure.mjs: unified verify blocks raw module writes and patch boundary probes from swallowing managed regions", { tags: ["docmodel.managed-regions"] }, async () => {
  const decision = "```orbit-decision\nlocked\n```", raw = `Start ^a\n\n${decision}\n\nFinish ^b\n`
  for (const [name, changes, why] of [
    ["inside", [{ from: raw.indexOf("locked"), to: raw.indexOf("locked") + 6, insert: "gone" }], "managed"],
    ["unclosed", [{ from: 0, to: 0, insert: "~~~\n" }], "broken"],
    ["balanced", [{ from: 0, to: 0, insert: "~~~\n" }, { from: raw.length, to: raw.length, insert: "~~~\n" }], "managed"],
  ] as const) {
    const { host, notes } = desk(raw)
    const r = await notes.write({ path: PATH, by: AGENT, key: name, module: "task", undo: "own step", work: name, ask() {}, askFor() {}, make: () => changes })
    assert.ok(!r.ok && r.refused[0]!.why === why, `${name}: ${JSON.stringify(r)}`)
    assert.equal(host.files.get(PATH)!, raw)
    assert.equal([...guard.regions(parse(host.files.get(PATH)!))].length, 1)
  }
  const probes = ["~~~", "```", "```js", "> [!NOTE]", "  - sub", "    - more", "| a | b |", "| - | - |", "$$", "%%", "---", "<div>", "# New", "    indented", "[^note]: start"]
  for (const text of probes) for (const op of ["replace", "insert", "words"] as const) {
    const { host, notes } = desk(raw), { tree, version } = await reading(notes), at = placeOf(tree, FILE, spotOf([unitsOf(tree).all[0]!.block]))
    const edit = op === "replace" ? { do: op, at, text } : op === "insert" ? { do: op, at, where: "after" as const, text } : { do: op, at, find: "Start ^a", text }
    const r = await notes.patch({ path: PATH, since: version, edits: [edit], by: AGENT, key: `${op}:${text}` })
    if (!r.ok) continue
    const t = parse(host.files.get(PATH)!)
    assert.equal([...guard.regions(t)].length, 1, `${op} ${text}`)
    assert.equal(t.issues.length, 0, `${op} ${text}`)
    assert.ok(host.files.get(PATH)!.includes(decision))
  }
})
