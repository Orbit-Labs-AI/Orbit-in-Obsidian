import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commentModule, comments, createComment, getThread, reactTo, replyTo, updateComment,
  type Comment, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import type { FieldsService } from "../../../src/contracts/editor.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { contract, give, implement, type Key, type Module } from "../../../src/kernel/index.ts";
import { A, side } from "./side-stand.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { cardOf, reactionsByThread } from "../../../src/modules/comment/margin/cards.ts";
import { reactionsOf } from "../../../src/modules/comment/read/match.ts";
import type { CommentIdentity } from "../../../src/modules/comment/rules.ts";
import { attachProof, isCredited, proofIsProven, proofOf, provenSubject, threadProof, threadProofs } from "../../../src/modules/comment/proof.ts";
import { talks } from "../../../src/modules/comment/note/talks.ts";
import { waitingThreads } from "../../../src/modules/comment/waiting.ts";
import { drawWindow, type Around, type WindowInput } from "../../../src/modules/comment/window/index.ts";
import { selectionsFor } from "../../../src/modules/comment/selections.ts";
import {
  BEFORE_TEAM_SENTENCE, EARLIER_ORBIT_SENTENCE, proofStandIn, UNPROVEN_CHECK_DEVICE, UNPROVEN_LABEL, UNPROVEN_SENTENCE,
  type ProofStandInAnswer,
} from "../../../src/shared/record-proof.ts";
import { h, mount, state } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

const NOTE_KEY = "file:harbour02" as Key<"file">;
const K = "K".repeat(43);
const NAMES: Record<string, string> = { me: "Me", bob: "Bob", carol: "Carol", dave: "Dave", erin: "Erin", frank: "Frank" };

class TeamDevice extends Device {
  override setup() {
    const base = super.setup();
    return { ...base, workspace: { kind: "team" as const, name: "Harbour Team" } };
  }
}

function fakeFields(): FieldsService {
  return () => ({
    field: () => { throw new Error("unexpected field"); },
    composer: (el: HTMLElement, opts: { readonly sendLabel?: string; readonly sendTone?: string }) => {
      const box = el.ownerDocument.createElement("div");
      const area = el.ownerDocument.createElement("textarea");
      const btn = el.ownerDocument.createElement("button");
      btn.type = "button";
      btn.dataset.tone = opts.sendTone ?? "main";
      btn.textContent = opts.sendLabel ?? "Reply";
      box.append(area, btn);
      el.append(box);
      return {
        field: { focus: () => {}, text: () => area.value, set: (v: string) => { area.value = v; } },
        get state() { return area.value ? "editing" : "empty"; },
        unload: () => box.remove(),
      } as any;
    },
    text: () => { throw new Error("unexpected text"); },
    show: (el: HTMLElement, { text }: { readonly text: string }) => { el.textContent = text; return { unload() {}, async update() {} }; },
  }) as any;
}

async function settle(world: World, dom?: ReturnType<typeof domHost>) {
  for (let i = 0; i < 6; i += 1) {
    await world.run();
    dom?.flushFrames();
    await new Promise(done => setImmediate(done));
  }
  dom?.flushFrames();
}

function mountView(device: TeamDevice, dom: ReturnType<typeof domHost>, identity: CommentIdentity, input: WindowInput) {
  const { win, host } = dom;
  const root = win.document.createElement("div");
  win.document.body.appendChild(root);
  const controller = new AbortController();
  const stay = device.orbit.stay(device.orbit.me, controller.signal);
  const screen = { el: root, signal: controller.signal, host, input, title: () => {}, close: () => {}, pressed: () => device.orbit.press() };
  const around: Around = {
    host, fields: fakeFields(), asker: state(null),
    fileOf: async () => NOTE_KEY,
    about: on => on === NOTE_KEY ? { name: "Harbour", path: "Notes/Harbour.md", key: NOTE_KEY, keys: [NOTE_KEY], scope: "shared" } : null,
    privacy: () => "shared", same: (a, b) => a === b, device: device.orbit.store.device,
    passages: { watch: (_, show) => { show([]); return () => {}; } },
    choose: async () => {}, show: async () => {}, release: () => {},
    picks: selectionsFor(host.keep, stay, () => "shared", (a, b) => a === b),
    snapshot: async () => null, versionOf: async () => null,
    identity: () => identity,
  };
  drawWindow(around)(screen as any, stay);
  return { root, dispose: () => { controller.abort(); root.remove(); } };
}

