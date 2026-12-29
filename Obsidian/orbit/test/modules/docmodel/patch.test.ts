import assert from "node:assert/strict"
import test from "node:test"
import { parse } from "../../../src/shared/markdown/parser.ts"
import { minimalChange, type MarkdownTree } from "../../../src/shared/markdown/tree.ts"
import { checked, editsOutside, plan } from "../../../src/modules/docmodel/patch.ts"
import { proveInSource } from "../../../src/modules/docmodel/prove.ts"
import type { Edit, Guard, Where } from "../../../src/modules/docmodel/types.ts"
import { find, placeOf, spanOf, spotOf } from "../../../src/shared/markdown/place.ts"
import { readPage } from "../../../src/modules/docmodel/reading.ts"
import { rowFor, tableOf } from "../../../src/shared/markdown/table.ts"
import { apply } from "../../../src/shared/markdown/text.ts"
import { ownText, unitsOf } from "../../../src/shared/markdown/units.ts"
import { AGENT, MemoryPages, notesOn, PATH, reading } from "./pages.ts"
import { dice, FILE, newBlock, sentence, World } from "../../shared/markdown/world.ts"
import type { Dice } from "../../shared/markdown/world.ts"

const worlds = Number(process.env.WORLDS ?? 60), seed = Number(process.env.SEED ?? 1)
const words = (tree: MarkdownTree) => unitsOf(tree).all.map(({ block }) => `${block.kind} ${ownText(tree, block)}`)

export function randomEdit(d: Dice, tree: MarkdownTree): Edit {
  const units = unitsOf(tree).all, unit = d.pick(units), at = placeOf(tree, FILE, spotOf([unit.block], unit.block.kind === "heading" && d.chance(0.4)))
  const roll = d.next(), other = () => placeOf(tree, FILE, spotOf([d.pick(units).block]))
  if (roll < 0.25) return { do: "replace", at, text: unit.block.kind === "item" ? `- ${newBlock(d).split("\n")[0]!.replace(/^[-#>\d. |]+/, "")}` : newBlock(d) }
  if (roll < 0.35) return { do: "remove", at }
  if (roll < 0.6) { const text = ownText(tree, unit.block), from = d.below(text.length), find = text.slice(from, from + 1 + d.below(12)); return { do: "words", at, find: find.isWellFormed() ? find : text, text: d.pick(["", "new", "改过", "two\nlines"]) } }
  if (roll < 0.85) return { do: "insert", at, where: d.pick(["before", "after", "end"] satisfies Where[]), text: unit.block.kind === "item" && d.chance(0.6) ? "- another entry" : newBlock(d) }
  return { do: "move", at, to: other(), where: d.pick(["before", "after"] satisfies Where[]) }
}

test("an edit changes the block it names and no other, and the way back brings the old words back", { tags: ["docmodel.patch"] }, () => {
  const count: Record<string, number> = { applied: 0, everyByte: 0 }
  for (let run = 0; run < worlds * 20; run++) {
    const d = dice(seed * 6007 + run), { tree } = new World(d, 14), edit = randomEdit(d, tree), done = plan(tree, [edit], place => proveInSource(tree, place))
    if ("refused" in done) { const { why } = done.refused[0]; count[why] = (count[why] ?? 0) + 1; continue }
    const tell = () => `run ${run}: ${JSON.stringify(edit)}\n${JSON.stringify(tree.text)}\n${JSON.stringify(done.after.text)}\n${JSON.stringify(done.back)}`
    count.applied!++
    assert.equal(done.after.text, apply(tree.text, done.changes))
    assert.deepEqual(words(done.after), words(parse(done.after.text)), "the tree that was kept up to date is the tree of the text")

    const before = words(tree), after = words(done.after)
    let head = 0, tail = 0
    while (head < before.length && before[head] === after[head]) head++
    while (tail < before.length - head && tail < after.length - head && before.at(-1 - tail) === after.at(-1 - tail)) tail++
    if (edit.do === "words") assert.ok(before.length - head - tail <= 1, tell())
    if (edit.do === "insert") assert.equal(before.length - head - tail, 0, tell())
    if (edit.do === "remove") {
      const found = find(tree, edit.at)
      assert.ok("at" in found)
      const { from, to } = spanOf(tree, found.at), rest = unitsOf(tree).all.filter(unit => unit.from < from || unit.to > to).map(({ block }) => `${block.kind} ${ownText(tree, block)}`)
      assert.deepEqual(after, rest, tell())
    }

    const back = plan(done.after, done.back, place => proveInSource(done.after, place))
    assert.ok(!("refused" in back), `${JSON.stringify("refused" in back && back.refused)} ${tell()}`)
    assert.deepEqual(words(back.after), before, tell())
    if (back.after.text === tree.text) count.everyByte!++
  }
  console.log("edits on random notes:", JSON.stringify(count))
  assert.ok(count.applied! > worlds * 10)
})

