import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { chats, createQuestion, readingOf, readings } from "../../../src/contracts/alphaino.ts";
import { checkSources, packer, type Handle, type Packer } from "../../../src/contracts/context.ts";
import { createEntry, entries, goesAlong, lendEntries, listFitting, mostAlong, updateEntry } from "../../../src/contracts/memory.ts";
import { agentEntry, contract, implement, updateSettings, type AgentEntry } from "../../../src/kernel/index.ts";
import { questionFor, sentOf } from "../../../src/shared/agent/question.ts";
import { about, harbour } from "../alphaino/harbour.ts";
import { memory } from "../memory/fixture.ts";
import { makeAsk, openHarness } from "./harness.ts";

const words = "Summarize the decisions and cite each memory.";
const hidden = { details: "HIDDEN_DETAILS", sources: [{ at: "https://example.org", title: "SECRET_TITLE", words: "PRIVATE_QUOTE" }] };

async function chat(t: TestContext) {
  const lab = await harbour([memory]), { me } = lab.orbit;
  t.after(() => lab.device.close());
  await lab.soon(lab.orbit.part("memory").start());
  const draft = async (chosen: Handle[]) => {
    const { turn } = (await lab.soon(me.call(createQuestion, { words, about: chosen }))).out;
    return lab.request({ key: turn, words, about: [about(turn), ...chosen] });
  };
  return { lab, me, draft };
}

test("a private summary cites chosen memories in order, without details, quotes or duplicate ranked entries", { tags: ["context.pack", "memory.along", "alphaino.answer-sources"] }, async t => {
  const { lab, me, draft } = await chat(t);
  const first = (await lab.soon(me.call(createEntry, { text: "Atlas prints in June.", ...hidden }))).out.entry;
  const second = (await lab.soon(me.call(createEntry, { text: "Ada handles printing.", always: true }))).out.entry;
  await lab.soon(me.call(createEntry, { text: "UNSELECTED", always: true }));
  const request = await draft([about(first, "chosen"), about(second, "chosen")]);
  lab.door.play = sent => { sent.say("In June ⟦1⟧, by Ada ⟦2⟧."); sent.end(); };
  await lab.send(request);
  await lab.ends(request);
  const body = lab.door.sent[0]!.event.body;
  assert.match(body, /Atlas prints in June.*Ada handles printing/s);
  assert.doesNotMatch(body, /HIDDEN_DETAILS|PRIVATE_QUOTE|SECRET_TITLE|UNSELECTED/);
  const read = me.get(readings, readingOf(request.ask.request))!;
  assert.deepEqual(read.sources.map(s => [s.address, s.private, s.cited]), [[first, true, true], [second, true, true]]);
  assert.equal(read.left, 0);
  const checked = await lab.soon(me.call(checkSources, { sources: read.sources.map(({ address, revision }) => ({ address, revision })) }));
  assert.deepEqual(checked.out.sources.map(s => s.state), ["same", "same"]);
});

test("a private summary follow-up cites the chat's pinned memory without accepting unsaved selections", { tags: ["context.pack", "context.privacy", "alphaino.answer-sources"] }, async t => {
  const { lab, me } = await chat(t);
  const { entry } = (await lab.soon(me.call(createEntry, { text: "Atlas prints in June.", ...hidden }))).out;
  const pinned = about(entry, "chosen");
  const first = (await lab.soon(me.call(createQuestion, { words, about: [pinned] }))).out;
  const initial = await lab.send(lab.request({ key: first.turn, words, about: [about(first.turn), pinned] }));
  await lab.ends(initial);

  const followUp = "When does printing start?";
  const { turn } = (await lab.soon(me.call(createQuestion, { chat: first.chat, words: followUp, about: [] }))).out;
  const saved = me.get(chats, first.chat)!.about!;
  const extra = (await lab.soon(me.call(createEntry, { text: "UNSELECTED" }))).out.entry;
  const forged = lab.request({ key: "unsaved", words: followUp, about: [about(turn), ...saved, about(extra, "chosen")] });
  assert.ok("cannot" in await lab.soon(lab.port().offer(forged)));

  lab.door.play = sent => { sent.say("In June ⟦1⟧."); sent.end(); };
  const next = await lab.send(lab.request({ key: turn, words: followUp, about: [about(turn), ...saved] }));
  await lab.ends(next);
  const body = lab.door.sent[1]!.event.body;
  assert.match(body, /Atlas prints in June/);
  assert.doesNotMatch(body, /UNSELECTED|HIDDEN_DETAILS|PRIVATE_QUOTE|SECRET_TITLE/);
  const read = me.get(readings, readingOf(next.ask.request))!;
  assert.deepEqual(read.sources.map(s => [s.address, s.private, s.cited]), [[entry, true, true]]);
  assert.equal(read.left, 0);
});

test("a shared question never includes a chosen private memory, even if ranked first, or its private source", { tags: ["context.privacy", "memory.along"] }, async t => {
  const env = await openHarness({ workspace: "team", shared: true, privacy: { git: async () => "excluded" }, extra: [memory] });
  t.after(env.close);
  const { entry } = (await env.call(createEntry, { text: "PRIVATE_MEMORY", always: true, ...hidden })).out;
  const file = await env.addNote("Public.md", "Public text.");
  for (const asker of ["me", "colleague"]) {
    const ask = makeAsk(words, [about(file), about(entry, "chosen")], { asker, toPerson: "me" });
    const packet = await env.pack(ask);
    assert.ok(packet.sources.some(source => source.address === file));
    assert.deepEqual(packet.omitted.map(o => [o.kind, o.why]), [["memory", "not-allowed"]]);
    const prompt = questionFor(ask, packet, { who: "Assistant", digest: () => "mark" });
    assert.doesNotMatch(prompt + JSON.stringify(sentOf(packet)), /PRIVATE_MEMORY|HIDDEN_DETAILS|PRIVATE_QUOTE|SECRET_TITLE/);
    assert.ok(!prompt.includes(entry));
  }
});

