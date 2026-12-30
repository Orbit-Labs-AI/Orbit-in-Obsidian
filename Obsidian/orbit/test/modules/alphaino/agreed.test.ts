import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { reasons, requestsOn, type RequestSeen, type Why } from "../../../src/contracts/agent.ts";
import { sendQuestion } from "../../../src/contracts/alphaino.ts";
import { commentOf, comments, createComment, deleteComment, replyTo, restoreComment, threads, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { privacy, readDiscussion, type ContextPacket, type PrivacyClassifier, type Visibility } from "../../../src/contracts/context.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { inboxModule } from "../../../src/contracts/inbox.ts";
import { createMessage, getMessage, messageModule, messageOf, messages, withdrawMessage } from "../../../src/contracts/message.ts";
import { tasks, updateTask, type TaskKey } from "../../../src/contracts/task.ts";
import type { Handle, NewRequest } from "../../../src/contracts/mention.ts";
import { contract, give, implement, type Guard, type Key, type Module } from "../../../src/kernel/index.ts";
import { answerOf, chats, createQuestion, deleteChat, getChat, readingOf, readings } from "../../../src/contracts/alphaino.ts";
import { piece } from "./door.ts";
import { about, aboutLine, harbour, here, LINE, NOTE, NOW, taskIn, type Harbour } from "./harbour.ts";

const WORDS = "@AlphainO Which paint?", OLD = "The old paint peels.", DRY = "It has to dry for a day.", LATE = "LATE: take the green one", REST = "The rest is typed later.", PRIVATE = "Private/Offers.md";
const SAYS = { zh: "这个 Agent 不能联系模型", en: "This agent may not reach a model" };
const sent = (lab: Harbour, nth?: number): string => (nth === undefined ? lab.door.sent : [lab.door.sent[nth]!]).map(({ event }) => event.body).join("\n");

class Rules {
  denies: (asked: Parameters<Guard["may"]>[0]) => boolean = () => false;
  readonly part: Module;
  constructor() {
    const of = contract({ id: "test-access", guards: true });
    this.part = { of, load: async () => ({ default: implement(of, () => ({ guard: { may: asked => this.denies(asked) ? { yes: false, code: "not-allowed", says: SAYS } : { yes: true }, sees: () => true } })) }) };
  }
}
const forbids = (operation: { readonly id: string }, who: "agent" | "person"): Rules["denies"] => asked => asked.operation.id === operation.id && who === (asked.by.agent ? "agent" : "person");

async function discussed(lab: Harbour, on: Key): Promise<{ readonly thread: ThreadKey; readonly first: CommentKey }> {
  const { comment, thread } = (await lab.soon(lab.orbit.me.call(createComment, { on: { item: on }, text: OLD }))).out;
  return { thread, first: comment };
}
const reply = (lab: Harbour, thread: ThreadKey, text: string, comment?: CommentKey) => lab.soon(lab.orbit.me.call(replyTo, { thread, text, ...(comment && { comment }) }));
const remove = (lab: Harbour, comment: CommentKey, ms?: number) => { const { me } = lab.orbit, row = me.get(comments, comment)!; return lab.soon(me.call(deleteComment, { comment }, { expect: [row.$.revision, me.get(threads, row.thread!)!.$.revision] }), ms); };
const create = (lab: Harbour, request: NewRequest, seal: string) => lab.soon(lab.port().create(request, seal));
const untouched = (lab: Harbour) => deepStrictEqual([lab.door.sent.length, lab.workers.started, lab.said()], [0, [], []]);
async function endsAs(lab: Harbour, request: NewRequest, why: Why, sends = 0): Promise<void> {
  await lab.ends(request, 9_000);
  await lab.pass();
  deepStrictEqual([lab.state(request), lab.door.sent.length, lab.said()], [["failed", why], sends, []]);
}

const unread = (lab: Harbour, { ask }: NewRequest) => lab.row(ask.request)?.unread ?? 0;
async function answers(lab: Harbour, request: NewRequest, newer = 0): Promise<string> {
  await lab.ends(request, 9_000);
  await lab.pass();
  deepStrictEqual([lab.state(request), lab.door.sent.length, unread(lab, request)], [["answered", null], 1, newer]);
  return sent(lab);
}

async function messageQuestion(...extra: Module[]) {
  const lab = await harbour([
    ...extra,
    { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
    { of: messageModule, load: () => import("../../../src/modules/message/index.ts") },
  ]);
  const sending = "which-paint", message = messageOf(sending, { person: "ada" }, true);
  const words = "Which paint?\n蓝色还是绿色？";
  const request = lab.request({ key: sending, words, about: [about(message)] });
  const post = async (text = words, agent = request.ask.to.agent) => {
    const { out } = await lab.soon(lab.orbit.me.call(createMessage, { sending, text, to: [{ to: "agent", ...request.ask.to, agent }] }));
    strictEqual(out.message, message);
  };
  return { lab, message, request, post };
}

test("a person confirms a new message to AlphainO before posting it and gets the answer under that message", { tags: ["agent.offer", "message.write", "context.pack", "alphaino.program"] }, async t => {
  const { lab, request, message, post } = await messageQuestion();
  t.after(() => lab.device.close());
  const seal = await lab.sealed(request);
  untouched(lab);
  await post();
  strictEqual(await create(lab, request, seal), null);
  match(await answers(lab, request), /蓝色还是绿色？/);
  const [answer] = lab.said();
  strictEqual(answer?.text, "Twelve labels.");
  strictEqual(lab.orbit.me.get(threads, answer!.thread!)?.on, message);
});

test("a changed first line in a message to AlphainO stops the request before the worker starts", { tags: ["agent.offer", "message.write"] }, async t => {
  const { lab, request, post } = await messageQuestion();
  t.after(() => lab.device.close());
  const seal = await lab.sealed(request);
  await post(request.ask.words.replace("Which", "Buy"));
  const refused = await create(lab, request, seal);
  strictEqual(typeof refused === "object" && refused?.cannot, "unavailable");
  match(typeof refused === "object" && refused?.says?.en || "", /message/i);
  untouched(lab);
});

for (const state of ["withdrawn", "never posted", "for a different agent"]) test(`a message to AlphainO that is ${state} cannot start the agent`, { tags: ["agent.offer", "message.withdraw", "message.agent-reads"] }, async t => {
  const { lab, request, message, post } = await messageQuestion();
  t.after(() => lab.device.close());
  const seal = await lab.sealed(request);
  if (state === "withdrawn") {
    await post();
    const expect = lab.orbit.me.get(messages, message)!.$.revision;
    await lab.soon(lab.orbit.me.call(withdrawMessage, { message }, { expect }));
  } else if (state === "for a different agent") await post(undefined, "scout");
  const refused = await create(lab, request, seal);
  strictEqual(typeof refused === "object" ? refused?.cannot : refused, state === "withdrawn" ? "over" : "unavailable");
  untouched(lab);
});

test("losing access to the message to AlphainO while it answers keeps the answer off the board", { tags: ["message.agent-reads", "agent.offer"] }, async t => {
  const rules = new Rules(), { lab, request, post } = await messageQuestion(rules.part);
  t.after(() => lab.device.close());
  lab.door.play = sent => {
    rules.denies = forbids(getMessage, "agent");
    sent.say("Green.");
    sent.end();
  };
  const seal = await lab.sealed(request);
  await post();
  strictEqual(await create(lab, request, seal), null);
  await lab.ends(request);
  deepStrictEqual([lab.door.sent.length, lab.said(), lab.kept(request)?.why], [1, [], "removed"]);
});

const asking = commentOf("asking");
const asked = (lab: Harbour, ...more: readonly Handle[]): NewRequest => lab.request({ key: asking, words: WORDS, about: [about(asking), ...more] });
const shapes: Record<string, (task: Key, thread: ThreadKey, first: CommentKey) => readonly Handle[]> = {
  "in the thread that is replied to": (task, thread) => [about(thread), about(task)],
  "in a thread on the task that is asked about": task => [about(task)],
  "in a thread that was chosen": (task, thread) => [about(task), about(thread, "chosen")],
  "in the thread of a comment that was chosen": (task, _, first) => [about(task), about(first, "chosen")],
};
for (const [where, handles] of Object.entries(shapes)) test(`a reply that comes ${where} after the terms were shown is left out, and the first press is enough`, { tags: ["agent.offer", "alphaino.program"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread, first } = await discussed(lab, task);
  const request = asked(lab, ...handles(task, thread, first)), seal = await lab.sealed(request);
  await reply(lab, thread, LATE);
  await reply(lab, thread, WORDS, asking);
  await reply(lab, thread, LATE);
  strictEqual(await create(lab, request, seal), null);
  const out = await answers(lab, request, 2);
  match(out, /The old paint peels/);
  doesNotMatch(out, /LATE/);
});

test("a thread that was begun on the task after the terms were shown is left out as a whole", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), request = asked(lab, about(task)), seal = await lab.sealed(request);
  await lab.soon(lab.orbit.me.call(createComment, { on: { item: task }, text: LATE }));
  await lab.soon(lab.orbit.me.call(createComment, { on: { item: task }, text: WORDS, comment: asking }));
  strictEqual(await create(lab, request, seal), null);
  doesNotMatch(await answers(lab, request, 1), /LATE/);
});

