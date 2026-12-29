import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, type Caller } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { add, added, clear, count, counted, desk, deskModule, drive, init, notes, rename, settle, start, title, words } from "./desk.ts";

const follows = (more: object = {}) => contract({ id: "index", name: words("index"), needs: [desk], reads: [notes], follows: { add: { event: added, runs: "once", feature: "desk.notes", ...more } } });

test("R18 an edit against an old revision is refused as changed, with what stands there now", { tags: ["ops.request-errors"] }, async () => {
  const { world, orbit, me, make } = await start(), key = await make(), before = orbit.me.get(notes, key)!.$.revision;
  await world.finish(me.call(rename, { id: key, title: "newer" }));
  let refusal: any;
  await settle(world, me.call(rename, { id: key, title: "mine" }, { expect: before }).then(undefined, (error: any) => { refusal = error; }));
  assert.equal(refusal.code, "changed");
  assert.ok(refusal.detail);
});

test("R21 a refused click that nobody awaits is told to somebody", async () => {
  const { world, orbit, me } = await start();
  void me.call(rename, { id: "nothing", title: "x" });
  await world.run();
  assert.ok(orbit.problems.length > 0);
});

test("R23 a module runs again when what it needs was started again", async () => {
  let broken = true;
  const ground = contract({ id: "ground", name: words("ground") }), house = contract({ id: "house", name: words("house"), needs: [ground] });
  const { world, orbit } = await start([drive(ground, () => { if (broken) throw new Error("no"); return {}; }), drive(house, () => ({}))]);
  await settle(world, orbit.part("house").start());
  broken = false;
  orbit.retry("ground");
  await settle(world, orbit.part("ground").start());
  assert.equal(await settle(world, orbit.part("house").start()), "done");
});

test("R24 a job may leave more work behind without waiting for it", async () => {
  let ran = 0;
  const of = contract({ id: "index", name: words("index") });
  const { world, orbit } = await start([drive(of, context => { context.work.once("first", "soon", async () => { context.work.once("second", "soon", async () => { ran++; }); }); return {}; })]);
  void orbit.part("index").start();
  await world.run();
  assert.equal(ran, 1, JSON.stringify(orbit.problems.map(p => String(p.error))));
});

test("R8 control: the past is told once when the program was killed", { tags: ["store.delivery-receipts"] }, async () => {
  const told: string[] = [], world = new World();
  const device = new Device(world, [deskModule, drive(follows({ past: true, runs: "everywhere" }), () => ({ follows: { add: (happened: any) => { told.push(happened.record); } } }))], "ada");
  await device.open();
  for (const title of ["a", "b", "c"]) await world.finish(device.orbit.me.call(add, { title }));
  await world.run(world.now + 600_000);
  device.cut("killed");
  told.length = 0;
  await device.open();
  await world.run(world.now + 600_000);
  assert.equal(told.length, 0, told.length + " of 3 told again");
});

test("R4 control: a chain of followers alone ends after eight steps", async () => {
  const of = contract({ id: "index", name: words("index"), needs: [desk], reads: [notes], follows: { count: { event: counted, runs: "once", feature: "desk.notes" } } });
  const { world, orbit, me, make } = await start([drive(of, () => ({ follows: { count: (happened: any, caller: Caller) => caller.call(count, { id: happened.record }).then(undefined, () => undefined) } }))]);
  const key = await make();
  await settle(world, me.call(count, { id: key }), 2000);
  assert.equal(orbit.me.get(notes, key)!.count, 9);
});

test("R42 a rule that had nothing to do does not overrule the person after a crash", async () => {
  const world = new World(), device = new Device(world, [deskModule, drive(follows(), () => ({ follows: { add: async (happened: any, caller: Caller) => { await caller.call(init, { id: happened.record }); } } }))], "ada");
  const orbit = await device.open();
  await world.finish(orbit.part("desk").start());
  let key = "";
  void orbit.me.call(add, { title: "first", count: 5 }).then(done => { key = done.out.id; });
  await world.run(world.now + 1_010);
  const before = orbit.me.get(notes, key)!.count;
  assert.equal(before, 5);
  assert.deepEqual(orbit.problems, []);
  assert.equal(orbit.count().todo, 0);
  void orbit.me.call(clear, { id: key });
  await world.run(world.now + 200);
  assert.equal(orbit.me.get(notes, key)!.count ?? null, null);
  device.cut("killed");
  await device.open();
  await world.finish(device.orbit.part("desk").start());
  await world.run();
  assert.equal(device.orbit.me.get(notes, key)!.count ?? null, null);
});
