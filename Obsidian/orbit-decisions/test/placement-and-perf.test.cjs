"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost } = require("./helpers/decision-host.cjs");

const ID = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b", PAGE = "Notes/Plan.md";

async function placementHost(t, text = "") {
  const host = await decisionHost(t, { files: { [PAGE]: text } });
  const blocks = host.source("orbit-decisions/src/blocks.js"), placement = host.source("orbit-core/collab/placement.js");
  return { host, blocks, placement, block: blocks.decisionBlock(ID) };
}

async function openEditor(host, line = 0, ch = 0) {
  const view = await host.openNote(PAGE, { line, ch }), { editor } = view, { getRange } = editor, read = { ranges: 0 };
  editor.getRange = (...args) => { read.ranges += 1; return getRange.apply(editor, args); };
  return { view, editor, read, file: view.file };
}

describe("reading the lines around a vote costs no more than those lines", () => {
  it("a line longer than MAX_SCAN_LINE is refused before any scan, and quote prefixes are read in one pass", async t => {
    const { blocks, placement } = await placementHost(t);
    const longHeading = "# " + " ".repeat(40000), longQuotes = "> ".repeat(20000) + "text";
    assert.equal(placement.headingOf(longHeading), null);
    assert.equal(blocks.listItem(" ".repeat(40000) + "- item"), null);
    assert.equal(blocks.cleanQuestion(longHeading), "");
    assert.equal(blocks.fenceOpener("`".repeat(20000) + "js"), null);
    assert.deepEqual(blocks.unquote(longQuotes), { depth: 20000, quote: "> ".repeat(20000), rest: "text" });
    assert.equal(blocks.splitLinePrefix(longQuotes).body, "text");
  });

  it("a line inside front matter, a code block or a comment is told from an open one without reading a range of the note", async t => {
    const { host, placement } = await placementHost(t, ["---", "title: Test", "---", "# Header", "```js", "const x = 1;", "```", "Body text", "<!-- hidden", "inside comment", "-->", "Outside"].join("\n"));
    const { editor, read } = await openEditor(host), blocked = [[1, 0], [5, 0], [9, 0], [7, 4], [11, 0]].map(([line, ch]) => placement.blockedAtLine(editor, line, ch));
    assert.deepEqual(blocked, [true, true, true, false, false], "front matter, code, comment, body, after the comment");
    assert.equal(read.ranges, 0);
  });

  it("the slash command refuses an oversized line, works inside quotes and not inside a code block, and reads no range of the note", async t => {
    const { host } = await placementHost(t), { editor, read, file } = await openEditor(host), [suggest] = host.suggests;
    const typed = (text, cursor) => { editor.setValue(text); editor.setCursor(cursor); return suggest.onTrigger(editor.getCursor(), editor, file); };
    assert.equal(typed(" ".repeat(4500) + "/vote", { line: 0, ch: 4505 }), null);
    assert.deepEqual(typed("> Context line\n> /vote", { line: 1, ch: 7 }), { start: { line: 1, ch: 2 }, end: { line: 1, ch: 7 }, query: "vote" });
    assert.equal(typed("```md\n> /vote\n```", { line: 1, ch: 7 }), null);
    assert.equal(read.ranges, 0);
  });
});

describe("a vote's block continues the quote, the callout or the list it is put into", () => {
  it("page and section ends refuse a vote inside an unfinished block before any write, but allow its closing line", async t => {
    const { host, placement, block } = await placementHost(t), { agentError } = host.source("orbit-decisions/src/providers.js");
    for (const [open, close] of [["```js", "```"], ["~~~", "~~~"], ["%%", "%%"], ["<!--", "-->"]]) {
      const raw = "# Sprint\r\n\r\n" + open + "\r\nExample\r\n  \r\n\r\n";
      for (const insert of [{}, { heading: "Sprint" }]) {
        assert.throws(() => placement.placeBlock(raw, insert, { block }), error => error.code === "invalid" && error.values.line === 3 && agentError(error).message.includes("3"));
        const placed = placement.placeBlock(raw + close + "\r\n", insert, { block });
        assert.ok(placed.text.includes(close + "\r\n\r\n```orbit-decision\r\n"));
      }
    }
    assert.throws(() => placement.placeBlock("---\ntitle: draft", {}, { block }), error => error.code === "invalid");
  });

  it("in a callout every line of the block stays quoted, and no blank line splits the callout", async t => {
    const { placement, block } = await placementHost(t);
    const placed = placement.placeBlock("> [!note] Architecture choice\n> Initial reasoning.\n> Follow-up point.\n", { after: "Initial reasoning." }, { block });
    const lines = placed.text.trimEnd().split("\n");
    assert.deepEqual(lines.filter(line => !line.startsWith(">")), []);
    for (const line of ["> ```orbit-decision", `> {"id":"${ID}"}`, "> ```"]) assert.ok(lines.includes(line), line);
  });

  it("under a list item the block is indented as that item's text", async t => {
    const { placement, block } = await placementHost(t);
    const lines = placement.placeBlock("- Parent topic\n  - Nested option\n- Sibling topic\n", { line: 1 }, { block }).text.split("\n");
    for (const line of ["  ```orbit-decision", `  {"id":"${ID}"}`, "  ```"]) assert.ok(lines.includes(line), line);
  });

  it("a vote put into an empty line of a callout keeps the callout whole, and taking it out again restores the note", async t => {
    const note = "> [!info] Team Review\n> \n> Existing comment", { host, blocks } = await placementHost(t, note), { view, editor, read } = await openEditor(host, 1, 2);
    const source = blocks.commandSource(host.app, editor, view);
    assert.deepEqual([source.prefix, source.replaceEmptyLine, read.ranges], ["> ", true, 0]);
    const placed = blocks.insertBlock(source, ID), lines = editor.getValue().split("\n");
    assert.deepEqual(lines.filter(line => !line.startsWith(">")), []);
    assert.ok(lines.includes("> ```orbit-decision"));
    assert.ok(read.ranges <= 1, "only the line that is replaced is read");
    await blocks.removePlacement(host.app, placed);
    assert.equal(editor.getValue(), note);
  });

  it("a vote inserted after a quoted line that holds text starts on the next line and leaves that line as it was", async t => {
    const { host, blocks } = await placementHost(t, "> Existing comment\nafter"), { view, editor } = await openEditor(host, 0, 5);
    const source = blocks.commandSource(host.app, editor, view);
    assert.deepEqual([source.prefix, source.replaceEmptyLine], ["> ", false]);
    blocks.insertBlock(source, ID);
    const lines = editor.getValue().split("\n");
    assert.deepEqual([lines[0], lines[1], lines.at(-1)], ["> Existing comment", "> ```orbit-decision", "after"]);
    assert.deepEqual(lines.slice(0, -1).filter(line => !line.startsWith(">")), []);
  });

  it("a quoted list becomes options with its quote marks kept aside, and a list that is only partly quoted is refused", async t => {
    const { blocks } = await placementHost(t), { ok, prefix, question, options } = blocks.parseListSelection(["> Which database?", "> - SQLite", "> - Postgres"]);
    assert.deepEqual([ok, prefix, question, options], [true, "> ", "Which database?", ["SQLite", "Postgres"]]);
    assert.equal(blocks.parseListSelection(["> - One", "- Two"]).code, "outside");
  });
});
