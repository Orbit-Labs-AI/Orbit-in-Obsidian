import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pick = require("../../orbit-core/comments/structure-mode.js");
const { parseStructure, extentOf } = require("../../orbit-core/collab/structure.js");
const { quoteMarkdown } = require("../../orbit-core/collab/excerpt.js");

const NOTE = ["# Guide", "", "Intro line one", "line two", "", "- first", "  - nested", "- second", "", "## Data", "", "| A | B |", "| - | - |", "| 1 | 2 |", "| 3 | 4 |", "", "```js", "x", "", "y", "```", "", "> [!note] Title", "> body one", "> body two", "", "Tail"].join("\n");
const parsed = parseStructure(NOTE);
const on = line => pick.hitLine(parsed, line);
const kindAt = line => on(line)?.kind ?? null;

test("a pointer on a blank line between blocks hits no block, so the selection and the candidate frame keep still", () => {
  for (const line of [1, 4, 8, 10, 15, 21, 25]) assert.equal(on(line), null, `line ${line}`);
});

test("a pointer on a heading line hits the heading, and its selection covers the heading's whole section", () => {
  assert.equal(kindAt(9), "heading");
  const span = pick.spanOf(on(9));
  assert.equal(span.from, parsed.starts[9]);
  assert.equal(span.endLine, NOTE.split("\n").length - 1);
});

test("a pointer on a nested list item hits that item, and on the parent's own line the parent item", () => {
  assert.equal(on(6).kind, "item"); assert.equal(on(6).line, 6);
  assert.equal(on(5).kind, "item"); assert.equal(on(5).line, 5);
  assert.ok(pick.nestedIn(on(6), on(5)));
});

test("a blank line inside a fenced code block hits the code block", () => {
  assert.equal(kindAt(18), "code");
  assert.equal(on(18), on(17));
});

test("every line of a table and of a callout hits the whole table or callout", () => {
  for (const line of [11, 12, 13, 14]) assert.equal(kindAt(line), "table");
  for (const line of [22, 23, 24]) assert.equal(kindAt(line), "callout");
});

test("a selection of two blocks covers both and everything between them and counts its top-level structures", () => {
  const span = pick.spanOf(on(2), on(7));
  assert.equal(span.from, parsed.starts[2]);
  assert.equal(span.to, parsed.starts[7] + "- second".length);
  assert.deepEqual(pick.spanBlocks(parsed, span).map(block => block.line), [2, 5, 7]);
  assert.equal(pick.exactBlock(parsed, span), null);
});

test("the anchor and the focus may come in either order and give the same range", () => {
  const forward = pick.spanOf(on(2), on(13)), backward = pick.spanOf(on(13), on(2));
  assert.equal(forward.from, backward.from); assert.equal(forward.to, backward.to);
});

test("a selection that equals one structure is that structure; growing reaches the item, the list, then the section", () => {
  assert.equal(pick.exactBlock(parsed, pick.spanOf(on(11))).kind, "table");
  const item = pick.growSpan(parsed, pick.spanOf(on(6)));
  assert.equal(item.block.kind, "item"); assert.equal(item.block.line, 5);
  const list = pick.growSpan(parsed, item);
  assert.equal(list.block.kind, "list");
  const section = pick.growSpan(parsed, list);
  assert.equal(section.block.kind, "heading"); assert.equal(section.block.line, 0);
  assert.equal(pick.exactBlock(parsed, list).kind, "list");
});

test("growing from an item that its list holds alone goes on to the section, past the list with the same lines, and reaches that list only when nothing is larger", () => {
  const nested = parseStructure(["# Plan", "", "- top", "  - middle", "    - deep", "", "Tail"].join("\n"));
  const at = line => pick.hitLine(nested, line);
  const middle = pick.growSpan(nested, pick.spanOf(at(4)));
  assert.deepEqual([middle.block.kind, middle.block.line], ["item", 3]);
  const top = pick.growSpan(nested, middle);
  assert.deepEqual([top.block.kind, top.block.line], ["item", 2]);
  assert.equal(pick.growSpan(nested, top).block.kind, "heading");
  const alone = parseStructure(["- only", "  - inner"].join("\n"));
  const only = pick.growSpan(alone, pick.spanOf(pick.hitLine(alone, 1)));
  assert.equal(only.block.kind, "item");
  assert.equal(pick.growSpan(alone, only)?.block.kind, "list");
});

