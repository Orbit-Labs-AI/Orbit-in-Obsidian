import assert from "node:assert/strict";
import { test } from "node:test";
import { requests, type RequestRow } from "../../../src/contracts/agent.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule, type ItemNow } from "../../../src/contracts/detail.ts";
import { ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { inboxModule, listWaiting, marks, updateEntries, waiting as waitingPoint, type Found, type WaitingSource } from "../../../src/contracts/inbox.ts";
import {
  acknowledgeMessage, askPeople, coSenderConfirms, confirmCoSender, createMessage, endWaiting, getMessage, listMessages, markedAs, messageModule, messages, messageWithdrawn, withdrawMessage,
  type CoSender, type Message,
} from "../../../src/contracts/message.ts";
import { identityReads, join, members, removeDevice, type IdentityReads, type Member } from "../../../src/contracts/identity.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, give, implement, updateSettings, type Context, type Eye, type Module, type Operation, type Options, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import type { Actor } from "../../../src/contracts/access.ts";
import { messageItemCode } from "../../../src/modules/message/item.ts";
import { readOps } from "../../../src/modules/message/read.ts";
import { boardUpdateEntries } from "../../../src/modules/message/board.ts";
import { discoverSoloRecipients, discoverTeamRecipients, somebodies, teamParticipants } from "../../../src/modules/message/recipients.ts";
import { mayChangeAcknowledgement, mayChangeCoSenderConfirm, mayChangeMessage, mayChangeReplyWait } from "../../../src/modules/message/rules.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { World } from "../../kit/world/world.ts";
import { listedPair, type Mac } from "../delivery/pair.ts";
import { VaultDevice as BaseVaultDevice } from "../document/harness.ts";

const extraModules: readonly Module[] = [
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
  { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
];

const provenContract = contract({ id: "proven-identity-stub", gives: [give(identityReads, { id: "proven-identity-stub.reads", feature: "identity.me", data: {} })] });
const provenReads = {
  here: () => ({ device: "dev-test", key: null, code: null, person: "me", called: "Me", name: "Mac", agents: [], stoppedBy: [], stoppedKeys: [], restoredConflict: false, waiting: 0, others: [] }),
  localAgents: () => [],
  owner: () => null,
  byline: ({ by }: any) => ({ you: by?.person === "me", name: by?.person ?? "", person: by?.person ?? null, agent: by?.agent ? { name: by.agent.id, model: null, mine: false } : null, sure: "known" }),
  who: (id: string) => id,
  author: ({ by }: any) => by?.person ?? null,
  mine: () => ["me"],
  places: () => [],
  proof: proofStandIn("proven"),
} as unknown as IdentityReads;
const provenIdentity: Module = { of: provenContract, load: async () => ({ default: implement(provenContract, () => ({ gives: { "proven-identity-stub.reads": provenReads } })) }) };

class WorkspaceDevice extends BaseVaultDevice {
  readonly #kind: "solo" | "team";
  constructor(world: World, kind: "solo" | "team", person: string, more: readonly Module[] = []) {
    super(world, [...extraModules, provenIdentity, ...more], person);
    this.#kind = kind;
  }
  override setup(): Setup {
    const base = super.setup();
    return { ...base, workspace: { kind: this.#kind, name: this.#kind === "team" ? "Harbour Team" : "Solo" } };
  }
}

function callers(device: WorkspaceDevice, world: World) {
  const run = (who: Pick<Speaker, "call">) => async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(who.call(op, input, op.agent === "never" ? { press: device.orbit.press(), ...options } : options));
  return {
    person: (id: string) => run(id === device.person ? device.orbit.me : device.orbit.as({ person: id }, "window")),
    agent: (person: string, id: string) => run(device.orbit.as({ person, agent: { id } }, "agent")),
  };
}

const only = (code: string) => (error: unknown) => {
  assert.equal((error as { code?: unknown })?.code, code, String(error));
  return true;
};

test("message note searches exclude moved private paths and mask a deleted note after its folder becomes private", { tags: ["message.find", "message.with-context"] }, async t => {
  const world = new World(9104);
  const team = new WorkspaceDevice(world, "team", "gh-alice", [{ of: guardModule, load: () => import("../../../src/modules/guard/index.ts") }]);
  team.vault.seed("SecretDept/Layoffs2026.md", "# Layoffs");
  team.vault.seed("Notes/SalaryAudit.md", "# Salary");
  const orbit = await team.open();
  t.after(() => team.close());
  await world.finish(orbit.part("guard").start());
  orbit.setRole("maintainer");
  const setPrivate = async (folder: string | null) => {
    await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } }, { press: orbit.press() }));
    await world.finish(orbit.still());
  };
  await setPrivate("Private");
  const { person, agent } = callers(team, world), alice = person("gh-alice"), pi = agent("gh-alice", "pi");
  const { out: { file: layoffs } } = await alice(ensureFile, { path: "SecretDept/Layoffs2026.md" });
  const { out: { file: salary } } = await alice(ensureFile, { path: "Notes/SalaryAudit.md" });
  const { out: { message } } = await alice(createMessage, {
    to: [{ to: "agent", person: "gh-alice", agent: "pi" }], title: "Update", text: "Check status", about: [layoffs, salary],
  });
  const search = async (note: string) => (await pi(listMessages, { note })).out.messages.length;
  assert.equal(await search("SalaryAudit"), 1);
  await world.finish(orbit.store.commit({
    by: orbit.me.by, via: "test", op: "document.register", do: [
      { in: registeredFiles.id, id: layoffs, set: { gone: true }, seen: [orbit.me.get(registeredFiles, layoffs)!.$.last.act] },
      { in: registeredFiles.id, id: salary, set: { path: "Private/SalaryAudit.md" }, seen: [orbit.me.get(registeredFiles, salary)!.$.last.act] },
    ],
  }, orbit.me.signal));
  await setPrivate("SecretDept");
  assert.equal(await search("SalaryAudit"), 0);
  assert.equal((await pi(listMessages, { about: salary })).out.messages.length, 0);
  await setPrivate(null);
  assert.equal(await search("Layoffs2026"), 0);
  await setPrivate("SecretDept");
  for (const note of ["SalaryAudit", "Private/SalaryAudit.md", salary, "Layoffs2026", layoffs]) assert.equal(await search(note), 0, note);
  const { out } = await pi(getMessage, { message });
  assert.deepEqual(out.about.map(one => [one.path, one.title]), [[null, null], [null, null]]);
});

