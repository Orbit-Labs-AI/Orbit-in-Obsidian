import { test } from "node:test";
import assert from "node:assert/strict";
import { open, defective } from "./adapter.ts";

test("a field from a newer collection stays visibly unread across restart", { tags: ["store.held-records"] }, async () => {
  const a = await open(1), b = await open(2);
  const made = await a.create("future");
  await b.receive([defective(a.file(made.act!), "futureCollection")]);
  assert.ok(b.task(made.out.id)?.$.open.some(q => q.is === "unreadable" && q.field === "priority"));
  await b.save();
  const restarted = await open(3, { disk: b.disk.fork(), local: b.local.fork() });
  assert.ok(restarted.task(made.out.id)?.$.open.some(q => q.is === "unreadable" && q.field === "priority"));
});