test("shrinking takes the first structure inside the selection", () => {
  const list = pick.growSpan(parsed, pick.growSpan(parsed, pick.spanOf(on(6))));
  assert.equal(pick.shrinkSpan(parsed, list).anchor.line, 5);
});

test("arrow steps walk the basic blocks in document order and leave a grown structure at its end", () => {
  assert.equal(pick.stepBlock(parsed, on(5), 1).line, 6);
  assert.equal(pick.stepBlock(parsed, on(7), 1).line, 9);
  assert.equal(pick.stepBlock(parsed, on(9), -1).line, 7);
  const list = pick.growSpan(parsed, pick.spanOf(on(5))).block;
  assert.equal(pick.stepBlock(parsed, list, 1).line, 9);
  assert.equal(pick.stepBlock(parsed, null, 1).line, 0);
  assert.equal(pick.stepBlock(parsed, null, -1).line, 26);
});

test("after an edit the selection's offsets find the same blocks again", () => {
  const span = pick.spanOf(on(5), on(13));
  const edited = parseStructure("New first line\n\n" + NOTE), shift = "New first line\n\n".length;
  const again = pick.remapSpan(edited, span.from + shift, span.to + shift);
  assert.equal(again.from, span.from + shift); assert.equal(again.to, span.to + shift);
  assert.equal(pick.remapSpan(edited, 0, 0).anchor.kind, "paragraph");
});

test("the candidate frame stays while the pointer is within its rectangle and the slack, and moves beyond it", () => {
  const rect = { left: 10, right: 110, top: 20, bottom: 60 };
  assert.ok(pick.withinRect(rect, 10 - pick.HOVER_SLACK_PX, 60 + pick.HOVER_SLACK_PX));
  assert.ok(!pick.withinRect(rect, 10 - pick.HOVER_SLACK_PX - 1, 40));
  assert.ok(!pick.withinRect(null, 50, 40));
});

test("a quote that starts inside a table keeps the table's header rows so it renders as a table", () => {
  const from = NOTE.indexOf("| 3 |");
  assert.equal(quoteMarkdown(NOTE, from + 2, from + 5), "| A | B |\n| - | - |\n| 3 | 4 |");
});

test("a quote that ends inside a table keeps whole rows", () => {
  const from = NOTE.indexOf("Intro"), to = NOTE.indexOf("| 1 |") + 3;
  const quote = quoteMarkdown(NOTE, from, to);
  assert.ok(quote.endsWith("| 1 | 2 |"), quote);
  assert.ok(quote.includes("| A | B |\n| - | - |"), quote);
});

test("a quote that starts inside a callout keeps the callout's title line and its markers", () => {
  const from = NOTE.indexOf("body two");
  assert.equal(quoteMarkdown(NOTE, from, from + 8), "> [!note] Title\n> body two");
  assert.equal(quoteMarkdown(NOTE, from, NOTE.length), "> [!note] Title\n> body two\n\nTail");
});

test("a quote of a whole callout renders as the callout, not as its bare marker text", () => {
  const from = NOTE.indexOf("> [!note]"), to = NOTE.indexOf("body two") + 8;
  assert.equal(quoteMarkdown(NOTE, from, to), "> [!note] Title\n> body one\n> body two");
});

test("a structure selection's range is the extent the stored structure anchor uses", () => {
  for (const block of pick.basicBlocks(parsed)) {
    const span = pick.spanOf(block), extent = extentOf(block);
    assert.deepEqual([span.from, span.to], [extent.from, extent.to]);
  }
});
