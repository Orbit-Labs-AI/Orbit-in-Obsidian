import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";

const imp = <M = any>(rel: string): Promise<M> => import(new URL("../../../" + rel, import.meta.url).href);

const orbit = {
  access: await imp("src/contracts/access.ts"),
  comment: await imp("src/contracts/comment.ts"),
  erase: await imp("src/contracts/erase.ts"),
  guard: await imp("src/contracts/guard.ts"),
  guardTeam: await imp("src/contracts/guard-team.ts"),
  identity: await imp("src/contracts/identity.ts"),
  maintainers: await imp("src/contracts/maintainers.ts"),
  store: await imp("src/contracts/store.ts"),
  task: await imp("src/contracts/task.ts"),
  kernel: await imp("src/kernel/index.ts"),
  authority: await imp("src/modules/guard/authority.ts"),
  guardOld: await imp("src/modules/guard/old.ts"),
  deviceHost: await imp("src/platform/host/device.ts"),
  kernelHost: await imp("src/platform/host/kernel.ts"),
  roleHost: await imp("src/platform/host/role.ts"),
  storageHost: await imp("src/platform/host/storage.ts"),
  diskMod: await imp("test/kernel/store/disk.ts"),
};

const sha20 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 20);
type LogFile = [string, string];

class Seat {
  readonly disk = new orbit.diskMod.Disk();
  readonly local = new orbit.diskMod.Disk();
  readonly secrets = orbit.storageHost.projection();
  host: any;
  keys: any;
  inst: any;
  #stop?: AbortController;
  idApi: any;
  maintApi: any;
  readonly net: Net;
  readonly person: string;
  readonly name: string;

  constructor(net: Net, person: string, name: string) {
    this.net = net;
    this.person = person;
    this.name = name;
  }

  async boot(t: TestContext): Promise<this> {
    this.host = await orbit.deviceHost.device(this.secrets, async () => {});
    this.keys = orbit.deviceHost.logKeys(this.host, this.person)!;
    t.after(async () => { await this.close(); });
    await this.open();
    return this;
  }

