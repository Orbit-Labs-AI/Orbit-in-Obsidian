import assert from "node:assert/strict";
import { test } from "node:test";
import { created, deleted, finished, moved, restored, submitted, updated, createTask, deleteTask, finishSeen, finishTask, moveTask, restoreTask, submitTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { contract, implement, undo, type Event, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { module, project } from "./fixture.ts";

test("events follow committed changes and undo checks the restored status rather than asking to finish again", async () => {
  const events: string[] = [], judged: string[] = [];
  function hear(event: Event<typeof tasks>): Module {
    const name = event.id.replace(".", "-");
    const of = contract({ id: name, name: event.name, what: event.name, follows: { heard: { event, runs: "everywhere", feature: event.feature } } });
    return { of, load: async () => ({ default: implement(of, () => ({ follows: { heard: () => { events.push(event.id); } } })) }) };
  }
  const of = contract({ id: "check", words: { en: "Access", zh: "权限" }, guards: true });
  const check = { of, load: async () => ({ default: implement(of, () => ({ guard: {
    sees: () => true,
    may: ({ operation, changes }) => {
      if (changes?.some(one => one.in === tasks.id)) judged.push(operation.id);
      return { yes: true };
    },
  } })) }) };
  const world = new World(), device = new Device(world, [
    module, project, check, ...[created, deleted, restored, submitted, finished, moved, updated].map(hear),
  ], "ada");
  const orbit = await device.open(), { me } = orbit;
  const create = async (title: string) => (await world.finish(me.call(createTask, { title }))).out.tasks[0]!;
  const root = await create("Guide"), child = await create("Chapter"), input = { tasks: [child] };
  await world.finish(me.call(moveTask, { ...input, parent: root }));
  await world.finish(me.call(submitTask, input));
  const seen = finishSeen([me.get(tasks, child)!]);
  await world.finish(me.call(updateTask, { ...input, set: { title: "Final chapter" } }));
  await assert.rejects(world.finish(me.call(finishTask, seen.input, { ...seen.options, press: orbit.press() })), { code: "changed" });
  const { act } = await world.finish(me.call(finishTask, input, { expect: me.get(tasks, child)!.$.revision, press: orbit.press() }));
  judged.length = 0;
  await world.finish(me.call(undo, { act: act! }, { press: orbit.press() }));
  assert.ok(judged.includes(undo.id));
  assert.ok(judged.includes(submitTask.id));
  assert.ok(!judged.includes(finishTask.id));
  assert.equal(me.get(tasks, child)?.status, "in-review");
  assert.equal(me.get(tasks, child)?.accepted, null);
  await world.finish(me.call(deleteTask, input, { expect: me.get(tasks, child)!.$.revision }));
  await world.finish(me.call(restoreTask, input, { expect: orbit.store.table(tasks).revision(child) }));
  await world.finish(orbit.still());
  const count = (id: string) => events.filter(one => one === id).length;
  assert.deepEqual([created, moved, submitted, finished, deleted, restored].map(event => count(event.id)), [2, 1, 2, 1, 1, 1]);
  assert.ok(count(updated.id) >= 4);
  await device.close();
});
