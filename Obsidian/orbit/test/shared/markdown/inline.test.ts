import assert from "node:assert/strict"
import { test } from "node:test"
import { parse } from "../../../src/shared/markdown/parser.ts"
import { spansIn } from "../../../src/shared/markdown/inline.ts"
import { HtmlTags, insideHtmlCode } from "../../../src/shared/markdown/html.ts"

test("HTML code spans skip comments, quoted tag ends and self-closing tags, with offsets in the block", () => {
  const text = '<!-- <code>skip --> <PRE title=">">one</pre > <code/> gap <code>two</code>'
  const offset = 17
  for (const grammar of ["links", "marks"] as const) {
    const spans = new HtmlTags(text, grammar).codeSpans(offset)
    assert.deepEqual(spans.map(s => text.slice(s.from - offset, s.to - offset)), ['<PRE title=">">one</pre >', "<code>two</code>"])
    const covered = (word: string) => {
      const from = offset + text.indexOf(word)
      return insideHtmlCode({ from, to: from + word.length }, spans)
    }
    assert.deepEqual(["skip", "one", "gap", "two"].map(covered), [false, true, false, true])
  }
})

test("Unicode case expansion before an HTML closer must not hide the next link", () => {
  const text = "İ <code>x</code> [[kept]]"
  for (const grammar of ["links", "marks"] as const) {
    const spans = new HtmlTags(text, grammar).codeSpans(0)
    assert.deepEqual(spans, [{ from: text.indexOf("<"), to: text.indexOf(" [[") }])
    assert.equal(insideHtmlCode({ from: text.indexOf("[["), to: text.length }, spans), false)
  }
})

test("link extraction treats colons as tag characters and form feed as whitespace; lifecycle marks do neither", () => {
  const colon = "<code:demo>x</code>"
  assert.deepEqual(new HtmlTags(colon, "links").codeSpans(0), [])
  assert.deepEqual(new HtmlTags(colon, "marks").codeSpans(0), [{ from: 0, to: colon.length }])
  const space = "<code>x</code\f>tail"
  assert.deepEqual(new HtmlTags(space, "links").codeSpans(0), [{ from: 0, to: space.indexOf("tail") }])
  assert.deepEqual(new HtmlTags(space, "marks").codeSpans(0), [{ from: 0, to: space.length }])
})

test("inline spans give exclusive end positions and distinguish code, formulas, comments, HTML and destinations", () => {
  const source = "\x60<b>\x60 $x<y$ %%hidden%% <i> ![bay](maps/(a).png)"
  const spans = spansIn(source)
  const parts = (ends: ReadonlyMap<number, number>) => [...ends].map(([from, to]) => source.slice(from, to))
  assert.deepEqual(parts(spans.code), ["\x60<b>\x60"])
  assert.deepEqual(parts(spans.formulas), ["$x<y$"])
  assert.deepEqual(parts(spans.comments), ["%%hidden%%"])
  assert.deepEqual(parts(spans.htmlTags), ["<i>"])
  const label = spans.brackets.get(source.indexOf("[bay]"))!
  assert.deepEqual(spans.linkAfter(label), { kind: "link", end: source.length, value: { address: "maps/(a).png", title: null } })
})

