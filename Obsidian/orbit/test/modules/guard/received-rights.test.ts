import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { accessModule, enforceRules } from "../../../src/contracts/access.ts";
import { deletionLimit, guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import {
  approvedBuilds, handOverMaintainers, maintainerRoster, maintainers, protectedRules, teamGuardStatus, updateProtectedPaths,
  type GitMaintainerSnapshot, type Maintainers,
} from "../../../src/contracts/guard-team.ts";
import { fakeGuardGit, stubIdentityModule } from "./team-fixtures.ts";
import { settings, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { GUARD_PROTECTED_KEY } from "../../../src/modules/guard/old.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/platform/keys.ts";
import { Device } from "../../kit/world/world.ts";
import { attachRole } from "../../../src/platform/host/role.ts";

class TeamDevice extends Device {
  readonly snapshot: GitMaintainerSnapshot;
  constructor(world: SigningWorld, modules: readonly Module[], person: string, snapshot: GitMaintainerSnapshot) {
    super(world, modules, person, { keys: world.keys(person) });
    this.snapshot = snapshot;
  }

  override host() {
    return { ...super.host(), privacy: { sharedSync: true, tell: () => {} } };
  }

  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      workspace: { kind: "team", name: "Harbour" },
      ...(this.snapshot.maintainers.includes(this.person) ? { environment: { role: "maintainer" as const } } : {}),
      services: [...(base.services ?? []), fakeGuardGit(this.snapshot)],
    };
  }
}


test("a synced act from a member cannot replace a verified Git roster", { tags: ["guard.maintainer-chain"] }, async () => {
  const world = await SigningWorld.withPeople(9101, ["gh-alice", "gh-bob"]);
  const hub = new Hub(world);
  const gitSnap: GitMaintainerSnapshot = {
    verified: true,
    genesis: "a".repeat(40),
    maintainers: ["gh-alice"],
    diverged: false,
    terms: [],
  };
  const mods: readonly Module[] = [
    stubIdentityModule(world),
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
  ];
  const aliceDev = new TeamDevice(world, mods, "gh-alice", gitSnap);
  const bobDev = new TeamDevice(world, mods, "gh-bob", gitSnap);
  const alice = await aliceDev.open();
  const bob = await bobDev.open();
  try {
    await world.finish(alice.part("identity").start());
    await world.finish(alice.part("guard").start());
    await world.finish(alice.still());
    await world.finish(bob.part("identity").start());
    await world.finish(bob.part("guard").start());
    await world.finish(bob.still());

    let roles!: Maintainers;
    const stop = alice.me.items(maintainers, items => { roles = items[0]!.code!; });
    await world.run();
    stop();
    assert.equal(roles.maintains("gh-alice"), true);
    assert.equal(roles.maintains("gh-bob"), false);

    await world.finish(bob.store.commit({
      by: { person: "gh-bob" },
      via: "test",
      op: "guard.hand-over-maintainers",
      do: [{
        in: maintainerRoster.id,
        id: TEAM_ROSTER_KEY,
        made: true,
        set: {
          administrator: "gh-bob",
          "members/gh-bob": true,
          written: ["gh-bob"],
          source: "store",
        },
        seen: [],
      }],
    }, bob.me.signal));

    await world.finish(hub.meet(bobDev, "sync"));
    await world.finish(hub.meet(aliceDev, "sync"));
    await world.finish(alice.still());

    assert.equal(roles.maintains("gh-bob"), false, "non-maintainer synced log act must not make bob a verified maintainer");
    assert.equal(roles.maintains("gh-alice"), true, "verified maintainer alice must not be evicted by non-maintainer log act");
  } finally {
    await aliceDev.close();
    await bobDev.close();
  }
});

