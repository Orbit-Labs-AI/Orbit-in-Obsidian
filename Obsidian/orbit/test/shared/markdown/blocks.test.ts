import assert from "node:assert/strict"
import { test } from "node:test"
import { parse, reparse } from "../../../src/shared/markdown/parser.ts"
import type { Block, MarkdownTree } from "../../../src/shared/markdown/tree.ts"
import { compareNote, differences, examples } from "./compare.ts"

for (const { name, text, ...expected } of examples) {
  test("Obsidian 1.16.2: " + name, () => {
    const exceptions: string[] = []
    const result = compareNote(text, expected, (reason) => exceptions.push(reason))
    assert.deepEqual(result.actual, result.expected)
    const allowed: Record<string, string[]> = {
      "nested list followed by its parent's second paragraph": [differences.parent],
      "tags and links in a hidden comment": [differences.comment, differences.comment],
      "hidden comment after text": [differences.comment],
    }
    assert.deepEqual(exceptions, allowed[name] ?? [])
  })
}

test("a quoted unfinished fence includes unmarked prose, but a blank or a new task closes the quote", () => {
  const base = "> ~~~js\n> let n = 1;\n"
  const prose = "今年预算净利润"
  const tree = parse(base + prose)
  assert.equal(tree.blockAt(base.length)?.kind, "code")
  assert.equal(tree.issues[0]?.kind, "unclosed-fence")
  assert.equal(tree.source(tree.issues[0]!.block), "~~~js\nlet n = 1;\n" + prose)
  assert.equal(parse(base + "\n" + prose).roots[1]?.kind, "paragraph")
  assert.equal(parse(base + "- [ ] " + prose).roots[1]?.kind, "list")
})

test("a closing comment occupies only its own characters on a shared line", () => {
  const text = "%%\r\nsecret\r\n%% - [ ] visible [[Note]]"
  const tree = parse(text)
  const [comment, list] = tree.roots
  assert.ok(comment?.kind === "comment" && list?.kind === "list" && list.children[0]?.kind === "item")
  assert.equal(tree.locate(comment).to, text.indexOf(" -"))
  assert.equal(tree.locate(list).from, tree.locate(comment).to)
  assert.equal(tree.blockAt(text.indexOf("visible"))?.kind, "paragraph")
  assert.equal(list.children[0].checkbox, " ")
  const changed = reparse(tree, { from: text.indexOf("%% -"), to: text.indexOf("%% -") + 2, insert: "" })
  assert.deepEqual(
    changed.roots.map((b) => b.kind),
    ["comment"],
  )
  assert.equal(changed.issues[0]?.kind, "unclosed-comment")
})

test("a setext heading owns its underline; title markers keep their raw offsets", () => {
  const text = "Title ^id\r\n===\r\n\r\nbody"
  const tree = parse(text)
  const [heading] = tree.roots
  assert.ok(heading?.kind === "heading")
  const { own, from, to } = tree.locate(heading)
  assert.equal(own.to, to)
  assert.equal(text.slice(from, to), "Title ^id\r\n===")
  assert.equal(tree.marks(heading)[0]?.from, text.indexOf("^id"))
  assert.equal(tree.plainText(heading), "Title")
})

test("a reference links to a multiline definition without reparsing its value", () => {
  const text = '[r]:\n <path here>\n "the title"\n\nGo [r] or [via][r]'
  const tree = parse(text)
  const [def, paragraph] = tree.roots
  assert.ok(def?.kind === "linkDefinition" && paragraph?.kind === "paragraph")
  assert.deepEqual([def.label, def.address, def.title], ["r", "path here", "the title"])
  assert.deepEqual(
    tree.inline(paragraph).map((t) => t.kind === "reference" && t.reference),
    ["r", "r"],
  )
})

const find = <K extends Block["kind"]>(tree: MarkdownTree, kind: K) =>
  [...tree.blocks()].filter((block): block is Block & { kind: K } => block.kind === kind)

