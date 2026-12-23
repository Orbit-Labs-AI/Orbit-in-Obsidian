"use strict";
const { notifyHost } = require("./helpers/notify.cjs");
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path"), fs = require("node:fs");
const { loadLocal, createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const loadNotify = host => {
  const sandbox = createSandbox(host), src = name => path.resolve(__dirname, "../src", name);
  return { Notify: sandbox.require(src("plugin.js")), ReminderView: sandbox.require(src("view.js")).ReminderView, BulletinView: sandbox.require(src("bulletin.js")).BulletinView };
};
const { Journal } = require("../../orbit-core/collab/journal");
const { newId } = require("../../orbit-core/runtime/ids");
const ROOT = require("../../orbit-core/collab/core-constants").ROOT_OF();
const { NotificationDelivery } = require("../../orbit-collab-core/notifications");
const { collectReminders } = loadLocal(path.resolve(__dirname, "../../orbit-collab-core/reminders.js"), { Modal: class {} });
class Adapter {
  constructor() { this.files = new Map(); this.dirs = new Set(); }
  async exists(p) { return this.files.has(p) || this.dirs.has(p); }
  async list(p) { return { files: [...this.files.keys()].filter(f => f.startsWith(`${p}/`)), folders: [] }; }
  async mkdir(p) { this.dirs.add(p); }
  async read(p) { return this.files.get(p); }
  async write(p, text) { this.files.set(p, text); }
  async stat(p) { return { size: Buffer.byteLength(await this.read(p)) }; }
}
const task = (extra = {}) => ({ title: "Review design", description: "", status: "todo", assignee: "bob", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1024, archived: false, ...extra });
test("two independent journals: transferred event files alert only the mentioned recipient, once", async () => {
  const a = new Adapter(), b = new Adapter();
  const alice = new Journal({ adapter: a, actor: () => "alice" }), bob = new Journal({ adapter: b, actor: () => "bob" });
  await bob.refresh(); const notices = []; let disk;
  const delivery = new NotificationDelivery({ save: async state => { disk = state; }, current: actor => actor === "bob", notify: message => { notices.push(message); return { ok: true }; } });
  const inbox = actor => collectReminders({ actor, tasks: bob.list("task"), comments: bob.list("comment"), members: [{ id: "bob", label: "Reviewer" }] });
  await delivery.refresh("bob", inbox("bob"));
  const taskId = newId(); await alice.mutate("task", taskId, task());
  const commentId = newId(); await alice.mutate("comment", commentId, { taskId, text: "@Reviewer please review $x^2$.", deleted: false });
  for (const [file, content] of a.files) b.files.set(file, content); b.dirs.add(ROOT); await bob.refresh();
  const rows = inbox("bob"), mention = rows.find(row => row.reason === "Mentioned in a comment");
  assert.equal(mention.sender, "alice"); assert.equal(mention.commentId, commentId); assert.equal(rows.length, 2);
  assert.equal(inbox("alice").length, 0); await delivery.refresh("bob", rows); assert.equal(notices.length, 1);
  const restarted = new NotificationDelivery({ state: disk, save: async () => {}, notify: message => { notices.push(message); return { ok: true }; } });
  await bob.refresh(); await restarted.refresh("bob", inbox("bob")); assert.equal(notices.length, 1);
});
test("literal mentions, ambiguous aliases, deleted comments and conflicted topics do not notify", () => {
  const topic = { id: newId(), values: task({ assignee: "" }), conflicts: {} };
  const comment = text => ({ id: newId(), values: { taskId: topic.id, owner: "alice", text }, heads: [newId()], conflicts: {} });
  for (const text of ["`@bob`", "mail@bob.com", "[link](@bob)", "<!-- @bob -->", "```\n@bob\n```", "$@bob$"]) {
    assert.equal(collectReminders({ actor: "bob", tasks: [topic], comments: [comment(text)] }).length, 0, text);
  }
  assert.equal(collectReminders({ actor: "bob", tasks: [topic], comments: [comment("@shared")], members: [{ id: "bob", label: "shared" }, { id: "alice", label: "shared" }] }).length, 0);
  assert.equal(collectReminders({ actor: "bob", tasks: [{ ...topic, conflicts: { title: [] } }], comments: [comment("@bob")] }).length, 0);
  const deleted = comment("@bob"); deleted.values.deleted = true;
  assert.equal(collectReminders({ actor: "bob", tasks: [topic], comments: [deleted] }).length, 0);
});
test("due reminders use local calendar, change daily, and stop for completed tasks", () => {
  const topic = { id: newId(), values: task({ due: "2026-10-20" }), conflicts: {} };
  const get = date => collectReminders({ actor: "bob", tasks: [topic], now: new Date(date) });
  const first = get("2026-10-19T12:00:00"), next = get("2026-10-20T12:00:00");
  assert.equal(first[0].reason, "Due soon"); assert.notEqual(first[0].id, next[0].id);
  assert.equal(get("2026-10-21T12:00:00")[0].reason, "Overdue"); topic.values.status = "done"; assert.equal(get("2026-10-21T12:00:00").length, 0);
});
test("document comment notification requires current safe document identity", () => {
  const id = newId(), comment = { id, values: { documentId: id, text: "@bob", owner: "alice" }, conflicts: {}, heads: [newId()] };
  assert.equal(collectReminders({ actor: "bob", comments: [comment] }).length, 0);
  const topic = { ...comment, values: { ...comment.values, title: "Design" }, source: { path: "Notes/Design.md" } };
  const rows = collectReminders({ actor: "bob", comments: [comment], documentTopic: () => topic });
  assert.equal(rows[0].kind, "document"); assert.equal(rows[0].commentId, id);
});
test("notification implementation is the generated pi-notify mirror with its comments stripped", async () => {
  const { generatedMirrorText } = await import("../../orbit-core/build/comments.mjs");
  const source = fs.readFileSync(path.resolve(__dirname, "../../../Pi/pi-notify/shared/notification.js"), "utf8");
  const mirror = fs.readFileSync(path.resolve(__dirname, "../../orbit-collab-core/native-notification.js"), "utf8");
  assert.equal(mirror, generatedMirrorText("Pi/pi-notify/shared/notification.js", source));
});
test("inbox clears the previous identity's content before an asynchronous snapshot", async () => {
  const { ReminderView } = loadNotify({ Plugin: class {}, ItemView: class { constructor(content) { this.contentEl = content; } }, PluginSettingTab: class {}, Notice: class {} });
  const events = [], api = { getActor: () => "bob" };
  let finish;
  const content = { replaceChildren() { events.push("clear"); } };
  const plugin = { provider: () => api, current: () => true, snapshot: () => new Promise(resolve => { events.push("snapshot"); finish = resolve; }) };
  const view = new ReminderView(content, plugin); view.alive = true; view.actor = "alice";
  const pending = view.render();
  assert.deepEqual(events, ["clear", "snapshot"]);
  await view.onClose();
  events.push("closed");
  finish({ rows: [], actor: "bob", api });
  await pending;
  assert.deepEqual(events, ["clear", "snapshot", "clear", "closed"]);
});
test("Obsidian adapter rechecks live provider and opens right sidebar, not a modal", async () => {
  const Plugin = loadLocal(path.resolve(__dirname, "../src/plugin.js"), { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {} });
  const plugin = new Plugin(); plugin.active = true;
  let actor = "bob", rows = [], calls = [];
  const api = { version: 1, getActor: () => actor, errors: () => [], workspace: { diagnostics: [] }, request: async args => { calls.push(args); return args.operation === "reminders.list" ? rows : undefined; } };
  const leaf = { view: {}, setViewState: async state => { calls.push(state); } };
  plugin.app = { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { getLeavesOfType: () => [], getRightLeaf: () => leaf, revealLeaf: async value => { assert.equal(value, leaf); } } };
  assert.equal((await plugin.snapshot()).actor, "bob"); await plugin.openInbox(); assert(calls.some(call => call.type === "orbit-notify-inbox"));
  actor = "alice"; await assert.rejects(plugin.openReminder("bob", "missing", api), /Identity changed/);
  api.workspace.diagnostics.push("incomplete sync"); await assert.rejects(plugin.snapshot(), /diagnostics/);
});
test("a reload or an unload of Notify marks no team activity as seen; the member's own close of a tab they looked at does", async () => {
  const pending = [];
  class Component { unload() { for (const view of this.views || []) pending.push(view.onClose()); } }
  const { Notify, BulletinView } = loadNotify({ Plugin: Component, ItemView: class { constructor(leaf) { this.leaf = leaf; } }, PluginSettingTab: class {}, Notice: class {} });
  const setup = () => {
    const plugin = new Notify(), marks = [], warnings = [];
    plugin.active = true; plugin.logger = { warn: (event, data) => warnings.push([event, data?.error]) };
    plugin.markVisit = async head => { marks.push(head); };
    const view = new BulletinView({}, plugin);
    Object.assign(view, { range: "visit", shownHead: "abc", activeMs: 6000 });
    plugin.views = [view];
    return { plugin, view, marks, warnings };
  };
  const reload = setup();
  reload.plugin.unload(); await Promise.all(pending.splice(0));
  assert.deepEqual(reload.marks, []); assert.equal(reload.plugin.unloading, true);
  delete reload.plugin.markVisit;
  await assert.rejects(reload.plugin.markVisit("abc"), /unloading/);
  const moved = setup(); moved.view.openedIn = {}; moved.view.contentEl = { ownerDocument: {} };
  await moved.view.onClose(); assert.deepEqual(moved.marks, []);
  const detached = setup(); detached.view.openedIn = {};
  await detached.view.onClose(); assert.deepEqual(detached.marks, []);
  const own = setup(); await own.view.onClose(); assert.deepEqual(own.marks, ["abc"]);
  const glance = setup(); glance.view.activeMs = 1000; await glance.view.onClose(); assert.deepEqual(glance.marks, []);
  const week = setup(); week.view.range = "week"; await week.view.onClose(); assert.deepEqual(week.marks, []);
  const failing = setup(); failing.plugin.markVisit = async () => { throw new TypeError("No store."); };
  await failing.view.onClose(); assert.deepEqual(failing.warnings, [["notify.visit-failed", "TypeError"]]);
});
test("a hidden inbox is no unsaved work: Orbit Sync's busy check lets it reload Notify after an update", () => {
  const { pluginBusy } = require("../../orbit-sync/src/config-apply");
  class ItemView { constructor(leaf) { this.leaf = leaf; this.contentEl = { isConnected: true, isShown: () => false, ownerDocument: { hidden: false } }; } }
  const { Notify, ReminderView, BulletinView } = loadNotify({ Plugin: class {}, ItemView, PluginSettingTab: class {}, Notice: class {} });
  const plugin = new Notify(), leaf = view => ({ view, getViewState: () => ({ type: view.getViewType() }) });
  const inbox = new ReminderView(null, plugin), board = new BulletinView(null, plugin), note = { view: {}, getViewState: () => ({ type: "markdown" }) };
  inbox.alive = true; inbox.queue();
  const app = { plugins: { plugins: { "orbit-notify": plugin } }, workspace: { activeLeaf: note, rootSplit: { children: [note, leaf(board)] }, rightSplit: { children: [leaf(inbox)] }, leftSplit: { children: [] } } };
  assert.equal(pluginBusy(app, "orbit-notify"), false);
  for (const view of [inbox, board]) for (const name of ["dirty", "isDirty", "semaphores"]) assert.equal(name in view, false, `${view.getViewType()} has ${name}`);
  assert.equal(inbox.redrawWhenShown, true);
});
test("at a start only a failure that passes by itself (Identity not ready yet) waits quietly for Identity's reminders; any other is logged at once", async () => {
  const Notify = loadLocal(path.resolve(__dirname, "../src/plugin.js"), { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {} });
  const plugin = new Notify(), warnings = [], waits = [];
  Object.assign(plugin, { active: true, lifetime: new AbortController(), app: { workspace: { trigger() {} } },
    logger: { warn: (event, data) => warnings.push([event, data?.error]), span: () => ({ end() {} }) },
    startup: { reached: () => false, schedule: (task, options) => { waits.push(options); return new Promise(() => {}); } } });
  await plugin.run(() => { throw new TypeError("A fault."); }, false);
  assert.deepEqual(warnings, [["notify.failed", "A fault."]]); assert.equal(waits.length, 0);
  await plugin.run(() => { throw Object.assign(new Error("Local reminders are not ready."), { notReady: true }); }, false);
  assert.equal(warnings.length, 1); assert.deepEqual(waits.map(options => options.after), [["identity:reminders"]]);
  plugin.delivery = { state: {} };
  await assert.rejects(plugin.refresh(), error => error.notReady === true && /Enable Orbit Identity/.test(error.message));
  let failure = new Error("Local reminders are not ready.");
  const api = { version: 1, getActor: () => "bob", errors: () => [], workspace: { diagnostics: [] }, request: async () => { throw failure; } };
  plugin.app = { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} } };
  await assert.rejects(plugin.snapshot(), error => error === failure && error.notReady === true);
  failure = new TypeError("A fault in Identity.");
  await assert.rejects(plugin.snapshot(), error => error === failure && error.notReady === undefined);
  plugin.refreshCycle.dispose();
});
test("mentionEntries produces non-circular entries safe for ReminderView dataKey serialization", () => {
  const Notify = loadLocal(path.resolve(__dirname, "../src/plugin.js"), { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {} });
  const plugin = new Notify(), store = new Map();
  Object.assign(plugin, { device: { seen: {}, titles: {} }, store: () => store, todoRead: () => false, archivedAt: () => undefined, analyzed: () => false, saveDevice() {} });
  const reminder = { id: "a".repeat(64), kind: "task", category: "mention-candidate", targetId: "t-1", sourcePath: "notes/demo.md", sender: "maint", title: "Ping" };
  const entries = plugin.mentionEntries("bob", { get: () => null }, [reminder], [], { record: false });
  assert.equal(entries.length, 1);
  assert.doesNotThrow(() => JSON.stringify(entries[0]));
  assert.notEqual(entries[0].rows[0], entries[0]);
});

