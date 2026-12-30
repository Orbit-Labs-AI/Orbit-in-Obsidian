import { isCreditedTo } from "../../../src/shared/record-credit.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test, type TestContext } from "node:test";

const root = resolve(import.meta.dirname, "../../..");
const imp = <M = any>(rel: string): Promise<M> => import(pathToFileURL(resolve(root, rel)).href);

const orbit = {
  access: await imp("src/contracts/access.ts"),
  review: await imp("src/contracts/review.ts"),
  decision: await imp("src/contracts/decision.ts"),
  comment: await imp("src/contracts/comment.ts"),
  message: await imp("src/contracts/message.ts"),
  task: await imp("src/contracts/task.ts"),
  lifecycle: await imp("src/contracts/lifecycle.ts"),
  agent: await imp("src/contracts/agent.ts"),
  model: await imp("src/contracts/model.ts"),
  forge: await imp("src/contracts/forge-act.ts"),
  forgePublish: await imp("src/contracts/forge-publish.ts"),
  guardTeam: await imp("src/contracts/guard-team.ts"),
  guard: await imp("src/contracts/guard.ts"),
  identity: await imp("src/contracts/identity.ts"),
  identityTeam: await imp("src/contracts/identity-team.ts"),
  maintainers: await imp("src/contracts/maintainers.ts"),
  kernel: await imp("src/kernel/index.ts"),
  own: await imp("src/kernel/own.ts"),
  deviceHost: await imp("src/platform/host/device.ts"),
  kernelHost: await imp("src/platform/host/kernel.ts"),
  roleHost: await imp("src/platform/host/role.ts"),
  storageHost: await imp("src/platform/host/storage.ts"),
  diskMod: await imp("test/kernel/store/disk.ts"),
};

const sha20 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 20);
const VERSION = "a".repeat(64);
const AT = "2026-06-06T06:06:06.000Z";
type LogFile = [string, string];

const extra = [
  orbit.comment.comments, orbit.message.messages, orbit.message.acknowledgements, orbit.message.replyWaits,
  orbit.task.tasks, orbit.review.reviews, orbit.decision.decisions, orbit.lifecycle.moves,
  orbit.agent.requests, orbit.model.choices, orbit.forge.attempts, orbit.forgePublish.publications,
];
const RECORDS = { collections: extra, name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" } };

class Seat {
  readonly disk = new orbit.diskMod.Disk();
  readonly local = new orbit.diskMod.Disk();
  readonly secrets = orbit.storageHost.projection();
  host: any; keys: any; inst: any;
  #stop?: AbortController;
  idApi: any; maintApi: any;
  readonly net: Net; readonly person: string; readonly name: string;
  constructor(net: Net, person: string, name: string) { this.net = net; this.person = person; this.name = name; }
  async boot(t: TestContext): Promise<this> {
    this.host = await orbit.deviceHost.device(this.secrets, async () => {});
    this.keys = orbit.deviceHost.logKeys(this.host, this.person)!;
    t.after(async () => { await this.close(); });
    await this.open();
    return this;
  }
  async open(): Promise<void> {
    const records = orbit.kernel.contract({ id: "records", ...RECORDS });
    const mods = [
      { of: orbit.access.accessModule, load: () => imp("src/modules/access/index.ts") },
      { of: orbit.identity.identityModule, load: () => imp("src/modules/identity/index.ts") },
      { of: records, load: async () => ({ default: orbit.kernel.implement(records, () => ({})) }) },
      { of: orbit.guard.guardModule, load: () => imp("src/modules/guard/index.ts") },
    ];
    this.inst = await orbit.kernel.Orbit.open({
      disk: this.disk, local: this.local, clock: this.net.clock, device: { id: this.host.id }, keys: this.keys,
      hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} },
      random: (len: number) => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[this.net.pick(36)]).join(""),
    }, mods, {
      workspace: { kind: "team", name: "ExamTeam" }, person: this.person,
      services: [...orbit.kernelHost.deviceServices(this.host, { name: this.name, form: "computer", called: this.person }), this.net.gitService()],
    });
    this.#stop = new AbortController();
    orbit.roleHost.attachRole(this.inst, this.#stop.signal);
    this.inst.me.items(orbit.identity.identityReads, ([item]: any[]) => { if (item?.code) this.idApi = item.code; });
    this.inst.me.items(orbit.maintainers.maintainers, ([item]: any[]) => { if (item?.code) this.maintApi = item.code; });
    await this.inst.caughtUp();
    await this.inst.part("access").start();
    await this.inst.part("identity").start();
    await this.inst.part("guard").start();
    await this.inst.still();
    await this.rest();
  }
  async rest(): Promise<void> {
    for (let i = 0; i < 6; i++) { await this.inst.still(); await new Promise(r => setImmediate(r)); }
  }
  async close(): Promise<void> {
    this.#stop?.abort();
    if (!this.inst) return;
    const inst = this.inst; this.inst = undefined;
    try { await inst.close(); } catch { /* closed */ }
  }
  key(): string { return this.host.key!; }
  id(): string { return this.host.id; }
  files(): LogFile[] { return [...this.disk.data].filter(([n]: LogFile) => n.startsWith("log/") && n.endsWith(".jsonl")); }
  async receive(batch: readonly LogFile[]): Promise<void> {
    for (const [n, raw] of batch) this.disk.data.set(n, raw);
    this.disk.notify(); await this.rest();
  }
  async trust(other: Seat): Promise<void> {
    await this.inst.me.call(orbit.identity.trustDevice, { key: other.key(), ...(other.person !== this.person ? { person: other.person } : {}) }, { press: this.inst.press() });
    await this.rest();
  }
  async load(): Promise<void> {
    for (const of of [orbit.own.settings, orbit.access.places, orbit.identityTeam.people, orbit.identityTeam.groups,
      orbit.guardTeam.protectedRules, orbit.guardTeam.approvedBuilds, ...extra]) {
      try { await this.inst.store.load(of); } catch { /* not declared */ }
    }
  }
  table(of: any) { return this.inst.store.table(of); }
  async commit(of: any, id: string, set: any, op = "test.write"): Promise<any> {
    const act = await this.inst.store.commit({ by: { person: this.person }, op, via: "window", do: [this.table(of).change(id, set, true)] });
    await this.rest();
    return act;
  }
}

