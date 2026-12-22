"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { viewsEnv, identityApi, accountStore, activityRow, inboxPlugin, openView, notReady, hex } = require("./views-env.cjs");

const rowsOf = view => view.contentEl.querySelectorAll(".orbit-notify-row:not(.is-snapshot)");
const countBuilds = view => {
  const counts = { activity: 0, todo: 0 };
  for (const name of ["activityRow", "todoRow"]) {
    const build = view[name].bind(view);
    view[name] = (...args) => { counts[name === "activityRow" ? "activity" : "todo"]++; return build(...args); };
  }
  return counts;
};

test("the inbox replaces its window-bound lists only once when its tab moves", async t => {
  const env = await viewsEnv(t);
  const view = openView(env, env.ReminderView, inboxPlugin(env, { inbox: [activityRow(1)] }));
  let watches = 0, rebuilds = 0, move;
  view.leaf.view = view;
  view.leaf.rebuildView = () => { rebuilds++; };
  view.containerEl.onWindowMigrated = fn => { move = fn; watches++; return () => { watches--; }; };
  await view.onOpen();
  await env.clock.frame(2);
  move?.();
  move?.();
  await view.onClose();
  assert.deepEqual([rebuilds, watches], [1, 0]);
});

test("the inbox's onOpen returns while Identity's reminders are still pending, with its header and a skeleton on screen", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { snapshot: () => new Promise(() => {}) });
  const view = openView(env, env.ReminderView, plugin);
  let opened = false;
  void view.onOpen().then(() => { opened = true; });
  await env.clock.settle();
  assert.equal(opened, true);
  assert.ok(view.contentEl.querySelector(".orbit-notify-header .orbit-ui-toolbar"));
  assert.ok(view.contentEl.querySelector(".orbit-notify-list .orbit-ui-skeleton"));
  assert.ok(!view.contentEl.querySelector("[role=alert]"));
  await view.onClose();
});

test("while Identity starts the inbox shows its loading state instead of an error, and its rows once the reminders arrive", async t => {
  const env = await viewsEnv(t);
  let ready = false;
  const api = identityApi();
  const plugin = inboxPlugin(env, { api, inbox: [activityRow(1), activityRow(2)] });
  const live = plugin.snapshot;
  plugin.snapshot = () => (ready ? live() : Promise.reject(notReady("Local reminders are not ready.")));
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(5000);
  assert.ok(!view.contentEl.querySelector("[role=alert]"));
  assert.ok(!view.contentEl.querySelector(".orbit-ui-empty"));
  assert.ok(view.contentEl.querySelector(".orbit-ui-skeleton"));
  ready = true;
  env.host.app.workspace.trigger("orbit-identity:loaded");
  await env.clock.advance(2000);
  assert.equal(rowsOf(view).length, 2);
  assert.ok(!view.contentEl.querySelector(".orbit-ui-skeleton"));
  await view.onClose();
});