  async open(): Promise<void> {
    const records = orbit.kernel.contract({
      id: "records", collections: [orbit.task.tasks, orbit.comment.comments],
      name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" },
    });
    const mods = [
      { of: orbit.access.accessModule, load: () => imp("src/modules/access/index.ts") },
      { of: orbit.identity.identityModule, load: () => imp("src/modules/identity/index.ts") },
      { of: records, load: async () => ({ default: orbit.kernel.implement(records, () => ({})) }) },
      { of: orbit.store.storeModule, load: () => imp("src/modules/store/index.ts") },
      { of: orbit.guard.guardModule, load: () => imp("src/modules/guard/index.ts") },
    ];
    this.inst = await orbit.kernel.Orbit.open({
      disk: this.disk, local: this.local, clock: this.net.clock, device: { id: this.host.id }, keys: this.keys,
      hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} },
      random: (len: number) => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[this.net.pick(36)]).join(""),
    }, mods, {
      workspace: { kind: "team", name: "EdgeTeam" }, person: this.person,
      services: [...orbit.kernelHost.deviceServices(this.host, { name: this.name, form: "computer", called: this.person }), ...this.net.services()],
    });
    this.#stop = new AbortController();
    orbit.roleHost.attachRole(this.inst, this.#stop.signal);
    this.idApi = undefined;
    this.maintApi = undefined;
    this.inst.me.items(orbit.identity.identityReads, ([item]: any[]) => { if (item?.code) this.idApi = item.code; });
    this.inst.me.items(orbit.maintainers.maintainers, ([item]: any[]) => { if (item?.code) this.maintApi = item.code; });
    await this.inst.caughtUp();
    await this.inst.part("access").start();
    await this.inst.part("identity").start();
    await this.inst.part("guard").start();
    await this.inst.part("store").start();
    await this.inst.still();
    await this.inst.store.load(orbit.comment.comments);
    await this.rest();
  }

  async rest(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await this.inst.still();
      await new Promise(resolve => setImmediate(resolve));
    }
  }

  async close(): Promise<void> {
    const inst = this.inst;
    if (!inst) return;
    this.#stop?.abort();
    this.inst = undefined;
    try { await inst.close(); } catch { /* already closed */ }
  }

  async restart(): Promise<void> {
    await this.close();
    await this.open();
  }

  key(): string { return this.host.key!; }
  id(): string { return this.host.id; }
  files(): LogFile[] { return [...this.disk.data].filter(([n]: LogFile) => n.startsWith("log/") && n.endsWith(".jsonl")); }

  acts(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const [, raw] of this.files()) for (const line of raw.split("\n")) {
      if (!line.startsWith("{")) continue;
      try { const p = JSON.parse(line) as Record<string, unknown>; if (typeof p.act === "string") out.push(p); } catch { /* seal */ }
    }
    return out;
  }

  async receive(batch: readonly LogFile[]): Promise<void> {
    for (const [n, raw] of batch) this.disk.data.set(n, raw);
    this.disk.notify();
    await this.rest();
  }

  async trust(other: Seat): Promise<void> {
    await this.inst.me.call(orbit.identity.trustDevice, {
      key: other.key(), ...(other.person !== this.person ? { person: other.person } : {}),
    }, { press: this.inst.press() });
    await this.rest();
  }

  async remove(target: Seat): Promise<void> {
    await this.inst.me.call(orbit.identity.removeDevice, { key: target.key() }, { press: this.inst.press() });
    await this.rest();
  }

  async handOver(input: { add?: string[]; remove?: string[]; successor?: string }): Promise<void> {
    await this.inst.me.call(orbit.guardTeam.handOverMaintainers, input, { press: this.inst.press() });
    await this.rest();
  }

  async protect(paths: readonly string[]): Promise<void> {
    await this.inst.me.call(orbit.guardTeam.updateProtectedPaths, { paths: [...paths], allow: [], topLevel: true, gitHook: false }, { press: this.inst.press() });
    await this.rest();
  }

  async approve(pluginId: string): Promise<void> {
    await this.inst.me.call(orbit.guardTeam.approvePluginBuild, {
      pluginId, assets: { "main.js": "a".repeat(64), "manifest.json": "b".repeat(64) },
    }, { press: this.inst.press() });
    await this.rest();
  }

  async setTeamLimit(limit: number): Promise<void> {
    await this.inst.me.call(orbit.kernel.updateSettings, {
      for: "team", set: { [orbit.guard.deletionLimit.id]: limit },
    }, { press: this.inst.press() });
    await this.rest();
  }

  async comment(text: string, id: string): Promise<void> {
    await this.inst.store.commit({
      by: { person: this.person }, op: "comment.create", via: "window",
      do: [this.inst.store.table(orbit.comment.comments).change(id, { said: { text, names: [] } }, true)],
    });
    await this.rest();
  }

  async erase(id: string): Promise<void> {
    await this.inst.me.call(orbit.erase.eraseNow, {
      scope: "shared",
      targets: [{ of: orbit.comment.comments.id, key: id, revision: this.inst.store.table(orbit.comment.comments).revision(id) }],
    }, { press: this.inst.press(), key: "erase-edge-" + id });
    await this.rest();
  }
}

class Net {
  readonly clock = new orbit.diskMod.Time();
  readonly #pick: (n: number) => number;
  readonly maintainers: readonly string[];

  constructor(seed: number, maintainers: readonly string[] = ["admin"]) {
    this.#pick = orbit.diskMod.random(seed);
    this.maintainers = maintainers;
  }