class Net {
  readonly clock = new orbit.diskMod.Time();
  readonly #pick: (n: number) => number;
  constructor(seed: number) { this.#pick = orbit.diskMod.random(seed); }
  pick(n: number): number { return this.#pick(n); }
  gitService() {
    return orbit.kernel.offer(orbit.guardTeam.guardGit, {
      replayMaintainers: async () => ({ verified: true, genesis: "a".repeat(40), maintainers: ["admin"], diverged: false, terms: [] }),
      signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    });
  }
  open(t: TestContext, person: string, name: string) { return new Seat(this, person, name).boot(t); }
  union(seats: readonly Seat[]): LogFile[] {
    const m = new Map<string, string>();
    for (const s of seats) for (const [n, r] of s.files()) m.set(n, r);
    return [...m];
  }
  async syncAll(...seats: Seat[]) {
    for (let r = 0; r < 2; r++) { const b = this.union(seats); for (const s of seats) await s.receive(b); }
  }
  async trustAll(...seats: Seat[]) {
    await this.syncAll(...seats);
    for (const a of seats) for (const b of seats) if (a !== b) await a.trust(b);
    await this.syncAll(...seats);
  }
}

/** Builds an UNSIGNED log file in Bob's device folder: no seal.sig, attacker has no key. */
function forgedFile(seat: Seat, act: any, change: any): LogFile {
  const one = JSON.stringify({ ...act, do: [change] });
  const body = one + "\n" + JSON.stringify({ seal: "", of: 1, sum: sha20(one + "\n") }) + "\n";
  return ["log/" + seat.id() + "/" + act.act.split(".")[0] + "-" + act.n + "-" + act.n + "." + sha20(body) + ".jsonl", body];
}

async function signedFile(seat: Seat, act: any, change: any): Promise<LogFile> {
  const line = JSON.stringify({ ...act, do: [change] }) + "\n";
  const sum = sha20(line);
  const sig = await seat.keys.sign("orbit/log/1\n" + line);
  const body = line + JSON.stringify({ seal: seat.keys.id, of: 1, sum, sig }) + "\n";
  return ["log/" + seat.id() + "/" + act.act.split(".")[0] + "-" + act.n + "-" + act.n + "." + sha20(body) + ".jsonl", body];
}

async function team(t: TestContext, seed: number) {
  const net = new Net(seed);
  const admin = await net.open(t, "admin", "Admin-1");
  const bob = await net.open(t, "bob", "Bob-1");
  const carol = await net.open(t, "carol", "Carol-1");
  const all = [admin, bob, carol];
  await net.trustAll(...all);
  for (const s of all) await s.load();
  await net.syncAll(...all);
  return { net, admin, bob, carol, all };
}

const stampOfAct = (a: any) => ({ act: a.act, n: a.n, at: a.at, device: a.device, by: a.by });

async function multiForged(seat: Seat, acts: { act: any; change: any }[]): Promise<LogFile> {
  const body = acts.map(({ act, change }) => JSON.stringify({ ...act, do: [change] }) + "\n").join("");
  const sealed = body + JSON.stringify({ seal: "", of: acts.length, sum: sha20(body) }) + "\n";
  const first = acts[0]!.act;
  return ["log/" + seat.id() + "/" + first.act.split(".")[0] + "-" + first.n + "-" + first.n + "." + sha20(sealed) + ".jsonl", sealed];
}

test("unsigned approval, ballot, outcome, archiving and member name have no effect; signed have; a comment in the same unsigned file arrives", async t => {
  const { net, bob, carol } = await team(t, 6201);
  const request = { id: "r1", round: 1, kind: "submit", version: VERSION, versionAt: 1000, note: "", by: "carol", agent: null, at: AT };
  const review = await bob.commit(orbit.review.reviews, "review:r1", { "requests/r1": request, "asked/bob": true, enough: "one" });
  const decision = await bob.commit(orbit.decision.decisions, "d:1", { question: "Which?", options: [{ id: "o1", words: "A" }, { id: "o2", words: "B" }], asked: AT });
  const person = await bob.commit(orbit.identityTeam.people, "bob", { name: "Bobby" });
  await net.syncAll(bob, carol);
  assert.equal(carol.inst.me.get(orbit.decision.decisions, "d:1")?.question, "Which?");

  const run = decision.act.split(".")[0], n = decision.n + 200;
  const base = { v: 1, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "test.write" } as any;
  const decisionDef = { id: "d1", round: 1, kind: "approve", version: VERSION, versionAt: 1000, reason: "", by: "bob", at: AT, supersedes: [] };
  const f = await multiForged(bob, [
    { act: { ...base, act: run + "." + n, n }, change: { in: orbit.review.reviews.id, id: "review:r1", seen: [], set: { "decisions/d1": decisionDef } } },
    { act: { ...base, act: run + "." + (n + 1), n: n + 1 }, change: { in: orbit.decision.decisions.id, id: "d:1", seen: [], set: { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] } } },
    { act: { ...base, act: run + "." + (n + 2), n: n + 2 }, change: { in: orbit.decision.decisions.id, id: "d:2", made: true, seen: [], set: { question: "Which?", options: [], asked: AT, outcome: { tie: false, preparedBy: { agent: null }, options: ["o1"], chosen: ["A"], wording: "w1" }, archived: true } } },
    { act: { ...base, act: run + "." + (n + 3), n: n + 3 }, change: { in: orbit.identityTeam.people.id, id: "bob", seen: [], set: { name: "Forged" } } },
    { act: { ...base, act: run + "." + (n + 4), n: n + 4, op: "comment.create" }, change: { in: orbit.comment.comments.id, id: "c:forged-with-approval", made: true, seen: [], set: { said: { text: "still arrives", names: [] } } } },
  ]);
  await carol.receive([f]);
  assert.equal((carol.inst.me.get(orbit.review.reviews, "review:r1") as any)?.decisions?.["d1"] ?? null, null, "unsigned approval has no effect");
  assert.equal((carol.inst.me.get(orbit.decision.decisions, "d:1") as any)?.ballots?.bob ?? null, null, "unsigned ballot has no effect");
  assert.equal(carol.inst.me.get(orbit.decision.decisions, "d:2"), undefined, "unsigned outcome has no effect");
  assert.equal(carol.inst.me.get(orbit.identityTeam.people, "bob")?.name, "Bobby", "unsigned rename has no effect");
  assert.equal(carol.inst.me.get(orbit.comment.comments, "c:forged-with-approval")?.said.text, "still arrives", "separate comment act in the same file still arrives");

  const s = await signedFile(bob, { ...base, act: run + "." + (n + 10), n: n + 10 }, { in: orbit.review.reviews.id, id: "review:r1", seen: [], set: { "decisions/d-signed": { ...decisionDef, id: "d-signed" } } });
  await carol.receive([s]);
  assert.ok((carol.inst.me.get(orbit.review.reviews, "review:r1")?.decisions ?? []).some((d: any) => d.id === "d-signed"), "signed approval counts");
});

test("signed with the forger's own key whose card claims Bob's device has no effect", async t => {
  const { net, bob, carol } = await team(t, 6202);
  const forger = await net.open(t, "bob", "Forger");
  await forger.load();
  const card = { n: 1, key: forger.key(), device: bob.id(), person: "bob", name: "Bob's Mac", form: "computer", called: "bob", agents: [], knows: [], gone: [] };
  const line = JSON.stringify(card);
  const sig = await forger.host.sign("identity", line);
  await forger.inst.store.load(orbit.identity.devices);
  await forger.commit(orbit.identity.devices, forger.key(), { line, signature: sig.signature });
  const decision = await bob.commit(orbit.decision.decisions, "d:claim", { question: "Which?", options: [{ id: "o1", words: "A" }], asked: AT });
  await net.syncAll(bob, carol, forger);
  const act = { ...stampOfAct({ ...decision, act: decision.act.replace(/\.\d+$/, ".9" + decision.n), n: decision.n + 900 }), v: 1, via: "window", op: "decision.vote" };
  const change = { in: orbit.decision.decisions.id, id: "d:claim", seen: [], set: { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] } };
  const body = JSON.stringify({ ...act, do: [change] }) + "\n";
  const seal = await forger.keys.sign("orbit/log/1\n" + body);
  const sealed = body + JSON.stringify({ seal: forger.key(), of: 1, sum: sha20(body), sig: seal }) + "\n";
  await carol.receive([["log/" + bob.id() + "/" + act.act.split(".")[0] + "-" + act.n + "-" + act.n + "." + sha20(sealed) + ".jsonl", sealed]]);
  assert.equal((carol.inst.me.get(orbit.decision.decisions, "d:claim") as any)?.ballots?.bob ?? null, null, "forger key claiming Bob's device does not count");
});

test("an act before the card or before the yes waits; after the yes it counts without restart and after restart; after removal old counts stay and new do not", async t => {
  const { net, admin, bob, carol, all } = await team(t, 6203);
  const bob2 = await net.open(t, "bob", "Bob-2");
  await bob2.load();
  await net.syncAll(admin, bob, carol, bob2);
  const decision = await bob.commit(orbit.decision.decisions, "d:late", { question: "Which?", options: [{ id: "o1", words: "A" }], asked: AT });
  await net.syncAll(admin, bob, carol, bob2);
  const before = await bob2.inst.me.get(orbit.decision.decisions, "d:late");
  const past = carol.inst.me.past ? (carol.inst.me as any).past({ most: 200 }) : null;
  await bob2.commit(orbit.decision.decisions, "d:late", { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] });
  await net.syncAll(admin, bob, carol, bob2);
  assert.equal((carol.inst.me.get(orbit.decision.decisions, "d:late") as any)?.ballots?.bob ?? null, null, "nothing before the yes");
  await carol.trust(bob2);
  await net.syncAll(admin, bob, carol, bob2);
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:late")?.ballots?.bob?.[0]?.options, ["o1"], "counts after the yes without restart");
  assert.equal((carol.inst as any).store.unconfirmed().length, 0, "nothing is listed as unconfirmed once it counts");

  await carol.close(); await carol.open(); await carol.load();
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:late")?.ballots?.bob?.[0]?.options, ["o1"], "counts after restart");

  await bob.inst.me.call(orbit.identity.removeDevice, { key: bob2.key() }, { press: bob.inst.press() });
  await net.syncAll(admin, bob, carol, bob2);
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:late")?.ballots?.bob?.[0]?.options, ["o1"], "what counted stays after removal");
  await bob2.commit(orbit.decision.decisions, "d:late", { "ballots/bob": [{ at: "2026-07-07T07:07:07.000Z", wording: "w1", options: ["o2"], labels: [] }] });
  await net.syncAll(admin, bob, carol, bob2);
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:late")?.ballots?.bob?.[0]?.options, ["o1"], "what it writes later does not count");
});

