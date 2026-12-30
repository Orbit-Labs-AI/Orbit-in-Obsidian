import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule, comments, createComment, deleteThread, replyTo, resolveThread, restoreThread, threads } from "../../../src/contracts/comment.ts";
import { conclude, createDecision, decisionModule, getDecision } from "../../../src/contracts/decision.ts";
import { counted, countKey, did, listDefinitions, metricsModule, noteKey, scores, updateDays, type Counted } from "../../../src/contracts/metrics.ts";
import { archiveTask, createTask, deleteTask, finishSeen, finishTask, reopenTask, tasks, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Context, type Eye, type Operation, type Options } from "../../../src/kernel/index.ts";
import { countedComments } from "../../../src/modules/comment/counted.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { countedDecisions } from "../../../src/modules/decision/counted.ts";
import { Sources, type Told } from "../../../src/modules/metrics/sources.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Device as TeamDevice, people, proofSeat, taskCounts, taskModules } from "../task/fixture.ts";

const metrics = { of: metricsModule, load: () => import("../../../src/modules/metrics/index.ts") };
const decision = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const comment = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) };
const eye = (orbit: { readonly me: unknown }) => orbit.me as Eye;
const short = (all: readonly Counted[]) => all.map(({ metric, by, to }) => [metric, by?.person, by?.agent?.id, ...(to ?? [])].filter(Boolean).join(" ")).sort();

test("a finished task counts for whoever finished it, also when it is archived, but not once it is reopened or deleted", { tags: ["metrics.completed", "metrics.team-facts"] }, async () => {
  const { all: [alice, bob], meet, world } = await people("gh-alice", "gh-bob");
  const make = async (title: string, set = {}) => (await alice!.me(createTask, { title, ...set })).out.tasks[0];
  const printed = await make("Print the maps", { assignees: [{ to: "person", person: "gh-bob" }] }), put = await make("Put away"), again = await make("Once more", { due: null }), gone = await make("Never mind");
  await meet();
  await bob!.finish([printed]);
  await meet();
  await alice!.finish([put, again, gone]);
  const seen = (key: TaskKey) => ({ expect: [alice!.get(key).$.revision] });
  await alice!.me(archiveTask, { tasks: [put] }, seen(put));
  await alice!.me(reopenTask, { tasks: [again], reason: "" }, seen(again));
  await alice!.me(deleteTask, { tasks: [gone], reason: "" }, seen(gone));
  await meet();
  for (const one of [alice!, bob!]) {
    const source = await taskCounts(world, one.orbit.me);
    assert.deepEqual(short(await source.read(eye(one.orbit))), [
      "task.assigned gh-alice gh-bob", "task.created gh-alice", "task.created gh-alice", "task.created gh-alice", "task.done gh-alice", "task.done gh-bob",
    ]);
    const [open, overdue] = source.now!(eye(one.orbit), "2030-01-01");
    assert.deepEqual([open!.n, open!.parts!.filter(one => one.n).map(one => [one.id, one.n]), overdue!.n], [1, [["todo", 1], ["done", 1]], 0]);
  }
});

test("Statistics credits a task created and finished before the team to its founder on other devices", { tags: ["metrics.completed", "metrics.team-facts"] }, async () => {
  const world = new World(), hub = new Hub(world), solo = new Device(world, taskModules);
  const first = await solo.open();
  const [key] = (await world.finish(first.me.call(createTask, { title: "Check the cover" }))).out.tasks;
  const seen = finishSeen([first.me.get(tasks, key!)!]);
  await world.finish(first.me.call(finishTask, seen.input, { ...seen.options, press: first.press() }));
  const agent = first.as({ person: "me", agent: { id: "alphaino" } }, "agent");
  await world.finish(agent.call(createTask, { title: "Check the index" }));
  const initial = await taskCounts(world, first.me);
  const original = await initial.read(first.me);
  const dates = (events: readonly Counted[]) => events.map(({ metric, at }) => `${metric} ${at}`).sort();
  assert.deepEqual(short(original), ["task.created me", "task.created me alphaino", "task.done me"]);
  await world.finish(hub.meet(solo, "git"));
  await solo.close();

  for (const person of ["lin", "kai"]) {
    let ready = false;
    const proof = proofStandIn(() => ready ? { state: "proven", why: "before-team", person: "lin" } : { state: "unknown", why: "loading" });
    const device = new TeamDevice(world, [...taskModules, proofSeat(person, proof)], person);
    await world.finish(hub.meet(device, "git"));
    const { me } = await device.open();
    await world.finish(device.orbit.part("task").start());
    const source = await taskCounts(world, me);
    const pending = await source.read(me);
    assert.deepEqual(dates(pending), dates(original));
    assert.deepEqual(pending.map(f => f.by), [null, null, null]);
    ready = true;
    const facts = await source.read(me);
    assert.deepEqual(short(facts), ["task.created lin", "task.created lin alphaino", "task.done lin"]);
    assert.deepEqual(dates(facts), dates(original));
    await device.close();
  }
});