test("raw line endings, BOM, properties, and top-level key spans survive mixed input", () => {
  const text = '\ufeff---\r\na: x\n键: |\r\n  b: c\n"my:key": 2\rlist:\n- a\n- b\r\n---  \t\r# 👩‍👩‍👧 𠮷\n'
  const tree = parse(text)
  assert.ok(tree.properties)
  const { from, to, body, keys } = tree.properties
  assert.equal(from, 1)
  assert.equal(text.slice(from, to), text.slice(1, text.indexOf("\r#")))
  assert.equal(text.slice(body.from, body.to), text.slice(text.indexOf("a:"), text.indexOf("--- ")))
  assert.deepEqual(
    keys.map((k) => [k.key, k.line, k.endLine]),
    [
      ["a", 1, 1],
      ["键", 2, 3],
      ["my:key", 4, 4],
      ["list", 5, 7],
    ],
  )
  assert.equal(tree.locate(tree.roots[1]!).line, 9)
  assert.equal(tree.source(tree.roots[1]!), "# 👩‍👩‍👧 𠮷")
})

test("frontmatter-end: three closing dashes accept trailing space and tabs, but no text", () => {
  for (const end of ["---", "--- ", "---  \t"])
    for (const eol of ["\n", "\r\n"]) {
      const text = ["---", "Author:", "  - alice", "Owner: alice", end, "Plan", ""].join(eol)
      const tree = parse(text)
      assert.equal(tree.locate(tree.roots[1]!).line, 5)
      assert.equal(tree.properties?.endLine, 4)
    }
  for (const closer of ["--- Plan", "..."]) assert.equal(parse("---\na: b\n" + closer).properties, null)
})

test("a nested block that starts on a tabbed continuation keeps that tab for reinsertion", () => {
  const raw = "- first\n\t- child\n\t  continued\n\t- sibling"
  const tree = parse(raw)
  const [, child, other] = find(tree, "item")
  assert.ok(child && other)
  assert.equal(tree.prefix(child), "\t")
  assert.equal(tree.prefix(other), "\t")
  assert.equal(tree.source(child), "- child\n  continued")
  assert.equal(tree.prefix(child.children[0]!), "\t  ")
})

test("nested blocks retain a continuation prefix, source, parent and ordinal", () => {
  const raw = "> [!Note]- Title\r\n> 1. [x] first\n>    more\r\n>    - [/] nested\n>    - [ ] last\n\nend"
  const tree = parse(raw)
  const [callout] = tree.roots
  const [item, nested, last] = find(tree, "item")
  assert.ok(callout?.kind === "callout" && item && nested && last)
  assert.deepEqual([callout.type, callout.title, callout.fold], ["note", "Title", "-"])
  assert.deepEqual([item.marker, item.number, item.checkbox], ["1.", 1, "x"])
  assert.equal(tree.source(item), "1. [x] first\n   more\r\n   - [/] nested\n   - [ ] last")
  assert.equal(tree.source(item.children[0]!), "first\nmore")
  assert.equal(tree.prefix(nested), ">    ")
  assert.equal(tree.locate(last).index, 1)
  assert.ok(tree.locate(last).parent === tree.locate(nested).parent)
  assert.equal(tree.locate(item).own.endLine, 2)
  assert.ok(tree.blockAt(raw.indexOf("nested")) === nested.children[0])
  assert.deepEqual(
    [...tree.blocks(raw.indexOf("last"), raw.indexOf("last") + 1)].map((b) => b.kind),
    ["callout", "list", "item", "list", "item", "paragraph"],
  )
  assert.ok(tree.blockAt(raw.indexOf("\n\n") + 1) === null)
})

test("structure-parser: list headings work in both forms; sections stop at their own container", () => {
  for (const [text, title] of [
    ["1. 准备环境\n\n   ### 说明\n\n   先装好依赖。\n\n2. 运行\n", "说明"],
    ["- 第一点\n  ## 小标题\n  内容\n", "小标题"],
    ["- 第一点\n\n  小标题\n  ---\n  内容\n", "小标题"],
    ["- 第一点\n  - 第二层\n   ## 更深的标题\n", "更深的标题"],
  ] as const) {
    const tree = parse(text)
    const [heading] = find(tree, "heading")
    assert.ok(heading)
    assert.equal(heading.title, title)
    assert.equal(tree.blockAt(0)?.kind, "item")
    assert.equal(tree.section(heading).to, tree.locate(heading).to)
  }
  const text = "# A\n\nintro\n## B\nbody\n# C\ntail"
  const tree = parse(text)
  assert.equal(tree.section(find(tree, "heading")[0]!).to, text.indexOf("\n# C"))
})