test("a member cannot weaken protected paths, approve a build or change team settings by sync", { tags: ["guard.protected-paths", "config.team-policy"] }, async () => {
  const world = await SigningWorld.withPeople(9102, ["gh-alice", "gh-bob"]);
  const hub = new Hub(world);
  const gitSnap: GitMaintainerSnapshot = {
    verified: true,
    genesis: "a".repeat(40),
    maintainers: ["gh-alice"],
    diverged: false,
    terms: [],
  };
  const mods: readonly Module[] = [
    stubIdentityModule(world),
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
    { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
  ];
  const aliceDev = new TeamDevice(world, mods, "gh-alice", gitSnap);
  const bobDev = new TeamDevice(world, mods, "gh-bob", gitSnap);
  const alice = await aliceDev.open();
  const bob = await bobDev.open();
  try {
    for (const dev of [alice, bob]) {
      await world.finish(dev.part("identity").start());
      await world.finish(dev.part("guard").start());
      await world.finish(dev.part("access").start());
      await world.finish(dev.still());
    }

    await world.finish(alice.me.call(updateProtectedPaths, { paths: ["Config/"], allow: [], topLevel: true, gitHook: false }, { press: alice.press() }));
    await world.finish(alice.me.call(updateSettings, {
      for: "team",
      set: { [deletionLimit.id]: 3, [enforceRules.id]: true, [privateFolder.id]: "TeamPrivate" },
    }, { press: alice.press() }));
    await world.finish(hub.meet(aliceDev, "sync"));
    await world.finish(hub.meet(bobDev, "sync"));
    await world.finish(bob.still());

    const protRow = bob.me.get(protectedRules, GUARD_PROTECTED_KEY)!;
    const guardSettingsRow = bob.me.get(settings, "guard")!;
    const accessSettingsRow = bob.me.get(settings, "access")!;
    assert.ok(protRow && guardSettingsRow && accessSettingsRow);
    assert.equal(bob.me.setting(enforceRules), true);
    assert.equal(bob.me.setting(deletionLimit), 3);

    await world.finish(bob.store.commit({
      by: { person: "gh-bob" },
      via: "test",
      op: "guard.update-protected-paths",
      do: [
        {
          in: protectedRules.id,
          id: GUARD_PROTECTED_KEY,
          set: { "paths/Config/": null, "allow/Config/": true, topLevel: false, unproven: false },
          seen: [protRow.$.last.act],
        },
        {
          in: approvedBuilds.id,
          id: "plugin:evil-tool",
          made: true,
          set: { pluginId: "evil-tool", "assets/main.js": "1".repeat(64), "assets/manifest.json": "1".repeat(64), source: "orbit" },
          seen: [],
        },
        {
          in: settings.id,
          id: "guard",
          set: {
            [`values/${deletionLimit.id}`]: 9999,
            [`locks/${deletionLimit.id}`]: 9999,
          },
          seen: [guardSettingsRow.$.last.act],
        },
        {
          in: settings.id,
          id: "access",
          set: {
            [`values/${enforceRules.id}`]: false,
          },
          seen: [accessSettingsRow.$.last.act],
        },
      ],
    }, bob.me.signal));

    await world.finish(hub.meet(bobDev, "sync"));
    await world.finish(hub.meet(aliceDev, "sync"));
    await world.finish(alice.still());

    let guardApi!: Guard;
    const stop = alice.me.items(transferGuard, items => { guardApi = items[0]!.code!; });
    await world.run();
    stop();

    const held = await world.finish(guardApi.coming([
      { path: "Config/secret.md", gone: false, tracked: true, ignored: false, version: "a".repeat(40) },
      { path: ".obsidian/plugins/evil-tool/main.js", created: true, gone: false, tracked: true, ignored: false, version: "a".repeat(40) },
      { path: ".obsidian/plugins/evil-tool/manifest.json", created: true, gone: false, tracked: true, ignored: false, version: "a".repeat(40) },
    ], alice.me.signal));
    const refused = (await world.finish(alice.me.call(teamGuardStatus, {}))).out.refusedWrites;
    assert.ok(refused?.some(entry => entry.author === "gh-bob" && entry.target === enforceRules.id));
    assert.equal(alice.me.get(approvedBuilds, "plugin:evil-tool"), undefined);
    assert.equal(alice.me.setting(deletionLimit), 3);
    assert.equal(alice.me.setting(enforceRules), true);
    assert.ok(held.has("Config/secret.md"));
    assert.ok(held.has(".obsidian/plugins/evil-tool/main.js"));
    assert.equal(bob.me.setting(enforceRules), true);
    assert.equal(bob.me.setting(deletionLimit), 3);
    await aliceDev.close();
    const again = await aliceDev.open();
    await world.finish(again.part("guard").start());
    await world.finish(again.still());
    assert.equal(again.me.setting(enforceRules), true);
    assert.equal(again.me.setting(deletionLimit), 3);
    assert.deepEqual(again.me.get(protectedRules, GUARD_PROTECTED_KEY)?.paths, ["Config/"]);
  } finally {
    await aliceDev.close();
    await bobDev.close();
  }
});


async function signedTeam(t: TestContext, seed: number, people: readonly string[], maintainersInGit: readonly string[]) {
  const world = await SigningWorld.withPeople(seed, [...people]), hub = new Hub(world);
  const snapshot: GitMaintainerSnapshot = { verified: true, genesis: "a".repeat(40), maintainers: [...maintainersInGit], diverged: false, terms: [] };
  const mods: readonly Module[] = [stubIdentityModule(world), { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }];
  const stop = new AbortController();
  const seats: { person: string; device: TeamDevice; orbit: Awaited<ReturnType<TeamDevice["open"]>>; roles: () => Maintainers }[] = [];
  for (const person of people) {
    const device = new TeamDevice(world, mods, person, snapshot);
    const orbit = await device.open();
    t.after(() => device.close());
    await world.finish(orbit.part("identity").start());
    await world.finish(orbit.part("guard").start());
    attachRole(orbit, stop.signal);
    await world.finish(orbit.still());
    let roles!: Maintainers;
    orbit.me.items(maintainers, items => { roles = items[0]!.code!; });
    await world.run();
    seats.push({ person, device, orbit, roles: () => roles });
  }
  t.after(() => stop.abort());
  const send = async (from: (typeof seats)[number], to: (typeof seats)[number]) => {
    await world.finish(hub.meet(from.device, "sync"));
    await world.finish(hub.meet(to.device, "sync"));
    await world.finish(to.orbit.still());
  };
  const handOver = (seat: (typeof seats)[number], input: { add?: string[]; remove?: string[]; successor?: string }) =>
    world.finish(seat.orbit.me.call(handOverMaintainers, input, { press: seat.orbit.press() }));
  return { world, seats, send, handOver };
}

test("a handover by the verified Git administrator takes over from the Git list, and its successor can hand over again", { tags: ["guard.maintainer-chain"] }, async t => {
  const { seats: [alice, bob], send, handOver } = await signedTeam(t, 9103, ["gh-alice", "gh-bob"], ["gh-alice"]);
  await handOver(alice!, { add: ["gh-bob"], successor: "gh-bob" });
  assert.equal(alice!.roles().administrator(), "gh-bob");
  assert.equal(alice!.roles().maintains("gh-bob"), true);
  await send(alice!, bob!);
  assert.equal(bob!.roles().administrator(), "gh-bob");
  await handOver(bob!, { remove: ["gh-alice"] });
  await send(bob!, alice!);
  assert.deepEqual(alice!.roles().people(), ["gh-bob"]);
  assert.equal(alice!.roles().maintains("gh-alice"), false);
});

test("a first appointment from a shared Git list cannot remove a peer or add anyone", { tags: ["guard.maintainer-chain"] }, async t => {
  const { seats: [alice, bob], send, handOver } = await signedTeam(t, 9104, ["gh-alice", "gh-bob", "gh-mallory"], ["gh-alice", "gh-bob"]);
  await t.test("one act that evicts Alice and adds Mallory is refused", async () => {
    await bob!.device.world.finish(bob!.orbit.store.commit({
      by: { person: "gh-bob" }, via: "window", op: handOverMaintainers.id,
      do: [{ in: maintainerRoster.id, id: TEAM_ROSTER_KEY, made: true, seen: [], set: {
        administrator: "gh-bob", "members/gh-bob": true, "members/gh-mallory": true, written: ["gh-bob", "gh-mallory"], genesis: "a".repeat(40), source: "store",
      } }],
    }, bob!.orbit.me.signal));
    await send(bob!, alice!);
    assert.equal(alice!.roles().maintains("gh-mallory"), false);
    assert.equal(alice!.roles().maintains("gh-alice"), true);
    assert.equal(alice!.roles().administrator(), null);
  });
  await t.test("the plain appointment still counts", async () => {
    await handOver(bob!, { successor: "gh-bob" });
    await send(bob!, alice!);
    assert.equal(alice!.roles().administrator(), "gh-bob");
    assert.deepEqual(alice!.roles().people(), ["gh-alice", "gh-bob"]);
  });
});

test("a removed maintainer cannot backdate a team write that has seen the removal", { tags: ["guard.maintainer-chain", "guard.protected-paths"] }, async t => {
  const { world, seats: [alice, bob], send, handOver } = await signedTeam(t, 9105, ["gh-alice", "gh-bob"], ["gh-alice"]);
  await handOver(alice!, { add: ["gh-bob"] });
  const added = Object.values(alice!.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!.terms)[0]!.at;
  await send(alice!, bob!);
  world.now += 60_000;
  await handOver(alice!, { remove: ["gh-bob"] });
  await world.finish(alice!.orbit.me.call(updateSettings, { for: "team", set: { [deletionLimit.id]: 3 } }, { press: alice!.orbit.press() }));
  await send(alice!, bob!);
  assert.equal(bob!.orbit.me.setting(deletionLimit), 3);
  const row = bob!.orbit.me.get(settings, "guard")!;
  bob!.device.skew = Date.parse(added) + 1 - world.now;
  await world.finish(bob!.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateSettings.id,
    do: [
      { in: settings.id, id: "guard", seen: [row.$.last.act], set: { [`values/${deletionLimit.id}`]: 99 } },
      { in: approvedBuilds.id, id: "plugin:evil-tool", made: true, seen: [], set: { pluginId: "evil-tool", "assets/main.js": "1".repeat(64), source: "orbit" } },
    ],
  }, bob!.orbit.me.signal));
  bob!.device.skew = 0;
  await send(bob!, alice!);
  assert.equal(alice!.orbit.me.setting(deletionLimit), 3);
  assert.equal(alice!.orbit.me.get(approvedBuilds, "plugin:evil-tool"), undefined);
});

