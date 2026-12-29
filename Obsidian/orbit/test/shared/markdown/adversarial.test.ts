import assert from "node:assert/strict"
import test from "node:test"
import { parse, reparse } from "../../../src/shared/markdown/parser.ts"
import { cost } from "./samples.ts"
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

test("escaped backticks, math boundaries, and left-to-right literal precedence match Obsidian", () => {
  assert.deepEqual(allLinks(parse("\\`[[Esc]]` and [[After]]")), ["Esc", "After"])
  assert.deepEqual(allLinks(parse("\\\\`[[Code]]` and [[After]]")), ["After"])
  assert.deepEqual(allLinks(parse("\\`[[Esc]]` and \\\\`[[Code]]` and [[After]]")), ["Esc", "Code", "After"])
  assert.deepEqual(allLinks(parse("\\``[[In]]` and [[After]]")), ["After"])
  assert.deepEqual(allLinks(parse("\\``[[Out]]`` and [[After]]")), ["Out", "After"])
  assert.deepEqual(allLinks(parse("Use ``a\\`` and [[Link]] #tag")), ["Link"])
  assert.deepEqual(allLinks(parse("Price $5$ [[A]] and $x$5 [[B]]")), ["A", "B"])
  assert.deepEqual(allLinks(parse("Esc $a\\$ [[C]] $b$")), [])
  assert.deepEqual(allLinks(parse("Esc $a\\\\$ [[D]] $b$")), ["D"])
  assert.deepEqual(allLinks(parse("Code `$a` [[A]] $b$ and Math $`a$` [[B]] $b$")), ["A", "B"])
  assert.deepEqual(
    allLinks(parse("Before `%%` %% [[H1]] %% [[V1]] and `<!--` <!-- [[H2]] --> [[V2]] and <!-- unclosed [[V3]]")),
    ["V1", "V2", "V3"],
  )
  assert.deepEqual(allLinks(parse("Before %% a `%%` [[Hidden]] %% after [[Visible]]")), ["Hidden", "Visible"])
  assert.deepEqual(allLinks(parse("Short <!--> [[A]]")), ["A"])
  assert.deepEqual(allLinks(parse("Short <!---> [[B]]")), ["B"])
  assert.deepEqual(allTags(parse("==#htag== **#btag** ~~#stag~~ x=#not")), ["htag", "btag", "stag"])
  const tbl = parse("| `C:\\|` | [[Ok]] |\n| - | - |\n| 1 | 2 |")
  assert.equal(tbl.roots[0]!.kind, "table")
  assert.equal(tbl.roots[0]!.children[0]!.children.length, 2)
  assert.deepEqual(allLinks(tbl), ["Ok"])
})

test("inline footnotes, link labels, and wikilink edges match Obsidian", () => {
  const fnTree = parse(
    "Text ^[inline [[Foot]] and #ftag and `]` and [l [[In]]](https://a.b)] and ![alt [[No]] #no](https://a.b) end.",
  )
  assert.deepEqual(allLinks(fnTree), ["Foot", "In"])
  assert.deepEqual(allTags(fnTree), ["ftag"])
  const refTree = parse("See [lbl [[RefLink]] #rtag][id]\n\n[id]: https://a.b")
  assert.deepEqual(allLinks(refTree), ["RefLink"])
  assert.deepEqual(allTags(refTree), ["rtag"])
  const wiki = parse("[[]] ![[ ]] [[a\nb]] [[a\r\nb]] [[a]b]] ![[c]d]] [[[e]]] [[a[[b]] [[[[f]]")
  assert.deepEqual(allLinks(wiki), ["", "a]b", "c]d", "[e", "b", "[f"])
  const hostile = (k: number) => {
    const t = parse("[[".repeat(k) + "]]")
    for (const b of t.blocks()) t.inline(b)
    return cost(t).steps + cost(t).characters
  }
  assert.ok(hostile(10000) <= hostile(5000) * 2.2 + 40)
  for (const make of [
    (k: number) => "<a x=\"".repeat(k),
    (k: number) => "<a x='".repeat(k),
    (k: number) => "<code>".repeat(k),
    (k: number) => "<span a=b ".repeat(k),
  ]) {
    const run = (k: number) => {
      const t = parse(make(k))
      for (const b of t.blocks()) t.inline(b)
      return cost(t).steps + cost(t).characters
    }
    assert.ok(run(10000) <= run(5000) * 2.2 + 80)
  }
})