  pick(n: number): number { return this.#pick(n); }

  services() {
    const maintainers = this.maintainers;
    return [orbit.kernel.offer(orbit.guardTeam.guardGit, {
      replayMaintainers: async () => ({ verified: true, genesis: "a".repeat(40), maintainers: [...maintainers], diverged: false, terms: [] }),
      signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    })];
  }

  open(t: TestContext, person: string, name: string): Promise<Seat> {
    return new Seat(this, person, name).boot(t);
  }

  union(seats: readonly Seat[]): LogFile[] {
    const all = new Map<string, string>();
    for (const s of seats) for (const [n, raw] of s.files()) all.set(n, raw);
    return [...all];
  }

  async syncAll(...seats: Seat[]): Promise<void> {
    for (let r = 0; r < 2; r++) {
      const batch = this.union(seats);
      for (const s of seats) await s.receive(batch);
    }
  }

  async trustAll(seats: readonly Seat[]): Promise<void> {
    await this.syncAll(...seats);
    for (const a of seats) for (const b of seats) if (a !== b) await a.trust(b);
    await this.syncAll(...seats);
  }
}

function unsignedLogFile(act: Record<string, unknown>, devFolder: string, writer: string, num: string): LogFile {
  const line = JSON.stringify(act) + "\n";
  const seal = JSON.stringify({ seal: "", of: 1, sum: sha20(line) }) + "\n";
  const body = line + seal;
  return [`log/${devFolder}/${writer}-${num}-${num}.${sha20(body)}.jsonl`, body];
}

async function signedLogFile(act: Record<string, unknown>, keys: any, devFolder: string, writer: string, num: string): Promise<LogFile> {
  const line = JSON.stringify(act) + "\n";
  const sig = await keys.sign("orbit/log/1\n" + line);
  const seal = JSON.stringify({ seal: keys.id, of: 1, sum: sha20(line), sig }) + "\n";
  const body = line + seal;
  return [`log/${devFolder}/${writer}-${num}-${num}.${sha20(body)}.jsonl`, body];
}

function observe(s: Seat) {
  const me = s.inst.me;
  const prot = me.get(orbit.guardTeam.protectedRules, orbit.guardOld.GUARD_PROTECTED_KEY);
  const roster = me.get(orbit.guardTeam.maintainerRoster, orbit.authority.TEAM_ROSTER_KEY);
  return {
    administrator: s.maintApi?.administrator() ?? null,
    people: [...(s.maintApi?.people() ?? [])].sort(),
    paths: [...(prot?.paths ?? [])].sort(),
    builds: ["inflight", "tool-x", "noise", "after-old-rm", "after-endorser"].filter(
      id => me.get(orbit.guardTeam.approvedBuilds, `plugin:${id}`) !== undefined,
    ),
    deletionLimit: me.setting(orbit.guard.deletionLimit) ?? null,
    rosterTerms: Object.keys(roster?.terms ?? {}),
  };
}

test("edge 1: unsigned or unauthorized signed file reusing a signed ActId arriving FIRST (and sorting first on restart) never shadows the signed act", async t => {
  const net = new Net(7101);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const bob1 = await net.open(t, "bob", "Bob-1");
  const carol1 = await net.open(t, "carol", "Carol-1");
  const all = [admin1, bob1, carol1];
  await net.trustAll(all);
  const initialIdentity = net.union(all);
  const initialNames = new Set(initialIdentity.map(([n]) => n));

  await admin1.handOver({ add: ["bob"] });
  await net.syncAll(...all);
  const handoverAct = admin1.acts().find(a => a.op === orbit.guardTeam.handOverMaintainers.id)!;
  assert.ok(typeof handoverAct.act === "string");

  await bob1.protect(["Secrets/"]);
  await net.syncAll(...all);
  const bobAct = bob1.acts().find(a => a.op === orbit.guardTeam.updateProtectedPaths.id && (a.by as any)?.person === "bob")!;
  assert.ok(typeof bobAct.act === "string");

  await admin1.handOver({ remove: ["bob"] });
  await net.syncAll(...all);
  const laterHistory = net.union(all).filter(([n]) => !initialNames.has(n));

  const [bWriter, bNum] = (bobAct.act as string).split(".") as [string, string];
  const [hWriter, hNum] = (handoverAct.act as string).split(".") as [string, string];
  const at = "2026-01-01T00:00:00.000Z";

  // Crafted with 2 changes in do (larger than real act) and device folder "000000000000" (sorts first on disk/restart)
  const unsignedBobCollision = unsignedLogFile({
    v: 1, act: bobAct.act, n: 1, at, device: "000000000000", by: { person: "nobody" }, via: "window",
    op: orbit.guardTeam.approvePluginBuild.id,
    do: [
      { in: orbit.guardTeam.approvedBuilds.id, id: "plugin:noise", made: true, seen: [], set: { pluginId: "noise", "assets/main.js": "1".repeat(64), source: "orbit" } },
      { in: orbit.guardTeam.protectedRules.id, id: orbit.guardOld.GUARD_PROTECTED_KEY, made: true, seen: [], set: { "paths/Hacked/": true, topLevel: true, gitHook: false, unproven: false } },
    ],
  }, "000000000000", bWriter, bNum);

  const carolBobCollision = await signedLogFile({
    v: 1, act: bobAct.act, n: 99, at, device: carol1.id(), by: { person: "carol" }, via: "window",
    op: orbit.guardTeam.approvePluginBuild.id,
    do: [
      { in: orbit.guardTeam.approvedBuilds.id, id: "plugin:noise", made: true, seen: [], set: { pluginId: "noise", "assets/main.js": "2".repeat(64), source: "orbit" } },
      { in: orbit.guardTeam.protectedRules.id, id: orbit.guardOld.GUARD_PROTECTED_KEY, made: true, seen: [], set: { "paths/Hacked/": true, topLevel: true, gitHook: false, unproven: false } },
    ],
  }, carol1.keys, "000000000001", bWriter, bNum);

  const unsignedHandoverCollision = unsignedLogFile({
    v: 1, act: handoverAct.act, n: 1, at, device: "000000000000", by: { person: "nobody" }, via: "window",
    op: orbit.guardTeam.handOverMaintainers.id,
    do: [
      { in: orbit.guardTeam.maintainerRoster.id, id: orbit.authority.TEAM_ROSTER_KEY, made: true, seen: [], set: { administrator: "mallory", "members/mallory": true, written: ["mallory"], source: "store" } },
      { in: orbit.guardTeam.approvedBuilds.id, id: "plugin:noise", made: true, seen: [], set: { pluginId: "noise", "assets/main.js": "3".repeat(64), source: "orbit" } },
    ],
  }, "000000000000", hWriter, hNum);

  let idx = 0;
  for (const [label, rogue] of [
    ["unsigned collision on bob pinned rule", unsignedBobCollision],
    ["unauthorized signed collision on bob pinned rule", carolBobCollision],
    ["unsigned collision on admin handover", unsignedHandoverCollision],
  ] as const) {
    const dave = await net.open(t, "dave", "Dave-" + ++idx);
    await dave.receive(initialIdentity);
    for (const p of all) await dave.trust(p);
    // Rogue arrives FIRST, BEFORE any real governance act!
    await dave.receive([rogue]);
    await dave.receive(laterHistory);
    assert.deepEqual(observe(dave).paths, ["Secrets/"], label + " (live): real signed protected rule must not be shadowed");
    assert.deepEqual(observe(dave).builds, [], label + " (live): rogue build must not count");
    assert.equal(observe(dave).administrator, "admin", label + " (live): admin stays intact");

    await dave.restart();
    assert.deepEqual(observe(dave).paths, ["Secrets/"], label + " (after restart): real signed protected rule must survive");
    assert.deepEqual(observe(dave).builds, [], label + " (after restart): rogue build must not count");
    assert.equal(observe(dave).administrator, "admin", label + " (after restart): admin stays intact");
  }
});

test("edge 2: remote same-person removal reverts out-of-frontier acts that already applied live on a peer and preserves maintained() for pre-removal only", async t => {
  const net = new Net(7201);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const admin2 = await net.open(t, "admin", "Admin-2");
  const carol1 = await net.open(t, "carol", "Carol-1");
  await net.trustAll([admin1, admin2, carol1]);

  await admin1.protect(["Secrets/"]);
  await net.syncAll(admin1, admin2, carol1);
  const preStamp = admin1.inst.me.get(orbit.guardTeam.protectedRules, orbit.guardOld.GUARD_PROTECTED_KEY)!.$.last;

  // admin1 goes offline and writes out-of-frontier acts
  await admin1.approve("inflight");
  const postStamp = admin1.inst.me.get(orbit.guardTeam.approvedBuilds, "plugin:inflight")!.$.last;
  await admin1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });

