import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  addAnswer, alphainoModule, answerOf, chatOf, chats, createQuestion, deleteChat, getChat,
  keepReading, listChats, NEW, nextOf, nexts, readingOf, readings, restoreChat, setNext, turnOf, turns, updateChat,
} from "../../../src/contracts/alphaino.ts";
import { answers } from "../../../src/contracts/answer.ts";
import { BUILT_IN, drivers, requests } from "../../../src/contracts/agent.ts";
import { contract, implement, key, operation, Orbit, shape, undo, writes } from "../../../src/kernel/index.ts";
import { keepSources } from "../../../src/modules/alphaino/chats.ts";
import { Disk, hash, random, Time } from "../../kernel/store/disk.ts";

const label = { en: "Stage a request", zh: "准备请求" };
const stage = operation({
  id: "agent.stage", feature: "agent.progress", name: label, what: label, does: "write", silent: true, agent: "asks",
  input: shape({ request: key("request"), on: requests.fields.on, run: key("run"), state: requests.fields.state }),
  writes: [writes(requests, { create: true, fields: ["state"] })],
});
const agent = contract({ id: "agent", collections: [requests, answers], points: [drivers], operations: { stage } });
const staged = implement(agent, () => ({ operations: {
  stage(tx, { request, on, run, state }) {
    if (tx.get(requests, request)) tx.change(requests, request, { state });
    else tx.create(requests, { state, run, on, digest: "", session: "here", until: "2099-01-01T00:00:00Z" }, { key: request });
  },
} }));

async function open(t: TestContext, { team = false, disk = new Disk(), local = new Disk(), seed = 1 } = {}) {
  const clock = new Time(), pick = random(seed);
  const orbit = await Orbit.open({
    disk, local, clock, hash: async s => hash(s), random: n => Array.from({ length: n }, () => pick(36).toString(36)).join(""),
    carrier: { kind: "obsidian-sync", most: 5_000_000, nudge() {}, carries: () => ({ yes: true }), arrived: () => "yes" },
    privacy: { tell() {} },
  }, [
    { of: agent, load: async () => ({ default: staged }) },
    { of: alphainoModule, load: () => import("../../../src/modules/alphaino/index.ts") },
  ], { person: "ann", workspace: { kind: team ? "team" : "solo", name: "" } });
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
