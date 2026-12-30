import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { detailModule, openItem } from "../../../src/contracts/detail.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { countPanels, countWaiting, inboxModule, listWaiting, readMarkState, updateEntries } from "../../../src/contracts/inbox.ts";
import {
  createMessage, listMessages, markedAs, messageModule, messages, withdrawMessage, type Message, type MessageKey,
} from "../../../src/contracts/message.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, files, give, implement, offer, undo, type Context, type Eye, type Module, type Operation, type Options, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { waitingMessages } from "../../../src/modules/message/waiting.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Device, World } from "../../kit/world/world.ts";
import { VaultFiles } from "../document/harness.ts";

const allModules: readonly Module[] = [
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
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

class InboxDevice extends Device {
  readonly vault: VaultFiles;
  readonly #workspace: "solo" | "team";
  constructor(world: World, person = "ada", workspace: "solo" | "team" = "solo") {
    super(world, [...allModules, provenIdentity], person, workspace === "team" ? { privacy: { tell: () => {} } } : {});
    this.#workspace = workspace;
    this.vault = new VaultFiles(() => world.now, () => {});
  }
  override setup(): Setup {
    const base = super.setup();
    return {
      ...base,
      workspace: { kind: this.#workspace, name: this.#workspace === "team" ? "Harbour Team" : "Solo" },
      services: [...(base.services ?? []), offer(files, this.vault.service)],
    };
  }
}

const only = (code: string) => (error: unknown) => {
  assert.equal((error as { code?: unknown })?.code, code, String(error));
  return true;
};

const sharedLogText = (device: InboxDevice) =>
  device.disk.names("log/").map(path => device.disk.peek(path) ?? "").join("\n");

const privateLogText = (device: InboxDevice) => [
  ...device.disk.names("private/log/").map(path => device.disk.peek(path) ?? ""),
  ...device.local.names("private/log/").map(path => device.local.peek(path) ?? ""),
].join("\n");

function run(device: InboxDevice, world: World, who: Pick<Speaker, "call">) {
  return async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(who.call(op, input, op.agent === "never" ? { press: device.orbit.press(), ...options } : options));
}

test("message.in-inbox & inbox.agent-report: agent report waits in Inbox until read, stays on board, opens via detail.open", { tags: ["message.in-inbox", "message.report", "inbox.agent-report"] }, async () => {
  const world = new World(711);
  const device = new InboxDevice(world, "ada");
  device.vault.seed("Docs/Guide.md", "# Guide");
  await device.open();
  const me = run(device, world, device.orbit.me);
  const pi = run(device, world, device.orbit.as({ person: "ada", agent: { id: "pi" } }, "agent"));

  const { out: { message: reportKey } } = await pi(createMessage, {
    title: "Links checked",
    text: "All 214 links are valid.",
    notes: ["Docs/Guide.md"],
  });
  await me(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    title: "Agent-only note",
    text: "Should not enter person Inbox.",
  });

  const before = (await me(listWaiting, {})).out;
  assert.equal(before.entries.length, 1);
  const entry = before.entries[0]!;
  assert.equal(entry.kind, "message");
  assert.equal(entry.item, reportKey);
  assert.equal(entry.entry, markedAs(reportKey).entry);
  assert.equal(entry.where, "Guide");
  assert.equal(entry.private, false);

  const src = waitingMessages({ context: { workspace: { kind: "solo" }, now: () => world.now } as unknown as Context, register: () => undefined, identity: () => undefined });
  assert.deepEqual(src.opens?.(entry as never), { by: openItem, input: { item: reportKey }, expect: [] });
  assert.equal(src.steps, undefined);

  await me(updateEntries, { entries: [markedAs(reportKey)], set: { read: true } });

  const after = (await me(listWaiting, {})).out;
  assert.equal(after.entries.length, 0);

  const board = (await me(listMessages, { of: "to-me" })).out;
  assert.equal(board.messages.length, 1);
  assert.equal(board.messages[0]!.message, reportKey);
  assert.equal(board.messages[0]!.read, true);

  await device.close();
});

test("message.in-inbox: old dev.23 messages wait in Inbox only when late and sure", { tags: ["message.in-inbox"] }, async () => {
  const now = Date.parse("2026-12-29T12:00:00.000Z");
  const makeOld = (id: string, late: boolean, sure: boolean): Message => ({
    message: `message:${id}` as MessageKey,
    to: [{ to: "person", person: "ada" }],
    title: id,
    said: { text: id, names: [] },
    about: [],
    days: 30,
    automatic: false,
    asWritten: { to: ["ada"], sure, late, with: [], about: [] },
    $: {
      revision: "r1",
      private: false,
      open: [],
      made: { act: "a1", n: 1, device: "d1", at: "2026-12-29T10:00:00.000Z", by: { person: "ada", agent: { id: "pi" } }, old: { from: "team", place: "old.json", sum: "0" } },
      last: { act: "a1", n: 1, device: "d1", at: "2026-12-29T10:00:00.000Z", by: { person: "ada", agent: { id: "pi" } } },
    },
  } as unknown as Message);

  const rows = [makeOld("pre-move", false, true), makeOld("late-unsure", true, false), makeOld("late-sure", true, true)];
  const src = waitingMessages({ context: { workspace: { kind: "solo" }, now: () => now } as unknown as Context, register: () => undefined, identity: () => undefined });
  const result = await src.read({
    by: { person: "ada" },
    all: (of: unknown) => (of === messages ? rows : []),
    get: () => undefined,
  } as unknown as Eye);
  assert.deepEqual(result.entries.map(e => e.item), ["message:late-sure"]);
});

test("message.create: standard agent notice interface — discoverable, deduplicated, agent/CLI/MCP allowed, outsiders refused", { tags: ["message.report", "message.once", "message.in-inbox"] }, async () => {
  assert.match(createMessage.what.en, /notify/i);
  assert.match(createMessage.what.en, /notice/i);
  assert.match(createMessage.what.en, /tell the person/i);
  assert.match(createMessage.what.zh, /通知/);
  assert.match(createMessage.what.zh, /提醒/);
  assert.match(createMessage.what.zh, /告诉使用者/);
  assert.match(readFileSync(new URL("../../../src/modules/message/README.md", import.meta.url), "utf8"), /message.create/);
  assert.match(readFileSync(new URL("../../../src/modules/message/README.zh-CN.md", import.meta.url), "utf8"), /message.create/);

  const world = new World(712);
  const device = new InboxDevice(world, "ada");
  await device.open();
  const me = run(device, world, device.orbit.me);
  const agentCaller = run(device, world, device.orbit.as({ person: "ada", agent: { id: "pi" } }, "agent"));
  const cliCaller = run(device, world, device.orbit.as({ person: "ada", agent: { id: "orbit-cli" } }, "cli"));
  const mcpCaller = run(device, world, device.orbit.as({ person: "ada", agent: { id: "mcp-bot" } }, "mcp"));

  const first = (await agentCaller(createMessage, { title: "Nightly check", text: "Everything passed." })).out;
  const second = (await agentCaller(createMessage, { title: "Nightly check", text: "Everything passed." })).out;
  assert.equal(first.was, "posted");
  assert.equal(second.was, "already");
  assert.equal(second.message, first.message);

  const fromCli = (await cliCaller(createMessage, { title: "CLI build", text: "Build finished." })).out;
  assert.equal(fromCli.was, "posted");

  const fromMcp = (await mcpCaller(createMessage, { title: "MCP sync", text: "Index updated." })).out;
  assert.equal(fromMcp.was, "posted");

  const anonymous = run(device, world, device.orbit.as({ person: "" }, "external"));
  const outsider = run(device, world, device.orbit.as({ person: "stranger" }, "external"));
  const passiveNote = run(device, world, device.orbit.as({ person: "ada" }, "note"));
  await assert.rejects(() => anonymous(createMessage, { to: [{ to: "person", person: "ada" }], text: "Spam" }));
  await assert.rejects(() => outsider(createMessage, { to: [{ to: "person", person: "stranger" }], text: "Spam" }));
  await assert.rejects(() => passiveNote(createMessage, { to: [{ to: "person", person: "ada" }], text: "Spam" }));

  const waiting = (await me(listWaiting, {})).out;
  assert.equal(waiting.entries.length, 3);
  assert.deepEqual(new Set(waiting.entries.map(e => e.item)), new Set([first.message, fromCli.message, fromMcp.message]));

  await device.close();
});

test("message.archive: board put-away, bulk put-away, put-back, mark-unread, from-me and to-my-agents work without polluting Inbox, and missing/withdrawn/expired messages fail closed", { tags: ["message.archive", "message.in-inbox"] }, async t => {
  const world = new World(713);
  const device = new InboxDevice(world, "ada");
  await device.open();
  t.after(() => device.close());
  const me = run(device, world, device.orbit.me);
  const pi = run(device, world, device.orbit.as({ person: "ada", agent: { id: "pi" } }, "agent"));
  const codex = run(device, world, device.orbit.as({ person: "ada", agent: { id: "codex" } }, "agent"));
  const stateOf = (key: MessageKey) => {
    const { entry, round } = markedAs(key);
    return readMarkState(device.orbit.me, entry, round, { person: "ada" }, true, false);
  };

  const { out: { message: m1 } } = await pi(createMessage, { title: "First report", text: "Links checked." });
  const { out: { message: m2 } } = await pi(createMessage, { title: "Second report", text: "Index built." });
  const { out: { message: fromMe } } = await me(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    title: "Draft summary tomorrow",
    text: "Please draft the weekly summary next run.",
  });
  const { out: { message: toMyAgents } } = await codex(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    title: "Agent handoff",
    text: "Passed the checklist to pi.",
  });

  const checkInbox = async (wantWaiting: readonly MessageKey[], wantUnread: number) => {
    const here = (await me(listWaiting, {})).out;
    const away = (await me(listWaiting, { of: "away" })).out;
    const count = (await me(countWaiting, {})).out;
    const panels = (await me(countPanels, {})).out;
    assert.deepEqual(new Set(here.entries.map(e => e.item)), new Set(wantWaiting));
    assert.equal(away.entries.length, 0);
    assert.deepEqual(here.counts, { waiting: wantWaiting.length, unread: wantUnread, away: 0 });
    assert.equal(count.count, wantWaiting.length);
    assert.deepEqual(panels.notices, { waiting: wantWaiting.length, unread: wantUnread });
  };

  await checkInbox([m1, m2], 2);

  await me(updateEntries, { entries: [markedAs(m1)], set: { read: true } });
  await checkInbox([m2], 1);
  assert.deepEqual(stateOf(m1), { read: true, away: false, until: null });

  const putAway = await me(updateEntries, { entries: [markedAs(m1)], set: { away: true } });
  assert.deepEqual(stateOf(m1), { read: true, away: true, until: null });
  await checkInbox([m2], 1);

  await me(undo, { act: putAway.act! });
  assert.deepEqual(stateOf(m1), { read: true, away: false, until: null });
  await me(updateEntries, { entries: [markedAs(m1)], set: { away: true } });
  assert.deepEqual(stateOf(m1), { read: true, away: true, until: null });

  await me(updateEntries, { entries: [markedAs(m1)], set: { away: false } });
  assert.deepEqual(stateOf(m1), { read: true, away: false, until: null });
  await checkInbox([m2], 1);

  await me(updateEntries, { entries: [markedAs(m1)], set: { read: false } });
  assert.deepEqual(stateOf(m1), { read: false, away: false, until: null });
  assert.equal((await me(listMessages, { of: "to-me" })).out.messages.find(one => one.message === m1)?.read, false);
  await checkInbox([m1, m2], 2);

  await me(updateEntries, { entries: [markedAs(m1), markedAs(m2)], set: { read: true } });
  await checkInbox([], 0);
  await me(updateEntries, { entries: [markedAs(m1), markedAs(m2)], set: { away: true } });
  assert.deepEqual(stateOf(m1), { read: true, away: true, until: null });
  assert.deepEqual(stateOf(m2), { read: true, away: true, until: null });
  await checkInbox([], 0);

  await me(updateEntries, { entries: [markedAs(fromMe)], set: { away: true } });
  assert.equal(stateOf(fromMe).away, true);
  await checkInbox([], 0);
  await me(updateEntries, { entries: [markedAs(fromMe)], set: { away: false } });
  assert.equal(stateOf(fromMe).away, false);
  await checkInbox([], 0);

  await me(updateEntries, { entries: [markedAs(toMyAgents)], set: { away: true } });
  assert.equal(stateOf(toMyAgents).away, true);
  await checkInbox([], 0);
  await me(updateEntries, { entries: [markedAs(toMyAgents)], set: { away: false } });
  assert.equal(stateOf(toMyAgents).away, false);
  await checkInbox([], 0);

  await assert.rejects(() => me(updateEntries, { entries: [{ entry: "message/message:missing-1", round: "sent" }], set: { away: true } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [{ entry: "message/message:missing-1", round: "sent" }], set: { read: false } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [{ entry: markedAs(m1).entry, round: "wrong-round" }], set: { away: false } }), only("changed"));

  const fromMeRow = device.orbit.me.get(messages, fromMe)!;
  await me(withdrawMessage, { message: fromMe }, { expect: fromMeRow.$.revision });
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(fromMe)], set: { away: true } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(fromMe)], set: { away: false } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(fromMe)], set: { read: false } }), only("changed"));

  const { out: { message: shortUnread } } = await pi(createMessage, { title: "One-day unread notice", text: "Expires soon.", days: 1 });
  const { out: { message: shortUnreadAway } } = await pi(createMessage, { title: "One-day unread to put away", text: "Also unread.", days: 1 });
  const { out: { message: shortRead } } = await pi(createMessage, { title: "One-day already read", text: "Read before expiry.", days: 1 });
  const { out: { message: shortFromMe } } = await me(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    title: "One-day sent",
    text: "Also expires soon.",
    days: 1,
  });
  const { out: { message: shortToMyAgents } } = await codex(createMessage, {
    to: [{ to: "agent", person: "ada", agent: "pi" }],
    title: "One-day agent handoff",
    text: "Agent notice expiring soon.",
    days: 1,
  });
  await me(updateEntries, { entries: [markedAs(shortRead)], set: { read: true } });
  await checkInbox([shortUnread, shortUnreadAway], 2);

  world.now += 2 * 86_400_000;
  await checkInbox([shortUnread, shortUnreadAway], 2);

  await me(updateEntries, { entries: [markedAs(shortUnread)], set: { read: true } });
  assert.equal(stateOf(shortUnread).read, true);
  await checkInbox([shortUnreadAway], 1);
  await me(updateEntries, { entries: [markedAs(shortUnreadAway)], set: { away: true } });
  assert.equal(stateOf(shortUnreadAway).away, true);
  await checkInbox([], 0);

  await assert.rejects(() => me(updateEntries, { entries: [markedAs(shortUnread)], set: { away: true } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(shortUnread)], set: { read: false } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(shortUnreadAway)], set: { away: false } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(shortRead)], set: { away: true } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(shortRead)], set: { read: false } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(shortFromMe)], set: { away: true } }), only("changed"));
  await assert.rejects(() => me(updateEntries, { entries: [markedAs(shortToMyAgents)], set: { away: true } }), only("changed"));
});

