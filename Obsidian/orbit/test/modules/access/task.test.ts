import assert from "node:assert/strict";
import { test } from "node:test";
import {
  archiveTask, assignTask, cancelTask, createTask, finishTask, getTask, moveTask, submitTask, tasks, updateTask,
} from "../../../src/contracts/task.ts";
import { undo } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { helper, taskModules } from "../task/fixture.ts";

for (const [source, target] of [["me", "me"], ["local:mac", "local:phone"], ["local:restored", "local:restored"]] as const) {
  test(`the same solo agent can pause, return and withdraw work from ${source} on ${target}`, async () => {
    const world = new World(109), hub = new Hub(world);
    const mac = new Device(world, taskModules, source, { device: { id: "before" } });
    const phone = new Device(world, taskModules, target, { device: { id: "after" } });
    const a = await mac.open(), make = async (title: string) =>
      (await world.finish(a.me.call(createTask, { title, assignees: [helper(source)] }))).out.tasks[0]!;
    const agent = a.as({ person: source, agent: { id: "alphaino" } }, "agent");
    const draft = await make("Draft"), submitted = await make("Review");
    await world.finish(agent.call(updateTask, { tasks: [draft], status: "in-progress" }, { expect: a.me.get(tasks, draft)!.$.revision }));
    await world.finish(agent.call(submitTask, { tasks: [submitted] }, { expect: a.me.get(tasks, submitted)!.$.revision }));
    await world.finish(hub.meet(mac, "sync"));
    await mac.close();
    const b = await phone.open();
    await world.finish(b.part("task").start());
    await world.finish(hub.meet(phone, "sync"));
    const caller = b.as({ person: target, agent: { id: "alphaino" } }, "agent");
    const show = async (task: typeof draft) => (await world.finish(caller.call(getTask, { task }))).out;
    const shown = await show(draft), review = await show(submitted);
    assert.equal(review.step, "send-back");
    assert.deepEqual(shown.assignees.rows, [helper(target)]);
    await world.finish(caller.call(updateTask, { tasks: [draft], status: "todo" }, { expect: shown.revision }));
    await world.finish(caller.call(assignTask, { tasks: [draft], remove: [helper(target)] }, { expect: (await show(draft)).revision }));
    await world.finish(caller.call(updateTask, { tasks: [submitted], status: "todo" }, { expect: review.revision }));
    assert.equal(b.me.get(tasks, submitted)?.status, "todo");
    assert.equal(b.me.get(tasks, draft)?.assignees.length, 0);
    await phone.close();
  });
}

for (const close of [finishTask, cancelTask, archiveTask] as const) test(`undoing a move restores the former parent after ${close.id}`, async () => {
  const world = new World(), device = new Device(world, taskModules), orbit = await device.open();
  const parent = (await world.finish(orbit.me.call(createTask, { title: "Print" }))).out.tasks[0]!;
  const child = (await world.finish(orbit.me.call(createTask, { title: "Proof", parent }))).out.tasks[0]!;
  const seen = (key: typeof parent) => ({ expect: orbit.me.get(tasks, key)!.$.revision, press: orbit.press() });
  if (close === finishTask) await world.finish(orbit.me.call(finishTask, { tasks: [child] }, seen(child)));
  await world.finish(orbit.me.call(close, { tasks: [parent] }, seen(parent)));
  const { act } = await world.finish(orbit.me.call(moveTask, { tasks: [child], parent: null }));
  await world.finish(orbit.me.call(undo, { act: act! }, seen(child)));
  assert.equal(orbit.me.get(tasks, child)?.parent, parent);
  await device.close();
});
