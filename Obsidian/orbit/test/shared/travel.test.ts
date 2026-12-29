import assert from "node:assert/strict";
import { test } from "node:test";
import { join, slugs, travel, type TravelWays } from "../../src/shared/travel.ts";
import { parse } from "../../src/shared/markdown/parser.ts";
import { apply } from "../../src/shared/markdown/text.ts";

const tag = { tags: ["export.markdown-look"] };
const github: TravelWays = { reader: "github", language: "en", breaks: true };
const plain: TravelWays = { reader: "plain", language: "en", breaks: true };
const wordsOf = (markdown: string) => {
  const tree = parse(markdown);
  return (tree.roots.map((root) => tree.plainText(root)).join(" ").match(/[\p{L}\p{N}]+/gu) ?? []);
};
const counts = (words: readonly string[]) => {
  const map = new Map<string, number>();
  for (const word of words) map.set(word, (map.get(word) ?? 0) + 1);
  return map;
};
const assertWordsStay = (before: string, after: string) => {
  const kept = counts(wordsOf(after));
  for (const [word, count] of counts(wordsOf(before))) assert.ok((kept.get(word) ?? 0) >= count, `word "${word}" is still there`);
};

const isPunct = (ch: string | undefined) => ch !== undefined && /[\p{P}\p{S}]/u.test(ch);
const isSpace = (ch: string | undefined) => ch === undefined || /\s/u.test(ch);
const closesCommonMark = (text: string, from: number, to: number, style: string) => {
  const width = style === "italic" ? 1 : 2;
  const contentFrom = from + width, contentTo = to - width;
  if (contentTo <= contentFrom) return false;
  const openOk = !isSpace(text[contentFrom]) && (!isPunct(text[contentFrom]) || isSpace(text[from - 1]) || isPunct(text[from - 1]));
  const closeOk = !isSpace(text[contentTo - 1]) && (!isPunct(text[contentTo - 1]) || isSpace(text[to]) || isPunct(text[to]));
  return openOk && closeOk;
};
const afterOutgo = (markdown: string) => {
  const tree = parse(markdown), changes: { from: number; to: number; insert: string }[] = [];
  for (const block of tree.blocks()) {
    const loc = tree.locate(block);
    if (block.kind === "properties" || block.kind === "comment") changes.push({ from: loc.from, to: loc.to, insert: "" });
    if (block.kind === "paragraph" || block.kind === "cell" || block.kind === "heading")
      for (const part of tree.inline(block)) {
        if (part.kind === "wikilink") changes.push({ from: part.from, to: part.to, insert: part.alias ?? part.heading ?? part.target });
        else if (part.kind === "comment") changes.push({ from: part.from, to: part.to, insert: "" });
      }
  }
  const ordered = changes.sort((a, b) => a.from - b.from || a.to - b.to);
  const kept: typeof ordered = [];
  for (const change of ordered) { const previous = kept.at(-1); if (previous && change.from < previous.to) continue; kept.push(change); }
  return apply(markdown, kept);
};
const checkLooks = (markdown: string, reader: "github" | "plain") => {
  const tree = parse(markdown), masked = new Array<boolean>(markdown.length).fill(false);
  for (const block of tree.blocks()) {
    if (block.kind === "code" || block.kind === "formula") for (let i = tree.locate(block).from; i < tree.locate(block).to; i++) masked[i] = true;
    for (const span of tree.literals(block)) for (let i = span.from; i < span.to; i++) masked[i] = true;
    if (block.kind === "paragraph" || block.kind === "cell" || block.kind === "heading")
      for (const part of tree.inline(block))
        if (part.kind === "emphasis") assert.ok(closesCommonMark(markdown, part.from, part.to, part.style), `emphasis closes at ${part.from} of ${JSON.stringify(markdown.slice(part.from, part.to))}`);
  }
  let shown = "";
  for (let i = 0; i < markdown.length; i++) shown += masked[i] ? " " : markdown[i];
  assert.ok(!shown.includes("=="), "no == outside code");
  assert.ok(!shown.includes("[["), "no [[ outside code");
  if (reader === "plain") assert.ok(!shown.includes("[!"), "no callout marker outside code");
  else for (const match of shown.matchAll(/\[!/g)) {
    const line = markdown.slice(markdown.lastIndexOf("\n", match.index) + 1, markdown.indexOf("\n", match.index) < 0 ? undefined : markdown.indexOf("\n", match.index));
    assert.match(line, /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s|$)/, `only GitHub alerts keep [! : ${line}`);
  }
};