test("a person who joined under a listed name can confirm the invitation selected before any prior message", { tags: ["message.co-senders", "message.recipients"] }, async t => {
  const { writer, phone, key } = await listedPair(t);
  await writer.trust(phone, key);
  await phone.copy(writer);
  await phone.press(join, { as: key, name: "Lin" });
  await writer.copy(phone);
  await phone.copy(writer);
  let roster: readonly Member[] = [];
  const stop = writer.orbit.me.items(members, ([one]) => { roster = one?.code?.list() ?? []; });
  await writer.rest();
  stop();
  assert.ok(roster.some(one => one.name === "Lin" && one.stands === "confirmed" && one.ids.includes(phone.person)));
  const options = discoverTeamRecipients({ me: writer.person, identity: writer.identity, members: roster });
  const lin = teamParticipants(options, writer.person, writer.identity).people.find(one => one.option.person?.name === "Lin");
  assert.ok(lin);
  assert.deepEqual(lin.recipient, { to: "person", person: phone.person });
  const { message } = await writer.press(createMessage, {
    text: "Can we send this together?", to: [{ to: "everyone" }], with: [lin.recipient],
  });
  await phone.copy(writer);
  assert.equal((await phone.orbit.me.call(getMessage, { message })).out.coSenders[0]?.confirmed, false);
  assert.equal((await phone.press(confirmCoSender, { message })).confirmed, true);
  assert.equal((await phone.orbit.me.call(getMessage, { message })).out.coSenders[0]?.confirmed, true);
  await writer.copy(phone);
  const again = discoverTeamRecipients({ me: writer.person, identity: writer.identity, members: roster, history: [writer.orbit.me.get(messages, message)!] });
  assert.deepEqual(teamParticipants(again, writer.person, writer.identity).people.map(one => one.recipient.person), [phone.person]);
  await writer.rest();
  const confirmation = [...writer.orbit.me.all(coSenderConfirms)].find(row => row.message === message);
  assert.equal(confirmation?.confirmed, true);
  assert.equal(confirmation?.sender?.person, phone.person);
  assert.equal(confirmation?.$.made.by?.person, phone.person);
  assert.equal((await writer.orbit.me.call(getMessage, { message })).out.coSenders[0]?.confirmed, true, "the writer should see Lin’s confirmed signature");
});

test("one listed person under both keys has one invitation, request and Inbox entry", { tags: ["message.recipients", "message.co-senders", "message.ask-people"] }, async t => {
  const { writer, phone, key } = await listedPair(t);
  const names = [key, phone.person], to = names.map(person => ({ person, to: "person" as const }));
  const { message } = await writer.press(createMessage, { text: "One copy", to, with: to, askReply: names });
  await writer.trust(phone, key);
  await phone.copy(writer);
  const read = async (mac: Mac) => (await mac.orbit.me.call(getMessage, { message })).out;
  for (const mac of [writer, phone]) {
    const row = await read(mac);
    assert.deepEqual([row.message.to.length, row.coSenders.length, row.waitingPeople.length], [1, 1, 1]);
  }
  const count = async () => (await phone.orbit.me.call(listWaiting, {})).out.entries.filter(e => e.entry === markedAs(message).entry).length;
  assert.equal(await count(), 1);
  await phone.press(updateEntries, { entries: [markedAs(message)], set: { read: true } });
  await phone.press(endWaiting, { message });
  await phone.press(confirmCoSender, { message });
  assert.equal(await count(), 0);
  await writer.copy(phone);
  for (const mac of [writer, phone]) {
    const row = await read(mac);
    assert.deepEqual(row.coSenders.map(one => one.confirmed), [true]);
    assert.deepEqual(row.waitingPeople.map(one => one.status), ["replied"]);
  }
});

