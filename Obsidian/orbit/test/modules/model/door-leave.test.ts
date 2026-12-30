import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { authModule, keyEntry, type KeyEntry } from "../../../src/contracts/auth.ts";
import { modelDoor, type ModelDoor, type WorkerModelSend, type WorkerStreamReply } from "../../../src/contracts/door.ts";
import { choose, chooseAccount, createConsent, exchanges, modelModule, status } from "../../../src/contracts/model.ts";
import { net, secrets, workers, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit, switchModule, updateSettings, type AnyOperation } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { createLeavingController, LEAVING_BUDGET_MS } from "../../../src/platform/services/leaving.ts";
import { exampleKeys, StandInProviders, type StandInName } from "../../kit/accounts.ts";
import { modelHost, listsModels, passOn } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";

const NEON = { model: "google/gemini-4-neon", level: "high", api: "google-generative-ai", longest: 65_536 } as const;
const encoder = new TextEncoder(), sizeOf = (text: string) => encoder.encode(text).byteLength;
const real = [authModule, modelModule].map(one => own.find(({ of }) => of === one)!);
const bodyOf = (asked: number) => JSON.stringify({
  contents: [{ role: "user", parts: [{ text: "How do whales sleep?" }] }],
  generationConfig: { maxOutputTokens: asked, thinkingConfig: { thinkingLevel: "HIGH" } },
});
const code = (wanted: string) => (error: unknown) => (error as { readonly code?: string }).code === wanted;

async function open(t: TestContext, { provider = "google" as StandInName, model = NEON.model as string, longest = 0, month = 1 } = {}) {
  const world = new World(7), here = new Device(world, real), got: { door?: ModelDoor; entry?: KeyEntry } = {};
  const providers = new StandInProviders(), end = new AbortController(), raw = new Map<string, string>(), fake = createFakeWorkers({ signal: end.signal });
  t.after(() => { end.abort(); });
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => providers.answer(request, signal) });
  fake.register("alphaino", listsModels);
  const vault = { waits: Promise.resolve() };
  const keychain: Secrets = {
    async get(name) { await world.pause(1); const found = raw.get(name); await vault.waits; return found; },
    async set(name, value) { await world.pause(1); if (value === null) raw.delete(name); else raw.set(name, value); },
  };
  const until = async (holds: () => boolean, what: string) => {
    for (let turn = 0; turn < 400; turn++) { if (holds()) return; await world.run(); await new Promise(setImmediate); }
    throw new Error(`never came: ${what}`);
  };
  const settle = async () => { for (let turn = 0; turn < 12; turn++) { await world.run(); await new Promise(setImmediate); } };
  const openOpts = () => ({ ...here.setup(), environment: { device: "computer" as const }, services: [offer(net, web.service), offer(secrets, keychain), offer(workers, fake.service), modelHost(end.signal, "computer")] });
  const begin = async () => {
    here.orbit = await world.finish(Orbit.open(here.host(), real, openOpts()));
    await world.finish(here.orbit.caughtUp());
    delete got.door;
    const stops = [
      here.orbit.me.items(modelDoor, ([item]) => { if (item) void item.load().then(door => { got.door = door; }); }),
      here.orbit.me.items(keyEntry, ([item]) => { if (item) void item.load().then(entry => { got.entry = entry; }); }),
    ];
    await until(() => !!got.door && !!got.entry, "the door and the entry for keys");
    for (const stop of stops) stop();
  };
  await begin();
  const press = <I, O>(operation: AnyOperation & { readonly input: { check(value: unknown, path?: string): I }; readonly output?: { check(value: unknown, path?: string): O } }, input: NoInfer<I>) =>
    world.finish(here.orbit.me.call(operation, input, { press: here.orbit.press() }));
  const { account } = await world.finish(got.entry!.connect({ provider, label: "Own key", key: exampleKeys[provider] }, { caller: here.orbit.me, press: here.orbit.press() }));
  await press(choose, { model, level: NEON.level });
  await press(chooseAccount, { account });
  await press(updateSettings, { for: "device", set: { "model.month-limit": month } });
  await press(updateSettings, { for: "person", set: { "model.longest-answer": longest } });
  const ask = async (seal?: string) => (await world.finish(here.orbit.me.call(status, { ...(seal !== undefined && { seal }) }))).out;
  const { terms } = await ask();
  ok(terms);
  const preview = await world.finish(here.orbit.me.call(createConsent, { account, model, notice: terms.notice }, { dry: true }));
  ok(preview.plan);
  await world.finish(here.orbit.me.call(createConsent, { account, model, notice: terms.notice }, { press: here.orbit.press(), plan: preview.plan.seal }));
  const rows = () => [...here.orbit.me.all(exchanges)].map(({ written, cost, counted }) => ({ written, cost, counted }));
  let serial = 0;
  const begun = async (request: `request:${string}` = "request:one", signal = new AbortController().signal) => {
    const said: WorkerStreamReply[] = [];
    const answer = await world.finish(got.door!.open({ request, model, level: NEON.level, seal: terms.seal, signal, reply: message => { said.push(message); } }));
    const send = (more: Partial<WorkerModelSend> = {}) => {
      const body = more.body ?? bodyOf(answer.route.longest), exchangeId = more.exchangeId ?? `exchange-${++serial}`;
      passOn(answer, { kind: "send", callId: "call", exchangeId, handle: answer.route.handle, model: answer.route.model, api: NEON.api, headers: {}, bytes: sizeOf(body), ...more, body });
      return exchangeId;
    };
    const no = () => said.flatMap(one => one.kind === "no" ? [one.reason] : []);
    return { answer, said, send, no };
  };
  return { here, world, web, vault, providers, got, press, ask, settle, until, begin, begun, rows, account, terms, openOpts };
}

