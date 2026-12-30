import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule, ensureFile } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import type { IdentityReads, LocalAgent, Place, Wrote } from "../../../src/contracts/identity.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import {
  createMessage, draftOf, drafts, limits, messageModule, messages, newMessage, setDraft,
  type Message, type Recipient,
} from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { files, offer, type Host, type Module, type Operation, type Options, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { draftRecordKey, isSendShortcut, namesOfPicks, outcomeOf, parseDaysInput, scrollToReveal } from "../../../src/modules/message/compose.ts";
import { dedupeRecipients, recipientKey } from "../../../src/contracts/message-records.ts";
import { defaultRecipients, discoverSoloRecipients } from "../../../src/modules/message/recipients.ts";
import { carrier, Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

const anchorMod: Module = { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") };
const documentMod: Module = { of: documentModule, load: () => import("../../../src/modules/document/index.ts") };
const detailMod: Module = { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") };
const editorMod: Module = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
const inboxMod: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
const projectMod: Module = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };
const taskMod: Module = { of: taskModule, load: () => import("../../../src/modules/task/index.ts") };
const decisionMod: Module = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const messageMod: Module = { of: messageModule, load: () => import("../../../src/modules/message/index.ts") };

const allModules: readonly Module[] = [anchorMod, documentMod, detailMod, editorMod, inboxMod, projectMod, taskMod, decisionMod, messageMod];

class ComposeDevice extends Device {
  readonly vault: VaultFiles;
  constructor(world: World, person: string, customCarrier?: Host["carrier"]) {
    super(world, allModules, person, customCarrier ? { carrier: customCarrier } : {});
    this.vault = new VaultFiles(() => world.now, () => {});
  }
  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      services: [...(base.services ?? []), offer(files, this.vault.service)],
    };
  }
}

function actor(device: ComposeDevice, world: World) {
  const { orbit } = device;
  const run = (who: Pick<Speaker, "call">) => async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(who.call(op, input, op.agent === "never" ? { press: orbit.press(), ...options } : options));
  return {
    me: run(orbit.me),
    agent: (id: string) => run(orbit.as({ person: device.person, agent: { id } }, "agent")),
  };
}

function fakeIdentity(local: readonly LocalAgent[], remote: readonly Place[], called = "Ada"): IdentityReads {
  return {
    here: () => ({
      device: "d-mac", key: null, code: null, person: "ada", called, name: "MacBook",
      agents: [...local], stoppedBy: [], stoppedKeys: [], restoredConflict: false, waiting: 0,
    }),
    localAgents: () => local,
    places: () => remote,
    mine: () => ["ada"],
    byline: ({ by }: Wrote) => ({
      you: by?.person === "ada" && !by?.agent,
      name: by?.person === "ada" ? called : (by?.person ?? ""),
      person: by?.person ?? null,
      agent: by?.agent ? { name: by.agent.id === "pi" ? "Pi" : by.agent.id, model: null, mine: true } : null,
      sure: "known",
    }),
  } as unknown as IdentityReads;
}

function fakeMessage(id: string, byPerson: string, byAgent: string | undefined, to: readonly Recipient[], old = false): Message {
  return {
    message: id,
    to: [...to],
    title: "Note",
    said: { text: "Body", names: [] },
    about: [],
    days: null,
    automatic: false,
    $: {
      revision: "r1",
      made: {
        act: "a1",
        n: 1,
        device: "d-mac",
        at: "2026-12-29T08:00:00.000Z",
        by: { person: byPerson, ...(byAgent ? { agent: { id: byAgent } } : {}) },
        ...(old ? { old: { from: "team/notices", place: "old-1" } } : {}),
      },
    },
  } as unknown as Message;
}

test("messageModule exposes Piece 2 contract declarations (drafts, setDraft, newMessage, createMessage command)", { tags: ["message.write"] }, () => {
  assert.ok(messageModule.collections?.includes(drafts), "drafts collection must be in messageModule.collections");
  assert.equal(messageModule.operations?.setDraft, setDraft);
  assert.ok(setDraft.writes?.some(w => w.in === drafts.id && w.create === true), "setDraft writes must create/update drafts");
  assert.ok(messageModule.gives?.includes(newMessage), "newMessage dialog must be in messageModule.gives");
  assert.ok(
    messageModule.gives?.some(g => g.kind === "command" && (g.data as { invokes?: unknown })?.invokes === createMessage),
    "createMessage command must be in messageModule.gives",
  );
});

test("solo recipient discovery merges localAgents, mine places, history agents and Me without colleagues or broadcast", { tags: ["message.recipients"] }, () => {
  const identity = fakeIdentity(
    [{ id: "alphaino", name: "AlphainO", answers: true }],
    [
      { agent: "alphaino", name: "AlphainO", person: "ada-ipad", device: "d-ipad", key: "k1", on: "iPad", mine: true },
      { agent: "codex", name: "Codex", person: "ada-mini", device: "d-mini", key: "k2", on: "Mac mini", mine: true },
      { agent: "bob-bot", name: "Bob Bot", person: "bob", device: "d-bob", key: "k3", on: "Bob PC", mine: false },
    ],
  );
  const history = [
    fakeMessage("message:1", "ada", "scout", [{ to: "person", person: "ada" }]),
    fakeMessage("message:2", "ada", undefined, [{ to: "agent", person: "ada", agent: "codex" }]),
    fakeMessage("message:3", "old-alice", "legacy-bot", [{ to: "person", person: "ada" }], true),
  ];

  const choices = discoverSoloRecipients({ me: "ada", identity, history });
  const ids = choices.map(c => c.id);
  assert.deepEqual(ids, [
    recipientKey({ to: "agent", person: "ada", agent: "alphaino" }, true),
    recipientKey({ to: "agent", person: "ada", agent: "codex" }, true),
    recipientKey({ to: "agent", person: "ada", agent: "scout" }, true),
    recipientKey({ to: "person", person: "ada" }, true),
  ]);
  assert.equal(choices.some(c => c.recipient.to === "agents-of"), false, "agents-of wildcard is retired from picker");
  assert.equal(choices[0]!.option.person?.status, "ready", "local agent status should win over remote duplicate");
  assert.equal(choices[1]!.option.note?.[1], "On Mac mini");
  assert.equal(choices[1]!.place?.device, "d-mini");
  assert.ok(!choices.some(c => c.recipient.to === "everyone"), "solo never exposes everyone");
  assert.ok(!choices.some(c => c.id.includes("bob-bot")), "solo never exposes non-mine places");
  assert.ok(!choices.some(c => c.id.includes("legacy-bot")), "old legacy records do not invent active solo recipients");
  const joinedText = choices.map(c => [...c.option.label, ...(c.option.note ?? [])].join(" ")).join(" ");
  assert.doesNotMatch(joinedText, /同事|成员|colleague|member|roster|everyone/i);

  assert.deepEqual(defaultRecipients(choices), [], "2+ agents must not auto-select");
});

test("defaultRecipients auto-picks the sole known agent and picks none when 0 or 2+ agents exist", () => {
  const zero = discoverSoloRecipients({ me: "ada", identity: fakeIdentity([], []), history: [] });
  assert.equal(zero.length, 1);
  assert.deepEqual(zero[0]!.recipient, { to: "person", person: "ada" });
  assert.deepEqual(defaultRecipients(zero), []);

  const one = discoverSoloRecipients({
    me: "ada",
    identity: fakeIdentity([{ id: "alphaino", name: "AlphainO", answers: true }], []),
    history: [],
  });
  assert.deepEqual(defaultRecipients(one), [{ to: "agent", person: "ada", agent: "alphaino" }]);

  const two = discoverSoloRecipients({
    me: "ada",
    identity: fakeIdentity([
      { id: "alphaino", name: "AlphainO", answers: true },
      { id: "scout", name: "Scout", answers: false },
    ], []),
    history: [],
  });
  assert.deepEqual(defaultRecipients(two), []);

  const deduped = dedupeRecipients([
    { to: "agent", person: "mac-id", agent: "pi" },
    { to: "agent", person: "ipad-id", agent: "pi" },
    { to: "person", person: "mac-id" },
    { to: "person", person: "ipad-id" },
  ], true);
  assert.equal(deduped.length, 2);
});

test("an unfinished title and invalid days remain editable after a restart, but cannot be sent", async () => {
  const world = new World(35);
  const mac = new ComposeDevice(world, "ada");
  await mac.open();
  const draft = draftRecordKey("ada");
  const title = "标".repeat(limits.title + 1);
  const to = [{ to: "agent" as const, person: "ada", agent: "pi" }];
  const { me } = actor(mac, world);
  await me(setDraft, { draft, values: { to, title, days: "91" } });
  await mac.close();
  await mac.open();
  const stop = mac.orbit.me.live(drafts, {}, () => {});
  await world.run();
  const row = mac.orbit.me.get(drafts, draft);
  stop();
  assert.equal(row?.title, title);
  assert.equal(row.days, "91");
  assert.equal(createMessage.input.check({ to, title, text: "Hi" }).ok, false);
  assert.equal(createMessage.input.check({ to, days: 91, text: "Hi" }).ok, false);
  await mac.close();
});

test("setDraft creates, updates, clears days to null, survives restart, empties, reuses the same key, and stays device-local", async () => {
  const world = new World(31);
  const hub = new Hub(world);
  const mac = new ComposeDevice(world, "p-mac");
  const ipad = new ComposeDevice(world, "p-ipad");
  await mac.open();
  await ipad.open();
  const macRun = actor(mac, world);

  const key = draftRecordKey("p-mac");
  assert.equal(key, JSON.stringify(draftOf("p-mac")));
  const agent = { to: "agent", person: "Ada", agent: "alphaino" } as const;
  const addressed = draftRecordKey("p-mac", [agent]);
  assert.notEqual(addressed, key, "an addressed question must not pick up the general message draft");
  assert.notEqual(addressed, draftRecordKey("p-mac", [{ ...agent, person: "Lee" }]));

  await macRun.me(setDraft, {
    draft: key,
    values: {
      to: [{ to: "agent", person: "p-mac", agent: "alphaino" }],
      title: "Morning checklist",
      days: 14,
    },
  });
  let row = mac.orbit.me.get(drafts, key);
  assert.ok(row);
  assert.equal(row.title, "Morning checklist");
  assert.equal(row.days, 14);
  assert.equal(row.to.length, 1);

  await macRun.me(setDraft, {
    draft: key,
    values: {
      to: [{ to: "agent", person: "p-mac", agent: "alphaino" }, { to: "person", person: "p-mac" }],
      title: "Updated checklist",
      days: null,
    },
  });
  row = mac.orbit.me.get(drafts, key);
  assert.ok(row);
  assert.equal(row.title, "Updated checklist");
  assert.equal(row.days, null, "clearing days to null must clear the stored days field");
  assert.equal(row.to.length, 2);

  await world.finish(hub.meet(mac, "git"));
  await world.finish(hub.meet(ipad, "git"));
  const stopIpad = ipad.orbit.me.live(drafts, {}, () => {});
  await world.run();
  assert.equal([...ipad.orbit.me.all(drafts)].length, 0, "device-local drafts must never sync to another device");
  stopIpad();

  await mac.close();
  await mac.open();
  const stopMac = mac.orbit.me.live(drafts, {}, () => {});
  await world.run();
  const afterRestart = mac.orbit.me.get(drafts, key);
  stopMac();
  assert.ok(afterRestart, "draft must survive restart");
  assert.equal(afterRestart.title, "Updated checklist");
  assert.equal(afterRestart.days, null);
  assert.equal(afterRestart.to.length, 2);

  const macRun2 = actor(mac, world);
  await macRun2.me(setDraft, { draft: key });
  const cleared = mac.orbit.me.get(drafts, key);
  assert.ok(cleared);
  assert.deepEqual(cleared.to, [], "omitting values empties recipients");
  assert.equal(cleared.title, "", "omitting values empties title");
  assert.equal(cleared.days, null, "omitting values empties days");

  await macRun2.me(setDraft, {
    draft: key,
    values: { to: [{ to: "agent", person: "p-mac", agent: "alphaino" }], title: "Second draft", days: 7 },
  });
  const recreated = mac.orbit.me.get(drafts, key);
  assert.ok(recreated, "same draft key must be reusable after emptying");
  assert.equal(recreated.title, "Second draft");
  assert.equal(recreated.days, 7);
});

test("outcomeOf stays truthful, never claims read, and omits device/sync wording when no carrier is connected", { tags: ["message.outcome"] }, () => {
  const noSync = outcomeOf("posted", { is: "only-here", says: { en: "No sync service is connected", zh: "尚未连接同步服务" } }, false);
  assert.equal(noSync.tone, "ink");
  assert.match(outcomeOf("already", undefined, true).text[1], /already posted\.$/);
  assert.doesNotMatch(noSync.text[1], /\b(device|sync|only here|on its way|arrived|read|seen)\b/i);
  assert.doesNotMatch(noSync.text[0], /设备|同步|本机|途中|到达|已读/);

  const noSyncEvenFlagged = outcomeOf("posted", { is: "only-here", says: { en: "No sync service is connected", zh: "尚未连接同步服务" } }, true);
  assert.doesNotMatch(noSyncEvenFlagged.text[1], /\b(device|sync|only here|on its way|arrived|read|seen)\b/i);

  const alreadyNoSync = outcomeOf("already", { is: "only-here", says: { en: "No sync service is connected", zh: "尚未连接同步服务" } }, false);
  assert.match(alreadyNoSync.text[1], /already/i);
  assert.doesNotMatch(alreadyNoSync.text[1], /\b(device|sync|only here|on its way|arrived|read|seen)\b/i);

  const onlyHere = outcomeOf("posted", { is: "only-here", says: { en: "No delivery confirmed", zh: "尚未确认送达" } }, true);
  assert.match(onlyHere.text[1], /only here/i);
  assert.match(onlyHere.text[0], /仅在本机/);
  assert.doesNotMatch(onlyHere.text[1], /\b(read|seen)\b/i);

  const onItsWay = outcomeOf("posted", { is: "on-its-way", says: { en: "Awaiting confirmation", zh: "等待确认" } }, true);
  assert.match(onItsWay.text[1], /on its way/i);
  assert.match(onItsWay.text[0], /发送途中/);
  assert.doesNotMatch(onItsWay.text[1], /\b(read|seen)\b/i);

  const arrived = outcomeOf("posted", { is: "elsewhere", says: { en: "Delivery confirmed", zh: "已确认送达" } }, true);
  assert.match(arrived.text[1], /arrived/i);
  assert.match(arrived.text[0], /已到达/);
  assert.doesNotMatch(arrived.text[1], /\b(read|seen)\b/i);
  assert.doesNotMatch(arrived.text[0], /已读/);

  const held = outcomeOf("posted", { is: "held", says: { en: "File too large for sync", zh: "文件过大，暂未同步" } }, true);
  assert.equal(held.tone, "warn");
  assert.ok(held.text[1].includes("File too large for sync"));
  assert.ok(held.text[0].includes("文件过大，暂未同步"));

  const alreadyArrived = outcomeOf("already", { is: "elsewhere", says: { en: "Delivery confirmed", zh: "已确认送达" } }, true);
  assert.match(alreadyArrived.text[1], /already/i);
  assert.match(alreadyArrived.text[1], /arrived/i);
});

test("kernel travel(act) maps to outcomeOf for no-carrier, on-its-way, and arrived states", { tags: ["message.outcome"] }, async () => {
  const world = new World(32);
  let delivered = false;
  const synced = new ComposeDevice(world, "ada", carrier(() => delivered));
  const offline = new ComposeDevice(world, "ada", { kind: "none", most: 5_000_000, carries: () => ({ yes: true }), nudge() {}, arrived: () => "not-yet" });
  await synced.open();
  await offline.open();

  const offRun = actor(offline, world);
  const offPosted = await offRun.me(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    text: "Offline message",
  });
  assert.ok(offPosted.act);
  const offTravel = await offline.orbit.me.travel(offPosted.act);
  const offOutcome = outcomeOf(offPosted.out.was, offTravel, false);
  assert.doesNotMatch(offOutcome.text[1], /only here|on its way|arrived|device|sync/i);

  const syncRun = actor(synced, world);
  const syncPosted = await syncRun.me(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    text: "Synced message",
  });
  assert.ok(syncPosted.act);
  const t1 = await synced.orbit.me.travel(syncPosted.act);
  assert.equal(t1.is, "on-its-way");
  assert.match(outcomeOf(syncPosted.out.was, t1, true).text[1], /on its way/i);

  delivered = true;
  const t2 = await synced.orbit.me.travel(syncPosted.act);
  assert.equal(t2.is, "elsewhere");
  assert.match(outcomeOf(syncPosted.out.was, t2, true).text[1], /arrived/i);
});