test("links expose syntax, never task or mention semantics; literals cover exactly the hidden addresses", () => {
  const raw =
    '中文 **bold** [[Plan#讨论|说明]] ![[图#^part|200]] [@label](https://host/@target_(x) "title") https://h/@bare. [read][id] [^1] ^[side] #标签/one ==mark== *note* ~~cut~~\n\n[id]: url'
  const tree = parse(raw)
  const first = tree.roots[0]!
  const parts = tree.inline(first)
  assert.ok(parts === tree.inline(first))
  assert.deepEqual(
    parts.map((p) => p.kind),
    [
      "emphasis",
      "wikilink",
      "wikilink",
      "link",
      "address",
      "reference",
      "footnote",
      "footnote",
      "tag",
      "highlight",
      "emphasis",
      "emphasis",
    ],
  )
  const [, a, b, link, address, ref, foot, side, tag] = parts
  assert.ok(a?.kind === "wikilink" && b?.kind === "wikilink")
  assert.ok(link?.kind === "link" && address?.kind === "address" && ref?.kind === "reference")
  assert.ok(foot?.kind === "footnote" && side?.kind === "footnote" && tag?.kind === "tag")
  assert.deepEqual(
    [a.target, a.heading, a.alias, a.embed, b.target, b.block, b.alias, b.embed],
    ["Plan", "讨论", "说明", false, "图", "part", "200", true],
  )
  assert.deepEqual(
    [link.label, link.address, link.title, address.address, ref.reference, foot.label, side.inline, tag.name],
    ["@label", "https://host/@target_(x)", "title", "https://h/@bare", "id", "1", true, "标签/one"],
  )
  const masked = (name: string) =>
    tree.literals(first).some(({ from, to }) => from <= raw.indexOf(name) && raw.indexOf(name) < to)
  assert.ok(masked("@bare") && masked("@target") && !masked("@label"))
  assert.equal(tree.plainText(first), "中文 bold 说明 200 @label https://h/@bare. read 1 side #标签/one mark note cut")
})

test("collab-markdown: code, math, comments and escaped delimiters never leak a live link", () => {
  const text = "start `%% [[code]]` $[[math]]$ %% [[comment]] %% <!-- [[html]] --> [[live]] \\[[escaped]] #123 #真实"
  const tree = parse(text)
  const block = tree.roots[0]!
  assert.deepEqual(
    tree.inline(block).map((p) => p.kind),
    ["code", "formula", "comment", "comment", "wikilink", "tag"],
  )
  assert.deepEqual(
    tree.literals(block).map((p) => text.slice(p.from, p.to)),
    ["`%% [[code]]`", "$[[math]]$", "%% [[comment]] %%", "<!-- [[html]] -->", "live"],
  )
  assert.equal(tree.inline(block).find((p) => p.kind === "wikilink")?.target, "live")
})

test("markdown: closed inline comments and block comments hide content, while unclosed inline %% stays literal", () => {
  const tree = parse(
    "hello %% [[closed]] %% and %% unclosed [[live]]\n\n[[y]]\n\n%%\n- [ ] hidden\n%%\n\n- [x] live\n\n%%\n- [ ] unclosed-block",
  )
  const all = [...tree.blocks()]
  assert.deepEqual(
    all
      .flatMap((b) => tree.inline(b))
      .filter((p) => p.kind === "wikilink")
      .map((p) => p.target),
    ["live", "y"],
  )
  assert.deepEqual(
    all.filter((b) => b.kind === "item").map((b) => b.checkbox),
    ["x"],
  )
})

test("plain text strips actual multiline prefixes and block IDs, never a caret inside literal text or an alias", () => {
  const raw = "- [ ] first\n\tsecond ^marker\n\n`a ^code`\n\n[[Plan|keep ^alias]]\n\n~~~\nexample ^value\n~~~"
  const tree = parse(raw)
  assert.deepEqual(
    tree.roots.map((b) => tree.plainText(b)),
    ["first\nsecond", "a ^code", "keep ^alias", "example ^value"],
  )
})

test("plain text visits container children once, without list, quote, heading or mark syntax", () => {
  const tree = parse("> [!info] **News**\n> - [ ] see [[Plan|plan]] ^one\n> - [x] done")
  assert.equal(tree.plainText(tree.roots[0]!), "News\nsee plan\ndone")
})

