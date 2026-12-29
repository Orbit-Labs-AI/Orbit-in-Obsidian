import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { test, type TestContext } from "node:test";
import { beginStart, config, finishStart } from "../../../src/contracts/config.ts";
import { net, surroundings, type Net, type NetOpening, type NetAnswer, type Surroundings } from "../../../src/contracts/services.ts";
import { days, listMessages, save, send } from "../../../src/contracts/telemetry.ts";
import { contract, implement, offer, operation, Orbit, Refusal, shape, text, undo, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { begun, finished } from "../../../src/modules/config/start.ts";
import { usageBuild, withUsage } from "../../../src/modules/usage.ts";
import { desktopNetTransport } from "../../../src/platform/desktop/net.ts";
import { createNetController } from "../../../src/platform/services/net.ts";
import { mondayOf, route, type Message } from "../../../src/shared/usage.ts";
import { createTask } from "../../kit/world/contracts/tasks.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { send as post, world as server } from "../../server/telemetry/http.ts";
import { linesOf, map } from "../../server/telemetry/kit.ts";

const day = 86_400_000, mark = "MARK-PRIVATE-秘密", version = "0.1.0-dev.91";
const words = { en: "Test", zh: "测试" };
const read = operation({ id: "trial.read", name: words, what: words, feature: "telemetry.send", does: "read", agent: "may", input: shape({}) });
const fail = operation({ id: "trial.fail", name: words, what: words, feature: "telemetry.send", does: "read", agent: "may", input: shape({ title: text(200) }) });
const trial = contract({ id: "trial", name: words, operations: { fail, read } });
const parts: Module[] = [
  ...modules,
  { of: config, load: async () => ({ default: implement(config, () => ({ operations: { beginStart: begun, finishStart: finished, open: () => {}, revertAppearance: () => {}, saveAppearanceState: () => {}, shareObsidian: () => ({ path: "", removed: [] }) }, gives: { "config.setting-rows": { explain() { throw new Error("Unexpected setting explanation"); }, draw() { throw new Error("Unexpected settings view"); } }, "config.revert-appearance": () => {}, "config.shared": () => {} } })) }) },
  { of: trial, load: async () => ({ default: implement(trial, () => ({ operations: {
    read: () => {},
    fail: ({ title }) => {
      const method = { [title]() { throw new TypeError(title); } };
      method[title]!();
    },
  } })) }) },
];
type Pending = { request: NetOpening; signal: AbortSignal; answer(status: number): void };

async function device(t: TestContext, endpoint = server(t), network?: Net, workspaceKind: "solo" | "team" = "solo") {
  const remote = await endpoint, to = "http://127.0.0.1:" + remote.port;
  const world = new World();
  const mac = new Device(world, [], mark);
  const env: Surroundings = { app: "1.16", platform: "mac", system: "mac", form: "computer", macKeys: true, language: "en", dark: false, fontSize: 15, timeZone: mark, reducedMotion: false, online: true, carrier: null };
  const calls: Pending[] = [];
  let orbit: Orbit, online = true;
  const now = () => world.now + mac.skew;
  async function tick(ms = 250) {
    await world.run(world.now + ms);
    remote.set.time = now();
  }
  async function run<T>(work: PromiseLike<T>) {
    const [result, time] = await Promise.allSettled([work, tick()]);
    if (time.status === "rejected") throw time.reason;
    if (result.status === "rejected") throw result.reason;
    return result.value;
  }
  async function open(v = version, installed = parts) {
    const enabled = withUsage(installed, { version: v, to });
    if (!(await remote.store.builds()).has(v)) await remote.store.addBuild(JSON.stringify(usageBuild(installed, v)), map);
    orbit = await run(Orbit.open(mac.host(), enabled, {
      workspace: { kind: workspaceKind, name: mark }, person: mark, services: [
        ...mac.setup().services ?? [],
        offer(surroundings, env),
        offer(net, network ?? {
          get online() { return online; }, streams: false,
          fetch: async () => { throw new Error("unexpected redirect support"); },
          open: (request, signal) => new Promise<NetAnswer>((resolve, reject) => {
            calls.push({ request, signal, answer: status => resolve({ status, headers: {}, out: (async function* () {})() }) });
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
        }),
      ],
    }));
    await run(orbit.caughtUp());
    deepStrictEqual(orbit.problems.map(p => String(p.error)), []);
    strictEqual(orbit.part("telemetry").state, "running");
    strictEqual(orbit.part("config").state, "idle", "the first-page host is not attached when alarms begin");
  }
  await open();
  t.after(async () => { await run(orbit.close()); });
  const wake = async (ms = 0) => { mac.skew += ms; mac.wake(); await tick(); };
  async function delivery() {
    const before = calls.length;
    for (let step = 0; step < 13 && calls.length === before; step++) await tick(5_000);
    if (calls.length > before) ok(!calls.at(-1)!.signal.aborted);
  }
  const tell = async (optIn = true) => {
    await run(orbit.me.call(beginStart, { settings: [send.id] }));
    await run(orbit.me.call(finishStart, { settings: [send.id] }));
    if (optIn) await change(true);
  };
  const change = (value: boolean) => run(orbit.me.call(updateSettings, { for: "person", set: { [send.id]: value } }));
  async function receive(call: Pending) {
    const { request } = call;
    strictEqual(request.method, "POST");
    strictEqual(request.url, to + route);
    deepStrictEqual(request.headers, { "content-type": "text/plain;charset=UTF-8" });
    ok(typeof request.body === "string" && !request.body.includes(mark));
    return (await post(remote.port, request.body)).status;
  }
  return {
    calls, remote, mac, world, now, tick, run, tell, change, wake, receive, delivery,
    get orbit() { return orbit; },
    online(value: boolean) { online = value; },
    async restart(v = version, installed = parts) { mac.cut("power"); await open(v, installed); },
    list: async () => (await run(orbit.me.call(listMessages, {}))).out,
    saved: () => orbit.me.get(days, "here"),
    async advance() { await wake(day); await delivery(); },
  };
}


test("telemetry is strictly opt-in and neither counts nor sends without actual displayed-page disclosure and explicit opt-in", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  strictEqual(send.normal, false);
  const d = await device(t);
  await d.run(d.orbit.me.call(read, {}));
  await d.advance();
  strictEqual(d.calls.length, 0);
  deepStrictEqual(d.saved()?.days ?? [], []);

  await d.run(d.orbit.me.call(finishStart, { settings: [send.id] }));
  await d.change(true);
  await d.run(d.orbit.me.call(read, {}));
  await d.advance();
  strictEqual(d.calls.length, 0);
  deepStrictEqual(d.saved()?.days ?? [], []);

  await d.change(false);
  await d.run(d.orbit.me.call(beginStart, { settings: [send.id] }));
  const agent = d.orbit.as({ person: mark, agent: { id: "helper" } }, "agent");
  await rejects(d.run(agent.call(finishStart, { settings: [send.id] })), { code: "person-only" });

  await d.run(d.orbit.me.call(finishStart, { settings: [send.id] }));
  await d.run(d.orbit.me.call(read, {}));
  await d.advance();
  strictEqual(d.calls.length, 0);
  deepStrictEqual(d.saved()?.days ?? [], []);

  await d.change(true);
  await d.run(d.orbit.me.call(read, {}));
  await d.advance();
  strictEqual(d.calls.length, 1);

  const team = await device(t, server(t), undefined, "team");
  await team.run(team.orbit.me.call(beginStart, { settings: [send.id] }));
  await team.run(team.orbit.me.call(finishStart, { settings: [send.id] }));
  await team.run(team.orbit.me.call(updateSettings, { for: "team", set: { [send.id]: true } }));
  strictEqual(team.orbit.me.explain(send).from, "team");
  strictEqual(team.orbit.me.explain(send).value, true);
  await team.run(team.orbit.me.call(read, {}));
  await team.advance();
  await team.advance();
  strictEqual(team.calls.length, 0);
  deepStrictEqual(team.saved()?.days ?? [], []);

  await team.run(team.orbit.me.call(updateSettings, { for: "person", set: { [send.id]: true } }));
  await team.run(team.orbit.me.call(read, {}));
  await team.advance();
  strictEqual(team.calls.length, 1);

  await team.run(team.orbit.me.call(updateSettings, { for: "team", lock: true, set: { [send.id]: false } }));
  ok(team.calls[0]!.signal.aborted);
  await team.advance();
  strictEqual(team.calls.length, 1);
});

test("only the page that showed this switch permits a request, and switching off aborts it for good", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  const d = await device(t);
  await d.run(d.orbit.me.call(beginStart, { settings: ["another.setting"] }));
  await d.run(d.orbit.me.call(finishStart, { settings: ["another.setting"] }));
  await d.run(d.orbit.me.call(beginStart, { settings: [send.id] }));
  await d.advance();
  strictEqual(d.calls.length, 0);
  d.online(false);
  await d.run(d.orbit.me.call(finishStart, { settings: [send.id] }));
  await d.change(true);
  await d.advance();
  strictEqual(d.calls.length, 0);
  d.online(true);
  await d.wake();
  await d.delivery();
  deepStrictEqual(d.orbit.problems.map(p => [p.where, String(p.error)]), []);
  strictEqual(d.calls.length, 1);
  ok(!d.calls[0]!.signal.aborted);
  await d.change(false);
  ok(d.calls[0]!.signal.aborted);
  await d.run(d.orbit.me.call(createTask, { title: mark }));
  await d.tick(2 * day);
  await d.restart();
  strictEqual(d.calls.length, 1);
  deepStrictEqual((await d.list()).map(row => row.state), ["unsure"]);
  ok(!d.saved()?.counted);
  await d.change(true);
  await d.tick(61_000);
  strictEqual(d.calls.length, 1);
});

test("switching off writes the cleared journal before switching on and losing power", { tags: ["telemetry.send"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.advance();
  d.calls[0]!.answer(204);
  await d.tick();
  await d.wake(2 * day);
  await d.delivery();
  const aborted = d.calls.at(-1)!;
  await d.change(false);
  ok(aborted.signal.aborted);
  deepStrictEqual(d.orbit.problems.map(p => [p.where, String(p.error)]), []);
  deepStrictEqual(d.saved()?.days.map(row => row.state), ["sent", "unsure"]);
  ok(!d.saved()?.counted);
  await d.change(true);
  await d.restart();
  await d.delivery();
  strictEqual(d.calls.length, 2);
  deepStrictEqual((await d.list()).map(row => row.state), ["counting", "unsure", "sent"]);
});

for (const status of [302, 307, 308]) test(`a ${status} cannot forward usage or acknowledge a day with another server's 204`, { timeout: 10_000, tags: ["telemetry.send"] }, async t => {
  async function listen(answer: RequestListener) {
    const server = createServer(answer);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return "http://127.0.0.1:" + (server.address() as { port: number }).port;
  }
  let requests = 0, forwarded = 0;
  const location = await listen((_, reply) => { forwarded++; reply.writeHead(204).end(); });
  const url = await listen((_, reply) => { reply.writeHead(status, { location }).end(); });
  const done = Promise.withResolvers<void>();
  const net = createNetController({ signal: t.signal, transport: async (request, signal, follow) => {
    requests++;
    try { return await desktopNetTransport({ ...request, url }, signal, follow); }
    finally { done.resolve(); }
  } });
  t.after(() => net.dispose());
  const d = await device(t, server(t), net.service);
  await d.tell();
  await d.wake(day);
  for (let i = 0; i < 13 && !requests; i++) await d.tick(5_000);
  strictEqual(requests, 1);
  await done.promise;
  await d.tick();
  strictEqual(forwarded, 0);
  strictEqual(d.saved()?.days[0]?.state, "waiting");
  strictEqual(d.saved()?.days[0]?.tries, 1);
  ok(!d.saved()?.counted);
  strictEqual(net.stats.active, 0);
});

test("a step back across midnight reopens the same day and never sends today", { tags: ["telemetry.send"] }, async t => {
  const d = await device(t);
  await d.tell();
  d.online(false);
  await d.run(d.orbit.me.call(read, {}));
  await d.wake(day + 300_000);
  await d.run(d.orbit.me.call(read, {}));
  await d.wake(-600_000);
  await d.run(d.orbit.me.call(read, {}));
  d.online(true);
  await d.wake();
  await d.delivery();
  strictEqual(d.calls.length, 0);
  strictEqual((await d.list()).length, 2);
  await d.wake(600_000);
  await d.delivery();
  const call = d.calls[0]!;
  const message: Message = JSON.parse(String(call.request.body));
  strictEqual(message.uses.find(use => use.op === read.id)?.ms[0], 2);
  call.answer(await d.receive(call));
  await d.tick();
  strictEqual(d.calls.length, 1);
  await d.wake(-600_000);
  await d.run(d.orbit.me.call(read, {}));
  await d.advance();
  strictEqual(d.calls.length, 1);
  await d.advance();
  strictEqual(d.calls.length, 2);
});

test("after a 503 future, the corrected day contributes first and fresh only once", { tags: ["telemetry.send"] }, async t => {
  const d = await device(t);
  const use = async () => {
    await d.run(d.orbit.me.call(read, {}));
    d.orbit.report("trial", new TypeError(mark));
    await d.tick();
  };
  await d.tell();
  await d.change(false);
  await d.wake(day);
  await d.change(true);
  await use();
  await d.advance();
  const future = d.calls[0]!;
  d.remote.set.time = d.now() - 2 * day;
  strictEqual(await d.receive(future), 503);
  future.answer(503);
  await d.tick();
  await d.wake(-2 * day);
  await use();
  await d.advance();
  const real = d.calls[1]!;
  real.answer(await d.receive(real));
  await d.tick();
  await d.advance();
  await d.tick(3_600_000);
  const retry = d.calls[2]!;
  strictEqual(await d.receive(retry), 204);
  const msg: Message = JSON.parse(String(retry.request.body));
  deepStrictEqual(msg.first, { day: true, week: false, month: false });
  strictEqual(msg.uses.find(row => row.op === read.id)?.fresh, false);
  strictEqual(msg.errors[0]?.fresh, false);
});

test("a corrected clock never leaves the retry more than one day away", { tags: ["telemetry.send"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.wake(10 * day);
  await d.delivery();
  d.calls[0]!.answer(503);
  await d.tick();
  await d.wake(-9 * day);
  ok(Date.parse(d.saved()!.days[0]!.next!) - d.now() <= day);
  await d.tick(day);
  strictEqual(d.calls.length, 2);
});

test("an uncertain request expires as a receipt and is not retried", { tags: ["telemetry.sent"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.advance();
  await d.tick(30_001);
  d.online(false);
  await d.wake(15 * day);
  const receipt = d.saved()?.days.find(row => row.body === d.calls[0]!.request.body);
  strictEqual(receipt?.state, "unsure");
  ok(receipt?.settled && !receipt.sums);
});

test("a byte-for-byte replay survives removal of its operation in a new build", { tags: ["telemetry.send"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.run(d.orbit.me.call(read, {}));
  await d.advance();
  const original = d.calls[0]!;
  strictEqual(await d.receive(original), 204);
  await d.restart("0.1.0-dev.92", parts.filter(part => part.of !== trial));
  await d.delivery();
  strictEqual(d.calls[1]?.request.body, original.request.body);
  strictEqual(await d.receive(d.calls[1]!), 204);
  deepStrictEqual(await linesOf(d.remote.place.folder), [original.request.body]);
});

test("a skipped release backing off after 503 does not hold up the current version", { tags: ["telemetry.send"] }, async t => {
  const d = await device(t), current = "0.1.0-dev.92";
  await d.tell();
  await d.run(d.orbit.me.call(save, {}));
  await d.restart(current);
  await d.advance();
  d.calls[0]!.answer(503);
  await d.tick();
  await d.delivery();
  strictEqual(d.calls.length, 2);
  const call = d.calls[1]!;
  strictEqual(JSON.parse(String(call.request.body)).version, current);
  call.answer(await d.receive(call));
  await d.tick();
  await d.tick(3_600_000);
  strictEqual(JSON.parse(String(d.calls[2]!.request.body)).first.day, false);
});

test("real calls, undo, computed error names and job keys leave no content in a message or its receipt", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  const d = await device(t);
  await d.tell();
  const { act } = await d.run(d.orbit.me.call(createTask, { title: mark, body: mark, people: [mark] }));
  await d.run(d.orbit.me.call(undo, { act: act! }));
  await rejects(d.run(d.orbit.me.call(fail, { title: mark })), { code: "failed" });
  await rejects(d.run(d.orbit.me.call(createTask, { title: mark.repeat(60) })), { code: "invalid" });
  const path = "trial." + mark + ".md";
  const problem = Object.assign(new Error(mark), { name: mark, stack: mark + "\n    at " + mark + " (plugin:orbit:3:24)" });
  d.orbit.report(path, problem);
  d.orbit.report(path, new Refusal(mark, mark));
  await d.tick();
  ok(d.saved()?.days.length);
  await d.advance();
  strictEqual(d.calls.length, 1);
  const call = d.calls[0]!;
  const received = await d.receive(call);
  strictEqual(received, 204);
  call.answer(received);
  await d.tick();
  const message = JSON.parse(String(call.request.body)) as Message;
  ok(message.uses.some(use => use.op === "ops.undo"));
  ok(message.uses.some(use => use.op === createTask.id && use.bad.invalid === 1));
  ok(message.errors.some(fault => fault.in === "trial" && fault.kind === "other" && fault.at[0] === "3:24"));
  ok(message.errors.some(fault => fault.in === fail.id && fault.kind === "TypeError"));
  strictEqual(message.errors.length, 2);
  ok(message.uses.every(use => !use.op.startsWith("telemetry.")));
  strictEqual((await d.list()).find(row => row.state === "sent")?.body, call.request.body);
  deepStrictEqual(await linesOf(d.remote.place.folder), [call.request.body]);
});

test("a crash before sending, in flight and between receipt and save always replays the identical body once", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.run(d.orbit.me.call(save, {}));
  await d.restart();
  await d.advance();
  const first = d.calls[0]!;
  strictEqual(d.saved()?.days.find(row => row.state === "waiting")?.body, first.request.body);
  await d.restart();
  await d.delivery();
  strictEqual(d.calls.length, 2, JSON.stringify([d.saved()?.days.map(row => [row.state, row.tries]), d.orbit.problems.map(p => String(p.error))]));
  const second = d.calls[1]!;
  strictEqual(await d.receive(second), 204);
  await d.restart();
  await d.delivery();
  strictEqual(d.calls.length, 3, JSON.stringify([d.saved()?.days.map(row => [row.state, row.tries]), d.orbit.problems.map(p => String(p.error))]));
  const third = d.calls[2]!;
  third.answer(await d.receive(third));
  await d.restart();
  await d.delivery();
  strictEqual(d.calls.length, 4, JSON.stringify([d.saved()?.days.map(row => [row.state, row.tries]), d.orbit.problems.map(p => String(p.error))]));
  const fourth = d.calls[3]!;
  fourth.answer(await d.receive(fourth));
  await d.tick();
  ok(d.calls.every(call => call.request.body === first.request.body));
  deepStrictEqual(await linesOf(d.remote.place.folder), [first.request.body]);
  strictEqual((await d.list()).filter(row => row.state === "sent").length, 1);
});

test("the first call schedules one save in five minutes; a new error and leaving save immediately", { tags: ["telemetry.send"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.run(d.orbit.me.call(read, {}));
  await d.run(d.orbit.me.call(save, {}));
  await d.tick(300_000);
  const writes = d.mac.local.count.write;
  for (let i = 0; i < 20; i++) await d.run(d.orbit.me.call(read, {}));
  await d.tick(290_000);
  strictEqual(d.mac.local.count.write, writes);
  await d.tick(6_000);
  strictEqual(d.mac.local.count.write, writes + 1);
  d.orbit.report("trial", new TypeError(mark));
  await d.tick();
  strictEqual(d.mac.local.count.write, writes + 2);
  d.orbit.report("trial", new TypeError(mark));
  await d.tick();
  strictEqual(d.mac.local.count.write, writes + 2);
  await d.run(d.orbit.leaving());
  strictEqual(d.mac.local.count.write, writes + 3);
  ok(d.orbit.work.open.timers <= 1);
});

test("a reply about an ended version leaves a newly installed version counting", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.run(d.orbit.me.call(save, {}));
  await d.remote.store.endBuild(version);
  const next = "0.1.0-dev.92";
  await d.restart(next);
  await d.delivery();
  const old = d.calls[0]!;
  strictEqual(await d.receive(old), 410);
  old.answer(410);
  await d.tick();
  deepStrictEqual((await d.list()).map(row => [row.version, row.state]), [[next, "counting"]]);
  await d.advance();
  const current = d.calls[1]!;
  strictEqual(await d.receive(current), 204);
  current.answer(204);
  await d.tick();
  strictEqual(d.saved()?.counted?.version, next);
  await d.remote.store.endBuild(next);
  await d.advance();
  const last = d.calls[2]!;
  last.answer(await d.receive(last));
  await d.tick();
  await d.advance();
  strictEqual(d.calls.length, 3);
  ok(!(await d.list()).some(row => row.state === "counting"));
});

test("a timeout and unavailable server keep the same bytes with one, four, sixteen and twenty-four hour gaps", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.advance();
  const first = d.calls[0]!;
  for (const [i, hours] of [1, 4, 16, 24].entries()) {
    const request = d.calls[i]!;
    if (i === 0) {
      await d.tick(30_001);
      ok(first.signal.aborted);
    } else request.answer(503);
    await d.tick();
    const wait = d.saved()?.days.find(row => row.body === first.request.body)!;
    const left = Date.parse(wait.next!) - d.now();
    ok(left > hours * 3_600_000 - 6_000 && left <= hours * 3_600_000);
    await d.tick(left - 1);
    strictEqual(d.calls.length, i + 1);
    await d.tick(1_000);
    strictEqual(d.calls[i + 1]?.request.body, first.request.body);
  }
});

test("three devices, two releases and thirteen and fifteen days offline match sixty days of server sums", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  const endpoint = server(t), desks = [];
  for (let n = 0; n < 3; n++) {
    const d = await device(t, endpoint);
    await d.tell();
    desks.push(d);
  }
  const truth = { day: new Set<string>(), week: new Set<string>(), month: new Set<string>() };
  let messages = 0;
  for (let n = 0; n < 60; n++) for (const [i, d] of desks.entries()) {
    const date = new Date(d.now()).toISOString().slice(0, 10);
    const update = n === 27 + i;
    if (i !== 2 || n !== 39 && n !== 40) {
      truth.day.add(i + date);
      truth.week.add(i + mondayOf(date));
      truth.month.add(i + date.slice(0, 7));
      messages += update ? 2 : 1;
    }
    const from = d.calls.length;
    d.online(!(i === 1 && n >= 12 && n < 25 || i === 2 && n >= 39 && n < 54));
    if (update) {
      await d.run(d.orbit.me.call(save, {}));
      await d.restart("0.1.0-dev.92");
    }
    await d.advance();
    for (let j = from; j < d.calls.length; j++) {
      const call = d.calls[j]!;
      const status = await d.receive(call);
      strictEqual(status, 204);
      call.answer(status);
      await d.tick();
    }
    strictEqual(d.orbit.problems.length, 0);
  }
  const actual = { day: 0, week: 0, month: 0, messages: 0 };
  for await (const sum of (await endpoint).store.look("2026", "2028")) for (const counts of Object.values(sum.versions)) {
    actual.messages += counts.messages;
    for (const unit of ["day", "week", "month"] as const) actual[unit] += counts.first[unit];
  }
  deepStrictEqual(actual, { day: truth.day.size, week: truth.week.size, month: truth.month.size, messages });
  for (const d of desks) ok((await d.list()).filter(one => one.state === "sent").length <= 32);
});

test("switching off ends a transmission under way, removes what waits to be sent, and counts nothing more", { tags: ["telemetry.send", "telemetry.sent"] }, async t => {
  const d = await device(t);
  await d.tell();
  await d.run(d.orbit.me.call(read, {}));
  await d.advance();
  strictEqual(d.calls.length, 1);
  const live = d.calls[0]!;
  await d.change(false);
  ok(live.signal.aborted);
  await d.run(d.orbit.me.call(read, {}));
  await d.tick(2 * day);
  await d.restart();
  strictEqual(d.calls.length, 1);
  deepStrictEqual((await d.list()).map(row => row.state), ["unsure"]);
  ok(!d.saved()?.counted);

  const idle = await device(t);
  await idle.tell();
  idle.online(false);
  await idle.run(idle.orbit.me.call(read, {}));
  await idle.wake(day + 60_000);
  ok((idle.saved()?.days ?? []).some(row => row.state === "waiting" && row.body === ""));
  await idle.change(false);
  deepStrictEqual(idle.saved()?.days ?? [], []);
  idle.online(true);
  await idle.wake(day);
  await idle.tick(2 * day);
  strictEqual(idle.calls.length, 0);
});