test("several edits at once, also side by side: each does its own, and the way back leads back", { tags: ["docmodel.patch"] }, () => {
  const count: Record<string, number> = {}, add = (key: string) => { count[key] = (count[key] ?? 0) + 1 }, sources = (tree: MarkdownTree) => unitsOf(tree).all.map(({ block }) => tree.source(block).replace(/^\d+/, "the number that stands there"))
  for (let run = 0; run < worlds * 20; run++) {
    const d = dice(seed * 104729 + run), { tree } = new World(d, 6), units = unitsOf(tree).all, first = d.pick(units)
    const near = () => (d.chance(0.6) ? units[Math.max(0, Math.min(units.length - 1, first.index + d.below(3) - 1))]! : d.pick(units)), at = () => placeOf(tree, FILE, spotOf([near().block]))
    const edits = Array.from({ length: 2 + d.below(2) }, (): Edit => {
      const { block } = near(), here = placeOf(tree, FILE, spotOf([block])), text = `${block.kind === "item" ? "- " : ""}${sentence(d)}`
      return d.pick<Edit>([{ do: "words", at: here, find: tree.source(block).slice(-5).trim(), text: "newly" }, { do: "insert", at: here, where: d.pick(["before", "after"]), text }, { do: "remove", at: here }, { do: "replace", at: here, text }, { do: "move", at: here, to: at(), where: "after" }])
    })
    const made = plan(tree, edits, place => proveInSource(tree, place))
    if ("refused" in made) { add(made.refused[0]!.why); continue }
    const back = plan(made.after, made.back, place => proveInSource(made.after, place))
    assert.ok(!("refused" in back), `run ${run}: ${JSON.stringify(edits)}`)
    assert.deepEqual(sources(back.after), sources(tree), `run ${run}`)
    add("applied")
  }
  console.log("groups of edits:", JSON.stringify(count))
  assert.ok(count.applied! > worlds * 8)
  const tree = parse("The dam holds 120 tonnes.\n\n- [ ] call Anna\n"), at = placeOf(tree, FILE, spotOf([tree.roots[0]!]))
  const made = plan(tree, [{ do: "words", at, find: "120", text: "118" }, { do: "insert", at, where: "after", text: "Checked." }, { do: "insert", at, where: "before", text: "Look:" }], place => proveInSource(tree, place))
  assert.ok(!("refused" in made))
  assert.equal(made.after.text, "Look:\n\nThe dam holds 118 tonnes.\n\nChecked.\n\n- [ ] call Anna\n")
})

test("words are changed inside one block, never across the end of it", { tags: ["docmodel.patch"] }, () => {
  const tree = parse("- river delta\n- dam sediment\n"), all = placeOf(tree, FILE, spotOf([tree.roots[0]!])), change = (words: string) => plan(tree, [{ do: "words", at: all, find: words, text: "coast" }], place => proveInSource(tree, place))
  const across = change("delta\n- dam"), inside = change("dam")
  assert.ok("refused" in across && across.refused[0]!.why === "words")
  assert.ok(!("refused" in inside) && inside.after.text === "- river delta\n- coast sediment\n")
})

test("a number is changed inside words that were selected, although it stands again beside them", { tags: ["docmodel.patch"] }, () => {
  const tree = parse("Rent is 40, food is 40. ^budget\n"), at = placeOf(tree, FILE, spotOf([tree.roots[0]!], false, { from: 0, to: 10 }))
  const made = plan(tree, [{ do: "words", at, find: "40", text: "45" }], place => proveInSource(tree, place))
  assert.ok(!("refused" in made))
  assert.equal(made.after.text, "Rent is 45, food is 40. ^budget\n")
  const all = plan(tree, [{ do: "words", at: placeOf(tree, FILE, spotOf([tree.roots[0]!])), find: "40", text: "45" }], place => proveInSource(tree, place))
  assert.ok("refused" in all && all.refused[0]!.why === "words", "in the whole block it stands twice")
})

test("nothing enters above the properties, where they would stop being properties", { tags: ["docmodel.patch"] }, () => {
  const tree = parse("---\ntitle: a\n---\n\nRiver delta.\n\nDam.\n"), at = (index: number) => placeOf(tree, FILE, spotOf([tree.roots[index]!]))
  for (const edit of [{ do: "insert", at: at(0), where: "before", text: "Coast." }, { do: "move", at: at(2), to: at(0), where: "before" }] as const) {
    const done = plan(tree, [edit], place => proveInSource(tree, place))
    assert.ok("refused" in done && done.refused[0]!.why === "spills", edit.do)
  }
})

