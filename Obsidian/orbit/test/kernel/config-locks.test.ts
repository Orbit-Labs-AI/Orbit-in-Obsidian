import assert from "node:assert/strict";
import { test } from "node:test";
import { contract, deviceSettings, flag, implement, Orbit, setting, settings, text, updateSettings, type Module } from "../../src/kernel/index.ts";
import { canReset, isChanged, targetScopeOf } from "../../src/modules/config/sentence.ts";
import { explained } from "../../src/modules/config/stay.ts";
import { modules } from "../../src/modules/index.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const words = (en: string) => ({ en, zh: en });

const sendUsage = setting({
  id: "usage.send",
  agent: "may",
  feature: "config.team-policy",
  name: words("Send usage data"),
  what: words("Send usage data"),
  type: flag(),
  normal: true,
  locks: [false],
  for: "person",
  level: "main",
});

const neverLock = setting({
  id: "usage.personal-only",
  agent: "may",
  feature: "config.team-policy",
  name: words("Personal choice"),
  what: words("Personal choice"),
  type: flag(),
  normal: false,
  locks: [],
  for: "person",
  level: "main",
});

const anyLock = setting({
  id: "usage.style",
  agent: "may",
  feature: "config.team-policy",
  name: words("Style"),
  what: words("Style"),
  type: text(100),
  normal: "",
  for: "person",
  level: "main",
});

const teamRule = setting({
  id: "usage.team-rule",
  agent: "may",
  feature: "config.team-policy",
  name: words("Team rule"),
  what: words("Team rule"),
  type: flag(),
  normal: false,
  for: "team",
  level: "main",
});

const deviceOnly = setting({
  id: "usage.local-only",
  agent: "may",
  feature: "config.team-policy",
  name: words("Local only"),
  what: words("Local only"),
  type: flag(),
  normal: false,
  for: "device",
  level: "main",
});

const maintainerAdditive = setting({
  id: "usage.extra-private",
  agent: "may",
  feature: "config.team-policy",
  name: words("Extra private"),
  what: words("Extra private"),
  type: text(100),
  normal: "",
  for: "person",
  level: "advanced",
  when: { workspace: "team", role: "maintainer" },
});

const usageContract = contract({
  id: "usage",
  name: words("Usage"),
  what: words("Usage"),
  settings: [sendUsage, neverLock, anyLock, teamRule, deviceOnly, maintainerAdditive],
});

const usageModule: Module = {
  of: usageContract,
  load: async () => ({ default: implement(usageContract, () => ({})) }),
};

function teamDevice(world: World, person: string, role?: "maintainer") {
  const device = new Device(world, [usageModule], person);
  const base = device.setup();
  device.setup = () => ({
    ...base,
    workspace: { kind: "team", name: "Team" },
    ...(role ? { environment: { ...base.environment, role } } : {}),
  });
  return device;
}

