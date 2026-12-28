import { test } from "node:test";
import assert from "node:assert/strict";
import type { Task, TaskKey } from "../../../src/contracts/task.ts";
import {
  archiveTask, assignTask, cancelTask, createTask, deleteTask, finishSeen, finishTask, moveTask, reopenTask,
  restoreTask, setAcceptor, splitTask, submitTask, tasks, updateTask,
} from "../../../src/contracts/task.ts";
import { helper, judged, only, two } from "./fixture.ts";

const one = (key: TaskKey) => ({ tasks: [key] });
const saw = (who: any, key: TaskKey) => ({ expect: who.get(key).$.revision });
test("2a.8 2b.3: private requests never reach the common log, also in the middle of a split", async () => {
  const { alice, bob, key, meet } = await two();
  const secret = { title: "A private sentence", private: true };
  for (const promise of [() => alice.me(createTask, secret), () => alice.me(createTask, { title: "Parent", subtasks: [secret] }),
    () => alice.me(splitTask, { task: key, into: [{ title: "Other" }, secret] })]) {
    await assert.rejects(promise(), (err: any) => err.code === "off" && err.message.includes("Nothing was written"));
  }
  await meet();
  for (const who of [alice, bob]) {
    assert.equal([...who.orbit.me.all(tasks)].length, 1);
    assert.ok(who.device.disk.names().every((path: string) => !who.device.disk.peek(path).includes(secret.title)));
  }
});

test("2a.6 2b.3: move and creation need edit at the destination, detach needs only this task; neither an accepted nor a locked parent takes children", async () => {
  const { alice, bob, key: locked, meet } = await two({ editing: "asker", subtasks: [{ title: "Part", editing: "team" }] });
  const part = [...bob.orbit.me.all(tasks)].find(task => task.parent === locked).key;
  await bob.me(moveTask, { ...one(part), parent: null });
  assert.deepEqual([bob.get(part).parent, bob.get(part).editing], [null, null]);
  await assert.rejects(bob.me(moveTask, { ...one(part), parent: locked }), only("not-allowed"));
  await assert.rejects(bob.me(createTask, { title: "New", parent: locked }), only("not-allowed"));
  await assert.rejects(bob.me(splitTask, { task: locked, into: [{ title: "New" }] }), only("not-allowed"));
  await meet(); await alice.me(submitTask, one(locked)); await alice.finish([locked]); await meet();
  for (const who of [alice, bob]) {
    await assert.rejects(who.me(moveTask, { ...one(part), parent: locked }), only("closed"));
    await assert.rejects(who.me(splitTask, { task: locked, into: [{ title: "Another" }] }), only("closed"));
    assert.equal(judged(who, locked), "accepted");
  }
});

test("2b.3: a parent's deletion never writes a colleague's child; archived may reopen, deleted fails closed", async () => {
  const { alice, bob, key: parent, meet } = await two({ project: "project:guide" });
  const { out: { tasks: [child] } } = await bob.me(createTask, { title: "Locked", parent, editing: "asker" });
  await meet();
  const childRevision = alice.get(child).$.revision;
  await bob.me(archiveTask, one(parent)); await bob.me(restoreTask, one(parent), saw(bob, parent));
  assert.equal(bob.get(parent).archived, false);
  await meet();
  const options = saw(alice, parent);
  await alice.me(deleteTask, one(parent), options);
  await meet();
  assert.deepEqual([bob.get(parent), bob.get(child).parent, bob.get(child).$.revision], [undefined, parent, childRevision]);
  await assert.rejects(bob.me(restoreTask, one(parent), { expect: bob.orbit.store.table(tasks).revision(parent) }), only("not-allowed"));
});

test("2a.6 2b.3: remove the editable end of a dual tie; report exactly the remaining end", async () => {
  const { alice, bob, key, meet } = await two({ editing: "asker" });
  const { out: { tasks: [mine] } } = await bob.me(createTask, { title: "Mine", editing: "asker" });
  await meet();
  const tie = (who: any, from: TaskKey, to: TaskKey, how: string) => who.me(updateTask, { ...one(from), set: { related: { [how]: [to] } } });
  await tie(alice, key, mine, "add"); await tie(bob, mine, key, "add"); await meet();
  const { out } = await tie(bob, mine, key, "remove"); await meet();
  assert.deepEqual([out.stillRelated, alice.get(key).related, alice.get(mine).related], [[key], [mine], []]);
});