test("blocker 2: ^id replace, remove, move with since and undo work; duplicate ^id is refused everywhere", { tags: ["docmodel.patch"] }, async () => {
  const raw = "# Tasks\n\n- [ ] Clean up polling timers ^orbit-t102\n- [ ] Other item\n\n> Quote body\n"
  const host = new MemoryPages(), notes = notesOn(host)
  host.files.set(PATH, raw)
  const { tree, version } = await reading(notes), item = unitsOf(tree).all[1]!.block, at = placeOf(tree, FILE, spotOf([item]))
  const rep = await notes.patch({ path: PATH, since: version, edits: [{ do: "replace", at, text: "- [x] Clean up polling timers ^orbit-t102" }], by: AGENT, key: "r1" })
  assert.ok(rep.ok, JSON.stringify(rep))
  const undoRep = await notes.patch({ path: PATH, since: rep.version, edits: rep.back, by: AGENT, key: "r1-back" })
  assert.ok(undoRep.ok && host.files.get(PATH)! === raw)
  const quoteP = unitsOf(tree).all.at(-1)!.block
  const mv = await notes.patch({ path: PATH, since: undoRep.version, edits: [{ do: "move", at, to: placeOf(tree, FILE, spotOf([quoteP])), where: "after" }], by: AGENT, key: "m1" })
  assert.ok(mv.ok, JSON.stringify(mv))
  const undoMv = await notes.patch({ path: PATH, since: mv.version, edits: mv.back, by: AGENT, key: "m1-back" })
  assert.ok(undoMv.ok, JSON.stringify(undoMv))
  const rm = await notes.patch({ path: PATH, since: undoMv.version, edits: [{ do: "remove", at }], by: AGENT, key: "rm1" })
  assert.ok(rm.ok, JSON.stringify(rm))
  assert.ok(!host.files.get(PATH)!.includes("^orbit-t102"))
  const undoRm = await notes.patch({ path: PATH, since: rm.version, edits: rm.back, by: AGENT, key: "rm1-back" })
  assert.ok(undoRm.ok && host.files.get(PATH)!.includes("^orbit-t102"))
  // Duplicate ^id refused across insert, replace, words, quote container, and next-line ^id
  const t2 = parse("First block.\n\n^dup1\n\nSecond block.\n"), u = unitsOf(t2).all
  for (const edit of [
    { do: "insert" as const, at: placeOf(t2, FILE, spotOf([u[1]!.block])), where: "after" as const, text: "New ^dup1" },
    { do: "insert" as const, at: placeOf(t2, FILE, spotOf([u[1]!.block])), where: "after" as const, text: "> Quoted ^dup1" },
    { do: "replace" as const, at: placeOf(t2, FILE, spotOf([u[1]!.block])), text: "Second ^dup1" },
    { do: "words" as const, at: placeOf(t2, FILE, spotOf([u[1]!.block])), find: "Second block.", text: "Second block. ^dup1" },
  ]) {
    const res = plan(t2, [edit], p => proveInSource(t2, p))
    assert.ok("refused" in res && res.refused[0]!.why === "broken", JSON.stringify(edit))
  }
})

test("repaired parser: inserting after a list item with a col-0 formula stays outside the formula", { tags: ["docmodel.patch"] }, () => {
  const tree = parse("- item\n  $$\n  a + b = 1\n$$\n\nAfter.\n")
  const item = unitsOf(tree).all[0]!.block, at = placeOf(tree, FILE, spotOf([item]))
  const done = plan(tree, [{ do: "insert", at, where: "after", text: "- next item" }], p => proveInSource(tree, p))
  assert.ok(!("refused" in done), JSON.stringify(done))
  assert.ok(done.after.text.includes("$$\n- next item"))
  const back = plan(done.after, done.back, p => proveInSource(done.after, p))
  assert.ok(!("refused" in back) && back.after.text === tree.text)
})

test("removing or inserting beside a quote keeps outer blocks outside the quote", { tags: ["docmodel.patch"] }, () => {
  for (const [raw, idx] of [["---\ntitle: a\n---\n\n> World.\n", 0], ["Hello.\n\n> World.\n", 0], ["> World.\n\nBeta.\n", 1], ["> One.\n\nMid.\n\n> Two.\n", 1]] as const) {
    const tree = parse(raw), done = plan(tree, [{ do: "remove", at: placeOf(tree, FILE, spotOf([tree.roots[idx]!])) }], p => proveInSource(tree, p))
    assert.ok(!("refused" in done), raw)
    const back = plan(done.after, done.back, p => proveInSource(done.after, p))
    assert.ok(!("refused" in back) && back.after.text === raw, raw)
  }
})

test("the last thing inside an item goes alone, an empty list goes with its last item", { tags: ["docmodel.patch"] }, () => {
  const cases = [["- [x]\n  - only\n- next\n", "- only", "- [x]\n- next\n"], ["- a\n  - only\n", "- only", "- a\n"], ["Before.\n\n- only\n\nAfter.\n", "- only", "Before.\n\nAfter.\n"], ["> [!note] T\n> only\n\nAfter.\n", "only", "> [!note] T\n\nAfter.\n"]] as const
  for (const [text, start, wanted] of cases) {
    const tree = parse(text), unit = unitsOf(tree).all.find(unit => tree.text.slice(unit.from).startsWith(start))!
    const done = plan(tree, [{ do: "remove", at: placeOf(tree, FILE, spotOf([unit.block])) }], place => proveInSource(tree, place))
    assert.ok(!("refused" in done), JSON.stringify(done))
    assert.equal(done.after.text, wanted)
    const back = plan(done.after, done.back, place => proveInSource(done.after, place))
    assert.ok(!("refused" in back) && back.after.text === text, JSON.stringify(back))
  }
})

