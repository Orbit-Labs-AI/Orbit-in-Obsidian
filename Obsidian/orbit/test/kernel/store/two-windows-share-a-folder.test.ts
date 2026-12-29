import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";
import { Disk } from "./disk.ts";

test("two windows that share a data directory do not replace each other's records", { tags: ["store.file-per-device"] }, async () => {
  const disk = new Disk(), a = await open(1, { disk });
  const b = await open(2, { disk, local: a.local.fork() });
  assert.equal(a.id, b.id);
  const first = (await a.create("original")).out.id;
  await b.receive();
  await Promise.all([a.edit(first, { title: "A" }), b.edit(first, { title: "B" })]);
  await a.receive();
  await b.receive();
  for (const d of [a, b, await open(3, { disk: disk.fork() })]) {
    assert.deepEqual([d.task(first)?.title, ...d.conflicts(first).map(r => r.value)].sort(), ["A", "B"]);
  }
});
