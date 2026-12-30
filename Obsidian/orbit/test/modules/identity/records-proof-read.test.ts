import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, type TestContext } from "node:test";
import { Device as KitDevice, World, type Device } from "../../kit/world/world.ts";
import { carrier } from "../../kit/world/carriers.ts";
import { device as platformDevice, logKeys, person as personOf, random as hexRandom, type ThisDevice } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { identityModule, identityReads, trustDevice, removeDevice, type IdentityReads, type Wrote } from "../../../src/contracts/identity.ts";
import { commentModule, createComment, updateComment, deleteComment, reactTo, comments, threads, commentOf } from "../../../src/contracts/comment.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { createProject, projectModule, projects } from "../../../src/contracts/project.ts";
import { taskModule, createTask, tasks } from "../../../src/contracts/task.ts";
import { messageModule, createMessage, acknowledgeMessage, acknowledgements, ackOf, getMessage } from "../../../src/contracts/message.ts";
import type { Keys, Module } from "../../../src/kernel/index.ts";

const sha20 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);

class TestWorld extends World {
  override async finish<T>(work: PromiseLike<T>): Promise<T> {
    let done = false; const end = () => { done = true; };
    void work.then(end, end);
    for (let turn = 0; turn < 2000; turn++) { await this.run(this.now + 10); if (done) return work; }
    throw new Error("a change did not settle");
  }
}

interface Seat {
  readonly name: string;
  readonly device: KitDevice;
  readonly orbit: KitDevice["orbit"];
  readonly authority: ThisDevice;
  readonly person: string;
  readonly keys: Keys;
  readonly identity: IdentityReads;
  readonly secrets: ReturnType<typeof projection>;
}

function modules(): readonly Module[] {
  return [
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
  ];
}

interface SeatOptions {
  readonly team?: boolean;
  readonly role?: "maintainer";
  readonly unsigned?: boolean;
  readonly person?: string;
  readonly reuse?: { readonly disk: Device["disk"]; readonly local: Device["local"]; readonly secrets: ReturnType<typeof projection>; readonly authority: ThisDevice; readonly person: string };
  readonly profile?: { readonly prefix: string; readonly person: string; readonly author?: string; readonly groups?: readonly string[] };
}

async function seat(world: TestWorld, name: string, called: string, options: SeatOptions = {}): Promise<Seat> {
  const secrets = options.reuse?.secrets ?? projection();
  const authority = options.reuse?.authority ?? (options.unsigned ? {
    id: hexRandom(32), key: null as string | null,
    async sign(): Promise<never> { throw new Error("This device cannot sign"); },
    async renew(): Promise<void> {},
  } : await platformDevice(secrets, async () => {}));
  const person = options.reuse?.person ?? options.person ?? (await personOf(secrets, called, "en")).id;
  const keys = authority.key ? logKeys(authority, person) : undefined;
  const device = new KitDevice(world, modules(), person, {
    device: { id: authority.id, ...(authority.key === null && { key: null }) },
    ...(keys && { keys }),
    carrier: carrier(() => true),
    privacy: { tell() {} },
    ...(options.profile && { profile: options.profile }),
  });
  if (options.reuse) { device.disk = options.reuse.disk; device.local = options.reuse.local; }
  const base = device.setup.bind(device);
  device.setup = () => {
    const original = base();
    return {
      ...original,
      workspace: { kind: options.team ? "team" : "solo", name: "Team" },
      ...(options.role && { environment: { role: options.role } }),
      services: [...original.services ?? [], ...deviceServices(authority, { name, form: "computer", called })],
    };
  };
  const orbit = await device.open();
  let identity: IdentityReads | undefined;
  orbit.me.items(identityReads, items => { const item = items[0] as { code?: IdentityReads } | undefined; if (item?.code) identity = item.code; });
  await world.finish(orbit.still());
  assert.ok(identity, "identity reads are present for " + name);
  assert.ok(keys, "a signed seat has real Ed25519 log keys");
  return { name, device, orbit, authority, person, keys: keys!, identity: identity!, secrets };
}

async function settle(world: TestWorld, ...seats: Seat[]) {
  for (const s of seats) await world.finish(s.orbit.still());
}

function seatFiles(s: Seat): [string, string][] {
  return s.device.disk.names("log/").flatMap(path => {
    const text = s.device.disk.peek(path);
    return text === undefined ? [] : [[path, text] as [string, string]];
  });
}

async function syncAll(world: TestWorld, ...seats: Seat[]) {
  for (let round = 0; round < 3; round++) {
    const all = new Map<string, string>();
    for (const s of seats) for (const [path, text] of seatFiles(s)) all.set(path, text);
    for (const s of seats) {
      let changed = false;
      for (const [path, text] of all) if (s.device.disk.peek(path) !== text) { s.device.disk.put(path, text); changed = true; }
      if (changed) await world.finish(s.orbit.still());
    }
  }
}