async function setup(states: Map<string, ProofStandInAnswer>) {
  const proof = proofStandIn((wrote) => states.get(wrote.act ?? "") ?? states.get(wrote.by?.person ?? "") ?? "proven");
  const identity: CommentIdentity = {
    author: wrote => wrote.by?.person ?? null,
    byline: wrote => ({
      you: wrote.by?.person === "me",
      name: NAMES[wrote.by?.person ?? ""] ?? "",
      person: wrote.by?.person ?? null,
      agent: wrote.by?.agent ? { name: wrote.by.agent.id, model: null, mine: false } : null,
    }),
    mine: () => ["me"],
    proof: proof as any,
  };
  const world = new World(881);
  const mod: Module = {
    of: commentModule,
    load: async () => ({ default: createCommentModule({ privacy: () => "shared", identity: () => identity }) }),
  };
  const device = new TeamDevice(world, [mod], "me");
  await device.open();
  await world.finish(device.orbit.part(commentModule.id).start());
  const say = async (person: string, text: string) => (await world.finish(device.orbit.as({ person }, "window").call(createComment, { on: { item: NOTE_KEY }, text }))).out;
  const reply = async (person: string, thread: ThreadKey, text: string) => (await world.finish(device.orbit.as({ person }, "window").call(replyTo, { thread, text }))).out;
  const row = (comment: string) => device.orbit.me.get(comments, comment as never) as Comment;
  return { world, device, identity, say, reply, row };
}

test("comment proof: proven stays silent, unsigned is neutral with badge, weakest edit wins, old/before-team quiet when opened, unknown offers inspect", async () => {
  const states = new Map<string, ProofStandInAnswer>([
    ["bob", "proven"],
    ["carol", { state: "unproven", why: "unsigned" }],
    ["dave", { state: "proven", why: "before-team", person: "dave" }],
    ["erin", { state: "unproven", why: "old" }],
    ["frank", { state: "unknown", why: "device", signer: K, deviceName: "Phone" }],
  ]);
  const { world, device, identity, say, row } = await setup(states);
  const dom = domHost();
  try {
    const proven = await say("bob", "Proven words");
    const unsigned = await say("carol", "Unsigned words");
    const before = await say("dave", "Brought along");
    const old = await say("erin", "Earlier words");
    const unknown = await say("frank", "Unknown words");
    await settle(world);

    const readProven = (await world.finish(device.orbit.me.call(getThread, { thread: proven.thread }))).out.comments[0]!;
    assert.equal(readProven.by?.person, "bob");
    assert.equal(readProven.by?.name, "Bob");
    const readUnsigned = (await world.finish(device.orbit.me.call(getThread, { thread: unsigned.thread }))).out.comments[0]!;
    assert.equal(readUnsigned.by?.person, null, "an unsigned comment never matches a colleague");
    assert.notEqual(readUnsigned.by?.name, "Carol");
    assert.equal(readUnsigned.by?.agent, null);

    let view = mountView(device, dom, identity, { on: NOTE_KEY, thread: proven.thread });
    await settle(world, dom);
    assert.equal(view.root.querySelectorAll(".orbit-proof-mark").length, 0, "proven comment has no mark");
    assert.ok(view.root.textContent?.includes("Bob"));
    view.dispose();

    view = mountView(device, dom, identity, { on: NOTE_KEY, thread: unsigned.thread });
    await settle(world, dom);
    const entry = view.root.querySelector<HTMLElement>("[data-entry]")!;
    assert.ok(entry.textContent?.includes(UNPROVEN_LABEL[1]), "unsigned comment row shows the Unproven badge");
    assert.equal(entry.textContent?.includes("Carol") ?? false, false, "unsigned comment never credits Carol");
    assert.ok(entry.querySelector(".orbit-proof-mark"), "row carries ProofMark");
    view.dispose();

    const edited = await say("bob", "First wording");
    await settle(world);
    const beforeEdit = row(edited.comment);
    await world.finish(device.orbit.as({ person: "bob" }, "window").call(updateComment, { comment: edited.comment, text: "Second wording" }, { expect: beforeEdit.$.revision }));
    await settle(world);
    const afterEdit = row(edited.comment);
    assert.ok(afterEdit.$.made.act && afterEdit.$.last.act);
    states.set(afterEdit.$.made.act!, "proven");
    states.set(afterEdit.$.last.act!, { state: "unproven", why: "unsigned" });
    const readEdited = (await world.finish(device.orbit.me.call(getThread, { thread: edited.thread }))).out.comments[0]!;
    assert.equal(readEdited.by?.person, null, "an unsigned edit makes the comment unproven");
    view = mountView(device, dom, identity, { on: NOTE_KEY, thread: edited.thread });
    await settle(world, dom);
    assert.ok(view.root.querySelector("[data-entry] .orbit-proof-mark"), "edited unproven comment shows a badge");
    assert.equal(view.root.textContent?.includes("Bob") ?? false, false);
    view.dispose();

    view = mountView(device, dom, identity, { on: NOTE_KEY, thread: before.thread });
    await settle(world, dom);
    assert.equal(view.root.querySelector("[data-entry] .orbit-proof-mark"), null, "before-team shows no sign in thread row");
    assert.ok(view.root.textContent?.includes(BEFORE_TEAM_SENTENCE[1]), "quiet line appears when opened");
    assert.ok(view.root.textContent?.includes("Dave"));
    view.dispose();

    view = mountView(device, dom, identity, { on: NOTE_KEY, thread: old.thread });
    await settle(world, dom);
    assert.equal(view.root.querySelector("[data-entry] .orbit-proof-mark"), null, "old shows no sign in thread row");
    assert.ok(view.root.textContent?.includes(EARLIER_ORBIT_SENTENCE[1]), "quiet line appears when opened");
    view.dispose();

    view = mountView(device, dom, identity, { on: NOTE_KEY, thread: unknown.thread });
    await settle(world, dom);
    assert.ok(view.root.textContent?.includes(UNPROVEN_SENTENCE[1]));
    const inspect = [...view.root.querySelectorAll("button")].find(one => one.textContent?.includes(UNPROVEN_CHECK_DEVICE[1]));
    assert.ok(inspect, "unknown device shows Show the device");
    view.dispose();
  } finally {
    dom.dispose();
    await device.close();
  }
});

