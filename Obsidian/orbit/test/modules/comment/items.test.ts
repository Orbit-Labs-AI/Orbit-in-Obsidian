import assert from "node:assert/strict";
import { test } from "node:test";
import { commentOf, comments, createComment, threads } from "../../../src/contracts/comment.ts";
import { createTask } from "../../../src/contracts/task.ts";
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
