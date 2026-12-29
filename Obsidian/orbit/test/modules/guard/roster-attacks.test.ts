import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { enforceRules } from "../../../src/contracts/access.ts";
import { deletionLimit } from "../../../src/contracts/guard.ts";
import {
  approvedBuilds, beginTeam, guardGit, handOverMaintainers, importMaintainers, maintainerRoster, maintainers, protectedRules,
  teamGuardStatus, teamOrigin, updateProtectedPaths,
  type GitMaintainerSnapshot, type GuardGit, type Maintainers, type TeamOrigin,
} from "../../../src/contracts/guard-team.ts";
import { watchedFolders } from "../../../src/contracts/document.ts";
import { offer, settings, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { GUARD_PROTECTED_KEY } from "../../../src/modules/guard/old.ts";
import { modules } from "../../../src/modules/index.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/platform/keys.ts";
import { Device } from "../../kit/world/world.ts";
import { fakeGuardGit, stubIdentityModule } from "./team-fixtures.ts";

class SignedTeamDevice extends Device {
  readonly #extra: Setup["services"];
  constructor(world: SigningWorld, mods: readonly Module[], person: string, extra: Setup["services"] = []) {
    super(world, mods, person, { keys: world.keys(person) });
    this.#extra = extra;
  }
  override host() {
    return { ...super.host(), privacy: { sharedSync: true, tell: () => {} } };
  }
  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      workspace: { kind: "team", name: "Audit" },
      environment: { device: "computer" },
      services: [...(base.services ?? []), ...(this.#extra ?? [])],
    };
  }
}

async function openSeat(
  t: TestContext,
  world: SigningWorld,
  person: string,
  opts: {
    gitSnap?: GitMaintainerSnapshot;
    gitThrows?: boolean;
    mayBegin?: TeamOrigin["mayBegin"];
  } = {},
) {
  const extra: NonNullable<Setup["services"]>[number][] = [];
  if (opts.mayBegin) extra.push(offer(teamOrigin, { mayBegin: opts.mayBegin }));
  if (opts.gitSnap) extra.push(fakeGuardGit(opts.gitSnap));
  if (opts.gitThrows) {
    const throwingGit: Partial<GuardGit> = {
      replayMaintainers: async () => { throw new Error("git history unavailable"); },
      signerStatus: async () => ({ state: "missing", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
    };
    extra.push(offer(guardGit, throwingGit as GuardGit));
  }
  const mods: readonly Module[] = [
    stubIdentityModule(world),
    ...modules.filter(m => ["guard", "access", "document", "lifecycle"].includes(m.of.id)),
  ];
  const dev = new SignedTeamDevice(world, mods, person, extra);
  const orbit = await dev.open();
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await dev.close(); });
  attachRole(orbit, stop.signal);
  await world.finish(orbit.part("identity").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("access").start());
  await world.finish(orbit.still());
  let roles!: Maintainers;
  const unsub = orbit.me.items(maintainers, items => { roles = items[0]!.code!; });
  await world.run();
  t.after(() => unsub());
  return {
    person, dev, orbit, stop,
    roles: () => roles,
    status: async () => (await world.finish(orbit.me.call(teamGuardStatus, {}))).out,
  };
}

async function syncPair(world: SigningWorld, hub: Hub, from: { dev: Device }, to: { dev: Device; orbit: any }) {
  await world.finish(hub.meet(from.dev, "sync"));
  await world.finish(hub.meet(to.dev, "sync"));
  await world.finish(to.orbit.still());
}

test("a member who is not a maintainer cannot take over a founded team with a forged beginning", async t => {
  const world = await SigningWorld.withPeople(8101, ["alice", "carol", "mallory"]);
  const hub = new Hub(world);
  const alice = await openSeat(t, world, "alice", { mayBegin: async () => true });
  const mallory = await openSeat(t, world, "mallory", { mayBegin: async () => true });
  await world.finish(alice.orbit.me.call(beginTeam, { folder: "Diary" }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["carol"] }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await syncPair(world, hub, alice, mallory);

  assert.equal(alice.roles().administrator(), "alice");
  assert.deepEqual(alice.roles().people(), ["alice", "carol"]);
  assert.equal(mallory.roles().administrator(), "alice");
  const rosterRow = mallory.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
  const table = mallory.orbit.store.table(maintainerRoster);
  const adminHeads = table.heads(TEAM_ROSTER_KEY, "administrator").map(h => h.stamp.act);
  const foundingHeads = table.heads(TEAM_ROSTER_KEY, "founding").map(h => h.stamp.act);
  const writtenHeads = table.heads(TEAM_ROSTER_KEY, "written").map(h => h.stamp.act);
  await world.finish(mallory.orbit.store.commit({
    by: { person: "mallory" }, via: "window", op: beginTeam.id,
    do: [{
      in: maintainerRoster.id, id: TEAM_ROSTER_KEY, made: true,
      seen: [rosterRow.$.last.act],
      over: { administrator: adminHeads, founding: foundingHeads, written: writtenHeads },
      set: {
        administrator: "mallory",
        founding: { person: "mallory", folder: "" },
        "members/mallory": true,
        written: ["mallory"],
        source: "store",
      },
    }],
  }, mallory.orbit.me.signal));

  await syncPair(world, hub, mallory, alice);
  const stAfterTakeover = await alice.status();
  assert.equal(stAfterTakeover.administrator, "alice", "non-maintainer fake beginTeam must NOT hijack administrator");
  await assert.rejects(world.finish(mallory.orbit.me.call(handOverMaintainers, { remove: ["alice", "carol"] }, { press: mallory.orbit.press() })));
  await syncPair(world, hub, mallory, alice);
  const stFinal = await alice.status();
  assert.equal(stFinal.administrator, "alice");
  assert.deepEqual(stFinal.maintainers, ["alice", "carol"]);
});

test("a forged beginning that saw nothing cannot unseat the administrator after a handover", async t => {
  const world = await SigningWorld.withPeople(8102, ["alice", "carol", "mallory", "dave"]);
  const hub = new Hub(world);
  const alice = await openSeat(t, world, "alice", { mayBegin: async () => true });
  const mallory = await openSeat(t, world, "mallory", { mayBegin: async () => true });

  await world.finish(alice.orbit.me.call(beginTeam, { folder: "Diary" }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["carol"], successor: "carol" }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await syncPair(world, hub, alice, mallory);
  await world.finish(mallory.orbit.store.commit({
    by: { person: "mallory" }, via: "window", op: beginTeam.id,
    do: [{
      in: maintainerRoster.id, id: TEAM_ROSTER_KEY, made: true, seen: [],
      set: {
        administrator: "mallory",
        founding: { person: "mallory", folder: "" },
        "members/mallory": true,
        written: ["mallory"],
        source: "store",
      },
    }],
  }, mallory.orbit.me.signal));

  await syncPair(world, hub, mallory, alice);
  const st = await alice.status();
  assert.equal(st.administrator, "carol", "fake beginTeam after handover must not strip Carol's admin authority");
  const dave = await openSeat(t, world, "dave");
  await syncPair(world, hub, mallory, dave);
  await world.finish(dave.orbit.still());
  assert.equal((await dave.status()).administrator, "carol", "a device that reads the forged beginning first still ends with Carol");
});

test("a removed maintainer with a backdated clock changes no team right, live or after reopening", async t => {
  const world = await SigningWorld.withPeople(8103, ["gh-alice", "gh-bob"]);
  const hub = new Hub(world);
  const gitSnap: GitMaintainerSnapshot = { verified: true, genesis: "a".repeat(40), maintainers: ["gh-alice"], diverged: false, terms: [] };
  const alice = await openSeat(t, world, "gh-alice", { gitSnap });
  const bob = await openSeat(t, world, "gh-bob", { gitSnap });
  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["gh-bob"] }, { press: alice.orbit.press() }));
  const addedAt = Object.values(alice.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!.terms)[0]!.at;
  world.now += 10_000;
  await world.finish(alice.orbit.me.call(updateProtectedPaths, { paths: ["Config/"], allow: [], topLevel: true, gitHook: false }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.me.call(updateSettings, {
    for: "team",
    set: { [enforceRules.id]: true, [deletionLimit.id]: 3 },
    lock: true,
  }, { press: alice.orbit.press() }));
  await syncPair(world, hub, alice, bob);
  world.now += 60_000;
  await world.finish(alice.orbit.me.call(handOverMaintainers, { remove: ["gh-bob"] }, { press: alice.orbit.press() }));
  const removalAct = alice.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!.$.last.act;
  world.now += 10_000;
  await world.finish(alice.orbit.me.call(updateSettings, {
    for: "team",
    set: { [watchedFolders.id]: ["SecureOnly"] },
  }, { press: alice.orbit.press() }));
  await syncPair(world, hub, alice, bob);

  assert.equal(alice.roles().maintains("gh-bob"), false);
  assert.equal(bob.roles().maintains("gh-bob"), false);
  assert.equal(alice.orbit.me.setting(enforceRules), true);
  assert.equal(alice.orbit.me.setting(deletionLimit), 3);
  assert.deepEqual(alice.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY)?.paths, ["Config/"]);
  const backAt = Date.parse(addedAt) + 20_000;
  bob.dev.skew = backAt - world.now;
  await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: "guard.approve-build",
    do: [{
      in: approvedBuilds.id, id: "plugin:evil-tool", made: true, seen: [],
      set: { pluginId: "evil-tool", "assets/main.js": "1".repeat(64), "assets/manifest.json": "1".repeat(64), source: "orbit" },
    }],
  }, bob.orbit.me.signal));
  const accessTable = bob.orbit.store.table(settings);
  const accessRow = bob.orbit.me.get(settings, "access")!;
  const guardRow = bob.orbit.me.get(settings, "guard")!;
  const protTable = bob.orbit.store.table(protectedRules);
  const protRow = bob.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY)!;

  await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateSettings.id,
    do: [{
      in: settings.id, id: "access", seen: [accessRow.$.last.act],
      over: {
        [`values/${enforceRules.id}`]: accessTable.heads("access", `values/${enforceRules.id}`).map(h => h.stamp.act),
        [`locks/${enforceRules.id}`]: accessTable.heads("access", `locks/${enforceRules.id}`).map(h => h.stamp.act),
      },
      set: { [`values/${enforceRules.id}`]: false, [`locks/${enforceRules.id}`]: null },
    }],
  }, bob.orbit.me.signal));

  await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateSettings.id,
    do: [{
      in: settings.id, id: "guard", seen: [guardRow.$.last.act],
      over: {
        [`values/${deletionLimit.id}`]: accessTable.heads("guard", `values/${deletionLimit.id}`).map(h => h.stamp.act),
        [`locks/${deletionLimit.id}`]: accessTable.heads("guard", `locks/${deletionLimit.id}`).map(h => h.stamp.act),
      },
      set: { [`values/${deletionLimit.id}`]: 99, [`locks/${deletionLimit.id}`]: null },
    }],
  }, bob.orbit.me.signal));

  await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateProtectedPaths.id,
    do: [{
      in: protectedRules.id, id: GUARD_PROTECTED_KEY, seen: [protRow.$.last.act],
      over: {
        "paths/Config/": protTable.heads(GUARD_PROTECTED_KEY, "paths/Config/").map(h => h.stamp.act),
        topLevel: protTable.heads(GUARD_PROTECTED_KEY, "topLevel").map(h => h.stamp.act),
      },
      set: { "paths/Config/": null, topLevel: false },
    }],
  }, bob.orbit.me.signal));
  await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateSettings.id,
    do: [{
      in: settings.id, id: "document", seen: [],
      set: { [`values/${watchedFolders.id}`]: ["HackedByRemovedBob"] },
    }],
  }, bob.orbit.me.signal));
  await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: updateSettings.id,
    do: [{
      in: settings.id, id: "lifecycle", made: true, seen: [removalAct],
      set: { "values/lifecycle.archive-folder": "BackdatedSawRemoval" },
    }],
  }, bob.orbit.me.signal));

  bob.dev.skew = 0;
  await syncPair(world, hub, bob, alice);

  const liveRes = {
    evilBuild: Boolean(alice.orbit.me.get(approvedBuilds, "plugin:evil-tool")),
    enforceRules: alice.orbit.me.setting(enforceRules),
    deletionLimit: alice.orbit.me.setting(deletionLimit),
    deletionLocked: alice.orbit.me.explain(deletionLimit).locked,
    protectedPaths: alice.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY)?.paths,
    watchedFolders: alice.orbit.me.setting(watchedFolders),
    lifecycleLive: alice.orbit.me.get(settings, "lifecycle")?.values["lifecycle.archive-folder"],
  };
  await alice.dev.close();
  const aliceReopen = await alice.dev.open();
  await world.finish(aliceReopen.part("identity").start());
  await world.finish(aliceReopen.part("guard").start());
  await world.finish(aliceReopen.still());
  const lifecycleAfterReopen = aliceReopen.me.get(settings, "lifecycle")?.values["lifecycle.archive-folder"];

  assert.equal(liveRes.evilBuild, false, "removed maintainer must NOT inject approvedBuilds via seen:[]");
  assert.equal(liveRes.enforceRules, true, "removed maintainer must NOT flip enforceRules=false via pre-removal head");
  assert.equal(liveRes.deletionLimit, 3, "removed maintainer must NOT unlock & change deletionLimit via pre-removal head");
  assert.deepEqual(liveRes.protectedPaths, ["Config/"], "removed maintainer must NOT wipe protectedPaths");
  assert.deepEqual(liveRes.watchedFolders, ["SecureOnly"], "removed maintainer must NOT override a later setting by omitting it");
  assert.equal(liveRes.lifecycleLive, undefined, "removed maintainer act that saw the removal must NOT be admitted live");
  assert.equal(lifecycleAfterReopen, undefined, "removed maintainer act that saw removalAct must NOT be admitted after reopen");
});

