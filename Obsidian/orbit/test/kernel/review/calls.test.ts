import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, leaving, offer, service, signal, updateSettings, type Caller } from "../../../src/kernel/index.ts";
import { add, added, count, counted, desk, drive, fetchTitle, hang, notes, rename, send, settle, size, start, title, words } from "./desk.ts";

test("on leaving, a listener can finish a save beside one that stalls, within the same two seconds", async () => {
  const of = contract({ id: "window" }), missing = service("net", { en: "No network", zh: "没有网络" });
  let limit = 0, finished = false;
  const { world, orbit } = await start([drive(of, context => {
    assert.throws(() => context.use(missing), { code: "off", says: missing.missing });
    context.hear(leaving, () => new Promise(() => {}));
    context.hear(leaving, async ({ until }, caller) => {
      limit = Date.parse(until);
      await world.pause(100);
      await caller.call(add, { title: "last" });
      finished = true;
    });
    return {};
  })]);
  await world.finish(orbit.part(of.id).start());
  const now = world.now;
  const ended = await world.finish(orbit.leaving().then(() => world.now));
  assert.equal(limit, Math.floor(now + 2000));
  assert.equal(finished, true);
  assert.equal(ended, now + 2000);
  await world.finish(orbit.close());
});

test("a provider binds the device by default, and uses a named caller only for that turn", async () => {
  const port = service<{ person: string; signal: AbortSignal }>("file"), of = contract({ id: "desk-provider" });
  const { world, device, orbit } = await start();
  await device.close();
  const { Orbit } = await import("../../../src/kernel/index.ts");
  let who = "";
  const bound = await world.finish(Orbit.open(device.host(), [drive(of, (context, caller) => {
    const local = context.use(port);
    const scoped = context.use(port, caller);
    assert.notEqual(scoped.signal === local.signal, true);
    assert.ok(scoped.signal === caller.signal);
    who = local.person;
    return {};
  })], { person: orbit.person, services: [offer(port, { for: ({ by, signal }) => ({ person: by.person, signal }) })] }));
  await world.finish(bound.part(of.id).start());
  assert.equal(who, orbit.person);
  await world.finish(bound.close());
});

test("R1 what a person sends is saved although its dialog closes at once", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  const closing = new AbortController(), stay = orbit.stay(me, closing.signal);
  const call = stay.call(rename, { id: key, title: "typed" });
  closing.abort();
  await settle(world, call);
  assert.equal(title(orbit, key), "typed");
});

test("R2b a click works while two pictures of a view are drawn", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  const stay = orbit.stay(me, new AbortController().signal), drawn = Promise.withResolvers<void>();
  stay.live(notes, {}, () => drawn.promise as any);
  await world.run(world.now + 10);
  assert.equal(await settle(world, me.call(rename, { id: key, title: "second" })), "done");
  const result = await settle(world, (async () => stay.call(rename, { id: key, title: "third" }))());
  drawn.resolve();
  assert.equal(result, "done");
});

test("R4 a chain over a signal and a view ends after eight steps", async () => {
  const told = signal<string>("index.told");
  const of = contract({ id: "index", name: words("index"), needs: [desk], reads: [notes], follows: { count: { event: counted, runs: "once", feature: "desk.notes" } } });
  const { world, orbit, me, make } = await start([drive(of, context => ({ follows: { count: (happened: any, caller: Caller) => context.emit(told, happened.record, caller) } }))]);
  const key = await make(), stay = orbit.stay(me, new AbortController().signal);
  stay.on(told, key => void stay.call(count, { id: key }).then(undefined, () => undefined));
  await settle(world, me.call(count, { id: key }), 2000);
  const steps = orbit.me.get(notes, key)!.count!;
  assert.ok(steps <= 10, steps + " automatic acts in two seconds");
});

test("R4b a chain over a setting ends after eight steps", async () => {
  const of = contract({ id: "index", name: words("index"), needs: [desk] });
  const { world, orbit } = await start([drive(of, context => {
    context.settings([size], () => context.work.once("grow", "soon", async caller => { await caller.call(updateSettings, { set: { "desk.size": context.setting(size) + 1 }, for: "person" }); }));
    return {};
  })]);
  void orbit.part("index").start();
  await world.run(world.now + 2000);
  assert.ok(orbit.me.setting(size) <= 10, orbit.me.setting(size) + " automatic acts in two seconds");
});

test("R6 a call whose preparation never ends is given up after its minute", async () => {
  const { world, me, make } = await start(), key = await make();
  hang.look = () => new Promise(() => {});
  const result = await settle(world, me.call(fetchTitle, { id: key }), 600_000);
  hang.look = undefined;
  assert.equal(result, "too-long");
});

test("R6b stopping a call that hangs ends it", async () => {
  const { world, me, make } = await start(), key = await make();
  hang.look = () => new Promise(() => {});
  const call = me.call(fetchTitle, { id: key });
  await world.run(world.now + 10);
  call.stop();
  const result = await settle(world, call, 600_000);
  hang.look = undefined;
  assert.notEqual(result, "pending");
});

test("R6c an external action that never ends is given up, and its key is free to ask", async () => {
  const { world, me, make } = await start(), key = await make();
  hang.send = () => new Promise(() => {});
  void me.call(send, { id: key }, { key: "k" }).then(undefined, () => undefined);
  await world.run(world.now + 600_000);
  const result = await settle(world, me.call(send, { id: key }, { key: "k" }));
  hang.send = undefined;
  assert.notEqual(result, "pending");
});

test("R17 an external action that was done is not called undone because the view closed", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  const closing = new AbortController(), stay = orbit.stay(me, closing.signal);
  let sent = false, message = "";
  hang.send = async () => { sent = true; closing.abort(); return "sent"; };
  await settle(world, stay.call(send, { id: key }).then(undefined, (error: any) => { message = error.message; }));
  hang.send = undefined;
  assert.ok(sent);
  assert.doesNotMatch(message, /nothing was changed/);
});

test("R22 two quick changes to two fields of a record are both saved", async () => {
  const { world, device, orbit, me, make } = await start(), key = await make();
  device.disk.slow = 300;
  const first = me.call(rename, { id: key, title: "typed" }), second = me.call(count, { id: key });
  const results = await Promise.all([settle(world, first, 5000), settle(world, second, 5000)]);
  assert.deepEqual(results, ["done", "done"]);
});