test("callouts become GitHub alerts with a bold open title, and map their kinds", tag, () => {
  assert.equal(travel("> [!warning] 潮位表换过一次\n> 12 月 9 日以后用新的潮位表。\n", github).text,
    "> [!WARNING]\n> **潮位表换过一次**\n>\n> 12 月 9 日以后用新的潮位表。\n");
  const kinds: [string, string][] = [["note", "NOTE"], ["info", "NOTE"], ["todo", "NOTE"], ["tip", "TIP"], ["hint", "TIP"], ["important", "IMPORTANT"], ["warning", "WARNING"], ["caution", "WARNING"], ["attention", "WARNING"], ["danger", "CAUTION"], ["error", "CAUTION"], ["bug", "CAUTION"], ["failure", "CAUTION"]];
  for (const [kind, mapped] of kinds)
    assert.equal(travel(`> [!${kind}]- Title\n> body\n`, github).text, `> [!${mapped}]\n> **Title**\n>\n> body\n`);
  assert.equal(travel("> [!warning]\n> body\n", github).text, "> [!WARNING]\n> body\n", "a callout without a title adds none");
  assert.equal(travel("> [!warning]- Title\n", github).text, "> [!WARNING]\n> **Title**\n", "open even without a body");
});

test("plain quotes show the title in bold, and the kind's name only when the title is missing", tag, () => {
  assert.equal(travel("> [!warning] 潮位表换过一次\n> body\n", plain).text, "> **潮位表换过一次**\n>\n> body\n");
  assert.equal(travel("> [!warning]\n> body\n", plain).text, "> **Warning**\n>\n> body\n");
  assert.equal(travel("> [!warning]\n", { ...plain, language: "zh" }).text, "> **警告**\n");
  assert.equal(travel("> [!tip]- Read before\n> body\n", { ...plain, language: "zh" }).text, "> **Read before**\n>\n> body\n");
});

test("unknown kinds and nested callouts turn into plain quotes for both readers", tag, () => {
  for (const ways of [github, plain]) {
    assert.equal(travel("> [!example] A sample\n> body\n", ways).text, "> **A sample**\n>\n> body\n");
    assert.equal(travel("> [!example]- A sample\n", ways).text, "> **A sample**\n");
    const nested = travel("> [!info]- Agenda\n> 1. survey dates\n>\n> > [!tip] Read before\n> > [[Budget 2027]]\n", ways).text;
    assert.ok(nested.includes("> > **Read before**\n"));
    assert.ok(!nested.includes("[!tip]"));
    if (ways.reader === "github") assert.ok(nested.startsWith("> [!NOTE]\n> **Agenda**\n>\n"));
    else assert.ok(nested.startsWith("> **Agenda**\n"));
  }
});

test("every bold, italic and struck passage CommonMark would not close moves its sign outside", tag, () => {
  for (const ways of [github, plain]) {
    assert.equal(travel("**结论：**黑腹", ways).text, "**结论**：黑腹");
    assert.equal(travel("**“重点”**是", ways).text, "**“重点**”是");
    assert.equal(travel("他说**“重点”**是", ways).text, "他说“**重点**”是");
    assert.equal(travel("*结论：*黑腹", ways).text, "*结论*：黑腹");
    assert.equal(travel("~~结论：~~黑腹", ways).text, "~~结论~~：黑腹");
    assert.equal(travel("**结论：**。", ways).text, "**结论：**。", "what CommonMark closes stays letter by letter");
    assert.equal(travel("**12 条样线**", ways).text, "**12 条样线**");
  }
});

test("highlights, line ends, footnotes and task marks travel for both readers", tag, () => {
  assert.equal(travel("==大滨鹬减少了三成==", github).text, "<mark>大滨鹬减少了三成</mark>");
  assert.equal(travel("==大滨鹬减少了三成==", plain).text, "**大滨鹬减少了三成**");
  assert.equal(travel("line one\nline two\n", github).text, "line one\\\nline two\n");
  assert.equal(travel("line one\nline two\n", plain).text, "line one  \nline two\n");
  assert.equal(travel("line one\nline two\n", { ...github, breaks: false }).text, "line one\nline two\n");
  assert.equal(travel("line one\\\nline two\n", github).text, "line one\\\nline two\n", "an explicit break stays");
  assert.equal(travel("line one  \nline two\n", plain).text, "line one  \nline two\n");
  assert.equal(travel("- [/] 整理照片\n- [-] 归档\n- [ ] 待定\n", github).text, "- [x] 整理照片\n- [x] 归档\n- [ ] 待定\n");
  assert.equal(travel("- [/] 整理照片\n", plain).text, "- [x] 整理照片\n");
  assert.equal(travel("数据来自现场[^1]。\n", github).text, "数据来自现场[^1]。\n");
  for (const ways of [github, plain]) {
    assert.equal(travel("gaps under two hours are filled in ^[Longer gaps are left out.]\n", ways).text,
      "gaps under two hours are filled in [^note-1]\n\n[^note-1]: Longer gaps are left out.\n");
    const two = travel("one ^[first] and ^[second]\n", ways).text;
    assert.ok(two.includes("one [^note-1] and [^note-2]\n\n[^note-1]: first\n[^note-2]: second\n"));
  }
});

