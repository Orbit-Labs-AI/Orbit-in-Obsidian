import assert from "node:assert/strict";
import { test } from "node:test";
import { createTask, finishSeen, finishTask, taskModule, tasks } from "../../../src/contracts/task.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { Device, World } from "../../kit/world/world.ts";

test("both editions' aliases register together; ordinary creation never needs an anchor", async () => {
  const world = new World();
  const orbit = await new Device(world, [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  ], "ada").open();
  const { out } = await world.finish(orbit.me.call(createTask, { title: "Book the room" }));
  const row = orbit.me.get(tasks, out.tasks[0]!)!;
  assert.equal(row.askedBy, orbit.me.by.person);
  const shown = finishSeen([row]);
  await world.finish(orbit.me.call(finishTask, shown.input, { ...shown.options, press: orbit.press() }));
  assert.equal(orbit.me.get(tasks, row.key)?.status, "done");
});
