import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Device as KitDevice, World } from "../../kit/world/world.ts";
import { carrier } from "../../kit/world/carriers.ts";
import { device as platformDevice, logKeys, person as personOf } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { deviceServices } from "../../../src/platform/host/kernel.ts";
import { identityModule, identityReads, trustDevice, known as identityKnown, type IdentityReads } from "../../../src/contracts/identity.ts";
import { commentModule, createComment, commentOf, comments } from "../../../src/contracts/comment.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { messageModule, createMessage, messages } from "../../../src/contracts/message.ts";
import { threadProofs } from "../../../src/modules/comment/proof.ts";
import { proofOf as commentProofOf } from "../../../src/shared/record-credit.ts";
import { proofNeedsSign as commentNeedsSign } from "../../../src/shared/record-proof.ts";
import { messageProof } from "../../../src/modules/message/proof.ts";
import { isCreditedTo } from "../../../src/shared/record-credit.ts";
import { proofNeedsSign as messageNeedsSign } from "../../../src/shared/record-proof.ts";
import { h, mount, ProofMark } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { BEFORE_TEAM_SENTENCE, UNPROVEN_SENTENCE } from "../../../src/shared/record-proof.ts";
import type { Module } from "../../../src/kernel/index.ts";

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
  readonly identity: IdentityReads;
  readonly person: string;
  readonly key: string;
  readonly authority: any;
  readonly secrets: ReturnType<typeof projection>;
}