test("a comment row shows who wrote what on which passage, from the comments read model, in its first drawing, follows changes and replies in the row", async t => {
  const env = await viewsEnv(t);
  const api = identityApi();
  api.comments = { revision: (kind, id) => (kind === "document" && id === "root-1" ? { expectedTopicHeads: ["h-root"], expectedSourceHash: "hash-1" } : {}) };
  const row = { id: hex(7), group: "thread:root-1", kind: "comment", reason: "comment-mention", sender: "alice", senders: ["alice"], path: "Notes/Plan.md", line: 3,
    commentId: "comment-2", topicKind: "document", topicId: "root-1", at: env.clock.now() - 60000, count: 1, read: false };
  const plugin = inboxPlugin(env, { api, inbox: [row] });
  let revision = 1;
  const added = [];
  const thread = { id: "root-1", path: "Notes/Plan.md", state: "open", deleted: false, heads: ["h-root"], anchor: { quote: "the plan for next week", original: "", headings: ["Plan", "Next week"], startLine: 12 },
    comments: [{ id: "root-1", author: "alice", authors: ["alice"], agent: null, body: "Is this right?", createdAt: new Date(env.clock.now() - 120000).toISOString(), deleted: false, heads: ["h-root"] },
      { id: "comment-2", author: "bob", authors: ["agent", "bob"], agent: { harness: "Claude Code", model: "Opus 5.5" }, body: "@reader please check the **numbers**.", createdAt: new Date(env.clock.now() - 60000).toISOString(), deleted: false, heads: ["h-2"] }] };
  env.host.app.plugins.plugins["orbit-comments"] = { api: { version: 1, thread: async id => (id === "root-1" ? structuredClone(thread) : null), threadsRevision: () => String(revision), add: async request => { added.push(request); return { ok: true }; } } };
  const view = openView(env, env.ReminderView, plugin);
  const builds = countBuilds(view);
  await view.onOpen();
  await env.clock.advance(2000);
  const card = view.contentEl.querySelector(".orbit-notify-row.is-comment");
  assert.ok(card, "the comment row is drawn as a card");
  assert.equal(builds.activity, 1, "the first drawing is already the card; the row is not drawn again when the thread arrives");
  assert.deepEqual([...card.querySelectorAll(".orbit-ui-agent-tags .orbit-ui-chip")].map(chip => chip.textContent), ["@Claude Code/Opus 5.5", "@Agent", "@bob"]);
  const glue = card.querySelector(".orbit-ui-agent-tags > .orbit-notify-glue");
  assert.ok(glue, "the last tag and the time are one unit inside the tags");
  assert.deepEqual([...glue.children].map(child => child.classList.contains("orbit-notify-time") ? "time" : child.textContent), ["@bob", "time"], "so the dot between them can never end or start a line");
  assert.match(card.querySelector(".orbit-notify-comment-text").textContent, /please check the numbers/);
  assert.equal(card.querySelector(".orbit-notify-comment-quote").textContent, "the plan for next week");
  assert.match(card.querySelector(".orbit-notify-comment-place").textContent, /Plan › Next week/);
  thread.comments[1].body = "@reader please check the totals.\n\n" + "**完整数字** ".repeat(120) + "\n\nEnd of comment.";
  revision++;
  env.host.app.workspace.trigger("orbit-comments:changed");
  await env.clock.advance(2000);
  assert.match(view.contentEl.querySelector(".orbit-notify-row.is-comment .orbit-notify-comment-text").textContent, /check the totals/, "an edit from another device shows without a manual refresh");
  const live = view.contentEl.querySelector(".orbit-notify-row.is-comment");
  const copied = [];
  live.ownerDocument.defaultView.navigator.clipboard.writeText = async text => { copied.push(text); };
  assert.doesNotMatch(live.querySelector(".orbit-notify-comment-text").textContent, /End of comment/);
  live.querySelector('[data-action="copy-comment"]').click();
  assert.deepEqual(copied, [thread.comments[1].body], "Copy uses the full, current Markdown of the reply");
  assert.equal(plugin.activity(api.getActor()).find(entry => entry.id === row.id)?.read, false, "copying leaves the reply unread");
  live.querySelector('[data-action="reply"]').click();
  const field = live.querySelector(".orbit-notify-composer textarea");
  assert.ok(field, "Reply opens a composer in the row");
  field.value = "Checked, they add up.";
  live.querySelector('[data-action="send"]').click();
  await env.clock.advance(500);
  assert.deepEqual(added, [{ topicKind: "document", topicId: "root-1", parentId: "comment-2", text: "Checked, they add up.", expectedTopicHeads: ["h-root"], expectedParentHeads: ["h-2"], expectedSourceHash: "hash-1" }]);
  await view.onClose();
});

test("Reply opens its composer while the card's own click is still opening the thread, and a second click does not open it twice", async t => {
  const env = await viewsEnv(t);
  const api = identityApi();
  api.comments = { revision: () => ({ expectedTopicHeads: ["h-root"], expectedSourceHash: "hash-1" }) };
  const row = { id: hex(8), group: "thread:root-1", kind: "comment", reason: "comment-mention", sender: "alice", senders: ["alice"], path: "Notes/Plan.md", line: 3,
    commentId: "comment-2", topicKind: "document", topicId: "root-1", at: env.clock.now() - 60000, count: 1, read: false };
  const plugin = inboxPlugin(env, { api, inbox: [row] });
  const thread = { id: "root-1", path: "Notes/Plan.md", state: "open", deleted: false, heads: ["h-root"], anchor: { quote: "the plan for next week", original: "", headings: ["Plan"], startLine: 12 },
    comments: [{ id: "root-1", author: "alice", authors: ["alice"], agent: null, body: "Is this right?", createdAt: new Date(env.clock.now() - 120000).toISOString(), deleted: false, heads: ["h-root"] },
      { id: "comment-2", author: "alice", authors: ["alice"], agent: null, body: "@reader please check the numbers.", createdAt: new Date(env.clock.now() - 60000).toISOString(), deleted: false, heads: ["h-2"] }] };
  let opens = 0, finish = null;
  env.host.app.plugins.plugins["orbit-comments"] = { api: { version: 1, thread: async id => (id === "root-1" ? structuredClone(thread) : null), threadsRevision: () => "1",
    open: () => { opens++; return new Promise(resolve => { finish = resolve; }); }, add: async () => ({ ok: true }) } };
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const card = view.contentEl.querySelector(".orbit-notify-row.is-comment");
  env.fire(card, "click", { button: 0 });
  await env.clock.advance(1500);
  assert.equal(opens, 1, "a click on the card opens its thread");
  card.querySelector('[data-action="reply"]').click();
  assert.ok(card.querySelector(".orbit-notify-composer textarea"), "Reply opens its composer while the thread is still opening");
  env.fire(card, "click", { button: 0 });
  await env.clock.advance(500);
  assert.equal(opens, 1, "a second click while the thread opens does not open it again");
  finish({ ok: true, status: "attached" });
  await env.clock.advance(2000);
  assert.equal(plugin.activity(api.getActor()).find(item => item.id === row.id)?.read, true, "the opened card is read");
  plugin.setPaneOpen("activity", "read", true); plugin.changed();
  await env.clock.advance(2000);
  env.fire(view.contentEl.querySelector(".orbit-notify-row.is-comment"), "click", { button: 0 });
  await env.clock.advance(500);
  assert.equal(opens, 2, "once the thread has opened, the card opens it again");
  finish({ ok: true, status: "attached" });
  await env.clock.advance(500);
  await view.onClose();
});