test("double send, refusal + retry, and kill-during-send produce exactly one message and preserve draft until confirmed", { tags: ["message.once", "message.write"] }, async () => {
  const world = new World(33);
  const device = new ComposeDevice(world, "ada");
  device.vault.seed("Private/Diary.md", "# Diary\n");
  await device.open();
  const { me } = actor(device, world);
  const draftKey = draftRecordKey("ada");

  await me(setDraft, {
    draft: draftKey,
    values: { to: [], title: "Retry test", days: 10 },
  });

  const retrySending = "send-key-retry-1";
  await assert.rejects(
    () => me(createMessage, { to: [], title: "Retry test", text: "Please check logs.", days: 10, sending: retrySending }, { key: retrySending }),
    (err: any) => err?.code === "nobody",
  );
  assert.ok(device.orbit.me.get(drafts, draftKey), "draft must remain after refusal");
  assert.equal([...device.orbit.me.all(messages)].length, 0);

  const { out: { file: priv } } = await me(ensureFile, { path: "Private/Diary.md" });
  await assert.rejects(
    () => me(createMessage, {
      to: [{ to: "agent", person: "ada", agent: "pi" }],
      title: "Retry test",
      text: "See diary",
      names: [{ from: 4, to: 9, target: { to: "file", file: priv } }],
      days: 10,
      sending: retrySending,
    }, { key: retrySending }),
    (err: any) => err?.code === "private",
  );
  assert.ok(device.orbit.me.get(drafts, draftKey), "draft must remain after private refusal");

  const payload = {
    to: [{ to: "agent" as const, person: "ada", agent: "pi" }],
    title: "Retry test",
    text: "Please check logs.",
    days: 10,
    sending: retrySending,
  };
  const [first, second] = await Promise.all([
    me(createMessage, payload, { key: retrySending }),
    me(createMessage, payload, { key: retrySending }),
  ]);
  assert.equal(first.out.message, second.out.message);
  assert.equal([...device.orbit.me.all(messages)].length, 1, "concurrent double press makes 1 message");

  await me(setDraft, {
    draft: draftKey,
    values: { to: [{ to: "agent", person: "ada", agent: "pi" }], title: "Kill during send", days: 5 },
  });
  const killSending = "send-key-kill-2";
  const killPayload = {
    to: [{ to: "agent" as const, person: "ada", agent: "pi" }],
    title: "Kill during send",
    text: "Check after crash.",
    days: 5,
    sending: killSending,
  };
  const committed = await me(createMessage, killPayload, { key: killSending });
  assert.equal(committed.out.was, "posted");
  device.cut("killed");
  await device.open();
  const stopDraft = device.orbit.me.live(drafts, {}, () => {});
  await world.run();

  const survivingDraft = device.orbit.me.get(drafts, draftKey);
  stopDraft();
  assert.ok(survivingDraft, "draft survives kill before clear");
  assert.equal(survivingDraft.title, "Kill during send");

  const afterKill = actor(device, world);
  const replayed = await afterKill.me(createMessage, killPayload, { key: killSending });
  assert.equal(replayed.out.message, committed.out.message);
  assert.equal(replayed.act, committed.act, "same kernel key replays the committed act without writing a second one");
  const retriedBySending = await afterKill.me(createMessage, killPayload);
  assert.equal(retriedBySending.out.message, committed.out.message);
  assert.equal(retriedBySending.out.was, "already");
  assert.equal([...device.orbit.me.all(messages)].length, 2, "only the 2 distinct messages exist, no duplicate after kill");
});