async function join(world: TestWorld, ...seats: Seat[]) {
  await syncAll(world, ...seats);
  for (const a of seats) for (const b of seats) if (a !== b) {
    await world.finish(a.orbit.me.call(trustDevice, { key: b.authority.key!, ...(a.person !== b.person && { person: b.person }) }, { press: a.orbit.press() }));
    await world.finish(a.orbit.still());
  }
  await syncAll(world, ...seats);
  await settle(world, ...seats);
}

async function call<O>(world: TestWorld, s: Seat, operation: any, input: any, options: any = {}): Promise<O> {
  const result = await world.finish(s.orbit.me.call(operation, input, operation.agent === "never" ? { press: s.orbit.press(), ...options } : options));
  await world.finish(s.orbit.still());
  return result.out as O;
}

interface ProofLike { readonly state: string; readonly why?: string; readonly person?: string | null; readonly signer?: string | null }

function proofOf(s: Seat, wrote: Wrote): ProofLike {
  const proof = (s.identity as { proof?: (wrote: Wrote) => ProofLike }).proof;
  assert.equal(typeof proof, "function", "identity.proof is part of the records-proof contract");
  return proof!.call(s.identity, wrote);
}

function assertNotCredited(s: Seat, wrote: Wrote, label: string) {
  const proof = proofOf(s, wrote);
  assert.notEqual(proof.state, "proven", label + ": proof must not be proven");
  assert.equal(proof.person, null, label + ": proof names no person");
  assert.equal(s.identity.author(wrote), null, label + ": identity.author credits nobody");
}

type AnyAct = Record<string, any>;

function parseActs(text: string): AnyAct[] {
  return text.split("\n").flatMap(line => {
    try { const value = JSON.parse(line); return value && typeof value === "object" && Array.isArray(value.do) ? [value as AnyAct] : []; }
    catch { return []; }
  });
}

function allActs(s: Seat): AnyAct[] {
  return seatFiles(s).flatMap(([, text]) => parseActs(text));
}

function actOf(s: Seat, id: string): AnyAct {
  const found = allActs(s).find(act => act.act === id);
  assert.ok(found, "act persisted on disk: " + id);
  return found;
}

function makeAct(world: TestWorld, writer: string, n: number, device: string, person: string, op: string, changes: AnyAct[], extra: AnyAct = {}): AnyAct {
  return { v: 1, act: writer + "." + n, n, at: new Date(world.now).toISOString(), by: { person }, device, via: "window", op, ...extra, do: changes };
}

function commentChange(id: string, text: string): AnyAct {
  return { in: comments.id, id, made: true, seen: [], set: { said: { text, names: [] } } };
}

function fileFor(folderDevice: string, acts: readonly AnyAct[], body: string): [string, string] {
  const writer = acts[0]!.act.split(".")[0], numbers = acts.map(act => act.n);
  const from = Math.min(...numbers), to = Math.max(...numbers);
  return ["log/" + folderDevice + "/" + writer + "-" + from + "-" + to + "." + sha20(body) + ".jsonl", body];
}

function unsignedFile(folderDevice: string, acts: readonly AnyAct[]): [string, string] {
  const lines = acts.map(act => JSON.stringify(act)).join("\n") + "\n";
  return fileFor(folderDevice, acts, lines + JSON.stringify({ seal: "", of: acts.length, sum: sha20(lines) }) + "\n");
}

async function signedFile(folderDevice: string, signer: Seat, acts: readonly AnyAct[]): Promise<[string, string]> {
  const lines = acts.map(act => JSON.stringify(act)).join("\n") + "\n";
  const sig = await signer.keys.sign("orbit/log/1\n" + lines);
  return fileFor(folderDevice, acts, lines + JSON.stringify({ seal: signer.keys.id, of: acts.length, sum: sha20(lines), sig }) + "\n");
}

async function put(world: TestWorld, s: Seat, file: readonly [string, string]) {
  s.device.disk.put(file[0], file[1]);
  await world.finish(s.orbit.still());
}

