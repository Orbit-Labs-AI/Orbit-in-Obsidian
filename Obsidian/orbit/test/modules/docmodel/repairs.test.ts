import assert from "node:assert/strict"
import test from "node:test"
import { parse } from "../../../src/shared/markdown/parser.ts"
import { nameOf, placeOf, spotOf, type FileKey } from "../../../src/shared/markdown/place.ts"
import { apply } from "../../../src/shared/markdown/text.ts"
import { isUnit } from "../../../src/shared/markdown/units.ts"
import { cases } from "../../shared/markdown/repairs.ts"
import { DELTA, desk } from "./desk.ts"

for (const [name, source, make] of cases) test("reversing a verified repair restores the exact source: " + name, { tags: ["docmodel.patch"] }, async t => {
  const one = await desk({ [DELTA]: source })
  t.after(() => one.close())
  const { version: since } = await one.read({ file: DELTA })
  const tree = parse(source), first = tree.roots[0]!
  const at = tree.roots.length === 1 && isUnit(tree, first) ? nameOf(tree, first) : placeOf(tree, "" as FileKey, spotOf(tree.roots))
  const wanted = apply(source, make(source)), text = wanted.replace(/\n$/, "")
  const done = await one.patch({ file: DELTA, since, edits: [{ do: "replace", at, text }] })
  assert.equal(one.pages.files.get(DELTA), wanted)
  await one.patch({ file: DELTA, since: done.version, edits: done.back })
  assert.equal(one.pages.files.get(DELTA), source)
})

test("a repair does not authorize any other damaged text or let it overwrite typed words", { tags: ["docmodel.patch"] }, async t => {
  const raw = "~~~js\nlet a\n"
  const one = await desk({ [DELTA]: raw })
  t.after(() => one.close())
  const pane = one.pages.open(DELTA), { version: since, blocks } = await one.read({ file: DELTA })
  const done = await one.patch({ file: DELTA, since, edits: [{ do: "replace", at: blocks[0]!.at, text: raw + "~~~" }] })
  await one.refused({ file: DELTA, since: done.version, edits: done.back.map(edit => ({ ...edit, text: "~~~js\nlet b" })) })
  pane.type({ from: 0, to: 0, insert: "Keep.\n\n" })
  await one.refused({ file: DELTA, since: done.version, edits: done.back })
  assert.equal(pane.text, "Keep.\n\n" + raw + "~~~\n")
})