test("a shared agent checking memory sources cannot distinguish hidden from absent entries or read private titles", { tags: ["context.freshness", "context.privacy"] }, async t => {
  const agent = contract({ id: "agent", uses: [agentEntry] });
  let runs!: AgentEntry;
  let classified: string | undefined, restricted: string | undefined;
  const env = await openHarness({
    workspace: "team", privacy: { git: async () => "excluded" },
    classify: key => key === classified ? "private" : "shared",
    guard: { may: () => ({ yes: true }), sees: (by, _of, id) => !by.agent || id !== restricted },
    extra: [memory, { of: agent, load: async () => ({ default: implement(agent, context => {
      runs = context.use(agentEntry);
      return {};
    }) }) }],
  });
  t.after(env.close);
  const from = env.orbit.me;
  const secret = (await env.call(createEntry, { text: "Private decision" })).out.entry;
  const lent = (await env.call(createEntry, { text: "Private but lent", about: ["Bindery"], always: true, ...hidden })).out.entry;
  await env.call(lendEntries, { entries: [lent], lent: true }, { expect: [from.get(entries, lent)!.$.revision], press: env.orbit.press() });
  classified = (await env.call(createEntry, { text: "Classified decision", shared: true })).out.entry;
  restricted = (await env.call(createEntry, { text: "Restricted decision", shared: true })).out.entry;
  const visible = (await env.call(createEntry, { text: "Public decision", shared: true })).out.entry;
  const run = { from, signal: from.signal, agent: { id: "alphaino" }, bounds: () => ({ yes: true } as const) };
  const shared = runs.open(run);
  assert.equal(shared.by.person, from.by.person);
  const sources = [secret, restricted, "memory:absent", lent, classified, visible].map(address => ({ address, revision: "old" }));
  const denied = { title: null, state: "not-allowed" };
  const checked = await env.world.finish(shared.call(checkSources, { sources }));
  assert.deepEqual(checked.out.sources, [denied, denied, denied, denied, denied, { title: "Public decision", state: "changed" }]);
  const unrelated = { words: "Lunch", near: [] };
  const ranked = await env.world.finish(shared.call(listFitting, unrelated));
  assert.deepEqual(ranked.out.entries, []);
  const selected = await env.world.finish(shared.call(listFitting, { ...unrelated, chosen: [secret, lent] }));
  assert.deepEqual(selected.out.entries.map(row => [row.text, row.about, row.sources, row.more]), [["Private but lent", [], [], false]]);
  assert.equal(runs.drew(shared), false);
  const personal = runs.open({ ...run, answer: { at: "own-chat" } });
  const own = await env.world.finish(personal.call(checkSources, { sources }));
  assert.deepEqual(own.out.sources.map(source => source.title), ["Private decision", null, null, "Private but lent", "Classified decision", "Public decision"]);
  assert.equal(runs.drew(personal), true);
});

test("chosen memories respect revision, disappearance, packet and memory budgets, and the owner's switch", { tags: ["context.budget", "context.freshness", "memory.along"] }, async t => {
  const { lab, me, draft } = await chat(t);
  const { entry } = (await lab.soon(me.call(createEntry, { text: "x".repeat(290), always: true }))).out;
  const other = (await lab.soon(me.call(createEntry, { text: "Later." }))).out.entry;
  const seen = me.get(entries, entry)!.$.revision;
  const provider = await lab.soon(new Promise<Packer>((resolve, reject) => me.items(packer, ([one]) => { if (one) one.load().then(resolve, reject); })));
  const as = lab.orbit.stay(me, me.signal);
  const pack = async (chosen: Handle[], limit = 8_000) => lab.soon(provider.pack(as, (await draft(chosen)).ask, limit));
  const chosen = { ...about(entry, "chosen"), seen };
  const before = await pack([chosen]);
  assert.equal(before.sources[0]?.why, "chosen");
  const small = await pack([chosen], 650);
  assert.ok(small.used <= 650 && !small.sources.length);
  assert.equal(small.omitted.find(o => o.kind === "memory")?.why, "too-long");
  await lab.soon(me.call(updateSettings, { for: "person", set: { [mostAlong.id]: 1 } }));
  assert.equal(provider.isCurrent(before), false);
  const capped = await pack([chosen, about(other, "chosen")]);
  assert.deepEqual(capped.sources.map(s => s.address), [entry]);
  assert.equal(capped.omitted.find(o => o.address === other)?.why, "too-long");
  await lab.soon(me.call(updateEntry, { entry, set: { text: "Edited after selection." } }, { expect: [seen] }));
  assert.equal(provider.isCurrent(capped), false);
  const stale = await pack([chosen, about("memory:missing", "chosen")]);
  assert.deepEqual(stale.omitted.filter(o => o.kind === "memory").map(o => o.why), ["changed", "gone"]);
  assert.equal(stale.sources.length, 0);
  await lab.soon(me.call(updateSettings, { for: "person", set: { [goesAlong.id]: false } }));
  const off = await pack([about(entry, "chosen")]);
  assert.equal(off.sources.length, 0);
  assert.equal(off.omitted.find(o => o.kind === "memory")?.why, "not-allowed");
});