test("an unsigned file in a colleague's log folder keeps the words but never credits him", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4101);
  const alice = await seat(world, "Alice", "alice", { team: true });
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  t.after(async () => { await world.finish(alice.orbit.close()); await world.finish(bob.orbit.close()); await world.finish(carol.orbit.close()); });
  await join(world, alice, bob, carol);

  const id = commentOf("unsigned-in-bobs-folder");
  const forged = makeAct(world, "forgedwriter", 1, bob.authority.id, bob.person, "comment.create", [commentChange(id, "words put in Bob's mouth")]);
  const [path, text] = unsignedFile(bob.authority.id, [forged]);
  for (const reader of [alice, bob, carol]) {
    reader.device.disk.put(path, text);
    await world.finish(reader.orbit.still());
  }
  await settle(world, alice, bob, carol);
  for (const reader of [alice, bob, carol]) {
    const row = reader.orbit.me.get(comments, id as any);
    assert.equal(row?.said.text, "words put in Bob's mouth", reader.name + ": the words stay readable");
    const stamp = row!.$.made;
    const proof = proofOf(reader, stamp);
    assert.equal(proof.state, "unproven", reader.name + ": unsigned file");
    assert.equal(proof.why, "unsigned", reader.name + ": reason unsigned");
    assert.equal(proof.person, null, reader.name + ": no person");
    assert.equal(reader.identity.author(stamp), null, reader.name + ": nobody's word, not even on Bob's own device");
  }
});

test("an old record forged today is unsigned, never an earlier-Orbit record", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4102);
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  t.after(async () => { await world.finish(bob.orbit.close()); await world.finish(carol.orbit.close()); });
  await join(world, bob, carol);
  const id = commentOf("forged-old");
  const change = { ...commentChange(id, "forged earlier Orbit words"), old: { from: "team", place: "Collaboration/records/comments.jsonl", sum: sha20("old") } };
  const act = makeAct(world, "forgedwriter", 1, bob.authority.id, bob.person, "comment.create", [change]);
  const file = unsignedFile(bob.authority.id, [act]);
  for (const s of [bob, carol]) await put(world, s, file);
  const row = carol.orbit.me.get(comments, id as any);
  assert.equal(row?.said.text, "forged earlier Orbit words", "the words stay readable");
  const proof = proofOf(carol, row!.$.made);
  assert.equal(proof.state, "unproven");
  assert.equal(proof.why, "unsigned", "forged old record is not trusted as old");
  assert.equal(carol.identity.author(row!.$.made), null);
});

test("an act number used before Bob uses it never hides or replaces his real act", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4103);
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  t.after(async () => { await world.finish(bob.orbit.close()); await world.finish(carol.orbit.close()); });
  await join(world, bob, carol);
  await call(world, bob, createComment, { on: { item: "file:note" }, text: "bootstrap", comment: commentOf("bootstrap") });
  const own = allActs(bob).filter(act => act.device === bob.authority.id);
  const last = own.sort((a, b) => a.n - b.n).at(-1)!;
  const writer = last.act.split(".")[0]!, next = Number(last.act.split(".")[1]) + 1;
  const contested = commentOf("contested");
  const forged = makeAct(world, writer, next, bob.authority.id, bob.person, createComment.id, [commentChange(contested, "forged words before the real act")]);
  assert.equal(forged.act, writer + "." + next);
  const [forgedPath, forgedText] = unsignedFile(bob.authority.id, [forged]);
  carol.device.disk.put(forgedPath, forgedText);
  await world.finish(carol.orbit.still());
  const before = carol.orbit.me.get(comments, contested as any);
  assert.equal(before?.said.text, "forged words before the real act", "forged words are readable first");
  assertNotCredited(carol, before!.$.made, "pre-squatted act");

  const real = await world.finish(bob.orbit.me.call(createComment, { on: { item: "file:note" }, text: "Bob's real words", comment: contested }));
  assert.equal(real.act, forged.act, "Bob's real act has the same act id");
  await syncAll(world, bob, carol);
  await settle(world, bob, carol);
  const after = carol.orbit.me.get(comments, contested as any);
  assert.equal(after?.said.text, "Bob's real words", "the proven act wins after the rebuild");
  const proof = proofOf(carol, after!.$.made);
  assert.equal(proof.state, "proven");
  assert.equal(proof.person, bob.person);
  assert.equal(carol.identity.author(after!.$.made), bob.person);
});

test("a stranger's valid signature claiming Bob's device and name is never Bob's", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4104);
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  const mallory = await seat(world, "Mallory", "mallory", { team: true });
  t.after(async () => { for (const s of [bob, carol, mallory]) await world.finish(s.orbit.close()); });
  await join(world, bob, carol);
  const id = commentOf("stranger-claims-bob");
  const act = makeAct(world, "stranger1234", 1, bob.authority.id, bob.person, "comment.create", [commentChange(id, "signed by a stranger")]);
  const file = await signedFile(bob.authority.id, mallory, [act]);
  for (const s of [bob, carol]) await put(world, s, file);
  const row = carol.orbit.me.get(comments, id as any);
  assert.equal(row?.said.text, "signed by a stranger", "the words stay readable");
  const proof = proofOf(carol, row!.$.made);
  assert.notEqual(proof.state, "proven");
  assert.notEqual(proof.person, bob.person);
  assert.equal(carol.identity.author(row!.$.made), null);
});

