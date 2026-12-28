import assert from "node:assert/strict"
import { test } from "node:test"
import { parse, reparse } from "../../../src/shared/markdown/parser.ts"
import type { Block, MarkdownTree } from "../../../src/shared/markdown/tree.ts"
import { cost, generated, random } from "./samples.ts"

const pieces = [
  "",
  "",
  "# 标题",
  "## Heading",
  "Title\n===",
  "小标题\n---",
  "- 第一点",
  "  - 嵌套",
  "  ### 列表里的标题",
  "   ## 步骤说明",
  "1. 准备环境",
  "   继续说明。",
  "2) 运行",
  "> 引用",
  "> [!note] 提示",
  ">",
  "```js",
  "```",
  "~~~",
  "$$",
  "$$x$$",
  "%%",
  "%% 注释 %%",
  "| a | b |",
  "| - | - |",
  "| 1 | 2 |",
  "---",
  "***",
  "![[图.png]]",
  "[^1]: 脚注",
  "<div>",
  "</div>",
  "普通的一段文字。",
  "word word",
  "\t缩进",
  "👩‍👩‍👧 𠮷",
  "\ufeff",
  "\u0000",
  "^id",
  "<!-- orbit-id:a -->",
  "> - [ ] hi",
  "    ~~",
  "\r",
  "[a]: addr",
  "[[x]]",
]

function verify(tree: MarkdownTree) {
  let at = 0
  const parts = []
  for (const { from, to, block } of tree.pieces()) {
    assert.ok(from === at && to > from && to <= tree.text.length, JSON.stringify([tree.text, from, to, at]))
    assert.ok(
      tree.blockAt(from) === block && tree.blockAt(to - 1) === block,
      JSON.stringify([tree.text, from, to, block?.kind]),
    )
    parts.push(tree.text.slice(from, to))
    at = to
  }
  assert.equal(parts.join(""), tree.text)
  let last = 0
  for (const b of tree.blocks()) {
    const { from, to, line, endLine, own, parent, index } = tree.locate(b)
    assert.ok(last <= from && from <= to && to <= tree.text.length && line <= endLine, b.kind)
    assert.ok(own.from === from && own.to <= to && own.line === line && own.endLine <= endLine, b.kind)
    assert.ok(b === (parent?.children ?? tree.roots)[index])
    if (parent) {
      const outer = tree.locate(parent)
      assert.ok(outer.from <= from && outer.to >= to, b.kind)
    }
    last = from
  }
}

function summary(tree: MarkdownTree) {
  const blocks = [...tree.blocks()]
  const ids = new Map<Block | null, number>(blocks.map((b, i) => [b, i]))
  const shape = blocks.map((block) => {
    const { parent, ...where } = tree.locate(block)
    const { children, ...syntax } = block
    return [
      syntax,
      children.map((c) => ids.get(c)),
      where,
      ids.get(parent),
      tree.source(block),
      tree.prefix(block),
      tree.marks(block),
      tree.inline(block),
      tree.literals(block),
      tree.plainText(block),
      block.kind === "heading" && tree.section(block),
    ]
  })
  return JSON.stringify([
    shape,
    tree.properties,
    tree.issues.map(({ block, ...i }) => [ids.get(block), i]),
    [...tree.pieces()].map((p) => [p.from, p.to, ids.get(p.block)]),
  ])
}

test("structure-parser: 1500 generated documents are an exact innermost partition; random bytes round-trip as decoded", () => {
  const n = random(123)
  for (let i = 0; i < 1500; i++) {
    const input = Array.from({ length: 1 + n(40) }, () => pieces[n(pieces.length)]).join(["\n", "\r", "\r\n"][n(3)])
    verify(parse((n(4) ? "" : "---\na: 1\n---\n") + input))
  }
  const decoder = new TextDecoder()
  for (let i = 0; i < 500; i++) verify(parse(decoder.decode(Uint8Array.from({ length: n(500) }, () => n(256)))))
})

