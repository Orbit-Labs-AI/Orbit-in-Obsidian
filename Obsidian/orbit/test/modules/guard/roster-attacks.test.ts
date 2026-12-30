import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { enforceRules } from "../../../src/contracts/access.ts";
import { deletionLimit, privateFolder } from "../../../src/contracts/guard.ts";
import {
  approvedBuilds, beginTeam, guardGit, handOverMaintainers, importMaintainers, maintainerRoster, maintainers, protectedRules,
  teamGuardStatus, teamOrigin, updateProtectedPaths,
  type GitMaintainerSnapshot, type GuardGit, type Maintainers, type SignerLedger, type TeamOrigin,
} from "../../../src/contracts/guard-team.ts";
import { watchedFolders } from "../../../src/contracts/document.ts";
import { offer, settings, updateSettings, type Module, type Setup } from "../../../src/kernel/index.ts";
import { resolveRoster, TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { GUARD_PROTECTED_KEY } from "../../../src/modules/guard/old.ts";
import { modules } from "../../../src/modules/index.ts";
import { DesktopGuard } from "../../../src/platform/desktop/guard-git.ts";
import { emptyLegacyRoster } from "../../../src/shared/old-roster.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { Device } from "../../kit/world/world.ts";
import { lab, openLocalGit } from "../../platform/desktop/git/lab.ts";
import { fakeGuardGit, stubIdentityModule } from "./team-fixtures.ts";

const sha20 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);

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
    gitSnap?: GitMaintainerSnapshot | SignerLedger;
    preload?: Hub;
    identityLast?: boolean;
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
  if (opts.preload) await world.finish(opts.preload.meet(dev, "sync"));
  const orbit = await dev.open();
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await dev.close(); });
  attachRole(orbit, stop.signal);
  if (!opts.identityLast) await world.finish(orbit.part("identity").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("access").start());
  if (opts.identityLast) {
    await world.finish(orbit.still());
    await world.finish(orbit.part("identity").start());
  }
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
  const seenByDave = await dave.status();
  assert.equal(seenByDave.administrator, null, "a device that holds neither line shows the founder dispute, never Mallory");
  assert.deepEqual(seenByDave.founders, ["alice", "mallory"]);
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

test("the store alone supplies a founded roster, even while its members are missing", { tags: ["guard.maintainer-chain"] }, async t => {
  const world = await SigningWorld.withPeople(8303, ["alice"]);
  const alice = await openSeat(t, world, "alice", { mayBegin: async () => true });
  await world.finish(alice.orbit.me.call(beginTeam, { folder: "" }, { press: alice.orbit.press() }));
  const record = alice.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
  const git = { verified: true, genesis: "a".repeat(40), maintainers: ["carol"], diverged: false, terms: [] };
  for (const row of [record, { ...record, founding: null }, { ...record, members: [], written: [] }]) {
    assert.deepEqual(resolveRoster(row, git), resolveRoster(row));
  }
});

