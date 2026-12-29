import { test } from "node:test";
import assert from "node:assert/strict";
import { contract, implement, operation, Orbit, shape, text, type Module } from "../../src/kernel/index.ts";
import { Device, World } from "../kit/world/world.ts";
import { createTask } from "../kit/world/contracts/tasks.ts";
import { modules } from "../kit/world/modules/index.ts";

const name = { en: "Deliver", zh: "送达" };
const send = operation({ id: "delivery.send", feature: "delivery.send", name, what: name, agent: "may", does: "reach",
  input: shape({ letter: text(100) }), output: shape({ reply: text(100) }), says: ({ letter }) => letter });
const request = operation({ id: "delivery.ask", feature: "delivery.send", name, what: name, agent: "asks", does: "reach",
  input: send.input, output: send.output, says: send.says });
const see = operation({ id: "delivery.see", feature: "delivery.send", name, what: name, agent: "may", does: "read", input: send.input, output: send.output });
const of = contract({ id: "delivery", name, what: name, operations: { send, request, see } });
function delivery(run: () => Promise<{ reply: string }>): Module {
  return { of, load: async () => ({ default: implement(of, () => ({
    operations: { send: { run }, request: { run }, see: ({ letter }) => ({ reply: letter }) },
  })) }) };
}
const input = { letter: "One" }, options = { key: "once" };
const secret = { reply: "only this device" };

test("a cold lookup finds a saved answer before the first log scan has run", { tags: ["ops.dispatch"] }, async () => {
  const world = new World(), source = new Device(world, modules), other = new Device(world, modules);
  const first = await world.finish((await source.open()).me.call(createTask, { title: "saved" }, options));
  for (const file of source.disk.names("log")) other.disk.put(file, source.disk.peek(file)!);
  const cold = await world.finish(Orbit.open(other.host(), modules, other.setup()));
  assert.equal(cold.store.ready, false);
  assert.deepEqual(await world.finish(cold.me.became(createTask, options.key)), { is: "done", out: first.out, act: first.act });
  assert.equal(cold.part("tasks").state, "idle");
  await world.finish(cold.close());
  await source.close();
});

test("looking up a past call starts nothing, is private to its person and agent, and respects today's rights", async () => {
  const world = new World();
  let readable = true;
  const guard = contract({ id: "rights", name, what: name, guards: true });
  const mac = new Device(world, [...modules, { of: guard, load: async () => ({ default: implement(guard, () => ({ guard: {
    may: () => ({ yes: true }), sees: () => readable,
  } })) }) }]);
  const orbit = await mac.open();
  const agent = orbit.as({ person: "me", agent: { id: "helper", session: "one" } }, "agent");
  const first = await world.finish(agent.call(createTask, { title: "secret" }, options));
  await mac.close();
  const restarted = await mac.open();
  const same = restarted.as({ person: "me", agent: { id: "helper", session: "two" } }, "agent");
  assert.deepEqual(await world.finish(same.became(createTask, options.key)), { is: "done", out: first.out, act: first.act });
  assert.equal(restarted.part("tasks").state, "idle");
  assert.equal((await restarted.me.became(createTask, options.key)).is, "never");
  readable = false;
  await assert.rejects(world.finish(same.became(createTask, options.key)), { code: "not-allowed" });
});

test("a reach dry run sends nothing, and after restart the result stays local while the effect stays single", async () => {
  let calls = 0;
  const world = new World(), mac = new Device(world, [delivery(async () => { calls++; return secret; })]);
  const orbit = await mac.open();
  assert.deepEqual((await world.finish(orbit.me.call(see, input))).out, { reply: "One" });
  const plan = (await world.finish(orbit.me.call(send, input, { ...options, dry: true }))).plan;
  assert.ok(plan?.reaches);
  assert.equal(calls, 0);
  const result = await world.finish(orbit.me.call(send, input, { ...options, plan: plan.seal }));
  assert.deepEqual(result.out, secret);
  assert.ok(result.act);
  await mac.close();
  const restarted = await mac.open();
  assert.equal((await world.finish(restarted.me.call(send, input, options))).again, true);
  assert.deepEqual(await world.finish(restarted.me.became(send, options.key)), { is: "done", out: secret, act: result.act });
  assert.equal(calls, 1);
  assert.ok(mac.disk.names().every(path => !mac.disk.peek(path)?.includes(secret.reply)));
});

