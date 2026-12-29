import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { accessModule, places } from "../../../src/contracts/access.ts";
import { comments } from "../../../src/contracts/comment.ts";
import { watchedFolders } from "../../../src/contracts/document.ts";
import { eraseNow } from "../../../src/contracts/erase.ts";
import { deletionLimit, guardModule } from "../../../src/contracts/guard.ts";
import {
  approvePluginBuild, approvedBuilds, beginTeam, guardGit, handOverMaintainers, keepErases, maintainerRoster,
  maintainers as maintainersPoint, protectedRules, teamGuardStatus, teamOrigin, updateProtectedPaths,
  type GuardGit, type Maintainers,
} from "../../../src/contracts/guard-team.ts";
import { identityModule, identityReads, removeDevice, trustDevice, type IdentityReads } from "../../../src/contracts/identity.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { Orbit, contract, implement, offer, updateSettings, type Keys, type Module } from "../../../src/kernel/index.ts";
import { TEAM_ROSTER_KEY } from "../../../src/modules/guard/authority.ts";
import { GUARD_PROTECTED_KEY } from "../../../src/modules/guard/old.ts";
import { device as thisDeviceOf, logKeys, type ThisDevice } from "../../../src/platform/host/device.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Disk, Time, hash, random, type File } from "../../kernel/store/disk.ts";

const records = contract({
  id: "records", collections: [tasks, comments],
  name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" },
});

