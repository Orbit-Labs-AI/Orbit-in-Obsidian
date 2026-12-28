import assert from "node:assert/strict";
import { test } from "node:test";
import type { ItemCode, ItemNow } from "../../../src/contracts/detail.ts";
import { archiveProject, createProject, updateProject } from "../../../src/contracts/project.ts";
import { archiveTask, createTask, deleteTask, finishTask, getTask, listDeleted, listTasks, moveTask, restoreTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { contract, implement } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { Device, taskModules } from "./fixture.ts";

async function guarded() {
  const world = new World(), hidden = new Set<string>();
  let denyRestore = false;
  const of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true });
  const guard = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: (by, _, key) => by.person !== "bob" || !hidden.has(key),
    may: ({ operation }) => denyRestore && operation === restoreTask ? { yes: false, code: "forbidden", says: { en: "Read only", zh: "只读" } } : { yes: true },
  } })) }) };
  const device = new Device(world, [...taskModules, guard], "ada");
  const orbit = await device.open();
  const agent = orbit.as({ person: "bob", agent: { id: "alpha" } }, "agent");
  return { orbit, device, world, hidden, agent, setDenyRestore: (on: boolean) => { denyRestore = on; orbit.rightsChanged(); } };
}

test("a hidden child cannot be identified in an open-below refusal, a page, a count or a filter", async () => {
  const { orbit, world, device, hidden } = await guarded();
  const bob = orbit.as({ person: "bob" }, "window");
  const { out } = await world.finish(orbit.me.call(createTask, { title: "Book", subtasks: [{ title: "Confidential child" }] }));
  const parent = out.tasks[0]!, child = out.tasks[1]!;
  hidden.add(child);
  await assert.rejects(world.finish(bob.call(updateTask, { tasks: [child], set: { title: "Leaked" } })), { code: "missing" });
  assert.equal(orbit.me.get(tasks, child)?.title, "Confidential child");
  const read = async () => (await world.finish(bob.call(getTask, { task: parent }))).out;
  const before = await read();
  assert.deepEqual([before.partial, before.subtasks.rows, before.facts?.ready, before.facts?.next], [false, [], true, true]);
  for (const task of [child, "task:absent"] as const) await assert.rejects(
    world.finish(bob.call(getTask, { task })), { code: "missing", message: "Task not found" },
  );
  await assert.rejects(world.finish(bob.call(finishTask, { tasks: [parent] }, { expect: before.revision, press: orbit.press() })),
    { code: "open-below", detail: null });
  assert.equal(orbit.me.get(tasks, parent)?.status, "todo");
  await world.finish(orbit.me.call(updateTask, { tasks: [parent], set: { related: { add: [child] } } }));
  const after = await read();
  assert.deepEqual([after.partial, after.related.rows], [true, []]);
  assert.ok(!JSON.stringify(after).includes(child));
  const answer = await world.finish(bob.call(listTasks, { filters: { related: [child] } }));
  assert.deepEqual(answer.out.tasks, []);
  await device.close();
});

test("a child cannot inherit hidden assignments or move under a hidden parent", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const parent = (await world.finish(orbit.me.call(createTask, {
    title: "Confidential", priority: "urgent", assignees: [{ to: "person", person: "gh-ada" }],
  }))).out.tasks[0]!;
  const child = (await world.finish(orbit.me.call(createTask, { title: "Book" }))).out.tasks[0]!;
  hidden.add(parent);
  await assert.rejects(world.finish(agent.call(createTask, { title: "Part", parent })), { code: "missing" });
  await assert.rejects(world.finish(agent.call(moveTask, { tasks: [child], parent }, { expect: orbit.me.get(tasks, child)!.$.revision })), { code: "missing" });
  await device.close();
});

test("a hidden completed prerequisite does not let an agent start when its profile still waits", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const secret = (await world.finish(orbit.me.call(createTask, { title: "Confidential", status: "done" }))).out.tasks[0]!;
  const task = (await world.finish(orbit.me.call(createTask, { title: "Guide", prerequisites: [secret] }))).out.tasks[0]!;
  hidden.add(secret);
  const { out } = await world.finish(agent.call(getTask, { task }));
  assert.equal(out.facts?.ready, false);
  await assert.rejects(world.finish(agent.call(updateTask, { tasks: [task], status: "in-progress" }, { expect: out.revision })), { code: "waiting" });
  await device.close();
});

test("a hidden end never prevents removing the visible end of a relation or appears in stillRelated", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const secret = (await world.finish(orbit.me.call(createTask, { title: "Confidential" }))).out.tasks[0]!;
  const key = (await world.finish(orbit.me.call(createTask, { title: "Guide", related: [secret] }))).out.tasks[0]!;
  await world.finish(orbit.me.call(updateTask, { tasks: [secret], set: { related: { add: [key] } } }));
  hidden.add(secret);
  const { out } = await world.finish(agent.call(updateTask, { tasks: [key], set: { related: { remove: [secret] } } }, { expect: orbit.me.get(tasks, key)!.$.revision }));
  assert.equal(out.stillRelated, undefined);
  assert.deepEqual(orbit.me.get(tasks, key)?.related, []);
  await device.close();
});

