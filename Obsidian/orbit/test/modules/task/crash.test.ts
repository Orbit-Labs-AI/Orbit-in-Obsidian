import assert from "node:assert/strict";
import { test } from "node:test";
import { createTask, getDescription, splitTask, tasks } from "../../../src/contracts/task.ts";
import { Device, World } from "../../kit/world/world.ts";
import { module, project } from "./fixture.ts";

for (const cut of ["power", "killed"] as const) test(`a split never loses a step or makes half a branch after ${cut}`, async t => {
  const step = "- [ ] Print", description = `# Next\n${step}`;
  for (let at = 0; at < 50; at++) {
    const world = new World(at + 1), device = new Device(world, [project, module]);
    const orbit = await device.open();
    const { out } = await world.finish(orbit.me.call(createTask, { title: "Guide", description }));
    const task = out.tasks[0]!;
    device.fuse.left = at;
    let saved = false;
    void orbit.me.call(splitTask, { task, into: [{ title: "Print", step }, { title: "Ship" }] },
      { expect: orbit.me.get(tasks, task)!.$.revision }).then(() => { saved = true; });
    await world.run();
    const ended = saved && !device.fuse.dead;
    device.cut(cut);
    const after = await device.open();
    const { out: { text } } = await world.finish(after.me.call(getDescription, { task }));
    const children = [...after.me.all(tasks)].filter(row => row.parent === task);
    if (text === description) {
      assert.equal(saved, false);
      assert.deepEqual(children, []);
    } else {
      assert.equal(text, "# Next");
      assert.deepEqual(children.map(row => row.title).sort(), ["Print", "Ship"]);
      assert.equal(children[0]!.$.made.act, after.me.get(tasks, task)!.$.last.act);
    }
    await device.close();
    if (ended) {
      t.diagnostic(`restarted at ${at + 1} disk boundaries`);
      return;
    }
  }
  assert.fail("the split must finish within its disk budget");
});
