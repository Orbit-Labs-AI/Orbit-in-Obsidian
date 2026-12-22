"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { createMockObsidian, loadDecisionModule, createEditor } = require("./helpers/mock-env.cjs");

const corePlacement = require(path.resolve(__dirname, "../../orbit-core/collab/placement.js"));
const ID = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b";

describe("PERF-04: linear scanning and line length guards", () => {
  const obsidian = createMockObsidian();
  const fences = loadDecisionModule("blocks.js", obsidian);
  const lists = fences;
  const placement = corePlacement;

  it("a line longer than MAX_SCAN_LINE is refused before any scan, and quote prefixes are read in one pass", () => {
    const spaces40k = " ".repeat(40000);
    const longHeading = `# ${" ".repeat(40000)}`;
    const longQuotes = `${"> ".repeat(20000)}text`;
    const longList = `${spaces40k}- item`;
    const longTicks = `${"`".repeat(20000)}js`;

    assert.equal(corePlacement.headingOf(longHeading), null);
    assert.equal(lists.listItem(longList), null);
    assert.equal(lists.cleanQuestion(longHeading), "");
    assert.equal(fences.fenceOpener(longTicks), null);
    assert.deepEqual(fences.unquote(longQuotes), { depth: 20000, quote: "> ".repeat(20000), rest: "text" });
    assert.equal(fences.splitLinePrefix(longQuotes).body, "text");
  });

  it("checks blockedAtLine per-line without full-document getRange string slicing", () => {
    const docLines = [
      "---",
      "title: Test",
      "---",
      "# Header",
      "```js",
      "const x = 1;",
      "```",
      "Body text",
      "<!-- hidden",
      "inside comment",
      "-->",
      "Outside",
    ];
    const editor = createEditor(docLines.join("\n"));
    assert.equal(placement.blockedAtLine(editor, 1, 0), true, "frontmatter should be blocked");
    assert.equal(placement.blockedAtLine(editor, 5, 0), true, "code fence should be blocked");
    assert.equal(placement.blockedAtLine(editor, 9, 0), true, "HTML comment should be blocked");
    assert.equal(placement.blockedAtLine(editor, 7, 4), false, "plain body should be open");
    assert.equal(placement.blockedAtLine(editor, 11, 0), false, "line after comment should be open");
    assert.equal(editor.getRangeCalls, 0, "blockedAtLine must not allocate full-document getRange strings");
  });

  it("DecisionSlashSuggest fast-rejects oversized lines and detects inside quotes/lists without getRange", () => {
    const app = {
      vault: { configDir: ".obsidian", getAbstractFileByPath: () => null },
      metadataCache: { getFileCache: () => null },
      workspace: { on() {}, getLeavesOfType: () => [], getActiveViewOfType: () => null },
      plugins: { plugins: {} },
    };
    const PluginClass = loadDecisionModule("plugin.js", obsidian);
    const plugin = new PluginClass(app, { id: "orbit-decisions", version: "0.0.9" });
    let capturedSuggest = null;
    plugin.registerEditorSuggest = s => { capturedSuggest = s; };
    plugin.onload();
    assert.ok(capturedSuggest, "plugin must register DecisionSlashSuggest");

    const file = new obsidian.TFile("Notes/test.md");
    const longEditor = createEditor(`${" ".repeat(4500)}/vote`);
    assert.equal(capturedSuggest.onTrigger({ line: 0, ch: 4505 }, longEditor, file), null);
    assert.equal(longEditor.getRangeCalls, 0);

    const quoteEditor = createEditor("> Context line\n> /vote");
    const hit = capturedSuggest.onTrigger({ line: 1, ch: 7 }, quoteEditor, file);
    assert.deepEqual(hit, {
      start: { line: 1, ch: 2 },
      end: { line: 1, ch: 7 },
      query: "vote",
    });
    assert.equal(quoteEditor.getRangeCalls, 0, "onTrigger must use blockedAtLine instead of getRange");

    const fencedEditor = createEditor("```md\n> /vote\n```");
    assert.equal(capturedSuggest.onTrigger({ line: 1, ch: 7 }, fencedEditor, file), null);
    assert.equal(fencedEditor.getRangeCalls, 0);
  });
});

