"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { copyPath, isCopyOf, mergeFile } = require("../src/merge");

const BOM = "\uFEFF";
const bytes = text => (text === null ? null : Buffer.from(text, "utf8"));
const merge = (path, base, ours, theirs, extra = {}) => mergeFile({ path, base: bytes(base), ours: bytes(ours), theirs: bytes(theirs), ...extra });
const textOf = result => (result.content === null ? null : result.content.toString("utf8"));
const MARKERS = /^(?:<{7}|={7}|>{7})/m;

test("a newly added property block stays above a new first line in either merge order", () => {
  const base = "Body\n", added = "First\n" + base, block = "---\ntags: [a]\n---\n", tagged = block + base;
  for (const [ours, theirs] of [[added, tagged], [tagged, added]]) {
    const result = merge("note.md", base, ours, theirs);
    assert.equal(textOf(result), block + added);
    assert.equal(result.conflicts.length, 0);
  }
});

const { bannerLine } = require("../../orbit-core/collab/review-state");
const decision = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b";
const reviewLine = (state, actor, id = decision) => bannerLine(state, ["bob", "carol"], actor, id);
const reviewPage = (line, next = "Body") => `---\nReviewer:\n  - bob\n  - carol\n---\n\n${line}\n${next}\n`;

test("concurrent review verdicts for the same request keep a single generated line, with a request for changes taking precedence", () => {
  for (const start of ["pending", "revised"]) {
    for (const [a, b] of [["approved", "approved"], ["approved", "changes-requested"], ["changes-requested", "approved"]]) {
      const folded = line => line.replace("]", "]-"), left = folded(reviewLine(a, "bob")), right = folded(reviewLine(b, "carol"));
      const result = merge("note.md", reviewPage(folded(reviewLine(start))), reviewPage(left), reviewPage(right));
      assert.equal(result.conflicts.length, 0);
      assert.equal(textOf(result), reviewPage(b === "changes-requested" ? right : left));
    }
  }
});

test("a real conflict next to a generated review line stays attached to the edited passage", () => {
  const mine = reviewLine("approved", "bob"), theirs = reviewLine("changes-requested", "carol");
  const result = merge("note.md", reviewPage(reviewLine("pending")), reviewPage(mine, "Monday"), reviewPage(theirs, "Friday"));
  assert.equal(textOf(result), reviewPage(theirs, "Monday"));
  assert.equal(result.conflicts.length, 1);
  const [conflict] = result.conflicts;
  assert.equal(conflict.ours.trim(), "Monday");
  assert.equal(conflict.theirs.trim(), "Friday");
  assert.equal(textOf(result).slice(conflict.from, conflict.to).trim(), "Monday");
});

test("manual review wording, folds, ambiguous hooks, examples and unrelated decisions are not generated verdicts", () => {
  const base = reviewLine("pending"), mine = reviewLine("approved", "bob"), theirs = reviewLine("changes-requested", "carol");
  for (const [path, a, b, c] of [
    ["note.md", base, mine + " edited", theirs],
    ["note.md", base + " edited", mine, theirs],
    ["note.md", base, mine.replace("]", "]+"), theirs],
    ["note.md", base, mine, reviewLine("changes-requested", "carol", decision.replace(/^3/, "4"))],
    ["note.md", base, mine, reviewLine("changes-requested", "someone-else")],
    ["note.md", ...[base, mine, theirs].map(s => s.replace("|orbit-review-" + decision, ""))],
    ["note.md", ...[base, mine, theirs].map(s => s + "\n\n" + base)],
    ["note.md", ...[base, mine, theirs].map(s => "~~~md\n" + s + "\n~~~")],
    ["note.txt", base, mine, theirs],
  ]) {
    const result = merge(path, reviewPage(a), reviewPage(b), reviewPage(c));
    assert.ok(result.conflicts.length > 0, `${path}: ${b}`);
  }
});

