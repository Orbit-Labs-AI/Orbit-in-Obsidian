"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, activityRow, inboxPlugin, openView } = require("./views-env.cjs");

async function inbox(run) {
  const env = await viewsEnv();
  const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
  const view = openView(env, env.ReminderView, plugin);
  const replace = rows => {
    const state = plugin.delivery.state;
    plugin.delivery.state = { ...state, actors: { ...state.actors, bob: { ...state.actors.bob, inbox: rows } } };
    plugin.changed();
  };
  try {
    await view.onOpen();
    await env.advance(1000);
    await run({ env, view, plugin, replace, list: view.shell.list });
  } finally { await view.onClose(); env.done(); }
}

test("Archive takes the row out of the list before the next snapshot or comment threads arrive", () => inbox(async ({ env, view, plugin, list }) => {
  const snapshot = plugin.snapshot;
  let answer;
  plugin.snapshot = () => new Promise(resolve => { answer = resolve; });
  const row = list.querySelector(".orbit-notify-row");
  row.querySelector('[data-action="archive"]').click();
  await env.advance(40);
  assert.ok(!row.isConnected || row.classList.contains("is-leaving"));
  assert.equal(view.data.unread, 0);
  answer(await snapshot());
  await env.advance(500);
  assert.equal(view.data.unread, 0);
}));

test("changes arriving faster than snapshots do not starve the inbox or overlap reads", () => inbox(async ({ env, view, plugin, replace }) => {
  const snapshot = plugin.snapshot, replies = [];
  plugin.snapshot = () => new Promise(resolve => replies.push(resolve));
  replace([activityRow(1), activityRow(2)]);
  await env.advance(100);
  for (let n = 3; n <= 5; n++) {
    replace(Array.from({ length: n }, (_, i) => activityRow(i + 1)));
    await env.advance(100);
    assert.equal(replies.length, 1);
    replies.shift()(await snapshot());
    await env.advance(100);
    assert.equal(view.data.unread, n, "the finished snapshot draws with the latest activity");
  }
  replies.shift()(await snapshot());
  await env.advance(100);
  assert.equal(replies.length, 0, "only one trailing read");
}));

test("a mark made while comment threads are loading is not undone by the earlier snapshot", () => inbox(async ({ env, view, plugin, list }) => {
  let finish;
  plugin.warmCommentThreads = () => new Promise(resolve => { finish = resolve; });
  void view.render();
  await env.advance(10);
  list.querySelector('[data-action="archive"]').click();
  await env.advance(40);
  assert.equal(view.data.unread, 0);
  finish();
  await env.advance(5);
  assert.equal(view.data.unread, 0);
}));

test("the first notification in a folded section glides the following sections from their old positions", () => inbox(async ({ view, env, replace }) => {
  const mentions = view.panes.get("mentions").el, edits = view.panes.get("edits").el;
  const glides = [];
  edits.getBoundingClientRect = () => ({ top: mentions.classList.contains("is-folded") ? 40 : 240 });
  edits.animate = frames => { glides.push(frames[0].transform); return { cancel() {} }; };
  replace([activityRow(1), activityRow(2, { kind: "mention" })]);
  await env.advance(500);
  assert.ok(!mentions.classList.contains("is-folded"));
  assert.deepEqual(glides, ["translateY(-200px)"]);
}));

test("archiving the last visible row keeps keyboard focus inside the inbox", () => inbox(async ({ list, env }) => {
  const archive = list.querySelector('[data-action="archive"]');
  archive.focus();
  archive.click();
  await env.advance(1000);
  const active = list.ownerDocument.activeElement;
  assert.ok(active && list.contains(active) && !active.closest(".is-leaving"), "the keyboard stays in the inbox");
}));
