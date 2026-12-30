import assert from "node:assert/strict";
import { test } from "node:test";
import { accessModule } from "../../../src/contracts/access.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule, type FileRegister } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { createMember, identityReads, join, type IdentityReads } from "../../../src/contracts/identity.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import {
  ackOf, acknowledgements, coSenderConfirmOf, coSenderConfirms, coSenderKey, confirmCoSender, createMessage, getMessage, listMessages, messageModule, messages, replyWaits, waitOf, withdrawMessage,
  type Message, type MessageKey, type ReplyWait, type CoSenderConfirm, type Acknowledgement,
} from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, files, give, implement, offer, type Module, type Of, type Operation, type Options, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { boardView } from "../../../src/modules/message/board.ts";
import { messageProofPart } from "../../../src/modules/message/item.ts";
import { acknowledgementCounts, confirmCounts, messageProof, replyWaitCounts } from "../../../src/modules/message/proof.ts";
import { discoverTeamRecipients } from "../../../src/modules/message/recipients.ts";
import { mayWithdrawBy, senderWords } from "../../../src/modules/message/words.ts";
import {
  BEFORE_TEAM_SENTENCE, EARLIER_ORBIT_SENTENCE, proofStandIn, UNPROVEN_CHECK_DEVICE, UNPROVEN_LABEL, UNPROVEN_SENTENCE,
  type ProofStandInAnswer,
} from "../../../src/shared/record-proof.ts";
import { World } from "../../kit/world/world.ts";
import { Device } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Mac } from "../delivery/pair.ts";
import { VaultFiles } from "../document/harness.ts";

const K = "K".repeat(43);
const NAMES: Record<string, string> = { ada: "Ada", bob: "Bob", carol: "Carol", dave: "Dave", erin: "Erin", frank: "Frank" };

const extraModules: readonly Module[] = [
  { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
  { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
];

class TeamDevice extends Device {
  readonly vault: VaultFiles;
  constructor(world: World, modules: readonly Module[], person: string) {
    super(world, modules, person);
    this.vault = new VaultFiles(() => world.now, () => {});
  }
  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      workspace: { kind: "team" as const, name: "Harbour Team" },
      services: [...(base.services ?? []), offer(files, this.vault.service)],
    };
  }
}

function callers(device: TeamDevice, world: World, person: string) {
  const run = (who: Pick<Speaker, "call">) => async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(who.call(op, input, op.agent === "never" ? { press: device.orbit.press(), ...options } : options));
  return {
    person: (id: string) => run(id === person ? device.orbit.me : device.orbit.as({ person: id }, "window")),
    agent: (owner: string, id: string) => run(device.orbit.as({ person: owner, agent: { id } }, "agent")),
  };
}

async function setup(states: Map<string, ProofStandInAnswer>) {
  const proof = proofStandIn((wrote) => states.get(wrote.act ?? "") ?? states.get(wrote.by?.person ?? "") ?? "proven");
  const reads = {
    here: () => ({ device: "dev-ada", key: null, code: null, person: "ada", called: "Ada", name: "Mac", agents: [], stoppedBy: [], stoppedKeys: [], restoredConflict: false, waiting: 0, others: [] }),
    localAgents: () => [],
    owner: () => null,
    byline: ({ by }: { readonly by?: { readonly person: string; readonly agent?: { readonly id: string } } }) => ({
      you: by?.person === "ada",
      name: NAMES[by?.person ?? ""] ?? "",
      person: by?.person ?? null,
      agent: by?.agent ? { name: by.agent.id, model: null, mine: false } : null,
      sure: "known",
    }),
    who: (id: string) => id,
    author: ({ by }: { readonly by?: { readonly person: string } }) => by?.person ?? null,
    mine: () => ["ada"],
    places: () => [],
    proof: proof as any,
  } as unknown as IdentityReads;
  const idContract = contract({
    id: "proof-identity-stub",
    gives: [give(identityReads, { id: "proof-identity-stub.reads", feature: "identity.me", data: {} })],
  });
  const idMod: Module = {
    of: idContract,
    load: async () => ({ default: implement(idContract, () => ({ gives: { "proof-identity-stub.reads": reads } })) }),
  };
  const world = new World(991);
  const device = new TeamDevice(world, [...extraModules, idMod], "ada");
  await device.open();
  const call = callers(device, world, "ada");
  const send = (person: string, input: Of<typeof createMessage.input>) =>
    call.person(person)(createMessage, input);
  const row = (key: MessageKey) => device.orbit.me.get(messages, key) as Message;
  const seed = async (of: any, id: string, values: Record<string, unknown>) => {
    await world.finish(device.orbit.store.load(of));
    const table = device.orbit.store.table(of);
    const change = table.change(id, values, true);
    await world.finish(device.orbit.store.commit({
      by: device.orbit.me.by, via: "window", op: "message.proof.seed", do: [change],
    }, undefined, undefined, false));
    await world.finish(device.orbit.still());
  };
  return { world, device, call, send, row, seed, reads, proof };
}

