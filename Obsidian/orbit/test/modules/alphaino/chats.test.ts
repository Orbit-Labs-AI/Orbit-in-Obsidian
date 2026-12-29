import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addAnswer, alphainoModule, answerOf, chatOf, chats, clearNext, createQuestion, deleteChat, getChat,
  keepReading, listChats, NEW, nextOf, nexts, readingOf, readings, restoreChat, saveNext, setNext, turnOf, turns, updateChat,
} from "../../../src/contracts/alphaino.ts";
import { answers } from "../../../src/contracts/answer.ts";
import { accessModule } from "../../../src/contracts/access.ts";
import { modules } from "../../../src/modules/index.ts";
import { BUILT_IN, drivers, requests } from "../../../src/contracts/agent.ts";
import { contract, flag, implement, key, operation, Orbit, resolveConflict, shape, text, undo, settings, updateSettings, writes } from "../../../src/kernel/index.ts";
import { keepSources } from "../../../src/modules/alphaino/chats.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const label = { en: "Stage a request", zh: "准备请求" };
const stage = operation({
  id: "agent.stage", feature: "agent.progress", name: label, what: label, does: "write", silent: true, agent: "asks",
  input: shape({ request: key("request"), on: requests.fields.on, run: key("run"), state: requests.fields.state }),
  writes: [writes(requests, { create: true, fields: ["state"] })],
});
const writing = operation({
  id: "agent.writing", feature: "agent.progress", name: label, what: label, does: "write", silent: true, agent: "asks",
  input: shape({ request: key("request"), run: key("run"), words: text(100), whole: flag() }),
  writes: [writes(answers, { create: true })],
});
const agent = contract({ id: "test-agent", collections: [requests, answers], points: [drivers], operations: { stage, writing } });
const staged = implement(agent, () => ({ operations: {
  writing(tx, { request, run, words, whole }) {
    tx.create(answers, {
      state: "writing", text: words, whole, agent: { id: BUILT_IN, session: run, model: null }, session: "here", drew: false,
    }, { key: request });
  },
  stage(tx, { request, on, run, state }) {
    if (tx.get(requests, request)) tx.change(requests, request, { state });
    else tx.create(requests, { state, run, on, digest: "", session: "here", until: "2099-01-01T00:00:00Z" }, { key: request });
  },
} }));

async function open(t: TestContext, { team = false, disk = new Disk(), local = new Disk(), seed = 1, person = "ann" } = {}) {
  const clock = new Time(), pick = random(seed);
  const orbit = await Orbit.open({
    disk, local, clock, hash: async s => hash(s), random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""),
    carrier: { kind: "obsidian-sync", most: 5_000_000, nudge() {}, carries: () => ({ yes: true }), arrived: () => "yes" },
    privacy: { tell() {} },
  }, [
    { of: agent, load: async () => ({ default: staged }) },
    ...modules.filter(({ of }) => of === accessModule || of.id === alphainoModule.id),
  ], { person, workspace: { kind: team ? "team" : "solo", name: "" } });
  t.after(() => orbit.close());
  await orbit.caughtUp();
  await orbit.part("alphaino").start();
  return { orbit, me: orbit.me, disk, local, clock };
}

const turn = turnOf("the first press"), chat = chatOf(turn);
const about = [{ on: { to: "item", item: "file:harbour" }, words: "One boat", seen: null, why: "chosen" }] as const;
const files = [{ name: "keel", title: "Keel.jpg", type: "image/jpeg" }];
const first = { turn, words: "\n## **一个** [[河.md|港口]] [Harbour](boat.md)\nSecond line", about, files, model: "test/boat", thinking: "low" };
const read = { chat };

