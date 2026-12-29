import assert from "node:assert/strict"
import test from "node:test"
import { plan } from "../../../src/modules/docmodel/patch.ts"
import { proveInSource } from "../../../src/modules/docmodel/prove.ts"
import type { Place } from "../../../src/shared/markdown/place.ts"
import { closing } from "../../../src/shared/markdown/close.ts"
import { parse } from "../../../src/shared/markdown/parser.ts"
import { dice, World } from "./world.ts"

const worlds = Number(process.env.WORLDS ?? 60), seed = Number(process.env.SEED ?? 1)
/** What stands behind an answer in a note stays what it is. */
const standsAlone = (text: string) => { const tree = parse(text + "\n\nAfter it.\n"); return !tree.issues.some(({ kind }) => kind.startsWith("unclosed")) && tree.source(tree.roots.at(-1)!) === "After it." }

test("a stopped answer that ends inside a fence, a formula or a comment is closed and swallows nothing", { tags: ["docmodel.block-parse"] }, () => {
  for (const [cut, mark] of [["Run this:\n\n~~~js\nconst a = 1", "~~~"], ["So:\n\n$$\na + b", "$$"], ["Hm.\n\n%%\nnot sure", "%%"], ["Hm.\n\n<!-- not sure", "-->"]] as const) {
    assert.equal(closing(cut), "\n" + mark)
    assert.equal(closing(cut + "\n"), mark, "it has its line already")
    assert.equal(standsAlone(cut), false)
    assert.ok(standsAlone(cut + closing(cut)))
  }
})

test("the closing line is as long as the opening one, with the same indentation, quote and list around it", { tags: ["docmodel.block-parse"] }, () => {
  for (const [cut, end] of [
    ["````md\n```js\na\n```", "\n````"], ["~~~~~\na", "\n~~~~~"], ["   ```js\na", "\n   ```"], ["  $$\na", "\n  $$"], [" %% a", "\n %%"], ["```js", "\n```"], ["```js\na\n``", "\n```"],
    ["> ```js\n> a", "\n> ```"], ["> ```js\n> a\n> ", "\n> ```"], ["> [!note] T\n> > ~~~\n> > a", "\n> > ~~~"], ["- x\n  ```js\n  a", "\n  ```"], ["- ```js\n  a", "\n  ```"], ["1. x\n   - y\n     ```\n     a\n", "     ```"],
    ["> - x\n>   ~~~~\n>   a", "\n>   ~~~~"], ["- x\n\n\t```\n\ta", "\n\t```"], ["- x\n  ```\n  a\nno indent", "\n  ```"], ["```js\r\na", "\n```"],
  ] as const) {
    assert.equal(closing(cut), end, JSON.stringify(cut))
    assert.ok(standsAlone(cut + end), JSON.stringify(cut))
  }
})

test("a text that leaves nothing open gets nothing, also when it only looks so", { tags: ["docmodel.block-parse"] }, () => {
  for (const text of ["", "Whole.", "Whole.\n", "```js\na\n```", "```js\r\na\r\n```\r\n", "$$ a $$", "It costs $$ 5", "50 %% of it", "%% a %%", "a `b", "| a |\n| -", "- [ ] x\n-", "    ```\n    a", "---\ntitle: a"]) assert.equal(closing(text), "", JSON.stringify(text))
})

test("two dollars at the very end open a formula as soon as something follows, so they are closed", { tags: ["docmodel.block-parse"] }, () => {
  assert.equal(parse("So:\n\n$$").issues.length, 0)
  assert.equal(closing("So:\n\n$$"), "\n$$")
})

test("what can't be closed at the end is said so: a fence that its quote or list has left behind, and open HTML", { tags: ["docmodel.block-parse"] }, () => {
  for (const text of ["> ```\n> a\n\nAfter", "- x\n  ```\n  a\n\nAfter", "> ```\n> a\n\n```\nb", "<pre>\na\n\nb", "<script>\na"]) assert.equal(closing(text), null, JSON.stringify(text))
})

test("a note cut off anywhere is closed so that docmodel takes it and nothing behind it changes, or it can't be told", { tags: ["docmodel.block-parse"] }, () => {
  const count = { nothing: 0, closed: 0, unknown: 0 }, end = "" as Place, extras = ["````js\ncode\n\n```\nmore\n````", "$$\na = b\n$$", "%%\nhidden\n\nwords\n%%", "> ~~~\n> code\n> ~~~", "- x\n  ```\n  code\n  ```", "<!-- a\n\nb -->"]
  for (let run = 0; run < worlds * 20; run++) {
    const d = dice(seed * 3571 + run), { tree } = new World(d, 6), whole = [tree.text.replace(/^---\n[^]*?\n---\n+/, "").trimEnd(), d.pick(extras), "Then more words."].join("\n\n"), cut = whole.slice(0, d.below(whole.length + 1)), tail = closing(cut), tell = `run ${run}: ${JSON.stringify(cut)} ${JSON.stringify(tail)}`
    if (tail === null) { count.unknown++; assert.equal(standsAlone(cut), false, tell); continue }
    count[tail ? "closed" : "nothing"]++
    assert.ok(standsAlone(cut + tail), tell)
    if (!tail || !cut.isWellFormed()) continue
    assert.equal(standsAlone(cut), false, tell)
    const note = parse("Before.\n"), put = plan(note, [{ do: "insert", at: end, where: "end", text: cut + tail }], place => proveInSource(note, place))
    assert.ok(!("refused" in put) || parse(cut + tail).issues.length > 0, tell)
  }
  console.log("notes cut off:", JSON.stringify(count))
  assert.ok(count.closed > worlds && count.unknown < worlds)
})
