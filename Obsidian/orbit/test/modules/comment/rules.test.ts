import assert from "node:assert/strict";
import test from "node:test";
import { commentOf, draftOf, sourceOf, threadOf, type CommentKey } from "../../../src/contracts/comment.ts";
import { isDurableKey, linesOf, mayChange, namesFit, readable, sameAgain, standingOf } from "../../../src/modules/comment/rules.ts";
import type { By } from "../../../src/kernel/index.ts";

const ann: By = { person: "gh-ann" };
const bo: By = { person: "gh-bo" };
const hers: By = { person: "gh-ann", agent: { id: "alphaino" } };
const other: By = { person: "gh-ann", agent: { id: "codex" } };

const stamped = (by: By, old = false) => ({
  $: {
    made: {
      act: "w.1",
      n: 1,
      at: "2026-12-29T00:00:00.000Z",
      by,
      device: "dev-1",
      ...(old ? { old: { from: "team/comments", place: "p", by, at: "2026-12-28T00:00:00.000Z", sum: "0".repeat(20) } } : {}),
    },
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
    draftOf("a", { new: "file:1" }),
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

test("sameAgain detects matching retries and rejects divergent wording, actor or target", { tags: ["comment.send-once"] }, () => {
  const base = {
    thread: "thread:t1",
    after: null,
    said: { text: "Check totals", names: [{ from: 0, to: 5, target: { b: 2, a: 1 } }] },
    $: { made: { by: ann } },
  };
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: null,
    said: { text: "Check totals", names: [{ from: 0, to: 5, target: { a: 1, b: 2 } }] },
    by: ann,
  }), true);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: null,
    said: { text: "Different", names: [] },
    by: ann,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: null,
    said: base.said,
    by: bo,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t1",
    after: null,
    said: base.said,
    by: hers,
  }), false);
  assert.equal(sameAgain(base, {
    thread: "thread:t2",
    after: null,
    said: base.said,
    by: ann,
  }), false);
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
