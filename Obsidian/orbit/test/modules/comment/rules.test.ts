import assert from "node:assert/strict";
import test from "node:test";
import {
  commentModule, commentOf, createComment, deleteComment, deleteSays, deleteThread, deleted, draftOf, reopenThread, replyTo,
  resolveThread, restoreComment, restoreThread, restored, sourceOf, threadOf,
  type CommentKey, type ThreadKey,
} from "../../../src/contracts/comment.ts";
import {
  authorPerson, checkDeleteRight, checkDeleteThreadRight, isDurableKey, linesOf, mayChange, myIdsFor,
  namesFit, readable, sameAgain, sameSending, standingOf, unsettled,
} from "../../../src/modules/comment/rules.ts";
import type { By, Key, Open } from "../../../src/kernel/index.ts";

const ann: By = { person: "gh-ann" };
const bo: By = { person: "gh-bo" };
const hers: By = { person: "gh-ann", agent: { id: "alphaino" } };
const other: By = { person: "gh-ann", agent: { id: "codex" } };

const stamped = (by: By, old = false, act = "w.1", open: readonly Open[] = []) => ({
  $: {
    made: {
      act,
      n: 1,
      at: "2026-12-29T00:00:00.000Z",
      by,
      device: "dev-1",
      ...(old ? { old: { from: "team/comments", place: "p", by, at: "2026-12-28T00:00:00.000Z", sum: "0".repeat(20) } } : {}),
    },
    open,
  },
});

const row = (comment: string, after: string | null = null) => ({
  comment: comment as CommentKey,
  after: after as CommentKey | null,
});

test("deterministic comment and thread keys follow from sending key alone", { tags: ["comment.send-once"] }, () => {
  assert.equal(commentOf("request:1/reply"), commentOf("request:1/reply"));
  assert.equal(commentOf("request:1/reply"), sourceOf("comment", "request:1/reply"));
  assert.notEqual(commentOf("request:1/reply"), commentOf("request:2/reply"));
  assert.notEqual(sourceOf("comment", "same"), sourceOf("message", "same"));
  assert.match(commentOf("x"), /^comment:[a-z0-9]+$/);
  const first = commentOf("sending-1");
  assert.equal(threadOf(first), threadOf(first));
  assert.match(threadOf(first), /^thread:[a-z0-9]+$/);
  assert.notEqual(threadOf(first), threadOf(commentOf("sending-2")));
});

test("draft keys isolate drafts by person and target kind", { tags: ["comment.drafts"] }, () => {
  const all = [
    draftOf("a", { reply: "thread:1" }),
    draftOf("b", { reply: "thread:1" }),
    draftOf("a", { edit: "comment:1" }),
    draftOf("a", { on: "file:1" }),
    draftOf("a", { new: "selection:1" }),
  ];
  assert.equal(new Set(all.map(one => JSON.stringify(one))).size, 5);
  assert.deepEqual(all[0], ["comment", "a", "reply", "thread:1"]);
});

test("durable target keys accept record keys and reject file paths", { tags: ["comment.follow-note", "comment.write"] }, () => {
  assert.equal(isDurableKey("file:k7m2q9xd4p"), true);
  assert.equal(isDurableKey("task:it12bhwxblp5xmmv"), true);
  assert.equal(isDurableKey("decision:abc-123_x"), true);
  assert.equal(isDurableKey("Notes/daily.md"), false);
  assert.equal(isDurableKey("daily.md"), false);
  assert.equal(isDurableKey("file:notes/daily.md"), false);
  assert.equal(isDurableKey("file:../secret"), false);
  assert.equal(isDurableKey("file:"), false);
  assert.equal(isDurableKey(":abc"), false);
  assert.equal(isDurableKey("file:a b"), false);
  assert.equal(isDurableKey("FILE:abc"), false);
  assert.equal(isDurableKey(""), false);
});

test("sameAgain detects matching retries and rejects divergent wording, actor, parent, disputes or old records", { tags: ["comment.send-once"] }, () => {
  const base = {
    thread: "thread:t1",
    after: "comment:p1",
    said: { text: "Check totals", names: [{ from: 0, to: 5, target: { b: 2, a: 1 } }] },
    ...stamped(ann),
  };
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: "comment:p1",
    said: { text: "Check totals", names: [{ from: 0, to: 5, target: { a: 1, b: 2 } }] },
    by: ann,
  }), true);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: "comment:p2",
    said: base.said,
    by: ann,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: null,
    said: base.said,
    by: ann,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: "comment:p1",
    said: { text: "Different", names: [] },
    by: ann,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: "comment:p1",
    said: base.said,
    by: bo,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: "comment:p1",
    said: base.said,
    by: hers,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t2",
    after: "comment:p1",
    said: base.said,
    by: ann,
  }), false);
  assert.equal(sameAgain({ ...base, ...stamped(ann, true) }, {
    thread: "thread:t1",
    after: "comment:p1",
    said: base.said,
    by: ann,
  }), false);
  assert.equal(sameAgain({
    ...base,
    ...stamped(ann, false, "w.1", [{ is: "other-value", field: "said", value: { text: "Other", names: [] }, wrote: stamped(ann).$.made }]),
  }, {
    thread: "thread:t1",
    after: "comment:p1",
    said: base.said,
    by: ann,
  }), false);
});