async function settle(world: World, dom?: ReturnType<typeof domHost>) {
  for (let i = 0; i < 6; i += 1) {
    await world.run();
    dom?.flushFrames();
    await new Promise(done => setImmediate(done));
  }
  dom?.flushFrames();
}

function mountBoard(device: TeamDevice, dom: ReturnType<typeof domHost>, speaker: Speaker = device.orbit.me) {
  const { win, host } = dom;
  const root = win.document.createElement("div");
  win.document.body.appendChild(root);
  const controller = new AbortController();
  const stay = device.orbit.stay(speaker, controller.signal);
  const screen = { el: root, signal: controller.signal, host, input: undefined, title: () => {}, close: () => {}, pressed: () => device.orbit.press() };
  const context = {
    workspace: { kind: "team" as const, name: "Harbour Team" },
    now: () => device.world.now,
    device: device.orbit.store.device,
    has: () => false,
    use: () => { throw new Error("no service in board test"); },
    signal: controller.signal,
  } as any;
  boardView({ context, register: () => undefined as unknown as FileRegister | undefined })(screen as any, stay as any);
  return { root, dispose: () => { controller.abort(); root.remove(); } };
}

test("message proof: proven silent, unsigned neutral with icon in board and line when opened, old/before-team quiet line, unknown inspect", async () => {
  const states = new Map<string, ProofStandInAnswer>([
    ["ada", "proven"],
    ["bob", "proven"],
    ["carol", { state: "unproven", why: "unsigned" }],
    ["dave", { state: "proven", why: "before-team", person: "dave" }],
    ["erin", { state: "unproven", why: "old" }],
    ["frank", { state: "unknown", why: "device", signer: K, deviceName: "Phone" }],
  ]);
  const { world, device, send, reads } = await setup(states);
  const dom = domHost();
  try {
    const to = [{ to: "person" as const, person: "ada" }];
    const proven = (await send("bob", { to, title: "Proven", text: "Proven words" })).out.message;
    const unsigned = (await send("carol", { to, title: "Unsigned", text: "Unsigned words" })).out.message;
    const before = (await send("dave", { to, title: "Before", text: "Before team words" })).out.message;
    const old = (await send("erin", { to, title: "Old", text: "Old words" })).out.message;
    const unknown = (await send("frank", { to, title: "Unknown", text: "Unknown words" })).out.message;
    await settle(world);

    const listed = (await world.finish(device.orbit.me.call(listMessages, {}))).out.messages;
    const find = (key: MessageKey) => listed.find(one => one.message === key)!;
    assert.equal(find(proven).from?.person, "bob");
    assert.equal(find(unsigned).from, null, "unsigned message never credits Carol in reads");
    const detail = (await world.finish(device.orbit.me.call(getMessage, { message: unsigned }))).out;
    assert.equal(detail.message.from, null);
    const sourceRow = (device.orbit.me.get(messages, unsigned) as Message);
    const words = senderWords(sourceRow, { me: "ada", workspace: "team", device: device.orbit.store.device, identity: reads, nameOf: id => id });
    assert.equal(words[1].includes("Carol"), false, "senderWords keeps unsigned message neutral");
    assert.ok(words[1].includes("Somebody not known yet"), "senderWords shows neutral attribution");

    const board = mountBoard(device, dom);
    await settle(world, dom);
    const rowEl = (key: MessageKey) => board.root.querySelector<HTMLElement>('[data-id="' + key + '"]')!;
    assert.ok(rowEl(proven), "board row missing: " + board.root.innerHTML.slice(0, 600) + " errors=" + dom.errors.map(String).join(" | "));
    assert.equal(rowEl(proven).querySelector(".orbit-proof-mark"), null, "proven board row shows no sign");
    assert.ok(rowEl(unsigned).querySelector(".orbit-proof-mark"), "unsigned board row shows the quiet icon");
    assert.equal(rowEl(unsigned).textContent?.includes("Carol") ?? false, false, "unsigned board row never credits Carol");
    assert.equal(rowEl(before).querySelector(".orbit-proof-mark"), null, "before-team board row shows no sign");
    assert.equal(rowEl(old).querySelector(".orbit-proof-mark"), null, "old board row shows no sign");
    assert.ok(rowEl(unknown).querySelector(".orbit-proof-mark"), "unknown board row shows the quiet icon");
    board.dispose();

    // opened detail proof line via the message.proof part
    const part = messageProofPart({ context: device.orbit as any, register: () => undefined, identity: () => reads });
    const partText = async (key: MessageKey) => {
      const root = dom.win.document.createElement("div");
      dom.win.document.body.appendChild(root);
      const controller = new AbortController();
      const stay = device.orbit.stay(device.orbit.me, controller.signal);
      const screen = { el: root, signal: controller.signal, host: dom.host, input: { item: key, at: null }, title: () => {}, close: () => {}, pressed: () => device.orbit.press() };
      part.draw(screen as any, stay as any);
      await settle(world, dom);
      const text = root.textContent ?? "";
      return { text, root, done: () => { controller.abort(); root.remove(); } };
    };

    let opened = await partText(proven);
    await settle(world, dom);
    assert.equal(opened.text.includes(UNPROVEN_SENTENCE[1]) || opened.text.includes(BEFORE_TEAM_SENTENCE[1]) || opened.text.includes(EARLIER_ORBIT_SENTENCE[1]), false, "proven opened message shows no proof line");
    opened.done();

    opened = await partText(unsigned);
    await settle(world, dom);
    assert.ok(opened.text.includes(UNPROVEN_SENTENCE[1]), "opened unsigned message shows the shared sentence");
    opened.done();

    opened = await partText(before);
    await settle(world, dom);
    assert.ok(opened.text.includes(BEFORE_TEAM_SENTENCE[1]), "opened before-team message shows the quiet line");
    opened.done();

    opened = await partText(old);
    await settle(world, dom);
    assert.ok(opened.text.includes(EARLIER_ORBIT_SENTENCE[1]), "opened old message shows the quiet line");
    opened.done();

    opened = await partText(unknown);
    await settle(world, dom);
    assert.ok(opened.text.includes(UNPROVEN_SENTENCE[1]));
    const inspect = [...opened.root.querySelectorAll("button")].find(one => one.textContent?.includes(UNPROVEN_CHECK_DEVICE[1]));
    assert.ok(inspect, "unknown device offers Show the device");
    opened.done();
  } finally {
    dom.dispose();
    await device.close();
  }
});