test("2a.6 2b.3: no privilege escalation through a status change, and an agent removes only itself", async () => {
  const member = { to: "person", person: "gh-bob" }, other = { ...helper("gh-alice"), agent: "other" };
  const { alice, bob, key } = await two({ editing: "asker", assignees: [member, helper("gh-alice"), other] });
  for (const who of [member, other]) await assert.rejects(alice.agent(assignTask, { ...one(key), remove: [who] }, saw(alice, key)), only("not-allowed"));
  await alice.agent(assignTask, { ...one(key), remove: [helper("gh-alice")] }, saw(alice, key));
  assert.deepEqual(alice.get(key).assignees, [member, other]);
  await assert.rejects(bob.me(updateTask, { ...one(key), status: "backlog" }), only("not-allowed"));
  await assert.rejects(bob.me(updateTask, { ...one(key), status: "in-progress", set: { title: "New" } }), only("not-allowed"));
  await bob.me(updateTask, { ...one(key), status: "in-progress" });
  await bob.me(assignTask, { ...one(key), remove: [member] });
  assert.equal(bob.get(key).assignees.some((item: any) => item.person === member.person), false);
});

test("2b.8: the exact checklist line is removed with its new task, missing or duplicate lines change neither", async () => {
  const step = "- [ ] cover", { alice, key, world } = await two({ description: [step, step, "- [ ] pages"].join("\n") });
  const split = (line: string) => alice.me(splitTask, { task: key, into: [{ title: "Print", step: line }] });
  for (const line of [step, "- [ ] missing"]) await assert.rejects(split(line), only("step-changed"));
  assert.equal([...alice.orbit.me.all(tasks)].length, 1);
  const { act, out } = await split("- [ ] pages");
  assert.equal(alice.get(out.tasks[0]).$.made.act, act);
  assert.equal((await world.finish(alice.orbit.me.text(tasks, key, "description")) as any).text, step + "\n" + step);
});

test("2b.6: a synced descendant doesn't change the parent's revision; direct and planned judgement both name the unseen work", async () => {
  for (const start of ["todo", "in-review"]) {
    const { alice, bob, key, meet } = await two({ subtasks: [{ title: "Seen" }] });
    if (start === "in-review") { await alice.me(submitTask, one(key)); await meet(); }
    const old = [...alice.orbit.me.all(tasks)] as Task[], seen = finishSeen(old);
    const { plan } = await alice.me(finishTask, seen.input, { ...seen.options, dry: true });
    const child = old.find(item => item.parent === key)!.key;
    const { out: { tasks: [hidden] } } = await bob.agent(splitTask, { task: child, into: [{ title: "Unseen" }] }, saw(bob, child));
    await meet();
    assert.deepEqual(finishSeen(old.map(row => alice.get(row.key))).options, seen.options);
    for (const options of [seen.options, { ...seen.options, plan: plan.seal }]) {
      await assert.rejects(alice.me(finishTask, seen.input, options), (error: any) => {
        assert.equal(error.code, "open-below"); assert.deepEqual(error.detail.tasks, [{ key: hidden, title: "Unseen" }]); return true;
      });
    }
    assert.deepEqual([alice.get(key).status, alice.get(child).status, alice.get(hidden).status], [start, "todo", "todo"]);
    await alice.finish([key, child, hidden]);
    assert.equal(alice.get(key).accepted, start === "todo" ? null : true);
  }
});

test("2b.6: changing just a named child's due day makes its displayed revision stale", async () => {
  const { alice, bob, key, meet } = await two({ subtasks: [{ title: "Seen" }] });
  const rows = [...alice.orbit.me.all(tasks)] as Task[], seen = finishSeen(rows);
  const child = rows.find(row => row.parent === key)!.key;
  await bob.me(updateTask, { ...one(child), set: { due: "2027-03-02" } }); await meet();
  await assert.rejects(alice.me(finishTask, seen.input, seen.options), only("stale|changed"));
  assert.equal(alice.get(key).status, "todo");
});