  // carol1 receives admin1's offline acts FIRST (before admin2 removes admin1!)
  await carol1.receive(admin1.files());
  assert.equal(observe(carol1).administrator, "mallory", "sanity: carol1 temporarily applied admin1's handover before removal arrived");
  assert.deepEqual(observe(carol1).builds, ["inflight"], "sanity: carol1 temporarily applied inflight build");

  // Meanwhile admin2 (who has NOT seen inflight or mallory) removes admin1
  await admin2.remove(admin1);

  // Sync admin2 and carol1 (carol1 NEVER locally calls remove!) and also give admin1's files to admin2
  await carol1.receive(admin2.files());
  await admin2.receive(admin1.files());

  for (const peer of [admin2, carol1]) {
    assert.equal(observe(peer).administrator, "admin", peer.name + " (live): out-of-frontier handover must revert on remote removal");
    assert.deepEqual(observe(peer).paths, ["Secrets/"], peer.name + " (live): in-frontier protected rule must stay");
    assert.deepEqual(observe(peer).builds, [], peer.name + " (live): out-of-frontier build must revert");
    assert.equal(peer.maintApi.maintained(preStamp), true, peer.name + " (live): maintained(preStamp) stays true (quality-55)");
    assert.notEqual(peer.maintApi.maintained(postStamp), true, peer.name + " (live): maintained(postStamp) must not be true");

    await peer.restart();
    assert.equal(observe(peer).administrator, "admin", peer.name + " (restart): handover stays reverted");
    assert.deepEqual(observe(peer).paths, ["Secrets/"], peer.name + " (restart): pre-removal rule stays");
    assert.deepEqual(observe(peer).builds, [], peer.name + " (restart): out-of-frontier build stays reverted");
    assert.equal(peer.maintApi.maintained(preStamp), true, peer.name + " (restart): maintained(preStamp) stays true");
    assert.notEqual(peer.maintApi.maintained(postStamp), true, peer.name + " (restart): maintained(postStamp) stays false/null");
  }
});

