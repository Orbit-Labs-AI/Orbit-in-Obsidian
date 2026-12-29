import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contract, files, flag, implement, operation, Orbit, pages, Refusal, service, shape, switchModule,
  offer, type Context, type Gesture, type Module, type Service, type Speaker,
} from "../../../src/kernel/index.ts";
import {
  clipboard, net, printing, processes, saveAs, secrets, surroundings, workers,
  type ProcessHandle, type WorkerChannel,
} from "../../../src/contracts/services.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const never = new AbortController().signal;
const declared: readonly Service[] = [surroundings, net, secrets, processes, workers, clipboard, saveAs, printing];
const words = { en: "Work", zh: "工作" };
const slow = service<{ read(): Promise<string> }>("slow", words, "named");
const named: readonly Service[] = [...declared, slow];

async function on(work: (context: Context, turn: Speaker) => unknown) {
  const world = new World(31), mac = new Device(world, []), kit = createTestServices({ clock: mac.clock });
  const go = operation({ id: "holder.go", feature: "holder.go", does: "reach", agent: "may", name: words, what: words, says: () => "work", input: shape({}), output: shape({ done: flag() }), uses: named });
  const of = contract({ id: "holder", name: words, what: words, operations: { go } });
  let context!: Context;
  const answer = Promise.withResolvers<string>();
  const module: Module = { of, load: async () => ({ default: implement(of, given => {
    context = given;
    return { operations: { go: { async run(_, turn) { await work(given, turn); return { done: true }; } } } };
  }) }) };
  const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, module], kit.setup({ person: "me", workspace: { kind: "solo", name: "" }, services: [offer(slow, { read: () => answer.promise })] })));
  await world.finish(orbit.caughtUp());
  await world.finish(orbit.part("holder").start());
  return {
    kit, context, answer, run: <T>(work: PromiseLike<T>) => world.finish(work),
    speaker: (signal: AbortSignal) => orbit.as({ person: "me" }, "automatic", signal),
    stop: () => orbit.part("holder").stop(),
    go: () => world.finish(orbit.me.call(go, {})),
    off: () => world.finish(orbit.me.call(switchModule, { module: "holder", on: false, for: "person" }, { press: orbit.press() })),
    close: async () => { await world.finish(orbit.close()); await kit.dispose(); },
  };
}

test("no declaration of a service can be changed after it was made", { tags: ["runtime.provider-ownership"] }, () => {
  for (const token of [...declared, files, pages]) {
    assert.ok(Object.isFrozen(token) && Object.isFrozen(token.missing), token.id);
    assert.throws(() => { (token as { only?: unknown }).only = undefined; }, TypeError);
  }
  const only = ["one"], made = service("made", words, only);
  only.push("two");
  assert.deepEqual(made.only, ["one"]);
  assert.equal(Object.isFrozen(words), false);
});

test("every handle that a module kept answers off once the module is off, and says that nothing was sent", { tags: ["runtime.provider-ownership"] }, async () => {
  const { kit, context, off, close } = await on(() => {});
  await kit.secrets.service.set("model", "SYNTHETIC-KEY");
  const [n, s, p, w, c, a, r, v] = [net, secrets, processes, workers, clipboard, saveAs, printing, surroundings].map(token => context.use(token as Service)) as [any, any, any, any, any, any, any, any];
  const { get } = s, request = { url: "https://example.test/", most: 64, why: "test" };
  assert.equal(await get("model"), "SYNTHETIC-KEY");
  await off();
  const calls: readonly (() => unknown)[] = [
    () => n.fetch(request, never), () => n.open(request, never), () => get("model"), () => s.set("model", "NEW"),
    () => p.run({ program: "git", args: [] }, never), () => c.write({ text: "x" }), () => a.save("x", new Uint8Array(), {} as Gesture), () => r.pdf("x", {}, never),
  ];
  for (const call of calls) await assert.rejects(call() as Promise<unknown>, { code: "off", sent: false });
  for (const call of [() => w.start("any", never), () => p.open({ program: "git", args: [] }, never)]) assert.throws(call, { code: "off", sent: false });
  for (const read of [() => n.online, () => n.streams, () => v.dark]) assert.throws(read, { code: "off" });
  assert.equal(await kit.secrets.service.get("model"), "SYNTHETIC-KEY");
  assert.deepEqual([kit.net.requests.length, kit.processes.calls.length, kit.workers.started.length, kit.clipboard.written.length, kit.saveAs.saved.length, kit.printing.calls.length], [0, 0, 0, 0, 0, 0]);
  await close();
});

