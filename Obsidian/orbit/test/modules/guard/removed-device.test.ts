import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { accessModule } from "../../../src/contracts/access.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { eraseNow } from "../../../src/contracts/erase.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import {
  approvedBuilds, guardGit, handOverMaintainers, keepErases, maintainerRoster, protectedRules, updateProtectedPaths,
  type GitMaintainerSnapshot, type GuardGit,
} from "../../../src/contracts/guard-team.ts";
import { identityModule, identityReads, removeDevice, trustDevice, type IdentityReads } from "../../../src/contracts/identity.ts";
import { maintainers as maintainersPoint, type Maintainers } from "../../../src/contracts/maintainers.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { Orbit, contract, implement, offer, type Module, type Revision, type Setup } from "../../../src/kernel/index.ts";
import { keepsErases, resolveRoster, TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { modules as allModules } from "../../../src/modules/index.ts";
import { device as thisDeviceOf, logKeys } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { decode } from "../../kernel/store/adapter.ts";
import { Disk, hash, random, Time, type File } from "../../kernel/store/disk.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/platform/keys.ts";
import { Device } from "../../kit/world/world.ts";
import { fakeGuardGit, stubIdentityModule } from "./team-fixtures.ts";

const sha20 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 20);

function makeRealHarness(t: TestContext) {
  const records = contract({
    id: "records", collections: [tasks, comments],
    name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" },
  });
  const mods: Module[] = [
    { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: records, load: async () => ({ default: implement(records, () => ({})) }) },
    { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
    { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
  ];
  let seed = 0;
  const openReal = async (person: string, name: string, disk = new Disk()) => {
    const local = new Disk(), clock = new Time(), secrets = projection(), pick = random(++seed * 97);
    const host = await thisDeviceOf(secrets, async () => {});
    const git: GuardGit = {
      replayMaintainers: async () => ({ verified: true, genesis: "a".repeat(40), maintainers: ["admin"], diverged: false, terms: [] }),
      signerStatus: async () => { throw new Error("unused"); },
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    };
    const keys = logKeys(host, person)!;
    const orbit = await Orbit.open({
      disk, local, clock, device: { id: host.id }, keys,
      hash: async s => hash(s), privacy: { tell: () => {} },
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    }, mods, {
      workspace: { kind: "team", name: "ProofTeam" }, person,
      services: [...deviceServices(host, { name, form: "computer", called: person }), offer(guardGit, git)],
    });
    const roleStop = new AbortController();
    attachRole(orbit, roleStop.signal);
    t.after(async () => { roleStop.abort(); await orbit.close(); });
    let identity!: IdentityReads;
    let maint!: Maintainers;
    orbit.me.items(identityReads, ([item]) => { if (item?.code) identity = item.code; });
    orbit.me.items(maintainersPoint, ([item]) => { if (item?.code) maint = item.code; });
    await orbit.caughtUp();
    await orbit.part("access").start();
    await orbit.part("identity").start();
    await orbit.part("guard").start();
    await orbit.part("store").start();
    await orbit.still();
    await orbit.store.load(comments);
    const files = (): File[] => [...disk.data].filter(([n]) => n.startsWith("log/") && n.endsWith(".jsonl"));
    const rest = async () => { for (let i = 0; i < 6; i++) { await orbit.still(); await new Promise(r => setImmediate(r)); } };
    await rest();
    return {
      person, host, keys, orbit, disk, store: orbit.store,
      identity: () => identity, maint: () => maint, files, rest,
      receive: async (batch: readonly File[]) => { for (const [n, raw] of batch) disk.data.set(n, raw); disk.notify(); await rest(); },
      trust: async (other: { person: string; host: { key: string | null } }) => {
        await orbit.me.call(trustDevice, { key: other.host.key!, ...(other.person !== person ? { person: other.person } : {}) }, { press: orbit.press() });
        await rest();
      },
      remove: async (key: string) => {
        await orbit.me.call(removeDevice, { key }, { press: orbit.press() });
        await rest();
      },
      comment: async (text: string, id: string) => {
        await orbit.store.commit({ by: { person }, op: "comment.create", via: "window", do: [
          orbit.store.table(comments).change(id, { said: { text, names: [] } }, true),
        ] });
        await rest();
      },
      erase: async (id: string) => {
        await orbit.me.call(eraseNow, {
          scope: "shared", targets: [{ of: comments.id, key: id, revision: orbit.store.table(comments).revision(id) }],
        }, { press: orbit.press(), key: "erase-" + id });
        await rest();
      },
      handOver: async (input: { add?: string[]; remove?: string[]; successor?: string }) => {
        await orbit.me.call(handOverMaintainers, input, { press: orbit.press() });
        await rest();
      },
    };
  };
  const syncAll = async (...peers: Awaited<ReturnType<typeof openReal>>[]) => {
    for (let r = 0; r < 2; r++) {
      const all = new Map<string, string>();
      for (const p of peers) for (const [n, raw] of p.files()) all.set(n, raw);
      const batch = [...all] as File[];
      for (const p of peers) await p.receive(batch);
    }
  };
  return { openReal, syncAll };
}

class SignedTeamDevice extends Device {
  readonly #extra: Setup["services"];
  constructor(world: SigningWorld, mods: readonly Module[], person: string, extra: Setup["services"] = []) {
    super(world, mods, person, { keys: world.keys(person) });
    this.#extra = extra;
  }
  override host() { return { ...super.host(), privacy: { sharedSync: true, tell: () => {} } }; }
  override setup(): Setup {
    const base = super.setup();
    return { ...base, workspace: { kind: "team", name: "SumPoison" }, environment: { device: "computer" }, services: [...(base.services ?? []), ...(this.#extra ?? [])] };
  }
}

async function openWorldSeat(t: TestContext, world: SigningWorld, person: string, gitSnap: GitMaintainerSnapshot) {
  const mods: readonly Module[] = [
    stubIdentityModule(world),
    ...allModules.filter(m => ["guard", "access", "document", "lifecycle"].includes(m.of.id)),
  ];
  const dev = new SignedTeamDevice(world, mods, person, [fakeGuardGit(gitSnap)]);
  const orbit = await dev.open();
  const stop = new AbortController();
  t.after(async () => { stop.abort(); await dev.close(); });
  attachRole(orbit, stop.signal);
  await world.finish(orbit.part("identity").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.still());
  return { person, dev, orbit, stop };
}

test("BLOCKER 1A (wasVouched): removed/stolen admin1 MUST NOT execute new handOverMaintainers to hand admin to mallory", async t => {
  const { openReal, syncAll } = makeRealHarness(t);
  const admin1 = await openReal("admin", "Admin-1");
  const admin2 = await openReal("admin", "Admin-2");
  const bob1 = await openReal("bob", "Bob-1");
  const mallory1 = await openReal("mallory", "Mallory-1");
  const all = [admin1, admin2, bob1, mallory1];
  await syncAll(...all);
  for (const a of all) for (const b of all) if (a !== b) await a.trust(b);
  await syncAll(...all);

  await admin2.remove(admin1.host.key!);
  await syncAll(admin2, bob1, mallory1);
  await bob1.remove(admin1.host.key!);
  await syncAll(admin2, bob1, mallory1);
  assert.equal(admin2.identity().vouches(admin1.host.key!, admin1.host.id, "admin"), false);
  assert.equal(bob1.identity().vouches(admin1.host.key!, admin1.host.id, "admin"), false);

  await admin1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  await admin2.receive(admin1.files());
  await bob1.receive(admin1.files());

  assert.equal(admin2.maint().administrator(), "admin", "admin2 MUST reject post-removal handover from revoked admin1");
  assert.equal(bob1.maint().administrator(), "admin", "bob1 MUST reject post-removal handover from revoked admin1");
});

test("BLOCKER 1B (endorses): explicitly-removed admin1 MUST NOT take over a third device via stale offline admin3 card", async t => {
  const { openReal, syncAll } = makeRealHarness(t);
  const admin1 = await openReal("admin", "Admin-1");
  const admin2 = await openReal("admin", "Admin-2");
  const admin3 = await openReal("admin", "Admin-3-Offline");
  await syncAll(admin1, admin2, admin3);
  for (const a of [admin1, admin2, admin3]) for (const b of [admin1, admin2, admin3]) if (a !== b) await a.trust(b);
  await syncAll(admin1, admin2, admin3);
  await admin2.remove(admin1.host.key!);

  const charlie = await openReal("charlie", "Charlie-1");
  await charlie.receive([...admin1.files(), ...admin2.files(), ...admin3.files()]);
  await charlie.trust(admin2);
  await charlie.trust(admin3);
  await charlie.remove(admin1.host.key!);
  assert.equal(charlie.identity().vouches(admin1.host.key!, admin1.host.id, "admin"), false);
  assert.equal(charlie.identity().wasVouched!(admin1.host.key!, admin1.host.id, "admin"), false);

  await admin1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  await charlie.receive(admin1.files());

  assert.equal(charlie.maint().administrator(), "admin", "charlie MUST reject handover from explicitly-removed admin1");
});

test("BLOCKER 1C (wasVouched keep-erases): removed/stolen bob1 MUST NOT inject guard.keep-erases into roster:team after removal", async t => {
  const { openReal, syncAll } = makeRealHarness(t);
  const admin1 = await openReal("admin", "Admin-1");
  const bob1 = await openReal("bob", "Bob-1");
  const bob2 = await openReal("bob", "Bob-2");
  const cy1 = await openReal("cy", "Cy-1");
  const all = [admin1, bob1, bob2, cy1];
  await syncAll(...all);
  for (const a of all) for (const b of all) if (a !== b) await a.trust(b);
  await syncAll(...all);

  await admin1.handOver({ add: ["bob"] });
  await syncAll(...all);
  await cy1.comment("top secret L", "comment:L");
  await syncAll(...all);
  await bob1.erase("comment:L");
  await syncAll(...all);
  await bob2.remove(bob1.host.key!);
  await syncAll(admin1, bob2, cy1);

  const slotKey = `erased:${bob2.host.id}`.slice(0, 120);
  const bob2KeepActs = bob2.files().flatMap(f => decode(f)).filter(a => a.op === keepErases.id).map(a => a.act);
  const seen = [...new Set([...admin1.store.table(maintainerRoster).lastChanges(TEAM_ROSTER_KEY), ...bob2KeepActs])];

  const evilKeep = {
    v: 1, act: "bbbbbbbbbbbb.1", n: 999, at: new Date().toISOString(),
    device: bob1.host.id, by: { person: "bob" }, via: "window", op: keepErases.id,
    do: [{
      in: maintainerRoster.id, id: TEAM_ROSTER_KEY, seen,
      set: {
        [`terms/${slotKey}`]: null,
        [`terms/erased:${bob1.host.id}`]: {
          at: new Date().toISOString(),
          before: ["admin", "bob"],
          after: ["admin", "bob"],
          erased: [{ act: "dummyact0001.1", sum: "0".repeat(64) }],
        },
      },
    }],
  };
  const line = JSON.stringify(evilKeep) + "\n";
  const sig = await bob1.keys.sign("orbit/log/1\n" + line);
  const raw = line + JSON.stringify({ seal: bob1.keys.id, of: 1, sum: hash(line).slice(0, 20), sig }) + "\n";
  const forgedFile: File = [`log/${bob1.host.id}/bbbbbbbbbbbb-1-1.${hash(raw).slice(0, 20)}.jsonl`, raw];
  await admin1.receive([forgedFile]);

  const rosterAfter = admin1.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
  assert.equal(rosterAfter.terms[`erased:${bob1.host.id}`], undefined, "removed bob1 MUST NOT write into guard.maintainers via keep-erases");
});

test("BLOCKER 2 (#sums unconditional poisoning): unsigned rogue file reusing bob's pinned ActId MUST NOT wipe out bob's legitimate guard.protected rule", async t => {
  const world = await SigningWorld.withPeople(9607, ["gh-alice", "gh-bob"]);
  const hub = new Hub(world);
  const gitSnap: GitMaintainerSnapshot = { verified: true, genesis: "a".repeat(40), maintainers: ["gh-alice"], diverged: false, terms: [] };
  const alice = await openWorldSeat(t, world, "gh-alice", gitSnap);
  const bob = await openWorldSeat(t, world, "gh-bob", gitSnap);

  const sync = async (from: { dev: Device }, to: { dev: Device; orbit: any }) => {
    await world.finish(hub.meet(from.dev, "sync"));
    await world.finish(hub.meet(to.dev, "sync"));
    await world.finish(to.orbit.still());
  };

  await world.finish(alice.orbit.me.call(handOverMaintainers, { add: ["gh-bob"] }, { press: alice.orbit.press() }));
  await sync(alice, bob);
  await world.finish(bob.orbit.me.call(updateProtectedPaths, { paths: ["Secrets/"], allow: [], topLevel: true, gitHook: false }, { press: bob.orbit.press() }));
  await world.finish(bob.orbit.still());
  await sync(bob, alice);

  const bobOrigAct = bob.dev.disk.names("log/")
    .map(n => JSON.parse(bob.dev.disk.peek(n)!.split("\n")[0]!))
    .find(a => a.op === updateProtectedPaths.id)!;
  assert.ok(bobOrigAct);

  world.now += 60_000;
  await world.finish(alice.orbit.me.call(handOverMaintainers, { remove: ["gh-bob"] }, { press: alice.orbit.press() }));
  await world.finish(alice.orbit.still());
  assert.equal([...alice.orbit.me.all(protectedRules)].length, 1);

  const poisonAct = {
    v: 1, act: bobOrigAct.act, n: 999, at: new Date(world.now).toISOString(),
    device: "rogue-dev", by: { person: "gh-nobody" }, via: "window", op: "guard.approve-build",
    do: [{
      in: approvedBuilds.id, id: "plugin:noise", made: true, seen: [],
      set: { pluginId: "noise", "assets/main.js": "2".repeat(64), "assets/manifest.json": "2".repeat(64), source: "orbit" },
    }],
  };
  const actLine = JSON.stringify(poisonAct) + "\n";
  const sealLine = JSON.stringify({ seal: "", of: 1, sum: sha20(actLine) }) + "\n";
  const body = actLine + sealLine;
  const [writer, num] = bobOrigAct.act.split(".");
  alice.dev.disk.put(`log/rogue-dev/${writer}-${num}-${num}.${sha20(body)}.jsonl`, body);

  await alice.dev.close();
  const a2 = await alice.dev.open();
  t.after(() => alice.dev.close());
  const stop2 = new AbortController();
  t.after(() => stop2.abort());
  attachRole(a2, stop2.signal);
  await world.finish(a2.part("identity").start());
  await world.finish(a2.part("guard").start());
  await world.finish(a2.still());

  assert.equal([...a2.me.all(protectedRules)].length, 1, "Unsigned rogue file MUST NOT poison #sums to wipe out Bob's pinned guard.protected rule!");
});

test("BLOCKER 3 (keepsErases create invariant): made:true MUST NOT be accepted when administrator/written/source/genesis/logins are omitted", () => {
  const before = resolveRoster({
    roster: TEAM_ROSTER_KEY, administrator: "admin", founding: null, members: ["admin", "bob"], written: ["admin", "bob"],
    terms: {}, logins: { a: "admin" }, genesis: "g".repeat(40), source: "store",
    $: { of: maintainerRoster.id, revision: "" as Revision, made: { act: "a.1", n: 1, at: "2026-01-01T00:00:00Z", device: "d1" }, last: { act: "a.1", n: 1, at: "2026-01-01T00:00:00Z", device: "d1" }, private: false, open: [] },
  });
  const okPartial = keepsErases({
    made: true,
    set: {
      "members/admin": true,
      "members/bob": true,
      "terms/erased:dev1": { at: "2026-01-01T00:00:00Z", before: ["admin", "bob"], after: ["admin", "bob"], erased: [{ act: "x.1", sum: "0".repeat(64) }] },
    },
  }, before, "bob");
  assert.equal(okPartial, false, "keepsErases(made:true) MUST require administrator, written, source, genesis, and logins to match before");
});
