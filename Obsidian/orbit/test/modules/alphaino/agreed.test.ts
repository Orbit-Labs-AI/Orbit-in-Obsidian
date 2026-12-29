import { deepStrictEqual, doesNotMatch, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { reasons, type Why } from "../../../src/contracts/agent.ts";
import { sendQuestion } from "../../../src/contracts/alphaino.ts";
import { commentOf, comments, createComment, deleteComment, replyTo, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { privacy, readDiscussion, type PrivacyClassifier, type Visibility } from "../../../src/contracts/context.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import type { Handle, NewRequest } from "../../../src/contracts/mention.ts";
import { contract, give, implement, type Guard, type Key, type Module } from "../../../src/kernel/index.ts";
import { piece } from "./door.ts";
import { about, aboutLine, harbour, LINE, NOTE, taskIn, type Harbour } from "./harbour.ts";

const WORDS = "@AlphainO Which paint?", LATE = "LATE: take the green one";
const SAYS = { zh: "这个 Agent 不能联系模型", en: "This agent may not reach a model" };
const sent = (lab: Harbour): string => lab.door.sent.map(({ event }) => event.body).join("\n");

class Rules {
  denies: (asked: Parameters<Guard["may"]>[0]) => boolean = () => false;
  readonly part: Module;
  constructor() {
    const of = contract({ id: "access", guards: true });
    this.part = { of, load: async () => ({ default: implement(of, () => ({ guard: { may: asked => this.denies(asked) ? { yes: false, code: "not-allowed", says: SAYS } : { yes: true }, sees: () => true } })) }) };
  }
}
const forbids = (operation: { readonly id: string }, who: "agent" | "person"): Rules["denies"] => asked => asked.operation.id === operation.id && who === (asked.by.agent ? "agent" : "person");

async function discussed(lab: Harbour, on: Key): Promise<{ readonly thread: ThreadKey; readonly first: CommentKey }> {
  const { comment, thread } = (await lab.soon(lab.orbit.me.call(createComment, { on: { item: on }, text: "The old paint peels." }))).out;
  return { thread, first: comment };
}
const reply = (lab: Harbour, thread: ThreadKey, text: string, comment?: CommentKey) => lab.soon(lab.orbit.me.call(replyTo, { thread, text, ...(comment && { comment }) }));
const remove = (lab: Harbour, comment: CommentKey, ms?: number) => lab.soon(lab.orbit.me.call(deleteComment, { comment }, { expect: lab.orbit.me.get(comments, comment)!.$.revision }), ms);
const create = (lab: Harbour, request: NewRequest, seal: string) => lab.soon(lab.port().create(request, seal));
const untouched = (lab: Harbour) => deepStrictEqual([lab.door.sent.length, lab.workers.started, lab.said()], [0, [], []]);
async function endsAs(lab: Harbour, request: NewRequest, why: Why, sends = 0): Promise<void> {
  await lab.ends(request, 9_000);
  await lab.pass();
  deepStrictEqual([lab.state(request), lab.door.sent.length, lab.said()], [["failed", why], sends, []]);
}

const asking = commentOf("asking"), shapes: Record<string, (task: Key, thread: ThreadKey, first: CommentKey) => readonly [Handle, ...Handle[]]> = {
  "in the thread that is replied to": (task, thread) => [about(asking), about(thread), about(task)],
  "in a thread on the task that is asked about": task => [about(asking), about(task)],
  "in a thread that was chosen": (task, thread) => [about(task), about(thread, "chosen")],
  "in the thread of a comment that was chosen": (task, _, first) => [about(task), about(first, "chosen")],
};
for (const [where, handles] of Object.entries(shapes)) test(`a reply that comes ${where} after the terms were shown isn't sent before the person has agreed again`, { tags: ["agent.offer", "alphaino.program"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread, first } = await discussed(lab, task);
  const request = lab.request({ key: asking, words: WORDS, about: handles(task, thread, first) }), seal = await lab.sealed(request);
  await reply(lab, thread, LATE);
  await reply(lab, thread, WORDS, asking);
  strictEqual(await create(lab, request, seal), "plan-changed");
  untouched(lab);
  await lab.send(request);
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  match(sent(lab), /The old paint peels[^]*LATE|LATE[^]*The old paint peels/);
});

test("a reply that was deleted after the terms were shown asks the person again", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread } = await discussed(lab, task), { comment } = (await reply(lab, thread, "It has to dry for a day.")).out;
  const request = lab.request({ key: asking, words: WORDS, about: [about(asking), about(thread), about(task)] }), seal = await lab.sealed(request);
  await remove(lab, comment);
  strictEqual(await create(lab, request, seal), "plan-changed");
  untouched(lab);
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

test("a question whose posted words aren't the confirmed ones asks the person again", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread } = await discussed(lab, task);
  const request = lab.request({ key: asking, words: WORDS, about: [about(asking), about(thread), about(task)] }), seal = await lab.sealed(request);
  await reply(lab, thread, `${LATE}:\n${WORDS}`, asking);
  strictEqual(await create(lab, request, seal), "plan-changed");
  untouched(lab);
});

