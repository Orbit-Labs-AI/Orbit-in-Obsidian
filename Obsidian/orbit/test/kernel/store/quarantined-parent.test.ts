import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("a quarantined parent supplies no value or event, but cannot indefinitely block its children", async () => {
  const a = await open(1), b = await open(2);
  const first = await a.create("original"), id = first.out.id;
  const bad = await a.edit(id, { title: "not allowed" });
  const next = await a.edit(id, { status: "doing" });
  const reject = (act: { act: string }) => act.act === bad.act ? "not allowed here" : true;
  b.store.admit(reject);
  await b.receive([a.file(next.act!)]);
  assert.equal(b.fate(id), "travelling");
  await b.receive([a.file(bad.act!), a.file(first.act!)]);
  assert.deepEqual([b.task(id)?.title, b.task(id)?.status], ["original", "doing"]);
  assert.equal((await b.history(id)).length, 2);
  await b.save();
  const fresh = await open(3, { disk: b.disk.fork(), local: b.local.fork() });
  fresh.store.admit(reject);
  for (const reader of [b, fresh]) {
    const health = await reader.store.health();
    assert.equal(health.aside.find(value => value.path === a.file(bad.act!)[0])?.why, "not-allowed");
    assert.equal(health.missing.length, 0);
    assert.equal(reader.task(id)?.title, "original");
    assert.equal(reader.task(id)?.status, "doing");
  }
});
