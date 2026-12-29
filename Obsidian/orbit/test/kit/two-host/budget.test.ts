import assert from "node:assert/strict";
import { test } from "node:test";
import { PULL_BUDGET_MS, pairGateArgs, withinBudget } from "./budget.ts";
import { ALL_JOURNEYS, ANCHOR_P1, ANCHOR_P2, APART_JOURNEYS } from "./journeys.ts";
import { judge } from "./judge.ts";
import type { Comment, JourneyId, Look, Plan, Report, Side, SyncSnapshot } from "./types.ts";

const question = "周五能完成第 17 步吗？";
const answer = "第 42 步周四就好了。";
const asked: Comment = { id: "q-1", parent: null, author: "maint", words: question };

const synced: SyncSnapshot = {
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
};

const broken: SyncSnapshot = {
  state: "stopped",
  saysSynced: false,
  statusText: "已暂停",
  statusLabel: "同步已暂停",
  unpushed: 0,
  conflicts: 0,
  onlyLocal: false,
  dirty: false,
  dirtyFiles: [],
  ahead: 0,
};

const look = (comments: readonly Comment[], sync: SyncSnapshot): Look => ({
  threads: Math.min(comments.length, 1),
  comments: [...comments],
  shown: comments.map(comment => comment.words),
  note: `## 第一段\n\n${ANCHOR_P1}\n\n## 第二段\n\n${ANCHOR_P2}\n`,
  blame: [],
  places: [],
  conflictCards: [],
  sync,
});

const plan: Plan = {
  run: "run-1",
  journey: "comment-reply",
  seed: "a".repeat(40),
  machine: "tag-here",
  people: { here: "maint", mini: "bob" },
  words: { here: { comment: question }, mini: { comment: answer } },
};

const report = (side: Side, looks: Record<string, Look>): Report => ({
  run: plan.run,
  pair: "pair-1",
  journey: plan.journey,
  side,
  seed: plan.seed,
  person: plan.people[side],
  machine: side === "here" ? "tag-here" : "tag-mini",
  ownApp: true,
  looks,
});

const hostRecord = () => ({
  exit: 0,
  cleanup: { ok: true, pidsGone: true, portsClosed: true },
  gate: { pidsGone: true, scratchGone: true },
  released: true,
  status: "gone",
});

const pair = { id: "pair-1", state: "passed", first: null, hosts: { here: hostRecord(), mini: hostRecord() } };

test("quality-16: a pull that never delivers ends at the pull budget with both reports and a failed verdict", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const brokenPull = withinBudget(new Promise<void>(() => {}), PULL_BUDGET_MS);
  t.mock.timers.tick(PULL_BUDGET_MS);
  assert.equal(await brokenPull, "late");

  const here = report("here", {
    before: look([], synced),
    question: look([asked], synced),
    answer: look([asked], synced),
  });
  const mini = report("mini", {
    before: look([], broken),
    question: look([], broken),
    answer: look([], broken),
  });
  const verdict = judge(plan, [here, mini], pair);
  assert.equal(verdict.word, "failed");
  assert.equal(verdict.reason, "after the question, the app of bob (mini) showed 0 threads instead of 1");
});

test("quality-16: a pull that settles inside the budget is awaited and its failure still stops the peer", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const delivered = withinBudget(new Promise<void>(resolve => setTimeout(resolve, PULL_BUDGET_MS - 1)), PULL_BUDGET_MS);
  t.mock.timers.tick(PULL_BUDGET_MS - 1);
  assert.equal(await delivered, "settled");
  await assert.rejects(withinBudget(Promise.reject(new Error("the scenario was stopped")), PULL_BUDGET_MS), /the scenario was stopped/);
});

test("quality-16: a pull that fails after the budget does not reach the peer", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const abandoned = withinBudget(new Promise<void>((_, reject) => setTimeout(() => reject(new Error("the app is gone")), 2 * PULL_BUDGET_MS)), PULL_BUDGET_MS);
  t.mock.timers.tick(PULL_BUDGET_MS);
  assert.equal(await abandoned, "late");
  t.mock.timers.tick(PULL_BUDGET_MS);
  await new Promise<void>(resolve => setImmediate(resolve));
});

test("quality-16: every pair is booked with 300 s or more of run time and a 900 s queue", () => {
  const sets: readonly (readonly JourneyId[])[] = [["comment-reply"], APART_JOURNEYS, ALL_JOURNEYS, ["day-of-work"], ["comment-reply", "day-of-work"]];
  for (const journeys of sets) {
    const args = pairGateArgs({ journeys, here: "here", mini: "mini", packageRound: false });
    const seconds = Number(args[args.indexOf("-t") + 1]);
    assert.ok(seconds >= 300 && seconds <= 900, `${journeys.join(", ")} was booked with ${seconds} s`);
    assert.equal(args[args.indexOf("-q") + 1], "900");
    assert.equal(args[args.indexOf("-l") + 1], "two-host");
  }
});