test("recipient history offers a writer and their agent only while the record credits them", { tags: ["message.recipients"] }, async t => {
  const states = new Map<string, ProofStandInAnswer>([["bob", "unknown"]]);
  const { device, call, reads, row } = await setup(states);
  t.after(() => device.close());
  const { out } = await call.agent("bob", "pi")(createMessage, { to: [{ to: "person", person: "ada" }], text: "Take a look." });
  const history = [row(out.message)];
  const choices = () => discoverTeamRecipients({ me: "ada", identity: reads, history }).map(one => one.id).sort();
  const base = ["everyone", "person:ada"];
  assert.deepEqual(choices(), base);
  states.set("bob", "proven");
  assert.deepEqual(choices(), ["agent:bob:pi", ...base, "person:bob"]);
  states.set("bob", { state: "proven", person: "gh-bob" });
  const listed = discoverTeamRecipients({
    me: "ada", identity: reads, history,
    members: [{ key: "gh-bob", name: "Bob", stands: "confirmed", ids: ["bob"], left: false }],
  });
  assert.deepEqual(listed.map(one => one.id).sort(), ["agent:bob:pi", ...base, "person:bob"]);
  states.set("bob", "unproven");
  assert.deepEqual(choices(), base);
});

test("message secondary records: unsigned coSenderConfirms, acknowledgements and replyWaits never count for the colleague", async () => {
  const states = new Map<string, ProofStandInAnswer>([
    ["ada", "proven"],
    ["bob", { state: "unproven", why: "unsigned" }],
  ]);
  const { world, device, send, seed, proof } = await setup(states);
  try {
    const msg = (await send("ada", {
      to: [{ to: "person", person: "bob" }],
      with: [{ to: "person", person: "bob" }],
      title: "Confirm and ack", text: "Please confirm and got it",
    })).out.message;
    const at = "2026-12-30T00:00:00.000Z";
    const confirmId = coSenderConfirmOf(msg, coSenderKey({ to: "person", person: "bob" }));
    const ackId = ackOf(msg, "bob");
    const waitId = waitOf(msg, "bob");
    await seed(coSenderConfirms, confirmId, { message: msg, sender: { to: "person", person: "bob" }, confirmed: true, at });
    await seed(acknowledgements, ackId, { message: msg, person: "bob", at });
    await seed(replyWaits, waitId, { message: msg, person: "bob", status: "waiting", at });
    await settle(world);
    const confirmRow = device.orbit.me.get(coSenderConfirms, confirmId) as CoSenderConfirm;
    const ackRow = device.orbit.me.get(acknowledgements, ackId) as Acknowledgement;
    const waitRow = device.orbit.me.get(replyWaits, waitId) as ReplyWait;
    for (const one of [confirmRow, ackRow, waitRow]) {
      assert.ok(one.$.made.act);
      states.set(one.$.made.act!, { state: "unproven", why: "unsigned" });
    }
    await settle(world);

    const read = async () => (await world.finish(device.orbit.me.call(getMessage, { message: msg }))).out;
    let full = await read();
    assert.equal(full.coSenders.find(one => one.sender.to === "person" && one.sender.person === "bob")?.confirmed, false, "unsigned co-sender confirmation does not count");
    assert.equal(full.gotIt.length, 0, "unsigned acknowledgement does not count");
    assert.equal(full.waitingPeople.length, 0, "unsigned replyWait does not count");

    // A forged replyWait must not pull a message addressed to somebody else into Bob's list.
    const forCarol = (await send("ada", { to: [{ to: "person", person: "carol" }], title: "For Carol", text: "Only Carol" })).out.message;
    await seed(replyWaits, waitOf(forCarol, "bob"), { message: forCarol, person: "bob", status: "waiting", at });
    await settle(world);
    const forgedWait = device.orbit.me.get(replyWaits, waitOf(forCarol, "bob")) as ReplyWait;
    assert.ok(forgedWait?.$.made.act);
    states.set(forgedWait.$.made.act!, { state: "unproven", why: "unsigned" });
    await settle(world);
    assert.equal(proof(forgedWait.$.made).state, "unproven", `forged wait proof: ${JSON.stringify(proof(forgedWait.$.made))}`);
    const bob = callers(device, world, "ada").person("bob");
    let bobList = (await bob(listMessages, {})).out.messages.map(one => one.message);
    assert.equal(bobList.includes(forCarol), false, "unsigned replyWait does not expose a message to Bob: " + JSON.stringify({ bobList, forCarol, proof: proof(forgedWait.$.made) }));
    const waitingForBob = (await world.finish(device.orbit.me.call(listMessages, { waiting: true }))).out.messages.map(one => one.message);
    assert.equal(waitingForBob.includes(msg), false, "unsigned replyWait does not put message on waiting filter");

    // A proven act signed by somebody else must not count for Bob.
    for (const one of [confirmRow, ackRow, waitRow]) states.set(one.$.made.act!, { state: "proven", person: "mallory" });
    states.set(forgedWait.$.made.act!, { state: "proven", person: "mallory" });
    await settle(world);
    full = await read();
    assert.equal(full.coSenders.find(one => one.sender.to === "person" && one.sender.person === "bob")?.confirmed, false, "Mallory's proven act does not confirm as Bob");
    assert.equal(full.gotIt.length, 0, "Mallory's proven act does not acknowledge as Bob");
    assert.equal(full.waitingPeople.length, 0, "Mallory's proven replyWait does not count for Bob");
    bobList = (await bob(listMessages, {})).out.messages.map(one => one.message);
    assert.equal(bobList.includes(forCarol), false, "Mallory's proven replyWait does not expose a message to Bob");

    // With the rows proven by their own subjects, they count again.
    states.set(confirmRow.$.made.act!, { state: "proven", person: "bob" });
    states.set(ackRow.$.made.act!, { state: "proven", person: "bob" });
    states.set(waitRow.$.made.act!, { state: "proven", person: "ada" });
    states.set(forgedWait.$.made.act!, { state: "proven", person: "ada" });
    await settle(world);
    full = await read();
    assert.equal(full.coSenders.find(one => one.sender.to === "person" && one.sender.person === "bob")?.confirmed, true, "proven co-sender confirmation counts");
    assert.deepEqual(full.gotIt.map(one => one.person), ["bob"], "proven acknowledgement counts");
    assert.deepEqual(full.waitingPeople.map(one => one.person), ["bob"], "proven replyWait counts");
    bobList = (await bob(listMessages, {})).out.messages.map(one => one.message);
    assert.equal(bobList.includes(forCarol), true, "proven replyWait makes message concerned to Bob");
    const waitingProven = (await world.finish(device.orbit.me.call(listMessages, { waiting: true }))).out.messages.map(one => one.message);
    assert.equal(waitingProven.includes(msg), true, "proven replyWait puts message on waiting filter");
  } finally {
    await device.close();
  }
});