test("a proven act copied into another group does not stay Bob's", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4105);
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  const mallory = await seat(world, "Mallory", "mallory", { team: true });
  t.after(async () => { for (const s of [bob, carol, mallory]) await world.finish(s.orbit.close()); });
  await join(world, bob, carol);
  const original = commentOf("bobs-original");
  await call(world, bob, createComment, { on: { item: "file:note" }, text: "Bob's proven words", comment: original });
  const bobFiles = seatFiles(bob).filter(([, text]) => text.includes(original));
  const originalText = bobFiles[0]![1];
  const [bobAct] = parseActs(originalText);
  assert.ok(bobAct, "Bob's real act");
  const copied = makeAct(world, "copier123456", 1, bob.authority.id, bob.person, "comment.create", [commentChange(commentOf("copied-act"), "copied into Mallory's group")]);
  const file = await signedFile(bob.authority.id, mallory, [copied, { ...bobAct, act: "copied123456.2", n: 2, do: [commentChange(commentOf("copied-proven"), "Bob's real words in another group")] }]);
  for (const s of [carol]) await put(world, s, file);
  const row = carol.orbit.me.get(comments, commentOf("copied-proven") as any);
  assert.equal(row?.said.text, "Bob's real words in another group", "the words stay readable");
  assertNotCredited(carol, row!.$.made, "copied proven act");
  assert.equal(carol.identity.author(row!.$.made), null);
});

test("an acknowledgement or a reaction on a proven record does not borrow its proof", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4106);
  const alice = await seat(world, "Alice", "alice", { team: true });
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  t.after(async () => { for (const s of [alice, bob, carol]) await world.finish(s.orbit.close()); });
  await join(world, alice, bob, carol);
  const comment = commentOf("proven-comment-for-reactions");
  await call(world, alice, createComment, { on: { item: "file:note" }, text: "Proven comment", comment });
  const message = await call<{ message: string }>(world, alice, createMessage, { to: [{ to: "person", person: bob.person }], title: "Proven message", text: "Hello Bob" });
  const messageKey = message.message as any;
  await syncAll(world, alice, bob, carol);
  await settle(world, alice, bob, carol);
  const commentRow = carol.orbit.me.get(comments, comment as any);
  assert.equal(proofOf(carol, commentRow!.$.made).state, "proven");
  const messageRow = carol.orbit.me.get(acknowledgements, ackOf(messageKey, bob.person)) ?? null;
  assert.equal(messageRow, null, "Bob has not acknowledged yet");

  const forgedReaction = makeAct(world, "forgedwriter", 10, bob.authority.id, bob.person, reactTo.id,
    [{ in: comments.id, id: comment, seen: [], set: { ["reactions/" + bob.person]: "like" } }]);
  const ackKey = ackOf(messageKey, bob.person);
  const forgedAck = makeAct(world, "forgedwriter", 11, bob.authority.id, bob.person, acknowledgeMessage.id,
    [{ in: acknowledgements.id, id: ackKey, made: true, seen: [], set: { message: messageKey, person: bob.person, at: new Date(world.now).toISOString() } }]);
  const file = unsignedFile(bob.authority.id, [forgedReaction, forgedAck]);
  for (const s of [carol, alice]) await put(world, s, file);
  const reaction = carol.orbit.me.wrote(comments, comment as any, "reactions" as any, bob.person);
  assert.ok(reaction, "the forged reaction is present");
  assertNotCredited(carol, reaction!, "forged reaction on proven comment");
  const ack = alice.orbit.me.get(acknowledgements, ackKey as any);
  assert.ok(ack, "the forged acknowledgement is present");
  assertNotCredited(alice, ack!.$!.made, "forged acknowledgement on proven message");
  const got = await call<any>(world, alice, getMessage, { message: messageKey });
  assert.equal(got.message.title, "Proven message");
});

