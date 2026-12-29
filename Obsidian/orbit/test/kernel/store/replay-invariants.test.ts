import assert from "node:assert/strict";
import { test } from "node:test";
import { collection, each, key, text } from "../../../src/kernel/index.ts";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { encode, open } from "./adapter.ts";
import { hash } from "./disk.ts";
import { Tx } from "../../../src/kernel/store/tx.ts";

test("a missing last line of the previous writer is noticed without holding an independent record", async () => {
  const a = await open(1), reader = await open(2);
  const previous = await a.create("first session");
  await a.save();
  const restarted = await open(3, { disk: a.disk.fork(), local: a.local.fork() });
  const fresh = await restarted.create("second session");
  assert.equal((await restarted.act(fresh.act!))?.after, previous.act);
  await reader.receive([restarted.file(fresh.act!)]);
  assert.ok((await reader.status()).missing.includes(previous.act!));
  assert.equal(reader.task(fresh.out.id)?.title, "second session");
  await reader.receive(a.files());
  assert.deepEqual((await reader.status()).missing, []);
});

test("even a delivered joined file cannot replace an original unless it contains the exact original bytes", { tags: ["store.intentional-removals"] }, async () => {
  const d = await open(2, { sent: () => true }), made = await d.create("mine");
  const before = d.file(made.act!), original = (await d.act(made.act!))!;
  const other = encode([{ ...original, words: "different file sharing the same act ID" }], "log/" + d.id + "/joined");
  await d.receive([other]);
  await d.pack();
  assert.equal(d.disk.data.get(before[0]), before[1]);
});

test("a whole filename checksum does not rescue a changed group and one damaged group hides no good one", { tags: ["store.event-log"] }, async () => {
  const a = await open(3), b = await open(4), one = await a.create("first"), two = await a.create("second");
  const text = a.file(one.act!)[1].replace("first", "altered") + a.file(two.act!)[1];
  await b.receive([["log/recovery/joined." + hash(text).slice(0, 20) + ".jsonl", text]]);
  assert.deepEqual(b.tasks().map(row => row.title), ["second"]);
  assert.equal((await b.store.health()).aside[0]?.line, 1);
});

test("a deletion by two writers of one request keeps the smaller stamp when an unread edit keeps the record visible", async () => {
  const a = await open(11), b = await open(12), c = await open(13);
  const { out: { id } } = await a.create("base");
  await b.receive(a.files()); await c.receive(a.files());
  await a.create("padding");
  const req = await a.store.hash(["ann", null, "delete"]), sum = await a.store.hash(["tasks.delete", { id }]);
  const erase = (d: typeof a) => d.store.commit({ by: { person: "ann" }, via: "window", op: "tasks.delete", req, sum, do: [d.store.table(tasks).change(id, { $gone: true })] });
  const late = await erase(a), early = await erase(b);
  await c.edit(id, { title: "new" });
  await c.receive(a.files());
  await c.receive(b.files());
  const mark = c.task(id)!.$.open.filter(q => q.is === "deleted-unseen");
  assert.notEqual(early.act, late.act);
  assert.deepEqual(mark.map(q => q.wrote.act), [early.act]);
  assert.equal((await c.edit(id, { title: "new" })).act, undefined);
  assert.equal(c.task(id)?.$.open[0]?.is, "deleted-unseen");
});

test("a rebuilt image observes the new list limit, and removal is allowed while still above it", { tags: ["store.capacity-limits"] }, async () => {
  const a = await open(21);
  const make = (limit: number) => collection({ id: "values.tags", key: { id: key("t") }, feature: "values.tags", fields: { tags: each(text(20), limit) } });
  const larger = make(4), smaller = make(2);
  await a.store.load(larger);
  const table = a.store.table(larger);
  await a.store.commit({ by: { person: "ann" }, via: "window", op: "values.add", do: [table.change("t:1", { "tags/a": true, "tags/b": true, "tags/c": true, "tags/d": true }, true)] });
  await a.save();
  const b = await open(22, { disk: a.disk.fork(), local: a.local.fork() });
  await b.store.load(smaller);
  assert.notEqual(b.store.table(smaller).print, table.print);
  assert.equal(b.store.lookUp.get(smaller, "t:1")?.$.open[0]?.is, "too-many");
  const tx = new Tx(b.store, { person: b.person }, b.clock.now(), undefined, () => "seed", of => of === smaller, () => assert.fail());
  tx.change(smaller, "t:1", { tags: { remove: ["a"] } });
  await b.store.commit({ by: tx.by, via: "window", op: "values.remove", do: await tx.end() });
  assert.deepEqual(b.store.lookUp.get(smaller, "t:1")?.tags, ["b", "c", "d"]);
});
