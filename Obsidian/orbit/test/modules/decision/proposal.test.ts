import { test } from "node:test";
import assert from "node:assert/strict";
import { conclude, decisions, propose, proposals } from "../../../src/contracts/decision.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { desk, hands } from "./fixture.ts";

async function tied() {
  const agent = hands();
  const team = await desk({ quorum: 2 }, [agent.module]);
  const { a, b, decision, world, meet, start } = team;
  await start();
  await a.cast(0);
  await b.cast(1);
  await meet();
  const before = await a.get();
  const suggestion = {
    decision, wording: before.wording, review: before.revision, outcome: [before.options[1]!.id],
    reason: "It is quieter", apply: { create: ["Order the quieter press"] },
  };
  const run = agent.open(a.me, "own-chat");
  await world.finish(run.call(propose, suggestion));
  const finish = async () => { await a.end(); await world.run(world.now + 120_000); await meet(); };
  return { ...team, before, suggestion, run, finish };
}

test("a proposal changes no decision, ballot, reminder or task; only the person breaking the tie gets it, only on their turn", { tags: ["decision.outcome", "decision.rights"] }, async () => {
  const { a, b, before, decision, suggestion, run, meet, finish, world, open, notices } = await tied();
  assert.equal(notices.length, 1);
  assert.deepEqual(await a.get(), before);
  assert.equal([...a.me.all(tasks)].length, 0);
  await meet();
  assert.equal((await b.get()).proposal, undefined);
  assert.equal([...b.me.all(proposals)].length, 0);
  await finish();
  const shown = await a.get();
  assert.equal(shown.state, "tie");
  assert.equal(shown.outcome, null);
  assert.equal(shown.poll!.reminder, "tie");
  assert.deepEqual(shown.proposal?.outcome, suggestion.outcome);
  assert.deepEqual(shown.proposal?.apply, suggestion.apply);
  assert.equal(shown.proposal?.reason, suggestion.reason);
  assert.equal(shown.proposal?.by.agent, "alphaino");
  assert.equal((await b.get()).proposal, undefined);
  assert.equal(JSON.stringify(b.me.get(decisions, decision)).includes(suggestion.reason), false);
  await assert.rejects(world.finish(run.call(conclude, { ...suggestion, review: shown.revision })));
  await a.device.close();
  const back = await open("ann", a.device);
  assert.deepEqual((await back.get()).proposal, shown.proposal);
});

test("a changed count makes a proposal stale even if the same options tie again", { tags: ["decision.outcome", "decision.vote"] }, async () => {
  const { a, b, meet, finish, world } = await tied();
  await world.run(world.now + 1_000);
  await a.cast(1);
  await b.cast(0);
  await meet();
  await finish();
  const shown = await a.get();
  assert.equal(shown.state, "tie");
  assert.equal(shown.proposal, undefined);
});
