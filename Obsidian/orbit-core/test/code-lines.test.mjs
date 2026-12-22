import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { codeLines } = require("../markdown/code-lines.js");
const { escapeHtmlOutsideCode } = require("../markdown/safe-markdown.js");

const IMAGE = "![shot](https://example.org/shot.png)";
const DRAWN_BY_OBSIDIAN = {
  "a fence that is a table row": ["a | b", "-|-", "~~~|x", IMAGE, "~~~"],
  "an item that cannot interrupt its paragraph": ["text", "2. ~~~", "   ~~~", "~~~", IMAGE, "~~~"],
  "an item whose marker ends in a tab": ["-\t~~~", "  ~~~", "~~~", IMAGE],
  "a lazy line in the item of a fence": ["- a", "lazy", "  ~~~", "~~~", "~~~", IMAGE],
  "a fence whose item ends before it": ["- a", "lazy", "  ~~~", "", "text", "  ~~~", "~~~", IMAGE],
  "a fence below a rule that looks like items": ["* * *", "  ~~~", "~~~", IMAGE],
  "a formula whose item ends before it": ["- a", "  $$", "", "text", "", "  $$", "~~~", "$$", IMAGE, "~~~"],
  "a formula that Obsidian does not open": ["$$ a $ b", "$$", "~~~", "$$", IMAGE, "~~~"],
  "a formula in a lazy line": ["-", "$$", "~~~$$", "~~~", IMAGE],
  "a fence in a hidden comment": ["%%", "~~~", "%%", IMAGE],
  "a fence behind a hidden comment": ["%%", "a", "%% ~~~", "~~~", IMAGE],
  "a reference whose address is the fence": ["[r]:", "~~~", IMAGE, "~~~"],
  "a reference whose title holds a fence": ["[r]: x", "\"a", "~~~", "b\"", IMAGE, "~~~"],
  "a label that holds a fence": ["[a", "~~~", "b]: x", IMAGE, "~~~"],
  "properties that hold a fence": ["---", "~~~", "---", IMAGE],
  "a byte order mark before the fence": ["\uFEFF~~~", "~~~", IMAGE],
  "a fence behind a space and a tab": [" \t~~~", "~~~", IMAGE],
  "a fence in a long footnote": ["[^1]: " + "a".repeat(1100), "~~~", "", IMAGE, "~~~"],
  "a hidden comment in a long footnote": ["[^1]: " + "a".repeat(1100), "%%", "", "~~~", "%%", "", "b", "", "~~~", IMAGE],
  "an indented paragraph after a lazy line": ["- a", "lazy", "", "    " + IMAGE],
  "an indented paragraph after a line that holds a tab": ["a", "\t", "\t" + IMAGE],
  "a fence in a long footnote of two paragraphs": ["[^1]: " + "a".repeat(1100), "", "    b", "~~~", "", IMAGE, "~~~"],
  "an indented paragraph of a footnote": ["a[^1]", "", "[^1]:", "     ", "b", "", "    " + IMAGE],
};

test("code that Obsidian may read as text is never left as written: it draws the image in each of these texts", () => {
  for (const [name, lines] of Object.entries(DRAWN_BY_OBSIDIAN)) {
    const at = lines.findIndex(line => line.endsWith(IMAGE));
    assert.notEqual(codeLines(lines)[at], "kept", name);
    assert.ok(!escapeHtmlOutsideCode(lines.join("\n")).includes("!["), name);
  }
});

test("a code block at the start of a line keeps its text for plugins that draw it, whatever ordinary text stands before it", () => {
  const block = ["```mermaid", "classDiagram", "<<interface>> Shape", "```"];
  for (const before of [
    ["Run this:"],
    ["1. First"],
    ["- a", "  ~~~", "  code", "  ~~~", ""],
    ["1. a", "   1. b", "      ~~~", "      code", "      ~~~", ""],
    ["- a", "\t~~~", "\tcode", "\t~~~", ""],
    ["> ~~~", "> code", "> ~~~", ""],
    ["$$", "x", "$$"],
    ["1. a", "   $$", "   x", "   $$", ""],
    ["%%", "hidden", "%%", ""],
    ["[r]: https://example.org/a \"title\"", ""],
    ["| a | b |", "| - | - |", "| 1 | 2 |", ""],
  ]) assert.deepEqual(codeLines([...before, ...block]).slice(-block.length), block.map(() => "kept"), before.join(" / "));
  assert.deepEqual(codeLines(["a", "", "    code", "", "\tcode"]), ["text", "text", "kept", "text", "kept"]);
});

test("a class diagram in a list item, a quote or a callout reaches the plugin that draws it unchanged", () => {
  const diagram = ["```mermaid", "classDiagram", "<<interface>> Shape", "<<value_type2>> Size", "Shape : first<br/>second<br>third", "```"];
  for (const [first, indent] of [["- a", "  "], ["1. a", "   "], ["> a", "> "], ["> [!note] a", "> "], ["- > a", "  > "]]) {
    const text = [first, ...diagram.map(line => indent + line)].join("\n");
    assert.equal(escapeHtmlOutsideCode(text), text, first);
  }
});

test("of the tags in such a code block only the <<name>> and the line breaks of a diagram stay whole", () => {
  const sent = escapeHtmlOutsideCode("- a\n  ~~~\n  <b>> <<b>> <br/> <br a>\n  ~~~");
  assert.equal(sent.replaceAll("\u2060", "|"), "- a\n  ~~~\n  <|b>> <<b>> <br/> <|br a>\n  ~~~");
});
