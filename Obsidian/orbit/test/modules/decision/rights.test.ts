import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyDecision, archiveDecision, conclude, correctWording, createDecision, deleteDecision, objectToDecision, reopenDecision, restoreDecision, reword,
  startVote, updateDecision, vote, withdraw, type DecisionKey,
} from "../../../src/contracts/decision.ts";
import { Refusal, undo, type Of, type Operation, type Options, type Revision } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device } from "../../kit/world/world.ts";
import { only } from "../task/fixture.ts";
import { desk, hands, hides } from "./fixture.ts";

const guarded = { skip: !modules.some(({ of }) => of.id === "access") && "Awaits access.record-rules registering mayChangeDecision (finding work-13, #4310)" };
type Edit = Omit<Of<typeof updateDecision.input>, "decision">;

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

const prepares = async () => {
  const agent = hands(), found = await desk({}, [agent.module]), { a, world } = found, alphaino = agent.open(a.me);
  const change = async (decision: DecisionKey, edit: Edit) =>
    world.finish(alphaino.call(updateDecision, { decision, ...edit }, { expect: (await a.get(decision)).revision }));
  return { ...found, alphaino, change };
};

test("an agent adds to a running vote, and changes nothing more once ballots or a person have settled it, until a person reopens it", { tags: ["decision.rights", "decision.edit"] }, async () => {
  const { a, b, decision, world, meet, start, ask, change } = await prepares();
  const other = await ask({ question: "Which paper?" });
  await start("2026-12-30T00:00:00.000Z");
  const option = (await a.get()).options[0]!.id;
  const edits: Edit[] = [
    { set: { background: "Two offers came in" } }, { set: { priority: "urgent" } }, { set: { related: { add: [other] } } }, { set: { follows: { add: [other] } } },
    { points: { add: [{ option, side: "for", words: "Nearer" }] } },
  ];
  await change(decision, { set: { background: "One offer" } });
  await change(decision, { points: { add: [{ option, side: "against", words: "Closed in May" }] } });
  await b.cast(0);
  await meet();
  await world.run(Date.parse("2026-12-30T00:02:00.000Z"));
  assert.equal((await a.get()).state, "decided");
  for (const edit of edits) await assert.rejects(change(decision, edit), only("decided"));
  const settled = await a.get();
  assert.deepEqual([settled.background, settled.priority, settled.options[0]!.for, settled.related, settled.follows], ["One offer", "none", [], [], []]);
  await a.call(reopenDecision, { decision, closes: "2027-01-20" });
  for (const edit of edits) await change(decision, edit);
  assert.equal((await a.get()).background, "Two offers came in");
});

test("undo doesn't lead an agent around that", { tags: ["decision.rights"], ...guarded }, async () => {
  const { a, b, decision, world, meet, start, change, alphaino } = await prepares();
  const { act } = await change(decision, { set: { background: "One offer" } });
  await start("2026-12-30T00:00:00.000Z");
  await b.cast(0);
  await meet();
  await world.run(Date.parse("2026-12-30T00:02:00.000Z"));
  await assert.rejects(world.finish(alphaino.call(undo, { act: act! })), only("decided"));
  assert.equal((await a.get()).background, "One offer");
});

test("what is settled keeps its question, options and rules until it is reopened, for its owner as well; the rest stays his to change", { tags: ["decision.wording", "decision.edit"] }, async () => {
  const { a, decision, world, start, open } = await desk();
  const fixed = async (key: DecisionKey) => {
    const { wording, options, revision } = await a.get(key), expect = { expect: revision };
    const edits: Edit[] = [
      { set: { question: "Which printer?" } }, { set: { reason: "Another reason" } }, { closes: "2027-05-01" }, { rules: { quorum: 2 } },
      { options: { add: [{ words: "C" }] } }, { options: { words: [{ id: options[0]!.id, words: "Aa" }] } }, { options: { remove: [options[1]!.id] } },
    ];
    for (const edit of edits) await assert.rejects(a.call(updateDecision, { decision: key, ...edit }, expect), only("decided"));
    await assert.rejects(a.call(correctWording, { decision: key, wording, question: "Which printer?" }, expect), only("decided"));
    await assert.rejects(a.call(reword, { decision: key, wording, question: "Which printer?" }, expect), only("decided"));
    await a.call(updateDecision, { decision: key, set: { background: "It came by post", priority: "high", again: "2027-06-01" }, points: { add: [{ option: options[0]!.id, side: "for", words: "Nearer" }] } });
    assert.equal((await a.get(key)).state, "decided");
  };
  await start();
  await a.cast(0);
  await a.end();
  await world.run(world.now + 120_000);
  await fixed(decision);

  const device = new Device(world, modules, "ann"), alone = await open("ann", device);
  const { decisions: [own] } = (await alone.call(createDecision, { question: "Which ink?", options: [{ words: "Black" }, { words: "Blue" }] })).out;
  const { wording, options } = await alone.get(own!);
  await alone.call(conclude, { decision: own!, wording, outcome: [options[0]!.id], reason: "Cheap" });
  await device.close();
  device.setup = () => ({ person: "ann", workspace: { kind: "team", name: "Press" } });
  const joined = await open("ann", device);
  assert.equal((await joined.get(own!)).state, "decided");
  Object.assign(a, joined);
  await fixed(own!);
});
