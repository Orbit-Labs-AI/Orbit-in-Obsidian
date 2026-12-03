"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const { createHash } = require("node:crypto");
const loader = require("../../orbit-collab-core/test/load.cjs");

const HOST = { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, Modal: class {}, TFile: class {}, Setting: class {} };
const src = name => path.resolve(__dirname, "../src", name);
const READER = "bob";
const id = text => createHash("sha256").update(text).digest("hex");

function marksStore(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, memory: false, get: key => values.get(key), stamp: () => 5000, touch: () => false, own: new Map(),
    entries: prefix => new Map([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: 5000, device: "" }])),
    set: (key, value) => { if (value === null) values.delete(key); else values.set(key, value); return true; },
    setMany: object => { for (const [key, value] of Object.entries(object)) { if (value === null) values.delete(key); else values.set(key, value); } return true; } };
}

function lists({ records = {}, store }) {
  const sandbox = loader.createSandbox(HOST), { Lists } = sandbox.require(src("todos.js"));
  const instance = new Lists();
  Object.assign(instance, { app: { vault: { getAbstractFileByPath: () => null } }, device: { seen: {}, titles: {} }, epoch: 0, markRevision: 0,
    store: () => store, saveDevice() {}, changed() {}, gone: () => false, review: () => null, analyzed: () => true });
  const api = { getActor: () => READER, get: (kind, key) => records[`${kind}:${key}`] || null, list: () => [] };
  return { lists: instance, api };
}

test("a to-do whose task was completed elsewhere settles by itself: it leaves the open to-dos and the counts and waits under Archived with its end state", () => {
  const done = id("done"), open = id("open");
  const store = marksStore({ [`s:${done}`]: { kind: "task", category: "assignment", targetId: "t1", reason: "Assigned to you" } });
  const { lists: model, api } = lists({ store, records: { "task:t1": { id: "t1", assignees: [READER], values: { status: "done" } }, "task:t2": { id: "t2", assignees: [READER], values: { status: "todo" } } } });
  const listed = { id: open, kind: "task", category: "assignment", targetId: "t2", title: "Still open", reason: "Assigned to you" };
  const result = model.todoList([listed], api, READER, 10000, { record: false });
  assert.deepEqual(result.open.map(row => row.id), [open]);
  assert.deepEqual(result.archived.map(row => [row.id, row.ended, row.settled]), [[done, "completed", true]]);
});

test("a vote archived by the action that answered it ends like a to-do that settled elsewhere: nothing waits, so there is nothing to restore", () => {
  const voted = id("voted");
  const store = marksStore({ [`s:${voted}`]: { kind: "decision", category: "vote", targetId: "d1", reason: "Your vote is requested" }, [`a:${voted}`]: 4000 });
  const { lists: model, api } = lists({ store, records: { "decision:d1": { id: "d1", values: { status: "open" } } } });
  const result = model.todoList([], api, READER, 10000, { record: false });
  assert.deepEqual(result.archived.map(row => [row.id, row.archivedAt, row.settled]), [[voted, 4000, true]]);
});

test("a to-do whose task went to another assignee, or was submitted for acceptance, settles the same way", () => {
  const moved = id("moved"), submitted = id("submitted");
  const store = marksStore({ [`s:${moved}`]: { kind: "task", category: "assignment", targetId: "t1" }, [`s:${submitted}`]: { kind: "task", category: "assignment", targetId: "t2" } });
  const { lists: model, api } = lists({ store, records: { "task:t1": { id: "t1", assignees: ["carol"], values: { status: "todo" } }, "task:t2": { id: "t2", assignees: [READER], values: { status: "in-review", owner: "alice" } } } });
  const result = model.todoList([], api, READER, 10000, { record: false });
  assert.equal(result.open.length, 0);
  assert.deepEqual(new Map(result.archived.map(row => [row.id, row.ended])), new Map([[moved, "unassigned"], [submitted, "submitted"]]));
});

test("Notify publishes one count per section for its account, the numbers Board shows on Related to me, and announces a change once", () => {
  const sandbox = loader.createSandbox(HOST), Notify = sandbox.require(src("plugin.js"));
  const plugin = new Notify(), events = [];
  Object.assign(plugin, { active: true, app: { workspace: { trigger: (name, value) => events.push([name, value]) } }, provider: () => ({ getActor: () => READER }) });
  const todo = [{ id: id("a"), kind: "task", category: "deadline" }, { id: id("b"), kind: "task", category: "document-review" }, { id: id("c"), kind: "decision", category: "vote" }];
  const activity = [{ kind: "mention", reason: "mention", read: false }, { kind: "comment", reason: "comment-mention", read: false }, { kind: "comment", read: true }, { kind: "agent", read: false }];
  plugin.publishSections(READER, todo, activity);
  plugin.publishSections(READER, todo, activity);
  assert.equal(events.length, 1);
  const counts = plugin.sections();
  assert.deepEqual({ ...counts.todo }, { tasks: 2, decisions: 1, reviews: 0, system: 0 });
  assert.deepEqual({ ...counts.activity }, { mentions: 1, discussions: 1, progress: 0, edits: 0, notices: 1 });
  plugin.provider = () => ({ getActor: () => "carol" });
  assert.equal(plugin.sections(), null, "another account sees no counts of this one");
});