test("a line that was deleted after the terms were shown isn't in the question, and the first press is enough", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread } = await discussed(lab, task), { comment } = (await reply(lab, thread, DRY)).out;
  const request = asked(lab, about(thread), about(task)), seal = await lab.sealed(request);
  await remove(lab, comment);
  await reply(lab, thread, WORDS, asking);
  strictEqual(await create(lab, request, seal), null);
  const out = await answers(lab, request);
  match(out, /The old paint peels/);
  doesNotMatch(out, /dry for a day/);
});

test("the press agrees to the lines of the terms that it seals, also when somebody has looked at them again since", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread } = await discussed(lab, task), request = asked(lab, about(thread), about(task)), seal = await lab.sealed(request);
  await reply(lab, thread, LATE);
  await lab.sealed(request);
  await reply(lab, thread, WORDS, asking);
  strictEqual(await create(lab, request, seal), null);
  doesNotMatch(await answers(lab, request, 1), /LATE/);
});

test("after a further look at the terms the press agrees to the lines that stand there then, also after a press that was refused", { tags: ["agent.offer", "agent.ask-again"] }, async () => {
  for (const isRefused of [false, true]) {
    const lab = await harbour(), task = await taskIn(lab), { thread } = await discussed(lab, task), request = asked(lab, about(thread), about(task)), first = await lab.sealed(request);
    await reply(lab, thread, DRY);
    if (isRefused) {
      const { terms } = lab.door;
      lab.door.terms = async (...of) => ({ ...await terms(...of), seal: "seal-2" });
      strictEqual(await create(lab, request, first), "plan-changed");
    }
    const last = await lab.sealed(request);
    await reply(lab, thread, LATE);
    await reply(lab, thread, WORDS, asking);
    strictEqual(await create(lab, request, last), null);
    const out = await answers(lab, request, 1);
    match(out, /dry for a day/);
    doesNotMatch(out, /LATE/);
  }
});

