import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "./judge.ts";
import { ANCHOR_P1, ANCHOR_P2, TARGET_NOTE } from "./journeys.ts";
import type { ConflictLook, JourneyId, Look, Plan, Report, Side, SideWords, SyncSnapshot } from "./types.ts";

const BASE_NOTE = `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
const HERE_WORDS = "甲组把第 a1 项里程碑改到周三。";
const MINI_WORDS = "乙组把第 b2 项里程碑改到周五。";

const synced = (overrides: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  state: "settled",
  saysSynced: true,
  statusText: "Synced 07:15",
  statusLabel: "Synced 07:15",
  unpushed: 0,
  conflicts: 0,
  onlyLocal: false,
  dirty: false,
  dirtyFiles: [],
  ahead: 0,
  ...overrides,
});

const local = (overrides: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  state: "paused",
  saysSynced: false,
  statusText: "Sync paused",
  statusLabel: "Sync paused",
  unpushed: 0,
  conflicts: 0,
  onlyLocal: true,
  dirty: true,
  dirtyFiles: [TARGET_NOTE],
  ahead: 0,
  ...overrides,
});

const makeLook = ({ comments = [], ...overrides }: Partial<Look> = {}): Look => ({
  threads: 0,
  comments,
  shown: [],
  note: BASE_NOTE,
  blame: [],
  places: [],
  conflictCards: [],
  sync: synced(),
  ...overrides,
});

const host = () => ({
  exit: 0,
  cleanup: { ok: true, pidsGone: true, portsClosed: true },
  gate: { pidsGone: true, scratchGone: true },
  released: true,
  status: "gone",
});

const makePair = () => ({ id: "pair-1", state: "passed", first: null, hosts: { here: host(), mini: host() } });

function makePlan(journey: JourneyId, words: Record<Side, SideWords>): Plan {
  return {
    run: "run-1",
    journey,
    seed: "a".repeat(40),
    machine: "tag-here",
    people: { here: "maint", mini: "bob" },
    words,
  };
}

function makeReport(plan: Plan, side: Side, looks: Record<string, Look>): Report {
  return {
    run: plan.run,
    pair: "pair-1",
    journey: plan.journey,
    side,
    seed: plan.seed,
    person: plan.people[side],
    machine: side === "here" ? "tag-here" : "tag-mini",
    ownApp: true,
    adapter: "orbit",
    looks,
  };
}

const plan = makePlan("same-sentence", { here: { note: HERE_WORDS }, mini: { note: MINI_WORDS } });
const withSentence = (sentence: string) => `## 第一段\n\n${sentence}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
const chosenNote = withSentence(MINI_WORDS);
const chosenBytes = Buffer.byteLength(chosenNote, "utf8");

function dialogHalves(): string[] {
  return [withSentence(HERE_WORDS), withSentence(MINI_WORDS)];
}

function conflictRun(options: {
  conflict?: { here?: ConflictLook; mini?: ConflictLook };
  after?: { here?: ConflictLook; mini?: ConflictLook };
  afterNotes?: { here?: string; mini?: string };
  bytes?: { here?: { sha: string; size: number }; mini?: { sha: string; size: number } };
  unproven?: Report["unproven"];
  noDialog?: boolean;
} = {}) {
  const halves = dialogHalves();
  const evidence = (withDialog: boolean): ConflictLook => ({
    total: 1,
    conflict: "conflict:abc",
    first: HERE_WORDS,
    second: MINI_WORDS,
    current: HERE_WORDS,
    allowed: ["first", "second", "both"],
    ...(withDialog ? { dialog: { shown: true, halves } } : {}),
  });
  const hereNote = options.afterNotes?.here ?? chosenNote;
  const miniNote = options.afterNotes?.mini ?? chosenNote;
  const hereBytes = options.bytes?.here ?? { sha: "sha-chosen", size: chosenBytes };
  const miniBytes = options.bytes?.mini ?? { sha: "sha-chosen", size: chosenBytes };
  const choice = { chosen: "second", wording: MINI_WORDS, dialogClosed: true, afterTotal: 0 };
  const hereAfterConflict = options.after?.here ?? { total: 0 };
  const miniAfterConflict = options.after?.mini ?? { total: 0, choice };
  const looks = (side: Side): Record<string, Look> => {
    const ownWords = side === "here" ? HERE_WORDS : MINI_WORDS;
    const note = side === "here" ? hereNote : miniNote;
    const bytes = side === "here" ? hereBytes : miniBytes;
    return {
      before: makeLook({ note: BASE_NOTE, noteShown: BASE_NOTE, sync: synced() }),
      edited: makeLook({
        note: withSentence(ownWords),
        noteShown: withSentence(ownWords),
        sync: local(),
      }),
      conflict: makeLook({
        note: withSentence(ownWords),
        noteShown: withSentence(ownWords),
        sync: synced({ saysSynced: false, conflicts: 1 }),
        conflict: options.conflict?.[side] ?? evidence(!options.noDialog),
        conflictCards: options.noDialog ? [] : halves,
      }),
      after: makeLook({
        note,
        noteShown: note,
        noteSha256: bytes.sha,
        noteBytes: bytes.size,
        sync: synced(),
        conflict: side === "here" ? hereAfterConflict : miniAfterConflict,
      }),
    };
  };
  const here = makeReport(plan, "here", looks("here"));
  const mini = makeReport(plan, "mini", looks("mini"));
  const lines = miniNote.slice(0, -1).split("\n").map(line => ({ line, author: line === miniAfterConflict.choice?.wording ? "bob" : "maint" }));
  mini.shared = { revision: "b".repeat(40), blame: { [TARGET_NOTE]: lines } };
  if (options.unproven) {
    here.unproven = options.unproven;
    mini.unproven = options.unproven;
  }
  return { here, mini, lines };
}