test("isSendShortcut, parseDaysInput, and namesOfPicks handle platform shortcuts, bounds, and picks", { tags: ["message.shown-until"] }, () => {
  assert.equal(isSendShortcut({ key: "Enter", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true), true);
  assert.equal(isSendShortcut({ key: "Enter", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }, true), false);
  assert.equal(isSendShortcut({ key: "Enter", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }, false), true);
  assert.equal(isSendShortcut({ key: "Enter", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, false), false);
  assert.equal(isSendShortcut({ key: "Enter", metaKey: false, ctrlKey: true, altKey: false, shiftKey: true }, false), false);
  assert.equal(isSendShortcut({ key: "Enter", metaKey: false, ctrlKey: true, altKey: true, shiftKey: false }, false), false);
  assert.equal(isSendShortcut({ key: "Enter", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: true }, true), false);
  assert.equal(isSendShortcut({ key: "Enter", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, false), false);

  assert.deepEqual(parseDaysInput(""), { ok: true, days: null });
  assert.deepEqual(parseDaysInput("  "), { ok: true, days: null });
  assert.deepEqual(parseDaysInput("1"), { ok: true, days: 1 });
  assert.deepEqual(parseDaysInput(String(limits.usualDays)), { ok: true, days: limits.usualDays });
  assert.deepEqual(parseDaysInput(String(limits.days)), { ok: true, days: limits.days });
  assert.equal(parseDaysInput("0").ok, false);
  assert.equal(parseDaysInput("91").ok, false);
  assert.equal(parseDaysInput("-3").ok, false);
  assert.equal(parseDaysInput("7.5").ok, false);
  assert.equal(parseDaysInput("abc").ok, false);

  assert.deepEqual(
    namesOfPicks([
      { id: "p1", trigger: "@", value: JSON.stringify({ target: { to: "file", file: "file:abc" } }), text: "@Note", from: 0, to: 5 },
      { id: "p2", trigger: "#", value: "not-json", text: "#bad", from: 6, to: 10 },
      { id: "p3", trigger: "@", value: JSON.stringify({ target: { other: 1 } }), text: "@other", from: 11, to: 17 },
    ]),
    [{ from: 0, to: 5, target: { to: "file", file: "file:abc" } }],
  );
});

test("scrollToReveal lifts a composer foot below the dialog body by just enough to clear its edge", { tags: ["message.write"] }, () => {
  assert.equal(scrollToReveal(518, 451), 75, "a composer foot below the dialog body scrolls up into view with an 8px gap");
  assert.equal(scrollToReveal(512, 451), 69, "the Send button alone needs only enough scroll to clear the edge");
  assert.equal(scrollToReveal(320, 451), 0, "a visible Send button leaves the dialog body where it is");
  assert.equal(scrollToReveal(459, 451, 8), 16, "a Send button inside the gap still clears the edge");
});