test("mermaid stays for GitHub and becomes the drawn picture for plain, else code", tag, () => {
  const source = "Before\n\n```mermaid\nflowchart LR\n  A[Gauge] --> B[Fit]\n```\n\nAfter\n";
  const stayed = travel(source, github);
  assert.equal(stayed.text, source);
  assert.deepEqual(stayed.changes, []);
  assert.deepEqual(stayed.diagrams, []);
  const asked = travel(source, plain);
  assert.equal(asked.text, source);
  assert.deepEqual(asked.diagrams, [{ info: "mermaid", source: "flowchart LR\n  A[Gauge] --> B[Fit]" }]);
  const drawn = travel(source, { ...plain, drawn: () => "assets/chart-1.svg" });
  assert.equal(drawn.text, "Before\n\n![Diagram](assets/chart-1.svg)\n\nAfter\n");
  assert.deepEqual(drawn.diagrams, []);
  assert.equal(travel(source, { ...plain, language: "zh", drawn: () => "assets/chart-1.svg" }).text, "Before\n\n![示意图](assets/chart-1.svg)\n\nAfter\n");
  const kept = travel(source, { ...plain, drawn: () => null });
  assert.equal(kept.text, source);
  assert.equal(kept.diagrams.length, 1);
});

test("formulas stay, with blank lines around a block", tag, () => {
  const tight = "Before\n$$\nx = 1\n$$\nAfter\n";
  for (const ways of [github, plain]) {
    assert.equal(travel(tight, ways).text, "Before\n\n$$\nx = 1\n$$\n\nAfter\n");
    assert.equal(travel("Inline $x+1$ and\n\n$$\ny\n$$\n\n", ways).text, "Inline $x+1$ and\n\n$$\ny\n$$\n\n");
  }
});

const n1 = `---
type: report
authors: ["[[@ada]]", "[[@lin]]"]
owner: "[[@ada]]"
status: final
region: 东滩
created: 2026-12-02
---
# 东滩水鸟调查 2026 年冬季报告

调查组在 12 月走完全部 **12 条样线**，记录水鸟 34 种。
**结论：**黑腹滨鹬比去年多，==大滨鹬减少了三成==。
详见 [[去年的报告|2025 年报告]] 和 [[样线说明#三号样线]]。 ^k3f9x2

> [!warning] 潮位表换过一次
> 12 月 9 日以后用新的潮位表，旧数据没有改正。

## 主要数字

| 物种 | 2025 | 2026 | 变化 |
| --- | ---: | ---: | :---: |
| 黑腹滨鹬 | 4,120 | 5,310 | +29% |
| 大滨鹬 | 980 | 690 | −30% |

![[map-2026.png|480]]

%% 大滨鹬的数字还要和 [[@lin]] 核对 %%

## 下一步

- [x] 核对三号样线的原始记录
- [ ] 和保护区商量春季的时间
	- [ ] 先问李老师哪天方便
- [/] 整理照片，见 [[照片清单]]

1. 数据表先发给所有人。
2. 一周后定稿。

数据来自现场记录[^1]，方法见 [Wetlands International](https://www.wetlands.org) 的指南。

[^1]: 每条样线两人同时记录，取平均值。
`;

const n2 = `---
tags: [tides, model]
---
# A tide model for the east shore

The surface height is a sum of tidal parts, $h(t) = \\sum_i A_i \\cos(\\omega_i t + \\varphi_i)$, fitted by
least squares to eleven years of readings. Semantic line breaks are used in this note,
so that one changed clause is one changed line.

$$
\\varepsilon = \\frac{1}{n}\\sum_{t=1}^{n}\\bigl(h(t) - \\hat h(t)\\bigr)^2
$$

\`\`\`mermaid
flowchart LR
  A[Gauge] --> B[Clean] --> C[Fit]
  C --> D[Forecast]
\`\`\`

## Method

* readings every ten minutes
* gaps under two hours are filled in ^[Longer gaps are left out.]
* the fit runs in \`python 3.14\`:

  \`\`\`python title="fit.py"
  parts = fit(readings, periods=PERIODS)
  \`\`\`

<details>
<summary>Periods that were used</summary>

M2, S2, N2, K1 and O1.

</details>

Press <kbd>F5</kbd> to run it again. The gauge is described [in the manual][gauge].
See also ![[Gauge history#Repairs]]

[gauge]: https://example.org/gauge "Gauge manual"

***

Water is H~2~O here, not H<sub>2</sub>O.
`;