test("a pane whose last row is archived folds only after that row has left, so the panes below glide instead of jumping (qa-6)", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { inbox: [activityRow(1, { kind: "mention" }), activityRow(2)] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const pane = id => view.contentEl.querySelector(`.orbit-notify-pane[data-pane="${id}"]`);
  assert.equal(pane("mentions")?.classList.contains("is-folded"), false);
  pane("mentions").querySelector('[data-action="archive"]').click();
  await env.clock.settle();
  assert.equal(pane("mentions").classList.contains("is-folded"), false, "the emptied pane stays open while its last row leaves");
  assert.equal(pane("mentions").querySelector(".orbit-ui-count")?.textContent, "0");
  await env.clock.advance(1000);
  assert.equal(pane("mentions").classList.contains("is-folded"), true, "and folds once the row has left");
  assert.equal(pane("edits").classList.contains("is-folded"), false);
  await view.onClose();
});

test("an inbox vote sends the question and options it showed and redraws them after a stale click without archiving the row", async t => {
  const env = await viewsEnv(t);
  const decision = { id: "d1", kind: "decision", heads: ["e1"], conflicts: {}, history: [],
    values: { status: "open", title: "Launch now?", mode: "single", owner: "alice", eligible: ["bob"], quorum: 1, closesAt: "",
      options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] } };
  const api = identityApi({ records: { decision: [decision] } });
  const row = { id: hex(73), targetId: "d1", kind: "decision", category: "vote", title: decision.values.title, reason: "Your vote is requested" };
  const plugin = inboxPlugin(env, { api, reminders: [row], store: accountStore(env, { "ui:tab": "todo" }) });
  const sent = [];
  let archived = 0;
  plugin.archiveTodos = () => { archived++; };
  plugin.decisionsApi = () => ({ vote: async (id, choices, { shown } = {}) => {
    sent.push([id, choices, shown?.title, shown?.options[0].label]);
    if (shown?.title !== decision.values.title) throw new Error("Review the new question.");
  } });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const button = () => view.contentEl.querySelector('[data-action="vote:yes"]');
  assert.equal(button()?.textContent, "Yes");
  decision.values = { ...decision.values, title: "Wait a month?", options: [{ id: "yes", label: "Wait" }, { id: "no", label: "No" }] };
  button().click();
  await env.clock.advance(1500);
  assert.deepEqual(sent, [["d1", ["yes"], "Launch now?", "Yes"]]);
  assert.equal(archived, 0);
  assert.equal(button()?.textContent, "Wait");
  assert.equal(view.contentEl.querySelector(".orbit-notify-card-title")?.textContent, "Wait a month?");
  button().click();
  await env.clock.advance(1000);
  assert.deepEqual(sent[1], ["d1", ["yes"], "Wait a month?", "Wait"]);
  assert.equal(archived, 1);
  await view.onClose();
});

test("a vote card drawn in a later frame takes its question and buttons from one read", async t => {
  const env = await viewsEnv(t);
  const decision = { id: "d1", kind: "decision", heads: ["e1"], conflicts: {}, history: [],
    values: { status: "open", title: "Launch now?", mode: "single", owner: "alice", eligible: ["bob"], quorum: 1, closesAt: "",
      options: [{ id: "yes", label: "Launch" }, { id: "no", label: "No" }] } };
  const api = identityApi({ records: { decision: [decision] } }), plugin = inboxPlugin(env, { api });
  plugin.decisionsApi = () => ({ vote: () => {} });
  const view = openView(env, env.ReminderView, plugin);
  const row = { id: hex(74), targetId: "d1", kind: "decision", category: "decision-edited", title: decision.values.title, reason: "Your vote is requested" };
  const data = { api, actor: "bob", roster: [], todo: [row], tab: "todo" };
  const { facts } = view.rowItem(row, data);
  decision.values = { ...decision.values, title: "Wait a month?", options: [{ id: "yes", label: "Wait" }, { id: "no", label: "No" }] };
  const card = view.todoRow(row, data, facts).node;
  assert.equal(card.querySelector(".orbit-notify-card-title").textContent, "Launch now?");
  assert.equal(card.querySelector('[data-action="vote:yes"]').textContent, "Launch");
  await view.onClose();
});

test("a vote that becomes incomplete says so beside its count and still lets other members vote", async t => {
  const env = await viewsEnv(t);
  const decision = { id: "d1", kind: "decision", heads: ["e1"], conflicts: {}, history: [],
    values: { status: "open", title: "Launch", mode: "single", owner: "alice", eligible: ["bob"], quorum: 1, closesAt: "",
      options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] } };
  const api = identityApi({ records: { decision: [decision] } });
  let revision = 1;
  api.journalRevision = () => revision;
  api.held = () => ({ records: revision === 1 ? [] : [{ kind: "ballot", id: revision === 2 ? "d1--bob" : "d1--alice" }] });
  const plugin = inboxPlugin(env, { api });
  plugin.decisionsApi = () => ({ vote: () => {} });
  const view = openView(env, env.ReminderView, plugin);
  const row = { id: hex(72), targetId: "d1", kind: "decision", category: "vote", title: "Launch", reason: "Your vote is requested" };
  const card = () => view.todoRow(row, { api, actor: "bob", roster: [], todo: [row] }).node;
  assert.ok(card().querySelector('[data-action="vote:yes"]'));
  revision++;
  const held = card();
  assert.match(held.textContent, /0\/1.*(选票|cannot be read)/);
  assert.ok(!held.querySelector('[data-action="vote:yes"]'));
  revision++;
  const other = card();
  assert.match(other.textContent, /0\/1.*(选票|cannot be read)/);
  assert.ok(other.querySelector('[data-action="vote:yes"]'));
  await view.onClose();
});