test("inserting and undoing the first row preserves the table separator and its alignment", { tags: ["docmodel.patch", "docmodel.insert"] }, () => {
  for (const prefix of ["", "> "]) {
    const head = `${prefix}| Name | Count |\n${prefix}| :--- | ---: |`, rest = "\n\nOutside.\n"
    const tree = parse(head + rest), table = [...tree.blocks()].find(block => block.kind === "table")!, at = placeOf(tree, FILE, spotOf([table]))
    const add = plan(tree, [{ do: "insert", at, where: "end", text: "| Knot | 7 |" }], place => proveInSource(tree, place))
    assert.ok(!("refused" in add))
    assert.equal(add.after.text, head + "\n" + prefix + "| Knot | 7 |" + rest)
    const back = plan(add.after, add.back, place => proveInSource(add.after, place))
    assert.ok(!("refused" in back))
    assert.equal(back.after.text, tree.text)
  }
})

test("tables: row insertion, whole-table words, cell edits by column name, column shift tracking, and duplicate column refusal", { tags: ["docmodel.patch"] }, async () => {
  const qt = parse("Before.\n\n> | Name | What | State |\n> | --- | --- | --- |\n> | Anna | a \\| b | open |\n\nAfter.\n")
  const tbl0 = [...qt.blocks()].find(({ kind }) => kind === "table")!, now0 = tableOf(qt, tbl0)!
  const rowLine = rowFor(now0, { State: "done", Name: "Bo", What: "x | y\nz" }), tblPlace = placeOf(qt, FILE, spotOf([tbl0]))
  const ins = plan(qt, [{ do: "insert", at: tblPlace, where: "end", text: rowLine }], p => proveInSource(qt, p))
  assert.ok(!("refused" in ins) && ins.after.text.includes("> | Bo | x \\| y<br>z | done |"))
  const half = plan(qt, [{ do: "insert", at: tblPlace, where: "end", text: "| Bo | open" }], p => proveInSource(qt, p))
  assert.ok("refused" in half && half.refused[0]!.why === "spills")

  const raw = "# Metrics\n\n| ID | Host | State |\n| --- | --- | --- |\n| M-01 | OK | OK |\n| M-02 | studio | WARN |\n"
  const tree = parse(raw), page = readPage(tree, { budget: 4000 })
  const wEdit = plan(tree, [{ do: "words", at: page.blocks[1]!.at, find: "| M-02 | studio | WARN |", text: "| M-02 | studio | OK |" }], p => proveInSource(tree, p))
  assert.ok(!("refused" in wEdit) && wEdit.after.text.includes("| M-02 | studio | OK |"))
  const wBack = plan(wEdit.after, wEdit.back, p => proveInSource(wEdit.after, p))
  assert.ok(!("refused" in wBack) && wBack.after.text === raw)

  const tbl = [...tree.blocks()].find(b => b.kind === "table")!, row1 = tbl.children[1]!, col2 = row1.children[2]!
  const cellPlace = placeOf(tree, FILE, spotOf([col2]))
  assert.match(cellPlace, /:@State\*[0-9a-z]{8}$/)
  const repCell = plan(tree, [{ do: "replace", at: cellPlace, text: "FAIL" }], p => proveInSource(tree, p))
  assert.ok(!("refused" in repCell) && repCell.after.text.includes("| M-01 | OK | FAIL |"))
  const repBack = plan(repCell.after, repCell.back, p => proveInSource(repCell.after, p))
  assert.ok(!("refused" in repBack) && repBack.after.text === raw)
  const wordsCell = plan(tree, [{ do: "words", at: cellPlace, find: "OK", text: "PASS" }], p => proveInSource(tree, p))
  assert.ok(!("refused" in wordsCell) && wordsCell.after.text.includes("| M-01 | OK | PASS |"))
  const wordsBack = plan(wordsCell.after, wordsCell.back, p => proveInSource(wordsCell.after, p))
  assert.ok(!("refused" in wordsBack) && wordsBack.after.text === raw)
  for (const bad of [
    { do: "replace" as const, at: cellPlace, text: "A | B" },
    { do: "replace" as const, at: cellPlace, text: "A\nB" },
    { do: "words" as const, at: cellPlace, find: "OK", text: "A | B" },
    { do: "remove" as const, at: cellPlace },
    { do: "insert" as const, at: cellPlace, where: "after" as const, text: "X" },
  ]) {
    const res = plan(tree, [bad], p => proveInSource(tree, p))
    assert.ok("refused" in res && res.refused[0]!.why === "spills", JSON.stringify(bad))
  }

  const dup = parse("| Name | Score | Score |\n| --- | --- | --- |\n| Bill | 1 | 2 |\n")
  const dupCell = unitsOf(dup).all[1]!.block.children[1]!
  const dupRes = plan(dup, [{ do: "replace", at: placeOf(dup, FILE, spotOf([dupCell])), text: "9" }], p => proveInSource(dup, p))
  assert.ok("refused" in dupRes && dupRes.refused[0]!.why === "unsure")

  // Astra targets.mjs #2: inserting column before Paid tracks Sent by column name, never slips to Paid
  const shiftRaw = "| Name | Paid | Sent |\n| --- | --- | --- |\n| Bill | no | no |\n"
  const host = new MemoryPages(), notes = notesOn(host)
  host.files.set(PATH, shiftRaw)
  const pane = host.open(PATH), { tree: st, version } = await reading(notes)
  const sent = unitsOf(st).all.at(-1)!.block.children[2]!, sentAt = placeOf(st, FILE, spotOf([sent]))
  pane.type([
    { from: shiftRaw.indexOf("Paid"), insert: "New | " },
    { from: shiftRaw.indexOf("---"), insert: "--- | " },
    { from: shiftRaw.indexOf("no"), insert: "no | " },
  ].map(change => ({ to: change.from, ...change })))
  const patched = await notes.patch({ path: PATH, since: version, edits: [{ do: "replace", at: sentAt, text: "yes" }], by: AGENT, key: "sent-yes" })
  assert.ok(patched.ok, JSON.stringify(patched))
  assert.equal(host.files.get(PATH)!, "| Name | New | Paid | Sent |\n| --- | --- | --- | --- |\n| Bill | no | no | yes |\n")

  // Type check: a showing find() cannot be passed to plan()
  // @ts-expect-error showing Found must never be accepted by plan()
  if (false) plan(tree, [], p => find(tree, p))
})