test("a vote written by a confirmed device that a later removal did not see leaves the table and is listed as unconfirmed", async t => {
  const { net, admin, bob, carol } = await team(t, 6208);
  const bob2 = await net.open(t, "bob", "Bob-2");
  await bob2.load();
  await net.syncAll(admin, bob, carol, bob2);
  await bob.commit(orbit.decision.decisions, "d:late-removed", { question: "Which?", options: [{ id: "o1", words: "A" }], asked: AT });
  await net.syncAll(admin, bob, carol, bob2);
  await carol.trust(bob2);
  await net.syncAll(admin, bob, carol, bob2);
  const vote = await bob2.commit(orbit.decision.decisions, "d:late-removed", { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] });
  await carol.receive(bob2.files());
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:late-removed")?.ballots?.bob?.[0]?.options, ["o1"], "counts while the device counts");
  await bob.inst.me.call(orbit.identity.removeDevice, { key: bob2.key() }, { press: bob.inst.press() });
  await net.syncAll(admin, bob, carol);
  for (let turn = 0; turn < 40; turn += 1) {
    if ((carol.inst.me.get(orbit.decision.decisions, "d:late-removed") as any)?.ballots?.bob == null) break;
    await carol.rest();
  }
  assert.equal((carol.inst.me.get(orbit.decision.decisions, "d:late-removed") as any)?.ballots?.bob ?? null, null, "the vote leaves the table when a removal that did not see it arrives");
  assert.equal(carol.inst.me.get(orbit.decision.decisions, "d:late-removed")?.question, "Which?", "the rest of the decision stays");
  const held = (carol.inst as any).store.unconfirmed().filter((one: any) => one.act.act === vote.act);
  assert.equal(held.length, 1, "the dropped vote is listed, not dropped in silence");
});

test("a forged file with the ID of Bob's true act arriving first does not hide it; the true act counts in either order", async t => {
  const { net, bob, carol } = await team(t, 6204);
  await bob.commit(orbit.decision.decisions, "d:dup", { question: "Which?", options: [{ id: "o1", words: "A" }, { id: "o2", words: "B" }], asked: AT });
  await net.syncAll(bob, carol);
  const trueAct = await bob.commit(orbit.decision.decisions, "d:dup", { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] });
  const [trueFile] = bob.files().filter(([name, raw]) => raw.includes(trueAct.act) && raw.includes('"sig"'));
  const forgedChange = { in: orbit.decision.decisions.id, id: "d:dup", seen: trueAct.do[0]!.seen, set: { "ballots/bob": [{ at: AT, wording: "w1", options: ["o2"], labels: [] }] } };
  const forged = forgedFile(bob, { v: 1, act: trueAct.act, n: trueAct.n, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "decision.vote" }, forgedChange);
  await carol.close(); await carol.open(); await carol.load();
  await carol.receive([forged]);
  assert.equal((carol.inst.me.get(orbit.decision.decisions, "d:dup") as any)?.ballots?.bob ?? null, null, "forged alone gives nothing");
  await carol.receive([trueFile!]);
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:dup")?.ballots?.bob?.[0]?.options, ["o1"], "true act counts after forged copy");

  await bob.commit(orbit.decision.decisions, "d:dup2", { question: "Which?", options: [{ id: "o1", words: "A" }, { id: "o2", words: "B" }], asked: AT });
  await net.syncAll(bob, carol);
  const trueAct2 = await bob.commit(orbit.decision.decisions, "d:dup2", { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] });
  await net.syncAll(bob, carol);
  const [trueFile2] = bob.files().filter(([name, raw]) => raw.includes(trueAct2.act) && raw.includes('"sig"'));
  const forged2 = forgedFile(bob, { v: 1, act: trueAct2.act, n: trueAct2.n, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "decision.vote" }, { ...forgedChange, id: "d:dup2" });
  await carol.receive([forged2]);
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:dup2")?.ballots?.bob?.[0]?.options, ["o1"], "true act stays when a forged copy arrives after it");
});

test("an unsigned twin in an earlier file does not hide a waiting signed vote across a restart, nor a confirmed vote on image reload", async t => {
  const { net, admin, bob, carol } = await team(t, 6209);
  await bob.commit(orbit.decision.decisions, "d:find-all-wait", { question: "Which?", options: [{ id: "o1", words: "A" }, { id: "o2", words: "B" }], asked: AT });
  const bob2 = await net.open(t, "bob", "Bob-2");
  await bob2.load();
  await net.syncAll(admin, bob, carol, bob2);
  const waiting = await bob2.commit(orbit.decision.decisions, "d:find-all-wait", { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] });
  const [waitingFile] = bob2.files().filter(([, raw]) => raw.includes(waiting.act) && raw.includes('"sig"'));
  const forgedWaiting = forgedFile(bob2, { v: 1, act: waiting.act, n: waiting.n, at: AT, device: bob2.id(), by: { person: "bob" }, via: "window", op: "decision.vote" },
    { in: orbit.decision.decisions.id, id: "d:find-all-wait", seen: waiting.do[0]!.seen, set: { "ballots/bob": [{ at: AT, wording: "w1", options: ["o2"], labels: [] }] } });
  await carol.receive([forgedWaiting]);
  await carol.receive([waitingFile!]);
  await carol.close(); await carol.open(); await carol.load();
  await carol.trust(bob2);
  for (let turn = 0; turn < 40; turn += 1) {
    if (carol.inst.me.get(orbit.decision.decisions, "d:find-all-wait")?.ballots?.bob?.[0]?.options?.[0] === "o1") break;
    await carol.rest();
  }
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:find-all-wait")?.ballots?.bob?.[0]?.options, ["o1"], "the waiting signed vote survives a forged earlier file and a restart");

  await bob.commit(orbit.decision.decisions, "d:find-all-tail", { question: "Which?", options: [{ id: "o1", words: "A" }, { id: "o2", words: "B" }], asked: AT });
  await net.syncAll(bob, carol);
  await carol.inst.store.saveNow();
  await carol.inst.store.unload(orbit.decision.decisions);
  const vote = await bob.commit(orbit.decision.decisions, "d:find-all-tail", { "ballots/bob": [{ at: AT, wording: "w1", options: ["o1"], labels: [] }] });
  const [voteFile] = bob.files().filter(([, raw]) => raw.includes(vote.act) && raw.includes('"sig"'));
  const forgedVote = forgedFile(bob, { v: 1, act: vote.act, n: vote.n, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "decision.vote" },
    { in: orbit.decision.decisions.id, id: "d:find-all-tail", seen: vote.do[0]!.seen, set: { "ballots/bob": [{ at: AT, wording: "w1", options: ["o2"], labels: [] }] } });
  await carol.receive([forgedVote]);
  await carol.receive([voteFile!]);
  await carol.inst.store.load(orbit.decision.decisions);
  await carol.rest();
  assert.deepEqual(carol.inst.me.get(orbit.decision.decisions, "d:find-all-tail")?.ballots?.bob?.[0]?.options, ["o1"], "the confirmed vote survives a forged earlier file on image-tail reload");
});

