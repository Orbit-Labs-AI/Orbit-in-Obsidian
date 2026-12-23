"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, activityRow, inboxPlugin, accountStore, openView, hex } = require("./views-env.cjs");

async function inbox(t, run) {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
  const view = openView(env, env.ReminderView, plugin);
  const replace = rows => {
    const state = plugin.delivery.state;
    plugin.delivery.state = { ...state, actors: { ...state.actors, bob: { ...state.actors.bob, inbox: rows } } };
    plugin.changed();
  };
  try {
    await view.onOpen();
    await env.clock.advance(1000);
    await run({ env, view, plugin, replace, list: view.shell.list });
  } finally { await view.onClose(); }
}

test("Archive takes the row out of the list before the next snapshot or comment threads arrive", t => inbox(t, async ({ env, view, plugin, list }) => {
  const snapshot = plugin.snapshot;
  let answer;
  plugin.snapshot = () => new Promise(resolve => { answer = resolve; });
  const row = list.querySelector(".orbit-notify-row");
  row.querySelector('[data-action="archive"]').click();
  await env.clock.advance(40);
  assert.ok(!row.isConnected || row.classList.contains("is-leaving"));
  assert.equal(view.data.unread, 0);
  answer(await snapshot());
  await env.clock.advance(500);
  assert.equal(view.data.unread, 0);
}));

test("a click before the first read of an inbox that was hidden for hours keeps what another device archived meanwhile", async t => {
  const page = "Notes/Plan.md";
  const env = await viewsEnv(t, { files: { [page]: "A" } });
  const review = (n, round, category) => ({ id: hex(n), kind: "page", targetId: page, category, reason: "Review", title: "Plan", due: "", sender: "alice", round });
  const first = review(501, 1, "page-review"), renewed = review(502, 2, "page-rereview");
  const store = accountStore(env, { "ui:tab": "activity" }), plugin = inboxPlugin(env, { reminders: [first], store });
  const view = openView(env, env.ReminderView, plugin);
  try {
    await view.onOpen();
    await env.clock.advance(1000);
    assert.ok(store.has("s:" + first.id), "the first read saved the first review");
    let shown = false;
    view.contentEl.isShown = () => shown;
    await env.clock.advance(6 * 60 * 60 * 1000);
    const { id, title, ...snapshot } = renewed;
    store.setMany({ ["s:" + id]: snapshot, ["a:" + id]: env.clock.now() });
    const api = plugin.provider();
    plugin.snapshot = () => new Promise(resolve => env.clock.setTimeout(() => resolve({ actor: "bob", api, rows: [renewed], signature: "renewed" }), 800));
    shown = true;
    env.host.app.workspace.trigger("layout-change");
    await env.clock.advance(300);
    view.contentEl.querySelector('[data-tab="todo"]').click();
    await env.clock.advance(100);
    assert.ok(store.has("a:" + id) && store.has("s:" + id), "the preview leaves the other device's archive and snapshot intact");
    await env.clock.advance(3000);
    assert.ok(store.has("a:" + id), "the archive mark of the other device stays");
    assert.ok(!store.has("s:" + first.id), "the live list still retires the superseded snapshot");
    assert.equal(view.data.todo.length, 0, "the archived review is not open again");
  } finally { await view.onClose(); }
});

test("changes arriving faster than snapshots do not starve the inbox or overlap reads", t => inbox(t, async ({ env, view, plugin, replace }) => {
  const snapshot = plugin.snapshot, replies = [];
  plugin.snapshot = () => new Promise(resolve => replies.push(resolve));
  replace([activityRow(1), activityRow(2)]);
  await env.clock.advance(100);
  for (let n = 3; n <= 5; n++) {
    replace(Array.from({ length: n }, (_, i) => activityRow(i + 1)));
    await env.clock.advance(100);
    assert.equal(replies.length, 1);
    replies.shift()(await snapshot());
    await env.clock.advance(100);
    assert.equal(view.data.unread, n, "the finished snapshot draws with the latest activity");
  }
  replies.shift()(await snapshot());
  await env.clock.advance(100);
  assert.equal(replies.length, 0, "only one trailing read");
}));

test("a read that never answers keeps the inbox usable and gives way to the next one at its deadline", t => inbox(t, async ({ env, view, plugin, replace, list }) => {
  const snapshot = plugin.snapshot, shown = () => [...list.querySelectorAll(".orbit-notify-row")].filter(row => !row.classList.contains("is-leaving")).length;
  plugin.snapshot = () => new Promise(() => {});
  replace([activityRow(1), activityRow(2), activityRow(3)]);
  await env.clock.advance(100);
  list.querySelector('[data-action="archive"]').click();
  await env.clock.advance(40);
  assert.equal(shown(), 2, "a click draws what is known");
  plugin.snapshot = snapshot;
  replace([activityRow(2), activityRow(3), activityRow(4)]);
  await env.clock.advance(20000);
  assert.equal(shown(), 3);
}));