test("an agent can write, rename, hide and restore a private chat without a prompt; the owner can undo each change", { tags: ["alphaino.chat", "alphaino.model-choice", "alphaino.chat-list"] }, async t => {
  const { orbit, me } = await open(t), agent = orbit.as({ person: "ann", agent: { id: BUILT_IN } }, "agent");
  const made = await agent.call(createQuestion, first);
  const before = me.get(chats, chat)!.title;
  const renamed = await agent.call(updateChat, { chat, title: "New title" });
  assert.equal(me.get(chats, chat)?.title, "New title");
  await me.call(undo, { act: renamed.act! });
  assert.equal(me.get(chats, chat)?.title, before);
  const hidden = await agent.call(deleteChat, read, { expect: me.get(chats, chat)!.$.revision });
  assert.equal(me.get(chats, chat), undefined);
  const restored = await agent.call(restoreChat, read, { expect: orbit.store.lookUp.deleted(chats, chat)!.$.revision });
  assert.equal(me.get(chats, chat)?.title, before);
  await me.call(undo, { act: restored.act! });
  assert.equal(me.get(chats, chat), undefined);
  assert.ok(made.act && hidden.act);
});

test("undoing an agent's first question removes only that chat and its turn", { tags: ["alphaino.chat"] }, async t => {
  const { orbit, me } = await open(t);
  const made = await orbit.as({ person: "ann", agent: { id: BUILT_IN } }, "agent").call(createQuestion, first);
  await me.call(undo, { act: made.act! });
  assert.equal(me.get(chats, chat), undefined);
  assert.equal(me.get(turns, turn), undefined);
});

test("next-question Undo restores the previous attachments and model, including no draft", { tags: ["alphaino.attach"] }, async t => {
  const { orbit, me } = await open(t), agent = orbit.as({ person: "ann", agent: { id: BUILT_IN } }, "agent");
  const draft = () => me.get(nexts, nextOf(NEW));
  const first = await agent.call(setNext, { chat: NEW, about, files, model: "test/boat", thinking: "low" });
  await saveNext(me, first.out.back);
  assert.equal(draft(), undefined);
  await agent.call(setNext, { chat: NEW, about, files, model: "test/boat", thinking: "low" });
  const change = await agent.call(setNext, { chat: NEW, about: [], files: [], model: "test/sail" });
  await assert.rejects(saveNext(me, first.out.back), { code: "changed" });
  await saveNext(me, change.out.back);
  assert.deepEqual([draft()?.about, draft()?.files, draft()?.model, draft()?.thinking], [about, files, "test/boat", "low"]);
  const cleared = await me.call(clearNext, { chat: NEW }, { expect: draft()!.$.revision });
  await saveNext(me, cleared.out.back);
  await assert.rejects(saveNext(me, cleared.out.back), { code: "changed" });
  await assert.rejects(async () => agent.call(setNext, { chat: NEW, about: [], files: [] }, { expect: draft()!.$.revision }), { code: "not-allowed" });
  assert.deepEqual([draft()?.about, draft()?.files, draft()?.model, draft()?.thinking], [about, files, "test/boat", "low"]);
});

test("a persisted Send survives a kill before its result; the retry cannot replace any part of the question", { tags: ["alphaino.chat", "alphaino.follow-devices"] }, async t => {
  const a = await open(t);
  const sent = await a.me.call(createQuestion, first, { key: "post" });
  assert.deepEqual(sent.out, { turn, chat });
  const { me } = await open(t, { disk: a.disk.fork(), local: a.local.fork(), seed: 2 });
  assert.equal((await me.call(createQuestion, first, { key: "post" })).again, true);
  assert.deepEqual((await me.call(createQuestion, first)).out, sent.out);
  for (const change of [{ words: "Different" }, { files: [] }, { about: [] }]) {
    await assert.rejects(async () => me.call(createQuestion, { ...first, ...change }), { code: "taken" });
  }
  const { out } = await me.call(getChat, read);
  assert.equal(out.title, "一个 港口 Harbour");
  assert.equal(out.model, first.model);
  assert.equal(out.thinking, first.thinking);
  assert.deepEqual(out.about, about);
  assert.deepEqual(out.turns.map(q => [q.words, q.files, q.about, q.after]), [[first.words, files, about, null]]);
  assert.equal([...me.all(requests)].length, 0);
});