test("a stamp tells who and when, that a record is private or from before the move, and never makes up an author", { tags: ["metrics.team-facts"] }, () => {
  const at = "2026-12-29T03:00:00.000Z", stamp = { act: "a.1" as never, n: 1, device: "a1", at, by: { person: "gh-alice" } }, shared = { private: false };
  assert.deepEqual(did("task.done", stamp, shared), { metric: "task.done", at, by: { person: "gh-alice" } });
  assert.deepEqual(did("task.done", stamp, { private: true }), { metric: "task.done", at, by: { person: "gh-alice" }, private: true });
  assert.deepEqual(did("task.done", { ...stamp, old: { from: "team", place: "x" } }, shared), { metric: "task.done", at, by: { person: "gh-alice" }, old: true });
  assert.equal(did("task.done", { ...stamp, by: { person: " " } }, shared)!.by, null);
  assert.equal(did("task.done", { act: "a.1" as never, n: 1, device: null }, shared), null);
  assert.equal(did("task.done", null, shared), null);
});

async function desk(...more: any[]) {
  const world = new World(9), orbit = await new Device(world, [...taskModules, decision, comment, metrics, ...more]).open();
  const agent = orbit.as({ person: orbit.me.me, agent: { id: "alphaino" } }, "agent");
  const as = (who: any) => <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}): Promise<O> => world.finish(who.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options)).then((done: any) => done.out);
  return { world, orbit, me: as(orbit.me), agent: as(agent), who: orbit.me.me };
}

test("an answer of one's agent counts as the agent's and as a request to oneself, one's own answer to oneself asks nobody", { tags: ["metrics.comment-count", "metrics.notification-count"] }, async () => {
  const { orbit, me, agent, who } = await desk();
  const { tasks: [task] } = await me(createTask, { title: "Draw the harbour" });
  const { thread } = await me(createComment, { on: { item: task! }, text: "Which side is north?" });
  await agent(replyTo, { thread, text: "The left one." });
  await me(replyTo, { thread, text: "Then turn it." });
  assert.deepEqual(short(await countedComments.read(eye(orbit))), [`comment.written ${who}`, `comment.written ${who}`, `comment.written ${who} alphaino ${who}`].sort());
  await me(resolveThread, { thread }, { expect: orbit.me.get(threads, thread)!.$.revision });
  assert.equal(short(await countedComments.read(eye(orbit))).filter(one => one.startsWith("comment.resolved")).length, 1);
  await me(deleteThread, { thread }, { expect: orbit.me.get(threads, thread)!.$.revision });
  assert.deepEqual(short(await countedComments.read(eye(orbit))), [], "a deleted thread is hidden from counted metrics");
  await me(restoreThread, { thread }, { expect: orbit.me.get(threads, thread)!.$.revision });
  assert.equal(short(await countedComments.read(eye(orbit))).filter(one => one.startsWith("comment.resolved")).length, 1);
});

test("the first comment follows the order shown in the thread even when two devices use the same counter", { tags: ["metrics.comment-count"] }, async () => {
  const made = (act: string, person: string) => ({ act, n: 5, at: "2026-12-29T03:00:00.000Z", by: { person } });
  const lines = [
    { comment: "comment:a", thread: "thread:1", said: { names: [] }, $: { made: made("b.5", "second") } },
    { comment: "comment:z", thread: "thread:1", said: { names: [] }, $: { made: made("a.5", "first") } },
  ];
  const look = { all: (of: unknown) => of === comments ? lines : [{ thread: "thread:1", covered: {} }] } as unknown as Eye;
  const replies = (await countedComments.read(look)).filter(one => one.bond === "reply");
  assert.deepEqual(replies.map(one => [one.by?.person, one.to]), [["second", ["first"]]]);
});

