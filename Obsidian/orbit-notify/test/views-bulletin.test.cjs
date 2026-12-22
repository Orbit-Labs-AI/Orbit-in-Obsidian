"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, memoryStore, inboxPlugin, openView, FIXTURE_NOW_MS } = require("./views-env.cjs");
const { LOAD_DEADLINE_MS } = require("../../orbit-core/ui/load-state.js");

const sha = n => n.toString(16).padStart(40, "0");
const commitsOf = (count, newest = FIXTURE_NOW_MS - 60000) => Array.from({ length: count }, (_, index) => ({
  sha: sha(count - index), login: index % 2 ? "alice" : "carol", at: newest - (count - 1 - index) * 60000, parents: [sha(count - index + 1000)],
  paths: [{ status: "M", path: `Notes/Page ${count - index}.md`, oldPath: "" }],
}));

function boardPlugin(env, { git = {}, store = memoryStore(), data } = {}) {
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
  env.host.app.vault.getAbstractFileByPath = path => ({ path, extension: "md", name: path.split("/").at(-1) });
  if (data) plugin.bulletinData = data;
  plugin.openBulletinItem = async (row, event) => { calls.opened.push({ row, mode: plugin.openMode(event) }); };
  return { plugin, calls, store };
}

test("moving Team activity retains its range and the query typed before the search delay", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env);
    const first = openView(env, env.BulletinView, plugin);
    let move, saved;
    first.leaf.view = first;
    first.leaf.rebuildView = () => { saved = first.getEphemeralState(); };
    first.containerEl.onWindowMigrated = fn => { move = fn; return () => { move = null; }; };
    first.range = "month";
    await first.onOpen();
    await env.settle();
    first.search.input.value = "My draft";
    move?.();
    await first.onClose();
    assert.ok(saved && !move);
    const next = openView(env, env.BulletinView, plugin);
    await next.onOpen();
    next.setEphemeralState(saved);
    await env.settle();
    assert.deepEqual([next.search.input.value, next.query, next.range], ["My draft", "My draft", "month"]);
    await next.onClose();
  } finally { env.done(); }
});

test("every team activity row is an item of a list named by what it says, and the rows that open take the focus", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(3), more: false }) } });
    const view = openView(env, env.BulletinView, plugin);
    view.range = "week";
    await view.onOpen();
    await env.settle();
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
  } finally { env.done(); }
});

test("the team activity tab's onOpen returns before the Git log is read, and shows a skeleton meanwhile", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
    const view = openView(env, env.BulletinView, plugin);
    let opened = false;
    void view.onOpen().then(() => { opened = true; });
    await env.drain();
    assert.equal(opened, true);
    assert.ok(view.body.querySelector(".orbit-ui-skeleton"));
    await view.onClose();
  } finally { env.done(); }
});

test("team activity's toolbar switches its tab to Board when Orbit Board is there, and shows no switch without it", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
    const app = env.host.app, registered = new Set(["orbit-notify-bulletin"]);
    app.viewRegistry = { getViewCreatorByType: type => (registered.has(type) ? () => null : undefined) };
    let view = openView(env, env.BulletinView, plugin);
    await view.onOpen();
    assert.equal(view.contentEl.querySelector('[data-action="shared-tab"]'), null);
    await view.onClose();
    registered.add("orbit-board");
    view = openView(env, env.BulletinView, plugin);
    const states = [];
    Object.assign(view.leaf, { getViewState: () => ({ type: "orbit-notify-bulletin" }), setViewState: async state => { states.push(state.type); } });
    Object.assign(app.workspace, { getLeavesOfType: type => (type === "orbit-notify-bulletin" ? [view.leaf] : []), setActiveLeaf() {}, revealLeaf: async () => {} });
    await view.onOpen();
    const views = view.contentEl.querySelector('[data-action="shared-tab"]');
    assert.ok(views, "the switch is in the toolbar");
    assert.equal(views.parentNode.firstChild, views, "the switch leads the toolbar");
    assert.deepEqual([...views.querySelectorAll("[data-id]")].map(item => [item.dataset.id, item.getAttribute("aria-checked")]), [["orbit-board", "false"], ["orbit-notify-bulletin", "true"]]);
    views.querySelector('[data-id="orbit-board"]').click();
    await env.drain();
    assert.deepEqual(states, ["orbit-board"]);
    await view.onClose();
  } finally { env.done(); }
});

