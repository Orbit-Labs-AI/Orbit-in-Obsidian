import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { evidence as evidenceSchema, type Evidence, type FileKey, type OldPassage, type PassageRow } from "../../../src/contracts/anchor.ts";
import type { Act, Revision, Stamp } from "../../../src/kernel/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { placeOf, spanOf, spotOf, nameOf as shortNameOf } from "../../../src/shared/markdown/place.ts";
import type { MarkdownTree } from "../../../src/shared/markdown/tree.ts";
import {
  choiceHistoryOf,
  choicesOf,
  digest,
  digestOld,
  evidenceOf,
  headingsAt,
  normalizeText,
  pick,
  projectNow,
  projectWas,
  shownOf,
  spotAt,
  stepOf,
  versionOf,
  worthSharing,
} from "../../../src/modules/anchor/rules.ts";
import { sha256Hex } from "../../../src/modules/anchor/sha256.ts";

const FILE: FileKey = "file:k7m2q9xd4p";
const OTHER: FileKey = "file:p9x4m2q7kd";
const same = (a: FileKey, b: FileKey) => a === b;
const read = (raw: string): MarkdownTree => parse(normalizeText(raw));
const stamp = (person: string, act: string, at: string, device = "dev-1"): Stamp => ({
  n: 1,
  act,
  device,
  by: { person },
  at,
});

function makeRow(overrides: Partial<PassageRow> & { open?: PassageRow["$"]["open"] } = {}): PassageRow {
  const made = stamp("ann", "dev-1.1", "2026-12-29T01:00:00.000Z");
  return {
    key: "anchor:test000001",
    file: FILE,
    read: null,
    old: null,
    chosen: null,
    step: null,
    ...overrides,
    $: {
      of: "anchor.passages",
      made,
      last: made,
      revision: "r1" as unknown as Revision,
      open: overrides.open ?? [],
      private: false,
    },
  };
}

function selectOnce(tree: MarkdownTree, words: string) {
  const from = tree.text.indexOf(words);
  assert.ok(from >= 0 && tree.text.indexOf(words, from + 1) < 0, words);
  return spotAt(tree, { from, to: from + words.length })!;
}

test("pure-TS sha256Hex matches node:crypto across empty, boundary, CJK, surrogate, and long inputs", () => {
  const samples = [
    "",
    "a",
    "abc",
    "a".repeat(55),
    "a".repeat(56),
    "a".repeat(63),
    "a".repeat(64),
    "a".repeat(128),
    "黑腹滨鹬在崇明东滩平均停留 9 天。",
    "Harbour 🛟 fee 40 crowns 🛟 end",
    "x".repeat(9_999) + "🛟",
  ];
  for (const sample of samples) {
    const expected = createHash("sha256").update(sample, "utf8").digest("hex");
    assert.equal(sha256Hex(sample), expected);
    assert.equal(digestOld(sample), expected);
    assert.equal(digest(sample), expected.slice(0, 16));
  }
});

test("pick accepts whole note, block place, short name, and exact span, and refuses ambiguous or outside spans", () => {
  const tree = read("# Harbour\n\nRent is 40, food is 40.\n\nSkippers report cargo before dawn.\n");
  const since = versionOf(tree);
  const whole = pick(tree, { at: placeOf(tree, FILE, null), since });
  assert.ok(whole);
  assert.equal(whole.words, "");
  assert.equal(whole.span, null);

  const firstBlock = tree.roots[1]!;
  const byShort = pick(tree, { at: FILE + shortNameOf(tree, firstBlock), since });
  assert.ok(byShort);
  assert.equal(byShort.words, "Rent is 40, food is 40.");

  const first40 = { from: tree.text.indexOf("40"), to: tree.text.indexOf("40") + 2 };
  const second40 = { from: tree.text.lastIndexOf("40"), to: tree.text.lastIndexOf("40") + 2 };
  const wordPlace = placeOf(tree, FILE, spotAt(tree, second40)!);
  assert.equal(pick(tree, { at: wordPlace, since }), null);

  const pickedSecond = pick(tree, { at: wordPlace, since, span: second40 });
  assert.ok(pickedSecond);
  assert.deepEqual(pickedSecond.span, second40);

  const pickedFromNote = pick(tree, { at: FILE, since, span: first40 });
  assert.ok(pickedFromNote);
  assert.deepEqual(pickedFromNote.span, first40);

  assert.equal(pick(tree, { at: wordPlace, since, span: { from: 0, to: 4 } }), null);
  assert.equal(pick(tree, { at: "not-a-file-key" as FileKey, since, span: first40 }), null);
});