const DELAYS = [0, 0.99, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 8, 12];

test("quitting via leaving charges nothing for an unsent question and keeps sent reservations across every moment", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  for (const mode of ["stop", "leaving+close", "stop+leaving+close"] as const) {
    let sawUnsent = 0, sawSent = 0;
    for (const delay of DELAYS) {
      const it = await open(t, { month: 1 }), ac = new AbortController(), a = await it.begun("request:first", ac.signal);
      const { world, here } = it, old = here.orbit;
      a.send();
      if (delay) await world.run(world.now + delay);
      if (mode.startsWith("stop")) ac.abort();
      if (mode === "stop") {
        await world.finish(a.answer.close());
        await here.close();
      } else {
        const ctl = createLeavingController({ clock: here.clock, notify: () => old.leaving(), signal: new AbortController().signal });
        await world.finish(ctl.trigger().then(() => old.close()));
      }
      await it.begin();
      await it.settle();
      const sent = it.providers.answers.length, used = (await it.ask()).terms?.month.used;
      if (sent > 0) {
        sawSent++;
        strictEqual(used, 983_517, `${mode} delay=${delay}: sent request must stay reserved`);
      } else {
        sawUnsent++;
        strictEqual(used, 0, `${mode} delay=${delay}: unsent request must cost nothing`);
        const next = await it.begun("request:next");
        next.send();
        await it.settle();
        deepStrictEqual(next.no(), [], `${mode} delay=${delay}: next request under $1 must pass`);
        await world.finish(next.answer.close());
      }
      await here.close();
    }
    ok(sawUnsent > 0 && sawSent > 0, `${mode}: must cover both unsent (${sawUnsent}) and sent (${sawSent})`);
  }
});

test("direct close and switching the model module off refund unsent reservations before the sending mark and keep sent ones", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  for (const mode of ["close", "stop+close", "model-off"] as const) {
    let sawSweptPreMark = 0, sawSent = 0;
    for (const delay of DELAYS) {
      const it = await open(t, { month: 1 }), ac = new AbortController(), a = await it.begun("request:first", ac.signal);
      const { world, here } = it;
      a.send();
      if (delay) await world.run(world.now + delay);
      // How long a write takes is drawn at random, so what stands reserved decides, not the clock. Switching off takes
      // time itself, and the question goes on meanwhile: there only one whose key is still being read (1 ms) is surely early.
      const preMark = mode === "model-off" ? delay < 1 : it.rows().length === 0;
      if (mode.startsWith("stop")) ac.abort();
      if (mode === "model-off") {
        for (const on of [false, true]) await it.press(switchModule, { module: "model", for: "device", on });
        await it.settle();
        if (it.providers.answers.length === 0 && preMark) {
          strictEqual((await it.ask()).terms?.month.used, 0, `model-off delay=${delay}: re-enabled module must free unsent reservation immediately`);
        }
      }
      await here.close();
      await it.begin();
      await it.settle();
      const sent = it.providers.answers.length, rows = it.rows(), used = (await it.ask()).terms?.month.used;
      if (sent > 0) {
        sawSent++;
        strictEqual(used, 983_517, `${mode} delay=${delay}: sent request must stay reserved`);
      } else if (preMark) {
        strictEqual(used, 0, `${mode} delay=${delay}: pre-mark unsent reservation must be refunded`);
        if (rows.length > 0) {
          sawSweptPreMark++;
          deepStrictEqual(rows, [{ written: 0, cost: 0, counted: true }], `${mode} delay=${delay}: pre-mark row settles to zero`);
        }
        const next = await it.begun("request:next");
        next.send();
        await it.settle();
        deepStrictEqual(next.no(), [], `${mode} delay=${delay}: next request under $1 must pass`);
        await world.finish(next.answer.close());
      } else {
        ok(used === 0 || used === 983_517, `${mode} delay=${delay}: between mark and send stays careful or free (got ${used})`);
      }
      await here.close();
    }
    ok(sawSweptPreMark > 0 && sawSent > 0, `${mode}: must cover swept pre-mark (${sawSweptPreMark}) and sent (${sawSent})`);
  }
});

