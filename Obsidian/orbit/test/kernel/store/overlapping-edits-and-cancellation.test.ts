import { test } from "node:test";
import assert from "node:assert/strict";
import { open, options } from "./adapter.ts";
import { turn } from "./disk.ts";

test("same-field preconditions, independent records, queued disk, late cancel and disabling the writer", async () => {
  const a = await open(1);
  const { out: { id } } = await a.create("original");
  const other = (await a.create("other")).out.id;
  const writing = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  a.disk.hook = async kind => { if (kind === "write") { writing.resolve(); await resume.promise; } };
  const expected = options(id, { title: "original" });
  const one = a.edit(id, { title: "first" }, expected);
  await writing.promise;
  const two = Promise.resolve(a.edit(id, { title: "second" }, expected)).then(() => "accepted", e => e.reason);
  const independent = a.edit(other, { title: "changed" });
  await turn();
  const shown = a.task(other)?.title;
  one.cancel();
  const off = a.toggle("tasks", false);
  resume.resolve();
  const [saved, stale] = await Promise.all([one, two, independent, off]);
  await a.still();
  assert.ok(saved.act);
  assert.equal(stale, "stale");
  assert.equal(shown, "other", "an unsaved edit must not reach a reader");
  const cold = await open(2, { disk: a.disk.fork() });
  assert.deepEqual([cold.task(id)?.title, cold.task(other)?.title], ["first", "changed"]);
});

test("a cancelled cold call never reaches the disk", async () => {
  const a = await open(1);
  const call = a.create("cancel");
  call.cancel();
  await assert.rejects(Promise.resolve(call), { reason: "cancelled" });
  assert.equal(a.files().length, 0);
});