test("sameSending requires live thread, exact kind, and settled non-old records for roots and replies", { tags: ["comment.send-once", "comment.write", "comment.reply"] }, () => {
  const on: Key<"file"> = "file:note1";
  const otherOn: Key<"file"> = "file:note2";
  const threadId: ThreadKey = "thread:t1";
  const said = { text: "Check totals", names: [{ from: 0, to: 5, target: { b: 2, a: 1 } }] };
  const makeThread = (opts: { on?: Key; old?: boolean; act?: string; open?: readonly Open[] } = {}) => ({
    on: opts.on ?? on,
    ...stamped(ann, opts.old ?? false, opts.act ?? "w.1", opts.open ?? []),
  });
  const makeComment = (opts: { thread?: ThreadKey | null; after?: CommentKey | null; about?: Key<"anchor"> | null; by?: By; old?: boolean; act?: string; open?: readonly Open[] } = {}) => ({
    thread: opts.thread === undefined ? threadId : opts.thread,
    after: opts.after === undefined ? null : opts.after,
    about: opts.about ?? null,
    said,
    ...stamped(opts.by ?? ann, opts.old ?? false, opts.act ?? "w.1", opts.open ?? []),
  });
  const rootNow = {
    thread: threadId,
    after: null,
    said: { text: "Check totals", names: [{ from: 0, to: 5, target: { a: 1, b: 2 } }] },
    by: ann,
    root: { on, reads: [] },
  };
  const replyNow = {
    thread: threadId,
    after: null,
    said,
    by: ann,
  };

  assert.equal(sameSending({ comment: makeComment(), thread: makeThread(), reads: [] }, rootNow), true);
  assert.equal(sameSending({ comment: makeComment(), thread: makeThread({ on: otherOn }), reads: [] }, rootNow), false);
  assert.equal(sameSending({ comment: makeComment(), thread: makeThread({ on: otherOn }), reads: [] }, rootNow, () => true), true);
  const forty = { words: "40" }, fifty = { words: "50" };
  assert.equal(sameSending({ comment: makeComment(), thread: makeThread(), reads: [forty] }, rootNow), false);
  assert.equal(sameSending({ comment: makeComment(), thread: makeThread(), reads: [] }, { ...rootNow, root: { on, reads: [forty] } }), false);
  assert.equal(sameSending({ comment: makeComment(), thread: makeThread(), reads: [forty, fifty] }, { ...rootNow, root: { on, reads: [forty, fifty] } }), true);
  assert.equal(sameSending({ comment: makeComment(), thread: makeThread(), reads: [fifty, forty] }, { ...rootNow, root: { on, reads: [forty, fifty] } }), false);
  assert.equal(sameSending({ comment: makeComment({ act: "w.2", about: "anchor:a1" }), thread: makeThread({ act: "w.1" }), reads: [] }, replyNow), false);
  assert.equal(sameSending({ comment: makeComment({ act: "w.2", about: "anchor:a1" }), thread: makeThread({ act: "w.1" }), reads: [] }, { ...replyNow, about: "anchor:a1" }), true);
  assert.equal(sameSending({ comment: makeComment(), thread: undefined, reads: [] }, rootNow), false);
  assert.equal(sameSending({ comment: makeComment({ old: true }), thread: makeThread(), reads: [] }, rootNow), false);
  assert.equal(sameSending({ comment: makeComment(), thread: makeThread({ old: true }), reads: [] }, rootNow), false);
  assert.equal(sameSending({ comment: makeComment({ act: "w.2" }), thread: makeThread({ act: "w.1" }), reads: [] }, rootNow), false);

  assert.equal(sameSending({ comment: makeComment({ act: "w.2" }), thread: makeThread({ act: "w.1" }), reads: [] }, replyNow), true);
  assert.equal(sameSending({ comment: makeComment({ act: "w.1" }), thread: makeThread({ act: "w.1" }), reads: [] }, replyNow), false);
  assert.equal(sameSending({ comment: makeComment({ act: "w.2" }), thread: undefined, reads: [] }, replyNow), false);
  assert.equal(sameSending({ comment: makeComment({ act: "w.2", after: "comment:p1" }), thread: makeThread({ act: "w.1" }), reads: [] }, { ...replyNow, after: "comment:p2" }), false);
  assert.equal(sameSending({ comment: makeComment({ act: "w.2", old: true }), thread: makeThread({ act: "w.1" }), reads: [] }, replyNow), false);

  const wrote = stamped(ann).$.made;
  for (const field of ["on"] as const) {
    assert.equal(
      sameSending({ comment: makeComment(), thread: makeThread({ open: [{ is: "other-value", field, value: otherOn, wrote }] }), reads: [] }, rootNow),
      false,
    );
    assert.equal(
      sameSending({ comment: makeComment({ act: "w.2" }), thread: makeThread({ act: "w.1", open: [{ is: "other-value", field, value: otherOn, wrote }] }), reads: [] }, replyNow),
      false,
    );
  }
  for (const field of ["thread", "after", "said"] as const) {
    assert.equal(
      sameSending({ comment: makeComment({ act: "w.2", open: [{ is: "other-value", field, value: null, wrote }] }), thread: makeThread({ act: "w.1" }), reads: [] }, replyNow),
      false,
    );
    assert.equal(
      sameSending({ comment: makeComment({ open: [{ is: "unreadable", field }] }), thread: makeThread(), reads: [] }, rootNow),
      false,
    );
  }
  assert.equal(
    sameSending({ comment: makeComment({ open: [{ is: "incomplete", waiting: 1, since: wrote.at, from: ["dev-2"] }] }), thread: makeThread(), reads: [] }, rootNow),
    false,
  );
  assert.equal(
    sameSending({ comment: makeComment(), thread: makeThread({ open: [{ is: "incomplete", waiting: 1, since: wrote.at, from: ["dev-2"] }] }), reads: [] }, rootNow),
    false,
  );
  assert.equal(
    sameSending({ comment: makeComment({ open: [{ is: "other-value", field: "reactions", value: "like", wrote }] }), thread: makeThread(), reads: [] }, rootNow),
    true,
  );
  assert.equal(
    sameSending({
      comment: makeComment({ act: "w.2" }),
      thread: makeThread({ act: "w.1", open: [{ is: "in-question", field: "resolved", value: true, wrote, since: ["w.3"] }] }),
      reads: [],
    }, replyNow),
    true,
  );
  assert.equal(unsettled(makeThread({ open: [{ is: "in-question", field: "resolved", value: true, wrote, since: ["w.3"] }] }), ["on"]), false);
  assert.equal(unsettled(makeThread({ open: [{ is: "other-value", field: "on", value: otherOn, wrote }] }), ["on"]), true);
});