test("Astra targets.mjs #3: words never looks beyond the named block's surviving span after paragraphs join", { tags: ["docmodel.patch"] }, async () => {
  const raw = "Alice due\n\nBob due\n", host = new MemoryPages(), notes = notesOn(host)
  host.files.set(PATH, raw)
  const pane = host.open(PATH), { tree, version } = await reading(notes)
  const aliceAt = placeOf(tree, FILE, spotOf([unitsOf(tree).all[0]!.block]))
  pane.type({ from: 6, to: 9, insert: "paid" })
  pane.type({ from: 10, to: 12, insert: " " })
  const res = await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at: aliceAt, find: "due", text: "CANCELLED" }], by: AGENT, key: "join-words" })
  assert.ok(!res.ok && res.refused[0]!.why === "words")
  assert.ok(pane.text === "Alice paid Bob due\n")
  const ok = await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at: aliceAt, find: "Alice", text: "Ann" }], by: AGENT, key: "join-own" })
  assert.ok(ok.ok)
  assert.equal(pane.text, "Ann paid Bob due\n")
})

test("split block with inserted middle block and empty/erased cell with swapped headers are refused as unsure; swapped twins are told apart", { tags: ["docmodel.patch"] }, async () => {
  // 1. Splitting a block and inserting a new block in between never lets words overwrite the middle block
  {
    const host = new MemoryPages(), notes = notesOn(host)
    host.files.set(PATH, "Alice river delta\n")
    const pane = host.open(PATH), { tree, version } = await reading(notes)
    const at = placeOf(tree, FILE, spotOf([unitsOf(tree).all[0]!.block]))
    pane.type({ from: 6, to: 6, insert: "\n\n" })
    const mid = pane.text.indexOf("river")
    pane.type({ from: mid, to: mid, insert: "Bob delta\n\n" })
    const tail = pane.text.lastIndexOf("delta")
    pane.type({ from: tail, to: tail + 5, insert: "calm" })
    const res = await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at, find: "delta", text: "WRONG" }], by: AGENT, key: "split-mid" })
    assert.ok(!res.ok && res.refused[0]!.why === "unsure" && (res.refused[0]!.candidates?.length ?? 0) >= 2)
    assert.equal(pane.text, "Alice \n\nBob delta\n\nriver calm\n")
  }
  // 2. Empty or erased cell followed by swapped headers is refused; inserting a column before an empty cell still tracks it
  for (const erased of [false, true]) {
    const raw = erased ? "| Name | Paid | Sent |\n| --- | --- | --- |\n| Bill | no | yes |\n" : "| Name | Paid | Sent |\n| --- | --- | --- |\n| Bill | no |  |\n"
    const host = new MemoryPages(), notes = notesOn(host)
    host.files.set(PATH, raw)
    const pane = host.open(PATH), { tree, version } = await reading(notes)
    const sent = unitsOf(tree).all.at(-1)!.block.children[2]!, at = placeOf(tree, FILE, spotOf([sent]))
    if (erased) { const y = pane.text.indexOf("yes"); pane.type({ from: y, to: y + 3, insert: "" }) }
    pane.type({ from: 0, to: pane.text.indexOf("\n"), insert: "| Name | Sent | Paid |" })
    const res = await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at, find: "no", text: "WRONG" }], by: AGENT, key: `swap-${erased}` })
    assert.ok(!res.ok && res.refused[0]!.why === "unsure", String(erased))
    assert.ok(!pane.text.includes("WRONG"))
  }
  {
    const raw = "| Name | Paid | Sent |\n| --- | --- | --- |\n| Bill | no |  |\n"
    const host = new MemoryPages(), notes = notesOn(host)
    host.files.set(PATH, raw)
    const pane = host.open(PATH), { tree, version } = await reading(notes)
    const sent = unitsOf(tree).all.at(-1)!.block.children[2]!, at = placeOf(tree, FILE, spotOf([sent]))
    pane.type([
      { from: raw.indexOf("Paid"), insert: "New | " },
      { from: raw.indexOf("---"), insert: "--- | " },
      { from: raw.indexOf("no"), insert: "no | " },
    ].map(change => ({ to: change.from, ...change })))
    const res = await notes.patch({ path: PATH, since: version, edits: [{ do: "replace", at, text: "yes" }], by: AGENT, key: "shift-empty" })
    const afterTree = (await reading(notes)).tree, afterTbl = tableOf(afterTree, afterTree.roots[0]!)!
    assert.ok(res.ok)
    assert.deepEqual(afterTbl.rows[0], ["Bill", "no", "no", "yes"])
  }
  // 3. Same-text twin swap or delete-then-retype in an open note is caught even though the version hash repeats
  {
    const raw = "Twin paragraph.\n\nTwin paragraph.\n\nTail.\n"
    const host = new MemoryPages(), notes = notesOn(host)
    host.files.set(PATH, raw)
    const pane = host.open(PATH), { tree, version } = await reading(notes)
    const firstTwin = placeOf(tree, FILE, spotOf([unitsOf(tree).all[0]!.block]))
    // Swap twin 2 before twin 1 (text hash repeats)
    pane.type([{ from: 0, to: 0, insert: "Twin paragraph.\n\n" }, { from: 17, to: 34, insert: "" }])
    notes.rested(PATH)
    const { version: later } = await reading(notes)
    assert.notEqual(later, version, "the same text at another moment")
    for (const [since, from] of [[version, 17], [later, 0]] as const) {
      const res = await notes.patch({ path: PATH, since, edits: [{ do: "remove", at: firstTwin }], by: AGENT, dryRun: true })
      assert.ok(res.ok, JSON.stringify(res))
      assert.equal(res.changes[0]!.from, from, "each reader means the one that was first when he read")
    }
  }
  {
    const raw = "Owner: Bo\n\nTail.\n"
    const host = new MemoryPages(), notes = notesOn(host)
    host.files.set(PATH, raw)
    const pane = host.open(PATH), { tree, version } = await reading(notes)
    const ownerAt = placeOf(tree, FILE, spotOf([unitsOf(tree).all[0]!.block]))
    pane.type({ from: 0, to: 11, insert: "" })
    pane.type({ from: 0, to: 0, insert: "Owner: Bo\n\n" })
    notes.rested(PATH)
    const res = await notes.patch({ path: PATH, since: version, edits: [{ do: "replace", at: ownerAt, text: "Owner: Chen" }], by: AGENT, key: "retype-same" })
    assert.ok(!res.ok && res.refused[0]!.why === "gone" && res.refused[0]!.candidates![0]!.text === "Owner: Bo")
    assert.equal(pane.text, raw)
  }
  // 4. Prepending a copied line directly onto a block (joined with \n) keeps core strictly on the original block
  {
    const raw = "First export!\n"
    const host = new MemoryPages(), notes = notesOn(host)
    host.files.set(PATH, raw)
    const pane = host.open(PATH), { tree, version } = await reading(notes)
    const at = placeOf(tree, FILE, spotOf([unitsOf(tree).all[0]!.block]))
    pane.type([
      { from: 0, to: 0, insert: "First export!\n" },
      { from: 12, to: 13, insert: " done" },
    ])
    const res = await notes.patch({ path: PATH, since: version, edits: [{ do: "words", at, find: "export!", text: "WRONG" }], by: AGENT, key: "prepend-copy" })
    assert.ok(!res.ok && res.refused[0]!.why === "words")
    assert.equal(pane.text, "First export!\nFirst export done\n")
  }
})

