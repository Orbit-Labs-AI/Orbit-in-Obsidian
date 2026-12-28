import assert from "node:assert/strict"
import { test } from "node:test"
import { parse } from "../../../src/shared/markdown/parser.ts"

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

test("inline code tags and HTML tag attributes are protected spans while body text between non-code tags stays live", () => {
  const raw =
    '<code>[@Bob](orbit://a) [[No1]] #no1</code> <CODE class="x">[@Bob2](orbit://b)</CODE> ' +
    '<code title="</code>">[@Bob3](orbit://c)</code> ' +
    '<span title="[@Bob4](orbit://d) [[No2]] #no2">[@Live1](orbit://e)</span> ' +
    "<span title='[@Bob5](orbit://f)' data-x=[@Bob6](orbit://g)>[[Live2]] #live</span>"
  const tree = parse(raw)
  const block = tree.roots[0]!
  const parts = tree.inline(block)
  assert.deepEqual(
    parts.filter((p) => p.kind === "code").map((p) => raw.slice(p.from, p.to)),
    [
      "<code>[@Bob](orbit://a) [[No1]] #no1</code>",
      '<CODE class="x">[@Bob2](orbit://b)</CODE>',
      '<code title="</code>">[@Bob3](orbit://c)</code>',
    ],
  )
  assert.deepEqual(
    parts.filter((p) => p.kind === "link").map((p) => p.label),
    ["@Live1"],
  )
  assert.deepEqual(
    parts.filter((p) => p.kind === "wikilink").map((p) => p.target),
    ["Live2"],
  )
  assert.deepEqual(
    parts.filter((p) => p.kind === "tag").map((p) => p.name),
    ["live"],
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
  const plainTree = parse("say <code>a + b</code> now")
  assert.equal(plainTree.plainText(plainTree.roots[0]!), "say a + b now")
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
