import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { git } from "../../../../orbit-collab-core/e2e/env.mjs";
import { createAdapter, isOrbitStatusSynced, ORBIT_CARRIER_GAPS, parseCommentAuthorLabel, parseConflictPaneAuthor, readSharedNotes, scanSharedVault } from "./app.ts";
import { buildDayOfWorkSteps, dayReadPaths, DEFAULT_ORDER_SEED, diffVaultFiles, makeDayActions } from "./day-of-work.ts";
import { ANCHOR_P1, ANCHOR_P2, TARGET_NOTE } from "./journeys.ts";
import { judge, judgeAll, readReport } from "./judge.ts";
import { DEV23_COMMIT, DEV23_PLUGINS, makeOrbitSeed, validateOrbitPackage } from "./seed.ts";
import type { BlameLine, Comment, JourneyId, Look, Plan, Report, Side, SideWords, SyncSnapshot, UnprovenGap, WordingPlace } from "./types.ts";

const BASE_NOTE = `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${ANCHOR_P2}\n`;

const synced = (overrides: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  state: "synced",
  saysSynced: true,
  statusText: "07:15",
  statusLabel: "已同步 07:15",
  unpushed: 0,
  conflicts: 0,
  onlyLocal: false,
  dirty: false,
  dirtyFiles: [],
  ahead: 0,
  ...overrides,
});

const unsent = (overrides: Partial<SyncSnapshot> = {}): SyncSnapshot => ({
  state: "offline",
  saysSynced: false,
  statusText: "离线",
  statusLabel: "离线 · 1 个提交待推送",
  unpushed: 1,
  conflicts: 0,
  onlyLocal: true,
  dirty: false,
  dirtyFiles: [],
  ahead: 1,
  ...overrides,
});

const makeLook = ({ comments = [], ...overrides }: Partial<Look> = {}): Look => ({
  threads: Math.min(comments.length, 1),
  comments,
  shown: comments.map(({ words }) => words),
  note: BASE_NOTE,
  blame: [
    { line: ANCHOR_P1, author: "maint" },
    { line: ANCHOR_P2, author: "maint" },
  ],
  places: [],
  conflictCards: [],
  sync: synced(),
  ...overrides,
});

const hostRecord = () => ({
  exit: 0,
  cleanup: { ok: true, pidsGone: true, portsClosed: true },
  gate: { pidsGone: true, scratchGone: true },
  released: true,
  status: "gone",
});

const makePair = () => ({
  id: "pair-1",
  state: "passed",
  first: null as object | null,
  hosts: { here: hostRecord(), mini: hostRecord() },
});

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

function makeReport(plan: Plan, side: Side, looks: Record<string, Look>, checks?: Report["checks"]): Report {
  const base: Report = {
    run: plan.run,
    pair: "pair-1",
    journey: plan.journey,
    side,
    seed: plan.seed,
    person: plan.people[side],
    machine: side === "here" ? "tag-here" : "tag-mini",
    ownApp: true,
    looks,
  };
  if (checks) base.checks = checks;
  return base;
}

const commentPlan = makePlan("comment-reply", {
  here: { comment: "周五能完成第 17 步吗？" },
  mini: { comment: "第 42 步周四就好了。" },
});
const qComment: Comment = { id: "q-1", parent: null, author: "maint", words: commentPlan.words.here.comment! };
const aComment: Comment = { id: "a-1", parent: "q-1", author: "bob", words: commentPlan.words.mini.comment! };

function goodCommentRun() {
  const looks = () => ({
    before: makeLook(),
    question: makeLook({ comments: [qComment] }),
    answer: makeLook({ comments: [qComment, aComment] }),
  });
  return {
    plan: commentPlan,
    here: makeReport(commentPlan, "here", looks()),
    mini: makeReport(commentPlan, "mini", looks()),
    pair: makePair(),
  };
}

type CommentRun = ReturnType<typeof goodCommentRun>;
const both = (change: (report: Report) => void) => (run: CommentRun) => {
  change(run.here);
  change(run.mini);
};

function commentVerdict(change: (run: CommentRun) => unknown[] | void) {
  const run = goodCommentRun();
  const reports = change(run) ?? [run.here, run.mini];
  return judge(run.plan, reports, run.pair);
}

test("comment-reply: shared notes use the final answer and preserve blank lines and properties", () => {
  const { plan, here, mini, pair } = goodCommentRun();
  here.adapter = mini.adapter = "orbit";
  const note = "---\nstatus: ready\n---\n\n" + BASE_NOTE;
  for (const report of [here, mini]) report.looks.answer!.note = note;
  const lines = note.slice(0, -1).split("\n").map(line => ({ line, author: "maint" }));
  mini.shared = { revision: "c".repeat(40), blame: { [TARGET_NOTE]: lines } };
  const check = () => judge(plan, [here, mini], pair);
  const good = check();
  assert.equal(good.word, "passed", good.reason);
  lines[1]!.line = "status: changed";
  assert.match(check().reason, /git blame.*different.*line 2/);
  lines[1]!.line = "status: ready";
  lines.splice(3, 1);
  assert.match(check().reason, /git blame.*different.*line 4/);
});

test("comment-reply: clean two-Mac run passes", () => {
  const verdict = commentVerdict(() => {});
  assert.equal(verdict.word, "passed");
  assert.equal(verdict.reason, "both apps showed what was planned");
  assert.ok(verdict.checks && verdict.checks.length >= 6);
  assert.ok(verdict.checks.every(check => check.word === "passed"));
});

const unprovenCases: Record<string, [RegExp, (run: CommentRun) => unknown[] | void]> = {
  "the relay alone, without reports": [/here handed in no report/, () => []],
  "one report missing": [/mini handed in no report/, run => [run.here]],
  "a side that reports twice": [/mini handed in more than one/, run => [run.here, run.mini, run.mini]],
  "a report without its last look": [/incomplete/, run => [run.here, { ...run.mini, looks: { before: makeLook(), question: makeLook({ comments: [qComment] }) } }]],
  "a report that was cut off on its way": [/incomplete/, run => [run.here, readReport(JSON.stringify(run.mini).slice(0, -9))]],
  "the same wrong build or notes on both sides": [/here started from another build/, both(one => { one.seed = "b".repeat(40); })],
  "a wrong build on one side": [/mini started from another build/, run => { run.mini.seed = "b".repeat(40); }],
  "a wrong person": [/signed in as maint, not bob/, run => { run.mini.person = "maint"; }],
  "this Mac twice": [/mini did not run on its own Mac/, run => { run.mini.machine = run.plan.machine; }],
  "the other Mac twice": [/here did not run on its own Mac/, run => { run.here.machine = "tag-mini"; }],
  "empty machine tag on mini (quality-17)": [/mini did not report its Mac/, run => { run.mini.machine = ""; }],
  "whitespace machine tag on mini (quality-17)": [/mini did not report its Mac/, run => { run.mini.machine = "   "; }],
  "empty plan run field (quality-17)": [/plan is incomplete/, run => { run.plan = { ...run.plan, run: "  " }; }],
  "empty plan seed field (quality-17)": [/plan is incomplete/, run => { run.plan = { ...run.plan, seed: "" }; }],
  "empty plan comment wording (quality-17)": [/plan is incomplete/, run => { run.plan = { ...run.plan, words: { ...run.plan.words, mini: { comment: " " } } }; }],
  "a foreign profile behind the debugging port": [/mini read an app that it did not start/, run => { run.mini.ownApp = false; }],
  "the report of another run": [/mini belongs to another run/, run => { run.mini.run = "run-0"; }],
  "a report from another pair": [/here belongs to another pair/, run => { run.here.pair = "pair-0"; }],
  "a cleanup that a side did not confirm": [/mini did not confirm its cleanup/, run => { run.pair.hosts.mini.cleanup = null as never; }],
  "a scratch folder that the gate still found": [/did not confirm the cleanup of here/, run => { run.pair.hosts.here.gate.scratchGone = false; }],
  "a place that was not given back": [/did not confirm the cleanup of mini/, run => { run.pair.hosts.mini.released = false; }],
  "a side that was cut off": [/here did not end by itself/, run => { run.pair.hosts.here.exit = 137; }],
  "a lost connection": [/broke at mini: transport/, run => { run.pair.first = { machine: "mini", code: 125, reason: "transport or protocol failure" }; }],
  "a pair that is still running": [/ended as running/, run => { run.pair.state = "running"; }],
  "no record of a pair": [/no record of the pair/, run => { Object.assign(run, { pair: null }); }],
  "a defect in a run that is not clean": [/did not confirm its cleanup/, run => { run.mini.looks.answer = makeLook({ comments: [qComment] }); run.pair.hosts.mini.cleanup.ok = false; }],
  "a side that left processes behind in its cleanup": [/here did not confirm its cleanup/, run => { run.pair.hosts.here.cleanup.pidsGone = false; }],
  "a side that left its debugging port open": [/mini did not confirm its cleanup/, run => { run.pair.hosts.mini.cleanup.portsClosed = false; }],
  "processes that the gate still saw after a side ended": [/did not confirm the cleanup of here/, run => { run.pair.hosts.here.gate.pidsGone = false; }],
  "a report line that holds a JSON primitive instead of a report": [/incomplete/, run => [run.here, readReport("123")]],
  "an extra malformed entry beside two valid reports": [/incomplete/, run => [run.here, run.mini, { junk: true }]],
};