test("a message to a listed person appears only while the writer confirms that device", { tags: ["message.recipients", "message.in-inbox"] }, async t => {
  const { writer, phone, key } = await listedPair(t);
  const { message } = await writer.press(createMessage, { text: "Welcome, Lin", to: [{ to: "person", person: key }] });
  const read = async () => phone.orbit.me.call(getMessage, { message });
  await phone.copy(writer);
  await assert.rejects(read, only("missing"));
  await writer.trust(phone, key);
  await phone.copy(writer);
  assert.equal((await read()).out.text, "Welcome, Lin");
  assert.ok((await phone.orbit.me.call(listWaiting, {})).out.entries.some(e => e.entry === markedAs(message).entry));
  await writer.press(removeDevice, { key: phone.address.key });
  await phone.copy(writer);
  await assert.rejects(read, only("missing"));
});

for (const later of [false, true]) {
  test(`a reply requested ${later ? "after sending" : "when sending"} under a listed name stays in the Inbox until answered`, { tags: ["message.ask-people", "message.in-inbox"] }, async t => {
    const { writer, phone, key } = await listedPair(t);
    const { message } = await writer.press(createMessage, {
      text: "Can you check?", to: [{ to: "person", person: writer.person }], ...!later && { askReply: [key] },
    });
    if (later) await writer.press(askPeople, { message, people: [key] });
    await phone.copy(writer);
    await assert.rejects(() => phone.press(endWaiting, { message }), only("missing"));
    await writer.trust(phone, key);
    await phone.copy(writer);
    const inInbox = async () => (await phone.orbit.me.call(listWaiting, {})).out.entries.filter(e => e.entry === markedAs(message).entry).length;
    assert.equal(await inInbox(), 1);
    await phone.press(updateEntries, { entries: [markedAs(message)], set: { read: true } });
    assert.equal(await inInbox(), 1);
    await phone.press(endWaiting, { message });
    assert.equal(await inInbox(), 0);
    await writer.copy(phone);
    assert.deepEqual((await writer.orbit.me.call(getMessage, { message })).out.waitingPeople, [{ person: key, status: "replied" }]);
  });
}

for (const joined of [false, true]) {
  test(`a co-sender invited ${joined ? "after joining but before device confirmation" : "before joining"} can respond once confirmed under the listed key`, { tags: ["message.co-senders", "message.recipients"] }, async t => {
    const { writer, phone, key } = await listedPair(t);
    const enter = async () => {
      await phone.press(join, { as: key, name: "Lin" });
      await writer.copy(phone);
    };
    if (joined) await enter();

    let roster: readonly Member[] = [];
    const stop = writer.orbit.me.items(members, ([one]) => { roster = one?.code?.list() ?? []; });
    await writer.rest();
    stop();
    const options = discoverTeamRecipients({ me: writer.person, identity: writer.identity, members: roster });
    const lin = teamParticipants(options, writer.person, writer.identity).people.find(one => one.option.person?.name === "Lin");
    assert.ok(lin);
    assert.deepEqual(lin.recipient, { to: "person", person: key });
    const { message } = await writer.press(createMessage, {
      text: "Together?", to: [{ to: "everyone" }], with: [lin.recipient],
    });
    await phone.copy(writer);
    if (!joined) await enter();
    const confirmed = async (mac: Mac) => (await mac.orbit.me.call(getMessage, { message })).out.coSenders[0]?.confirmed;
    await assert.rejects(phone.press(confirmCoSender, { message }), only("not-invited"));
    assert.equal(await confirmed(phone), false);
    assert.equal(await confirmed(writer), false);

    await writer.trust(phone, key);
    await phone.copy(writer);
    assert.equal(writer.identity.owner(phone.address.key)?.person, key);
    for (const confirm of [true, false]) {
      assert.equal((await phone.press(confirmCoSender, { message, confirm })).confirmed, confirm);
      await writer.copy(phone);
      assert.equal(await confirmed(phone), confirm);
      assert.equal(await confirmed(writer), confirm);
    }
  });
}

test("message history cannot put a departed colleague back in the reply or co-sender picker", { tags: ["message.recipients"] }, async t => {
  const world = new World(843), team = new WorkspaceDevice(world, "team", "gh-ada");
  await team.open();
  t.after(() => team.close());
  const { person } = callers(team, world);
  const { out: { message } } = await person("gh-lin")(createMessage, { to: [{ to: "everyone" }], text: "Before I leave" });
  const choices = discoverTeamRecipients({
    me: team.person, history: [team.orbit.me.get(messages, message)!],
    members: [{ key: "gh-lin", name: "Lin", left: true }], nameOf: id => id === "gh-lin" ? "Lin" : id,
  });
  const { people, senders } = teamParticipants(choices, team.person);
  assert.deepEqual([people.length, senders.length], [0, 0]);
});

