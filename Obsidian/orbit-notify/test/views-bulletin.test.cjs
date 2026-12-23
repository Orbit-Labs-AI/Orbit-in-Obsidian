"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, accountStore, inboxPlugin, openView, FIXTURE_NOW_MS } = require("./views-env.cjs");
const { LOAD_DEADLINE_MS } = require("../../orbit-core/ui/load-state.js");

const sha = n => n.toString(16).padStart(40, "0");
const commitsOf = (count, newest = FIXTURE_NOW_MS - 60000) => Array.from({ length: count }, (_, index) => ({
  sha: sha(count - index), login: index % 2 ? "alice" : "carol", at: newest - (count - 1 - index) * 60000, parents: [sha(count - index + 1000)],
  paths: [{ status: "M", path: `Notes/Page ${count - index}.md`, oldPath: "" }],
}));

const pages = count => ({ files: Object.fromEntries(commitsOf(count).map(({ paths }) => [paths[0].path, "text"])) });

function boardPlugin(env, { git = {}, store = accountStore(env), data } = {}) {
  const api = identityApi();
  const plugin = inboxPlugin(env, { api, store });
  plugin.device.bulletin = env.bulletinState(null);
  plugin.sameIdentity = () => true;
  plugin.ensureAccount = async () => store;
  plugin.allowed = () => true;
  plugin.releases = async () => [];
  plugin.readBlobs = async () => new Map();
  const calls = { markdownLog: [], opened: [] };
  const reader = {
    head: async () => git.head || sha(1),
    exists: async () => true,
    commitBefore: async () => sha(9999),
    changes: async () => [],
    markdownLog: options => { calls.markdownLog.push(options); return (git.markdownLog || (async () => ({ commits: [], more: false })))(options); },
  };
  plugin.gitReader = async () => reader;
  if (data) plugin.bulletinData = data;
  plugin.openBulletinItem = async (row, event) => { calls.opened.push({ row, mode: plugin.openMode(event) }); };
  return { plugin, calls, store };
}

test("moving Team activity retains its range and the query typed before the search delay", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env);
  const first = openView(env, env.BulletinView, plugin);
  let move, saved;
  first.leaf.view = first;
  first.leaf.rebuildView = () => { saved = first.getEphemeralState(); };
  first.containerEl.onWindowMigrated = fn => { move = fn; return () => { move = null; }; };
  first.range = "month";
  await first.onOpen();
  await env.clock.frame(2);
  first.search.input.value = "My draft";
  move?.();
  await first.onClose();
  assert.ok(saved && !move);
  const next = openView(env, env.BulletinView, plugin);
  await next.onOpen();
  next.setEphemeralState(saved);
  await env.clock.frame(2);
  assert.deepEqual([next.search.input.value, next.query, next.range], ["My draft", "My draft", "month"]);
  await next.onClose();
});

test("every team activity row is an item of a list named by what it says, and the rows that open take the focus", async t => {
  const env = await viewsEnv(t, pages(3));
  const { plugin } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(3), more: false }) } });
  const view = openView(env, env.BulletinView, plugin);
  view.range = "week";
  await view.onOpen();
  await env.clock.frame(2);
  const rows = [...view.body.querySelectorAll(".orbit-notify-feed-row")];
  assert.ok(rows.length > 0);
  for (const row of rows) {
    assert.equal(row.getAttribute("role"), "listitem");
    assert.equal(row.parentNode.getAttribute("role"), "list");
    const name = row.getAttribute("aria-label") || "";
    assert.ok(name.includes(row.querySelector(".orbit-notify-feed-actor").textContent), name);
    assert.ok(name.includes(row.querySelector(".orbit-notify-feed-item").textContent), name);
    if (row.classList.contains("is-action")) assert.equal(row.tabIndex, 0);
  }
  await view.onClose();
});

test("the team activity tab's onOpen returns before the Git log is read, and shows a skeleton meanwhile", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
  const view = openView(env, env.BulletinView, plugin);
  let opened = false;
  void view.onOpen().then(() => { opened = true; });
  await env.clock.settle();
  assert.equal(opened, true);
  assert.ok(view.body.querySelector(".orbit-ui-skeleton"));
  await view.onClose();
});

