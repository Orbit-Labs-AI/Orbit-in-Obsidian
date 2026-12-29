import { test } from "node:test";
import assert from "node:assert/strict";
import { tasks } from "../../kit/world/contracts/tasks.ts";
import { encode, logRoot, open } from "./adapter.ts";
import { turn } from "./disk.ts";

test("an unavailable disk ends the call without publishing an uncommitted result", { tags: ["store.atomic-staging"] }, async () => {
  const a = await open(1), view = new AbortController(), seen: number[] = [];
  a.watch(() => true, rows => seen.push(rows.length), view.signal);
  await a.still();
  a.disk.hook = kind => { if (kind === "write") throw new Error("ENOSPC"); };
  const call = a.create("never saved");
  let ended: string | undefined;
  void call.then(() => { ended = "saved"; }, e => { ended = e instanceof Error && "reason" in e ? String(e.reason) : String(e); });
  await turn();
  call.cancel();
  await turn();
  view.abort();
  assert.deepEqual([a.tasks().length, seen, ended], [0, [0], "failed"]);
});

test("a completed log survives a failed folder flush because another device may already have it", { tags: ["store.atomic-staging"] }, async () => {
  const a = await open(1);
  let attempts = 0;
  a.disk.hook = (kind, path) => {
    if (kind === "flush" && path === logRoot + a.id) { attempts++; throw new Error("directory unavailable"); }
  };
  await a.create("published");
  assert.equal(attempts, 2);
  await a.receive();
  assert.equal(a.tasks().length, 1);
  assert.equal(a.files().length, 1);
});

for (const cut of ["partial", "unreadable", "different"]) test("a failed log with " + cut + " bytes does not erase another copy or reuse an uncertain act", { tags: ["store.atomic-staging"] }, async () => {
  const a = await open(3);
  let name = "";
  a.disk.hook = (kind, path) => {
    if (kind === "rename" && path.endsWith(".jsonl")) name = path;
    if (kind === "flush" && path === logRoot + a.id) {
      if (cut === "partial") a.disk.data.set(name, a.disk.data.get(name)!.slice(0, 5));
      if (cut === "different") a.disk.data.set(name, "another version");
      throw new Error("directory unavailable");
    }
    if (kind === "read" && path === name && cut === "unreadable") throw new Error("offline");
  };
  await assert.rejects(Promise.resolve(a.create("interrupted")), { code: cut === "unreadable" ? "uncertain" : "failed" });
  assert.notEqual(name, "");
  assert.equal(a.disk.data.has(name), cut !== "partial");
  if (cut === "different") assert.equal(a.disk.data.get(name), "another version");
  if (cut === "unreadable") {
    delete a.disk.hook;
    await a.create("next");
    await a.receive();
    assert.deepEqual(a.tasks().map(task => task.title).sort(), ["interrupted", "next"]);
  }
});

test("a pack and its checkpoint retry a failed directory flush before retiring the originals", { tags: ["store.atomic-staging", "store.event-packs"] }, async () => {
  const a = await open(2, { sent: () => true });
  for (let i = 0; i < 16; i++) await a.create("task " + i);
  const paths = new Set(a.files().map(([path]) => path));
  let pack = 0, head = 0, image = 0, file = "";
  a.disk.hook = (kind, path) => {
    if (kind === "flush" && path === logRoot + a.id && ++pack === 1) throw new Error("pack not flushed");
    if (kind === "remove" && paths.has(path)) assert.equal(pack, 2);
  };
  a.local.hook = (kind, path) => {
    if (kind === "rename") file = path;
    if (kind !== "flush" || path !== "kernel") return;
    if (file.startsWith("kernel/" + tasks.id + ".") && ++image === 1) throw new Error("image not flushed");
    if (file === "kernel/head.json" && ++head === 1) throw new Error("checkpoint not flushed");
  };
  await a.store.unload(tasks);
  await a.save();
  assert.deepEqual([pack, image, head], [2, 2, 2]);
  assert.equal(a.files().length, 1);
  const again = await open(3, { disk: a.disk.fork(), local: a.local.fork() });
  assert.equal(again.tasks().length, 16);
});

test("a published pack remains available after a failed directory flush", { tags: ["store.event-packs"] }, async () => {
  const a = await open(4, { sent: () => true });
  for (let i = 0; i < 16; i++) await a.create("task " + i);
  a.disk.hook = (kind, path) => {
    if (kind === "flush" && path === logRoot + a.id) throw new Error("pack not flushed");
  };
  await a.pack();
  await a.receive();
  assert.ok(a.files().some(([name]) => name.includes("/joined.")));
  assert.equal(a.tasks().length, 16);
});

test("a file at the maximum causal number cannot lock later writes out of the space", async () => {
  const a = await open(1), b = await open(2);
  const made = await a.create("earlier");
  await b.receive([encode([{ ...await a.act(made.act!), n: 9e15 }])]);
  await b.edit(made.out.id, { title: "later" });
  assert.equal(b.task(made.out.id)?.title, "later");
});

test("physical skew cannot advance the number used for ordering", async () => {
  const a = await open(1), b = await open(2);
  const { out: { id } } = await a.create("initial");
  await b.receive(a.files());
  b.clock.advance(365 * 86400000);
  await b.edit(id, { title: "later clock" });
  await a.edit(id, { title: "earlier clock" });
  await a.receive(b.files());
  assert.equal(a.conflicts(id).length, 1);
  assert.deepEqual((await a.history(id)).map(x => x.n), [1, 2, 2]);
});