test("team activity restored outside the main area closes there and leaves the shared tab on the Board", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
    const app = env.host.app, states = [];
    const boardLeaf = { getRoot: () => app.workspace.rootSplit, view: { getViewType: () => "orbit-board" }, getViewState: () => ({ type: "orbit-board" }), setViewState: async state => { states.push(state.type); } };
    Object.assign(app.workspace, { getLeavesOfType: type => (type === "orbit-board" ? [boardLeaf] : []), setActiveLeaf() {}, revealLeaf: async () => {}, getLeaf: () => { throw new Error("no new tab"); } });
    const view = openView(env, env.BulletinView, plugin);
    let detached = false;
    Object.assign(view.leaf, { getRoot: () => ({ side: true }), detach: () => { detached = true; } });
    await view.onOpen();
    await env.advance(1);
    assert.equal(detached, true);
    assert.deepEqual(states, []);
    await view.onClose();
  } finally { env.done(); }
});

test("the newest 100 commits draw while the rest of the log is still being read", async () => {
  const env = await viewsEnv();
  try {
    let finish;
    const all = commitsOf(150);
    const { plugin, calls } = boardPlugin(env, { git: { markdownLog: async ({ max }) => (max <= 100 ? { commits: all.slice(-100), more: true } : new Promise(resolve => { finish = () => resolve({ commits: all, more: false }); })) } });
    const view = openView(env, env.BulletinView, plugin);
    view.range = "week";
    await view.onOpen();
    await env.advance(1000);
    assert.deepEqual(calls.markdownLog.map(call => call.max), [100, 2000]);
    const early = view.body.querySelectorAll(".orbit-notify-feed-row").length;
    assert.ok(early > 0, "no row drew from the first chunk");
    assert.equal(view.loads.snapshot.phase, "loading");
    assert.equal(view.data.partial, true);
    finish();
    await env.advance(1000);
    assert.equal(view.loads.snapshot.phase, "ready");
    assert.equal(view.data.partial, false);
    assert.equal(view.data.events.length, 150);
    await view.onClose();
  } finally { env.done(); }
});

test("a refresh keeps the rows on screen with a progress line until the new rows replace them", async () => {
  const env = await viewsEnv();
  try {
    let release = null;
    const { plugin } = boardPlugin(env, { git: { markdownLog: async () => (release ? new Promise(resolve => { release.resolve = resolve; }) : { commits: commitsOf(5), more: false }) } });
    const view = openView(env, env.BulletinView, plugin);
    view.range = "week";
    await view.onOpen();
    await env.settle();
    const rows = [...view.body.querySelectorAll(".orbit-notify-feed-row")];
    assert.equal(rows.length, 5);
    release = {};
    plugin.epoch++;
    void view.read();
    await env.advance(200);
    assert.equal(rows.every(row => row.isConnected), true);
    assert.equal(view.body.querySelector(".orbit-ui-skeleton"), null);
    assert.ok(view.body.querySelector(".orbit-ui-progress-line:not([hidden])"));
    release.resolve({ commits: commitsOf(6), more: false });
    await env.settle();
    assert.equal(view.body.querySelectorAll(".orbit-notify-feed-row").length, 6);
    assert.equal(view.body.querySelector(".orbit-ui-progress-line"), null);
    await view.onClose();
  } finally { env.done(); }
});