test("team locks enforce allowed values on write and read, beat person and device layers, and explain names lock and suggestion", { tags: ["config.team-policy", "config.explain"] }, async () => {
  const world = new World(10);
  const hub = new Hub(world);
  const maintainer = teamDevice(world, "lin", "maintainer");
  const member = teamDevice(world, "ann");
  await maintainer.open();
  await member.open();

  await world.finish(member.orbit.me.call(updateSettings, { set: { [sendUsage.id]: true, [anyLock.id]: "mine" }, for: "person" }));
  await world.finish(member.orbit.me.call(updateSettings, { set: { [anyLock.id]: "here" }, for: "device" }));
  await world.finish(maintainer.orbit.me.call(updateSettings, { set: { [anyLock.id]: "suggested" }, for: "team" }));

  for (const device of [maintainer, member, maintainer]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }

  const beforeLock = member.orbit.me.explain(anyLock);
  assert.equal(beforeLock.value, "here");
  assert.equal(beforeLock.from, "device");
  assert.equal(beforeLock.locked, false);
  assert.equal(beforeLock.team, "suggested");
  assert.deepEqual(beforeLock.reset, { for: "device", to: "mine", from: "person" });

  await assert.rejects(world.finish(maintainer.orbit.me.call(updateSettings, { set: { [sendUsage.id]: true }, for: "team", lock: true })), { code: "invalid" });
  await assert.rejects(world.finish(maintainer.orbit.me.call(updateSettings, { set: { [neverLock.id]: true }, for: "team", lock: true })), { code: "invalid" });
  await assert.rejects(world.finish(maintainer.orbit.me.call(updateSettings, { set: { [deviceOnly.id]: true }, for: "team", lock: true })), { code: "invalid" });
  await assert.rejects(world.finish(maintainer.orbit.me.call(updateSettings, { set: { [anyLock.id]: null }, for: "team", lock: true })), { code: "invalid" });
  await assert.rejects(world.finish(maintainer.orbit.me.call(updateSettings, { set: { [anyLock.id]: "x" }, for: "person", lock: true })), { code: "invalid" });

  let notices = 0;
  const stop = member.orbit.me.settings([sendUsage, anyLock], () => { notices += 1; });
  await world.run();
  const seenBefore = notices;

  await world.finish(maintainer.orbit.me.call(updateSettings, { set: { [sendUsage.id]: false, [anyLock.id]: "forced" }, for: "team", lock: true }));
  for (const device of [maintainer, member]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
  assert.ok(notices > seenBefore);
  stop();

  const lockedUsage = member.orbit.me.explain(sendUsage);
  assert.equal(member.orbit.me.setting(sendUsage), false);
  assert.equal(lockedUsage.value, false);
  assert.equal(lockedUsage.from, "team");
  assert.equal(lockedUsage.locked, true);
  assert.equal(lockedUsage.wrote?.by?.person, "lin");
  assert.equal(lockedUsage.team, undefined);
  assert.equal(lockedUsage.reset, undefined);

  const lockedStyle = member.orbit.me.explain(anyLock);
  assert.equal(lockedStyle.value, "forced");
  assert.equal(lockedStyle.from, "team");
  assert.equal(lockedStyle.locked, true);

  await assert.rejects(world.finish(member.orbit.me.call(updateSettings, { set: { [anyLock.id]: "other" }, for: "person" })), { code: "not-allowed" });
  await assert.rejects(world.finish(member.orbit.me.call(updateSettings, { set: { [anyLock.id]: "other" }, for: "device" })), { code: "not-allowed" });

  await world.finish(maintainer.orbit.me.call(updateSettings, { set: { [anyLock.id]: "suggested-again" }, for: "team", lock: false }));
  for (const device of [maintainer, member]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
  const unlocked = member.orbit.me.explain(anyLock);
  assert.equal(unlocked.value, "here");
  assert.equal(unlocked.from, "device");
  assert.equal(unlocked.locked, false);
  assert.equal(unlocked.team, "suggested-again");

  await maintainer.close();
  await member.close();
});

test("smuggled disallowed locks from an older or foreign build are ignored when reading and do not block edits", { tags: ["config.team-policy"] }, async () => {
  const world = new World(10);
  const member = teamDevice(world, "ann");
  await member.open();

  await world.finish(member.orbit.store.commit({
    by: { person: "lin" },
    via: "window",
    op: updateSettings.id,
    do: [member.orbit.store.table(settings).change("usage", {
      "locks/usage.send": true,
      "locks/usage.personal-only": true,
      "locks/usage.local-only": true,
    }, true)],
  }));

  assert.equal(member.orbit.me.explain(sendUsage).locked, false);
  assert.equal(member.orbit.me.explain(neverLock).locked, false);
  assert.equal(member.orbit.me.explain(deviceOnly).locked, false);
  assert.equal(member.orbit.me.setting(deviceOnly), false);

  await world.finish(member.orbit.me.call(updateSettings, { set: { [sendUsage.id]: false }, for: "person" }));
  assert.equal(member.orbit.me.setting(sendUsage), false);
  assert.equal(member.orbit.me.explain(sendUsage).from, "person");

  await member.close();
});

test("core-56: disallowed layers are refused on write and ignored on read for team and device settings", { tags: ["config.team-policy"] }, async () => {
  const world = new World(10);
  const member = teamDevice(world, "ann");
  await member.open();

  await assert.rejects(world.finish(member.orbit.me.call(updateSettings, { set: { [teamRule.id]: true }, for: "person" })), { code: "invalid" });
  await assert.rejects(world.finish(member.orbit.me.call(updateSettings, { set: { [teamRule.id]: true }, for: "device" })), { code: "invalid" });
  await assert.rejects(world.finish(member.orbit.me.call(updateSettings, { set: { [deviceOnly.id]: true }, for: "team" })), { code: "invalid" });
  await assert.rejects(world.finish(member.orbit.me.call(updateSettings, { set: { [deviceOnly.id]: true }, for: "person" })), { code: "invalid" });

  await world.finish(member.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: updateSettings.id,
    do: [
      member.orbit.store.table(settings).change("usage@ann", { ["values/" + teamRule.id]: true, ["values/" + deviceOnly.id]: true }, true),
      member.orbit.store.table(settings).change("usage@me", { ["values/" + teamRule.id]: true }, true),
      member.orbit.store.table(settings).change("usage", { ["values/" + deviceOnly.id]: true }, true),
    ],
  }));
  await world.finish(member.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: updateSettings.id,
    do: [member.orbit.store.table(deviceSettings).change("usage", { ["values/" + teamRule.id]: true }, true)],
  }, undefined, deviceSettings.id));

  assert.equal(member.orbit.me.setting(teamRule), false);
  assert.equal(member.orbit.me.explain(teamRule).from, "normal");
  assert.equal(member.orbit.me.setting(deviceOnly), false);
  assert.equal(member.orbit.me.explain(deviceOnly).from, "normal");

  await world.finish(member.orbit.me.call(updateSettings, { set: { [teamRule.id]: null }, for: "person" }));
  await world.finish(member.orbit.me.call(updateSettings, { set: { [deviceOnly.id]: null }, for: "team" }));

  const solo = new Device(world, [usageModule], "me");
  await solo.open();
  await assert.rejects(world.finish(solo.orbit.me.call(updateSettings, { set: { [teamRule.id]: true }, for: "person" })), { code: "invalid" });
  await assert.rejects(world.finish(solo.orbit.me.call(updateSettings, { set: { [anyLock.id]: "x" }, for: "team", lock: true })), { code: "invalid" });
  await world.finish(solo.orbit.me.call(updateSettings, { set: { [teamRule.id]: true }, for: "team" }));
  assert.equal(solo.orbit.me.setting(teamRule), true);

  await member.close();
  await solo.close();
});