test("shownOf separates paragraph change from word change and withholds target until edits are followed", () => {
  const before = read("# Harbour\n\nWe must not raise the fee above 40 crowns before the council reads the audit.\n");
  const after = read("# Harbour\n\nWe must raise the fee above 40 crowns before the council reads the audit.\n");
  const ev = evidenceOf(before, FILE, selectOnce(before, "40 crowns"), versionOf(before));
  const row = makeRow({ read: ev });

  const atBefore = shownOf({ file: FILE, version: versionOf(before), tree: before }, row, null, same);
  assert.equal(atBefore.standing.is, "here");
  assert.equal(atBefore.standing.is === "here" && atBefore.standing.words, "same");
  assert.equal(atBefore.standing.is === "here" && atBefore.standing.around, "same");
  assert.ok(atBefore.target);

  const atAfter = shownOf({ file: FILE, version: versionOf(after), tree: after }, row, null, same);
  assert.equal(atAfter.standing.is, "here");
  assert.equal(atAfter.standing.is === "here" && atAfter.standing.words, "same");
  assert.equal(atAfter.standing.is === "here" && atAfter.standing.around, "changed");
  assert.equal(atAfter.target, null);

  const followed = stepOf(after, FILE, versionOf(after), ev, selectOnce(after, "40 crowns"), true);
  const withStep = shownOf({ file: FILE, version: versionOf(after), tree: after }, row, followed, same);
  assert.ok(withStep.target);
  assert.equal(worthSharing(after, versionOf(after), { read: ev, old: null, chosen: null, others: [], step: null, seen: followed }), null);

  const rewritten = read("# Harbour\n\nWe must not raise the fee above 55 crowns before the council reads the audit.\n");
  const followedRewrite = stepOf(rewritten, FILE, versionOf(rewritten), ev, selectOnce(rewritten, "55 crowns"), true);
  assert.deepEqual(worthSharing(rewritten, versionOf(rewritten), { read: ev, old: null, chosen: null, others: [], step: null, seen: followedRewrite }), followedRewrite);
});

test("leadsTo withholds target for repeated words in both new and old records, even with BOM and CRLF", () => {
  const raw = "\uFEFF# Harbour\r\n\r\nRent is 40, food is 40.\r\n";
  const tree = read(raw);
  const since = versionOf(tree);
  const second = { from: tree.text.lastIndexOf("40"), to: tree.text.lastIndexOf("40") + 2 };

  const newEv = pick(tree, { at: FILE, since, span: second })!;
  const newShown = shownOf({ file: FILE, version: since, tree }, makeRow({ read: newEv }), null, same);
  assert.equal(newShown.standing.is, "here");
  assert.deepEqual(newShown.standing.is === "here" && spanOf(tree, newShown.standing.at!), second);
  assert.equal(newShown.standing.is === "here" && newShown.standing.proven, false);
  assert.equal(newShown.target, null);

  const oldRec: OldPassage = {
    text: digestOld(tree.text),
    from: second.from,
    length: second.to - second.from,
    quote: "40",
    before: "food is ",
    after: ".",
    headings: ["Harbour"],
  };
  const oldShown = shownOf({ file: FILE, version: since, tree }, makeRow({ read: null, old: { first: oldRec, last: null } }), null, same);
  assert.equal(oldShown.standing.is, "here");
  assert.deepEqual(oldShown.standing.is === "here" && spanOf(tree, oldShown.standing.at!), second);
  assert.equal(oldShown.standing.is === "here" && oldShown.standing.proven, false);
  assert.equal(oldShown.target, null);

  const uniqueRaw = "\uFEFF# Harbour\r\n\r\nRent is 40, food is 30.\r\n";
  const uniqueTree = read(uniqueRaw);
  const rentFrom = uniqueTree.text.indexOf("40");
  const uniqueOld: OldPassage = {
    text: digestOld(uniqueTree.text),
    from: rentFrom,
    length: 2,
    quote: "40",
    before: "Rent is ",
    after: ", food is 30.",
    headings: ["Harbour"],
  };
  const uniqueShown = shownOf({ file: FILE, version: versionOf(uniqueTree), tree: uniqueTree }, makeRow({ read: null, old: { first: uniqueOld, last: null } }), null, same);
  assert.equal(uniqueShown.standing.is, "here");
  assert.equal(uniqueShown.standing.is === "here" && uniqueShown.standing.proven, true);
  assert.ok(uniqueShown.target);
});

