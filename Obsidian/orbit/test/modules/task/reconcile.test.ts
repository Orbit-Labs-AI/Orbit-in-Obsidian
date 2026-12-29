import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { items, type ItemCode, type ItemNow } from "../../../src/contracts/detail.ts";
import { createTask, tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "./fixture.ts";

async function openTaskCode() {
  const world = new World(41), device = new Device(world, [...taskModules], "ada"), orbit = await device.open(), { me } = orbit;
  await world.finish(orbit.part("task").start());
  let code: ItemCode | undefined;
  me.items(items, all => { code = all.find(one => one.id === "task.item")?.code; });
  await world.run();
  return { world, device, orbit, me, code: code! };
}

test("a future start date says on the task page that it waits for that day", { tags: ["task.start"] }, async () => {
  const { world, device, orbit, me, code } = await openTaskCode();
  const [key] = (await world.finish(me.call(createTask, { title: "Later", start: "2099-05-01" }))).out.tasks as TaskKey[];
  let now: ItemNow | undefined;
  const stay = orbit.stay(me, new AbortController().signal);
  const stop = code.watch(key!, stay, next => { now = next; });
  await world.run();
  stop();
  strictEqual(now?.fate, "here");
  strictEqual(now.state.mark, "waiting");
  deepStrictEqual(now.lines.map(line => [line.words.en, line.with]), [["It can begin on {day}.", { day: { day: "2099-05-01" } }]]);
  await device.close();
});

test("free tags on a task are stored and previously used tags are offered as suggestions", { tags: ["task.tags"] }, async () => {
  const { world, device, orbit, me, code } = await openTaskCode();
  const [first] = (await world.finish(me.call(createTask, { title: "First", tags: ["spring", "map"] }))).out.tasks as TaskKey[];
  const [second] = (await world.finish(me.call(createTask, { title: "Second" }))).out.tasks as TaskKey[];
  const stay = orbit.stay(me, new AbortController().signal);
  const stop = code.watch(second!, stay, () => {});
  await world.run();
  deepStrictEqual(code.choices("tags", second!, stay).map(one => one.value), ["map", "spring"]);
  await world.finish(me.call(updateTask, { tasks: [second!], set: { tags: { add: ["custom-word", "map"] } } }));
  deepStrictEqual(me.get(tasks, second!)?.tags, ["custom-word", "map"]);
  deepStrictEqual(code.choices("tags", first!, stay).map(one => one.value), ["custom-word", "map", "spring"]);
  stop();
  await device.close();
});