const core = name => path.resolve(__dirname, "../../orbit-collab-core", name);
const editRow = (key, sender, at, extra = {}) => ({ id: id(key), group: `doc:Notes/Plan.md:${sender}`, kind: "edit", reason: "edited-your-page", sender, senders: [sender], path: "Notes/Plan.md", at, count: 1, read: false,
  change: { path: "Notes/Plan.md", base: key.padEnd(40, "a").slice(0, 40), head: key.padEnd(40, "b").slice(0, 40), editor: sender, at: new Date(at).toISOString() }, ...extra });
const HOUR = 3600000;

test("consecutive edits by one person to one page are one row in Edits, however far apart; another member's edit in between keeps them apart", () => {
  const { cluster } = loader.createSandbox(HOST).require(core("notifications.js"));
  const day = Date.UTC(2026, 11, 1, 8);
  const together = cluster([editRow("a1", "alice", day), editRow("a2", "alice", day + 3 * HOUR), editRow("a3", "alice", day + 7 * HOUR)]);
  assert.equal(together.length, 1);
  assert.equal(together[0].count, 3);
  const apart = cluster([editRow("a1", "alice", day), editRow("c1", "carol", day + HOUR), editRow("a2", "alice", day + 2 * HOUR)]);
  assert.deepEqual(apart.map(entry => entry.rows.map(row => row.sender).join(",")), ["alice", "carol", "alice"]);
  const mixed = cluster([editRow("a1", "alice", day, { read: true }), editRow("a2", "alice", day + 5 * HOUR)]);
  assert.equal(mixed.length, 2, "an edit already read does not join an unread one hours later");
  const near = cluster([editRow("a1", "alice", day, { read: true }), editRow("a2", "alice", day + 10 * 60000)]);
  assert.equal(near.length, 1, "within the fold window edits fold as before");
});

test("comments in three threads of one page by one member are three Discussions entries, as Board lists three threads; replies in one thread still fold", () => {
  const { cluster } = loader.createSandbox(HOST).require(core("notifications.js"));
  const day = Date.UTC(2026, 11, 1, 8);
  const comment = (key, topicId, at) => ({ id: id(key), group: "thread:document:Notes/Plan.md:alice", kind: "comment", reason: "commented-your-text", sender: "alice", senders: ["alice"], path: "Notes/Plan.md", line: 3,
    commentId: `c-${key}`, topicKind: "document", topicId, at, count: 1, read: false });
  const threads = cluster([comment("x1", "root-1", day), comment("x2", "root-2", day + 60000), comment("x3", "root-3", day + 120000)]);
  assert.deepEqual(threads.map(entry => entry.topicId).sort(), ["root-1", "root-2", "root-3"]);
  const replies = cluster([comment("y1", "root-1", day), comment("y2", "root-1", day + 60000)]);
  assert.equal(replies.length, 1, "two comments in one thread within the fold window stay one entry");
});

test("a collapsed edit row opens the page's edit history from its first change to its last", () => {
  const sandbox = loader.createSandbox(HOST), Notify = sandbox.require(src("plugin.js"));
  const plugin = new Notify(), day = Date.UTC(2026, 11, 1, 8);
  const rows = [editRow("a3", "alice", day + 7 * HOUR), editRow("a1", "alice", day), editRow("a2", "alice", day + 3 * HOUR)];
  Object.assign(plugin, { delivery: { inbox: () => rows }, liveRow: row => row });
  const span = plugin.editSpan(READER, { rows }, {});
  assert.deepEqual(span, { path: "Notes/Plan.md", change: { path: "Notes/Plan.md", base: rows[1].change.base, head: rows[0].change.head, editor: "alice", at: rows[0].change.at,
    heads: [rows[1].change.head, rows[2].change.head, rows[0].change.head] } }, "the span names every edit's commit, oldest first, so the history finds them even when merges came between");
  assert.equal(plugin.editSpan(READER, { rows: [{ id: id("x"), kind: "edit" }] }, {}), null, "an edit row from before change records has no span and opens the note as before");
});