test("an unsigned decision act with a task change leaves the task and activity alone until proven once; a task change in the same act waits", async t => {
  const { net, bob, carol } = await team(t, 6205);
  const decision = await bob.commit(orbit.decision.decisions, "d:steps", { question: "Which?", options: [{ id: "o1", words: "A" }], asked: AT });
  await net.syncAll(bob, carol);
  const task = await bob.commit(orbit.task.tasks, "t:1", { title: "Wait for it", status: "todo" });
  await net.syncAll(bob, carol);
  const n = decision.n + 10;
  const forged = await multiForged(bob, [
    { act: { v: 1, act: decision.act.split(".")[0] + "." + n, n, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "decision.conclude" },
      change: { in: orbit.decision.decisions.id, id: "d:steps", seen: [], set: { outcome: { tie: false, preparedBy: { agent: null }, options: ["o1"], chosen: ["A"], wording: "w1" } } } },
    { act: { v: 1, act: decision.act.split(".")[0] + "." + (n + 1), n: n + 1, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "decision.conclude" },
      change: { in: orbit.task.tasks.id, id: "t:1", seen: [], set: { status: "doing" } } },
  ]);
  await carol.receive([forged]);
  assert.equal(carol.inst.me.get(orbit.task.tasks, "t:1")?.status, "todo", "unsigned task step does not happen");
  const page = await (carol.inst.me as any).past({ most: 100 });
  const shown = page.acts.filter((one: any) => one.act.do.some((c: any) => c.id === "d:steps" || c.id === "t:1"));
  assert.equal(shown.some((one: any) => one.act.act === decision.act.split(".")[0] + "." + n), false, "no activity line while unproven");

  const signed = await signedFile(bob, { v: 1, act: decision.act.split(".")[0] + "." + (n + 5), n: n + 5, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "decision.conclude" },
    { in: orbit.decision.decisions.id, id: "d:steps", seen: [], set: { outcome: { tie: false, preparedBy: { agent: null }, options: ["o1"], chosen: ["A"], wording: "w1" } } });
  await carol.receive([signed]);
  const after = await (carol.inst.me as any).past({ most: 100 });
  assert.equal(after.acts.filter((one: any) => one.act.act === decision.act.split(".")[0] + "." + (n + 5)).length, 1, "once proven appears once in activity");
});

test("a device that cannot sign refuses writes to the proven collections with what to do", async t => {
  const disk = new orbit.diskMod.Disk(), local = new orbit.diskMod.Disk();
  const net = new Net(6207);
  const records = orbit.kernel.contract({ id: "records", ...RECORDS, collections: [...RECORDS.collections, orbit.identityTeam.people] });
  const inst = await orbit.kernel.Orbit.open({
    disk, local, clock: net.clock, device: { id: "deadbeefdeadbeef", key: null }, hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} },
    random: (len: number) => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[net.pick(36)]).join(""),
  }, [{ of: records, load: async () => ({ default: orbit.kernel.implement(records, () => ({})) }) }], { workspace: { kind: "team", name: "ExamTeam" }, person: "ann" });
  t.after(() => inst.close());
  await inst.caughtUp();
  await inst.store.load(orbit.decision.decisions);
  await inst.store.load(orbit.identityTeam.people);
  await inst.store.load(orbit.review.reviews);
  for (const col of [orbit.review.reviews, orbit.decision.decisions, orbit.identityTeam.people]) {
    const table = inst.store.table(col);
    assert.throws(() => inst.store.commit({ by: { person: "ann" }, op: "test.write", via: "window", do: [table.change("x", { name: "x" }, true)] }),
      (error: any) => error.code === "not-allowed" && /cannot sign|无法签名/.test(JSON.stringify(error)));
  }
});


test("core-181: unsigned comment/message/task forgery (and self-device forgery) stays readable but is unproven with null author", async t => {
  const { net, bob, carol } = await team(t, 6301);
  const real = await bob.commit(orbit.comment.comments, "c:real", { said: { text: "Real Bob comment", names: [] } }, "comment.create");
  await net.syncAll(bob, carol);
  const realRow = carol.inst.me.get(orbit.comment.comments, "c:real")!;
  assert.equal(carol.idApi.proof(realRow.$.made).state, "proven");
  assert.equal(carol.idApi.proof(realRow.$.made).person, "bob");
  assert.equal(carol.idApi.author(realRow.$.made), "bob");
  assert.equal(carol.idApi.byline(realRow.$.made).person, "bob");

  // Forged unsigned comment in Bob's folder reusing an act number that Bob has used (and forged message + task).
  const run = real.act.split(".")[0], n = real.n;
  const baseBob = { v: 1, at: AT, device: bob.id(), by: { person: "bob" }, via: "window" };
  const forgedBob = await multiForged(bob, [
    { act: { ...baseBob, act: "forgedcomment1.1", n, op: "comment.create" }, change: { in: orbit.comment.comments.id, id: "c:forged", made: true, seen: [], set: { said: { text: "Forged Bob words", names: [] } } } },
    { act: { ...baseBob, act: "forgedmessage1.1", n: n + 1, op: "message.send" }, change: { in: orbit.message.messages.id, id: "m:forged", made: true, seen: [], set: { title: "Forged notice", body: "Fake" } } },
    { act: { ...baseBob, act: "forgedtask0001.1", n: n + 2, op: "task.create" }, change: { in: orbit.task.tasks.id, id: "t:forged", made: true, seen: [], set: { title: "Forged task", status: "todo" } } },
  ]);
  // Forged unsigned comment claiming Carol's OWN device and Carol's person.
  const forgedSelf = forgedFile(carol, { v: 1, act: "forgedself0001.1", n: 99, at: AT, device: carol.id(), by: { person: "carol" }, via: "window", op: "comment.create" },
    { in: orbit.comment.comments.id, id: "c:forged-self", made: true, seen: [], set: { said: { text: "Forged Carol words", names: [] } } });
  await carol.receive([forgedBob, forgedSelf]);

  for (const [col, id, expectedText] of [
    [orbit.comment.comments, "c:forged", "Forged Bob words"],
    [orbit.comment.comments, "c:forged-self", "Forged Carol words"],
  ] as const) {
    const row = carol.inst.me.get(col, id)!;
    assert.equal(row.said.text, expectedText, "unproven words are kept readable");
    const pf = carol.idApi.proof(row.$.made);
    assert.equal(pf.state, "unproven");
    assert.equal(pf.why, "unsigned");
    assert.equal(pf.person, null);
    assert.equal(carol.idApi.author(row.$.made), null);
    const byline = carol.idApi.byline(row.$.made);
    assert.equal(byline.person, null);
    assert.equal(byline.you, false);
  }
  const msgRow = carol.inst.me.get(orbit.message.messages, "m:forged")!;
  assert.equal(msgRow.title, "Forged notice");
  assert.equal(carol.idApi.proof(msgRow.$.made).state, "unproven");
  assert.equal(carol.idApi.author(msgRow.$.made), null);
  const taskRow = carol.inst.me.get(orbit.task.tasks, "t:forged")!;
  assert.equal(taskRow.title, "Forged task");
  assert.equal(carol.idApi.proof(taskRow.$.made).state, "unproven");
  assert.equal(carol.idApi.author(taskRow.$.made), null);
});

test("core-181: unknown new device flips immediately to proven on confirm; wrong clocks and post-removal cuts work", async t => {
  const { net, bob, carol } = await team(t, 6302);
  const bob2 = await net.open(t, "bob", "Bob-Phone");
  await bob2.load();
  const cNew = await bob2.commit(orbit.comment.comments, "c:new-dev", { said: { text: "From new phone", names: [] } }, "comment.create");
  await net.syncAll(bob, carol, bob2);

  const before = carol.inst.me.get(orbit.comment.comments, "c:new-dev")!;
  assert.equal(before.said.text, "From new phone");
  const pBefore = carol.idApi.proof(before.$.made);
  assert.equal(pBefore.state, "unknown");
  assert.equal(pBefore.why, "device");
  assert.equal(pBefore.signer, bob2.key());
  assert.equal(carol.idApi.author(before.$.made), null);

  // Confirm Bob-Phone -> flips immediately without re-reading any log file.
  await carol.trust(bob2);
  const pAfter = carol.idApi.proof(before.$.made);
  assert.equal(pAfter.state, "proven");
  assert.equal(pAfter.person, "bob");
  assert.equal(carol.idApi.author(before.$.made), "bob");

  // Wrong clocks (2019 and 2035) stay proven.
  const f2019 = await signedFile(bob2, { v: 1, act: "clockpast00001.1", n: cNew.n + 5, at: "2019-01-01T00:00:00.000Z", device: bob2.id(), by: { person: "bob" }, via: "window", op: "comment.create" },
    { in: orbit.comment.comments.id, id: "c:2019", made: true, seen: [], set: { said: { text: "Past clock", names: [] } } });
  const f2035 = await signedFile(bob2, { v: 1, act: "clockfutr00001.1", n: cNew.n + 6, at: "2035-12-31T23:59:59.000Z", device: bob2.id(), by: { person: "bob" }, via: "window", op: "comment.create" },
    { in: orbit.comment.comments.id, id: "c:2035", made: true, seen: [], set: { said: { text: "Future clock", names: [] } } });
  await carol.receive([f2019, f2035]);
  assert.equal(carol.idApi.proof(carol.inst.me.get(orbit.comment.comments, "c:2019")!.$.made).state, "proven");
  assert.equal(carol.idApi.proof(carol.inst.me.get(orbit.comment.comments, "c:2035")!.$.made).state, "proven");

  // Remove bob2 on carol: earlier acts stay proven (covered by until.acts), later act is unproven/removed.
  await carol.inst.me.call(orbit.identity.removeDevice, { key: bob2.key() }, { press: carol.inst.press() });
  await carol.rest();
  assert.equal(carol.idApi.proof(before.$.made).state, "proven", "pre-removal act stays proven");
  const afterRemoval = await bob2.commit(orbit.comment.comments, "c:post-rm", { said: { text: "After removal", names: [] } }, "comment.create");
  assert.ok(afterRemoval);
  await net.syncAll(carol, bob2);
  const postRow = carol.inst.me.get(orbit.comment.comments, "c:post-rm")!;
  assert.equal(postRow.said.text, "After removal");
  assert.equal(carol.idApi.proof(postRow.$.made).state, "unproven");
  assert.equal(carol.idApi.proof(postRow.$.made).why, "removed");
  assert.equal(carol.idApi.author(postRow.$.made), null);
});