test("a row of an archived page keeps the page's last name as its title and shows the shared Archive chip; a held task's to-do stays open as a placeholder", async t => {
  const env = await viewsEnv(t);
  const api = identityApi();
  api.references = { version: 1, linkState: () => "archived", recordState: () => null, operations: () => [] };
  api.held = (kind, id) => (kind === "task" && id === "t9" ? { key: "task:t9", kind, id, hold: "newer", reason: "" } : null);
  const plugin = inboxPlugin(env, { api, inbox: [activityRow(1, { path: "Notes/Launch plan.md" })] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const row = view.contentEl.querySelector(".orbit-notify-row:not(.is-snapshot)");
  assert.equal(row.querySelector(".orbit-notify-card-title").textContent, "Launch plan", "not just 'Page no longer available'");
  assert.equal(row.querySelector(".orbit-document-state")?.dataset.documentState, "archived");
  const listed = await plugin.agentRequests.listRequest();
  assert.equal(listed.activity.find(item => item.path === "Notes/Launch plan.md")?.state, "archived", "notify.list marks the row with its page's state");
  const title = "__Review__" + "LongName".repeat(18);
  const review = { id: hex(9), kind: "page", targetId: "Notes/" + title + ".md", category: "page-review", archivedAt: env.clock.now(), title };
  const card = view.todoRow(review, { api, actor: api.getActor(), roster: [], todo: [] }).node;
  const label = card.querySelector(".orbit-notify-card-title");
  assert.equal(label.textContent, title);
  assert.equal(card.getAttribute("aria-labelledby"), label.id);
  assert.equal(plugin.endState({ kind: "task", targetId: "t9" }, api, api.getActor()), "held");
  assert.equal(plugin.endState({ kind: "task", targetId: "t8" }, api, api.getActor()), "removed");
  assert.equal(plugin.gone(api, "task", "t9", true, "missing-event"), false, "a held item is never reported as deleted");
  assert.deepEqual(plugin.target({ kind: "assignment", topicKind: "task", topicId: "t9" }, api).held, "newer");
  await view.onClose();
});

test("a comment card of a page that was archived shows the shared Archive chip", async t => {
  const env = await viewsEnv(t);
  const api = identityApi();
  const row = { id: hex(9), group: "thread:root-9", kind: "comment", reason: "comment-mention", sender: "alice", senders: ["alice"], path: "Notes/Plan.md", line: 3,
    commentId: "root-9", topicKind: "document", topicId: "root-9", at: env.clock.now() - 60000, count: 1, read: false };
  const plugin = inboxPlugin(env, { api, inbox: [row] });
  const thread = { id: "root-9", path: "Archive/Notes/Plan.md", state: "open", deleted: false, heads: ["h"], anchor: { quote: "x", headings: [], startLine: 2 },
    document: { state: "archived", path: "Archive/Notes/Plan.md", at: new Date(env.clock.now()).toISOString(), by: "maint", kept: false },
    comments: [{ id: "root-9", author: "alice", authors: ["alice"], agent: null, body: "Look here", createdAt: new Date(env.clock.now()).toISOString(), deleted: false, heads: ["h"] }] };
  env.host.app.plugins.plugins["orbit-comments"] = { api: { version: 1, thread: async () => thread, threadsRevision: () => "1", add: async () => ({}) } };
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const card = view.contentEl.querySelector(".orbit-notify-row.is-comment");
  assert.ok(card);
  assert.equal(card.querySelector(".orbit-document-state")?.dataset.documentState, "archived");
  assert.equal(card.querySelector(".orbit-notify-card-title").textContent, "Plan");
  await view.onClose();
});

for (const kind of ["edit", "mention"]) test(`archiving a displayed ${kind} leaves new text unread when the feed has updated the row before the inbox redraws`, async t => {
  const env = await viewsEnv(t);
  const api = identityApi(), row = activityRow(1, { kind }), actor = api.getActor();
  const version = head => ({ ...row, head, ...(kind === "edit" ? { editHeads: { [row.id]: head } } : { mentionChange: hex(3) }) });
  const shown = version(hex(11)), next = version(hex(12));
  if (kind === "mention") next.parts = [row.id, hex(2)];
  const plugin = inboxPlugin(env, { api, inbox: [shown] }), view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const archive = () => rowsOf(view)[0].querySelector('[data-action="archive"]').click();
  await plugin.delivery.ingest(actor, { rows: [next] }, api);
  assert.equal(plugin.delivery.inbox(actor)[0].head, next.head);
  archive();
  await env.clock.advance(1000);
  assert.equal(plugin.activityRead(shown), true);
  assert.equal(plugin.activity(actor)[0].read, false);
  archive();
  await env.clock.advance(1000);
  assert.equal(plugin.activity(actor)[0].read, true);
  await view.onClose();
});

test("a focused Activity row keeps the focus when a newer edit joins it and the row's lead changes", async t => {
  const env = await viewsEnv(t);
  const api = identityApi();
  const older = activityRow(1, { path: "Notes/Plan.md", sender: "alice" }), other = activityRow(2, { path: "Notes/Other.md", sender: "carol" });
  const plugin = inboxPlugin(env, { api, inbox: [older, other] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const rowOf = name => [...view.contentEl.querySelectorAll(".orbit-notify-row:not(.is-snapshot)")].find(row => row.querySelector(".orbit-notify-card-title")?.textContent.includes(name));
  const before = rowOf("Plan");
  assert.ok(before, "the Plan row is drawn");
  const proto = Object.getPrototypeOf(before), rects = Object.getOwnPropertyDescriptor(proto, "getClientRects");
  proto.getClientRects = function () { return this.isConnected ? [{ width: 1, height: 1 }] : []; };
  t.after(() => { if (rects) Object.defineProperty(proto, "getClientRects", rects); else delete proto.getClientRects; });
  before.focus();
  assert.ok(env.dom.document.activeElement === before, "the row takes the focus");
  const key = before.dataset.key, id = before.dataset.id;
  const { read: _read, ...newer } = { ...activityRow(3, { path: "Notes/Plan.md", sender: "alice" }), at: older.at + 30000 };
  await plugin.delivery.ingest(api.getActor(), { rows: [newer], quiet: true }, api);
  plugin.changed();
  await env.clock.advance(2000);
  const after = view.contentEl.querySelector(`.orbit-notify-row[data-key="${key}"]`);
  assert.ok(after, "the row keeps its key");
  assert.notEqual(after.dataset.id, id, "the newer edit leads the row now");
  assert.equal(env.dom.document.activeElement?.dataset?.key, key, "the focus stays on the same row, not on its neighbour");
  await view.onClose();
});

test("a comment mention that arrives as a reminder is a card from its first drawing, and the feed row that follows updates that card in place", async t => {
  const env = await viewsEnv(t);
  const api = identityApi(), actor = api.getActor();
  const reminder = { id: hex(30), kind: "document", targetId: "root-1", commentId: "comment-2", category: "comment-mention", sender: "alice", title: "Plan", sourcePath: "Notes/Plan.md", reason: "Mentioned in a comment" };
  const plugin = inboxPlugin(env, { api, reminders: [reminder] });
  plugin.feed.status = { state: "unavailable", actor, at: env.clock.now(), reason: "" };
  const thread = { id: "root-1", path: "Notes/Plan.md", state: "open", deleted: false, heads: ["h-root"], anchor: { quote: "the plan", headings: ["Plan"], startLine: 4 },
    comments: [{ id: "root-1", author: "carol", authors: ["carol"], agent: null, body: "Draft", createdAt: new Date(env.clock.now() - 120000).toISOString(), deleted: false, heads: ["h-root"] },
      { id: "comment-2", author: "alice", authors: ["alice"], agent: null, body: "@reader have a look", createdAt: new Date(env.clock.now() - 60000).toISOString(), deleted: false, heads: ["h-2"] }] };
  env.host.app.plugins.plugins["orbit-comments"] = { api: { version: 1, thread: async id => (id === "root-1" ? structuredClone(thread) : null), threadsRevision: () => "1", add: async () => ({}) } };
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(2000);
  const first = view.contentEl.querySelector(".orbit-notify-row.is-comment:not(.is-snapshot)");
  assert.ok(first, "the reminder is drawn as the comment's card");
  assert.equal(first.dataset.comment, "comment-2");
  plugin.feed.status = { state: "ok", actor, at: env.clock.now(), reason: "" };
  plugin.feed.status.freshUntil = 0;
  await plugin.delivery.ingest(actor, { rows: [{ id: hex(31), group: "thread:document:root-1", kind: "comment", reason: "comment-mention", sender: "alice", senders: ["alice"], path: "Notes/Plan.md", line: 4,
    commentId: "comment-2", topicKind: "document", topicId: "root-1", at: env.clock.now() - 60000, count: 1 }], quiet: true }, api);
  plugin.changed();
  await env.clock.advance(2000);
  const cards = [...view.contentEl.querySelectorAll(".orbit-notify-row.is-comment:not(.is-snapshot)")];
  assert.equal(cards.length, 1, "one card for the comment");
  assert.ok(cards[0] === first, "the feed row updates the same card in place, so the row is not drawn again");
  assert.equal(cards[0].dataset.id, hex(31));
  await view.onClose();
});

test("an Identity that stays unavailable past the start shows the error state", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { snapshot: () => Promise.reject(notReady("Local reminders are not ready.")) });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(61000);
  assert.ok(view.contentEl.querySelector("[data-banner=identity][role=alert]"));
  assert.ok(!view.contentEl.querySelector(".orbit-ui-skeleton"));
  await view.onClose();
});

test("a load that never answers ends its indicator: past the start it shows the error state", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { snapshot: () => new Promise(() => {}) });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.advance(80000);
  assert.ok(!view.contentEl.querySelector(".orbit-ui-skeleton"));
  assert.ok(!view.contentEl.querySelector(".orbit-ui-progress-line"));
  assert.ok(view.contentEl.querySelector("[data-banner=identity]"));
  await view.onClose();
});