test("a restore refusal cannot reveal the title of an invisible parent", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const owner = orbit.as({ person: "bob" }, "window");
  const { out } = await world.finish(owner.call(createTask, { title: "Confidential", subtasks: [{ title: "Public" }] }));
  const [root, child] = out.tasks;
  await world.finish(owner.call(deleteTask, { tasks: [child!] }, { expect: orbit.me.get(tasks, child!)!.$.revision }));
  await world.finish(owner.call(finishTask, { tasks: [root!] }, { expect: orbit.me.get(tasks, root!)!.$.revision, press: orbit.press() }));
  hidden.add(root!);
  await assert.rejects(world.finish(agent.call(restoreTask, { tasks: [child!] }, { expect: orbit.store.table(tasks).revision(child!), dry: true })),
    error => error instanceof Error && !error.message.includes("Confidential"));
  await device.close();
});

test("a private project name cannot be discovered by trying to create a public project", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const { out } = await world.finish(orbit.me.call(createProject, { name: "Confidential" }));
  hidden.add(out.project);
  const preview = await world.finish(agent.call(createProject, { name: "Confidential" }, { dry: true }));
  assert.notEqual(preview.out.project, out.project);
  const bob = orbit.as({ person: "bob" }, "window");
  await assert.rejects(world.finish(bob.call(updateProject, { project: out.project, set: { name: "Probe" } })), { code: "missing" });
  await assert.rejects(world.finish(bob.call(archiveProject, { project: out.project })), { code: "missing" });
  await device.close();
});

test("#3891: restoring a subtask below a hidden finished or archived parent refuses as missing without revealing title or state", async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const owner = orbit.as({ person: "bob" }, "window");
  for (const op of [finishTask, archiveTask]) {
    const { out } = await world.finish(owner.call(createTask, { title: "Title private from Bob", subtasks: [{ title: "Public" }] }));
    const [parent, child] = out.tasks;
    await world.finish(owner.call(deleteTask, { tasks: [child!] }, { expect: orbit.me.get(tasks, child!)!.$.revision }));
    await world.finish(owner.call(op, { tasks: [parent!] }, { expect: orbit.me.get(tasks, parent!)!.$.revision, press: orbit.press() }));
    hidden.add(parent!);
    for (const who of [agent, owner]) {
      const { out: listed } = await world.finish(who.call(listDeleted, {}));
      const one = listed.tasks.find(x => x.key === child)!;
      await assert.rejects(
        world.finish(who.call(restoreTask, { tasks: [child!] }, { expect: one.revision, dry: true })),
        { code: "missing", message: "Task not found" },
      );
    }
  }
  await device.close();
});

test("#3986: Restore is not offered in the dialog when stay.may refuses task.restore", async () => {
  const { orbit, world, device, setDenyRestore } = await guarded();
  const owner = orbit.as({ person: "bob" }, "window");
  const single = (await world.finish(owner.call(createTask, { title: "Visible task" }))).out.tasks[0]!;
  await world.finish(owner.call(deleteTask, { tasks: [single] }, { expect: orbit.me.get(tasks, single)!.$.revision }));
  setDenyRestore(true);
  await world.run();
  const stay = orbit.stay(owner, new AbortController().signal);
  assert.equal(stay.may(restoreTask, { tasks: [single] }).yes, false);
  const code = orbit.part("task").living!.handlers.gives!["task.item"] as ItemCode;
  let shown: ItemNow | undefined;
  const stop = code.watch(single, stay, next => { shown = next; });
  await world.run();
  assert.equal(shown?.fate, "deleted");
  assert.deepEqual("steps" in shown! ? shown.steps.map(step => step.id) : [], []);
  const row = (await world.finish(stay.call(listDeleted, {}))).out.tasks.find(r => r.key === single)!;
  await assert.rejects(world.finish(stay.call(restoreTask, { tasks: [single] }, { expect: row.revision })), { code: "forbidden" });
  stop();
  await device.close();
});

test("moving a visible task out of a hidden parent or hidden project never inherits the hidden project", async () => {
  const { orbit, world, device, hidden } = await guarded();
  const bob = orbit.as({ person: "bob" }, "window");
  const { out: { project } } = await world.finish(orbit.me.call(createProject, { name: "Secret Project" }));
  const { out } = await world.finish(orbit.me.call(createTask, { title: "Secret Parent", project, subtasks: [{ title: "Visible Child" }] }));
  const [parent, child] = out.tasks;
  hidden.add(parent!);
  hidden.add(project);
  await world.finish(bob.call(moveTask, { tasks: [child!], parent: null }));
  assert.equal(orbit.me.get(tasks, child!)?.parent, null);
  assert.equal(orbit.me.get(tasks, child!)?.project, null);
  await device.close();
});
