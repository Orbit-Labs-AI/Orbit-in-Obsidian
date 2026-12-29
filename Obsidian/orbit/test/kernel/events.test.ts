import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, implement, signal, switchModule, type Context, type Module, type Speaker } from "../../src/kernel/index.ts";
import { createTask, taskBoard, tasks } from "../kit/world/contracts/tasks.ts";
import { Device, screenFor, World } from "../kit/world/world.ts";
import { modules } from "../kit/world/modules/index.ts";

const words = { en: "Listen", zh: "监听" };
const ping = signal<number>("ping");

test("a throwing view, filter or signal listener cannot hide a change from another view", { tags: ["jobs.contain-failures"] }, async () => {
  const world = new World(), of = contract({ id: "probe", words });
  let report!: Context;
  const part: Module = { of, load: async () => ({ default: implement(of, context => { report = context; return {}; }) }) };
  const mac = new Device(world, [...modules, part]), orbit = await mac.open();
  await world.finish(orbit.part(of.id).start());
  const stop = new AbortController(), stay = orbit.stay(orbit.me, stop.signal);
  const seen: string[] = [];
  const error = () => { throw new Error("bad observer"); };
  stay.live(tasks, {}, error);
  stay.live(tasks, { where: error }, error);
  stay.live(tasks, {}, async () => error());
  stay.live(tasks, {}, rows => { if (rows.length) seen.push(rows[0]!.title); });
  stay.on(ping, error);
  stay.on(ping, async () => error());
  stay.on(ping, value => { seen.push(String(value)); });
  report.emit(ping, 1);
  await world.finish(orbit.me.call(createTask, { title: "work" }));
  assert.deepEqual(seen, ["1", "work"]);
  assert.ok(orbit.problems.filter(p => p.where === "ping").length >= 2);
  assert.ok(orbit.problems.filter(p => p.where === "tasks").length >= 3);
  stop.abort();
  await mac.close();
});

test("signals cannot bounce forever, including across an await, and a saved caller expires", async () => {
  const world = new World(), of = contract({ id: "signals", words });
  let context!: Context, last!: Speaker, count = 0;
  const part: Module = { of, load: async () => ({ default: implement(of, ctx => {
    context = ctx;
    ctx.hear(ping, async (n, caller) => {
      last = caller;
      await Promise.resolve();
      if (++count < 20) ctx.emit(ping, n + 1, caller);
    });
    return {};
  }) }) };
  const mac = new Device(world, [...modules, part]), orbit = await mac.open();
  await world.finish(orbit.part(of.id).start());
  context.emit(ping, 0);
  await world.run();
  assert.equal(count, 8);
  assert.match(String(orbit.problems.at(-1)?.error), /automatic steps/);
  await assert.rejects(Promise.resolve(last.call(createTask, { title: "late" })), { reason: "over" });
  await mac.close();
});

test("a live row, a signal and scheduled work keep the original act across an await", { tags: ["events.workspace-stream"] }, async () => {
  const world = new World(), of = contract({ id: "chain", words, reads: [tasks] });
  let deliveries = 0;
  const calls: string[] = [];
  const watch = implement(of, context => {
    context.live(tasks, {}, async rows => {
      if (!rows.length || deliveries > 12) return;
      await Promise.resolve();
      context.emit(ping, ++deliveries);
    });
    context.hear(ping, async n => {
      await Promise.resolve();
      await context.work.run({ lane: "now" }, async caller => {
        const result = await caller.call(createTask, { title: "automatic" + n });
        if (result.act) calls.push(result.act);
      });
    });
    return {};
  });
  const mac = new Device(world, [...modules, { of, load: async () => ({ default: watch }) }]);
  const orbit = await mac.open();
  await world.finish(orbit.part(of.id).start());
  const first = await world.finish(orbit.me.call(createTask, { title: "start" }));
  await world.run();
  assert.ok(calls.length && calls.length <= 8);
  assert.match(String(orbit.problems.at(-1)?.error), /automatic steps/);
  let cause = first.act, steps = 0;
  for (const id of calls) {
    const act = await world.finish(orbit.store.log.find(id));
    assert.equal(act?.cause, cause);
    assert.ok(act?.hops && act.hops > steps);
    steps = act.hops;
    cause = id;
  }
});

test("opening and disabling a view ten times leaves no watches or scheduled work", async () => {
  const world = new World(), mac = new Device(world, modules), orbit = await mac.open(), before = orbit.count();
  for (let i = 0; i < 10; i++) {
    const stop = new AbortController();
    await world.finish(orbit.show(taskBoard, screenFor({ show() {} }, stop.signal)));
    await world.finish(orbit.me.call(createTask, { title: "Cycle " + i }));
    for (const on of [false, true]) await world.finish(orbit.me.call(switchModule, { module: "tasks", on, for: "person" }, { press: orbit.press() }));
    stop.abort();
  }
  await world.finish(orbit.still());
  const after = orbit.count();
  for (const key of ["jobs", "timers", "frames", "lives", "hears", "watching"]) assert.equal(after[key], before[key], key);
  await mac.close();
});