test("the device's inbox snapshot paints the last rows at once on the next open, before Identity answers", async t => {
  const env = await viewsEnv(t);
  const api = identityApi();
  const first = inboxPlugin(env, { api, inbox: [activityRow(1), activityRow(2), activityRow(3)] });
  const view = openView(env, env.ReminderView, first);
  await view.onOpen();
  await env.clock.frame(2);
  assert.equal(rowsOf(view).length, 3);
  const titles = [...rowsOf(view)].map(row => row.querySelector(".orbit-notify-card-title").textContent);
  await view.onClose();
  const second = inboxPlugin(env, { api, snapshot: () => new Promise(() => {}) });
  const again = openView(env, env.ReminderView, second);
  await again.onOpen();
  const stored = again.contentEl.querySelectorAll(".orbit-notify-row.is-snapshot");
  assert.deepEqual([...stored].map(row => row.querySelector(".orbit-notify-card-title").textContent), titles);
  assert.ok(!again.contentEl.querySelector(".orbit-ui-skeleton"));
  assert.ok(again.contentEl.querySelector(".orbit-ui-progress-line"));
  await again.onClose();
});

test("another identity's stored inbox never paints", async t => {
  const env = await viewsEnv(t);
  const first = inboxPlugin(env, { api: identityApi({ actor: "bob" }), inbox: [activityRow(1)] });
  const view = openView(env, env.ReminderView, first);
  await view.onOpen();
  await env.clock.frame(2);
  await view.onClose();
  const second = inboxPlugin(env, { api: identityApi({ actor: "carol" }), snapshot: () => new Promise(() => {}) });
  const again = openView(env, env.ReminderView, second);
  await again.onOpen();
  assert.equal(again.contentEl.querySelectorAll(".orbit-notify-row").length, 0);
  assert.ok(again.contentEl.querySelector(".orbit-ui-skeleton"));
  await again.onClose();
});

