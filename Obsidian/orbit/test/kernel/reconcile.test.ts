import assert from "node:assert/strict";
import { test } from "node:test";
import { stopWaiting } from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";
import { add, deskModule, notes, rename, settle } from "./review/desk.ts";

test("store.stop-waiting requires agent approval, releases waiting edits across devices, and keeps an incomplete mark", { tags: ["store.stop-waiting"] }, async () => {
  const world = new World(73);
  const b = new Device(world, [deskModule], "ada");
  const c = new Device(world, [deskModule], "ada");
  await b.open();
  await c.open();
  try {
    const made = await world.finish(b.orbit.me.call(add, { title: "start" }));
    const id = made.out.id;
    const missing = "lostdev00001.2";
    await world.finish(b.orbit.store.commit({
      by: b.orbit.me.by,
      via: "window",
      op: rename.id,
      do: [{ in: notes.id, id, seen: [missing], over: { title: [missing] }, set: { title: "after-lost" } }],
    }));

    assert.equal(b.orbit.me.get(notes, id)?.title, "start");
    const helper = b.orbit.as({ person: "ada", agent: { id: "helper" } }, "mcp");
    assert.equal(await settle(world, helper.call(stopWaiting, { of: notes.id, key: id }, { key: "skip-1" })), "ask-first");

    const skipped = await world.finish(b.orbit.me.call(stopWaiting, { of: notes.id, key: id }));
    assert.deepEqual(skipped.out.without, [missing]);
    const bRow = b.orbit.me.get(notes, id)!;
    assert.equal(bRow.title, "after-lost");
    assert.ok(bRow.$.open.some(q => q.is === "incomplete" && q.waiting === 0));

    await world.finish(c.orbit.store.load(notes));
    for (const file of b.disk.names("log")) {
      c.disk.put(file, b.disk.peek(file)!);
    }
    await world.finish(c.orbit.store.look());
    const cRow = c.orbit.me.get(notes, id)!;
    assert.equal(cRow.title, "after-lost");
    assert.ok(cRow.$.open.some(q => q.is === "incomplete" && q.waiting === 0));
  } finally {
    await b.close();
    await c.close();
  }
});
