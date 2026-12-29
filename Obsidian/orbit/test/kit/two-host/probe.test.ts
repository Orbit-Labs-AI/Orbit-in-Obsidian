import assert from "node:assert/strict";
import { test } from "node:test";
import { collectCommentThreads, parseProbedEntries, readCommentThreads, visiblePersonName } from "./app.ts";

test("quality-44: visiblePersonName reads only the visible name part of PersonMark", () => {
  assert.equal(visiblePersonName([
    { kind: "seal", text: "m", hidden: true },
    { kind: "name", text: "maint", hidden: false },
  ]), "maint");
  assert.equal(visiblePersonName([
    { kind: "seal", text: "b", hidden: true },
    { kind: "name", text: "bob", hidden: false },
    { kind: "more", text: "left the team", hidden: false },
  ]), "bob");
  assert.equal(visiblePersonName([
    { kind: "orbit", text: "A", hidden: true },
    { kind: "name", text: "Somebody not known yet", hidden: false },
  ]), "Somebody not known yet");
  assert.equal(visiblePersonName([{ kind: "seal", text: "m", hidden: true }]), "");
  assert.equal(visiblePersonName([{ kind: "name", text: "maint", hidden: true }, { kind: "name", text: "bob", hidden: false }]), "bob");
});

test("quality-44: parseProbedEntries keeps badge text separate from stored identities and keeps unknown names explicit", () => {
  const entries = parseProbedEntries([
    { comment: "comment:1", parts: [{ kind: "seal", text: "m", hidden: true }, { kind: "name", text: "maint", hidden: false }], words: "question" },
    { comment: "comment:2", parts: [{ kind: "name", text: "Somebody not known yet", hidden: false }], words: "answer" },
    { comment: "comment:3", parts: [{ kind: "name", text: "你", hidden: false }], words: "own" },
  ], "maint");
  assert.deepEqual(entries, [
    { comment: "comment:1", author: "maint", words: "question" },
    { comment: "comment:2", author: "Somebody not known yet", words: "answer" },
    { comment: "comment:3", author: "maint", words: "own" },
  ]);
});

test("quality-45: collectCommentThreads merges the initially visible thread with each thread opened separately", () => {
  const threads = [
    { thread: "thread:a", commentIds: ["comment:a1", "comment:a2"] },
    { thread: "thread:b", commentIds: ["comment:b1"] },
  ];
  const initial = [
    { comment: "comment:a1", author: "maint", words: "question" },
    { comment: "comment:a2", author: "bob", words: "reply" },
  ];
  const merged = collectCommentThreads(threads, initial, [
    { thread: "thread:a", opened: true, visible: initial },
    { thread: "thread:b", opened: true, visible: [{ comment: "comment:b1", author: "bob", words: "other thread" }] },
  ]);
  assert.deepEqual(merged.shownComments, [
    { author: "maint", words: "question" },
    { author: "bob", words: "reply" },
    { author: "bob", words: "other thread" },
  ]);
  assert.deepEqual(merged.commentThreads, [
    {
      thread: "thread:a",
      initiallyVisible: true,
      opened: true,
      missing: [],
      comments: [{ author: "maint", words: "question" }, { author: "bob", words: "reply" }],
    },
    {
      thread: "thread:b",
      initiallyVisible: false,
      opened: true,
      missing: [],
      comments: [{ author: "bob", words: "other thread" }],
    },
  ]);
});

test("quality-45: collectCommentThreads keeps refused and missing threads as explicit evidence", () => {
  const threads = [
    { thread: "thread:a", commentIds: ["comment:a1"] },
    { thread: "thread:b", commentIds: ["comment:b1"] },
  ];
  const merged = collectCommentThreads(threads, [], [
    { thread: "thread:a", opened: false, error: "other-thread: refused" },
    { thread: "thread:b", opened: true, visible: [] },
  ]);
  assert.deepEqual(merged.shownComments, []);
  assert.deepEqual(merged.commentThreads, [
    { thread: "thread:a", initiallyVisible: false, opened: false, error: "other-thread: refused", missing: ["comment:a1"], comments: [] },
    { thread: "thread:b", initiallyVisible: false, opened: true, missing: ["comment:b1"], comments: [] },
  ]);
});

test("quality-45: readCommentThreads opens every stored thread after observing the current view first", async () => {
  const opened: string[] = [];
  const reads: string[] = [];
  let visible = [{ comment: "comment:a1", author: "maint", words: "question" }];
  const merged = await readCommentThreads({
    threads: [
      { thread: "thread:a", commentIds: ["comment:a1"] },
      { thread: "thread:b", commentIds: ["comment:b1"] },
    ],
    initial: visible,
    open: async thread => {
      opened.push(thread);
      visible = thread === "thread:a"
        ? [{ comment: "comment:a1", author: "maint", words: "question" }]
        : [{ comment: "comment:b1", author: "bob", words: "reply" }];
      return { ok: true };
    },
    readVisible: async summary => {
      reads.push(summary.thread);
      return visible;
    },
  });
  assert.deepEqual(opened, ["thread:a", "thread:b"]);
  assert.deepEqual(reads, ["thread:a", "thread:b"]);
  assert.deepEqual(merged.shownComments, [
    { author: "maint", words: "question" },
    { author: "bob", words: "reply" },
  ]);
});