test("a founder who yields can only hand the team to the other founder and leave", async t => {
  const world = await SigningWorld.withPeople(8104, ["alice", "bob", "mallory"]);
  const hub = new Hub(world);
  const alice = await openSeat(t, world, "alice", { mayBegin: async () => true });
  const bob = await openSeat(t, world, "bob", { mayBegin: async () => true });

  await world.finish(alice.orbit.me.call(beginTeam, { folder: "Diary" }, { press: alice.orbit.press() }));
  await world.finish(bob.orbit.me.call(beginTeam, { folder: "" }, { press: bob.orbit.press() }));
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(hub.meet(bob.dev, "sync"));
  await world.finish(hub.meet(alice.dev, "sync"));
  await world.finish(alice.orbit.still());
  await world.finish(bob.orbit.still());

  assert.deepEqual((await alice.status()).founders, ["alice", "bob"]);

  const row = bob.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
  const table = bob.orbit.store.table(maintainerRoster);
  await world.finish(bob.orbit.store.commit({
    by: { person: "bob" }, via: "window", op: beginTeam.id,
    do: [{
      in: maintainerRoster.id, id: TEAM_ROSTER_KEY, seen: [row.$.last.act],
      over: {
        administrator: table.heads(TEAM_ROSTER_KEY, "administrator").map(h => h.stamp.act),
        founding: table.heads(TEAM_ROSTER_KEY, "founding").map(h => h.stamp.act),
        written: table.heads(TEAM_ROSTER_KEY, "written").map(h => h.stamp.act),
        "members/alice": table.heads(TEAM_ROSTER_KEY, "members/alice").map(h => h.stamp.act),
      },
      set: {
        administrator: "alice",
        founding: { person: "alice", folder: "Diary" },
        "members/mallory": true,
        "members/alice": null,
        written: ["bob", "mallory"],
        "terms/evil": { at: "2020-01-01T00:00:00.000Z", before: ["mallory"], after: ["mallory"] },
        "logins/alice": "mallory",
      },
    }],
  }, bob.orbit.me.signal));

  await syncPair(world, hub, bob, alice);
  const st = await alice.status();
  assert.equal(alice.roles().maintains("mallory"), false, "yield must NOT inject mallory as maintainer");
  assert.deepEqual(st.founders, ["alice", "bob"]);
  assert.deepEqual(alice.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!.members, ["alice", "bob"], "yield must NOT evict alice");
});