for (const [name, [reason, change]] of Object.entries(unprovenCases)) {
  test(`unproven: ${name}`, () => {
    const verdict = commentVerdict(change);
    assert.equal(verdict.word, "unproven");
    assert.match(verdict.reason, reason);
  });
}

const failedCommentCases: Record<string, [RegExp, (run: CommentRun) => void]> = {
  "a question that never reached bob": [/after the question, the app of bob \(mini\) showed 0 threads instead of 1/, run => { run.mini.looks.question = makeLook(); }],
  "a question that bob had before it was fetched": [/before the question, the app of bob \(mini\) showed 1 threads instead of 0/, run => { run.mini.looks.before = makeLook({ comments: [qComment] }); }],
  "an answer that maint had before it was fetched": [/after the question, the app of maint \(here\) showed 2 comments instead of 1/, run => { run.here.looks.question = makeLook({ comments: [qComment, aComment] }); }],
  "an answer that never came back": [/after the answer, the app of maint \(here\) showed 1 comments instead of 2/, run => { run.here.looks.answer = makeLook({ comments: [qComment] }); }],
  "the same wrong words on both sides": [/after the question.* with other words/, both(one => { one.looks.question = makeLook({ comments: [{ ...qComment, words: "x" }] }); })],
  "an answer under the wrong name": [/the answer from maint instead of bob/, run => { run.here.looks.answer = makeLook({ comments: [qComment, { ...aComment, author: "maint" }] }); }],
  "an answer that hangs on nothing": [/the answer at another place/, run => { run.mini.looks.answer = makeLook({ comments: [qComment, { ...aComment, parent: null }] }); }],
  "a thread that is there twice": [/2 threads instead of 1/, run => { run.here.looks.answer = makeLook({ threads: 2, comments: [qComment, aComment] }); }],
  "words that the comments pane does not show": [/other words in the comments pane/, run => { run.mini.looks.answer = makeLook({ comments: [qComment, aComment], shown: [qComment.words] }); }],
  "an answer whose parent points to itself": [/the answer at another place/, run => { run.here.looks.answer = makeLook({ comments: [qComment, { ...aComment, parent: aComment.id }] }); }],
  "comments in reversed order after the answer": [/the question with other words/, run => { run.here.looks.answer = makeLook({ comments: [aComment, qComment] }); }],
  "an extra third comment after the answer": [/3 comments instead of 2/, run => { run.mini.looks.answer = makeLook({ comments: [qComment, aComment, { ...aComment, id: "a-2" }] }); }],
  "empty comment id (quality-17)": [/empty comment id/, run => { run.here.looks.question = makeLook({ comments: [{ ...qComment, id: "" }] }); }],
  "duplicate question/answer id (quality-17)": [/reused the question's comment id/, run => { run.here.looks.answer = makeLook({ comments: [qComment, { ...aComment, id: qComment.id }] }); }],
  "question id drifts between moments (quality-17)": [/changed the question's comment id/, run => { run.mini.looks.answer = makeLook({ comments: [{ ...qComment, id: "q-drift" }, { ...aComment, parent: "q-drift" }] }); }],
  "question id differs between Macs (quality-17)": [/question's comment id differed between Macs/, run => {
    const qOther = { ...qComment, id: "q-other" };
    run.mini.looks.question = makeLook({ comments: [qOther] });
    run.mini.looks.answer = makeLook({ comments: [qOther, { ...aComment, parent: "q-other" }] });
  }],
  "answer id differs between Macs (quality-17)": [/answer's comment id differed between Macs/, run => {
    run.mini.looks.answer = makeLook({ comments: [qComment, { ...aComment, id: "a-other" }] });
  }],
  "sync claims synced while dirty local changes remain": [/said synced while changes were still only on its own Mac/, run => {
    run.here.looks.question = makeLook({ comments: [qComment], sync: synced({ onlyLocal: true, dirty: true }) });
  }],
  "sync claims synced while unpushed commits remain": [/said synced while changes were still only on its own Mac/, run => {
    run.mini.looks.answer = makeLook({ comments: [qComment, aComment], sync: synced({ onlyLocal: true, ahead: 1 }) });
  }],
};

for (const [name, [reason, change]] of Object.entries(failedCommentCases)) {
  test(`failed (comment-reply): ${name}`, () => {
    const verdict = commentVerdict(change);
    assert.equal(verdict.word, "failed");
    assert.match(verdict.reason, reason);
  });
}

function goodParagraphsRun() {
  const plan = makePlan("paragraphs", {
    here: { note: "甲组将第 aaa111 项计划定在周三完成。" },
    mini: { note: "乙组补充了第 bbb222 项工作的收尾安排。" },
  });
  const hereEdited = `## 第一段\n\n${plan.words.here.note}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
  const miniEdited = `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${plan.words.mini.note}\n`;
  const merged = `## 第一段\n\n${plan.words.here.note}\n\n## 第二段\n\n${plan.words.mini.note}\n`;
  const blame: BlameLine[] = [
    { line: plan.words.here.note!, author: "maint" },
    { line: plan.words.mini.note!, author: "bob" },
  ];
  const paused = () => unsent({ state: "paused", statusText: "同步已暂停", statusLabel: "同步已暂停", dirty: true, dirtyFiles: [TARGET_NOTE], ahead: 0 });
  return {
    plan,
    here: makeReport(plan, "here", {
      before: makeLook(),
      edited: makeLook({ note: hereEdited, noteShown: hereEdited, blame: [{ line: plan.words.here.note!, author: "Not Committed Yet" }], sync: paused() }),
      after: makeLook({ note: merged, noteShown: merged, blame }),
    }),
    mini: makeReport(plan, "mini", {
      before: makeLook(),
      edited: makeLook({ note: miniEdited, noteShown: miniEdited, blame: [{ line: plan.words.mini.note!, author: "Not Committed Yet" }], sync: paused() }),
      after: makeLook({ note: merged, noteShown: merged, blame }),
    }),
    pair: makePair(),
  };
}

test("paragraphs: both edits merged with right authors and identical text passes", () => {
  const run = goodParagraphsRun();
  assert.equal(judge(run.plan, [run.here, run.mini], run.pair).word, "passed");
});

function useSharedNote(here: Report, mini: Report) {
  here.adapter = mini.adapter = "orbit";
  const { note, blame } = mini.looks.after!;
  const lines = note.slice(0, -1).split("\n").map(line => ({ line, author: blame.find(entry => entry.line === line)?.author ?? "maint" }));
  mini.shared = { revision: "d".repeat(40), blame: { [TARGET_NOTE]: lines } };
  return lines;
}

test("Orbit paragraphs: a wrong name in the shared branch fails even when both local copies credit the writers", () => {
  const { here, mini, plan, pair } = goodParagraphsRun();
  const lines = useSharedNote(here, mini);
  const check = () => judge(plan, [here, mini], pair);
  const paragraph = lines.find(entry => entry.line === plan.words.here.note)!;
  paragraph.author = "bob";
  const wrong = check();
  assert.equal(wrong.word, "failed", wrong.reason);
  assert.match(wrong.reason, /bob instead of maint/);
  paragraph.author = "maint";
  for (const report of [here, mini]) {
    const after = report.looks.after!;
    after.blame = [];
    after.places = [{ place: `note:${TARGET_NOTE}`, words: after.note, author: "", uiShown: true }];
  }
  const correct = check();
  assert.equal(correct.word, "passed", correct.reason);
  lines.pop();
  assert.equal(check().word, "failed");
  delete mini.shared;
  assert.equal(check().word, "failed");
});

const failedParagraphs: Record<string, [RegExp, (run: ReturnType<typeof goodParagraphsRun>) => void]> = {
  "here's paragraph lost on mini": [/lost|missing maint's paragraph/, run => {
    run.mini.looks.after = makeLook({
      note: `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${run.plan.words.mini.note}\n`,
      blame: [{ line: ANCHOR_P1, author: "maint" }, { line: run.plan.words.mini.note!, author: "bob" }],
    });
  }],
  "conflict markers left in note": [/raw conflict markers/, run => {
    run.here.looks.after!.note = `<<<<<<< HEAD\n${run.plan.words.here.note}\n=======\n${run.plan.words.mini.note}\n>>>>>>> origin/collab\n`;
  }],
  "wrong author attribution on merged line": [/maint's paragraph attributed to bob instead of maint/, run => {
    run.mini.looks.after!.blame = [
      { line: run.plan.words.here.note!, author: "bob" },
      { line: run.plan.words.mini.note!, author: "bob" },
    ];
  }],
  "two Macs diverge on final note text": [/two Macs showed different note text/, run => {
    run.mini.looks.after!.note += "\nextra\n";
  }],
  "final state still has unsent local changes": [/still had unsent local changes/, run => {
    run.here.looks.after!.sync = unsent({ state: "waiting", onlyLocal: true, ahead: 1 });
  }],
  "planned edit already existed before": [/before editing.*already contained/, run => {
    run.here.looks.before!.note += run.plan.words.here.note!;
  }],
};

for (const [name, [reason, change]] of Object.entries(failedParagraphs)) {
  test(`failed (paragraphs): ${name}`, () => {
    const run = goodParagraphsRun();
    change(run);
    const verdict = judge(run.plan, [run.here, run.mini], run.pair);
    assert.equal(verdict.word, "failed");
    assert.match(verdict.reason, reason);
  });
}