test("a teammate cannot read personal instructions through the shared settings log", { tags: ["alphaino.instructions"] }, async t => {
  const { orbit, me, disk } = await open(t, { team: true });
  const value = "Start by quoting the tide table.";
  await me.call(updateSettings, { for: "person", set: { "alphaino.instructions": value } });
  await orbit.still();
  assert.equal(JSON.stringify([...disk.data]).includes(value), false);
  assert.equal(me.get(settings, "alphaino@ann/private")?.values["alphaino.instructions"], value);
  const { me: other } = await open(t, { team: true, person: "ben", disk, seed: 12 });
  assert.equal(other.get(settings, "alphaino@ann/private"), undefined);
  assert.equal(other.get(settings, "alphaino@ann")?.values["alphaino.instructions"], undefined);
});

test("a team chat, its long words, attachments, renamed title and receipts stay off the shared disk, even from a colleague who knows its key", { tags: ["alphaino.attach", "alphaino.chat", "alphaino.follow-devices", "alphaino.model-choice"] }, async t => {
  const { me, orbit, disk, local } = await open(t, { team: true });
  const title = "Quiet estuary";
  await me.call(createQuestion, first, { key: "send" });
  await me.call(createQuestion, first, { key: "same-turn" });
  await me.call(updateChat, { chat, title, model: null, thinking: null });
  await me.call(setNext, { chat, about, files });
  assert.equal(me.get(chats, chat)?.$.private, true);
  assert.equal(me.get(turns, turn)?.$.private, true);
  const ben = orbit.as({ person: "ben" }, "window");
  assert.deepEqual((await ben.call(listChats, {})).out.chats, []);
  for (const work of [
    () => ben.call(createQuestion, { words: "Anonymous?" }), () => ben.call(setNext, { chat: NEW, about, files }),
    () => ben.call(getChat, read), () => ben.call(deleteChat, read), () => ben.call(updateChat, { chat, title: "Shared" }),
    () => ben.call(createQuestion, { chat, words: "Can I?" }), () => ben.call(setNext, { chat, about: [], files: [] }),
  ]) await assert.rejects(async () => work(), { code: "missing" });
  assert.deepEqual(me.get(nexts, nextOf(chat))?.files, files);
  await me.call(setNext, { chat, about: [], files: [] });
  assert.deepEqual(me.get(nexts, nextOf(chat))?.files, []);
  const { out } = await me.call(getChat, read);
  assert.deepEqual([out.title, out.model, out.thinking], [title, null, null]);
  await orbit.still();
  const shared = JSON.stringify([...disk.data]);
  for (const text of [title, turn, chat, "港口", "Keel.jpg", "One boat"]) assert.equal(shared.includes(text), false, text);
  assert.ok(JSON.stringify([...local.data]).includes(title));
});

