import { test } from "node:test";
import assert from "node:assert/strict";
import { collection, text, type Act, type Revision } from "../../../src/kernel/index.ts";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { encode, open, type Device } from "./adapter.ts";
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
  const redacted = encode([masked!], "private/log/import/joined");
  const markerFile = encode([marker!], "private/log/import/joined");
  const noErase = new Disk();
  noErase.data.set(...redacted);
  for (const [path, raw] of old.data) noErase.data.set(path, raw);
  const withoutAuthority = await open(104, { disk: noErase });
  assert.equal(withoutAuthority.task(key)?.title, secret);
  assert.equal(withoutAuthority.store.isErased(tasks.id, key), false);
  for (const files of [[redacted, markerFile], [markerFile, redacted]]) {
    const disk = new Disk();
    for (const file of files) disk.data.set(...file);
    const replayed = await open(107, { disk });
    assert.equal(replayed.store.log.unread.size, 0);
    await clean(replayed, original);
    await replayed.receive([...old.data]);
    await clean(replayed, original);
  }
  const overlap = [...old.data, ...d.disk.data, redacted] as const;
  for (const files of [overlap, [...overlap].reverse()]) for (const local of [new Disk(), before.fork(), d.local.fork()]) {
    const disk = new Disk();
    for (const [path, raw] of files) disk.data.set(path, raw);
    const cold = await open(102, { disk, local });
    await clean(cold, original);
  }
});

test("whole and redacted request twins keep one causal job even when the mask arrives first", { tags: ["store.erase-private"] }, async () => {
  const d = await open(111), original = await seed(d), done = await d.store.erase(request(d));
  const masked = await d.act(original.act), marker = await d.act(done.act);
  const twin = { ...original, act: "aaaaaaaaaaaa.1" };
  const disk = new Disk();
  for (const act of [masked!, twin, marker!]) disk.data.set(...encode([act], "private/log/import/joined"));
  const cold = await open(112, { disk });
  await clean(cold, original);
  assert.equal(cold.store.keys.get(req)?.jobs.length, 1);
  assert.equal(cold.store.log.unread.size, 0);
  assert.equal(cold.store.table(tasks).heads(sibling, "title").length, 1);
});

test("a restart after the new checkpoint but before its old image is removed purges the obsolete image", { tags: ["store.erase-private"] }, async () => {
  const d = await open(109), original = await seed(d);
  await d.save();
  let crash: Disk | undefined;
  d.local.hook = (kind, name) => { if (kind === "remove" && name.startsWith("kernel/tasks.")) crash = d.local.fork(); };
  await d.store.erase(request(d));
  assert.ok(crash);
  assert.ok([...crash.data.values()].some(value => value.includes(secret)));
  const restored = await open(110, { disk: d.disk.fork(), local: crash });
  await clean(restored, original);
});

test("an agent, a foreign person, a stale preview and the wrong log cannot erase a private row", { tags: ["store.erase-private"] }, async () => {
  const d = await open(103);
  await seed(d);
  const plan = request(d);
  for (const by of [{ person: d.person, agent: { id: "helper" } }, { person: "bob" }]) {
    await assert.rejects(d.store.erase({ ...plan, by }), { code: "not-allowed" });
  }
  await assert.rejects(d.store.erase({ ...plan, scope: "shared" }), { code: "mixed-scope" });
  const shared = { in: tasks.id, id: "task:public" };
  await assert.rejects(d.store.erase({ ...plan, targets: [...plan.targets, shared] }), { code: "mixed-scope" });
  const change = d.store.table(tasks).change(key, { $gone: true });
  const forged = {
    v: 1, device: "other", via: "window", act: "bbbbbbbbbbbb.1", at: "2025-02-02T00:00:00Z", n: 3,
    by: { person: "other" }, op: "store.erase", erase: [target], do: [change],
  };
  await d.receive([encode([forged], "private/log/import/joined")]);
  assert.equal(d.task(key)?.title, secret);
  assert.equal(d.store.isErased(tasks.id, key), false);
  await d.edit(key, { title: "changed" });
  await assert.rejects(d.store.erase(plan), { code: "stale" });
  assert.equal(d.task(key)?.title, "changed");
});

test("a private marker cannot consume a shared target even if the marker arrives first", { tags: ["store.erase-private"] }, async () => {
  const d = await open(115), original = await seed(d), done = await d.store.erase(request(d));
  const marker = await d.act(done.act);
  const shared = encode([original], "log/import/joined");
  const stamp = encode([marker!], "private/log/import/joined");
  for (const files of [[stamp, shared], [shared, stamp]]) {
    const disk = new Disk();
    for (const [path, text] of files) disk.data.set(path === shared[0] ? path.replace(/^private\//, "") : path, text);
    const next = await open(116, { disk });
    assert.equal(next.task(key)?.title, secret);
    assert.equal(next.store.isErased(tasks.id, key), false);
  }
});

test("a device row and its old request results disappear together; unrelated rows stay", { tags: ["store.erase-copies"] }, async () => {
  const d = await open(105);
  const of = collection({ id: "local.example", feature: "store.erase-copies", place: "device", key: { id: text(30) }, fields: { title: text(80) } });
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

test("stale erased-image cleanup never removes the active file catalog or private ID index", { tags: ["store.erase-private"] }, async () => {
  const d = await open(117), original = await seed(d);
  await d.save();
  await d.store.erase(request(d));
  const head = JSON.parse(d.local.data.get("kernel/head.json")!);
  assert.ok(head.personal?.ids);
  const catalogPath = "kernel/files.12345678.json";
  head.catalog = catalogPath;
  d.local.data.set(catalogPath, "[]");
  d.local.data.set("kernel/head.json", JSON.stringify(head));
  d.local.data.set("kernel/tasks.deadbeef.json", JSON.stringify({ rows: [[key]], stamps: [] }));
  const reopened = await open(118, { disk: d.disk.fork(), local: d.local.fork() });
  try {
    await clean(reopened, original);
    assert.ok(reopened.local.data.has(head.personal.ids), "active private ID index must stay");
    assert.ok(reopened.local.data.has(catalogPath), "active file catalog must stay");
    assert.ok(!reopened.local.data.has("kernel/tasks.deadbeef.json"), "orphaned erased collection image must be removed");
  } finally {
    await reopened.close();
  }
});