test("long selection changed in its middle is detected and surrogate cuts stay valid under evidence schema", { tags: ["anchor.long-range"] }, () => {
  const body = Array.from({ length: 100 }, (_, i) => `Paragraph ${i} tells how gauge number ${i * 7 + 3} behaved while the storm pushed water over the wall.`).join("\n\n");
  const before = read(`# Harbour\n\n${body}\n`);
  const after = read(`# Harbour\n\n${body.replace("number 318 behaved", "number 318 failed")}\n`);
  const from = before.text.indexOf("tells how gauge number 3 ");
  const to = before.text.indexOf("over the wall.", before.text.indexOf("Paragraph 99"));
  const ev = evidenceOf(before, FILE, spotAt(before, { from, to })!, versionOf(before));
  assert.ok(ev.length > 9_000);
  assert.deepEqual(evidenceSchema.check(ev, "read"), ev);

  const unseen = shownOf({ file: FILE, version: versionOf(after), tree: after }, makeRow({ read: ev }), null, same);
  assert.equal(unseen.standing.is, "rewritten");
  const afterFrom = after.text.indexOf("tells how gauge number 3 ");
  const afterTo = after.text.indexOf("over the wall.", after.text.indexOf("Paragraph 99"));
  const afterEv = evidenceOf(after, FILE, spotAt(after, { from: afterFrom, to: afterTo })!, versionOf(after));
  assert.equal(afterEv.words, ev.words);
  assert.equal(afterEv.end, ev.end);
  assert.notEqual(afterEv.sum, ev.sum);
  const followedLong = stepOf(after, FILE, versionOf(after), ev, spotAt(after, { from: afterFrom, to: afterTo })!, true);
  const seenLong = shownOf({ file: FILE, version: versionOf(after), tree: after }, makeRow({ read: ev }), followedLong, same);
  assert.equal(seenLong.standing.is, "here");
  assert.equal(seenLong.standing.is === "here" && seenLong.standing.words, "changed");

  const beside = read("A🛟" + "x".repeat(199) + " mark " + "z".repeat(199) + "🛟B\n");
  const markFrom = beside.text.indexOf("mark");
  const surrogateEv = evidenceOf(beside, FILE, spotAt(beside, { from: markFrom, to: markFrom + 4 })!, versionOf(beside));
  assert.deepEqual(evidenceSchema.check(surrogateEv, "read"), surrogateEv);
});