test("comment margin card carries icon mark and per-field reaction proof filters unsigned reactions", () => {
  const proven = { state: "proven" as const, device: "dev", deviceName: null, signer: K, person: "bob" };
  const unproven = { state: "unproven" as const, why: "unsigned" as const, device: "dev", deviceName: null, signer: null, person: null };
  const talk = {
    thread: "thread:t1" as ThreadKey,
    row: { thread: "thread:t1", first: { by: { name: "Somebody not known yet", person: null, agent: null } }, last: { at: null }, state: "open", on: NOTE_KEY, passages: [] },
    first: "words", passage: null, count: 1, last: { who: null, at: null }, state: null, proof: unproven,
  } as any;
  const card = cardOf(talk, null, undefined, { solo: false, alone: () => false, draw: () => null, now: 0 });
  assert.ok(card.brief.mark, "unsigned margin card carries the quiet icon mark");
  const dom = domHost();
  try {
    const place = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(place);
    const mounted = mount(dom.host, place, () => card.brief.mark!);
    dom.flushFrames();
    assert.ok(place.textContent?.includes(UNPROVEN_SENTENCE[1]), "tooltip carries the shared sentence");
    mounted.end();
    const quiet = cardOf({ ...talk, proof: proven }, null, undefined, { solo: false, alone: () => false, draw: () => null, now: 0 });
    assert.ok(quiet.brief.mark, "proven card passes ProofMark which renders nothing");
    const mountedQ = mount(dom.host, place, () => quiet.brief.mark!);
    dom.flushFrames();
    assert.equal(place.textContent?.trim() ?? "", "", "proven card shows nothing");
    mountedQ.end();
  } finally {
    dom.dispose();
  }
  const mixed: Comment = {
    comment: "comment:c1", thread: "thread:t1", after: null, about: null, message: null,
    said: { text: "hi", names: [] }, reactions: { bob: "like", carol: "dislike" },
    $: { made: {} as never, last: {} as never, private: false, revision: "r" } as never,
  } as Comment;
  const stamps: Record<string, any> = {
    bob: { act: "r1", n: 1, device: "dev", by: { person: "bob" }, key: K },
    mallory: { act: "r2", n: 2, device: "dev", by: { person: "mallory" }, key: K },
    agent: { act: "r3", n: 3, device: "dev", by: { person: "bob", agent: { id: "pi" } }, key: K },
    carol: { act: "r4", n: 4, device: "dev", by: { person: "carol" }, group: "g".repeat(20) },
  };
  const standIn = proofStandIn({
    r1: { state: "proven", person: "bob" },
    r2: { state: "proven", person: "mallory" },
    r3: { state: "proven", person: "bob" },
    r4: { state: "unproven", why: "unsigned" },
  });
  const source = { proof: standIn as any };
  const counts = (stamp: any, person: string) => Boolean(stamp) && provenSubject(stamp, { person }, { workspace: "team", identity: source });
  assert.deepEqual(reactionsOf(mixed, false, new Set(["bob"]), person => counts(person === "bob" ? stamps.bob : undefined, person)), [{ person: "bob", is: "like" }], "unsigned reaction is not credited to Carol");
  assert.equal(counts(stamps.carol, "carol"), false, "unsigned reaction stamp does not count");
  assert.equal(counts(stamps.mallory, "bob"), false, "Mallory's proven reaction cannot count as Bob's");
  assert.equal(counts(stamps.agent, "bob"), false, "agent stamp cannot count as a human reaction");
  assert.equal(counts(stamps.bob, "bob"), true);
  const byThread = reactionsByThread([mixed], "me", (_row, person) => counts(person === "bob" ? stamps.bob : undefined, person));
  assert.deepEqual([...byThread.values()], [{ like: 1, dislike: 0, mine: null }], "margin reaction counts exclude unproven reaction stamps");
  assert.equal(reactionsOf(mixed, false, new Set(["bob"])).length, 2, "without a proof checker old behavior stays");
});

