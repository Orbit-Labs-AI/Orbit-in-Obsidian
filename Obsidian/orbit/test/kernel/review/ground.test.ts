import assert from "node:assert/strict";
import { test } from "node:test";
import { Orbit, offer } from "../../../src/kernel/index.ts";
import { notes } from "../../kit/world/contracts/platform.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { createTask, tasks } from "../../kit/world/contracts/tasks.ts";
import { encode, decode, open } from "../store/adapter.ts";
import { Disk, hash, random, Time, turn } from "../store/disk.ts";

const machine = async (seed: number, disk: Disk, local: Disk, renewed: string[]) => {
  const pick = random(seed);
  return Orbit.open({
    disk, local, clock: new Time(), hash: async text => hash(text),
    device: { id: "mac", renew: async why => { renewed.push(why); } },
    random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
  }, modules, { workspace: { kind: "solo", name: "" }, person: "ann", services: [offer(notes, { review: async () => false, read: async () => undefined, replace: async () => true, watch: () => {} })] });
};

test("after a kill the first act of the next run names the last act that reached the disk", async () => {
  const a = await open(1);
  await a.create("saved with the image");
  await a.save();
  const last = await a.create("written, then the app was killed");
  const b = await open(3, { disk: a.disk.fork(), local: a.local.fork() });
  const next = await b.create("the next run");
  assert.equal((await b.act(next.act!))?.after, last.act);
});

for (const early of ["a file event", "a call with a key"]) test(`after a kill, ${early} before the start has settled doesn't make the device a copy of itself`, async () => {
  const disk = new Disk(), local = new Disk(), renewed: string[] = [];
  const first = await machine(1, disk, local, renewed);
  await first.caughtUp();
  await first.still();
  await first.store.saveNow();
  await first.me.call(createTask, { title: "written, then the app was killed" });
  const after = disk.fork(), image = local.fork();
  const again = await machine(2, after, image, renewed);
  image.hook = async kind => { if (kind === "list") await turn(); };
  if (early === "a file event") after.notify([...after.data.keys()].find(name => name.endsWith(".jsonl"))!);
  const call = early === "a file event" ? undefined : again.me.call(createTask, { title: "next" }, { key: "click" });
  await again.caughtUp();
  await call?.then(() => undefined, () => undefined);
  await again.still();
  assert.deepEqual(renewed, []);
});

const three = async () => {
  const a = await open(1);
  for (const title of ["one", "two", "three"]) await a.create(title);
  return a.files().filter(file => decode(file).some(act => act.op === createTask.id));
};

test("a file that couldn't be read for a moment while records were loaded is read again at the next news", { tags: ["store.busy-retry"] }, async () => {
  const files = await three(), b = await open(2, {}, false);
  await b.receive(files);
  let refuse = true;
  b.disk.hook = kind => { if (kind === "read" && refuse) { refuse = false; throw new Error("EBUSY"); } };
  await b.load();
  const c = await open(4);
  await c.create("four");
  await b.receive(c.files().slice(-1));
  assert.deepEqual(b.tasks().map(row => row.title).sort(), ["four", "one", "three", "two"]);
});

for (const delay of [0, 3000]) test(`a locked file returns without news and retrying stops after recovery (locked for ${delay} ms)`, { tags: ["store.busy-retry"] }, async () => {
  const files = await three(), b = await open(2, {}, false);
  await b.receive(files);
  let attempts = 0;
  const until = b.clock.now() + delay;
  b.disk.hook = (kind, path) => {
    if (kind === "read" && path === files[0]![0] && (++attempts === 1 || b.clock.now() < until)) throw new Error("EBUSY");
  };
  await b.loadTasks();
  assert.equal(b.tasks().length, 2);
  b.clock.wakes.clear();
  for (const ms of [1000, 4000, 60_000]) { b.clock.advance(ms); await turn(); await b.still(); }
  assert.equal(attempts, delay ? 3 : 2);
  assert.equal(b.tasks().length, 3);
  assert.equal(b.store.log.unread.has(files[0]![0]), false);
});

