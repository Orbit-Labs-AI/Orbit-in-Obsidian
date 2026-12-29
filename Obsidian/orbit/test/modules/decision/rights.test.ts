import { test } from "node:test";
import { taskRead } from "../../../src/modules/decision/proposal.ts";
import assert from "node:assert/strict";
import {
  applyDecision, archiveDecision, conclude, correctWording, createDecision, decisions, deleteDecision, getDecision, objectToDecision, reopenDecision, restoreDecision, reword,
  startVote, turned, updateDecision, vote, withdraw, type DecisionKey,
} from "../../../src/contracts/decision.ts";
import { trustDevice } from "../../../src/contracts/identity.ts";
import { createTask, tasks } from "../../../src/contracts/task.ts";
import { Refusal, undo, type Of, type Operation, type Options, type Revision } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { device as thisDeviceOf, type ThisDevice } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device } from "../../kit/world/world.ts";
import { only } from "../task/fixture.ts";
import { asks, Clock, desk, hands, hides } from "./fixture.ts";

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

test("the owner's agent starts, corrects and rewords an open vote, but cannot vote or transfer an existing ballot to new wording", { tags: ["decision.start-end", "decision.wording"] }, async () => {
  const { a, b, alphaino, decision, world, meet } = await prepares();
  const draft = await a.get();
  const other = b.orbit.as({ person: b.me.me, agent: { id: "alphaino" } }, "agent");
  await assert.rejects(world.finish(other.call(startVote, { decision }, { expect: (await b.get()).revision })), only("not-owner"));
  await world.finish(alphaino.call(startVote, { decision, review: draft.revision }, { expect: draft.revision }));
  const open = await a.get();
  assert.equal(open.state, "open");
  const corrected = await world.finish(alphaino.call(correctWording, { decision, wording: open.wording, question: "Which printer?" }, { expect: open.revision }));
  assert.equal((await a.get()).question, "Which printer?");
  await world.finish(alphaino.call(undo, { act: corrected.act! }, { expect: (await a.get()).revision }));
  assert.equal((await a.get()).question, draft.question);
  await meet();
  await b.cast(0);
  await meet();
  const cast = await a.get();
  await assert.rejects(world.finish(alphaino.call(vote, { decision, wording: cast.wording, options: [cast.options[0]!.id] }, { expect: cast.revision })), only("person-only"));
  await assert.rejects(world.finish(alphaino.call(correctWording, { decision, wording: cast.wording, question: "Change the meaning?" }, { expect: cast.revision })), only("ballots-cast"));
  await world.finish(alphaino.call(reword, { decision, wording: cast.wording, question: "Which press is nearer?" }, { expect: cast.revision }));
  const changed = await a.get();
  assert.equal(changed.poll!.ballots.length, 0);
  assert.deepEqual(changed.poll!.revote, ["bob"]);
});

test("an agent can carry out the exact settled answer with Undo but cannot object or reopen it", { tags: ["decision.discussion", "decision.apply"] }, async () => {
  const { a, alphaino, decision, world, start } = await prepares();
  await start();
  await a.cast(0);
  await a.end();
  await world.run(world.now + 120_000);
  const shown = await a.get();
  const objection = { decision, review: shown.revision, wording: shown.wording, words: "High cost" };
  await assert.rejects(world.finish(alphaino.call(objectToDecision, objection, { expect: shown.revision })), only("person-only"));
  await a.call(objectToDecision, objection, { expect: shown.revision });
  const after = await a.get();
  assert.deepEqual(after.poll!.objections, [{ person: a.me.me, words: "High cost" }]);
  const create = ["Get a quote"];
  await assert.rejects(world.finish(alphaino.call(applyDecision, { decision, review: shown.revision, create }, { expect: after.revision })), only("changed"));
  const { act } = await world.finish(alphaino.call(applyDecision, { decision, review: after.revision, create }, { expect: after.revision }));
  assert.equal((await a.get()).state, "applied");
  const task = [...a.me.all(tasks)].find(row => row.title === create[0])!;
  assert.ok(task);
  await world.finish(alphaino.call(undo, { act: act! }, { expect: [(await a.get()).revision, task.$.revision] }));
  assert.equal((await a.get()).state, "decided");
  assert.equal(a.me.get(tasks, task.key), undefined);
  await assert.rejects(world.finish(alphaino.call(reopenDecision, { decision }, { expect: (await a.get()).revision })), only("person-only"));
});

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

