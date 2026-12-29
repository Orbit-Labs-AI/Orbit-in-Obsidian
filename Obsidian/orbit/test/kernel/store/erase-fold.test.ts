import { test } from "node:test";
import assert from "node:assert/strict";
import { collection, text, type Act, type Revision } from "../../../src/kernel/index.ts";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { open, type Device } from "./adapter.ts";
import { Disk } from "./disk.ts";

const key = "task:original", sibling = "task:sibling", secret = "SecretClient";
const target = { in: tasks.id, id: key };
const req = "9".repeat(20);
const seed = async (d: Device) => {
  const table = d.store.table(tasks);
  return d.store.commit({
    by: { person: d.person }, op: "tasks.create", via: "window", req, sum: "a".repeat(20), out: { text: secret }, words: secret,
    do: [table.change(key, { title: secret, status: "open", ["people/" + secret]: true }, true),
      table.change(sibling, { title: "still here", status: "open" }, true)],
  }, undefined, undefined, true);
};
const request = (d: Device) => ({
  scope: "private" as const, by: { person: d.person }, targets: [target],
  revisions: new Map<string, Revision>([[tasks.id + "/" + key, d.store.table(tasks).revision(key)]]),
});
const noWords = (data: unknown) => assert.ok(!JSON.stringify(data)?.includes(secret));
const clean = async (d: Device, original: Act) => {
  assert.equal(d.store.isErased(tasks.id, key), true);
  assert.equal(d.store.table(tasks).fate(key), "erased");
  assert.equal(d.task(key), undefined);
  assert.equal(d.store.lookUp.deleted(tasks, key), undefined);
  assert.equal(d.task(sibling)?.title, "still here");
  assert.equal(await d.store.archive.asOf(tasks, key, original.act), undefined);
  noWords(await d.history(key));
  noWords(await d.act(original.act));
  noWords(d.store.keys.get(req));
  noWords(d.store.table(tasks).toText());
  noWords([...d.local.data].filter(([p]) => p.startsWith("kernel/")));
};

test("private erase scrubs the image, named members and receipt without losing the sibling or undoing the marker", { tags: ["store.erase-private"] }, async () => {
  const d = await open(101), original = await seed(d);
  await d.save();
  assert.ok([...d.local.data.values()].some(s => s.includes(secret)));
  const old = d.disk.fork(), before = d.local.fork(), plan = request(d);
  const done = await d.store.erase(plan);
  await clean(d, original);
  for (const id of [done.act, original.act]) await assert.rejects(Promise.resolve(d.undo(id)), { code: "erased" });
  const marker = await d.act(done.act), masked = await d.act(original.act);
  assert.deepEqual(marker?.erase, [target]);
  assert.deepEqual(Object.keys(masked!.do[0]!.set), ["$redacted"]);
  assert.equal(masked!.do[0]!.redacted?.by, done.act);
  assert.equal(masked!.do[0]!.made, true);
  assert.ok(masked!.redacted?.job);
  const rule = { eraseActs: new Set([done.act]), targets: new Set(plan.revisions.keys()) };
  assert.ok(d.store.validRedaction(original, masked!, rule));
  assert.ok(!d.store.validRedaction(original, { ...masked!, out: "wrong" }, rule));
  await assert.rejects(d.store.erase(plan), { code: "erased" });
  const overlap = [...old.data, ...d.disk.data] as const;
  for (const files of [overlap, [...overlap].reverse()]) for (const local of [new Disk(), before.fork(), d.local.fork()]) {
    const disk = new Disk();
    for (const [path, raw] of files) disk.data.set(path, raw);
    const cold = await open(102, { disk, local });
    await clean(cold, original);
  }
});

test("an agent, a foreign person, a stale preview and the wrong log cannot erase a private row", { tags: ["store.erase-private"] }, async () => {
  const d = await open(103);
  await seed(d);
  const plan = request(d);
  for (const by of [{ person: d.person, agent: { id: "helper" } }, { person: "bob" }]) {
    await assert.rejects(d.store.erase({ ...plan, by }), { code: "not-allowed" });
  }
  await assert.rejects(d.store.erase({ ...plan, scope: "shared" }), { code: "mixed-scope" });
  await d.edit(key, { title: "changed" });
  await assert.rejects(d.store.erase(plan), { code: "stale" });
  assert.equal(d.task(key)?.title, "changed");
});

test("a device row and its old request results disappear together; unrelated rows stay", { tags: ["store.erase-copies"] }, async () => {
  const d = await open(105);
  const of = collection({ id: "local.example", place: "device", key: { id: text(30) }, fields: { title: text(80) } });
  await d.store.load(of);
  const commit = (id: string, set: Record<string, unknown>, receipt?: string) => d.store.commit({
    by: { person: d.person }, via: "window", op: "local.save",
    ...(receipt && { req: receipt, sum: "b".repeat(20), out: set.title }),
    do: [d.store.table(of).change(id, set, !!receipt)],
  }, undefined, of.id);
  await commit("one", { title: secret }, req);
  await commit("two", { title: "keep" }, "c".repeat(20));
  await commit("one", { $gone: true });
  noWords([...d.local.data]);
  assert.ok(!d.store.deviceAnswers.has(req));
  assert.equal(d.store.deviceAnswers.get("c".repeat(20))?.out, "keep");
  assert.equal(await d.store.purgeDeviceAnswers([{ in: of.id, id: "two" }]), 1);
  assert.equal(d.store.lookUp.get(of, "two")?.title, "keep");
  const next = await open(106, { local: d.local.fork(), disk: d.disk.fork() });
  await next.store.indexAnswers();
  assert.equal(next.store.deviceAnswers.size, 0);
});
