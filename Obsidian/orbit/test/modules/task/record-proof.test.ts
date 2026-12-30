import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { identityReads, type IdentityReads, type Wrote } from "../../../src/contracts/identity.ts";
import { listChanges } from "../../../src/contracts/detail.ts";
import { listBoard } from "../../../src/contracts/board.ts";
import { listWaiting } from "../../../src/contracts/inbox.ts";
import { listReminders } from "../../../src/contracts/calendar.ts";
import { localDay, addDays } from "../../../src/shared/day.ts";
import { createTask, deleteTask, getTask, listDeleted, listTasks, nameOfAssignee, submitTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { listedPair } from "../delivery/pair.ts";
import { contract, give, implement, type Day, type Module } from "../../../src/kernel/index.ts";
import { needsUnprovenSign, proofStandIn, type ProofStandInAnswer } from "../../../src/shared/record-proof.ts";
import { recordProofOf } from "../../../src/shared/record-credit.ts";
import { Device, only, taskModules } from "./fixture.ts";

const names = new Map([["gh-alice", "Alice"], ["gh-bob", "Bob"], ["alphaino", "AlphainO"]]);

function proofIdentity(me: string, answer: (wrote: Wrote) => ProofStandInAnswer | undefined): Module {
  const of = contract({
    id: "identity", name: { zh: "身份", en: "Identity" }, points: [identityReads],
    gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
  });
  const proof = proofStandIn(answer);
  const byline: IdentityReads["byline"] = ({ by }) => {
    const person = by?.person ?? null, you = person === me && !by?.agent;
    return { you, name: person === me ? "" : names.get(person ?? "") ?? "", person, agent: by?.agent ? { name: names.get(by.agent.id) ?? "", model: null, mine: person === me } : null, sure: "known" };
  };
  return {
    of, load: async () => ({
      default: implement(of, () => ({
        gives: { "identity.reads": { author: (input: Wrote) => input.by?.person ?? null, byline, mine: () => [me], localAgents: () => [], proof } as unknown as IdentityReads },
      })),
    }),
  };
}

async function pair() {
  const world = new World(37), hub = new Hub(world), rule: { answer: (wrote: Wrote) => ProofStandInAnswer | undefined } = { answer: () => undefined };
  const make = async (name: string) => {
    const device = new Device(world, [...taskModules, proofIdentity(name, wrote => rule.answer(wrote))], name, { privacy: { tell() {} } });
    await device.open();
    await world.finish(device.orbit.part("task").start());
    const { orbit } = device, run = (who: ReturnType<typeof device.orbit.as>) => async (operation: any, input: any, options: any = {}): Promise<any> => world.finish(who.call(operation, input, options));
    return { device, orbit, me: run(orbit.me), as: (by: { person: string; agent?: { id: string } }, via: "window" | "agent") => run(orbit.as(by, via)) };
  };
  const devices = [await make("gh-alice"), await make("gh-bob")];
  const meet = async () => {
    for (let round = 0; round < 2; round++) for (const one of devices) {
      await world.finish(hub.meet(one.device, "git"));
      await world.run();
    }
  };
  return { world, devices, alice: devices[0]!, bob: devices[1]!, meet, rule };
}

const proofFor = (rule: { answer: (wrote: Wrote) => ProofStandInAnswer | undefined }) => ({ proof: proofStandIn(wrote => rule.answer(wrote)) });

test("a listed assignee can submit once confirmed by the assigner; both names count once", { tags: ["task.permission", "task.acceptance"] }, async t => {
  const { writer, phone, key } = await listedPair(t, true);
  const day = localDay(writer.clock.now()) as Day;
  const make = async (people: string[]) => (await writer.press(createTask, {
    title: "Proofread", due: addDays(day, 1) as Day, editing: "asker", assignees: people.map(person => ({ to: "person" as const, person })),
  })).tasks[0] as TaskKey;
  const task = await make([key]), both = await make([key, phone.person]);
  const names = async (task: TaskKey) => (await phone.orbit.me.call(getTask, { task })).out.assignees.rows.map(a => a.person);
  await phone.copy(writer);
  const mine = async () => (await phone.orbit.me.call(listBoard, { of: "task", start: "mine" })).out.rows.some(row => row.kind === "item" && row.id === task);
  deepStrictEqual(await names(task), [key]);
  strictEqual(await mine(), false);
  const submit = () => phone.press(submitTask, { tasks: [task], report: "Checked" });
  await rejects(submit, { code: "not-allowed" });
  await writer.trust(phone, key);
  await phone.copy(writer);
  deepStrictEqual(await names(task), [phone.person]);
  deepStrictEqual(await names(both), [phone.person]);
  strictEqual(await mine(), true);
  const filtered = await phone.orbit.me.call(listBoard, { of: "task", start: "all", view: { filters: { assignees: [phone.person] } } });
  ok(filtered.out.rows.some(row => row.kind === "item" && row.id === task));
  ok((await phone.orbit.me.call(listReminders, { day })).out.reminders.some(r => r.item === task));
  ok((await phone.orbit.me.call(listWaiting, {})).out.entries.some(e => e.item === task));
  await submit();
  await writer.copy(phone);
  strictEqual((await writer.orbit.me.call(getTask, { task })).out.said?.words, "Checked");
});

test("a proven task keeps its author, acceptor and status report", async () => {
  const { alice, bob, meet, rule, world } = await pair();
  const key = (await alice.me(createTask, { title: "Print the book", assignees: [{ to: "person", person: "gh-bob" }] })).out.tasks[0] as TaskKey;
  await meet();
  await bob.me(submitTask, { tasks: [key], report: "Typeset and checked" });
  await meet();
  const profile = (await alice.me(getTask, { task: key })).out;
  deepStrictEqual([profile.fields?.title, profile.people?.askedBy, profile.people?.acceptor, profile.said?.by], ["Print the book", "gh-alice", "gh-alice", { person: "gh-bob", agent: null }]);
  strictEqual(profile.said?.words, "Typeset and checked");
  const look = alice.orbit.stay(alice.orbit.me, new AbortController().signal);
  const row = alice.orbit.me.get(tasks, key)!;
  strictEqual(recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) }).state, "proven");
  await world.run();
  deepStrictEqual((await alice.me(listTasks, {})).out.tasks.map((one: { key: string }) => one.key), [key]);
});