test("the reply picker distinguishes namesakes who joined separately before sync", { tags: ["message.recipients"] }, () => {
  const options = discoverTeamRecipients({
    me: "gh-ada",
    members: [{ key: "bob-one", name: "Bob", left: false }, { key: "bob-two", name: "Bob", left: false }],
  });
  const { people } = teamParticipants(options, "gh-ada");
  assert.equal(people.length, 2);
  assert.equal(new Set(people.map(({ option }) => option.person?.name)).size, 2, "both choices say Bob");
  assert.deepEqual(people.map(({ option }) => option.label[1]), ["Bob · bob-one", "Bob · bob-two"]);
});

test("a picked mention and a completed reply are not signatures, even when the respondent was invited", { tags: ["message.ask-people", "message.co-senders"] }, async t => {
  const world = new World(844), team = new WorkspaceDevice(world, "team", "gh-ada");
  await team.open();
  t.after(() => team.close());
  const { person } = callers(team, world), writer = person(team.person), lin = person("gh-lin");
  const { out: { message } } = await writer(createMessage, {
    text: "@Jo shared the date.", names: [{ from: 0, to: 3, target: { to: "person", person: "gh-jo" } }],
    to: [{ to: "everyone" }], with: [{ to: "person", person: "gh-lin" }], askReply: ["gh-lin"],
  });
  await lin(endWaiting, { message, person: "gh-lin", as: "replied" });
  const { out } = await writer(getMessage, { message });
  assert.deepEqual(out.waitingPeople, [{ person: "gh-lin", status: "replied" }]);
  assert.deepEqual(out.coSenders, [{ sender: { to: "person", person: "gh-lin" }, confirmed: false }]);
  await assert.rejects(() => person("gh-jo")(confirmCoSender, { message }), only("not-invited"));
});

test("To, reply requests and invitations allow a listed name and explain when it reaches them", { tags: ["message.co-senders", "message.recipients"] }, () => {
  const listed = (key: string, name: string, stands: Member["stands"]) => ({ key, name, left: false, stands, ids: [key] });
  const choices = discoverTeamRecipients({ me: "gh-ada", members: [
    listed("gh-ada", "Ada", "confirmed"), listed("gh-bo", "Bo", "confirmed"), listed("gh-lin", "Lin", "nobody"), listed("gh-mei", "Mei", "says-so"), listed("gh-noor", "Noor", "in-a-note"),
  ] });
  const why = "No confirmed device yet. It reaches them once you confirm one.";
  assert.ok(choices.every(one => !one.option.refused));
  assert.deepEqual(choices.map(one => [one.id === "everyone" ? "everyone" : (one.recipient as { person: string }).person, one.option.note?.[1] ?? null]), [
    ["everyone", null], ["gh-ada", null], ["gh-bo", null], ["gh-lin", why], ["gh-mei", why], ["gh-noor", why],
  ]);
  const shown = somebodies(teamParticipants(choices, "gh-ada").senders, one => one.person);
  assert.ok(shown.every(one => !one.refused));
  assert.deepEqual(shown.map(one => [one.name, one.note?.en ?? null]), [
    ["gh-bo", null], ...["gh-lin", "gh-mei", "gh-noor"].map(name => [name, why]),
  ]);
  assert.ok(shown.slice(1).every(one => one.note?.zh === "设备尚未确认，确认后就能收到。"));
  const unknown = discoverTeamRecipients({ me: "gh-ada", members: [{ key: "gh-bo", name: "Bo", left: false }] });
  assert.equal(somebodies(teamParticipants(unknown, "gh-ada").senders, one => one.person)[0]?.note, undefined, "an unknown standing says nothing");
});