test("message proof evaluates [made,last]: an unsigned last edit loses colleague credit", () => {
  const identity = {
    proof: proofStandIn({
      m1: { state: "proven", person: "bob" },
      e1: { state: "unproven", why: "unsigned" },
      m2: { state: "proven", person: "bob" },
      e2: { state: "proven", person: "bob" },
    }),
    byline: ({ by }: any) => ({ you: by?.person === "ada", name: by?.person === "bob" ? "Bob" : "Ada", person: by?.person ?? null, agent: null, sure: "known" }),
  } as unknown as IdentityReads;
  const stamp = (act: string, extra: Record<string, unknown> = {}) => ({ act, n: 1, at: "2026-12-30T00:00:00.000Z", device: "dev-bob", by: { person: "bob" }, ...extra });
  const edited = { automatic: false, asWritten: undefined, $: { made: stamp("m1", { key: K }), last: stamp("e1", { group: "g".repeat(20) }), private: false } } as unknown as Message;
  assert.equal(messageProof(edited, { workspace: "team", identity })?.state, "unproven");
  const words = senderWords(edited, { me: "ada", workspace: "team", device: "dev-ada", identity, nameOf: id => id });
  assert.equal(words[1].includes("Bob"), false, "unsigned last edit loses colleague attribution");
  assert.ok(words[1].includes("Somebody not known yet"));
  const clean = { ...edited, $: { ...edited.$, made: stamp("m2", { key: K }), last: stamp("e2", { key: K }) } } as unknown as Message;
  assert.equal(messageProof(clean, { workspace: "team", identity })?.state, "proven");
  assert.equal(senderWords(clean, { me: "ada", workspace: "team", device: "dev-ada", identity, nameOf: id => id })[1], "Bob");
});