test("team activity's toolbar switches its tab to Board when Orbit Board is there, and shows no switch without it", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
  const { app, workspace } = env.host;
  await app.viewRegistry.registerView("orbit-notify-bulletin", leaf => new env.BulletinView(leaf, plugin));
  const leaf = workspace.getLeaf(false);
  await leaf.setViewState({ type: "orbit-notify-bulletin" });
  assert.ok(!leaf.view.contentEl.querySelector('[data-action="shared-tab"]'));
  await app.viewRegistry.registerView("orbit-board", tab => new env.host.obsidian.ItemView(tab));
  await leaf.rebuildView();
  const view = leaf.view;
  const views = view.contentEl.querySelector('[data-action="shared-tab"]');
  assert.ok(views, "the switch is in the toolbar");
  assert.ok(views.parentNode.firstChild === views, "the switch leads the toolbar");
  assert.deepEqual([...views.querySelectorAll("[data-id]")].map(item => [item.dataset.id, item.getAttribute("aria-checked")]), [["orbit-board", "false"], ["orbit-notify-bulletin", "true"]]);
  views.querySelector('[data-id="orbit-board"]').click();
  await env.clock.settle();
  await workspace.idle();
  assert.equal(leaf.getViewState().type, "orbit-board");
  assert.ok(workspace.activeLeaf === leaf);
});

test("team activity restored outside the main area closes there and leaves the shared tab on the Board", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
  const { app, workspace } = env.host;
  await app.viewRegistry.registerView("orbit-notify-bulletin", leaf => new env.BulletinView(leaf, plugin));
  const board = workspace.getLeaf(false);
  await board.setViewState({ type: "orbit-board" });
  const side = workspace.getRightLeaf(false);
  await side.setViewState({ type: "orbit-notify-bulletin" });
  await env.clock.advance(1);
  await workspace.idle();
  assert.ok(!workspace.getLeafById(side.id));
  assert.ok(workspace.activeLeaf === board);
  assert.equal(board.getViewState().type, "orbit-board");
  assert.equal(workspace.getLeavesOfType("orbit-notify-bulletin").length, 0);
});

test("the newest 100 commits draw while the rest of the log is still being read", async t => {
  const env = await viewsEnv(t, pages(150));
  let finish;
  const all = commitsOf(150);
  const { plugin, calls } = boardPlugin(env, { git: { markdownLog: async ({ max }) => (max <= 100 ? { commits: all.slice(-100), more: true } : new Promise(resolve => { finish = () => resolve({ commits: all, more: false }); })) } });
  const view = openView(env, env.BulletinView, plugin);
  view.range = "week";
  await view.onOpen();
  await env.clock.advance(1000);
  assert.deepEqual(calls.markdownLog.map(call => call.max), [100, 2000]);
  const early = view.body.querySelectorAll(".orbit-notify-feed-row").length;
  assert.ok(early > 0, "no row drew from the first chunk");
  assert.equal(view.loads.snapshot.phase, "loading");
  assert.equal(view.data.partial, true);
  finish();
  await env.clock.advance(1000);
  assert.equal(view.loads.snapshot.phase, "ready");
  assert.equal(view.data.partial, false);
  assert.equal(view.data.events.length, 150);
  await view.onClose();
});

test("the rows of team activity ask Git for their versions in batches, not one row at a time", async t => {
  const commits = commitsOf(150).map((commit, index) => ({ ...commit, paths: [{ status: "M", path: `Topic ${index}/Page.md`, oldPath: "" }] }));
  const env = await viewsEnv(t, { files: Object.fromEntries(commits.map(({ paths }) => [paths[0].path, "text"])) }), asked = [];
  const { plugin } = boardPlugin(env, { git: { markdownLog: async () => ({ commits, more: false }) } });
  plugin.readBlobs = async specs => { asked.push(specs.length); return new Map(specs.map(spec => [spec, { text: spec }])); };
  const view = openView(env, env.BulletinView, plugin);
  view.range = "week";
  await view.onOpen();
  await env.clock.advance(1000);
  while (view.cursor < view.queue.length) await view.more();
  assert.equal(view.body.querySelectorAll(".orbit-notify-feed-row").length, 150);
  assert.deepEqual(asked, [120, 120, 60]);
  await view.onClose();
});

test("a refresh keeps the rows on screen with a progress line until the new rows replace them", async t => {
  const env = await viewsEnv(t, pages(6));
  let release = null;
  const { plugin } = boardPlugin(env, { git: { markdownLog: async () => (release ? new Promise(resolve => { release.resolve = resolve; }) : { commits: commitsOf(5), more: false }) } });
  const view = openView(env, env.BulletinView, plugin);
  view.range = "week";
  await view.onOpen();
  await env.clock.frame(2);
  const rows = [...view.body.querySelectorAll(".orbit-notify-feed-row")];
  assert.equal(rows.length, 5);
  release = {};
  plugin.epoch++;
  void view.read();
  await env.clock.advance(200);
  assert.equal(rows.every(row => row.isConnected), true);
  assert.ok(!view.body.querySelector(".orbit-ui-skeleton"));
  assert.ok(view.body.querySelector(".orbit-ui-progress-line:not([hidden])"));
  release.resolve({ commits: commitsOf(6), more: false });
  await env.clock.frame(2);
  assert.equal(view.body.querySelectorAll(".orbit-notify-feed-row").length, 6);
  assert.ok(!view.body.querySelector(".orbit-ui-progress-line"));
  await view.onClose();
});

