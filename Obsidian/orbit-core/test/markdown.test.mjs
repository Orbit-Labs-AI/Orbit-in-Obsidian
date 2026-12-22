import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  MAX_FRONTMATTER_LINE,
  bodyEquivalent,
  parseYamlKeyLine,
} = require("../markdown/frontmatter.js");
const {
  digest,
  patchBlock,
  scanMarkdown,
  splitTableCells,
  structuralBlocks,
} = require("../markdown/markdown.js");

describe("orbit-core markdown & frontmatter", () => {
  it("caps long frontmatter lines linearly without regex backtracking (PERF-04) and checks bodyEquivalent (V3-16)", () => {
    const longLine = `longkey: ${"a".repeat(MAX_FRONTMATTER_LINE + 50)}`;
    assert.equal(parseYamlKeyLine(longLine), null);
    assert.deepEqual(parseYamlKeyLine("status: in-progress"), { key: "status", rest: "in-progress" });

    const a = "\uFEFF---\r\ntitle: One\r\n---\r\nBody line\r\n\r\n";
    const b = "---\ntitle: Changed\n---\nBody line\n";
    assert.equal(bodyEquivalent(a, b), true);
  });

  it("parses GFM pipe tables cleanly and computes safe anchorLine outside fenced code blocks (V3-16, V3-30)", () => {
    assert.deepEqual(splitTableCells("| a \\| b | `c|d` | e |"), ["a | b", "`c|d`", "e"]);

    const md = [
      "> [!note] Callout Heading",
      "> Callout body",
      "",
      "| Col1 | Col2 |",
      "| :--- | ---: |",
      "| x | y |",
      "",
      "Intro paragraph before code",
      "```js",
      "const k = 1;",
      "```",
    ].join("\n");

    const blocks = structuralBlocks(md.split("\n"));
    const table = blocks.find(b => b.type === "table");
    assert.ok(table);
    assert.equal(table.start, 3);
    assert.equal(table.end, 5);

    const paragraph = blocks.find(b => b.type === "paragraph" && b.start === 7);
    assert.equal(paragraph.end, 10);
    assert.equal(paragraph.anchorLine, 7);
  });

  it("a deeply quoted checkbox and the task after it both stay readable", () => {
    const line = ">".repeat(10000) + " - [ ] Ship ^ship";
    const items = scanMarkdown("Notes/deep.md", line + "\n- [ ] Outside");
    assert.deepEqual(items.map(item => item.values.title), ["Ship", "Outside"]);
    assert.equal(items[0].source.text, line);
    assert.equal(items[0].source.blockId, "ship");
  });

  it("a source line edit uses raw offsets and refuses a missing line", () => {
    const { editableLines, lineStartsOf } = require("../markdown/source-lines.js");
    const text = "\uFEFFOne\r\nTwo\nThree";
    assert.deepEqual([...lineStartsOf(text)], [0, 6, 10]);
    const edit = editableLines(text, 1);
    assert.equal(edit.following, "Three");
    edit.replaceLine(0, ["Two", "More"]);
    assert.equal(edit.render(), "\uFEFFOne\r\nTwo\nMore\nThree");
    assert.throws(() => editableLines(text, 3), /paragraph changed/);
  });

  it("editing a wrapped checkbox keeps the original line endings, byte order mark and missing final newline", () => {
    for (const prefix of ["Start\r\n\n", "\uFEFF"]) {
      const raw = prefix + "- [ ] Send\n  by Friday\r\n  - [ ] Child\nTail";
      const [task] = scanMarkdown("Notes/mixed.md", raw);
      const changed = patchBlock(raw, task, { status: "done" });
      assert.equal(changed, raw.replace("[ ]", "[x]").replace("Friday", "Friday ^orbit-" + task.id));
      assert.equal(patchBlock(changed, scanMarkdown("Notes/mixed.md", changed)[0]), changed);
    }
  });

  it("checking a wrapped task preserves a standalone block ID or anchors the last line before subtasks", () => {
    for (const anchor of ["", "\n^numbers", "\n\n^numbers", "\n  ^numbers"]) {
      const body = "- [ ] Review\n  by Friday", tail = anchor ? "\n- [ ] Next" : "\n  - [ ] Child";
      const raw = body + anchor + tail;
      const [task] = scanMarkdown("Notes/a.md", raw);
      const done = patchBlock(raw, task, { status: "done" });
      const suffix = anchor ? anchor + "\n\n" + (anchor.endsWith("  ^numbers") ? "  " : "") + "<!-- orbit-id:" + task.id + " -->" : " ^orbit-" + task.id;
      assert.equal(done, body.replace("[ ]", "[x]") + suffix + tail);
      const [after] = scanMarkdown("Notes/a.md", done);
      assert.equal(after.id, task.id);
      assert.equal(after.source.stable, true);
      assert.equal(after.source.blockId, anchor ? "numbers" : "orbit-" + task.id);
      assert.equal(patchBlock(done, after, {}), done);
    }
  });

  it("never inserts block anchors inside or onto fenced code delimiters and preserves inline comments (V3-16, V3-30)", () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const raw = [
      "- [ ] First item <!-- keep-note -->",
      "  ```js",
      "  console.log(1);",
      "  ```",
    ].join("\n");

    const records = scanMarkdown("Notes/demo.md", raw);
    assert.equal(records.length, 1);
    const rec = { ...records[0], id };
    const patched = patchBlock(raw, rec, { title: "Updated item", status: "done" });
    const lines = patched.split("\n");
    assert.ok(lines[0].includes("- [x] Updated item <!-- keep-note -->"));
    assert.ok(lines[0].includes(`^orbit-${id}`));
    assert.equal(lines[3].trim(), "```");

    const pureCodeRaw = "```txt\nhello\n```";
    const codeRecord = {
      id,
      source: {
        line: 0,
        endLine: 2,
        primaryLine: 0,
        anchorLine: 2,
        blockId: "",
        documentHash: digest(pureCodeRaw),
        text: pureCodeRaw,
        hash: digest(pureCodeRaw),
      },
    };
    const patchedCode = patchBlock(pureCodeRaw, codeRecord, {});
    assert.deepEqual(patchedCode.split("\n"), ["```txt", "hello", "```", `^orbit-${id}`]);
  });
});