const voted = async (settings: Parameters<typeof desk>[0] = {}) => {
  const found = await desk({ tieBreaker: "bob", quorum: 2, ...settings }), { a, b, world, meet, start } = found;
  await start();
  const { act: ballot } = await b.cast(0);
  await a.cast(1);
  await meet();
  const over = async () => { await a.end(); await world.run(world.now + 120_000); await meet(); };
  const back = (member: typeof a, act?: string | null) => member.call(undo, { act: act! });
  return { ...found, ballot: ballot!, over, back };
};

test("a ballot is only ever added to: neither its voter nor the choice of a version takes one away, during the vote or after it", { tags: ["decision.rights", "decision.counted"] }, async () => {
  const { a, b, decision, world, meet, over } = await voted();
  const cast = (at: string) => ({ at, options: [], labels: [], wording: "w" });
  const check = () => {
    const { ballots } = b.me.get(decisions, decision)!, may = asks(b.me, decision, world.now), mine = ballots["bob"]!, bob = { person: "bob" };
    for (const restores of [false, true]) for (const [next, allowed] of [
      [undefined, false], [[], false], [mine.slice(0, -1), false], [[cast(mine[0]!.at)], false], [mine, false], [[...mine.slice(-19), cast("2026-12-29T10:00:00.000Z")], true],
    ] as const) assert.equal(may({ ...bob, restores }, "ballots", { ...ballots, bob: next }), allowed, JSON.stringify(next));
    assert.equal(may(bob, "ballots", { ...ballots, ann: [], bob: [...mine.slice(-19), cast("2026-12-29T10:00:00.000Z")] }), false);
  };
  check();
  for (let n = 0; n < 25; n++) await b.cast(n % 2);
  assert.equal(b.me.get(decisions, decision)!.ballots["bob"]!.length, 20);
  await meet();
  await over();
  check();
  assert.equal((await a.get()).state, "tie");
});

test("nobody undoes a ballot, neither while people vote nor when the vote is over", { tags: ["decision.rights", "decision.vote"], ...guarded }, async () => {
  const { a, b, ballot, over, back } = await voted();
  await assert.rejects(back(b, ballot), only("ballot-stays"));
  await over();
  assert.equal((await b.get()).state, "tie");
  await assert.rejects(back(b, ballot), only("ballot-stays"));
  await b.end(0);
  await assert.rejects(back(b, ballot), only("ballot-stays"));
  assert.deepEqual((await b.get()).poll!.ballots.map(one => one.voter), ["bob", "ann"], "both stand, in the order in which they were cast");
});

test("whoever broke a tie takes his choice back until it is carried out; nobody else does", { tags: ["decision.rights", "decision.tie-breaker"], ...guarded }, async () => {
  const { a, b, decision, meet, over, back } = await voted();
  await over();
  const { act } = await b.end(0);
  await meet();
  await assert.rejects(back(a, act), only("decided"));
  await back(b, act);
  await meet();
  const again = await a.get();
  assert.deepEqual([again.state, again.reason, again.again], ["tie", "", null]);
  const { act: second } = await b.end(1);
  await meet();
  const decided = await a.get(), input = { decision, review: decided.revision, create: ["Order paper"] };
  const { plan } = await a.call(applyDecision, input, { expect: decided.revision, dry: true });
  await a.call(applyDecision, input, { expect: decided.revision, plan: plan!.seal });
  await meet();
  await assert.rejects(back(b, second), only("not-owner"));
  assert.equal((await b.get()).state, "applied");
});