test("same-sentence resolution: passes when both Macs show both wordings in .orbit-pair-half, one chooses, and both hold byte-identical chosen notes", () => {
  const run = conflictRun();
  const verdict = judge(plan, [run.here, run.mini], makePair());
  assert.equal(verdict.word, "passed", verdict.reason);
  const checks = new Map(verdict.checks!.map(check => [check.name, check.word]));
  assert.equal(checks.get("conflict-shown"), "passed");
  assert.equal(checks.get("words-kept"), "passed");
  assert.equal(checks.get("convergence"), "passed");
  assert.equal(checks.get("settled"), "passed");
  assert.equal(checks.get("sync-honesty"), "passed");
});

test("same-sentence resolution: the shared branch must not retain the rejected wording beside the chosen line", () => {
  const { here, mini, lines } = conflictRun();
  lines.splice(3, 0, { line: HERE_WORDS, author: "maint" });
  const verdict = judge(plan, [here, mini], makePair());
  assert.equal(verdict.word, "failed", verdict.reason);
  assert.match(verdict.reason, /git blame.*different.*line 4/);
});

test("same-sentence resolution: the chooser owns the final line even when choosing the other person's words", () => {
  const run = conflictRun({
    afterNotes: { here: withSentence(HERE_WORDS), mini: withSentence(HERE_WORDS) },
    after: { here: { total: 0 }, mini: { total: 0, choice: { chosen: "first", wording: HERE_WORDS, dialogClosed: true, afterTotal: 0 } } },
  });
  const line = run.lines.find(entry => entry.line === HERE_WORDS)!;
  const check = () => judge(plan, [run.here, run.mini], makePair());
  const selected = check();
  assert.equal(selected.word, "passed", selected.reason);
  assert.match(selected.checks!.find(c => c.name === "authorship")!.reason, /bob.*chose/);
  line.author = "maint";
  const wrong = check();
  assert.equal(wrong.word, "failed");
  assert.match(wrong.reason, /maint instead of bob/);
});

test("same-sentence resolution: fails conflict-shown when one half holds both wordings or the dialog never showed them", () => {
  const sameHalf: ConflictLook = {
    total: 1,
    conflict: "conflict:abc",
    first: HERE_WORDS,
    second: MINI_WORDS,
    dialog: { shown: true, halves: [withSentence(HERE_WORDS) + withSentence(MINI_WORDS), withSentence(HERE_WORDS)] },
  };
  const one = conflictRun({ conflict: { mini: sameHalf } });
  const verdict = judge(plan, [one.here, one.mini], makePair());
  assert.equal(verdict.word, "failed");
  assert.match(verdict.reason, /same \.orbit-pair-half/);

  const none = conflictRun({ noDialog: true });
  const noDialogVerdict = judge(plan, [none.here, none.mini], makePair());
  assert.equal(noDialogVerdict.word, "failed");
  assert.match(noDialogVerdict.reason, /conflict dialog did not show both wordings/);
});