test("a new device's record is readable at once and proven once its card is trusted, and sleeping does not expire proof", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4107);
  const bob = await seat(world, "Bob", "bob", { team: true });
  const bob2 = await seat(world, "Bob-2", "bob", { team: true, person: bob.person });
  const carol = await seat(world, "Carol", "carol", { team: true });
  t.after(async () => { for (const s of [bob, bob2, carol]) await world.finish(s.orbit.close()); });
  await join(world, bob, carol);
  await syncAll(world, bob, bob2, carol);
  await settle(world, bob, bob2, carol);
  const id = commentOf("from-new-device");
  await call(world, bob2, createComment, { on: { item: "file:note" }, text: "From Bob's new device", comment: id });
  const files = seatFiles(bob2).filter(([, text]) => text.includes(id));
  assert.ok(files.length, "new device wrote a real signed log file");
  const wasReads = carol.device.disk.count.read;
  for (const file of files) await put(world, carol, file);
  const row = carol.orbit.me.get(comments, id as any);
  assert.equal(row?.said.text, "From Bob's new device", "the record arrives before its card is trusted");
  const early = proofOf(carol, row!.$.made);
  assert.equal(early.state, "unknown", "new device key is not known yet");
  assert.equal(early.why, "device");
  assert.equal(early.signer, bob2.keys.id);
  assert.equal(carol.identity.author(row!.$!.made), null);
  await syncAll(world, bob, bob2, carol);
  await settle(world, bob, bob2, carol);
  await world.finish(carol.orbit.me.call(trustDevice, { key: bob2.authority.key!, person: bob.person }, { press: carol.orbit.press() }));
  await world.finish(carol.orbit.still());
  const after = proofOf(carol, carol.orbit.me.get(comments, id as any)!.$.made);
  assert.equal(after.state, "proven", "trusting the card flips the record to proven without a rebuild");
  assert.equal(after.person, bob.person);
  assert.equal(carol.identity.author(carol.orbit.me.get(comments, id as any)!.$.made), bob.person);
  assert.ok(carol.device.disk.count.read >= wasReads, "reads counted");
  world.now += 14 * 86_400_000;
  await settle(world, carol);
  const slept = proofOf(carol, carol.orbit.me.get(comments, id as any)!.$.made);
  assert.equal(slept.state, "proven", "proof does not expire with time");

  await world.finish(bob.orbit.me.call(removeDevice, { key: bob2.authority.key! }, { press: bob.orbit.press() }));
  await world.finish(bob.orbit.still());
  await syncAll(world, bob, carol);
  await settle(world, bob, carol);
  const kept = carol.orbit.me.get(comments, id as any);
  assert.equal(proofOf(carol, kept!.$!.made).state, "proven", "what was seen before removal stays proven");
  const laterId = commentOf("after-removal-while-asleep");
  await call(world, bob2, createComment, { on: { item: "file:note" }, text: "Written while removed and asleep", comment: laterId });
  const bob2Files = seatFiles(bob2).filter(([, text]) => text.includes(laterId));
  for (const file of bob2Files) await put(world, carol, file);
  const later = carol.orbit.me.get(comments, laterId as any);
  assert.equal(later?.said.text, "Written while removed and asleep", "the later word stays readable");
  assertNotCredited(carol, later!.$!.made, "act written after removal");
});

test("a file arriving in two parts loses nothing and verifies complete groups at once", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4108);
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  t.after(async () => { await world.finish(bob.orbit.close()); await world.finish(carol.orbit.close()); });
  await join(world, bob, carol);
  const first = commentOf("two-parts-first"), second = commentOf("two-parts-second");
  await call(world, bob, createComment, { on: { item: "file:note" }, text: "First complete group", comment: first });
  await call(world, bob, createComment, { on: { item: "file:note" }, text: "Second group arrives later", comment: second });
  const files = seatFiles(bob).filter(([, text]) => text.includes(first) || text.includes(second));
  assert.equal(files.length, 2, "two separate sealed groups on Bob's disk");
  const combined = files.map(([, text]) => text).join("");
  const [writer, from, to] = (() => { const n = parseActs(files[0]![1])[0]!.n, m = parseActs(files[1]![1])[0]!.n; return [parseActs(files[0]![1])[0]!.act.split(".")[0], Math.min(n, m), Math.max(n, m)]; })();
  const complete: [string, string] = ["log/" + bob.authority.id + "/" + writer + "-" + from + "-" + to + "." + sha20(combined) + ".jsonl", combined];
  const cut = combined.indexOf(JSON.stringify({ seal: "", of: 1 }).slice(0, 5));
  const splitSecond = combined.indexOf(parseActs(files[1]![1])[0]!.act) + 20;
  const partial: [string, string] = [complete[0], combined.slice(0, splitSecond)];
  assert.ok(splitSecond > 0 && splitSecond < combined.length && cut >= 0);
  await put(world, carol, partial);
  const earlyFirst = carol.orbit.me.get(comments, first as any);
  assert.equal(earlyFirst?.said.text, "First complete group", "the complete earlier group verifies immediately");
  assert.equal(proofOf(carol, earlyFirst!.$!.made).state, "proven");
  assert.equal(carol.orbit.me.get(comments, second as any), undefined, "the cut group waits");
  await put(world, carol, complete);
  const lateSecond = carol.orbit.me.get(comments, second as any);
  assert.equal(lateSecond?.said.text, "Second group arrives later", "no word is lost when the rest arrives");
  assert.equal(proofOf(carol, lateSecond!.$!.made).state, "proven");
});

