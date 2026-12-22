import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const team = require("../collab/markdown.js");
const shared = require("../markdown/markdown.js");
const { maskLiterals } = require("../collab/mentions.js");
const { decisionBlocks } = require("../collab/decisions-tally.js");
const { placeBlock } = require("../collab/placement.js");
const { parseDocument } = require("../markdown/doc-ast.js");
const { fencedBlocks } = require("../markdown/fences.js");

const NOTE = "Notes/a.md";
const members = [{ id: "alice", login: "alice", name: "Alice" }, { id: "bob", login: "bob", name: "Bob" }];
const readers = {
  "the team's reader": { scan: text => team.scanMarkdown(NOTE, text, null, members), patch: (text, record, patch) => team.patchBlock(text, record, patch, false, members) },
  "the shared reader": { scan: text => shared.scanMarkdown(NOTE, text), patch: (text, record, patch) => shared.patchBlock(text, record, patch) },
};
const EXAMPLES = [["```js", "```"], ["~~~", "~~~"], ["$$", "$$"]];
const liveWords = text => maskLiterals(text).match(/@\w+/g)?.map(word => word.slice(1)) || [];
const taskTitles = text => Object.values(readers).map(({ scan }) => scan(text).filter(item => item.source.checkbox !== null).map(item => item.values.title.replace(/ @.*/, "")).join());
const readsTasks = (text, titles) => assert.deepEqual(taskTitles(text), [titles, titles], text);