test("message secondary proof binds the subject and replyWait author/status edits (Mallory cannot forge Bob)", () => {
  const identity = { proof: proofStandIn("proven") } as unknown as IdentityReads;
  const stamp = (act: string, person: string, agent?: string) => ({ act, n: 1, at: "2026-12-30T00:00:00.000Z", device: "d", by: { person, ...(agent ? { agent: { id: agent } } : {}) }, key: K });
  const row = (made: any, last: any, extra: Record<string, unknown> = {}) => ({ $: { made, last, private: false }, ...extra }) as any;
  assert.equal(acknowledgementCounts(identity, "team", row(stamp("a1", "mallory"), stamp("a1", "mallory"), { person: "bob" })), false, "Mallory cannot acknowledge as Bob");
  assert.equal(acknowledgementCounts(identity, "team", row(stamp("a2", "bob"), stamp("a2", "bob"), { person: "bob" })), true);
  assert.equal(acknowledgementCounts(identity, "team", row(stamp("a3", "bob", "pi"), stamp("a3", "bob", "pi"), { person: "bob" })), false, "acks are human-only");
  const sender = { to: "person", person: "bob" };
  assert.equal(confirmCounts(identity, "team", row(stamp("c1", "mallory"), stamp("c1", "mallory"), { confirmed: true, sender }), sender), false);
  assert.equal(confirmCounts(identity, "team", row(stamp("c2", "bob"), stamp("c2", "bob"), { confirmed: true, sender }), sender), true);
  const agentSender = { to: "agent", person: "bob", agent: "pi" };
  assert.equal(confirmCounts(identity, "team", row(stamp("c3", "bob"), stamp("c3", "bob"), { confirmed: true, sender: agentSender }), agentSender), false, "agent co-sender needs the agent stamp");
  assert.equal(confirmCounts(identity, "team", row(stamp("c4", "bob", "pi"), stamp("c4", "bob", "pi"), { confirmed: true, sender: agentSender }), agentSender), true);
  const message = row(stamp("m1", "bob"), stamp("m1", "bob"));
  const wait = (made: any, last: any) => row(made, last, { person: "bob" });
  const edit = (act: string, person: string) => ({ ...stamp(act + "e", person), act: act + "e" });
  assert.equal(replyWaitCounts(message, wait(stamp("w1", "mallory"), stamp("w1", "mallory")), identity, "team"), false, "Mallory cannot create Bob's replyWait");
  assert.equal(replyWaitCounts(message, wait(stamp("w2", "bob"), stamp("w2", "bob")), identity, "team"), true);
  assert.equal(replyWaitCounts(message, wait(stamp("w3", "bob"), edit("w3", "mallory")), identity, "team"), false, "Mallory cannot edit Bob's replyWait");
  assert.equal(replyWaitCounts(message, wait(stamp("w4", "bob"), edit("w4", "bob")), identity, "team"), true, "message author may edit Bob's replyWait");
  assert.equal(replyWaitCounts(message, wait(stamp("w5", "bob"), edit("w5", "carol")), identity, "team"), false, "another colleague cannot edit Bob's replyWait");
  const carolWait = row(stamp("w6", "bob"), edit("w6", "carol"), { person: "carol" });
  assert.equal(replyWaitCounts(message, carolWait, identity, "team"), true, "wait.person may mark a reply");
});