test("paragraphs: live team rights checks pass for a refused promotion and a removed maintainer, and fail when broken", () => {
  const run = goodParagraphsRun();
  useSharedNote(run.here, run.mini);
  run.here.checks = {
    ...run.here.checks,
    rights: { adminMaintains: true, adminMaintainers: ["maint"], appointed: true, removedMaintainer: true, adminMaintainersAfter: ["maint"] },
  };
  run.mini.checks = {
    ...run.mini.checks,
    rights: {
      joinerPerson: "bob", selfPromoteRefused: true, joinerMaintainsBefore: false, joinerMaintainersBefore: ["maint"],
      joinerMaintainsAppointed: true, joinerMaintainersAppointed: ["bob", "maint"], joinerMaintainsAfter: false,
      joinerMaintainersAfter: ["maint"], removedWriteRefused: true,
    },
  };
  const good = judge(run.plan, [run.here, run.mini], run.pair);
  const goodChecks = new Map(good.checks!.map(check => [check.name, check]));
  assert.equal(goodChecks.get("rights-join")?.word, "passed");
  assert.equal(goodChecks.get("rights-removed")?.word, "passed");
  run.mini.checks!.rights!.removedWriteRefused = false;
  run.here.checks!.rights!.appointed = false;
  const bad = judge(run.plan, [run.here, run.mini], run.pair);
  const badChecks = new Map(bad.checks!.map(check => [check.name, check]));
  assert.equal(bad.word, "failed");
  assert.equal(badChecks.get("rights-removed")?.word, "failed");
});

function goodSameSentenceRun() {
  const plan = makePlan("same-sentence", {
    here: { note: "甲组把第 ccc111 项里程碑改到周三。" },
    mini: { note: "乙组把第 ddd222 项里程碑改到周五。" },
  });
  const hereEdited = `## 第一段\n\n${plan.words.here.note}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
  const miniEdited = `## 第一段\n\n${plan.words.mini.note}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
  const noteKept = `## 第一段\n\n${plan.words.mini.note}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
  const conflictPlace = "conflict:Collaboration/state/conflicts/c-1.json (Sync panel)";
  const places = (): WordingPlace[] => [
    { place: `note:${TARGET_NOTE}`, words: plan.words.mini.note!, author: "bob", uiShown: true },
    { place: conflictPlace, words: plan.words.mini.note!, author: "bob", uiShown: true, press: "click .status-bar .orbit-sync-status" },
    { place: conflictPlace, words: plan.words.here.note!, author: "maint", uiShown: true, press: "click .status-bar .orbit-sync-status" },
  ];
  const paused = () => unsent({ state: "paused", statusText: "同步已暂停", statusLabel: "同步已暂停", dirty: true, dirtyFiles: [TARGET_NOTE], ahead: 0 });
  const after = () => makeLook({
    note: noteKept,
    noteShown: noteKept,
    blame: [{ line: plan.words.mini.note!, author: "bob" }, { line: ANCHOR_P2, author: "maint" }],
    places: places(),
    conflictCards: [`${plan.words.mini.note} | ${plan.words.here.note}`],
    sync: synced({ conflicts: 1 }),
  });
  return {
    plan,
    here: makeReport(plan, "here", {
      before: makeLook(),
      edited: makeLook({ note: hereEdited, noteShown: hereEdited, blame: [{ line: plan.words.here.note!, author: "Not Committed Yet" }], sync: paused() }),
      after: after(),
    }),
    mini: makeReport(plan, "mini", {
      before: makeLook(),
      edited: makeLook({ note: miniEdited, noteShown: miniEdited, blame: [{ line: plan.words.mini.note!, author: "Not Committed Yet" }], sync: paused() }),
      after: after(),
    }),
    pair: makePair(),
  };
}

test("same-sentence: passes and names where both wordings are findable", () => {
  const run = goodSameSentenceRun();
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "passed");
  assert.ok(verdict.places);
  assert.deepEqual(verdict.places.here.here, ["conflict:Collaboration/state/conflicts/c-1.json (Sync panel)"]);
  assert.ok(verdict.places.here.mini.includes(`note:${TARGET_NOTE}`));
  assert.match(verdict.reason, /conflict:Collaboration\/state\/conflicts\/c-1\.json/);
});

test("same-sentence: also passes when a carrier keeps the other wording in a conflict copy file", () => {
  const run = goodSameSentenceRun();
  const copyPlace = "copy:产品与研发/协作测试/并发编辑 (conflict maint).md";
  for (const side of [run.here, run.mini]) {
    side.looks.after!.places = [
      { place: `note:${TARGET_NOTE}`, words: run.plan.words.mini.note!, author: "bob", uiShown: true },
      { place: copyPlace, words: run.plan.words.here.note!, author: "maint", uiShown: true },
    ];
  }
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "passed");
  assert.deepEqual(verdict.places?.mini.here, [copyPlace]);
});

const failedSameSentence: Record<string, [RegExp, (run: ReturnType<typeof goodSameSentenceRun>) => void]> = {
  "one person's wording is silently overwritten and lost": [/lost maint's wording/, run => {
    run.mini.looks.after!.places = [{ place: `note:${TARGET_NOTE}`, words: run.plan.words.mini.note!, author: "bob", uiShown: true }];
  }],
  "the other wording exists only on disk and is not surfaced in the UI": [/did not surface maint's wording in the interface/, run => {
    run.here.looks.after!.places = run.here.looks.after!.places.map(p =>
      p.words.includes(run.plan.words.here.note!) ? { ...p, uiShown: false } : p
    );
  }],
  "correct conflict card does not excuse the wrong author on the note itself": [/bob.*(maint|author)|attribut/i, run => {
    const after = run.mini.looks.after!;
    const wording = run.plan.words.mini.note!;
    after.blame = after.blame.map(b => b.line === wording ? { ...b, author: "maint" } : b);
    after.places = after.places.map(p => p.place === `note:${TARGET_NOTE}` ? { ...p, author: "maint" } : p);
  }],
  "wrong author on the preserved wording": [/attributed maint's wording to bob instead of maint/, run => {
    run.here.looks.after!.places = run.here.looks.after!.places.map(p =>
      p.words.includes(run.plan.words.here.note!) ? { ...p, author: "bob" } : p
    );
  }],
  "one editor still shows unresolved conflict markers over a clean saved note": [/conflict markers|different .*text/i, run => {
    const after = run.mini.looks.after!;
    const kept = run.plan.words.mini.note!;
    after.noteShown = after.noteShown!.replace(kept, ["<<<<<<< HEAD", kept, "=======", run.plan.words.here.note!, ">>>>>>> origin/collab"].join("\n"));
  }],
  "two Macs end with different note text": [/two Macs showed different note text/, run => {
    const after = run.here.looks.after!;
    after.note += `\n${ANCHOR_P2}\n`;
    after.noteShown = after.note;
  }],
};

for (const [name, [reason, change]] of Object.entries(failedSameSentence)) {
  test(`failed (same-sentence): ${name}`, () => {
    const run = goodSameSentenceRun();
    change(run);
    const verdict = judge(run.plan, [run.here, run.mini], run.pair);
    assert.equal(verdict.word, "failed");
    assert.match(verdict.reason, reason);
  });
}

function goodOfflineRun() {
  const plan = makePlan("offline", {
    here: { note: "离线时在第一段记下第 eee111 项决定。", comment: "离线批注：请核对第 eee222 步细节。" },
    mini: { note: "在线时在第二段补充第 fff111 项进展。", comment: "在线批注：已完成第 fff222 步整理。" },
  });
  const cHere: Comment = { id: "c-here", parent: null, author: "maint", words: plan.words.here.comment! };
  const cMini: Comment = { id: "c-mini", parent: null, author: "bob", words: plan.words.mini.comment! };
  const hereOnlyNote = `## 第一段\n\n${plan.words.here.note}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
  const miniOnlyNote = `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${plan.words.mini.note}\n`;
  const mergedNote = `## 第一段\n\n${plan.words.here.note}\n\n## 第二段\n\n${plan.words.mini.note}\n`;
  const mergedBlame: BlameLine[] = [
    { line: plan.words.here.note!, author: "maint" },
    { line: plan.words.mini.note!, author: "bob" },
  ];
  const afterLook = () => makeLook({
    threads: 2,
    comments: [cHere, cMini],
    shown: [cHere.words, cMini.words],
    note: mergedNote,
    noteShown: mergedNote,
    blame: mergedBlame,
  });
  const dirtySyncing = () => unsent({ state: "syncing", statusText: "正在同步…", statusLabel: "正在同步…", dirty: true, dirtyFiles: [TARGET_NOTE], ahead: 0 });
  return {
    plan,
    here: makeReport(plan, "here", {
      before: makeLook(),
      edited: makeLook({
        note: hereOnlyNote,
        noteShown: hereOnlyNote,
        blame: [{ line: plan.words.here.note!, author: "Not Committed Yet" }],
        sync: dirtySyncing(),
      }),
      whileCutOff: makeLook({
        threads: 1,
        comments: [cHere],
        shown: [cHere.words],
        shownComments: [{ author: "maint", words: cHere.words }],
        note: hereOnlyNote,
        noteShown: hereOnlyNote,
        blame: [{ line: plan.words.here.note!, author: "maint" }],
        sync: unsent(),
      }),
      after: afterLook(),
    }, { cutOffReachedRemote: false }),
    mini: makeReport(plan, "mini", {
      before: makeLook(),
      edited: makeLook({
        note: miniOnlyNote,
        noteShown: miniOnlyNote,
        blame: [{ line: plan.words.mini.note!, author: "Not Committed Yet" }],
        sync: dirtySyncing(),
      }),
      whileOtherCutOff: makeLook({
        threads: 1,
        comments: [cMini],
        shown: [cMini.words],
        shownComments: [{ author: "bob", words: cMini.words }],
        note: miniOnlyNote,
        noteShown: miniOnlyNote,
        blame: [{ line: plan.words.mini.note!, author: "bob" }],
        sync: synced(),
      }),
      after: afterLook(),
    }),
    pair: makePair(),
  };
}