/** What stands in the note for a text that was given: only line ends and the blank lines around it may differ. */
const given = (text: string) => text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").replace(/(?:\n[ \t]*)+$/, "")
const blocksIn = (text: string) => { const tree = parse(text); return unitsOf(tree).all.map(({ block }) => `${block.kind} ${tree.source(block)}`) }

test("what is given is written as it was given: no number, no sign and no space is changed", { tags: ["docmodel.patch"] }, async () => {
  const notes = { list: "1. Anna rows\n2. Boats pay\n3. Cranes wait\n", quote: "> 1. Anna rows\n> 2. Boats pay\n> 3. Cranes wait\n", paragraph: "Before.\n\nBoats pay\n\nAfter.\n" }
  const texts = [
    "10 boats pay", "2026 was a good year", "2026. was a good year", "On the\n3. of May they pay", "10) boats", "7. Boats pay", "07. Boats pay", "1. Boats pay", "- 12 boats pay", "10. 10 boats pay\n11. 11 cranes wait",
    "３. 船费", "三、船费", "12 艘船付费", "１２ boats", "0.5 % of 1,000", "\u3000\u3000船费 10 元\u3000", "Boats pay  ", "Boats\u00a0pay\u00a0", "Boats pay \\", "\r\n\r\n10 boats\r\npay\r\n",
  ]
  for (const [name, raw] of Object.entries(notes)) for (const text of texts) for (const isOpen of [true, false]) {
    const host = new MemoryPages(), desk = notesOn(host), tell = `${name}: ${JSON.stringify(text)}`
    host.files.set(PATH, raw)
    const pane = isOpen ? host.open(PATH) : null, { tree, version } = await reading(desk), unit = unitsOf(tree).all[1]!.block
    const done = await desk.patch({ path: PATH, since: version, edits: [{ do: "replace", at: placeOf(tree, FILE, spotOf([unit])), text }], by: AGENT })
    if (text.startsWith("0.5") && name !== "paragraph") {
      assert.ok(!done.ok && host.files.get(PATH) === raw, `${tell} would become a part of the item above`)
      continue
    }
    assert.ok(done.ok, `${tell} ${JSON.stringify(done)}`)
    const now = host.files.get(PATH)!, prefix = name === "quote" ? "> " : "", all = blocksIn(now), wanted = blocksIn(given(text))
    assert.ok(now.includes(given(text).replaceAll("\n", "\n" + prefix)), `${tell} ${JSON.stringify(now)}`)
    assert.deepEqual(all.slice(1, 1 + wanted.length), wanted, tell)
    assert.deepEqual([all[0], all.at(-1), all.length], [blocksIn(raw)[0], blocksIn(raw)[2], wanted.length + 2], tell)
    if (pane) { pane.undo(); assert.equal(pane.text, raw, tell); continue }
    const back = await desk.patch({ path: PATH, since: done.version, edits: done.back, by: AGENT })
    assert.ok(back.ok, tell)
    assert.deepEqual(blocksIn(host.files.get(PATH)!), blocksIn(raw), tell)
    if (/^\d+\. [^\n]*$/.test(text) || name === "paragraph") assert.equal(host.files.get(PATH), raw, tell)
  }
})