test("core-181: fresh unknown key impersonating a confirmed device returns mismatch, not unknown/device", async t => {
  const { net, bob, carol } = await team(t, 6303);
  const imposter = await net.open(t, "bob", "Imposter");
  await imposter.load();
  // Imposter does NOT publish a card, just signs an act claiming Bob's confirmed device ID.
  const spoofAct = { v: 1, act: "spoofdevice001.1", n: 50, at: AT, device: bob.id(), by: { person: "bob" }, via: "window", op: "comment.create" };
  const line = JSON.stringify({ ...spoofAct, do: [{ in: orbit.comment.comments.id, id: "c:spoof", made: true, seen: [], set: { said: { text: "Spoofed", names: [] } } }] }) + "\n";
  const sig = await imposter.keys.sign("orbit/log/1\n" + line);
  const body = line + JSON.stringify({ seal: imposter.key(), of: 1, sum: sha20(line), sig }) + "\n";
  await carol.receive([["log/" + bob.id() + "/spoofdevice001-1-1." + sha20(body) + ".jsonl", body]]);
  const row = carol.inst.me.get(orbit.comment.comments, "c:spoof")!;
  const pf = carol.idApi.proof(row.$.made);
  assert.equal(pf.state, "unproven");
  assert.equal(pf.why, "mismatch");
  assert.equal(carol.idApi.author(row.$.made), null);
});

test("core-181: proven agent acts keep agent+owner credit while unproven agent acts credit neither colleague nor agent", async t => {
  const { net, bob, carol } = await team(t, 6304);
  await bob.inst.store.commit({
    by: { person: "bob", agent: { id: "alphaino" } }, op: "comment.create", via: "agent",
    do: [bob.table(orbit.comment.comments).change("c:agent-ok", { said: { text: "Agent real", names: [] } }, true)],
  });
  await net.syncAll(bob, carol);
  const okRow = carol.inst.me.get(orbit.comment.comments, "c:agent-ok")!;
  assert.equal(carol.idApi.proof(okRow.$.made).state, "proven");
  assert.equal(carol.idApi.author(okRow.$.made), "bob");
  const okByline = carol.idApi.byline(okRow.$.made);
  assert.equal(okByline.person, "bob");
  assert.equal(okByline.agent?.name, "AlphainO");

  const forgedAgent = forgedFile(bob, { v: 1, act: "forgedagent001.1", n: 40, at: AT, device: bob.id(), by: { person: "bob", agent: { id: "alphaino" } }, via: "agent", op: "comment.create" },
    { in: orbit.comment.comments.id, id: "c:agent-bad", made: true, seen: [], set: { said: { text: "Agent forged", names: [] } } });
  await carol.receive([forgedAgent]);
  const badRow = carol.inst.me.get(orbit.comment.comments, "c:agent-bad")!;
  assert.equal(carol.idApi.proof(badRow.$.made).state, "unproven");
  assert.equal(carol.idApi.author(badRow.$.made), null);
  const badByline = carol.idApi.byline(badRow.$.made);
  assert.equal(badByline.person, null);
  assert.equal(badByline.you, false);
  assert.equal(badByline.agent?.mine, false);
});

test("core-181: signed old import resolves as why=old (no warning sign), while forged unsigned old resolves as why=unsigned", async t => {
  const { net, bob, carol } = await team(t, 6305);
  const { needsUnprovenSign } = await imp("src/shared/record-proof.ts");
  await bob.inst.store.commit({
    by: { person: "bob" }, op: "comment.import", via: "module",
    do: [{
      in: orbit.comment.comments.id, id: "c:old-signed", made: true, seen: [],
      old: { from: "team:dev23", place: "Notes/a.md", sum: sha20("old-signed"), by: { person: "gh-alice" }, at: AT },
      set: { said: { text: "Migrated note", names: [] } },
    }],
  });
  await net.syncAll(bob, carol);
  const oldSigned = carol.inst.me.get(orbit.comment.comments, "c:old-signed")!;
  const pfSigned = carol.idApi.proof(oldSigned.$.made);
  assert.equal(pfSigned.state, "unproven");
  assert.equal(pfSigned.why, "old");
  assert.equal(pfSigned.person, null);
  assert.equal(needsUnprovenSign(pfSigned), false);

  const forgedOld = forgedFile(bob, { v: 1, act: "forgedold00001.1", n: 80, at: AT, device: bob.id(), by: { person: "bob" }, via: "module", op: "comment.import" }, {
    in: orbit.comment.comments.id, id: "c:old-forged", made: true, seen: [],
    old: { from: "team:dev23", place: "Notes/a.md", sum: sha20("old-forged"), by: { person: "gh-alice" }, at: AT },
    set: { said: { text: "Forged old", names: [] } },
  });
  await carol.receive([forgedOld]);
  const oldForged = carol.inst.me.get(orbit.comment.comments, "c:old-forged")!;
  const pfForged = carol.idApi.proof(oldForged.$.made);
  assert.equal(pfForged.state, "unproven");
  assert.equal(pfForged.why, "unsigned");
  assert.equal(needsUnprovenSign(pfForged), true);
});

