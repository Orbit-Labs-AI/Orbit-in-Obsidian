"use strict";
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { sharedVault, device, disposeDevices, documentThread } = require("./comment-service-fixture.cjs");
const { registerHistorySource } = require("../../orbit-core/collab/history-source");
const { parseFileLog } = require("../history-source-git");

afterEach(() => disposeDevices());

const BEFORE = "Intro line.\n\nThe commented paragraph says one thing.\n\nOutro line.\n";
const AFTER = "Intro line.\n\nA complete rewrite of the commented paragraph, in other words.\n\nOutro line.\n";

async function rewritten(source) {
  const vault = sharedVault({ "Notes/a.md": BEFORE }), node = device(vault);
  if (source) registerHistorySource(node.app, source(BEFORE));
  const from = BEFORE.indexOf("The commented"), { id } = await documentThread(node, vault, { from, to: from + "The commented paragraph says one thing.".length });
  vault.put("Notes/a.md", AFTER); await node.workspace.scan(); await node.comments.refresh();
  return { node, id };
}

test("a rewritten passage is followed through the history: the thread stays on what replaced it and says that it changed", async () => {
  const { node, id } = await rewritten(base => ({ versions: async () => ({ base: { id: "c1", at: 1, text: base }, versions: [{ id: "c2", at: 2, text: AFTER }] }) }));
  const location = node.comments.location(id);
  assert.equal(location.status, "attached");
  assert.equal(location.quote, "A complete rewrite of the commented paragraph, in other words.");
  assert.equal(location.follow.state, "followed"); assert.equal(location.follow.changed, true); assert.equal(location.follow.since, "c1");
  const thread = (await node.comments.pathThreads("Notes/a.md")).find(item => item.id === id);
  assert.equal(thread.anchor.follow.state, "followed");
});

test("without a history source the matcher alone places the thread, as before, and adds no following state", async () => {
  const { node, id } = await rewritten(null);
  const location = node.comments.location(id);
  assert.equal(location.status, "detached"); assert.equal(location.follow, undefined);
});

test("E4: a history that cannot be read leaves the matcher's answer and says that the thread is not followed", async () => {
  const { node, id } = await rewritten(() => ({ versions: async () => null }));
  const location = node.comments.location(id);
  assert.equal(location.status, "detached"); assert.equal(location.follow.state, "not-followed"); assert.equal(location.follow.rule, "E4");
});

test("the Git history source reads each commit's blob of the note from a raw log, oldest first, and marks a deletion", () => {
  const nul = String.fromCharCode(0), blob = "a".repeat(40), next = "b".repeat(40), zero = "0".repeat(40);
  const log = [nul + "C" + "2".repeat(40) + nul + "200", "", ":100644 000000 " + next + " " + zero + " D\tNotes/a.md", nul + "C" + "1".repeat(40) + nul + "100", "", ":100644 100644 " + blob + " " + next + " M\tNotes/a.md"].join("\n");
  const commits = parseFileLog(log);
  assert.deepEqual(commits.map(item => [item.sha[0], item.blob ? item.blob[0] : null, item.deleted]), [["1", "b", false], ["2", null, true]]);
});