test("a team sending belongs to one member across devices and never republishes an older private chat", { tags: ["alphaino.chat", "alphaino.follow-devices"] }, async t => {
  const { me, orbit, disk } = await open(t, { team: true });
  await me.call(createQuestion, first);
  const shared = { share: "one-press", words: "Team agenda" };
  const { out } = await me.call(createQuestion, shared);
  assert.equal(me.get(chats, out.chat)?.$.private, false);
  assert.equal(me.get(turns, out.turn)?.$.private, false);
  assert.notEqual(out.chat, chat);
  for (const more of [{ turn }, { chat }, { about }, { files }, { model: "private-model" }, { thinking: "high" }]) {
    await assert.rejects(async () => me.call(createQuestion, { ...shared, ...more }), { code: "chat" in more ? "missing" : "audience" });
  }
  await assert.rejects(async () => me.call(createQuestion, { chat: out.chat, words: "Old draft" }));
  await assert.rejects(async () => orbit.as({ person: me.me, agent: { id: BUILT_IN } }, "agent").call(createQuestion, { ...shared, share: "from-agent" }));
  const request = "request:ann-team", run = "run:here", answer = { request, words: "Shared answer", whole: true } as const;
  await me.call(stage, { request, run, on: [out.turn], state: "publishing" });
  await me.call(writing, { ...answer, run });
  const local = orbit.as({ person: me.me, agent: { id: BUILT_IN, session: run } }, "agent");
  await local.call(addAnswer, answer);
  assert.equal((await local.call(addAnswer, answer)).out.already, true);
  await orbit.still();
  const peer = await open(t, { disk: disk.fork(), team: true, seed: 55 });
  assert.deepEqual((await peer.me.call(createQuestion, shared)).out, out);
  assert.equal((await peer.me.call(listChats, {})).out.chats.length, 1);
  const { me: ben } = await open(t, { disk: disk.fork(), team: true, seed: 77, person: "ben" });
  assert.deepEqual((await ben.call(getChat, { chat: out.chat })).out.turns.map(one => one.words), ["Team agenda", "Shared answer"]);
  assert.deepEqual((await ben.call(listChats, {})).out.chats.map(one => one.member), ["ann"]);
  await assert.rejects(async () => ben.call(getChat, { chat }));
  await assert.rejects(async () => ben.call(createQuestion, { ...shared, chat: out.chat, share: "forged" }), { code: "missing" });
  await assert.rejects(async () => ben.call(updateChat, { chat: out.chat, title: "Stolen" }));
  await assert.rejects(async () => ben.call(deleteChat, { chat: out.chat }));
  const other = await ben.call(createQuestion, shared);
  assert.notEqual(other.out.chat, out.chat);
  assert.notEqual(other.out.turn, out.turn);
  assert.doesNotMatch(JSON.stringify([...disk.data]), /港口|Keel\.jpg|One boat|private-model|Old draft|test\/boat/);
});

test("only Ann can resolve conflicts on her team chat and its answer after two offline devices sync", { tags: ["alphaino.chat", "alphaino.follow-devices", "access.check"] }, async t => {
  const ann = await open(t, { team: true });
  const { out } = await ann.me.call(createQuestion, { words: "Agenda", share: "same-press" });
  await ann.orbit.still();
  const other = await open(t, { team: true, disk: ann.disk.fork(), seed: 43 });
  const request = "request:team-reply", reply = answerOf(request);
  for (const [device, words] of [[ann, "Monday"], [other, "Tuesday"]] as const) {
    const run = `run:${words}` as const, answer = { request, words, whole: true } as const;
    await device.me.call(stage, { request, run, on: [out.turn], state: "publishing" });
    await device.me.call(writing, { ...answer, run });
    await device.orbit.as({ person: "ann", agent: { id: BUILT_IN, session: run } }, "agent").call(addAnswer, answer);
    await device.me.call(createQuestion, { chat: out.chat, words: "Next " + words, share: words });
    await device.orbit.still();
  }
  const disk = ann.disk.fork();
  for (const [name, body] of other.disk.data) if (!disk.data.has(name)) disk.data.set(name, body);
  const ben = await open(t, { team: true, person: "ben", disk, seed: 59 });
  const owner = await open(t, { team: true, disk: disk.fork(), seed: 67 });
  const count = ({ orbit }: typeof ann) => [
    orbit.store.table(chats).heads(out.chat, "last").length,
    orbit.store.table(turns).heads(reply, "words").length,
  ];
  const resolve = async ({ me, orbit }: typeof ann, chat: boolean) => {
    const row = chat ? me.get(chats, out.chat)! : me.get(turns, reply)!;
    await me.call(resolveConflict, { of: chat ? chats.id : turns.id, key: chat ? out.chat : reply, field: chat ? "last" : "words", take: "shown" },
      { expect: row.$.revision, press: orbit.press() });
  };
  assert.deepEqual(count(ben), [2, 2]);
  const results = await Promise.allSettled([resolve(ben, true), resolve(ben, false)]);
  assert.deepEqual(results.map(result => result.status === "rejected" ? result.reason.code : "written"), ["not-allowed", "not-allowed"]);
  assert.deepEqual(count(ben), [2, 2]);
  await resolve(owner, true);
  await resolve(owner, false);
  assert.deepEqual(count(owner), [1, 1]);
});

