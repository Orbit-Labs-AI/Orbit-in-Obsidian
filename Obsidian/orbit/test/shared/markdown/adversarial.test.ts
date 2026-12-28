import assert from "node:assert/strict"
import test from "node:test"
import { parse, reparse } from "../../../src/shared/markdown/parser.ts"
import type { MarkdownTree } from "../../../src/shared/markdown/tree.ts"

function allLinks(tree: MarkdownTree) {
  const out: string[] = []
  for (const block of tree.blocks()) {
    for (const token of tree.inline(block)) {
      if (token.kind === "wikilink") out.push(token.target)
    }
  }
  return out
}

function allTags(tree: MarkdownTree) {
  const out: string[] = []
  for (const block of tree.blocks()) {
    for (const token of tree.inline(block)) {
      if (token.kind === "tag") out.push(token.name)
    }
  }
  return out
}

test("inline code ending with a backslash closes before later links and tags", () => {
  for (const text of [
    "Path `C:\\` and [[Link]] #tag and `ok`",
    "Use `\\` then [[Link]] #tag then `end`",
  ]) {
    const tree = parse(text)
    assert.deepEqual(allLinks(tree), ["Link"], text)
    assert.deepEqual(allTags(tree), ["tag"], text)
  }
})

test("currency dollar amounts do not swallow links or tags as inline formulas", () => {
  for (const text of [
    "It costs $5 for [[Note]] #tag or $10 today.",
    "Pay $ 5 for [[Note]] #tag or $ 10.",
  ]) {
    const tree = parse(text)
    assert.deepEqual(allLinks(tree), ["Note"], text)
    assert.deepEqual(allTags(tree), ["tag"], text)
    assert.deepEqual(
      tree.inline(tree.roots[0]!).filter((token) => token.kind === "formula"),
      [],
      text,
    )
  }
})

test("block IDs on a following line without leading spaces attach to their block", () => {
  const cases: [string, string, number, number][] = [
    ["line 1\n^pid", "pid", 0, 1],
    ["- a\n- b\n^list1", "list1", 1, 2],
    ["- [ ] Review\n  by Friday\n^numbers\n- [ ] Next", "numbers", 0, 2],
    ["> quote line\n^qid", "qid", 0, 1],
    ["> [!note] T\n> body\n^call1", "call1", 0, 2],
  ]
  for (const [text, id, line, endLine] of cases) {
    const tree = parse(text)
    const owners = tree.named(id)
    assert.equal(owners.length, 1, text)
    const loc = tree.locate(owners[0]!)
    assert.deepEqual([loc.line, loc.endLine], [line, endLine], text)
  }
})

test("reparse matches full parse when frontmatter moves off or onto line zero", () => {
  const cases: [string, { from: number; to: number; insert: string }][] = [
    ["---\ntitle: a\n---\n# H", { from: 0, to: 0, insert: "\n" }],
    ["\n---\ntitle: a\n---\n# H", { from: 0, to: 1, insert: "\ufeff" }],
  ]
  for (const [initial, change] of cases) {
    const reparsed = reparse(parse(initial), change)
    const fresh = parse(reparsed.text)
    assert.deepEqual(reparsed.properties, fresh.properties, initial)
    assert.deepEqual(
      reparsed.roots.map((block) => [block.kind, reparsed.locate(block).line, reparsed.locate(block).endLine]),
      fresh.roots.map((block) => [block.kind, fresh.locate(block).line, fresh.locate(block).endLine]),
      initial,
    )
  }
})

test("display math closed at column zero inside a list item leaves following text live", () => {
  const text = "- a\n\t$$\n\tx [[inside]]\n$$\n[[after]]\n"
  const tree = parse(text)
  assert.deepEqual(allLinks(tree), ["after"])
  assert.deepEqual(
    tree.roots.map((block) => block.kind),
    ["list"],
  )
})

test("space followed by tab does not turn a list or paragraph into indented code", () => {
  assert.equal(parse(" \t- item").roots[0]!.kind, "list")
  assert.equal(parse(" \ttext").roots[0]!.kind, "paragraph")
})

test("setext underlines with trailing spaces do not form headings", () => {
  assert.deepEqual(
    parse("Title\n--- ").roots.map((block) => block.kind),
    ["paragraph", "rule"],
  )
  assert.deepEqual(
    parse("Title\n=== ").roots.map((block) => block.kind),
    ["paragraph"],
  )
})

test("callout markers without a following space or line break stay plain quotes", () => {
  assert.equal(parse("> [!note]title\n> body").roots[0]!.kind, "quote")
})

test("four-space indented code after a wide list marker hides links inside it", () => {
  for (const text of [
    "100. a\n    ~~~\n    [[inside]]\n100. [[next]]\n",
    "   - a\n    ~~~\n    [[inside]]\n   - [[next]]\n",
  ]) {
    assert.deepEqual(allLinks(parse(text)), ["next"], text)
  }
})
