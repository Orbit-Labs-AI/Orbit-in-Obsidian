import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const clock = createClock(), now = clock.now(), HOUR = 3600000;
const { cluster } = loader.createSandbox({}, { globals: clock.globals() }).source("orbit-core/collab/notifications.js");
const row = (id, sender, at, extra = {}) => ({ id: id.padEnd(64, "0"), group: `thread:document:Notes/Plan.md:${sender}`, kind: "comment", reason: "comment-reply", sender, senders: [sender], path: "Notes/Plan.md", line: 3,
  commentId: `c-${id}`, topicKind: "document", topicId: "root-1", at, count: 1, read: false, ...extra });

describe("one card per comment thread", () => {
  it("every comment of one document thread folds into one entry, whoever wrote it and however far apart, led by the newest comment", () => {
    const rows = [row("a1", "alice", now - 30 * HOUR, { read: true, reason: "comment-mention" }), row("b2", "bob", now - 2 * HOUR), row("c3", "carol", now - 5 * HOUR, { read: true }),
      row("d4", "dave", now - HOUR, { topicId: "root-2", commentId: "c-d4" })];
    const entries = cluster(rows, { foldMinutes: 30, threadMinutes: 5 });
    assert.equal(entries.length, 2);
    const thread = entries.find(entry => entry.topicId === "root-1");
    assert.equal(thread.commentId, "c-b2", "the newest comment leads the card, even when an older one ranks higher");
    assert.deepEqual(thread.rows.map(item => item.commentId), ["c-b2", "c-c3", "c-a1"]);
    assert.deepEqual(thread.rows.map(item => item.read), [false, true, true], "each comment keeps its own read mark");
    assert.equal(thread.count, 3);
    assert.deepEqual(thread.senders, ["bob", "carol", "alice"]);
    assert.equal(entries[0].topicId, "root-2", "the thread whose latest activity is newest comes first");
  });

  it("comments on tasks and decisions fold as before, by writer and time window", () => {
    const rows = [row("e5", "alice", now - 10 * HOUR, { topicKind: "task", topicId: "t-1", group: "thread:task:t-1:alice" }), row("f6", "bob", now - 9 * HOUR, { topicKind: "task", topicId: "t-1", group: "thread:task:t-1:bob" })];
    assert.equal(cluster(rows, { foldMinutes: 30, threadMinutes: 5 }).length, 2);
  });
});