function seededRandom(seed) {
  let state = seed;
  return () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state / 0x7fffffff; };
}
const FUZZ_WORDS = Object.freeze(["alpha", "beta", "gamma", "delta", "第一段", "原文", "- item", "## Head", "", "text with spaces", "a.b", "x = 1"]);
const FUZZ_ROUNDS = 1500;
function fuzzCase(random) {
  const pick = list => list[Math.floor(random() * list.length)];
  const line = () => `${pick(FUZZ_WORDS)} ${Math.floor(random() * 1000)}`;
  const edit = (lines, from, to) => {
    const region = lines.slice(from, to), operations = 1 + Math.floor(random() * 3);
    for (let count = 0; count < operations; count++) {
      const at = Math.floor(random() * Math.max(1, region.length)), kind = random();
      if (kind < 0.4) region[at] = `${line()} edited`;
      else if (kind < 0.7) region.splice(at, 0, `${line()} inserted`);
      else if (region.length > 1) region.splice(at, 1);
    }
    return { region, lines: [...lines.slice(0, from), ...region, ...lines.slice(to)] };
  };
  const size = 12 + Math.floor(random() * 20), base = Array.from({ length: size }, line);
  return { size, base, edit, path: random() < 0.5 ? "note.md" : "script.js" };
}
const joined = lines => `${lines.join("\n")}\n`;

test("Line endings and the byte-order mark follow ours: a byte-order mark that only theirs has never enters the note", () => {
  const result = merge("n.md", "a\nb\n", "a\nb\nc\n", `${BOM}a\r\nb\r\nd\r\n`);
  assert.equal(textOf(result), "a\nb\nc\nd\n");
  assert.equal(result.conflicts.length, 0);
});

test("Line endings and the byte-order mark follow ours: ours' byte-order mark and CRLF stay while theirs' change merges in", () => {
  const result = merge("n.md", "a\nb\nc\n", `${BOM}a\r\nB\r\nc\r\n`, "a\nb\nC\n");
  assert.equal(textOf(result), `${BOM}a\r\nB\r\nC\r\n`);
  assert.equal(result.conflicts.length, 0);
});

test("A missing final newline stays missing, and two additions at the same place both stay", () => {
  assert.equal(textOf(merge("n.md", "a\nb", "a\nb\nc", "z\na\nb")), "z\na\nb\nc");
  assert.equal(textOf(merge("n.md", "# Log\n\n- one\n", "# Log\n\n- one\n- mine\n", "# Log\n\n- one\n- theirs\n")), "# Log\n\n- one\n- mine\n- theirs\n");
});

test("Merging a finished merge with the same other side again changes nothing: no added passage appears twice", () => {
  const base = "# Log\n\n- one\n", theirs = `${base}- theirs\n`;
  for (const mine of ["- mine\n", "- mine\n\nMore words.\n", "- theirs\n- mine\n"]) {
    const once = textOf(merge("n.md", base, base + mine, theirs));
    assert.equal(once.split("- theirs\n").length, 2, once);
    assert.equal(textOf(merge("n.md", base, once, theirs)), once);
    assert.equal(textOf(merge("n.md", base, theirs, once)), once);
  }
});

test("A paragraph that both sides added at one place appears once, also beside blank lines and another change", () => {
  const base = "First.\nSecond.\n\n", pulled = "First.\nSecond.\n\nPulled.\n\n", editor = "First.\n\nTyped.\nSecond.\n\nPulled.\n\n";
  for (const result of [merge("n.md", base, editor, pulled), merge("n.md", base, pulled, editor)]) {
    assert.equal(textOf(result), editor);
    assert.equal(result.conflicts.length, 0);
  }
});

test("Where both sides changed the same words the note keeps ours, and the conflict record carries theirs and the base", () => {
  const result = merge("n.md", "# T\n\nThe meeting is on Monday.\n", "# T\n\nThe meeting is on Tuesday.\n", "# T\n\nThe meeting is on Friday.\n");
  assert.equal(textOf(result), "# T\n\nThe meeting is on Tuesday.\n");
  assert.equal(result.conflicts.length, 1);
  const [record] = result.conflicts;
  assert.equal(record.kind, "text");
  assert.equal(record.line, 2);
  assert.equal(record.quote, "The meeting is on Tuesday.\n");
  assert.equal(record.theirs, "The meeting is on Friday.\n");
  assert.equal(record.base, "The meeting is on Monday.\n");
});

