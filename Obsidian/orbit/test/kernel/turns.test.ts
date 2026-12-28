import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./store/adapter.ts";
import { turn, Time } from "./store/disk.ts";
import { contract, implement, type Module } from "../../src/kernel/index.ts";
import { Work } from "../../src/kernel/work.ts";
import { Device, World } from "../kit/world/world.ts";

test("an unfinished start cannot hold quit open past the shutdown budget", async () => {
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const a = await open(1, { hooks: [{ start: async () => { entered.resolve(); await release.promise; } }] });
  const started = a.start("probe0").then(() => "started", e => e.reason);
  await entered.promise;
  await a.create("unrelated work");
  let closed = false;
  const quit = a.close().then(() => { closed = true; });
  await turn();
  a.clock.advance(60_000);
  await turn();
  const inTime = closed;
  release.resolve();
  await Promise.all([started, quit]);
  assert.ok(inTime, "quit required the stalled module to return");
});

test("two paused followers cannot starve an independent third follower", async () => {
  const release = Promise.withResolvers<void>();
  let delivered = false;
  const slow = { follow: async () => release.promise };
  const a = await open(1, { hooks: [slow, slow, { follow: async () => { delivered = true; } }] });
  await a.create("work");
  await turn();
  a.clock.advance(60_000);
  await turn();
  const inTime = delivered;
  release.resolve();
  await a.still();
  assert.ok(inTime, "the third follower ran only after both stalled handlers were released");
});

test("a follow handler cannot post a reply after its module is switched off", async () => {
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const a = await open(1, { hooks: [{ follow: async (_, post) => {
    entered.resolve();
    await resume.promise;
    await post("stale reply");
  } }] });
  await a.create("work");
  await entered.promise;
  await a.toggle("probe0", false);
  assert.equal(a.enabled("probe0"), false);
  resume.resolve();
  await a.still();
  assert.equal(a.comments().length, 0);
});

test("a handler using its normal module context cannot start more than eight automatic steps", async () => {
  const a = await open(1, { hooks: [{ limit: 9 }] });
  await a.create("trigger");
  await a.still();
  assert.ok(a.tasks().length <= 9, "automatic writes: " + (a.tasks().length - 1));
});

test("a background save waiting for a record goes before later clicks on the same record", async () => {
  const work = new Work(new Time(), (_, error) => { throw error; }), seen: string[] = [];
  const held = Promise.withResolvers<void>();
  const jobs = [work.do(["record"], "now", () => held.promise)];
  for (const lane of ["idle", "soon", "now", "now"] as const) jobs.push(work.do(["record"], lane, async () => { seen.push(lane); }));
  held.resolve();
  await Promise.all(jobs);
  assert.deepEqual(seen, ["idle", "soon", "now", "now"]);
});

test("a job cannot queue itself for the key it owns", async () => {
  const work = new Work(new Time(), (_, error) => { throw error; });
  let failed = false;
  await work.do(["one"], "soon", async () => {
    const nested = work.do(["one"], "now", async () => {}).catch(error => { failed = error.reason === "loop"; });
    await Promise.race([nested, turn()]);
    assert.ok(failed, "self wait was not refused immediately");
  });
});

test("quitting waits for a dependant to finish before releasing what it needs, in either registration order", async () => {
  for (const reverse of [true, false]) {
    const order: string[] = [], world = new World(), words = { en: "Part", zh: "模块" };
    const parent = contract({ id: "parent", words }), child = contract({ id: "child", words, needs: [parent] });
    const parts: Module[] = [parent, child].map(of => ({ of, load: async () => ({ default: implement(of, context => {
      context.defer(async () => { if (of === child) await world.pause(1); order.push(of.id); });
      return {};
    }) }) }));
    const mac = new Device(world, reverse ? parts.reverse() : parts);
    const orbit = await mac.open();
    await world.finish(orbit.part("child").start());
    await mac.close();
    assert.deepEqual(order, ["child", "parent"]);
  }
});

test("a frozen cleanup cannot hold the next cleanup or quitting hostage", async () => {
  const world = new World(), of = contract({ id: "slow", words: { en: "Slow", zh: "慢" } });
  let done = false;
  const mac = new Device(world, [{ of, load: async () => ({ default: implement(of, context => {
    context.defer(() => { done = true; });
    context.defer(() => new Promise<void>(() => {}));
    return {};
  }) }) }]);
  const orbit = await mac.open();
  await world.finish(orbit.part("slow").start());
  await mac.close();
  assert.ok(done);
  assert.equal(orbit.problems.at(-1)?.where, "slow");
});