test("an epoch in which no shown row changed builds no row, and a change to one row's facts rebuilds that row only, in place", async t => {
  const env = await viewsEnv(t);
  const inbox = Array.from({ length: 12 }, (_, index) => activityRow(index + 1));
  const plugin = inboxPlugin(env, { inbox });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const before = [...rowsOf(view)];
  assert.equal(before.length, 12);
  const builds = countBuilds(view);
  plugin.epoch++;
  await view.render(true);
  await env.clock.frame(2);
  assert.equal(builds.activity, 0);
  assert.ok(rowsOf(view).length === before.length && before.every((row, i) => rowsOf(view)[i] === row));
  const facts = plugin.facts.bind(plugin);
  plugin.facts = (row, activity, api) => (row.id === inbox[4].id ? { ...facts(row, activity, api), context: [{ text: "Renamed", tone: "gray" }] } : facts(row, activity, api));
  plugin.epoch++;
  await view.render(true);
  await env.clock.frame(2);
  assert.equal(builds.activity, 1);
  assert.ok(rowsOf(view).length === before.length && before.every((row, i) => rowsOf(view)[i] === row), "every row keeps its element; the changed one is updated in place, not re-created");
  assert.deepEqual(before.filter(row => row.textContent.includes("Renamed")).map(row => row.dataset.id), [inbox[4].id]);
  await view.onClose();
});

test("a sync-conflict to-do shows Orbit Sync's card alone, without Notify's own title line and Resolve button", async t => {
  const env = await viewsEnv(t);
  const conflict = { id: hex(77), kind: "sync", category: "sync-conflict", targetId: "c1", title: "Plan", reason: "Sync conflict", sourcePath: "Notes/Plan.md", due: "" };
  const plugin = inboxPlugin(env, { reminders: [conflict], store: accountStore(env, { "ui:tab": "todo" }) });
  plugin.syncApi = () => ({ renderConflict: (box, id) => { const card = box.ownerDocument.createElement("div"); card.className = "orbit-sync-card"; card.dataset.conflict = id; box.appendChild(card); return card; }, openConflict: async () => {} });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const row = view.contentEl.querySelector(`.orbit-notify-row[data-id="${conflict.id}"]`);
  assert.ok(row.classList.contains("is-conflict"));
  assert.ok(row.querySelector(".orbit-sync-card[data-conflict=c1]"));
  assert.ok(!row.querySelector(".orbit-notify-card-top"));
  assert.ok(!row.querySelector('[data-action="resolve"]'));
  await view.onClose();
});

