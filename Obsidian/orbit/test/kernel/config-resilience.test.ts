import assert from "node:assert/strict";
import { test } from "node:test";
import { contract, deviceSettings, flag, implement, Orbit, resolveConflict, setting, SettingLoop, settings, text, updateSettings, whole, writeWhole, type Module } from "../../src/kernel/index.ts";
import { explained } from "../../src/modules/config/stay.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const words = (en: string) => ({ en, zh: en });

const anyLock = setting({
  id: "usage.style",
  agent: "may",
  feature: "config.team-policy",
  name: words("Style"),
  what: words("Style"),
  type: text(100),
  normal: "plain",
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

const deviceWidth = setting({
  id: "usage.width",
  agent: "may",
  feature: "config.corrupt-guard",
  name: words("Width"),
  what: words("Width"),
  type: whole(100, 1200),
  normal: 600,
  for: "device",
  level: "main",
});

const usageContract = contract({
  id: "usage",
  name: words("Usage"),
  what: words("Usage"),
  settings: [anyLock, teamRule, deviceWidth],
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

async function syncAll(world: World, hub: Hub, devices: readonly Device[]) {
  for (const device of [...devices, ...devices]) {
    await world.finish(hub.meet(device, "sync"));
    await world.finish(device.orbit.still());
  }
}

test("damaged or truncated log lines for settings are quarantined without resetting active settings to defaults", { tags: ["config.corrupt-guard"] }, async () => {
  const world = new World(10);
  const hub = new Hub(world);
  const a = teamDevice(world, "lin", "maintainer");
  const b = teamDevice(world, "ann");
  await a.open();
  await b.open();

  await world.finish(a.orbit.me.call(updateSettings, { set: { [anyLock.id]: "compact" }, for: "team" }));
  await syncAll(world, hub, [a, b]);
  assert.equal(b.orbit.me.setting(anyLock), "compact");

  await world.finish(a.orbit.me.call(updateSettings, { set: { [teamRule.id]: true }, for: "team" }));
  const logFiles = a.disk.names("log/").filter(name => name.endsWith(".jsonl"));
  assert.ok(logFiles.length >= 2);
  const newerFile = logFiles.sort().at(-1)!;
  const original = await world.finish(a.disk.read(newerFile));
  assert.ok(original);

  const damaged = original.slice(0, -14) + "CORRUPT";
  await world.finish(writeWhole(b.disk, newerFile, damaged));
  await world.finish(b.orbit.store.look(newerFile));
  await world.finish(b.orbit.still());

  assert.equal(b.orbit.me.setting(anyLock), "compact");
  const health = await world.finish(b.orbit.health());
  assert.ok(health.aside.some(item => item.path === newerFile), JSON.stringify(health.aside));

  await b.close();
  await b.open();
  assert.equal(b.orbit.me.setting(anyLock), "compact");
  const afterRestart = await world.finish(b.orbit.health());
  assert.ok(afterRestart.aside.some(item => item.path === newerFile), JSON.stringify(afterRestart.aside));
});

test("damaged or checksum-altered device settings file recovers from verified backup and quarantines the damaged file", { tags: ["config.corrupt-guard"] }, async () => {
  const world = new World(11);
  const dev = teamDevice(world, "ann");
  await dev.open();

  await world.finish(dev.orbit.me.call(updateSettings, { set: { [deviceWidth.id]: 900 }, for: "device" }));
  assert.equal(dev.orbit.me.setting(deviceWidth), 900);

  const prefix = "kernel/device." + deviceSettings.id + "/";
  const path = dev.local.names(prefix).find(entry => dev.local.peek(entry)?.includes(deviceWidth.id))!;
  const asidePath = "kernel/aside/" + path.slice("kernel/".length);
  const raw = await world.finish(dev.local.read(path));
  assert.ok(raw && raw.includes('"sum"'), "device settings write must carry a checksum");
  await dev.close();

  await world.finish(writeWhole(dev.local, path, "{damaged-json"));
  await dev.open();

  assert.equal(dev.orbit.me.setting(deviceWidth), 900);
  const aside = await world.finish(dev.local.read(asidePath));
  assert.equal(aside, "{damaged-json");
  const health = await world.finish(dev.orbit.health());
  assert.ok(health.aside.some(item => item.path === path), JSON.stringify(health.aside));
  assert.ok(dev.orbit.problems.some(p => p.where === path));

  await dev.close();
  const altered = raw.replace("900", "901");
  await world.finish(writeWhole(dev.local, path, altered));
  await dev.open();
  assert.equal(dev.orbit.me.setting(deviceWidth), 900);
  const healthAltered = await world.finish(dev.orbit.health());
  assert.ok(healthAltered.aside.some(item => item.path === path && item.why === "altered"), JSON.stringify(healthAltered.aside));
});

test("damaged device settings with no backup never resets silently and keeps the damaged copy aside", { tags: ["config.corrupt-guard"] }, async () => {
  const world = new World(12);
  const dev = teamDevice(world, "ann");
  await dev.open();
  await world.finish(dev.orbit.me.call(updateSettings, { set: { [deviceWidth.id]: 850 }, for: "device" }));
  await dev.close();

  const path = dev.local.names("kernel/device." + deviceSettings.id + "/").find(entry => dev.local.peek(entry)?.includes(deviceWidth.id))!;
  const asidePath = "kernel/aside/" + path.slice("kernel/".length);
  await world.finish(dev.local.remove("kernel/backup/device." + deviceSettings.id));
  await world.finish(writeWhole(dev.local, path, "not-json-at-all"));
  await dev.open();

  assert.equal(await world.finish(dev.local.read(asidePath)), "not-json-at-all");
  const health = await world.finish(dev.orbit.health());
  assert.ok(health.aside.some(item => item.path === path), JSON.stringify(health.aside));
  assert.ok(dev.orbit.problems.some(p => p.where === path));
});

test("an invalid setting value in a record preserves the active valid value and reports once", { tags: ["config.corrupt-guard"] }, async () => {
  const world = new World(13);
  const dev = teamDevice(world, "lin", "maintainer");
  await dev.open();

  await world.finish(dev.orbit.me.call(updateSettings, { set: { [deviceWidth.id]: 880 }, for: "device" }));
  assert.equal(dev.orbit.me.setting(deviceWidth), 880);
  const prevAct = dev.orbit.me.explain(deviceWidth).wrote!.act;

  await world.finish(dev.orbit.store.commit({
    by: { person: "lin" },
    via: "window",
    op: "foreign.write",
    do: [{ in: deviceSettings.id, id: "usage", seen: [prevAct], over: { ["values/" + deviceWidth.id]: [prevAct] }, set: { ["values/" + deviceWidth.id]: "corrupt-not-number" } }],
  }, undefined, deviceSettings.id));

  assert.equal(dev.orbit.me.setting(deviceWidth), 880);
  assert.equal(dev.orbit.me.setting(deviceWidth), 880);
  const reported = dev.orbit.problems.filter(p => p.where === "config.corrupt-guard");
  assert.equal(reported.length, 1);
  await dev.close();
  await dev.open();
  assert.equal(dev.orbit.me.setting(deviceWidth), 880);
  assert.equal(dev.orbit.me.explain(deviceWidth).wrote?.act, prevAct);

  await world.finish(dev.orbit.me.call(updateSettings, { set: { [deviceWidth.id]: null }, for: "device" }));
  assert.equal(dev.orbit.me.setting(deviceWidth), 600);
});

test("SettingLoop counts only completed writes within one hour, holds fighting keys, and leaves other keys free", { tags: ["config.loop-stop"] }, () => {
  const loop = new SettingLoop(3, 3_600_000);
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(loop.plan("k", { current: "a", next: "b" }, 0), { allowed: true, newlyHeld: false });
  }
  for (let i = 0; i < 3; i++) {
    assert.equal(loop.plan("k", { current: "a", next: "b" }, 100 + i * 10).allowed, true);
    loop.commit("k", { before: "a", value: "b" }, 100 + i * 10);
  }
  const held = loop.plan("k", { current: "a", next: "b" }, 3_600_000);
  assert.deepEqual(held, { allowed: false, newlyHeld: true });
  assert.equal(loop.isHeld("k"), true);
  assert.deepEqual(loop.plan("k", { current: "a", next: "b" }, 3_600_001), { allowed: false, newlyHeld: false });

  assert.deepEqual(loop.plan("other", { current: 1, next: 2 }, 3_600_001), { allowed: true, newlyHeld: false });

  loop.release("k");
  assert.equal(loop.isHeld("k"), false);
  assert.deepEqual(loop.plan("k", { current: "a", next: "b" }, 3_600_002), { allowed: true, newlyHeld: false });

  const windowLoop = new SettingLoop(3, 3_600_000);
  windowLoop.commit("w", { before: "a", value: "b" }, 100);
  windowLoop.commit("w", { before: "a", value: "b" }, 200);
  windowLoop.commit("w", { before: "a", value: "b" }, 3_600_200);
  assert.deepEqual(windowLoop.plan("w", { current: "a", next: "b" }, 3_600_201), { allowed: true, newlyHeld: false });
});

test("two devices writing automatically against each other stop after three rounds within an hour and report once", { tags: ["config.loop-stop"] }, async () => {
  const world = new World(14);
  const hub = new Hub(world);
  const a = teamDevice(world, "lin", "maintainer");
  const b = teamDevice(world, "bo", "maintainer");
  await a.open();
  await b.open();

  const autoA = a.orbit.as({ person: "lin" }, "automatic");
  const autoB = b.orbit.as({ person: "bo" }, "automatic");
  let aWrites = 0, bWrites = 0, aStopped = 0, bStopped = 0;
  const startTime = world.now;
  const settle = async <T>(work: PromiseLike<T>): Promise<T> => {
    let done: { value: T } | { error: unknown } | undefined;
    work.then(value => { done = { value }; }, (error: unknown) => { done = { error }; });
    await world.run(world.now + 5_000);
    if (!done) throw new Error("work did not settle within 5s");
    if ("error" in done) throw done.error;
    return done.value;
  };
  const syncQuick = async () => {
    for (const device of [a, b, a, b]) {
      await settle(hub.meet(device, "sync"));
      await settle(device.orbit.still());
    }
  };

  for (let round = 0; round < 6; round++) {
    world.now = startTime + (round + 1) * 60_000;
    if (a.orbit.me.setting(anyLock) !== "alpha") {
      try {
        await settle(autoA.call(updateSettings, { set: { [anyLock.id]: "alpha" }, for: "team" }));
        aWrites += 1;
      } catch (error: any) {
        assert.equal(error.code, "loop");
        aStopped += 1;
      }
    }
    await syncQuick();
    if (b.orbit.me.setting(anyLock) !== "beta") {
      try {
        await settle(autoB.call(updateSettings, { set: { [anyLock.id]: "beta" }, for: "team" }));
        bWrites += 1;
      } catch (error: any) {
        assert.equal(error.code, "loop");
        bStopped += 1;
      }
    }
    await syncQuick();
  }
  assert.ok(bWrites <= 3 && bStopped >= 0);

  assert.equal(aWrites, 3);
  assert.ok(aStopped >= 2);
  assert.equal(a.orbit.me.explain(anyLock).held, true);
  assert.equal(a.orbit.problems.filter(p => p.where === "config.loop-stop").length, 1);

  await world.finish(autoA.call(updateSettings, { set: { [teamRule.id]: true }, for: "team" }));
  assert.equal(a.orbit.me.setting(teamRule), true);

  await world.finish(a.orbit.me.call(updateSettings, { set: { [anyLock.id]: "agreed" }, for: "team" }));
  assert.equal(a.orbit.me.explain(anyLock).held, undefined);
  assert.equal(a.orbit.me.setting(anyLock), "agreed");
});

test("two maintainers merge disjoint edits cleanly and report only contradicting keys and locks", { tags: ["config.maintainers-join"] }, async () => {
  const world = new World(15);
  const hub = new Hub(world);
  const a = teamDevice(world, "lin", "maintainer");
  const b = teamDevice(world, "bo", "maintainer");
  await a.open();
  await b.open();

  await world.finish(a.orbit.me.call(updateSettings, { set: { [anyLock.id]: "compact" }, for: "team" }));
  await world.finish(b.orbit.me.call(updateSettings, { set: { [teamRule.id]: true }, for: "team" }));
  await syncAll(world, hub, [a, b]);

  assert.equal(a.orbit.me.setting(anyLock), "compact");
  assert.equal(a.orbit.me.setting(teamRule), true);
  assert.equal(a.orbit.me.explain(anyLock).conflicts, undefined);
  assert.equal(a.orbit.me.explain(teamRule).conflicts, undefined);

  let notices = 0;
  const stop = a.orbit.me.settings([anyLock], () => { notices += 1; });
  await world.run();
  const before = notices;

  await world.finish(a.orbit.me.call(updateSettings, { set: { [anyLock.id]: "wide" }, for: "team" }));
  await world.finish(b.orbit.me.call(updateSettings, { set: { [anyLock.id]: "narrow" }, for: "team" }));
  await syncAll(world, hub, [a, b]);

  const expA = a.orbit.me.explain(anyLock);
  assert.ok(expA.conflicts && expA.conflicts.length === 1, JSON.stringify(expA));
  assert.notEqual(expA.conflicts[0]!.value, expA.value);
  assert.equal(expA.conflicts[0]!.locked, false);
  assert.equal(a.orbit.me.explain(teamRule).conflicts, undefined);
  assert.ok(notices > before);

  const stayExp = explained(a.orbit.me, anyLock as never);
  assert.equal(stayExp.conflicts?.length, 1);
  assert.equal(stayExp.conflicts?.[0]?.value, expA.conflicts[0]!.value);

  const loserAct = expA.conflicts[0]!.wrote.act;
  const teamRow = a.orbit.me.get(settings, "usage")!;
  await world.finish(a.orbit.me.call(resolveConflict, { of: settings.id, key: "usage", field: "values", member: anyLock.id, take: loserAct }, { expect: teamRow.$.revision }));
  assert.equal(a.orbit.me.explain(anyLock).conflicts, undefined);

  await syncAll(world, hub, [a, b]);
  await world.finish(a.orbit.me.call(updateSettings, { set: { [anyLock.id]: "locked-a" }, for: "team", lock: true }));
  await world.finish(b.orbit.me.call(updateSettings, { set: { [anyLock.id]: "locked-b" }, for: "team", lock: true }));
  await syncAll(world, hub, [a, b]);

  const lockedExp = a.orbit.me.explain(anyLock);
  assert.equal(lockedExp.locked, true);
  assert.equal(lockedExp.conflicts?.length, 1);
  assert.equal(lockedExp.conflicts?.[0]?.locked, true);
  assert.notEqual(lockedExp.conflicts?.[0]?.value, lockedExp.value);
  stop();
});