test("Two edits that touch the same word run are one conflict: a date neither side wrote is never assembled", () => {
  const result = merge("n.md", "Due 2026年11月10日\n", "Due 2026年12月10日\n", "Due 2026年11月11日\n");
  assert.equal(textOf(result), "Due 2026年12月10日\n");
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].theirs, "Due 2026年11月11日\n");
});

test("Inside a fenced code block lines merge as lines only, never word by word", () => {
  const result = merge("n.md", "text\n\n```js\ntimeout = 10 * 60\n```\n", "text\n\n```js\ntimeout = 20 * 60\n```\n", "text\n\n```js\ntimeout = 10 * 90\n```\n");
  assert.equal(textOf(result), "text\n\n```js\ntimeout = 20 * 60\n```\n");
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].theirs, "timeout = 10 * 90\n");
});

test("Front matter merges key by key: lists as sets and the updated date to the later one", () => {
  const result = merge("n.md", "---\ntags: [a]\nupdated: 2026-11-01\n---\nbody\n", "---\ntags: [a, b]\nupdated: 2026-11-03\n---\nbody\n", "---\ntags: [a, c]\nupdated: 2026-11-02\n---\nbody\n");
  assert.equal(textOf(result), "---\ntags: [a, b, c]\nupdated: 2026-11-03\n---\nbody\n");
  assert.equal(result.conflicts.length, 0);
});

test("JSON merges by key and by id; a value both sides changed keeps ours and its record names the pointer", () => {
  const result = merge("s.json",
    '{\n  "a": 1,\n  "list": [{"id": "x", "v": 1}],\n  "b": 2\n}\n',
    '{\n  "a": 5,\n  "list": [{"id": "x", "v": 1}, {"id": "y", "v": 2}],\n  "b": 3\n}\n',
    '{\n  "a": 1,\n  "list": [{"id": "x", "v": 9}],\n  "b": 4\n}\n');
  assert.deepEqual(JSON.parse(textOf(result)), { a: 5, list: [{ id: "x", v: 9 }, { id: "y", v: 2 }], b: 3 });
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0].pointer, ["b"]);
  assert.equal(result.conflicts[0].ours, "3");
  assert.equal(result.conflicts[0].theirs, "4");
});

test("A binary file, a drawing and a Git LFS pointer keep ours, and theirs becomes a copy beside it with a binary record", () => {
  const now = new Date(2026, 10, 22, 14, 5);
  for (const [path, copy] of [["img.png", "img (conflict maint 2026-11-22 1405).png"], ["d.excalidraw.md", "d (conflict maint 2026-11-22 1405).excalidraw.md"]]) {
    const result = merge(path, "\u0000base", "\u0000ours", "\u0000theirs", { theirsLogin: "maint", now });
    assert.equal(textOf(result), "\u0000ours");
    assert.deepEqual(result.copies.map(item => [item.path, item.content.toString("utf8")]), [[copy, "\u0000theirs"]]);
    assert.deepEqual(result.conflicts.map(item => [item.kind, item.copyPath]), [["binary", copy]]);
  }
  const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:1\n";
  const lfs = merge("big.md", "x\n", pointer, "y\n", { theirsLogin: "maint", now });
  assert.equal(textOf(lfs), pointer);
  assert.equal(lfs.conflicts[0].kind, "binary");
});

test("A side that deleted the file wins only when the other side did not change it", () => {
  assert.equal(merge("n.md", "a\n", null, "a\n").content, null);
  assert.equal(textOf(merge("n.md", "a\n", null, "b\n")), "b\n");
  assert.equal(textOf(merge("n.md", "a\n", "b\n", null)), "b\n");
});