test("duplicate block IDs with a first ID on the line below, plus plainText stripping", () => {
  for (const text of [
    "line 1\n^pid\n\nline 2 ^pid",
    "line 1\n^pid\n\nline 2\n^pid",
    "- a\n- b\n^pid\n\nline 2 ^pid",
    "> quote\n^pid\n\nline 2 ^pid",
    "# H\n^pid\n\nline 2 ^pid",
  ]) {
    const tree = parse(text)
    assert.equal(tree.named("pid").length, 2, text)
    assert.deepEqual(
      tree.issues.map((i) => i.kind),
      ["duplicate-id"],
      text,
    )
  }
  const base = parse("line 1\n^pid\n\nline 2")
  const edited = reparse(base, { from: base.text.length, to: base.text.length, insert: " ^pid" })
  assert.equal(edited.named("pid").length, 2)
  assert.deepEqual(
    edited.issues.map((i) => i.kind),
    ["duplicate-id"],
  )
  const quoteId = parse("> quote line\n> ^qid")
  assert.equal(quoteId.plainText(quoteId.roots[0]!), "quote line")
  for (const [text, id, plain] of [
    ["> quote line\n>^qid", "qid", "quote line"],
    ["> > nested\n> >^nid", "nid", "nested"],
    ["> [!note] T\n> body\n>^cid", "cid", "T\nbody"],
    ["# H ^hid ###", "hid", "H"],
    ["# ^hid ###", "hid", ""],
  ] as const) {
    const t = parse(text)
    assert.equal(t.named(id).length, 1, text)
    assert.equal(t.plainText(t.roots[0]!), plain, text)
    const mark = t.marks(t.named(id)[0]!)[0]!
    assert.equal(t.text.slice(mark.from, mark.to), "^" + id, text)
  }
  assert.equal(parse("a>^qid").named("qid").length, 0)
  const crlfId = parse("line 1\r\n^pid")
  assert.equal(crlfId.plainText(crlfId.roots[0]!), "line 1")
  assert.equal(parse("line 1\n^bad_id").named("bad_id").length, 0)
})

test("reparse matches full parse for edits above properties, after column-0 math in lists, and before orphan IDs", () => {
  for (const [initial, change] of [
    ["---\ntitle: a\n---\n# H", { from: 0, to: 0, insert: "hello\n" }],
    ["---\ntitle: a\n---\n# H", { from: 0, to: 0, insert: " " }],
    ["\ufeff---\ntitle: a\n---\n# H", { from: 1, to: 1, insert: "\n" }],
    ["^orphan\n\n# H", { from: 0, to: 0, insert: "para\n\n" }],
    ["\n\n^orphan\n\n# H", { from: 0, to: 0, insert: "para" }],
    ["- a\n\t$$\n\tx\n$$", { from: 13, to: 13, insert: "\n[[after]]" }],
  ] as const) {
    const reparsed = reparse(parse(initial), change)
    const fresh = parse(reparsed.text)
    assert.deepEqual(reparsed.properties, fresh.properties, initial)
    assert.deepEqual(
      reparsed.roots.map((b) => [b.kind, reparsed.locate(b).line, reparsed.locate(b).endLine]),
      fresh.roots.map((b) => [b.kind, fresh.locate(b).line, fresh.locate(b).endLine]),
      initial,
    )
    assert.deepEqual(allLinks(reparsed), allLinks(fresh), initial)
    assert.deepEqual(reparsed.named("orphan").length, fresh.named("orphan").length, initial)
  }
  const afterMath = reparse(parse("- a\n\t$$\n\tx\n$$"), { from: 13, to: 13, insert: "\n[[after]]" })
  assert.deepEqual(allLinks(afterMath), ["after"])
  assert.equal(afterMath.blockAt(afterMath.text.indexOf("[[after]]"))?.kind, "paragraph")
})