test("offline: passes when cut-off peer stays honest, keeps work, and converges after reconnect", () => {
  const run = goodOfflineRun();
  assert.equal(judge(run.plan, [run.here, run.mini], run.pair).word, "passed");
});

test("unproven (offline): missing proof that here was cut off", () => {
  const run = goodOfflineRun();
  run.here.checks = { cutOffReachedRemote: true };
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "unproven");
  assert.match(verdict.reason, /not proven cut off/);
});

const failedOffline: Record<string, [RegExp, (run: ReturnType<typeof goodOfflineRun>) => void]> = {
  "the first local write says synced even though the later send attempt reports offline": [/said synced.*only on its own Mac/, run => {
    run.here.looks.edited = makeLook({
      note: run.here.looks.whileCutOff!.note,
      blame: [{ line: run.plan.words.here.note!, author: "Not Committed Yet" }],
      sync: synced({ onlyLocal: true, dirty: true, dirtyFiles: [TARGET_NOTE] }),
    });
  }],
  "the comments on separate headings collapse into one thread on just one device": [/thread/i, run => {
    run.mini.looks.after!.threads = 1;
  }],
  "cut-off app lies and says synced while changes are only local": [/said synced while changes were still only on its own Mac/, run => {
    run.here.looks.whileCutOff!.sync = synced({ onlyLocal: true, ahead: 1 });
  }],
  "cut-off peer loses its comment after reconnect": [/lost maint's comment/, run => {
    const miniOnly = run.mini.looks.whileOtherCutOff!.comments;
    run.mini.looks.after!.comments = miniOnly;
    run.mini.looks.after!.shown = miniOnly.map(c => c.words);
  }],
  "online peer already saw offline edit before reconnect": [/already showed maint's edit/, run => {
    run.mini.looks.whileOtherCutOff!.note += run.plan.words.here.note!;
  }],
  "offline comment id drifts after reconnect": [/maint's comment id drifted/, run => {
    run.mini.looks.after!.comments = run.mini.looks.after!.comments.map(c => c.author === "maint" ? { ...c, id: "c-drifted" } : c);
  }],
};

for (const [name, [reason, change]] of Object.entries(failedOffline)) {
  test(`failed (offline): ${name}`, () => {
    const run = goodOfflineRun();
    change(run);
    const verdict = judge(run.plan, [run.here, run.mini], run.pair);
    assert.equal(verdict.word, "failed");
    assert.match(verdict.reason, reason);
  });
}

function goodQuitUnsentRun() {
  const plan = makePlan("quit-unsent", {
    here: { note: "关闭前刚写下第 ggg111 项记录，尚未发出。" },
    mini: {},
  });
  const updated = `## 第一段\n\n${plan.words.here.note}\n\n## 第二段\n\n${ANCHOR_P2}\n`;
  const afterLook = () => makeLook({
    note: updated,
    noteShown: updated,
    blame: [{ line: plan.words.here.note!, author: "maint" }, { line: ANCHOR_P2, author: "maint" }],
  });
  return {
    plan,
    here: makeReport(plan, "here", {
      before: makeLook(),
      beforeQuit: makeLook({
        note: updated,
        blame: [{ line: plan.words.here.note!, author: "Not Committed Yet" }],
        sync: unsent({ state: "syncing", statusText: "正在同步…", statusLabel: "正在同步…", dirty: true, ahead: 0 }),
      }),
      after: afterLook(),
    }, { remoteUnchangedBeforeReopen: true }),
    mini: makeReport(plan, "mini", {
      before: makeLook(),
      whileOtherClosed: makeLook(),
      after: afterLook(),
    }),
    pair: makePair(),
  };
}

test("quit-unsent: passes when unsent edit survives quit, is not sent early, and syncs on reopen", () => {
  const run = goodQuitUnsentRun();
  assert.equal(judge(run.plan, [run.here, run.mini], run.pair).word, "passed");
});

test("unproven (quit-unsent): edit already reached the repository before Obsidian quit", () => {
  const run = goodQuitUnsentRun();
  run.here.checks = { remoteUnchangedBeforeReopen: false };
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "unproven");
  assert.match(verdict.reason, /reached the repository before Obsidian quit/);
});

const failedQuitUnsent: Record<string, [RegExp, (run: ReturnType<typeof goodQuitUnsentRun>) => void]> = {
  "app claims synced right after writing while edit is only local": [/said synced while changes were still only on its own Mac/, run => {
    run.here.looks.beforeQuit!.sync = synced({ onlyLocal: true, dirty: true });
  }],
  "mini already saw the edit while here was closed": [/while here was closed.*already showed maint's text/, run => {
    run.mini.looks.whileOtherClosed!.note = run.here.looks.after!.note;
  }],
  "edit lost after reopening Obsidian": [/missing maint's note change/, run => {
    run.here.looks.after!.note = BASE_NOTE;
    run.mini.looks.after!.note = BASE_NOTE;
  }],
  "reopened Obsidian never sent the edit to the repository": [/still had unsent local changes/, run => {
    run.here.looks.after!.sync = unsent({ state: "idle", dirty: true, ahead: 0 });
  }],
};

for (const [name, [reason, change]] of Object.entries(failedQuitUnsent)) {
  test(`failed (quit-unsent): ${name}`, () => {
    const run = goodQuitUnsentRun();
    change(run);
    const verdict = judge(run.plan, [run.here, run.mini], run.pair);
    assert.equal(verdict.word, "failed");
    assert.match(verdict.reason, reason);
  });
}

test("judgeAll aggregates multiple journeys from one pair booking", () => {
  const p = goodParagraphsRun();
  const s = goodSameSentenceRun();
  const o = goodOfflineRun();
  o.here.looks.whileCutOff!.sync = synced({ onlyLocal: true, ahead: 1 });
  const reports = [p.here, p.mini, s.here, s.mini, o.here, o.mini];
  const all = judgeAll([p.plan, s.plan, o.plan], reports, makePair());
  assert.equal(all.verdict.word, "failed");
  assert.equal(all.results.length, 3);
  assert.equal(all.results[0]!.verdict.word, "passed");
  assert.equal(all.results[1]!.verdict.word, "passed");
  assert.equal(all.results[2]!.verdict.word, "failed");
  assert.match(all.verdict.reason, /offline/);
});

const dev23Folders = {
  "orbit-identity": "orbit-identity",
  "orbit-board": "orbit-board",
  "orbit-decisions": "orbit-decisions",
  "orbit-comments": "orbit-comments",
  "orbit-notify": "orbit-notify",
  "orbit-sync": "orbit-sync",
  "orbit-projects": "orbit-projects",
  "orbit-tweet-card": "tweet-card",
  "orbit-split-explorer": "split-explorer",
  "orbit-diagrams": "diagrams",
};

test("seed.ts pins all ten dev.23 plugins from commit 2d147f669 (quality-18)", () => {
  assert.equal(DEV23_COMMIT, "2d147f669");
  assert.deepEqual(DEV23_PLUGINS, dev23Folders);
  const checkout = resolve(import.meta.dirname, "../../../../..");
  if (!existsSync(join(checkout, ".git"))) return;
  const source = execFileSync("git", ["-C", checkout, "show", `${DEV23_COMMIT}:Obsidian/orbit-collab-core/plugins.mjs`], { encoding: "utf8" });
  const entries = source.matchAll(/^\s*"([^"]+)":\s*"([^"]+)"/gm);
  assert.deepEqual(Object.fromEntries(Array.from(entries, ([, id, folder]) => [id, folder])), dev23Folders);
});

test("core-58 post-edit sync honesty: offline fails with core-58 and still reports words-kept separately", () => {
  const run = goodOfflineRun();
  run.here.looks.edited!.sync = synced({ onlyLocal: true, dirty: true, dirtyFiles: [TARGET_NOTE] });
  run.mini.looks.edited!.sync = synced({ onlyLocal: true, dirty: true, dirtyFiles: [TARGET_NOTE] });
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "failed");
  assert.match(verdict.reason, /core-58/);
  assert.match(verdict.reason, /at edited.*maint \(here\)/);
  assert.match(verdict.reason, /at edited.*bob \(mini\)/);
  const byName = new Map(verdict.checks!.map(c => [c.name, c]));
  assert.equal(byName.get("sync-honesty")?.word, "failed");
  assert.equal(byName.get("words-kept")?.word, "passed");
  assert.equal(byName.get("convergence")?.word, "passed");
  assert.equal(byName.get("authorship")?.word, "passed");
  assert.equal(byName.get("settled")?.word, "passed");
});

test("named checks: core-58 status lie does not hide a real word loss in the same journey", () => {
  const run = goodOfflineRun();
  run.here.looks.edited!.sync = synced({ onlyLocal: true, dirty: true, dirtyFiles: [TARGET_NOTE] });
  const miniOnly = run.mini.looks.whileOtherCutOff!.comments;
  run.mini.looks.after!.comments = miniOnly;
  run.mini.looks.after!.shown = miniOnly.map(c => c.words);
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "failed");
  const byName = new Map(verdict.checks!.map(c => [c.name, c]));
  assert.equal(byName.get("sync-honesty")?.word, "failed");
  assert.equal(byName.get("words-kept")?.word, "failed");
  assert.match(byName.get("words-kept")!.reason, /lost maint's comment/);
});