describe("where the ID of a checkbox item goes", () => {
  const pin = (raw, line, patch = {}) => { const record = scanMarkdown("Notes/a.md", raw).find(item => item.source.line === line); return { anchor: `^orbit-${record.id}`, text: patchBlock(raw, record, patch) }; };
  const identities = raw => scanMarkdown("Notes/a.md", raw).map(item => [item.source.line, item.values.title, item.values.status, item.source.stable]);

  it("an empty checkbox carries it on its own line, and the item inside it keeps its own", () => {
    for (const [quote, bullet] of [["", "- "], ["", "* "], ["", "1. "], ["> ", "- "], ["", "- "]]) for (const eol of ["\n", "\r\n"]) {
      const inner = `${quote}${" ".repeat(bullet.length)}- [ ] Deliver`, raw = `${quote}${bullet}[ ] ${eol}${inner}${eol}`, { anchor, text } = pin(raw, 0, { status: "done" });
      assert.equal(text, `${quote}${bullet}[x] ${anchor}${eol}${inner}${eol}`);
      assert.deepEqual(identities(text), [[0, "Untitled", "done", true], [1, "Deliver", "todo", false]]);
      const [parent, child] = scanMarkdown("Notes/a.md", text);
      assert.deepEqual([child.parentId, patchBlock(text, parent, {})], [parent.id, text]);
      assert.deepEqual(identities(patchBlock(text, parent, { title: "Ship" }))[0], [0, "Ship", "done", true]);
    }
  });

  it("an item whose first line can hold no ID gets it after its own content, before the first item inside it", () => {
    for (const [first, rest] of [["~~~", ["code", "~~~"]], ["$$", ["x", "$$"]]]) for (const child of [[], ["- [ ] Deliver"], ["", "- [ ] Deliver"]]) {
      const own = [`- [ ] ${first}`, ...rest.map(line => `  ${line}`)], inside = child.map(line => (line ? `  ${line}` : "")), raw = [...own, ...inside, ""].join("\n"), { anchor, text } = pin(raw, 0);
      assert.equal(text, [...own, `  ${anchor}`, ...inside, ""].join("\n"));
      const [parent, item] = scanMarkdown("Notes/a.md", text);
      assert.deepEqual([parent.source.stable, `^${parent.source.blockId}`, item?.source.stable ?? false, patchBlock(text, parent, {})], [true, anchor, false, text]);
    }
    const nested = "- [ ] Top\n  - [ ] ~~~\n    code\n    ~~~\n    - [ ] Deliver\n", { anchor, text } = pin(nested, 1);
    assert.equal(text, nested.replace("    ~~~\n", `    ~~~\n    ${anchor}\n`));
  });

  it("an item that ends in an open example or formula is refused, and nothing is written into it", () => {
    for (const first of ["~~~", "```js", "$$"]) for (const rest of [[], ["  work in progress"], ["  - [ ] part of it"]]) {
      const raw = [`- [ ] ${first}`, ...rest, ""].join("\n");
      for (const patch of [{}, { status: "done" }]) assert.throws(() => pin(raw, 0, patch), /still open/, raw);
    }
  });
});

