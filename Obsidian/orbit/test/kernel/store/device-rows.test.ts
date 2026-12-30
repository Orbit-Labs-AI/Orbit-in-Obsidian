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
const row = (id: string, of: { readonly id: string } = drafts) => `kernel/device.${of.id}/${id}`;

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

test("a failed eviction commits neither the new draft nor the removal", async () => {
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
  equal(local.data.has(row("c", evicted)), false);
  delete local.hook;
  const again = await open(103, { local: local.fork() });
  await again.store.load(evicted);
  deepStrictEqual([...again.store.lookUp.all(evicted)].map(item => item.body).sort(), ["first", "second"]);
  await putEvicted("c", "third");
  equal(local.data.has(row("a", evicted)), false);
  ok(local.data.has(row("c", evicted)));
  await ctx.close();
  await again.close();
});

test("a full device during a two-row change leaves both originals and no new receipt, even after a restart", async () => {
  const local = new Disk(), ctx = await open(107, { local });
  await ctx.store.load(drafts);
  for (const id of ["a", "b"]) await put(ctx, id, "old " + id, true);
  const req = "j".repeat(20);
  const change = () => ctx.store.commit({
    by: { person: ctx.person }, via: "window", op: "draft.keep", req, sum: "r".repeat(20), out: null,
    do: ["a", "b"].map(id => ctx.store.table(drafts).change(id, { body: "new " + id })),
  });
  for (const fail of [row("b"), "kernel/device.answers/" + drafts.id]) {
    local.hook = (op, path) => { if (op === "rename" && path === fail) throw new Error("full"); };
    await rejects(change(), /full/);
    delete local.hook;
    const again = await open(108, { local: local.fork() });
    await again.store.load(drafts);
    for (const active of [ctx, again]) {
      equal(active.store.deviceAnswers.has(req), false);
      for (const id of ["a", "b"]) equal(active.store.lookUp.get(drafts, id)?.body, "old " + id);
    }
    await again.close();
  }
  await change();
  await ctx.close();
  const saved = await open(109, { local });
  await saved.store.load(drafts);
  equal(saved.store.deviceAnswers.get(req)?.op, "draft.keep");
  for (const id of ["a", "b"]) equal(saved.store.lookUp.get(drafts, id)?.body, "new " + id);
  await saved.close();
});

test("reopening after a downgrade never overwrites a newer row with an old-format file", async () => {
  const local = new Disk(), ctx = await open(110, { local });
  await ctx.store.load(drafts);
  await put(ctx, "note", "downgraded edit", true);
  const legacy = ctx.store.table(drafts).toText();
  await put(ctx, "note", "kept edit");
  await ctx.close();
  const original = local.data.get(row("note"))!;
  const path = "kernel/device." + drafts.id;
  local.data.set(path, legacy);
  const again = await open(111, { local });
  await again.store.load(drafts);
  equal(again.store.lookUp.get(drafts, "note")?.body, "kept edit");
  equal(local.data.get(row("note")), original);
  equal(local.data.get("kernel/aside/device." + drafts.id), legacy);
  ok((await again.store.health()).aside.some(item => item.path === path));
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
  local.hook = (op, path) => { if (op === "remove" && path === "kernel/device." + drafts.id) throw new Error("full"); };
  await rejects(ctx.store.load(drafts), /full/);
  equal(local.data.get("kernel/device." + drafts.id), table.toText());
  equal(local.data.has(row("old")), false);
  delete local.hook;
  await ctx.store.load(drafts);
  equal(ctx.store.lookUp.get(drafts, "old")?.body, "old words");
  equal(ctx.store.deviceAnswers.get("r".repeat(20))?.op, "draft.keep");
  equal(local.data.has("kernel/device." + drafts.id), false);
  ok(local.data.get(row("old"))?.includes("old words"));
  ok(local.data.has("kernel/device.answers/" + drafts.id));
  await ctx.close();
});

test("opening 5,000 device rows uses bounded batches and restores the newest stamp regardless of listing order", async () => {
  const many = collection({ ...drafts, id: "rows.many", most: 5000 });
  const local = new Disk(), seed = new Table(many);
  for (let n = 5000; n > 0; n--) {
    const id = "draft-" + n;
    seed.fold(
      { act: "writer." + n, n, at: "2026-12-29T08:00:00.000Z", device: "mac", by: { person: "ann" } },
      { in: many.id, id, made: true, seen: [], set: { body: id } },
    );
    local.data.set(row(id, many), seed.rowText(id));
  }
  const ctx = await open(112, { local });
  local.reset();
  await ctx.store.load(many);
  equal(ctx.store.table(many).rows.size, 5000);
  equal(ctx.store.table(many).last?.n, 5000);
  equal(ctx.store.lookUp.get(many, "draft-2300")?.body, "draft-2300");
  ok(local.counts.read < 30 && local.counts.write === 0, JSON.stringify(local.counts));
  await ctx.close();
});

test("a damaged row entry is set aside while the other rows of its device table still load", async () => {
  const local = new Disk(), ctx = await open(105, { local });
  await ctx.store.load(drafts);
  await put(ctx, "good", "kept words", true);
  await put(ctx, "bad", "lost words", true);
  local.data.set(row("bad"), "{broken json");
  local.data.set(row("wrong"), local.data.get(row("good"))!);
  await ctx.close();
  const again = await open(106, { local });
  await again.store.load(drafts);
  equal(again.store.lookUp.get(drafts, "good")?.body, "kept words");
  equal(again.store.lookUp.get(drafts, "bad"), undefined);
  equal(local.data.get("kernel/aside/device." + drafts.id + "/bad"), "{broken json");
  equal(local.data.has(row("bad")), false);
  equal(local.data.has(row("wrong")), false);
  ok(local.data.get("kernel/aside/device." + drafts.id + "/wrong")?.includes("kept words"));
  const health = await again.store.health();
  ok(health.aside.some(item => item.path === row("bad") && item.why === "malformed"), JSON.stringify(health.aside));
  await again.close();
});