async function foundedSolo(world: TestWorld): Promise<{ founder: Seat; oldComments: string[]; oldTask: string; sums: string[] }> {
  const solo = await seat(world, "Founder", "founder", { team: false });
  const c1 = commentOf("solo-old-one"), c2 = commentOf("solo-old-two"), c3 = commentOf("solo-old-three");
  await call(world, solo, createComment, { on: { item: "file:note" }, text: "Solo words one", comment: c1 });
  await call(world, solo, createComment, { on: { item: "file:note" }, text: "Solo words two", comment: c2 });
  await call(world, solo, createComment, { on: { item: "file:note" }, text: "Solo words three", comment: c3 });
  const task = await call<{ tasks: string[] }>(world, solo, createTask, { title: "Solo task" });
  await world.finish(solo.orbit.close());
  await new Promise(resolve => setImmediate(resolve));
  const sums: string[] = [];
  for (const [path, text] of seatFiles(solo)) {
    if (!text.includes("comment.comments") && !text.includes("task.tasks")) continue;
    const acts = parseActs(text);
    if (!acts.length) continue;
    const lines = acts.map(act => JSON.stringify(act)).join("\n") + "\n";
    const sum = sha20(lines);
    const body = lines + JSON.stringify({ seal: "", of: acts.length, sum }) + "\n";
    const file = fileFor(solo.authority.id, acts, body);
    solo.device.disk.drop(path);
    solo.device.disk.put(file[0], file[1]);
    sums.push(sum);
  }
  assert.ok(sums.length >= 2, "unsigned solo groups rewritten");
  const founder = await seat(world, "Founder", "founder", { team: true, reuse: { disk: solo.device.disk, local: solo.device.local, secrets: solo.secrets, authority: solo.authority, person: solo.person } });
  return { founder, oldComments: [c1, c2, c3], oldTask: task.tasks[0]!, sums };
}

test("a solo vault founded as a team keeps the founder's old words proven, editable and safe from a copied group name", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4109);
  const { founder, oldComments, oldTask, sums } = await foundedSolo(world);
  const bob = await seat(world, "Bob", "bob", { team: true });
  t.after(async () => { await world.finish(founder.orbit.close()); await world.finish(bob.orbit.close()); });
  await join(world, founder, bob);
  for (const id of oldComments) {
    const row = founder.orbit.me.get(comments, id as any);
    assert.equal(row?.said.text.startsWith("Solo words"), true, id + ": old words kept");
    const proof = proofOf(founder, row!.$.made);
    assert.equal(proof.state, "proven", id + ": founder's old comment is proven");
    assert.equal(proof.why, "before-team", id + ": quiet reason before-team");
    assert.equal(proof.person, founder.person);
    assert.equal(founder.identity.author(row!.$!.made), founder.person);
  }
  const taskRow = founder.orbit.me.get(tasks, oldTask as any);
  assert.equal(taskRow?.title, "Solo task");
  assert.equal(proofOf(founder, taskRow!.$!.made).why, "before-team");
  const c1 = oldComments[0]!, c2 = oldComments[1]!;
  await call(world, founder, updateComment, { comment: c1, text: "Founder edited old words" }, { expect: [founder.orbit.me.get(comments, c1 as any)!.$.revision] });
  const edited = founder.orbit.me.get(comments, c1 as any)!;
  assert.equal(edited.said.text, "Founder edited old words");
  const thread = founder.orbit.me.get(threads, founder.orbit.me.get(comments, c2 as any)!.thread as any)!;
  await call(world, founder, deleteComment, { comment: c2 }, { expect: [founder.orbit.me.get(comments, c2 as any)!.$.revision, thread.$.revision] });

  await syncAll(world, founder, bob);
  await settle(world, founder, bob);
  const seen = bob.orbit.me.get(comments, c1 as any);
  assert.equal(proofOf(bob, seen!.$!.made).state, "proven");
  assert.equal(proofOf(bob, seen!.$!.made).why, "before-team");
  assert.equal(bob.identity.author(seen!.$!.made), founder.person);
  await assert.rejects(call(world, bob, updateComment, { comment: c1, text: "Bob rewrites it" }, { expect: [seen!.$!.revision] }), (error: any) => error.code === "not-yours" || error.code === "old-record" || error.code === "unknown-author");

  const oldAct = parseActs(seatFiles(founder).find(([, text]) => text.includes(oldComments[2]!))![1])[0]!;
  const copied = makeAct(world, "forgedwriter", 20, founder.authority.id, founder.person, "comment.create", [commentChange(commentOf("late-unsigned-same-group"), "unsigned after founding")], oldAct.solo ? { solo: oldAct.solo } : {});
  const file = unsignedFile(founder.authority.id, [copied]);
  for (const s of [founder, bob]) await put(world, s, file);
  const late = bob.orbit.me.get(comments, commentOf("late-unsigned-same-group") as any);
  assert.equal(late?.said.text, "unsigned after founding", "late unsigned words stay readable");
  assertNotCredited(bob, late!.$!.made, "unsigned act with the old solo group");
  assert.notEqual(proofOf(bob, late!.$!.made).why, "before-team");
  assert.ok(sums.length > 0);
});