for (const on of ["task", "note"]) test(`the person confirms his own reply on a ${on} once, though it is posted after the terms were shown`, { tags: ["agent.offer", "agent.request"] }, async () => {
  const lab = await harbour(), item: Key = on === "task" ? await taskIn(lab) : (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out.file, { thread } = await discussed(lab, item);
  const words = `${WORDS}\n\nThe blue one:\nor the red one?`, request = lab.request({ key: asking, words, about: [about(asking), about(thread), { ...about(item), ...(on === "note" && { on: { to: "file", file: item as Key<"file"> } }) }] }), seal = await lab.sealed(request);
  await reply(lab, thread, words, asking);
  strictEqual(await create(lab, request, seal), null);
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  match(sent(lab), /The old paint peels/);
});

test("a question whose posted words aren't the confirmed ones is refused, and the person reads why", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread } = await discussed(lab, task), request = asked(lab, about(thread), about(task)), seal = await lab.sealed(request);
  await reply(lab, thread, `${LATE}:\n${WORDS}`, asking);
  const says = { zh: "评论的文字与这个问题不一致，没有发给 Agent", en: "The comment doesn’t have the words of this question; nothing was sent to the agent" };
  deepStrictEqual(await create(lab, request, seal), { cannot: "unavailable", says });
  deepStrictEqual(await lab.soon(lab.port().offer(request)), { cannot: "unavailable", says });
  untouched(lab);
});

