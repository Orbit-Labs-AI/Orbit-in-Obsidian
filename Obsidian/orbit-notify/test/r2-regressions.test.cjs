"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Navigation } = require("../src/navigate");

const SHARED_KEY = Symbol.for("orbit.shared.v1");

test("BN-P1-6: Notify Navigation.openDecision forwards ballot and discussion flags in router payload", async () => {
  const calls = [];
  const router = {
    has: route => route === "board.openDecision",
    open: async (route, payload, options) => { calls.push({ route, payload, options }); return true; },
  };
  const ctx = Object.create(Navigation.prototype);
  ctx.app = { [SHARED_KEY]: { router } };
  ctx.boardApi = () => null;
  ctx.provider = () => null;

  await ctx.openDecision("dec-42", { ballot: true, discussion: true, commentId: "c-7" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].route, "board.openDecision");
  assert.deepEqual(calls[0].payload, { id: "dec-42", ballot: true, discussion: true, focusCommentId: "c-7" });
});

test("RC-3: ReminderView.select switches activity/todo tabs and renders message rows with data-kind='message'", async () => {
  const { viewsEnv, identityApi, activityRow, inboxPlugin, openView, hex } = require("./views-env.cjs");
  const env = await viewsEnv();
  try {
    const notice = {
      id: "n-1", kind: "notice", archived: false,
      values: { title: "Team standup moved", body: "Starts at 10:30", author: "alice", recipients: ["bob"], scope: "members", createdAt: new Date(Date.now() - 60000).toISOString() },
    };
    const api = identityApi({ records: { notice: [notice] } });
    const msgRow = { id: hex(11), group: "notice:n-1", kind: "message", reason: "notice-you", sender: "alice", senders: ["alice"], path: "", agent: false, at: Date.now() - 60000, count: 1, read: false };
    const reminder = { id: "rem-1", kind: "task", category: "assignment", targetId: "task-1", title: "Ship release", reason: "Assigned to you", at: Date.now() - 30000 };
    const plugin = inboxPlugin(env, { api, inbox: [msgRow], reminders: [reminder] });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.advance(1000);

    const card = view.contentEl.querySelector(`.orbit-notify-row[data-id="${hex(11)}"]`);
    assert.ok(card, "message row must render in activity tab");
    assert.equal(card.dataset.kind, "message", "message row must carry data-kind='message'");

    assert.equal(typeof view.select, "function", "ReminderView.prototype.select must exist");
    view.select("todo");
    await env.advance(1000);
    assert.equal(plugin.tab(), "todo", "select('todo') must switch plugin tab to todo");
    assert.ok(view.contentEl.querySelector('.orbit-notify-pane[data-pane="tasks"]'), "todo tab must show todo panes");
    assert.equal(view.contentEl.querySelector('.orbit-notify-pane[data-pane="mentions"]'), null, "todo tab must not render activity panes");

    view.select("activity");
    await env.advance(1000);
    assert.equal(plugin.tab(), "activity");
    assert.ok(view.contentEl.querySelector('.orbit-notify-pane[data-pane="mentions"]'));
    await view.onClose();
  } finally { env.done(); }
});