test("message.co-senders: up to nine named co-senders join only after confirming for themselves; solo refuses co-senders", { tags: ["message.co-senders"] }, async t => {
  const world = new World(801);
  const team = new WorkspaceDevice(world, "team", "gh-alice");
  await team.open();
  t.after(() => team.close());
  const { person, agent } = callers(team, world);
  const alice = person("gh-alice"), bob = person("gh-bob"), carol = person("gh-carol");
  const bobBot = agent("gh-bob", "pi");

  const ten: CoSender[] = Array.from({ length: 10 }, (_, i) => ({ to: "person", person: `gh-p${i}` }));
  await assert.rejects(() => alice(createMessage, {
    to: [{ to: "everyone" }],
    title: "Too many senders",
    text: "Should refuse ten co-senders.",
    with: ten,
  }), only("too-many-senders"));

  const { out: { message } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-carol" }],
    title: "Joint rollout",
    text: "Ready for launch.",
    with: [{ to: "person", person: "gh-bob" }, { to: "agent", person: "gh-bob", agent: "pi" }],
  });

  const stop = new AbortController();
  t.after(() => stop.abort());
  const stay = team.orbit.stay(team.orbit.me, stop.signal);
  const item = messageItemCode({ context: Object.create(team.orbit.me, { now: { value: () => world.now } }), register: () => undefined, identity: () => provenReads });
  const snapshots: ItemNow[] = [];
  t.after(item.watch(message, stay, now => { snapshots.push(now); }));
  const from = () => item.nameOf("from", message, stay);
  assert.doesNotMatch(from(), /gh-bob|pi/, "an invitation is not a byline");
  const before = (await alice(getMessage, { message })).out;
  assert.equal(before.coSenders.length, 2);
  assert.equal(before.coSenders.every(one => one.confirmed === false), true);

  await assert.rejects(() => carol(confirmCoSender, { message }), only("not-invited"));
  await assert.rejects(() => alice(confirmCoSender, { message }), only("not-invited"));

  const bobConfirmed = (await bob(confirmCoSender, { message })).out;
  assert.equal(bobConfirmed.confirmed, true);

  const botConfirmed = (await bobBot(confirmCoSender, { message })).out;
  assert.equal(botConfirmed.confirmed, true);
  assert.match(from(), /gh-bob\/pi/);
  const sent = snapshots.at(-1);
  assert.ok(sent?.fate === "here" && sent.tools?.some(tool => tool.id === askPeople.id), "the poster can ask for a reply on the sent message");

  const after = (await carol(getMessage, { message })).out;
  assert.deepEqual(after.coSenders.map(one => [one.sender.to, one.confirmed]), [["person", true], ["agent", true]]);

  await bob(confirmCoSender, { message, confirm: false });
  const declined = (await alice(getMessage, { message })).out;
  assert.deepEqual(declined.coSenders.map(one => [one.sender.to, one.confirmed]), [["person", false], ["agent", true]]);

  const solo = new WorkspaceDevice(world, "solo", "me");
  await solo.open();
  t.after(() => solo.close());
  const soloMe = callers(solo, world).person("me");
  await assert.rejects(() => soloMe(createMessage, {
    to: [{ to: "person", person: "me" }],
    text: "No co-senders alone",
    with: [{ to: "person", person: "gh-bob" }],
  }), only("team-only"));
});

test("message.got-it: one-click acknowledgement stays separate from personal read marks and is hidden in solo", { tags: ["message.got-it"] }, async t => {
  const world = new World(802);
  const team = new WorkspaceDevice(world, "team", "gh-alice");
  await team.open();
  t.after(() => team.close());
  const { person, agent } = callers(team, world);
  const alice = person("gh-alice"), bob = person("gh-bob"), stranger = person("gh-stranger");

  const { out: { message } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-bob" }],
    title: "Schedule shift",
    text: "Standup moves to 10:00.",
  });

  await bob(updateEntries, { entries: [markedAs(message)], set: { read: true } });
  const afterReadOnly = (await alice(getMessage, { message })).out;
  assert.deepEqual(afterReadOnly.gotIt, [], "reading stays private and never creates Got it");

  await assert.rejects(() => stranger(acknowledgeMessage, { message }), only("missing"));
  await assert.rejects(() => agent("gh-bob", "pi")(acknowledgeMessage, { message }), /agent|cannot|forbid|not allowed|refus/i);

  const first = (await bob(acknowledgeMessage, { message })).out;
  assert.equal(first.was, "noted");
  const repeat = (await bob(acknowledgeMessage, { message })).out;
  assert.equal(repeat.was, "already");

  const afterAck = (await alice(getMessage, { message })).out;
  assert.deepEqual(afterAck.gotIt.map(a => a.person), ["gh-bob"]);
  const bobRead = (await bob(getMessage, { message })).out;
  assert.equal(bobRead.message.read, true);
});

