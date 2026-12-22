"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createPageHost } = require("./helpers/page-host.cjs");

async function open(t) {
  const host = await createPageHost(t), { plugin } = host;
  plugin.refresh = async () => {};
  plugin.withJournal = work => work();
  return host;
}

test("task comment create/edit/delete project only after successful journal writes; decision comments skip projection", async t => {
  const { plugin, extension } = await open(t), projected = [], pinned = [], synced = [], records = new Map();
  extension.syncFolders = async id => { synced.push(id); };
  Object.assign(plugin.workspaceService, {
    get: id => (id === "task" ? {} : null),
    pinTask: async id => { pinned.push(id); },
    syncTaskComments: async id => { projected.push(id); },
  });
  plugin.journal.get = (kind, id) => records.get(id);
  plugin.journal.mutate = async (kind, id, patch) => {
    const record = { id, values: { ...records.get(id)?.values, ...patch }, heads: ["h"] };
    records.set(id, record);
    return record;
  };
  await plugin.mutate("comment", "c", { taskId: "task", text: "Hello" });
  await plugin.mutate("comment", "c", { text: "Edited" });
  await plugin.mutate("comment", "c", { deleted: true });
  assert.deepEqual(projected, ["task", "task", "task"]);
  assert.equal(pinned.length, 3);
  await plugin.mutate("comment", "d", { taskId: "task", decisionId: "decision", text: "Decision comment" });
  await plugin.mutate("comment", "d", { deleted: true });
  assert.equal(projected.length, 3);
  plugin.journal.mutate = async () => { throw new Error("Append failed"); };
  await assert.rejects(plugin.mutate("comment", "c", { text: "Unwritten" }), /Append failed/);
  assert.equal(projected.length, 3);
  assert.deepEqual(synced, [], "a comment never sets up member folders");
});

test("a direct decision comment write checks for a deleted page again after waiting to append", async t => {
  const { app, plugin } = await open(t), decision = { id: "vote", values: { title: "Vote" } };
  let gone = true, writes = 0;
  plugin.api.documentLifecycle = { version: 1, status: () => ({ state: "live" }) };
  app.plugins.plugins["orbit-decisions"] = { api: { version: 1, documentBound: () => (gone ? { path: "Deleted.md" } : null) } };
  plugin.journal.get = kind => (kind === "decision" ? decision : null);
  plugin.journal.mutate = async (kind, id, patch, options) => { await options.beforeWrite?.(); writes++; };
  const send = options => plugin.mutate("comment", "new", { decisionId: decision.id, text: "Comment" }, options);
  await assert.rejects(send(), { code: "archived" });
  gone = false;
  await assert.rejects(send({ beforeWrite: async () => { gone = true; } }), { code: "archived" });
  assert.equal(writes, 0);
});