test("after a solo workspace becomes a team, explain reports the owner's solo value as personal and reset clears it without resurrection", { tags: ["config.explain", "config.team-policy"] }, async () => {
  const world = new World(10);
  const mac = new Device(world, [usageModule, ...modules.filter(m => m.of.id === "access")], "me");
  await mac.open();
  await world.finish(mac.orbit.me.call(updateSettings, { set: { [anyLock.id]: "red" }, for: "person" }));
  assert.equal(mac.orbit.me.get(settings, "usage@me")?.values[anyLock.id], "red");
  await mac.close();

  const macBase = mac.setup();
  mac.setup = () => ({ ...macBase, person: "ann", workspace: { kind: "team", name: "Harbour" } });
  await mac.open();

  const exp = explained<string>(mac.orbit.me, anyLock as never);
  assert.equal(exp.value, "red");
  assert.equal(exp.from, "person");
  assert.equal(exp.locked, false);
  assert.deepEqual(exp.reset, { for: "person", to: "", from: "normal" });
  assert.equal(isChanged(anyLock as never, exp), true);
  assert.equal(canReset(anyLock as never, exp), true);

  await world.finish(mac.orbit.me.call(updateSettings, { set: { [anyLock.id]: "blue" }, for: "person" }));
  assert.equal(mac.orbit.me.setting(anyLock), "blue");
  await world.finish(mac.orbit.me.call(updateSettings, { set: { [anyLock.id]: null }, for: "person" }));
  const afterReset = explained<string>(mac.orbit.me, anyLock as never);
  assert.equal(afterReset.value, "");
  assert.equal(afterReset.from, "normal");
  assert.equal(canReset(anyLock as never, afterReset), false);
  assert.equal(mac.orbit.me.get(settings, "usage@me")?.values[anyLock.id], undefined);
  await mac.close();

  const first = new Device(world, [usageModule], "me");
  await first.open();
  await world.finish(first.orbit.me.call(updateSettings, { set: { [anyLock.id]: "red" }, for: "person" }));
  await first.close();
  const colleague = new Device(world, [usageModule], "ben");
  colleague.disk = first.disk.after("killed", colleague.fuse);
  const colleagueBase = colleague.setup();
  colleague.setup = () => ({ ...colleagueBase, person: "ben", workspace: { kind: "team", name: "Harbour" } });
  await colleague.open();
  assert.equal(colleague.orbit.me.setting(anyLock), "");
  assert.equal(colleague.orbit.me.explain(anyLock).from, "normal");
  await colleague.close();
  const firstBase = first.setup();
  first.setup = () => ({ ...firstBase, person: "ann", workspace: { kind: "team", name: "Harbour" } });
  await first.open();
  assert.equal(first.orbit.me.explain(anyLock).from, "person");
  await world.finish(first.orbit.me.call(updateSettings, { set: { [anyLock.id]: null }, for: "person" }));
  assert.equal(first.orbit.me.setting(anyLock), "");
  assert.equal(first.orbit.me.explain(anyLock).from, "normal");
  await first.close();
});