test("edge 3: conflicting removals (peer removed after seeing thief's act vs owner removed before seeing it) converge to the tighter frontier everywhere", async t => {
  const net = new Net(7301);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const admin2 = await net.open(t, "admin", "Admin-2");
  const bob1 = await net.open(t, "bob", "Bob-1");
  const carol1 = await net.open(t, "carol", "Carol-1");
  const all = [admin1, admin2, bob1, carol1];
  await net.trustAll(all);

  await admin1.protect(["Secrets/"]);
  await net.syncAll(...all);
  const baseFiles = net.union(all);

  // admin1 goes offline and produces thief acts
  await admin1.approve("inflight");
  await admin1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });

  // Owner admin2 removes admin1 WITHOUT seeing inflight/mallory
  await admin2.remove(admin1);
  // Peer bob1 receives inflight/mallory FIRST, then locally removes admin1 (having seen them!)
  await bob1.receive(admin1.files());
  await bob1.remove(admin1);

  // Sync admin2, bob1, carol1 in full
  await net.syncAll(admin2, bob1, carol1);
  await admin2.receive(admin1.files());
  await carol1.receive(admin1.files());

  // Two fresh observers receiving removals in opposite orders
  const dave = await net.open(t, "dave", "Dave-BobFirst");
  await dave.receive(baseFiles);
  for (const p of all) await dave.trust(p);
  await dave.receive(admin1.files());
  await dave.receive(bob1.files());
  await dave.receive(admin2.files());

  const erin = await net.open(t, "erin", "Erin-AdminFirst");
  await erin.receive(baseFiles);
  for (const p of all) await erin.trust(p);
  await erin.receive(admin2.files());
  await erin.receive(bob1.files());
  await erin.receive(admin1.files());

  for (const peer of [admin2, bob1, carol1, dave, erin]) {
    assert.equal(observe(peer).administrator, "admin", peer.name + " (live): tighter owner removal must prevail");
    assert.deepEqual(observe(peer).paths, ["Secrets/"], peer.name + " (live): pre-removal rule stays");
    assert.deepEqual(observe(peer).builds, [], peer.name + " (live): out-of-frontier build rejected everywhere");
    await peer.restart();
    assert.equal(observe(peer).administrator, "admin", peer.name + " (restart): converged administrator");
    assert.deepEqual(observe(peer).paths, ["Secrets/"], peer.name + " (restart): converged paths");
    assert.deepEqual(observe(peer).builds, [], peer.name + " (restart): converged builds");
  }
});

test("edge 4: cross-person knows (trusted maintainer Bob trusts admin1) never endorses admin1 on observer Carol", async t => {
  const net = new Net(7401);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const bob1 = await net.open(t, "bob", "Bob-1");
  const carol1 = await net.open(t, "carol", "Carol-1");
  await net.syncAll(admin1, bob1, carol1);

  await admin1.trust(bob1);
  await bob1.trust(admin1);
  await net.syncAll(admin1, bob1);
  await admin1.handOver({ add: ["bob"] });
  await net.syncAll(admin1, bob1);

  // carol1 trusts ONLY bob1 (different person from admin1!), NEVER admin1
  await carol1.receive(net.union([admin1, bob1]));
  await carol1.trust(bob1);

  await admin1.handOver({ add: ["dave"] });
  await admin1.protect(["Secrets/"]);
  await admin1.approve("tool-x");
  await admin1.setTeamLimit(7);
  await carol1.receive(net.union([admin1, bob1]));

  assert.equal(observe(carol1).people.includes("dave"), false, "Bob knowing admin1 must not endorse admin1's handover on Carol");
  assert.deepEqual(observe(carol1).paths, [], "Bob knowing admin1 must not endorse admin1's protected rule on Carol");
  assert.deepEqual(observe(carol1).builds, [], "Bob knowing admin1 must not endorse admin1's build approval on Carol");
  assert.notEqual(observe(carol1).deletionLimit, 7, "Bob knowing admin1 must not endorse admin1's team setting on Carol");

  await carol1.restart();
  assert.equal(observe(carol1).people.includes("dave"), false, "after restart: still not endorsed cross-person");
  assert.deepEqual(observe(carol1).paths, [], "after restart: still no protected rule");
  assert.deepEqual(observe(carol1).builds, [], "after restart: still no build");
});