type Meanwhile = (lab: Harbour, rules: Rules, thread: ThreadKey, first: CommentKey) => unknown;
const lost: Record<string, Meanwhile> = {
  "was deleted": lab => remove(lab, asking, 50),
  "may no longer be read by the agent": (_, rules) => { rules.denies = forbids(readDiscussion, "agent"); },
};
/** Posts the question as a reply, or as the first comment on the task. */
async function posted(rules: Rules, isFirst = false) {
  const lab = await harbour([rules.part]), task = await taskIn(lab), { thread, first } = await discussed(lab, isFirst ? (await taskIn(lab)) : task);
  if (isFirst) await lab.soon(lab.orbit.me.call(createComment, { on: { item: task }, text: WORDS, comment: asking }));
  else await reply(lab, thread, WORDS, asking);
  return { lab, thread, first, request: asked(lab, ...(isFirst ? [] : [about(thread)]), about(task)) };
}
/** Stops a question whose worker is still opening, so that the next one is agreed to and has to wait for that worker. */
async function waiting(rules = new Rules(), isFirst = false) {
  const all = await posted(rules, isFirst), { lab, first, request } = all, gate = Promise.withResolvers<void>();
  lab.fault.open = () => gate.promise;
  const old = await lab.send(lab.on(first, "old"));
  await lab.until("the old worker opens", () => lab.locks.size === 1);
  await lab.soon(lab.port().stop(old.ask.request), 100);
  lab.fault.open = undefined;
  const offered = await lab.soon(lab.port().offer(request), 100);
  strictEqual("seal" in offered && await lab.soon(lab.port().create(request, offered.seal), 100), null);
  deepStrictEqual([lab.workers.started.length, lab.door.sent.length], [1, 0]);
  return all;
}
/** Holds the worker while it opens its storage: all is agreed to, and nothing has gone out. */
async function opening(lab: Harbour, request: NewRequest, meanwhile: () => unknown): Promise<void> {
  const gate = Promise.withResolvers<void>();
  lab.fault.open = () => gate.promise;
  await lab.send(request);
  await lab.until("the worker opens", () => lab.locks.size === 1);
  await meanwhile();
  gate.resolve();
}
for (const [what, meanwhile] of Object.entries(lost)) for (const isFirst of [false, true]) {
  const name = `a question ${isFirst ? "in a first comment " : ""}that ${what}`;
  test(`${name} while it waits for the worker before isn't sent`, { tags: ["agent.once", "agent.offer"] }, async () => {
    const rules = new Rules(), { lab, request, thread, first } = await waiting(rules, isFirst);
    await meanwhile(lab, rules, thread, first);
    await endsAs(lab, request, "changed");
    match(reasons.changed.en, /question or its passage changed, or the agent may no longer read/);
  });
  test(`${name} while its worker opens isn't sent`, { tags: ["agent.once", "agent.offer"] }, async () => {
    const rules = new Rules(), { lab, request, thread, first } = await posted(rules, isFirst);
    await opening(lab, request, () => meanwhile(lab, rules, thread, first));
    await endsAs(lab, request, "changed");
  });
}
for (const who of ["agent", "person"] as const) test(`a rule against the ${who} that comes while the run waits for the worker before starts no other worker`, { tags: ["agent.once"] }, async () => {
  const rules = new Rules(), { lab, request } = await waiting(rules);
  rules.denies = forbids(sendQuestion, who);
  await endsAs(lab, request, "rule");
  strictEqual(lab.workers.started.length, 1);
});
test("a reply that comes while the run waits, while the worker opens or while the model writes isn't sent, and the line of the answer counts it", { tags: ["agent.offer", "agent.progress"] }, async () => {
  const { lab, request, thread } = await waiting(), gate = Promise.withResolvers<void>(), late = () => lab.soon(lab.orbit.me.call(replyTo, { thread, text: LATE }), 50);
  let seen: readonly RequestSeen[] = [];
  requestsOn(lab.orbit.me, asking, found => { seen = found; });
  await late();
  lab.fault.open = () => gate.promise;
  await lab.until("the worker opens", () => lab.locks.size === 1 && lab.workers.started.length === 2, 9_000);
  await late();
  lab.door.play = out => { out.say("Blue."); };
  gate.resolve();
  await lab.until("it is sent", () => lab.door.sent.length === 1);
  await late();
  lab.door.sent[0]!.end();
  doesNotMatch(await answers(lab, request, 3), /LATE/);
  deepStrictEqual(seen.map(({ state, unread }) => [state, unread]), [["answered", 3]]);
});
test("a newer reply that is deleted again before the answer is written isn't counted", { tags: ["agent.progress"] }, async () => {
  const lab = await harbour(), { file, pane, handle } = await wholeNote(lab), { thread } = await discussed(lab, file);
  await reply(lab, thread, WORDS, asking);
  const request = asked(lab, about(thread), handle);
  lab.door.play = out => { out.say("Blue."); };
  await lab.send(request);
  await lab.until("it is sent", () => lab.door.sent.length === 1);
  const { comment } = (await lab.soon(lab.orbit.me.call(replyTo, { thread, text: LATE }), 50)).out, turns = lab.notes.origins.length;
  pane.composing = true;
  try {
    lab.door.sent[0]!.end();
    await lab.until("the note is read at the end", () => lab.notes.origins.length > turns);
    await remove(lab, comment, 50);
  } finally { pane.composing = false; }
  await answers(lab, request, 0);
});
test("a line of the thread that is deleted while the worker opens isn't sent, and the question is", { tags: ["agent.offer", "agent.once"] }, async () => {
  const { lab, request, first } = await posted(new Rules());
  await opening(lab, request, () => remove(lab, first, 50));
  doesNotMatch(await answers(lab, request), /The old paint peels/);
});

