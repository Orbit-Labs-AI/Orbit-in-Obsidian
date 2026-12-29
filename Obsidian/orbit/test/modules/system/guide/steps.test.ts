import assert from "node:assert/strict";
import { test } from "node:test";
import { guideContract, noteSeen } from "../../../../src/contracts/system-guide.ts";
import { guideTop, openGuide } from "../../../../src/contracts/system-reader.ts";
import { systemModule } from "../../../../src/contracts/system.ts";
import { createTask } from "../../../../src/contracts/task.ts";
import { switchModule, type Orbit } from "../../../../src/kernel/index.ts";
import { FirstSteps } from "../../../../src/modules/system/guide/first-steps.ts";
import { steps } from "../../../../src/modules/system/guide/steps.ts";
import { stops } from "../../../../src/modules/system/guide/stops.ts";
import { Life } from "../../../../src/ui/life.ts";
import { state } from "../../../../src/ui/index.ts";
import { guideDevice, solo, team, type Workspace } from "./fixture.ts";

const TEAM_WORDS = /\b(?:team|others?|everybody|colleague|member|sign in|vote)\b|团队|同事|成员|别人|其他人|大家|登录|投票/i;

async function following(workspace: Workspace) {
  const here = await guideDevice(workspace), { world } = here;
  const follow = async (orbit: Orbit) => {
    const end = new AbortController(), life = new Life({ win: state(undefined as never), clock: { now: () => world.now, after: () => () => {} }, report: error => { throw error; } });
    const { rows } = new FirstSteps(orbit.stay(orbit.me, end.signal), life);
    await world.run();
    return { rows: () => rows.value!.map(({ step, done }) => [step.id, done] as const), named: () => rows.value!, stop() { life.end(); end.abort(); } };
  };
  return { ...here, follow };
}

test("alone there are four steps, none about a team or signing in; each is done by the fact itself", { tags: ["system.getting-started-guide"] }, async () => {
  const { world, device, orbit, follow } = await following(solo), one = await follow(orbit);
  assert.deepEqual(one.rows(), [["task", false], ["comment", false], ["setting", false], ["tour", false]]);
  for (const { step: { name, says } } of one.named()) for (const words of [name, says]) assert.doesNotMatch(`${words.zh} ${words.en}`, TEAM_WORDS);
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

test("in a team somebody new says his name first, and only his own task counts as his", { tags: ["system.getting-started-guide"] }, async () => {
  const { world, device, orbit, follow } = await following(team), one = await follow(orbit);
  assert.deepEqual(one.rows(), [["name", false], ["task", false], ["comment", false], ["setting", false], ["tour", false]]);
  await world.finish(orbit.me.call(createTask, { title: "Count the terns" }));
  await world.run();
  assert.deepEqual(one.rows()[1], ["task", true]);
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
  assert.deepEqual(one.rows(), [["name", false], ["task", true], ["comment", false], ["setting", true], ["tour", true]]);
  one.stop();
  await device.close();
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