test("message secondary proof handles a missing last stamp", () => {
  const identity = {
    proof: proofStandIn({ madeBob: { state: "proven", person: "bob" } }),
  } as unknown as IdentityReads;
  const stamp = (act: string, person: string) => ({ act, n: 1, at: "2026-12-30T00:00:00.000Z", device: "d", by: { person }, key: K });
  const row = (made: any, last: any, extra: Record<string, unknown> = {}) => ({ $: { made, last, private: false }, ...extra }) as any;
  const sender = { to: "person", person: "bob" };
  const made = stamp("madeBob", "bob");
  assert.equal(acknowledgementCounts(identity, "team", row(made, undefined, { person: "bob" })), true, "acknowledgement counts when $.last is undefined");
  assert.equal(confirmCounts(identity, "team", row(made, undefined, { confirmed: true, sender }), sender), true, "coSenderConfirm counts when $.last is undefined");
});

test("a prelisted co-sender and the writer both see the signed confirmation for the invited ID", { tags: ["message.co-senders"] }, async t => {
  const writer = new Mac("Writer", 31), phone = new Mac("Phone", 32);
  for (const mac of [writer, phone]) {
    mac.messages = mac.signs = true;
    await mac.open();
    t.after(() => mac.orbit.close());
  }
  await phone.copy(writer);
  await writer.copy(phone);
  await phone.trust(writer);
  const { added: [key] } = await writer.press(createMember, { members: [{ name: "Lin", username: "lin" }] });
  assert.ok(key);
  await writer.trust(phone, key);
  await phone.copy(writer);
  await phone.press(join, { as: key, name: "Lin" });
  await writer.copy(phone);
  await phone.copy(writer);
  const { message } = await writer.press(createMessage, {
    text: "Can we send this together?", to: [{ to: "everyone" }], with: [{ to: "person", person: phone.person }],
  });
  await phone.copy(writer);
  assert.equal((await phone.orbit.me.call(getMessage, { message })).out.coSenders[0]?.confirmed, false);
  assert.equal((await phone.press(confirmCoSender, { message })).confirmed, true);
  assert.equal((await phone.orbit.me.call(getMessage, { message })).out.coSenders[0]?.confirmed, true);
  await writer.copy(phone);
  await writer.rest();
  const confirmation = [...writer.orbit.me.all(coSenderConfirms)].find(row => row.message === message);
  assert.equal(confirmation?.confirmed, true);
  assert.equal(confirmation?.sender?.person, phone.person);
  assert.equal(confirmation?.$.made.by?.person, phone.person);
  const proof = confirmation && writer.identity.proof?.(confirmation.$.made);
  assert.equal(proof?.state, "proven");
  assert.equal(proof?.person, key);
  const invited = { to: "person", person: phone.person };
  assert.equal(confirmCounts(writer.identity, "team", confirmation, { to: "person", person: "Lin" }), false);
  assert.equal(confirmCounts(writer.identity, "team", confirmation, { to: "person", person: key }), false);
  assert.equal(confirmCounts(writer.identity, "team", { ...confirmation, sender: { to: "person", person: "other" } }, invited), false);
  const unverified = { ...writer.identity, proof: proofStandIn("unproven") };
  assert.equal(confirmCounts(unverified, "team", confirmation, invited), false);
  assert.equal((await writer.orbit.me.call(getMessage, { message })).out.coSenders[0]?.confirmed, true, "the writer should see Lin’s confirmed signature");
});