for (const [what, now] of Object.entries({ deleted: "", rewritten: "Nine of the boats sank." })) test(`a passage that is ${what} before the question leaves isn't sent`, { tags: ["agent.offer", "agent.once"] }, async () => {
  const lab = await harbour(), { request, type } = await aboutLine(lab, "gone-later");
  await opening(lab, request, () => type(LINE, now));
  await endsAs(lab, request, "changed");
});
for (const [what, now] of Object.entries({ deleted: "", rewritten: "Another person is editing." })) test(`a paragraph beside the passage that is ${what} before the question leaves goes out as it stands then`, { tags: ["agent.offer", "context.freshness"] }, async () => {
  const lab = await harbour(), { request, type } = await aboutLine(lab, "beside");
  type(REST, `${REST}\n\nA last paragraph stays.`);
  await opening(lab, request, () => type(REST, now));
  const out = await answers(lab, request);
  doesNotMatch(out, /typed later/);
  match(out, /A last paragraph stays/);
  if (now) match(out, /Another person is editing/);
});
test("a question about a whole note goes out at the first press while somebody types in it, with the note as it stands then", { tags: ["agent.offer", "context.freshness"] }, async () => {
  const lab = await harbour(), pane = lab.notes.open(NOTE), { file } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: NOTE }))).out, { thread } = await discussed(lab, file);
  const request = asked(lab, about(thread), here({ to: "file", file })), seal = await lab.sealed(request);
  pane.type({ from: pane.text.indexOf(REST), to: pane.text.indexOf(REST) + REST.length, insert: "More text elsewhere." });
  await reply(lab, thread, WORDS, asking);
  strictEqual(await create(lab, request, seal), null);
  const out = await answers(lab, request);
  match(out, /More text elsewhere/);
  doesNotMatch(out, /typed later/);
});

/** Holds the reading at a note that is being typed into with an input method, once the worker is ready; the rest has been read by then. */
async function composing(lab: Harbour, request: NewRequest, pane: { composing: boolean }, meanwhile: () => unknown): Promise<void> {
  let turns = 0;
  await opening(lab, request, () => { turns = lab.notes.origins.length; pane.composing = true; });
  try {
    await lab.until("the note is read", () => lab.notes.origins.length > turns);
    await meanwhile();
    await lab.pass(200);
    strictEqual(lab.door.sent.length, 0);
  } finally { pane.composing = false; }
}
const wholeNote = async (lab: Harbour, path = NOTE) => { const { file } = (await lab.soon(lab.orbit.me.call(ensureFile, { path }))).out; return { file, pane: lab.notes.open(path), handle: here({ to: "file", file }) }; };
for (const [what, meanwhile] of Object.entries(lost)) test(`a question that ${what} while a note is still being read for it isn't sent`, { tags: ["agent.offer", "agent.once"] }, async () => {
  const rules = new Rules(), lab = await harbour([rules.part]), { file, pane, handle } = await wholeNote(lab), { thread, first } = await discussed(lab, file);
  await reply(lab, thread, WORDS, asking);
  const request = asked(lab, about(thread), handle);
  await composing(lab, request, pane, () => meanwhile(lab, rules, thread, first));
  await endsAs(lab, request, "changed");
});
test("a paragraph that is deleted while another note is still being read goes out as little as a deleted line", { tags: ["agent.offer", "context.freshness"] }, async () => {
  const lab = await harbour(), other = "Notes/Tide.md";
  lab.notes.files.set(other, "Low at noon.\n");
  const one = await wholeNote(lab), two = await wholeNote(lab, other), { thread, first } = await discussed(lab, one.file);
  await reply(lab, thread, WORDS, asking);
  const request = asked(lab, about(thread), one.handle, { ...two.handle, why: "chosen" });
  await composing(lab, request, two.pane, async () => {
    one.pane.type({ from: one.pane.text.indexOf(REST), to: one.pane.text.indexOf(REST) + REST.length, insert: "Now it is typed." });
    await remove(lab, first, 50);
  });
  const out = await answers(lab, request);
  doesNotMatch(out, /typed later|old paint/);
  match(out, /Now it is typed[^]*Low at noon|Low at noon[^]*Now it is typed/);
});
test("a line that was deleted while the terms were being looked at, and is restored later, counts as newer", { tags: ["agent.offer", "context.freshness"] }, async () => {
  const lab = await harbour(), { me } = lab.orbit, { file, pane, handle } = await wholeNote(lab), { thread, first } = await discussed(lab, file);
  await reply(lab, thread, WORDS, asking);
  const request = asked(lab, about(thread), handle), turns = lab.notes.origins.length;
  let seal: string | undefined;
  pane.composing = true;
  try {
    void lab.port().offer(request).then(offered => { if ("seal" in offered) seal = offered.seal; });
    await lab.until("the note is read for the terms", () => lab.notes.origins.length > turns);
    await remove(lab, first, 50);
  } finally { pane.composing = false; }
  await lab.until("the terms", () => !!seal);
  await lab.soon(me.call(restoreComment, { comment: first }, { expect: lab.orbit.store.lookUp.deleted(comments, first)!.$.revision }), 50);
  strictEqual(await create(lab, request, seal!), null);
  doesNotMatch(await answers(lab, request, 1), /old paint/);
});
test("a task beside the question that is renamed while a note is still being read goes out with its new name", { tags: ["agent.offer", "context.freshness"] }, async () => {
  const lab = await harbour(), { file, pane, handle } = await wholeNote(lab), task = await taskIn(lab), { thread } = await discussed(lab, file);
  await reply(lab, thread, WORDS, asking);
  const request = asked(lab, about(thread), { ...about(task), why: "chosen" }, { ...handle, why: "chosen" });
  await composing(lab, request, pane, () => lab.soon(lab.orbit.me.call(updateTask, { tasks: [task], set: { title: "Paint the pier" } }, { expect: lab.orbit.me.get(tasks, task)!.$.revision }), 50));
  const out = await answers(lab, request);
  match(out, /Paint the pier/);
  doesNotMatch(out, /Paint the quay/);
});