test("message.archive: team visibility and privacy fail closed — private marks never touch shared logs, mixing refuses private, and unauthorized callers fail with changed", { tags: ["message.archive", "inbox.account-marks"] }, async t => {
  const world = new World(714);
  const team = new InboxDevice(world, "gh-alice", "team");
  await team.open();
  t.after(() => team.close());

  const alice = run(team, world, team.orbit.me);
  const bob = run(team, world, team.orbit.as({ person: "gh-bob" }, "window"));
  const carol = run(team, world, team.orbit.as({ person: "gh-carol" }, "window"));
  const bobPi = run(team, world, team.orbit.as({ person: "gh-bob", agent: { id: "pi" } }, "agent"));
  const bobScout = run(team, world, team.orbit.as({ person: "gh-bob", agent: { id: "scout" } }, "agent"));

  const { out: { message: toBob } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-bob" }],
    title: "Team notice",
    text: "Please check the timetable.",
  });
  const { out: { message: toBobAgent } } = await alice(createMessage, {
    to: [{ to: "agent", person: "gh-bob", agent: "pi" }],
    title: "For Bob's pi",
    text: "Sync the harbour checklist.",
  });

  await alice(updateEntries, { entries: [markedAs(toBob)], set: { away: true } });
  assert.equal(readMarkState(team.orbit.me, markedAs(toBob).entry, "sent", { person: "gh-alice" }, false, false).away, true);
  assert.equal((await alice(listWaiting, {})).out.entries.length, 0);
  await alice(updateEntries, { entries: [markedAs(toBob)], set: { away: false } });
  assert.equal(readMarkState(team.orbit.me, markedAs(toBob).entry, "sent", { person: "gh-alice" }, false, false).away, false);

  await bob(updateEntries, { entries: [markedAs(toBobAgent)], set: { away: true } });
  assert.equal(readMarkState(team.orbit.me, markedAs(toBobAgent).entry, "sent", { person: "gh-bob" }, false, false).away, true);
  assert.equal((await bob(listWaiting, {})).out.entries.some(e => e.item === toBobAgent), false);
  await bob(updateEntries, { entries: [markedAs(toBobAgent)], set: { away: false } });
  assert.equal(readMarkState(team.orbit.me, markedAs(toBobAgent).entry, "sent", { person: "gh-bob" }, false, false).away, false);

  await bob(updateEntries, { entries: [markedAs(toBob)], set: { read: true } });
  assert.equal((await bob(listWaiting, {})).out.entries.length, 0);
  await bob(updateEntries, { entries: [markedAs(toBob)], set: { away: true } });
  await bob(updateEntries, { entries: [markedAs(toBob)], set: { away: false } });
  await bob(updateEntries, { entries: [markedAs(toBob)], set: { read: false } });
  assert.equal((await bob(listWaiting, {})).out.entries.some(e => e.item === toBob), true);

  await bobPi(updateEntries, { entries: [markedAs(toBobAgent)], set: { read: true } });
  await bobPi(updateEntries, { entries: [markedAs(toBobAgent)], set: { read: false } });

  await assert.rejects(() => carol(updateEntries, { entries: [markedAs(toBob)], set: { away: true } }), only("changed"));
  await assert.rejects(() => carol(updateEntries, { entries: [markedAs(toBob)], set: { read: true } }), only("changed"));
  await assert.rejects(() => carol(updateEntries, { entries: [markedAs(toBobAgent)], set: { away: true } }), only("changed"));
  await assert.rejects(() => bobScout(updateEntries, { entries: [markedAs(toBob)], set: { read: true } }), only("changed"));
  await assert.rejects(() => bobScout(updateEntries, { entries: [markedAs(toBobAgent)], set: { read: true } }), only("changed"));
  await assert.rejects(() => bobPi(updateEntries, { entries: [markedAs(toBob)], set: { read: true } }), only("changed"));

  const privateKey = "message:private-owner-note" as MessageKey;
  await world.finish(team.orbit.store.commit({
    by: { person: "gh-alice" },
    via: "automatic",
    op: createMessage.id,
    do: [{
      in: messages.id,
      id: privateKey,
      made: true,
      seen: [],
      set: {
        to: [{ to: "person", person: "gh-alice" }, { to: "person", person: "gh-bob" }],
        title: "Owner private message",
        said: { text: "Confidential note", names: [] },
        about: [],
        automatic: false,
      },
    }],
  }, undefined, undefined, true));
  assert.equal(team.orbit.me.get(messages, privateKey)?.$.private, true);

  await assert.rejects(() => bob(updateEntries, { entries: [markedAs(privateKey)], set: { away: true } }), only("changed"));
  await assert.rejects(() => bob(updateEntries, { entries: [markedAs(privateKey)], set: { read: true } }), only("changed"));

  const sharedBefore = sharedLogText(team);
  await alice(updateEntries, { entries: [markedAs(privateKey)], set: { read: true } });
  await alice(updateEntries, { entries: [markedAs(privateKey)], set: { away: true }, private: false });
  await alice(updateEntries, { entries: [markedAs(privateKey)], set: { away: false }, private: true });
  await alice(updateEntries, { entries: [markedAs(privateKey)], set: { read: false } });
  assert.equal(sharedLogText(team), sharedBefore, "private message marks never touch the shared log");
  assert.ok(privateLogText(team).includes("inbox.marks"), "private message marks are stored in the private log");
  assert.deepEqual(readMarkState(team.orbit.me, markedAs(privateKey).entry, "sent", { person: "gh-alice" }, false, true), { read: false, away: false, until: null });

  await assert.rejects(() => alice(updateEntries, { entries: [markedAs(toBob), markedAs(privateKey)], set: { away: true } }), only("private"));
  await assert.rejects(() => alice(updateEntries, { entries: [markedAs(privateKey), markedAs(toBob)], set: { read: true } }), only("private"));
  await assert.rejects(() => alice(updateEntries, { entries: [markedAs(toBob)], set: { away: true }, private: true }), only("private"));

  const { out: { message: shortReplyWait } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-bob" }],
    title: "Reply needed before weekend",
    text: "Confirm schedule.",
    askReply: ["gh-bob"],
    days: 1,
  });
  const { out: { message: shortCoSender } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-bob" }],
    title: "Co-sender invite",
    text: "Joint announcement.",
    with: [{ to: "person", person: "gh-bob" }],
    days: 1,
  });
  await bob(updateEntries, { entries: [markedAs(shortReplyWait), markedAs(shortCoSender)], set: { read: true } });

  world.now += 2 * 86_400_000;
  const bobExpiredWaiting = (await bob(listWaiting, {})).out;
  assert.equal(bobExpiredWaiting.entries.some(e => e.item === shortReplyWait), true, "expired pending reply request stays in Inbox");
  assert.equal(bobExpiredWaiting.entries.some(e => e.item === shortCoSender), true, "expired pending co-sender confirmation stays in Inbox");
  await bob(updateEntries, { entries: [markedAs(shortReplyWait)], set: { read: false } });
  await bob(updateEntries, { entries: [markedAs(shortReplyWait)], set: { away: true } });
  await bob(updateEntries, { entries: [markedAs(shortCoSender)], set: { away: true } });
  const bobAfterHandling = (await bob(listWaiting, {})).out;
  assert.equal(bobAfterHandling.entries.some(e => e.item === shortReplyWait || e.item === shortCoSender), false);
  await assert.rejects(() => bob(updateEntries, { entries: [markedAs(shortReplyWait)], set: { away: false } }), only("changed"));
  await assert.rejects(() => bob(updateEntries, { entries: [markedAs(shortCoSender)], set: { away: false } }), only("changed"));

  const solo = new InboxDevice(world, "ada", "solo");
  await solo.open();
  t.after(() => solo.close());
  const soloMe = run(solo, world, solo.orbit.me);
  const soloPi = run(solo, world, solo.orbit.as({ person: "ada", agent: { id: "pi" } }, "agent"));
  const { out: { message: sharedSolo } } = await soloPi(createMessage, { title: "Shared solo report", text: "Public summary." });

  const oldPersonalKey = "message:old-personal-report" as MessageKey;
  await world.finish(solo.orbit.store.commit({
    by: { person: "ada" },
    via: "automatic",
    op: "message.old-import",
    do: [{
      in: messages.id,
      id: oldPersonalKey,
      made: true,
      seen: [],
      old: { from: "personal:message", edition: "personal", place: "delivery/d1.json", sum: "a".repeat(20) },
      set: {
        to: [{ to: "person", person: "ada" }],
        title: "Old personal report",
        said: { text: "Personal summary", names: [] },
        about: [],
        automatic: false,
        asWritten: { to: ["me"], sure: true, late: false, with: [], about: [], read: true },
      },
    }],
  }, undefined, undefined, true));
  assert.equal(solo.orbit.me.get(messages, oldPersonalKey)?.$.private, true);
  assert.equal(solo.orbit.me.get(messages, oldPersonalKey)?.$.made.old?.edition, "personal");

  assert.equal((await soloMe(listWaiting, {})).out.entries.some(e => e.item === oldPersonalKey), false);
  const soloSharedBefore = sharedLogText(solo);
  await soloMe(updateEntries, { entries: [markedAs(oldPersonalKey)], set: { away: true } });
  await soloMe(updateEntries, { entries: [markedAs(oldPersonalKey)], set: { away: false }, private: false });
  await soloMe(updateEntries, { entries: [markedAs(oldPersonalKey)], set: { read: false } });
  assert.equal(sharedLogText(solo), soloSharedBefore, "old personal report marks stay private even when private flag is omitted or false");
  assert.deepEqual(readMarkState(solo.orbit.me, markedAs(oldPersonalKey).entry, "sent", { person: "ada" }, true, true, true), { read: false, away: false, until: null });
  assert.equal((await soloMe(listWaiting, {})).out.entries.some(e => e.item === oldPersonalKey), false);
  await assert.rejects(() => soloMe(updateEntries, { entries: [markedAs(sharedSolo), markedAs(oldPersonalKey)], set: { away: true } }), only("private"));
  await assert.rejects(() => soloPi(updateEntries, { entries: [markedAs(oldPersonalKey)], set: { away: true } }), only("changed"));
});