test("watch.settings fires when a team lock arrives with the same effective value", { tags: ["config.team-policy"] }, async () => {
  const world = new World(10);
  const mac = teamDevice(world, "lin", "maintainer");
  await mac.open();
  await world.finish(mac.orbit.me.call(updateSettings, { set: { [sendUsage.id]: false }, for: "person" }));
  const seen: boolean[] = [];
  const stop = mac.orbit.me.settings([sendUsage], () => { seen.push(mac.orbit.me.explain(sendUsage).locked); });
  await world.run();
  await world.finish(mac.orbit.me.call(updateSettings, { set: { [sendUsage.id]: false }, for: "team", lock: true }));
  await world.run();
  stop();
  assert.deepEqual(seen, [false, true]);
  await mac.close();
});

test("maintainer-scoped additive setting accepts personal/device layers while team explain and UI target the team layer", { tags: ["config.team-policy"] }, async () => {
  const world = new World(11);
  const mac = teamDevice(world, "lin", "maintainer");
  await mac.open();
  await world.finish(mac.orbit.me.call(updateSettings, { set: { [maintainerAdditive.id]: "LocalPrivate" }, for: "device" }));
  await world.finish(mac.orbit.me.call(updateSettings, { set: { [maintainerAdditive.id]: "MyPrivate" }, for: "person" }));
  assert.equal(mac.orbit.me.explain(maintainerAdditive).value, "");
  assert.equal(mac.orbit.me.explain(maintainerAdditive).from, "normal");
  assert.equal(targetScopeOf(maintainerAdditive as never, { kind: "team", name: "Harbour", role: "maintainer" }).scope, "team");
  assert.equal(targetScopeOf(maintainerAdditive as never, { kind: "team", name: "Harbour", role: "member" }).writable, false);
  await world.finish(mac.orbit.me.call(updateSettings, { set: { [maintainerAdditive.id]: "TeamPrivate" }, for: "team" }));
  assert.equal(mac.orbit.me.explain(maintainerAdditive).value, "TeamPrivate");
  assert.equal(mac.orbit.me.explain(maintainerAdditive).from, "team");
  await mac.close();
});
