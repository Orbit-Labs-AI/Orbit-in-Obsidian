import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { collection, text } from "../../../src/kernel/index.ts";
import { open } from "./adapter.ts";
import { Disk } from "./disk.ts";

const privateRows = collection({ id: "drafts", place: "device", feature: "draft.keep", key: { id: text(8) }, fields: { body: text(100) } });
const signal = new AbortController().signal;
const head = "kernel/head.json";
const image = (local: Disk) => [...local.data.keys()].find(path => /^kernel\/tasks\.[a-z0-9]+\.json$/.test(path))!;

async function populated() {
  const local = new Disk(), disk = new Disk();
  const a = await open(423, { disk, local, sent: () => false });
  const { out: { id } } = await a.create("原文");
  await a.store.load(privateRows);
  await a.store.commit({ by: { person: a.person }, via: "window", op: "draft.keep", req: "pending", sum: "only-here",
    do: [{ in: privateRows.id, id: "mine", made: true, seen: [], set: { body: "an unsent draft" } }] });
  await a.save();
  return { a, id, disk, local };
}

test("replaying unsent records replaces the approved index, never a device collection or its request receipt", async () => {
  const { a, disk, local, id } = await populated();
  const original = image(local), pending = [...disk.data];
  const deviceFiles = () => [...local.data].filter(([path]) => path.startsWith("kernel/device.")).sort();
  const draft = deviceFiles();
  ok(draft.some(([, value]) => value.includes("an unsent draft")) && draft.some(([, value]) => value.includes("pending")));
  const plan = await a.store.prepareIndexRebuild(signal);
  equal(plan.bytes, Buffer.byteLength(local.data.get(original)!));
  ok(plan.indexes >= 1);
  const read = await plan.rebuild(signal);
  ok(read > 0);
  ok(image(local) && image(local) !== original);
  equal(local.data.has(original), false);
  deepStrictEqual([...disk.data], pending);
  deepStrictEqual(deviceFiles(), draft);
  equal(a.task(id)?.title, "原文");
  await a.close();
  const after = await open(424, { disk, local });
  equal(after.task(id)?.title, "原文");
  deepStrictEqual(deviceFiles(), draft);
  await after.close();
});

test("a kill before the head changes leaves the previous set readable", async () => {
  const { a, disk, local, id } = await populated();
  const previous = local.data.get(head), original = image(local);
  const plan = await a.store.prepareIndexRebuild(signal);
  local.hook = (op, path) => { if (op === "rename" && path === head) throw new Error("stopped"); };
  await rejects(plan.rebuild(signal), /stopped/);
  equal(local.data.get(head), previous);
  ok(local.data.has(original));
  const after = await open(425, { disk: disk.fork(), local: local.fork() });
  equal(after.task(id)?.title, "原文");
  await after.close();
  delete local.hook;
  await a.close();
});

test("an unreadable source or an image replaced since the preview refuses the whole request", async () => {
  const { a, local, disk, id } = await populated();
  const plan = await a.store.prepareIndexRebuild(signal), original = image(local);
  const contents = local.data.get(original)!;
  local.data.set(original, contents.replace("原文", "手写"));
  await rejects(plan.rebuild(signal), { code: "stale" });
  equal(local.data.get(original), contents.replace("原文", "手写"));
  local.data.set(original, contents);
  const next = await a.store.prepareIndexRebuild(signal);
  for (const [name] of a.files()) disk.data.set(name, "damaged");
  await rejects(next.rebuild(signal));
  equal(local.data.get(original), contents);
  equal(a.task(id)?.title, "原文");
  await a.close();
});

test("new records from another device invalidate the preview without retiring an index", async () => {
  const { a, local } = await populated(), b = await open(427);
  const plan = await a.store.prepareIndexRebuild(signal), original = image(local);
  const { out: { id } } = await b.create("from the other device");
  await a.receive(b.files());
  await rejects(plan.rebuild(signal), { code: "stale" });
  equal(a.task(id)?.title, "from the other device");
  ok(local.data.has(original));
  await b.close();
  await a.close();
});

test("a stop during replay leaves the previous indexes and the unsent log in place", async () => {
  const { a, disk, local } = await populated(), stop = new AbortController();
  const plan = await a.store.prepareIndexRebuild(signal), original = image(local);
  const previous = local.data.get(head), before = [...disk.data];
  disk.hook = op => { if (op === "read") stop.abort(); };
  await rejects(plan.rebuild(stop.signal));
  equal(stop.signal.aborted, true);
  equal(local.data.get(head), previous);
  ok(local.data.has(original));
  deepStrictEqual([...disk.data], before);
  delete disk.hook;
  await a.close();
});

test("another window waits for the same owner, then must review the new set", async () => {
  const { a, local } = await populated();
  const first = await a.store.prepareIndexRebuild(signal), second = await a.store.prepareIndexRebuild(signal);
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  local.hook = async (op, path) => {
    if (op === "rename" && path === head) { entered.resolve(); await resume.promise; }
  };
  const one = first.rebuild(signal);
  await entered.promise;
  const two = rejects(second.rebuild(signal), { code: "stale" });
  resume.resolve();
  ok(await one > 0);
  await two;
  await a.close();
});