test("comment write operations declare private refusal and keep plan titles well-formed across surrogate pairs", { tags: ["comment.write", "comment.reply", "comment.resolve"] }, () => {
  for (const op of [createComment, replyTo, resolveThread, reopenThread]) {
    assert.ok(op.refuses && "private" in op.refuses, op.id);
  }
  for (const body of ["a".repeat(78) + "🐋🐋", "a".repeat(78) + "🐋🐋x"]) {
    for (const language of ["en", "zh"] as const) {
      const createTitle = createComment.says!({ on: { item: "file:k7m2q9xd4p" }, text: body }, language, key => key);
      const replyTitle = replyTo.says!({ thread: "thread:k7m2q9xd4p", text: body }, language, key => key);
      assert.equal(createTitle.isWellFormed(), true);
      assert.equal(replyTitle.isWellFormed(), true);
    }
  }
});

test("mention offsets must fit whole UTF-16 characters without splitting surrogates", { tags: ["comment.write"] }, () => {
  const says = (text: string, from: number, to: number) => namesFit({ text, names: [{ from, to, target: null }] });
  assert.equal(says("@Bo, look", 0, 3), true);
  assert.equal(says("@Bo", 0, 4), false);
  assert.equal(says("@Bo", 2, 2), false);
  assert.equal(says("@Bo", -1, 2), false);
  assert.equal(says("🐋 @Bo", 1, 5), false);
  assert.equal(says("🐋 @Bo", 3, 6), true);
});