test("core-181: solo unsigned vault founded into team marks pre-team records before-team (survives tidy) and rejects later unsigned acts with same solo group", async t => {
  const { needsUnprovenSign } = await imp("src/shared/record-proof.ts");
  const net = new Net(6306);
  const soloDisk = new orbit.diskMod.Disk();
  const soloLocal = new orbit.diskMod.Disk();
  const soloSecrets = orbit.storageHost.projection();
  const records = orbit.kernel.contract({ id: "records", ...RECORDS });
  const mods = [
    { of: orbit.access.accessModule, load: () => imp("src/modules/access/index.ts") },
    { of: orbit.identity.identityModule, load: () => imp("src/modules/identity/index.ts") },
    { of: records, load: async () => ({ default: orbit.kernel.implement(records, () => ({})) }) },
    { of: orbit.guard.guardModule, load: () => imp("src/modules/guard/index.ts") },
  ];
  // 1. Live alone in an unsigned solo vault with a task and a comment on the same device that becomes founder.
  const founderHost = await orbit.deviceHost.device(soloSecrets, async () => {});
  const founderKeys = orbit.deviceHost.logKeys(founderHost, "admin")!;
  const soloHost = { id: founderHost.id, key: null as null, sign: async () => { throw new Error("unsigned"); }, renew: async () => {} };
  const soloOrbit = await orbit.kernel.Orbit.open({
    disk: soloDisk, local: soloLocal, clock: net.clock, device: { id: soloHost.id, key: null },
    hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} },
    random: (len: number) => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[net.pick(36)]).join(""),
  }, mods, {
    workspace: { kind: "solo", name: "MyVault" }, person: "me",
    services: [...orbit.kernelHost.deviceServices(soloHost, { name: "Founder Mac", form: "computer", called: "Alice" })],
  });
  await soloOrbit.caughtUp();
  await soloOrbit.store.load(orbit.task.tasks);
  await soloOrbit.store.load(orbit.comment.comments);
  const soloTaskAct = await soloOrbit.store.commit({
    by: { person: "me" }, op: "task.create", via: "window",
    do: [soloOrbit.store.table(orbit.task.tasks).change("t:solo1", { title: "Solo task", status: "todo" }, true)],
  });
  const soloCommentAct = await soloOrbit.store.commit({
    by: { person: "me" }, op: "comment.create", via: "window",
    do: [soloOrbit.store.table(orbit.comment.comments).change("c:solo1", { said: { text: "Solo comment", names: [] } }, true)],
  });
  const soloGroup = "a".repeat(24);
  assert.ok(soloTaskAct.act);
  await soloOrbit.store.saveNow();
  await soloOrbit.close();

  // Fold the solo unsigned files into a joined.<hash>.jsonl to verify seal.sum survives Log.#tidy().
  const soloFiles = [...soloDisk.data.entries()].filter(([n]) => n.startsWith("log/") && n.endsWith(".jsonl"));
  const joinedBody = soloFiles.map(([, raw]) => raw).join("");
  const joinedName = `log/${soloHost.id}/joined.${sha20(joinedBody)}.jsonl`;
  for (const [n] of soloFiles) soloDisk.data.delete(n);
  soloDisk.data.set(joinedName, joinedBody);

  // 2. Founder opens the same vault as a team with keys and runs beginTeam (becomes administrator).
  const founderOrbit = await orbit.kernel.Orbit.open({
    disk: soloDisk, local: soloLocal, clock: net.clock, device: { id: founderHost.id }, keys: founderKeys,
    hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} },
    random: (len: number) => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[net.pick(36)]).join(""),
  }, mods, {
    workspace: { kind: "team", name: "FoundedTeam" }, person: "admin",
    services: [
      ...orbit.kernelHost.deviceServices(founderHost, { name: "Founder Mac", form: "computer", called: "Alice" }),
      orbit.kernel.offer(orbit.guardTeam.teamOrigin, { mayBegin: async () => true }),
      orbit.kernel.offer(orbit.guardTeam.guardGit, {
        replayMaintainers: async () => ({ verified: false, genesis: null, maintainers: [], diverged: false, terms: [] }),
        signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
        verifyTeamFile: async () => { throw new Error("unused"); },
        syncPreCommitHook: async () => { throw new Error("unused"); },
        checkBinaryAttributes: async () => [],
        sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
      }),
    ],
  });
  t.after(() => founderOrbit.close());
  let founderId: any;
  founderOrbit.me.items(orbit.identity.identityReads, ([item]: any[]) => { if (item?.code) founderId = item.code; });
  await founderOrbit.caughtUp();
  await founderOrbit.part("access").start();
  await founderOrbit.part("identity").start();
  await founderOrbit.part("guard").start();
  await founderOrbit.store.load(orbit.task.tasks);
  await founderOrbit.store.load(orbit.comment.comments);
  await founderOrbit.me.call(orbit.guardTeam.beginTeam, { folder: "" }, { press: founderOrbit.press() });
  for (let i = 0; i < 12; i++) { await founderOrbit.still(); await new Promise(r => setImmediate(r)); }

  // Founder sees her pre-team records as proven (why: "before-team") and author() === "admin" (can edit!).
  const fTask = founderOrbit.me.get(orbit.task.tasks, "t:solo1")!;
  const fComment = founderOrbit.me.get(orbit.comment.comments, "c:solo1")!;
  const fProof = founderId.proof(fComment.$.made);
  assert.equal(fProof.state, "proven");
  assert.equal(fProof.why, "before-team");
  assert.equal(fProof.person, "admin");
  assert.equal(needsUnprovenSign(fProof), false);
  assert.equal(founderId.author(fComment.$.made), "admin");
  assert.equal(founderId.author(fTask.$.made), "admin");
  assert.equal(founderId.byline(fComment.$.made).you, true);

  // 3. Second person Bob joins, syncs, and confirms Founder's device -> sees them as Founder's proven before-team records.
  const bob = await net.open(t, "bob", "Bob-1");
  await bob.load();
  const founderFiles = [...soloDisk.data.entries()].filter(([n]) => n.startsWith("log/") && n.endsWith(".jsonl"));
  await bob.receive(founderFiles);
  await bob.inst.me.call(orbit.identity.trustDevice, { key: founderHost.key!, person: "admin" }, { press: bob.inst.press() });
  await bob.rest();

  const bComment = bob.inst.me.get(orbit.comment.comments, "c:solo1")!;
  const bProof = bob.idApi.proof(bComment.$.made);
  assert.equal(bProof.state, "proven");
  assert.equal(bProof.why, "before-team");
  assert.equal(bProof.person, "admin");
  assert.equal(needsUnprovenSign(bProof), false);
  assert.equal(bob.idApi.author(bComment.$.made), "admin");
  assert.equal(bob.idApi.byline(bComment.$.made).person, "admin");
  for (const [reader, made, identity] of [["Founder", fComment.$.made, founderId], ["Bob", bComment.$.made, bob.idApi]] as const) {
    assert.equal(made.by.person, "me");
    for (const [person, his] of [["me", true], ["admin", true], ["bob", false]] as const) {
      assert.equal(isCreditedTo(made, { person }, { workspace: "team", identity }), his, reader + " asks for " + person);
    }
  }

  // 4. Later unsigned act arriving with the SAME soloGroup (and founder's solo device) is UNPROVEN!
  const lateAct = {
    v: 1, act: "latesologrp001.1", n: soloCommentAct.n + 50, at: AT, device: soloHost.id,
    by: { person: "me" }, via: "window", op: "comment.create", solo: soloGroup,
    do: [{ in: orbit.comment.comments.id, id: "c:late-forged", made: true, seen: [], set: { said: { text: "Sneaky post-founding", names: [] } } }],
  };
  const lateLine = JSON.stringify(lateAct) + "\n";
  const lateBody = lateLine + JSON.stringify({ seal: "", of: 1, sum: sha20(lateLine) }) + "\n";
  const lateFile: LogFile = [`log/${soloHost.id}/latesologrp001-1-1.${sha20(lateBody)}.jsonl`, lateBody];
  soloDisk.data.set(lateFile[0], lateFile[1]);
  soloDisk.notify();
  for (let i = 0; i < 8; i++) { await founderOrbit.still(); await new Promise(r => setImmediate(r)); }
  await bob.receive([lateFile]);

  const fLate = founderOrbit.me.get(orbit.comment.comments, "c:late-forged")!;
  const bLate = bob.inst.me.get(orbit.comment.comments, "c:late-forged")!;
  assert.equal(founderId.proof(fLate.$.made).state, "unproven");
  assert.equal(founderId.proof(fLate.$.made).why, "unsigned");
  assert.equal(founderId.author(fLate.$.made), null);
  assert.equal(bob.idApi.proof(bLate.$.made).state, "unproven");
  assert.equal(bob.idApi.proof(bLate.$.made).why, "unsigned");
  assert.equal(bob.idApi.author(bLate.$.made), null);
  assert.equal(needsUnprovenSign(bob.idApi.proof(bLate.$.made)), true);
});

