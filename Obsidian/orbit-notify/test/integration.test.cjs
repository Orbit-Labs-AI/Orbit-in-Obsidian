"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path"), fs = require("node:fs");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { Journal, newId, ROOT } = require("../../orbit-collab-core/core");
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
  // This is an immutable-file transport fixture, not a live Git/Obsidian test.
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
test("notification implementation is a byte-exact generated pi-notify mirror", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../../../Pi/pi-notify/shared/notification.js"), "utf8");
  const mirror = fs.readFileSync(path.resolve(__dirname, "../../orbit-collab-core/native-notification.js"), "utf8");
  assert.equal(mirror, "// Generated from Pi/pi-notify/shared/notification.js. Do not edit.\n" + source);
});
test("inbox clears the previous identity's content before an asynchronous snapshot", async () => {
  const Plugin = loadLocal(path.resolve(__dirname, "../src/plugin.js"), { Plugin: class {}, ItemView: class { constructor(content) { this.contentEl = content; } }, PluginSettingTab: class {}, Notice: class {} }, { append: "\nmodule.exports.ReminderView = ReminderView;" });
  let cleared = 0, finish;
  const content = { replaceChildren() { cleared++; } }, api = { getActor: () => "bob" };
  const plugin = { provider: () => api, current: () => true, snapshot: () => new Promise(resolve => { finish = resolve; }) };
  const view = new Plugin.ReminderView(content, plugin); view.alive = true; view.actor = "alice";
  const pending = view.render(); assert.equal(cleared, 1);
  view.alive = false; finish({ rows: [], actor: "bob", api }); await pending; assert.equal(cleared, 1);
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
