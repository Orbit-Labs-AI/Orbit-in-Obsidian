import assert from "node:assert/strict";
import { test } from "node:test";
import { answerLength, instructions } from "../../../src/contracts/alphaino.ts";
import { agentEntry, contract, deviceSettings, implement, Refusal, settings, undo, updateSettings, type AgentEntry, type Module } from "../../../src/kernel/index.ts";
import { explained } from "../../../src/modules/config/stay.ts";
import { Device, World } from "../../kit/world/world.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { SigningWorld } from "../../kit/world/platform/keys.ts";
import { stubIdentityModule, verifiedGit } from "../guard/team-fixtures.ts";

const { private: _private, ...former } = instructions;
const annText = "Ann-only prose: 先写结论", benText = "Ben-only prose: use a table";

async function open(person: string, previous?: Device, options: { old?: true; otherMachine?: true; agent?: Module; signed?: true } = {}) {
  const of = contract({ id: "alphaino", settings: [options.old ? former : instructions, answerLength] });
  const modules: Module[] = [{ of, load: async () => ({ default: implement(of, () => ({})) }) }];
  if (options.agent) modules.push(options.agent);
  const world = previous?.world ?? (options.signed ? await SigningWorld.withPeople(40, ["ann", "ben"]) : new World());
  const signed = world instanceof SigningWorld;
  if (signed) modules.push(stubIdentityModule(world), { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") });
  const device = new Device(world, modules, person, { privacy: { tell() {} }, ...signed && { keys: world.keys(person) } });
  device.setup = () => ({ person, workspace: { kind: "team", name: "Lab" }, ...signed && { services: [verifiedGit("ann")] } });
  if (previous) {
    device.disk = previous.disk;
    if (!options.otherMachine) device.local = previous.local;
  }
  await device.open();
  if (signed) for (const part of ["identity", "guard"]) await world.finish(device.orbit.part(part).start());
  return device;
}

function update(device: Device, set: Record<string, string | null>, scope: "person" | "team" | "device" = "person") {
  return device.world.finish(device.orbit.me.call(updateSettings, { for: scope, set }));
}

function teamLog(device: Device) {
  return device.disk.names("log/").map(path => device.disk.peek(path)).join("\n");
}

function noInstructions(device: Device) {
  const { me } = device.orbit;
  assert.equal(me.setting(instructions), "");
  const { value, team, from } = explained(me, instructions as never, true);
  assert.deepEqual([value, team, from], ["", undefined, "normal"]);
}

test("a colleague on the team disk gets the ordinary default but not my instructions", async () => {
  const ann = await open("ann", undefined, { signed: true });
  await update(ann, { [answerLength.id]: "short" }, "team");
  await update(ann, { [instructions.id]: annText });
  await ann.close();
  assert.match(teamLog(ann), /short/);
  assert.doesNotMatch(teamLog(ann), /Ann-only/);
  const ben = await open("ben", ann, { otherMachine: true });
  assert.equal(ben.orbit.me.setting(answerLength), "short");
  noInstructions(ben);
  assert.doesNotMatch(JSON.stringify([...ben.orbit.me.all(settings)]), /Ann-only/);
  await ben.close();
});

test("the next person on the same computer cannot read or replace my instructions", async () => {
  const ann = await open("ann");
  await update(ann, { [instructions.id]: annText });
  await ann.close();
  const ben = await open("ben", ann);
  noInstructions(ben);
  assert.doesNotMatch(JSON.stringify([...ben.orbit.me.all(deviceSettings), ...ben.orbit.me.all(settings)]), /Ann-only/);
  await update(ben, { [instructions.id]: benText });
  await ben.close();
  const again = await open("ann", ben);
  assert.equal(again.orbit.me.setting(instructions), annText);
  assert.doesNotMatch(teamLog(again), /Ann-only|Ben-only/);
  await again.close();
});

for (const scope of ["team", "person", "device"] as const) {
  test(`an old ${scope} value is neither a source nor a fallback after a reset`, async () => {
    const old = await open("ann", undefined, { old: true });
    await update(old, { [instructions.id]: "Legacy prose" }, scope);
    assert.equal(old.orbit.me.setting(former), "Legacy prose");
    await old.close();
    const now = await open("ann", old);
    noInstructions(now);
    await update(now, { [instructions.id]: annText });
    assert.equal(now.orbit.me.setting(instructions), annText);
    await update(now, { [instructions.id]: null });
    noInstructions(now);
    await now.close();
    if (scope !== "device") assert.match(teamLog(now), /Legacy prose/);
    assert.doesNotMatch(teamLog(now), /Ann-only/);
  });
}

test("undo of a reset after reopening restores just my private value, including after another reopen", async () => {
  const ann = await open("ann");
  await update(ann, { [instructions.id]: annText });
  const { act } = await update(ann, { [instructions.id]: null });
  assert.ok(act);
  await ann.close();
  const back = await open("ann", ann);
  noInstructions(back);
  await back.world.finish(back.orbit.me.call(undo, { act }, { press: back.orbit.press() }));
  assert.equal(back.orbit.me.setting(instructions), annText);
  await back.close();
  const again = await open("ann", back);
  assert.equal(again.orbit.me.setting(instructions), annText);
  assert.doesNotMatch(teamLog(again), /Ann-only/);
  await again.close();
});

test("a shared run cannot see or follow instructions; reading them in my chat marks the current run private", async () => {
  const of = contract({ id: "agent", uses: [agentEntry] });
  let entry!: AgentEntry;
  const ann = await open("ann", undefined, { agent: {
    of, load: async () => ({ default: implement(of, ctx => { entry = ctx.use(agentEntry); return {}; }) }),
  } });
  const { orbit, world } = ann;
  await world.finish(orbit.part(of.id).start());
  await update(ann, { [instructions.id]: annText });
  const options = { from: orbit.me, agent: { id: "assistant" }, signal: orbit.me.signal, bounds: () => ({ yes: true } as const) };
  const shared = entry.open(options), mine = entry.open({ ...options, answer: { at: "own-chat" } });
  const visible = orbit.stay(shared, shared.signal);
  assert.equal(visible.setting(instructions), "");
  const seen: string[] = [];
  const stop = visible.settings([instructions], () => seen.push(visible.setting(instructions)));
  await world.run();
  await update(ann, { [instructions.id]: "Changed instructions" });
  await world.run();
  stop();
  assert.deepEqual(seen, [""]);
  assert.equal(entry.drew(shared), false);
  assert.equal(entry.drew(mine), false);
  assert.equal(orbit.stay(mine, mine.signal).setting(instructions), "Changed instructions");
  assert.equal(entry.drew(mine), true);
  await ann.close();
});

test("an update containing both kinds of personal settings either applies together or refuses without publishing text", async () => {
  const ann = await open("ann");
  const [result] = await Promise.allSettled([update(ann, { [answerLength.id]: "short", [instructions.id]: annText })]);
  if (result.status === "rejected") assert.ok(result.reason instanceof Refusal);
  const saved = result.status === "fulfilled";
  await ann.close();
  const again = await open("ann", ann);
  assert.equal(again.orbit.me.setting(instructions), saved ? annText : "");
  assert.equal(again.orbit.me.setting(answerLength), saved ? "short" : answerLength.normal);
  assert.equal(teamLog(again).includes("short"), saved);
  assert.doesNotMatch(teamLog(again), /Ann-only/);
  await again.close();
});