test("authorship edit rules keep personal words out of agent reach", { tags: ["comment.authorship", "comment.edit"] }, () => {
  assert.equal(mayChange(stamped(ann), ann), true);
  assert.equal(mayChange(stamped(hers), ann), true);
  assert.equal(mayChange(stamped(hers), hers), true);
  assert.equal(mayChange(stamped(ann), hers), false);
  assert.equal(mayChange(stamped(hers), other), false);
  assert.equal(mayChange(stamped(ann), bo), false);
  const nobody = { $: { ...stamped(ann).$, made: { ...stamped(ann).$.made, by: undefined } } } as unknown as Parameters<typeof mayChange>[0];
  assert.equal(mayChange(nobody, ann, () => true), false, "an author that nobody knows gives nobody a right");
  assert.equal(mayChange(stamped(ann, true), ann), false);
  assert.equal(mayChange(stamped(ann, true), ann, () => true), true);
  assert.equal(mayChange(stamped(hers, true), hers, () => true), false);
  const me: By = { person: "me" };
  const myAgent: By = { person: "me", agent: { id: "alphaino" } };
  assert.equal(mayChange(stamped(me), me), false);
  assert.equal(mayChange(stamped(me), me, () => false, "dev-other"), false);
  assert.equal(mayChange(stamped(me), me, () => false, "dev-1"), true);
  assert.equal(mayChange(stamped(me), me, () => true, "dev-other"), true);
  assert.equal(mayChange(stamped(myAgent), myAgent, () => true, "dev-other"), false);
  const missingAuthor = { $: { made: { act: "w.2", n: 2, at: "2026-12-29T00:00:00.000Z", device: "dev-1" } } };
  const nullDevice = { $: { made: { act: "w.3", n: 3, at: "2026-12-29T00:00:00.000Z", by: ann, device: null } } };
  assert.equal(mayChange(missingAuthor as any, ann, () => true, "dev-1"), false);
  assert.equal(mayChange(nullDevice as any, ann, () => true, "dev-1"), false);
});

test("standingOf distinguishes open, resolved and resolved before an unseen reply", { tags: ["comment.resolve"] }, () => {
  assert.deepEqual(standingOf({ resolved: true, $: { open: [] } }), { is: "resolved" });
  assert.deepEqual(standingOf({ resolved: null, $: { open: [] } }), { is: "open" });
  assert.deepEqual(standingOf({
    resolved: null,
    $: {
      open: [{
        is: "in-question",
        field: "resolved",
        value: true,
        wrote: { act: "w.2", n: 2, at: "2026-12-29T01:00:00.000Z", by: ann, device: "dev-1" },
        since: ["last"],
      }],
    },
  }), { is: "resolved-unseen", by: ann, at: "2026-12-29T01:00:00.000Z" });
});

test("linesOf orders one column and keeps deleted or missing parents only when answered", { tags: ["comment.reply", "comment.unreadable"] }, () => {
  const fate = (key: CommentKey) => key === "comment:gone" ? "deleted" as const : "unknown" as const;
  assert.deepEqual(
    linesOf([row("comment:1"), row("comment:2", "comment:1"), row("comment:3", "comment:2"), row("comment:4", "comment:1"), row("comment:5", "comment:2")], fate)?.map(line => line.to),
    [null, null, null, null, "comment:2"],
  );
  assert.deepEqual(
    linesOf([row("comment:2", "comment:gone"), row("comment:3", "comment:gone"), row("comment:4", "comment:late")], fate)?.map(line => [line.comment, line.is]),
    [["comment:gone", "deleted"], ["comment:2", "here"], ["comment:3", "here"], ["comment:late", "on-its-way"], ["comment:4", "here"]],
  );
  assert.equal(linesOf([], fate), null);
});