test("message secondary proof binds every stamp to the subject", () => {
  const identity = {
    proof: proofStandIn({
      madeBob: { state: "proven", person: "bob" },
      lastMallory: { state: "proven", person: "mallory" },
    }),
  } as unknown as IdentityReads;
  const stamp = (act: string, person: string) => ({ act, n: 1, at: "2026-12-30T00:00:00.000Z", device: "d", by: { person }, key: K });
  const row = (made: any, last: any, extra: Record<string, unknown> = {}) => ({ $: { made, last, private: false }, ...extra }) as any;
  const sender = { to: "person", person: "bob" };
  const made = stamp("madeBob", "bob");
  const last = stamp("lastMallory", "bob");
  assert.equal(acknowledgementCounts(identity, "team", row(made, last, { person: "bob" })), false, "Mallory's proven last edit does not acknowledge as Bob");
  assert.equal(confirmCounts(identity, "team", row(made, last, { confirmed: true, sender }), sender), false, "Mallory's proven last edit does not confirm as Bob");
});

test("mayWithdrawBy requires the stamp's proven person to be the claimed author", () => {
  const identity = {
    proof: proofStandIn({
      malloryClaim: { state: "proven", person: "mallory" },
      adaReal: { state: "proven", person: "ada" },
    }),
  } as unknown as IdentityReads;
  const stamp = (act: string, person: string) => ({ act, n: 1, at: "2026-12-30T00:00:00.000Z", device: "d", by: { person }, key: K });
  const row = (made: any) => ({ $: { made, private: false } }) as any;
  assert.equal(mayWithdrawBy(row(stamp("malloryClaim", "ada")), { person: "ada" }, "team", identity), false, "a proven Mallory stamp claiming Ada cannot withdraw as Ada");
  assert.equal(mayWithdrawBy(row(stamp("adaReal", "ada")), { person: "ada" }, "team", identity), true, "a proven Ada stamp withdraws as Ada");
});

test("message ownership: unsigned claim of me is not from-me; tampered self message shows ProofMark; mayWithdraw needs proven made", async () => {
  const states = new Map<string, ProofStandInAnswer>([["ada", "proven"], ["bob", "proven"]]);
  const { world, device, send, row, reads } = await setup(states);
  const dom = domHost();
  try {
    const forged = (await send("ada", { to: [{ to: "person", person: "bob" }], title: "Forged", text: "Claimed words" })).out.message;
    await settle(world);
    const forgedRow = row(forged);
    assert.ok(forgedRow.$.made.act);
    states.set(forgedRow.$.made.act!, { state: "unproven", why: "unsigned" });
    await settle(world);
    assert.equal((await world.finish(device.orbit.me.call(listMessages, {}))).out.messages.some(one => one.message === forged), false, "unsigned claim of me is not from-me");
    const bob = callers(device, world, "ada").person("bob");
    const bobList = (await bob(listMessages, {})).out.messages;
    assert.ok(bobList.some(one => one.message === forged), "incoming unproven message addressed to Bob remains visible");
    assert.equal(bobList.find(one => one.message === forged)?.from, null, "unsigned sender is not credited");
    const forgedRevision = row(forged).$.revision;
    await assert.rejects(() => world.finish(device.orbit.me.call(withdrawMessage, { message: forged }, { expect: forgedRevision })), (error: any) => error.code === "not-yours");
    const boardAda = mountBoard(device, dom);
    await settle(world, dom);
    assert.equal(Boolean(boardAda.root.querySelector('[data-id="' + forged + '"]')), false, "unsigned claim of me is not in my sent group");
    boardAda.dispose();
    const boardBob = mountBoard(device, dom, device.orbit.as({ person: "bob" }, "window"));
    await settle(world, dom);
    const rowEl = boardBob.root.querySelector<HTMLElement>('[data-id="' + forged + '"]');
    assert.ok(rowEl);
    assert.ok(rowEl.querySelector(".orbit-proof-mark"), "recipient board row shows ProofMark");
    assert.equal(rowEl.textContent?.includes("Ada") ?? false, false, "forged sender never credited: " + rowEl.textContent);
    assert.ok(rowEl.textContent?.includes("Somebody not known yet"));
    boardBob.dispose();

    const tampered = (await send("ada", { to: [{ to: "person", person: "bob" }], title: "Mine", text: "Written by me" })).out.message;
    await settle(world);
    const before = row(tampered);
    await world.finish(device.orbit.store.load(messages));
    const table = device.orbit.store.table(messages);
    await world.finish(device.orbit.store.commit({
      by: device.orbit.me.by, via: "window", op: "message.proof.edit", do: [table.change(tampered, { title: "Tampered" })],
    }, undefined, undefined, false));
    await world.finish(device.orbit.still());
    await settle(world);
    const after = row(tampered);
    assert.ok(after.$.last.act && after.$.last.act !== before.$.made.act, "tampering produced a last stamp");
    states.set(after.$.made.act!, { state: "proven", person: "ada" });
    states.set(after.$.last.act!, { state: "unproven", why: "unsigned" });
    await settle(world);
    assert.equal(messageProof(after, { workspace: "team", identity: reads })?.state, "unproven");
    assert.equal((await world.finish(device.orbit.me.call(listMessages, {}))).out.messages.some(one => one.message === tampered), true, "tampered own message stays from-me");
    const board = mountBoard(device, dom);
    await settle(world, dom);
    const selfRow = board.root.querySelector<HTMLElement>('[data-id="' + tampered + '"]');
    assert.ok(selfRow);
    assert.ok(selfRow.querySelector(".orbit-proof-mark"), "from-me board row shows ProofMark when proofNeedsSign");
    board.dispose();
  } finally {
    dom.dispose();
    await device.close();
  }
});