test("message.ask-people & message.waiting: ask people to reply, filter waiting messages, track replies and end waiting", { tags: ["message.ask-people", "message.waiting"] }, async t => {
  const world = new World(803);
  const team = new WorkspaceDevice(world, "team", "gh-alice");
  await team.open();
  t.after(() => team.close());
  const { person, agent } = callers(team, world);
  const alice = person("gh-alice"), bob = person("gh-bob"), carol = person("gh-carol");

  const { out: { message: m1 } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-bob" }, { to: "person", person: "gh-carol" }],
    title: "Need sign-off",
    text: "Please confirm the rollout window.",
    askReply: ["gh-bob", "gh-carol"],
  });
  const { out: { message: m2 } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-bob" }],
    title: "FYI note",
    text: "No reply needed.",
  });

  const waitingList = (await alice(listMessages, { waiting: true })).out;
  assert.deepEqual(waitingList.messages.map(m => m.message), [m1]);
  assert.notEqual(m1, m2);

  await bob(updateEntries, { entries: [markedAs(m1)], set: { read: true } });
  const bobInboxWhileWaiting = (await bob(listWaiting, {})).out;
  assert.equal(bobInboxWhileWaiting.entries.some(e => e.entry === markedAs(m1).entry), true, "still waits in Inbox until replied");

  await assert.rejects(() => bob(endWaiting, { message: m1, person: "gh-carol" }), only("not-yours"));

  const bobReplied = (await bob(endWaiting, { message: m1 })).out;
  assert.deepEqual(bobReplied.ended, ["gh-bob"]);

  const afterBob = (await alice(getMessage, { message: m1 })).out;
  assert.deepEqual(afterBob.waitingPeople, [
    { person: "gh-bob", status: "replied" },
    { person: "gh-carol", status: "waiting" },
  ]);

  const bobInboxAfterReply = (await bob(listWaiting, {})).out;
  assert.equal(bobInboxAfterReply.entries.some(e => e.entry === markedAs(m1).entry), false);

  const endedAll = (await alice(endWaiting, { message: m1 })).out;
  assert.deepEqual(endedAll.ended, ["gh-carol"]);

  const waitingAfterEnd = (await alice(listMessages, { waiting: true })).out;
  assert.equal(waitingAfterEnd.messages.length, 0);

  const reAsked = (await alice(askPeople, { message: m2, people: ["gh-bob"] })).out;
  assert.deepEqual(reAsked.waiting, ["gh-bob"]);
  const waitingReAsked = (await alice(listMessages, { waiting: true })).out;
  assert.deepEqual(waitingReAsked.messages.map(m => m.message), [m2]);

  const dave = person("gh-dave");
  const strangerBot = agent("gh-bob", "scout");
  const bobBot = agent("gh-bob", "pi");
  await assert.rejects(() => strangerBot(confirmCoSender, { message: m1 }), only("missing"));
  await assert.rejects(() => strangerBot(askPeople, { message: m1, people: ["gh-dave"] }), only("missing"));
  await assert.rejects(() => strangerBot(endWaiting, { message: m1, person: "gh-bob" }), only("missing"));

  await alice(askPeople, { message: m2, people: ["gh-dave"] });
  const daveList = (await dave(listMessages, {})).out;
  assert.equal(daveList.messages.some(m => m.message === m2), true, "person asked later via askPeople can list the message");
  const daveDetail = (await dave(getMessage, { message: m2 })).out;
  assert.equal(daveDetail.message.message, m2);
  const daveInbox = (await dave(listWaiting, {})).out;
  assert.equal(daveInbox.entries.some(e => e.entry === markedAs(m2).entry), true, "person asked later sees the message in Inbox");
  assert.equal((await dave(acknowledgeMessage, { message: m2 })).out.was, "noted");

  const { out: { message: m3 } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-bob" }, { to: "agent", person: "gh-bob", agent: "pi" }],
    title: "Shared with Bob and Pi",
    text: "Bob please reply.",
    askReply: ["gh-bob"],
  });
  await assert.rejects(() => bobBot(endWaiting, { message: m3, person: "gh-bob" }), only("not-yours"));
  await assert.rejects(() => bobBot(endWaiting, { message: m3 }), only("not-yours"));

  const withdrawnEvents: string[] = [];
  team.orbit.me.on(messageWithdrawn, payload => { withdrawnEvents.push(payload.message); });
  const m2Row = team.orbit.me.get(messages, m2)!;
  await alice(withdrawMessage, { message: m2 }, { expect: m2Row.$.revision });
  await Promise.resolve();
  assert.deepEqual(withdrawnEvents, [m2]);
});

test("message.waiting: solo tracks active agent requests linked to a message", { tags: ["message.waiting"] }, () => {
  const now = Date.parse("2026-12-29T12:00:00.000Z");
  const mk = (id: string, title: string): Message => ({
    message: `message:${id}`,
    to: [{ to: "agent", person: "me", agent: "alphaino" }],
    title,
    said: { text: title, names: [] },
    about: [],
    automatic: false,
    $: { revision: "r1", open: [], made: { act: "a1", n: 1, device: "d1", at: "2026-12-29T11:00:00.000Z", by: { person: "me" } } },
  } as unknown as Message);
  const m1 = mk("w1", "Check links"), m2 = mk("w2", "No request");
  const req = {
    request: "request:req-1",
    state: "working",
    on: [m1.message],
    digest: "d1",
    until: "2026-12-30T00:00:00.000Z",
    session: "s1",
    $: { revision: "r2", open: [], made: { act: "a2", n: 2, device: "d1", at: "2026-12-29T11:05:00.000Z", by: { person: "me" } } },
  } as unknown as RequestRow;
  const ops = readOps({
    context: { workspace: { kind: "solo", name: "Solo" }, me: "me", device: "d1", now: () => now } as unknown as Context,
    register: () => undefined,
    identity: () => undefined,
  });
  const eye = {
    by: { person: "me" },
    all: (of: { readonly id: string }) => of.id === messages.id ? [m1, m2] : of.id === requests.id ? [req] : [],
    get: (of: { readonly id: string }, key: string) => of.id === messages.id ? (key === m1.message ? m1 : key === m2.message ? m2 : undefined) : undefined,
    fate: () => "unknown",
  } as unknown as Eye;

  const waitingOnly = ops.listMessages({ waiting: true }, eye);
  assert.deepEqual(waitingOnly.messages.map(m => m.message), [m1.message]);
  assert.notEqual(m1.message, m2.message);

  const detail = ops.getMessage({ message: m1.message }, eye);
  assert.deepEqual(detail.waitingAgents, [{ request: "request:req-1", state: "working" }]);
  assert.deepEqual(detail.waitingPeople, []);
});