test("comment read reactions bind proof.person to the reacting colleague", async () => {
  const states = new Map<string, ProofStandInAnswer>([["bob", "proven"], ["carol", "proven"]]);
  const { world, device, identity, say, row } = await setup(states);
  try {
    const first = await say("bob", "Reaction target");
    await settle(world);
    const before = row(first.comment);
    await world.finish(device.orbit.as({ person: "carol" }, "window").call(reactTo, { comment: first.comment, reaction: "like" }, { expect: before.$.revision }));
    await settle(world);
    const stamp = device.orbit.me.wrote(comments, first.comment, "reactions", "carol");
    assert.ok(stamp?.act);
    states.set(stamp!.act!, { state: "proven", person: "bob" });
    await settle(world);
    let read = (await world.finish(device.orbit.me.call(getThread, { thread: first.thread }))).out.comments[0]!;
    assert.equal(read.reactions.length, 0, "Mallory's proven reaction stamp does not count as Carol's");
    states.set(stamp!.act!, { state: "proven", person: "carol" });
    await settle(world);
    read = (await world.finish(device.orbit.me.call(getThread, { thread: first.thread }))).out.comments[0]!;
    assert.deepEqual(read.reactions, [{ person: "carol", is: "like" }], "Carols own proven reaction counts");
  } finally {
    await device.close();
  }
});

test("comment provenSubject binds every stamp's proven person to the subject", () => {
  const source = {
    proof: proofStandIn({
      bobMade: { state: "proven", person: "bob" },
      malloryLast: { state: "proven", person: "mallory" },
    }),
  } as unknown as IdentityReads;
  const stamp = (act: string, person: string) => ({ act, n: 1, at: "2026-12-30T00:00:00.000Z", device: "d", key: K, by: { person } });
  const bobMade = stamp("bobMade", "bob");
  const malloryLast = stamp("malloryLast", "bob");
  const context = { workspace: "team" as const, identity: source };
  assert.equal(provenSubject([bobMade, undefined], { person: "bob" }, context), true);
  assert.equal(provenSubject([bobMade, malloryLast], { person: "bob" }, context), false, "a proven last edit by Mallory fails Bob's subject");
});