test("an appointment on a migrated roster survives later changes to the old list on a new device", { tags: ["guard.hand-over-maintainers"] }, async t => {
  const world = await SigningWorld.withPeople(8304, ["carol", "dave", "bob"]), hub = new Hub(world);
  const { root, write, commit, git } = await lab(t);
  const list = async (maintainers: string[]) => {
    await write("Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers }));
    await git("add", "-A");
    await git("commit", "-qm", "List maintainers", "--author", "Carol <carol@users.noreply.github.com>");
    return git("rev-parse", "HEAD");
  };
  const first = await list(["carol", "dave"]);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  const carol = await openSeat(t, world, "carol", { gitSnap: await repo.signing.ledger(first, t.signal) });
  const people = ["carol", "dave"];
  await world.finish(carol.orbit.me.call(importMaintainers.team, {
    key: TEAM_ROSTER_KEY,
    record: { from: "orbit-sync", edition: "team", place: "Tools/obsidian/sync.json",
      values: { members: people, written: people, logins: { carol: "carol", dave: "dave" }, genesis: null, source: "old" } },
  }, { press: carol.orbit.press() }));
  await world.finish(carol.orbit.still());
  assert.equal(carol.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)?.genesis, first);
  await world.finish(carol.orbit.me.call(handOverMaintainers, { successor: "dave" }, { press: carol.orbit.press() }));
  await world.finish(carol.orbit.still());
  assert.equal(carol.roles().administrator(), "dave");
  await world.finish(hub.meet(carol.dev, "sync"));
  for (const path of carol.dev.disk.names("log/")) await write("Orbit-Ob/" + path, carol.dev.disk.peek(path)!);
  await commit("Appoint Dave");
  const head = await list(["carol"]);
  const bob = await openSeat(t, world, "bob", { gitSnap: await repo.signing.ledger(head, t.signal), preload: hub });
  assert.equal(bob.roles().administrator(), "dave");
  assert.deepEqual(bob.roles().people(), ["carol", "dave"]);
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

for (const names of [["alice", "carol"], ["carol"], null]) {
  for (const removed of names ? [false, true] : [false]) {
    test(`setup explains an earlier maintainer list: ${names?.join(", ") ?? "unreadable"}${removed ? " in history only" : ""}`, { tags: ["guard.hand-over-maintainers"] }, async t => {
      const { root, git, write, commit } = await lab(t);
      await write("Collaboration/team/members.json", "{}");
      await write("Tools/obsidian/sync.json", names ? JSON.stringify({ schema: 1, maintainers: names }) : "{");
      await commit("Earlier team");
      if (removed) {
        await git("rm", "-qr", "Tools", "Collaboration");
        await commit("Archive the earlier records");
      }
      const repo = await openLocalGit(root);
      t.after(() => repo.dispose());
      const world = await SigningWorld.withPeople(8302, ["alice", "carol"]);
      const desk = new DesktopGuard(root, { now: () => world.now }, () => repo);
      const mayBegin = await desk.mayBegin(emptyLegacyRoster, t.signal);
      assert.equal(mayBegin, false);
      const ledger = await repo.signing.ledger(await git("rev-parse", "HEAD"), t.signal);
      const alice = await openSeat(t, world, "alice", { gitSnap: ledger, mayBegin: async () => mayBegin });
      const status = await alice.status();
      assert.equal(status.canBegin, false);
      const says = names ? {
        en: `This vault’s Git history holds the maintainer list of an earlier team: ${names.join(", ")}. Start the new team in a new Git repository.`,
        zh: `仓库的 Git 历史里有旧版团队的维护者名单：${names.join("、")}。请在新的 Git 仓库里创建团队。`,
      } : beginTeam.refuses.existing;
      await assert.rejects(world.finish(alice.orbit.me.call(beginTeam, { folder: "" }, { press: alice.orbit.press() })), { reason: "existing", says });
      assert.deepEqual(status.earlierMaintainers, names ?? undefined);
      assert.equal(alice.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY), undefined);
    });
  }
}

for (const order of ["identity first", "identity last", "roster last", "merged from an older base", "own side first", "empty setup list", "legacy team", "earlier team records", "earlier records only", "earlier records with an empty list", "earlier records with a later list", "same commit", "founding no longer at tip", "later copy of old records"] as const) {
  test(`a founding and a legacy list keep the original team's administrator: ${order}`, { tags: ["guard.hand-over-maintainers"] }, async t => {
    const world = await SigningWorld.withPeople(8301, ["alice", "bob", "carol"]), hub = new Hub(world);
    const alice = await openSeat(t, world, "alice", { mayBegin: async () => true });
    await world.finish(alice.orbit.me.call(beginTeam, { folder: "" }, { press: alice.orbit.press() }));
    await world.finish(alice.orbit.still());
    assert.equal(alice.roles().administrator(), "alice");
    await world.finish(hub.meet(alice.dev, "sync"));

    const { root, write, commit, git } = await lab(t);
    await write("note.md", "First note");
    const noList = order === "earlier records only" || order === "earlier records with an empty list";
    if (noList || order === "earlier team records" || order === "earlier records with a later list") await write("Collaboration/team/members.json", "{}");
    if (order === "empty setup list" || order === "earlier records with an empty list") await write("Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: [] }));
    const base = await commit();
    const commitList = async () => {
      await write("Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["carol"] }));
      await git("add", "-A");
      await git("commit", "-qm", "List maintainers", "--author", "Carol <carol@users.noreply.github.com>");
    };
    if (order === "legacy team") await commitList();
    for (const path of alice.dev.disk.names("log/")) await write("Orbit-Ob/" + path, alice.dev.disk.peek(path)!);
    if (order !== "same commit") await commit("Start the team");
    if (order === "founding no longer at tip") {
      await git("rm", "-qr", "Orbit-Ob");
      await commit("Archive the log");
    }
    if (order === "merged from an older base" || order === "own side first") await git("switch", "-qc", "side", base);
    if (order === "earlier team records") await git("switch", "-qc", "old", base);
    if (order === "later copy of old records") await write("Collaboration/team/members.json", "{}");
    if (order !== "legacy team" && !noList) await commitList();
    if (order === "earlier team records") await git("merge", "-q", "--no-edit", "main");
    if (order === "own side first") await git("merge", "-q", "--no-edit", "main");
    if (order === "merged from an older base") {
      await git("switch", "-q", "main");
      await git("merge", "-q", "--no-edit", "side");
    }
    const repo = await openLocalGit(root);
    t.after(() => repo.dispose());
    const ledger = await repo.signing.ledger(await git("rev-parse", "HEAD"), t.signal);
    const bob = await openSeat(t, world, "bob", {
      gitSnap: ledger, identityLast: order === "identity last", ...order === "roster last" ? {} : { preload: hub },
    });
    if (order === "roster last") {
      assert.equal(bob.roles().administrator(), null);
      assert.deepEqual(bob.roles().people(), []);
      assert.equal((await bob.status()).waitingForRoster, "team");
      await world.finish(hub.meet(bob.dev, "sync"));
      await world.finish(bob.orbit.still());
      await world.run();
    }
    if (order === "earlier team records") {
      assert.equal(bob.roles().administrator(), null);
      assert.deepEqual(bob.roles().people(), []);
      assert.equal((await bob.status()).waitingForRoster, "takeover");
      return;
    }
    const original = order === "legacy team" ? "carol" : "alice";
    assert.equal(bob.roles().administrator(), original);
    assert.deepEqual(bob.roles().people(), [original]);
    if (noList) {
      await bob.dev.close();
      const again = await bob.dev.open();
      await world.finish(again.part("identity").start());
      await world.finish(again.part("guard").start());
      await world.finish(again.still());
      assert.equal((await world.finish(again.me.call(teamGuardStatus, {}))).out.administrator, "alice");
    }
  });
}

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

test("a refused or unsigned handover from a stranger leaves a founded team as it was", async t => {
  const world = await SigningWorld.withPeople(9501, ["alice", "carol", "mallory"]);
  const hub = new Hub(world);
  const alice = await openSeat(t, world, "alice", { mayBegin: async () => true });
  const mallory = await openSeat(t, world, "mallory", { mayBegin: async () => true });
  await world.finish(alice.orbit.me.call(beginTeam, { folder: "Diary" }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["carol"] }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.me.call(updateProtectedPaths, { paths: ["Config/"], allow: [], topLevel: true, gitHook: false }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.me.call(updateSettings, { for: "team", set: { [deletionLimit.id]: 3, [enforceRules.id]: true }, lock: true }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await syncPair(world, hub, alice, mallory);

  assert.equal(alice.roles().administrator(), "alice");
  assert.deepEqual(alice.roles().people(), ["alice", "carol"]);
  assert.equal(alice.orbit.me.setting(deletionLimit), 3);
  await world.finish(mallory.orbit.store.commit({
    by: { person: "mallory" }, via: "window", op: handOverMaintainers.id,
    do: [{
      in: maintainerRoster.id, id: TEAM_ROSTER_KEY, made: true, seen: [],
      set: { administrator: "mallory", "members/mallory": true, written: ["mallory"], source: "store" },
    }],
  }, mallory.orbit.me.signal));

  await syncPair(world, hub, mallory, alice);
  await world.run(world.now + 50);
  await world.finish(alice.orbit.still());

  const stAfter = await alice.status();
  const world2 = await SigningWorld.withPeople(9502, ["alice", "carol"]);
  const alice2 = await openSeat(t, world2, "alice", { mayBegin: async () => true });
  await world2.finish(alice2.orbit.me.call(beginTeam, { folder: "Diary" }, { press: alice2.orbit.press() }));
  await world2.finish(alice2.orbit.me.call(handOverMaintainers, { add: ["carol"] }, { press: alice2.orbit.press() }));
  await world2.finish(alice2.orbit.still());
  const unsignedAct = JSON.stringify({
    v: 1, act: "anon00000001.1", n: 1, at: "2026-12-30T00:00:00.000Z", device: "anondev",
    by: { person: "stranger" }, via: "test", op: handOverMaintainers.id,
    do: [{ in: maintainerRoster.id, id: TEAM_ROSTER_KEY, made: true, seen: [], set: { administrator: "stranger", "members/stranger": true, written: ["stranger"], source: "store" } }],
  }) + "\n";
  const unsignedBody = unsignedAct + JSON.stringify({ seal: "", of: 1, sum: sha20(unsignedAct) }) + "\n";
  alice2.dev.disk.put(`log/anondev/anon00000001-1-1.${sha20(unsignedBody)}.jsonl`, unsignedBody);
  await world2.finish(alice2.orbit.store.look());
  await world2.run(world2.now + 50);
  await world2.finish(alice2.orbit.still());
  const stUnsigned = await alice2.status();

  assert.equal(stAfter.administrator, "alice", "a refused handOverMaintainers act must NOT destroy a founded team");
  assert.equal(stUnsigned.administrator, "alice", "an unsigned handOverMaintainers act must NOT destroy a founded team");
  assert.equal(alice.orbit.me.setting(deletionLimit), 3);
  assert.deepEqual(alice.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY)?.paths, ["Config/"]);
});

test("a removed maintainer who signs a second act under a pinned ID changes no team right after reopening", async t => {
  const world = await SigningWorld.withPeople(9503, ["gh-alice", "gh-bob", "gh-dave"]);
  const hub = new Hub(world);
  const gitSnap: GitMaintainerSnapshot = { verified: true, genesis: "a".repeat(40), maintainers: ["gh-alice"], diverged: false, terms: [] };
  const alice = await openSeat(t, world, "gh-alice", { gitSnap });
  const bob = await openSeat(t, world, "gh-bob", { gitSnap });
  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["gh-bob"] }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.me.call(updateProtectedPaths, { paths: ["Config/"], allow: [], topLevel: true, gitHook: false }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.me.call(updateSettings, { for: "team", set: { [enforceRules.id]: true, [deletionLimit.id]: 3 }, lock: true }, { press: alice.orbit.press() }));
  await syncPair(world, hub, alice, bob);
  await world.finish(bob.orbit.me.call(updateSettings, { for: "person", set: { [privateFolder.id]: "BobPrivate" } }));
  await world.finish(bob.orbit.still());
  await syncPair(world, hub, bob, alice);
  const bobOrigFiles = bob.dev.disk.names("log/");
  assert.ok(bobOrigFiles.length > 0, "bob wrote a shared log file");
  const bobOrigText = bob.dev.disk.peek(bobOrigFiles[0]!)!;
  const bobOrigAct = JSON.parse(bobOrigText.split("\n")[0]!);
  world.now += 60_000;
  await world.finish(alice.orbit.me.call(handOverMaintainers, { remove: ["gh-bob"] }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await syncPair(world, hub, alice, bob);

  const terms = Object.values(alice.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!.terms);
  assert.equal(alice.roles().maintains("gh-bob"), false);
  const accessTable = bob.orbit.store.table(settings);
  const accessRow = bob.orbit.me.get(settings, "access")!;
  const guardRow = bob.orbit.me.get(settings, "guard")!;
  const protTable = bob.orbit.store.table(protectedRules);
  const protRow = bob.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY)!;

  const evilActObj = {
    v: 1,
    act: bobOrigAct.act,
    n: 999,
    at: new Date(world.now).toISOString(),
    device: bobOrigAct.device,
    by: { person: "gh-bob" },
    via: "window",
    op: updateSettings.id,
    do: [
      {
        in: approvedBuilds.id, id: "plugin:evil-tool", made: true, seen: [],
        set: { pluginId: "evil-tool", "assets/main.js": "1".repeat(64), "assets/manifest.json": "1".repeat(64), source: "orbit" },
      },
      {
        in: settings.id, id: "access", seen: [accessRow.$.last.act],
        over: {
          [`values/${enforceRules.id}`]: accessTable.heads("access", `values/${enforceRules.id}`).map(h => h.stamp.act),
          [`locks/${enforceRules.id}`]: accessTable.heads("access", `locks/${enforceRules.id}`).map(h => h.stamp.act),
        },
        set: { [`values/${enforceRules.id}`]: false, [`locks/${enforceRules.id}`]: null },
      },
      {
        in: settings.id, id: "guard", seen: [guardRow.$.last.act],
        over: {
          [`values/${deletionLimit.id}`]: accessTable.heads("guard", `values/${deletionLimit.id}`).map(h => h.stamp.act),
          [`locks/${deletionLimit.id}`]: accessTable.heads("guard", `locks/${deletionLimit.id}`).map(h => h.stamp.act),
        },
        set: { [`values/${deletionLimit.id}`]: 99, [`locks/${deletionLimit.id}`]: null },
      },
      {
        in: protectedRules.id, id: GUARD_PROTECTED_KEY, seen: [protRow.$.last.act],
        over: {
          "paths/Config/": protTable.heads(GUARD_PROTECTED_KEY, "paths/Config/").map(h => h.stamp.act),
          topLevel: protTable.heads(GUARD_PROTECTED_KEY, "topLevel").map(h => h.stamp.act),
        },
        set: { "paths/Config/": null, topLevel: false },
      },
    ],
  };

  const bobKeys = world.keys("gh-bob");
  const actLine = JSON.stringify(evilActObj) + "\n";
  const sig = await bobKeys.sign("orbit/log/1\n" + actLine);
  const sealLine = JSON.stringify({ seal: bobKeys.id, of: 1, sum: sha20(actLine), sig }) + "\n";
  const evilBody = actLine + sealLine;
  const [writer, num] = bobOrigAct.act.split(".");
  const evilPath = `log/${bobOrigAct.device}/${writer}-${num}-${num}.${sha20(evilBody)}.jsonl`;
  bob.dev.disk.put(evilPath, evilBody);
  await syncPair(world, hub, bob, alice);
  await alice.dev.close();
  const aliceReopen = await alice.dev.open();
  t.after(() => alice.dev.close());
  await world.finish(aliceReopen.part("identity").start());
  await world.finish(aliceReopen.part("guard").start());
  await world.finish(aliceReopen.part("access").start());
  await world.finish(aliceReopen.still());

  const aliceAfterReopen = {
    evilBuild: Boolean(aliceReopen.me.get(approvedBuilds, "plugin:evil-tool")),
    enforceRules: aliceReopen.me.setting(enforceRules),
    deletionLimit: aliceReopen.me.setting(deletionLimit),
    deletionLocked: aliceReopen.me.explain(deletionLimit).locked,
    protectedPaths: aliceReopen.me.get(protectedRules, GUARD_PROTECTED_KEY)?.paths,
  };
  const dave = await openSeat(t, world, "gh-dave", { gitSnap });
  await world.finish(hub.meet(dave.dev, "sync"));
  await world.finish(dave.orbit.still());
  const daveState = {
    evilBuild: Boolean(dave.orbit.me.get(approvedBuilds, "plugin:evil-tool")),
    enforceRules: dave.orbit.me.setting(enforceRules),
    deletionLimit: dave.orbit.me.setting(deletionLimit),
    protectedPaths: dave.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY)?.paths,
  };

  assert.equal(aliceAfterReopen.evilBuild, false, "equivocated pre-removal act ID must NOT inject approvedBuilds on Alice reopen");
  assert.equal(aliceAfterReopen.enforceRules, true, "equivocated pre-removal act ID must NOT disable enforceRules on Alice reopen");
  assert.equal(aliceAfterReopen.deletionLimit, 3, "equivocated pre-removal act ID must NOT unlock deletionLimit on Alice reopen");
  assert.deepEqual(aliceAfterReopen.protectedPaths, ["Config/"], "equivocated pre-removal act ID must NOT wipe protectedPaths on Alice reopen");
  assert.deepEqual(daveState, { evilBuild: false, enforceRules: true, deletionLimit: 3, protectedPaths: ["Config/"] }, "a new device refuses the second act as well");
});

test("a team setting a maintainer wrote before removal survives live and after reopening", async t => {
  const world = await SigningWorld.withPeople(9504, ["gh-alice", "gh-bob"]);
  const hub = new Hub(world);
  const gitSnap: GitMaintainerSnapshot = { verified: true, genesis: "a".repeat(40), maintainers: ["gh-alice"], diverged: false, terms: [] };
  const alice = await openSeat(t, world, "gh-alice", { gitSnap });
  const bob = await openSeat(t, world, "gh-bob", { gitSnap });

  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["gh-bob"] }, { press: alice.orbit.press() }));
  await syncPair(world, hub, alice, bob);
  await world.finish(bob.orbit.me.call(updateSettings, { for: "team", set: { [deletionLimit.id]: 7, [watchedFolders.id]: ["Notes"] } }, { press: bob.orbit.press() }));
  await syncPair(world, hub, bob, alice);
  assert.equal(alice.orbit.me.setting(deletionLimit), 7);
  world.now += 60_000;
  await world.finish(alice.orbit.me.call(handOverMaintainers, { remove: ["gh-bob"] }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  assert.equal(alice.orbit.me.setting(deletionLimit), 7, "Bob's legitimate pre-removal team setting should survive live");
  await alice.dev.close();
  const a2 = await alice.dev.open();
  await world.finish(a2.part("identity").start());
  await world.finish(a2.part("guard").start());
  await world.finish(a2.still());
  assert.equal(a2.me.setting(deletionLimit), 7, "Bob's legitimate pre-removal setting must survive cold reopen");
});

test("a concurrent beginning followed by its own handover meets the founder dispute instead of taking the team", async t => {
  const world = await SigningWorld.withPeople(9505, ["alice", "mallory", "evil"]);
  const hub = new Hub(world);
  const alice = await openSeat(t, world, "alice", { mayBegin: async () => true });
  const mallory = await openSeat(t, world, "mallory", { mayBegin: async () => true });
  await world.finish(alice.orbit.me.call(beginTeam, { folder: "Diary" }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.me.call(updateProtectedPaths, { paths: ["Config/"], allow: [], topLevel: true, gitHook: false }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.me.call(updateSettings, { for: "team", set: { [deletionLimit.id]: 3, [enforceRules.id]: true }, lock: true }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await world.finish(mallory.orbit.me.call(beginTeam, { folder: "" }, { press: mallory.orbit.press() }));
  await world.finish(mallory.orbit.still());
  await world.finish(mallory.orbit.me.call(handOverMaintainers, { add: ["evil"] }, { press: mallory.orbit.press() }));
  await world.finish(mallory.orbit.still());
  await syncPair(world, hub, alice, mallory);
  await syncPair(world, hub, mallory, alice);
  await world.run(world.now + 50);
  await world.finish(alice.orbit.still());

  const stAlice = await alice.status();
  assert.notEqual(stAlice.administrator, "mallory", "concurrent founder doing a local handOver must NOT silently take over Alice's team without founder conflict!");
  assert.equal(stAlice.administrator, null);
  assert.deepEqual(stAlice.founders, ["alice", "mallory"]);
  assert.equal(alice.roles().maintains("evil"), false);
});

test("a removed maintainer who reuses a pinned act ID in another collection approves no build after reopening", async t => {
  const world = await SigningWorld.withPeople(9605, ["gh-alice", "gh-bob"]);
  const hub = new Hub(world);
  const gitSnap: GitMaintainerSnapshot = { verified: true, genesis: "a".repeat(40), maintainers: ["gh-alice"], diverged: false, terms: [] };
  const alice = await openSeat(t, world, "gh-alice", { gitSnap });
  const bob = await openSeat(t, world, "gh-bob", { gitSnap });

  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["gh-bob"] }, { press: alice.orbit.press() }));
  await syncPair(world, hub, alice, bob);
  await world.finish(bob.orbit.me.call(updateProtectedPaths, { paths: ["Config/"], allow: [], topLevel: true, gitHook: false }, { press: bob.orbit.press() }));
  await world.finish(bob.orbit.still());
  await syncPair(world, hub, bob, alice);

  const bobFiles = bob.dev.disk.names("log/");
  const bobOrigAct = JSON.parse(bob.dev.disk.peek(bobFiles[0]!)!.split("\n")[0]!);
  world.now += 60_000;
  await world.finish(alice.orbit.me.call(handOverMaintainers, { remove: ["gh-bob"] }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  await syncPair(world, hub, alice, bob);
  const evilActObj = {
    v: 1, act: bobOrigAct.act, n: 999, at: new Date(world.now).toISOString(),
    device: bobOrigAct.device, by: { person: "gh-bob" }, via: "window", op: "guard.approve-build",
    do: [{
      in: approvedBuilds.id, id: "plugin:evil-tool", made: true, seen: [],
      set: { pluginId: "evil-tool", "assets/main.js": "1".repeat(64), "assets/manifest.json": "1".repeat(64), source: "orbit" },
    }],
  };
  const bobKeys = world.keys("gh-bob");
  const actLine = JSON.stringify(evilActObj) + "\n";
  const sig = await bobKeys.sign("orbit/log/1\n" + actLine);
  const sealLine = JSON.stringify({ seal: bobKeys.id, of: 1, sum: sha20(actLine), sig }) + "\n";
  const evilBody = actLine + sealLine;
  const [writer, num] = bobOrigAct.act.split(".");
  const evilPath = `log/${bobOrigAct.device}/${writer}-${num}-${num}.${sha20(evilBody)}.jsonl`;

  bob.dev.disk.put(evilPath, evilBody);
  await syncPair(world, hub, bob, alice);
  await alice.dev.close();
  const a2 = await alice.dev.open();
  t.after(() => alice.dev.close());
  const stop2 = new AbortController();
  t.after(() => stop2.abort());
  attachRole(a2, stop2.signal);
  await world.finish(a2.part("identity").start());
  await world.finish(a2.part("guard").start());
  await world.finish(a2.still());

  const evilBuild = a2.me.get(approvedBuilds, "plugin:evil-tool");
  assert.equal(evilBuild, undefined, "removed maintainer MUST NOT borrow H_good via #acts Map to inject plugin:evil-tool!");
});