test("switching a module off ends the request, the process, the worker and the print that it began", { tags: ["runtime.provider-ownership"] }, async () => {
  const { kit, context, off, close } = await on(() => {});
  const waits = (_: unknown, signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("cut")), { once: true }));
  kit.net.setHandler(waits);
  kit.printing.setHandler((html, _, signal) => waits(html, signal));
  kit.workers.register("long", () => {});
  const asked = assert.rejects(context.use(net).fetch({ url: "https://example.test/", most: 64, why: "test" }, never), { code: "stopped" });
  const printed = assert.rejects(context.use(printing).pdf("x", {}, never));
  const program: ProcessHandle = context.use(processes).open({ program: "git", args: [] }, never);
  const ended = assert.rejects(program.ended, { code: "stopped" });
  const channel: WorkerChannel = context.use(workers).start("long", never);
  await Promise.resolve();
  assert.deepEqual([kit.net.stats.active, kit.processes.stats.active, kit.workers.activeCount], [1, 1, 1]);
  await off();
  await Promise.all([asked, printed, ended]);
  assert.deepEqual([kit.net.stats.active, kit.processes.stats.active, kit.workers.activeCount, kit.workers.terminated], [0, 0, 0, ["long"]]);
  assert.throws(() => channel.post("x"), { code: "stopped" });
  await close();
});

test("what arrives after the module went off is not handed over", async () => {
  const { context, answer, off, close } = await on(() => {});
  const late = assert.rejects(context.use(slow).read(), { code: "off" });
  await off();
  answer.resolve("SYNTHETIC-KEY");
  await late;
  await close();
});

test("a key is neither written nor deleted once its module went off while the call was on its way", async () => {
  for (const value of ["NEW-KEY", null]) {
    const { kit, context, stop, close } = await on(() => {});
    await kit.secrets.service.set("model", "SYNTHETIC-KEY");
    const late = assert.rejects(context.use(secrets).set("model", value), { code: "off" });
    const stopping = stop();
    await late;
    await stopping;
    assert.equal(await kit.secrets.service.get("model"), "SYNTHETIC-KEY");
    await close();
  }
});

test("a service taken with the turn of another module ends with either of the two", { tags: ["runtime.provider-ownership"] }, async () => {
  for (const first of ["module", "turn"]) {
    const { kit, context, speaker, stop, close } = await on(() => {});
    kit.workers.register("long", () => {});
    const turn = new AbortController(), foreign = speaker(turn.signal);
    const channel: WorkerChannel = context.use(workers, foreign).start("long", never), pages = context.use(files, foreign);
    assert.equal(kit.workers.activeCount, 1);
    if (first === "module") await stop(); else turn.abort();
    assert.equal(kit.workers.activeCount, 0);
    assert.throws(() => channel.post("x"), { code: "stopped" });
    await assert.rejects(pages.write("late.txt", null, "late"), { code: "stopped" });
    await close();
  }
});

test("a handle lives as long as whoever asked: the operation that is named, otherwise the module, not the job that happens to run", { tags: ["runtime.provider-ownership"] }, async () => {
  const kept: { mine?: { get(name: string): Promise<unknown> }; own?: { get(name: string): Promise<unknown> } } = {};
  const { context, run, go, close } = await on((context, turn) => {
    kept.mine = context.use(secrets, turn);
    kept.own = context.use(secrets);
  });
  await go();
  await assert.rejects(kept.mine!.get("model"), { code: "over", sent: false });
  assert.equal(await kept.own!.get("model"), undefined);
  await run(context.work.run({}, async () => { kept.own = context.use(secrets); }));
  assert.equal(await kept.own!.get("model"), undefined);
  await close();
});