const n3 = `# Meeting on 3 December

@ada, @lin and @Claude were there. Notes by ada.

> [!info]- Agenda
> 1. survey dates
> 2. budget
>
> > [!tip] Read before
> > [[Budget 2027]]

## Decisions

\`\`\`orbit
tasks: Before the survey
project: East shore
due: this month
\`\`\`

We take the *second* week of March. <!-- orbit-task:7f3a -->
The old plan was ~~first week~~ dropped.

[Tide tables](https://example.org/tides "card")

\`\`\`dataview
TABLE status FROM #survey
\`\`\`

![[contract-draft.pdf]]
![Harbour at low tide](https://example.org/low.jpg)

The file is at [the share](file:///Volumes/team/survey.xlsx), the board at [here](obsidian://open?vault=Team&file=Board).

#survey #team/plan
`;

test("the three notes of M/notes look right in a GFM renderer, keep every word and settle on a second run", tag, () => {
  const notes: [string, string, boolean][] = [["n1", n1, true], ["n2", n2, false], ["n3", n3, true]];
  for (const [name, source, breaks] of notes) {
    for (const reader of ["github", "plain"] as const) {
      const ways: TravelWays = { reader, language: "zh", breaks };
      const once = travel(source, ways);
      assert.equal(apply(source, once.changes), once.text, `${name} ${reader}: changes make the text`);
      assert.deepEqual(once.changes, once.changes.toSorted((a, b) => a.from - b.from || a.to - b.to), "changes are in order");
      assertWordsStay(source, once.text);
      checkLooks(afterOutgo(once.text), reader);
      const twice = travel(once.text, ways);
      assert.equal(twice.text, once.text, `${name} ${reader}: second run changes nothing`);
      assert.deepEqual(twice.changes, []);
    }
  }
  const githubNotes = notes.map(([, source, breaks]) => travel(source, { reader: "github", language: "zh", breaks }).text).join("\n");
  assert.ok(!githubNotes.includes("[!warning]"));
  assert.ok(!githubNotes.includes("[!info]"));
  assert.ok(!githubNotes.includes("[!tip]"));
});

test("slugs follow GitHub, including repeated headings", tag, () => {
  assert.deepEqual(slugs(["Tides & winds", "Tides & winds", "Tides & winds"]), ["tides--winds", "tides--winds-1", "tides--winds-2"]);
  assert.deepEqual(slugs(["结论：黑腹", "A  B", "**Bold** title", "a_b-c", "foo-1", "foo", "foo"]), ["结论黑腹", "a--b", "bold-title", "a_b-c", "foo-1", "foo", "foo-2"]);
  assert.deepEqual(slugs(["[Text](https://example.org) and `code`"]), ["text-and-code"]);
});

test("join puts each title above its note, lowers level one headings and keeps labels apart", tag, () => {
  const one = "# Intro\nSee [the manual][ref] and note[^1].\n\n[ref]: https://a\n[^1]: first";
  const two = "# Intro\nSee [the manual][ref] and note[^1].\n\n[ref]: https://b\n\n[^1]: second";
  const joined = join([{ title: "First", text: one }, { title: "Second", text: two }]);
  assert.ok(joined.startsWith("# First\n\n## Intro\n"));
  assert.ok(joined.includes("# Second\n\n## Intro\n"));
  assert.ok(joined.includes("[the manual][ref]") && joined.includes("note[^1]"));
  assert.ok(joined.includes("[the manual][ref-2]"), "the second link reference was renamed with its definition");
  assert.ok(joined.includes("[ref-2]: https://b"));
  assert.ok(joined.includes("note[^1-2]"), "the second footnote was renamed with its definition");
  assert.ok(joined.includes("[^1-2]: second"));
  assert.ok(joined.includes("[^1]: first"));
  const plainNotes = join([{ title: "One", text: "## Kept\n\nText" }, { title: "Two", text: "No heading here" }]);
  assert.equal(plainNotes, "# One\n\n## Kept\n\nText\n\n# Two\n\nNo heading here\n");
});
