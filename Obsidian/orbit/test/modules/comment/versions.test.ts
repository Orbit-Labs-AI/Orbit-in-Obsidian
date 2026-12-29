import assert from "node:assert/strict";
import { test } from "node:test";
import { passages, type AnchorKey } from "../../../src/contracts/anchor.ts";
import { comments, openThread, threads, type CommentKey, type ThreadKey } from "../../../src/contracts/comment.ts";
import { registeredFiles, type FileKey, type FileRegister } from "../../../src/contracts/document.ts";
import { commentVersionMarks } from "../../../src/modules/comment/versions.ts";
import type { Context, Key } from "../../../src/kernel/index.ts";

test("groups note comment threads with captured anchor versions and exposes open-thread presses", { tags: ["history.comment-versions"] }, async () => {
  const fileKey = "file:delta01" as FileKey;
  const anchorKey = "anchor:a1" as AnchorKey;
  const thread1 = "thread:t1" as ThreadKey;
  const thread2 = "thread:t2" as ThreadKey;
  const deletedThread = "thread:t3" as ThreadKey;

  const threadRows = [
    {
      thread: thread1,
      on: fileKey,
      anchors: [anchorKey],
      resolved: false,
      last: "comment:c2" as CommentKey,
      covered: {},
      $: { private: false, made: { at: "2026-12-29T10:00:00.000Z" } },
    },
    {
      thread: thread2,
      on: fileKey,
      anchors: [],
      resolved: false,
      last: "comment:c3" as CommentKey,
      covered: {},
      $: { private: false, made: { at: "2026-12-29T11:00:00.000Z" } },
    },
    {
      thread: deletedThread,
      on: fileKey,
      anchors: [],
      resolved: false,
      last: "comment:c4" as CommentKey,
      covered: { dev1: ["comment:c4" as CommentKey] },
      $: { private: false, made: { at: "2026-12-29T12:00:00.000Z" } },
    },
  ];
  const commentRows = [
    {
      comment: "comment:c1" as CommentKey,
      thread: thread1,
      after: null,
      about: anchorKey,
      said: { text: "Check the harbour numbers", names: [] },
      reactions: {},
      $: { private: false, made: { at: "2026-12-29T10:00:00.000Z" } },
    },
    {
      comment: "comment:c2" as CommentKey,
      thread: thread1,
      after: "comment:c1" as CommentKey,
      about: null,
      said: { text: "Confirmed against log", names: [] },
      reactions: {},
      $: { private: false, made: { at: "2026-12-29T10:05:00.000Z" } },
    },
    {
      comment: "comment:c3" as CommentKey,
      thread: thread2,
      after: null,
      about: null,
      said: { text: "Whole-note question", names: [] },
      reactions: {},
      $: { private: false, made: { at: "2026-12-29T11:00:00.000Z" } },
    },
    {
      comment: "comment:c4" as CommentKey,
      thread: deletedThread,
      after: null,
      about: null,
      said: { text: "Hidden deleted thread", names: [] },
      reactions: {},
      $: { private: false, made: { at: "2026-12-29T12:00:00.000Z" } },
    },
  ];
  const passageMap = new Map<string, unknown>([
    [anchorKey, { key: anchorKey, file: fileKey, read: { version: "v123456789", place: "/p1", words: "harbour", end: "", length: 7, before: "", after: "", headings: [], sum: "1", rest: "2" } }],
  ]);

  const context = {
    readPrivate: () => true,
    deletedOf: () => [],
    all(col: unknown) {
      if (col === threads) return threadRows;
      if (col === comments) return commentRows;
      if (col === registeredFiles) return [];
      return [];
    },
    get(col: unknown, key: string) {
      if (col === passages) return passageMap.get(key);
      if (col === threads) return threadRows.find(r => r.thread === key);
      if (col === comments) return commentRows.find(r => r.comment === key);
      return undefined;
    },
  } as unknown as Context;

  const register = {
    privacy: () => "shared" as const,
    keysOf: (path: string) => path === "Projects/Delta.md" ? [fileKey] : [],
    keyOf: (path: string) => path === "Projects/Delta.md" ? fileKey : undefined,
  } as unknown as FileRegister;

  const marksFn = commentVersionMarks({
    context,
    register: () => register,
    same: (a: Key, b: Key) => a === b,
  });

  const marks = await marksFn("Projects/Delta.md", new AbortController().signal);
  assert.equal(marks.length, 2);
  assert.equal(marks[0]!.version, null);
  assert.ok("by" in marks[0]!.opens && marks[0]!.opens.by === openThread);
  assert.deepEqual(marks[0]!.opens.input, { thread: thread2 });
  assert.equal(marks[1]!.version, "v123456789");
  assert.match(marks[1]!.words.en, /2 comments/);
  assert.ok("by" in marks[1]!.opens && marks[1]!.opens.by === openThread);
  assert.deepEqual(marks[1]!.opens.input, { thread: thread1 });
  const restricted = commentVersionMarks({
    context: { ...context, readPrivate: () => false },
    register: () => ({ ...register, privacy: () => "unknown" }),
    same: (a, b) => a === b,
  });
  assert.deepEqual(await restricted("Projects/Delta.md", new AbortController().signal), []);
});
