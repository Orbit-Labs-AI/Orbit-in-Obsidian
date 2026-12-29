import assert from "node:assert/strict";
import { test } from "node:test";
import { commentOf, comments, createComment, getThread, replyTo, resolveThread, threads } from "../../../src/contracts/comment.ts";
import { createTask, deleteTask, tasks } from "../../../src/contracts/task.ts";
import { createProject } from "../../../src/contracts/project.ts";
import { resolveConflict, undo } from "../../../src/kernel/index.ts";
import { desk as decisions } from "../decision/fixture.ts";
import { Desk, TEXT } from "../agent/desk.ts";
import { taskModules } from "../task/fixture.ts";

test("a team task question reaches the local agent and its one answer stays in the original shared discussion", { tags: ["comment.in-item", "agent.answer-in-note"] }, async () => {
  const desk = new Desk({ more: taskModules.filter(module => module.of.id !== "access") });
  const setup = desk.device.setup.bind(desk.device);
  desk.device.setup = () => ({ ...setup(), workspace: { kind: "team", name: "Harbour" } });
  await desk.open();
  try {
    const { me } = desk.orbit;
    const item = (await desk.soon(me.call(createTask, { title: "Print the labels" }))).out.tasks[0]!;
    const question = (await desk.soon(me.call(createComment, { on: { item }, text: "@AlphainO How many labels?" }))).out;
    const sent = await desk.ask(question.comment);
    const [answer, more] = desk.by(TEXT);
    assert.ok(answer && !more);
    assert.equal(answer.thread, question.thread);
    assert.equal(answer.after, question.comment);
    assert.equal(answer.comment, commentOf(`${sent.ask.request}/reply`));
    assert.equal(me.get(threads, question.thread)?.on, item);
    assert.equal(me.get(comments, answer.comment)?.$.made.by?.agent?.id, "alphaino");
    assert.equal(answer.$.private, false);
    assert.deepEqual(desk.state(sent), ["answered", null]);
  } finally {
    await desk.device.close();
  }
});

test("only the owner can resolve both decision discussions at once, never another item or a reply that arrived meanwhile", { tags: ["comment.in-item", "comment.resolve"] }, async t => {
  const { a, b, decision, meet } = await decisions();
  t.after(async () => { await a.device.close(); await b.device.close(); });
  const first = (await a.call(createComment, { on: { item: decision }, text: "Paper?" })).out.thread;
  const second = (await a.call(createComment, { on: { item: decision }, text: "Ink?" })).out.thread;
  const item = (await a.call(createProject, { name: "Press" })).out.project;
  const other = (await a.call(createComment, { on: { item }, text: "Next edition" })).out.thread;
  await meet();
  assert.equal((await b.call(getThread, { thread: first })).out.comments[0]!.text, "Paper?");
  const seen = (who: typeof a, last = second) => ({ expect: [first, last].map(key => who.me.get(threads, key)!.$.revision) });
  const both = { thread: first, also: [second] };
  await assert.rejects(b.call(resolveThread, both, seen(b)), { code: "not-allowed" });
  await assert.rejects(a.call(resolveThread, { thread: first, also: [other] }, seen(a, other)), { code: "other-item" });
  const old = seen(a);
  await a.call(replyTo, { thread: second, text: "One more question" });
  await assert.rejects(a.call(resolveThread, both, old), { code: "changed" });
  assert.ok(!a.me.get(threads, first)!.resolved);
  const result = await a.call(resolveThread, both, seen(a));
  assert.ok(a.me.get(threads, first)!.resolved && a.me.get(threads, second)!.resolved);
  assert.ok(!a.me.get(threads, other)!.resolved);
  await a.call(undo, { act: result.act! });
  assert.ok(!a.me.get(threads, first)!.resolved && !a.me.get(threads, second)!.resolved);
});

test("neither undo nor choosing a wording can change a discussion whose item was withdrawn", { tags: ["comment.in-item", "comment.resolve"] }, async t => {
  const { a, b } = await decisions();
  t.after(async () => { await a.device.close(); await b.device.close(); });
  const item = (await a.call(createTask, { title: "Print" })).out.tasks[0]!;
  const first = await a.call(createComment, { on: { item }, text: "Paper?" });
  await a.call(deleteTask, { tasks: [item] }, { expect: a.me.get(tasks, item)!.$.revision });
  await assert.rejects(a.call(undo, { act: first.act! }), { code: "deleted" });
  const key = first.out.comment;
  await assert.rejects(a.call(resolveConflict, { of: comments.id, key, field: "said", take: "shown" }, {
    expect: a.me.get(comments, key)!.$.revision,
  }), { code: "deleted" });
  assert.equal(a.me.get(comments, key)?.said.text, "Paper?");
});