test("the board's start check asks again after a failed read, and opens the board once a row shows", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env);
    let reads = 0, opened = 0;
    plugin.bulletinData = async () => { reads++; if (reads === 1) throw new Error("Identity not ready."); return { head: sha(1), events: [] }; };
    plugin.bulletinShows = async () => true;
    plugin.openBulletin = async () => { opened++; };
    plugin.syncApi = () => ({ status: () => ({ state: "synced", at: 1 }) });
    plugin.bulletinStart();
    await env.drain();
    assert.equal(reads, 1);
    assert.equal(opened, 0);
    env.host.app.workspace.trigger("orbit-sync:changed");
    await env.drain();
    assert.equal(reads, 2);
    assert.equal(opened, 1);
    env.host.app.workspace.trigger("orbit-sync:changed");
    await env.drain();
    assert.equal(reads, 2);
    plugin.unload();
  } finally { env.done(); }
});

test("closing the board after a visit records the time of the read it showed, not the time it closed", async () => {
  const env = await viewsEnv();
  try {
    const store = memoryStore();
    const { plugin } = boardPlugin(env, { store, git: { markdownLog: async () => ({ commits: commitsOf(3), more: false }) } });
    const view = openView(env, env.BulletinView, plugin);
    await view.onOpen();
    await env.settle();
    const readAt = view.data.until;
    await env.advance(3 * 60000);
    view.activeMs = 10000;
    await view.onClose();
    assert.equal(store.get("visit:at"), readAt);
    assert.equal(store.get("visit:head"), sha(1));
  } finally { env.done(); }
});

test("the board leaves Obsidian's setState(state, result) to Obsidian", async () => {
  const env = await viewsEnv();
  try {
    assert.equal(Object.hasOwn(env.BulletinView.prototype, "setState"), false);
    assert.equal(typeof env.BulletinView.prototype.patchFilters, "function");
  } finally { env.done(); }
});

test("a middle click on a team activity row opens it in a new tab", async () => {
  const env = await viewsEnv();
  try {
    const { plugin, calls } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(2), more: false }) } });
    const view = openView(env, env.BulletinView, plugin);
    view.range = "week";
    await view.onOpen();
    await env.settle();
    const row = view.body.querySelector(".orbit-notify-feed-row[data-kind=edited]");
    env.fire(row, "auxclick", { button: 1 });
    await env.settle();
    assert.equal(calls.opened.length, 1);
    assert.equal(calls.opened[0].mode, "tab");
    await view.onClose();
  } finally { env.done(); }
});

test("rows reused across searches are cached once by their content, and the cache is bounded", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(3), more: false }) } });
    const view = openView(env, env.BulletinView, plugin);
    view.range = "week";
    await view.onOpen();
    await env.settle();
    const first = view.body.querySelector('.orbit-notify-feed-row[data-path="Notes/Page 1.md"]');
    for (const query of ["Page", "Page 1", "page 1", ""]) { view.query = query; view.render(); }
    await env.settle();
    assert.equal(view.body.querySelector('.orbit-notify-feed-row[data-path="Notes/Page 1.md"]'), first);
    assert.equal(view.rowNodes.size, 3);
    for (let index = 0; index < 400; index++) view.rowNodes.set(`k${index}`, first);
    assert.equal(view.rowNodes.size, 300);
    await view.onClose();
  } finally { env.done(); }
});

test("an action whose button left the document before its task ended leaves no busy state on the button", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
    const view = openView(env, env.BulletinView, plugin);
    await view.onOpen();
    let finish;
    const running = view.act(() => new Promise(resolve => { finish = resolve; }), view.seen);
    await env.advance(500);
    assert.equal(view.seen.getAttribute("aria-busy"), "true");
    view.seen.remove();
    finish();
    await running;
    assert.equal(view.seen.getAttribute("aria-busy"), null);
    assert.equal(view.seen.getAttribute("aria-disabled"), null);
    assert.equal(view.seen.classList.contains("is-busy"), false);
    await view.onClose();
  } finally { env.done(); }
});