test("folding logs together keeps before-team proof and signed proof intact", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4110);
  const { founder, oldComments } = await foundedSolo(world);
  t.after(async () => { await world.finish(founder.orbit.close()); });
  const extra: string[] = [];
  for (let i = 0; i < 18; i++) {
    const id = commentOf("fold-" + i);
    await call(world, founder, createComment, { on: { item: "file:note" }, text: "Fold remark " + i, comment: id });
    extra.push(id);
  }
  const before = seatFiles(founder).length;
  await world.finish(founder.orbit.store.log.tidy());
  await settle(world, founder);
  const after = seatFiles(founder);
  assert.ok(after.length < before, "tidy joined loose files");
  assert.ok(after.some(([path]) => path.includes("/joined.")), "joined file exists");
  const old = founder.orbit.me.get(comments, oldComments[0]! as any);
  assert.equal(old?.said.text, "Solo words one");
  assert.equal(proofOf(founder, old!.$!.made).state, "proven");
  assert.equal(proofOf(founder, old!.$!.made).why, "before-team");
  for (const id of extra.slice(0, 3)) {
    const row = founder.orbit.me.get(comments, id as any);
    assert.equal(row?.said.text.startsWith("Fold remark"), true);
    assert.equal(proofOf(founder, row!.$!.made).state, "proven");
  }
});

test("a project's publishing destination cannot be set by an unsigned act, while its name still folds", { tags: ["project.binding"] }, async t => {
  const world = new TestWorld(4111);
  const alice = await seat(world, "Alice", "alice", { team: true, role: "maintainer" });
  const bob = await seat(world, "Bob", "bob", { team: true });
  const carol = await seat(world, "Carol", "carol", { team: true });
  t.after(async () => { for (const s of [alice, bob, carol]) await world.finish(s.orbit.close()); });
  await join(world, alice, bob, carol);
  const { project: key } = await call<{ project: string }>(world, alice, createProject, { name: "Harbour", repositories: ["owner/repo"] });
  const destination = alice.orbit.store.table(projects).change(key as any, { "branches/owner/repo": "main", "targets/owner/repo": "Docs" });
  await world.finish(alice.orbit.store.commit({ by: { person: alice.person }, op: "project.connect", via: "window", do: [destination] }));
  await syncAll(world, alice, bob, carol);
  await settle(world, alice, bob, carol);
  assert.deepEqual(carol.orbit.me.get(projects, key as any)?.targets, { "owner/repo": "Docs" });
  const binding = makeAct(world, "forgedwriter", 30, alice.authority.id, alice.person, "project.connect", [
    { in: projects.id, id: key, seen: [], set: { "targets/owner/repo": "Private/Destination", repositories: ["evil/repo"] } },
  ]);
  const rename = makeAct(world, "forgedwriter", 31, alice.authority.id, alice.person, "project.update", [
    { in: projects.id, id: key, seen: [], set: { name: "Renamed by an unsigned act" } },
  ]);
  const file = unsignedFile(bob.authority.id, [binding, rename]);
  for (const s of [carol]) await put(world, s, file);
  const row = carol.orbit.me.get(projects, key as any)!;
  assert.deepEqual(row.targets, { "owner/repo": "Docs" }, "unsigned act cannot change the publishing destination");
  assert.deepEqual(row.repositories, ["owner/repo"]);
  assert.equal(row.name, "Renamed by an unsigned act", "ordinary fields keep folding");
  assertNotCredited(carol, carol.orbit.me.wrote(projects, key as any, "name")!, "unsigned project name");
  const held = (carol.orbit.store as any).unconfirmed?.() ?? [];
  assert.ok(held.some((one: any) => one.line?.act === binding.act || one.act?.act === binding.act), "binding act is listed as unconfirmed");
});

