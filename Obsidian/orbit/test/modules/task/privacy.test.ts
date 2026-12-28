import assert from "node:assert/strict";
import { test } from "node:test";
import { createProject } from "../../../src/contracts/project.ts";
import { createTask, deleteTask, finishTask, getTask, listTasks, moveTask, restoreTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { contract, implement } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { Device, module, project } from "./fixture.ts";

async function guarded() {
  const world = new World(), hidden = new Set<string>();
  const of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true });
  const guard = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: (by, _, key) => by.person !== "bob" || !hidden.has(key),
    may: () => ({ yes: true }),
  } })) }) };
  const device = new Device(world, [module, project, guard], "ada");
  const orbit = await device.open();
  const agent = orbit.as({ person: "bob", agent: { id: "alpha" } }, "agent");
  return { orbit, device, world, hidden, agent };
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

const needsVisibility = { skip: "Before team release: use tx.visible for caller-filtered decisions (#2640, #2657)" };

test("a child cannot inherit hidden assignments or move under a hidden parent", needsVisibility, async () => {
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

test("a hidden completed prerequisite does not let an agent start when its profile still waits", needsVisibility, async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const secret = (await world.finish(orbit.me.call(createTask, { title: "Confidential", status: "done" }))).out.tasks[0]!;
  const task = (await world.finish(orbit.me.call(createTask, { title: "Guide", prerequisites: [secret] }))).out.tasks[0]!;
  hidden.add(secret);
  const { out } = await world.finish(agent.call(getTask, { task }));
  assert.equal(out.facts?.ready, false);
  await assert.rejects(world.finish(agent.call(updateTask, { tasks: [task], status: "in-progress" }, { expect: out.revision })), { code: "waiting" });
  await device.close();
});

test("a hidden end never prevents removing the visible end of a relation or appears in stillRelated", needsVisibility, async () => {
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

test("a restore refusal cannot reveal the title of an invisible parent", needsVisibility, async () => {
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

test("a private project name cannot be discovered by trying to create a public project", needsVisibility, async () => {
  const { orbit, world, device, hidden, agent } = await guarded();
  const { out } = await world.finish(orbit.me.call(createProject, { name: "Confidential" }));
  hidden.add(out.project);
  const preview = await world.finish(agent.call(createProject, { name: "Confidential" }, { dry: true }));
  assert.notEqual(preview.out.project, out.project);
  await device.close();
});