function loadCountingMarkdown() {
  const fencesPath = require.resolve("../markdown/fences.js");
  const markdownPath = require.resolve("../markdown/markdown.js");
  const fences = require(fencesPath);
  const original = fences.parseFenceOpen;
  const counts = { fenceChecks: 0 };
  delete require.cache[markdownPath];
  fences.parseFenceOpen = line => { counts.fenceChecks++; return original(line); };
  try {
    return { markdown: require(markdownPath), counts };
  } finally {
    fences.parseFenceOpen = original;
    delete require.cache[markdownPath];
  }
}

function countArrayCallbacks(work) {
  const names = ["filter", "some", "find", "findIndex", "every", "forEach", "map"];
  const originals = names.map(name => Array.prototype[name]);
  let calls = 0;
  names.forEach((name, index) => {
    const method = originals[index];
    Array.prototype[name] = function counted(callback, thisArg) {
      return method.call(this, function countedCallback(...args) { calls++; return callback.apply(thisArg, args); });
    };
  });
  try { work(); } finally { names.forEach((name, index) => { Array.prototype[name] = originals[index]; }); }
  return calls;
}

const sectionedNote = sections => Array.from({ length: sections }, (_, index) => [
  `## Section ${index}`, "", `Paragraph of section ${index}.`, "More words here.", "", `- [ ] task ${index}`, `  - [x] subtask ${index}`, "",
].join("\n")).join("\n");
const flatTasks = count => Array.from({ length: count }, (_, index) => `- [ ] task ${index}`).join("\n");
const nestedTasks = count => ["- [ ] parent", ...Array.from({ length: count }, (_, index) => `  - [ ] child ${index}`)].join("\n");

describe("orbit-core markdown protected text and linear scans", () => {
  it("a display math block closes at a later line that holds $$ after content, so later tasks stay indexed", () => {
    for (const raw of ["$$\na = b\nc = d$$\n\n- [ ] Ship it\n", "$$a = b\nc = d$$\n\n- [ ] Ship it\n"]) {
      const records = scanMarkdown("Notes/math.md", raw);
      assert.deepEqual(records.map(record => record.values.title), ["Ship it"], raw);
    }
    const blocks = structuralBlocks("$$a = b\nc = d$$\n\n- [ ] Ship it".split("\n"));
    assert.deepEqual(blocks.map(block => block.type), ["list"]);
  });

  it("a one-line display math with text after its closing $$ opens no block", () => {
    const records = scanMarkdown("Notes/math.md", "$$x$$ and more\n\n- [ ] Ship it\n");
    assert.deepEqual(records.map(record => record.values.title), ["Ship it"]);
  });

  it("text inside an Obsidian %% comment creates no task, whether the comment opens on its own line or after text", () => {
    const own = scanMarkdown("Notes/c.md", "Intro\n\n%%\n- [ ] hidden task\n%%\n\n- [ ] visible\n");
    assert.deepEqual(own.map(record => record.values.title), ["visible"]);
    const trailing = scanMarkdown("Notes/c.md", "Some text %% a comment starts\n- [ ] hidden task\n%%\n- [ ] visible\n");
    assert.deepEqual(trailing.map(record => record.values.title), ["visible"]);
    const inline = scanMarkdown("Notes/c.md", "- [ ] keep `%%` as code\n- [ ] second\n");
    assert.deepEqual(inline.map(record => record.values.title), ["keep `%%` as code", "second"]);
  });

  it("%% inside a fenced code block toggles nothing", () => {
    const records = scanMarkdown("Notes/c.md", "```\n%%\n```\n- [ ] after the fence\n");
    assert.deepEqual(records.map(record => record.values.title), ["after the fence"]);
  });

  it("a setext heading underlined with seven = is no Git conflict, and a seven-level quote line is none either", () => {
    assert.equal(scanMarkdown("Notes/s.md", "Weekly plan\n=======\n\n- [ ] Ship it\n").length, 1);
    assert.equal(scanMarkdown("Notes/q.md", ">>>>>>> deep quote\n\n- [ ] Ship it\n").length, 1);
  });

  it("the three Git conflict markers in order still refuse the note", () => {
    const raw = "- [ ] base\n<<<<<<< HEAD\n- [ ] ours\n=======\n- [ ] theirs\n>>>>>>> origin/main\n";
    assert.throws(() => scanMarkdown("Notes/x.md", raw), /Conflict markers/);
    const { hasConflictMarkers } = require("../markdown/markdown.js");
    assert.equal(hasConflictMarkers(raw), true);
    assert.equal(hasConflictMarkers("a\r\n<<<<<<< ours\r\nb\r\n||||||| base\r\nc\r\n=======\r\nd\r\n>>>>>>> theirs\r\n"), true);
    assert.equal(hasConflictMarkers(">>>>>>> theirs\n=======\n<<<<<<< ours\n"), false);
    assert.equal(hasConflictMarkers("<<<<<<< ours\n=======\n"), false);
    assert.equal(hasConflictMarkers("Title\n=======\n"), false);
  });

  it("structuralBlocks checks each line a bounded number of times as the headings of a note double", () => {
    const work = sections => {
      const { markdown, counts } = loadCountingMarkdown();
      markdown.structuralBlocks(sectionedNote(sections).split("\n"));
      return counts.fenceChecks;
    };
    const small = work(200), large = work(400);
    assert.ok(large <= small * 2.5, `fence checks grew from ${small} to ${large}`);
  });

  it("scanMarkdown's task pass grows linearly with sibling tasks and with the subtasks of one parent", () => {
    for (const shape of [flatTasks, nestedTasks]) {
      const small = countArrayCallbacks(() => scanMarkdown("Notes/t.md", shape(300)));
      const large = countArrayCallbacks(() => scanMarkdown("Notes/t.md", shape(600)));
      assert.ok(large <= small * 2.5, `${shape.name}: callbacks grew from ${small} to ${large}`);
    }
  });
});