async function foundedFromSolo(t: TestContext, seed: number, planted: readonly { writer: string; device: string; person: string }[], keepLocal: boolean) {
  const net = new Net(seed);
  const disk = new orbit.diskMod.Disk(), local = new orbit.diskMod.Disk();
  const host = await orbit.deviceHost.device(orbit.storageHost.projection(), async () => {});
  const records = orbit.kernel.contract({ id: "records", ...RECORDS });
  const mods = [
    { of: orbit.access.accessModule, load: () => imp("src/modules/access/index.ts") },
    { of: orbit.identity.identityModule, load: () => imp("src/modules/identity/index.ts") },
    { of: records, load: async () => ({ default: orbit.kernel.implement(records, () => ({})) }) },
    { of: orbit.guard.guardModule, load: () => imp("src/modules/guard/index.ts") },
  ];
  const random = (len: number) => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[net.pick(36)]).join("");
  const solo = await orbit.kernel.Orbit.open({
    disk, local, clock: net.clock, device: { id: host.id, key: null },
    hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} }, random,
  }, mods, {
    workspace: { kind: "solo", name: "MyVault" }, person: "me",
    services: [...orbit.kernelHost.deviceServices(host, { name: "Founder Mac", form: "computer", called: "Alice" })],
  });
  await solo.caughtUp();
  await solo.store.load(orbit.comment.comments);
  await solo.store.commit({
    by: { person: "me" }, op: "comment.create", via: "window",
    do: [solo.store.table(orbit.comment.comments).change("c:solo-real", { said: { text: "Real solo words", names: [] } }, true)],
  });
  await solo.store.saveNow();
  await solo.close();

  const plantedSums: string[] = [];
  for (const p of planted) {
    const device = p.device === "own" ? host.id : p.device;
    const act = {
      v: 1, act: p.writer + ".1", n: 1, at: AT, device, by: { person: p.person }, via: "window", op: "comment.create",
      do: [{ in: orbit.comment.comments.id, id: "c:planted-" + p.writer, made: true, seen: [], set: { said: { text: "Planted " + p.writer, names: [] } } }],
    };
    const line = JSON.stringify(act) + "\n";
    const sum = sha20(line);
    const body = line + JSON.stringify({ seal: "", of: 1, sum }) + "\n";
    disk.data.set(`log/${device}/${p.writer}-1-1.${sha20(body)}.jsonl`, body);
    plantedSums.push(sum);
  }
  if (!keepLocal) for (const name of [...local.data.keys()]) local.data.delete(name);

  const founder = await orbit.kernel.Orbit.open({
    disk, local, clock: net.clock, device: { id: host.id }, keys: orbit.deviceHost.logKeys(host, "admin")!,
    hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} }, random,
  }, mods, {
    workspace: { kind: "team", name: "FoundedTeam" }, person: "admin",
    services: [
      ...orbit.kernelHost.deviceServices(host, { name: "Founder Mac", form: "computer", called: "Alice" }),
      orbit.kernel.offer(orbit.guardTeam.teamOrigin, { mayBegin: async () => true }),
      orbit.kernel.offer(orbit.guardTeam.guardGit, {
        replayMaintainers: async () => ({ verified: false, genesis: null, maintainers: [], diverged: false, terms: [] }),
        signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
        verifyTeamFile: async () => { throw new Error("unused"); },
        syncPreCommitHook: async () => { throw new Error("unused"); },
        checkBinaryAttributes: async () => [],
        sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
      }),
    ],
  });
  t.after(() => founder.close());
  let founderId: any;
  founder.me.items(orbit.identity.identityReads, ([item]: any[]) => { if (item?.code) founderId = item.code; });
  await founder.caughtUp();
  await founder.part("access").start();
  await founder.part("identity").start();
  await founder.part("guard").start();
  await founder.store.load(orbit.comment.comments);
  await founder.me.call(orbit.guardTeam.beginTeam, { folder: "" }, { press: founder.press() });
  for (let i = 0; i < 12; i++) { await founder.still(); await new Promise(r => setImmediate(r)); }
  const real = founder.me.get(orbit.comment.comments, "c:solo-real")!;
  const key = host.key!;
  return { founder, founderId, key, plantedSums, realSum: real.$.made.group as string };
}

test("core-181: planted unsigned 32-hex-person group in a solo vault is not taken into Card.brought", async t => {
  const { founder, founderId, key, plantedSums, realSum } = await foundedFromSolo(t, 6307, [
    { writer: "evilwriter123", device: "evil-device-0001", person: "a".repeat(32) },
  ], true);
  const brought = founder.me.get(orbit.identity.known, key)?.card?.brought ?? [];
  assert.ok(brought.includes(realSum), "founder's real solo group is brought");
  assert.ok(!brought.includes(plantedSums[0]!), "planted group is not in Card.brought");
  const planted = founder.me.get(orbit.comment.comments, "c:planted-evilwriter123")!;
  assert.equal(planted?.said.text, "Planted evilwriter123", "planted words stay readable");
  const proof = founderId.proof(planted.$.made);
  assert.notEqual(proof.state, "proven", "planted unsigned group is not proven: " + JSON.stringify(proof));
  assert.equal(founderId.author(planted.$.made), null, "nobody is credited for planted words");
});

test("core-181: without local origins no unsigned group is brought, whether foreign-device or planted under the founder's own device id", async t => {
  const { founder, founderId, key, plantedSums } = await foundedFromSolo(t, 6308, [
    { writer: "evilwriter123", device: "evil-device-0001", person: "me" },
    { writer: "evilwriter456", device: "evil-device-0001", person: "admin" },
    { writer: "evilwriter789", device: "own", person: "admin" },
  ], false);
  const brought = founder.me.get(orbit.identity.known, key)?.card?.brought ?? [];
  assert.equal(brought.length, 0, "no unsigned group is brought once the local origins are gone");
  for (const sum of plantedSums) assert.ok(!brought.includes(sum), "planted group is not in Card.brought");
  for (const writer of ["evilwriter123", "evilwriter456", "evilwriter789"]) {
    const row = founder.me.get(orbit.comment.comments, "c:planted-" + writer)!;
    assert.equal(row?.said.text, "Planted " + writer, "planted words stay readable");
    const proof = founderId.proof(row.$.made);
    assert.notEqual(proof.state, "proven", writer + ": planted unsigned group is not proven: " + JSON.stringify(proof));
    assert.equal(founderId.author(row.$.made), null, writer + ": nobody is credited for planted words");
  }
  const real = founder.me.get(orbit.comment.comments, "c:solo-real")!;
  assert.equal(real?.said.text, "Real solo words", "the founder's own solo words stay readable");
  const proof = founderId.proof(real.$.made);
  assert.notEqual(proof.state, "proven", "own solo words without local origins are not before-team proven: " + JSON.stringify(proof));
  assert.equal(founderId.author(real.$.made), null, "nobody is credited from unmarked unsigned words");
});

