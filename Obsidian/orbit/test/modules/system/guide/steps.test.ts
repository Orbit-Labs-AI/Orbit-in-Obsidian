import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { packGuide } from "../../../../scripts/guide-pack.ts";
import { getIdentity, join, update } from "../../../../src/contracts/identity.ts";
import { phases, syncStatus, transport, type CarrierState, type Transport } from "../../../../src/contracts/sync.ts";
import { guideContract, noteSeen } from "../../../../src/contracts/system-guide.ts";
import { guideTop, openGuide } from "../../../../src/contracts/system-reader.ts";
import { systemModule } from "../../../../src/contracts/system.ts";
import { createTask } from "../../../../src/contracts/task.ts";
import { offer, switchModule, updateSettings, type Orbit } from "../../../../src/kernel/index.ts";
import { FirstSteps } from "../../../../src/modules/system/guide/first-steps.ts";
import { commitName } from "../../../../src/modules/system/guide/naming.ts";
import { steps } from "../../../../src/modules/system/guide/steps.ts";
import { stops } from "../../../../src/modules/system/guide/stops.ts";
import { Life } from "../../../../src/ui/life.ts";
import { createGuideHelp, setGuidePackForTest, state } from "../../../../src/ui/index.ts";
import { guideDevice, solo, team, type Workspace } from "./fixture.ts";

const TEAM_WORDS = /\b(?:team|others?|everybody|colleague|member|sign in|vote)\b|团队|同事|成员|别人|其他人|大家|登录|投票/i;

async function following(workspace: Workspace, more?: Parameters<typeof guideDevice>[1]) {
  const here = await guideDevice(workspace, more), { world } = here, failures: unknown[] = [];
  const follow = async (orbit: Orbit) => {
    const end = new AbortController(), life = new Life({ win: state(undefined as never), clock: { now: () => world.now, after: () => () => {} }, report: error => { throw error; } });
    const { rows } = new FirstSteps(orbit.stay(orbit.me, end.signal), life, error => { failures.push(error); });
    await world.run();
    return { rows: () => rows.value!.map(({ step, done }) => [step.id, done] as const), named: () => rows.value!, stop() { life.end(); end.abort(); } };
  };
  return { ...here, follow, failures };
}

test("alone there are four steps, none about a team or signing in; each is done by the fact itself", { tags: ["system.getting-started-guide"] }, async () => {
  const { world, device, orbit, follow } = await following(solo), one = await follow(orbit);
  assert.deepEqual(one.rows(), [["task", false], ["comment", false], ["setting", false], ["tour", false]]);
  for (const { step: { name, says } } of one.named()) for (const words of [name, says]) assert.doesNotMatch(`${words.zh} ${words.en}`, TEAM_WORDS);
  await world.finish(commitName({ workspace: { kind: "solo", name: "" }, call: (op: unknown, input: unknown) => orbit.me.call(op as never, input as never) } as never, "Solo Ann", { press: orbit.press() }));
  await world.run();
  assert.equal((await orbit.me.call(getIdentity, {})).out.called, "Solo Ann");
  await world.finish(orbit.me.call(createTask, { title: "Count the terns" }));
  await world.run();
  assert.deepEqual(one.rows()[0], ["task", true], "a task written anywhere counts at once");
  one.stop();
  await device.close();
});

test("somebody who returns finds what he did before as done, and what he sees counts from where he stopped", { tags: ["system.getting-started-guide"] }, async () => {
  const { world, device, orbit, follow } = await following(solo);
  await world.finish(orbit.me.call(createTask, { title: "Count the terns" }));
  await world.finish(orbit.me.call(noteSeen, { seen: "setting" }));
  await world.finish(orbit.me.call(noteSeen, { seen: "board" }));
  await world.run();
  device.cut("killed");
  const one = await follow(await device.open());
  assert.deepEqual(one.rows(), [["task", true], ["comment", false], ["setting", true], ["tour", false]]);
  assert.deepEqual(one.named()[3]!.name, ["继续熟悉界面", "Go on looking around"]);
  assert.match(one.named()[3]!.says[1], /^1 of 4 /);
  one.stop();
  await device.close();
});

test("a step goes with its module and comes back with it", { tags: ["system.getting-started-guide"] }, async () => {
  const { world, device, orbit, follow } = await following(solo), one = await follow(orbit);
  await world.finish(orbit.me.call(switchModule, { module: "comment", on: false, for: "device" }));
  await world.run();
  assert.deepEqual(one.rows().map(([id]) => id), ["task", "setting", "tour"]);
  await world.finish(orbit.me.call(switchModule, { module: "comment", on: true, for: "device" }));
  await world.run();
  assert.deepEqual(one.rows().map(([id]) => id), ["task", "comment", "setting", "tour"]);
  one.stop();
  await device.close();
});

test("in a team saying one's name locally does not tick the step before joining, and only one's own task counts as his", { tags: ["system.getting-started-guide", "identity.join"] }, async () => {
  const { world, device, orbit, follow } = await following(team), one = await follow(orbit);
  assert.deepEqual(one.rows(), [["name", false], ["sync", false], ["task", false], ["comment", false], ["setting", false], ["tour", false]]);
  await world.finish(orbit.me.call(update, { called: "Ann" }, { press: orbit.press() }));
  await world.run();
  assert.deepEqual(one.rows()[0], ["name", false], "a local name alone is not joining the team");
  const calls: unknown[] = [];
  const fakeStay = { workspace: { kind: "team", name: "Birds" }, call: (op: { id: string }, input: unknown) => { calls.push([op.id, input]); return Promise.resolve({ out: {} }); } };
  await commitName(fakeStay as never, " 林岚 ", { press: undefined });
  assert.deepEqual(calls, [[join.id, { name: "林岚" }]], "committing the guide name field in a team joins under it");
  await world.finish(orbit.me.call(createTask, { title: "Count the terns" }));
  await world.run();
  assert.deepEqual(one.rows()[2], ["task", true]);
  one.stop();
  await device.close();
});