test("after a language switch both tabs read like an inbox that is opened in that language", async t => {
  const env = await viewsEnv(t);
  let language = "zh-CN";
  env.i18n.configureI18n(() => language);
  const page = "Notes/Plan.md", todo = (n, kind, category, targetId) => ({ id: hex(n), kind, targetId, category, reason: "", title: "Plan", due: "2026-11-19", sender: "alice" });
  const plugin = inboxPlugin(env, {
    inbox: [activityRow(1), activityRow(2, { kind: "mention" }), activityRow(3, { read: true }), { ...activityRow(4, { kind: "notice" }), reason: "git-failed" }],
    reminders: [todo(501, "task", "deadline", "t1"), todo(502, "page", "page-review", page), todo(503, "decision", "vote", "d1")],
  });
  const texts = root => {
    const found = [];
    const visit = element => {
      for (const name of ["aria-label", "title", "placeholder"]) found.push(element.getAttribute(name) || element[name] || "");
      for (const child of element.childNodes) { if (child.nodeType === 1) visit(child); else found.push(String(child.textContent).trim()); }
    };
    visit(root);
    return found.filter(Boolean);
  };
  const views = [], open = async () => { const view = openView(env, env.ReminderView, plugin); views.push(view); await view.onOpen(); await env.clock.advance(500); return view; };
  const show = async (view, tab) => { plugin.setTab(tab); await view.render(true); await env.clock.advance(500); };
  try {
    plugin.setPaneOpen("activity", "read", true);
    const view = await open();
    await show(view, "todo");
    await show(view, "activity");
    const chinese = texts(view.contentEl);
    language = "en";
    env.host.app.workspace.trigger("orbit-language:changed");
    await env.clock.advance(500);
    for (const tab of ["activity", "todo"]) {
      await show(view, tab);
      const switched = texts(view.contentEl), fresh = await open();
      assert.deepEqual(switched, texts(fresh.contentEl), tab);
      assert.notDeepEqual(switched, chinese);
      await fresh.onClose();
      fresh.containerEl.remove();
    }
  } finally { for (const view of views) if (view.alive) await view.onClose(); }
});

test("a mark made while comment threads are loading is not undone by the earlier snapshot", t => inbox(t, async ({ env, view, plugin, list }) => {
  let finish;
  plugin.warmCommentThreads = () => new Promise(resolve => { finish = resolve; });
  void view.render();
  await env.clock.advance(10);
  list.querySelector('[data-action="archive"]').click();
  await env.clock.advance(40);
  assert.equal(view.data.unread, 0);
  finish();
  await env.clock.advance(5);
  assert.equal(view.data.unread, 0);
}));

test("the first notification in a folded section glides the following sections from their old positions", t => inbox(t, async ({ view, env, replace }) => {
  const mentions = view.panes.get("mentions").el, edits = view.panes.get("edits").el;
  const glides = [];
  edits.getBoundingClientRect = () => ({ top: mentions.classList.contains("is-folded") ? 40 : 240 });
  edits.animate = frames => { glides.push(frames[0].transform); return { cancel() {} }; };
  replace([activityRow(1), activityRow(2, { kind: "mention" })]);
  await env.clock.advance(500);
  assert.ok(!mentions.classList.contains("is-folded"));
  assert.deepEqual(glides, ["translateY(-200px)"]);
}));

test("a mention and a comment opening two empty sections together glide the sections below just once", t => inbox(t, async ({ view, env, replace }) => {
  const heights = { mentions: 100, discussions: 200 }, edits = view.panes.get("edits").el;
  const glides = [];
  const laidOut = () => Object.entries(heights).reduce((top, [id, height]) => top + (view.panes.get(id).el.classList.contains("is-folded") ? 0 : height), 40);
  let shift = 0;
  edits.getBoundingClientRect = () => ({ top: laidOut() + shift });
  edits.animate = frames => {
    glides.push(frames[0].transform);
    shift = Number(/-?[\d.]+/.exec(frames[0].transform)[0]);
    return { cancel() { shift = 0; } };
  };
  const comment = { ...activityRow(3, { kind: "comment" }), reason: "comment", commentId: "c1", topicKind: "document", topicId: "c1" };
  replace([activityRow(1), activityRow(2, { kind: "mention" }), comment]);
  await env.clock.advance(500);
  assert.equal(laidOut(), 340, "both sections unfolded");
  assert.equal(laidOut() + shift, 40, "the section below starts where it stood");
  assert.deepEqual(glides, ["translateY(-300px)"]);
}));

test("archiving the last visible row keeps keyboard focus inside the inbox", t => inbox(t, async ({ list, env }) => {
  const archive = list.querySelector('[data-action="archive"]');
  archive.focus();
  archive.click();
  await env.clock.advance(1000);
  const active = list.ownerDocument.activeElement;
  assert.ok(active && list.contains(active) && !active.closest(".is-leaving"), "the keyboard stays in the inbox");
}));