describe("orbit-core frontmatter fallback parser", () => {
  it("reads list items written without indentation under their key", () => {
    const { parseSimpleFrontmatterYaml } = require("../markdown/frontmatter.js");
    assert.deepEqual(parseSimpleFrontmatterYaml("tags:\n- a\n- b\ntitle: x"), { tags: ["a", "b"], title: "x" });
    assert.deepEqual(parseSimpleFrontmatterYaml("tags:\n  - a\n  - 'b'\n"), { tags: ["a", "b"] });
    assert.deepEqual(parseSimpleFrontmatterYaml("tags: []\n- stray"), { tags: [] });
    assert.deepEqual(parseSimpleFrontmatterYaml("- stray\ntitle: x"), { title: "x" });
  });
});

describe("orbit-core shared protected-text rules", () => {
  const fences = require("../markdown/fences.js");
  const { scanContainerProtection } = require("../markdown/markdown.js");

  it("a code fence follows its quote and list item, not later siblings or over-indented examples", () => {
    const cases = [
      ["1. ```sh", "   body", "      ```", "after"],
      ["12) ~~~", "    body", "       ~~~", "after"],
      ["> 1. ~~~", ">", ">    ~~~", "> after"],
      ["* > ~~~", "  > body", "  > ~~~", "  after"],
      ["- ```", "  x", "  y", "- next"],
      ["- parent", "  ~~~", "  x", "outside"],
    ];
    for (const lines of cases) {
      const track = fences.fenceTracker();
      const expected = [lines[0] !== "- parent", true, true, false];
      assert.deepEqual(lines.map(line => Boolean(track(line))), expected, lines[0]);
      assert.deepEqual(fences.scanLineProtection(lines).map(f => f.inFence), expected, lines[0]);
    }
    const track = fences.fenceTracker();
    const lines = ["%%", "~~~", "    ~~~", "example", "~~~", "after"];
    assert.deepEqual(lines.map(line => Boolean(track(line))), [false, true, true, true, true, false]);
    assert.deepEqual(fences.scanLineProtection(lines).map(f => f.inFence), lines.map(() => false));
  });

  it("scanLineProtection ends a math block at the first later line holding an unescaped $$", () => {
    const flags = fences.scanLineProtection(["$$", "a = b", "c = d$$", "after", "$$x$$ tail", "plain", "$$", "e \\$$ f", "g$$", "last"]);
    assert.deepEqual(flags.map(flag => flag.protected), [true, true, true, false, true, false, true, true, true, false]);
  });

  it("scanContainerProtection marks the lines of a %% comment hidden and protected, and keeps the visible text of the line that opens it", () => {
    const flags = scanContainerProtection(["- [ ] task %% note", "  hidden", "  end %%", "  visible"]);
    assert.deepEqual(flags.map(flag => [flag.protected, flag.hidden]), [[false, false], [true, true], [true, true], [false, false]]);
    const own = scanContainerProtection(["%%", "x", "%%", "y"]);
    assert.deepEqual(own.map(flag => flag.hidden), [true, true, true, false]);
  });

  it("obsidianCommentMarks counts %% outside code spans only", () => {
    assert.equal(fences.obsidianCommentMarks("a %% b %% c"), 2);
    assert.equal(fences.obsidianCommentMarks("use `%%` and ``%%``"), 0);
    assert.equal(fences.obsidianCommentMarks("` unclosed %%"), 1);
  });

  it("patchBlock never places an anchor inside a %% comment", () => {
    const raw = "- [ ] Task\n  %%\n  hidden\n  %%";
    const [record] = scanMarkdown("Notes/h.md", raw);
    assert.equal(record.source.endLine, 0);
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const patched = patchBlock(raw, { ...record, id }, {});
    assert.equal(patched.split("\n")[0], `- [ ] Task ^orbit-${id}`);
  });
});