test("a shared chat cannot store a provider credential or be started without a team", { tags: ["alphaino.chat"] }, async t => {
  const { me } = await open(t, { team: true });
  const token = "Bearer " + "synthetic".repeat(3);
  for (const words of [token, JSON.stringify({ refresh_token: "synthetic".repeat(3) }), "OPENAI_API_KEY=" + "synthetic".repeat(3), JSON.stringify({ oauth_token: "synthetic".repeat(3) })]) {
    await assert.rejects(async () => me.call(createQuestion, { share: "team-secret", words }), { code: "audience" });
  }
  assert.deepEqual((await me.call(listChats, {})).out.chats, []);
  const solo = await open(t);
  await assert.rejects(async () => solo.me.call(createQuestion, { share: "not-a-team", words: "My own note" }));
});

test("solo Sync takes a conversation but not the next question; delete follows it; restore and undo both return its words", { tags: ["alphaino.attach", "alphaino.chat-list", "alphaino.follow-devices"] }, async t => {
  const a = await open(t);
  await a.me.call(createQuestion, first);
  await a.me.call(setNext, { chat: NEW, about, files, model: "test/ship", thinking: "high" });
  assert.equal(a.me.get(nexts, nextOf(NEW))?.model, "test/ship");
  const b = await open(t, { disk: a.disk.fork(), seed: 21 });
  assert.equal((await b.me.call(getChat, read)).out.turns[0]?.words, first.words);
  assert.equal(b.me.get(nexts, nextOf(NEW)), undefined);
  const gone = await b.me.call(deleteChat, read, { expect: b.me.get(chats, chat)!.$.revision });
  const c = await open(t, { disk: b.disk.fork(), seed: 37 });
  assert.deepEqual((await c.me.call(listChats, {})).out.chats, []);
  await assert.rejects(async () => c.me.call(getChat, read), { code: "missing" });
  await assert.rejects(async () => c.me.call(createQuestion, { chat, words: "Another?" }), { code: "deleted" });
  await assert.rejects(async () => c.me.call(createQuestion, first), { code: "deleted" });
  await c.me.call(restoreChat, read, { expect: c.orbit.store.lookUp.deleted(chats, chat)!.$.revision });
  await assert.rejects(async () => c.me.call(restoreChat, read, { expect: c.me.get(chats, chat)!.$.revision }), { code: "not-deleted" });
  await b.me.call(undo, { act: gone.act! });
  for (const { me } of [b, c]) assert.equal((await me.call(getChat, read)).out.turns[0]?.words, first.words);
});

test("a request owns its answer, not just its agent; active work blocks deletion, retries keep one answer", { tags: ["alphaino.answer-sources", "alphaino.chat", "alphaino.chat-list", "alphaino.live-answer"] }, async t => {
  const { orbit, me } = await open(t);
  await me.call(createQuestion, first);
  const request = "request:the-ship", run = "run:mine", input = { request, run, on: [turn] } as const;
  const answer = { request, words: "A schooner", whole: true } as const;
  const agent = (session: string, id = BUILT_IN) => orbit.as({ person: "ann", agent: { id, session } }, "agent");
  const remove = () => me.call(deleteChat, read, { expect: me.get(chats, chat)!.$.revision });
  await me.call(stage, { ...input, state: "working" });
  await assert.rejects(async () => remove(), { code: "at-work" });
  await me.call(stage, { ...input, state: "publishing" });
  await me.call(writing, { ...answer, run });
  await assert.rejects(async () => remove(), { code: "at-work" });
  for (const other of [me, agent("run:another"), agent(run, "someone-else")]) {
    await assert.rejects(async () => other.call(addAnswer, answer), { code: "not-yours" });
  }
  const reading = { request, sources: [{ n: 1, address: "file:bay", revision: "boat", title: "Harbour", cited: true, private: true }], left: 2, earlier: 1 } as const;
  await keepSources(orbit.as({ person: "ann" }, "automatic"), reading);
  assert.deepEqual(me.get(readings, readingOf(request))?.sources, reading.sources);
  assert.equal(me.get(readings, readingOf(request))?.$.private, true);
  const reply = answerOf(request);
  assert.deepEqual((await agent(run).call(addAnswer, answer)).out, { turn: reply, already: false });
  assert.deepEqual((await agent(run).call(addAnswer, { ...answer, words: "other" })).out, { turn: reply, already: true });
  const { out } = await me.call(getChat, read);
  assert.deepEqual(out.turns.map(q => [q.turn, q.words, q.after]), [[turn, first.words, null], [reply, answer.words, turn]]);
  assert.equal(me.get(turns, reply)?.$.private, true);
  await me.call(stage, { ...input, state: "answered" });
  await remove();
});

