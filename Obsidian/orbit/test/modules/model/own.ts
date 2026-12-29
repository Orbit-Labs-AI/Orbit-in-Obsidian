import { ok } from "node:assert/strict";
import type { TestContext } from "node:test";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { authModule, keyEntry, type KeyEntry } from "../../../src/contracts/auth.ts";
import { modelDoor, type ModelDoor, type WorkerStreamReply } from "../../../src/contracts/door.ts";
import { checkServer, choose, chooseAccount, createConsent, createServer, deleteServer, exchanges, modelModule, servers, status, updateServer, type ServerModel, type Work } from "../../../src/contracts/model.ts";
import { net, secrets, workers, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit, updateSettings, type AnyOperation, type Module, type Of } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { DeviceAccess } from "../../../src/platform/services/access.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";
import { StandInServer } from "../../kit/model-server.ts";
import { listsModels, modelHost, passOn } from "../../kit/models.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";
import { Device, World } from "../../kit/world/world.ts";

export const real: readonly Module[] = [authModule, modelModule].map(one => modules.find(({ of }) => of === one)!);
export const ownKey = "own-server-sample-key-not-real";

/** This device with the real modules `auth` and `model`, and a model server of the person's own that stands at `address`. */
export async function openOwn(t: TestContext, { device = "computer" as "computer" | "phone" | "tablet", keychain = true, server = new StandInServer(), more = [] as readonly Module[] } = {}) {
  const all = [...real, ...more], world = new World(11), here = new Device(world, all), end = new AbortController(), fake = createFakeWorkers({ signal: end.signal });
  const access = new DeviceAccess();
  t.after(() => { access.dispose(); end.abort(); });
  const web = createFakeNet({ signal: end.signal, handler: (request, signal) => server.answer(request, signal) }), raw = new Map<string, string>(), got: { door?: ModelDoor; entry?: KeyEntry } = {};
  const kept: Secrets = { async get(name) { return raw.get(name); }, async set(name, value) { if (value === null) raw.delete(name); else raw.set(name, value); } };
  fake.register("alphaino", listsModels);
  const until = async (holds: () => boolean, what: string) => {
    for (let turn = 0; turn < 400; turn++) { if (holds()) return; await world.run(); await new Promise(setImmediate); }
    throw new Error(`never came: ${what}`);
  };
  const settle = async () => { for (let turn = 0; turn < 12; turn++) { await world.run(); await new Promise(setImmediate); } };
  const begin = async () => {
    here.orbit = await world.finish(Orbit.open(here.host(), all, { ...here.setup(), environment: { device: device === "tablet" ? "phone" : device }, services: [offer(net, access.net(web.service)), ...keychain ? [offer(secrets, access.secrets({ for: () => kept }))] : [], offer(workers, fake.service), modelHost(end.signal, device)] }));
    access.attach(here.orbit);
    await world.finish(here.orbit.caughtUp());
    delete got.door;
    const stops = [here.orbit.me.items(modelDoor, ([item]) => { if (item) void item.load().then(door => { got.door = door; }); }), here.orbit.me.items(keyEntry, ([item]) => { if (item) void item.load().then(entry => { got.entry = entry; }); })];
    await until(() => !!got.door && !!got.entry, "the door and the entry for keys");
    for (const stop of stops) stop();
  };
  await begin();
  type Checked<I, O> = AnyOperation & { readonly input: { check(value: unknown, path?: string): I }; readonly output?: { check(value: unknown, path?: string): O } };
  const press = <I, O>(operation: Checked<I, O>, input: NoInfer<I>) => world.finish(here.orbit.me.call(operation, input, { press: here.orbit.press() }));
  const ask = async (input: Of<typeof status.input> = {}) => (await world.finish(here.orbit.me.call(status, input))).out;
  const add = async (address = server.origin, { keyed = false } = {}) => {
    const { out } = await press(createServer, { address, keyed });
    const connect = () => world.finish(got.entry!.connect({ provider: out.server, label: "Server key", key: ownKey }, { caller: here.orbit.me, press: here.orbit.press() }));
    if (keyed) {
      const { account } = await connect();
      await press(chooseAccount, { account });
    }
    const found = (await press(checkServer, { server: out.server })).out;
    return { server: out.server, found, connect, models: (models: readonly ServerModel[]) => press(updateServer, { server: out.server, models: [...models] }) };
  };
  const agree = async (work: Work = "answers") => {
    const { terms } = await ask({ work }), input = { work, account: terms!.account, model: terms!.model, notice: terms!.notice };
    const { plan } = await world.finish(here.orbit.me.call(createConsent, input, { dry: true }));
    ok(plan);
    await world.finish(here.orbit.me.call(createConsent, input, { press: here.orbit.press(), plan: plan.seal }));
    return (await ask({ work })).terms!;
  };
  const use = async (model: string, work: Work = "answers") => { await press(choose, { work, model }); return agree(work); };
  const rows = () => [...here.orbit.me.all(exchanges)];
  /** One question to AlphainO, through its real worker and the real door. */
  const question = async (words: string, wanted: { readonly model: string; readonly seal: string }, signal = new AbortController().signal) => {
    const events: WorkerEvent[] = [], request = `request:${events.length}-${rows().length}` as const;
    let post: (command: Command) => void = () => {};
    const answer = await world.finish(got.door!.open({ request, model: wanted.model, seal: wanted.seal, signal, reply: (message: WorkerStreamReply) => post(message) }));
    post = createWorker({
      send: event => { events.push(event); if (event.kind === "send" || event.kind === "read" || event.kind === "used" || event.kind === "abort") passOn(answer, event); },
      open: async () => new MemoryStorage(), own: async (_name, run) => { await run(true); },
    });
    post({ kind: "open", vaultId: "own", agentId: "one" });
    await until(() => events.some(one => one.kind === "ready"), "ready");
    post({ kind: "submit", callId: "call", revision: "1", model: wanted.model, text: words, route: answer.route });
    return { answer, events, draft: () => events.flatMap(one => one.kind === "draft" ? [one.text] : []).join(""), ended: () => events.find(one => one.kind === "settled") };
  };
  const remove = (server: `server:${string}`) => world.finish(here.orbit.me.call(deleteServer, { server }, { press: here.orbit.press(), expect: here.orbit.me.get(servers, server)!.$.revision }));
  const agent = () => here.orbit.as({ person: here.orbit.me.by.person, agent: { id: "alphaino" } }, "tool");
  const monthly = (dollars: number) => press(updateSettings, { for: "device", set: { "model.month-limit": dollars } });
  return { access, add, agent, agree, ask, begin, fake, got, here, monthly, press, question, raw, remove, rows, server, settle, until, use, web, world };
}
export type OpenedOwn = Awaited<ReturnType<typeof openOwn>>;
export const code = (wanted: string) => (error: unknown) => (error as { readonly code?: string }).code === wanted;
