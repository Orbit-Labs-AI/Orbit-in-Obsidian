import assert from "node:assert/strict";
import { test } from "node:test";
import { placeAnswer, viewAnswer } from "../../../src/contracts/answer.ts";
import { commentModule, commentOf, comments, createComment, deleteComment, deleteThread, replyTo, threads, visibleComment } from "../../../src/contracts/comment.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { taskModules } from "../task/fixture.ts";
import { Device } from "../../kit/world/world.ts";
import { about, aboutLine, harbour, NOTE, taskIn } from "../alphaino/harbour.ts";

const OLD = "The delivery costs 45 coins.", ANSWER = "That is 45 coins.", ASK = "@AlphainO What does it cost?";

for (const how of ["comment", "thread", "synced comment", "new reply"]) test(`while the answer is being written, the sources that went out still have to be visible: ${how}`, { tags: ["agent.answer-in-note", "context.pack"] }, async () => {
  const lab = await harbour(), { me } = lab.orbit, task = await taskIn(lab);
  const { thread, comment } = (await lab.soon(me.call(createComment, { on: { item: task }, text: OLD }))).out;
  const note = how === "thread", asking = commentOf("which-price");
  const target = note ? (await aboutLine(lab, "question")).request.ask.about[0] : about(asking);
  const sent = lab.request({ key: asking, words: ASK, answer: note ? "below" : "reply", about: [target, about(task, "chosen"), about(thread, "chosen")] });
  const seal = await lab.sealed(sent);
  if (!note) await lab.soon(me.call(replyTo, { thread, after: comment, text: ASK, comment: asking }));
  const hub = new Hub(lab.world);
  const second = how === "synced comment" && new Device(lab.world, [...taskModules, { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) }], me.me);
  if (second) {
    await second.open();
    await lab.soon(second.orbit.part("comment").start());
    await hub.meet(lab.device, "git");
    await hub.meet(second, "git");
    await lab.pass();
    assert.ok(second.orbit.me.get(comments, comment));
  }
  lab.door.play = out => { out.say(ANSWER); };
  assert.equal(await lab.soon(lab.port().create(sent, seal)), null);
  await lab.until("sent to the model", () => lab.door.sent.length === 1);
  assert.ok(lab.door.sent[0]!.event.body.includes(OLD));
  const by = second ? second.orbit.me : me, rev = by.get(threads, thread)!.$.revision;
  if (note) await lab.soon(by.call(deleteThread, { thread }, { expect: rev }));
  else if (how === "new reply") await lab.soon(by.call(replyTo, { thread, text: "Prices changed." }));
  else await lab.soon(by.call(deleteComment, { comment }, { expect: [rev, by.get(comments, comment)!.$.revision] }));
  if (second) {
    await hub.meet(second, "git");
    await hub.meet(lab.device, "git");
    await lab.pass();
  }
  if (how !== "new reply") assert.equal(visibleComment(me, comment), undefined);
  lab.door.sent[0]!.end();
  await lab.ends(sent);
  await lab.pass();
  if (how === "new reply") {
    assert.equal(lab.said()[0]?.text, ANSWER);
    return;
  }
  assert.equal(lab.notes.files.get(NOTE)!.includes(ANSWER), false);
  assert.equal(lab.said().length, 0);
  const { request } = sent.ask;
  for (const reopen of [false, true]) {
    if (reopen) await lab.again();
    const { out } = await lab.soon(lab.orbit.me.call(viewAnswer, { request }));
    assert.deepEqual([lab.kept(sent)?.state, out.why, out.text], ["kept", "removed", ANSWER]);
    assert.ok(out.seen);
    const answers = [...lab.device.local.names("kernel/device.agent.answers/"), "kernel/device.answers/agent.answers"].map(path => lab.device.local.peek(path) ?? "").join("");
    assert.ok(!answers.includes(OLD));
    if (reopen) await lab.soon(lab.orbit.me.call(placeAnswer, { request, seen: out.seen }, { press: lab.orbit.press() }));
  }
  assert.equal(note ? lab.notes.files.get(NOTE)!.includes(ANSWER) : lab.said()[0]?.text === ANSWER, true);
  if (second) await second.close();
});