test("what was counted comes back only by deciding again, and nobody undoes the conclusion of somebody else", { tags: ["decision.rights", "decision.outcome"], ...guarded }, async () => {
  const { a, b, decision, world, meet, start, open, back } = await desk({ tieBreaker: "bob", quorum: 2, closes: "2026-12-30T00:00:00.000Z" })
    .then(found => ({ ...found, back: (member: typeof found.a, act?: string | null) => member.call(undo, { act: act! }) }));
  const { act: started } = await a.call(startVote, { decision });
  await meet();
  await world.run(Date.parse("2027-01-08T00:02:00.000Z"));
  assert.equal((await a.get()).state, "unanswered");
  const { act } = await a.end(0);
  await meet();
  for (const [member, taken] of [[b, act], [a, started], [b, started]] as const) await assert.rejects(back(member, taken), only("decided|not-owner"));
  const { act: day } = await a.call(updateDecision, { decision, set: { again: "2028-01-01" } });
  await meet();
  await assert.rejects(back(b, day), only("not-owner"));
  await back(a, day);
  const kept = await a.get();
  assert.deepEqual([kept.state, kept.reason, kept.again], ["decided", "Faster", "2027-12-31"]);
  const { act: reopened } = await a.call(reopenDecision, { decision, closes: "2027-01-20" });
  assert.deepEqual([(await a.get()).state, (await a.get()).outcome], ["open", null]);
  await back(a, reopened);
  assert.equal((await a.get()).state, "decided");
});

test("an undo of the owner never puts the deadline before a ballot", { tags: ["decision.rights", "decision.counted"], ...guarded }, async () => {
  const { a, b, decision, world, meet, back } = await voted({ closes: "2026-12-30T00:00:00.000Z" });
  await world.run(Date.parse("2026-12-30T00:02:00.000Z"));
  assert.equal((await a.get()).state, "tie");
  const { act } = await a.call(reopenDecision, { decision, closes: "2027-01-20" });
  await meet();
  await b.cast(1);
  await meet();
  await assert.rejects(back(a, act), only("past"));
  assert.equal((await a.get()).poll!.ballots.length, 2);
});

test("the tie-breaker writes his choice and nothing else into a result", { tags: ["decision.rights", "decision.tie-breaker"] }, async () => {
  const { a, b, decision, world, over, meet } = await voted();
  const bob = { person: "bob" }, ann = { person: "ann" }, carol = { person: "carol", maintains: true };
  await over();
  const wording = (await a.get()).wording, options = [(await a.get()).options[0]!.id], tie = { tie: true, options, wording }, plain = { options, wording };
  const during = asks(a.me, decision, world.now);
  assert.deepEqual([during(bob, "outcome", tie), during(bob, "reason", "Nearer"), during(bob, "again", "2027-05-01"), during(bob, "applied", "x")], [true, true, true, true]);
  assert.deepEqual([during(ann, "outcome", tie), during(bob, "outcome", plain), during(carol, "outcome", tie), during(bob, "closes", null)], [false, false, false, false]);
  await b.end(0);
  await meet();
  const after = asks(a.me, decision, world.now);
  for (const field of ["outcome", "reason", "again"] as const) {
    assert.deepEqual([after(bob, field, null), after({ ...bob, restores: true }, field, null), after({ ...ann, restores: true }, field, null), after({ ...carol, restores: true }, field, null)],
      [false, true, field === "again", field === "again"], field);
  }
  assert.deepEqual([after(ann, "outcome", null), after(carol, "outcome", null), after(bob, "applied", "x")], [true, false, false]);
});

test("reopening a vote asks until when it runs; with a deadline or without one it can always end", { tags: ["decision.start-end", "decision.more-time"] }, async () => {
  const { a, b, decision, world, meet, start } = await desk({ quorum: 2, closes: "2026-12-30T00:00:00.000Z" });
  await start();
  await world.run(Date.parse("2027-01-08T00:02:00.000Z"));
  const ended = await a.get();
  assert.deepEqual([ended.state, ended.poll!.extensions], ["unanswered", 3]);
  await assert.rejects(a.call(reopenDecision, { decision }), only("deadline"));
  await assert.rejects(a.call(reopenDecision, { decision, closes: "2027-01-02" }), only("past"));
  assert.equal((await a.get()).revision, ended.revision);

  await a.call(reopenDecision, { decision, closes: null });
  await meet();
  assert.deepEqual([(await a.get()).state, (await a.get()).closes], ["open", null]);
  await a.cast(0);
  await assert.rejects(a.end(), only("too-few"));
  await assert.rejects(b.call(updateDecision, { decision, closes: "2027-02-01" }), only("not-owner"));
  await assert.rejects(a.call(updateDecision, { decision, closes: "2027-01-02" }), only("past"));
  await a.call(updateDecision, { decision, closes: "2027-02-01T00:00:00.000Z" });
  await world.run(Date.parse("2027-02-01T00:01:00.000Z"));
  assert.equal((await a.get()).state, "counting");
  await assert.rejects(a.call(updateDecision, { decision, closes: "2027-03-01" }), only("not-voting"));
  await world.run(Date.parse("2027-02-10T00:02:00.000Z"));
  assert.equal((await a.get()).state, "unanswered");
  await a.end(1);
  assert.equal((await a.get()).state, "decided");
});