test("a question that is deleted while a note is still being read for the last time isn't sent", { tags: ["agent.offer", "agent.once"] }, async () => {
  const lab = await harbour(), { file, pane, handle } = await wholeNote(lab), { thread } = await discussed(lab, file);
  await reply(lab, thread, WORDS, asking);
  const request = asked(lab, about(thread), handle), asks = Promise.withResolvers<number>();
  lab.door.before = () => { asks.resolve(lab.notes.origins.length); pane.composing = true; };
  try {
    await lab.send(request);
    const turns = await lab.soon(asks.promise, 200);
    await lab.until("the note is read once more", () => lab.notes.origins.length > turns);
    await remove(lab, asking, 50);
  } finally { pane.composing = false; }
  await endsAs(lab, request, "changed");
});

const instants: Record<string, (lab: Harbour, rules: Rules, at: { readonly task: Key; readonly first: CommentKey; type(was: string, now: string): void }) => unknown> = {
  "a line is deleted": (lab, _, { first }) => remove(lab, first, 50),
  "somebody types in the note": (_lab, _rules, { type }) => type(REST, "Now it is typed."),
  "the task gets another name": (lab, _, { task }) => lab.soon(lab.orbit.me.call(updateTask, { tasks: [task as TaskKey], set: { title: "Paint the pier" } }, { expect: lab.orbit.me.get(tasks, task as TaskKey)!.$.revision }), 50),
};
async function atTheDoor(meanwhile: (lab: Harbour, rules: Rules, at: Parameters<(typeof instants)[string]>[2]) => unknown) {
  const rules = new Rules(), lab = await harbour([rules.part]), { file, pane, handle } = await wholeNote(lab), task = await taskIn(lab), { thread, first } = await discussed(lab, file);
  await reply(lab, thread, WORDS, asking);
  const request = asked(lab, about(thread), handle, { ...about(task), why: "chosen" });
  lab.door.between = () => meanwhile(lab, rules, { task, first, type: (was, now) => { pane.type({ from: pane.text.indexOf(was), to: pane.text.indexOf(was) + was.length, insert: now }); } });
  await lab.send(request);
  return { lab, request };
}
for (const [what, meanwhile] of Object.entries(instants)) test(`when ${what} between the last reading and the moment at which the request leaves, everything is read again`, { tags: ["agent.offer", "context.freshness"] }, async () => {
  const { lab, request } = await atTheDoor(meanwhile), out = await answers(lab, request);
  strictEqual(lab.door.asked, 2);
  strictEqual([/old paint/, /typed later/, /Paint the quay/].filter(old => old.test(out)).length, 2, "only what changed is no longer there");
});
test("what the question doesn't rest on may change up to the last moment", { tags: ["agent.offer"] }, async () => {
  const { lab, request } = await atTheDoor(async lab => { await taskIn(lab); await wholeNote(lab, "Notes/Tide.md").catch(() => undefined); });
  await answers(lab, request);
  strictEqual(lab.door.asked, 1);
});
for (const [what, why, meanwhile] of [
  ["the question is deleted", "changed", lab => remove(lab, asking, 50)],
  ["the agent loses the right to read", "changed", (_, rules) => { rules.denies = forbids(readDiscussion, "agent"); }],
  ["the agent loses the right to send", "rule", (_, rules) => { rules.denies = forbids(sendQuestion, "agent"); }],
] as const satisfies readonly (readonly [string, Why, Meanwhile])[]) test(`when ${what} between the last reading and the moment at which the request leaves, it stays here`, { tags: ["agent.offer", "agent.once"] }, async () => {
  const { lab, request } = await atTheDoor((lab, rules, { first }) => (meanwhile as Meanwhile)(lab, rules, "thread:none", first));
  await endsAs(lab, request, why);
});