test("6000 random edits including broken fences and split CRLF give exactly a full parse", () => {
  const n = random(98127)
  const inserts = [
    "",
    " ",
    "\n",
    "\n\n",
    "\r",
    "\r\n",
    "\t",
    "# h\n",
    "- ",
    "- [ ] ",
    "\n---\n",
    "> ",
    "\n```\n",
    "~~~\n",
    "\n%%\n",
    "$$",
    "中文",
    "\ufeff",
    "^id",
    "\n^id\n",
    "|a|b|\n|-|-|\n",
  ]
  let trial = 0
  for (const initial of generated(7213, 200)) {
    let current = parse(initial)
    for (let j = 0; j < 30; j++) {
      trial++
      const text = current.text,
        from = n(text.length + 1),
        to = Math.min(text.length, from + n(8))
      const change = { from, to, insert: n(3) ? inserts[n(inserts.length)]! : pieces[n(pieces.length)]! }
      const input = text.slice(0, from) + change.insert + text.slice(to)
      const incremental = reparse(current, change)
      const expected = parse(input)
      const a = summary(incremental),
        b = summary(expected)
      if (a !== b || incremental.text !== input) {
        let i = 0
        while (a[i] === b[i] && i < a.length) i++
        assert.fail(
          JSON.stringify({ trial, text, change, actual: a.slice(i - 30, i + 160), expected: b.slice(i - 30, i + 160) }),
        )
      }
      verify(incremental)
      current = incremental
    }
  }
})

test("fence edits propagate until the next valid boundary, not to a guessed line", () => {
  for (const initial of ["# intro\n\nbody\n\n# title\n\n- next", "~~~\nbody\n\n# title\n- next\n\n~~~\n# tail"]) {
    for (const change of [
      { from: 0, to: 0, insert: "~~~\n" },
      { from: 0, to: 3, insert: "" },
      { from: 3, to: 3, insert: "\r\n~~~\n" },
    ]) {
      const edited = reparse(parse(initial), change)
      assert.ok(summary(edited) === summary(parse(edited.text)))
    }
  }
  for (const [text, change] of [
    ["---\nfoo\n\n# a\n# b\n# c\nend", { from: 21, to: 21, insert: "\n---\n" }],
    ["\ufeff---\na: b\n---\n", { from: 0, to: 1, insert: "" }],
  ] as const) {
    const edited = reparse(parse(text), change)
    assert.ok(summary(edited) === summary(parse(edited.text)))
  }
})

test("tree boundaries, identity and order do not depend on edit history", () => {
  const text = "before\n\n> first\n>\n> second\n\n| a | b |\n| - | - |\n| c | d |\n| e | f |\n\nafter"
  const tree = parse(text)
  const copy = reparse(tree, [
    { from: text.indexOf("first"), to: text.indexOf("first") + 5, insert: "longer" },
    { from: text.indexOf(" c ") + 1, to: text.indexOf(" c ") + 2, insert: "yes" },
  ])
  assert.ok(copy.roots[1]!.children[1] === tree.roots[1]!.children[1])
  assert.ok(copy.roots[2]!.children[1]!.children[1] === tree.roots[2]!.children[1]!.children[1])
  assert.ok(copy.roots[2]!.children[2] === tree.roots[2]!.children[2])
  assert.ok(summary(copy) === summary(parse(copy.text)))
  assert.ok(reparse(tree, []) === tree)
  assert.throws(
    () =>
      reparse(tree, [
        { from: 4, to: 6, insert: "" },
        { from: 5, to: 8, insert: "" },
      ]),
    RangeError,
  )
})

test("a key in a large note revisits only a bounded window of blocks", () => {
  for (const n of [100, 10000]) {
    const tree = parse("alpha\n\nbeta\n\n".repeat(n))
    const from = tree.text.length / 2 + 2
    const edited = reparse(tree, { from, to: from, insert: "!" })
    const work = cost(edited)
    assert.ok(work.characters < 60 && work.blocks < 6, JSON.stringify(work))
    assert.ok(edited.blockAt(from + 12) === tree.blockAt(from + 11))
    assert.equal(edited.locate(edited.blockAt(from + 12)!).from, tree.locate(tree.blockAt(from + 11)!).from + 1)
  }
})

test("typing within one item, cell or callout paragraph touches its ancestors, not every sibling", () => {
  for (const text of [
    "- [ ] alphabet\n".repeat(10000),
    "| H | B |\n| - | - |\n" + "| alphabet | text |\n".repeat(10000),
    "> [!note] T\n" + "> alphabet\n>\n".repeat(5000),
  ]) {
    const tree = parse(text)
    const from = text.indexOf("alpha", text.length >> 1) + 3
    const edited = reparse(tree, { from, to: from, insert: "中" })
    const work = cost(edited)
    assert.ok(work.characters < 64 && work.blocks < 8, JSON.stringify(work))
    const after = text.indexOf("alpha", from)
    assert.ok(edited.blockAt(after + 1) === tree.blockAt(after))
    assert.equal(edited.locate(edited.blockAt(after + 1)!).from, tree.locate(tree.blockAt(after)!).from + 1)
    assert.equal([...edited.blocks(after + 1, after + 2)].at(-1)!.kind, tree.blockAt(after)!.kind)
    assert.equal(tree.source(tree.blockAt(from)!), "alphabet")
    assert.equal(edited.source(edited.blockAt(from)!), "alp中habet")
  }
})