test("simultaneous copies of a sending have the same result and write only once", { tags: ["alphaino.chat"] }, async t => {
  const { me } = await open(t);
  const copies = await Promise.all([me.call(createQuestion, first), me.call(createQuestion, first)]);
  assert.deepEqual(copies.map(c => c.out), [{ chat, turn }, { chat, turn }]);
  assert.equal((await me.call(getChat, read)).out.turns.length, 1);
});

test("undoing a restore cannot hide a chat with an active request", { tags: ["alphaino.chat-list"] }, async t => {
  const { me, orbit } = await open(t);
  const sent = await me.call(createQuestion, first);
  await me.call(deleteChat, read, { expect: me.get(chats, chat)!.$.revision });
  const made = await me.call(restoreChat, read, { expect: orbit.store.lookUp.deleted(chats, chat)!.$.revision });
  await me.call(stage, { request: "request:waiting", run: "run:here", on: [turn], state: "working" });
  for (const act of [sent.act!, made.act!]) await assert.rejects(async () => me.call(undo, { act }), { code: "at-work" });
  assert.equal((await me.call(getChat, read)).out.turns[0]?.words, first.words);
});

test("a stopped run does not regain permission by reusing its session, or by pointing a note request at a turn", { tags: ["alphaino.live-answer"] }, async t => {
  const { orbit, me } = await open(t);
  await me.call(createQuestion, first);
  const run = "run:ended", as = orbit.as({ person: "ann", agent: { id: BUILT_IN, session: run } }, "agent");
  const request = "request:stopped", other = "request:note";
  await me.call(stage, { request, run, on: [turn], state: "stopped" });
  await assert.rejects(async () => as.call(addAnswer, { request, words: "Later", whole: false }), { code: "over" });
  await me.call(stage, { request: other, run, on: ["file:bay", turn], state: "working" });
  await assert.rejects(async () => as.call(addAnswer, { request: other, words: "Elsewhere", whole: true }), { code: "missing" });
  assert.equal((await me.call(getChat, read)).out.turns.length, 1);
});

test("the last exchange orders the list, a title filters it, and history pages never split a surrogate", { tags: ["alphaino.chat", "alphaino.chat-list"] }, async t => {
  const { me, clock } = await open(t);
  await me.call(createQuestion, first);
  clock.advance(1_000);
  const other = (await me.call(createQuestion, { words: "Which pier?" })).out.chat;
  clock.advance(1_000);
  const words = "x".repeat(199) + "🚢";
  const latest = (await me.call(createQuestion, { chat, words })).out.turn;
  const page = (await me.call(listChats, { limit: 1 })).out;
  assert.deepEqual(page.chats.map(c => [c.chat, c.turns]), [[chat, 2]]);
  assert.ok(page.next);
  assert.deepEqual((await me.call(listChats, { after: page.next })).out.chats.map(c => c.chat), [other]);
  assert.deepEqual((await me.call(listChats, { words: "HARBOUR" })).out.chats.map(c => c.chat), [chat]);
  const clipped = (await me.call(getChat, { chat, budget: 200 })).out;
  assert.deepEqual([clipped.turns.length, clipped.turns[0]?.words, clipped.turns[0]?.cut, clipped.left], [1, words.slice(0, 199), 2, 1]);
  const older = (await me.call(getChat, { chat, before: latest })).out;
  assert.deepEqual([older.turns[0]?.words, older.left], [first.words, 0]);
  await assert.rejects(async () => me.call(getChat, { chat: other, before: latest }), { code: "missing" });
});