test("an unsigned forged task stays readable and credits neither the colleague nor his agent", async () => {
  const { alice, bob, meet, rule } = await pair();
  const forged = bob.as({ person: "gh-alice" }, "window");
  const made = await forged(createTask, { title: "Forged plea", editing: "asker", assignees: [{ to: "person", person: "gh-alice" }] });
  const key = made.out.tasks[0] as TaskKey;
  const created = bob.orbit.me.get(tasks, key)!;
  const unproven = new Set([created.$.made.act]);
  rule.answer = wrote => unproven.has(wrote.act ?? "") ? { state: "unproven", why: "unsigned" } : undefined;
  await meet();
  const profile = (await bob.me(getTask, { task: key })).out;
  strictEqual(profile.fields?.title, "Forged plea");
  strictEqual(profile.fields?.description, "");
  deepStrictEqual([profile.people, profile.assignees.rows, profile.said], [null, [], null]);
  const look = bob.orbit.stay(bob.orbit.me, new AbortController().signal);
  const proof = recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([proof.state, proof.why, needsUnprovenSign(proof)], ["unproven", "unsigned", true]);
  ok((await bob.me(listTasks, {})).out.tasks.some((one: { key: string }) => one.key === key));
  ok((await alice.me(listTasks, {})).out.tasks.some((one: { key: string }) => one.key === key));
  await rejects(alice.me(updateTask, { tasks: [key], set: { title: "Mine now" } }), only("not-allowed"));
});

