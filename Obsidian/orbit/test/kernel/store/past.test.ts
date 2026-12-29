import assert from "node:assert/strict";
import { test } from "node:test";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { dataset, open } from "./adapter.ts";
import { Disk } from "./disk.ts";

test("a recent page and an old record seek only their own files among 100,000 acts, also after restart", async t => {
  const disk = new Disk(), local = new Disk(), { files, id } = await dataset(100_000, 2_000);
  disk.data = new Map(files);
  const cold = await open(11, { disk, local }, false);
  await cold.save();
  await cold.close();
  const d = await open(11, { disk, local }, false);
  disk.reset();
  const start = performance.now();
  const page = await d.me.past({ most: 150 });
  const elapsed = performance.now() - start;
  t.diagnostic(JSON.stringify({ elapsed, reads: disk.counts.read, bytes: disk.counts.bytesRead }));
  assert.equal(page.acts.length, 100);
  assert.ok(elapsed < 200 && disk.counts.read <= 2);
  assert.ok(page.next);
  const older = await d.me.past({ most: 5, before: page.next });
  const keys = [...page.acts, ...older.acts].map(row => row.act.act);
  assert.deepEqual(keys, [...new Set(keys)].sort().reverse());
  assert.equal(keys.length, 105);
  disk.reset();
  const one = await d.me.past({ records: [id(1)], most: 10 });
  assert.equal(one.acts.length, 1);
  assert.equal(one.acts[0]?.act.do[0]?.id, id(1));
  assert.equal(one.next, null);
  assert.equal(disk.counts.read, 1);
  assert.equal(one.since, null);
  await d.close();
});

test("a gap between two known acts is reported even before an item is opened", async () => {
  const { files } = await dataset(3, 1);
  const reader = await open(3, {}, false);
  await reader.receive([files[0]!, files[2]!]);
  const page = await reader.me.past({ most: 10 });
  assert.ok(page.since);
  await reader.receive([files[1]!]);
  const complete = await reader.me.past({ most: 10, arrived: page.arrived });
  assert.equal(complete.since, null);
  assert.equal(complete.acts.filter(one => one.fresh).length, 1);
  await reader.close();
});

test("what arrived late on a second device is new even when its clock puts it last", async () => {
  const a = await open(1), b = await open(2);
  const first = await a.create("Late");
  b.clock.advance(100);
  const here = await b.create("Here");
  const { arrived } = await b.me.past({ most: 10 });
  await b.receive(a.files());
  const page = await b.me.past({ most: 10, arrived });
  assert.deepEqual(page.acts.map(one => [one.act.act, one.fresh]), [[here.act, false], [first.act, true]]);
  const until = page.acts[0]!.act.at;
  assert.deepEqual((await b.me.past({ most: 10, until })).acts.map(one => one.act.act), [here.act]);
  assert.deepEqual((await b.me.past({ most: 10, records: [] })).acts, []);
  const id = first.out.id;
  await b.store.commit({ by: { person: b.person }, op: "tasks.change", via: "window", words: "fixed", do: [b.store.table(tasks).change(id, { title: "Late correction" })] });
  assert.equal((await b.me.said(tasks, id, "title"))?.words, "fixed");
  const original = await b.me.past({ most: 1, records: [id], acts: [first.act!] });
  assert.deepEqual(original.acts.map(one => one.act.act), [first.act]);
  await Promise.all([a.close(), b.close()]);
});
