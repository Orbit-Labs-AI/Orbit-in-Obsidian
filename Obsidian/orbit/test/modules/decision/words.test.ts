import assert from "node:assert/strict";
import { test } from "node:test";
import { effectWords } from "../../../src/modules/decision/effects.ts";
import { votesSay } from "../../../src/modules/decision/votes.ts";

const none = { start: 0, cancel: 0, give: 0, make: 0, rest: 0 };
test("what a decision does to tasks is one sentence: the first clause names them, the others count", { tags: ["decision.apply"] }, () => {
  const said = (some: Partial<typeof none>) => effectWords({ ...none, ...some });
  assert.deepEqual(said({ start: 2, cancel: 1 }), ["开始 2 项任务，取消 1 项", "Starts 2 tasks, cancels 1"]);
  assert.deepEqual(said({ cancel: 1, make: 2, rest: 3 }), ["取消 1 项任务，新建 2 项，另有 3 项可以开始", "Cancels 1 task, makes 2 new, 3 more can begin"]);
  assert.deepEqual(said({ make: 1 }), ["新建 1 项任务", "Makes 1 new task"]);
  assert.deepEqual(said({ rest: 1 }), ["1 项任务可以开始", "1 task can begin"]);
  assert.equal(said({}), null);
});

test("the folded line says how many voted, names two who are missing, counts more, and leaves out whoever reads it", { tags: ["decision.details"] }, () => {
  const name = (person: string) => ({ zh: person, en: person }), ballots = (n: number) => Array.from({ length: n }, () => ({}));
  const said = (state: string, voters: readonly string[], voted: number, missing: readonly string[] | null = null, excluded = 0) => {
    const { zh, en } = votesSay({ voters } as never, { state } as never, { ballots: ballots(voted), missing, excluded: ballots(excluded) } as never, "Ann", name)!;
    return [zh, en];
  };
  const four = ["Ann", "Bob", "Cid", "林澈"];
  assert.deepEqual(said("open", four, 3, ["林澈"]), ["4 人中 3 人已投票，还差林澈", "3 of 4 have voted, 林澈 hasn’t"]);
  assert.deepEqual(said("open", four, 2, ["Bob", "Cid"]), ["4 人中 2 人已投票，还差 Bob、Cid", "2 of 4 have voted, Bob, Cid haven’t"]);
  assert.deepEqual(said("open", four, 0, four), ["4 人中 0 人已投票，还差 3 人", "0 of 4 have voted, 3 haven’t"]);
  assert.deepEqual(said("open", four, 3, ["Ann"]), ["4 人中 3 人已投票", "3 of 4 have voted"]);
  assert.deepEqual(said("decided", four, 3, ["Bob"], 1), ["4 人中 3 人投了票，1 票没有算入", "3 of 4 voted, 1 doesn’t count"]);
  assert.deepEqual([said("open", [], 0), said("open", [], 1), said("decided", [], 0)], [["还没有人投票", "Nobody has voted yet"], ["1 人已投票", "1 person has voted"], ["没有人投票", "Nobody voted"]]);
  assert.deepEqual([said("draft", four, 0), said("draft", [], 0)], [["4 人可以投票", "4 people can vote"], ["所有人都可以投票", "Everyone can vote"]]);
});