test("#26662 a forged bad-signature act naming a confirmed colleague cannot impersonate task roles or rights", async () => {
  const { alice, bob, meet, rule, world } = await pair();
  const key = (await alice.me(createTask, { title: "Real work", editing: "asker" })).out.tasks[0] as TaskKey;
  await meet();
  const forged = await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateTask.id,
    do: [bob.orbit.store.table(tasks).change(key, {
      askedBy: "gh-bob", acceptor: "gh-bob", editing: "asker", assignees: { add: [{ to: "person", person: "gh-bob" }] },
    })],
  }));
  rule.answer = wrote => wrote.act === forged.act ? { state: "unproven", why: "mismatch" } : undefined;
  await meet();
  const profile = (await alice.me(getTask, { task: key })).out;
  deepStrictEqual([profile.people?.askedBy ?? null, profile.people?.acceptor ?? null, profile.assignees.rows], [null, "gh-alice", []]);
  const look = alice.orbit.stay(alice.orbit.me, new AbortController().signal);
  const proof = recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([proof.state, proof.why, needsUnprovenSign(proof)], ["unproven", "mismatch", true]);
  await rejects(bob.me(updateTask, { tasks: [key], set: { title: "Hijacked" } }), only("not-allowed"));
  const history = (await alice.me(listChanges, { item: key })).out.changes as readonly { readonly act: string; readonly by: unknown }[];
  strictEqual(history.find(one => one.act === forged.act)?.by ?? null, null);
});

test("an unsigned field edit on an already-proven task makes the weakest state unproven while keeping the words", async () => {
  const { alice, bob, meet, rule, world } = await pair();
  const key = (await alice.me(createTask, { title: "Original title" })).out.tasks[0] as TaskKey;
  await meet();
  const table = bob.orbit.store.table(tasks);
  const committed = await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateTask.id,
    do: [table.change(key, { title: "Edited without a signature" })],
  }));
  rule.answer = wrote => wrote.act === committed.act ? { state: "unproven", why: "unsigned" } : undefined;
  await meet();
  const row = alice.orbit.me.get(tasks, key)!;
  strictEqual(row.title, "Edited without a signature");
  strictEqual((await alice.me(getTask, { task: key })).out.fields?.title, "Edited without a signature");
  const look = alice.orbit.stay(alice.orbit.me, new AbortController().signal);
  const proof = recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([proof.state, proof.why], ["unproven", "unsigned"]);
});

test("an unconfirmed device is reported unknown with its signer", async () => {
  const { alice, bob, meet, rule } = await pair();
  const key = (await bob.as({ person: "gh-alice" }, "window")(createTask, { title: "From a new phone" })).out.tasks[0] as TaskKey;
  const act = bob.orbit.me.get(tasks, key)!.$.made.act;
  const signer = "K".repeat(43);
  rule.answer = wrote => wrote.act === act ? { state: "unknown", why: "device", signer } : undefined;
  await meet();
  const look = alice.orbit.stay(alice.orbit.me, new AbortController().signal);
  const proof = recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([proof.state, proof.why, proof.signer, needsUnprovenSign(proof)], ["unknown", "device", signer, true]);
  deepStrictEqual((await alice.me(getTask, { task: key })).out.people, null);
});

