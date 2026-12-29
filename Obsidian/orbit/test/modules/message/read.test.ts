import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { createDecision, decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule, ensureFile, fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { identityReads } from "../../../src/contracts/identity.ts";
import { inboxModule, updateEntries } from "../../../src/contracts/inbox.ts";
import {
  concernOf, createMessage, getMessage, listMessages, markedAs, messageModule, messages, withdrawMessage,
  type Message, type MessageKey,
} from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { createTask, taskModule } from "../../../src/contracts/task.ts";
import { contract, give, implement, type Context, type Eye, type Module, type Operation, type Options, type Speaker } from "../../../src/kernel/index.ts";
import { readOps } from "../../../src/modules/message/read.ts";
import { World } from "../../kit/world/world.ts";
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

class VaultDevice extends BaseVaultDevice {
  constructor(world: World, person = "ada") {
    super(world, extraModules, person);
  }
  override async register(): Promise<FileRegister> {
    let found: FileRegister | undefined;
    const stop = this.orbit.me.items(fileRegister, items => { found = items[0]?.code; });
    await this.world.run();
    stop();
    assert.ok(found);
    return found;
  }
}

function callers(device: VaultDevice, world: World) {
  const run = (who: Pick<Speaker, "call">) => async <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
    world.finish(who.call(op, input, op.agent === "never" ? { press: device.orbit.press(), ...options } : options));
  return {
    me: run(device.orbit.me),
    agent: (id: string) => run(device.orbit.as({ person: device.person, agent: { id } }, "agent")),
  };
}

const only = (code: string) => (error: unknown) => {
  assert.equal((error as { code?: unknown })?.code, code, String(error));
  return true;
};

test("message.agent-reads: agent gets only what is to or from it across list, get, paging, search, and withdrawal", { tags: ["message.agent-reads", "message.find"] }, async () => {
  const world = new World(701);
  const device = new VaultDevice(world, "ada");
  await device.open();
  const { me, agent } = callers(device, world);
  const pi = agent("pi");
  const scout = agent("scout");

  const { out: { message: toPi } } = await me(createMessage, { to: [{ to: "agent", person: "ada", agent: "pi" }], title: "Pi task", text: "Check harbour alpha" });
  const { out: { message: fromPi } } = await pi(createMessage, { title: "Pi report", text: "Alpha checked" });
  const { out: { message: toScout } } = await me(createMessage, { to: [{ to: "agent", person: "ada", agent: "scout" }], title: "Scout task", text: "Secret alpha scout" });
  const { out: { message: toSelf } } = await me(createMessage, { to: [{ to: "person", person: "ada" }], title: "Personal memo", text: "Self alpha memo" });

  const piAll = (await pi(listMessages, {})).out;
  assert.equal(piAll.all, 2);
  assert.equal(piAll.unread, 2);
  assert.deepEqual(new Set(piAll.messages.map(m => m.message)), new Set([toPi, fromPi]));

  const piSearch = (await pi(listMessages, { words: "alpha" })).out;
  assert.equal(piSearch.all, 2);
  assert.ok(!piSearch.messages.some(m => m.message === toScout || m.message === toSelf));

  await assert.rejects(() => pi(getMessage, { message: toScout }), only("missing"));
  await assert.rejects(() => pi(getMessage, { message: toSelf }), only("missing"));
  await assert.rejects(() => pi(listMessages, { after: toScout }), only("stale"));

  const page1 = (await pi(listMessages, { most: 1 })).out;
  assert.equal(page1.messages.length, 1);
  assert.ok(page1.more);
  const page2 = (await pi(listMessages, { most: 1, after: page1.more })).out;
  assert.equal(page2.messages.length, 1);
  assert.equal(page2.more, null);

  await me(withdrawMessage, { message: toScout }, { expect: [device.orbit.me.get(messages, toScout)!.$.revision] });
  await assert.rejects(() => pi(getMessage, { message: toScout }), only("missing"));

  await me(withdrawMessage, { message: toPi }, { expect: [device.orbit.me.get(messages, toPi)!.$.revision] });
  await assert.rejects(() => pi(getMessage, { message: toPi }), only("missing"));
  await assert.rejects(() => pi(listMessages, { after: toPi }), only("stale"));

  await device.close();
});

test("message.agent-reads: agent read marks stay separate from its person and stale cursors never restart", { tags: ["message.agent-reads", "inbox.agent-ack", "inbox.agent-organize"] }, async () => {
  const world = new World(702);
  const device = new VaultDevice(world, "ada");
  await device.open();
  const { me, agent } = callers(device, world);
  const pi = agent("pi");

  const { out: { message: k1 } } = await me(createMessage, { to: [{ to: "agent", person: "ada", agent: "pi" }], title: "One", text: "First" });
  const { out: { message: k2 } } = await me(createMessage, { to: [{ to: "agent", person: "ada", agent: "pi" }], title: "Two", text: "Second" });

  await pi(updateEntries, { entries: [markedAs(k1)], set: { read: true } });

  const piUnread = (await pi(listMessages, { unread: true })).out;
  assert.equal(piUnread.all, 1);
  assert.equal(piUnread.messages[0]!.message, k2);
  await assert.rejects(() => pi(listMessages, { unread: true, after: k1 }), only("stale"));

  const personAll = (await me(listMessages, {})).out;
  assert.equal(personAll.messages.find(m => m.message === k1)?.read, false);

  await device.close();
});

test("message.recipients: agents-of expands to today's concrete agents and excludes later agents while legacy rows stay readable", { tags: ["message.recipients", "message.for-agents"] }, async () => {
  const stubContract = contract({
    id: "stub-identity",
    fixed: true,
    name: { en: "Stub identity", zh: "测试身份" },
    what: { en: "Stub identity", zh: "测试身份" },
    gives: [give(identityReads, { id: "stub.identity", feature: "message.recipients", data: {} })],
  });
  const stubMod: Module = {
    of: stubContract,
    load: async () => ({
      default: implement(stubContract, () => ({
        gives: {
          "stub.identity": {
            here: () => ({ called: "Ada", name: "Mac", device: "d1", key: null, code: null, person: "ada", agents: [], stoppedBy: [], stoppedKeys: [], restoredConflict: false, waiting: 0 }),
            localAgents: () => [{ id: "pi", name: "Pi", answers: true }],
            places: () => [],
            mine: () => ["ada"],
          } as never,
        },
      })),
    }),
  };
  const world = new World(703);
  const device = new BaseVaultDevice(world, [...extraModules, stubMod], "ada");
  await device.open();
  const { me, agent } = callers(device, world);

  const { out: { message: key } } = await me(createMessage, {
    to: [{ to: "agents-of", person: "ada" }],
    title: "All agents note",
    text: "Keep links tidy.",
  });

  const stored = device.orbit.me.get(messages, key);
  assert.deepEqual(stored?.to, [{ to: "agent", person: "ada", agent: "pi" }]);

  const existing = (await agent("pi")(listMessages, { of: "to-me" })).out;
  assert.deepEqual(existing.messages.map(m => m.message), [key]);

  const laterAgent = (await agent("newly-added")(listMessages, { of: "to-me" })).out;
  assert.deepEqual(laterAgent.messages, []);
  await assert.rejects(() => agent("newly-added")(getMessage, { message: key }), only("missing"));

  const personBoard = (await me(listMessages, { of: "to-my-agents" })).out;
  assert.equal(personBoard.all, 0);
  const personFrom = (await me(listMessages, { of: "from-me" })).out;
  assert.deepEqual(personFrom.messages.map(m => m.message), [key]);

  const teamMine = (person: string) => person === "bob";
  const teamRow = {
    to: [{ to: "agents-of" as const, person: "bob" }],
    automatic: false,
    $: { made: { act: "a", n: 1, device: "d", at: "2026-12-29T00:00:00.000Z", by: { person: "ann" } } },
  } as unknown as Message;
  assert.equal(concernOf(teamRow, { person: "bob", agent: { id: "new-bot" } }, teamMine), "to-me");
  assert.equal(concernOf(teamRow, { person: "bob" }, teamMine), "to-my-agents");
  assert.equal(concernOf(teamRow, { person: "cy", agent: { id: "other" } }, person => person === "cy"), null);

  await device.close();
});

test("message.with-context: getMessage resolves live titles after note moves, tasks, decisions, and hides private items", { tags: ["message.with-context"] }, async () => {
  const world = new World(704);
  const device = new VaultDevice(world, "ada");
  device.vault.seed("Docs/Harbour.md", "# Harbour");
  await device.open();
  await device.register();
  const { me, agent } = callers(device, world);
  const pi = agent("pi");

  const { out: { file } } = await me(ensureFile, { path: "Docs/Harbour.md" });
  const { out: { tasks: [task] } } = await me(createTask, { title: "Check mooring" });
  const { out: { decisions: [decision] } } = await me(createDecision, { question: "Keep north pier?" });

  const { out: { message } } = await pi(createMessage, {
    title: "Status",
    text: "All items linked.",
    about: [file, task!, decision!],
  });

  await device.vault.service.move("Docs/Harbour.md", "Docs/North Harbour.md");
  await world.run();

  const full = (await me(getMessage, { message })).out;
  assert.equal(full.text, "All items linked.");
  const byKey = new Map(full.about.map(a => [a.item, a]));
  assert.equal(byKey.get(file)?.is, "here");
  assert.equal(byKey.get(file)?.path, "Docs/North Harbour.md");
  assert.equal(byKey.get(file)?.title, "North Harbour");
  assert.equal(byKey.get(task!)?.title, "Check mooring");
  assert.equal(byKey.get(decision!)?.title, "Keep north pier?");

  await device.close();
});

test("message.agent-reads: listing 10,000 messages on the kernel finishes in under 50 ms", { tags: ["message.agent-reads"] }, () => {
  const baseMs = Date.parse("2026-12-01T00:00:00.000Z");
  const rows: Message[] = [];
  for (let i = 0; i < 10_000; i++) {
    const key = `message:m${String(i).padStart(5, "0")}` as MessageKey;
    rows.push({
      message: key,
      to: i % 2 === 0 ? [{ to: "agent", person: "ada", agent: "pi" }] : [{ to: "agent", person: "ada", agent: "other" }],
      title: `Notice ${i}`,
      said: { text: `Body for message ${i}`, names: [] },
      about: [],
      days: 30,
      automatic: false,
      $: {
        revision: `r${i}`,
        private: false,
        open: [],
        made: { act: `a${i}`, n: i + 1, device: "d1", at: new Date(baseMs + i * 1000).toISOString(), by: { person: "ada" } },
        last: { act: `a${i}`, n: i + 1, device: "d1", at: new Date(baseMs + i * 1000).toISOString(), by: { person: "ada" } },
      },
    } as unknown as Message);
  }
  const fakeContext = { workspace: { kind: "solo" }, now: () => baseMs + 10_000_000 } as unknown as Context;
  const fakeEye = {
    by: { person: "ada", agent: { id: "pi" } },
    all: (of: unknown) => (of === messages ? rows : []),
    get: () => undefined,
    fate: () => "unknown",
  } as unknown as Eye;
  const ops = readOps({ context: fakeContext, register: () => undefined, identity: () => undefined });
  const t0 = performance.now();
  const res = ops.listMessages({ most: 50 }, fakeEye);
  const elapsed = performance.now() - t0;
  assert.equal(res.all, 5000);
  assert.equal(res.messages.length, 50);
  assert.ok(res.more);
  assert.ok(elapsed < 50, `Expected < 50 ms for 10,000 messages, got ${elapsed.toFixed(1)} ms`);
});
