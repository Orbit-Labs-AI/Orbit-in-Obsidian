import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ensureFile, getFile, type FileRegister } from "../../../src/contracts/document.ts";
import { agentEntry, contract, implement, type AgentEntry, type Look } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "./harness.ts";

async function desk(t: TestContext) {
  const world = new World();
  let entry!: AgentEntry;
  const of = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  const device = new VaultDevice(world, [{ of, load: async () => ({ default: implement(of, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) }]);
  const path = "Private/Plan.md";
  device.vault.seed(path, "my plan");
  device.vault.seed("Plan.md", "public plan");
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("agent").start());
  const run = (at: "own-chat" | `comment:${string}`) => entry.open({ from: orbit.me, agent: { id: "writer" }, signal: new AbortController().signal,
    bounds: () => ({ yes: true }), answer: { at } });
  return { world, device, orbit, entry, run, path, register: await device.register() };
}

test("a shared lookup by private key and a public write leave the owner's key and aliases intact", { tags: ["document.move-tracking"] }, async t => {
  const { world, orbit, run, path, register } = await desk(t);
  const { file } = (await world.finish(orbit.me.call(ensureFile, { path }))).out;
  await world.finish(orbit.still());
  const shared = run("comment:invite");
  assert.equal((await world.finish(shared.call(getFile, { file }))).out.is, "unknown");
  await world.finish(shared.call(ensureFile, { path: "Plan.md" }));
  await world.finish(orbit.still());
  assert.deepEqual(register.keysOf(path, orbit.me), [file]);
  assert.equal(register.keyOf(path, orbit.me), file);
  assert.deepEqual((await world.finish(orbit.me.call(ensureFile, { path }))).out, { file, created: false });
});

test("a shared registration refuses all private paths before asking the vault, including a preview", { tags: ["document.move-tracking"] }, async t => {
  const { world, run, device, path } = await desk(t);
  device.vault.seedFolder("Private/Plans");
  const shared = run("comment:invite");
  const get = device.vault.service.get;
  const probes: string[] = [];
  t.mock.method(device.vault.service, "get", (name: string) => { probes.push(name); return get(name); });
  for (const dry of [false, true]) for (const name of [path, "Private/Absent.md", "Private/Plans"]) {
    await assert.rejects(world.finish(shared.call(ensureFile, { path: name }, { dry })), { code: "private" });
  }
  assert.deepEqual(probes, []);
});

test("an unregistered private path is visible and counts as a read in the owner's chat only", { tags: ["document.move-tracking"] }, async t => {
  const { orbit, world, entry, run, register, path } = await desk(t);
  for (const own of [false, true]) {
    const caller = run(own ? "own-chat" : "comment:invite");
    const eye = orbit.stay(caller, caller.signal);
    assert.equal(register.privacy(path, eye), own ? "private" : "unknown");
    assert.equal(entry.drew(caller), own);
    if (own) await assert.rejects(world.finish(caller.call(ensureFile, { path: "Plan.md" })), { code: "private" });
  }
});

test("every file lookup requires a caller, including alias comparisons", { tags: ["document.move-tracking"] }, async t => {
  const { register, orbit, world, path } = await desk(t);
  const { file } = (await world.finish(orbit.me.call(ensureFile, { path }))).out;
  type RequiresLook<T extends unknown[]> = T extends [infer Head, ...infer Tail] ? Head extends Look ? true : RequiresLook<Tail> : false;
  const needsCaller: { [K in Exclude<keyof FileRegister, "watch">]: RequiresLook<Parameters<NonNullable<FileRegister[K]>>> } = {
    startupMoves: true, privacy: true, keyOf: true, about: true, canonical: true, keysOf: true, same: true,
  };
  assert.equal(register.same(file, register.canonical(file, orbit.me), orbit.me), needsCaller.same);
  assert.throws(() => Reflect.apply(register.privacy, register, [path]), TypeError);
});