test("words that were selected are replaced as given, with their spaces, also inside an item and a cell", { tags: ["docmodel.patch"] }, () => {
  for (const [raw, index, was, text] of [["2. Pay 40 boats now\n", 0, "40 ", "10 "], ["2. Pay 40 boats now\n", 0, " 40", " 7."], ["2. Pay 40 boats now\n", 0, "40", "2026. "], ["| a | b |\n| --- | --- |\n| Pay 40 boats | x |\n", 1, "40 ", "10 "]] as const) {
    const tree = parse(raw), unit = unitsOf(tree).all[index]!.block, block = unit.kind === "row" ? unit.children[0]! : unit, from = raw.indexOf(was)
    const at = placeOf(tree, FILE, spotOf([block], false, { from, to: from + was.length })), done = plan(tree, [{ do: "replace", at, text }], place => proveInSource(tree, place))
    assert.ok(!("refused" in done), JSON.stringify([raw, was, done]))
    assert.equal(done.after.text, raw.replace(was, text))
    const back = plan(done.after, done.back, place => proveInSource(done.after, place))
    assert.ok(!("refused" in back) && back.after.text === raw, JSON.stringify([raw, was, back]))
  }
})

test("a cell gets its words as given, and what a table would take from them is refused", { tags: ["docmodel.patch"] }, () => {
  const raw = "| a | b |\n| --- | --- |\n| 2. x | y |\n", tree = parse(raw), at = placeOf(tree, FILE, spotOf([unitsOf(tree).all[1]!.block.children[0]!]))
  const put = (text: string) => plan(tree, [{ do: "replace", at, text }], place => proveInSource(tree, place))
  for (const text of ["10 boats", "2026. was good", "10) boats", "三、船", " 40 \r\n"]) { const done = put(text); assert.ok(!("refused" in done) && done.after.text === raw.replace("2. x", text.trim()), text) }
  for (const text of ["\u300040", "40\u00a0", "4 | 0", "4\r0"]) assert.ok("refused" in put(text), JSON.stringify(text))
})

test("read again, every block is the text that was given, in random notes", { tags: ["docmodel.patch"] }, () => {
  const starts = ["", "", "10 ", "2. ", "2026. ", "10) ", "- ", "- 3 ", "三、", "３. ", "\u3000", "007 "], ends = ["", "", "  ", "\u3000", " 5.", "\n", "\r\n\r\n", "\n12. of May", "\r\n\r\n4 more"]
  let applied = 0
  for (let run = 0; run < worlds * 20; run++) {
    const d = dice(seed * 7919 + run), { tree } = new World(d, 10), unit = d.pick(unitsOf(tree).all).block, at = placeOf(tree, FILE, spotOf([unit])), text = d.pick(starts) + sentence(d) + d.pick(ends)
    const edit = d.pick<Edit>([{ do: "replace", at, text }, { do: "insert", at, where: d.pick(["before", "after", "end"] satisfies Where[]), text }]), done = plan(tree, [edit], place => proveInSource(tree, place))
    if ("refused" in done) continue
    applied++
    const { from, insert } = done.changes[0]!, wanted = blocksIn(given(text)), tell = `run ${run}: ${JSON.stringify(edit)}\n${JSON.stringify(tree.text)}\n${JSON.stringify(done.after.text)}`
    const again = parse(done.after.text), landed = unitsOf(again).all.filter(({ from: at, to }) => at >= from && to <= from + insert.length).map(({ block }) => `${block.kind} ${again.source(block)}`)
    assert.deepEqual(landed, wanted, tell)
  }
  console.log("texts read again:", applied)
  assert.ok(applied > worlds * 10)
})

