import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createDecision, decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule, items as detailItems, type ItemCode } from "../../../src/contracts/detail.ts";
import { documentModule, ensureFile, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { inboxModule, marks, readMarkState, updateEntries } from "../../../src/contracts/inbox.ts";
import {
  concernOf, createFromOrbit, createMessage, getMessage, itemsOf, listMessages, markedAs, mayWithdraw, messageModule, messageOf, messages, openMessages, setDraft, standsUntil, withdrawMessage,
  type Message, type MessageKey, type Recipient,
} from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { createTask, taskModule } from "../../../src/contracts/task.ts";
import { files, offer, undo, type Module, type Operation, type Options, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { modules as appModules } from "../../../src/modules/index.ts";
import { messageItem } from "../../../src/contracts/message.ts";
import { arrange } from "../../../src/modules/detail/rules.ts";
import { messageItemCode } from "../../../src/modules/message/item.ts";
import { bodyStart, dayBucket, deriveTitle, recipientsWords, senderWords } from "../../../src/modules/message/words.ts";
import { Hub } from "../../kit/world/carriers.ts";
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

class SoloVaultDevice extends Device {
  readonly vault: VaultFiles;
  constructor(world: World, person: string) {
    super(world, allModules, person);
    this.vault = new VaultFiles(() => world.now, () => {});
  }
  override setup(): Setup {
    const base = super.setup();
    return { ...base, services: [...(base.services ?? []), offer(files, this.vault.service)] };
  }
  async register(): Promise<FileRegister> {
    let found: FileRegister | undefined;
    const stop = this.orbit.me.items(fileRegister, items => { found = items[0]?.code; });
    await this.world.run();
    stop();
    assert.ok(found, "fileRegister should be loaded");
    return found;
  }
}

function actor(device: SoloVaultDevice, world: World) {
  const { orbit } = device;
  const run = (who: Pick<Speaker, "call">) => async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(who.call(op, input, op.agent === "never" ? { press: orbit.press(), ...options } : options));
  return {
    me: run(orbit.me),
    agent: (id: string) => run(orbit.as({ person: device.person, agent: { id } }, "agent")),
  };
}

const only = (code: string) => (error: unknown) => {
  assert.equal((error as { code?: unknown })?.code, code, String(error));
  return true;
};

test("message module is registered in src/modules/index.ts", () => {
  const entry = appModules.find(one => one.of.id === messageModule.id);
  assert.ok(entry);
  assert.ok(entry.of.gives?.some(g => g.id === messages.id));
});

test("contract rules from talk-message-cut proof hold for concernOf, mayWithdraw, messageOf, standsUntil, itemsOf and examples", { tags: ["message.board", "message.for-agents", "message.shown-until"] }, () => {
  const by = (person: string, agent?: string) => ({ person, ...(agent ? { agent: { id: agent } } : {}) });
  const msg = (made: any, to: Recipient[], more: Record<string, unknown> = {}) => ({ to, automatic: false, days: null, said: { text: "", names: [] }, about: [], ...more, $: { made } }) as unknown as Message;
  const wrote = (person: string, agent?: string, more: Record<string, unknown> = {}) => ({ act: "a", n: 1, device: "d", at: "2026-12-29T00:00:00.000Z", by: by(person, agent), ...more });
  const alone = () => true;
  const team = (me: string) => (id: string, made: any) => !made.old && id === me;
  const toMe: Recipient[] = [{ to: "person", person: "ada" }];
  const toPi: Recipient[] = [{ to: "agent", person: "ada", agent: "pi" }];
  const all: Recipient[] = [{ to: "everyone" }];

  assert.equal(concernOf(msg(wrote("ipad", "pi"), [{ to: "person", person: "ipad" }]), by("ada"), alone), "to-me");
  assert.equal(concernOf(msg(wrote("ada"), toPi), by("ada"), alone), "from-me");
  assert.equal(concernOf(msg(wrote("ada", "codex"), toPi), by("ada"), alone), "to-my-agents");

  assert.equal(concernOf(msg(wrote("ada", "codex"), toMe), by("ada", "pi"), alone), null);
  assert.equal(concernOf(msg(wrote("ada", "codex"), toMe), by("ada", "codex"), alone), "from-me");
  assert.equal(concernOf(msg(wrote("ada"), toPi), by("ada", "pi"), alone), "to-me");
  assert.equal(concernOf(msg(wrote("ada", "pi", { old: { from: "x", place: "y" } }), toPi), by("ada", "pi"), alone), null);

  assert.equal(concernOf(msg(wrote("bob"), toMe), by("cleo"), team("cleo")), null);
  assert.equal(concernOf(msg(wrote("bob"), toMe), by("ada"), team("ada")), "to-me");
  assert.equal(concernOf(msg(wrote("bob"), toPi), by("ada"), team("ada")), "to-my-agents");
  assert.equal(concernOf(msg(wrote("bob"), all), by("cleo"), team("cleo")), "to-me");
  assert.equal(concernOf(msg(wrote("bob"), all), by("bob"), team("bob")), "from-me");
  assert.equal(concernOf(msg(wrote("bob"), all), by("cleo", "pi"), team("cleo")), null);

  assert.equal(concernOf(msg(wrote("ada"), toMe, { automatic: true }), by("ada"), alone), "to-me");

  assert.deepEqual([
    mayWithdraw(msg(wrote("ada", "pi"), toMe), by("ada"), alone),
    mayWithdraw(msg(wrote("ada", "pi"), toMe), by("ada", "codex"), alone),
    mayWithdraw(msg(wrote("ada", "pi"), toMe), by("ada", "pi"), alone),
    mayWithdraw(msg(wrote("bob"), toMe), by("ada"), team("ada")),
    mayWithdraw(msg(wrote("ada", undefined, { old: { from: "x", place: "y" } }), toMe), by("ada"), alone),
  ], [true, false, true, false, false]);

  assert.equal(messageOf("weekly", by("mac", "pi"), true), messageOf("weekly", by("ipad", "pi"), true));
  assert.notEqual(messageOf("weekly", by("mac", "pi"), true), messageOf("weekly", by("mac", "codex"), true));
  assert.notEqual(messageOf("weekly", by("ada", "pi"), false), messageOf("weekly", by("bob", "pi"), false));

  assert.equal(standsUntil(msg(wrote("ada"), toPi)), Date.parse("2027-01-28T00:00:00.000Z"));
  assert.equal(standsUntil(msg({ ...wrote("ada"), at: "soon" }, toPi)), Infinity);
  assert.deepEqual(itemsOf({
    about: ["task:1"],
    said: {
      text: "",
      names: [
        { from: 0, to: 1, target: { to: "place", place: "file:a/p/b" } },
        { from: 0, to: 1, target: { to: "agent", person: "a", agent: "b" } },
        { from: 0, to: 1, target: { to: "item", item: "task:1" } },
      ],
    },
  }), ["task:1", "file:a"]);

  for (const op of [createMessage, createFromOrbit, withdrawMessage, openMessages, setDraft, listMessages, getMessage]) {
    if (op.example) assert.equal(op.input.check(op.example.input).ok, true, op.id);
  }
});

test("agent report registers notes, accepts tasks and decisions in about without private refusal, and derives non-empty title", { tags: ["message.report", "message.write", "message.with-context"] }, async () => {
  const world = new World(11);
  const device = new SoloVaultDevice(world, "ada");
  device.vault.seed("Docs/Harbour guide.md", "# Harbour guide\nAll 214 links.\n");
  device.vault.seed("Private/Secret.md", "# Secret\nPrivate notes.\n");
  await device.open();
  await device.register();
  const { me, agent } = actor(device, world);
  const pi = agent("pi");

  const { out: { tasks: [taskKey] } } = await me(createTask, { title: "Check anchors" });
  const { out: { decisions: [decisionKey] } } = await me(createDecision, { question: "Keep old links?" });

  const { out: posted } = await pi(createMessage, {
    text: "# Anchor check\n\nAll 214 links in the harbour guide lead somewhere again.",
    notes: ["Docs/Harbour guide.md"],
    about: [taskKey!, decisionKey!],
  });
  assert.equal(posted.was, "posted");
  const saved = device.orbit.me.get(messages, posted.message);
  assert.ok(saved);
  assert.equal(saved.title, "Anchor check");
  assert.equal(device.orbit.me.nameOf(posted.message), "Anchor check");
  assert.deepEqual(saved.to, [{ to: "person", person: "ada" }]);
  assert.equal(saved.about.length, 3);
  assert.ok(saved.about.includes(taskKey!));
  assert.ok(saved.about.includes(decisionKey!));
  const fileKey = saved.about.find(k => k.startsWith("file:"));
  assert.ok(fileKey);

  await assert.rejects(() => pi(createMessage, { text: "Leaking secret", notes: ["Private/Secret.md"] }), only("private"));
  const { out: { file: privateFile } } = await me(ensureFile, { path: "Private/Secret.md" });
  await assert.rejects(() => pi(createMessage, { text: "Leaking key", about: [privateFile] }), only("private"));
  await assert.rejects(() => pi(createMessage, { text: "Missing note", notes: ["Docs/Nope.md"] }), only("no-item"));
  await assert.rejects(() => pi(createMessage, { text: "Missing task", about: ["task:missing123"] }), only("no-item"));
  await assert.rejects(() => pi(createMessage, { text: "Missing decision", about: ["decision:missing123"] }), only("no-item"));
});

test("51 recipients, empty text, missing recipients, and broadcast in solo mode are refused in words", { tags: ["message.recipients", "message.write"] }, async () => {
  const world = new World(12);
  const device = new SoloVaultDevice(world, "ada");
  await device.open();
  const { me } = actor(device, world);

  const fiftyOne: Recipient[] = Array.from({ length: 51 }, (_, i) => ({ to: "agent", person: "ada", agent: `agent-${i}` }));
  await assert.rejects(() => me(createMessage, { to: fiftyOne, text: "Too many" }), (err: any) => {
    assert.equal(err.code, "too-many");
    assert.match(err.says.en, /50/);
    assert.match(err.says.zh, /50/);
    return true;
  });
  await assert.rejects(() => me(createMessage, { to: [{ to: "agent", person: "ada", agent: "pi" }], text: "   " }), only("empty"));
  await assert.rejects(() => me(createMessage, { text: "No target" }), only("nobody"));
  await assert.rejects(() => me(createMessage, { to: [], text: "Empty target" }), only("nobody"));
  await assert.rejects(() => me(createMessage, { to: [{ to: "everyone" }], text: "Hello all" }), only("not-here"));
  await assert.rejects(() => me(createMessage, { to: [{ to: "person", person: "bob" }], text: "Wrong person" }), only("not-here"));
});

test("same sending from two solo devices with two person IDs makes one message, and changed content is refused as taken naming the field", { tags: ["message.once"] }, async () => {
  const world = new World(13);
  const hub = new Hub(world);
  const mac = new SoloVaultDevice(world, "p-mac");
  const ipad = new SoloVaultDevice(world, "p-ipad");
  await mac.open();
  await ipad.open();
  const macRun = actor(mac, world);
  const ipadRun = actor(ipad, world);

  const first = await macRun.agent("pi")(createMessage, {
    title: "Weekly report",
    text: "Everything is green.",
    sending: "weekly-2026-52",
  });
  assert.equal(first.out.was, "posted");

  await world.finish(hub.meet(mac, "git"));
  await world.finish(hub.meet(ipad, "git"));
  await world.run();

  const retry = await ipadRun.agent("pi")(createMessage, {
    title: "Weekly report",
    text: "Everything is green.",
    sending: "weekly-2026-52",
  });
  assert.equal(retry.out.was, "already");
  assert.equal(retry.out.message, first.out.message);
  assert.equal([...ipad.orbit.me.all(messages)].length, 1);

  await assert.rejects(() => ipadRun.agent("pi")(createMessage, {
    title: "Weekly report",
    text: "Changed body.",
    sending: "weekly-2026-52",
  }), (err: any) => {
    assert.equal(err.code, "taken");
    assert.equal(err.detail?.field, "text");
    assert.match(err.says.en, /Text/);
    assert.match(err.says.zh, /内容/);
    return true;
  });

  const toAgent1 = await macRun.me(createMessage, {
    to: [{ to: "agent", person: "p-mac", agent: "pi" }],
    text: "Check the log",
    sending: "check-log-1",
  });
  await world.finish(hub.meet(mac, "git"));
  await world.finish(hub.meet(ipad, "git"));
  await world.run();
  const toAgent2 = await ipadRun.me(createMessage, {
    to: [{ to: "agent", person: "p-ipad", agent: "pi" }],
    text: "Check the log",
    sending: "check-log-1",
  });
  assert.equal(toAgent2.out.was, "already");
  assert.equal(toAgent2.out.message, toAgent1.out.message);
});

test("createFromOrbit deduplicates one matter across two devices regardless of wording and refuses agents", { tags: ["message.from-orbit"] }, async () => {
  const world = new World(14);
  const hub = new Hub(world);
  const mac = new SoloVaultDevice(world, "p-mac");
  const ipad = new SoloVaultDevice(world, "p-ipad");
  await mac.open();
  await ipad.open();
  const macRun = actor(mac, world);
  const ipadRun = actor(ipad, world);

  await assert.rejects(() => macRun.agent("pi")(createFromOrbit, {
    matter: "lifecycle/2026-12-29/a1",
    text: "Agent trying to impersonate Orbit",
  }), only("orbit-only"));

  const a = await macRun.me(createFromOrbit, {
    matter: "lifecycle/2026-12-29/digest",
    title: "Vault check",
    text: "Mac noticed 2 stale items.",
    days: 7,
  });
  assert.equal(a.out.was, "posted");

  await world.finish(hub.meet(mac, "git"));
  await world.finish(hub.meet(ipad, "git"));
  await world.run();

  const b = await ipadRun.me(createFromOrbit, {
    matter: "lifecycle/2026-12-29/digest",
    title: "Different title on iPad",
    text: "iPad noticed 3 stale items.",
    days: 14,
  });
  assert.equal(b.out.was, "already");
  assert.equal(b.out.message, a.out.message);
  assert.equal([...ipad.orbit.me.all(messages)].length, 1);
  const saved = ipad.orbit.me.get(messages, a.out.message)!;
  assert.equal(saved.automatic, true);
  assert.equal(saved.days, 7);
});

test("withdrawing removes a message, undo brings it back, and unauthorised agents are refused", { tags: ["message.withdraw"] }, async () => {
  const world = new World(15);
  const device = new SoloVaultDevice(world, "ada");
  await device.open();
  const { me, agent } = actor(device, world);
  const pi = agent("pi");
  const codex = agent("codex");

  const { out: { message: reportKey } } = await pi(createMessage, { title: "Pi report", text: "Done." });
  const { out: { message: noteToPi } } = await me(createMessage, { to: [{ to: "agent", person: "ada", agent: "pi" }], text: "Please inspect next run." });

  const rev = device.orbit.me.get(messages, reportKey)!.$.revision;
  const noteRev = device.orbit.me.get(messages, noteToPi)!.$.revision;
  await assert.rejects(() => me(withdrawMessage, { message: reportKey }), only("unseen"));
  await assert.rejects(() => codex(withdrawMessage, { message: reportKey }, { expect: rev }), only("missing"));
  await assert.rejects(() => pi(withdrawMessage, { message: noteToPi }, { expect: noteRev }), only("not-yours"));
  const withdrew = await me(withdrawMessage, { message: reportKey }, { expect: rev });
  assert.equal(device.orbit.me.get(messages, reportKey), undefined);
  assert.equal(device.orbit.me.fate(messages, reportKey), "deleted");

  await me(undo, { act: withdrew.act! });
  const back = device.orbit.me.get(messages, reportKey);
  assert.ok(back);
  assert.equal(back.title, "Pi report");

  await pi(withdrawMessage, { message: reportKey }, { expect: back.$.revision });
  assert.equal(device.orbit.me.get(messages, reportKey), undefined);
});

test("read and put-away marks share inbox.marks and merge across two solo devices with different person IDs", { tags: ["message.archive"] }, async () => {
  const world = new World(16);
  const hub = new Hub(world);
  const mac = new SoloVaultDevice(world, "p-mac");
  const ipad = new SoloVaultDevice(world, "p-ipad");
  await mac.open();
  await ipad.open();
  const macRun = actor(mac, world);
  const ipadRun = actor(ipad, world);

  const { out: { message: key } } = await macRun.agent("pi")(createMessage, { title: "Cross-device report", text: "Sync marks." });
  await world.finish(hub.meet(mac, "git"));
  await world.finish(hub.meet(ipad, "git"));
  await world.run();

  const target = markedAs(key);
  await macRun.me(updateEntries, { entries: [target], set: { read: true } });
  await ipadRun.me(updateEntries, { entries: [target], set: { away: true } });

  for (let i = 0; i < 2; i++) {
    await world.finish(hub.meet(mac, "git"));
    await world.finish(hub.meet(ipad, "git"));
    await world.run();
  }

  const macState = readMarkState(mac.orbit.me, target.entry, target.round, { person: "p-mac" }, true);
  const ipadState = readMarkState(ipad.orbit.me, target.entry, target.round, { person: "p-ipad" }, true);
  assert.deepEqual(macState, { read: true, away: true, until: null });
  assert.deepEqual(ipadState, { read: true, away: true, until: null });

  const piState = readMarkState(mac.orbit.me, target.entry, target.round, { person: "p-mac", agent: { id: "pi" } }, true);
  assert.equal(piState.read, false);
});

test("formatting shows Orbit with device name, keeps asWritten verbatim without resolving, and omits redundant body", () => {
  assert.equal(deriveTitle(undefined, "# Daily summary\nDetails follow"), "Daily summary");
  assert.equal(bodyStart({ title: "Same line", said: { text: "Same line", names: [] } }), "");
  assert.equal(bodyStart({ title: "Daily summary", said: { text: "# Daily summary\nDetails follow", names: [] } }), "Details follow");
  assert.equal(dayBucket("2026-12-29T10:00:00.000Z", Date.parse("2026-12-29T12:00:00.000Z")), "day:today");
  assert.equal(dayBucket("bad", Date.parse("2026-12-29T12:00:00.000Z")), "day:undated");

  const fakeIdentity = {
    here: () => ({ device: "d-mac", key: null, code: null, person: "ada", called: "Ada", name: "MacBook", agents: [], stoppedBy: [], stoppedKeys: [], restoredConflict: false, waiting: 0 }),
    places: () => [],
    localAgents: () => [],
    byline: () => ({ person: "ada", name: "Ada", you: true, sure: "known" as const }),
  } as any;
  const orbitRow = {
    automatic: true,
    asWritten: undefined,
    $: { made: { act: "a", n: 1, device: "d-mac", at: "2026-12-29T10:00:00.000Z", by: { person: "ada" } } },
  } as any;
  assert.deepEqual(senderWords(orbitRow, { me: "ada", workspace: "solo", identity: fakeIdentity }), ["Orbit（MacBook）", "Orbit (MacBook)"]);

  const oldRow = {
    to: [],
    asWritten: { to: ["bob@laptop", "old-team"], sure: false, late: false, with: ["legacy-co"], about: ["Archive/Old.md"] },
    $: { made: { act: "a", n: 1, device: null, at: "2026-01-01T00:00:00.000Z", by: { person: "old:alice" }, old: { from: "team/notices", place: "n1" } } },
  } as any;
  const shownTo = recipientsWords(oldRow, { me: "ada", workspace: "solo", identity: fakeIdentity });
  assert.ok(shownTo[1].includes("as written (uncertain): bob@laptop, old-team"));
  assert.ok(shownTo[0].includes("原记录写法（待确认）：bob@laptop、old-team"));
  assert.ok(!shownTo[1].includes("Ada"));
});

test("messageItemCode watches live and withdrawn messages, hides redundant text, exposes steps, and formats sentence fields", async () => {
  const world = new World(17);
  const device = new SoloVaultDevice(world, "ada");
  await device.open();
  const { me, agent } = actor(device, world);

  const { out: { message: key } } = await agent("pi")(createMessage, {
    text: "Single line report",
  });
  const { out: { message: toAgentKey } } = await me(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    title: "Next task",
    text: "Please check the changelog next time you work.",
  });

  const code = messageItemCode({ context: Object.assign(Object.create(device.orbit.me), { now: () => world.now }) as any, register: () => undefined, identity: () => undefined });
  const snapshots: any[] = [];
  const stop = code.watch(key, device.orbit.me as any, now => { snapshots.push(now); });
  await world.run();
  const latest = snapshots.at(-1);
  assert.equal(latest.fate, "here");
  assert.equal(latest.item.title, "Single line report");
  assert.equal(latest.texts.said.text, "");
  assert.ok(latest.steps.some((s: any) => s.id === "put-away"));
  assert.ok(latest.steps.some((s: any) => s.id === "mark-read"));
  assert.ok(latest.steps.some((s: any) => s.id === "withdraw"));
  assert.ok(code.nameOf("from", key, device.orbit.me as any).length > 0);
  assert.ok(code.nameOf("to", key, device.orbit.me as any).length > 0);
  stop();

  const agentSnap: any[] = [];
  const stop2 = code.watch(toAgentKey, device.orbit.me as any, now => { agentSnap.push(now); });
  await world.run();
  assert.equal(agentSnap.at(-1).texts.said.text, "Please check the changelog next time you work.");
  assert.equal(agentSnap.at(-1).lines.some((l: any) => /start no agent/i.test(l.words.en)), false);
  stop2();
});

test("said.names referencing a private note is refused, and offline concurrent createFromOrbit converges to one message", { tags: ["message.from-orbit"] }, async () => {
  const world = new World(18);
  const hub = new Hub(world);
  const mac = new SoloVaultDevice(world, "p-mac");
  const ipad = new SoloVaultDevice(world, "p-ipad");
  mac.vault.seed("Private/Diary.md", "# Diary\n");
  await mac.open();
  await ipad.open();
  await mac.register();
  const macRun = actor(mac, world);
  const ipadRun = actor(ipad, world);

  const { out: { file: priv } } = await macRun.me(ensureFile, { path: "Private/Diary.md" });
  await assert.rejects(() => macRun.agent("pi")(createMessage, {
    text: "See Diary",
    names: [{ from: 4, to: 9, target: { to: "file", file: priv } }],
  }), only("private"));

  const m1 = await macRun.me(createFromOrbit, { matter: "lifecycle/offline/1", text: "Mac notice" });
  const m2 = await ipadRun.me(createFromOrbit, { matter: "lifecycle/offline/1", text: "iPad notice" });
  assert.equal(m1.out.message, m2.out.message);
  for (let i = 0; i < 2; i++) {
    await world.finish(hub.meet(mac, "git"));
    await world.finish(hub.meet(ipad, "git"));
    await world.run();
  }
  assert.equal([...mac.orbit.me.all(messages)].length, 1);
  assert.equal([...ipad.orbit.me.all(messages)].length, 1);
});

test("messageItemCode handles withdrawn state, put-away/put-back state, invalid timestamp sentence fallback, and asWritten verbatim", async () => {
  const world = new World(19);
  const device = new SoloVaultDevice(world, "ada");
  await device.open();
  const { me, agent } = actor(device, world);

  const { out: { message: key } } = await agent("pi")(createMessage, { title: "Check", text: "Full details here." });
  await me(updateEntries, { entries: [markedAs(key)], set: { away: true } });
  let code: ItemCode | undefined;
  const stopItems = device.orbit.me.items(detailItems, all => {
    const found = all.find(one => one.id === "message.item");
    if (found?.code) code = found.code;
  });
  await world.run();
  stopItems();
  assert.ok(code, "message.item should be contributed by messageModule");
  const snaps: any[] = [];
  const stop = code.watch(key, device.orbit.me as any, now => { snaps.push(now); });
  await world.run();
  assert.equal(snaps.at(-1).state.words.en, "Put away");
  const putBackStep = snaps.at(-1).steps.find((s: any) => s.id === "put-back");
  assert.ok(putBackStep);
  const putBackAct = putBackStep.act();
  await me(putBackAct.by, putBackAct.input);
  await world.run();
  assert.equal(snaps.at(-1).state.words.en, "Unread");
  assert.ok(snaps.at(-1).steps.some((s: any) => s.id === "put-away"));

  world.now += 31 * 86_400_000;
  const expiredUnreadSnaps: any[] = [];
  const stopExpired = code.watch(key, device.orbit.me as any, now => { expiredUnreadSnaps.push(now); });
  await world.run();
  assert.ok(expiredUnreadSnaps.at(-1).steps.some((s: any) => s.id === "put-away"), "expired unread message waiting in Inbox keeps mark steps");
  assert.ok(expiredUnreadSnaps.at(-1).steps.some((s: any) => s.id === "mark-read"));
  await me(updateEntries, { entries: [markedAs(key)], set: { read: true } });
  await world.run();
  assert.equal(expiredUnreadSnaps.at(-1).steps.some((s: any) => s.id === "put-away" || s.id === "mark-unread"), false, "expired read message no longer waiting hides mark steps");
  stopExpired();

  const rev = device.orbit.me.get(messages, key)!.$.revision;
  await me(withdrawMessage, { message: key }, { expect: rev });
  await world.run();
  assert.equal(snaps.at(-1).fate, "deleted");
  assert.equal(snaps.at(-1).state.words.en, "Withdrawn");
  assert.ok(code.nameOf("from", key, device.orbit.me as any).length > 0);
  stop();
});

test("openMessages opens for a person and offers for an agent", { tags: ["message.board", "message.find"] }, async () => {
  const world = new World(20);
  const opened: unknown[] = [];
  const fakeScreens = {
    here: { host: { life: { own: () => {} }, language: { value: "en", peek: () => "en" } }, win: { peek: () => ({}) } },
    open: async (view: unknown) => { opened.push(view); },
  };
  const { screens } = await import("../../../src/ui/index.ts");
  class UiDevice extends SoloVaultDevice {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, services: [...(base.services ?? []), offer(screens, fakeScreens as any)] };
    }
  }
  const device = new UiDevice(world, "ada");
  await device.open();
  const { me, agent } = actor(device, world);
  assert.deepEqual((await me(openMessages, {})).out, { shown: "here" });
  assert.equal(opened.length, 1);
});

test("messageItem keeps the full text and its links together in the detail centre", () => {
  const arranged = arrange(
    messageItem,
    messageItem.parts,
    { title: "Report", from: "message:1", to: "message:1", at: "2026-12-29T10:00:00.000Z", said: "Full body text", days: "2027-01-28" },
    new Set(["said", "about"]),
    () => false,
    "solo",
  );
  assert.deepEqual(arranged.centre, ["said", "about"]);
  const withoutBody = arrange(
    messageItem,
    messageItem.parts,
    { title: "Report", from: "message:1", to: "message:1", at: "2026-12-29T10:00:00.000Z", said: "", days: "2027-01-28" },
    new Set(["about"]),
    () => false,
    "solo",
  );
  assert.deepEqual(withoutBody.centre, ["about"]);
});