test("messageProofPart subscribes to identityReads: unproven before identity loads, cleared once identity proves it", async () => {
  const states = new Map<string, ProofStandInAnswer>([["ada", "proven"], ["bob", "proven"]]);
  const { world, device, send, row, reads } = await setup(states);
  const dom = domHost();
  const controller = new AbortController();
  const root = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(root);
  try {
    const msg = (await send("bob", { to: [{ to: "person", person: "ada" }], title: "Late identity", text: "Still here" })).out.message;
    await settle(world);
    const source = row(msg);
    states.set(source.$.made.act!, "proven");
    await settle(world);
    const realStay = device.orbit.stay(device.orbit.me, controller.signal);
    let deliver: ((items: readonly unknown[]) => void) | undefined;
    const customStay = Object.create(realStay);
    Object.defineProperty(customStay, "items", {
      value: (point: unknown, show: (items: readonly unknown[]) => void) => {
        if (point === identityReads) { deliver = show; return () => {}; }
        return realStay.items(point as never, show as never);
      },
    });
    const part = messageProofPart({ context: device.orbit as any, register: () => undefined, identity: () => undefined });
    const screen = { el: root, signal: controller.signal, host: dom.host, input: { item: msg, at: null }, title: () => {}, close: () => {}, pressed: () => device.orbit.press() };
    part.draw(screen as any, customStay as any);
    await settle(world, dom);
    assert.ok(root.textContent?.includes(UNPROVEN_SENTENCE[1]), "unproven mark appears before identity loads because the stamp has no key");
    assert.ok(deliver, "messageProofPart subscribed to identityReads");
    deliver!([{ code: reads }]);
    await settle(world, dom);
    assert.equal(root.textContent?.includes(UNPROVEN_SENTENCE[1]) ?? false, false, "mark clears once identity proves the stamp");
  } finally {
    controller.abort();
    root.remove();
    dom.dispose();
    await device.close();
  }
});

test("message board folds Written by me only when another non-empty group stands beside it", async () => {
  const states = new Map<string, ProofStandInAnswer>([["ada", "proven"], ["bob", "proven"]]);
  const { world, device, send } = await setup(states);
  const dom = domHost();
  try {
    const mine = (await send("ada", { to: [{ to: "person", person: "bob" }], title: "Mine one", text: "Written by me" })).out.message;
    await settle(world);
    let board = mountBoard(device, dom);
    await settle(world, dom);
    assert.ok(board.root.querySelector('[data-id="' + mine + '"]'), "the only non-empty group (sent) stands open");
    board.dispose();

    const other = (await send("bob", { to: [{ to: "person", person: "ada" }], title: "From Bob", text: "To me" })).out.message;
    await settle(world);
    board = mountBoard(device, dom);
    await settle(world, dom);
    const sentRowVisible = Boolean(board.root.querySelector('[data-id="' + mine + '"]'));
    const otherVisible = Boolean(board.root.querySelector('[data-id="' + other + '"]'));
    assert.equal(otherVisible, true, "the to-me group stands open");
    assert.equal(sentRowVisible, false, "sent group is folded when another non-empty group exists");
    board.dispose();
  } finally {
    dom.dispose();
    await device.close();
  }
});