test("comment thread proof includes ALL visible comments, even middle ones", async () => {
  const states = new Map<string, ProofStandInAnswer>([
    ["bob", "proven"],
    ["carol", { state: "unproven", why: "unsigned" }],
    ["dave", { state: "proven", why: "before-team", person: "dave" }],
  ]);
  const { world, device, identity, say, reply } = await setup(states);
  const dom = domHost();
  try {
    const middleUnsigned = await say("bob", "First");
    await reply("carol", middleUnsigned.thread, "Middle unsigned");
    await reply("bob", middleUnsigned.thread, "Last proven");
    await settle(world);
    let view = mountView(device, dom, identity, { on: NOTE_KEY, thread: middleUnsigned.thread });
    await settle(world, dom);
    assert.ok(view.root.textContent?.includes(UNPROVEN_SENTENCE[1]), "opened thread line includes the middle unsigned comment");
    view.dispose();

    const middleBefore = await say("bob", "First again");
    await reply("dave", middleBefore.thread, "Middle before team");
    await reply("bob", middleBefore.thread, "Last again");
    await settle(world);
    view = mountView(device, dom, identity, { on: NOTE_KEY, thread: middleBefore.thread });
    await settle(world, dom);
    assert.ok(view.root.textContent?.includes(BEFORE_TEAM_SENTENCE[1]), "opened thread quiet line includes a before-team middle comment");
    view.dispose();
  } finally {
    dom.dispose();
    await device.close();
  }
});

test("comment waiting proof: unsigned reply leaks no colleague name, unsigned claim of me cannot spoof self-participation", async () => {
  const states = new Map<string, ProofStandInAnswer>([
    ["me", "proven"],
    ["bob", "proven"],
    ["carol", { state: "unproven", why: "unsigned" }],
  ]);
  const { world, device, identity, say, reply } = await setup(states);
  try {
    const started = await say("me", "Started by me");
    await reply("carol", started.thread, "Unsigned reply to my thread");
    const spoof = await say("me", "Unsigned claim of me");
    await settle(world);
    const spoofRow = (device.orbit.me.get(comments, spoof.comment) as Comment);
    states.set(spoofRow.$.made.act!, { state: "unproven", why: "unsigned" });
    await settle(world);
    const inbox = waitingThreads({ me: "me", workspace: { kind: "team", name: "Harbour Team" } } as any, () => null, undefined, () => identity);
    const entries = (await inbox.read(device.orbit.me as any)).entries;
    const entry = entries.find(one => one.item === started.thread);
    assert.ok(entry, "thread with proven self-participation stays in inbox");
    assert.equal(entry.from, null, "unsigned reply leaks no colleague/agent name into Found.from");
    assert.equal(entries.some(one => one.item === spoof.thread), false, "unsigned claim of me cannot spoof self-participation");
  } finally {
    await device.close();
  }
});

test("comment side list proof includes ALL visible comments, not only first and last", async t => {
  const states = new Map<string, ProofStandInAnswer>([
    ["me", "proven"],
    ["carol", { state: "unproven", why: "unsigned" }],
  ]);
  const proof = proofStandIn((wrote) => states.get(wrote.act ?? "") ?? states.get(wrote.by?.person ?? "") ?? "proven");
  const reads = {
    byline: ({ by }: any) => ({ you: by?.person === "me", name: by?.person === "lin" ? "Lin Qiao" : "Me", person: by?.person ?? null, agent: null, sure: "known" }),
    author: ({ by }: any) => by?.person ?? null,
    mine: () => ["me"], localAgents: () => [], places: () => [],
    proof: proof as any,
  } as unknown as IdentityReads;
  const idContract = contract({ id: "who-is-who", gives: [give(identityReads, { id: "who-is-who.reads", feature: "identity.me", data: {} })] });
  const idMod: Module = { of: idContract, load: async () => ({ default: implement(idContract, () => ({ gives: { "who-is-who.reads": reads } })) }) };
  const h = await side(t, { workspace: { kind: "team", name: "Harbour Team" }, withGuard: true, extra: [idMod] });
  await h.share("");
  const a = await h.keyOf(A);
  const thread = await h.say(a, "First proven");
  await h.world.finish(h.device.orbit.as({ person: "carol" }, "window").call(replyTo, { thread, text: "Middle unsigned" }));
  const middle = [...h.me.all(comments)].find(one => one.thread === thread && one.said.text === "Middle unsigned")!;
  states.set(middle.$.made.act!, { state: "unproven", why: "unsigned" });
  await h.world.finish(h.me.call(replyTo, { thread, text: "Last proven" }));
  await h.settle();
  await h.go(A);
  const view = await h.open();
  const row = view.row(thread);
  assert.ok(row.querySelector(".orbit-proof-mark"), "side list row includes the middle unsigned comment's proof mark");
});

