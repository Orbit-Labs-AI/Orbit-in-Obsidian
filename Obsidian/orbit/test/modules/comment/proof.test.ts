import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commentModule, comments, createComment, getThread, updateComment,
  type Comment, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import type { FieldsService } from "../../../src/contracts/editor.ts";
import type { Key, Module } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { cardOf, reactionsByThread } from "../../../src/modules/comment/margin/cards.ts";
import { reactionsOf } from "../../../src/modules/comment/read/match.ts";
import type { CommentIdentity } from "../../../src/modules/comment/rules.ts";
import { drawWindow, type Around, type WindowInput } from "../../../src/modules/comment/window/index.ts";
import { selectionsFor } from "../../../src/modules/comment/selections.ts";
import {
  BEFORE_TEAM_SENTENCE, EARLIER_ORBIT_SENTENCE, proofStandIn, UNPROVEN_CHECK_DEVICE, UNPROVEN_LABEL, UNPROVEN_SENTENCE,
  type ProofStandInAnswer,
} from "../../../src/shared/record-proof.ts";
import { mount, state } from "../../../src/ui/index.ts";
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
  const row = (comment: string) => device.orbit.me.get(comments, comment as never) as Comment;
  return { world, device, identity, say, row };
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
  const card = cardOf(talk, null, undefined, { solo: false, alone: () => false, draw: () => null });
  assert.ok(card.brief.mark, "unsigned margin card carries the quiet icon mark");
  const dom = domHost();
  try {
    const place = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(place);
    const mounted = mount(dom.host, place, () => card.brief.mark!);
    dom.flushFrames();
    assert.ok(place.textContent?.includes(UNPROVEN_SENTENCE[1]), "tooltip carries the shared sentence");
    mounted.end();
    const quiet = cardOf({ ...talk, proof: proven }, null, undefined, { solo: false, alone: () => false, draw: () => null });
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
  const standIn = proofStandIn({ a1: "proven", a2: { state: "unproven", why: "unsigned" } });
  const fieldStamps: Record<string, any> = {
    bob: { act: "a1", n: 1, device: "dev", by: { person: "bob" }, key: K },
    carol: { act: "a2", n: 2, device: "dev", by: { person: "carol" }, group: "g".repeat(20) },
  };
  const personProven = (person: string) => Boolean(fieldStamps[person]) && standIn(fieldStamps[person]).state === "proven";
  assert.deepEqual(reactionsOf(mixed, false, new Set(["bob"]), personProven), [{ person: "bob", is: "like" }], "unsigned reaction is not credited to Carol");
  const byThread = reactionsByThread([mixed], "me", (_row, person) => personProven(person));
  assert.deepEqual([...byThread.values()], [{ like: 1, dislike: 0, mine: null }], "margin reaction counts exclude unproven reaction stamps");
  assert.equal(reactionsOf(mixed, false, new Set(["bob"])).length, 2, "without a proof checker old behavior stays");
});
