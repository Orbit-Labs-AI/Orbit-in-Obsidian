import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentEntry,
  agree,
  contract,
  flag,
  implement,
  Orbit,
  questions,
  setting,
  switchModule,
  undo,
  updateSettings,
  type Module,
} from "../../src/kernel/index.ts";
import { settingAsks } from "../../src/kernel/gate.ts";
import { Device, World } from "../kit/world/world.ts";

const words = (en: string, zh = en) => ({ en, zh });
const helper = { person: "ada", agent: { id: "helper" } };

test("an agent may change an ordinary value but must ask to lock or unlock that same team setting", () => {
  const allowed = new Set(["prefs.safe"]);
  assert.equal(settingAsks("values", "prefs.safe", allowed), false);
  assert.equal(settingAsks("locks", "prefs.safe", allowed), true);
});

test("agents change agent:may settings with undo, while agent:asks and unmarked settings still ask first", async () => {
  const safe = setting({ id: "prefs.safe", feature: "prefs.safe", for: "person", level: "main", type: flag(), normal: false, name: words("Safe"), what: words("Safe"), agent: "may" });
  const guarded = setting({ id: "prefs.guarded", feature: "prefs.guarded", for: "person", level: "main", type: flag(), normal: false, name: words("Guarded"), what: words("Guarded"), agent: "asks" });
  // @ts-expect-error a setting says whether an agent may change it
  const unmarked = setting({ id: "prefs.unmarked", feature: "prefs.unmarked", for: "person", level: "main", type: flag(), normal: false, name: words("Unmarked"), what: words("Unmarked") });
  const prefs = contract({ id: "prefs", name: words("Prefs"), settings: [safe, guarded, unmarked] });
  const mod: Module = { of: prefs, load: async () => ({ default: implement(prefs, () => ({})) }) };

  const world = new World(7);
  const mac = new Device(world, [mod], "ada");
  const orbit = await mac.open();
  const agent = orbit.as(helper, "agent");

  const done = await world.finish(agent.call(updateSettings, { set: { [safe.id]: true }, for: "person" }, { key: "safe-on" }));
  assert.ok(done.act);
  assert.equal(orbit.me.setting(safe), true);
  await world.finish(agent.call(undo, { act: done.act! }));
  assert.equal(orbit.me.setting(safe), false);

  await assert.rejects(world.finish(agent.call(updateSettings, { set: { [guarded.id]: true }, for: "person" }, { key: "guarded-on" })), { code: "ask-first" });
  await assert.rejects(world.finish(agent.call(updateSettings, { set: { [unmarked.id]: true }, for: "person" }, { key: "unmarked-on" })), { code: "ask-first" });
  await assert.rejects(world.finish(agent.call(updateSettings, { set: { [safe.id]: true, [guarded.id]: true }, for: "person" }, { key: "mixed-on" })), { code: "ask-first" });
  assert.equal(orbit.me.setting(guarded), false);
  assert.equal(orbit.me.setting(unmarked), false);

  const q = [...orbit.me.all(questions)].find(row => row.plan.records.some(r => Object.hasOwn(r.set, "values/" + guarded.id)))!;
  await world.finish(orbit.me.call(agree, { question: q.key }, { press: orbit.press() }));
  const approved = await world.finish(agent.call(updateSettings, { set: { [guarded.id]: true }, for: "person" }, { key: "guarded-on", plan: q.plan.seal }));
  assert.ok(approved.act);
  assert.equal(orbit.me.setting(guarded), true);

  await assert.rejects(world.finish(agent.call(undo, { act: approved.act! }, { key: "undo-guarded" })), { code: "ask-first" });
  assert.equal(orbit.me.setting(guarded), true);
});