test("a row that is read starts leaving its pane at once, fades in its place without reading layout, and arrives in Read after its rows were measured once", async t => {
  const env = await viewsEnv(t);
  let restoreAnimate = () => {};
  try {
    const inbox = [activityRow(1), activityRow(2), activityRow(3, { read: true })];
    const plugin = inboxPlugin(env, { inbox });
    plugin.setPaneOpen("activity", "read", true);
    const view = openView(env, env.ReminderView, plugin);
    await view.onOpen();
    await env.clock.frame(2);
    const leaving = view.contentEl.querySelector(`.orbit-notify-row[data-id="${inbox[1].id}"]`);
    const section = leaving.dataset.section;
    const reads = new Map(), exits = [];
    for (const row of view.contentEl.querySelectorAll(".orbit-notify-row")) {
      const count = () => reads.set(row.dataset.id, (reads.get(row.dataset.id) || 0) + 1);
      for (const name of ["offsetHeight", "offsetTop", "clientHeight", "scrollHeight"]) Object.defineProperty(row, name, { configurable: true, get() { count(); return 0; } });
      row.getClientRects = () => { count(); return []; };
      row.getBoundingClientRect = () => { count(); return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; };
    }
    const proto = Object.getPrototypeOf(leaving), had = Object.hasOwn(proto, "animate");
    proto.animate = function animate(keyframes, options) { const animation = { keyframes, options, cancel() {} }; if (this.dataset?.id === inbox[1].id && keyframes[0]?.opacity === 1) exits.push(animation); return animation; };
    restoreAnimate = () => { if (!had) delete proto.animate; };
    plugin.markActivity([inbox[1].id], true);
    await view.render(true);
    assert.equal(reads.get(inbox[1].id) || 0, 0, "the leaving row is never measured");
    assert.equal(reads.get(inbox[0].id) || 0, 0, "the rows of the pane it leaves are not measured while it fades");
    assert.equal(reads.get(inbox[2].id), 2, "the Read pane's row is measured once before and once after the arrival, for its glide");
    assert.deepEqual(exits.map(animation => animation.keyframes.map(frame => [frame.opacity, frame.transform])), [[[1, "translateX(0)"], [0, "translateX(24px)"]]]);
    assert.equal(leaving.isConnected, true, "it stays in its place while it fades");
    exits[0].onfinish();
    const moved = view.contentEl.querySelector(`.orbit-notify-pane[data-pane="read"] .orbit-notify-row[data-id="${inbox[1].id}"]`);
    assert.ok(moved);
    assert.ok(leaving.classList.contains("is-leaving"));
    assert.equal(leaving.style.height || "", "");
    await env.clock.advance(150);
    assert.equal(leaving.isConnected, false);
    assert.ok(!view.contentEl.querySelector(`.orbit-notify-pane[data-pane="${section}"] .orbit-notify-row[data-id="${inbox[1].id}"]`));
    await view.onClose();
  } finally { restoreAnimate(); }
});

test("a row that gains a newer change of the same person keeps its place: no row leaves and none arrives", async t => {
  const env = await viewsEnv(t);
  const page = "Notes/Plan.md";
  const inbox = [activityRow(2, { path: page }), activityRow(3, { path: page })];
  for (const row of inbox) row.group = `doc:${page}:alice`;
  const plugin = inboxPlugin(env, { inbox });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const pane = () => view.contentEl.querySelector('.orbit-notify-pane[data-pane="edits"]');
  const before = pane().querySelectorAll(".orbit-notify-row");
  assert.equal(before.length, 1, "the two edits are one row");
  const key = before[0].dataset.key;
  inbox.unshift({ ...activityRow(1, { path: page }), group: `doc:${page}:alice` });
  plugin.changed();
  await view.render(true);
  const after = pane().querySelectorAll(".orbit-notify-row");
  assert.equal(after.length, 1);
  assert.equal(after[0].dataset.key, key, "the row keeps its key while its newest change moves on");
  assert.equal(view.contentEl.querySelectorAll(".orbit-notify-row.is-leaving").length, 0);
  await view.onClose();
});

test("the Read pane's end marker watches for the view only once the rows above it are drawn, so 80 read rows open with one page", async t => {
  const env = await viewsEnv(t);
  const watchedAt = [];
  env.dom.document.defaultView.IntersectionObserver = class {
    observe(target) { if (target.classList.contains("orbit-ui-sentinel")) watchedAt.push(target.parentNode.querySelectorAll(".orbit-notify-row").length); }
    unobserve() {}
    disconnect() {}
  };
  const inbox = Array.from({ length: 80 }, (_, index) => activityRow(index + 1, { read: true }));
  const plugin = inboxPlugin(env, { inbox });
  plugin.setPaneOpen("activity", "read", true);
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const pane = view.contentEl.querySelector('.orbit-notify-pane[data-pane="read"]');
  assert.equal(pane.querySelectorAll(".orbit-notify-row").length, 30);
  assert.ok(watchedAt.length >= 1);
  assert.deepEqual(watchedAt.filter(rows => rows !== 30), [], `the end marker started watching with ${watchedAt.join(", ")} rows above it`);
  await view.onClose();
});

test("a banner keeps its element across renders that do not change it, so a press or keyboard focus on it survives", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
  plugin.bannerState = () => "untested";
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const banner = view.contentEl.querySelector("[data-banner=banners]");
  const button = banner.querySelector("button");
  button.focus();
  plugin.epoch++;
  await view.render(true);
  assert.ok(view.contentEl.querySelector("[data-banner=banners]") === banner);
  assert.equal(button.isConnected, true);
  assert.ok(env.dom.document.activeElement === button);
  await view.onClose();
});