test("a decision made alone goes back to a draft in a team, with the deadline that still lies ahead, and people vote once it is started", { tags: ["decision.start-end", "decision.outcome"] }, async () => {
  const { world, open, b, meet } = await desk();
  const device = new Device(world, modules, "ann"), alone = await open("ann", device);
  const { decisions: [own] } = (await alone.call(createDecision, { question: "Which ink?", options: [{ words: "Black" }], closes: "2027-03-01" })).out;
  await alone.call(conclude, { decision: own!, wording: (await alone.get(own!)).wording, words: "Green", reason: "It was there" });
  const { closes } = await alone.get(own!);
  await device.close();
  device.setup = () => ({ person: "ann", workspace: { kind: "team", name: "Press" } });
  const ann = await open("ann", device);
  await ann.call(reopenDecision, { decision: own! });
  const draft = await ann.get(own!);
  assert.deepEqual([draft.state, draft.outcome, draft.closes], ["draft", null, closes]);
  await ann.call(updateDecision, { decision: own!, options: { add: [{ words: "Green" }] } });
  await ann.call(startVote, { decision: own! });
  await meet(ann, b);
  await b.cast(1, await b.get(own!));
  assert.deepEqual([(await b.get(own!)).state, (await b.get(own!)).closes], ["open", closes]);
});

test("a deadline that was put off is not taken back over a ballot that came meanwhile", { tags: ["decision.rights", "decision.start-end"], ...guarded }, async () => {
  const { a, b, decision, world, meet, back } = await voted({ closes: "2026-12-30T00:00:00.000Z" });
  const { act } = await a.call(updateDecision, { decision, closes: "2027-01-05T00:00:00.000Z" });
  await meet();
  await world.run(Date.parse("2026-12-31T00:00:00.000Z"));
  await b.cast(1);
  await meet();
  await assert.rejects(back(a, act), only("past"));
  assert.equal((await a.get()).state, "open");
});

test("deciding carries the result out in the same act, and one undo of whoever decided takes both back", { tags: ["decision.outcome", "decision.apply", "decision.rights"] }, async () => {
  const { a, b, decision, world, meet, over, back } = await voted();
  const task = async (title: string, more: object) => (await a.call(createTask, { title, ...more })).out.tasks[0]!;
  const first = await task("Order paper", { prerequisites: [decision] }), second = await task("Ask press B", { related: [decision] }), other = await task("Unrelated", {});
  await meet();
  await over();
  const conclusion = async (member: typeof a, apply: NonNullable<Of<typeof conclude.input>["apply"]>) => {
    const { wording, revision, options } = await member.get();
    return member.call(conclude, { decision, wording, review: revision, outcome: [options[0]!.id], reason: "Nearer", apply }, { expect: revision });
  };
  const apply = { start: [first], cancel: [second], create: ["Send the files"], checks: [first, second].map(key => taskRead(b.me.get(tasks, key)!)) };
  await assert.rejects(conclusion(b, { start: [other] }), only("unrelated"));
  await assert.rejects(conclusion(a, apply), only("tied"));
  assert.equal((await b.get()).state, "tie");
  const { act } = await conclusion(b, apply);
  await meet();
  const stand = () => [first, second].map(key => a.me.get(tasks, key)!.status), made = () => [...a.me.all(tasks)].filter(one => one.title === "Send the files").length;
  assert.deepEqual([(await a.get()).state, stand(), made()], ["applied", ["in-progress", "canceled"], 1]);
  await back(b, act);
  await meet();
  const again = await a.get();
  assert.deepEqual([again.state, again.reason, stand(), made()], ["tie", "", ["todo", "todo"], 0]);

  await b.end(0);
  await meet();
  const { closes } = await a.get();
  await a.call(reopenDecision, { decision, closes: null });
  await a.cast(0);
  await meet();
  const { act: ended } = await a.end();
  assert.notEqual((await a.get()).closes, closes);
  assert.equal((await a.get()).state, "counting");
  await back(a, ended);
  assert.deepEqual([(await a.get()).state, (await a.get()).closes, (await a.get()).poll!.ballots.length], ["open", null, 2]);
  await a.end();
  await world.run(world.now + 120_000);
  assert.equal((await a.get()).state, "decided");
  const { act: noted } = await conclusion(a, apply);
  assert.deepEqual([(await a.get()).state, (await a.get()).reason, stand()], ["applied", "Nearer", ["in-progress", "canceled"]]);
  await back(a, noted);
  assert.deepEqual([(await a.get()).state, stand(), made()], ["decided", ["todo", "todo"], 0]);
});

