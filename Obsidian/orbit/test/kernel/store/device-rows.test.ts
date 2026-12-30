import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { collection, text } from "../../../src/kernel/index.ts";
import { Table } from "../../../src/kernel/store/table.ts";
import { open } from "./adapter.ts";
import { Disk } from "./disk.ts";

const drafts = collection({
  id: "rows.drafts", place: "device", feature: "draft.keep", most: 200,
  key: { id: text(240) }, fields: { body: text(200_000) },
});
const evicted = collection({
  id: "rows.evicted", place: "device", feature: "draft.keep", most: 2,
  key: { id: text(240) }, fields: { body: text(200_000) },
});
const row = (id: string, of = drafts) => `kernel/device.${of.id}/${id}`;

const put = (ctx: Awaited<ReturnType<typeof open>>, id: string, body: string, made = false) =>
  ctx.store.commit({
    by: { person: ctx.person }, via: "window", op: "draft.keep",
    do: [ctx.store.table(drafts).change(id, { body }, made)],
  });

test("changing one row writes one row entry, not the whole device table", async () => {
  const local = new Disk(), ctx = await open(101, { local });
  await ctx.store.load(drafts);
  for (let n = 0; n < 20; n++) await put(ctx, "draft-" + n, "row " + n + " " + "x".repeat(2000), true);
  equal([...local.data.keys()].filter(path => path.startsWith(row(""))).length, 20);
  equal(local.data.has("kernel/device." + drafts.id), false);
  local.reset();
  await put(ctx, "draft-7", "changed " + "y".repeat(2000));
  ok(local.counts.write === 1 && local.counts.bytesWritten < 4000, JSON.stringify(local.counts));
  equal(ctx.store.lookUp.get(drafts, "draft-7")?.body, "changed " + "y".repeat(2000));
  ok([...local.data].filter(([path, value]) => path.startsWith(row("")) && value.includes("changed")).length === 1);
  await ctx.close();
});

test("a crash while evicting an old row keeps the new draft and trims on the next start", async () => {
  const local = new Disk(), ctx = await open(102, { local });
  await ctx.store.load(evicted);
  const putEvicted = (id: string, body: string) => ctx.store.commit({
    by: { person: ctx.person }, via: "window", op: "draft.keep",
    do: [{ in: evicted.id, id, made: true, seen: [], set: { body } }],
  });
  await putEvicted("a", "first");
  await putEvicted("b", "second");
  local.hook = (op, path) => { if (op === "remove" && path === row("a", evicted)) throw new Error("stopped"); };
  await rejects(putEvicted("c", "third"), /stopped/);
  ok(local.data.has(row("c", evicted)), "the new row is already durable");
  delete local.hook;
  const again = await open(103, { local: local.fork() });
  await again.store.load(evicted);
  deepStrictEqual([...again.store.lookUp.all(evicted)].map(item => item.body).sort(), ["second", "third"]);
  equal(again.local.data.has(row("a", evicted)), false);
  await ctx.close();
  await again.close();
});

test("a device table from the earlier single-file format is read, its answers kept, and it becomes row entries", async () => {
  const local = new Disk();
  const table = new Table(drafts);
  table.fold(
    { act: "writer.1", n: 1, at: "2026-12-29T08:00:00.000Z", device: "mac", by: { person: "ann" } },
    { in: drafts.id, id: "old", made: true, seen: [], set: { body: "old words" } },
  );
  table.answers.set("r".repeat(20), { op: "draft.keep", sum: "s".repeat(20), out: null, targets: [{ in: drafts.id, id: "old" }] });
  local.data.set("kernel/device." + drafts.id, table.toText());
  const ctx = await open(104, { local });
  await ctx.store.load(drafts);
  equal(ctx.store.lookUp.get(drafts, "old")?.body, "old words");
  equal(ctx.store.deviceAnswers.get("r".repeat(20))?.op, "draft.keep");
  equal(local.data.has("kernel/device." + drafts.id), false);
  ok(local.data.get(row("old"))?.includes("old words"));
  ok(local.data.has("kernel/device.answers/" + drafts.id));
  await ctx.close();
});

test("a damaged row entry is set aside while the other rows of its device table still load", async () => {
  const local = new Disk(), ctx = await open(105, { local });
  await ctx.store.load(drafts);
  await put(ctx, "good", "kept words", true);
  await put(ctx, "bad", "lost words", true);
  local.data.set(row("bad"), "{broken json");
  await ctx.close();
  const again = await open(106, { local });
  await again.store.load(drafts);
  equal(again.store.lookUp.get(drafts, "good")?.body, "kept words");
  equal(again.store.lookUp.get(drafts, "bad"), undefined);
  equal(local.data.get("kernel/aside/device." + drafts.id + "/bad"), "{broken json");
  equal(local.data.has(row("bad")), false);
  const health = await again.store.health();
  ok(health.aside.some(item => item.path === row("bad") && item.why === "malformed"), JSON.stringify(health.aside));
  await again.close();
});