test("edge 5: legacy trunk-era removal card without any seen-frontier still blocks post-removal acts", async t => {
  const net = new Net(7501);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const admin2 = await net.open(t, "admin", "Admin-2");
  const carol1 = await net.open(t, "carol", "Carol-1");
  await net.trustAll([admin1, admin2, carol1]);

  // Seed store roster before legacy removal
  await admin1.handOver({ add: ["bob"] });
  await net.syncAll(admin1, admin2, carol1);

  // Publish a trunk-era signed card for admin2 listing admin1 in gone:[] with NO frontier field at all
  const devRow = admin2.inst.me.get(orbit.identity.devices, admin2.key())!;
  const prevCard = JSON.parse(devRow.line);
  const legacyRemovalCard = {
    n: prevCard.n + 1,
    key: prevCard.key,
    device: prevCard.device,
    person: prevCard.person,
    name: prevCard.name,
    form: prevCard.form,
    called: prevCard.called,
    agents: prevCard.agents,
    knows: (prevCard.knows as string[]).filter((k: string) => k !== admin1.key()),
    gone: [...new Set([...(prevCard.gone as string[]), admin1.key()])].sort(),
  };
  const signed = await admin2.host.sign("identity", JSON.stringify(legacyRemovalCard));
  await admin2.inst.store.commit({
    by: { person: "admin" }, op: "identity.set-device", via: "window",
    do: [admin2.inst.store.table(orbit.identity.devices).change(admin2.key(), { line: signed.line, signature: signed.signature })],
  });
  await admin2.rest();
  await carol1.receive(admin2.files());

  // Now removed admin1 writes post-removal build approval, keep-erases, and handover
  await admin1.approve("after-old-rm");
  const roster = admin1.inst.me.get(orbit.guardTeam.maintainerRoster, orbit.authority.TEAM_ROSTER_KEY)!;
  await admin1.inst.store.commit({
    by: { person: "admin" }, op: orbit.guardTeam.keepErases.id, via: "window",
    do: [{
      in: orbit.guardTeam.maintainerRoster.id, id: orbit.authority.TEAM_ROSTER_KEY,
      seen: [roster.$.last.act],
      set: { ["terms/erased:" + admin1.id()]: { at: new Date(net.clock.now()).toISOString(), before: ["admin", "bob"], after: ["admin", "bob"], erased: [{ act: "dummyact0001.1", sum: "0".repeat(64) }] } },
    }],
  });
  await admin1.rest();
  await admin1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  await carol1.receive(admin1.files());

  assert.equal(observe(carol1).administrator, "admin", "legacy trunk removal must block post-removal handover");
  assert.deepEqual(observe(carol1).builds, [], "legacy trunk removal must block post-removal build approval");
  assert.equal(observe(carol1).rosterTerms.includes("erased:" + admin1.id()), false, "legacy trunk removal must block post-removal keep-erases");

  await carol1.restart();
  assert.equal(observe(carol1).administrator, "admin", "after restart: handover stays blocked");
  assert.deepEqual(observe(carol1).builds, [], "after restart: build stays blocked");
  assert.equal(observe(carol1).rosterTerms.includes("erased:" + admin1.id()), false, "after restart: keep-erases stays blocked");
});