test("Edits of separate places merge into the base with both edits and no conflict", () => {
  const random = seededRandom(7);
  for (let round = 0; round < FUZZ_ROUNDS; round++) {
    const { size, base, edit, path } = fuzzCase(random), cut = Math.floor(size / 3);
    const ours = edit(base, 0, cut), theirs = edit(base, 2 * cut + 1, size);
    const expected = joined([...ours.region, ...base.slice(cut, 2 * cut + 1), ...theirs.region]);
    const result = merge(path, joined(base), joined(ours.lines), joined(theirs.lines));
    assert.equal(result.conflicts.length, 0, `round ${round}`);
    assert.equal(textOf(result), expected, `round ${round}`);
  }
});

test("A merge never writes conflict markers, keeps every line ours added, and keeps every line only theirs added in the note or in a record", () => {
  const random = seededRandom(11);
  for (let round = 0; round < FUZZ_ROUNDS; round++) {
    const { size, base, edit, path } = fuzzCase(random);
    const ours = edit(base, 0, size).lines, theirs = edit(base, 0, size).lines;
    const result = merge(path, joined(base), joined(ours), joined(theirs)), text = textOf(result) ?? "";
    assert.doesNotMatch(text, MARKERS, `round ${round}`);
    const inBase = new Set(base), inResult = new Set(text.split("\n"));
    const quoted = result.conflicts.map(record => `${record.theirs || ""}\n${record.quote || ""}`).join("\n");
    for (const line of ours) if (!inBase.has(line)) assert.ok(inResult.has(line), `round ${round}: ours' line ${JSON.stringify(line)}`);
    for (const line of theirs) if (!inBase.has(line) && !ours.includes(line)) assert.ok(inResult.has(line) || quoted.includes(line), `round ${round}: theirs' line ${JSON.stringify(line)}`);
  }
});

const numbered = (...items) => `# 清单\n\n${items.map((item, n) => `${n + 1}. ${item}\n`).join("")}`;
const [NEEDS, DRAFT, OFFERS, CONTRACT] = ["收集客户的需求", "写出方案的初稿", "找供应商要报价", "和法务签好合同"];

test("two members who each delete another item of a numbered list lose neither deletion without a question", () => {
  const base = numbered(NEEDS, DRAFT, OFFERS, CONTRACT), sides = [numbered(DRAFT, OFFERS, CONTRACT), numbered(NEEDS, OFFERS, CONTRACT)];
  for (const [ours, theirs] of [sides, [...sides].reverse()]) {
    const result = merge("note.md", base, ours, theirs), text = textOf(result);
    assert.ok(result.conflicts.length || ![NEEDS, DRAFT].some(item => text.includes(item)), `a deleted item is back:\n${text}`);
  }
});

test("an item of a numbered list never stands in its old and its new form without a question", () => {
  const next = "找供应商要最低报价", base = numbered(NEEDS, DRAFT, OFFERS, CONTRACT);
  const result = merge("note.md", base, numbered(DRAFT, next, CONTRACT), numbered(DRAFT, OFFERS, CONTRACT)), text = textOf(result);
  assert.ok(result.conflicts.length || (text.includes(next) && !text.includes(OFFERS)), text);
});

test("the name of a conflict copy is known again for its own file, and no other name is", () => {
  const when = new Date(2026, 10, 20, 10, 5), copies = ["notes/plan.md", "plan", "a.b/c.tar.gz", "d/x.excalidraw.md", ".gitignore", "notes/plan (conflict bob 2026-11-19 0900).md", "公司/周会 (终稿).docx"];
  for (const path of copies) for (const login of ["bob", "Anna (Berlin)", ""]) assert.ok(isCopyOf(copyPath(path, login, when), path), `${path} by ${login}`);
  const copy = "notes/plan (conflict bob 2026-11-20 1005).md";
  for (const other of ["notes/plan.txt", "notes/plan 2.md", "plan.md", "other/plan.md", "notes/plan"]) assert.equal(isCopyOf(copy, other), false, other);
  for (const name of ["", "notes/plan.md", "notes/plan (conflict bob).md", "notes/plan (conflict bob 2026-11-20 1005)/x.md", "notes/plan (conflict a/b 2026-11-20 1005).md"]) assert.equal(isCopyOf(name, "notes/plan.md"), false, name);
});