test("the owner undoes his own answer to an open vote, but not once something else has been carried out", { tags: ["decision.outcome", "decision.rights"] }, async () => {
  const { a, decision, world, start } = await desk({ quorum: 2, closes: "2026-12-30T00:00:00.000Z" }), back = (act?: string | null) => a.call(undo, { act: act! });
  await start();
  await world.run(Date.parse("2027-01-08T00:02:00.000Z"));
  await back((await a.end(0)).act);
  assert.deepEqual([(await a.get()).state, (await a.get()).reason, (await a.get()).again], ["unanswered", "", null]);
  const { act } = await a.end(1), decided = await a.get(), input = { decision, review: decided.revision, create: ["Order paper"] };
  const { plan } = await a.call(applyDecision, input, { expect: decided.revision, dry: true });
  const { act: carried } = await a.call(applyDecision, input, { expect: decided.revision, plan: plan!.seal });
  if (!guarded.skip) await assert.rejects(back(act), only("decided"));
  await back(carried);
  assert.equal((await a.get()).state, "decided");
});

test("after a colleague joins, a solo decision stays owned by its creator across trusted devices with the real identity module and stays incomplete when untrusted", { tags: ["decision.rights", "decision.start-end", "decision.tie-breaker"] }, async () => {
  const world = new Clock(88), hub = new Hub(world);
  const [hostA1, hostA2, hostB1, hostC1] = await Promise.all([
    thisDeviceOf(projection()),
    thisDeviceOf(projection()),
    thisDeviceOf(projection()),
    thisDeviceOf(projection()),
  ]);

  const makeDevice = (host: ThisDevice, person: string, team: boolean, name: string, called: string, maintains = false) => {
    class RealDevice extends Device {
      override host() { return { ...super.host(), device: { id: host.id } }; }
      override setup() {
        const base = super.setup();
        return {
          ...base,
          person,
          workspace: { kind: team ? "team" as const : "solo" as const, name: team ? "Press" : "" },
          ...(maintains ? { environment: { role: "maintainer" as const } } : {}),
          services: [...base.services!, ...deviceServices(host, { name, form: "computer", called })],
        };
      }
    }
    return new RealDevice(world, modules, person);
  };

  const startDevice = async (device: Device) => {
    const orbit = await device.open(), { me } = orbit;
    for (const id of ["access", "identity", "decision"] as const) await world.finish(orbit.part(id).start());
    await world.run();
    const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(me.call(op, input, { press: orbit.press(), ...options }));
    const get = async (key: DecisionKey) => (await call(getDecision, { decision: key })).out;
    return { device, orbit, me, call, get };
  };

  const a1Dev = makeDevice(hostA1, "me", false, "Ann Mac", "Ann");
  const alone = await startDevice(a1Dev);
  const { decisions: [openKey] } = (await alone.call(createDecision, {
    question: "Solo open?",
    options: [{ words: "A" }, { words: "B" }],
  })).out;
  const { decisions: [decidedA1] } = (await alone.call(createDecision, {
    question: "Solo decided on A1?",
    options: [{ words: "Yes" }, { words: "No" }],
  })).out;
  const { decisions: [decidedA2] } = (await alone.call(createDecision, {
    question: "Solo decided for A2?",
    options: [{ words: "East" }, { words: "West" }],
  })).out;
  for (const key of [decidedA1!, decidedA2!]) {
    const seen = await alone.get(key);
    await alone.call(conclude, { decision: key, wording: seen.wording, outcome: [seen.options[0]!.id], reason: "Solo choice" });
  }
  const openRaw = alone.me.get(decisions, openKey!)!;
  assert.equal(openRaw.$.made.by?.person, "me");
  assert.equal(openRaw.$.made.device, hostA1.id);
  await world.finish(a1Dev.orbit.close());

  const teamSetup = (device: Device, host: ThisDevice, person: string, name: string, called: string) => {
    const prev = device.setup.bind(device);
    device.setup = () => {
      const base = prev();
      return {
        ...base,
        person,
        workspace: { kind: "team" as const, name: "Press" },
        services: [...base.services!.filter(([svc]) => svc.id !== "identity.this-device"), ...deviceServices(host, { name, form: "computer", called })],
      };
    };
  };
  teamSetup(a1Dev, hostA1, "ann", "Ann Mac", "Ann");

  const a1 = await startDevice(a1Dev);
  const a2Dev = makeDevice(hostA2, "ann", true, "Ann Pad", "Ann");
  const b1Dev = makeDevice(hostB1, "bob", true, "Bob Mac", "Bob");
  const c1Dev = makeDevice(hostC1, "cara", true, "Cara Mac", "Cara", true);
  const [a2, b1, c1] = await Promise.all([startDevice(a2Dev), startDevice(b1Dev), startDevice(c1Dev)]);
  const syncAll = async () => {
    for (let round = 0; round < 2; round++) {
      for (const dev of [a1Dev, a2Dev, b1Dev, c1Dev]) await world.finish(hub.meet(dev, "git"));
      await world.run();
    }
  };

  try {
    const a1Open = await a1.get(openKey!);
    const a1Dec1 = await a1.get(decidedA1!);
    const a1Dec2 = await a1.get(decidedA2!);
    assert.deepEqual([a1Open.state, a1Open.poll!.owner, a1Open.poll!.tieBreaker], ["draft", "ann", "ann"]);
    assert.deepEqual([a1Dec1.state, a1Dec1.poll!.owner, a1Dec1.poll!.tieBreaker], ["decided", "ann", "ann"]);
    assert.deepEqual([a1Dec2.state, a1Dec2.poll!.owner, a1Dec2.poll!.tieBreaker], ["decided", "ann", "ann"]);

    await a1.call(reopenDecision, { decision: decidedA1! });
    assert.equal((await a1.get(decidedA1!)).state, "draft");
    await a1.call(startVote, { decision: decidedA1! });
    assert.equal((await a1.get(decidedA1!)).state, "open");
    await a1.call(startVote, { decision: openKey!, rules: { quorum: 2 } });
    assert.equal((await a1.get(openKey!)).state, "open");

    await syncAll();

    for (const peer of [a2, b1, c1]) {
      for (const key of [openKey!, decidedA2!]) {
        const seen = await peer.get(key);
        assert.deepEqual([seen.state, seen.outcome, seen.poll!.owner, seen.poll!.tieBreaker], ["incomplete", null, "", ""]);
      }
      await assert.rejects(peer.call(reopenDecision, { decision: decidedA2! }), only("not-owner"));
      await assert.rejects(peer.call(updateDecision, { decision: openKey!, set: { priority: "high" } }), only("not-owner"));
      await assert.rejects(peer.call(archiveDecision, { decisions: [decidedA2!] }), only("not-owner"));
      await assert.rejects(peer.call(deleteDecision, { decisions: [decidedA2!] }), only("not-owner"));
    }
    const b1OpenUntrusted = await b1.get(openKey!);
    await assert.rejects(b1.call(vote, { decision: openKey!, wording: b1OpenUntrusted.wording, options: [b1OpenUntrusted.options[1]!.id] }), only("not-voting"));

    const turnedOnB1: { decision: DecisionKey; state: string }[] = [];
    b1.me.on(turned, ev => { turnedOnB1.push(ev); });

    await a2.call(trustDevice, { key: hostA1.key! });
    await b1.call(trustDevice, { key: hostA1.key!, person: "ann" });
    await world.run();

    assert.ok(turnedOnB1.some(ev => ev.decision === decidedA2 && ev.state === "decided"), "trusting A1 emits turned for previously incomplete solo decision");

    const a2Dec2 = await a2.get(decidedA2!);
    assert.deepEqual([a2Dec2.state, a2Dec2.poll!.owner, a2Dec2.poll!.tieBreaker], ["decided", "ann", "ann"]);
    await a2.call(reopenDecision, { decision: decidedA2! });
    assert.equal((await a2.get(decidedA2!)).state, "draft");
    await a2.call(startVote, { decision: decidedA2! });
    assert.equal((await a2.get(decidedA2!)).state, "open");

    await syncAll();

    for (const peer of [a1, a2, b1]) {
      const seen = await peer.get(openKey!);
      assert.deepEqual([seen.state, seen.poll!.owner, seen.poll!.tieBreaker], ["open", "ann", "ann"]);
    }
    await assert.rejects(b1.call(updateDecision, { decision: openKey!, set: { priority: "low" } }), only("not-owner"));

    const a1OpenVote = await a1.get(openKey!);
    await a1.call(vote, { decision: openKey!, wording: a1OpenVote.wording, options: [a1OpenVote.options[0]!.id] }, { expect: a1OpenVote.revision });
    const b1OpenVote = await b1.get(openKey!);
    await b1.call(vote, { decision: openKey!, wording: b1OpenVote.wording, options: [b1OpenVote.options[1]!.id] }, { expect: b1OpenVote.revision });
    await syncAll();

    const a1BeforeEnd = await a1.get(openKey!);
    await a1.call(conclude, { decision: openKey!, wording: a1BeforeEnd.wording, review: a1BeforeEnd.revision }, { expect: a1BeforeEnd.revision });
    await world.run(world.now + 120_000);
    await syncAll();

    for (const peer of [a1, a2, b1]) {
      const tied = await peer.get(openKey!);
      assert.deepEqual([tied.state, tied.poll!.owner, tied.poll!.tieBreaker, tied.outcome], ["tie", "ann", "ann", null]);
    }
    const c1StillUntrusted = await c1.get(openKey!);
    assert.deepEqual([c1StillUntrusted.state, c1StillUntrusted.poll!.owner, c1StillUntrusted.poll!.tieBreaker, c1StillUntrusted.outcome], ["incomplete", "", "", null]);

    const b1Tied = await b1.get(openKey!);
    await assert.rejects(b1.call(conclude, { decision: openKey!, wording: b1Tied.wording, review: b1Tied.revision, outcome: [b1Tied.options[1]!.id], reason: "Bob tries" }, { expect: b1Tied.revision }), only("tied"));
    await assert.rejects(c1.call(conclude, { decision: openKey!, wording: c1StillUntrusted.wording, review: c1StillUntrusted.revision, outcome: [c1StillUntrusted.options[0]!.id], reason: "Cara tries" }, { expect: c1StillUntrusted.revision }), only("not-owner"));

    const a2Tied = await a2.get(openKey!);
    await a2.call(conclude, { decision: openKey!, wording: a2Tied.wording, review: a2Tied.revision, outcome: [a2Tied.options[0]!.id], reason: "Ann breaks tie on A2" }, { expect: a2Tied.revision });
    await syncAll();

    for (const peer of [a1, a2, b1]) {
      const settled = await peer.get(openKey!);
      assert.deepEqual([settled.state, settled.poll!.owner, settled.poll!.tieBreaker, settled.outcome?.options], ["decided", "ann", "ann", [a2Tied.options[0]!.id]]);
    }
    assert.deepEqual([(await c1.get(openKey!)).state, (await c1.get(openKey!)).outcome], ["incomplete", null]);

    await c1.call(trustDevice, { key: hostA1.key!, person: "ann" });
    await world.run();
    const c1AfterTrust = await c1.get(openKey!);
    assert.deepEqual([c1AfterTrust.state, c1AfterTrust.poll!.owner, c1AfterTrust.poll!.tieBreaker, c1AfterTrust.outcome?.options], ["decided", "ann", "ann", [a2Tied.options[0]!.id]]);
  } finally {
    for (const dev of [a1Dev, a2Dev, b1Dev, c1Dev]) await world.finish(dev.orbit.close());
  }
});