test("a decision counts when it is written down and when it is made", { tags: ["metrics.decisions"] }, async () => {
  const { world, orbit, me } = await desk();
  const source = countedDecisions({ workspace: { kind: "solo", name: "Desk" }, now: () => world.now });
  const { decisions: [key] } = await me(createDecision, { question: "Which paper?", options: [{ words: "Matte" }, { words: "Gloss" }] });
  assert.deepEqual([(await source.read(eye(orbit))).map(one => one.metric), source.now!(eye(orbit), "2030-01-01")], [["decision.started"], [{ metric: "decision.open", n: 1 }]]);
  const { wording, options } = await me(getDecision, { decision: key! });
  await me(conclude, { decision: key!, wording, outcome: [options[0]!.id], reason: "It lasts" });
  assert.deepEqual([(await source.read(eye(orbit))).map(one => one.metric), source.now!(eye(orbit), "2030-01-01")[0]!.n], [["decision.started", "decision.decided"], 0]);
});

test("every number says how it is counted, alone without a word about others, and what a score counts is counted by somebody", { tags: ["metrics.agent-read"] }, async () => {
  const { me } = await desk(), { metrics: all } = await me(listDefinitions, {}), ids = new Set(all.map(one => one.metric));
  assert.equal(ids.size, all.length);
  for (const { metric, name, how } of all) assert.doesNotMatch(Object.values({ ...name, ...how, how: how.en }).join(" "), /成员|团队|同事|别人|\b(?:members?|teams?|colleagues?|somebody else)\b/i, metric);
  assert.deepEqual(scores.solo.flatMap(part => Object.keys(part.of)).filter(id => !ids.has(id as never) && !id.startsWith("review.")), []);
  for (const parts of Object.values(scores)) assert.equal(parts.reduce((sum, part) => sum + part.weight, 0), 100);
});

test("a source that can't be read is named, and the others stay", { tags: ["metrics.partial-results"] }, async () => {
  const broken = contract({ id: "broken", gives: [give(counted, { id: "broken.counted", feature: "metrics.team-facts", data: { metrics: [] } })] });
  const reader = contract({ id: "reader" });
  let sources: Sources | undefined;
  const { world, orbit, me } = await desk(
    { of: broken, load: async () => ({ default: implement(broken, () => ({ gives: { "broken.counted": { read() { throw new Error("no records here"); } } } })) }) },
    { of: reader, load: async () => ({ default: implement(reader, (context: Context) => { sources = new Sources(context); return {}; }) }) },
  );
  await me(createTask, { title: "Call the printer" });
  await world.finish(orbit.part("reader").start());
  const told: Told = await world.finish(sources!.read({ ...orbit.me, signal: new AbortController().signal } as unknown as Eye));
  assert.deepEqual([told.counted.map(one => one.metric), told.missing], [["task.created"], [{ source: "broken.counted", why: "Error: no records here" }]]);
});

test("the count of a day has one key wherever it is made, and tells no path", { tags: ["metrics.incremental"] }, () => {
  const key = countKey("2026-12-29", "counted", "gh-alice", "a1");
  assert.equal(key, countKey("2026-12-29", "counted", "gh-alice", "a1"));
  assert.equal(new Set([key, countKey("2026-12-29", "counted", "gh-alice", "b2"), countKey("2026-12-29", "counted", "gh-alice", "a1", true), countKey("2026-12-28", "counted", "gh-alice", "a1")]).size, 4);
  assert.equal(countKey("2026-12-29", "git", "gh-alice", "a1"), countKey("2026-12-29", "git", "gh-alice", "b2"));
  assert.notEqual(countKey("2026-12-29", "old", "me", "a1"), countKey("2026-12-29", "old", "me", "b2"));
  assert.equal(noteKey("Notes/Cafe\u0301.md"), noteKey("Notes/Caf\u00e9.md"));
  assert.match(noteKey("Notes/Plan.md"), /^[0-9a-z]{12}$/);
  assert.equal(updateDays.agent, "may");
});
