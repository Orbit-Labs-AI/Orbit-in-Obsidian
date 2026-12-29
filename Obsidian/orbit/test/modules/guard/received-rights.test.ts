import assert from "node:assert/strict";
import { test } from "node:test";
import { accessModule, enforceRules } from "../../../src/contracts/access.ts";
import { deletionLimit, guardModule, privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import {
  approvedBuilds, guardGit, maintainerRoster, maintainers, protectedRules, teamGuardStatus, updateProtectedPaths,
  type GitMaintainerSnapshot, type GuardGit, type Maintainers,
} from "../../../src/contracts/guard-team.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { contract, give, implement, offer, settings, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { GUARD_PROTECTED_KEY } from "../../../src/modules/guard/old.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/platform/keys.ts";
import { Device } from "../../kit/world/world.ts";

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

function stubIdentityModule(world: SigningWorld): Module {
  const of = contract({
    id: "identity",
    fixed: true,
    name: { en: "Identity", zh: "身份" },
    what: { en: "Stub identity for risk tests", zh: "风险测试身份桩" },
    points: [identityReads],
    signals: [identityChanged],
    gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
  });
  return {
    of,
    load: async () => ({
      default: implement(of, context => {
        const reads: IdentityReads = {
          here: () => ({
            device: context.device, key: null, code: null, person: context.me, called: context.me, name: context.me,
            agents: [], sure: true, restoredConflict: false, stoppedBy: [], stoppedKeys: [], waiting: 0, others: [],
          }),
          localAgents: () => [],
          owner: () => null,
          byline: () => ({ name: "", person: null, agent: null, sure: "open", you: false }),
          who: id => id,
          author: wrote => wrote.by?.person ?? null,
          mine: () => [context.me],
          places: () => [],
          verify: async () => ({ ok: false, why: "stub" } as never),
          isHere: () => false,
          answers: () => false,
          mayAsk: async () => ({ ok: false, why: "stub" } as never),
          vouches: (key, _, person) => world.vouches(key, person),
        };
        return { gives: { "identity.reads": reads } };
      }),
    }),
  };
}

function fakeGuardGit(snapshot: GitMaintainerSnapshot): ReturnType<typeof offer> {
  const service: GuardGit = {
    replayMaintainers: async () => snapshot,
    signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
    verifyTeamFile: async path => ({ path, headBlob: "a".repeat(40), sha256: "1".repeat(64), trusted: !path.startsWith("Config/"), unverifiable: false, reason: path.startsWith("Config/") ? "untrusted" : "ok", author: "gh-alice" }),
    syncPreCommitHook: async () => ({ status: "skipped" }),
    checkBinaryAttributes: async () => [],
    sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
  };
  return offer(guardGit, service);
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
