import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { detailModule, openItem } from "../../../src/contracts/detail.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { inboxModule, listWaiting, updateEntries } from "../../../src/contracts/inbox.ts";
import {
  createMessage, listMessages, markedAs, messageModule, messages, type Message, type MessageKey,
} from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { files, offer, type Context, type Eye, type Module, type Operation, type Options, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { waitingMessages } from "../../../src/modules/message/waiting.ts";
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

class InboxDevice extends Device {
  readonly vault: VaultFiles;
  constructor(world: World, person = "ada") {
    super(world, allModules, person);
    this.vault = new VaultFiles(() => world.now, () => {});
  }
  override setup(): Setup {
    const base = super.setup();
    return { ...base, services: [...(base.services ?? []), offer(files, this.vault.service)] };
  }
}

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
