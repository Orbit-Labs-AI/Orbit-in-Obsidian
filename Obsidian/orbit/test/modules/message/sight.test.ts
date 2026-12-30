import assert from "node:assert/strict";
import { test } from "node:test";
import { accessModule } from "../../../src/contracts/access.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { decisionModule } from "../../../src/contracts/decision.ts";
import { detailModule, listChanges } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import {
  ackOf, acknowledgeMessage, acknowledgements, askPeople, coSenderConfirmOf, coSenderConfirms, coSenderKey, confirmCoSender, createMessage, endWaiting,
  getMessage, listMessages, messageModule, messages, oldMessageWriter, replyWaits, waitOf, withdrawMessage, type MessageKey,
} from "../../../src/contracts/message.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, give, implement, undo, type AnyCollection, type By, type Key, type Module, type Operation, type Options, type Setup, type Speaker, type Stay } from "../../../src/kernel/index.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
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
  constructor(world: World, kind: "solo" | "team", person: string) {
    super(world, [...extraModules, provenIdentity], person);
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

interface CompanionTarget {
  readonly of: AnyCollection;
  readonly keyField: string;
  readonly rows: readonly { readonly id: string; readonly act: string }[];
}

function targetKeys(view: Stay, target: CompanionTarget): string[] {
  return [...view.all(target.of)]
    .map(row => (row as unknown as Record<string, unknown>)[target.keyField])
    .filter((id): id is string => typeof id === 'string' && target.rows.some(row => row.id === id))
    .sort();
}

async function seedCompanion(
  world: World,
  device: WorkspaceDevice,
  of: AnyCollection,
  id: string,
  values: Record<string, unknown>,
  gone = false,
): Promise<string> {
  await world.finish(device.orbit.store.load(of));
  const table = device.orbit.store.table(of);
  const change = gone ? table.change(id, { $gone: true }) : table.change(id, values, true);
  const privateOnly = device.orbit.store.privateRecord(id) || (typeof values.message === 'string' && device.orbit.store.privateRecord(values.message));
  const act = await world.finish(device.orbit.store.commit({ by: device.orbit.me.by, via: 'window', op: 'message.sight.seed', do: [change] }, undefined, undefined, privateOnly));
  await world.finish(device.orbit.still());
  return act.act;
}

async function assertViewerSight(
  world: World,
  device: WorkspaceDevice,
  by: By,
  label: string,
  message: MessageKey,
  expectations: { readonly messageGet: boolean; readonly messageListChanges: boolean; readonly companion: boolean },
  targets: readonly CompanionTarget[],
): Promise<void> {
  const stop = new AbortController();
  const liveStops: (() => void)[] = [];
  try {
    const view = device.orbit.stay(device.orbit.as(by, by.agent ? 'agent' : 'window'), stop.signal);
    const tag = label + ' (' + JSON.stringify(by) + ') on ' + message;
    assert.equal(view.get(messages, message) !== undefined, expectations.messageGet, tag + ': message.get');
    if (expectations.messageListChanges) {
      assert.ok((await world.finish(view.call(listChanges, { item: message }))).out.changes.length > 0, tag + ': listChanges on message');
    } else {
      await assert.rejects(() => world.finish(view.call(listChanges, { item: message })), missing, tag + ': listChanges on message must refuse');
    }
    for (const target of targets) {
      const expectedKeys = expectations.companion ? target.rows.map(row => row.id).sort() : [];
      assert.deepEqual(targetKeys(view, target), expectedKeys, tag + ': ' + target.of.id + ' all leaked or hid rows');
      for (const row of target.rows) {
        const at = tag + ' ' + target.of.id + ' ' + row.id;
        assert.equal(view.get(target.of, row.id) !== undefined, expectations.companion, at + ': get');
        assert.equal(view.fate(target.of, row.id), expectations.companion ? 'here' : 'unknown', at + ': fate');
        assert.equal(view.wrote(target.of, row.id, 'message') !== null, expectations.companion, at + ': wrote');
        assert.equal((await world.finish(view.asOf(target.of, row.id, row.act))) !== undefined, expectations.companion, at + ': asOf');
        const { acts } = await world.finish(view.past({ records: [row.id], most: 50 }));
        assert.equal(acts.length > 0, expectations.companion, at + ': past leaked or hid history');
        for (const { act } of acts) {
          assert.ok(act.do.every(c => c.in !== target.of.id || c.id === row.id), at + ': past returned another record');
        }
        await assert.rejects(() => world.finish(view.call(listChanges, { item: row.id as Key })), missing, at + ': listChanges on row key');

        const liveSeen: string[][] = [];
        liveStops.push(view.live(target.of, {}, rows => {
          liveSeen.push(rows.map(one => String((one as unknown as Record<string, unknown>)[target.keyField])).filter(id => target.rows.some(r => r.id === id)).sort());
        }));
        await world.finish(device.orbit.still());
        assert.deepEqual(liveSeen.at(-1) ?? [], expectedKeys, at + ': live list mismatch');
      }
      if (!expectations.companion) {
        const { acts } = await world.finish(view.past({ most: 100 }));
        const hiddenIds = new Set(target.rows.map(row => row.id));
        for (const { act } of acts) {
          assert.ok(act.do.every(change => !hiddenIds.has(change.id)), tag + ': unfiltered past leaked companion change on ' + target.of.id);
        }
      }
    }
  } finally {
    for (const stopLive of liveStops) stopLive();
    stop.abort();
  }
}

test("message.sight: companion collections follow parent message sight for all people and agents and survive withdraw/undo", { tags: ["message.agent-reads", "access.sight", "message.co-senders", "message.got-it", "message.ask-people"] }, async t => {
  const world = new World(9210);
  const team = new WorkspaceDevice(world, 'team', 'gh-alice');
  await team.open();
  t.after(() => team.close());
  const { person, agent } = callers(team, world);
  const alice = person('gh-alice'), bob = person('gh-bob'), carol = person('gh-carol'), dave = person('gh-dave'), frank = person('gh-frank');
  const bobBot = agent('gh-bob', 'pi');

  const direct = (await alice(createMessage, {
    to: [{ to: 'person', person: 'gh-carol' }, { to: 'agent', person: 'gh-carol', agent: 'pi' }],
    with: [{ to: 'person', person: 'gh-bob' }, { to: 'agent', person: 'gh-bob', agent: 'pi' }],
    askReply: ['gh-dave'],
    title: 'Harbour rollout plan',
    text: 'Named readers only for the harbour rollout.',
  })).out.message;
  const c1 = await bob(confirmCoSender, { message: direct });
  const c2 = await bobBot(confirmCoSender, { message: direct });
  const a1 = await carol(acknowledgeMessage, { message: direct });
  const a2 = await dave(acknowledgeMessage, { message: direct });
  const wAsk = await alice(askPeople, { message: direct, people: ['gh-erin'] });
  const wDave = await dave(endWaiting, { message: direct });

  const pub = (await alice(createMessage, {
    to: [{ to: 'everyone' }], with: [{ to: 'person', person: 'gh-frank' }], askReply: ['gh-frank'],
    title: 'Team picnic', text: 'All members welcome.',
  })).out.message;
  await frank(confirmCoSender, { message: pub });
  await frank(acknowledgeMessage, { message: pub });

  const confirmRow = (sender: Parameters<typeof coSenderKey>[0]) => coSenderConfirmOf(direct, coSenderKey(sender));
  const targets: CompanionTarget[] = [
    {
      of: coSenderConfirms, keyField: 'confirm',
      rows: [
        { id: confirmRow({ to: 'person', person: 'gh-bob' }), act: c1.act! },
        { id: confirmRow({ to: 'agent', person: 'gh-bob', agent: 'pi' }), act: c2.act! },
      ],
    },
    {
      of: acknowledgements, keyField: 'ack',
      rows: [
        { id: ackOf(direct, 'gh-carol'), act: a1.act! },
        { id: ackOf(direct, 'gh-dave'), act: a2.act! },
      ],
    },
    {
      of: replyWaits, keyField: 'wait',
      rows: [
        { id: waitOf(direct, 'gh-dave'), act: wDave.act! },
        { id: waitOf(direct, 'gh-erin'), act: wAsk.act! },
      ],
    },
  ];

  const viewers: readonly { label: string; by: By; sees: boolean }[] = [
    { label: 'sender person', by: { person: 'gh-alice' }, sees: true },
    { label: 'recipient person', by: { person: 'gh-carol' }, sees: true },
    { label: 'addressed agent', by: { person: 'gh-carol', agent: { id: 'pi' } }, sees: true },
    { label: 'unaddressed agent of recipient', by: { person: 'gh-carol', agent: { id: 'scout' } }, sees: false },
    { label: 'co-sender person', by: { person: 'gh-bob' }, sees: true },
    { label: 'co-sender agent', by: { person: 'gh-bob', agent: { id: 'pi' } }, sees: true },
    { label: 'asked-to-reply person', by: { person: 'gh-dave' }, sees: true },
    { label: 'agent of asked-to-reply person', by: { person: 'gh-dave', agent: { id: 'pi' } }, sees: false },
    { label: 'person asked later via replyWaits', by: { person: 'gh-erin' }, sees: true },
    { label: 'agent of person asked later', by: { person: 'gh-erin', agent: { id: 'pi' } }, sees: false },
    { label: 'non-recipient teammate', by: { person: 'gh-frank' }, sees: false },
    { label: 'agent of non-recipient', by: { person: 'gh-frank', agent: { id: 'pi' } }, sees: false },
  ];

  for (const v of viewers) {
    await assertViewerSight(world, team, v.by, v.label, direct, { messageGet: v.sees, messageListChanges: v.sees, companion: v.sees }, targets);
  }
  const frankStop = new AbortController();
  const frankView = team.orbit.stay(team.orbit.as({ person: 'gh-frank' }, 'window'), frankStop.signal);
  for (const target of targets) assert.ok([...frankView.all(target.of)].length > 0, target.of.id + ' has other visible rows so all-filtering is non-vacuous');
  frankStop.abort();

  const rev = team.orbit.me.get(messages, direct)!.$.revision;
  const withdrew = await alice(withdrawMessage, { message: direct }, { expect: rev });
  assert.equal(team.orbit.me.fate(messages, direct), 'deleted');
  for (const v of viewers) {
    await assertViewerSight(world, team, v.by, v.label + ' after withdraw', direct, { messageGet: false, messageListChanges: v.sees, companion: false }, targets);
  }

  await alice(undo, { act: withdrew.act! }, { press: team.orbit.press() });
  await world.finish(team.orbit.still());
  assert.ok(team.orbit.me.get(messages, direct), 'undo restores the withdrawn message');
  for (const v of viewers) {
    await assertViewerSight(world, team, v.by, v.label + ' after undo', direct, { messageGet: v.sees, messageListChanges: v.sees, companion: v.sees }, targets);
  }
});

test("message.sight: solo companion records never widen to unaddressed solo agents", { tags: ["message.agent-reads", "access.sight"] }, async t => {
  const world = new World(9211);
  const solo = new WorkspaceDevice(world, 'solo', 'me');
  await solo.open();
  t.after(() => solo.close());
  const { person, agent } = callers(solo, world);
  const me = person('me'), pi = agent('me', 'pi');
  const at = '2026-12-30T10:00:00.000Z';

  const toPi = (await me(createMessage, {
    to: [{ to: 'agent', person: 'me', agent: 'pi' }], title: 'Inspect Pi', text: 'Only Pi should see this note.',
  })).out.message;
  const fromPi = (await pi(createMessage, { title: 'Pi report', text: 'Pi wrote this to me.' })).out.message;

  const targetsFor = async (m: MessageKey): Promise<CompanionTarget[]> => [
    {
      of: coSenderConfirms, keyField: 'confirm',
      rows: [{ id: coSenderConfirmOf(m, 'agent:me:pi'), act: await seedCompanion(world, solo, coSenderConfirms, coSenderConfirmOf(m, 'agent:me:pi'), { message: m, sender: { to: 'agent', person: 'me', agent: 'pi' }, confirmed: true, at }) }],
    },
    {
      of: acknowledgements, keyField: 'ack',
      rows: [{ id: ackOf(m, 'me'), act: await seedCompanion(world, solo, acknowledgements, ackOf(m, 'me'), { message: m, person: 'me', at }) }],
    },
    {
      of: replyWaits, keyField: 'wait',
      rows: [{ id: waitOf(m, 'me'), act: await seedCompanion(world, solo, replyWaits, waitOf(m, 'me'), { message: m, person: 'me', status: 'waiting', endedBy: null, at }) }],
    },
  ];

  const toPiTargets = await targetsFor(toPi);
  const fromPiTargets = await targetsFor(fromPi);
  const soloViewers: readonly { label: string; by: By }[] = [
    { label: 'solo person', by: { person: 'me' } },
    { label: 'addressed solo agent pi', by: { person: 'me', agent: { id: 'pi' } } },
    { label: 'unaddressed solo agent scout', by: { person: 'me', agent: { id: 'scout' } } },
  ];

  for (const v of soloViewers) {
    const seesToPi = v.by.agent ? v.by.agent.id === 'pi' : true;
    await assertViewerSight(world, solo, v.by, v.label, toPi, { messageGet: seesToPi, messageListChanges: seesToPi, companion: seesToPi }, toPiTargets);
    await assertViewerSight(world, solo, v.by, v.label, fromPi, { messageGet: seesToPi, messageListChanges: seesToPi, companion: seesToPi }, fromPiTargets);
  }

  const goneAck = ackOf(toPi, 'gh-removed');
  await seedCompanion(world, solo, acknowledgements, goneAck, { message: toPi, person: 'gh-removed', at });
  await seedCompanion(world, solo, acknowledgements, goneAck, {}, true);
  for (const [label, by, fate] of [
    ['solo person', { person: 'me' } as By, 'deleted'],
    ['addressed solo agent pi', { person: 'me', agent: { id: 'pi' } } as By, 'deleted'],
    ['unaddressed solo agent scout', { person: 'me', agent: { id: 'scout' } } as By, 'unknown'],
  ] as const) {
    const stop = new AbortController();
    const view = solo.orbit.stay(solo.orbit.as(by, by.agent ? 'agent' : 'window'), stop.signal);
    assert.equal(view.get(acknowledgements, goneAck), undefined, label + ': get on deleted row');
    assert.equal(view.fate(acknowledgements, goneAck), fate, label + ': fate on deleted row');
    const { acts } = await world.finish(view.past({ records: [goneAck], most: 20 }));
    assert.equal(acts.length > 0, fate === 'deleted', label + ': past on deleted row');
    stop.abort();
  }
});

test("message.sight: legacy imported messages keep companion records on the legacy audience without recursion", { tags: ["message.old-messages", "access.sight"] }, async t => {
  const world = new World(9212);
  const team = new WorkspaceDevice(world, 'team', 'gh-alice');
  await team.open();
  team.orbit.setRole('maintainer');
  t.after(() => team.close());
  const { person } = callers(team, world);
  const alice = person('gh-alice');
  const at = '2026-09-10T09:00:00.000Z';

  const teamLegacy = 'message:94000000-0000-4000-8000-0000000000a1' as MessageKey;
  await alice(oldMessageWriter.team, {
    key: teamLegacy, private: false,
    record: {
      from: 'team:message', edition: 'team', place: 'Collaboration/records/notices/2026-09/a1.json',
      by: { person: 'gh-linwei' }, at, made: { by: { person: 'gh-linwei' }, at },
      values: {
        to: [{ to: 'person', person: 'gh-carol' }], title: 'Old harbour notice', said: { text: 'Historical words', names: [] }, automatic: false, about: [],
        asWritten: { to: ['chenmo'], sure: true, late: false, with: [], about: [], read: false },
      },
    },
  });

  const solo = new WorkspaceDevice(world, 'solo', 'me');
  await solo.open();
  t.after(() => solo.close());
  const soloMe = callers(solo, world).person('me');
  const soloLegacy = 'message:94000000-0000-4000-8000-0000000000b1' as MessageKey;
  await soloMe(oldMessageWriter.solo, {
    key: soloLegacy, private: true,
    record: {
      from: 'personal:message', edition: 'personal', place: 'Personal/notices/2026-09/b1.json',
      by: { person: 'me' }, at,
      values: {
        to: [], title: 'Old personal report', said: { text: 'Personal history', names: [] }, automatic: false, about: [],
        asWritten: { to: [], sure: true, late: false, with: [], about: [] },
      },
    },
  });

  const targetsFor = async (device: WorkspaceDevice, m: MessageKey, personId: string): Promise<CompanionTarget[]> => [
    {
      of: coSenderConfirms, keyField: 'confirm',
      rows: [{ id: coSenderConfirmOf(m, 'person:' + personId), act: await seedCompanion(world, device, coSenderConfirms, coSenderConfirmOf(m, 'person:' + personId), { message: m, sender: { to: 'person', person: personId }, confirmed: true, at }) }],
    },
    {
      of: acknowledgements, keyField: 'ack',
      rows: [{ id: ackOf(m, personId), act: await seedCompanion(world, device, acknowledgements, ackOf(m, personId), { message: m, person: personId, at }) }],
    },
    {
      of: replyWaits, keyField: 'wait',
      rows: [{ id: waitOf(m, personId), act: await seedCompanion(world, device, replyWaits, waitOf(m, personId), { message: m, person: personId, status: 'waiting', endedBy: null, at }) }],
    },
  ];

  const teamTargets = await targetsFor(team, teamLegacy, 'gh-carol');
  for (const [label, by, sees] of [
    ['legacy recipient person', { person: 'gh-carol' } as By, true],
    ['legacy non-recipient on device', { person: 'gh-alice' } as By, false],
    ['legacy non-recipient teammate', { person: 'gh-bob' } as By, false],
    ['legacy recipient agent', { person: 'gh-carol', agent: { id: 'pi' } } as By, false],
  ] as const) {
    await assertViewerSight(world, team, by, label, teamLegacy, { messageGet: sees, messageListChanges: sees, companion: sees }, teamTargets);
  }

  const soloTargets = await targetsFor(solo, soloLegacy, 'me');
  for (const [label, by, sees] of [
    ['solo personal legacy owner', { person: 'me' } as By, true],
    ['solo personal legacy agent pi', { person: 'me', agent: { id: 'pi' } } as By, false],
    ['solo personal legacy other agent', { person: 'me', agent: { id: 'scout' } } as By, false],
  ] as const) {
    await assertViewerSight(world, solo, by, label, soloLegacy, { messageGet: sees, messageListChanges: sees, companion: sees }, soloTargets);
  }
});
