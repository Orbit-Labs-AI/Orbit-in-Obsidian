import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, Orbit, type Caller, type Module } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { add, added, count, counted, desk, deskModule, drive, finish, notes, rename, settle, start, title, words } from "./desk.ts";

const follow = (more: object = {}) => contract({ id: "index", name: words("index"), needs: [desk], reads: [notes], follows: { add: { event: added, runs: "once", feature: "desk.notes", ...more } } });

test("R3 a follower can start work while a long job of its module runs", async () => {
  const ran: string[] = [], failed: string[] = [], world = new World();
  const { orbit } = await start([drive(follow(), context => {
    void context.work.run({ lane: "idle" }, async () => { for (let i = 0; i < 100; i++) { await world.pause(1000); await context.work.breathe(); } }).catch(() => undefined);
    return { follows: { add: (happened: any) => {
      try { context.work.after(10, "later", async () => { ran.push(happened.record); }); } catch (error: any) { failed.push(error.code + ": " + error.message); throw error; }
    } } };
  })], "ada", world);
  void orbit.part("index").start();
  await world.run(world.now + 50);
  void orbit.me.call(add, { title: "a" });
  await world.run(world.now + 5000);
  assert.deepEqual(failed, []);
  assert.equal(ran.length, 1);
});

test("R7 a follower that fails for a second is not given up because other work arrives", async () => {
  const done = new Set<string>(), world = new World();
  let ready = 0;
  const { orbit } = await start([drive(follow(), () => ({ follows: { add: (happened: any) => {
    if (world.now < ready) throw new Error("not ready yet");
    done.add(happened.record);
  } } }))], "ada", world);
  ready = world.now + 1000;
  const keys: string[] = [];
  for (let i = 0; i < 8; i++) { const call = orbit.me.call(add, { title: String(i) }); void call.then(d => keys.push(d.out.id)); await world.run(world.now + 60); }
  await world.run();
  assert.equal(keys.length, 8);
  assert.deepEqual(keys.filter(key => !done.has(key)), [], "never followed");
});

test("R8 a follower of the past is not told all of it again after every quit", { tags: ["store.delivery-receipts"] }, async () => {
  const told: string[] = [], world = new World();
  const device = new Device(world, [deskModule, drive(follow({ past: true, runs: "everywhere" }), () => ({ follows: { add: (happened: any) => { told.push(happened.record); } } }))], "ada");
  let orbit = await device.open();
  for (const title of ["a", "b", "c"]) await world.finish(orbit.me.call(add, { title }));
  await world.run();
  assert.equal(told.length, 3);
  await device.close();
  told.length = 0;
  orbit = await device.open();
  await world.run();
  assert.equal(told.length, 0, told.length + " of 3 told again");
});

test("R9 a follower that skips what it finds done finishes the rest after a failure", async () => {
  let fails = 1;
  const { world, orbit } = await start([drive(follow(), context => ({ follows: { add: async (happened: any, caller: Caller) => {
    const now = context.get(notes, happened.record)!;
    if (now.status === "open") await caller.call(finish, { id: happened.record });
    if (fails-- > 0) throw new Error("the net was away");
    await caller.call(rename, { id: happened.record, title: "followed" });
  } } }))]);
  const { out: { id } } = await world.finish(orbit.me.call(add, { title: "first" }));
  await world.run();
  assert.equal(title(orbit, id), "followed");
});

test("R16 a kernel that is opened while the last window closes works", async () => {
  const { world, device, orbit } = await start();
  const closing = orbit.close(), opening = Orbit.open(device.host(), device.modules, device.setup());
  const next = await world.finish(opening);
  await world.finish(closing);
  assert.equal(await settle(world, next.me.call(add, { title: "again" }), 1000), "done");
});
