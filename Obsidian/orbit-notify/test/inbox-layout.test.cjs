"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { viewsEnv, identityApi, activityRow, inboxPlugin, openView, hex } = require("./views-env.cjs");

test("a message keeps its type and switching tabs replaces the visible panes", async t => {
  const env = await viewsEnv(t);
  const notice = {
    id: "n-1", kind: "notice", archived: false,
    values: { title: "Team standup moved", body: "Starts at 10:30", author: "alice", recipients: ["bob"], scope: "members", createdAt: new Date(env.clock.now() - 60000).toISOString() },
  };
  const api = identityApi({ records: { notice: [notice] } });
  const msgRow = { id: hex(11), group: "notice:n-1", kind: "message", reason: "notice-you", sender: "alice", senders: ["alice"], path: "", agent: false, at: env.clock.now() - 60000, count: 1, read: false };
  const reminder = { id: "rem-1", kind: "task", category: "assignment", targetId: "task-1", title: "Ship release", reason: "Assigned to you", at: env.clock.now() - 30000 };
  const plugin = inboxPlugin(env, { api, inbox: [msgRow], reminders: [reminder] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(1000);

  const card = view.contentEl.querySelector(`.orbit-notify-row[data-id="${hex(11)}"]`);
  assert.ok(card, "message row must render in activity tab");
  assert.equal(card.dataset.kind, "message", "message row must carry data-kind='message'");

  assert.equal(typeof view.select, "function", "ReminderView.prototype.select must exist");
  view.select("todo");
  await env.clock.advance(1000);
  assert.equal(plugin.tab(), "todo", "select('todo') must switch plugin tab to todo");
  assert.ok(view.contentEl.querySelector('.orbit-notify-pane[data-pane="tasks"]'), "todo tab must show todo panes");
  assert.ok(!view.contentEl.querySelector('.orbit-notify-pane[data-pane="mentions"]'), "todo tab must not render activity panes");

  view.select("activity");
  await env.clock.advance(1000);
  assert.equal(plugin.tab(), "activity");
  assert.ok(view.contentEl.querySelector('.orbit-notify-pane[data-pane="mentions"]'));
  await view.onClose();
});

test("pane height and participant overflow use measured sizes, and closing stops observation", async t => {
  const env = await viewsEnv(t);
  const observes = element => env.dom.observers().some(entry => entry.kind === "ResizeObserver" && entry.targets.includes(element));
  const plugin = inboxPlugin(env, { api: identityApi(), inbox: [activityRow(21, { kind: "mention" })] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(1000);

  const pane = [...view.panes.values()].find(p => p.rows.length > 0);
  assert.ok(pane, "expected populated pane");
  assert.ok(observes(pane.list), "pane list should be observed by ResizeObserver");
  const firstRow = pane.list.firstElementChild;
  env.dom.place(firstRow, { height: 88, width: 280 });
  pane.el.firstElementChild.style.minHeight = "0px";
  env.dom.place(pane.el.firstElementChild, { height: 30, width: 280 });
  view.floor(pane);
  assert.equal(pane.el.style.getPropertyValue("--orbit-notify-pane-floor"), "130px");

  const doc = view.contentEl.ownerDocument;
  const line = doc.createElement("div");
  view.contentEl.appendChild(line);
  env.dom.place(line, { width: 140, height: 18 });
  const group = doc.createElement("span");
  line.appendChild(group);
  const chips = ["alice", "bob", "carol"].map(id => {
    const c = doc.createElement("span");
    c.dataset.participant = id;
    env.dom.place(c, { width: 60, height: 18 });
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
  assert.ok(view.sizes === null, "onClose must clear ResizeObserver");
  assert.ok(!observes(pane.list) && !observes(line), "onClose must disconnect ResizeObserver");
});

test("one row action announces one change and paints the layout before publishing its sections", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { api: identityApi(), inbox: [activityRow(31, { kind: "mention" })] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(1000);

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
  await env.clock.frame();
  assert.ok(publishedAt > renderedAt, "deferred publishSections runs after renderList");

  const css = fs.readFileSync(path.resolve(__dirname, "../styles.css"), "utf8");
  assert.match(css, /\.orbit-notify-pane:not\(\.is-folded\)\s*\{[^}]*--orbit-notify-pane-floor/, "pane height floor rule must be preserved");
  assert.match(css, /\.orbit-notify-rows\s*\{[^}]*position:\s*relative;\s*display:\s*block/, "rows container must keep relative block positioning");
  assert.match(css, /\.orbit-notify-thread-line[^{]*\{[^}]*flex-wrap:\s*nowrap/, "participant thread line must remain single-row nowrap");
  const rowRule = css.match(/\.orbit-notify-row\s*\{[^}]*\}/)?.[0] || "";
  assert.doesNotMatch(rowRule, /container-type:\s*inline-size/, "orbit-notify-row must not set container-type: inline-size");
  assert.match(css, /\.orbit-notify-glue > \* \+ \*::before\s*\{[^}]*margin-inline-start:\s*8px/, "only glue separator adds start margin; meta group separator uses margin-inline-end");
  await view.onClose();
});