test("2a.7 2b.8: reopen clears a judgement; editing and ticking later does not resurrect it", async () => {
  const { alice, key } = await two();
  await alice.me(submitTask, one(key)); await alice.finish([key]);
  assert.equal(judged(alice, key), "accepted");
  await assert.rejects(alice.me(cancelTask, one(key), saw(alice, key)), only("closed"));
  await alice.me(reopenTask, one(key), saw(alice, key));
  await alice.me(updateTask, { ...one(key), set: { title: "Another title" } });
  assert.deepEqual([alice.get(key).accepted, alice.open(key)], [null, []]);
  await alice.finish([key]); assert.equal(judged(alice, key), null);
});

test.todo("Creating from a proven passage credits the first writer, even with an unknown first origin");
test.todo("An anchor can be created in the same act as a task");
test.todo("Two devices converting one mention create one task and union their passages");

test("a deleted open child waits for its parent to reopen before restoration", async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Deleted" }] });
  const child = [...alice.orbit.me.all(tasks)].find(row => row.parent === key)!.key;
  await alice.me(deleteTask, one(child), saw(alice, child));
  await alice.finish([key]);
  const restore = () => alice.me(restoreTask, one(child), { expect: alice.orbit.store.table(tasks).revision(child) });
  await assert.rejects(restore(), only("parent-closed"));
  assert.equal(alice.get(child), undefined);
  await alice.me(reopenTask, one(key), saw(alice, key));
  await restore();
  assert.equal(alice.get(child).parent, key);
});

test("a deleted prerequisite, unlike an unknown one, releases the wait", async () => {
  const { alice, key } = await two();
  const { out: { tasks: [child] } } = await alice.me(createTask, { title: "Blocked", prerequisites: [key] });
  await alice.me(deleteTask, one(key), saw(alice, key));
  await alice.agent(updateTask, { ...one(child), status: "in-progress" }, saw(alice, child));
  assert.equal(alice.get(child).status, "in-progress");
});

test("a batch cannot silently restore an open child below a closed parent in either order", async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Pending" }] });
  const child = [...alice.orbit.me.all(tasks)].find(row => row.parent === key)!.key;
  await alice.me(deleteTask, one(child), saw(alice, child));
  await alice.finish([key]);
  await alice.me(deleteTask, one(key), saw(alice, key));
  for (const keys of [[key, child], [child, key]]) {
    const expect = keys.map(id => alice.orbit.store.table(tasks).revision(id));
    await assert.rejects(alice.me(restoreTask, { tasks: keys }, { expect }), only("parent-closed"));
    assert.equal(alice.get(key), undefined);
    assert.equal(alice.get(child), undefined);
  }
});

test("splitting a checklist step preserves the rest of a Windows description", async () => {
  const step = "- [ ] Proof", { alice, key, world } = await two({ description: `Intro\r\n${step}\r\nEnd\r\n` });
  await alice.me(splitTask, { task: key, into: [{ title: "Proof", step }] });
  const text = await world.finish(alice.orbit.me.text(tasks, key, "description")) as { text: string };
  assert.equal(text.text, "Intro\r\nEnd\r\n");
});

test("a restored child also checks the nearest live grandparent through a deleted level", async () => {
  const { alice, key } = await two({ subtasks: [{ title: "Parent" }] });
  const parent = [...alice.orbit.me.all(tasks)].find(row => row.parent === key)!.key;
  const [child] = (await alice.me(createTask, { title: "Part", parent })).out.tasks;
  await alice.me(deleteTask, { tasks: [parent, child] }, { expect: [parent, child].map(id => alice.get(id).$.revision) });
  await alice.finish([key]);
  await assert.rejects(alice.me(restoreTask, one(child), { expect: alice.orbit.store.table(tasks).revision(child) }), only("parent-closed"));
});
