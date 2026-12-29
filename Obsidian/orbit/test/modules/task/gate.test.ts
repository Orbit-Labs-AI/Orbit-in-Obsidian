import { test } from "node:test";
import assert from "node:assert/strict";
import { cancelTask, createTask, deleteTask, finishTask, submitTask, taskModule, tasks, updateTask } from "../../../src/contracts/task.ts";
import { authorOf } from "../../../src/shared/author.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { contract, implement, operation, resolveConflict, undo, writes } from "../../../src/kernel/index.ts";
import { Device, detail, docmodel, editor, module, only, two } from "./fixture.ts";

for (const [label, op] of [["finish", finishTask], ["delete", deleteTask]] as const) {
  test(`#1994: even without a prior submission, ${label} needs expect`, async () => {
    const { alice, key } = await two();
    await assert.rejects(alice.me(op, { tasks: [key] }), only("unseen"));
    assert.equal(alice.get(key).status, "todo");
  });
}
test("2b.6: expect for the parent alone cannot judge both records", async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Cover" }] });
  const keys = [...alice.orbit.me.all(tasks)].map(row => row.key);
  await alice.me(submitTask, { tasks: keys });
  await assert.rejects(alice.me(finishTask, { tasks: keys }, { expect: alice.get(key).$.revision }), only("unseen"));
  assert.ok(keys.every(k => alice.get(k).status === "in-review"));
});
test("2a.8: an agent may not overwrite a human edit by omitting expect", async () => {
  const { alice, bob, key, meet } = await two();
  await alice.me(updateTask, { tasks: [key], set: { title: "Human edit" } }); await meet();
  await assert.rejects(bob.agent(updateTask, { tasks: [key], set: { title: "Old draft" } }), only("unseen|changed"));
  assert.equal(bob.get(key).title, "Human edit");
});
for (const status of ["todo", "done"]) for (const who of ["maker", "other"]) {
  test(`2a.1 2b.1: ${who}'s agent cannot delete a person's ${status} task by undoing creation`, async () => {
    const { alice, bob, meet } = await two();
    const { act, out: { tasks: [key] } } = await alice.me(createTask, { title: "Mine", status, editing: "asker" });
    await meet();
    const caller = who === "maker" ? alice : bob, expect = caller.get(key).$.revision;
    await assert.rejects(bob.me(deleteTask, { tasks: [key] }, { expect }), only("not-allowed"));
    await assert.rejects(caller.agent(undo, { act }, { expect }), only("not-allowed|ask-first|person-only|forbidden"));
    await meet(); assert.deepEqual([alice.get(key).status, bob.get(key).status], [status, status]);
  });
}
for (const [human, rival] of [["done", "in-progress"], ["done", "in-review"], ["canceled", "in-review"], ["Human", "Draft"]]) {
  test(`2a.1 2b.1: resolving a conflict cannot replace ${human} with ${rival} without consent`, async () => {
    const { alice, bob, key, meet } = await two(), input = { tasks: [key] };
    const field = human === "Human" ? "title" : "status";
    if (human === "done") await alice.finish([key]);
    else if (human === "canceled") await alice.me(cancelTask, input, { expect: alice.get(key).$.revision });
    else await alice.me(updateTask, { ...input, set: { title: human } });
    await bob.agent(rival === "in-review" ? submitTask : updateTask, { ...input, ...(field === "title" ? { set: { title: rival } } : rival === "in-progress" ? { status: rival } : {}) }, { expect: bob.get(key).$.revision });
    await meet();
    const alt = bob.open(key).find((item: any) => item.field === field && item.value === rival);
    assert.equal(bob.get(key)[field], human); assert.ok(alt);
    await assert.rejects(bob.agent(resolveConflict, { of: tasks.id, key, field, take: alt.wrote.act }, { expect: bob.get(key).$.revision }), only("person-only|ask-first|not-allowed|forbidden"));
    await meet(); assert.deepEqual([alice.get(key)[field], bob.get(key)[field]], [human, human]);
  });
}
test("2b.1: resolving deleted-unseen as delete requires the same consent as deletion", async () => {
  const { alice, bob, key, meet } = await two();
  await alice.me(deleteTask, { tasks: [key] }, { expect: alice.get(key).$.revision });
  await bob.me(updateTask, { tasks: [key], set: { title: "Correction" } });
  await meet();
  assert.ok(bob.open(key).some(o => o.is === "deleted-unseen"));
  await assert.rejects(bob.agent(resolveConflict, { of: tasks.id, key, take: "delete" }, { expect: bob.get(key).$.revision }), only("person-only|ask-first|not-allowed|forbidden"));
  assert.equal(bob.get(key).title, "Correction");
});
test("2a.1: agent undo of a human send-back must not reveal a concurrent acceptance", async () => {
  const { alice, bob, key, meet } = await two(), input = { tasks: [key] };
  await bob.me(submitTask, input); await meet();
  await alice.finish([key]);
  for (const title of ["a", "b", "c"]) await bob.me(createTask, { title });
  const { act } = await bob.me(updateTask, { ...input, status: "in-progress" }); await meet();
  assert.equal(bob.get(key).status, "in-progress");
  await assert.rejects(bob.agent(undo, { act }, { expect: bob.get(key).$.revision }), only("person-only|ask-first|not-allowed|forbidden"));
  await meet(); assert.equal(alice.get(key).status, "in-progress");
});
test("2b.7: replacing the same value written twice requires no conflict choice", async () => {
  const { alice, bob, key, meet } = await two();
  for (const one of [alice, bob]) await one.me(updateTask, { tasks: [key], set: { title: "Z" } });
  await meet();
  assert.deepEqual(alice.open(key), []);
  await alice.me(updateTask, { tasks: [key], set: { title: "A" } });
  assert.equal(alice.get(key).title, "A");
});