test("RC-3: ReminderView floor(), fitRow()/fit(), and ResizeObserver disconnect on onClose", async () => {
  const { viewsEnv, identityApi, activityRow, inboxPlugin, openView } = require("./views-env.cjs");
  const env = await viewsEnv();
  try {
    let disconnected = 0;
    const observed = new Set();
    const callbacks = [];
    env.host.window.ResizeObserver = class MockRO {
      constructor(cb) { this.cb = cb; callbacks.push(cb); }
      observe(el) { observed.add(el); }
      unobserve(el) { observed.delete(el); }
      disconnect() { disconnected++; observed.clear(); }
    };
    const plugin = inboxPlugin(env, { api: identityApi(), inbox: [activityRow(21, { kind: "mention" })] });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.advance(1000);

    const pane = [...view.panes.values()].find(p => p.rows.length > 0);
    assert.ok(pane, "expected populated pane");
    assert.ok(observed.has(pane.list), "pane list should be observed by ResizeObserver");
    const firstRow = pane.list.firstElementChild;
    firstRow.getBoundingClientRect = () => ({ height: 88, width: 280 });
    pane.el.firstElementChild.getBoundingClientRect = () => ({ height: 30, width: 280 });
    view.floor(pane);
    assert.equal(pane.el.style.getPropertyValue("--orbit-notify-pane-floor"), "130px");

    const doc = view.contentEl.ownerDocument;
    const line = doc.createElement("div");
    Object.defineProperty(line, "clientWidth", { value: 140, configurable: true });
    Object.defineProperty(line, "isConnected", { value: true, configurable: true });
    const group = doc.createElement("span");
    line.appendChild(group);
    const chips = ["alice", "bob", "carol"].map(id => {
      const c = doc.createElement("span");
      c.dataset.participant = id;
      c.getBoundingClientRect = () => ({ width: 60, height: 18 });
      group.appendChild(c);
      return c;
    });
    view.fitRow(line, group);
    const more = group.querySelector(".orbit-notify-fit-more");
    assert.ok(more, "fitRow must create overflow badge");
    view.fit(line, group, more);
    assert.equal(chips[0].hidden, false, "first participant stays visible");
    assert.equal(chips[2].hidden, true, "overflowing participant is hidden");
    assert.equal(more.hidden, false, "overflow count badge is shown");
    assert.match(more.textContent, /2/);

    await view.onClose();
    assert.equal(view.sizes, null, "onClose must clear ResizeObserver");
    assert.ok(disconnected >= 1, "onClose must disconnect ResizeObserver");
  } finally { env.done(); }
});

test("RC-3: BulletinView.statsStale defers while board.busy is true and does not overwrite error state", async () => {
  const { viewsEnv, inboxPlugin, openView } = require("./views-env.cjs");
  const env = await viewsEnv();
  try {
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
  } finally { env.done(); }
});

test("RC-3: rowAction avoids double plugin.changed(), immediate render defers publishSections, and notify CSS keeps layout rules", async () => {
  const { viewsEnv, identityApi, activityRow, inboxPlugin, openView } = require("./views-env.cjs");
  const env = await viewsEnv();
  try {
    const plugin = inboxPlugin(env, { api: identityApi(), inbox: [activityRow(31, { kind: "mention" })] });
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.advance(1000);

    let changedCalls = 0;
    const origChanged = plugin.changed.bind(plugin);
    plugin.changed = (...a) => { changedCalls++; return origChanged(...a); };

    const errEl = view.contentEl.ownerDocument.createElement("p");
    const run = view.rowAction("bob", plugin.provider(), errEl, () => { plugin.markRevision++; plugin.changed(); });
    await run({});
    assert.equal(changedCalls, 1, "rowAction must not call plugin.changed() a second time when action already bumped markRevision");

    let publishedAt = 0;
    let renderedAt = 0;
    let seq = 0;
    const origPublish = plugin.publishSections.bind(plugin);
    const origRenderList = view.renderList.bind(view);
    plugin.publishSections = (...a) => { publishedAt = ++seq; return origPublish(...a); };
    view.renderList = (...a) => { renderedAt = ++seq; return origRenderList(...a); };
    await view.render(true);
    assert.ok(renderedAt > 0, "immediate render must run renderList synchronously");
    assert.equal(publishedAt, 0, "immediate render must defer publishSections so leaving rows paint first");
    await env.advance(20);
    assert.ok(publishedAt > renderedAt, "deferred publishSections runs after renderList");

    const css = fs.readFileSync(path.resolve(__dirname, "../styles.css"), "utf8");
    assert.match(css, /\.orbit-notify-pane:not\(\.is-folded\)\s*\{[^}]*--orbit-notify-pane-floor/, "pane height floor rule must be preserved");
    assert.match(css, /\.orbit-notify-rows\s*\{[^}]*position:\s*relative;\s*display:\s*block/, "rows container must keep relative block positioning");
    assert.match(css, /\.orbit-notify-thread-line[^{]*\{[^}]*flex-wrap:\s*nowrap/, "participant thread line must remain single-row nowrap");
    const rowRule = css.match(/\.orbit-notify-row\s*\{[^}]*\}/)?.[0] || "";
    assert.doesNotMatch(rowRule, /container-type:\s*inline-size/, "orbit-notify-row must not set container-type: inline-size");
    assert.match(css, /\.orbit-notify-glue > \* \+ \*::before\s*\{[^}]*margin-inline-start:\s*8px/, "only glue separator adds start margin; meta group separator uses margin-inline-end");
    await view.onClose();
  } finally { env.done(); }
});