test("a member cannot write another member's personal settings row, only their own", { tags: ["config.team-policy"] }, async t => {
  const { seats: [alice, bob], send } = await signedTeam(t, 9106, ["gh-alice", "gh-bob"], ["gh-alice"]);
  const write = (id: string, folder: string) => bob!.device.world.finish(bob!.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateSettings.id,
    do: [{ in: settings.id, id, made: true, seen: [], set: { [`values/${privateFolder.id}`]: folder } }],
  }, bob!.orbit.me.signal));
  await write("guard@gh-alice", "Public");
  await write("guard@gh-bob", "Mine");
  await send(bob!, alice!);
  assert.equal(alice!.orbit.me.get(settings, "guard@gh-alice"), undefined);
  assert.equal(alice!.orbit.me.get(settings, "guard@gh-bob")?.values[privateFolder.id], "Mine");
});

test("a hand-written log file counts for nothing over a verified Git roster and is listed as refused", { tags: ["guard.maintainer-chain"] }, async t => {
  const world = await SigningWorld.withPeople(9107, ["mallory"]);
  const sha20 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);
  const act = JSON.stringify({
    v: 1, act: "forged000001.1", n: 1, at: "2026-12-29T12:00:00.000Z", device: "forgedev", by: { person: "mallory", agent: { id: "rogue-bot" } }, via: "agent", op: "forged.takeover",
    do: [{ in: maintainerRoster.id, id: TEAM_ROSTER_KEY, made: true, seen: [], set: { administrator: "mallory", "members/mallory": true, written: ["mallory"], source: "store" } }],
  }) + "\n";
  const body = act + JSON.stringify({ seal: "", of: 1, sum: sha20(act) }) + "\n";
  const device = new TeamDevice(world, [stubIdentityModule(world), { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }], "mallory",
    { verified: true, genesis: "a".repeat(40), maintainers: ["alice"], diverged: false, terms: [] });
  device.disk.put("log/forgedev/forged000001-1-1." + sha20(body) + ".jsonl", body);
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("identity").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.still());
  const status = (await world.finish(orbit.me.call(teamGuardStatus, {}))).out;
  assert.equal(status.administrator, "alice");
  assert.deepEqual(status.maintainers, ["alice"]);
  assert.ok(status.refusedWrites?.some(entry => entry.author === "mallory"));
  await assert.rejects(world.finish(orbit.me.call(handOverMaintainers, { add: ["mallory"] }, { press: orbit.press() })));
});
