import { test } from "node:test";
import assert from "node:assert/strict";

import { commentRecord, failedRows, press, settle, threadScene, THREAD_KEY } from "./helpers-threads.mjs";

const NOT_SAVED_AT_CLOSE = "Obsidian closed before this reply was saved.";

test("a reply that is still being sent when Obsidian closes is there afterwards, unsaved and with Retry", async () => {
  let blocked = true;
  const scene = threadScene({ refresh: () => (blocked ? new Promise(() => {}) : Promise.resolve()) }), before = scene.device();
  const first = scene.open(before.replies);
  first.compose();
  scene.composer().type("A long reply that took ten minutes");
  scene.composer().options.onSubmit();
  await settle();
  before.saveWhenDue();
  first();
  blocked = false;
  const after = scene.device(), thread = scene.open(after.replies);
  await settle();
  const rows = failedRows(thread);
  assert.equal(scene.state.calls.length, 0);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].textContent.includes("A long reply that took ten minutes"));
  assert.ok(rows[0].textContent.includes(NOT_SAVED_AT_CLOSE));
  press(thread, "Retry");
  await settle();
  assert.deepEqual(scene.state.calls.map(([name, options]) => [name, options.text]), [["add", "A long reply that took ten minutes"]]);
  assert.equal(failedRows(thread).length, 0);
  after.saveWhenDue();
  assert.equal(scene.stored(), null);
});

test("a reply that failed keeps its row, its reason and its text over a restart, beside the reply written after it", async () => {
  const scene = threadScene({ add: async () => { throw new Error("offline"); } }), before = scene.device();
  const first = scene.open(before.replies);
  first.compose();
  scene.composer().type("The reply that failed");
  scene.composer().options.onSubmit();
  first.compose();
  scene.composer().type("The next thought");
  before.saveWhenDue();
  await settle();
  const reason = failedRows(first)[0].querySelector(".orbit-ui-mark-failed-text").textContent;
  before.saveWhenDue();
  first();
  const after = scene.device(), thread = scene.open(after.replies);
  await settle();
  const rows = failedRows(thread);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].textContent.includes("The reply that failed"));
  assert.equal(rows[0].querySelector(".orbit-ui-mark-failed-text").textContent, reason);
  assert.equal(scene.composer().getValue(), "The next thought");
});

test("a reply that reached the journal before Obsidian closed is not offered again", async () => {
  const scene = threadScene({ add: (options, create) => { create(options); return new Promise(() => {}); }, records: [commentRecord("t1", { owner: "bob" })] });
  const before = scene.device();
  before.replies.set(THREAD_KEY, { text: "", open: true, parentId: "", pendingPosts: [{ token: "p1", state: "pending", text: "Saved after all", parentId: "", actor: "alice", at: new Date(Date.now() - 1000).toISOString(), message: "" }] });
  before.saveWhenDue();
  scene.create({ text: "Saved after all", parentId: "t1" });
  const after = scene.device(), thread = scene.open(after.replies);
  assert.equal(failedRows(thread).length, 0);
  after.saveWhenDue();
  assert.equal(scene.stored(), null);
});

test("an older reply with the same words does not settle a reply that Obsidian closed on", async () => {
  const scene = threadScene({ records: [commentRecord("t1", { owner: "bob" }), commentRecord("c1", { text: "+1", parentId: "t1" })] }), before = scene.device();
  before.replies.set(THREAD_KEY, { text: "", open: true, parentId: "", pendingPosts: [{ token: "p1", state: "pending", text: "+1", parentId: "", actor: "alice", at: new Date().toISOString(), message: "" }] });
  before.saveWhenDue();
  const thread = scene.open(scene.device().replies);
  assert.equal(failedRows(thread).length, 1);
});

test("of two equal replies the saved one settles only one, and the one that fails stays with Retry", async () => {
  let fail = null, sent = 0;
  const scene = threadScene({ add: (options, create) => (++sent === 1 ? create(options) : new Promise((_, reject) => { fail = () => reject(new Error("offline")); })) });
  const thread = scene.open(scene.device().replies);
  for (const text of ["+1", "+1"]) { thread.compose(); scene.composer().type(text); scene.composer().options.onSubmit(); }
  await settle();
  thread.compose();
  scene.composer().type("And another thought");
  thread.refresh();
  fail();
  await settle();
  assert.equal(failedRows(thread).length, 1);
  assert.equal(scene.composer().getValue(), "And another thought");
});