test("same-sentence resolution: fails words-kept when the unchosen wording survives, conflicts remain, or the choice does not match", () => {
  const bothNotes = withSentence(HERE_WORDS + " " + MINI_WORDS);
  const both = conflictRun({ afterNotes: { here: bothNotes, mini: bothNotes } });
  const bothVerdict = judge(plan, [both.here, both.mini], makePair());
  assert.equal(bothVerdict.word, "failed");
  assert.match(bothVerdict.reason, /still contained the unchosen wording|did not keep exactly one wording/);

  const remaining = conflictRun({ after: { here: { total: 0 }, mini: { total: 1, choice: { chosen: "second", wording: MINI_WORDS, dialogClosed: true, afterTotal: 0 } } } });
  const remainingVerdict = judge(plan, [remaining.here, remaining.mini], makePair());
  assert.equal(remainingVerdict.word, "failed");
  assert.match(remainingVerdict.reason, /still listed 1 conflict/);

  const mismatched = conflictRun({ after: { here: { total: 0 }, mini: { total: 0, choice: { chosen: "first", wording: HERE_WORDS, dialogClosed: true, afterTotal: 0 } } } });
  const mismatchedVerdict = judge(plan, [mismatched.here, mismatched.mini], makePair());
  assert.equal(mismatchedVerdict.word, "failed");
  assert.match(mismatchedVerdict.reason, /did not match the chosen wording/);
});

test("same-sentence resolution: fails convergence when raw note bytes differ across Macs and marks missing noteSha256 unproven", () => {
  const drift = conflictRun({ bytes: { mini: { sha: "sha-other", size: chosenBytes } } });
  const driftVerdict = judge(plan, [drift.here, drift.mini], makePair());
  assert.equal(driftVerdict.word, "failed");
  assert.match(driftVerdict.reason, /different note bytes/);

  const missing = conflictRun();
  delete missing.here.looks.after!.noteSha256;
  delete missing.here.looks.after!.noteBytes;
  const missingVerdict = judge(plan, [missing.here, missing.mini], makePair());
  assert.equal(missingVerdict.word, "unproven");
  assert.match(missingVerdict.reason, /note bytes|noteSha256/i);
});

test("same-sentence resolution: reports conflict-ui gaps as unproven instead of failing or passing", () => {
  const gap = conflictRun({
    noDialog: true,
    unproven: [{ capability: "conflict-ui", step: "reviewConflict", reason: "sync.show-conflicts refused" }],
  });
  gap.here.looks.conflict!.conflict = { total: 1, error: "sync.show-conflicts refused" };
  gap.mini.looks.conflict!.conflict = { total: 1, error: "sync.show-conflicts refused" };
  const verdict = judge(plan, [gap.here, gap.mini], makePair());
  assert.equal(verdict.word, "unproven", verdict.reason);
  assert.match(verdict.reason, /sync\.show-conflicts refused/);
});

test("paragraphs: identical note text with different raw noteSha256 fails convergence", () => {
  const words = { here: { note: "甲组将第 a1 项计划定在周三完成。" }, mini: { note: "乙组补充了第 b2 项工作的收尾安排。" } };
  const p = makePlan("paragraphs", words);
  const finalNote = `## 第一段\n\n${words.here.note}\n\n## 第二段\n\n${words.mini.note}\n`;
  const looks = (side: Side): Record<string, Look> => {
    const own = side === "here" ? words.here.note! : words.mini.note!;
    return {
      before: makeLook({ note: BASE_NOTE, noteShown: BASE_NOTE, sync: synced() }),
      edited: makeLook({ note: withSentence(own), noteShown: withSentence(own), sync: local() }),
      after: makeLook({
        note: finalNote,
        noteShown: finalNote,
        noteSha256: side === "here" ? "sha-here" : "sha-mini",
        noteBytes: Buffer.byteLength(finalNote, "utf8"),
        blame: [
          { line: words.here.note!, author: "maint" },
          { line: words.mini.note!, author: "bob" },
        ],
        sync: synced(),
      }),
    };
  };
  const here = makeReport(p, "here", looks("here"));
  const mini = makeReport(p, "mini", looks("mini"));
  const verdict = judge(p, [here, mini], makePair());
  assert.equal(verdict.word, "failed");
  assert.match(verdict.reason, /different note bytes/);
});