test("edge 6: removing sole endorser after endorsed acts keeps pre-removal acts and blocks post-removal acts across restart", async t => {
  const net = new Net(7601);
  const a1 = await net.open(t, "admin", "Admin-1");
  const a2 = await net.open(t, "admin", "Admin-2");
  const o1 = await net.open(t, "carol", "Carol-1");
  await net.syncAll(a1, a2, o1);
  await a2.trust(a1);
  await net.syncAll(a1, a2, o1);
  await o1.trust(a2);
  await net.syncAll(a1, a2, o1);

  // Endorsed acts BEFORE endorser a2 is removed on o1
  await a1.handOver({ add: ["bob"] });
  await a1.protect(["Secrets/"]);
  await o1.receive(a1.files());
  assert.deepEqual(observe(o1).people, ["admin", "bob"], "endorsed handover counts before endorser removal");
  assert.deepEqual(observe(o1).paths, ["Secrets/"], "endorsed protected rule counts before endorser removal");

  // o1 removes sole endorser a2
  await o1.remove(a2);

  // Post-removal acts by a1 (now unendorsed on o1)
  await a1.handOver({ add: ["carol"] });
  await a1.approve("after-endorser");
  await o1.receive(a1.files());

  assert.deepEqual(observe(o1).people, ["admin", "bob"], "live: prior endorsed appointment stays, post-removal appointment blocked");
  assert.deepEqual(observe(o1).paths, ["Secrets/"], "live: prior endorsed protected rule stays");
  assert.deepEqual(observe(o1).builds, [], "live: post-removal build blocked");

  await o1.restart();
  assert.deepEqual(observe(o1).people, ["admin", "bob"], "restart: prior endorsed appointment stays, post-removal appointment stays blocked");
  assert.deepEqual(observe(o1).paths, ["Secrets/"], "restart: prior endorsed protected rule stays");
  assert.deepEqual(observe(o1).builds, [], "restart: post-removal build stays blocked");
});

test("edge 7: offline shared erase by removed device unseen by removers stays blocked, while seen pre-removal erase stays erased", async t => {
  const net = new Net(7701);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const bob1 = await net.open(t, "bob", "Bob-1");
  const bob2 = await net.open(t, "bob", "Bob-2");
  const cy1 = await net.open(t, "cy", "Cy-1");
  const all = [admin1, bob1, bob2, cy1];
  await net.trustAll(all);

  await admin1.handOver({ add: ["bob"] });
  await cy1.comment("seen erase target", "comment:seen");
  await cy1.comment("must not be erased unseen", "comment:unseen");
  await net.syncAll(...all);

  // bob1 erases comment:seen while trusted, synced to all
  await bob1.erase("comment:seen");
  await net.syncAll(...all);
  assert.equal(admin1.inst.store.table(orbit.comment.comments).get("comment:seen"), undefined, "sanity: seen erase applied");

  const seenBefore = new Set(net.union(all).map(([n]) => n));
  const baseFiles = net.union(all);

  // bob1 goes offline and erases comment:unseen (UNSEEN by removers!)
  await bob1.erase("comment:unseen");
  const unseenEraseFiles = bob1.files().filter(([n]) => !seenBefore.has(n));
  assert.ok(unseenEraseFiles.length > 0, "sanity: offline erase produced files");

  // bob2 and admin1 remove bob1 WITHOUT seeing comment:unseen erase
  await bob2.remove(bob1);
  await admin1.remove(bob1);
  await net.syncAll(admin1, bob2, cy1);

  // Now bob1's unseen erase arrives on honest peers
  for (const peer of [admin1, bob2, cy1]) {
    await peer.receive(unseenEraseFiles);
    assert.equal(peer.inst.store.table(orbit.comment.comments).get("comment:seen"), undefined, peer.name + " (live): seen erase stays erased");
    assert.equal(peer.inst.store.table(orbit.comment.comments).get("comment:unseen")?.said.text, "must not be erased unseen", peer.name + " (live): unseen offline erase must not apply");
  }

  // Sleeping third device receiving all files in reverse order + restart
  const allFinal = net.union([admin1, bob1, bob2, cy1]);
  const dave = await net.open(t, "dave", "Dave-Reverse");
  await dave.receive(baseFiles);
  for (const p of all) await dave.trust(p);
  await dave.receive([...allFinal].reverse());
  await dave.restart();
  assert.equal(dave.inst.store.table(orbit.comment.comments).get("comment:seen"), undefined, "dave (reverse+restart): seen erase stays erased");
  assert.equal(dave.inst.store.table(orbit.comment.comments).get("comment:unseen")?.said.text, "must not be erased unseen", "dave (reverse+restart): unseen offline erase stays blocked");
});
