import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  comments, createComment, deleteComment, deleteThread, getThread, itemRules, listThreads, replyTo,
  resolveThread, restoreComment, restoreThread, threads, type ItemRule,
} from "../../../src/contracts/comment.ts";
import { createTask, deleteTask, tasks } from "../../../src/contracts/task.ts";
import { contract, give, implement, resolveConflict, undo, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device } from "../../kit/world/world.ts";
import { Clock, desk } from "../decision/fixture.ts";

const tags = ["comment.in-item", "comment.agent-read"];
const missing = { code: "missing" };

async function workspace(t: TestContext, more: Module[] = [], solo = false) {
  const world = new Clock(29);
  const device = new Device(world, [...modules, ...more], solo ? "me" : "ann");
  const setup = device.setup.bind(device);
  if (!solo) device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Press" } });
  await device.open();
  t.after(() => device.close());
  const start = (name: string) => world.finish(device.orbit.part(name).start());
  await start("access");
  for (const m of more) await start(m.of.id);
  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(device.orbit.me.call(op, input, { press: device.orbit.press(), ...options }));
  const task = async () => (await call(createTask, { title: "Print proofs" })).out.tasks[0]!;
  return { world, device, call, task, start };
}

test("a second team member replies on a shared task and cannot add or change words after withdrawal", { tags }, async t => {
  const { a, b, meet } = await desk();
  t.after(async () => { await a.device.close(); await b.device.close(); });
  const item = (await a.call(createTask, { title: "Print" })).out.tasks[0]!;
  const { thread, comment } = (await a.call(createComment, { on: { item }, text: "Which stock?" })).out;
  await meet();
  const reply = await b.call(replyTo, { thread, after: comment, text: "Linen" });
  await meet();
  assert.deepEqual((await a.call(getThread, { thread })).out.comments.map(c => c.text), ["Which stock?", "Linen"]);
  await a.call(deleteTask, { tasks: [item] }, { expect: a.me.get(tasks, item)!.$.revision });
  await meet();
  await assert.rejects(b.call(replyTo, { thread, text: "Again" }), { code: "deleted" });
  await assert.rejects(b.call(undo, { act: reply.act! }), { code: "deleted" });
  assert.equal(b.me.get(comments, reply.out.comment)?.said.text, "Linen");
});

test("solo task comments still allow a local agent reply and undo; private and earlier tasks stay read-only", { tags }, async t => {
  const { device, world, task, call } = await workspace(t, [], true);
  const { me, store } = device.orbit, item = await task();
  const first = await call(createComment, { on: { item }, text: "One" });
  const agent = device.orbit.as({ person: me.me, agent: { id: "alphaino" } }, "agent");
  const next = await world.finish(agent.call(replyTo, { thread: first.out.thread, after: first.out.comment, text: "Two" }));
  assert.equal(me.get(comments, next.out.comment)?.$.made.by?.agent?.id, "alphaino");
  await call(undo, { act: next.act! });
  const read = (await call(getThread, { thread: first.out.thread })).out;
  assert.deepEqual(read.comments.filter(c => c.is === "here").map(c => c.text), ["One"]);
  assert.ok(!JSON.stringify(read).includes('"Two"'));
  const set = { title: "Other print", status: "todo", priority: "none", rank: "m", archived: false, editing: "asker" };
  const sum = await store.hash(["old.md", null, null, null, set]);
  for (const secret of [false, true]) {
    const item = secret ? "task:private001" : "task:earlier001";
    const old = { from: "dev23", place: "old.md", sum } as const;
    await world.finish(store.commit({ by: me.by, via: "test", op: "task.import", do: [
      { in: tasks.id, id: item, made: true, set, seen: [], ...secret ? {} : { old } },
    ] }, me.signal, undefined, secret));
    await assert.rejects(call(createComment, { on: { item }, text: "No" }), { code: "closed" });
    if (secret) {
      const add = () => world.finish(agent.call(createComment, { on: { item }, text: "No" }));
      await assert.rejects(add(), missing);
      await call(deleteTask, { tasks: [item] }, { expect: me.get(tasks, item)!.$.revision });
      await assert.rejects(call(createComment, { on: { item }, text: "No" }), { code: "deleted" });
      await assert.rejects(add(), missing);
    }
  }
  assert.equal([...me.all(threads)].length, 1);
});

test("an unowned item fails closed even if synced comments remain and their keys are known", { tags }, async t => {
  const { device, world, call } = await workspace(t);
  const { me, store } = device.orbit;
  const item = "absent:print001", thread = "thread:relic001", comment = "comment:relic001";
  await assert.rejects(call(createComment, { on: { item }, text: "No" }), missing);
  await world.finish(store.commit({ by: me.by, via: "test", op: createComment.id, do: [
    { in: threads.id, id: thread, made: true, set: { on: item, anchors: [], last: comment }, seen: [] },
    { in: comments.id, id: comment, made: true, set: { thread, after: null, said: { text: "Hidden words", names: [] } }, seen: [] },
  ] }, me.signal));
  assert.equal(me.get(comments, comment)?.said.text, "Hidden words");
  assert.equal((await call(listThreads, { on: [item] })).out.all, 0);
  await assert.rejects(call(getThread, { thread }), missing);
  await assert.rejects(call(replyTo, { thread, text: "No" }), missing);
  await assert.rejects(call(createComment, { on: { item: "task:nosuch001" }, text: "No" }), missing);
});

