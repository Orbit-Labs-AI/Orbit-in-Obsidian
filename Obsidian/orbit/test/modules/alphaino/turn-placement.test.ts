import { deepStrictEqual, doesNotMatch, match, ok, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { updateSettings } from "../../../src/kernel/index.ts";
import { viewAnswer } from "../../../src/contracts/answer.ts";
import { pressOf } from "../../../src/modules/agent/view.ts";
import { requestsOn, type RequestSeen } from "../../../src/contracts/agent.ts";
import { answerOf, createQuestion, getChat, type ChatKey } from "../../../src/contracts/alphaino.ts";
import { createComment } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import type { Handle, NewRequest } from "../../../src/contracts/mention.ts";
import { about, harbour, here, NOTE } from "./harbour.ts";
import { Lab } from "./lab.ts";

async function open(t: TestContext) {
  const lab = await new Lab().open();
  t.after(() => lab.device.close());
  lab.door.play = () => {};
  return lab;
}

async function question(lab: Lab, words: string, chat?: ChatKey, chosen: Handle[] = []) {
  const { out } = await lab.soon(lab.orbit.me.call(createQuestion, { words, about: chosen, ...(chat && { chat }) }));
  const request = lab.request({ key: out.turn, words, about: [about(out.turn), ...chosen] });
  return { ...out, request, key: request.ask.request };
}
type Question = Awaited<ReturnType<typeof question>>;

async function sent(lab: Lab, request: NewRequest) {
  const find = () => lab.door.sent.find(one => one.answer.input.request === request.ask.request);
  await lab.until("model receives the question", () => !!find());
  return find()!;
}

async function finish(lab: Lab, request: NewRequest, reply: string) {
  const one = await sent(lab, request);
  one.say(reply);
  one.end();
  await lab.ends(request);
}

const order = (lab: Lab) => lab.door.sent.map(one => one.answer.input.request);
async function replies(lab: Lab, chat: ChatKey) {
  const { out } = await lab.soon(lab.orbit.me.call(getChat, { chat }));
  return out.turns.filter(row => row.after).map(({ turn, after, words, whole }) => [turn, after, words, whole]);
}
const reply = (q: Question, words: string, whole = true) => [answerOf(q.key), q.turn, words, whole];

test("a private note answers its own chat but never reaches the model in the next shared discussion", {
  tags: ["alphaino.live-answer", "context.privacy"],
}, async t => {
  const lab = await harbour(), { me } = lab.orbit;
  t.after(() => lab.device.close());
  const path = "Private/Offers.md";
  lab.notes.files.set(path, "The private quote is QUOTE_614.");
  const file = async (path: string) => (await lab.soon(me.call(ensureFile, { path }))).out.file;
  const source = { ...here({ to: "file", file: await file(path) }), why: "chosen" } as const;
  const own = await question(lab, "Review this offer.", undefined, [source]);
  lab.door.play = one => { one.say(lab.door.sent.length === 1 ? "QUOTE_614" : "Public reply."); one.end(); };
  await lab.send(own.request);
  await lab.ends(own.request);
  match((await sent(lab, own.request)).event.body, /QUOTE_614/);
  deepStrictEqual(await replies(lab, own.chat), [reply(own, "QUOTE_614")]);
  const words = "What can we share?";
  const { out: { comment } } = await lab.soon(me.call(createComment, { on: { item: await file(NOTE) }, text: words }));
  const shared = lab.request({ key: comment, words, about: [about(comment), source] });
  await lab.send(shared);
  await lab.ends(shared);
  const body = (await sent(lab, shared)).event.body;
  match(body, /What can we share/);
  doesNotMatch(body, /QUOTE_614|Review this offer/);
  deepStrictEqual(lab.said().map(one => one.text), ["Public reply."]);
  deepStrictEqual(order(lab), [own.key, shared.ask.request]);
});

async function teamLab(t: TestContext) {
  const lab = new Lab(), setup = lab.device.setup.bind(lab.device), host = lab.device.host.bind(lab.device);
  lab.device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Harbour" } });
  lab.device.host = () => ({ ...host(), privacy: { tell() {} } });
  await lab.open();
  t.after(() => lab.device.close());
  return lab;
}

test("a team sending uses only the member's local agent and the shared history, not personal instructions or attachments", {
  tags: ["alphaino.live-answer", "context.privacy"],
}, async t => {
  const lab = await teamLab(t), { me } = lab.orbit;
  await lab.soon(me.call(updateSettings, { for: "person", set: { "alphaino.instructions": "PRIVATE_MANNER" } }));
  await lab.soon(me.call(createQuestion, { words: "PRIVATE_QUESTION", files: [{ name: "local", type: "text/plain", title: "PRIVATE_FILE" }] }));
  const send = async (words: string, chat?: ChatKey) => {
    const { out } = await lab.soon(me.call(createQuestion, { share: words, words, ...chat && { chat } }));
    const request = lab.request({ key: out.turn, words, about: [about(out.turn)] });
    await lab.send(request);
    await lab.ends(request);
    deepStrictEqual(lab.state(request), ["answered", null]);
    return out;
  };
  lab.door.play = one => { one.say("Shared answer"); one.end(); };
  const question = await send("Team question");
  const replay = lab.request({ key: "other-press", words: "Team question", about: [about(question.turn), about("request:private", "chosen")] });
  strictEqual("cannot" in await lab.soon(lab.port().offer(replay)), true);
  await send("Follow-up", question.chat);
  strictEqual(lab.door.sent.length, 2);
  match(lab.door.sent[1]!.event.body, /Team question/);
  match(lab.door.sent[1]!.event.body, /Shared answer/);
  for (const one of lab.door.sent) doesNotMatch(one.event.body, /PRIVATE_/);
  strictEqual((await replies(lab, question.chat)).length, 2);
  lab.door.play = one => one.say("NOT_FINISHED");
  const { out } = await lab.soon(me.call(createQuestion, { share: "stop", words: "Check", chat: question.chat }));
  const pending = lab.request({ key: out.turn, words: "Check", about: [about(out.turn)] });
  await lab.send(pending);
  const later = await sent(lab, pending);
  await lab.soon(lab.port().stop(pending.ask.request));
  later.end();
  await lab.pass();
  deepStrictEqual(lab.state(pending), ["stopped", null]);
  const stopped = (await lab.soon(me.call(viewAnswer, { request: pending.ask.request }))).out;
  deepStrictEqual([stopped.whole, stopped.seen, pressOf(stopped)], [false, null, null]);
  strictEqual((await replies(lab, question.chat)).length, 2);
});

test("a team reply refused for credentials explains why and never offers manual placement", { tags: ["alphaino.chat", "agent.progress"] }, async t => {
  const lab = await teamLab(t), { me } = lab.orbit, words = "Check credentials";
  const { out } = await lab.soon(me.call(createQuestion, { share: "credentials", words }));
  lab.door.play = one => { one.say("Bearer " + "synthetic".repeat(3)); one.end(); };
  const request = lab.request({ key: out.turn, words, about: [about(out.turn)] });
  await lab.send(request);
  await lab.ends(request);
  const kept = (await lab.soon(me.call(viewAnswer, { request: request.ask.request }))).out;
  match(kept.says!.en, /credential/i);
  match(kept.says!.zh, /凭据/);
  deepStrictEqual([kept.why, kept.seen, pressOf(kept)], ["refused", null, null]);
  deepStrictEqual(await replies(lab, out.chat), []);
});

test("three questions across two chats finish in order; replaying a waiting press or reopening cannot send twice", {
  tags: ["alphaino.live-answer", "agent.once", "agent.request"],
}, async t => {
  const lab = await open(t), a = await question(lab, "Quay A"), b = await question(lab, "Quay B");
  const c = await question(lab, "Next boat?", a.chat);
  await lab.send(a.request);
  await sent(lab, a.request);
  const seal = await lab.sealed(b.request), again = () => lab.soon(lab.port().create(b.request, seal));
  strictEqual(await again(), null);
  await lab.send(c.request);
  strictEqual(await again(), null);
  deepStrictEqual([lab.row(b.key)?.state, lab.row(c.key)?.state], ["waiting", "waiting"]);
  deepStrictEqual(order(lab), [a.key]);
  await finish(lab, a.request, "A only");
  doesNotMatch((await sent(lab, b.request)).event.body, /Quay A|A only|Next boat/);
  deepStrictEqual(order(lab), [a.key, b.key]);
  await finish(lab, b.request, "B only");
  doesNotMatch((await sent(lab, c.request)).event.body, /Quay B|B only/);
  await finish(lab, c.request, "Next A");
  await lab.again();
  strictEqual(await again(), null);
  deepStrictEqual(await replies(lab, a.chat), [reply(a, "A only"), reply(c, "Next A")]);
  deepStrictEqual(await replies(lab, b.chat), [reply(b, "B only")]);
  deepStrictEqual(order(lab), [a.key, b.key, c.key]);
});

test("stopping the middle question skips just that turn and its old press cannot revive it", {
  tags: ["agent.stop", "agent.once", "alphaino.live-answer"],
}, async t => {
  const lab = await open(t), a = await question(lab, "First"), b = await question(lab, "Withdraw this", a.chat);
  const c = await question(lab, "Last", a.chat);
  await lab.send(a.request);
  await sent(lab, a.request);
  const seal = await lab.sealed(b.request);
  strictEqual(await lab.soon(lab.port().create(b.request, seal)), null);
  await lab.send(c.request);
  await lab.soon(lab.port().stop(b.key));
  strictEqual(await lab.soon(lab.port().create(b.request, seal)), "over");
  await finish(lab, a.request, "One");
  doesNotMatch((await sent(lab, c.request)).event.body, /Withdraw this/);
  await finish(lab, c.request, "Three");
  deepStrictEqual(order(lab), [a.key, c.key]);
  deepStrictEqual(await replies(lab, a.chat), [reply(a, "One"), reply(c, "Three")]);
});

test("a waiting question does not go to a newly selected account", {
  tags: ["agent.offer", "agent.once", "alphaino.live-answer"],
}, async t => {
  const lab = await open(t), a = await question(lab, "First"), b = await question(lab, "Not for the new account");
  await lab.send(a.request);
  await sent(lab, a.request);
  await lab.send(b.request);
  const terms = lab.door.terms;
  lab.door.terms = async (...args) => ({ ...await terms(...args), account: "account:another", seal: "seal-2" });
  await finish(lab, a.request, "One");
  await lab.until("the next question is refused or dispatched", () => lab.row(b.key)?.state === "failed" || order(lab).includes(b.key));
  deepStrictEqual(order(lab), [a.key]);
  ok(lab.row(b.key)?.why);
});

async function growing(lab: Lab, request: NewRequest) {
  const one = await sent(lab, request);
  let shown = "";
  const stop = lab.answering.follow(request.ask.request, text => { shown = text ?? ""; });
  one.say("North ");
  await lab.until("the first words", () => shown.includes("North"));
  one.say("pier");
  await lab.until("the latest words", () => shown === "North pier");
  stop();
  return one;
}

test("Stop keeps a single unfinished answer under the question, even if the final fragment arrives late", {
  tags: ["alphaino.keep-unfinished", "agent.stop"],
}, async t => {
  const lab = await open(t), q = await question(lab, "Where?");
  await lab.send(q.request);
  const one = await growing(lab, q.request);
  await lab.soon(lab.port().stop(q.key));
  one.say(" and beyond");
  one.end();
  await lab.pass();
  deepStrictEqual(await replies(lab, q.chat), [reply(q, "North pier", false)]);
  await lab.again();
  deepStrictEqual(await replies(lab, q.chat), [reply(q, "North pier", false)]);
  deepStrictEqual(order(lab), [q.key]);
});

test("a power cut keeps the latest two-second draft, ends the waiting question and sends neither again", {
  tags: ["alphaino.keep-unfinished", "agent.once", "agent.progress"],
}, async t => {
  const lab = await open(t), a = await question(lab, "Direction?"), b = await question(lab, "Queued question");
  await lab.send(a.request);
  await sent(lab, a.request);
  await lab.send(b.request);
  await growing(lab, a.request);
  await lab.pass(2_100);
  deepStrictEqual(order(lab), [a.key]);
  lab.device.cut("power");
  lab.workers.dispose();
  await lab.open();
  let queued: RequestSeen | undefined;
  const stop = requestsOn(lab.orbit.me, b.turn, rows => { queued = rows.find(row => row.request === b.key); });
  await lab.until("the waiting question has ended", () => queued?.state === "failed");
  stop();
  ok(queued?.why);
  deepStrictEqual(await replies(lab, a.chat), [reply(a, "North pier", false)]);
  deepStrictEqual(await replies(lab, b.chat), []);
  await lab.again();
  deepStrictEqual(await replies(lab, a.chat), [reply(a, "North pier", false)]);
  strictEqual(lab.door.opened.length, 1);
  deepStrictEqual(order(lab), [a.key]);
});

test("a stopped public reply stays in its thread exactly once across restart", {
  tags: ["alphaino.keep-unfinished", "agent.stop", "agent.answer-in-note"],
}, async t => {
  const lab = await open(t), request = await lab.ask();
  await growing(lab, request);
  await lab.soon(lab.port().stop(request.ask.request));
  await lab.pass();
  await lab.again();
  deepStrictEqual(lab.said().map(row => row.text), ["North pier"]);
  deepStrictEqual(order(lab), [request.ask.request]);
});