/** Stops a question whose worker is still opening, so that the next one is agreed to and has to wait for that worker. */
async function waiting(rules = new Rules()) {
  const lab = await harbour([rules.part]), task = await taskIn(lab), { thread, first } = await discussed(lab, task), gate = Promise.withResolvers<void>();
  lab.fault.open = () => gate.promise;
  const old = await lab.send(lab.request({ key: "old", about: [about(first), about(task)] }));
  await lab.until("the old worker opens", () => lab.locks.size === 1);
  await lab.soon(lab.port().stop(old.ask.request), 100);
  lab.fault.open = undefined;
  const request = lab.request({ key: asking, words: WORDS, about: [about(first), about(task)] }), offered = await lab.soon(lab.port().offer(request), 100);
  strictEqual("seal" in offered && await lab.soon(lab.port().create(request, offered.seal), 100), null);
  deepStrictEqual([lab.workers.started.length, lab.door.sent.length], [1, 0]);
  return { lab, request, thread, first };
}
test("what the agent may no longer read when the worker before has gone isn't sent", { tags: ["agent.once", "agent.offer"] }, async () => {
  const rules = new Rules(), { lab, request } = await waiting(rules);
  rules.denies = forbids(readDiscussion, "agent");
  await endsAs(lab, request, "changed");
  strictEqual(lab.workers.started.length, 1);
  match(reasons.changed.en, /may read have changed/);
});
for (const who of ["agent", "person"] as const) test(`a rule against the ${who} that comes while the run waits for the worker before starts no other worker`, { tags: ["agent.once"] }, async () => {
  const rules = new Rules(), { lab, request } = await waiting(rules);
  rules.denies = forbids(sendQuestion, who);
  await endsAs(lab, request, "rule");
  strictEqual(lab.workers.started.length, 1);
});
test("a reply that comes while the run waits for the worker before isn't sent unseen", { tags: ["agent.offer"] }, async () => {
  const { lab, request, thread } = await waiting();
  await lab.soon(lab.orbit.me.call(replyTo, { thread, text: LATE }), 50);
  await endsAs(lab, request, "changed");
});

/** Holds the worker while it opens its storage: everything has been read, and nothing has gone out. */
async function opening(lab: Harbour, request: NewRequest, meanwhile: () => unknown): Promise<void> {
  const gate = Promise.withResolvers<void>();
  lab.fault.open = () => gate.promise;
  await lab.send(request);
  await lab.until("the worker opens", () => lab.locks.size === 1);
  await meanwhile();
  gate.resolve();
}
test("a paragraph that is deleted before the question leaves isn't sent", { tags: ["agent.offer", "agent.once"] }, async () => {
  const lab = await harbour(), { request, type } = await aboutLine(lab, "gone-later");
  await opening(lab, request, () => type(LINE, ""));
  await endsAs(lab, request, "changed");
});
for (const [what, meanwhile] of Object.entries({
  "a line of the thread that is deleted": (lab, first) => remove(lab, first, 50),
  "the question itself, deleted": lab => remove(lab, asking, 50),
} satisfies Record<string, (lab: Harbour, first: CommentKey) => Promise<unknown>>)) test(`${what} before the question leaves isn't sent`, { tags: ["agent.offer", "agent.once"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread } = await discussed(lab, task), { comment } = (await reply(lab, thread, "It has to dry for a day.")).out;
  await reply(lab, thread, WORDS, asking);
  const request = lab.request({ key: asking, words: WORDS, about: [about(asking), about(thread), about(task)] });
  await opening(lab, request, () => meanwhile(lab, comment));
  await endsAs(lab, request, "changed");
});
test("a reply that comes after everything was read is neither sent nor a reason to give up", { tags: ["agent.offer"] }, async () => {
  const lab = await harbour(), task = await taskIn(lab), { thread, first } = await discussed(lab, task), request = lab.request({ key: asking, about: [about(first), about(task)] });
  await opening(lab, request, () => lab.soon(lab.orbit.me.call(replyTo, { thread, text: LATE }), 50));
  await lab.ends(request);
  deepStrictEqual(lab.state(request), ["answered", null]);
  doesNotMatch(sent(lab), /LATE/);
});

test("each sending is judged anew: what is withdrawn after the first keeps the second from leaving", { tags: ["agent.offer", "agent.once"] }, async () => {
  const rules = new Rules(), lab = await harbour([rules.part]), task = await taskIn(lab), { first } = await discussed(lab, task);
  lab.door.play = out => {
    rules.denies = forbids(readDiscussion, "agent");
    out.bytes(piece([{ functionCall: { name: "invoke", args: { operation: "comment.list", input: {} } } }]));
    out.end();
  };
  const request = await lab.send(lab.request({ key: asking, about: [about(first), about(task)] }));
  await endsAs(lab, request, "changed", 1);
});

test("Stop while the sources are looked at once more sends nothing", { tags: ["agent.stop"] }, async () => {
  const of = contract({ id: "slow", gives: [give(privacy, { id: "slow.privacy", feature: "context.privacy", data: {} })] }), looks = Promise.withResolvers<void>(), goOn = Promise.withResolvers<void>();
  let isSlow = false;
  const slow: PrivacyClassifier = { classify: async (): Promise<Visibility> => { if (isSlow) { looks.resolve(); await goOn.promise; } return "shared"; } };
  const lab = await harbour([{ of, load: async () => ({ default: implement(of, () => ({ gives: { "slow.privacy": slow } })) }) }]), task = await taskIn(lab), { first } = await discussed(lab, task);
  const request = lab.request({ key: asking, about: [about(first), about(task)] });
  await opening(lab, request, () => { isSlow = true; });
  await lab.soon(looks.promise, 100);
  await lab.soon(lab.port().stop(request.ask.request), 100);
  deepStrictEqual(lab.state(request), ["stopped", null]);
  goOn.resolve();
  await lab.pass();
  strictEqual(lab.door.sent.length, 0);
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
