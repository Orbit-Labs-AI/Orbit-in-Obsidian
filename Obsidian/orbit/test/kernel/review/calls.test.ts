import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, implement, leaving, offer, operation, Orbit, service, shape, signal, switchModule, text, updateSettings, type Caller, type Eye } from "../../../src/kernel/index.ts";
import { add, added, count, counted, desk, drive, fetchTitle, hang, notes, rename, send, settle, size, start, title, words } from "./desk.ts";

test("a write inspects frozen input and loses its reading eye before committing", { tags: ["ops.dispatch"] }, async () => {
  const check = operation({ id: "inspect.note", name: words("inspect"), what: words("inspect"), feature: "inspect.note", agent: "may", does: "write", says: () => "inspect", input: shape({ id: text(100) }), writes: [] });
  const of = contract({ id: "inspect", reads: [notes], operations: { check } });
  let held: Eye;
  const { world, device, me, make } = await start([drive(of, () => ({ operations: { check: {
    async look(input: { id: string }, eye: Eye) {
      held = eye;
      assert.ok(eye.get(notes, input.id));
      assert.throws(() => { input.id = "changed"; }, TypeError);
    },
    do(_: unknown, { id }: { id: string }) {
      assert.equal(held.signal.aborted, true);
      assert.equal(held.get(notes, id), undefined);
    },
  } } }))]);
  await world.finish(me.call(check, { id: await make() }));
  await device.close();
});

test("on leaving, a listener can finish a save beside one that stalls, within the same three seconds", { tags: ["runtime.quit-flush"] }, async () => {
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
  assert.equal(limit, Math.floor(now + 3000));
  assert.equal(finished, true);
  assert.equal(ended, now + 3000);
  await world.finish(orbit.close());
});

test("a provider binds the device by default, and uses a named caller only for that turn", { tags: ["runtime.service-registry"] }, async () => {
  const port = service<{ person: string; signal: AbortSignal }>("file"), of = contract({ id: "desk-provider" });
  const { world, device, orbit } = await start();
  await device.close();
  let who = "", ends: readonly AbortSignal[] = [];
  const host = { ...device.host(), person: { id: orbit.person, name: "Ada Chen" } };
  const bound = await world.finish(Orbit.open(host, [drive(of, (context, caller) => {
    assert.equal(context.nameOf(context.me), host.person.name);
    const local = context.use(port);
    const scoped = context.use(port, caller);
    assert.notEqual(scoped.signal === local.signal, true);
    ends = [local.signal, scoped.signal, caller.signal];
    assert.deepEqual(ends.map(signal => signal.aborted), [false, false, false]);
    who = local.person;
    return {};
  })], { workspace: { kind: "solo", name: "" }, person: orbit.person, services: [offer(port, { for: ({ by, signal }) => ({ person: by.person, signal }) })] }));
  await world.finish(bound.part(of.id).start());
  assert.deepEqual(ends.map(signal => signal.aborted), [false, true, true]);
  assert.equal(who, orbit.person);
  assert.equal(bound.me.nameOf(orbit.person), "Ada Chen");
  assert.equal(bound.me.nameOf("other"), "other");
  await world.finish(bound.close());
});

test("a draw has its own caller, reads as its viewer and cannot borrow the stay to write", async () => {
  const { world, orbit, me, make } = await start(), key = await make();
  const agent = { person: "ada", agent: { id: "helper" } }, closing = new AbortController();
  const stay = orbit.stay(orbit.as(agent, "agent"), closing.signal);
  const turns: Caller[] = [];
  let denied = "";
  stay.live(notes, {}, (_, __, caller) => {
    turns.push(caller);
    void stay.call(rename, { id: key, title: "wrong" }).then(undefined, (e: any) => { denied = e.code; });
  });
  await world.run();
  assert.deepEqual(stay.by, agent);
  assert.deepEqual(turns[0]!.by, agent);
  assert.equal(turns[0]!.signal.aborted, true);
  assert.equal(denied, "over");
  assert.equal(me.get(notes, key)!.title, "first");
  closing.abort();
});

test("two views share a read, react to the record it used and keep the agent that changed it", async () => {
  const get = operation({ id: "find.title", name: words("find"), what: words("title"), agent: "may", feature: "find.title", does: "read", input: shape({ id: text(100) }), output: text(100) });
  const of = contract({ id: "find", needs: [desk], reads: [notes], operations: { get } });
  let reads = 0;
  const { world, orbit, make } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    get({ id }, eye) { reads++; return eye.get(notes, id)!.title; },
  } })) }) }]);
  const key = await make(), other = await make("unrelated"), seen: string[] = [];
  const stop = [1, 2].map(() => orbit.me.answer(get, { id: key }, (value, caller) => { seen.push(value + ":" + (caller.by.agent?.id ?? "me")); }));
  await world.run();
  await world.finish(orbit.me.call(rename, { id: other, title: "elsewhere" }));
  await world.finish(orbit.as({ person: "ada", agent: { id: "helper" } }, "agent").call(rename, { id: key, title: "next" }, { expect: orbit.me.get(notes, key)!.$.revision }));
  assert.equal(reads, 2);
  assert.deepEqual(seen, ["first:me", "first:me", "next:helper", "next:helper"]);
  for (const end of stop) end();
});