function besideBoard(t) {
  const { app, source } = notifyHost(t);
  const { Navigation } = source("orbit-notify/src/navigate.js");
  const asked = [], board = {};
  for (const method of ["openTask", "openDecision"]) board[method] = async (id, options) => { asked.push({ method, id, options }); return true; };
  const notify = Object.assign(Object.create(Navigation.prototype), { app, boardApi: () => board, provider: () => null });
  return { notify, asked, router: source("orbit-core/runtime/router.js").getRouter(app) };
}

test("opening a decision forwards ballot, discussion and comment focus to the Board", async t => {
  const { notify, asked, router } = besideBoard(t), payloads = [];
  router.register("board.openDecision", payload => { payloads.push(payload); });
  assert.equal(await notify.openDecision("dec-42", { ballot: true, discussion: true, commentId: "c-7" }), true);
  assert.deepEqual(payloads, [{ id: "dec-42", ballot: true, discussion: true, focusCommentId: "c-7" }]);
  assert.deepEqual(asked, []);
});

test("a decision that the Board declines to open is not asked for a second time", async t => {
  const { notify, asked, router } = besideBoard(t);
  router.register("board.openDecision", () => false);
  assert.equal(await notify.openDecision("dec-42"), false);
  assert.deepEqual(asked, []);
});

test("an earlier Board whose routes are not found while an update runs opens tasks and decisions through its api", async t => {
  const { notify, asked } = besideBoard(t);
  await notify.openTask("task-7", { commentId: "c-7" });
  await notify.openDecision("dec-42", { ballot: true });
  assert.deepEqual(asked, [
    { method: "openTask", id: "task-7", options: { view: "detail", commentId: "c-7" } },
    { method: "openDecision", id: "dec-42", options: { view: "detail", ballot: true } },
  ]);
});
