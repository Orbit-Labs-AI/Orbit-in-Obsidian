import { test } from "node:test";
import assert from "node:assert/strict";
import { collection, contract, implement, operation, operationEnded, Refusal, shape, signal, switchModule, text, thrown, writes, type Context, type Module, type Speaker } from "../../src/kernel/index.ts";
import { createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { Device, World } from "../kit/world/world.ts";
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
    await world.finish(orbit.show("tasks.board", { show() {} }, stop.signal));
    await world.finish(orbit.me.call(createTask, { title: "Cycle " + i }));
    for (const on of [false, true]) await world.finish(orbit.me.call(switchModule, { module: "tasks", on, for: "person" }, { press: orbit.press() }));
    stop.abort();
  }
  await world.finish(orbit.still());
  const after = orbit.count();
  for (const key of ["jobs", "timers", "frames", "lives", "hears", "watching"]) assert.equal(after[key], before[key], key);
  await mac.close();
});

const sample = operation({ name: "probe.sample", does: "read", words, input: shape({ value: text(100) }) });

const local = collection({ id: "probe.local", feature: "ops.dispatch", place: "device", key: { id: text(30) }, fields: { value: text(30) } });
const failingSave = operation({ id: "probe.save", name: words, what: words, feature: "ops.dispatch", does: "write", silent: true, agent: "may",
  input: shape({}), writes: [writes(local, { create: true, fields: ["value"] })] });

async function listening() {
  const world = new World(), of = contract({ id: "probe", words, collections: [local], operations: { sample, failingSave } });
  let context!: Context;
  const error = new TypeError("marked words");
  const part: Module = { of, load: async () => ({ default: implement(of, here => {
    context = here;
    return { operations: { failingSave: () => { throw error; }, sample: { do: (_, input) => {
      world.now += 7;
      if (input.value === "fail") throw error;
      if (input.value === "refuse") throw new Refusal("marked path", "marked message");
    } } } };
  }) }) };
  const device = new Device(world, [part]), orbit = await device.open();
  await world.finish(orbit.part(of.id).start());
  return { orbit, world, device, context, error };
}

test("operationEnded gives the caller kind, duration and declared codes, never a caller, key, input or arbitrary string", { tags: ["ops.dispatch"] }, async () => {
  const { orbit, world, device, context } = await listening();
  const seen: unknown[] = [];
  context.hear(operationEnded, value => { seen.push(value); });
  const agent = orbit.as({ person: "marked", agent: { id: "marked" } }, "agent");
  const automatic = orbit.as({ person: "marked" }, "automatic");
  for (const who of [orbit.me, agent, automatic]) await world.finish(who.call(sample, { value: "marked" }));
  await assert.rejects(world.finish(context.own.call(sample, { value: "marked" })), { code: "not-allowed" });
  await assert.rejects(world.finish(orbit.me.call(sample, { value: "refuse" })), /marked message/);
  await assert.rejects(world.finish(orbit.me.call(sample, { value: "marked".repeat(20) }, { key: "marked" })));
  await assert.rejects(world.finish(orbit.me.call({ ...sample, id: "marked" }, { value: "marked" })));
  assert.deepEqual(seen, [
    ...["person", "agent", "automatic"].map(who => ({ op: sample.id, who, ms: 7, result: "done" })),
    { op: sample.id, who: "module", ms: 0, result: "refused", code: "not-allowed" },
    { op: sample.id, who: "person", ms: 7, result: "refused", code: "unknown" },
    { op: sample.id, who: "person", ms: 0, result: "refused", code: "invalid" },
  ]);
  await device.close();
});

test("a failure reaches its caller before either observer; a broken observer cannot report itself", { tags: ["jobs.contain-failures"] }, async () => {
  const { orbit, world, device, context, error } = await listening();
  const seen: unknown[] = [], faults: unknown[] = [];
  context.hear(operationEnded, value => { seen.push(value); throw new Error("observer"); });
  context.hear(thrown, async value => { faults.push(value); throw new Error("observer"); });
  await world.finish(orbit.me.call(sample, { value: "fail" }).then(
    () => assert.fail("unexpected success"),
    reason => { assert.ok(reason instanceof Refusal); assert.equal(reason.code, "failed"); assert.equal(seen.length + faults.length, 0); },
  ));
  assert.deepEqual(seen, [{ op: sample.id, who: "person", ms: 7, result: "failed" }]);
  assert.deepEqual(faults, [{ where: sample.id, error }]);
  assert.equal(orbit.problems.filter(p => (p.error as Error).message === "observer").length, 2);
  await device.close();
});

test("an operation begun by an observer does not start another frame of observations", { tags: ["ops.dispatch"] }, async () => {
  const { orbit, world, device, context } = await listening();
  let count = 0;
  context.hear(operationEnded, async (_, caller) => {
    if (++count > 1) return;
    await caller.call(sample, { value: "observe" });
  });
  await world.finish(orbit.me.call(sample, { value: "first" }));
  assert.equal(count, 1);
  await device.close();
});

test("an observer's own failing device write cannot cause a second error signal", { tags: ["jobs.contain-failures"] }, async () => {
  const { orbit, world, device, context } = await listening();
  let count = 0;
  context.hear(thrown, async () => {
    if (++count > 1) return;
    await assert.rejects(Promise.resolve(context.own.call(failingSave, {})), { code: "failed" });
  });
  orbit.report("probe", new Error("first"));
  await world.run();
  assert.equal(count, 1);
  assert.ok(orbit.problems.some(({ where }) => where === failingSave.id));
  await device.close();
});

test("an unobserved answer schedules nothing, and leaving detaches both observers", { tags: ["ops.dispatch"] }, async () => {
  const { orbit, world, device } = await listening();
  const stop = new AbortController(), stay = orbit.stay(orbit.me, stop.signal);
  const seen: unknown[] = [];
  for (const watched of [false, true, false]) {
    if (watched) {
      stay.on(operationEnded, value => { seen.push(value); });
      stay.on(thrown, value => { seen.push(value); });
    }
    const before = world.steps, prior = seen.length;
    await world.finish(orbit.me.call(sample, { value: "marked" }).then(() => { assert.equal(seen.length, prior); }));
    if (!watched) assert.equal(world.steps, before);
    if (watched) stop.abort();
  }
  assert.equal(seen.length, 1);
  await device.close();
});