describe("code examples, formulas and comments in list items and quotes", () => {
  it("an example belongs to its item for the same indentation as in Obsidian, counted in columns", () => {
    const indents = ["", " ", "  ", "   ", "    ", "     ", "      ", "       ", "        ", "\t", " \t", "  \t", "   \t", "\t ", "\t  ", "\t   ", "\t    ", "\t\t", "\t\t\t"];
    const recorded = {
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
    };
    for (const [marker, rows] of Object.entries(recorded)) for (const [below, row] of ["", "\n"].map((gap, i) => [gap, rows[i]])) {
      const read = indents.map((indent, i) => {
        const words = liveWords(marker + "a\n" + below + indent + "~~~\n" + indent + "@inside\n" + /^ */.exec(marker)[0] + marker.trim().split(/\s/)[0] + " @next\n");
        return row[i] === "?" ? "?" : words.includes("inside") ? "." : words.includes("next") ? "I" : "T";
      });
      assert.equal(read.join(""), row, JSON.stringify(marker + below));
    }
  });

  const forms = {
    "a list item": (open, close, row) => ["- [ ] Ship\n\t" + open + "\n\t" + row + "\n\t" + close + "\n- [ ] Next\n", 0],
    "a nested item": (open, close, row) => ["- [ ] Release\n\t- [ ] Ship\n\t\t" + open + "\n\t\t" + row + "\n\t\t" + close + "\n- [ ] Next\n", 1],
    "a nested item continued with Shift+Enter": (open, close, row) => ["- [ ] Release\n\t- [ ] Ship\n\t  " + open + "\n\t  " + row + "\n\t  " + close + "\n- [ ] Next\n", 1],
    "a numbered item": (open, close, row) => ["1. [ ] Ship\n\t" + open + "\n\t" + row + "\n\t" + close + "\n2. [ ] Next\n", 0],
    "an item in a quote": (open, close, row) => ["> - [ ] Ship\n> \t" + open + "\n> \t" + row + "\n> \t" + close + "\n> - [ ] Next\n", 0],
  };
  for (const [where, form] of Object.entries(forms)) {
    it("checking a to-do leaves an example below it alone when that is indented with Tab: " + where, () => {
      for (const [open, close] of EXAMPLES) for (const eol of ["\n", "\r\n"]) for (const [name, { scan, patch }] of Object.entries(readers)) {
        const [text, line] = form(open, close, "const a = 1;"), raw = text.replaceAll("\n", eol), record = scan(raw).find(item => item.source.line === line);
        assert.equal(patch(raw, record, { status: "done" }), raw.replace("[ ] Ship", () => "[x] Ship ^orbit-" + record.id), name + " " + open);
      }
    });
    it("nothing in an example indented with Tab is a task, a mention or a link: " + where, () => {
      for (const [open, close] of EXAMPLES) for (const eol of ["\n", "\r\n"]) {
        const raw = form(open, close, "- [ ] ask @bob about [[Page]]")[0].replaceAll("\n", eol);
        readsTasks(raw, /Release/.test(raw) ? "Release,Ship,Next" : "Ship,Next");
        assert.deepEqual(liveWords(raw), [], open);
        assert.deepEqual(parseDocument(raw).links, [], open);
      }
    });
  }

  it("lines pasted without indentation stay in the example of their item, and what follows it is read", () => {
    for (const [open, close] of EXAMPLES) for (const pad of ["\t", "  "]) for (const first of ["- [ ] Ship\n" + pad + open, "- [ ] " + open]) {
      const raw = first + "\nlet a = @inside;\n> @quoted\n" + pad + close + "\n" + pad + "@after\n\n- [ ] Next @next\n";
      assert.deepEqual(liveWords(raw), ["after", "next"], raw);
      readsTasks(raw, taskTitles(first)[0] + ",Next");
    }
    assert.deepEqual(fencedBlocks("- a\n\t~~~js\nlet a;\n\t\tb();\n\t~~~\n- c").map(block => [block.line, block.end, block.body]), [[1, 4, "let a;\n\tb();"]]);
    assert.deepEqual(liveWords("> - a\n>   ~~~\n> @inside\n>   ~~~\n>   @after\n"), ["after"]);
    assert.deepEqual(liveWords("- a\n\t$$\n\tx @inside\n$$\n@after\n"), ["after"]);
  });

  it("a line without the mark of its quote ends an example in that quote", () => {
    for (const raw of ["> ~~~\n> @inside\n@next\n", "> > ~~~\n> > @inside\n> @next\n", "- > ~~~\n  > @inside\n  @next\n", "- > ~~~\n  > @inside\n@next\n"]) assert.deepEqual(liveWords(raw), ["next"], raw);
  });

  it("a bullet, a number, a heading, a rule or an empty line ends an unfinished example in an item", () => {
    for (const end of ["- @next", "* @next", "1. @next", "# @next", "---\n@next", "\n@next"]) for (const pad of ["\t", "  "]) {
      assert.deepEqual(liveWords("- a\n" + pad + "~~~\n" + pad + "@inside\n" + end + "\n"), ["next"], JSON.stringify(end));
    }
  });

  it("an item goes on below a line without indentation, so an example after that line is still an example", () => {
    for (const raw of [
      "- a\nwraps\n\t~~~\n\t@inside\n\t~~~\n\n@next\n",
      "- a\nwraps\n    ~~~\n    @inside\n    ~~~\n\n@next\n",
      "- a\n\t- b\nwraps\n\t\t~~~\n\t\t@inside\n\t\t~~~\n\n@next\n",
      "- a\n  - b\nwraps\n\n    ~~~\n    @inside\n    ~~~\n\n@next\n",
      "> - a\n> wraps\n> \t~~~\n> \t@inside\n> \t~~~\n\n@next\n",
    ]) assert.deepEqual(liveWords(raw), ["next"], raw);
    assert.deepEqual(liveWords("- a\n\nnew paragraph\n\t~~~\n\t@text\n"), ["text"]);
  });

  it("the least indented line decides how much a wide list marker takes from the lines below it", () => {
    assert.deepEqual(liveWords("  2. a\n    4. ~~~\n       @inside\n       ~~~\n       @after\n"), ["after"]);
  });

  it("a comment that begins at the left edge below an item is a block of its own, up to its closing mark", () => {
    readsTasks("- [ ] Ship\n%%\n\n- [ ] Hidden\n%%\n- [ ] Next\n", "Ship,Next");
    readsTasks("- [ ] Ship\n<!--\n- [ ] Hidden\n-->\n- [ ] Next\n", "Ship,Next");
    assert.deepEqual(liveWords("- a\n%% @hidden %%\n\t~~~\n\t@inside\n\t~~~\n\n@next\n"), ["next"]);
  });

  it("a to-do in a comment is no task when its item was wrapped at the left edge before", () => {
    for (const lead of ["", "> "]) readsTasks(["- [ ] Ship", "wraps", "  %%", "  - [ ] Hidden", "  %%", "- [ ] Next", ""].map(line => (line ? lead + line : line)).join("\n"), "Ship,Next");
  });

  it("an example that is indented by a tab without a list is code up to its closing mark, and text when a paragraph runs into it", () => {
    for (const pad of ["\t", "    ", "\t\t"]) for (const [open, close] of EXAMPLES) {
      const raw = "Text\n\n" + pad + open + "\n" + pad + "@inside\n" + pad + close + "\n";
      assert.deepEqual(liveWords(raw + "@after\n"), ["after"], raw);
      assert.deepEqual(liveWords(raw.replace(/\n[^\n]*\n$/, "\n@after\n")), ["after"], raw);
      assert.ok(placeBlock(raw, {}, { block: "VOTE" }).text.endsWith("\n\nVOTE\n"), raw);
      assert.deepEqual(fencedBlocks(raw), []);
    }
    assert.deepEqual(liveWords("Text\n\t~~~\n\t@text\n\t~~~\n"), ["text"]);
    assert.deepEqual(liveWords(">\t~~~\n>\t@inside\n>\t~~~\n@after\n"), ["after"]);
  });

  it("a vote in an item indented with Tab is found, and code keeps the tabs inside it", () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    assert.deepEqual(decisionBlocks("- a\n\t```orbit-decision\n\t{\"id\": \"" + id + "\"}\n\t```\n"), [{ line: 1, id }]);
    assert.equal(fencedBlocks("- a\n\t```js\n\tif (x) {\n\t\ty();\n\t}\n\t```\n")[0].body, "if (x) {\n\ty();\n}");
  });
});