test("pre-team and earlier-Orbit tasks stay quiet in lists and do not credit a colleague", async () => {
  const { alice, meet, rule, world } = await pair();
  const key = (await alice.me(createTask, { title: "Before the team" })).out.tasks[0] as TaskKey;
  const act = alice.orbit.me.get(tasks, key)!.$.made.act;
  rule.answer = wrote => wrote.act === act ? { state: "proven", why: "before-team", person: "gh-alice" } : undefined;
  await meet();
  const look = alice.orbit.stay(alice.orbit.me, new AbortController().signal);
  const before = recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([before.state, before.why, needsUnprovenSign(before)], ["proven", "before-team", false]);
  strictEqual((await alice.me(getTask, { task: key })).out.people?.askedBy, "gh-alice");

  const oldKey = "task:old-imported" as TaskKey;
  const set = { title: "Earlier Orbit", status: "todo", priority: "none", rank: "m", archived: false, askedBy: "gh-alice" };
  const sum = await alice.orbit.store.hash(["old.md", "2026-09-01T10:00:00.000Z", { person: "gh-alice" }, null, set]);
  rule.answer = (wrote: Wrote) => wrote.old ? { state: "unproven", why: "old" } : undefined;
  await world.finish(alice.orbit.store.commit({
    by: { person: "gh-alice" }, via: "window", op: "task.import",
    do: [{ in: tasks.id, id: oldKey, made: true, seen: [], set, old: { from: "dev23", place: "old.md", at: "2026-09-01T10:00:00.000Z", by: { person: "gh-alice" }, sum } }],
  }));
  await meet();
  const old = recordProofOf(alice.orbit.stay(alice.orbit.me, new AbortController().signal), tasks, oldKey, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([old.state, old.why, needsUnprovenSign(old)], ["unproven", "old", false]);
  strictEqual((await alice.me(getTask, { task: oldKey })).out.people?.askedBy, "gh-alice");
});

test("solo and private tasks are always proven and carry no mark", async () => {
  const { alice, rule, world } = await pair();
  const solo = new Device(world, [...taskModules, proofIdentity("ada", () => ({ state: "unproven", why: "unsigned" }))], "ada");
  await solo.open();
  await world.finish(solo.orbit.part("task").start());
  const personal = (await world.finish(solo.orbit.me.call(createTask, { title: "Alone" }))).out.tasks[0] as TaskKey;
  const soloLook = solo.orbit.stay(solo.orbit.me, new AbortController().signal);
  const soloProof = recordProofOf(soloLook, tasks, personal, { workspace: "solo", identity: proofFor(rule) });
  deepStrictEqual([soloProof.state, needsUnprovenSign(soloProof)], ["proven", false]);
  rule.answer = () => ({ state: "unproven", why: "unsigned" });
  const key = (await alice.me(createTask, { title: "Only for me", private: true })).out.tasks[0] as TaskKey;
  const look = alice.orbit.stay(alice.orbit.me, new AbortController().signal);
  const proof = recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([proof.state, needsUnprovenSign(proof)], ["proven", false]);
});

test("own-device writes keep edit and delete rights while an unproven foreign name wins none", async () => {
  const { alice, bob, meet, rule, world } = await pair();
  const key = (await alice.me(createTask, { title: "My own work", editing: "asker", assignees: [{ to: "person", person: "gh-alice" }] })).out.tasks[0] as TaskKey;
  await alice.me(updateTask, { tasks: [key], set: { title: "Still mine" } });
  strictEqual(alice.orbit.me.get(tasks, key)!.title, "Still mine");
  await meet();

  const forgedAssignee = { to: "person" as const, person: "gh-bob" };
  const table = bob.orbit.store.table(tasks);
  const commit = await world.finish(bob.orbit.store.commit({
    by: { person: "gh-alice" }, via: "window", op: updateTask.id,
    do: [table.change(key, { assignees: { add: [forgedAssignee] } })],
  }));
  rule.answer = wrote => forgedAssignee && wrote.act === commit.act ? { state: "unproven", why: "unsigned" } : undefined;
  await meet();
  await rejects(bob.me(updateTask, { tasks: [key], set: { title: "Hacked" } }), only("not-allowed"));
  const look = alice.orbit.stay(alice.orbit.me, new AbortController().signal);
  const proof = recordProofOf(look, tasks, key, { workspace: "team", identity: proofFor(rule) });
  deepStrictEqual([proof.state, proof.why], ["unproven", "unsigned"]);
  await alice.me(updateTask, { tasks: [key], set: { title: "Own-device edit stays allowed" } });
  strictEqual(alice.orbit.me.get(tasks, key)!.title, "Own-device edit stays allowed");
  await alice.me(deleteTask, { tasks: [key] }, { expect: [alice.orbit.me.get(tasks, key)!.$.revision] });
  strictEqual(alice.orbit.me.fate(tasks, key), "deleted");
});

test("an unproven status report and deletion stay readable without crediting the colleague and a signed old record keeps its migrated roles", async () => {
  const { alice, bob, meet, rule, world } = await pair();
  const key = (await alice.me(createTask, { title: "Hand me over", assignees: [{ to: "person", person: "gh-bob" }] })).out.tasks[0] as TaskKey;
  await meet();
  const bobAgent = bob.as({ person: "gh-bob", agent: { id: "alphaino" } }, "agent");
  const seenBefore = (await bobAgent(getTask, { task: key })).out;
  const submitted = await bobAgent(submitTask, { tasks: [key], report: "Done by Bob" }, { expect: [seenBefore.revision] });
  rule.answer = wrote => wrote.act === submitted.act ? { state: "unproven", why: "unsigned" } : undefined;
  await meet();
  const said = (await alice.me(getTask, { task: key })).out.said;
  deepStrictEqual([said?.by, said?.words], [null, "Done by Bob"]);
  const gone = (await bob.me(createTask, { title: "Bob's own" })).out.tasks[0] as TaskKey;
  await meet();
  const deleted = await bob.me(deleteTask, { tasks: [gone] }, { expect: [bob.orbit.me.get(tasks, gone)!.$.revision] });
  rule.answer = wrote => wrote.act === deleted.act ? { state: "unproven", why: "unsigned" } : undefined;
  await meet();
  const trash = (await alice.me(listDeleted, {})).out.tasks.find((one: { key: string }) => one.key === gone)!;
  deepStrictEqual([trash.title, trash.by], ["Bob's own", null]);

  const oldKey = "task:old-team-owned" as TaskKey;
  const bobAs = { to: "person" as const, person: "gh-bob" };
  const set = { title: "Old team work", status: "todo", priority: "high", rank: "m", archived: false, askedBy: "gh-alice", editing: "participants", [`assignees/${nameOfAssignee(bobAs)}`]: bobAs };
  const sum = await alice.orbit.store.hash(["old.md", "2026-09-01T10:00:00.000Z", { person: "gh-alice" }, null, set]);
  rule.answer = (wrote: Wrote) => wrote.old ? { state: "unproven", why: "old" } : undefined;
  await world.finish(alice.orbit.store.commit({
    by: { person: "gh-alice" }, via: "window", op: "task.import",
    do: [{ in: tasks.id, id: oldKey, made: true, seen: [], set, old: { from: "dev23", place: "old.md", at: "2026-09-01T10:00:00.000Z", by: { person: "gh-alice" }, sum } }],
  }));
  await meet();
  await alice.me(updateTask, { tasks: [oldKey], set: { title: "Migrated edit allowed" } });
  strictEqual(alice.orbit.me.get(tasks, oldKey)!.title, "Migrated edit allowed");
  await bob.me(updateTask, { tasks: [oldKey], set: { title: "Assigned member may edit" } });
  strictEqual(bob.orbit.me.get(tasks, oldKey)!.title, "Assigned member may edit");
  const dan = (operation: any, input: any) => world.finish(alice.orbit.as({ person: "gh-dan" }, "window").call(operation, input));
  await rejects(dan(updateTask, { tasks: [oldKey], set: { title: "Dan may not" } }), only("not-allowed"));
  rule.answer = (wrote: Wrote) => wrote.old ? { state: "unproven", why: "unsigned" } : undefined;
  await rejects(alice.me(updateTask, { tasks: [oldKey], set: { title: "Forged old may not" } }), only("not-allowed"));
});

test("a team that came from dev.23 reads who deleted a task; a forged import names nobody", async () => {
  const { alice, bob, meet, rule, world } = await pair();
  const key = "task:old-deleted" as TaskKey, at = "2026-09-01T10:00:00.000Z", by = { person: "gh-bob" };
  const old = { from: "dev23", place: "gone.md", at, by };
  const set = { title: "Old and gone", status: "todo", priority: "none", rank: "m", archived: false };
  const first = await world.finish(alice.orbit.store.commit({ by: { person: "gh-alice" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, made: true, seen: [], set, old: { ...old, sum: await alice.orbit.store.hash(["gone.md", at, by, null, set]) } }] }));
  await world.finish(alice.orbit.store.commit({ by: { person: "gh-alice" }, via: "window", op: "task.import", do: [{ in: tasks.id, id: key, seen: [first.act], set: { $gone: true }, for: { $gone: { "*": [first.act] } }, old: { ...old, sum: await alice.orbit.store.hash(["gone.md", at, by, null, null]) } }] }));
  await meet();
  for (const [why, author] of [["old", { person: "gh-bob", agent: null }], ["unsigned", null]] as const) {
    rule.answer = wrote => wrote.old ? { state: "unproven", why } : undefined;
    for (const reader of [alice, bob]) {
      const row = (await reader.me(listDeleted, {})).out.tasks.find((one: { key: string }) => one.key === key);
      deepStrictEqual([row?.title, row?.by, row?.at], ["Old and gone", author, at]);
    }
  }
});