test("a failed answer keeps old and new observations until a success replaces them", { tags: ["ops.dispatch"] }, async () => {
  const read = operation({ id: "watch.title", name: words("watch"), what: words("title"), agent: "may", feature: "watch.title", does: "read", input: shape({}), output: text(100) });
  const of = contract({ id: "watch", reads: [notes], operations: { read } });
  let calls = 0, first = "", second = "";
  const { world, me, make } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    read(_, eye) {
      calls++;
      if (calls === 3) throw new Error("before reading");
      const title = eye.get(notes, calls === 1 ? first : second)!.title;
      if (calls === 2) throw new Error("after reading");
      return title;
    },
  } })) }) }]);
  first = await make("first");
  second = await make("second");
  const seen: string[] = [];
  const stop = me.answer(read, {}, value => seen.push(value), () => seen.push("failed"));
  await world.run();
  for (const id of [first, second, first, first, second]) {
    await world.finish(me.call(rename, { id, title: "title " + calls }, { expect: me.get(notes, id)!.$.revision }));
    await world.run();
  }
  stop();
  assert.deepEqual(seen, ["first", "failed", "failed", "title 2", "title 4"]);
});

test("a second subscriber retries a failed first observation without polling or replaying the failure", { tags: ["ops.dispatch"] }, async () => {
  const read = operation({ id: "watch.title", name: words("watch"), what: words("title"), agent: "may", feature: "watch.title", does: "read", input: shape({}), output: text(100) });
  const of = contract({ id: "watch", operations: { read } });
  let calls = 0;
  const { world, me } = await start([{ of, load: async () => ({ default: implement(of, () => ({ operations: {
    read() { if (!calls++) throw new Error("no source yet"); return "ok"; },
  } })) }) }]);
  const seen: string[] = [], watch = () => me.answer(read, {}, value => seen.push(value), () => seen.push("failed"));
  const first = watch();
  await world.run();
  assert.equal(calls, 1);
  const second = watch(), third = watch();
  await world.run();
  assert.equal(calls, 2);
  assert.deepEqual(seen, ["failed", "ok", "ok", "ok"]);
  first(); second(); third();
});

test("switching off while alarms start is quiet, but a real alarm failure is reported", { tags: ["jobs.contain-failures"] }, async () => {
  const of = contract({ id: "alarm", alarms: true });
  let attempt = 0;
  const { world, orbit, device } = await start([drive(of, () => ({ alarms() {
    if (!attempt++) throw new Error("broken alarm");
    return new Promise(() => {});
  } }))]);
  device.wake();
  await world.run(world.now + 10);
  await world.finish(orbit.me.call(switchModule, { module: of.id, on: false, for: "person" }, { press: orbit.press() }));
  await world.run();
  assert.equal(attempt, 2);
  assert.deepEqual(orbit.problems.map(p => String(p.error)), ["Error: broken alarm"]);
});

test("the alarm part starts after records are ready and rearms on wake but rejects an invalid moment", { tags: ["store.collection-readiness"] }, async () => {
  const of = contract({ id: "clock", alarms: true });
  let calls = 0;
  const { world, device, orbit } = await start([drive(of, context => ({ alarms(caller: Caller) {
    assert.ok(!caller.signal.aborted);
    calls++;
    assert.throws(() => context.work.at("not a date", "bad", () => {}), { code: "invalid" });
  } }))]);
  assert.equal(calls, 1);
  device.wake();
  await world.run();
  assert.equal(calls, 2);
  assert.equal(orbit.problems.length, 0);
  await device.close();
});

test("unloading settings after a switch cannot restart a fixed module or rearm its alarms during close", async () => {
  const of = contract({ id: "always", fixed: true, alarms: true });
  let armed = 0;
  const { world, orbit, device } = await start([drive(of, () => ({ alarms() { armed++; } }))]);
  await world.finish(orbit.me.call(switchModule, { module: "desk", on: false, for: "person" }, { press: orbit.press() }));
  await device.close();
  assert.equal(orbit.part("always").on, false);
  assert.equal(armed, 1);
  assert.deepEqual(orbit.problems.map(p => String(p.error)), []);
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