describe("the ID of an item or callout that begins with a code example", () => {
  const marked = (raw, line, { scan, patch }) => {
    const record = scan(raw).find(item => item.source.line === line), next = patch(raw, record, {}), again = scan(next).find(item => item.id === record.id);
    assert.ok(again?.source.stable, next);
    return { next: next.replaceAll(record.id, "ID"), again };
  };

  it("stands below the example, however deep the item is indented", () => {
    for (const [raw, line, id] of [
      ["- [ ] ~~~js\n  code\n  ~~~\n", 0, "  ^orbit-ID"],
      ["- a\n  - b\n    - [ ] ~~~js\n      code\n      ~~~\n", 2, "      ^orbit-ID"],
      ["- a\n\t- [ ] ~~~js\n\t  code\n\t  ~~~\n", 1, "\t  ^orbit-ID"],
      ["- a\n\t- b\n\t\t- [ ] ~~~js\n\t\t\tcode\n\t\t\t~~~\n", 2, "\t\t  ^orbit-ID"],
      ["-\t[ ] ~~~js\n\tcode\n\t~~~\n", 0, " \t^orbit-ID"],
    ]) for (const reader of Object.values(readers)) assert.equal(marked(raw, line, reader).next, raw + id + "\n");
  });

  it("stands above a heading, a table or a quote that follows the example in the item", () => {
    for (const [gap, rest] of [["", "  ## Plan\n"], ["\n", "  | a | b |\n  | --- | --- |\n"], ["", "  > quote\n"]]) for (const reader of Object.values(readers)) {
      assert.equal(marked("- [ ] ~~~\n  code\n  ~~~\n" + rest, 0, reader).next, "- [ ] ~~~\n  code\n  ~~~\n  ^orbit-ID\n" + gap + rest);
    }
  });

  it("stands below the title of a callout, however deep the callout is indented", () => {
    for (const [lead, line] of [["- a\n  - b\n    ", 2], ["- a\n\t", 1]]) {
      const pad = lead.split("\n").at(-1), raw = lead + "> [!note] Look @bob\n" + pad + "> ~~~js\n" + pad + "> code\n" + pad + "> ~~~\n";
      assert.equal(marked(raw, line, readers["the team's reader"]).next, raw.replace("@bob\n", "@bob\n" + pad + "> <!-- orbit-container-id:ID -->\n" + pad + ">\n"));
    }
  });

  it("goes behind the first text of an item whose own line is empty, so it never becomes the title", () => {
    for (const reader of Object.values(readers)) {
      const { next, again } = marked("- [ ] \n\n  Draft\n\n  More\n", 0, reader);
      assert.equal(next, "- [ ] \n\n  Draft ^orbit-ID\n\n  More\n");
      assert.equal(again.values.title, "Draft");
    }
  });
});