test("kill and power cut refund only rows provably before the sending mark and keep marked or sent rows", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  for (const mode of ["power", "killed"] as const) {
    let sawBeforeReserve = 0, sawAfterReserveBeforeMark = 0, sawAfterSend = 0;
    for (const delay of DELAYS) {
      const it = await open(t, { month: 1 }), a = await it.begun("request:first");
      const { world, here } = it;
      a.send();
      if (delay) await world.run(world.now + delay);
      here.cut(mode);
      await it.begin();
      await it.settle();
      const sent = it.providers.answers.length, rows = it.rows(), used = (await it.ask()).terms?.month.used;
      if (sent > 0) {
        sawAfterSend++;
        strictEqual(used, 983_517, `${mode} delay=${delay}: sent row must stay reserved`);
      } else if (rows.length === 0) {
        sawBeforeReserve++;
        strictEqual(used, 0, `${mode} delay=${delay}: before reservation costs nothing`);
      } else if (used === 0) {
        sawAfterReserveBeforeMark++;
        deepStrictEqual(rows, [{ written: 0, cost: 0, counted: true }], `${mode} delay=${delay}: swept pre-mark row settles to zero`);
        const next = await it.begun("request:next");
        next.send();
        await it.settle();
        deepStrictEqual(next.no(), [], `${mode} delay=${delay}: next request under $1 must pass`);
        await world.finish(next.answer.close());
      } else {
        strictEqual(used, 983_517, `${mode} delay=${delay}: marked row before send stays conservatively reserved`);
      }
      await here.close();
    }
    ok(sawBeforeReserve > 0, `${mode}: expected before-reservation phase`);
    ok(sawAfterReserveBeforeMark > 0, `${mode}: expected after-reservation pre-mark phase`);
    ok(sawAfterSend > 0, `${mode}: expected after-send phase`);

    const exact = await open(t, { month: 1 }), a = await exact.begun("request:marked");
    exact.web.setHandler(() => {
      exact.here.cut(mode);
      return new Promise(() => undefined);
    });
    a.send();
    await exact.settle();
    strictEqual(exact.providers.answers.length, 0, `${mode}: cut before provider received request`);
    await exact.begin();
    await exact.settle();
    strictEqual((await exact.ask()).terms?.month.used, 983_517, `${mode}: cut after sending mark stays conservatively reserved`);
    await exact.here.close();
  }
});

test("legacy open reservations without a pending mark are treated as left and never refunded on restart", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  const it = await open(t, { month: 1 }), a = await it.begun("request:legacy");
  a.send();
  await it.until(() => it.providers.answers.length === 1, "legacy send");
  await it.world.finish(a.answer.close());
  await it.here.close();
  const paths = it.here.local.names("kernel/device.model.exchanges/");
  ok(paths.length > 0, "device exchanges files exist");
  for (const path of paths) {
    const raw = await it.world.finish(it.here.local.read(path));
    ok(raw, "device exchanges file exists");
    const stripped = raw.replace(/"pending":\{[^}]*\},?/g, "").replace(/,"pending":null/g, "");
    await it.world.finish(it.here.local.write(path, stripped));
  }
  await it.begin();
  await it.settle();
  strictEqual((await it.ask()).terms?.month.used, 983_517);
  await it.here.close();
});

test("leaving blocks new opens while draining, respects the time limit on a hanging keychain, and adds no delay when idle", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  const it = await open(t, { month: 1 });
  const idleStart = it.world.now;
  await it.world.finish(it.here.orbit.leaving());
  strictEqual(it.world.now - idleStart, 0, "idle leaving adds zero clock delay");

  const stuck = Promise.withResolvers<void>();
  it.vault.waits = stuck.promise;
  const first = await it.begun("request:stuck");
  first.send();
  const leaveStart = it.world.now;
  const leavingRun = it.here.orbit.leaving();
  await it.world.run(leaveStart + 10);
  await rejects(it.begun("request:during-leaving"), code("stopped"));
  await it.world.finish(leavingRun);
  ok(it.world.now - leaveStart <= LEAVING_BUDGET_MS, `leaving must finish within ${LEAVING_BUDGET_MS}ms (took ${it.world.now - leaveStart}ms)`);
  stuck.resolve();
  await it.settle();
  strictEqual(it.providers.answers.length, 0);
  strictEqual((await it.ask()).terms?.month.used, 0);
  await it.here.close();
});

test("a second window sharing the same Orbit keeps a live reservation counted and untouched", { tags: ["model.cost-limit", "model.usage"] }, async t => {
  const it = await open(t, { month: 1 });
  const second = await it.world.finish(Orbit.open(it.here.host(), real, it.openOpts()));
  strictEqual(second, it.here.orbit);
  const first = await it.begun("request:window-one");
  first.send();
  await it.world.run(it.world.now + 4.5);
  strictEqual((await it.ask()).terms?.month.used, 983_517);
  await it.world.finish(second.close());
  await it.until(() => it.providers.answers.length === 1, "first window completes send");
  await it.world.finish(first.answer.close());
  await it.here.close();
});
