import assert from "node:assert/strict"
import test from "node:test"
import { parse } from "../../../src/shared/markdown/parser.ts"
import { Edits } from "../../../src/shared/markdown/edits.ts"
import { find, follow, Moves, placeOf, spotOf } from "../../../src/shared/markdown/place.ts"
import { cellByColumn, columnOf, rowFor, tableOf } from "../../../src/shared/markdown/table.ts"
import { apply } from "../../../src/shared/markdown/text.ts"
import { unitsOf } from "../../../src/shared/markdown/units.ts"
import { FILE } from "./world.ts"

test("tableOf and rowFor: cells by column name, bars and line breaks escaped, unknown or duplicate columns refused", () => {
  const tree = parse("Before.\n\n> | Name | What | State |\n> | --- | --- | --- |\n> | Anna | a \\| b | open |\n\nAfter.\n")
  const table = [...tree.blocks()].find(({ kind }) => kind === "table")!, now = tableOf(tree, table)!
  assert.deepEqual(now, { columns: ["Name", "What", "State"], rows: [["Anna", "a | b", "open"]] })
  assert.throws(() => rowFor(now, { Nam: "Bo" }), /no column/)
  assert.throws(() => rowFor(now, { "": "Bo" }), /no column/)
  assert.throws(() => rowFor({ columns: ["Name", "Score", "Score"], rows: [] }, { Score: "1" }), /more than one column/)
  assert.equal(rowFor({ columns: ["Name", "Score", "Score"], rows: [] }, { Name: "Bo" }), "| Bo |  |  |")
  const text = rowFor(now, { State: "done", Name: "Bo", What: "x | y\nz" })
  assert.equal(text, "| Bo | x \\| y<br>z | done |")
})

test("a cell is addressed by row and column name, never by column number", () => {
  const raw = "| Name | Paid | Sent |\n| --- | --- | --- |\n| Bill | no | no |\n"
  const tree = parse(raw), row = unitsOf(tree).all.at(-1)!.block, sent = row.children[2]!
  assert.equal(columnOf(tree, sent), "Sent")
  const place = placeOf(tree, FILE, spotOf([sent]))
  assert.match(place, /:@Sent\*[0-9a-z]{8}$/)
  const here = find(tree, place)
  assert.ok("at" in here && here.state === "same" && here.at.blocks[0] === sent)

  // Inserting a new column before Paid shifts Sent from index 2 to 3; column name follows Sent, not Paid
  const changes = [
    { from: raw.indexOf("Paid"), to: raw.indexOf("Paid"), insert: "New | " },
    { from: raw.indexOf("---"), to: raw.indexOf("---"), insert: "--- | " },
    { from: raw.indexOf("no"), to: raw.indexOf("no"), insert: "no | " },
  ]
  const step = Edits.of(changes), after = parse(apply(raw, changes))
  const hit = follow(tree, after, spotOf([sent]), new Moves([step]))
  assert.ok("at" in hit && hit.state === "same" && hit.at.blocks[0] === unitsOf(after).all.at(-1)!.block.children[3])

  // Swapping Paid and Sent headers while keeping row cells unchanged is detected as unsure under seen edits
  const swapChanges = [
    { from: raw.indexOf("Paid"), to: raw.indexOf("Paid") + 4, insert: "Sent" },
    { from: raw.indexOf("Sent"), to: raw.indexOf("Sent") + 4, insert: "Paid" },
  ]
  const swapped = parse(apply(raw, swapChanges))
  const swapHit = follow(tree, swapped, spotOf([sent]), new Moves([Edits.of(swapChanges)]))
  assert.equal(swapHit.state, "unsure")

  // Duplicate column name is refused everywhere
  const dup = parse("| Name | Score | Score |\n| --- | --- | --- |\n| Bill | 1 | 2 |\n")
  const dupRow = unitsOf(dup).all[1]!.block, dupCell = dupRow.children[1]!
  assert.equal(columnOf(dup, dupCell), null)
  assert.equal(cellByColumn(dup, dupRow, "Score").state, "duplicate")
  assert.equal(find(dup, placeOf(dup, FILE, spotOf([dupCell]))).state, "unsure")
  assert.equal(follow(dup, parse(dup.text.replace("Bill", "Ben")), spotOf([dupCell]), null).state, "unsure")

  // Renamed/missing column returns gone
  const renamed = parse(raw.replace("Sent", "Shipped"))
  assert.equal(find(renamed, place).state, "gone")
  assert.equal(follow(tree, renamed, spotOf([sent]), null).state, "gone")
})

test("telling row tracks cell edits by column name without version", () => {
  const rich = parse("| Service | Environment | Description | Left | Right |\n| --- | --- | --- | --- | --- |\n| sync-engine | peer-host-west | offline merge replication pipeline worker | OK | OK |\n")
  const row = unitsOf(rich).all[1]!.block, right = row.children[4]!
  const place = placeOf(rich, FILE, spotOf([right]))
  const edited = parse(rich.text.replace("| OK | OK |", "| OK | FAIL |"))
  const found = find(edited, place)
  assert.ok("at" in found && found.state === "changed" && edited.source(found.at.blocks[0]) === "FAIL")
  const fol = follow(rich, edited, spotOf([right]), null)
  assert.ok("at" in fol && fol.state === "changed" && edited.source(fol.at.blocks[0]) === "FAIL")
})
