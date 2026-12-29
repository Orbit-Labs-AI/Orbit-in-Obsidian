import { test } from "node:test";
import assert from "node:assert/strict";
import { open } from "./store/adapter.ts";
import { turn, Time } from "./store/disk.ts";
import { contract, implement, Orbit, switchModule, type Module } from "../../src/kernel/index.ts";
import { Work } from "../../src/kernel/work.ts";
import { Device, World } from "../kit/world/world.ts";
import { modules } from "../kit/world/modules/index.ts";
import { created, createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { comments, postComment } from "../kit/world/contracts/comments.ts";

test("an unfinished start cannot hold quit open past the shutdown budget", { tags: ["runtime.quit-flush"] }, async () => {
  const world = new World(), of = contract({ id: "stuck", name: { en: "Paused", zh: "暂停" } });
  const mac = new Device(world, [...modules, { of, load: async () => ({ default: implement(of, async () => {
    await new Promise<void>(() => {});
    return {};
  }) }) }]);
  const orbit = await mac.open();
  const started = assert.rejects(orbit.part(of.id).start(), { reason: "off" });
  await world.run(world.now + 100);
  const now = world.now;
  await mac.close();
  assert.ok(world.now - now <= 3000);
  await started;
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
  const world = new World(), of = contract({ id: "reply", name: { en: "Reply", zh: "回复" }, follows: { reply: { event: created, runs: "once", feature: "task.create" } } });
  const mac = new Device(world, [...modules, { of, load: async () => ({ default: implement(of, () => ({
    follows: { async reply(_, speaker) {
      entered.resolve();
      await resume.promise;
      await speaker.call(postComment, { on: "note", text: "stale reply" });
    } },
  })) }) }]);
  const orbit = await mac.open();
  await world.finish(orbit.store.load(comments));
  const change = orbit.me.call(createTask, { title: "work" });
  await world.run(world.now + 100);
  await Promise.all([entered.promise, change]);
  await world.finish(orbit.me.call(switchModule, { module: of.id, on: false, for: "person" }, { press: orbit.press() }));
  resume.resolve();
  await world.finish(orbit.still());
  assert.equal([...orbit.store.table(comments).all()].length, 0);
});

test("a handler cannot start a new chain using the module context", async () => {
  const world = new World(), of = contract({ id: "rule", name: { en: "Rule", zh: "规则" } });
  let ambient = true;
  const mac = new Device(world, [{ of, load: async () => ({ default: implement(of, context => {
    ambient = "call" in context;
    return {};
  }) }) }]);
  const orbit = await mac.open();
  await world.finish(orbit.part(of.id).start());
  assert.equal(ambient, false);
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

test("jobs queued while another job begins still take turns on a shared key", async () => {
  const work = new Work(new Time(), (_, error) => { throw error; });
  const gate = Promise.withResolvers<void>();
  let active = 0, overlap = 0;
  const queued: Promise<void>[] = [];
  await work.do(["outer"], "now", async () => {
    queued.push(work.do(["shared"], "now", async () => {
      active++;
      overlap = Math.max(overlap, active);
      await gate.promise;
      active--;
    }));
    queued.push(work.do(["shared"], "now", async () => {
      active++;
      overlap = Math.max(overlap, active);
      active--;
    }));
  });
  gate.resolve();
  await Promise.all(queued);
  assert.equal(overlap, 1);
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

test("opening another window joins the same image until its last owner closes it", async () => {
  const world = new World(), mac = new Device(world, []);
  const [a, b] = await world.finish(Promise.all([Orbit.open(mac.host(), [], mac.setup()), Orbit.open(mac.host(), [], mac.setup())]));
  assert.ok(a === b);
  assert.equal(mac.disk.watchers, 1);
  await world.finish(a.close());
  assert.equal(mac.disk.watchers, 1);
  await world.finish(b.close());
  assert.equal(mac.disk.watchers, 0);
});

test("a missing dependency stops startup, even when the dependant was fixed", { tags: ["runtime.missing-provider"] }, async () => {
  const words = { en: "Missing", zh: "缺少" }, ghost = contract({ id: "ghost", words });
  const child = contract({ id: "child", fixed: true, words, needs: [ghost] });
  const mac = new Device(new World(), [{ of: child, load: async () => ({ default: implement(child, () => ({})) }) }]);
  await assert.rejects(mac.open(), /ghost/);
});

test("renewing the device keeps the workspace and uses the new device on the next act", async () => {
  const world = new World(), device = { id: "original" }, mac = new Device(world, modules, "me", { device });
  const first = await mac.open();
  await world.finish(first.me.call(createTask, { title: "before" }));
  await mac.close();
  device.id = "renewed";
  const again = await mac.open();
  const made = await world.finish(again.me.call(createTask, { title: "after" }));
  assert.equal((await world.finish(again.store.log.find(made.act!)))?.device, "renewed");
  assert.equal([...again.me.all(tasks)].length, 2);
});

test("an asynchronous job waiting for its own key is refused before the timeout", async () => {
  const world = new World(), of = contract({ id: "wait", name: { en: "Jobs", zh: "作业" } });
  let result: string | undefined;
  const mac = new Device(world, [{ of, load: async () => ({ default: implement(of, context => {
    void context.work.run({ keys: ["save"] }, async caller => {
      await Promise.resolve();
      await context.work.run({ keys: ["save"], signal: caller.signal }, async () => {});
    }).catch(error => { result = error.reason; });
    return {};
  }) }) }]);
  const orbit = await mac.open();
  await world.finish(orbit.part(of.id).start());
  assert.equal(result, "loop");
});

test("work that yields to the window keeps its slot while a silent job releases it", async () => {
  const world = new World(), of = contract({ id: "jobs", name: { en: "Jobs", zh: "作业" } });
  const results: string[] = [];
  const mac = new Device(world, [{ of, load: async () => ({ default: implement(of, context => {
    void context.work.run({ keys: ["progress"] }, async () => {
      await world.pause(40_000);
      await context.work.breathe();
      await world.pause(40_000);
      return "finished";
    }).then(word => results.push(word), error => results.push(error.code));
    return {};
  }) }) }]);
  const orbit = await mac.open();
  await world.finish(orbit.part(of.id).start());
  assert.deepEqual(results, ["finished"]);
  await mac.close();
});

test("a frozen cleanup cannot hold the next cleanup or quitting hostage", async () => {
  const world = new World(), of = contract({ id: "slow", name: { en: "Slow", zh: "慢" } });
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
