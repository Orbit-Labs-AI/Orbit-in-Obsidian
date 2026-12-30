import assert from "node:assert/strict";
import test from "node:test";
import { commentModule, comments, createComment, deleteComment, deleteThread, listWordings, replyTo, updateComment } from "../../../src/contracts/comment.ts";
import { undo, type Change } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { forged, join, SignedSeat, sync } from "../identity/signed-seats.ts";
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
  const unchanged = await one.call(updateComment, { comment, text: "First answer" }, revision());
  assert.equal(unchanged.act, undefined);
  assert.equal((await one.call(listWordings, { comment })).out.wordings.length, 1);
  await one.as(AGENT)(updateComment, { comment, text: "Better answer" }, revision());
  await one.call(updateComment, { comment, text: "Owner's edit" }, revision());
  await assert.rejects(one.as(AGENT)(updateComment, { comment, text: "Overwrite" }, revision()), refused("changed-by-person"));
  await meet();
  await assert.rejects(two.call(updateComment, { comment, text: "Overwrite" }, { expect: two.comment(comment)!.$.revision }), refused("not-yours"));
  assert.equal(two.comment(comment)!.said.text, "Owner's edit");
  const result = (await two.call(listWordings, { comment })).out;
  assert.equal(result.wordings[0]?.text, "Owner's edit");
  assert.deepEqual(result.wordings.map(row => row.text), ["Owner's edit", "Better answer", "First answer"]);
});

test("an earlier wording names whoever has proven it, on his own computer too, and nobody where nobody has", { tags: ["comment.edit"] }, async t => {
  const world = new SigningWorld(4132), kit = [{ of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) }];
  const ann = await SignedSeat.at(world, "Ann", kit), bob = await SignedSeat.at(world, "Bob", kit);
  t.after(async () => { await ann.close(); await bob.close(); });
  await join(ann, bob);
  const { comment } = await bob.call(createComment, { on: { item: NOTE_A }, text: "First" });
  await bob.call(updateComment, { comment, text: "Second" }, { expect: bob.me.get(comments, comment)!.$.revision });
  await sync(ann, bob);
  const wordings = async (seat: SignedSeat) => (await seat.call(listWordings, { comment })).wordings.map(({ by, text }) => [text, by?.person, by?.name]);
  const real = [["Second", bob.person, "Bob"], ["First", bob.person, "Bob"]];
  assert.deepEqual(await wordings(ann), real);
  assert.deepEqual(await wordings(bob), real);
  const old = { from: "team/orbit-comments", place: "Thread.json", sum: "0".repeat(20), by: { person: "gh-dan" }, at: "2026-01-02T03:04:05.000Z" };
  const change = (text: string, more: Partial<Change> = {}): Change => ({ in: comments.id, id: comment, seen: [ann.me.get(comments, comment)!.$.last.act], set: { said: { text, names: [] } }, ...more });
  await world.finish(ann.device.orbit.store.commit({ op: "comment.import", via: "window", by: { person: ann.person }, do: [change("Brought over", { old })] }));
  world.now += 60_000;
  await ann.receive(forged(bob, "forgedchange", updateComment.id, change("Never said")), forged(bob, "forgedimport", "comment.import", change("Never brought over", { old })));
  const all = await wordings(ann), nobody = [null, "尚未识别的人"];
  assert.deepEqual(all.slice(2), [["Brought over", null, "dan"], ...real]);
  assert.deepEqual(all.slice(0, 2).sort(), [["Never brought over", ...nobody], ["Never said", ...nobody]]);
});

test("a private wording stays private; a hidden thread offers neither edits nor earlier text", { tags: ["comment.edit"] }, async () => {
  const { one, two, meet } = await start(["me", "me"]);
  const { comment, thread } = (await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Private" })).out;
  await one.call(updateComment, { comment, text: "New secret" }, { expect: one.comment(comment)!.$.revision });
  assert.equal(one.device.orbit.me.get(comments, comment)!.$.private, true);
  await meet();
  assert.deepEqual((await two.call(listWordings, { comment })).out.wordings.map(one => one.text), ["New secret", "Private"]);
  await assert.rejects(one.as({ person: "me", agent: { id: "other" } })(listWordings, { comment }), refused("missing"));
  const disk = one.device.disk;
  assert.equal(disk.names("log/").some(file => disk.peek(file)?.includes("New secret")), false);
  await one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await assert.rejects(one.call(listWordings, { comment }), refused("missing"));
  await assert.rejects(one.call(updateComment, { comment, text: "Hidden" }, { expect: one.comment(comment)!.$.revision }), refused("missing"));
});

test("a person can undo a change; changing privacy blocks both update and its undo", { tags: ["comment.edit"] }, async () => {
  let scope: "shared" | "private" = "shared";
  const { one } = await start(["me"], { moduleOptions: { privacy: () => scope, currentPrivacy: () => scope } });
  const { comment } = (await one.call(createComment, { on: { item: NOTE_A }, text: "First" })).out;
  const revision = () => ({ expect: one.comment(comment)!.$.revision });
  const edit = await one.call(updateComment, { comment, text: "Revised" }, revision());
  const revert = () => one.call(undo, { act: edit.act! }, { ...revision(), press: one.device.orbit.press() });
  scope = "private";
  await assert.rejects(one.call(updateComment, { comment, text: "Wrong scope" }, revision()), refused("private"));
  await assert.rejects(revert(), refused("private"));
  scope = "shared";
  await revert();
  assert.equal(one.comment(comment)?.said.text, "First");
});

test("concurrent changes on two credited devices of one person retain both versions and choose the later wording without asking", { tags: ["comment.edit"] }, async () => {
  const { one, two, meet, world } = await start(["gh-ann", "gh-ann"], {
    moduleOptions: { identity: { author: wrote => wrote.by?.person ?? null } },
  });
  const { comment } = (await one.call(createComment, { on: { item: NOTE_A }, text: "Original" })).out;
  await meet();
  await one.call(updateComment, { comment, text: "Earlier" }, { expect: one.comment(comment)!.$.revision });
  world.now += 60_000;
  await two.call(updateComment, { comment, text: "Later" }, { expect: two.comment(comment)!.$.revision });
  await meet();
  await meet();
  for (const peer of [one, two]) {
    const row = peer.comment(comment)!;
    assert.equal(row.said.text, "Later");
    assert.equal(row.$.open.some(issue => issue.is === "other-value" && issue.field === "said"), false);
    const history = (await peer.call(listWordings, { comment })).out.wordings;
    for (const text of ["Earlier", "Later", "Original"]) assert.ok(history.some(wording => wording.text === text));
  }
});