test("choicesOf and choiceHistoryOf preserve original, competing choices, and chronological acts", () => {
  const tree = read("# Harbour\n\nThe fee is 40 crowns.\n\nThe pump team meets Monday.\n\nSkippers report cargo.\n");
  const since = versionOf(tree);
  const orig = evidenceOf(tree, FILE, selectOnce(tree, "40 crowns"), since);
  const c1 = evidenceOf(tree, FILE, selectOnce(tree, "pump team"), since);
  const c2 = evidenceOf(tree, FILE, selectOnce(tree, "Skippers report"), since);

  const row = makeRow({
    read: orig,
    chosen: c1,
    open: [
      { is: "other-value", field: "chosen", value: null, wrote: stamp("bo", "dev-2.2", "2026-12-29T01:05:00.000Z", "dev-2") },
    ],
  });
  const choices = choicesOf(row, stamp("ann", "dev-1.2", "2026-12-29T01:04:00.000Z", "dev-1"));
  assert.deepEqual(
    choices.map(one => ({ take: one.take, original: one.original, by: one.by, text: one.text })),
    [
      { take: "shown", original: false, by: "ann", text: "pump team" },
      { take: "dev-2.2", original: true, by: "bo", text: "40 crowns" },
    ],
  );

  const acts: Act[] = [
    {
      v: 1, act: "dev-1.1", n: 1, at: "2026-12-29T01:00:00.000Z", by: { person: "ann" }, device: "dev-1", via: "window", op: "anchor.create",
      do: [{ in: "anchor.passages", id: row.key, made: true, seen: [], set: { file: FILE, read: orig } }],
    },
    {
      v: 1, act: "dev-1.2", n: 2, at: "2026-12-29T01:04:00.000Z", by: { person: "ann" }, device: "dev-1", via: "window", op: "anchor.move",
      do: [{ in: "anchor.passages", id: row.key, seen: ["dev-1.1"], set: { chosen: c1 } }],
    },
    {
      v: 1, act: "dev-2.2", n: 2, at: "2026-12-29T01:05:00.000Z", by: { person: "bo" }, device: "dev-2", via: "window", op: "anchor.move",
      do: [{ in: "anchor.passages", id: row.key, seen: ["dev-1.1"], set: { chosen: null } }],
    },
    {
      v: 1, act: "dev-1.3", n: 3, at: "2026-12-29T01:06:00.000Z", by: { person: "ann" }, device: "dev-1", via: "window", op: "anchor.move",
      do: [{ in: "anchor.passages", id: row.key, seen: ["dev-1.2", "dev-2.2"], set: { chosen: c2 } }],
    },
  ];
  const history = choiceHistoryOf(row, acts);
  assert.deepEqual(
    history.map(one => ({ op: one.op, by: one.by, original: one.original, text: one.text })),
    [
      { op: "anchor.create", by: "ann", original: true, text: "40 crowns" },
      { op: "anchor.move", by: "ann", original: false, text: "pump team" },
      { op: "anchor.move", by: "bo", original: true, text: "40 crowns" },
      { op: "anchor.move", by: "ann", original: false, text: "Skippers report" },
    ],
  );

  const was = projectWas(row);
  assert.equal(was?.text, "40 crowns");
  assert.equal(was?.pointedBy, "ann");

  const goneNow = projectNow(
    { file: FILE, version: since, tree },
    { is: "gone", near: null },
    null,
    undefined,
    "no-source",
  );
  assert.equal(goneNow.is, "gone");
  assert.equal(goneNow.is === "gone" && goneNow.history, "no-source");
});

test("headingsAt tracks nested headings inside quotes and callouts in exact document order", () => {
  const md = "# Top\n\nIntro.\n\n> ## Quoted\n>\n> > ### Deep\n>\n> Inside quote.\n\n## Sibling\n\nAfter sibling.\n";
  const tree = parse(md);
  assert.deepEqual(headingsAt(tree, 0), ["Top"]);
  assert.deepEqual(headingsAt(tree, md.indexOf("Intro.")), ["Top"]);
  assert.deepEqual(headingsAt(tree, md.indexOf("Inside quote.")), ["Top", "Quoted", "Deep"]);
  assert.deepEqual(headingsAt(tree, md.indexOf("After sibling.")), ["Top", "Sibling"]);
});

test("shownOf uses file equality callback instead of string equality for aliased file keys", () => {
  const tree = read("# Harbour\n\nThe fee is 40 crowns.\n");
  const since = versionOf(tree);
  const ev = evidenceOf(tree, FILE, selectOnce(tree, "40 crowns"), since);
  const row = makeRow({ file: FILE, read: ev });
  const aliasedSame = (a: FileKey, b: FileKey) => (a === FILE || a === OTHER) && (b === FILE || b === OTHER);
  const shown = shownOf({ file: OTHER, version: since, tree }, row, null, aliasedSame);
  assert.equal(shown.standing.is, "here");
  assert.ok(shown.target);
});