test("the board's start check asks again after a failed read, and opens the board once a row shows", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env);
  let reads = 0, opened = 0;
  plugin.bulletinData = async () => { reads++; if (reads === 1) throw new Error("Identity not ready."); return { head: sha(1), events: [] }; };
  plugin.bulletinShows = async () => true;
  plugin.openBulletin = async () => { opened++; };
  plugin.syncApi = () => ({ status: () => ({ state: "synced", at: 1 }) });
  plugin.bulletinStart();
  await env.clock.settle();
  assert.equal(reads, 1);
  assert.equal(opened, 0);
  env.host.app.workspace.trigger("orbit-sync:changed");
  await env.clock.settle();
  assert.equal(reads, 2);
  assert.equal(opened, 1);
  env.host.app.workspace.trigger("orbit-sync:changed");
  await env.clock.settle();
  assert.equal(reads, 2);
  plugin.unload();
});

test("closing the board after a visit records the time of the read it showed, not the time it closed", async t => {
  const env = await viewsEnv(t, pages(3));
  const store = accountStore(env);
  const { plugin } = boardPlugin(env, { store, git: { markdownLog: async () => ({ commits: commitsOf(3), more: false }) } });
  const view = openView(env, env.BulletinView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const readAt = view.data.until;
  await env.clock.advance(3 * 60000);
  view.activeMs = 10000;
  await view.onClose();
  assert.equal(store.get("visit:at"), readAt);
  assert.equal(store.get("visit:head"), sha(1));
});

test("the board leaves Obsidian's setState(state, result) to Obsidian", async t => {
  const env = await viewsEnv(t);
  assert.equal(Object.hasOwn(env.BulletinView.prototype, "setState"), false);
  assert.equal(typeof env.BulletinView.prototype.patchFilters, "function");
});

test("a middle click on a team activity row opens it in a new tab", async t => {
  const env = await viewsEnv(t, pages(2));
  const { plugin, calls } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(2), more: false }) } });
  const view = openView(env, env.BulletinView, plugin);
  view.range = "week";
  await view.onOpen();
  await env.clock.frame(2);
  const row = view.body.querySelector(".orbit-notify-feed-row[data-kind=edited]");
  env.fire(row, "auxclick", { button: 1 });
  await env.clock.frame(2);
  assert.equal(calls.opened.length, 1);
  assert.equal(calls.opened[0].mode, "tab");
  await view.onClose();
});

test("rows reused across searches are cached once by their content, and the cache is bounded", async t => {
  const env = await viewsEnv(t, pages(3));
  const { plugin } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(3), more: false }) } });
  const view = openView(env, env.BulletinView, plugin);
  view.range = "week";
  await view.onOpen();
  await env.clock.frame(2);
  const first = view.body.querySelector('.orbit-notify-feed-row[data-path="Notes/Page 1.md"]');
  for (const query of ["Page", "Page 1", "page 1", ""]) { view.query = query; view.render(); }
  await env.clock.frame(2);
  assert.ok(view.body.querySelector('.orbit-notify-feed-row[data-path="Notes/Page 1.md"]') === first);
  assert.equal(view.rowNodes.size, 3);
  for (let index = 0; index < 400; index++) view.rowNodes.set(`k${index}`, first);
  assert.equal(view.rowNodes.size, 300);
  await view.onClose();
});

test("an action whose button left the document before its task ended leaves no busy state on the button", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
  const view = openView(env, env.BulletinView, plugin);
  await view.onOpen();
  let finish;
  const running = view.act(() => new Promise(resolve => { finish = resolve; }), view.seen);
  await env.clock.advance(500);
  assert.equal(view.seen.getAttribute("aria-busy"), "true");
  view.seen.remove();
  finish();
  await running;
  assert.equal(view.seen.getAttribute("aria-busy"), null);
  assert.equal(view.seen.getAttribute("aria-disabled"), null);
  assert.equal(view.seen.classList.contains("is-busy"), false);
  await view.onClose();
});