test("message.recipients (team) and board.notices-tab (release updates share Inbox read marks)", { tags: ["message.recipients", "message.board"] }, async t => {
  const teamChoices = discoverTeamRecipients({
    me: "gh-alice",
    history: [],
    nameOf: id => id === "gh-bob" ? "Bob" : id,
    members: [{ key: "gh-chen", name: "陈林", left: false }, { key: "retired", name: "Gone", left: true }],
    identity: {
      here: () => ({ called: "Alice", name: "Mac", device: "d1", key: null, code: null, person: "gh-alice", agents: [], stoppedBy: [], stoppedKeys: [], restoredConflict: false, waiting: 0 }),
      localAgents: () => [{ id: "alphaino", name: "AlphainO", answers: true }],
      places: () => [{ person: "gh-bob", called: "Bob", agent: "pi", name: "Pi", on: "Bob Mac", device: "d2", key: "k2", mine: false, answers: true }],
    } as never,
  });
  assert.deepEqual(teamChoices.find(c => c.recipient.to === "person" && c.recipient.person === "gh-chen")?.option.label, ["陈林", "陈林"], "a teammate without an agent or message history can be named");
  assert.equal(teamChoices.some(c => c.recipient.to === "person" && c.recipient.person === "retired"), false);
  assert.ok(teamChoices.some(c => c.recipient.to === "everyone"));
  assert.ok(teamChoices.some(c => c.recipient.to === "person" && c.recipient.person === "gh-bob"));
  assert.equal(teamChoices.some(c => c.recipient.to === "agents-of"), false);
  const bobPi = teamChoices.find(c => c.recipient.to === "agent" && c.recipient.person === "gh-bob" && c.recipient.agent === "pi");
  assert.ok(bobPi);
  assert.equal(bobPi.place?.device, "d2");
  const { people, senders } = teamParticipants(teamChoices, "gh-alice");
  assert.deepEqual(people.map(one => one.recipient.person).sort(), ["gh-bob", "gh-chen"]);
  assert.ok(senders.some(one => one.id === bobPi.id));
  assert.equal(senders.some(one => one.recipient.to === "person" && one.recipient.person === "gh-alice"), false);

  const soloChoices = discoverSoloRecipients({
    me: "me",
    history: [],
    identity: {
      here: () => ({ called: "Me", name: "Mac", device: "d1", key: null, code: null, person: "me", agents: [], stoppedBy: [], stoppedKeys: [], restoredConflict: false, waiting: 0 }),
      localAgents: () => [{ id: "alphaino", name: "AlphainO", answers: true }],
      places: () => [{ person: "gh-bob", called: "Bob", agent: "pi", name: "Pi", on: "Bob Mac", device: "d2", key: "k2", mine: false, answers: true }],
    } as never,
  });
  assert.equal(soloChoices.some(c => c.recipient.to === "everyone"), false);
  assert.equal(soloChoices.some(c => "person" in c.recipient && c.recipient.person === "gh-bob"), false);

  const releaseEntry: Found = {
    entry: "release/0.1.0-dev.24",
    round: "v1",
    kind: "update",
    item: "release:0.1.0-dev.24" as never,
    title: "Orbit 0.1.0-dev.24 is ready",
    line: "One unified plugin for solo and team spaces.",
    where: null,
    since: "2026-12-29T10:00:00.000Z",
    due: null,
    from: null,
    revision: null,
    private: false,
  };
  const releaseSource: WaitingSource = {
    read: () => ({ entries: [releaseEntry] }),
  };
  const releaseContract = contract({
    id: "test-releases",
    fixed: true,
    name: { en: "Releases", zh: "版本" },
    what: { en: "Test releases", zh: "测试版本" },
    gives: [give(waitingPoint, { id: "test.releases", feature: "message.board", data: {} })],
  });
  const releaseMod: Module = {
    of: releaseContract,
    load: async () => ({ default: implement(releaseContract, () => ({ gives: { "test.releases": releaseSource } })) }),
  };

  const world = new World(805);
  const solo = new WorkspaceDevice(world, "solo", "me", [releaseMod]);
  await solo.open();
  t.after(() => solo.close());
  const me = callers(solo, world).person("me");

  const stay = solo.orbit.stay(solo.orbit.me, t.signal);
  const stopMarks = stay.live(marks, {}, () => {});
  t.after(stopMarks);
  await world.run();
  const beforeBoard = boardUpdateEntries([releaseSource], stay, true);
  assert.equal(beforeBoard.length, 1);
  assert.equal(beforeBoard[0]!.read, false);
  const beforeInbox = (await me(listWaiting, {})).out.entries.find(e => e.entry === releaseEntry.entry);
  assert.equal(beforeInbox?.read, false);

  await me(updateEntries, { entries: [{ entry: releaseEntry.entry, round: releaseEntry.round }], set: { read: true } });

  const afterBoard = boardUpdateEntries([releaseSource], stay, true);
  assert.equal(afterBoard[0]!.read, true, "marking read on board/inbox shares one mark");
  const afterInbox = (await me(listWaiting, {})).out.entries.find(e => e.entry === releaseEntry.entry);
  assert.equal(afterInbox?.read, true, "Inbox Updates sees the exact same read state");
});