test("markdown: keep escaped and code pipes in cells and keep following code out of prose", () => {
  const text = "| a \\| b | `c|d` | e |\n| :- | :-: | -: |\n| 1 | 2 | 3 |\n\n^tbl\n\nIntro\n```js one\nexample\n```"
  const tree = parse(text)
  const [table, paragraph, code] = tree.roots
  assert.ok(table?.kind === "table" && paragraph?.kind === "paragraph" && code?.kind === "code")
  assert.deepEqual(table.align, ["left", "center", "right"])
  assert.deepEqual(
    table.children.map((row) => row.kind === "row" && row.header),
    [true, false],
  )
  assert.deepEqual(
    table.children[0]!.children.map((cell) => tree.source(cell)),
    ["a \\| b", "`c|d`", "e"],
  )
  assert.ok(tree.named("tbl")[0] === table)
  assert.equal(tree.source(paragraph), "Intro")
  assert.deepEqual([code.kind, code.fence, code.info, code.closed], ["code", "```", "js one", true])
})

test("personal task headers name the next item, not the preceding heading or end marker", () => {
  const raw =
    '## 待处理\n<!-- orbit-task:{"id":"abc","nested":{"n":1}} -->\n- [ ] Work ^orbit-abc\n\n<!-- orbit-content:begin -->\ntext\n<!-- orbit-content:end -->\n<!-- orbit-task:end abc -->'
  const tree = parse(raw)
  const [item] = find(tree, "item")
  assert.ok(item)
  assert.deepEqual(
    tree.marks(item).map(({ kind, value, line }) => [kind, value, line]),
    [
      ["orbit-task", '{"id":"abc","nested":{"n":1}}', 1],
      ["id", "orbit-abc", 2],
    ],
  )
  assert.equal([...tree.blocks()].flatMap((b) => tree.marks(b)).length, 2)
})

test("collab-markdown: dev.23 container markers name the nearest quote, and table markers stay with the table", () => {
  const raw =
    "> [!note] Outer\n> > Plan <!-- orbit-container-id:inside -->\n>\n> more <!-- orbit-container-id:outside -->\n\n- [ ] Plan\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n\n  <!-- orbit-id:table -->"
  const tree = parse(raw)
  assert.equal(tree.named("inside")[0]?.kind, "quote")
  assert.equal(tree.named("outside")[0]?.kind, "callout")
  assert.equal(tree.named("table")[0]?.kind, "table")
  const [quote] = tree.named("inside")
  assert.ok(quote)
  const [mark] = tree.marks(quote)
  assert.ok(mark)
  assert.equal(raw.slice(mark.from, mark.to), "<!-- orbit-container-id:inside -->")
})

test("collab-markdown: marks identify the intended occurrence, never examples", () => {
  const text =
    '# H\n<!-- orbit-id:heading -->\n\n- [ ] todo <!-- orbit-task:{"a":1} --> ^id\n  - child ^child\n\n^all\n\nother ^id\n\n~~~\n<!-- orbit-id:wrong -->\n^child'
  const tree = parse(text)
  const [first, child] = find(tree, "item")
  assert.ok(first && child)
  assert.ok(tree.named("heading")[0] === tree.roots[0])
  assert.deepEqual(
    tree.marks(first).map((m) => [m.kind, m.value]),
    [
      ["orbit-task", '{"a":1}'],
      ["id", "id"],
    ],
  )
  assert.ok(tree.named("child").length === 1 && tree.named("child")[0] === child)
  assert.equal(tree.named("all")[0]?.kind, "list")
  assert.equal(tree.named("id").length, 2)
  assert.equal(tree.named("wrong").length, 0)
  assert.deepEqual(
    tree.issues.map((i) => i.kind),
    ["duplicate-id", "unclosed-fence"],
  )
  for (const [sample, kind] of [
    ["|a|b|\n|-|", "table-width"],
    ["%%\nopen", "unclosed-comment"],
    ["$$\nopen", "unclosed-formula"],
  ] as const) {
    const { issues } = parse(sample)
    assert.deepEqual(
      issues.map((i) => i.kind),
      [kind],
    )
  }
})