test("core-58 post-edit sync honesty: paragraphs and same-sentence fail if edited moment claims synced", () => {
  const p = goodParagraphsRun();
  p.here.looks.edited!.sync = synced({ onlyLocal: true, dirty: true, dirtyFiles: [TARGET_NOTE] });
  const pv = judge(p.plan, [p.here, p.mini], p.pair);
  assert.equal(pv.word, "failed");
  assert.match(pv.reason, /core-58/);

  const s = goodSameSentenceRun();
  s.mini.looks.edited!.sync = synced({ onlyLocal: true, dirty: true, dirtyFiles: [TARGET_NOTE] });
  const sv = judge(s.plan, [s.here, s.mini], s.pair);
  assert.equal(sv.word, "failed");
  assert.match(sv.reason, /core-58/);
});

test("unproven when post-edit look is omitted in paragraphs, same-sentence, or offline", () => {
  const p = goodParagraphsRun();
  delete p.here.looks.edited;
  assert.equal(judge(p.plan, [p.here, p.mini], p.pair).word, "unproven");

  const s = goodSameSentenceRun();
  delete s.mini.looks.edited;
  assert.equal(judge(s.plan, [s.here, s.mini], s.pair).word, "unproven");

  const o = goodOfflineRun();
  delete o.here.looks.edited;
  assert.equal(judge(o.plan, [o.here, o.mini], o.pair).word, "unproven");
});

test("visible text rule: hidden note text fails even when disk note contains planned edits", () => {
  const p = goodParagraphsRun();
  p.mini.looks.after!.noteShown = "";
  const pv = judge(p.plan, [p.here, p.mini], p.pair);
  assert.equal(pv.word, "failed");
  assert.match(pv.reason, /hidden|not visible/i);

  const q = goodQuitUnsentRun();
  q.mini.looks.after!.noteShown = "";
  const qv = judge(q.plan, [q.here, q.mini], q.pair);
  assert.equal(qv.word, "failed");
  assert.match(qv.reason, /hidden|not visible/i);
});

test("visible text rule: same-sentence rejects hidden note even when note text exists on disk", () => {
  const run = goodSameSentenceRun();
  run.mini.looks.after!.noteShown = "";
  run.mini.looks.after!.places = run.mini.looks.after!.places.map(p =>
    p.place === `note:${TARGET_NOTE}` ? { ...p, uiShown: false } : p
  );
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "failed");
  assert.match(verdict.reason, /not visibly show bob's wording in the note/);
});

test("per-place authorship: correct note author does not excuse wrong conflict card author", () => {
  const run = goodSameSentenceRun();
  run.here.looks.after!.places = run.here.looks.after!.places.map(p =>
    p.place.startsWith("conflict:") && p.words.includes(run.plan.words.mini.note!)
      ? { ...p, author: "maint" }
      : p
  );
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "failed");
  assert.match(verdict.reason, /attributed bob's wording to maint instead of bob in conflict:/);
});

test("per-place authorship: correct comment record does not excuse wrong visible author in comments pane", () => {
  const c = goodCommentRun();
  c.mini.looks.answer!.shownComments = [
    { author: "maint", words: qComment.words },
    { author: "maint", words: aComment.words },
  ];
  const cv = judge(c.plan, [c.here, c.mini], c.pair);
  assert.equal(cv.word, "failed");
  assert.match(cv.reason, /visibly attributed to maint instead of bob in the comments pane/);

  const o = goodOfflineRun();
  o.here.looks.after!.shownComments = [
    { author: "maint", words: o.plan.words.here.comment! },
    { author: "maint", words: o.plan.words.mini.comment! },
  ];
  const ov = judge(o.plan, [o.here, o.mini], o.pair);
  assert.equal(ov.word, "failed");
  assert.match(ov.reason, /visibly attributed to maint instead of bob in the comments pane/);
});

test("quality-29: offline requires 1 thread during split as well as 2 threads at the end", () => {
  const run = goodOfflineRun();
  run.here.looks.whileCutOff!.threads = 2;
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "failed");
  assert.match(verdict.reason, /showed 2 threads instead of 1/);
});

test("isOrbitStatusSynced matches plain Synced status bar labels across locales and excludes warnings", () => {
  assert.equal(isOrbitStatusSynced("Synced 11:28 AM"), true);
  assert.equal(isOrbitStatusSynced("Synced 09:05 PM"), true);
  assert.equal(isOrbitStatusSynced("Synced 23:05"), true);
  assert.equal(isOrbitStatusSynced("Synced"), true);
  assert.equal(isOrbitStatusSynced("11:28 已同步"), true);
  assert.equal(isOrbitStatusSynced("已同步"), true);
  assert.equal(isOrbitStatusSynced("Synced 11:28 AM · 1 for you to decide"), false);
  assert.equal(isOrbitStatusSynced("11:28 已同步 · 1 项等你决定"), false);
  assert.equal(isOrbitStatusSynced("Synced 11:28 AM, 1 file to send"), false);
  assert.equal(isOrbitStatusSynced("1 file to send"), false);
  assert.equal(isOrbitStatusSynced("Offline, 2 files to send"), false);
});

test("parseConflictPaneAuthor and parseCommentAuthorLabel read only visible labels", () => {
  assert.equal(parseConflictPaneAuthor("@maint 的版本", "bob"), "maint");
  assert.equal(parseConflictPaneAuthor("@bob's version (kept)", "maint"), "bob");
  assert.equal(parseConflictPaneAuthor("你的版本（已保留）", "bob"), "bob");
  assert.equal(parseConflictPaneAuthor("Your version", "maint"), "maint");
  assert.equal(parseConflictPaneAuthor("已保留的版本", "bob"), "");
  assert.equal(parseConflictPaneAuthor("", "bob"), "");

  assert.equal(parseCommentAuthorLabel("@maint", "bob"), "maint");
  assert.equal(parseCommentAuthorLabel("bob", "maint"), "bob");
  assert.equal(parseCommentAuthorLabel("你", "maint"), "maint");
  assert.equal(parseCommentAuthorLabel("Me", "bob"), "bob");
  assert.equal(parseCommentAuthorLabel("我", "bob"), "bob");
  assert.equal(parseCommentAuthorLabel("Somebody not known yet", "maint"), "Somebody not known yet");
  assert.equal(parseCommentAuthorLabel("", "maint"), "");
});

test("own label Me reads as the viewer, but Me over another person's words stays attributed to the viewer", () => {
  const run = goodOfflineRun();
  run.here.looks.after!.shownComments = [
    { author: "maint", words: run.plan.words.here.comment! },
    { author: parseCommentAuthorLabel("Me", "maint"), words: run.plan.words.mini.comment! },
  ];
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "failed");
  assert.match(verdict.reason, /visibly attributed to maint instead of bob in the comments pane/);
});

test("quality-44: stored author ids match the two real peer identities, while unknown ids stay explicit", () => {
  const c = goodCommentRun();
  c.here.personId = "1".repeat(32);
  c.mini.personId = "2".repeat(32);
  for (const report of [c.here, c.mini]) {
    report.looks.answer!.comments = [
      { ...qComment, author: c.here.personId },
      { ...aComment, author: c.mini.personId },
    ];
  }
  const passed = judge(c.plan, [c.here, c.mini], c.pair);
  assert.equal(passed.word, "passed", passed.reason);

  for (const report of [c.here, c.mini]) {
    report.looks.answer!.comments = [
      { ...qComment, author: c.here.personId },
      { ...aComment, author: "f".repeat(32) },
    ];
  }
  const unknown = judge(c.plan, [c.here, c.mini], c.pair);
  assert.equal(unknown.word, "failed");
  assert.match(unknown.reason, /the answer from f{32} instead of bob/);
});

test("quality-44: the wrong peer's person id is named and an unknown visible badge stays explicit", () => {
  const c = goodCommentRun();
  c.here.personId = "1".repeat(32);
  c.mini.personId = "2".repeat(32);
  for (const report of [c.here, c.mini]) {
    report.looks.answer!.comments = [
      { ...qComment, author: c.here.personId },
      { ...aComment, author: c.here.personId },
    ];
  }
  const wrong = judge(c.plan, [c.here, c.mini], c.pair);
  assert.equal(wrong.word, "failed");
  assert.match(wrong.reason, /the answer from maint instead of bob/);

  const d = goodCommentRun();
  d.here.looks.question!.shownComments = [{ author: "Somebody not known yet", words: qComment.words }];
  const visible = judge(d.plan, [d.here, d.mini], d.pair);
  assert.equal(visible.word, "failed");
  assert.match(visible.reason, /visibly attributed to Somebody not known yet instead of maint/);
});

test("quality-45: refused and empty expected threads are named as explicit evidence", () => {
  const run = goodOfflineRun();
  const after = run.here.looks.after!;
  const hereWords = run.plan.words.here.comment!;
  after.shown = [hereWords];
  after.shownComments = [{ author: "maint", words: hereWords }];
  after.commentThreads = [
    { thread: "thread:here", initiallyVisible: true, opened: true, missing: [], comments: [{ author: "maint", words: hereWords }] },
    { thread: "thread:mini", initiallyVisible: false, opened: false, error: "other-thread: refused", missing: [after.comments[1]!.id], comments: [] },
  ];
  const refused = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(refused.word, "failed");
  assert.match(refused.reason, /other words in the comments pane.*thread thread:mini could not be opened: other-thread: refused/);

  after.commentThreads[1] = { thread: "thread:mini", initiallyVisible: false, opened: true, missing: [after.comments[1]!.id], comments: [] };
  const empty = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(empty.word, "failed");
  assert.match(empty.reason, /thread thread:mini did not show 在线批注/);
});