for (const [id, from, to] of [
  ["task.update", "todo", "in-progress"], ["task.update", "done", "in-progress"], ["task.update", "done", "todo"],
  ["task.submit", "done", "in-review"], ["task.hand-in", "todo", "done"], ["task.update", "todo", "done"],
  ["task.hand-in", "done", "todo"], ["task.cancel", "done", "canceled"], ["task.reopen", "done", "todo"],
] as const) test(`2a.1 2b.1 #1949: sealed old ${id}, ${from} to ${to}, displayed with the actual agent`, async () => {
  const legacy = operation({ ...updateTask, id, replaces: [], writes: [writes(tasks, { fields: ["status"] })] });
  const spec = contract({ id: "task", name: taskModule.name, what: taskModule.what, collections: [tasks], operations: { legacy } });
  const old = { of: spec, load: async () => ({ default: implement(spec, () => ({ operations: {
    legacy(tx: any, { tasks: ids }: any) { tx.change(tasks, ids[0], { status: to }); return { tasks: ids }; },
  } })) }) };
  const world = new World(41), hub = new Hub(world);
  const a = new Device(world, [module, detail, editor, docmodel], "gh-alice"), b = new Device(world, [old], "gh-bob");
  const meet = async () => { for (let n = 0; n < 2; n++) for (const device of [a, b]) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  for (const device of [a, b]) { await device.open(); await world.finish(device.orbit.part("task").start()); }
  const key = (await world.finish(a.orbit.me.call(module.of.operations.createTask, { title: "Old and new" }))).out.tasks[0]!;
  if (from === "done") await world.finish(a.orbit.me.call(module.of.operations.finishTask, { tasks: [key] }, { press: a.orbit.press(), expect: a.orbit.me.get(tasks, key)!.$.revision }));
  await meet();
  const agent = b.orbit.as({ person: b.person, agent: { id: "alphaino" } }, "agent");
  await world.finish(agent.call(legacy, { tasks: [key] }, { expect: b.orbit.me.get(tasks, key)!.$.revision }));
  assert.equal(b.orbit.me.get(tasks, key)!.status, to);
  await meet();
  assert.deepEqual([a.orbit.me.get(tasks, key)!.status, authorOf(a.orbit.me.wrote(tasks, key, "status"))?.agent?.id], [to, "alphaino"]);
  for (const device of [a, b]) await device.close();
});

test("undo cannot bypass the current editing policy or delete a task made by someone else", { skip: "Team release requires the access guard for undo and conflict resolution" }, async () => {
  const { alice, bob, key, meet } = await two({ editing: "asker" });
  const { act } = await alice.me(updateTask, { tasks: [key], set: { title: "New words" } });
  await meet();
  const undoByBob = (act: string) => bob.me(undo, { act }, { expect: bob.get(key).$.revision, press: bob.orbit.press() });
  await assert.rejects(undoByBob(act), only("not-allowed|forbidden"));
  assert.equal(bob.get(key).title, "New words");
  await alice.me(undo, { act }, { press: alice.orbit.press() });
  await meet();
  const { out: { tasks: [other] }, act: create } = await alice.me(createTask, { title: "Another" });
  await meet();
  await assert.rejects(bob.me(undo, { act: create }, { expect: bob.get(other).$.revision, press: bob.orbit.press() }), only("not-allowed|forbidden"));
  assert.equal(bob.get(other).title, "Another");
});

test("work-13: undo cannot restore an open subtask below a finished parent", { skip: "Awaits module access registering mayChangeTask via access.record-rules (finding work-13, #4310)" }, async () => {
  const { alice, bob, key: parent, meet } = await two();
  const child = (await alice.me(createTask, { title: "Child", parent })).out.tasks[0]!;
  await meet();
  const { act } = await alice.me(deleteTask, { tasks: [child] }, { expect: alice.get(child).$.revision });
  await meet();
  await bob.me(finishTask, { tasks: [parent] }, { expect: bob.get(parent).$.revision, press: bob.orbit.press() });
  await meet();
  await assert.rejects(alice.me(undo, { act: act! }, { press: alice.orbit.press() }), only("parent-closed"));
  assert.equal(alice.orbit.me.fate(tasks, child), "deleted");
});