const MODULES: readonly Module[] = [
  { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
  { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
  { of: records, load: async () => ({ default: implement(records, () => ({})) }) },
  { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
  { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
];

const sha20 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);

class Seat {
  readonly disk = new Disk();
  readonly local = new Disk();
  readonly secrets = projection();
  host!: ThisDevice;
  keys!: Keys;
  orbit!: Orbit;
  #stop?: AbortController;
  identity: IdentityReads | undefined;
  maint: Maintainers | undefined;
  readonly net: Net;
  readonly person: string;
  readonly name: string;

  constructor(net: Net, person: string, name: string) {
    this.net = net;
    this.person = person;
    this.name = name;
  }

  async boot(t: TestContext): Promise<this> {
    this.host = await thisDeviceOf(this.secrets, async () => {});
    this.keys = logKeys(this.host, this.person)!;
    this.net.seats.push(this);
    t.after(async () => { await this.close(); });
    await this.open();
    return this;
  }

  async open(): Promise<void> {
    const { host, keys } = this;
    this.orbit = await Orbit.open({
      disk: this.disk, local: this.local, clock: this.net.clock, device: { id: host.id }, keys,
      hash: async text => hash(text), privacy: { tell: () => {} },
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[this.net.pick(36)]).join(""),
    }, MODULES, {
      workspace: { kind: "team", name: "Orders" }, person: this.person,
      services: [...deviceServices(host, { name: this.name, form: "computer", called: this.person }), ...this.net.services()],
    });
    this.#stop = new AbortController();
    attachRole(this.orbit, this.#stop.signal);
    this.identity = undefined;
    this.maint = undefined;
    this.orbit.me.items(identityReads, ([item]) => { if (item?.code) this.identity = item.code; });
    this.orbit.me.items(maintainersPoint, ([item]) => { if (item?.code) this.maint = item.code; });
    await this.orbit.caughtUp();
    await this.orbit.part("access").start();
    await this.orbit.part("identity").start();
    await this.orbit.part("guard").start();
    await this.orbit.part("store").start();
    await this.orbit.still();
    await this.orbit.store.load(comments);
    await this.rest();
  }

  async rest(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await this.orbit.still();
      await new Promise(resolve => setImmediate(resolve));
    }
  }

  async close(): Promise<void> {
    const orbit = this.orbit;
    if (!orbit) return;
    this.#stop?.abort();
    this.orbit = undefined as never;
    try { await orbit.close(); } catch { /* already closed */ }
  }

  async restart(): Promise<void> {
    await this.close();
    await this.open();
  }

  key(): string { return this.host.key!; }
  id(): string { return this.host.id; }
  who(): string { return this.person; }
  files(): File[] { return [...this.disk.data].filter(([n]) => n.startsWith("log/") && n.endsWith(".jsonl")); }

  async receive(batch: readonly File[]): Promise<void> {
    for (const [n, raw] of batch) this.disk.data.set(n, raw);
    this.disk.notify();
    await this.rest();
  }

  async trust(other: Seat): Promise<void> {
    await this.orbit.me.call(trustDevice, { key: other.key(), ...(other.person !== this.person ? { person: other.person } : {}) }, { press: this.orbit.press() });
    await this.rest();
  }

  async remove(target: Seat): Promise<void> {
    await this.orbit.me.call(removeDevice, { key: target.key() }, { press: this.orbit.press() });
    await this.rest();
  }

  async handOver(input: { add?: string[]; remove?: string[]; successor?: string }): Promise<void> {
    await this.orbit.me.call(handOverMaintainers, input, { press: this.orbit.press() });
    await this.rest();
  }

  async protect(paths: readonly string[]): Promise<void> {
    await this.orbit.me.call(updateProtectedPaths, { paths: [...paths], allow: [], topLevel: true, gitHook: false }, { press: this.orbit.press() });
    await this.rest();
  }

  async approve(pluginId: string, assets: Record<string, string>): Promise<void> {
    await this.orbit.me.call(approvePluginBuild, { pluginId, assets }, { press: this.orbit.press() });
    await this.rest();
  }

  async setTeam(set: Readonly<Record<string, string | number | boolean | readonly string[] | null>>): Promise<void> {
    await this.orbit.me.call(updateSettings, { for: "team", set }, { press: this.orbit.press() });
    await this.rest();
  }

  async begin(folder: string): Promise<void> {
    await this.orbit.me.call(beginTeam, { folder }, { press: this.orbit.press() });
    await this.rest();
  }

  async rule(path: string): Promise<void> {
    await this.orbit.store.commit({ by: { person: this.person }, op: "access.set", via: "window", do: [
      this.orbit.store.table(places).change("place:" + path, { path, edits: "everyone" }, true),
    ] });
    await this.rest();
  }

  async comment(text: string, id: string): Promise<void> {
    await this.orbit.store.commit({ by: { person: this.person }, op: "comment.create", via: "window", do: [
      this.orbit.store.table(comments).change(id, { said: { text, names: [] } }, true),
    ] });
    await this.rest();
  }

  async erase(id: string): Promise<void> {
    await this.orbit.me.call(eraseNow, {
      scope: "shared", targets: [{ of: comments.id, key: id, revision: this.orbit.store.table(comments).revision(id) }],
    }, { press: this.orbit.press(), key: "erase-real-" + id });
    await this.rest();
  }

  async raw(op: string, changes: readonly Record<string, unknown>[]): Promise<void> {
    await this.orbit.store.commit({ by: { person: this.person }, op, via: "window", do: [...changes] as never });
    await this.rest();
  }

  acts(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const [, raw] of this.files()) for (const line of raw.split("\n")) {
      if (!line.startsWith("{")) continue;
      try { const parsed = JSON.parse(line) as Record<string, unknown>; if (typeof parsed.act === "string") out.push(parsed); } catch { /* seal line */ }
    }
    return out;
  }
}

class Net {
  readonly clock = new Time();
  readonly seats: Seat[] = [];
  readonly #pick: (limit: number) => number;
  readonly maintainers: readonly string[] | null;
  readonly mayBegin: boolean;

  constructor(seed: number, maintainers: readonly string[] | null, mayBegin = false) {
    this.#pick = random(seed);
    this.maintainers = maintainers;
    this.mayBegin = mayBegin;
  }

  pick(limit: number): number { return this.#pick(limit); }

  services(): ReturnType<typeof offer>[] {
    const out: ReturnType<typeof offer>[] = [];
    const maintainers = this.maintainers;
    if (maintainers) {
      const git: GuardGit = {
        replayMaintainers: async () => ({ verified: true, genesis: "a".repeat(40), maintainers: [...maintainers], diverged: false, terms: [] }),
        signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
        verifyTeamFile: async () => { throw new Error("unused"); },
        syncPreCommitHook: async () => { throw new Error("unused"); },
        checkBinaryAttributes: async () => [],
        sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
      };
      out.push(offer(guardGit, git));
    }
    if (this.mayBegin) out.push(offer(teamOrigin, { mayBegin: async () => true }));
    return out;
  }

  async open(t: TestContext, person: string, name: string): Promise<Seat> {
    return new Seat(this, person, name).boot(t);
  }

  async syncAll(...seats: Seat[]): Promise<void> {
    for (let round = 0; round < 2; round++) {
      const all = new Map<string, string>();
      for (const s of seats) for (const [n, raw] of s.files()) all.set(n, raw);
      const batch = [...all] as File[];
      for (const s of seats) await s.receive(batch);
    }
  }

  async trustAll(seats: readonly Seat[]): Promise<void> {
    for (const a of seats) for (const b of seats) if (a !== b) await a.trust(b);
  }

  union(seats: readonly Seat[]): Map<string, string> {
    const all = new Map<string, string>();
    for (const s of seats) for (const [n, raw] of s.files()) all.set(n, raw);
    return all;
  }
}

const PEOPLE = ["admin", "bob", "carol", "dave"] as const;

function observe(seat: Seat) {
  const me = seat.orbit.me;
  const roster = me.get(maintainerRoster, TEAM_ROSTER_KEY);
  const prot = me.get(protectedRules, GUARD_PROTECTED_KEY);
  return {
    administrator: seat.maint?.administrator() ?? null,
    people: [...(seat.maint?.people() ?? [])].sort(),
    maintains: Object.fromEntries(PEOPLE.map(p => [p, seat.maint?.maintains(p) ?? null])),
    paths: [...(prot?.paths ?? [])].sort(),
    allow: [...(prot?.allow ?? [])].sort(),
    builds: ["team-plugin", "later", "noise", "inflight"].filter(id => me.get(approvedBuilds, `plugin:${id}` as `plugin:${string}`) !== undefined),
    deletionLimit: me.setting(deletionLimit) ?? null,
    watched: me.setting(watchedFolders) ?? null,
    roster: roster
      ? { administrator: roster.administrator ?? null, members: [...roster.members].sort(), written: [...roster.written].sort(), source: roster.source ?? null }
      : null,
  };
}

function foldFiles(files: readonly File[]): File[] {
  const groups = new Map<string, string[]>();
  for (const [name, raw] of files) {
    const device = name.split("/")[1]!;
    const list = groups.get(device) ?? [];
    list.push(name);
    groups.set(device, list);
  }
  const out: File[] = [];
  for (const [device, names] of groups) {
    const byName = new Map(files.map(([n, raw]) => [n, raw] as const));
    const text = names.sort().map(n => byName.get(n)!).join("");
    out.push(["log/" + device + "/joined." + sha20(text) + ".jsonl", text]);
  }
  return out;
}

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let n = seed >>> 0;
  const next = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function unsignedFile(act: Record<string, unknown>, device: string, writer: string, num: string): File {
  const line = JSON.stringify(act) + "\n";
  const seal = JSON.stringify({ seal: "", of: 1, sum: sha20(line) }) + "\n";
  const body = line + seal;
  return ["log/" + device + "/" + writer + "-" + num + "-" + num + "." + sha20(body) + ".jsonl", body];
}

async function signedFile(act: Record<string, unknown>, keys: Keys, device: string, writer: string, num: string): Promise<File> {
  const line = JSON.stringify(act) + "\n";
  const sig = await keys.sign("orbit/log/1\n" + line);
  const seal = JSON.stringify({ seal: keys.id, of: 1, sum: sha20(line), sig }) + "\n";
  const body = line + seal;
  return ["log/" + device + "/" + writer + "-" + num + "-" + num + "." + sha20(body) + ".jsonl", body];
}

interface OrderMode {
  readonly name: string;
  readonly files: (history: readonly File[]) => File[];
  readonly then?: (history: readonly File[]) => File[];
  readonly restart?: boolean;
}

// ---- The exam table for arrival orders, restarts, folded history and a sleeping third device ----

const ORDER_MODES: readonly OrderMode[] = [
  { name: "in the causal order of the acts", files: h => [...h] },
  { name: "in the reverse order", files: h => [...h].reverse() },
  { name: "shuffled 1", files: h => shuffled(h, 11) },
  { name: "shuffled 2", files: h => shuffled(h, 29) },
  { name: "shuffled 3", files: h => shuffled(h, 47) },
  { name: "delivered twice", files: h => [...h, ...h] },
  { name: "followed by a restart", files: h => [...h], restart: true },
  { name: "with the history folded", files: h => foldFiles(h), restart: true },
  { name: "with the history folded beside the raw files", files: h => [...h, ...foldFiles(h)], restart: true },
  { name: "with the folded history arriving after the raw files", files: h => [...h], then: h => foldFiles(h), restart: true },
];

test("appoint, protect, build, team value, dismiss, post-dismissal acts and handover end the same on every device in every arrival order, twice, after a restart, on a sleeping third device and with folded history", async t => {
  const net = new Net(4101, ["admin"]);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const admin2 = await net.open(t, "admin", "Admin-2");
  const bob1 = await net.open(t, "bob", "Bob-1");
  const carol1 = await net.open(t, "carol", "Carol-1");
  const producers = [admin1, admin2, bob1, carol1];
  await net.syncAll(...producers);
  await net.trustAll(producers);
  await net.syncAll(...producers);

  const initial = [...net.union(producers)] as File[];
  const observers = new Map<string, Seat>();
  let n = 0;
  for (const mode of ORDER_MODES) {
    const observer = await net.open(t, "dave", "Dave-" + ++n);
    await observer.receive(initial);
    for (const p of producers) await observer.trust(p);
    observers.set(mode.name, observer);
  }

  const seen = new Set(initial.map(([name]) => name));
  const chronological: File[] = [];
  const record = (from: readonly Seat[]) => {
    const union = net.union(from);
    for (const [name, raw] of union) if (!seen.has(name)) { seen.add(name); chronological.push([name, raw]); }
  };

  await admin1.handOver({ add: ["bob"] });
  record([admin1]);
  await net.syncAll(...producers);
  record(producers);

  await bob1.protect(["Secrets/"]);
  record([bob1]);
  await net.syncAll(...producers);
  record(producers);

  await bob1.approve("team-plugin", { "main.js": "a".repeat(64), "manifest.json": "b".repeat(64) });
  record([bob1]);
  await net.syncAll(...producers);
  record(producers);

  await bob1.setTeam({ [deletionLimit.id]: 3 });
  record([bob1]);
  await net.syncAll(...producers);
  record(producers);

  await admin1.handOver({ remove: ["bob"] });
  record([admin1]);
  await net.syncAll(...producers);
  record(producers);

  const protectedRow = bob1.orbit.me.get(protectedRules, GUARD_PROTECTED_KEY)!;
  await bob1.raw(approvePluginBuild.id, [{
    in: approvedBuilds.id, id: "plugin:later", made: true, seen: [],
    set: { pluginId: "later", "assets/main.js": "b".repeat(64), source: "orbit" },
  }]);
  await bob1.raw(updateProtectedPaths.id, [{
    in: protectedRules.id, id: GUARD_PROTECTED_KEY, seen: [protectedRow.$.last.act],
    set: { "paths/Secrets/": null, "paths/Hacked/": true },
  }]);
  record([bob1]);
  await net.syncAll(...producers);
  record(producers);

  await admin1.handOver({ add: ["dave"], remove: ["admin"], successor: "dave" });
  record([admin1]);
  await net.syncAll(...producers);
  record(producers);

  const expected = {
    administrator: "dave",
    people: ["dave"],
    maintains: { admin: false, bob: false, carol: false, dave: true },
    paths: ["Secrets/"],
    allow: [],
    builds: ["team-plugin"],
    deletionLimit: 3,
    watched: [],
    roster: { administrator: "dave", members: ["dave"], written: ["dave"], source: "store" },
  };
  for (const p of producers) assert.deepEqual(observe(p), expected, "producer after causal production: " + p.name);

  for (const mode of ORDER_MODES) {
    const observer = observers.get(mode.name)!;
    await observer.receive(mode.files(chronological));
    if (mode.then) await observer.receive(mode.then(chronological));
    if (mode.restart) await observer.restart();
    assert.deepEqual(observe(observer), expected, "sleeping third device after " + mode.name);
  }

  for (const p of producers) {
    await p.receive(chronological);
    await p.restart();
    assert.deepEqual(observe(p), expected, "producer after restart: " + p.name);
  }
});

// ---- A device removed before or after its acts: what lies inside stays, what lies outside has none ----

test("an act a device made before it was removed keeps its effect, and an act it made afterwards has none in every arrival order and after a restart", async t => {
  const net = new Net(4201, ["admin"]);
  const admin1 = await net.open(t, "admin", "Admin-1");
  const admin2 = await net.open(t, "admin", "Admin-2");
  const bob1 = await net.open(t, "bob", "Bob-1");
  const bob2 = await net.open(t, "bob", "Bob-2");
  const carol1 = await net.open(t, "carol", "Carol-1");
  const all = [admin1, admin2, bob1, bob2, carol1];
  await net.syncAll(...all);
  await net.trustAll(all);
  await net.syncAll(...all);

  await admin1.handOver({ add: ["bob"] });
  await net.syncAll(...all);
  await bob1.protect(["Secrets/"]);
  await bob1.setTeam({ [deletionLimit.id]: 7 });
  await net.syncAll(...all);
  assert.deepEqual(observe(admin1).paths, ["Secrets/"]);
  assert.equal(observe(admin1).deletionLimit, 7);

  const before = [...net.union(all)] as File[];
  const seen = new Set(before.map(([name]) => name));
  const later: File[] = [];
  const record = (from: readonly Seat[]) => {
    const union = net.union(from);
    for (const [name, raw] of union) if (!seen.has(name)) { seen.add(name); later.push([name, raw]); }
  };

  for (const honest of [admin1, admin2, bob2, carol1]) await honest.remove(bob1);
  record(all);
  await net.syncAll(admin1, admin2, bob2, carol1);
  record([admin1, admin2, bob2, carol1]);
  assert.equal(admin1.identity?.vouches(bob1.key(), bob1.id(), "bob"), false, "bob1 is removed on the honest devices");

  await bob1.approve("inflight", { "main.js": "c".repeat(64), "manifest.json": "d".repeat(64) });
  await bob1.setTeam({ [deletionLimit.id]: 99 });
  record([bob1]);
  await bob1.raw(handOverMaintainers.id, [{
    in: maintainerRoster.id, id: TEAM_ROSTER_KEY, seen: [],
    set: { administrator: "mallory" },
  }]);
  record([bob1]);
  await net.syncAll(admin1, admin2, bob2, carol1);
  record([admin1, admin2, bob2, carol1]);

  const expectedPaths = ["Secrets/"];
  const expectedLimit = 7;
  for (const honest of [admin1, admin2, bob2, carol1]) {
    assert.deepEqual(observe(honest).paths, expectedPaths, "pre-removal protected rule stays on " + honest.name);
    assert.equal(observe(honest).deletionLimit, expectedLimit, "pre-removal team value stays on " + honest.name);
    assert.deepEqual(observe(honest).builds, [], "post-removal approval does not count on " + honest.name);
    assert.notEqual(observe(honest).administrator, "mallory", "post-removal handover does not count on " + honest.name);
  }

  const observer = await net.open(t, "dave", "Dave-1");
  await observer.receive([...net.union([admin1, admin2, bob2, carol1])] as File[]);
  for (const p of [admin1, admin2, bob2, carol1]) await observer.trust(p);
  await observer.receive([...net.union([bob1])] as File[]);
  assert.deepEqual(observe(observer).paths, expectedPaths, "a device that never confirmed Bob's old one reads its rule from the removal");
  assert.equal(observe(observer).deletionLimit, expectedLimit);
  assert.deepEqual(observe(observer).builds, []);

  const orders = [
    { name: "causal", files: [...later] },
    { name: "reverse", files: [...later].reverse() },
    { name: "shuffled", files: shuffled(later, 7) },
    { name: "folded", files: foldFiles(later) },
  ];
  for (const order of orders) {
    const extra = await net.open(t, "dave", "Dave-" + order.name);
    await extra.receive(before);
    for (const p of [admin1, admin2, bob1, bob2, carol1]) await extra.trust(p);
    await extra.receive(order.files);
    await extra.restart();
    assert.deepEqual(observe(extra).paths, expectedPaths, "sleeping third device after " + order.name + ": pre-removal rule stays");
    assert.equal(observe(extra).deletionLimit, expectedLimit, "sleeping third device after " + order.name + ": pre-removal value stays");
    assert.deepEqual(observe(extra).builds, [], "sleeping third device after " + order.name + ": post-removal act has none");
    assert.notEqual(observe(extra).administrator, "mallory", "sleeping third device after " + order.name + ": post-removal handover has none");
  }
  for (const p of [admin1, admin2, bob2, carol1]) {
    await p.restart();
    assert.deepEqual(observe(p).paths, expectedPaths, "after restart: pre-removal rule stays on " + p.name);
    assert.equal(observe(p).deletionLimit, expectedLimit, "after restart: pre-removal value stays on " + p.name);
    assert.deepEqual(observe(p).builds, [], "after restart: post-removal act has none on " + p.name);
  }
});

// ---- A removed administrator device tries a handover and keep-erases; its acts after the removal have none everywhere ----

test("a removed administrator device neither hands over nor writes keep-erases on any device, in any arrival order, after a restart; the roster it left before the removal stays", async t => {
  const net = new Net(4251, ["admin"]);
  const a1 = await net.open(t, "admin", "Admin-1");
  const a2 = await net.open(t, "admin", "Admin-2");
  const b1 = await net.open(t, "bob", "Bob-1");
  const c1 = await net.open(t, "carol", "Carol-1");
  const d1 = await net.open(t, "dave", "Dave-1");
  const all = [a1, a2, b1, c1, d1];
  await net.syncAll(...all);
  await net.trustAll(all);
  await net.syncAll(...all);

  await a1.handOver({ add: ["bob", "carol"] });
  await net.syncAll(...all);
  await c1.comment("secret", "comment:L");
  await net.syncAll(...all);
  await a2.erase("comment:L");
  await net.syncAll(...all);

  for (const honest of [a2, b1, c1, d1]) await honest.remove(a1);
  await net.syncAll(a2, b1, c1, d1);
  assert.equal(a2.identity?.vouches(a1.key(), a1.id(), "admin"), false, "a1 is removed on the honest devices");
  const known = new Set([...net.union([a2, b1, c1, d1]).keys()]);

  const roster = a1.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
  const current = [...roster.members].sort();
  const at = new Date(net.clock.now()).toISOString();
  await a1.raw(keepErases.id, [{
    in: maintainerRoster.id, id: TEAM_ROSTER_KEY, seen: [roster.$.last.act],
    set: { ["terms/erased:" + a1.id()]: { at, before: current, after: current, erased: [{ act: "dummyact0001.1", sum: "0".repeat(64) }] } },
  }]);
  await a1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  const fromA1 = a1.files().filter(([n]) => !known.has(n));
  assert.ok(fromA1.length >= 2, "the removed device wrote both a keep-erases and a handover act");

  await a2.receive(fromA1);
  await b1.receive([...fromA1].reverse());
  await c1.receive(foldFiles(fromA1));
  await d1.receive(shuffled(fromA1, 3));
  for (const honest of [a2, b1, c1, d1]) {
    assert.equal(observe(honest).administrator, "admin", "a removed administrator device cannot hand over on " + honest.name);
    assert.deepEqual(observe(honest).people, ["admin", "bob", "carol"], "the roster it left before the removal stays on " + honest.name);
    const row = honest.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
    assert.equal(row.terms?.["erased:" + a1.id()], undefined, "a removed device cannot write keep-erases on " + honest.name);
  }
  for (const honest of [a2, b1, c1, d1]) {
    await honest.restart();
    assert.equal(observe(honest).administrator, "admin", "after restart: a removed administrator device cannot hand over on " + honest.name);
    assert.deepEqual(observe(honest).people, ["admin", "bob", "carol"], "after restart: the roster stays on " + honest.name);
    const row = honest.orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
    assert.equal(row.terms?.["erased:" + a1.id()], undefined, "after restart: no keep-erases written by the removed device on " + honest.name);
  }
});

// ---- Ruling on #21752, put into the exam: endorsement, what a removal names, and waiting acts ----

test("ruling 1 and 3: a counted device of the same person endorses an unconfirmed device; the endorsement ends with its endorser and with the device being removed", async t => {
  const net = new Net(4301, ["admin"]);
  const a1 = await net.open(t, "admin", "Admin-1");
  const a2 = await net.open(t, "admin", "Admin-2");
  const o1 = await net.open(t, "carol", "Carol-1");
  const o2 = await net.open(t, "carol", "Carol-2");
  await net.syncAll(a1, a2, o1, o2);
  await a2.trust(a1);
  await net.syncAll(a1, a2, o1, o2);
  await o1.trust(a2);
  await o2.trust(a2);
  await net.syncAll(a1, a2, o1, o2);
  assert.equal(o1.identity?.vouches(a1.key(), a1.id(), "admin"), false, "O does not directly confirm A1");
  assert.equal(o1.identity?.vouches(a2.key(), a2.id(), "admin"), true, "O directly confirms A2");

  await a1.handOver({ add: ["bob"] });
  await o1.receive(a1.files());
  await o2.receive(a1.files());
  assert.deepEqual(observe(o1).people, ["admin", "bob"], "ruling 1: an endorsed device of the same person counts on O");
  assert.deepEqual(observe(o2).people, ["admin", "bob"], "ruling 1 holds on a second observer");

  await o1.remove(a2);
  assert.equal(o1.identity?.vouches(a2.key(), a2.id(), "admin"), false, "A2 is removed on O");
  await a1.handOver({ add: ["carol"] });
  await o1.receive(a1.files());
  assert.deepEqual(observe(o1).people, ["admin", "bob"], "ruling 3: the endorsement ends with its endorser");
  await o1.trust(a1);
  await a1.handOver({ add: ["dave"] });
  await o1.receive(a1.files());
  assert.deepEqual(observe(o1).people, ["admin", "bob", "carol", "dave"], "direct confirmation lets the device count again");

  await o2.remove(a1);
  await a1.handOver({ add: ["erin"] });
  await o2.receive(a1.files());
  assert.deepEqual(observe(o2).people, ["admin", "bob"], "ruling 1: a removed device is not endorsed by a stale card");
});

test("ruling 2: a removal names what the remover had seen; what lies inside keeps its effect, what lies outside has none in any order", async t => {
  const net = new Net(4401, ["admin"]);
  const a1 = await net.open(t, "admin", "Admin-1");
  const a2 = await net.open(t, "admin", "Admin-2");
  const b1 = await net.open(t, "bob", "Bob-1");
  const all = [a1, a2, b1];
  await net.syncAll(...all);
  await net.trustAll(all);
  await net.syncAll(...all);

  await a1.protect(["Secrets/"]);
  await net.syncAll(...all);
  const seen = new Set([...net.union(all).keys()]);
  const later: File[] = [];
  const record = (from: readonly Seat[]) => {
    const union = net.union(from);
    for (const [name, raw] of union) if (!seen.has(name)) { seen.add(name); later.push([name, raw]); }
  };

  await a1.approve("inflight", { "main.js": "c".repeat(64), "manifest.json": "d".repeat(64) });
  record([a1]);

  for (const honest of [a2, b1]) await honest.remove(a1);
  record(all);
  await net.syncAll(a2, b1);
  record([a2, b1]);

  await a1.setTeam({ [deletionLimit.id]: 99 });
  await a1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  record([a1]);
  await net.syncAll(a2, b1);
  record([a2, b1]);

  for (const honest of [a2, b1]) {
    assert.deepEqual(observe(honest).paths, ["Secrets/"], "what lies inside keeps its effect on " + honest.name);
    assert.deepEqual(observe(honest).builds, [], "what lies outside the removal has none on " + honest.name);
    assert.equal(observe(honest).administrator, "admin", "a post-removal handover has none on " + honest.name);
    assert.notEqual(observe(honest).deletionLimit, 99, "a post-removal team value has none on " + honest.name);
  }

  for (const order of [
    { name: "causal", files: [...later] },
    { name: "reverse", files: [...later].reverse() },
    { name: "folded", files: foldFiles(later) },
  ]) {
    const observer = await net.open(t, "carol", "Carol-" + order.name);
    await observer.receive([...net.union([a2, b1])] as File[]);
    for (const p of all) await observer.trust(p);
    await observer.receive(order.files);
    await observer.restart();
    assert.deepEqual(observe(observer).paths, ["Secrets/"], "sleeping third device after " + order.name + ": inside keeps its effect");
    assert.deepEqual(observe(observer).builds, [], "sleeping third device after " + order.name + ": out-of-frontier act has none");
    assert.equal(observe(observer).administrator, "admin", "sleeping third device after " + order.name + ": post-removal handover has none");
  }
});

test("ruling 4: an act neither confirmed nor endorsed has no effect and is shown as waiting; the person can confirm it on a device that counts", async t => {
  const net = new Net(4501, ["admin"]);
  const a1 = await net.open(t, "admin", "Admin-1");
  const a2 = await net.open(t, "admin", "Admin-2");
  const o1 = await net.open(t, "carol", "Carol-1");
  await net.syncAll(a1, a2, o1);
  await o1.trust(a2);
  await net.syncAll(a1, a2, o1);

  await a1.handOver({ add: ["bob"] });
  await o1.receive(a1.files());
  assert.deepEqual(observe(o1).people, ["admin"], "no effect on O: A1 is neither confirmed nor endorsed there");
  const status = await o1.orbit.me.call(teamGuardStatus, {});
  assert.ok((status.out.refusedWrites ?? []).some(entry => entry.author === "admin"), "the act is shown as waiting, not thrown away");

  await a2.trust(a1);
  await net.syncAll(a1, a2, o1);
  await o1.receive(a2.files());
  assert.deepEqual(observe(o1).people, ["admin", "bob"], "after the person confirms A1 on a counted device, the waiting act counts on O");
});

// ---- Foreign files: unsigned, wrongly signed, and reused IDs must change nothing ----

test("unsigned and foreign files, including ones that reuse the ID of a pinned act, never change a signed act's effect and never depend on arrival order or a restart", async t => {
  const net = new Net(4601, ["admin"]);
  const admin = await net.open(t, "admin", "Admin-1");
  const bob = await net.open(t, "bob", "Bob-1");
  const carol = await net.open(t, "carol", "Carol-1");
  const all = [admin, bob, carol];
  await net.syncAll(...all);
  await net.trustAll(all);
  await net.syncAll(...all);

  await admin.handOver({ add: ["bob"] });
  await net.syncAll(...all);
  await bob.protect(["Secrets/"]);
  await net.syncAll(...all);
  const bobAct = bob.acts().find(act => act.op === updateProtectedPaths.id && (act.by as { person?: string })?.person === "bob")!;
  assert.ok(typeof bobAct.act === "string");
  const [writer, num] = (bobAct.act as string).split(".") as [string, string];
  const actId = bobAct.act as string;

  await admin.handOver({ remove: ["bob"] });
  await net.syncAll(...all);
  assert.deepEqual(observe(admin).paths, ["Secrets/"], "bob's pinned rule holds before the foreign files arrive");
  const base = [...net.union(all)] as File[];
  const extra = [...base] as File[];
  const record = (file: File) => { if (!extra.some(([n]) => n === file[0])) extra.push(file); };

  const at = "2026-01-01T00:00:00.000Z";
  const approveAct = (id: string, device: string, person: string) => ({
    v: 1, act: id, n: 999, at, device, by: { person }, via: "window", op: approvePluginBuild.id,
    do: [{ in: approvedBuilds.id, id: "plugin:noise", made: true, seen: [],
      set: { pluginId: "noise", "assets/main.js": "2".repeat(64), source: "orbit" } }],
  });

  const cases = [
    {
      name: "unsigned file reusing the pinned act ID in another collection",
      file: unsignedFile(approveAct(actId, "rogue-dev", "gh-nobody"), "rogue-dev", writer, num),
    },
    {
      name: "unsigned file reusing the pinned act ID in the same collection",
      file: unsignedFile({
        v: 1, act: actId, n: 999, at, device: "rogue-dev", by: { person: "gh-nobody" }, via: "window", op: updateProtectedPaths.id,
        do: [{ in: protectedRules.id, id: GUARD_PROTECTED_KEY, seen: [bobAct.act as string], set: { "paths/Secrets/": null } }],
      }, "rogue-dev", writer, num),
    },
    {
      name: "file signed by another device reusing the pinned act ID",
      file: await signedFile(approveAct(actId, carol.id(), "carol"), carol.keys, carol.id(), writer, num),
    },
    {
      name: "unsigned file with a new ID that changes a protected rule and approves a build",
      file: unsignedFile({
        v: 1, act: "rogueact0001.1", n: 1, at, device: "rogue-dev", by: { person: "gh-nobody" }, via: "window", op: approvePluginBuild.id,
        do: [
          { in: approvedBuilds.id, id: "plugin:noise", made: true, seen: [], set: { pluginId: "noise", "assets/main.js": "3".repeat(64), source: "orbit" } },
          { in: protectedRules.id, id: GUARD_PROTECTED_KEY, seen: [], set: { "paths/Secrets/": null, "paths/Hacked/": true } },
        ],
      }, "rogue-dev", "rogueact0001", "1"),
    },
    {
      name: "a faithful twin of the pinned act under another file name",
      file: await signedFile(bobAct, bob.keys, bob.id(), "twin00000001", "1"),
    },
  ];

  const expected = { ...observe(admin), builds: [] as string[] };
  for (const one of cases) {
    const before = [...base] as File[];
    const history = [...base, one.file];
    for (const order of [
      { name: "causal", files: history },
      { name: "reverse", files: [...history].reverse() },
      { name: "first", files: [one.file, ...base] },
      { name: "folded", files: foldFiles(history) },
    ]) {
      const observer = await net.open(t, "dave", "Dave-" + cases.indexOf(one) + "-" + order.name);
      await observer.receive(before);
      for (const p of all) await observer.trust(p);
      await observer.receive(order.files);
      await observer.restart();
      assert.deepEqual(observe(observer).paths, ["Secrets/"], one.name + " after " + order.name + ": protected rule stays");
      assert.deepEqual(observe(observer).builds, [], one.name + " after " + order.name + ": no build approved");
    }
  }
  for (const one of cases.slice(0, 4)) {
    await admin.receive([one.file]);
    await admin.restart();
    assert.deepEqual(observe(admin).paths, ["Secrets/"], one.name + ": alice restarts with the rule intact");
    assert.deepEqual(observe(admin).builds, [], one.name + ": alice restarts with no build approved");
  }
});

// ---- Starting points: a founder alone with one device; a device removed before any other existed ----

test("a founder alone with one device stays administrator through a repeated begin, a restart, a folded history, and removing an old device", async t => {
  const net = new Net(4701, null, true);
  const admin = await net.open(t, "admin", "Admin-1");
  await admin.begin("Diary");
  assert.equal(observe(admin).administrator, "admin");
  assert.deepEqual(observe(admin).people, ["admin"]);

  const history = [...net.union([admin])] as File[];
  await admin.receive(history);
  await admin.restart();
  assert.equal(observe(admin).administrator, "admin", "after a repeated begin and a restart");
  assert.deepEqual(observe(admin).people, ["admin"]);

  for (const [n] of admin.files()) admin.disk.data.delete(n);
  await admin.receive(foldFiles(history));
  await admin.restart();
  assert.equal(observe(admin).administrator, "admin", "after the history is folded and the device restarts");

  const second = await net.open(t, "admin", "Admin-2");
  await second.receive(history);
  await second.trust(admin);
  await admin.receive(second.files());
  await admin.trust(second);
  await net.syncAll(admin, second);
  assert.equal(observe(second).administrator, "admin", "a second device of the founder sees the founder as administrator");

  await second.remove(admin);
  await net.syncAll(second);
  assert.equal(observe(second).administrator, "admin", "removing the old device does not lock the person out");
  assert.deepEqual(observe(second).people, ["admin"]);
  assert.equal(second.maint?.maintains("admin"), true);
});

test("the same acts in any order, in any portions and with restarts in between give the same roster, rules and values everywhere", async t => {
  const net = new Net(4901, ["admin"]);
  const seats: Seat[] = [];
  for (const [person, name] of [["admin", "Admin-1"], ["admin", "Admin-2"], ["bob", "Bob-1"], ["bob", "Bob-2"], ["carol", "Carol-1"]] as const) seats.push(await net.open(t, person, name));
  const [admin1, admin2, bob1, bob2, carol1] = seats as [Seat, Seat, Seat, Seat, Seat];
  await net.syncAll(...seats);
  await net.trustAll(seats);
  await net.syncAll(...seats);
  const start = [...net.union(seats)] as File[], known = new Set(start.map(([name]) => name));

  await admin1.handOver({ add: ["bob"] });
  await net.syncAll(...seats);
  await bob1.protect(["Secrets/"]);
  await bob1.setTeam({ [deletionLimit.id]: 7 });
  await net.syncAll(...seats);
  const pinned = bob1.acts().find(act => act.op === updateProtectedPaths.id)!;
  await admin2.remove(admin1);
  await bob2.remove(bob1);
  await admin1.handOver({ add: ["mallory"], remove: ["admin"], successor: "mallory" });
  await bob1.approve("inflight", { "main.js": "c".repeat(64), "manifest.json": "d".repeat(64) });
  await net.syncAll(admin2, bob2, carol1);
  await admin2.handOver({ add: ["carol"], remove: ["bob"] });
  await net.syncAll(admin2, bob2, carol1);
  await carol1.approve("team-plugin", { "main.js": "a".repeat(64), "manifest.json": "b".repeat(64) });
  await bob2.setTeam({ [deletionLimit.id]: 99 }).catch(() => {});
  const [writer, num] = String(pinned.act).split(".") as [string, string];
  const foreign = [
    unsignedFile({ ...pinned, n: 1, device: "roguedev", by: { person: "nobody" } }, "roguedev", writer, num),
    unsignedFile({ ...pinned, do: [{ in: maintainerRoster.id, id: TEAM_ROSTER_KEY, seen: ["zzzzzzzzzzzz.1"], set: { administrator: "nobody" } }] }, "roguedev", writer, num),
  ];
  const later = [...[...net.union(seats)].filter(([name]) => !known.has(name)), ...foreign] as File[];
  const expected = { administrator: "admin", people: ["admin", "carol"], paths: ["Secrets/"], builds: ["team-plugin"], deletionLimit: 7 };
  const read = (seat: Seat) => { const { administrator, people, paths, builds, deletionLimit } = observe(seat); return { administrator, people, paths, builds, deletionLimit }; };

  await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(async seed => {
    const seat = await net.open(t, "dave", "Dave-" + seed), pick = random(seed * 31), files = shuffled(later, seed);
    await seat.receive(start);
    for (const other of seats) await seat.trust(other);
    while (files.length) {
      await seat.receive(files.splice(0, 1 + pick(5)));
      if (!pick(3)) await seat.restart();
    }
    assert.deepEqual(read(seat), expected, "live, seed " + seed);
    await seat.restart();
    assert.deepEqual(read(seat), expected, "after a restart, seed " + seed);
  }));
  for (const seat of [admin2, bob2, carol1]) {
    await seat.receive(shuffled(later, 9));
    assert.deepEqual(read(seat), expected, seat.name);
    await seat.restart();
    assert.deepEqual(read(seat), expected, seat.name + " after a restart");
  }
});

test("what a removed device wrote before its removal but sent too late counts once its person confirms it on a device that counts", async t => {
  const net = new Net(4902, ["admin"]);
  const admin1 = await net.open(t, "admin", "Admin-1"), admin2 = await net.open(t, "admin", "Admin-2"), carol1 = await net.open(t, "carol", "Carol-1");
  await net.syncAll(admin1, admin2, carol1);
  await net.trustAll([admin1, admin2, carol1]);
  await net.syncAll(admin1, admin2, carol1);
  await admin1.protect(["Secrets/"]);
  await admin2.remove(admin1);
  await net.syncAll(admin1, admin2, carol1);
  for (const seat of [admin2, carol1]) assert.deepEqual(observe(seat).paths, [], seat.name + " waits");
  await admin2.orbit.me.call(removeDevice, { key: admin1.key(), late: true }, { press: admin2.orbit.press() });
  await admin2.rest();
  await admin1.approve("inflight", { "main.js": "c".repeat(64), "manifest.json": "d".repeat(64) });
  await net.syncAll(admin1, admin2, carol1);
  for (const seat of [admin2, carol1]) {
    assert.deepEqual(observe(seat).paths, ["Secrets/"], seat.name + " takes what was confirmed");
    assert.deepEqual(observe(seat).builds, [], seat.name + " takes nothing written since");
  }
});

test("what a maintainer wrote in a folder rule while in charge keeps her authority after she leaves, on every device; what she writes then has none", async t => {
  const net = new Net(4903, ["admin"]);
  const admin1 = await net.open(t, "admin", "Admin-1"), bob1 = await net.open(t, "bob", "Bob-1"), carol1 = await net.open(t, "carol", "Carol-1"), all = [admin1, bob1, carol1];
  await net.syncAll(...all);
  await net.trustAll(all);
  await net.syncAll(...all);
  await bob1.rule("early");
  await net.syncAll(...all);
  await admin1.handOver({ add: ["bob"] });
  await net.syncAll(...all);
  await bob1.rule("while");
  await net.syncAll(...all);
  await admin1.handOver({ remove: ["bob"] });
  await net.syncAll(...all);
  await bob1.rule("after");
  await net.syncAll(...all);
  const read = (seat: Seat) => ["early", "while", "after"].map(name => seat.maint!.maintained(seat.orbit.me.wrote(places, ("place:" + name) as never, "edits")!) === true);
  for (const seat of all) {
    assert.deepEqual(read(seat), [false, true, false], seat.name);
    await seat.restart();
    assert.deepEqual(read(seat), [false, true, false], seat.name + " after a restart");
  }
});

test("of two removals of one device the owner's word comes first, two of her own must both have seen an act, and she can confirm it late on each", async t => {
  const net = new Net(5001, ["admin"]);
  const a1 = await net.open(t, "admin", "A1"), a2 = await net.open(t, "admin", "A2"), a3 = await net.open(t, "admin", "A3"), c1 = await net.open(t, "carol", "C1"), all = [a1, a2, a3, c1];
  await net.syncAll(...all);
  await net.trustAll(all);
  await net.syncAll(...all);
  const counts = (...seats: Seat[]) => seats.map(seat => observe(seat).paths.length === 1);
  const confirm = async (seat: Seat) => {
    await seat.orbit.me.call(removeDevice, { key: a1.key(), late: true }, { press: seat.orbit.press() });
    await seat.rest();
    await net.syncAll(a2, a3, c1);
  };
  await c1.remove(a1);
  await a1.protect(["Secrets/"]);
  await c1.receive(a1.files());
  assert.deepEqual(counts(c1), [false], "Carol removed it before the act came");
  await a2.receive(a1.files());
  await a2.remove(a1);
  await c1.receive(a2.files());
  assert.deepEqual(counts(a2, c1), [true, true], "the owner had seen it, and her word comes first");
  await a3.remove(a1);
  await net.syncAll(a2, a3, c1);
  assert.deepEqual(counts(a2, a3, c1), [false, false, false], "her other device had not");
  await a3.receive(a1.files());
  await confirm(a2);
  assert.deepEqual(counts(a2, a3, c1), [false, false, false], "one confirmation speaks for one device");
  await confirm(a3);
  assert.deepEqual(counts(a2, a3, c1), [true, true, true]);
  await c1.restart();
  assert.deepEqual(counts(c1), [true]);
});