test("multi-edit patches removing or replacing frontmatter always produce an applicable way back", { tags: ["docmodel.patch"] }, () => {
  const src = "---\ntitle: plan\nowner: Anna\n---\n\n- First item\n- Second item\n\nParagraph body.\n"
  const tree = parse(src)
  const [props, list, para] = tree.roots
  const edits: Edit[] = [
    { do: "remove", at: placeOf(tree, FILE, spotOf([props!])) },
    { do: "replace", at: placeOf(tree, FILE, spotOf([list!.children[0]!])), text: "- Updated item" },
    { do: "remove", at: placeOf(tree, FILE, spotOf([para!])) },
  ]
  const made = plan(tree, edits, place => proveInSource(tree, place))
  assert.ok(!("refused" in made), "multi-edit removing frontmatter should plan cleanly")
  assert.ok(!made.after.text.startsWith("\n"), "loose removal at offset 0 must not leave a leading blank line")
  const back = plan(made.after, made.back, place => proveInSource(made.after, place))
  assert.ok(!("refused" in back), "wayBack must apply cleanly to restore frontmatter")
  assert.equal(back.after.roots[0]?.kind, "properties")
  assert.deepEqual(words(back.after), words(tree))
})

test("whatever may be written into a note can be said as edits that lead to the same blocks", { tags: ["docmodel.managed-regions"] }, () => {
  let said = 0
  for (let run = 0; run < worlds * 20; run++) {
    const d = dice(seed * 9173 + run), { tree } = new World(d, 10), { from, to } = d.pick(unitsOf(tree).all), at = from + d.below(Math.max(1, to - from)), line = tree.text.indexOf("\n", at) + 1 || tree.text.length
    const changes = d.pick([
      [{ from: at, to: Math.min(to, at + d.below(8)), insert: d.pick(["neu", "7", ""]) }], [{ from: line, to: line, insert: d.pick(["- one more\n", "\nA new paragraph.\n\n"]) }],
      [{ from, to, insert: sentence(d) }], [{ from, to: from + 1, insert: "Q" }, { from: Math.max(from + 1, to - 1), to, insert: "Z" }],
    ]), wanted = checked(tree, changes, [])
    if ("refused" in wanted || wanted.after.text === tree.text) continue
    const edits = editsOutside(tree, changes, []), tell = `run ${run}: ${JSON.stringify(changes)}\n${JSON.stringify(tree.text)}`
    assert.ok(edits?.length, tell)
    const done = plan(tree, edits, place => proveInSource(tree, place))
    assert.ok(!("refused" in done), tell)
    assert.deepEqual(blocksIn(done.after.text), blocksIn(wanted.after.text), tell)
    said++
  }
  console.log("changes said as edits:", said)
  assert.ok(said > worlds * 10)
})

test("checked raw change merging two touched blocks succeeds and editsOutside splits around unchanged protected regions", { tags: ["docmodel.managed-regions", "docmodel.patch"] }, () => {
  const before = "# Plan\n\nAdded intro.\n\nAlpha line.\nBeta line.\nTail line.\n"
  const after = "# Plan\n\nAlpha line.\nBeta line.\n"
  const tree = parse(before)
  const merged = checked(tree, [minimalChange(before, after)], [])
  assert.ok(!("refused" in merged))
  assert.equal(merged.after.text, after)

  const guard: Guard = {
    owner: "decision",
    use: "decision.update",
    *regions(t) {
      for (const root of t.roots) if (root.kind === "code" && root.info.startsWith("orbit-decision")) yield t.locate(root)
    },
  }
  const guarded = "# Plan\n\nIntro now.\n\n```orbit-decision\nid: 7\n```\n\nTail now.\n"
  const gTree = parse(guarded)
  const c1 = { from: guarded.indexOf("Intro now."), to: guarded.indexOf("Intro now.") + "Intro now.".length, insert: "Intro old.\n\nAdded." }
  const c2 = { from: guarded.indexOf("Tail now."), to: guarded.indexOf("Tail now.") + "Tail now.".length, insert: "Tail old." }
  const verified = checked(gTree, [c1, c2], [guard])
  assert.ok(!("refused" in verified))
  const edits = editsOutside(gTree, [c1, c2], [], [guard])
  assert.ok(edits && edits.length === 2)
  const planned = plan(gTree, edits, place => proveInSource(gTree, place), [guard])
  assert.ok(!("refused" in planned))
  assert.equal(planned.after.text, verified.after.text)
  const back = plan(planned.after, planned.back, place => proveInSource(planned.after, place), [guard])
  assert.ok(!("refused" in back))
  assert.deepEqual(words(back.after), words(gTree))

  const wsTree = parse("# Plan\n\nBody.")
  const wsEdits = editsOutside(wsTree, [{ from: wsTree.text.length, to: wsTree.text.length, insert: "\n" }], [], [guard])
  assert.ok(wsEdits && wsEdits.length === 1)
  const wsPlan = plan(wsTree, wsEdits, place => proveInSource(wsTree, place), [guard])
  assert.ok(!("refused" in wsPlan))

  const leadTree = parse("\n# Old\n")
  const leadPlan = plan(leadTree, [{ do: "replace", at: placeOf(leadTree, FILE, spotOf([leadTree.roots[0]!])), text: "---\ntitle: A\n---\n\n# New" }], place => proveInSource(leadTree, place))
  assert.ok(!("refused" in leadPlan))
  assert.equal(leadPlan.after.roots[0]?.kind, "properties")
})