test("a language switch relabels the inbox's tabs", async t => {
  const env = await viewsEnv(t);
  let language = "zh-CN";
  env.i18n.configureI18n(() => language);
  const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const label = () => view.contentEl.querySelector('.orbit-notify-tabs [data-tab="todo"]').textContent;
  assert.match(label(), /待办/);
  language = "en";
  env.host.app.workspace.trigger("orbit-language:changed");
  await env.clock.advance(60);
  assert.match(label(), /To-do/);
  await view.onClose();
});

test("a header action whose button left the document before its task ended leaves no busy state on it", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
  let finish;
  plugin.refresh = () => new Promise(resolve => { finish = resolve; });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  const button = view.shell.refresh;
  env.fire(button, "click");
  await env.clock.advance(500);
  assert.equal(button.getAttribute("aria-busy"), "true");
  button.remove();
  finish();
  await env.clock.frame(2);
  assert.equal(button.getAttribute("aria-busy"), null);
  assert.equal(button.getAttribute("aria-disabled"), null);
  assert.ok(!button.querySelector(".orbit-ui-spinner"));
  await view.onClose();
});

test("a workspace change that names no changed record or document redraws nothing; Identity's reminder changes and real workspace changes do", async t => {
  const env = await viewsEnv(t);
  const plugin = inboxPlugin(env, { inbox: [activityRow(1)] });
  const view = openView(env, env.ReminderView, plugin);
  await view.onOpen();
  await env.clock.frame(2);
  let queued = 0;
  const queue = view.queue.bind(view);
  view.queue = (...args) => { queued++; return queue(...args); };
  const quiet = { records: { changed: [], removed: [], headsOnly: ["x"] }, documents: { changed: [], removed: [] }, recordsRevision: 1, documentsRevision: 1 };
  env.host.app.workspace.trigger("orbit-workspace:changed", quiet);
  assert.equal(queued, 0);
  env.host.app.workspace.trigger("orbit-workspace:changed", { ...quiet, records: { changed: ["task-1"], removed: [], headsOnly: [] }, recordsRevision: 2 });
  assert.equal(queued, 1);
  env.host.app.workspace.trigger("orbit-workspace:changed");
  assert.equal(queued, 2, "an event without a payload is read as a change");
  env.host.app.workspace.trigger("orbit-reminders:changed");
  assert.equal(queued, 3);
  await env.clock.frame(2);
  await view.onClose();
});

test("switching tabs reuses task rows, marking an already read inbox writes nothing and a saved snapshot restores a to-do", async t => {
  const env = await viewsEnv(t);
  const now = env.clock.now();
  const todoId = "1".repeat(64), archivedOnlyId = "3".repeat(64), actId = "2".repeat(64);
  const store = accountStore(env, {
    "ui:tab": "activity", [`r:${actId}`]: 1, [`a:${archivedOnlyId}`]: now - 5000,
    [`s:${archivedOnlyId}`]: { id: archivedOnlyId, kind: "task", category: "assignment", targetId: "t-arch", at: now - 10000 },
  });
  const tasks = new Map([
    ["t-1", { id: "t-1", heads: ["h1"], values: { title: "Task One", status: "todo", assignee: "bob", owner: "alice" } }],
    ["t-arch", { id: "t-arch", heads: ["h2"], values: { title: "Completed Elsewhere", status: "done", assignee: "bob", owner: "alice" } }],
  ]);
  const reminders = [{
    id: todoId, kind: "task", category: "assignment", targetId: "t-1",
    sender: "alice", title: "Task One", reason: "Assigned to you", acknowledged: false,
  }];
  const api = identityApi({ records: { task: [...tasks.values()] }, members: [{ id: "bob", label: "Bob" }, { id: "alice", label: "Alice" }] });
  const inbox = [{ id: actId, group: "page:Notes/A.md:1", kind: "edit", reason: "edited-your-page", sender: "alice", senders: ["alice"], path: "Notes/A.md", summary: "Updated", at: now - 1000, count: 1, read: true }];
  const plugin = inboxPlugin(env, { api, store, inbox, reminders });
  plugin.device.titles[archivedOnlyId] = "Completed Elsewhere";
  let markCalls = 0;
  const origMarkActivity = plugin.markActivity.bind(plugin);
  plugin.markActivity = (...args) => { markCalls++; return origMarkActivity(...args); };
  await plugin.markAllRead();
  assert.equal(markCalls, 0);

  const restored = await plugin.restoreIds([archivedOnlyId]);
  assert.equal(restored.updated, 1);
  assert.equal(store.has(`a:${archivedOnlyId}`), false);

  const view = openView(env, env.ReminderView, plugin);
  store.set("ui:tab", "todo");
  await view.onOpen();
  await env.clock.frame(2);
  const row = () => view.contentEl.querySelector(`.orbit-notify-row[data-id="${todoId}"]`);
  const first = row();
  assert.ok(first);
  for (const id of ["activity", "todo"]) {
    store.set("ui:tab", id);
    await view.render(true);
    await env.clock.frame();
  }
  assert.ok(first === row());
  await view.onClose();
});