test("the dashboard's Refresh asks for a recount, not the remembered numbers", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
  const view = openView(env, env.BulletinView, plugin);
  await view.onOpen();
  const reads = [];
  view.board = { read: async options => { reads.push(options); }, destroy() {}, editing: false };
  env.fire(view.statsRefresh, "click");
  await env.clock.frame(2);
  assert.deepEqual(reads, [{ refresh: true }]);
  await view.onClose();
});

test("a Refresh whose load never answers ends at the deadline with its failure in diagnostics, and leaves no rejection that nobody handles", async t => {
  const env = await viewsEnv(t);
  const unhandled = [], onUnhandled = reason => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
    const warnings = [];
    plugin.logger = { dispose: async () => {}, warn: (event, data) => { warnings.push([event, data?.error]); }, span: () => ({ end() {} }) };
    const view = openView(env, env.BulletinView, plugin);
    await view.onOpen();
    view.board = { read: () => new Promise(() => {}), destroy() {}, editing: false };
    view.read = () => new Promise(() => {});
    env.fire(view.statsRefresh, "click");
    env.fire(view.refreshButton, "click");
    await env.clock.advance(LOAD_DEADLINE_MS + 1000);
    await env.clock.frame(2);
    await env.clock.settle();
    assert.deepEqual(unhandled.map(reason => reason?.name || String(reason)), []);
    assert.deepEqual(warnings.filter(([event]) => event === "notify.refresh-failed"), [["notify.refresh-failed", "LoadTimeoutError"], ["notify.refresh-failed", "LoadTimeoutError"]]);
    for (const control of [view.statsRefresh, view.refreshButton]) assert.equal(control.getAttribute("aria-busy"), null);
    await view.onClose();
  } finally { process.off("unhandledRejection", onUnhandled); }
});

test("the board opened by the start check reuses that check's read: Git is read once", async t => {
  const env = await viewsEnv(t, pages(4));
  const { plugin, calls } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(4), more: false }) } });
  const data = await plugin.bulletinData("visit");
  assert.equal(await plugin.bulletinShows(data), true);
  const view = openView(env, env.BulletinView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  assert.equal(calls.markdownLog.length, 1);
  assert.ok(view.data === data);
  await view.onClose();
});

test("the start check's fallback waits for Orbit Sync's first cycle through the startup scheduler, arms no timer of its own and leaves with Notify's lifetime", async t => {
  const env = await viewsEnv(t);
  const { plugin } = boardPlugin(env);
  const scheduled = [];
  plugin.lifetime = new AbortController();
  plugin.startup = { schedule: (task, options) => { scheduled.push({ task, options }); return new Promise(() => {}); } };
  let reads = 0;
  plugin.bulletinData = async () => { reads++; return { head: sha(1), events: [] }; };
  plugin.bulletinShows = async () => false;
  plugin.syncApi = () => ({ status: () => ({ state: "syncing", at: 0 }) });
  const timers = env.clock.size;
  plugin.bulletinStart();
  await env.clock.settle();
  assert.equal(reads, 0, "Orbit Sync has not finished a cycle yet");
  assert.equal(env.clock.size, timers);
  assert.equal(scheduled.length, 1);
  assert.deepEqual(scheduled[0].options.after, ["sync:first-cycle"]);
  assert.equal(scheduled[0].options.signal, plugin.lifetime.signal);
  scheduled[0].task({ missed: ["sync:first-cycle"] });
  await env.clock.settle();
  assert.equal(reads, 1, "past the milestone or its fallback the check runs anyway");
  plugin.unload();
});

