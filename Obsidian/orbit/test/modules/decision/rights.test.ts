import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDecision, archiveDecision, conclude, correctWording, createDecision, deleteDecision, objectToDecision, reopenDecision, restoreDecision, reword,
  startVote, updateDecision, vote, withdraw, type DecisionKey,
} from "../../../src/contracts/decision.ts";
import { Refusal, type Operation, type Options, type Revision } from "../../../src/kernel/index.ts";
import { desk, hides } from "./fixture.ts";

test("whoever may not see a decision hears from every write what he hears about one that isn't there", { tags: ["decision.rights"] }, async () => {
  const secret = new Set<string>();
  const { a, b, decision, world, meet, start, ask } = await desk({}, [hides("bob", secret)]);
  await start();
  await a.cast(0);
  await a.end();
  await world.run(world.now + 120_000);
  assert.equal((await a.get()).state, "decided");
  const draft = await ask({ question: "Which draft?" }), running = await ask({ question: "Which paper?" }), gone = await ask({ question: "Which ink?" });
  await a.call(startVote, { decision: running });
  await a.call(deleteDecision, { decisions: [gone] }, { expect: (await a.get(gone)).revision });
  const open = await ask({ question: "Which day?" });
  await a.call(startVote, { decision: open });
  const after = await ask({ question: "Which hour?", replaces: [open] });
  const own = (await b.call(createDecision, { question: "My own?", options: [{ words: "Yes" }, { words: "No" }] })).out.decisions[0]!;
  await meet();
  for (const key of [decision, draft, running, gone, after]) secret.add(key);

  const wording = "00000000000000000000", { revision: review } = await b.get(own), absent = "decision:0000000000000000" as DecisionKey;
  const heard = async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options?: Options) =>
    b.call(op, input, options).then(() => "done", (error: unknown) => error instanceof Refusal ? [error.code, error.says] : Promise.reject(error));
  const writes = (key: DecisionKey, seen: Options): Promise<unknown>[] => [
    heard(vote, { decision: key, wording, options: ["x"] }, seen), heard(withdraw, { decision: key, wording }, seen),
    heard(objectToDecision, { decision: key, wording, review, words: "No" }, seen), heard(startVote, { decision: key }, seen),
    heard(correctWording, { decision: key, wording, question: "What?" }, seen), heard(reword, { decision: key, wording, question: "What?" }, seen),
    heard(updateDecision, { decision: key, set: { background: "Mine" } }, seen), heard(conclude, { decision: key, wording, review }, seen),
    heard(applyDecision, { decision: key, review, create: ["Order"] }, { ...seen, dry: true }), heard(reopenDecision, { decision: key }, seen),
    heard(archiveDecision, { decisions: [key] }, seen), heard(deleteDecision, { decisions: [key] }, seen), heard(restoreDecision, { decisions: [key] }, seen),
    heard(createDecision, { question: "Instead?", replaces: [key] }, seen), heard(updateDecision, { decision: own, set: { replaces: { add: [key] } } }, seen),
  ];
  for (const [seen, codes] of [[{}, ["missing", "unseen"]], [{ expect: [review] as Revision[] }, ["missing"]]] as const) {
    const nothing = await Promise.all(writes(absent, seen));
    assert.deepEqual([...new Set(nothing.map(one => Array.isArray(one) ? one[0] : one))].sort(), codes);
    for (const key of [decision, draft, running, gone]) assert.deepEqual(await Promise.all(writes(key, seen)), nothing);
  }
  await b.cast(0, await b.get(open));
  assert.deepEqual((await b.get(open)).poll!.ballots.map(one => one.voter), ["bob"]);
});