test("comment isCredited credits old rows and threadProofs handles 2,000 threads with 10,000 comments below 50 ms", () => {
  const checker = proofStandIn({
    oldrow: { state: "unproven", why: "old" },
    forged: { state: "unproven", why: "unsigned" },
  });
  const ctx = { workspace: "team" as const, private: false, identity: { proof: checker } };
  const stamp = (act: string) => ({ act, n: 1, at: "2026-12-30T00:00:00.000Z", device: "d", by: { person: "bob" } }) as any;
  assert.equal(isCredited(proofOf(stamp("oldrow"), ctx)), true, "old rows are credited");
  assert.equal(isCredited(proofOf(stamp("forged"), ctx)), false, "unsigned rows are not credited");
  const threads = Array.from({ length: 2000 }, (_, i) => ({ thread: ("thread:t" + i) as ThreadKey, row: { $: { made: stamp("oldrow"), last: stamp("oldrow"), private: false } } }));
  const comments = Array.from({ length: 10000 }, (_, i) => ({ thread: ("thread:t" + (i % 2000)) as ThreadKey, $: { made: stamp("oldrow"), last: stamp("oldrow"), private: false } }));
  const begin = performance.now();
  const proofs = threadProofs(threads, comments, { workspace: "team" as const, identity: { proof: checker } });
  const ms = performance.now() - begin;
  assert.equal(proofs.size, 2000);
  assert.ok(ms < 50, "threadProofs took " + ms.toFixed(2) + " ms");
});

test("comment proof: a bad-signature stamp with neither key nor group is unproven without identity or with identity loaded", () => {
  const forged = { act: "bad", n: 1, at: "2026-12-30T00:00:00.000Z", device: "dev", by: { person: "bob" } } as any;
  const absent = proofOf(forged, { workspace: "team", private: false });
  assert.equal(absent.state, "unproven", "no identity checker: a stamp with no key and no group is unproven");
  assert.equal(absent.why, "unsigned");
  assert.equal(proofIsProven(absent), false);
  assert.equal(provenSubject(forged, { person: "bob" }, { workspace: "team", private: false }), false);
  const loaded = proofOf(forged, { workspace: "team", private: false, identity: { proof: proofStandIn((wrote) => wrote.key ? "unknown" : { state: "unproven", why: "unsigned" }) } });
  assert.equal(loaded.state, "unproven", "loaded identity: a bad-signature stamp with no key and no group is unproven");
  assert.equal(proofIsProven(loaded), false);
  assert.equal(provenSubject(forged, { person: "bob" }, { workspace: "team", private: false, identity: { proof: proofStandIn((wrote) => wrote.key ? "unknown" : { state: "unproven", why: "unsigned" }) } }), false);
});

test("comment lost thread rows carry proof and talks renders ProofMark when at is null", async () => {
  const unproven = { state: "unproven" as const, why: "unsigned" as const, device: "dev", deviceName: null, signer: null, person: null };
  const identity = { proof: proofStandIn({ x: { state: "unproven", why: "unsigned" } }) as any };
  const rows = attachProof([{ thread: "thread:t1" as ThreadKey }], () => unproven);
  assert.equal(rows[0]?.proof.state, "unproven", "lost row carries proofForTalk");
  const lost = attachProof([{
    thread: "thread:t1" as ThreadKey, first: "Lost words", passage: "quote", count: 1,
    last: { who: ["Somebody not known yet", "Somebody not known yet"] as const, at: null }, state: null, said: null,
  }], () => unproven);
  const dom = domHost();
  try {
    const place = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(place);
    const mounted = mount(dom.host, place, () => talks({ id: "lost-proof", label: ["Threads", "Threads"], rows: lost, onOpen: () => {} }));
    dom.flushFrames();
    assert.ok(place.querySelector(".orbit-proof-mark"), "ProofMark renders when last.at is null");
    assert.ok(place.textContent?.includes(UNPROVEN_SENTENCE[1]) || place.textContent?.length);
    mounted.end();
  } finally {
    dom.dispose();
  }
  assert.equal(threadProof(undefined, [], true, { workspace: "team", identity }).state, "proven");
  assert.equal(threadProof(undefined, [{ $: { made: { act: "x", by: { person: "carol" }, device: "d", group: "g".repeat(20) } as any } }], false, { workspace: "team", identity }).state, "unproven", "threadProof evaluates all comments");
});
