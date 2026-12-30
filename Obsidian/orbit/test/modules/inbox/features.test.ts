import assert from "node:assert/strict";
import { test } from "node:test";
import { commentModule, createComment, replyTo, resolveThread, threads } from "../../../src/contracts/comment.ts";
import { conclude, createDecision, decisionModule, decisions, startVote, updateDecision, vote, wordingOf } from "../../../src/contracts/decision.ts";
import {
  classifyHold, clock, countWaiting, holdLine, inboxModule, limits, listWaiting, marks, reportWork, saveSnapshot, updateEntries, waiting,
  type Found, type Listed, type WaitingSource,
} from "../../../src/contracts/inbox.ts";
import { createTask, finishSeen, finishTask, submitTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Day, type Key, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { createLeavingFlush, readCachedSnapshot, readSettledSnapshots } from "../../../src/modules/inbox/entries.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as Alone, World } from "../../kit/world/world.ts";
import { Device as InTeam, helper, only, taskModules } from "../task/fixture.ts";

const HOUR = 3_600_000;
const note: Key = "file:k7m2q9xd4p";
const commentMod: Module = { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared", nameOf: on => on.startsWith("file:") ? "Harbour guide" : null }) }) };
const decisionMod: Module = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
const baseModules = [...taskModules, commentMod, decisionMod, inboxMod];

function desk(device: Alone, world: World) {
  const { orbit } = device;
  const agent = orbit.as({ person: device.person, agent: { id: "alphaino", model: "claude-opus" } }, "agent");
  const agent2 = orbit.as({ person: device.person, agent: { id: "reviewer" } }, "agent");
  const run = (who: typeof orbit.me | typeof agent) => async <I, O>(operation: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    (await world.finish(who.call(operation, input, operation.agent === "never" ? { press: orbit.press(), ...options } : options))).out;
  const me = run(orbit.me);
  return {
    orbit, me, agent: run(agent), agent2: run(agent2),
    list: async (of: "waiting" | "progress" | "away" = "waiting") => (await me(listWaiting, { of })),
    finish: (key: TaskKey) => { const seen = finishSeen([orbit.me.get(tasks, key)!]); return me(finishTask, seen.input, seen.options); },
  };
}

async function alone(extra: readonly Module[] = []) {
  const world = new World(101), device = new Alone(world, [...baseModules, ...extra], "me");
  await device.open();
  await world.finish(device.orbit.part("inbox").start());
  return { world, device, ...desk(device, world) };
}

async function team(extra: readonly Module[] = []) {
  const world = new World(202), hub = new Hub(world);
  const alice = new InTeam(world, [...baseModules, ...extra], "alice", { privacy: { tell() {} } });
  const bob = new InTeam(world, [...baseModules, ...extra], "bob");
  await alice.open(); await bob.open();
  await world.finish(alice.orbit.part("inbox").start());
  await world.finish(bob.orbit.part("inbox").start());
  const meet = async () => {
    for (let i = 0; i < 2; i++) {
      await world.finish(hub.meet(alice, "git"));
      await world.finish(hub.meet(bob, "git"));
    }
  };
  return { world, hub, meet, alice: { device: alice, ...desk(alice, world) }, bob: { device: bob, ...desk(bob, world) } };
}

const syntheticSource = (id: string, read: () => readonly Found[]): Module => {
  const mod = contract({ id, name: { zh: id, en: id }, gives: [give(waiting, { id: `${id}.waiting`, feature: "inbox.open", data: {} })] });
  return { of: mod, load: async () => ({ default: implement(mod, () => ({ gives: { [`${id}.waiting`]: { read: () => ({ entries: read() }) } } })) }) };
};

test("inbox.agent-ack marks up to 500 entries read/unread per agent separately from person and other agents", { tags: ["inbox.agent-ack"] }, async () => {
  const many: Found[] = Array.from({ length: 501 }, (_, i) => ({
    entry: `answer/thread:${i}`, round: "r1", kind: "answer", item: `thread:${i}` as Key,
    title: `Note ${i}`, line: null, where: null, since: null, due: null, from: null, revision: null, private: false,
  }));
  const { agent, agent2, me } = await alone([syntheticSource("bulk", () => many)]);
  const batch500 = many.slice(0, 500).map(({ entry, round }) => ({ entry, round }));
  await agent(updateEntries, { entries: batch500, set: { read: true } });

  const seenByAgent = (await agent(listWaiting, { limit: 600 })).entries;
  const seenByAgent2 = (await agent2(listWaiting, { limit: 600 })).entries;
  const seenByMe = (await me(listWaiting, { limit: 600 })).entries;
  assert.equal(seenByAgent.filter(e => e.read).length, 500);
  assert.equal(seenByAgent2.filter(e => e.read).length, 0);
  assert.equal(seenByMe.filter(e => e.read).length, 0);

  await agent(updateEntries, { entries: [batch500[0]!], set: { read: false } });
  assert.equal((await agent(listWaiting, { limit: 600 })).entries.filter(e => e.read).length, 499);

  await assert.rejects(
    agent(updateEntries, { entries: many.map(({ entry, round }) => ({ entry, round })), set: { read: true } }),
  );
});

test("inbox.agent-organize batches read, archive, restore and snooze up to 500 entries without changing underlying items", { tags: ["inbox.agent-organize"] }, async () => {
  const { world, agent, me, list, orbit } = await alone();
  const { tasks: [taskKey] } = await agent(createTask, { title: "Check harbour tides" });
  await agent(submitTask, { tasks: [taskKey!] });
  const beforeTask = orbit.me.get(tasks, taskKey!)!;

  const { entries } = await list("waiting");
  assert.equal(entries.length, 1);
  const isPriv = entries[0]!.private;
  const target = [{ entry: entries[0]!.entry, round: entries[0]!.round }];

  await agent(updateEntries, { entries: target, set: { away: true }, ...(isPriv && { private: true }) });
  assert.equal((await list("waiting")).entries.length, 0);
  assert.equal((await list("away")).entries.length, 1);
  assert.equal(orbit.me.get(tasks, taskKey!)!.status, beforeTask.status, "archiving in inbox does not alter the task");

  await agent(updateEntries, { entries: target, set: { away: false }, ...(isPriv && { private: true }) });
  assert.equal((await list("waiting")).entries.length, 1);

  const agentRaw = orbit.as({ person: "me", agent: { id: "alphaino" } }, "agent");
  const during = async <T>(work: PromiseLike<T>) => { let out: T | undefined; work.then(v => { out = v; }); await world.run(world.now + 1000); return out!; };
  await during(agentRaw.call(updateEntries, { entries: target, set: { until: new Date(world.now + HOUR).toISOString() }, ...(isPriv && { private: true }) }));
  assert.equal((await during(orbit.me.call(listWaiting, { of: "waiting" }))).out.entries.length, 0);
  assert.equal((await during(orbit.me.call(listWaiting, { of: "away" }))).out.entries.length, 1);
  assert.equal(orbit.me.get(tasks, taskKey!)!.$.revision, beforeTask.$.revision);
});

for (const kind of ["message", "due"] as const) {
  test(`inbox.update keeps a private ${kind} round off the team log without a privacy hint`, { tags: ["inbox.account-marks", "inbox.todo-read"] }, async () => {
    const { world, alice: { me, agent, list, orbit, device } } = await team();
    if (kind === "message") await agent(reportWork, { summary: "Summarized my notes" });
    else {
      const { would } = await world.finish(orbit.me.call(createTask, { title: "Personal deadline", due: "2026-12-28" }, { dry: true }));
      await world.finish(orbit.store.commit({ by: orbit.me.by, via: orbit.me.via, op: createTask.id, do: would! }, undefined, undefined, true));
    }
    const [one] = (await list()).entries;
    assert.ok(one?.private && one.kind === kind);
    const entries = [{ entry: one.entry, round: one.round }];
    const shared = () => device.disk.names("log/").map(path => device.disk.peek(path)).join("\n");
    const before = shared();
    await me(updateEntries, { entries, set: { read: true } });
    assert.deepEqual([...orbit.me.all(marks)].map(mark => [mark.$.private, mark.readMark?.round]), [[true, one.round]]);
    assert.equal((await list()).entries[0]?.read, true);
    await me(updateEntries, { entries, set: { read: false }, private: false });
    assert.equal((await list()).entries[0]?.read, false);
    assert.equal(shared(), before);
  });
}

test("inbox.update refuses an unknown round and a batch spanning both logs without writing either", { tags: ["inbox.account-marks"] }, async () => {
  const { alice: { me, agent, list, orbit } } = await team();
  await me(createTask, { title: "Shared deadline", due: "2026-12-28" });
  await agent(reportWork, { summary: "Local report" });
  const entries = (await list()).entries.map(({ entry, round }) => ({ entry, round }));
  assert.equal(entries.length, 2);
  await assert.rejects(me(updateEntries, { entries: [{ entry: entries[0]!.entry, round: "not shown" }], set: { read: true } }), only("changed"));
  await assert.rejects(me(updateEntries, { entries, set: { read: true } }), only("private"));
  assert.equal([...orbit.me.all(marks)].length, 0);
});

test("inbox.agent-report delivers deduplicated local completion reports with linked notes and tasks without a team roster", { tags: ["inbox.agent-report"] }, async () => {
  const { agent, me, list } = await alone();
  const { tasks: [taskKey] } = await me(createTask, { title: "Publish spring table" });

  const first = await agent(reportWork, {
    summary: "Finished auditing harbour fee table",
    paths: ["Harbour guide.md", "Harbour guide.md", "Fees.md"],
    tasks: [taskKey!],
  });
  assert.equal(first.status, "created");

  const dup = await agent(reportWork, {
    summary: "Finished auditing harbour fee table",
    paths: ["Harbour guide.md", "Fees.md"],
    tasks: [taskKey!],
  });
  assert.equal(dup.status, "duplicate");
  assert.equal(dup.report, first.report);

  const keyed = await agent(reportWork, { summary: "Second run", key: "audit-2026-12" });
  const keyedDup = await agent(reportWork, { summary: "Different wording same key", key: "audit-2026-12" });
  assert.equal(keyed.status, "created");
  assert.equal(keyedDup.status, "duplicate");

  await assert.rejects(agent(reportWork, { summary: "   " }), only("empty"));

  const waitingNow = (await list("waiting")).entries;
  const reported = waitingNow.find(one => one.entry === `report/${first.report}`);
  assert.ok(reported, "local agent report appears in inbox waiting list");
  assert.equal(reported.kind, "message");
  assert.equal(reported.read, false);
  assert.equal(reported.private, true);
  assert.deepEqual(reported.links?.paths, ["Harbour guide.md", "Fees.md"]);
  assert.deepEqual(reported.links?.tasks, [taskKey!]);
  assert.equal(reported.from?.agent, "alphaino");
  assert.equal(reported.from?.model, "claude-opus");
  assert.equal(waitingNow.filter(one => one.source === "inbox.reports").length, 2);
});

test("inbox.auto-settle records recently settled snapshots with reason, clears on new round, and never settles held rows", { tags: ["inbox.auto-settle"] }, async () => {
  const { world, agent, me, list, orbit } = await alone();
  const { thread } = await agent(createComment, { on: { item: note }, text: "Check tide table" });

  const end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  const flush = createLeavingFlush(stay);
  const snap1 = await list("waiting");
  assert.equal(snap1.entries.length, 1);
  flush.saveSnapshot("waiting", snap1, world.now);
  await world.finish(flush.flush());

  await me(resolveThread, { thread }, { expect: orbit.me.get(threads, thread)!.$.revision });
  const snap2 = await list("waiting");
  assert.equal(snap2.entries.length, 0);
  flush.saveSnapshot("waiting", snap2, world.now + 1_000);
  await world.finish(flush.flush());

  const away = await list("away");
  assert.equal(away.settled?.length, 1);
  assert.equal(away.settled?.[0]?.reason, "resolved");
  assert.equal(away.settled?.[0]?.title, "Check tide table");

  await agent(replyTo, { thread, text: "New round arrived" });
  const waitingAgain = await list("waiting");
  assert.equal(waitingAgain.entries.length, 1);
  assert.equal(waitingAgain.entries[0]?.read, false);
  const awayAfter = await list("away");
  assert.equal(awayAfter.settled ?? undefined, undefined, "resurfaced entry is removed from settled snapshots");
  end.abort();
});

test("inbox.held-rows surfaces unreadable, pending and conflicting tasks and decisions without silently closing", { tags: ["inbox.held-rows"] }, async () => {
  assert.equal(classifyHold([{ is: "unreadable", field: "title" }]), "damaged");
  assert.equal(classifyHold([{ is: "incomplete", waiting: 2, since: "2026-12-29T00:00:00Z", from: ["dev2"] }]), "pending");
  assert.equal(classifyHold([{ is: "other-value", field: "question", value: "B", wrote: { act: "a1", at: "2026-12-29T00:00:00Z", by: { person: "bob" }, device: "d2", n: 1 } }]), "conflict");
  assert.ok(!holdLine("damaged", true).en.toLowerCase().includes("maintainer"));
  assert.ok(holdLine("newer", false).en.toLowerCase().includes("update orbit"));

  const world = new World(209), hub = new Hub(world);
  const alice1 = new InTeam(world, [...baseModules], "alice");
  const alice2 = new InTeam(world, [...baseModules], "alice");
  const bob = new InTeam(world, [...baseModules], "bob");
  await alice1.open(); await alice2.open(); await bob.open();
  await world.finish(alice1.orbit.part("inbox").start());
  await world.finish(alice2.orbit.part("inbox").start());
  await world.finish(bob.orbit.part("inbox").start());
  const meet = async () => {
    for (let i = 0; i < 2; i++) {
      await world.finish(hub.meet(alice1, "git"));
      await world.finish(hub.meet(alice2, "git"));
      await world.finish(hub.meet(bob, "git"));
    }
  };
  const alice = desk(alice1, world), aliceOther = desk(alice2, world), bobDesk = desk(bob, world);
  const { tasks: [tKey] } = await alice.me(createTask, { title: "Original task", assignees: [{ to: "person", person: "bob" }] });
  const { decisions: [dKey] } = await alice.me(createDecision, { question: "Pick pier", options: [{ words: "North" }, { words: "South" }] });
  await meet();

  const tAlice = alice.orbit.me.get(tasks, tKey!)!;
  const tBob = bobDesk.orbit.me.get(tasks, tKey!)!;
  await alice.me(updateTask, { tasks: [tKey!], set: { title: "Alice pier task" } }, { expect: tAlice.$.revision });
  await bobDesk.me(updateTask, { tasks: [tKey!], set: { title: "Bob pier task" } }, { expect: tBob.$.revision });

  const dAlice1 = alice.orbit.me.get(decisions, dKey!)!;
  const dAlice2 = aliceOther.orbit.me.get(decisions, dKey!)!;
  await alice.me(updateDecision, { decision: dKey!, set: { question: "Pick North pier" } }, { expect: dAlice1.$.revision });
  await aliceOther.me(updateDecision, { decision: dKey!, set: { question: "Pick South pier" } }, { expect: dAlice2.$.revision });
  await meet();

  const aliceWaiting = (await alice.list("waiting")).entries;
  const heldTask = aliceWaiting.find(one => one.item === tKey && one.hold);
  const heldDecision = aliceWaiting.find(one => one.item === dKey && one.hold);
  assert.ok(heldTask, "conflicting/held task stays visible as a placeholder instead of vanishing");
  assert.equal(heldTask.kind, "settle");
  assert.equal(heldTask.hold, "conflict");
  assert.ok(heldDecision, "conflicting/blocked decision stays visible as a held placeholder instead of vanishing");
  assert.equal(heldDecision.kind, "settle");
  assert.equal(heldDecision.hold, "conflict");
  assert.ok(heldDecision.line);
});

test("snoozed Progress stands under Put away until its time and returns to Progress, unread, never to waiting work", { tags: ["inbox.progress", "inbox.snooze"] }, async () => {
  const { world, me, list, orbit } = await alone();
  const during = async <T>(work: PromiseLike<T>) => {
    let settled: { value: T } | { error: unknown } | undefined;
    work.then(value => { settled = { value }; }, error => { settled = { error }; });
    await world.run(world.now + 1_000);
    assert.ok(settled, "work did not settle within 1s");
    if ("error" in settled) throw settled.error;
    return settled.value;
  };
  const agent = orbit.as({ person: "me", agent: { id: "alphaino", model: "claude-opus" } }, "agent");
  await me(createTask, { title: "Charts delivered", status: "done", due: null });
  const [one] = (await list("progress")).entries;
  assert.ok(one);
  const entries = [{ entry: one.entry, round: one.round }];
  await me(updateEntries, { entries, set: { read: true } });
  assert.equal((await list("progress")).entries[0]?.read, true);

  const seenProgress: Listed[][] = [], seenWaiting: number[] = [];
  const stopProgress = orbit.me.answer(listWaiting, { of: "progress" }, ({ entries: rows }) => { seenProgress.push([...rows]); });
  const stopWaiting = orbit.me.answer(countWaiting, {}, ({ count }) => { seenWaiting.push(count); });
  await world.run(world.now + 1_000);

  const until = new Date(world.now + HOUR).toISOString();
  await during(orbit.me.call(updateEntries, { entries, set: { until } }));

  const away = (await during(orbit.me.call(listWaiting, { of: "away" }))).out;
  assert.deepEqual(away.entries.map(({ entry, round, until: at }) => ({ entry, round, until: at })), [{ entry: one.entry, round: one.round, until }]);
  assert.equal(away.all, 1);
  assert.equal((await during(orbit.me.call(listWaiting, { of: "progress" }))).out.all, 0);
  const waitingWhile = (await during(orbit.me.call(listWaiting, {}))).out;
  assert.deepEqual(waitingWhile.counts, { waiting: 0, unread: 0, away: 1 });
  assert.equal(waitingWhile.entries.length, 0);
  assert.equal((await during(orbit.me.call(countWaiting, {}))).out.count, 0);
  assert.equal(seenProgress.at(-1)?.length, 0);
  assert.equal(seenWaiting.at(-1), 0);

  await world.run(world.now + 2 * HOUR);
  assert.deepEqual(seenProgress.at(-1)?.map(row => [row.entry, row.read, row.until]), [[one.entry, false, null]]);
  assert.equal(seenWaiting.at(-1), 0);
  stopProgress();
  stopWaiting();

  assert.deepEqual((await list("progress")).entries.map(row => [row.entry, row.read, row.until]), [[one.entry, false, null]]);
  assert.equal((await list("away")).all, 0);
  assert.deepEqual((await list()).counts, { waiting: 0, unread: 0, away: 0 });
  assert.equal((await list()).entries.length, 0);
  assert.equal((await me(countWaiting, {})).count, 0);

  await me(updateEntries, { entries, set: { read: true } });
  const agentUntil = new Date(world.now + HOUR).toISOString();
  await during(agent.call(updateEntries, { entries, set: { until: agentUntil } }));
  assert.deepEqual((await during(orbit.me.call(listWaiting, { of: "away" }))).out.entries.map(row => [row.entry, row.until]), [[one.entry, agentUntil]]);
  assert.equal((await during(orbit.me.call(listWaiting, { of: "progress" }))).out.all, 0);
  assert.equal((await during(orbit.me.call(countWaiting, {}))).out.count, 0);
  await world.run(world.now + 2 * HOUR);
  assert.deepEqual((await list("progress")).entries.map(row => [row.entry, row.read, row.until]), [[one.entry, false, null]]);
  assert.equal((await list("away")).all, 0);
  assert.equal((await me(countWaiting, {})).count, 0);

  const putBackUntil = new Date(world.now + HOUR).toISOString();
  await during(orbit.me.call(updateEntries, { entries, set: { until: putBackUntil } }));
  assert.equal((await during(orbit.me.call(listWaiting, { of: "away" }))).out.all, 1);
  await during(orbit.me.call(updateEntries, { entries, set: { away: false } }));
  assert.deepEqual((await list("progress")).entries.map(row => [row.entry, row.until]), [[one.entry, null]]);
  assert.equal((await list("away")).all, 0);
  assert.equal((await me(countWaiting, {})).count, 0);
});

test("put-away Progress counts under Put away and returns to Progress, never to waiting work", { tags: ["inbox.progress", "inbox.todo-archive"] }, async () => {
  const { me, list } = await alone();
  await me(createTask, { title: "Charts delivered", status: "done", due: null });
  const [one] = (await list("progress")).entries;
  assert.ok(one);
  const entries = [{ entry: one.entry, round: one.round }];
  await me(updateEntries, { entries, set: { away: true } });
  const away = await list("away");
  assert.deepEqual(away.entries.map(({ entry, round }) => ({ entry, round })), entries);
  assert.equal(away.all, 1);
  assert.equal((await list("progress")).all, 0);
  assert.deepEqual((await list()).counts, { waiting: 0, unread: 0, away: 1 });
  await me(updateEntries, { entries, set: { away: false } });
  assert.deepEqual((await list("progress")).entries.map(row => row.entry), [one.entry]);
  assert.equal((await list("away")).all, 0);
  assert.deepEqual((await list()).counts, { waiting: 0, unread: 0, away: 0 });
  assert.equal((await me(countWaiting, {})).count, 0);
});

test("inbox.progress collects finished tasks, assignments and decision outcomes separately from waiting count", { tags: ["inbox.progress"] }, async () => {
  const { world, meet, alice, bob } = await team();
  const { tasks: [t1] } = await alice.me(createTask, { title: "Prepare charts", assignees: [{ to: "person", person: "bob" }] });
  const { decisions: [d1] } = await alice.me(createDecision, { question: "Sail date", options: [{ words: "May" }, { words: "June" }], voters: ["alice", "bob"] });
  await meet();

  await bob.finish(t1!);
  const dStart = alice.orbit.me.get(decisions, d1!)!;
  await alice.me(startVote, { decision: d1!, review: dStart.$.revision }, { expect: dStart.$.revision });
  await meet();
  const dVoteAlice = alice.orbit.me.get(decisions, d1!)!;
  await alice.me(vote, { decision: d1!, wording: wordingOf(dVoteAlice), options: [dVoteAlice.options[0]!.id] }, { expect: dVoteAlice.$.revision });
  const dVoteBob = bob.orbit.me.get(decisions, d1!)!;
  await bob.me(vote, { decision: d1!, wording: wordingOf(dVoteBob), options: [dVoteBob.options[0]!.id] }, { expect: dVoteBob.$.revision });
  await meet();
  const dDone = alice.orbit.me.get(decisions, d1!)!;
  await alice.me(conclude, { decision: d1!, wording: wordingOf(dDone), review: dDone.$.revision }, { expect: dDone.$.revision });
  await world.run(world.now + 2_000);
  await meet();

  const prog = await alice.list("progress");
  assert.ok(prog.entries.some(one => one.item === t1 && one.kind === "accept"), "completed delegated task appears in Progress");
  assert.ok(prog.entries.some(one => one.item === d1 && one.kind === "decide" && one.line?.includes("May")), "concluded decision outcome appears in Progress");

  const soloEnv = await alone();
  const { tasks: [soloTask] } = await soloEnv.me(createTask, { title: "Local audit", assignees: [helper("me")] });
  const soloProg = await soloEnv.list("progress");
  assert.ok(soloProg.entries.some(one => one.item === soloTask), "solo progress shows local agent work without colleague assignments");
});

test("inbox.task-card shows priority, deadline and context, offers one-press complete/accept, and omits colleague assignments solo", { tags: ["inbox.task-card"] }, async () => {
  const { world, agent, me, list, orbit } = await alone();
  const { tasks: [t1] } = await agent(createTask, { title: "Urgent hull check", priority: "urgent", due: "2026-12-31" });
  await agent(submitTask, { tasks: [t1!] });

  const waitingRows = (await list("waiting")).entries;
  const row = waitingRows.find(one => one.item === t1);
  assert.ok(row);
  assert.equal(row.kind, "accept");
  assert.equal(row.due, "2026-12-31");
  assert.ok(row.line?.toLowerCase().includes("urgent") || row.line?.includes("紧急"));

  const end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  let taskSource: WaitingSource | undefined;
  const stop = stay.items(waiting, items => { taskSource = items.find(i => i.id === "task.waiting")?.code; });
  await world.run();
  const steps = taskSource?.steps?.(row, stay) ?? [];
  assert.ok(steps.some(s => s.id === "accept"), "task card exposes one-press Accept step");
  stop();
  end.abort();
});

test("inbox.todo-archive archives and restores entries for both people and agents until a new round", { tags: ["inbox.todo-archive"] }, async () => {
  const { agent, me, list } = await alone();
  const { thread } = await agent(createComment, { on: { item: note }, text: "Archive me" });
  const [one] = (await list("waiting")).entries;
  assert.ok(one);

  await me(updateEntries, { entries: [{ entry: one.entry, round: one.round }], set: { away: true } });
  assert.equal((await list("waiting")).entries.length, 0);
  assert.equal((await list("away")).entries.length, 1);

  await agent(updateEntries, { entries: [{ entry: one.entry, round: one.round }], set: { away: false } });
  assert.equal((await list("waiting")).entries.length, 1);
  assert.equal((await list("away")).entries.length, 0);

  await me(updateEntries, { entries: [{ entry: one.entry, round: one.round }], set: { away: true } });
  await agent(replyTo, { thread, text: "Follow-up resurfaces" });
  assert.equal((await list("waiting")).entries.length, 1);
});

test("inbox.vote-inline offers inline votes only for 2 to 6 single-choice options without Other, and start-vote for drafts", { tags: ["inbox.vote-inline"] }, async () => {
  const { world, meet, alice, bob } = await team();
  const make = async (question: string, count: number, extra: Record<string, unknown> = {}) => {
    const options = Array.from({ length: count }, (_, i) => ({ words: `Opt ${i + 1}` }));
    const { decisions: [key] } = await alice.me(createDecision, { question, options, ...extra });
    return key!;
  };
  const simple = await make("Simple 3", 3);
  const withOther = await make("With Other", 3, { own: true });
  const multi = await make("Multi choice", 3, { several: true });
  const tooMany = await make("Seven choices", 7);
  const draft = await make("Still draft", 2);

  for (const key of [simple, withOther, multi, tooMany]) {
    const row = alice.orbit.me.get(decisions, key)!;
    await alice.me(startVote, { decision: key, review: row.$.revision });
  }
  await meet();

  const end = new AbortController(), bobStay = bob.orbit.stay(bob.orbit.me, end.signal), aliceStay = alice.orbit.stay(alice.orbit.me, end.signal);
  let bobSource: WaitingSource | undefined, aliceSource: WaitingSource | undefined;
  const s1 = bobStay.items(waiting, items => { bobSource = items.find(i => i.id === "decision.waiting")?.code; });
  const s2 = aliceStay.items(waiting, items => { aliceSource = items.find(i => i.id === "decision.waiting")?.code; });
  await world.run();

  const bobEntries = (await bob.list("waiting")).entries;
  const byItem = (listRows: readonly Listed[], id: string) => listRows.find(r => r.item === id)!;

  assert.equal(bobSource!.steps!(byItem(bobEntries, simple), bobStay).length, 3, "2..6 single-choice options without Other get inline vote buttons");
  assert.equal(bobSource!.steps!(byItem(bobEntries, withOther), bobStay).length, 0, "decisions allowing Other open the full ballot");
  assert.equal(bobSource!.steps!(byItem(bobEntries, multi), bobStay).length, 0, "multi-choice decisions open the full ballot");
  assert.equal(bobSource!.steps!(byItem(bobEntries, tooMany), bobStay).length, 0, ">6 option decisions open the full ballot");

  const aliceEntries = (await alice.list("waiting")).entries;
  const draftSteps = aliceSource!.steps!(byItem(aliceEntries, draft), aliceStay);
  assert.deepEqual(draftSteps.map(s => s.id), ["start-vote"], "owner gets Start voting step for draft");

  s1(); s2(); end.abort();
});

test("inbox.vote-open keeps vote to-do pending when opened without casting a ballot, and settles once voted", { tags: ["inbox.vote-open"] }, async () => {
  const { meet, alice, bob } = await team();
  const { decisions: [key] } = await alice.me(createDecision, { question: "Dock colour", options: [{ words: "Blue" }, { words: "White" }] });
  const created = alice.orbit.me.get(decisions, key!)!;
  await alice.me(startVote, { decision: key!, review: created.$.revision });
  await meet();

  const before = (await bob.list("waiting")).entries.find(r => r.item === key);
  assert.ok(before);
  await bob.me(updateEntries, { entries: [{ entry: before.entry, round: before.round }], set: { read: true } });

  const afterOpenWithoutVote = (await bob.list("waiting")).entries.find(r => r.item === key);
  assert.ok(afterOpenWithoutVote, "opening the ballot without casting leaves the vote to-do pending");
  assert.equal(afterOpenWithoutVote.read, true);

  const bobRow = bob.orbit.me.get(decisions, key!)!;
  await bob.me(vote, { decision: key!, wording: wordingOf(bobRow), options: [bobRow.options[0]!.id] }, { expect: bobRow.$.revision });
  const afterVote = (await bob.list("waiting")).entries.find(r => r.item === key);
  assert.equal(afterVote, undefined, "casting a ballot settles the vote to-do");
});

test("inbox.agent-list lets an agent read waiting entries with metadata, search, limit, and separate read state", { tags: ["inbox.agent-list"] }, async () => {
  const { me, agent, orbit } = await alone();
  await agent(createComment, { on: { item: note }, text: "Check harbour lighting" });
  await agent(createComment, { on: { item: note }, text: "Review dock tariffs" });

  assert.equal([...orbit.me.all(marks)].length, 0);
  const all = await agent(listWaiting, { limit: 1 });
  assert.equal(all.entries.length, 1);
  assert.equal(all.all, 2);
  const searched = await agent(listWaiting, { search: "tariffs" });
  assert.equal(searched.entries.length, 1);
  const [one] = searched.entries;
  assert.equal(one!.kind, "answer");
  assert.equal(one!.where, "Harbour guide");
  assert.equal(one!.from?.agent, "alphaino");
  assert.equal(one!.from?.model, "claude-opus");
  assert.ok(one!.since);
  assert.equal(one!.read, false);

  await agent(updateEntries, { entries: [{ entry: one!.entry, round: one!.round }], set: { read: true } });
  assert.equal((await agent(listWaiting, { search: "tariffs" })).entries[0]!.read, true);
  assert.equal((await me(listWaiting, { search: "tariffs" })).entries[0]!.read, false);
});

test("inbox.badge counts every row in the waiting list and updates live as items settle", { tags: ["inbox.badge"] }, async () => {
  const { world, me, agent, finish, orbit } = await alone();
  const dueSoon = new Date(world.now + 2 * 24 * HOUR).toISOString().slice(0, 10) as Day;
  const { tasks: [soonTask] } = await me(createTask, { title: "Soon due only", due: dueSoon });
  const { tasks: [submitted] } = await me(createTask, { title: "Needs acceptance", due: null });
  await agent(submitTask, { tasks: [submitted!], report: "Ready" }, { expect: orbit.me.get(tasks, submitted!)!.$.revision });

  const listed = await me(listWaiting, {});
  assert.ok(listed.entries.some(e => e.item === soonTask && e.kind === "due"));
  assert.ok(listed.entries.some(e => e.item === submitted && e.kind === "accept"));
  assert.equal(listed.counts.waiting, listed.entries.length);
  assert.equal((await me(countWaiting, {})).count, 2, "every row in 等你处理 counts, including tasks due soon");

  await finish(submitted!);
  assert.equal((await me(countWaiting, {})).count, 1);
  assert.equal((await me(listWaiting, {})).counts.waiting, 1);

  await finish(soonTask!);
  assert.equal((await me(countWaiting, {})).count, 0);
  assert.equal((await me(listWaiting, {})).counts.waiting, 0);
});

test("inbox.snooze puts an entry off across devices and resurfaces it unread when the snooze time arrives", { tags: ["inbox.snooze"] }, async () => {
  const { world, meet, alice, bob } = await team();
  const { decisions: [key] } = await alice.me(createDecision, { question: "Pier schedule", options: [{ words: "Early" }, { words: "Late" }] });
  const created = alice.orbit.me.get(decisions, key!)!;
  await alice.me(startVote, { decision: key!, review: created.$.revision });
  await meet();

  const [entry] = (await bob.list("waiting")).entries;
  assert.ok(entry);
  const until = new Date(world.now + HOUR).toISOString();
  await bob.me(updateEntries, { entries: [{ entry: entry.entry, round: entry.round }], set: { read: true } });

  const counts: number[] = [];
  const stop = bob.orbit.me.answer(countWaiting, {}, ({ count }) => { counts.push(count); });
  await world.run(world.now + 1000);
  void bob.orbit.me.call(updateEntries, { entries: [{ entry: entry.entry, round: entry.round }], set: { until } });
  await world.run(world.now + 1000);
  assert.equal(counts.at(-1), 0);
  assert.equal(Boolean(bob.orbit.me.get(clock, "clock:inbox")), false);

  await world.run(world.now + 2 * HOUR);
  assert.equal(counts.at(-1), 1);
  stop();
  const back = (await bob.list("waiting")).entries.find(e => e.entry === entry.entry);
  assert.ok(back);
  assert.equal(back.until, null);
  assert.equal(back.read, false);
  await assert.rejects(
    bob.me(updateEntries, { entries: [{ entry: entry.entry, round: entry.round }], set: { until: new Date(world.now - 1).toISOString() } }),
    only("wrong-time"),
  );
});

test("inbox.todo-read marks entries read, unread, and all read without dismissing waiting work", { tags: ["inbox.todo-read"] }, async () => {
  const { me, agent } = await alone();
  const { thread: t1 } = await agent(createComment, { on: { item: note }, text: "First note check" });
  await agent(createComment, { on: { item: note }, text: "Second note check" });

  const initial = (await me(listWaiting, {})).entries;
  assert.equal(initial.length, 2);
  const first = initial.find(e => e.title.includes("First"))!;

  await me(updateEntries, { entries: [{ entry: first.entry, round: first.round }], set: { read: true } });
  const afterRead = (await me(listWaiting, {})).entries;
  assert.equal(afterRead.length, 2, "marking read must not dismiss waiting entry");
  assert.equal(afterRead.find(e => e.entry === first.entry)!.read, true);

  await me(updateEntries, { entries: [{ entry: first.entry, round: first.round }], set: { read: false } });
  assert.equal((await me(listWaiting, {})).entries.find(e => e.entry === first.entry)!.read, false);

  await me(updateEntries, { entries: initial.map(e => ({ entry: e.entry, round: e.round })), set: { read: true } });
  const afterAll = (await me(listWaiting, {})).entries;
  assert.equal(afterAll.length, 2, "marking all read keeps entries waiting");
  assert.ok(afterAll.every(e => e.read === true));

  await agent(replyTo, { thread: t1, text: "New round after readAll" });
  const refreshed = (await me(listWaiting, {})).entries;
  assert.equal(refreshed.find(e => e.entry === first.entry)!.read, false);
});
