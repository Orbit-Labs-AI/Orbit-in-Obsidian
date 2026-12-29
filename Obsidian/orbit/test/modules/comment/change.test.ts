import assert from "node:assert/strict";
import test from "node:test";
import { comments, createComment, deleteComment, deleteThread, listWordings, replyTo, updateComment } from "../../../src/contracts/comment.ts";
import { AGENT, NOTE_A, PRIVATE_NOTE, refused, start } from "./peers.ts";

test("an edit replaces exactly the wording I saw, not later replies; history survives restart and disappears on deletion", { tags: ["comment.edit"] }, async () => {
  const { one } = await start(["gh-ann"]);
  const { comment, thread } = (await one.call(createComment, { on: { item: NOTE_A }, text: "Before" })).out;
  const expect = one.comment(comment)!.$.revision;
  await one.call(replyTo, { thread, after: comment, text: "Reply" });
  await assert.rejects(one.call(updateComment, { comment, text: "Unreviewed" }), refused("unseen"));
  await assert.rejects(one.call(updateComment, { comment, text: "   " }, { expect }), refused("empty"));
  await one.call(updateComment, { comment, text: "After  \n" }, { expect });
  await assert.rejects(one.call(updateComment, { comment, text: "Stale" }, { expect }), refused("changed"));
  assert.equal(one.comment(comment)?.said.text, "After  \n");
  await one.device.close();
  await one.open();
  const first = (await one.call(listWordings, { comment, most: 1 })).out;
  assert.deepEqual(first.wordings.map(row => row.text), ["After  \n"]);
  assert.ok(first.more);
  const second = (await one.call(listWordings, { comment, after: first.more })).out;
  assert.deepEqual(second.wordings.map(row => row.text), ["Before"]);
  assert.equal(second.more, null);
  await one.call(deleteComment, { comment }, { expect: [one.comment(comment)!.$.revision, one.thread(thread)!.$.revision] });
  await assert.rejects(one.call(listWordings, { comment }), refused("missing"));
});

test("only the exact agent may revise its reply, and only until its owner revises it", { tags: ["comment.agent-write", "comment.edit"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const root = (await one.call(createComment, { on: { item: NOTE_A }, text: "Question" })).out;
  const { comment } = (await one.as(AGENT)(replyTo, { thread: root.thread, text: "First answer" })).out;
  const revision = () => ({ expect: one.comment(comment)!.$.revision });
  await assert.rejects(one.as(AGENT)(updateComment, { comment: root.comment, text: "Mine?" }, { expect: one.comment(root.comment)!.$.revision }), refused("not-yours"));
  await assert.rejects(one.as({ ...AGENT, agent: { id: "other" } })(updateComment, { comment, text: "Mine?" }, revision()), refused("not-yours"));
  await one.as(AGENT)(updateComment, { comment, text: "Better answer" }, revision());
  await one.call(updateComment, { comment, text: "Owner's edit" }, revision());
  await assert.rejects(one.as(AGENT)(updateComment, { comment, text: "Overwrite" }, revision()), refused("changed-by-person"));
  await meet();
  await assert.rejects(two.call(updateComment, { comment, text: "Overwrite" }, { expect: two.comment(comment)!.$.revision }), refused("not-yours"));
  assert.equal(two.comment(comment)!.said.text, "Owner's edit");
  const result = (await two.call(listWordings, { comment })).out;
  assert.equal(result.wordings[0]?.text, "Owner's edit");
  assert.equal(result.wordings.at(-1)?.text, "First answer");
});

test("a private wording stays private; a hidden thread offers neither edits nor earlier text", { tags: ["comment.edit"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const { comment, thread } = (await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Private" })).out;
  await one.call(updateComment, { comment, text: "New secret" }, { expect: one.comment(comment)!.$.revision });
  assert.equal(one.device.orbit.me.get(comments, comment)!.$.private, true);
  await meet();
  await assert.rejects(two.call(listWordings, { comment }), refused("missing"));
  await one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await assert.rejects(one.call(listWordings, { comment }), refused("missing"));
  await assert.rejects(one.call(updateComment, { comment, text: "Hidden" }, { expect: one.comment(comment)!.$.revision }), refused("missing"));
});