test("a saved local reply without its shared receipt is uncertain, never unsent", { tags: ["ops.dispatch", "host.unknown-outcome"] }, async () => {
  const world = new World();
  let sends = 0;
  const mac = new Device(world, [delivery(async () => { sends++; return secret; })]);
  const orbit = await mac.open(), write = mac.disk.write.bind(mac.disk);
  mac.disk.write = async (path, data) => {
    if (path.startsWith("log/")) throw new Error("power lost before receipt");
    return write(path, data);
  };
  await assert.rejects(world.finish(orbit.me.call(send, input, options)));
  mac.cut("power");
  const reopened = await mac.open();
  assert.equal((await world.finish(reopened.me.became(send, options.key))).is, "uncertain");
  await assert.rejects(world.finish(reopened.me.call(send, input, options)), { code: "uncertain" });
  assert.equal(sends, 1);
});

test("revocation just before dispatch leaves no intent for a reach that never started", { tags: ["ops.check-access"] }, async () => {
  const world = new World(), access = contract({ id: "access", name, guards: true });
  let checks = 0, sends = 0, deny = 3;
  const mac = new Device(world, [delivery(async () => { sends++; return secret; }), {
    of: access, load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true, may: () => ++checks === deny ? { yes: false, code: "not-allowed", says: name } : { yes: true },
    } })) }),
  }]);
  const orbit = await mac.open();
  for (deny of [3, 4]) {
    checks = 0;
    await assert.rejects(world.finish(orbit.me.call(send, input, options)), { code: "not-allowed" });
    assert.equal(sends, 0);
    assert.equal((await world.finish(orbit.me.became(send, options.key))).is, "never");
  }
  await world.finish(orbit.me.call(send, input, options));
  assert.equal(sends, 1);
});

test("a crash after sending cannot silently send a second time", { tags: ["host.unknown-outcome"] }, async () => {
  const world = new World();
  let sends = 0;
  const mac = new Device(world, [delivery(async () => { sends++; return new Promise(() => {}); })]);
  const orbit = await mac.open();
  void orbit.me.call(send, input, options);
  await world.run(world.now + 100);
  assert.equal(sends, 1);
  mac.cut("power");
  const reopened = await mac.open();
  assert.deepEqual(await world.finish(reopened.me.became(send, options.key)), { is: "uncertain" });
  await assert.rejects(world.finish(reopened.me.call(send, input, options)), { code: "uncertain" });
  assert.equal(sends, 1);
});

