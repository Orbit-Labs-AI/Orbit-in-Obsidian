import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a parent arriving from an agent is shown with its author and releases the children", async () => {
  const a = await open(1), b = await open(2);
  const first = await a.create("original"), id = first.out.id;
  const bad = await a.edit(id, { title: "from agent" }, { expect: a.task(id)!.$.revision }, "helper");
  const next = await a.edit(id, { status: "doing" });


  await b.receive([a.file(next.act!)]);
  assert.equal(b.fate(id), "travelling");
  await b.receive([a.file(bad.act!), a.file(first.act!)]);
  assert.deepEqual([b.task(id)?.title, b.task(id)?.status], ["from agent", "doing"]);
  assert.equal((await b.history(id)).length, 3);
  await b.save();
  const fresh = await open(3, { disk: b.disk.fork(), local: b.local.fork() });

  for (const reader of [b, fresh]) {
    const health = await reader.store.health();
    assert.deepEqual(health.aside, []);
    assert.equal(health.missing.length, 0);
    assert.equal(reader.task(id)?.title, "from agent");
    assert.equal(reader.head(id, "title")?.by?.agent?.id, "helper");
    assert.equal(reader.task(id)?.status, "doing");
  }
});
