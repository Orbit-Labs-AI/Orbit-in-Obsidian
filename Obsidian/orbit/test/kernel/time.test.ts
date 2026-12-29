import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { postComment } from "../kit/world/contracts/comments.ts";
import { changeTask, createTask, taskBoard, tasks } from "../kit/world/contracts/tasks.ts";
import { contract, implement, type Module } from "../../src/kernel/index.ts";
import { Work } from "../../src/kernel/work.ts";
import { modules } from "../kit/world/modules/index.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, screenFor, World } from "../kit/world/world.ts";

const HOUR = 3_600_000;

test("a quiet hour costs nothing: no wake-up, no file, no timer", async () => {
  const world = new World(1), mac = new Device(world, modules), orbit = await mac.open();
  await world.finish(orbit.me.call(createTask, { title: "x" }));
  await world.finish(orbit.me.call(postComment, { on: "x", text: "y" }));
  await world.run();
  const before = [world.steps, JSON.stringify([mac.disk.count, mac.local.count])];
  await world.run(world.now + HOUR);
  deepStrictEqual([world.steps, JSON.stringify([mac.disk.count, mac.local.count])], before);
  strictEqual(world.waiting, 0);
});

test("an alarm rings at its moment, right after three days of sleep, once, and not when its part is gone", async () => {
  const rang: number[] = [], alarm = contract({ id: "alarm", name: { en: "Alarm", zh: "提醒" }, gives: [], collections: [] });
  let set!: (moment: number) => void;
  const part: Module = { of: alarm, load: async () => ({ default: implement(alarm, context => { set = moment => context.work.at(new Date(moment).toISOString(), "one", () => { rang.push(moment); }); return {}; }) }) };
  const world = new World(2), mac = new Device(world, [part]), orbit = await mac.open();
  await world.finish(orbit.part("alarm").start());
  const moment = world.now + 60 * 24 * HOUR;
  set(moment);
  await world.run(world.now + 59 * 24 * HOUR);
  deepStrictEqual([rang, orbit.count()["timers"]], [[], 1]);
  mac.skew += 3 * 24 * HOUR;
  mac.wake();
  await world.run(world.now + 1000);
  deepStrictEqual(rang, [moment]);
  await world.run(world.now + 9 * 24 * HOUR);
  deepStrictEqual([rang.length, orbit.count()["timers"]], [1, 0]);
  set(world.now + mac.skew + HOUR);
  await mac.close();
  await world.run();
  strictEqual(rang.length, 1);
});

test("jobs on one key take turns, all others run beside them, and no order of keys can block", async () => {
  for (let seed = 1; seed <= 200; seed++) {
    const world = new World(seed), device = new Device(world, []), work = new Work(device.clock, (_, error) => { throw error; });
    const busy = new Set<string>(), order = new Map<string, number[]>(), started: number[] = [];
    let most = 0, running = 0;
    const jobs = Array.from({ length: 40 }, (_, i) => {
      const keys = [...new Set(Array.from({ length: 1 + world.below(3) }, () => `k${world.below(5)}`))];
      return work.do(keys, "now", async () => {
        started.push(i);
        for (const key of keys) { ok(!busy.has(key), "two at once on one key"); busy.add(key); order.set(key, [...order.get(key) ?? [], i]); }
        most = Math.max(most, ++running);
        await world.pause(world.random() * 5);
        running--;
        for (const key of keys) busy.delete(key);
      });
    });
    await world.finish(Promise.all(jobs));
    for (const list of order.values()) deepStrictEqual(list, [...list].sort((a, b) => a - b), "first come, first served");
    ok(most > 1 && started.length === 40);
  }
});

test("a storm of changes is one look and one picture", { tags: ["jobs.frame-batch", "events.changed-paths"] }, async () => {
  const world = new World(4), hub = new Hub(world), [mac, mini] = [new Device(world, modules), new Device(world, modules)] as const;
  await mac.open(); await mini.open();
  await world.finish(Promise.all(Array.from({ length: 500 }, (_, i) => mac.orbit.me.call(createTask, { title: `T${i}` }))));
  await world.finish(mac.orbit.still());
  ok(mac.disk.count.rename <= 6, `${mac.disk.count.rename} files for 500 acts of one moment`);
  const pictures: number[] = [], end = new AbortController();
  void mini.orbit.show(taskBoard, screenFor({ show: (rows: unknown[]) => pictures.push(rows.length) }, end.signal));
  await world.run();
  const lists = mini.disk.count.list;
  for (let i = 0; i < 300; i++) mini.disk.tell();
  await world.finish(hub.meet(mac, "git"));
  await world.finish(hub.meet(mini, "git"));
  await world.finish(mini.orbit.still());
  ok(mini.disk.count.list - lists <= 4, `${mini.disk.count.list - lists} looks for 300 bells`);
  deepStrictEqual([pictures.at(-1), pictures.length <= 4], [200, true]);
  end.abort();
});

test("a view is asked to draw only when its answer changed", { tags: ["jobs.frame-batch"] }, async () => {
  const world = new World(5), mac = new Device(world, modules), orbit = await mac.open(), end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  await world.finish(orbit.part("tasks").start());
  const before = orbit.count()["lives"];
  const ids = (await world.finish(Promise.all(Array.from({ length: 300 }, (_, i) => orbit.me.call(createTask, { title: `T${i}`, ...(i % 3 ? {} : { due: "2027-01-01" }) }))))).map(done => done.out.id);
  const drawn = { due: 0, doing: 0, all: 0 };
  stay.live(tasks, { where: task => task.due !== null }, () => drawn.due++);
  stay.live(tasks, { where: task => task.status === "doing" }, () => drawn.doing++);
  stay.live(tasks, {}, () => drawn.all++);
  await world.run();
  deepStrictEqual(drawn, { due: 1, doing: 1, all: 1 });
  await world.finish(orbit.me.call(changeTask, { id: ids[1]!, title: "New" }));
  deepStrictEqual(drawn, { due: 1, doing: 1, all: 2 });
  await world.finish(Promise.all(ids.slice(0, 50).map(id => orbit.me.call(changeTask, { id, status: "doing" }))));
  deepStrictEqual(drawn, { due: 2, doing: 2, all: 3 });
  end.abort();
  await world.finish(orbit.me.call(changeTask, { id: ids[1]!, title: "Newer" }));
  deepStrictEqual([drawn, orbit.count()["lives"]], [{ due: 2, doing: 2, all: 3 }, before]);
});
