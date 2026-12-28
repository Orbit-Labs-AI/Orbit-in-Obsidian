import assert from "node:assert/strict";
import { test } from "node:test";
import { createTask, finishTask, getTask, listTasks, tasks, updateTask } from "../../../src/contracts/task.ts";
import { contract, implement } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { Device, module, project } from "./fixture.ts";

test("a hidden child cannot be identified in an open-below refusal, a page, a count or a filter", async () => {
  const world = new World(), hidden = new Set<string>();
  const of = contract({ id: "access", words: { en: "Access", zh: "权限" }, guards: true });
  const guard = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: (by, _, key) => by.person !== "bob" || !hidden.has(key),
    may: () => ({ yes: true }),
  } })) }) };
  const device = new Device(world, [module, project, guard], "ada");
  const orbit = await device.open(), bob = orbit.as({ person: "bob" }, "window");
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