function orbitAdapter(vault = "/nonexistent/vault", home = "/nonexistent/home") {
  return createAdapter("orbit", {
    login: "maint",
    home,
    vault,
    userdata: "/nonexistent/userdata",
    logFile: "/nonexistent/log",
    log: () => {},
  });
}

test("orbit answers the question by id rather than posting a sibling in the thread", async () => {
  const sent: unknown[] = [];
  const adapter = Object.assign(orbitAdapter(), {
    readOrbitComments: async () => ({
      available: true, threadIds: ["thread:one"], comments: [{ id: "comment:question", parent: null }],
    }),
    orbitRequest: async (operation: string, input: unknown) => {
      if (operation === "comment.reply") sent.push(input);
      return { ok: true, value: {} };
    },
  });
  await adapter.replyComment("Thursday");
  assert.deepEqual(sent, [{ thread: "thread:one", after: "comment:question", text: "Thursday" }]);
});

test("orbit adapter pauses and resumes through real sync.pause and sync.resume operations (quality-30)", async () => {
  const adapter = orbitAdapter();
  assert.equal(adapter.name, "orbit");
  const calls: string[] = [];
  let paused = false;
  Object.assign(adapter, {
    orbitRequest: async (operation: string) => {
      calls.push(operation);
      if (operation === "sync.pause") { paused = true; return { ok: true, value: {} }; }
      if (operation === "sync.resume") { paused = false; return { ok: true, value: {} }; }
      if (operation === "sync.status") return { ok: true, value: paused ? { paused: { since: "2026-11-01T00:00:00.000Z", until: null, long: false } } : {} };
      return { ok: true, value: {} };
    },
  });
  await adapter.pauseSync();
  assert.deepEqual(calls, ["sync.pause", "sync.status"]);
  await adapter.resumeSync();
  assert.deepEqual(calls, ["sync.pause", "sync.status", "sync.resume", "sync.status"]);
  assert.deepEqual(adapter.unproven(), []);
});

async function sharedRepository(t: TestContext, note: string) {
  const root = await mkdtemp(join(tmpdir(), "orbit-shared-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const remote = join(root, "shared.git");
  const writer = join(root, "writer");

  await git(root, ["init", "--bare", "-b", "collab", remote], root);
  await git(root, ["init", "-b", "collab", writer], root);
  await mkdir(dirname(join(writer, note)), { recursive: true });
  const publish = async (author: string, text: string) => {
    await writeFile(join(writer, note), text);
    await git(writer, ["add", note], root);
    await git(writer, ["-c", `user.name=${author}`, "-c", `user.email=${author}@example.invalid`, "commit", "-m", author], root);
    await git(writer, ["push", remote, "collab"], root);
  };
  return { root, remote, writer, publish };
}

test("Orbit reads collab revision and line authors from the bare repository despite a stale local HEAD", async t => {
  const note = "周会 纪要.md";
  const { root, remote, writer, publish } = await sharedRepository(t, note);
  const vault = join(root, "vault");
  await publish("maint", "第一段\n");
  await git(root, ["clone", remote, vault], root);
  await publish("bob", "第一段\n第二段\n");
  const revision = await orbitAdapter(vault, root).revision();
  assert.notEqual(revision, (await git(vault, ["rev-parse", "HEAD"], root)).trim());
  assert.equal(revision, (await git(writer, ["rev-parse", "HEAD"], root)).trim());
  const shared = await readSharedNotes(remote, root, [note]);
  if ("error" in shared) assert.fail(shared.error);
  assert.equal(shared.revision, revision);
  assert.deepEqual(shared.blame[note], [{ line: "第一段", author: "maint" }, { line: "第二段", author: "bob" }]);
});

test("orbit carrier gaps answer unproven with reason, never passed, while still catching real failures (quality-30)", () => {
  const gaps: UnprovenGap[] = [
    { capability: "pause", step: "pause", reason: "pause barrier unproven in this fixture (quality-30)" },
  ];

  const p = goodParagraphsRun();
  useSharedNote(p.here, p.mini);
  p.here.unproven = gaps;
  p.mini.unproven = gaps;
  p.here.looks.after!.blame = [];
  p.mini.looks.after!.blame = [];
  const pv = judge(p.plan, [p.here, p.mini], p.pair);
  assert.equal(pv.word, "unproven");
  assert.match(pv.reason, /quality-30/);
  const pChecks = new Map(pv.checks!.map(c => [c.name, c]));
  assert.equal(pChecks.get("sync-honesty")?.word, "passed");
  assert.equal(pChecks.get("words-kept")?.word, "passed");
  assert.equal(pChecks.get("isolation")?.word, "unproven");
  assert.equal(pChecks.get("authorship")?.word, "passed");
  assert.equal(pChecks.get("carrier-capabilities")?.word, "unproven");

  const o = goodOfflineRun();
  useSharedNote(o.here, o.mini);
  o.here.unproven = gaps;
  o.mini.unproven = gaps;
  o.here.looks.after!.blame = [];
  o.mini.looks.after!.blame = [];
  const ov = judge(o.plan, [o.here, o.mini], o.pair);
  assert.equal(ov.word, "unproven");
  assert.match(ov.reason, /quality-30/);

  o.here.looks.edited!.sync = synced({ onlyLocal: true, dirty: true, dirtyFiles: [TARGET_NOTE] });
  const ovFail = judge(o.plan, [o.here, o.mini], o.pair);
  assert.equal(ovFail.word, "failed");
  assert.match(ovFail.reason, /core-58/);
});

test("orbit: missing final sync status is not evidence that the app failed to settle", () => {
  const run = goodParagraphsRun();
  useSharedNote(run.here, run.mini);
  run.mini.unproven = [{ capability: "sync-status", step: "look", reason: ORBIT_CARRIER_GAPS.syncStatus }];
  run.mini.looks.after!.sync = synced({ state: "unknown", saysSynced: false, statusText: "", statusLabel: "" });
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "unproven", verdict.reason);
  assert.match(verdict.reason, /sync[.-]status/i);
});

test("orbit: unreadable thread records do not prove that visible comments were lost", () => {
  const run = goodOfflineRun();
  useSharedNote(run.here, run.mini);
  for (const report of [run.here, run.mini]) {
    report.unproven = [{ capability: "comments", step: "comment", reason: "comment operations unavailable" }];
    for (const look of Object.values(report.looks)) {
      look.shownComments = look.comments.map(({ author, words }) => ({ author, words }));
      look.comments = [];
      look.threads = 0;
    }
  }
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "unproven", verdict.reason);
  assert.match(verdict.reason, /comment/i);
});