test("block grammar siblings: column-0 HTML in lists, bare $$, heading titles/offsets, quote steps, and 418-cell matrix", () => {
  assert.deepEqual(allLinks(parse("- a\n\t<pre>\n\tx [[in]]\n</pre>\n[[after]]\n")), ["after"])
  assert.deepEqual(allLinks(parse("- a\n\t<!--\n\tx [[in]]\n-->\n[[after]]\n")), ["after"])
  assert.deepEqual(
    parse("- a\n\t```\n\tx [[in]]\n```\n[[after]]\n").roots.map((b) => b.kind),
    ["list", "code"],
  )
  const mathInlineClose = parse("$$\nMath and $$x+1$$\nnext")
  assert.deepEqual(
    mathInlineClose.roots.map((b) => [b.kind, mathInlineClose.locate(b).endLine]),
    [["formula", 2]],
  )
  assert.equal(parse("$$").roots[0]!.kind, "paragraph")
  assert.equal(parse("a\n$$").roots[0]!.kind, "paragraph")
  assert.equal(parse("$$\n").roots[0]!.kind, "formula")
  for (const [sample, title] of [
    ["# # #", ""],
    ["# # ##", ""],
    ["# a # #", "a"],
  ] as const) {
    const h = parse(sample).roots[0]!
    assert.ok(h.kind === "heading")
    assert.equal(h.title, title, sample)
  }
  const eqHeading = parse("=\n===")
  assert.equal(eqHeading.roots[0]!.kind, "heading")
  assert.equal(eqHeading.plainText(eqHeading.roots[0]!), "=")
  const dupTitle = parse("# [[a]] # [[a]]")
  const dupInline = dupTitle.inline(dupTitle.roots[0]!)
  assert.equal(dupInline[0]!.from, 2)
  assert.equal(parse(" \t# H").roots[0]!.kind, "heading")
  assert.equal(parse(" \t---").roots[0]!.kind, "rule")
  for (const text of ["```js\n[[in]]\n \t```\n[[out]]", "~~~js\n[[in]]\n \t~~~\n[[out]]"]) {
    const t = parse(text)
    assert.equal(t.roots.length, 1, text)
    assert.equal(t.roots[0]!.kind, "code", text)
    assert.equal(t.issues[0]?.kind, "unclosed-fence", text)
    assert.deepEqual(allLinks(t), [], text)
  }
  assert.equal(parse("a\n \t~~~\n \t[[in]]").roots[0]!.kind, "paragraph")
  assert.deepEqual(allLinks(parse("a\n \t~~~\n \t[[in]]")), ["in"])
  assert.equal(parse("---\t").roots[0]!.kind, "paragraph")
  assert.equal(parse(">  [!note] title\n> body").roots[0]!.kind, "quote")
  assert.equal(parse(">\t[!note] title\n> body").roots[0]!.kind, "quote")
  assert.deepEqual(allLinks(parse("100. a\n    [[inside]]\n100. [[next]]\n")), ["inside", "next"])
  assert.equal(
    [...parse("100. a\n    1. [[in]]\n100. [[next]]").blocks()].filter((b) => b.kind === "item").length,
    3,
  )
  const q1 = cost(parse("> ".repeat(1000) + "hi")).steps
  const q2 = cost(parse("> ".repeat(2000) + "hi")).steps
  assert.ok(q1 >= 1000 && q2 <= q1 * 2.2 + 40, JSON.stringify([q1, q2]))
  const indents = [
    "",
    " ",
    "  ",
    "   ",
    "    ",
    "     ",
    "      ",
    "       ",
    "        ",
    "\t",
    " \t",
    "  \t",
    "   \t",
    "\t ",
    "\t  ",
    "\t   ",
    "\t    ",
    "\t\t",
    "\t\t\t",
  ]
  const recorded: Record<string, [string, string]> = {
    "- ": ["TTIIII...II..III...", "TTIIIIIIIIIIIIIIIII"],
    "-  ": ["TTTIIII..III.III...", "TTTIIIIIIIIIIIIIIII"],
    "-   ": ["TTTTIIII.IIIIIII...", "TTTTIIIIIIIIIIIIIII"],
    "-\t": ["TTTTIIII.IIIIIII...", "TTTTIIIIIIIIIIIIIII"],
    "1. ": ["TTTIIII?.III?III...", "TTTIIIIIIIIIIIIIIII"],
    "1.\t": ["TTTTIIII.IIIIIII...", "TTTTIIIIIIIIIIIIIII"],
    "10. ": ["TTTTIIII.IIIIIII...", "TTTTIIIIIIIIIIIIIII"],
    "100. ": ["TTTTIIIIII???IIIII.", "TTTTIIIIII???IIIIII"],
    " - ": ["TTTIIII..III.III...", "TTTIIIIIIIIIIIIIIII"],
    "   - ": ["TTTTIIIIII???IIIII.", "TTTTIIIIII???IIIIII"],
    "- [ ] ": ["TTIIII...II..III...", "TTIIIIIIIIIIIIIIIII"],
  }
  for (const [marker, rows] of Object.entries(recorded)) {
    for (const [below, row] of (["", "\n"] as const).map((gap, idx) => [gap, rows[idx]!] as const)) {
      const read = indents.map((pad, idx) => {
        const text =
          marker +
          "a\n" +
          below +
          pad +
          "~~~\n" +
          pad +
          "[[inside]]\n" +
          /^ */.exec(marker)![0] +
          marker.trim().split(/\s/)[0]! +
          " [[next]]\n"
        const links = allLinks(parse(text))
        return row[idx] === "?" ? "?" : links.includes("inside") ? "." : links.includes("next") ? "I" : "T"
      })
      assert.equal(read.join(""), row, JSON.stringify(marker + below))
    }
  }
})