function modules(): readonly Module[] {
  return [
    { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
    { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
  ];
}

interface SeatOptions {
  readonly team?: boolean;
  readonly reuse?: { readonly disk: KitDevice["disk"]; readonly local: KitDevice["local"]; readonly secrets: ReturnType<typeof projection>; readonly authority: any; readonly person: string; readonly key: string };
}

async function seat(world: TestWorld, name: string, called: string, options: SeatOptions = {}): Promise<Seat> {
  const secrets = options.reuse?.secrets ?? projection();
  const authority = options.reuse?.authority ?? await platformDevice(secrets, async () => {});
  const person = options.reuse?.person ?? (await personOf(secrets, called, "en")).id;
  const keys = logKeys(authority, person)!;
  const key = authority.key!;
  const device = new KitDevice(world, modules(), person, {
    device: { id: authority.id },
    keys,
    carrier: carrier(() => true),
    privacy: { tell() {} },
  });
  if (options.reuse) { device.disk = options.reuse.disk; device.local = options.reuse.local; }
  const base = device.setup.bind(device);
  device.setup = () => {
    const original = base();
    return {
      ...original,
      workspace: { kind: options.team ? "team" as const : "solo" as const, name: "Team" },
      services: [...original.services ?? [], ...deviceServices(authority, { name, form: "computer", called })],
    };
  };
  const orbit = await device.open();
  let identity: IdentityReads | undefined;
  orbit.me.items(identityReads, items => { const item = items[0] as { code?: IdentityReads } | undefined; if (item?.code) identity = item.code; });
  await world.finish(orbit.still());
  assert.ok(identity, "identity reads are present for " + name);
  return { name, device, orbit, identity: identity!, person, key, authority, secrets };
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
    await world.finish(a.orbit.me.call(trustDevice, { key: b.key, ...(a.person !== b.person && { person: b.person }) }, { press: a.orbit.press() }));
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

type AnyAct = Record<string, any>;
function parseActs(text: string): AnyAct[] {
  return text.split("\n").flatMap(line => {
    try { const value = JSON.parse(line); return value && typeof value === "object" && Array.isArray(value.do) ? [value as AnyAct] : []; }
    catch { return []; }
  });
}
function allActs(s: Seat): AnyAct[] { return seatFiles(s).flatMap(([, text]) => parseActs(text)); }
function fileFor(folderDevice: string, acts: readonly AnyAct[], body: string): [string, string] {
  const writer = acts[0]!.act.split(".")[0], numbers = acts.map(act => act.n);
  const from = Math.min(...numbers), to = Math.max(...numbers);
  return ["log/" + folderDevice + "/" + writer + "-" + from + "-" + to + "." + sha20(body) + ".jsonl", body];
}
function unsignedFile(folderDevice: string, acts: readonly AnyAct[]): [string, string] {
  const lines = acts.map(act => JSON.stringify(act)).join("\n") + "\n";
  return fileFor(folderDevice, acts, lines + JSON.stringify({ seal: "", of: acts.length, sum: sha20(lines) }) + "\n");
}
function commentChange(id: string, text: string): AnyAct {
  return { in: comments.id, id, made: true, seen: [], set: { said: { text, names: [] } } };
}
function makeAct(world: TestWorld, writer: string, n: number, device: string, person: string, op: string, changes: AnyAct[]): AnyAct {
  return { v: 1, act: writer + "." + n, n, at: new Date(world.now).toISOString(), by: { person }, device, via: "window", op, do: changes };
}
async function put(world: TestWorld, s: Seat, file: readonly [string, string]) {
  s.device.disk.put(file[0], file[1]);
  await world.finish(s.orbit.still());
}

test("joined real identity proof: founder before-team and confirmed colleague signed stay silent, forged shows ProofMark with neutral attribution", { tags: ["identity.trust"] }, async t => {
  const world = new TestWorld(4131);
  const solo = await seat(world, "Founder", "founder", { team: false });
  const oldComment = commentOf("founder-old-comment");
  await call(world, solo, createComment, { on: { item: "file:note" }, text: "Founder old comment", comment: oldComment });
  const oldMessage = (await call<{ message: string }>(world, solo, createMessage, { to: [{ to: "person", person: solo.person }], title: "Founder old message", text: "Solo message" })).message;
  await world.finish(solo.orbit.close());
  await new Promise(resolve => setImmediate(resolve));
  const sums = new Map<string, string>();
  for (const [path, text] of seatFiles(solo)) {
    const isComment = text.includes("comment.comments"), isMessage = text.includes("message.messages");
    if (!isComment && !isMessage) continue;
    const acts = parseActs(text);
    if (!acts.length) continue;
    const lines = acts.map(act => JSON.stringify(act)).join("\n") + "\n";
    const sum = sha20(lines);
    const body = lines + JSON.stringify({ seal: "", of: acts.length, sum }) + "\n";
    const file = fileFor(solo.authority.id, acts, body);
    solo.device.disk.drop(path);
    solo.device.disk.put(file[0], file[1]);
    if (isComment) sums.set("comment", sum); else sums.set("message", sum);
  }
  assert.ok(sums.get("comment") && sums.get("message"), "solo comment and message groups rewritten unsigned");
  const founder = await seat(world, "Founder", "founder", { team: true, reuse: { disk: solo.device.disk, local: solo.device.local, secrets: solo.secrets, authority: solo.authority, person: solo.person, key: solo.key } });
  const bob = await seat(world, "Bob", "bob", { team: true });
  t.after(async () => { await world.finish(founder.orbit.close()); await world.finish(bob.orbit.close()); });
  await join(world, founder, bob);
  for (let i = 0; i < 8; i++) await world.finish(founder.orbit.still());

  const brought = founder.orbit.me.get(identityKnown, founder.key)?.card?.brought ?? [];
  assert.ok(brought.includes(sums.get("comment")!), "founder's pre-team comment group is in Card.brought");
  assert.ok(brought.includes(sums.get("message")!), "founder's pre-team message group is in Card.brought");

  const founderComment = founder.orbit.me.get(comments, oldComment as any)!;
  const founderMsg = founder.orbit.me.get(messages, oldMessage as any)!;
  const founderCommentProof = commentProofOf(founderComment.$.made, { workspace: "team", identity: founder.identity });
  const founderMsgProof = messageProof(founderMsg, { workspace: "team", identity: founder.identity })!;
  assert.equal(founderCommentProof.state, "proven");
  assert.equal(founderCommentProof.why, "before-team");
  assert.equal(founderCommentProof.person, founder.person);
  assert.equal(commentNeedsSign(founderCommentProof), false);
  assert.equal(founderMsgProof.state, "proven");
  assert.equal(founderMsgProof.why, "before-team");
  assert.equal(founderMsgProof.person, founder.person);
  assert.equal(messageNeedsSign(founderMsgProof), false);
  assert.equal(isCreditedTo([founderMsg.$.made], { person: founder.person }, { workspace: "team", private: false, identity: founder.identity }), true, "founder's pre-team message counts for the founder");
  assert.equal(messageProof(founderMsg, { workspace: "team", identity: bob.identity })!.person, founder.person, "on a colleague's computer the pre-team message is the founder's");
  assert.equal(isCreditedTo([founderMsg.$.made], { person: founder.person }, { workspace: "team", private: false, identity: bob.identity }), true, "colleague credits the founder's pre-team stamp");
  const realThreads = Array.from({ length: 2000 }, (_, i) => ({ thread: ("thread:" + i) as any, row: { $: { made: founderComment.$.made, last: founderComment.$.last, private: false } } }));
  const realComments = Array.from({ length: 10000 }, (_, i) => ({ thread: ("thread:" + (i % 2000)) as any, $: { made: founderComment.$.made, last: founderComment.$.last, private: false } }));
  const t0 = performance.now();
  threadProofs(realThreads, realComments, { workspace: "team", identity: founder.identity });
  console.log("PROOF_MS_REAL_IDENTITY=" + (performance.now() - t0).toFixed(2));

  const bobComment = commentOf("bobs-signed-comment");
  await call(world, bob, createComment, { on: { item: "file:note" }, text: "Bob signed comment", comment: bobComment });
  const bobMessage = (await call<{ message: string }>(world, bob, createMessage, { to: [{ to: "person", person: founder.person }], title: "Bob signed message", text: "Hello founder" })).message;
  await syncAll(world, founder, bob);
  await settle(world, founder, bob);
  const seenBobComment = founder.orbit.me.get(comments, bobComment as any)!;
  const seenBobMsg = founder.orbit.me.get(messages, bobMessage as any)!;
  const bobCommentProof = commentProofOf(seenBobComment.$.made, { workspace: "team", identity: founder.identity });
  const bobMsgProof = messageProof(seenBobMsg, { workspace: "team", identity: founder.identity })!;
  assert.equal(bobCommentProof.state, "proven");
  assert.equal((bobCommentProof as any).why, undefined, "signed colleague comment has no quiet reason");
  assert.equal(bobCommentProof.person, bob.person);
  assert.equal(commentNeedsSign(bobCommentProof), false);
  assert.equal(bobMsgProof.state, "proven");
  assert.equal((bobMsgProof as any).why, undefined, "signed colleague message has no quiet reason");
  assert.equal(bobMsgProof.person, bob.person);
  assert.equal(messageNeedsSign(bobMsgProof), false);

  const forgedCommentId = commentOf("forged-bad-signature-comment");
  const forgedMsgId = "forged-bad-signature-message";
  const forgedComment = makeAct(world, "forgedwriter", 1, bob.authority.id, bob.person, "comment.create", [commentChange(forgedCommentId, "words put in Bob's mouth")]);
  const bobMsgAct = allActs(bob).find(act => act.op === "message.create" && JSON.stringify(act).includes(bobMessage));
  assert.ok(bobMsgAct, "Bob's real message act is on disk");
  const cloned = JSON.parse(JSON.stringify(bobMsgAct).split(bobMessage).join(forgedMsgId));
  const forgedMsgAct = { ...cloned, act: "forgedwriter.2", n: 2 };
  const forgedFile = unsignedFile(bob.authority.id, [forgedComment, forgedMsgAct]);
  for (const s of [founder, bob]) await put(world, s, forgedFile);
  await settle(world, founder, bob);
  const seenForgedComment = founder.orbit.me.get(comments, forgedCommentId as any)!;
  const seenForgedMsg = founder.orbit.me.get(messages, forgedMsgId as any)!;
  assert.equal(seenForgedComment?.said.text, "words put in Bob's mouth");
  assert.equal(seenForgedMsg?.title, "Bob signed message");
  const forgedCommentProof = commentProofOf(seenForgedComment.$.made, { workspace: "team", identity: founder.identity });
  const forgedMsgProof = messageProof(seenForgedMsg, { workspace: "team", identity: founder.identity })!;
  assert.equal(forgedCommentProof.state, "unproven");
  assert.equal(forgedCommentProof.person, null, "forged comment names nobody");
  assert.equal(commentNeedsSign(forgedCommentProof), true);
  assert.equal(forgedMsgProof.state, "unproven");
  assert.equal(forgedMsgProof.person, null, "forged message names nobody");
  assert.equal(messageNeedsSign(forgedMsgProof), true);
  assert.equal(founder.identity.author(seenForgedComment.$.made), null);
  assert.equal(founder.identity.author(seenForgedMsg.$.made), null);

  const dom = domHost();
  try {
    const place = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(place);
    const render = (proof: any, mode: "icon" | "line") => {
      place.textContent = "";
      const mounted = mount(dom.host, place, () => h(ProofMark, { key: "proof", proof, mode }));
      dom.flushFrames();
      const html = place.innerHTML;
      const text = place.textContent?.trim() ?? "";
      const marked = Boolean(place.querySelector(".orbit-proof-mark"));
      mounted.end();
      return { html, text, marked };
    };
    const founderIcon = render(founderCommentProof, "icon");
    assert.equal(founderIcon.marked, false, "pre-team founder comment shows no sign in lists");
    assert.equal(founderIcon.text, "");
    const founderLine = render(founderCommentProof, "line");
    assert.ok(founderLine.text.includes(BEFORE_TEAM_SENTENCE[1]), "pre-team founder comment shows quiet line when opened");
    const bobIcon = render(bobCommentProof, "icon");
    assert.equal(bobIcon.marked, false, "signed colleague comment shows no sign");
    assert.equal(bobIcon.text, "");
    const bobLine = render(bobMsgProof, "line");
    assert.equal(bobLine.marked, false, "signed colleague message shows no sign");
    assert.equal(bobLine.text, "");
    for (const [label, proof] of [["forged comment", forgedCommentProof], ["forged message", forgedMsgProof]] as const) {
      const icon = render(proof, "icon");
      assert.equal(icon.marked, true, label + " shows ProofMark in lists");
      const line = render(proof, "line");
      assert.ok(line.text.includes(UNPROVEN_SENTENCE[1]), label + " shows the shared unproven sentence");
      assert.equal(line.text.includes("Bob") || line.text.includes("Founder"), false, label + " names nobody (neutral attribution)");
    }
  } finally {
    dom.dispose();
  }
});