test("core-181: a signed solo record with person me keeps the founder's name on a colleague's computer", async t => {
  const { needsUnprovenSign } = await imp("src/shared/record-proof.ts");
  const net = new Net(6309);
  const soloDisk = new orbit.diskMod.Disk();
  const soloLocal = new orbit.diskMod.Disk();
  const soloSecrets = orbit.storageHost.projection();
  const records = orbit.kernel.contract({ id: "records", ...RECORDS });
  const mods = [
    { of: orbit.access.accessModule, load: () => imp("src/modules/access/index.ts") },
    { of: orbit.identity.identityModule, load: () => imp("src/modules/identity/index.ts") },
    { of: records, load: async () => ({ default: orbit.kernel.implement(records, () => ({})) }) },
    { of: orbit.guard.guardModule, load: () => imp("src/modules/guard/index.ts") },
  ];
  const founderHost = await orbit.deviceHost.device(soloSecrets, async () => {});
  const founderKeys = orbit.deviceHost.logKeys(founderHost, "admin")!;
  const random = (len: number) => Array.from({ length: len }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[net.pick(36)]).join("");

  // 1. Founder writes a comment alone with device keys present: the group is sealed and signed, by.person is "me".
  const soloOrbit = await orbit.kernel.Orbit.open({
    disk: soloDisk, local: soloLocal, clock: net.clock, device: { id: founderHost.id }, keys: founderKeys,
    hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} }, random,
  }, mods, {
    workspace: { kind: "solo", name: "MyVault" }, person: "me",
    services: [...orbit.kernelHost.deviceServices(founderHost, { name: "Founder Mac", form: "computer", called: "Alice" })],
  });
  await soloOrbit.caughtUp();
  await soloOrbit.store.load(orbit.comment.comments);
  const soloAct = await soloOrbit.store.commit({
    by: { person: "me" }, op: "comment.create", via: "window",
    do: [soloOrbit.store.table(orbit.comment.comments).change("c:solo-signed", { said: { text: "Signed solo comment", names: [] } }, true)],
  });
  await soloOrbit.store.saveNow();
  await soloOrbit.close();
  const soloFiles = [...soloDisk.data.entries()].filter(([n]) => n.startsWith("log/") && n.endsWith(".jsonl"));
  assert.ok(soloFiles.length > 0, "solo wrote a log file");
  const soloText = soloFiles.map(([, raw]) => raw).join("");
  assert.ok(soloText.includes(`"seal":"${founderHost.key!}"`), "the solo group is sealed by the founder device key");
  assert.ok(soloText.includes('"sig":"'), "the solo group carries a signature");
  assert.ok(soloText.includes('"person":"me"'), "the signed solo act claims the person me");
  assert.equal(soloAct.by.person, "me");
  const joinedName = `log/${founderHost.id}/joined.${sha20(soloText)}.jsonl`;
  for (const [n] of soloFiles) soloDisk.data.delete(n);
  soloDisk.data.set(joinedName, soloText);

  // 2. Founder opens the same vault as a team with keys and begins the team.
  const founderOrbit = await orbit.kernel.Orbit.open({
    disk: soloDisk, local: soloLocal, clock: net.clock, device: { id: founderHost.id }, keys: founderKeys,
    hash: async (s: string) => orbit.diskMod.hash(s), privacy: { tell: () => {} }, random,
  }, mods, {
    workspace: { kind: "team", name: "FoundedTeam" }, person: "admin",
    services: [
      ...orbit.kernelHost.deviceServices(founderHost, { name: "Founder Mac", form: "computer", called: "Alice" }),
      orbit.kernel.offer(orbit.guardTeam.teamOrigin, { mayBegin: async () => true }),
      orbit.kernel.offer(orbit.guardTeam.guardGit, {
        replayMaintainers: async () => ({ verified: false, genesis: null, maintainers: [], diverged: false, terms: [] }),
        signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
        verifyTeamFile: async () => { throw new Error("unused"); },
        syncPreCommitHook: async () => { throw new Error("unused"); },
        checkBinaryAttributes: async () => [],
        sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
      }),
    ],
  });
  t.after(() => founderOrbit.close());
  let founderId: any;
  founderOrbit.me.items(orbit.identity.identityReads, ([item]: any[]) => { if (item?.code) founderId = item.code; });
  await founderOrbit.caughtUp();
  await founderOrbit.part("access").start();
  await founderOrbit.part("identity").start();
  await founderOrbit.part("guard").start();
  await founderOrbit.store.load(orbit.comment.comments);
  await founderOrbit.me.call(orbit.guardTeam.beginTeam, { folder: "" }, { press: founderOrbit.press() });
  for (let i = 0; i < 12; i++) { await founderOrbit.still(); await new Promise(r => setImmediate(r)); }

  const fComment = founderOrbit.me.get(orbit.comment.comments, "c:solo-signed")!;
  assert.equal(fComment.said.text, "Signed solo comment");
  const fProof = founderId.proof(fComment.$.made);
  assert.equal(fProof.state, "proven");
  assert.equal(fProof.person, "admin");
  assert.equal(needsUnprovenSign(fProof), false);
  assert.equal(founderId.author(fComment.$.made), "admin");

  // 3. A second person joins, receives the founder's files and confirms the founder's device.
  const bob = await net.open(t, "bob", "Bob-1");
  await bob.load();
  const founderFiles = [...soloDisk.data.entries()].filter(([n]) => n.startsWith("log/") && n.endsWith(".jsonl"));
  await bob.receive(founderFiles);
  await bob.inst.me.call(orbit.identity.trustDevice, { key: founderHost.key!, person: "admin" }, { press: bob.inst.press() });
  await bob.rest();

  const bComment = bob.inst.me.get(orbit.comment.comments, "c:solo-signed")!;
  const bProof = bob.idApi.proof(bComment.$.made);
  assert.equal(bProof.state, "proven");
  assert.equal(bProof.person, "admin");
  assert.equal(needsUnprovenSign(bProof), false);
  assert.equal(bob.idApi.author(bComment.$.made), "admin");
  assert.equal(bob.idApi.byline(bComment.$.made).person, "admin");
  assert.equal(bob.idApi.byline(bComment.$.made).name, "Alice");
});

test("core-181: an offline legitimate act supersedes a colleague's proven pre-squat on a third peer", async t => {
  const net = new Net(6311);
  const alice = await net.open(t, "alice", "Alice-1");
  const bob = await net.open(t, "bob", "Bob-1");
  const carol = await net.open(t, "carol", "Carol-1");
  await net.trustAll(alice, bob, carol);
  for (const s of [alice, bob, carol]) await s.load();
  await net.syncAll(alice, bob, carol);

  await alice.commit(orbit.comment.comments, "c:before", { said: { text: "Before", names: [] } }, "comment.create");
  await net.syncAll(alice, bob, carol);
  let writer = "", last = 0;
  for (const [path] of alice.files()) {
    if (!path.startsWith("log/" + alice.id() + "/")) continue;
    const match = /\/([a-z0-9]+)-(\d+)-(\d+)\.[0-9a-f]{20}\.jsonl$/.exec(path);
    if (match) { writer = match[1]!; last = Math.max(last, Number(match[3])); }
  }
  assert.ok(writer && last > 0);

  await alice.commit(orbit.comment.comments, "c:after", { said: { text: "After offline", names: [] } }, "comment.create");
  const nextId = writer + "." + (last + 1);
  assert.ok(alice.files().some(([, text]) => text.includes(nextId)), "Alice's offline act took the next ActId");
  const squat = {
    v: 1, act: nextId, n: last + 1, at: AT, device: bob.id(), by: { person: "bob" },
    via: "window", op: "comment.create",
  };
  const squatFile = await signedFile(bob, squat, {
    in: orbit.comment.comments.id, id: "c:bob-squat", made: true, seen: [],
    set: { said: { text: "Bob pre-squat", names: [] } },
  });
  await carol.receive([squatFile]);
  assert.equal(carol.inst.me.get(orbit.comment.comments, "c:bob-squat")?.said.text, "Bob pre-squat", "the pre-squat lands on the third peer as unproven rank");

  await carol.receive(alice.files());
  const after = carol.inst.me.get(orbit.comment.comments, "c:after");
  assert.equal(after?.said.text, "After offline", "Alice's offline act supersedes the colleague's pre-squat on the third peer");
});

test("core-181: a bad-signature group cannot impersonate a confirmed colleague in comments, tasks or messages", async t => {
  const { needsUnprovenSign } = await imp("src/shared/record-proof.ts");
  const { net, bob, carol } = await team(t, 6210);
  const base = { v: 1, at: AT, device: bob.id(), by: { person: "bob" }, via: "window" };
  const acts = [
    { ...base, act: "badsigcomment.1", n: 900, op: "comment.create", do: [{ in: orbit.comment.comments.id, id: "c:bad-sig", made: true, seen: [], set: { said: { text: "Impersonated comment", names: [] } } }] },
    { ...base, act: "badsigmessage.1", n: 901, op: "message.send", do: [{ in: orbit.message.messages.id, id: "m:bad-sig", made: true, seen: [], set: { title: "Impersonated notice", body: "Fake" } }] },
    { ...base, act: "badsigtask0001.1", n: 902, op: "task.create", do: [{ in: orbit.task.tasks.id, id: "t:bad-sig", made: true, seen: [], set: { title: "Impersonated task", status: "todo" } }] },
  ];
  const lines = acts.map(act => JSON.stringify(act) + "\n").join("");
  const sig = Array.from({ length: 86 }, (_, i) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[(i * 17 + 5) % 64]).join("");
  const body = lines + JSON.stringify({ seal: bob.key(), of: acts.length, sum: sha20(lines), sig }) + "\n";
  const file: LogFile = [`log/${bob.id()}/badsigcomment-1-1.${sha20(body)}.jsonl`, body];
  await carol.receive([file]);

  const rows = [
    [carol.inst.me.get(orbit.comment.comments, "c:bad-sig")!, "comment"],
    [carol.inst.me.get(orbit.message.messages, "m:bad-sig")!, "message"],
    [carol.inst.me.get(orbit.task.tasks, "t:bad-sig")!, "task"],
  ] as const;
  for (const [row, label] of rows) {
    assert.ok(row, label + " words stay readable");
    const pf = carol.idApi.proof(row.$.made);
    assert.equal(pf.state, "unproven", label + ": bad signature is unproven");
    assert.equal(pf.why, "unsigned", label + ": bad signature has no proof of signing");
    assert.equal(needsUnprovenSign(pf), true, label + ": the unproven sign is shown");
    assert.equal(carol.idApi.author(row.$.made), null, label + ": nobody is credited");
    const line = carol.idApi.byline(row.$.made);
    assert.equal(line.person, null, label + ": byline names no person");
    assert.equal(line.sure, "open", label + ": byline stays open");
    assert.ok(!line.name.includes("bob") && !line.name.includes("Bob"), label + ": byline never names Bob, got " + JSON.stringify(line.name));
  }
  assert.equal(rows[0][0].said.text, "Impersonated comment");
  assert.equal(rows[1][0].title, "Impersonated notice");
  assert.equal(rows[2][0].title, "Impersonated task");
});