test("a file omitted by the first listing is not lost while it is still readable", async () => {
  const a = await open(1);
  await a.create("one");
  const second = await a.create("two");
  await a.save();
  await a.create("three");
  const disk = a.disk.fork(), whole = disk.list.bind(disk), omitted = a.file(second.act!)[0];
  disk.list = async folder => (await whole(folder)).filter(path => path !== omitted);
  const b = await open(3, { disk, local: a.local.fork() });
  assert.deepEqual(b.tasks().map(row => row.title), ["one", "two", "three"]);
});

test("stop waiting names only absent ancestors, not the blocked lines already here", async () => {
  const a = await open(1), b = await open(2);
  const made = await a.create("one"), id = made.out.id;
  const second = await a.edit(id, { title: "two" }), third = await a.edit(id, { title: "three" });
  await b.receive([a.file(third.act!), a.file(second.act!)]);
  assert.deepEqual(b.store.missing(tasks.id, id), [made.act]);
});

test("records stay whole when a colleague's joined file takes the place of the small ones during a load", async () => {
  const files = await three(), b = await open(2, {}, false);
  await b.receive(files);
  const joined = encode(files.flatMap(decode), files[0]![0].split("/").slice(0, 2).join("/") + "/joined");
  let once = true;
  b.disk.hook = async kind => {
    if (kind !== "read" || !once) return;
    once = false;
    b.disk.data.set(...joined);
    for (const [name] of files) b.disk.data.delete(name);
    b.disk.notify(joined[0]);
    for (const [name] of files) b.disk.notify(name);
  };
  await b.load();
  await b.still();
  const c = await open(4);
  await c.create("four");
  await b.receive(c.files().slice(-1));
  assert.deepEqual(b.tasks().map(row => row.title).sort(), ["four", "one", "three", "two"]);
});

test("records stay whole and clear unread warnings when a delayed joined file replaces small ones during a load", async () => {
  const files = await three(), b = await open(2, {}, false);
  await b.receive(files);
  const joined = encode(files.flatMap(decode), files[0]![0].split("/").slice(0, 2).join("/") + "/joined");
  let once = true;
  b.disk.hook = async (kind, path) => {
    if (kind === "read" && path === joined[0]) { await turn(); return; }
    if (kind !== "read" || !once) return;
    once = false;
    b.disk.data.set(...joined);
    for (const [name] of files) b.disk.data.delete(name);
    b.disk.notify(joined[0]);
    for (const [name] of files) b.disk.notify(name);
  };
  await b.load();
  await b.still();
  const c = await open(4);
  await c.create("four");
  await b.receive(c.files().slice(-1));
  assert.deepEqual(b.tasks().map(row => row.title).sort(), ["four", "one", "three", "two"]);
  assert.equal(b.store.log.unread.size, 0);
});

test("a kill in the middle of a long arrival loses no news for a follower that had just finished another one", async () => {
  const a = await open(1), told: string[] = [];
  for (let i = 0; i < 40; i++) await a.create("task " + i);
  const files = a.files().filter(file => decode(file).some(act => act.op === createTask.id));
  const hooks = [{ follow: async (act: { act: string }) => { told.push(act.act); } }];
  const b = await open(2, { hooks });
  await b.receive(files.slice(0, 1));
  await b.save();
  const gate = Promise.withResolvers<void>();
  b.disk.hook = kind => { if (kind === "read" && b.disk.counts.read > 30) return gate.promise; };
  b.disk.reset();
  for (const [name, text] of files.slice(1)) b.disk.data.set(name, text);
  b.disk.notify();
  for (let i = 0; i < 20; i++) await turn();
  b.clock.advance(1000);
  for (let i = 0; i < 20; i++) await turn();
  const c = await open(3, { hooks, disk: b.disk.fork(), local: b.local.fork() });
  await c.still();
  assert.equal(new Set(told).size, 40);
});
