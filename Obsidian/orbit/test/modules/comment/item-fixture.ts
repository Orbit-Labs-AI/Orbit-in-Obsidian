import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { createTask } from "../../../src/contracts/task.ts";
import type { Module, Operation, Options } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device } from "../../kit/world/world.ts";
import { Clock } from "../decision/fixture.ts";
import { proven } from "../task/fixture.ts";

export async function workspace(t: TestContext, more: Module[] = [], solo = false) {
  const world = new Clock(29);
  const person = solo ? "me" : "ann", seat = solo || more.some(m => m.of.id === "identity") ? [] : [proven(person)];
  const device = new Device(world, [...modules.filter(m => ["access", "anchor", "comment", "detail", "document", "editor", "project", "task"].includes(m.of.id)), ...more, ...seat], person);
  const setup = device.setup.bind(device);
  if (!solo) device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Press" } });
  await device.open();
  const close = async () => {
    const closing = device.orbit.close();
    await world.run(world.now + 250);
    assert.equal((await world.finish(closing)).unwritten, 0);
  };
  t.after(close);
  const start = (name: string) => world.finish(device.orbit.part(name).start());
  await start("access");
  for (const m of more) await start(m.of.id);
  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(device.orbit.me.call(op, input, { press: device.orbit.press(), ...options }));
  const task = async () => (await call(createTask, { title: "Print proofs" })).out.tasks[0]!;
  return { world, device, call, task, start, close };
}