test("message access record rules enforce immutability, author withdrawal, and self-only team actions", { tags: ["message.withdraw", "message.co-senders", "message.got-it", "message.ask-people"] }, () => {
  const actor = (person: string, extra: Partial<Actor> = {}): Actor => ({
    person, device: "d1", maintains: false, solo: false, now: 1_000, restores: false, ...extra,
  });
  const alice = actor("gh-alice"), bob = actor("gh-bob"), bobAgent = actor("gh-bob", { agent: { id: "pi" } });
  const msgRow = {
    message: "message:m1",
    to: [{ to: "person", person: "gh-bob" }],
    title: "Notice",
    said: { text: "Body", names: [] },
    about: [],
    automatic: false,
    coSenders: [{ to: "person", person: "gh-bob" }],
    $: { revision: "r1", open: [], made: { act: "a1", n: 1, device: "d1", at: "2026-12-29T10:00:00.000Z", by: { person: "gh-alice" } } },
  } as unknown as Message;
  const knownMsg = { before: msgRow, wrote: () => null };
  const other = (_of: unknown, key: string) => key === "message:m1" ? knownMsg : null;

  assert.equal(mayChangeMessage({ is: "change", key: msgRow.message, before: msgRow, wrote: () => null, field: "title", old: "Notice", new: "Edited", other: other as never }, alice).yes, false);
  assert.equal(mayChangeMessage({ is: "delete", key: msgRow.message, before: msgRow, wrote: () => null, other: other as never }, alice).yes, true);
  assert.equal(mayChangeMessage({ is: "delete", key: msgRow.message, before: msgRow, wrote: () => null, other: other as never }, bob).yes, false);

  assert.equal(mayChangeCoSenderConfirm({ is: "create", key: "message:m1/person:gh-bob", set: { message: msgRow.message, sender: { to: "person", person: "gh-bob" }, confirmed: true, at: "2026-12-29T10:01:00.000Z" }, other: other as never }, bob).yes, true);
  assert.equal(mayChangeCoSenderConfirm({ is: "create", key: "message:m1/person:gh-bob", set: { message: msgRow.message, sender: { to: "person", person: "gh-bob" }, confirmed: true, at: "2026-12-29T10:01:00.000Z" }, other: other as never }, alice).yes, false);
  const named = (agent: boolean) => mayChangeCoSenderConfirm({
    is: "create", key: "message:m1/person:gh-bob",
    set: { message: msgRow.message, sender: { to: "person", person: "gh-bob" }, confirmed: true, at: "2026-12-29T10:01:00.000Z" },
    other: other as never,
  }, { ...actor("Phone", agent ? { agent: { id: "pi" } } : {}), listed: () => new Map([["gh-bob", "Phone"]]) }).yes;
  assert.equal(named(false), true);
  assert.equal(named(true), false, "an agent cannot confirm a person's invitation");

  assert.equal(mayChangeAcknowledgement({ is: "create", key: "message:m1/gh-bob", set: { message: msgRow.message, person: "gh-bob", at: "2026-12-29T10:01:00.000Z" }, other: other as never }, bob).yes, true);
  assert.equal(mayChangeAcknowledgement({ is: "create", key: "message:m1/gh-bob", set: { message: msgRow.message, person: "gh-bob", at: "2026-12-29T10:01:00.000Z" }, other: other as never }, bobAgent).yes, false);
  assert.equal(mayChangeAcknowledgement({ is: "create", key: "message:m1/gh-bob", set: { message: msgRow.message, person: "gh-bob", at: "2026-12-29T10:01:00.000Z" }, other: other as never }, alice).yes, false);

  const waitRow = { wait: "message:m1/gh-bob", message: msgRow.message, person: "gh-bob", status: "waiting" as const, endedBy: null, at: "2026-12-29T10:00:00.000Z", $: msgRow.$ };
  assert.equal(mayChangeReplyWait({ is: "create", key: waitRow.wait, set: { message: msgRow.message, person: "gh-bob", status: "waiting", at: "2026-12-29T10:00:00.000Z" }, other: other as never }, alice).yes, true);
  assert.equal(mayChangeReplyWait({ is: "create", key: waitRow.wait, set: { message: msgRow.message, person: "gh-bob", status: "waiting", at: "2026-12-29T10:00:00.000Z" }, other: other as never }, bob).yes, false);
  assert.equal(mayChangeReplyWait({ is: "change", key: waitRow.wait, before: waitRow, wrote: () => null, field: "status", old: "waiting", new: "replied", other: other as never }, bob).yes, true);
  assert.equal(mayChangeReplyWait({ is: "change", key: waitRow.wait, before: waitRow, wrote: () => null, field: "status", old: "waiting", new: "replied", other: other as never }, bobAgent).yes, false);
});