test("the dashboard's Refresh asks for a recount, not the remembered numbers", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
    const view = openView(env, env.BulletinView, plugin);
    await view.onOpen();
    const reads = [];
    view.board = { read: async options => { reads.push(options); }, destroy() {}, editing: false };
    env.fire(view.statsRefresh, "click");
    await env.settle();
    assert.deepEqual(reads, [{ refresh: true }]);
    await view.onClose();
  } finally { env.done(); }
});

test("a Refresh whose load never answers ends at the deadline with its failure in diagnostics, and leaves no rejection that nobody handles", async () => {
  const env = await viewsEnv();
  const unhandled = [], onUnhandled = reason => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);
  try {
    const { plugin } = boardPlugin(env, { data: () => new Promise(() => {}) });
    const warnings = [];
    plugin.logger = { warn: (event, data) => { warnings.push([event, data?.error]); }, span: () => ({ end() {} }) };
    const view = openView(env, env.BulletinView, plugin);
    await view.onOpen();
    view.board = { read: () => new Promise(() => {}), destroy() {}, editing: false };
    view.read = () => new Promise(() => {});
    env.fire(view.statsRefresh, "click");
    env.fire(view.refreshButton, "click");
    await env.advance(LOAD_DEADLINE_MS + 1000);
    await env.settle();
    await env.drain();
    assert.deepEqual(unhandled.map(reason => reason?.name || String(reason)), []);
    assert.deepEqual(warnings.filter(([event]) => event === "notify.refresh-failed"), [["notify.refresh-failed", "LoadTimeoutError"], ["notify.refresh-failed", "LoadTimeoutError"]]);
    for (const control of [view.statsRefresh, view.refreshButton]) assert.equal(control.getAttribute("aria-busy"), null);
    await view.onClose();
  } finally { process.off("unhandledRejection", onUnhandled); env.done(); }
});

test("the board opened by the start check reuses that check's read: Git is read once", async () => {
  const env = await viewsEnv();
  try {
    const { plugin, calls } = boardPlugin(env, { git: { markdownLog: async () => ({ commits: commitsOf(4), more: false }) } });
    const data = await plugin.bulletinData("visit");
    assert.equal(await plugin.bulletinShows(data), true);
    const view = openView(env, env.BulletinView, plugin);
    await view.onOpen();
    await env.settle();
    assert.equal(calls.markdownLog.length, 1);
    assert.equal(view.data, data);
    await view.onClose();
  } finally { env.done(); }
});

test("the start check's fallback waits for Orbit Sync's first cycle through the startup scheduler, arms no timer of its own and leaves with Notify's lifetime", async () => {
  const env = await viewsEnv();
  try {
    const { plugin } = boardPlugin(env);
    const scheduled = [];
    plugin.lifetime = new AbortController();
    plugin.startup = { schedule: (task, options) => { scheduled.push({ task, options }); return new Promise(() => {}); } };
    let reads = 0;
    plugin.bulletinData = async () => { reads++; return { head: sha(1), events: [] }; };
    plugin.bulletinShows = async () => false;
    plugin.syncApi = () => ({ status: () => ({ state: "syncing", at: 0 }) });
    const timers = env.host.clock.timers.size;
    plugin.bulletinStart();
    await env.drain();
    assert.equal(reads, 0, "Orbit Sync has not finished a cycle yet");
    assert.equal(env.host.clock.timers.size, timers);
    assert.equal(scheduled.length, 1);
    assert.deepEqual(scheduled[0].options.after, ["sync:first-cycle"]);
    assert.equal(scheduled[0].options.signal, plugin.lifetime.signal);
    scheduled[0].task({ missed: ["sync:first-cycle"] });
    await env.drain();
    assert.equal(reads, 1, "past the milestone or its fallback the check runs anyway");
    plugin.unload();
  } finally { env.done(); }
});
