import assert from "node:assert/strict";
import { test } from "node:test";
import { accessModule } from "../../../src/contracts/access.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule, listChanges } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import {
  askPeople, confirmCoSender, createMessage, getMessage, listMessages, messageModule, messages, withdrawMessage,
} from "../../../src/contracts/message.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import type { Module, Operation, Options, Setup, Speaker } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice as BaseVaultDevice } from "../document/harness.ts";

const extraModules: readonly Module[] = [
  { of: accessModule, load: () => import("../../../src/modules/access/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
  { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
  { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
];

class WorkspaceDevice extends BaseVaultDevice {
  readonly #kind: "solo" | "team";
  constructor(world: World, kind: "solo" | "team", person: string) {
    super(world, extraModules, person);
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

const missing = (error: unknown) => {
  assert.equal((error as { code?: unknown })?.code, "missing", String(error));
  assert.ok(!JSON.stringify(error).includes("Secret"), String(error));
  return true;
};

test("message.sight: team direct message stays hidden from other people and their agents across detail.list-changes, list and get", { tags: ["message.agent-reads", "access.sight"] }, async t => {
  const world = new World(9201);
  const team = new WorkspaceDevice(world, "team", "gh-alice");
  await team.open();
  t.after(() => team.close());
  const { person, agent } = callers(team, world);
  const alice = person("gh-alice"), bob = person("gh-bob"), carol = person("gh-carol");
  const bobBot = agent("gh-bob", "pi");
  const { out: { message } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-carol" }],
    title: "Secret for Carol",
    text: "Only Carol may read this.",
  });

  await assert.rejects(() => bob(listChanges, { item: message }), missing);
  await assert.rejects(() => bobBot(listChanges, { item: message }), missing);
  assert.equal((await bob(listMessages, {})).out.messages.some(one => one.message === message), false);
  await assert.rejects(() => bob(getMessage, { message }), missing);
  await assert.rejects(() => bobBot(getMessage, { message }), missing);

  for (const read of [alice, carol]) {
    const { changes } = (await read(listChanges, { item: message })).out;
    assert.ok(changes.some(one => one.fields.some(field => field.field === "title" && field.to === "Secret for Carol")));
  }
  assert.equal((await carol(listMessages, {})).out.messages.some(one => one.message === message), true);
  assert.equal((await carol(getMessage, { message })).out.text, "Only Carol may read this.");
});

test("message.sight: in team and solo an agent sees only messages it sent, received or co-sends, also on detail.list-changes", { tags: ["message.agent-reads", "access.sight"] }, async t => {
  const world = new World(9202);
  const team = new WorkspaceDevice(world, "team", "gh-alice");
  await team.open();
  t.after(() => team.close());
  const teamCallers = callers(team, world);
  const alice = teamCallers.person("gh-alice");
  const { out: { message: teamMessage } } = await alice(createMessage, {
    to: [{ to: "agent", person: "gh-alice", agent: "pi" }],
    title: "Secret for Pi",
    text: "Only Pi in the team may read this.",
  });
  const teamPi = teamCallers.agent("gh-alice", "pi"), teamCodex = teamCallers.agent("gh-alice", "codex");
  await assert.rejects(() => teamCodex(listChanges, { item: teamMessage }), missing);
  await assert.rejects(() => teamCodex(getMessage, { message: teamMessage }), missing);
  assert.ok((await teamPi(listChanges, { item: teamMessage })).out.changes.length > 0);
  assert.equal((await teamPi(getMessage, { message: teamMessage })).out.text, "Only Pi in the team may read this.");

  const solo = new WorkspaceDevice(world, "solo", "me");
  await solo.open();
  t.after(() => solo.close());
  const soloCallers = callers(solo, world);
  const me = soloCallers.person("me");
  const { out: { message: soloMessage } } = await me(createMessage, {
    to: [{ to: "agent", person: "me", agent: "pi" }],
    title: "Secret for Pi alone",
    text: "Only Pi alone may read this.",
  });
  const soloPi = soloCallers.agent("me", "pi"), soloScout = soloCallers.agent("me", "scout");
  await assert.rejects(() => soloScout(listChanges, { item: soloMessage }), missing);
  await assert.rejects(() => soloScout(getMessage, { message: soloMessage }), missing);
  assert.ok((await soloPi(listChanges, { item: soloMessage })).out.changes.length > 0);
  assert.equal((await soloPi(getMessage, { message: soloMessage })).out.text, "Only Pi alone may read this.");
  assert.ok((await me(listChanges, { item: soloMessage })).out.changes.length > 0);
});

test("message.sight: sender, recipient, everyone, co-sender, asked reply and addressed agent keep detail.list-changes and message reads", { tags: ["message.agent-reads", "access.sight"] }, async t => {
  const world = new World(9203);
  const team = new WorkspaceDevice(world, "team", "gh-alice");
  await team.open();
  t.after(() => team.close());
  const { person, agent } = callers(team, world);
  const alice = person("gh-alice"), bob = person("gh-bob"), carol = person("gh-carol"), dave = person("gh-dave"), erin = person("gh-erin");
  const bobBot = agent("gh-bob", "pi");

  const { out: { message: direct } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-carol" }],
    with: [{ to: "person", person: "gh-bob" }, { to: "agent", person: "gh-bob", agent: "pi" }],
    askReply: ["gh-dave"],
    title: "Shared notice",
    text: "For the named readers.",
  });
  await bob(confirmCoSender, { message: direct });
  await bobBot(confirmCoSender, { message: direct });
  for (const reader of [alice, carol, bob, bobBot, dave]) {
    const { changes } = (await reader(listChanges, { item: direct })).out;
    assert.ok(changes.some(one => one.fields.some(field => field.to === "Shared notice")));
    assert.equal((await reader(getMessage, { message: direct })).out.message.message, direct);
    assert.equal((await reader(listMessages, {})).out.messages.some(one => one.message === direct), true);
  }

  await alice(askPeople, { message: direct, people: ["gh-erin"] });
  const { changes: askedChanges } = (await erin(listChanges, { item: direct })).out;
  assert.ok(askedChanges.length > 0);
  assert.equal((await erin(getMessage, { message: direct })).out.message.message, direct);
  assert.equal((await erin(listMessages, {})).out.messages.some(one => one.message === direct), true);

  const { out: { message: everyone } } = await alice(createMessage, {
    to: [{ to: "everyone" }],
    title: "To all",
    text: "Everyone reads this.",
  });
  const { changes: everyoneChanges } = (await bob(listChanges, { item: everyone })).out;
  assert.ok(everyoneChanges.length > 0);
  assert.equal((await bob(getMessage, { message: everyone })).out.message.message, everyone);

  const { out: { message: toAgent } } = await alice(createMessage, {
    to: [{ to: "agent", person: "gh-bob", agent: "pi" }],
    title: "For Bob's Pi",
    text: "Addressed agent reads this.",
  });
  const { changes: agentChanges } = (await bobBot(listChanges, { item: toAgent })).out;
  assert.ok(agentChanges.length > 0);
  assert.equal((await bobBot(getMessage, { message: toAgent })).out.message.message, toAgent);
});

test("message.sight: a withdrawn direct message stays hidden from non-recipients on detail.list-changes", { tags: ["message.agent-reads", "message.withdraw", "access.sight"] }, async t => {
  const world = new World(9204);
  const team = new WorkspaceDevice(world, "team", "gh-alice");
  await team.open();
  t.after(() => team.close());
  const { person, agent } = callers(team, world);
  const alice = person("gh-alice"), bob = person("gh-bob"), carol = person("gh-carol");
  const bobBot = agent("gh-bob", "pi");
  const { out: { message } } = await alice(createMessage, {
    to: [{ to: "person", person: "gh-carol" }],
    title: "Secret then withdrawn",
    text: "Never for Bob.",
  });
  const row = team.orbit.me.get(messages, message)!;
  await alice(withdrawMessage, { message }, { expect: row.$.revision });

  await assert.rejects(() => bob(listChanges, { item: message }), missing);
  await assert.rejects(() => bobBot(listChanges, { item: message }), missing);
  assert.ok((await carol(listChanges, { item: message })).out.changes.length > 0);
});