test("agents switch regular modules with dependents and undo, while protected modules require a person press", async () => {
  const base = contract({ id: "base", name: words("Base", "基础") });
  const mid = contract({ id: "mid", name: words("Middle", "中间"), needs: [base] });
  const top = contract({ id: "top", name: words("Top", "顶层"), needs: [mid] });
  const sharedDep = contract({ id: "shareddep", name: words("Shared dep", "共享依赖") });
  const guardMod = contract({ id: "guard", name: words("Guard", "保护"), needs: [sharedDep] });
  const accessMod = contract({ id: "access", name: words("Access", "权限"), guards: true });
  const customGuard = contract({ id: "policy", name: words("Policy", "策略"), guards: true });
  const agentMod = contract({ id: "agent", name: words("Agent", "Agent"), uses: [agentEntry] });
  const entryUser = contract({ id: "runner", name: words("Runner", "运行器"), uses: [agentEntry] });
  const selfMod = contract({ id: "helper", name: words("Helper", "助手") });
  const all: Module[] = [base, mid, top, sharedDep, guardMod, accessMod, customGuard, agentMod, entryUser, selfMod].map(of => ({
    of,
    load: async () => ({ default: implement(of, () => "guards" in of && of.guards ? ({ guard: { may: () => ({ yes: true }), sees: () => true } }) : ({})) }),
  }));

  const world = new World(8);
  const mac = new Device(world, all, "ada");
  const orbit = await mac.open();
  const agent = orbit.as(helper, "agent");

  const off = await world.finish(agent.call(switchModule, { module: "base", on: false, for: "person" }, { key: "off-base" }));
  assert.ok(off.act);
  assert.deepEqual(off.out.along, ["mid", "top"]);
  assert.match(off.out.says.en, /Base/);
  assert.match(off.out.says.en, /Middle/);
  assert.match(off.out.says.en, /Top/);
  assert.match(off.out.says.zh, /基础/);
  assert.match(off.out.says.zh, /中间/);
  assert.match(off.out.says.zh, /顶层/);
  assert.equal(orbit.part("base").state, "off");
  assert.equal(orbit.part("mid").state, "off");
  assert.equal(orbit.part("top").state, "off");

  await world.finish(agent.call(undo, { act: off.act! }));
  assert.notEqual(orbit.part("base").state, "off");
  assert.notEqual(orbit.part("mid").state, "off");
  assert.notEqual(orbit.part("top").state, "off");

  const off2 = await world.finish(agent.call(switchModule, { module: "base", on: false, for: "person" }));
  assert.deepEqual(off2.out.along, ["mid", "top"]);
  const on2 = await world.finish(agent.call(switchModule, { module: "base", on: true, for: "person" }));
  assert.deepEqual(on2.out.along, ["mid", "top"]);
  assert.match(on2.out.says.en, /Switched on Base/);
  assert.match(on2.out.says.zh, /已启用“基础”/);

  for (const id of ["guard", "access", "policy", "agent", "runner", "shareddep", "alphaino"]) {
    assert.equal(agent.may(switchModule, { module: id, on: false, for: "person" }).yes, false, `agent.may should deny ${id}`);
    await assert.rejects(world.finish(agent.call(switchModule, { module: id, on: false, for: "person" })), { code: "person-only" }, `agent.call should refuse ${id}`);
    await assert.rejects(world.finish(orbit.me.call(switchModule, { module: id, on: false, for: "person" })), { code: "person-only" }, `person without press should refuse ${id}`);
  }
  assert.equal(agent.may(switchModule, { module: "helper", on: false, for: "person" }).yes, false, "agent.may should deny its own module");
  await assert.rejects(world.finish(agent.call(switchModule, { module: "helper", on: false, for: "person" })), { code: "person-only" }, "agent.call should refuse its own module");

  const personOff = await world.finish(orbit.me.call(switchModule, { module: "guard", on: false, for: "person" }, { press: orbit.press() }));
  assert.ok(personOff.act);
  assert.equal(orbit.part("guard").state, "off");
  await assert.rejects(world.finish(orbit.me.call(undo, { act: personOff.act! })), { code: "person-only" });
  await world.finish(orbit.me.call(undo, { act: personOff.act! }, { press: orbit.press() }));
  assert.notEqual(orbit.part("guard").state, "off");
});