test("the first appointment on a migrated roster takes effect under verified Git", async t => {
  const world = await SigningWorld.withPeople(8105, ["gh-alice", "gh-bob"]);
  const gitSnap: GitMaintainerSnapshot = { verified: true, genesis: "a".repeat(40), maintainers: ["gh-alice", "gh-bob"], diverged: false, terms: [] };
  const bob = await openSeat(t, world, "gh-bob", { gitSnap });
  await world.finish(bob.orbit.store.commit({
    by: { person: "gh-bob" }, via: "window", op: importMaintainers.team.id,
    do: [{
      in: maintainerRoster.id, id: TEAM_ROSTER_KEY, made: true, seen: [],
      old: { from: "legacy", place: "Tools/obsidian/sync.json", sum: "0".repeat(20) },
      set: {
        "members/gh-alice": true, "members/gh-bob": true,
        written: ["gh-alice", "gh-bob"], genesis: "a".repeat(40), source: "old",
      },
    }],
  }, bob.orbit.me.signal));
  await world.finish(bob.orbit.still());
  await world.finish(bob.orbit.me.call(handOverMaintainers, { successor: "gh-bob" }, { press: bob.orbit.press() }));
  await world.finish(bob.orbit.still());
  const st = await bob.status();
  assert.equal(st.administrator, "gh-bob", "first appointment on migrated old roster with verified Git must take effect");
});

test("unreadable Git history refuses a remote beginning", async t => {
  const world = await SigningWorld.withPeople(8106, ["alice", "mallory"]);
  const hub = new Hub(world);
  const alice = await openSeat(t, world, "alice", { gitThrows: true });
  const mallory = await openSeat(t, world, "mallory", { mayBegin: async () => true });

  await world.finish(mallory.orbit.me.call(beginTeam, { folder: "" }, { press: mallory.orbit.press() }));
  await world.finish(mallory.orbit.still());
  await syncPair(world, hub, mallory, alice);

  const st = await alice.status();
  assert.equal(st.administrator, null, "unreadable Git history must block remote beginTeam founding");
});