async function restricted(t: TestContext) {
  const hidden = new Set<string>();
  const of = contract({ id: "policy", name: { en: "Policy", zh: "权限" }, guards: true, reads: [tasks] });
  const policy: Module = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: (by, collection, key) => collection !== tasks || !hidden.has(key) || !by.agent && by.person === "ann",
    may: () => ({ yes: true }),
  } })) }) };
  const { device, world, call, task } = await workspace(t, [policy]);
  const item = await task(), { me } = device.orbit;
  const agent = device.orbit.as({ person: me.me, agent: { id: "alphaino" } }, "agent");
  const { thread, comment } = (await world.finish(agent.call(createComment, { on: { item }, text: "Private proof" }))).out;
  const hide = () => hidden.add(item);
  return { device, world, item, me, call, agent, thread, comment, hide };
}

test("hidden team tasks disappear from both read operations and cannot receive new agent words", { tags }, async t => {
  const { device, world, item, call, agent, thread, hide } = await restricted(t);
  assert.equal((await world.finish(agent.call(getThread, { thread }))).out.comments[0]!.text, "Private proof");
  hide();
  for (const actor of [agent, device.orbit.as({ person: "bob" }, "window")]) {
    assert.equal((await world.finish(actor.call(listThreads, { on: [item] }))).out.all, 0);
    assert.equal((await world.finish(actor.call(listThreads, { words: "Private proof" }))).out.all, 0);
    await assert.rejects(world.finish(actor.call(getThread, { thread })), missing);
    await assert.rejects(world.finish(actor.call(replyTo, { thread, text: "No" })), missing);
  }
  assert.equal((await call(getThread, { thread })).out.comments.length, 1);
});

test("conflict choices use the agent's view of the parent task rather than the local person's", { tags }, async t => {
  const { world, me, agent, thread, comment, hide } = await restricted(t);
  const before = me.get(comments, comment)!.$.revision;
  hide();
  await assert.rejects(world.finish(agent.call(getThread, { thread })), missing);
  const outcome = await world.finish(agent.call(resolveConflict, { of: comments.id, key: comment, field: "said", take: "shown" },
    { expect: before, dry: true })).then(
      preview => JSON.stringify(preview.would).includes("Private proof") ? "returned hidden comment text" : "allowed",
      error => error.code,
    );
  assert.equal(outcome, "missing");
  assert.equal(me.get(comments, comment)!.$.revision, before);
});

test("a conflict choice right after restart can load the still-enabled task owner without opening the task first", { tags }, async t => {
  const { device, task, call, start } = await workspace(t);
  const item = await task();
  const { comment } = (await call(createComment, { on: { item }, text: "One proof" })).out;
  await device.close();
  await device.open();
  await start("access");
  await start("comment");
  const before = device.orbit.me.get(comments, comment)!.$.revision;
  const choice = await call(resolveConflict, { of: comments.id, key: comment, field: "said", take: "shown" }, { expect: before });
  assert.ok(choice.act);
});

async function changing(t: TestContext) {
  let calls = 0, withdraw = Infinity;
  const of = contract({ id: "topics", name: { en: "Topics", zh: "话题" },
    gives: [give(itemRules, { id: "topics.talk", feature: "comment.in-item", data: { kind: "topic" } })] });
  const rule: ItemRule = { of: () => ++calls >= withdraw ? { is: "missing" } : { is: "open", private: false } };
  const owner: Module = { of, load: async () => ({ default: implement(of, () => ({ gives: { "topics.talk": rule } })) }) };
  const h = await workspace(t, [owner]);
  const first = await h.call(createComment, { on: { item: "topic:print001" }, text: "Proof" });
  async function withdrawn(doIt: () => Promise<unknown>, at = 2) {
    calls = 0;
    withdraw = at;
    await assert.rejects(doIt(), missing);
    assert.equal(calls, at);
    withdraw = Infinity;
  }
  return { ...h, first, withdrawn };
}

test("withdrawal after look stops reply, resolve, undo, deletion and restoration inside the act", { tags }, async t => {
  const { first, call, device, withdrawn } = await changing(t);
  const { me } = device.orbit, { comment, thread } = first.out;
  const revision = () => ({ expect: device.orbit.store.lookUp.get(threads, thread)!.$.revision });
  await withdrawn(() => call(replyTo, { thread, text: "No" }));
  await withdrawn(() => call(resolveThread, { thread }, revision()));
  await withdrawn(() => call(undo, { act: first.act! }));
  const both = () => ({ expect: [me.get(comments, comment)!.$.revision, me.get(threads, thread)!.$.revision] });
  await withdrawn(() => call(deleteComment, { comment }, both()));
  await withdrawn(() => call(deleteThread, { thread }, revision()));
  assert.equal(me.get(comments, comment)?.said.text, "Proof");
  assert.ok(!me.get(threads, thread)?.resolved);
  await call(deleteThread, { thread }, revision());
  await withdrawn(() => call(restoreThread, { thread }, revision()));
  await call(restoreThread, { thread }, revision());
  await call(deleteComment, { comment }, both());
  const deleted = device.orbit.store.lookUp.deleted(comments, comment)!;
  await withdrawn(() => call(restoreComment, { comment }, { expect: deleted.$.revision }));
  assert.equal(me.fate(comments, comment), "deleted");
});

test("the access guard rejects a reaction choice when the item owner withdraws it", { tags }, async t => {
  const { first, world, call, device, withdrawn } = await changing(t);
  const { me, store } = device.orbit, { comment } = first.out;
  await world.finish(store.commit({ by: me.by, via: "test", op: "comment.react", do: [
    { in: comments.id, id: comment, set: { ["reactions/" + me.me]: "like" }, seen: [] },
  ] }, me.signal));
  const before = me.get(comments, comment)!.$.revision;
  await withdrawn(() => call(resolveConflict, { of: comments.id, key: comment, member: me.me, field: "reactions", take: "shown" }, { expect: before }), 1);
  assert.equal(me.get(comments, comment)!.$.revision, before);
});