test("readable task projection hides private comments and closes unclosed code fences", { tags: ["comment.task-copy"] }, () => {
  const base = { name: "Bo", day: "2026-12-29", private: false };
  assert.equal(
    readable([
      { ...base, text: "Do this:\n```\nls" },
      { ...base, name: "Ann", text: "secret", private: true },
      { ...base, text: "Done" },
    ]),
    "- **Bo**, 2026-12-29\n  Do this:\n  ```\n  ls\n  ```\n- **Bo**, 2026-12-29\n  Done",
  );
  assert.equal(readable([{ ...base, text: "```\na\n```\nb" }]).match(/```/g)?.length, 2);
});

test("delete and restore declarations are separate from replyTo and declare agent asks and events", { tags: ["comment.delete"] }, () => {
  assert.equal(replyTo.writes.some(rule => rule.delete), false);
  for (const op of [deleteComment, restoreComment, deleteThread, restoreThread]) {
    assert.equal(op.feature, "comment.delete");
    assert.equal(op.does, "write");
    assert.equal(op.agent, "asks");
    assert.ok(op.refuses && "private" in op.refuses);
    if (op !== restoreThread) assert.ok("not-yours" in op.refuses && "old-record" in op.refuses && "unknown-author" in op.refuses, op.id);
    assert.equal(op.writes.some(rule => rule.delete), op !== restoreThread, op.id);
  }
  assert.equal(deleted.id, "comment.deleted");
  assert.equal(deleted.is, "deleted");
  assert.equal(restored.id, "comment.restored");
  assert.equal(restored.is, "restored");
  assert.ok(commentModule.events?.includes(deleted));
  assert.ok(commentModule.events?.includes(restored));
});

test("authorPerson, checkDeleteRight and checkDeleteThreadRight enforce person+device credit, identity.author, old records and unknown authors", { tags: ["comment.delete", "comment.authorship"] }, () => {
  const credit = { device: "dev-1", mine: ["gh-ann", "me", "", "unknown"] };
  const me: By = { person: "me" };
  assert.deepEqual([...myIdsFor(ann, ["me", "", "unknown"])], ["gh-ann", "me"]);

  assert.equal(checkDeleteRight(stamped(ann), ann, credit), null);
  assert.equal(checkDeleteRight(stamped(hers), ann, credit), null);
  assert.equal(checkDeleteRight(stamped(me), ann, credit), null);
  assert.equal(checkDeleteRight(stamped(me), me, { device: "dev-1" }), null);
  assert.equal(checkDeleteRight(stamped(me), me, { device: "dev-2" }), "not-yours");
  assert.equal(checkDeleteRight(stamped(me), me), "not-yours");
  assert.equal(checkDeleteRight(stamped(hers), hers, credit), null);
  assert.equal(checkDeleteRight(stamped(ann), hers, credit), "not-yours");
  assert.equal(checkDeleteRight(stamped(other), hers, credit), "not-yours");
  assert.equal(checkDeleteRight(stamped(bo), ann, credit), "not-yours");
  assert.equal(checkDeleteRight(stamped({ person: "gh-bo", agent: { id: "alphaino" } }), ann, credit), "not-yours");
  assert.equal(checkDeleteRight(stamped(ann, true), ann, credit), "old-record");
  assert.equal(checkDeleteRight(stamped(hers, true), hers, credit), "old-record");

  const credited = {
    author: (wrote: { readonly by?: By | undefined; readonly device: string | null }) =>
      wrote.device === "dev-revoked" ? null : wrote.device === "dev-1" ? "gh-ann" : null,
    mine: ["gh-ann"],
  };
  assert.equal(authorPerson(stamped(me).$.made, credited), "gh-ann");
  assert.equal(checkDeleteRight(stamped(me), ann, credited), null);
  assert.equal(checkDeleteRight({ $: { made: { ...stamped(ann).$.made, device: "dev-revoked" } } }, ann, credited), "not-yours");

  const noAuthor = { $: { made: { act: "w.9", n: 9, at: "2026-12-29T00:00:00.000Z", device: "dev-1" } } };
  const unknownAuthor = stamped({ person: "unknown" });
  const emptyAuthor = stamped({ person: "  " });
  const nullDevice = { $: { made: { act: "w.10", n: 10, at: "2026-12-29T00:00:00.000Z", by: ann, device: null } } };
  assert.equal(checkDeleteRight(noAuthor as any, ann, credit), "unknown-author");
  assert.equal(checkDeleteRight(unknownAuthor, ann, credit), "unknown-author");
  assert.equal(checkDeleteRight(emptyAuthor, ann, credit), "unknown-author");
  assert.equal(checkDeleteRight(nullDevice as any, ann, credit), "unknown-author");

  assert.equal(checkDeleteThreadRight(stamped(ann), [stamped(ann), stamped(hers)], ann, credit), null);
  assert.equal(checkDeleteThreadRight(stamped(ann), [stamped(ann), stamped(bo)], ann, credit), "not-yours");
  assert.equal(checkDeleteThreadRight(stamped(hers), [stamped(hers), stamped(ann)], hers, credit), "not-yours");
  assert.equal(checkDeleteThreadRight(stamped(ann), [stamped(ann, true)], ann, credit), "old-record");
  assert.equal(checkDeleteThreadRight(stamped(ann), [unknownAuthor], ann, credit), "unknown-author");

  assert.equal(deleteSays.en, "Hidden on all devices. The words stay in the log.");
  assert.equal(deleteSays.zh, "所有设备上都会隐藏，文字仍保留在记录中。");
  assert.equal(/git/i.test(deleteComment.what.en + deleteComment.what.zh + commentModule.labels!["delete-says"]!.en + commentModule.labels!["delete-says"]!.zh), false);
});
