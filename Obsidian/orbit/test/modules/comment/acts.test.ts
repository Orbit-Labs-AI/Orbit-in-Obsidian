import assert from "node:assert/strict";
import test from "node:test";
import { commentLink, commentModule, createComment, deleteComment, deleteThread, openThread, reactTo, updateComment, type ThreadKey } from "../../../src/contracts/comment.ts";
import { linkAddress, readLink } from "../../../src/contracts/links.ts";
import { NOTE_A, PRIVATE_NOTE, refused, start } from "./peers.ts";

test("each participant can change or remove only their own reaction; a hidden thread accepts none", { tags: ["comment.react"] }, async () => {
  const { one, two, meet } = await start(["gh-ann", "gh-bo"]);
  const { comment, thread } = (await one.call(createComment, { on: { item: NOTE_A }, text: "A harbour" })).out;
  await meet();
  const mark = (who: typeof one, reaction: "like" | "dislike" | null) =>
    who.call(reactTo, { comment, reaction }, { expect: who.comment(comment)!.$.revision });
  await mark(one, "like");
  await mark(two, "like");
  await meet();
  for (const who of [one, two]) assert.deepEqual({ ...who.comment(comment)!.reactions }, { "gh-ann": "like", "gh-bo": "like" });
  await mark(two, "dislike");
  await mark(one, null);
  await meet();
  assert.deepEqual({ ...one.comment(comment)!.reactions }, { "gh-bo": "dislike" });
  await one.call(deleteThread, { thread }, { expect: one.thread(thread)!.$.revision });
  await assert.rejects(mark(one, "like"), refused("missing"));
});

test("a stale reaction cannot replace my own newer mark or react to a wording I have not read", { tags: ["comment.react"] }, async () => {
  const { one } = await start(["me"]);
  const { comment } = (await one.call(createComment, { on: { item: NOTE_A }, text: "A harbour" })).out;
  const expect = one.comment(comment)!.$.revision;
  await assert.rejects(one.call(reactTo, { comment, reaction: "like" }), refused("unseen"));
  await one.call(reactTo, { comment, reaction: "like" }, { expect });
  await assert.rejects(one.call(reactTo, { comment, reaction: null }, { expect }), refused("changed"));
  const seen = one.comment(comment)!.$.revision;
  await one.call(updateComment, { comment, text: "Other words" }, { expect: seen });
  await assert.rejects(one.call(reactTo, { comment, reaction: "dislike" }, { expect: seen }), refused("changed"));
});

test("a copied link opens the exact comment on another device but never private or deleted text", { tags: ["comment.jump", "comment.copy"] }, async () => {
  const shown: ThreadKey[] = [];
  const { one, two, meet } = await start(["me", "me"], { moduleOptions: { window: {
    async openNew() { throw new Error("not a new thread"); },
    async toggleMargin() { throw new Error("not the margin"); },
    async openList() { throw new Error("not the list"); },
    async openOnBlock() { throw new Error("not a new passage"); },
    async openThread({ thread }) { shown.push(thread); return { shown: "here" }; },
  } } });
  const link = commentLink;
  assert.ok(commentModule.gives.some(offer => offer === link));
  const target = (await one.call(createComment, { on: { item: NOTE_A }, text: "Read this" })).out;
  const secret = (await one.call(createComment, { on: { item: PRIVATE_NOTE }, text: "Stay private" })).out;
  await meet();
  const address = linkAddress(link, target, "Harbour");
  assert.doesNotMatch(address, /Read|This|\.md/);
  const input = readLink(link, address)!;
  assert.equal(readLink(link, address + "&fromLink=false")?.fromLink, true);
  assert.deepEqual(input, { ...target, fromLink: true });
  await two.call(openThread, input);
  await assert.rejects(one.call(openThread, readLink(link, linkAddress(link, secret, "Harbour"))!), refused("private"));
  await one.call(deleteComment, { comment: target.comment }, { expect: [one.comment(target.comment)!.$.revision, one.thread(target.thread)!.$.revision] });
  await assert.rejects(one.call(openThread, input), refused("missing"));
  assert.deepEqual(shown, [target.thread]);
});

test("two devices of one person keep the later mark, with no question", { tags: ["comment.react"] }, async () => {
  const { one, two, meet, world } = await start(["me", "me"]);
  const { comment } = (await one.call(createComment, { on: { item: NOTE_A }, text: "A harbour" })).out;
  await meet();
  await one.call(reactTo, { comment, reaction: "like" }, { expect: one.comment(comment)!.$.revision });
  world.now += 60_000;
  await two.call(reactTo, { comment, reaction: "dislike" }, { expect: two.comment(comment)!.$.revision });
  await meet();
  for (const peer of [one, two]) {
    assert.deepEqual({ ...peer.comment(comment)!.reactions }, { me: "dislike" });
    assert.equal(peer.comment(comment)!.$.open.length, 0);
  }
});