test("restoring or starting a chat cannot be undone over later words", { tags: ["alphaino.chat-list"] }, async t => {
  const { me, orbit } = await open(t);
  const started = await me.call(createQuestion, first);
  await me.call(deleteChat, read, { expect: me.get(chats, chat)!.$.revision });
  const restored = await me.call(restoreChat, read, { expect: orbit.store.lookUp.deleted(chats, chat)!.$.revision });
  await me.call(createQuestion, { chat, words: "An hour later" });
  for (const act of [restored.act!, started.act!]) await assert.rejects(async () => me.call(undo, { act }), { code: "changed" });
  assert.deepEqual((await me.call(getChat, read)).out.turns.map(q => q.words), [first.words, "An hour later"]);
});

test("an offline deletion racing another device's next question has a visible conflict", { tags: ["alphaino.follow-devices"] }, async t => {
  const a = await open(t);
  await a.me.call(createQuestion, first);
  const b = await open(t, { disk: a.disk.fork(), seed: 41 });
  await a.me.call(deleteChat, read, { expect: a.me.get(chats, chat)!.$.revision });
  await b.me.call(createQuestion, { chat, words: "On the ferry" });
  for (const [from, to] of [[a, b], [b, a]] as const) {
    for (const [name, body] of from.disk.data) if (!to.disk.data.has(name)) to.disk.data.set(name, body);
    await to.orbit.store.look();
    const row = to.me.get(chats, chat) ?? to.orbit.store.lookUp.deleted(chats, chat);
    assert.ok(row?.$.open.some(one => one.is === "deleted-unseen"));
    assert.equal([...to.me.all(turns)].length, 2);
  }
});

test("only the exact answer being placed may appear, not a tool call during work or an altered retained answer", { tags: ["alphaino.live-answer"] }, async t => {
  const { me, orbit } = await open(t);
  await me.call(createQuestion, first);
  const run = "run:held", as = orbit.as({ person: "ann", agent: { id: BUILT_IN, session: run } }, "agent");
  const request = "request:kept", stamp = { request, run, on: [turn] } as const, input = { request, words: "Half", whole: false } as const;
  await me.call(stage, { ...stamp, state: "working" });
  await assert.rejects(async () => as.call(addAnswer, input), { code: "over" });
  await me.call(stage, { ...stamp, state: "publishing" });
  await assert.rejects(async () => as.call(addAnswer, input), { code: "over" });
  await me.call(stage, { ...stamp, state: "stopped" });
  await me.call(writing, { ...input, run });
  await assert.rejects(async () => as.call(addAnswer, { ...input, whole: true }), { code: "over" });
  await assert.rejects(async () => as.call(addAnswer, { ...input, words: "All" }), { code: "over" });
  const { out } = await as.call(addAnswer, input);
  assert.equal(me.get(turns, out.turn)?.whole, false);
  await assert.rejects(async () => keepSources(orbit.as({ person: "ann" }, "automatic"), { request, left: 0, earlier: 0, sources: [] }), { code: "not-allowed" });
});

test("source records cannot be backfilled, overwritten or undone; an exact retry is safe", { tags: ["alphaino.answer-sources"] }, async t => {
  const { me, orbit } = await open(t);
  const as = orbit.as({ person: "ann" }, "automatic"), run = "run:sealed";
  const reading = { request: "request:sources", sources: [], left: 1, earlier: 0 } as const;
  const stamp = { request: reading.request, run, on: [turn] } as const;
  await assert.rejects(async () => keepSources(as, reading), { code: "missing" });
  await me.call(stage, { ...stamp, state: "working" });
  await keepSources(as, reading);
  const row = me.get(readings, readingOf(reading.request))!;
  await assert.rejects(async () => keepSources(orbit.as({ person: "ann", agent: { id: BUILT_IN, session: run } }, "agent"), reading), { code: "not-allowed" });
  await assert.rejects(async () => me.call(undo, { act: row.$.made.act }), { code: "not-allowed" });
  await keepSources(as, reading);
  await assert.rejects(async () => keepSources(as, { ...reading, left: 2 }), { code: "not-allowed" });
  assert.equal(me.get(readings, row.reading)?.$.made.act, row.$.made.act);
  const other = { ...reading, request: "request:closed" } as const;
  await me.call(stage, { ...stamp, request: other.request, state: "answered" });
  await assert.rejects(async () => keepSources(as, other), { code: "not-allowed" });
});

