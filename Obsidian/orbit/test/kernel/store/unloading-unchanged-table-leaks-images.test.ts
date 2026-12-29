import assert from "node:assert/strict";
import { test } from "node:test";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { open } from "./adapter.ts";
import { Disk } from "./disk.ts";

test("repeated unload and load of an unchanged table does not leak orphaned image files", async () => {
  const disk = new Disk(), local = new Disk();
  const a = await open(1, { disk, local });
  try {
    for (let i = 0; i < 20; i++) await a.create("task " + i);
    await a.save();
    for (let cycle = 0; cycle < 10; cycle++) {
      await a.store.unload(tasks);
      await a.store.load(tasks);
    }
    await a.save();
    const images = [...local.data.keys()].filter(path => path.startsWith("kernel/tasks."));
    assert.equal(images.length, 1);
  } finally {
    await a.close();
  }
});