test("only a resumable reach sees the original key again after a crash, with the same author, input and current permission", { tags: ["ops.dispatch"] }, async () => {
  const patch = operation({ id: "page.patch", feature: "page.patch", name, what: name, agent: "may", does: "reach", resumes: true,
    input: send.input, output: send.output, says: send.says });
  const page = contract({ id: "page", name, operations: { patch } }), access = contract({ id: "access", name, guards: true });
  const keys: string[] = [], world = new World();
  let allowed = true, writes = 0;
  const mac = new Device(world, [
    { of: page, load: async () => ({ default: implement(page, () => ({ operations: { patch: {
      async run(_, turn) {
        keys.push(turn.key);
        if (!writes) { writes++; return new Promise<never>(() => {}); }
        return secret;
      },
    } } })) }) },
    { of: access, load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true, may: () => allowed ? { yes: true } : { yes: false, code: "not-allowed", says: name },
    } })) }) },
  ]);
  const by = { person: "ada", agent: { id: "writer" } };
  void (await mac.open()).as(by, "agent").call(patch, input, options);
  await world.run(world.now + 100);
  assert.equal(writes, 1);
  mac.cut("power");
  const reopened = await mac.open(), writer = reopened.as(by, "agent");
  assert.equal((await world.finish(writer.became(patch, options.key))).is, "uncertain");
  for (const other of [{ person: "ben", agent: by.agent }, { person: "ada", agent: { id: "other" } }, { person: "ada" }])
    assert.equal((await world.finish(reopened.as(other, "agent").became(patch, options.key))).is, "never");
  await assert.rejects(world.finish(writer.call(patch, { letter: "changed" }, options)), { code: "reused" });
  allowed = false;
  await assert.rejects(world.finish(writer.call(patch, input, options)), { code: "not-allowed" });
  allowed = true;
  assert.deepEqual((await world.finish(writer.call(patch, input, options))).out, secret);
  assert.equal((await world.finish(writer.call(patch, input, options))).again, true);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  await world.finish(reopened.as({ person: "ada", agent: { id: "other" } }, "agent").call(patch, input, options));
  await world.finish(reopened.as({ person: "ben", agent: by.agent }, "agent").call(patch, input, options));
  assert.equal(new Set(keys).size, 3);
  assert.equal(writes, 1);
});

test("a call marked shown requires its sealed preview before loading, sending or replaying", { tags: ["ops.dispatch"] }, async () => {
  let terms = "free", sent = 0;
  const start = operation({ id: "paid.start", feature: "paid.start", name, what: name, agent: "may", does: "reach",
    shown: true, input: send.input, output: send.output, says: () => terms });
  const paid = contract({ id: "paid", name, operations: { start } }), world = new World();
  const orbit = await new Device(world, [{ of: paid, load: async () => ({ default: implement(paid, () => ({
    operations: { start: { run: async () => { sent++; return secret; } } },
  })) }) }]).open();
  const changed = { code: "plan-changed" };
  await assert.rejects(world.finish(orbit.me.call(start, input, { ...options, press: orbit.press() })), changed);
  assert.equal(orbit.part("paid").state, "idle");
  const agent = orbit.as({ person: "me", agent: { id: "a" } }, "agent");
  await assert.rejects(world.finish(agent.call(start, input)), changed);
  const preview = async () => (await world.finish(orbit.me.call(start, input, { ...options, dry: true }))).plan!.seal;
  const old = await preview();
  terms = "paid";
  await assert.rejects(world.finish(orbit.me.call(start, input, { ...options, plan: old })), changed);
  assert.equal(sent, 0);
  const plan = await preview();
  await world.finish(orbit.me.call(start, input, { ...options, plan }));
  await assert.rejects(world.finish(orbit.me.call(start, input, options)), changed);
  await assert.rejects(world.finish(orbit.me.call(start, input, { ...options, plan: old })), { code: "reused" });
  assert.equal((await world.finish(orbit.me.call(start, input, { ...options, plan }))).again, true);
  assert.equal(sent, 1);
});

test("an agent's confirmation is for one exact plan, not another run", async () => {
  const world = new World();
  let sends = 0;
  const mac = new Device(world, [delivery(async () => { sends++; return secret; })]);
  const orbit = await mac.open(), caller = orbit.as({ person: "me", agent: { id: "helper" } }, "agent");
  await assert.rejects(world.finish(caller.call(request, input, options)), { code: "ask-first" });
  const plan = (await world.finish(caller.call(request, input, { ...options, dry: true }))).plan!.seal;
  await assert.rejects(world.finish(caller.call(request, input, { ...options, plan, press: orbit.press("stale") })), { code: "ask-first" });
  await assert.rejects(world.finish(caller.call(request, { letter: "changed" }, { ...options, plan, press: orbit.press(plan) })), { code: "plan-changed" });
  assert.equal(sends, 0);
  await world.finish(caller.call(request, input, { ...options, plan, press: orbit.press(plan) }));
  assert.equal(sends, 1);
});
