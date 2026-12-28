import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";
import { Disk } from "./disk.ts";

test("concurrent windows sharing the same local directory never replace each other's staged checkpoint", async () => {
  const disk = new Disk(), local = new Disk(), a = await open(1, { disk, local });
  const { out: { id } } = await a.create("original");
  await a.save();
  const b = await open(2, { disk, local });
  await b.start("tasks");
  await Promise.all([a.edit(id, { title: "A" }), b.edit(id, { title: "B" })]);
  disk.notify();
  await Promise.all([a.still(), b.still()]);
  const saves = await Promise.allSettled([a.save(), b.save()]);
  const reopened = await open(3, { disk: disk.fork(), local: local.fork() });
  assert.equal(reopened.conflicts(id).length, 1);
  assert.deepEqual(saves.map(s => s.status === "rejected" ? String(s.reason) : "ok"), ["ok", "ok"]);
});
