"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createSandbox } = require("./load.cjs");

test("a teammate can react but not edit another member's words, and the journal rechecks the comment and task before recording the reaction", async () => {
  const sandbox = createSandbox({});
  const { CommentWrites } = sandbox.source("orbit-collab-core/comment-writes.js");
  const { CommentThreads } = sandbox.source("orbit-collab-core/comment-threads.js");
  const task = { kind: "task", id: "task", values: { owner: "alice", permission: "team" }, heads: ["assigned"] };
  const id = "12345678-1234-4234-8234-123456789abc";
  const comment = { id, kind: "comment", values: { taskId: task.id, owner: "alice", text: "Ready?" }, heads: ["asked"] };
  const reactions = [], queued = [() => { comment.heads = ["edited"]; }, () => { task.heads = ["reassigned"]; }];
  const journal = {
    get: (kind, key) => [task, comment].find(r => r.kind === kind && r.id === key),
    async mutate(kind, key, patch, { beforeWrite }) {
      queued.shift()?.();
      await beforeWrite();
      reactions.push({ kind, id: key, values: { ...patch, owner: "bob" }, heads: ["liked"] });
    },
  };
  const plugin = { api: { getActor: () => "bob", get: journal.get }, withJournal: work => work() };
  const service = {
    journal, actor: plugin.api.getActor, comment: key => journal.get("comment", key), isAdmin: () => false, healthy: () => true,
    assertLive(api, actor) { assert.ok(api === plugin.api && actor === api.getActor()); },
    index: () => ({ reactionsOf: new Map([[id, reactions]]) }),
  };
  const threadReader = new CommentThreads({ service, plugin });
  const writes = new CommentWrites({ service, plugin, threadReader });
  const react = () => writes.react(id, "like", {
    ...writes.revision("task", task.id), expectedCommentHeads: [...comment.heads], expectedHeads: [],
  });

  await assert.rejects(writes.edit(id, { text: "Changed" }, { expectedHeads: comment.heads }), /Only the comment owner/);
  await assert.rejects(writes.resolve(id, true, { expectedHeads: comment.heads }), /Only the comment owner/);
  await assert.rejects(react(), /Comment changed/);
  await assert.rejects(react(), /Topic changed/);
  task.values.permission = "owner";
  await assert.rejects(react(), { code: "FORBIDDEN" });
  assert.equal(reactions.length, 0);
  task.values.permission = "team";
  await react();
  assert.deepEqual(reactions.map(r => [r.kind, r.id]), [["reaction", `${id}--bob`]]);
  assert.deepEqual(threadReader.reactions(id), { like: 1, dislike: 0, own: "like", excluded: 0 });
  assert.ok(!sandbox.loaded().includes(require.resolve("../comments")));
});