test("concurrent unfolds share a read, refolding restores skipped rows and regrouping reuses the same row", async t => {
  const env = await viewsEnv(t, { files: { "产品与研发/设计.md": "新增架构说明" } });
  const now = 1763100000000;
  const members = [{ id: "bob", label: "Bob" }, { id: "alice", label: "Alice" }];
  const plugin = inboxPlugin(env, { api: identityApi({ members }) });
  plugin.device.bulletin = env.bulletinState(null);
  const view = openView(env, env.BulletinView, plugin);
  view.build();
  view.data = {
    head: "a".repeat(40),
    since: now - 86400000,
    more: false,
    actor: "bob",
    roster: members,
    events: [{
      key: "ev-reuse-1",
      type: "created",
      login: "alice",
      path: "产品与研发/设计.md",
      area: "产品与研发",
      folder: "产品与研发",
      sentence: "新增架构说明",
      at: now - 3000,
    }],
  };
  view.render();
  await env.clock.frame();
  const rowDay = view.body.querySelector(".orbit-notify-feed-row");
  assert.ok(rowDay);

  view.patchFilters({ grouping: "member" });
  await env.clock.frame();
  const rowMember = view.body.querySelector(".orbit-notify-feed-row");
  assert.ok(rowDay === rowMember);

  let releaseCheck;
  let checkCalls = 0;
  plugin.bulletinPending = rows => rows;
  plugin.checkBulletinRows = () => {
    checkCalls++;
    return new Promise(resolve => { releaseCheck = resolve; });
  };
  const foldedKey = "folder:产品与研发";
  plugin.saveBulletin({ grouping: "folder", folds: { [foldedKey]: false } });
  view.render();
  const group = view.groups.find(g => g.key === foldedKey);
  assert.equal(group.skipped.length, 1);

  plugin.saveBulletin({ folds: {} });
  const p1 = view.unfold(group);
  const p2 = view.unfold(group);
  assert.ok(group.unfolding);
  assert.equal(checkCalls, 1);

  plugin.saveBulletin({ folds: { [foldedKey]: false } });
  releaseCheck();
  await Promise.all([p1, p2]);
  assert.equal(checkCalls, 1);
  assert.equal(group.skipped.length, 1);
  assert.equal(group.unfolding, null);
  await view.onClose();
});

test("the active range clears the focused day and a wider range keeps the day that opened it", async t => {
  const env = await viewsEnv(t);
  const { addDays } = env.source("orbit-collab-core/stats.js");
  const { buildStats } = env.source("orbit-notify/src/stats-build.js");
  const { teamModel } = env.source("orbit-notify/src/stats-team.js");
  const { createStatsBoard } = env.source("orbit-notify/src/stats-view.js");
  env.cleanup.push(() => env.source("orbit-core/ui/kit-styles-runtime.js").releaseKitStyles());
  const today = "2026-11-14";
  const in7Day = addDays(today, -2);
  const outOf7Day = addDays(today, -15);
  const roster = [{ id: "alice", label: "Alice", hue: 30 }];
  const records = {
    [outOf7Day]: { day: outOf7Day, key: "1:a", commits: 1, series: { alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "A.md": [120, 0, 8, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] } } },
    [in7Day]: { day: in7Day, key: "2:b", commits: 1, series: { alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "A.md": [100, 0, 8, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] } } },
  };

  const model = teamModel();
  const boardHost = env.host.workspace.containerEl.createDiv();
  const board = createStatsBoard({
    host: boardHost,
    model,
    load: async ({ days }) => buildStats({ records, facts: [], roster, range: { days, to: today } }),
    state: { range: 7, scope: null, layout: model.layout, choices: {}, hidden: [], version: model.version },
    saveState: () => {},
  });
  try {
    await board.read();

    board.setDay(in7Day);
    assert.equal(board.day, in7Day);
    board.setRange(7);
    assert.equal(board.day, null);

    board.setDay(outOf7Day);
    assert.equal(board.range, 30);
    await env.clock.frame(2);
    assert.equal(board.day, outOf7Day);
  } finally {
    board.destroy();
  }
});

test("a recount waits for a busy dashboard and never overwrites its error", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env);
  plugin.device.bulletin = env.bulletinState(null);
  const view = openView(env, env.BulletinView, plugin);
  view.mode = "stats";
  view.scopeButton = view.contentEl.ownerDocument.createElement("button");
  view.statsRange = { set() {} };
  view.sub = { start: view.contentEl.ownerDocument.createElement("div") };
  view.bar = { fit() {} };
  const reads = [];
  view.board = {
    busy: true,
    phase: "loading",
    range: 30,
    day: null,
    stats: null,
    editing: false,
    scopeEntry: () => ({ label: "All members" }),
    scopes: () => [],
    read: o => { reads.push(o); return Promise.resolve(); },
    destroy: () => {},
  };

  view.statsStale();
  assert.equal(view.statsStalePending, true, "statsStale must defer while board.busy is true");
  assert.equal(reads.length, 0, "statsStale must not invoke quiet read while busy");

  view.board.busy = false;
  view.board.phase = "error";
  view.statsLabels();
  assert.equal(view.statsStalePending, false);
  assert.equal(reads.length, 0, "error/timeout phase must not be overwritten by deferred quiet refresh");

  view.board.busy = true;
  view.statsStale();
  view.board.busy = false;
  view.board.phase = "ready";
  view.whenStatsVisible = (_k, fn) => fn();
  view.statsLabels();
  assert.deepEqual(reads, [{ quiet: true }], "deferred quiet refresh runs once board settles in ready phase");
  await view.onClose();
});