test("when the vault becomes a team's, what was done alone stays done and the name comes first", { tags: ["system.getting-started-guide"] }, async () => {
  const { world, device, orbit, follow } = await following(solo);
  await world.finish(orbit.me.call(createTask, { title: "Count the terns" }));
  await world.finish(orbit.me.call(noteSeen, { seen: "setting" }));
  for (const { id } of stops) await world.finish(orbit.me.call(noteSeen, { seen: id }));
  await device.close();
  device.workspace = team;
  const one = await follow(await device.open());
  assert.deepEqual(one.rows(), [["name", false], ["sync", false], ["task", true], ["comment", false], ["setting", true], ["tour", true]]);
  one.stop();
  await device.close();
});

const road = (state: () => CarrierState, told = new Set<() => void>()): Transport => ({
  get state() { return state(); }, watch(tell) { told.add(tell); return () => { told.delete(tell); }; },
  held: () => new Map(), choices: () => null, choose: async () => false, keepBranch: async () => false, followAgain: async () => false, place: () => null, use() {}, nudge() {}, async now() {}, suspend() {}, async drained() {},
});

test("a team's device is in step as soon as Git has nothing left to do, and personal Obsidian Sync never counts as a team carrier", { tags: ["system.getting-started-guide"] }, async () => {
  const told = new Set<() => void>();
  let state: CarrierState = { phase: "not-set-up", waiting: 0, since: null, says: null, cause: "off" };
  const git = await following(team, { services: () => [offer(transport, road(() => state, told))] }), one = await git.follow(git.orbit), sync = () => one.rows().find(([id]) => id === "sync");
  assert.deepEqual(sync(), ["sync", false], "nothing carries the vault yet");
  await git.world.finish(git.orbit.me.call(updateSettings, { set: { "sync.git": true }, for: "device" }));
  const seen: [string, boolean][] = [];
  for (const phase of phases) {
    state = { ...state, phase, cause: null };
    for (const tell of told) tell();
    await git.world.run();
    seen.push([phase, sync()![1]]);
  }
  assert.deepEqual(seen, [["not-set-up", false], ["settled", true], ["working", true], ["offline", true], ["paused", true], ["stopped", false], ["failed", false]]);
  one.stop();
  await git.device.close();

  const other = await following(team, { around: () => ({ carrier: "obsidian-sync" }) }), two = await other.follow(other.orbit);
  assert.deepEqual(two.rows()[1], ["sync", false], "personal Obsidian Sync never carries a team workspace");
  two.stop();
  await other.device.close();
});

test("a step whose fact can't be read is left out and reported, and the others stay", { tags: ["system.getting-started-guide"] }, async () => {
  const { device, orbit, follow, failures } = await following(team, { services: () => [offer(transport, road(() => { throw new Error("Git is lost"); }))] });
  const one = await follow(orbit);
  assert.deepEqual(one.rows().map(([id]) => id), ["name", "task", "comment", "setting", "tour"]);
  assert.ok(failures.length > 0, syncStatus.id + " fails, and somebody hears of it");
  one.stop();
  await device.close();
});

test("the guide explains every step in a section of its own, and a page that isn't written yet is not offered", { tags: ["system.getting-started-guide"] }, () => {
  const packed = packGuide(resolve(import.meta.dirname, "../../../../../.."));
  setGuidePackForTest(packed);
  try {
    const found = (workspace: "solo" | "team") => Object.fromEntries(steps.filter(({ how, team }) => how && (!team || workspace === "team")).map(({ id, how }) => {
      const link = createGuideHelp(() => ({ workspace }), async () => {}).find([how!]);
      return [id, link && link.page + "#" + link.section];
    }));
    assert.deepEqual(found("solo"), { task: "tasks#write", comment: "comment#write", setting: "settings#find" });
    const { sync, ...others } = found("team");
    assert.deepEqual(others, { name: "join#card", task: "tasks#write", comment: "comment#write", setting: "settings#find" });
    assert.ok(sync === null || sync!.startsWith("devices#"), "the page about devices comes later, and the step finds it by itself");
  } finally { setGuidePackForTest(undefined); }
});

test("every step does something real, leads to a page of the guide in both languages, and the list stands above the first page", { tags: ["system.getting-started-guide", "system.interface-tour"] }, () => {
  const known = new Set(guideContract.gives.map(({ id }) => id));
  assert.deepEqual([...known], ["system.first-steps", "system.start-guide"]);
  assert.equal(guideContract.gives[0].to, guideTop);
  assert.equal(guideContract.gives[1].data.invokes, openGuide);
  for (const id of known) assert.equal(systemModule.gives.filter(given => given.id === id).length, 1, `${id} is given once`);
  for (const { name, says } of [...steps, ...stops]) for (const { zh, en } of [name, says]) {
    assert.match(zh, /\p{Script=Han}/u);
    assert.doesNotMatch(en, /\p{Script=Han}/u);
  }
  assert.equal(new Set(steps.map(({ id }) => id)).size, steps.length);
});