test("typing punctuation at a prose word in a long list updates only its ancestry", () => {
  const text = "- [ ] alpha text\n".repeat(600)
  const tree = parse(text)
  const from = text.indexOf(" text", text.length >> 1)
  for (const insert of [" ", "!", "。", "，"]) {
    const edited = reparse(tree, { from, to: from, insert })
    assert.ok(cost(edited).blocks < 8, JSON.stringify(cost(edited)))
    assert.ok(edited.blockAt(from + 12) === tree.blockAt(from + 11))
  }
})

test("typing through a series of siblings preserves both their ranges and tree equality when structure changes next", () => {
  const n = random(589)
  for (const rows of [
    "- alphabet\n- beta\n- gamma\n",
    "> alpha\n>\n> beta\n>\n> gamma\n",
    "| A | B |\n| - | - |\n| alpha | beta |\n| gamma | other |\n",
  ]) {
    let current = parse("One\n\nTwo\n\nThree\n\n" + rows + "\nNext\n\nAfter")
    for (let i = 0; i < 50; i++) {
      const words = Array.from(current.text.matchAll(/[A-Za-z]{2,}/g))
      const word = words[n(words.length)]!
      const from = word.index + 1
      const change = i % 7 ? { from, to: from, insert: "x" } : { from: 0, to: 0, insert: "# h\n" }
      current = reparse(current, change)
      assert.ok(summary(current) === summary(parse(current.text)), JSON.stringify({ i, change, text: current.text }))
      verify(current)
    }
    const from = current.text.indexOf("a")
    current = reparse(current, { from, to: from, insert: "\n~~~\n" })
    assert.ok(summary(current) === summary(parse(current.text)))
  }
})

test("a deep quote can resume at each shallower sibling without discarding lazy continuation text", () => {
  const source = "> > > alpha\r\nlazy\n> > > beta\n> > # second\n> # first\n\noutside"
  const tree = parse(source)
  const [a, b, c] = [...tree.blocks()].filter((b) => b.kind === "quote")
  assert.ok(a && b && c && a.children[1]?.kind === "heading" && b.children[1]?.kind === "heading")
  assert.equal(tree.source(a), source.slice(0, source.indexOf("\n\n")))
  assert.equal(tree.source(b), "> > alpha\r\nlazy\n> > beta\n> # second")
  assert.equal(tree.source(c), "> alpha\r\nlazy\n> beta")
  assert.equal(tree.source(c.children[0]!), "alpha\r\nlazy\nbeta")
  assert.deepEqual([a.children[1].title, b.children[1].title], ["first", "second"])
  verify(tree)
})

test("doubling hostile input bounds line, container and delimiter steps without recursion", () => {
  for (const [n, make] of [
    [10000, (k) => "[".repeat(k)],
    [500000, (k) => "a".repeat(k)],
    [5000, (k) => ">".repeat(k) + " - [ ] Ship ^ship\n- [ ] Outside"],
    [2000, (k) => "[](".repeat(k)],
    [300, (k) => "- ".repeat(k) + "word" + " -".repeat(k)],
    [110, (k) => "- ".repeat(k) + "body\n" + "lazy\n".repeat(k)],
    [160, (k) => ">".repeat(k) + " start\n" + "lazy\n".repeat(k) + ">".repeat(k) + " end"],
    [160, (k) => "[x](".repeat(k) + "bad address" + ")".repeat(k)],
    [1000, (k) => "- [ ] x\n".repeat(k)],
    [1000, (k) => "# hi\n".repeat(k)],
  ] satisfies [number, (size: number) => string][]) {
    const measure = (k: number) => {
      const tree = parse(make(k))
      for (const b of tree.blocks()) tree.inline(b)
      if (tree.text.includes("^ship"))
        assert.deepEqual(
          [...tree.blocks()].filter((b) => b.kind === "item").map((b) => b.checkbox),
          [" ", " "],
        )
      const work = cost(tree)
      return work.characters + work.steps + work.blocks
    }
    const small = measure(n),
      big = measure(2 * n)
    assert.ok(big <= small * 2.2 + 40, JSON.stringify([n, small, big]))
  }
})
