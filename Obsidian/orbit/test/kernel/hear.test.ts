import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, implement, operation, Refusal, shape, signal, switchModule, type Context, type Module } from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";

const words = { en: "Hear", zh: "听" };
const ping = signal<number>("ping");

function emitterPart(): { readonly part: Module; emit(n?: number): void } {
  const of = contract({ id: "emitter", name: words, fixed: true });
  let context: Context | undefined;
  return {
    part: { of, load: async () => ({ default: implement(of, ctx => { context = ctx; return {}; }) }) },
    emit: (n = 1) => context!.emit(ping, n),
  };
}

const reportedAt = (orbit: { readonly problems: readonly { readonly where: string; readonly error: unknown }[] }, where: string) =>
  orbit.problems.filter(one => one.where === where);

test("a module switched off leaves the signals it heard before it finishes stopping, while the emitter stays on", async t => {
  const world = new World(1), gate = Promise.withResolvers<void>();
  const emitter = emitterPart();
  const hearerOf = contract({ id: "hearer", name: words, needs: [emitter.part.of] });
  let heard = 0;
  const hearer: Module = {
    of: hearerOf,
    load: async () => ({ default: implement(hearerOf, context => {
      context.hear(ping, () => { heard += 1; });
      context.defer(() => gate.promise);
      return {};
    }) }),
  };
  const mac = new Device(world, [emitter.part, hearer]), orbit = await mac.open();
  t.after(async () => { gate.resolve(); await world.finish(orbit.close()); });
  await world.finish(orbit.part("emitter").start());
  await world.finish(orbit.part("hearer").start());
  let switched = false;
  const switching = orbit.me.call(switchModule, { module: "hearer", on: false, for: "device" }, { press: orbit.press() });
  void switching.then(() => { switched = true; }, () => { switched = true; });
  for (let i = 0; i < 200 && !switched; i++) await world.run(world.now + 5);
  await world.run(world.now + 5);
  assert.equal(orbit.part("emitter").state, "running");
  emitter.emit(1);
  await world.run(world.now + 5);
  assert.deepEqual(reportedAt(orbit, ping.id).map(one => [one.where, String((one.error as Error).message)]), []);
  assert.deepEqual([...orbit.problems].map(one => [one.where, String((one.error as Error).message)]), []);
  assert.equal(orbit.count()["hears"], 0, "the stopped module's listener has already left the signal");
  assert.equal(heard, 0);
});

test("a module that throws while starting and still awaits cleanup leaves no aborted listener behind", async t => {
  const world = new World(2), gate = Promise.withResolvers<void>();
  const emitter = emitterPart();
  const brokenOf = contract({ id: "broken", name: words });
  let registered = false;
  const broken: Module = {
    of: brokenOf,
    load: async () => ({ default: implement(brokenOf, context => {
      context.hear(ping, () => {});
      context.defer(() => gate.promise);
      registered = true;
      throw new Error("cannot start");
    }) }),
  };
  const mac = new Device(world, [emitter.part, broken]), orbit = await mac.open();
  t.after(async () => { gate.resolve(); await world.finish(orbit.close()); });
  await world.finish(orbit.part("emitter").start());
  const starting = orbit.part("broken").start().catch(error => error);
  for (let i = 0; i < 200 && !registered; i++) await world.run(world.now + 5);
  await world.run(world.now + 5);
  emitter.emit(1);
  await world.run(world.now + 5);
  assert.deepEqual(reportedAt(orbit, ping.id).map(one => [one.where, String((one.error as Error).message)]), []);
  assert.equal(orbit.count()["hears"], 0, "the failed module's listener has already left the signal");
  assert.ok(orbit.problems.every(one => !/the callback is over/.test(String((one.error as Error).message))));
  gate.resolve();
  await world.run(world.now);
  const failure = await world.finish(starting);
  assert.ok(failure instanceof Refusal && failure.reason === "failed");
  assert.deepEqual(orbit.problems.filter(one => one.where === brokenOf.id).map(one => (one.error as Error).message), ["cannot start"]);
});

test("closing a view while an async listener is still running leaves no aborted-listener problem", async t => {
  const world = new World(3), gate = Promise.withResolvers<void>();
  const emitter = emitterPart();
  const mac = new Device(world, [emitter.part]), orbit = await mac.open();
  t.after(async () => { gate.resolve(); await world.finish(orbit.close()); });
  await world.finish(orbit.part("emitter").start());
  const stop = new AbortController(), stay = orbit.stay(orbit.me, stop.signal);
  stay.on(ping, async () => { await gate.promise; });
  emitter.emit(1);
  await world.run(world.now);
  stop.abort();
  await world.run(world.now);
  assert.deepEqual(reportedAt(orbit, ping.id), []);
  assert.ok(orbit.problems.every(one => !/the callback is over/.test(String((one.error as Error).message))));
  assert.equal(orbit.count()["hears"], 0, "the closed view's listener has left the signal");
});

test("a living listener's thrown error still reaches the log", async t => {
  const world = new World(4);
  const emitter = emitterPart();
  const livingOf = contract({ id: "living", name: words });
  const living: Module = {
    of: livingOf,
    load: async () => ({ default: implement(livingOf, context => {
      context.hear(ping, async () => { throw new Error("listener failed"); });
      return {};
    }) }),
  };
  const mac = new Device(world, [emitter.part, living]), orbit = await mac.open();
  t.after(async () => { await world.finish(orbit.close()); });
  await world.finish(orbit.part("emitter").start());
  await world.finish(orbit.part("living").start());
  emitter.emit(1);
  await world.run(world.now);
  assert.deepEqual(reportedAt(orbit, ping.id).map(one => (one.error as Error).message), ["listener failed"]);
});

test("a Refusal('off') from another stopped module inside a living listener still reaches the log", async t => {
  const world = new World(5);
  const emitter = emitterPart();
  const pingOp = operation({
    id: "dep.ping", feature: "ops.dispatch", does: "read", agent: "may", name: words, what: words,
    input: shape({}), output: shape({}),
  });
  const depOf = contract({ id: "dep", name: words, operations: { ping: pingOp } });
  const dep: Module = { of: depOf, load: async () => ({ default: implement(depOf, () => ({ operations: { ping: () => ({}) } })) }) };
  const callerOf = contract({ id: "caller", name: words });
  const caller: Module = {
    of: callerOf,
    load: async () => ({ default: implement(callerOf, context => {
      context.hear(ping, async (_, speaker) => { await speaker.call(pingOp, {}); });
      return {};
    }) }),
  };
  const mac = new Device(world, [emitter.part, dep, caller]), orbit = await mac.open();
  t.after(async () => { await world.finish(orbit.close()); });
  await world.finish(orbit.part("emitter").start());
  await world.finish(orbit.part("dep").start());
  await world.finish(orbit.part("caller").start());
  await world.finish(orbit.me.call(switchModule, { module: "dep", on: false, for: "device" }, { press: orbit.press() }));
  await world.run(world.now);
  assert.equal(orbit.part("caller").state, "running");
  emitter.emit(1);
  await world.run(world.now);
  const found = reportedAt(orbit, ping.id);
  assert.equal(found.length, 1);
  assert.ok(found[0]!.error instanceof Refusal && found[0]!.error.reason === "off");
  assert.match(String((found[0]!.error as Error).message), /switched off|no longer running/);
});