describe("S4-13: preserve blockquote, callout headers, and parent list indentation", () => {
  const obsidian = createMockObsidian();
  const placement = corePlacement;
  const blocks = loadDecisionModule("blocks.js", obsidian);
  const lists = blocks;
  const block = blocks.decisionBlock(ID);

  it("page and section ends refuse a vote inside an unfinished block before any write, but allow its closing line", () => {
    for (const [open, close] of [["```js", "```"], ["~~~", "~~~"], ["%%", "%%"], ["<!--", "-->"]]) {
      const raw = "# Sprint\r\n\r\n" + open + "\r\nExample\r\n  \r\n\r\n";
      for (const insert of [{}, { heading: "Sprint" }]) {
        assert.throws(() => placement.placeBlock(raw, insert, { block }), err => err.code === "invalid" && err.values.line === 3 && loadDecisionModule("providers.js", obsidian).agentError(err).message.includes("3"));
        const placed = placement.placeBlock(raw + close + "\r\n", insert, { block });
        assert.ok(placed.text.includes(close + "\r\n\r\n```orbit-decision\r\n"));
      }
    }
    assert.throws(() => placement.placeBlock("---\ntitle: draft", {}, { block }), err => err.code === "invalid");
  });

  it("placeBlock preserves > quotes and [!callout] headers without col-0 blank separator lines", () => {
    const callout = [
      "> [!note] Architecture choice",
      "> Initial reasoning.",
      "> Follow-up point.",
    ].join("\n") + "\n";

    const placed = placement.placeBlock(callout, { after: "Initial reasoning." }, { block });
    const lines = placed.text.trimEnd().split("\n");
    for (const line of lines) {
      assert.ok(line.startsWith(">"), `Expected every line inside callout to stay quoted, saw: ${JSON.stringify(line)}`);
    }
    assert.ok(lines.includes("> ```orbit-decision"));
    assert.ok(lines.includes(`> {"id":"${ID}"}`));
    assert.ok(lines.includes("> ```"));
  });

  it("placeBlock preserves parent list continuation indentation for list targets", () => {
    const note = [
      "- Parent topic",
      "  - Nested option",
      "- Sibling topic",
    ].join("\n") + "\n";

    const placed = placement.placeBlock(note, { line: 1 }, { block });
    const lines = placed.text.split("\n");
    assert.ok(lines.includes("  ```orbit-decision"), `Expected 2-space indented opener in:\n${placed.text}`);
    assert.ok(lines.includes(`  {"id":"${ID}"}`));
    assert.ok(lines.includes("  ```"));
  });

  it("commandSource & insertBlock keep blockquote and callout integrity and undo cleanly", () => {
    const note = [
      "> [!info] Team Review",
      "> ",
      "> Existing comment",
    ].join("\n");
    const file = new obsidian.TFile("Notes/callout.md");
    const editor = createEditor(note);
    editor.setCursor({ line: 1, ch: 2 });
    const leafView = { file, editor };
    const app = {
      vault: { getAbstractFileByPath: p => (p === file.path ? file : null) },
      workspace: { getLeavesOfType: () => [{ view: leafView }] },
    };

    const source = blocks.commandSource(app, editor, { file, editor });
    assert.equal(source.prefix, "> ");
    assert.equal(source.replaceEmptyLine, true);
    assert.equal(editor.getRangeCalls, 0, "commandSource must use blockedAtLine without getRange");
    const placementInfo = blocks.insertBlock(source, ID);
    const resultLines = editor.getValue().split("\n");
    for (const line of resultLines) {
      assert.ok(line.startsWith(">"), `Expected unbroken blockquote/callout, saw: ${JSON.stringify(line)}`);
    }
    assert.ok(resultLines.includes("> ```orbit-decision"));
    assert.ok(editor.getRangeCalls <= 1, "insertBlock reads only the replaced target range");

    app.workspace.getLeavesOfType = () => [{ view: { file, editor } }];
    return blocks.removePlacement(app, placementInfo).then(() => {
      assert.equal(editor.getValue(), note);
    });
  });

  it("a vote inserted after a quoted line that holds text starts on the next line and leaves that line as it was", () => {
    const note = [
      "> Existing comment",
      "after",
    ].join("\n");
    const file = new obsidian.TFile("Notes/quote.md");
    const editor = createEditor(note);
    editor.setCursor({ line: 0, ch: 5 });
    const app = {
      vault: { getAbstractFileByPath: p => (p === file.path ? file : null) },
      workspace: { getLeavesOfType: () => [{ view: { file, editor } }] },
    };
    const source = blocks.commandSource(app, editor, { file, editor });
    assert.equal(source.prefix, "> ");
    assert.equal(source.replaceEmptyLine, false);
    blocks.insertBlock(source, ID);
    const lines = editor.getValue().split("\n");
    assert.equal(lines[0], "> Existing comment");
    assert.equal(lines[1], "> ```orbit-decision");
    assert.deepEqual(lines.slice(0, -1).filter(line => !line.startsWith(">")), []);
    assert.equal(lines.at(-1), "after");
  });

  it("parseListSelection handles quoted lists uniformly and propagates prefix", () => {
    const quoted = [
      "> Which database?",
      "> - SQLite",
      "> - Postgres",
    ];
    const parsed = lists.parseListSelection(quoted);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.prefix, "> ");
    assert.equal(parsed.question, "Which database?");
    assert.deepEqual(parsed.options, ["SQLite", "Postgres"]);

    const mixed = [
      "> - One",
      "- Two",
    ];
    assert.equal(lists.parseListSelection(mixed).code, "outside");
  });
});
