import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./adapter.ts";

test("the displayed task must not combine fields from before and after a missing change", async () => {
  const a = await open(1), b = await open(2), phone = await open(3);
  const { out: { id }, act } = await a.create("before");
  await b.receive(a.files());
  const missed = await b.edit(id, { title: "after", status: "doing" });
  await a.receive(b.files());
  const done = await a.edit(id, { status: "done" });
  await phone.receive([a.file(act!), a.file(done.act!)]);
  const status = await phone.status(), row = phone.task(id);
  assert.ok(status.missing.includes(missed.act!));
  assert.deepEqual([row?.title, row?.status, phone.fate(id)], ["before", "open", "travelling"]);
  const gap = (await phone.store.health()).missing.find(item => item.act === missed.act)!;
  assert.equal(gap.device, a.id);
  assert.equal(gap.waiting, 1);
  await phone.save();
  const restarted = await open(4, { disk: phone.disk.fork(), local: phone.local.fork() });
  assert.equal(restarted.fate(id), "travelling");
  restarted.clock.advance(86_400_000);
  assert.deepEqual((await restarted.store.health()).missing.find(item => item.act === missed.act), gap);
  await restarted.receive([b.file(missed.act!)]);
  assert.deepEqual([restarted.task(id)?.title, restarted.task(id)?.status, restarted.fate(id)], ["after", "done", "here"]);
});