test("a duplicate whose look races the first log write is still the very same question", { tags: ["alphaino.chat"] }, async t => {
  const { me, disk } = await open(t);
  const paused = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  disk.hook = async (kind, path) => {
    if (kind !== "write" || !path.startsWith("private/log/")) return;
    paused.resolve();
    await resume.promise;
  };
  const writing = Promise.resolve(me.call(createQuestion, first));
  await Promise.race([paused.promise, writing.then(() => assert.fail("did not pause"))]);
  resume.resolve();
  for (let n = 0; n < 4; n++) await Promise.resolve();
  const retry = Promise.resolve(me.call(createQuestion, first));
  const [once, twice] = await Promise.all([writing, retry]);
  assert.deepEqual(once.out, twice.out);
  assert.equal([...me.all(turns)].length, 1);
});

test("changing attachments does not reset the chosen model or evict an older unsent question", { tags: ["alphaino.attach", "alphaino.model-choice"] }, async t => {
  const { me } = await open(t);
  await me.call(setNext, { chat: NEW, about: [], files: [], model: first.model, thinking: first.thinking });
  await me.call(setNext, { chat: NEW, about, files });
  const choice = () => { const row = me.get(nexts, nextOf(NEW)); return [row?.model, row?.thinking, row?.files]; };
  assert.deepEqual(choice(), [first.model, first.thinking, files]);
  for (let index = 0; index < 201; index++) {
    const { out: { chat } } = await me.call(createQuestion, { words: "Boat " + index });
    await me.call(setNext, { chat, about, files });
    await saveNext(me, { chat, about: [], files: [] });
  }
  assert.equal([...me.all(nexts)].length, 1);
  assert.deepEqual(choice(), [first.model, first.thinking, files]);
});

test("a clipped pair does not give back a spare character, and renaming during the read does not lose the chat", { tags: ["alphaino.chat"] }, async t => {
  const { me, disk } = await open(t);
  await me.call(createQuestion, { turn, words: "?" });
  await me.call(createQuestion, { chat, words: "a".repeat(199) + "🚢" });
  const paused = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  disk.hook = async (kind, path) => {
    if (kind !== "read" || !path.startsWith("private/")) return;
    delete disk.hook;
    paused.resolve();
    await resume.promise;
  };
  const reading = Promise.resolve(me.call(getChat, { chat, budget: 200 }));
  await Promise.race([paused.promise, reading.then(() => assert.fail("did not pause"))]);
  await me.call(updateChat, { chat, title: "New name" });
  resume.resolve();
  const { out } = await reading;
  assert.deepEqual([out.title, out.turns.length, out.left], ["New name", 1, 1]);
});

test("empty text cannot start a chat, clear its title or counterfeit its sources", { tags: ["alphaino.answer-sources", "alphaino.chat"] }, async t => {
  const { me } = await open(t);
  await assert.rejects(async () => me.call(createQuestion, { words: "  " }), { code: "empty" });
  const { out } = await me.call(createQuestion, { words: "🇨🇳".repeat(64) });
  assert.equal(out.chat, chatOf(out.turn));
  const { title } = (await me.call(getChat, { chat: out.chat })).out;
  assert.ok(title.endsWith("…") && title.length <= 200 && /^([🇨][🇳])+…$/u.test(title));
  await assert.rejects(async () => me.call(updateChat, { chat: out.chat, title: "  " }), { code: "empty" });
  await assert.rejects(async () => me.call(keepReading, { request: "request:made-up", sources: [], earlier: 0, left: 0 }), { code: "not-allowed" });
  assert.equal([...me.all(readings)].length, 0);
});