/** Has the model ask for a tool that isn't there, so that the worker sends a second time. `beside`: a private note that is chosen along with the question. */
async function twice(rules: Rules, between: (lab: Harbour, type: Awaited<ReturnType<typeof aboutLine>>["type"]) => void, beside?: string) {
  const lab = await harbour([rules.part]), { request: { ask }, type } = await aboutLine(lab, "twice"), more: Handle[] = [];
  if (beside) {
    lab.notes.files.set(PRIVATE, beside);
    more.push({ ...here({ to: "file", file: (await lab.soon(lab.orbit.me.call(ensureFile, { path: PRIVATE }))).out.file }), why: "chosen" });
  }
  const request = lab.request({ key: "twice", answer: "below", about: [ask.about[0], ...more] }), begin = lab.answering.begin.bind(lab.answering), told: string[] = [];
  const tell = (packet: ContextPacket | undefined): void => { told.push(packet!.sources.map(({ text }) => text).join("\n")); };
  lab.answering.begin = (handoff, packet) => {
    const draft = begin(handoff, packet), read = draft.read.bind(draft);
    tell(packet);
    return Object.assign(draft, { read: (next: ContextPacket) => { tell(next); read(next); } });
  };
  lab.door.play = out => {
    if (lab.door.sent.length > 1) out.say("Nine.");
    else {
      between(lab, type);
      out.bytes(piece([{ functionCall: { name: "invoke", args: { operation: "comment.list", input: {} } } }]));
    }
    out.end();
  };
  await lab.send(request);
  await lab.ends(request);
  return { lab, request, told };
}
test("a second sending carries what stands there then, nothing of the first reading, and the answer learns of both", { tags: ["agent.offer", "agent.once"] }, async () => {
  const { lab, request, told } = await twice(new Rules(), (_, type) => type(REST, "Now it is typed."));
  deepStrictEqual([lab.state(request), lab.door.sent.length], [["answered", null], 2]);
  match(sent(lab, 0), /typed later/);
  match(sent(lab, 1), /Now it is typed/);
  doesNotMatch(sent(lab, 1), /typed later/);
  deepStrictEqual(told.map(text => [/typed later/.test(text), /Now it is typed/.test(text)]), [[true, false], [false, true]]);
});
test("neither sending carries a private note that is left out of a shared answer, and the answer isn't told of it", { tags: ["agent.once", "context.privacy"] }, async () => {
  const { lab, told } = await twice(new Rules(), () => undefined, "Offer: 41 boats."), out = [sent(lab, 0), sent(lab, 1), ...told];
  strictEqual(out.length, 4);
  for (const text of out) { match(text, /Nine of the boats pay/); doesNotMatch(text, /41 boats/); }
});
test("each sending is judged anew: what is withdrawn after the first keeps the second from leaving", { tags: ["agent.offer", "agent.once"] }, async () => {
  const rules = new Rules(), { lab, request } = await twice(rules, () => { rules.denies = forbids(getBlocks, "agent"); });
  await endsAs(lab, request, "changed", 1);
});
test("the storage of the worker never holds the question or what was read for it", { tags: ["alphaino.program", "context.privacy"] }, async () => {
  const lab = await harbour(), { request } = await aboutLine(lab, "stored");
  await lab.send(request);
  match(await answers(lab, request), /Nine of the boats pay/);
  const kept = JSON.stringify([...lab.disks.values()].map(({ writes }) => writes));
  match(kept, /Twelve/);
  doesNotMatch(kept, /Nine of the boats|typed later|Which paint/);
});

test("Stop while the sources are read sends nothing", { tags: ["agent.stop"] }, async () => {
  const of = contract({ id: "slow", gives: [give(privacy, { id: "slow.privacy", feature: "context.privacy", data: {} })] }), looks = Promise.withResolvers<void>(), goOn = Promise.withResolvers<void>();
  let isSlow = false;
  const slow: PrivacyClassifier = { classify: async (): Promise<Visibility> => { if (isSlow) { looks.resolve(); await goOn.promise; } return "shared"; } };
  const lab = await harbour([{ of, load: async () => ({ default: implement(of, () => ({ gives: { "slow.privacy": slow } })) }) }]), task = await taskIn(lab), { first } = await discussed(lab, task);
  const request = lab.on(first);
  await opening(lab, request, () => { isSlow = true; });
  await lab.soon(looks.promise, 100);
  await lab.soon(lab.port().stop(request.ask.request), 100);
  deepStrictEqual(lab.state(request), ["stopped", null]);
  goOn.resolve();
  await lab.pass();
  strictEqual(lab.door.sent.length, 0);
});

