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
  const edits = await Promise.allSettled([a.edit(id, { title: "A" }), b.edit(id, { title: "B" })]);
  disk.notify();
  await Promise.all([a.still(), b.still()]);
  const saves = await Promise.allSettled([a.save(), b.save()]);
  const reopened = await open(3, { disk: disk.fork(), local: local.fork() });
  assert.deepEqual(edits.map(e => e.status === "fulfilled" ? "ok" : e.reason.reason).sort(), ["ok", "ok"]);
  assert.equal((await reopened.history(id)).length, 3);
  assert.equal(reopened.conflicts(id).length, 0);
  assert.equal(reopened.task(id)?.title, a.task(id)?.title);
  assert.deepEqual(saves.map(s => s.status === "rejected" ? String(s.reason) : "ok"), ["ok", "ok"]);
});