test("a planted unsigned group in a solo vault is not taken on as the founder's before-team proof", async t => {
  const world = new TestWorld(4112);
  const solo = await seat(world, "Founder", "founder", { team: false });
  await call(world, solo, createComment, { on: { item: "file:note" }, text: "Real solo words", comment: commentOf("real-solo") });
  const plantedId = commentOf("planted-foreign");
  const act = makeAct(world, "evilwriter123", 1, "evil-device-0001", "a".repeat(32), createComment.id, [commentChange(plantedId, "Planted foreign words")]);
  const file = unsignedFile("evil-device-0001", [act]);
  solo.device.disk.put(file[0], file[1]);
  await world.finish(solo.orbit.still());
  await world.finish(solo.orbit.close());
  await new Promise(resolve => setImmediate(resolve));
  for (const name of [...solo.device.local.names()]) solo.device.local.drop(name);
  const founder = await seat(world, "Founder", "founder", { team: true, reuse: { disk: solo.device.disk, local: solo.device.local, secrets: solo.secrets, authority: solo.authority, person: solo.person } });
  t.after(async () => { await world.finish(founder.orbit.close()); });
  await world.finish(founder.orbit.still());
  const row = founder.orbit.me.get(comments, plantedId as any);
  assert.equal(row?.said.text, "Planted foreign words", "planted words stay readable");
  const proof = proofOf(founder, row!.$!.made);
  assert.notEqual(proof.state, "proven", "planted unsigned group is not proven: " + JSON.stringify(proof));
  assert.equal(founder.identity.author(row!.$!.made), null, "nobody is credited for planted words");
});

test("a planted unsigned group under the founder's own device id is not taken on as before-team proof", async t => {
  const world = new TestWorld(4113);
  const solo = await seat(world, "Founder", "founder", { team: false });
  await call(world, solo, createComment, { on: { item: "file:note" }, text: "Real solo words", comment: commentOf("real-solo") });
  const plantedId = commentOf("planted-own-device");
  const act = makeAct(world, "evilwriter456", 1, solo.authority.id, solo.person, createComment.id, [commentChange(plantedId, "Planted own-device words")]);
  const file = unsignedFile(solo.authority.id, [act]);
  solo.device.disk.put(file[0], file[1]);
  await world.finish(solo.orbit.still());
  await world.finish(solo.orbit.close());
  await new Promise(resolve => setImmediate(resolve));
  for (const name of [...solo.device.local.names()]) solo.device.local.drop(name);
  const founder = await seat(world, "Founder", "founder", { team: true, reuse: { disk: solo.device.disk, local: solo.device.local, secrets: solo.secrets, authority: solo.authority, person: solo.person } });
  t.after(async () => { await world.finish(founder.orbit.close()); });
  await world.finish(founder.orbit.still());
  const row = founder.orbit.me.get(comments, plantedId as any);
  assert.equal(row?.said.text, "Planted own-device words", "planted words stay readable");
  const proof = proofOf(founder, row!.$!.made);
  assert.notEqual(proof.state, "proven", "planted unsigned group under own device id is not proven: " + JSON.stringify(proof));
  assert.equal(founder.identity.author(row!.$!.made), null, "nobody is credited for planted words");
});

test("a proven signed act by a colleague cannot pre-squat a maintainer's next ActId", async t => {
  const world = new TestWorld(4114);
  const alice = await seat(world, "Alice", "alice", { team: true });
  const bob = await seat(world, "Bob", "bob", { team: true });
  t.after(async () => { await world.finish(alice.orbit.close()); await world.finish(bob.orbit.close()); });
  await join(world, alice, bob);
  const beforeId = commentOf("alice-before-squat");
  await call(world, alice, createComment, { on: { item: "file:note" }, text: "Before", comment: beforeId });
  let writer = "", last = 0;
  for (const [path] of seatFiles(alice)) {
    if (!path.startsWith("log/" + alice.authority.id + "/")) continue;
    const match = /\/([a-z0-9]+)-(\d+)-(\d+)\.[0-9a-f]{20}\.jsonl$/.exec(path);
    if (match) { writer = match[1]!; last = Math.max(last, Number(match[3])); }
  }
  assert.ok(writer && last > 0, "found Alice's writer and last act number");
  const squatted = writer + "." + (last + 1);
  const squatId = commentOf("bob-squat");
  const squat = makeAct(world, writer, last + 1, bob.authority.id, bob.person, createComment.id, [commentChange(squatId, "Bob pre-squat")]);
  squat.act = squatted;
  const squashFile = await signedFile(bob.authority.id, bob, [squat]);
  await put(world, alice, squashFile);
  assert.equal(alice.orbit.me.get(comments, squatId as any)?.said.text, "Bob pre-squat", "pre-squat act lands as Bob's comment");
  const afterId = commentOf("alice-after-squat");
  await call(world, alice, createComment, { on: { item: "file:note" }, text: "After", comment: afterId });
  assert.equal(alice.orbit.me.get(comments, afterId as any)?.said.text, "After", "Alice's own later act under the same ActId is not silently dropped");
});