test("code-in-lists: tabbed examples do not introduce another item or a live link", () => {
  for (const [prefix, indent, next] of [
    ["- ", "\t", "- "],
    ["1. ", "\t", "2. "],
    ["> - ", "> \t", "> - "],
    ["- [ ] Release\n\t- ", "\t\t", "- "],
  ] as const) {
    for (const mark of ["```", "~~~", "$$", "%%"])
      for (const eol of ["\n", "\r\n"]) {
        const raw = [
          prefix + "[ ] Ship",
          indent + mark,
          indent + "- [ ] @bob [[Page]]",
          indent + mark,
          next + "[ ] Next",
        ].join(eol)
        const tree = parse(raw)
        assert.equal(find(tree, "item").length, prefix.includes("Release") ? 3 : 2, raw)
        assert.ok(![...tree.blocks()].flatMap((b) => tree.inline(b)).some((t) => t.kind === "wikilink"), raw)
        const inside = tree.blockAt(raw.indexOf("@bob"))
        assert.ok(inside)
        assert.ok(
          tree.literals(inside).some((s) => s.from <= raw.indexOf("@bob") && s.to > raw.indexOf("@bob")),
          raw,
        )
      }
  }
})

test("unchanged occurrences keep distinct identities at shifted positions without mutating snapshots", () => {
  const tree = parse("same\n\n- a\n- b\n- c\n\nsame")
  const items = find(tree, "item")
  const [a, , b] = tree.roots
  assert.ok(a && b && a !== b)
  const next = reparse(tree, [
    { from: 0, to: 0, insert: "前\n\n" },
    { from: 12, to: 13, insert: "longer" },
  ])
  const after = find(next, "item")
  assert.ok(next.roots[1] === a && next.roots.at(-1) === b)
  assert.ok(items[0] === after[0] && items[1] !== after[1] && items[2] === after[2])
  assert.equal(tree.locate(b).line, 6)
  assert.equal(next.locate(b).line, 8)
  assert.throws(() => next.locate(items[1]!), RangeError)
})

test("comment and math block openers reject extra delimiters on the first line and match Obsidian 1.16.2 on mid-paragraph openers", () => {
  const htmlMid = parse("Hello <!--\n- [ ] hidden\n-->\n- [ ] visible")
  assert.deepEqual(
    find(htmlMid, "item").map((item) => htmlMid.plainText(item)),
    ["hidden\n-->", "visible"],
  )
  const pctMid = parse("Hello %%\n- [ ] hidden\n%%\n- [ ] visible")
  assert.deepEqual(
    find(pctMid, "item").map((item) => pctMid.plainText(item)),
    ["hidden"],
  )
  assert.equal(pctMid.roots.at(-1)?.kind, "comment")
  assert.equal(pctMid.issues[0]?.kind, "unclosed-comment")

  const pctExtra = parse("%% 50%\n- [ ] a\n%%\n- [ ] b")
  assert.deepEqual(
    find(pctExtra, "item").map((item) => pctExtra.plainText(item)),
    ["a"],
  )
  const pctTriple = parse("%%%\n- [ ] a\n%%\n- [ ] b")
  assert.deepEqual(
    find(pctTriple, "item").map((item) => pctTriple.plainText(item)),
    ["a"],
  )

  const mathExtra = parse("$$ 5$\n- [ ] a\n$$\n- [ ] b")
  assert.deepEqual(
    find(mathExtra, "item").map((item) => mathExtra.plainText(item)),
    ["a\n$$", "b"],
  )
  const mathShortClose = parse("$$$\n- [ ] a\n$$\n- [ ] b")
  assert.deepEqual(find(mathShortClose, "item"), [])
  assert.equal(mathShortClose.issues[0]?.kind, "unclosed-formula")
  const mathExactClose = parse("$$$\n- [ ] a\n$$$\n- [ ] b")
  assert.deepEqual(
    find(mathExactClose, "item").map((item) => mathExactClose.plainText(item)),
    ["b"],
  )
})
