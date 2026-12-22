"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");

const topic = "task:123";
const draft = text => ({ text, pendingPosts: [{ state: "failed", token: "reply", text: text + " sent" }] });

test("Reload restores Board replies and retries separately for each account and each discussion surface", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.plugin.drafts.set(topic, draft("Alice task"));
  f.plugin.postDrafts.set(topic, draft("Alice discussion"));
  f.state.actor = "bob";
  assert.ok(!f.plugin.drafts.has(topic));
  f.plugin.drafts.set(topic, draft("Bob task"));
  f.plugin.postDrafts.set(topic, draft("Bob discussion"));
  assert.equal(f.plugin.hasUnsavedWork(), false);
  await f.cleanup();
  const next = new f.pluginModule(f.app, { id: "orbit-board" });
  await next.onload();
  t.after(() => next.onunload());
  for (const name of ["Alice", "Bob"]) {
    f.state.actor = name.toLowerCase();
    for (const [map, label] of [[next.drafts, "task"], [next.postDrafts, "discussion"]]) {
      const saved = map.get(topic);
      assert.equal(saved?.text, name + " " + label);
      assert.equal(saved.pendingPosts[0].text, saved.text + " sent");
      assert.equal(saved.pendingPosts[0].state, "failed");
    }
  }
  assert.ok(![...f.localStore.keys()].some(k => k.startsWith("orbit-comments-")));
});

test("Reload waits for pending replies, unavailable storage and unsaved layouts, not for stored drafts", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const d = draft("Keep me");
  d.pendingPosts[0].state = "pending";
  f.plugin.drafts.set(topic, d);
  assert.equal(f.plugin.hasUnsavedWork?.(), true);
  const save = f.app.saveLocalStorage;
  f.app.saveLocalStorage = () => { throw new Error("full"); };
  d.pendingPosts[0].state = "failed";
  assert.equal(f.plugin.hasUnsavedWork(), true);
  f.state.actor = "bob";
  assert.ok(!f.plugin.drafts.has(topic));
  f.app.saveLocalStorage = save;
  assert.equal(f.plugin.hasUnsavedWork(), false);
  f.plugin.unsavedLayouts.add(f.view);
  assert.equal(f.plugin.hasUnsavedWork(), true);
  f.plugin.unsavedLayouts.clear();
});