test("a question that is posted into a private discussion after the terms were shown is read with what stood there, and none of it counts as newer", { tags: ["agent.offer", "context.privacy"] }, async () => {
  const lab = await harbour();
  lab.notes.files.set(PRIVATE, "Offer: 41 boats.");
  const { file } = (await lab.soon(lab.orbit.me.call(ensureFile, { path: PRIVATE }))).out, { thread, first } = await discussed(lab, file);
  strictEqual(lab.orbit.me.get(comments, first)!.$.private, true);
  const request = asked(lab, about(thread), here({ to: "file", file })), seal = await lab.sealed(request);
  await reply(lab, thread, WORDS, asking);
  strictEqual(await create(lab, request, seal), null);
  await lab.ends(request, 9_000);
  match(sent(lab), /old paint[^]*41 boats/);
  deepStrictEqual([lab.door.sent.length, unread(lab, request), lab.kept(request)?.why], [1, 0, "private"]);
});
test("where the person may send a question to a model and his agent may not, nothing is offered and nothing goes out", { tags: ["agent.offer", "agent.request"] }, async () => {
  const rules = new Rules(), lab = await harbour([rules.part]), task = await taskIn(lab), request = lab.request({ key: asking, about: [about(task)] });
  rules.denies = forbids(sendQuestion, "agent");
  deepStrictEqual(await lab.soon(lab.port().offer(request)), { cannot: "rule", says: SAYS });
  untouched(lab);
});
for (const who of ["agent", "person"] as const) test(`a rule against the ${who} that comes after the click still keeps the question back, and says so`, { tags: ["agent.once", "agent.progress"] }, async () => {
  const rules = new Rules(), lab = await harbour([rules.part]), task = await taskIn(lab);
  const request = lab.request({ key: asking, about: [about(task)] });
  await opening(lab, request, () => { rules.denies = forbids(sendQuestion, who); });
  await endsAs(lab, request, "rule");
  rules.denies = () => false;
  lab.fault.open = undefined;
  const next = await lab.send(lab.request({ key: "next", about: [about(task)] }));
  await lab.ends(next, 9_000);
  deepStrictEqual([lab.state(next), lab.door.sent.length], [["answered", null], 1]);
});

test("a private note can answer its owner's chat, never a comment, and Undo removes just that turn", { tags: ["alphaino.live-answer", "context.privacy"] }, async t => {
  const lab = await harbour(), { me } = lab.orbit;
  t.after(() => lab.device.close());
  lab.notes.files.set(PRIVATE, NOW);
  const { handle } = await wholeNote(lab, PRIVATE), chosen = { ...handle, why: "chosen" as const };
  const { turn, chat } = (await lab.soon(me.call(createQuestion, { words: WORDS, about: [chosen] }))).out;
  const sent = await lab.send(lab.request({ key: turn, words: WORDS, about: [about(turn), chosen] }));
  await lab.ends(sent);
  await lab.pass();
  const read = async () => (await lab.soon(me.call(getChat, { chat }))).out.turns.map(item => item.turn);
  match(lab.door.sent[0]!.event.body, /Nine of the boats pay/);
  deepStrictEqual(await read(), [turn, answerOf(sent.ask.request)]);
  deepStrictEqual(lab.said(), []);
  const undo = await lab.soon(lab.answering.undoing(sent.ask.request, me));
  await lab.soon(undo!(lab.orbit.press()));
  deepStrictEqual(await read(), [turn]);
});

for (const reason of ["changed source", "withdrawn permission", "deleted chat", "cited source"]) {
  test(`a chat at the last moment: ${reason}`, { tags: ["alphaino.program", "alphaino.answer-sources"] }, async t => {
    const rules = new Rules(), lab = await harbour([rules.part]), { me } = lab.orbit, { handle, pane } = await wholeNote(lab);
    t.after(() => lab.device.close());
    me.live(readings, {}, () => undefined);
    const chosen = { ...handle, why: "chosen" as const };
    const { turn, chat } = (await lab.soon(me.call(createQuestion, { words: WORDS, about: [chosen] }))).out;
    const request = lab.request({ key: turn, words: WORDS, about: [about(turn), chosen] });
    if (reason === "deleted chat") {
      const seal = await lab.sealed(request);
      await lab.soon(me.call(deleteChat, { chat }, { expect: me.get(chats, chat)!.$.revision }));
      await create(lab, request, seal);
      await lab.pass();
      strictEqual(lab.door.sent.length, 0);
      return;
    }
    const seen: (string | null)[] = [];
    lab.answering.follow(request.ask.request, text => seen.push(text));
    lab.door.play = sent => { sent.say("Nine ⟦", "1⟧."); sent.end(); };
    lab.door.between = () => {
      if (reason === "changed source") pane.type({ from: 0, to: 0, insert: "NEW\n" });
      if (reason === "withdrawn permission") rules.denies = forbids(getChat, "agent");
    };
    await lab.send(request);
    await lab.ends(request);
    strictEqual(lab.door.sent.length, reason === "cited source" ? 1 : 0, String(lab.state(request)));
    if (reason === "cited source") {
      match(sent(lab), /Nine of the boats pay/);
      const row = me.get(readings, readingOf(request.ask.request));
      strictEqual(row?.left, 0);
      strictEqual(row?.sources[0]?.cited, true);
      strictEqual(seen.some(text => text?.includes("⟦")), false);
      strictEqual(seen.some(text => text?.includes("Harbour")), true);
    }
  });
}