test("inline code tags and HTML tag attributes are protected spans without emitting a code part, keeping inner links like Obsidian", () => {
  const raw =
    '<code>[@Bob](orbit://a) [[No1]] #no1</code> <CODE class="x">[@Bob2](orbit://b)</CODE> ' +
    '<code title="</code>">[@Bob3](orbit://c)</code> ' +
    '<span title="[@Bob4](orbit://d) [[No2]] #no2">[@Live1](orbit://e)</span> ' +
    "<span title='[@Bob5](orbit://f)' data-x=[@Bob6](orbit://g)>[[Live2]] #live</span>"
  const tree = parse(raw)
  const block = tree.roots[0]!
  const parts = tree.inline(block)
  assert.deepEqual(parts.filter((p) => p.kind === "code"), [])
  assert.deepEqual(
    parts.filter((p) => p.kind === "link").map((p) => p.label),
    ["@Bob", "@Bob2", "@Bob3", "@Live1"],
  )
  assert.deepEqual(
    parts.filter((p) => p.kind === "wikilink").map((p) => p.target),
    ["No1", "Live2"],
  )
  assert.deepEqual(
    parts.filter((p) => p.kind === "tag").map((p) => p.name),
    ["no1", "live"],
  )
  const masked = (needle: string) => {
    const at = raw.indexOf(needle)
    assert.ok(at >= 0, needle)
    return tree.literals(block).some((s) => s.from <= at && at + needle.length <= s.to)
  }
  for (const hidden of ["@Bob", "@Bob2", "@Bob3", "@Bob4", "@Bob5", "@Bob6", "[[No1]]", "[[No2]]"]) {
    assert.equal(masked(hidden), true, hidden)
  }
  assert.equal(masked("@Live1"), false)
  assert.equal(masked("[[Live2]]"), false)

  const btRaw = "`<code>` [@Open](orbit://o) and <code>`</code> [@Closed](orbit://c) `x`"
  const btTree = parse(btRaw)
  const btBlock = btTree.roots[0]!
  assert.deepEqual(
    btTree.inline(btBlock).filter((p) => p.kind === "link").map((p) => p.label),
    ["@Open"],
  )
  const closedAt = btRaw.indexOf("[@Closed](orbit://c)")
  assert.equal(
    btTree.literals(btBlock).some((s) => s.from <= closedAt && closedAt + 20 <= s.to),
    true,
  )

  const preRaw = "say <pre>[@Pre](orbit://p) [[PreWiki]]</pre> and [@After](orbit://a)"
  const preTree = parse(preRaw)
  const preBlock = preTree.roots[0]!
  assert.deepEqual(preTree.inline(preBlock).filter((p) => p.kind === "code"), [])
  assert.deepEqual(
    preTree.inline(preBlock).filter((p) => p.kind === "link").map((p) => p.label),
    ["@Pre", "@After"],
  )
  assert.deepEqual(
    preTree.inline(preBlock).filter((p) => p.kind === "wikilink").map((p) => p.target),
    ["PreWiki"],
  )
  const preAt = preRaw.indexOf("[@Pre](orbit://p)")
  const afterAt = preRaw.indexOf("[@After](orbit://a)")
  assert.equal(preTree.literals(preBlock).some((s) => s.from <= preAt && preAt + 17 <= s.to), true)
  assert.equal(preTree.literals(preBlock).some((s) => s.from <= afterAt && afterAt + 19 <= s.to), false)
})

test("escaped or backticked HTML tags and comparison operators do not swallow later links", () => {
  const cases = [
    "\\<code>[[A]]</code> and [[B]]",
    "`<code>` [[A]] and `<span title=\"` [[B]]",
    "a < b && c > d [[A]] and 1<2 [[B]]",
    "<code>unclosed [[A]]",
    "x <!-- <code> --> [[A]] and <code><!--</code> [[B]]",
  ]
  const linksOf = (s: string) => {
    const t = parse(s)
    return t.inline(t.roots[0]!).filter((p) => p.kind === "wikilink").map((p) => p.target)
  }
  assert.deepEqual(linksOf(cases[0]!), ["A", "B"])
  assert.deepEqual(linksOf(cases[1]!), ["A", "B"])
  assert.deepEqual(linksOf(cases[2]!), ["A", "B"])
  assert.deepEqual(linksOf(cases[3]!), ["A"])
  assert.deepEqual(linksOf(cases[4]!), ["A", "B"])
})