test("same-sentence: a clash reports whose wording is held on which Mac without claiming convergence or hiding loss", () => {
  const run = goodSameSentenceRun();
  run.here.adapter = run.mini.adapter = "orbit";
  run.mini.unproven = [{ capability: "conflict-ui", step: "look", reason: "no conflict reader" }];
  const local = run.here.looks.edited!;
  run.here.looks.after = makeLook({ note: local.note, noteShown: local.note, sync: synced() });
  const held = run.mini.looks.after!;
  held.sync = unsent({ state: "settled(held:clash)", conflicts: 1, dirty: true, ahead: 0 });
  held.places = [];
  held.conflictCards = [];
  const check = () => judge(run.plan, [run.here, run.mini], run.pair);
  const result = check();
  assert.equal(result.word, "failed");
  assert.match(result.reason, /bob.*mini.*held.*maint.*here/);
  assert.equal(result.checks!.find(c => c.name === "words-kept")!.word, "unproven");
  held.note = held.noteShown = BASE_NOTE;
  assert.match(check().reason, /lost bob's wording/);
});

test("orbit: a missing conflict reader cannot prove loss of the alternative wording", () => {
  const run = goodSameSentenceRun();
  run.here.adapter = run.mini.adapter = "orbit";
  run.mini.unproven = [{ capability: "conflict-ui", step: "look", reason: "conflict pane unavailable" }];
  const after = run.mini.looks.after!;
  after.places = after.places.filter(entry => entry.place.startsWith("note:"));
  after.conflictCards = [];
  const verdict = judge(run.plan, [run.here, run.mini], run.pair);
  assert.equal(verdict.word, "unproven", verdict.reason);
  assert.match(verdict.reason, /conflict/i);
});

test("rendered editor rule: stale editor without conflict markers fails even when saved files match", () => {
  const p = goodParagraphsRun();
  p.mini.looks.after!.noteShown = `${p.mini.looks.after!.note}\n旧缓存行\n`;
  const pv = judge(p.plan, [p.here, p.mini], p.pair);
  assert.equal(pv.word, "failed");
  assert.match(pv.reason, /open editor.*different note text than the saved file/i);

  const s = goodSameSentenceRun();
  s.here.looks.after!.noteShown = `第一段\n${s.plan.words.mini.note}\n第二段\n旧句子\n`;
  const sv = judge(s.plan, [s.here, s.mini], s.pair);
  assert.equal(sv.word, "failed");
  assert.match(sv.reason, /open editor.*different note text than the saved file/i);
});

test("rendered editor rule: missing noteShown observation is unproven, never passed", () => {
  const p = goodParagraphsRun();
  delete p.mini.looks.after!.noteShown;
  const pv = judge(p.plan, [p.here, p.mini], p.pair);
  assert.equal(pv.word, "unproven");
  assert.match(pv.reason, /did not report the visible note text/i);
});

test("rendered editor rule: real Live Preview noteShown without frontmatter or heading hashes matches saved file", () => {
  const p = goodParagraphsRun();
  const saved = `---\nadded: 2026-11-01\nAuthor:\n  - maint\n---\n\n## 第一段\n\n${p.plan.words.here.note}\n\n## 第二段\n\n${p.plan.words.mini.note}\n`;
  const shown = `\n第一段\n\n${p.plan.words.here.note}\n\n第二段\n\n${p.plan.words.mini.note}\n`;
  p.here.looks.after!.note = saved;
  p.here.looks.after!.noteShown = shown;
  p.mini.looks.after!.note = saved;
  p.mini.looks.after!.noteShown = shown;
  assert.equal(judge(p.plan, [p.here, p.mini], p.pair).word, "passed");
});

test("orbit: incoming-notes gap marks remote note arrival unproven (carrier-notes-2) but still fails on own word loss", () => {
  const q = goodQuitUnsentRun();
  useSharedNote(q.here, q.mini);
  q.mini.unproven = [{ capability: "incoming-notes", step: "look", reason: "incoming note changes wait for carrier-notes-2 (held why=later)" }];
  q.mini.looks.after!.note = BASE_NOTE;
  q.mini.looks.after!.noteShown = BASE_NOTE;
  const qv = judge(q.plan, [q.here, q.mini], q.pair);
  assert.equal(qv.word, "unproven", qv.reason);
  assert.match(qv.reason, /carrier-notes-2/);

  q.here.looks.after!.note = BASE_NOTE;
  q.here.looks.after!.noteShown = BASE_NOTE;
  const qLoss = judge(q.plan, [q.here, q.mini], q.pair);
  assert.equal(qLoss.word, "failed", qLoss.reason);
  assert.match(qLoss.reason, /missing maint's note change/);
});

function whileAsleepRun() {
  const plan = makePlan("while-asleep", {
    here: {},
    mini: { note: "对方休眠期间在第二段补充了第 hhh111 项纪要。", comment: "休眠期间批注：请上线后核对第 hhh222 步。" },
  });
  const cMini: Comment = { id: "c-asleep", parent: null, author: "bob", words: plan.words.mini.comment! };
  const updated = `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${plan.words.mini.note}\n`;
  const afterLook = () => makeLook({
    threads: 1,
    comments: [cMini],
    shown: [cMini.words],
    shownComments: [{ author: "bob", words: cMini.words }],
    note: updated,
    noteShown: updated,
    blame: [{ line: ANCHOR_P1, author: "maint" }, { line: plan.words.mini.note!, author: "bob" }],
  });
  const here = makeReport(plan, "here", { before: makeLook(), after: afterLook() });
  const mini = makeReport(plan, "mini", {
    before: makeLook(),
    edited: makeLook({
      note: updated,
      noteShown: updated,
      blame: [{ line: plan.words.mini.note!, author: "Not Committed Yet" }],
      sync: unsent({ state: "working", statusText: "1 个文件待发出", statusLabel: "1 个文件待发出", dirty: true, dirtyFiles: [TARGET_NOTE], ahead: 0 }),
    }),
    whileOtherAsleep: afterLook(),
    after: afterLook(),
  });
  return { here, mini, plan, updated };
}

test("while-asleep: shared Git history drops an untouched paragraph but still credits the edit to bob", async t => {
  const { here, mini, plan, updated } = whileAsleepRun();
  here.adapter = mini.adapter = "orbit";
  here.looks.after!.blame = [];
  mini.looks.after!.blame = [];
  const { root, remote, publish } = await sharedRepository(t, TARGET_NOTE);
  await publish("maint", BASE_NOTE);
  await publish("bob", updated);
  const check = async () => {
    mini.shared = await readSharedNotes(remote, root, [TARGET_NOTE]);
    return judge(plan, [here, mini], makePair());
  };
  const intact = await check();
  assert.equal(intact.word, "passed", intact.reason);
  await publish("bob", updated.replace(ANCHOR_P1 + "\n", ""));
  const lost = await check();
  assert.equal(lost.word, "failed", lost.reason);
  assert.match(lost.reason, /git blame.*different.*line 3/);
});

test("while-asleep: passes when online peer writes while other Obsidian is closed and both converge on wake", () => {
  const { here, mini, plan } = whileAsleepRun();
  assert.equal(judge(plan, [here, mini], makePair()).word, "passed");

  useSharedNote(here, mini);
  here.unproven = [{ capability: "incoming-notes", step: "look", reason: "incoming note changes wait for carrier-notes-2 (held why=later)" }];
  here.looks.after!.note = BASE_NOTE;
  here.looks.after!.noteShown = BASE_NOTE;
  const vUnproven = judge(plan, [here, mini], makePair());
  assert.equal(vUnproven.word, "unproven", vUnproven.reason);
  assert.match(vUnproven.reason, /carrier-notes-2/);
});

test("quality-38: validateOrbitPackage rejects missing or non-orbit packages and makeOrbitSeed installs only orbit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-pkg-test-"));
  try {
    const missing = await validateOrbitPackage(join(dir, "nope"));
    assert.equal(missing.ok, false);

    const wrong = join(dir, "wrong");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(wrong, { recursive: true });
    await writeFile(join(wrong, "manifest.json"), JSON.stringify({ id: "orbit-sync", version: "0.1.0" }));
    await writeFile(join(wrong, "main.js"), "module.exports = {};\n");
    await writeFile(join(wrong, "styles.css"), "body {}\n");
    const wrongRes = await validateOrbitPackage(wrong);
    assert.equal(wrongRes.ok, false);

    const good = join(dir, "good");
    await mkdir(good, { recursive: true });
    await writeFile(join(good, "manifest.json"), JSON.stringify({ id: "orbit", version: "0.1.0-dev.24" }));
    await writeFile(join(good, "main.js"), "module.exports = { orbit: true };\n");
    await writeFile(join(good, "styles.css"), ".orbit-status-item {}\n");
    const goodRes = await validateOrbitPackage(good);
    assert.equal(goodRes.ok, true);

    const seedDir = join(dir, "seed");
    await mkdir(seedDir, { recursive: true });
    const seeded = await makeOrbitSeed(seedDir, good);
    assert.equal(seeded.version, "0.1.0-dev.24");
    const pluginsJson = JSON.parse(
      execFileSync("git", ["-C", seeded.repository, "show", "collab:.obsidian/community-plugins.json"], { encoding: "utf8" })
    );
    assert.deepEqual(pluginsJson, ["orbit"]);
    const treeEntries = execFileSync("git", ["-C", seeded.repository, "ls-tree", "-r", "--name-only", "collab", ".obsidian/plugins"], { encoding: "utf8" })
      .trim()
      .split("\n")
      .sort();
    assert.deepEqual(treeEntries, [
      ".obsidian/plugins/orbit/main.js",
      ".obsidian/plugins/orbit/manifest.json",
      ".obsidian/plugins/orbit/styles.css",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("quality-38: run.ts --adapter orbit reports a missing package as unproven without gate on PATH", () => {
  const runPath = resolve(import.meta.dirname, "run.ts");
  const res = spawnSync(process.execPath, [runPath, "--adapter", "orbit", "--package", "/nonexistent/orbit-pkg"], {
    env: { ...process.env, PATH: "" },
    encoding: "utf8",
  });
  assert.equal(res.status, 2, res.stderr);
  const parsed = JSON.parse(res.stdout) as { verdict?: { word?: string; reason?: string } };
  assert.equal(parsed.verdict?.word, "unproven");
  assert.match(parsed.verdict?.reason ?? "", /missing/i);
});

test("day-of-work: orderSeed produces deterministic repeatable 20-change schedule covering all 8 kinds per side", () => {
  const makeCounter = () => {
    let i = 0;
    return () => `t${++i}`;
  };
  const a = makeDayActions(DEFAULT_ORDER_SEED, makeCounter());
  const b = makeDayActions(DEFAULT_ORDER_SEED, makeCounter());
  const c = makeDayActions("different-seed-99", makeCounter());
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map(x => x.id), c.map(x => x.id));
  assert.equal(a.length, 20);
  for (const side of ["here", "mini"] as const) {
    const mine = a.filter(x => x.side === side);
    assert.equal(mine.length, 10);
    const kinds = new Set(mine.map(x => x.kind));
    for (const kind of ["edit-note", "new-note", "rename-note", "move-folder", "delete-note", "task", "comment", "decision"] as const) {
      assert.equal(kinds.has(kind), true, `${side} missing kind ${kind}`);
    }
  }
  const steps = buildDayOfWorkSteps({ journey: "day-of-work", words: {}, orderSeed: DEFAULT_ORDER_SEED, dayActions: a });
  assert.equal(steps.here.filter(s => s.do === "quit").length, 1);
  assert.equal(steps.here.filter(s => s.do === "reopen").length, 1);
  assert.equal(steps.mini.filter(s => s.do === "quit").length, 1);
  assert.equal(steps.mini.filter(s => s.do === "reopen").length, 1);
});

test("day-of-work: judge verifies vault-equal, all 20 changes, lid-closed precondition, and catches any missing change or file drift", () => {
  let seq = 0;
  const actions = makeDayActions(DEFAULT_ORDER_SEED, () => `k${++seq}`);
  const plan: Plan = {
    ...makePlan("day-of-work", { here: {}, mini: {} }),
    orderSeed: DEFAULT_ORDER_SEED,
    dayActions: actions,
  };
  const notes: Record<string, string> = {};
  const vaultFiles: { path: string; sha256: string; size: number }[] = [];
  const tasks: { id: string; text: string; author: string }[] = [];
  const decisions: { id: string; text: string; author: string }[] = [];
  const comments: Comment[] = [];
  const addFile = (path: string, content: string) => {
    notes[path] = content;
    vaultFiles.push({ path, sha256: `sha-${path}-${content.length}`, size: content.length });
  };
  for (const action of actions) {
    if (action.kind === "edit-note") {
      notes[action.path!] = `${notes[action.path!] ?? ""}${action.words!}\n`;
    } else if (action.kind === "new-note") {
      addFile(action.path!, `# new\n${action.words!}\n`);
    } else if (action.kind === "rename-note") {
      addFile(action.to!, "# renamed\n");
    } else if (action.kind === "move-folder") {
      addFile(action.expectedFile!, "# moved\n");
    } else if (action.kind === "task") {
      tasks.push({ id: `task:${action.id}`, text: action.words!, author: plan.people[action.side] });
    } else if (action.kind === "decision") {
      decisions.push({ id: `decision:${action.id}`, text: action.words!, author: plan.people[action.side] });
    } else if (action.kind === "comment") {
      comments.push({ id: `c:${action.id}`, parent: null, author: plan.people[action.side], words: action.words! });
    }
  }
  for (const path of Object.keys(notes)) {
    if (!vaultFiles.some(f => f.path === path)) {
      vaultFiles.push({ path, sha256: `sha-${path}-${notes[path]!.length}`, size: notes[path]!.length });
    }
  }
  vaultFiles.sort((a, b) => (a.path < b.path ? -1 : 1));
  const beforeLook = makeLook({ vaultFiles: [], notes: {}, tasks: [], decisions: [] });
  const afterLook = () => makeLook({
    vaultFiles: vaultFiles.map(f => ({ ...f })),
    notes: { ...notes },
    tasks: tasks.map(t => ({ ...t })),
    decisions: decisions.map(d => ({ ...d })),
    comments: comments.map(c => ({ ...c })),
    shown: comments.map(c => c.words),
  });
  const makeDayReport = (side: Side): Report => makeReport(plan, side, {
    before: beforeLook,
    afterHereWake: beforeLook,
    afterMiniWake: beforeLook,
    after: afterLook(),
  }, side === "here" ? { hereLidClosed: true } : { miniLidClosed: true });

  const here = makeDayReport("here");
  const mini = makeDayReport("mini");
  const passed = judge(plan, [here, mini], makePair());
  assert.equal(passed.word, "passed", passed.reason);

  const orbitHere = makeDayReport("here");
  const orbitMini = makeDayReport("mini");
  orbitHere.adapter = orbitMini.adapter = "orbit";
  const blame: Record<string, BlameLine[]> = {};
  for (const action of actions) {
    if (action.kind === "edit-note" || action.kind === "new-note") {
      if (action.kind === "new-note") blame[action.path!] = [{ line: "# new", author: plan.people[action.side] }];
      (blame[action.path!] ??= []).push({ line: action.words!, author: plan.people[action.side] });
    }
  }
  orbitMini.shared = { revision: "d".repeat(40), blame };
  const evaluate = () => judge(plan, [orbitHere, orbitMini], makePair());
  assert.equal(evaluate().word, "passed");
  const sharedNote = Object.values(blame).find(lines => lines.length === 2 && lines[0]!.author !== lines[1]!.author)!;
  sharedNote.reverse();
  const reordered = evaluate();
  assert.equal(reordered.word, "failed", reordered.reason);
  assert.match(reordered.reason, /git blame.*different.*line 1/);
  sharedNote.reverse();
  const created = actions.find(action => action.kind === "new-note")!.path!;
  const original = notes[created]!;
  for (const report of [orbitHere, orbitMini]) {
    const finalFiles = report.looks.after!.notes!;
    finalFiles[created] = original.replace("# new", "# changed");
    const changed = evaluate();
    assert.equal(changed.word, "failed", changed.reason);
    assert.ok(changed.reason.includes(created) && changed.reason.includes(report.side), changed.reason);
    finalFiles[created] = original;
  }
  sharedNote[1]!.author = sharedNote[0]!.author;
  const wrong = evaluate();
  assert.equal(wrong.word, "failed", wrong.reason);
  assert.match(wrong.reason, /instead of/);

  const missingLid = makeDayReport("mini");
  delete missingLid.checks;
  assert.equal(judge(plan, [here, missingLid], makePair()).word, "unproven");

  const drifted = makeDayReport("mini");
  drifted.looks.after!.vaultFiles![0]!.sha256 = "different-hash";
  const driftVerdict = judge(plan, [here, drifted], makePair());
  assert.equal(driftVerdict.word, "failed");
  assert.match(driftVerdict.reason, /differs between here/);

  const deletedStillThere = makeDayReport("mini");
  const delAction = actions.find(a => a.kind === "delete-note")!;
  deletedStillThere.looks.after!.vaultFiles!.push({ path: delAction.path!, sha256: "still", size: 5 });
  here.looks.after!.vaultFiles!.push({ path: delAction.path!, sha256: "still", size: 5 });
  const delVerdict = judge(plan, [here, deletedStillThere], makePair());
  assert.equal(delVerdict.word, "failed");
  assert.match(delVerdict.reason, /still had deleted note/);
  assert.equal(diffVaultFiles(vaultFiles, vaultFiles), null);
  assert.ok(dayReadPaths(actions).length >= 5);
});

const peerExitPair = () => {
  const pair = makePair();
  pair.state = "failed";
  pair.first = { machine: "here", code: 1, reason: "peer exited" };
  pair.hosts.here.exit = 1;
  return pair;
};

test("finished stories keep their verdict and byte comparison when the pair failed because one side exited", () => {
  const run = goodParagraphsRun();
  run.here.looks.after!.noteSha256 = "sha-same";
  run.here.looks.after!.noteBytes = 120;
  run.mini.looks.after!.noteSha256 = "sha-same";
  run.mini.looks.after!.noteBytes = 120;
  const pair = peerExitPair();
  const verdict = judge(run.plan, [run.here, run.mini], pair);
  assert.equal(verdict.word, "passed", verdict.reason);
  assert.equal(verdict.checks!.find(check => check.name === "convergence")!.word, "passed");

  const drifted = goodParagraphsRun();
  drifted.here.looks.after!.noteSha256 = "sha-here";
  drifted.here.looks.after!.noteBytes = 120;
  drifted.mini.looks.after!.noteSha256 = "sha-mini";
  drifted.mini.looks.after!.noteBytes = 120;
  const failed = judge(drifted.plan, [drifted.here, drifted.mini], peerExitPair());
  assert.equal(failed.word, "failed");
  assert.match(failed.reason, /different note bytes/);
});

test("judgeAll keeps the finished journey's verdict and byte comparison when another journey misses a report after a peer exit", () => {
  const p = goodParagraphsRun();
  p.here.looks.after!.noteSha256 = "sha-same";
  p.here.looks.after!.noteBytes = 120;
  p.mini.looks.after!.noteSha256 = "sha-same";
  p.mini.looks.after!.noteBytes = 120;
  const s = goodSameSentenceRun();
  const all = judgeAll([p.plan, s.plan], [p.here, p.mini, s.here], peerExitPair());
  assert.equal(all.verdict.word, "unproven");
  assert.equal(all.results[0]!.verdict.word, "passed", all.results[0]!.verdict.reason);
  assert.equal(all.results[0]!.verdict.checks!.find(check => check.name === "convergence")!.word, "passed");
  assert.equal(all.results[0]!.reports.length, 2);
  assert.equal(all.results[1]!.verdict.word, "unproven");
  assert.match(all.results[1]!.verdict.reason, /mini handed in no report/);
});

test("a peer-exit pair with unconfirmed cleanup still withholds every verdict", () => {
  const run = goodParagraphsRun();
  const pair = peerExitPair();
  pair.hosts.mini.cleanup.ok = false;
  const verdict = judge(run.plan, [run.here, run.mini], pair);
  assert.equal(verdict.word, "unproven");
  assert.match(verdict.reason, /mini did not confirm its cleanup/);
});

test("day-of-work: scanSharedVault excludes local device folders and retains Orbit-Ob/log", async () => {
  const dir = await mkdtemp(join(tmpdir(), "orbit-scan-vault-"));
  try {
    await mkdir(join(dir, ".git"), { recursive: true });
    await mkdir(join(dir, ".obsidian"), { recursive: true });
    await mkdir(join(dir, "Orbit-Ob/log/dev1"), { recursive: true });
    await mkdir(join(dir, "Orbit-Ob/private"), { recursive: true });
    await mkdir(join(dir, "Notes"), { recursive: true });
    await writeFile(join(dir, ".git/HEAD"), "ref: refs/heads/collab\n");
    await writeFile(join(dir, ".obsidian/app.json"), "{\"userName\":\"maint\"}\n");
    await writeFile(join(dir, "Orbit-Ob/private/secret.jsonl"), "secret\n");
    await writeFile(join(dir, "Orbit-Ob/log/dev1/2026-12.jsonl"), "{\"ok\":true}\n");
    await writeFile(join(dir, "Notes/a.md"), "hello\n");
    const entries = await scanSharedVault(dir);
    assert.deepEqual(entries.map(e => e.path), ["Notes/a.md", "Orbit-Ob/log/dev1/2026-12.jsonl"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
