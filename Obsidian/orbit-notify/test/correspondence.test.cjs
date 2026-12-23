"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createMembers, notifyHost, identityApi, READER, FIXTURE_NOW_MS } = require("./helpers/notify.cjs");

const HOUR = 3600000, DAY_START = Date.UTC(2026, 11, 1, 8);
const id = text => createHash("sha256").update(text).digest("hex");
const task = (key, assignee, status, more = {}) => ({ id: key, assignees: [assignee], values: { status, ...more } });

async function settled(t, { records, marks, listed = [] }) {
  const { plugin, api, store } = await createMembers(t).device(READER, { api: identityApi({ records }) });
  store.setMany(marks);
  const { open, archived } = plugin.todoList(listed, api, READER, FIXTURE_NOW_MS, { record: false });
  return { open: open.map(row => row.id), archived };
}

test("a to-do whose task was completed elsewhere settles by itself: it leaves the open to-dos and the counts and waits under Archived with its end state", async t => {
  const done = id("done"), open = id("open");
  const result = await settled(t, {
    records: { task: [task("t1", READER, "done"), task("t2", READER, "todo")] },
    marks: { ["s:" + done]: { kind: "task", category: "assignment", targetId: "t1", reason: "Assigned to you" } },
    listed: [{ id: open, kind: "task", category: "assignment", targetId: "t2", title: "Still open", reason: "Assigned to you" }],
  });
  assert.deepEqual(result.open, [open]);
  assert.deepEqual(result.archived.map(row => [row.id, row.ended, row.settled]), [[done, "completed", true]]);
});

test("a mention that leaves the to-dos of a member who waits for the page's new owner ends as completed, and as given to somebody else only when the member is off it", async t => {
  const waits = id("waits"), off = id("off"), mention = (key, people) => ({ ...task(key, "", "todo"), nativeKind: "mention", assignees: [], ...people });
  const snapshot = targetId => ({ kind: "task", category: "assignment", targetId });
  const { archived } = await settled(t, {
    records: { task: [mention("m1", { waiting: [READER] }), mention("m2", { waiting: ["carol"] })] },
    marks: { ["s:" + waits]: snapshot("m1"), ["s:" + off]: snapshot("m2") },
  });
  assert.deepEqual(Object.fromEntries(archived.map(row => [row.id, row.ended])), { [waits]: "completed", [off]: "unassigned" });
});

test("a vote archived by the action that answered it ends like a to-do that settled elsewhere: nothing waits, so there is nothing to restore", async t => {
  const voted = id("voted"), at = FIXTURE_NOW_MS - 4000;
  const { archived } = await settled(t, {
    records: { decision: [{ id: "d1", values: { status: "open" } }] },
    marks: { ["s:" + voted]: { kind: "decision", category: "vote", targetId: "d1", reason: "Your vote is requested" }, ["a:" + voted]: at },
  });
  assert.deepEqual(archived.map(row => [row.id, row.archivedAt, row.settled]), [[voted, at, true]]);
});

test("a to-do whose task went to another assignee, or was submitted for acceptance, settles the same way", async t => {
  const moved = id("moved"), submitted = id("submitted");
  const { open, archived } = await settled(t, {
    records: { task: [task("t1", "carol", "todo"), task("t2", READER, "in-review", { owner: "alice" })] },
    marks: { ["s:" + moved]: { kind: "task", category: "assignment", targetId: "t1" }, ["s:" + submitted]: { kind: "task", category: "assignment", targetId: "t2" } },
  });
  assert.deepEqual(open, []);
  assert.deepEqual(new Map(archived.map(row => [row.id, row.ended])), new Map([[moved, "unassigned"], [submitted, "submitted"]]));
});

test("Notify publishes one count per section for its account, the numbers Board shows on Related to me, and announces a change once", async t => {
  const { plugin, app } = await createMembers(t).device(READER);
  const told = [];
  for (const name of ["orbit-notify:counts", "orbit-notify:changed"]) plugin.registerEvent(app.workspace.on(name, () => { told.push(name); }));
  const todo = [{ id: id("a"), kind: "task", category: "deadline" }, { id: id("b"), kind: "task", category: "document-review" }, { id: id("c"), kind: "decision", category: "vote" }];
  const activity = [{ kind: "mention", reason: "mention", read: false }, { kind: "comment", reason: "comment-mention", read: false }, { kind: "comment", read: true }, { kind: "agent", read: false }];
  plugin.publishSections(READER, todo, activity);
  plugin.publishSections(READER, todo, activity);
  assert.deepEqual(told, ["orbit-notify:counts"]);
  const counts = plugin.sections();
  assert.deepEqual({ ...counts.todo }, { tasks: 2, decisions: 1, reviews: 0, system: 0 });
  assert.deepEqual({ ...counts.activity }, { mentions: 1, discussions: 1, progress: 0, edits: 0, notices: 1 });
  app.plugins.plugins["orbit-identity"] = { api: identityApi({ actor: "carol" }) };
  assert.equal(plugin.sections(), null, "another account sees no counts of this one");
});

const editRow = (key, sender, at, extra = {}) => ({ id: id(key), group: "doc:Notes/Plan.md:" + sender, kind: "edit", reason: "edited-your-page", sender, senders: [sender], path: "Notes/Plan.md", at, count: 1, read: false,
  change: { path: "Notes/Plan.md", base: key.padEnd(40, "a").slice(0, 40), head: key.padEnd(40, "b").slice(0, 40), editor: sender, at: new Date(at).toISOString() }, ...extra });

test("consecutive edits by one person to one page are one row in Edits, however far apart; another member's edit in between keeps them apart", t => {
  const { cluster } = notifyHost(t).source("orbit-collab-core/notifications.js");
  const day = DAY_START;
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

test("comments in three threads of one page by one member are three Discussions entries, as Board lists three threads; replies in one thread still fold", t => {
  const { cluster } = notifyHost(t).source("orbit-collab-core/notifications.js");
  const day = DAY_START;
  const comment = (key, topicId, at) => ({ id: id(key), group: "thread:document:Notes/Plan.md:alice", kind: "comment", reason: "commented-your-text", sender: "alice", senders: ["alice"], path: "Notes/Plan.md", line: 3,
    commentId: "c-" + key, topicKind: "document", topicId, at, count: 1, read: false });
  const threads = cluster([comment("x1", "root-1", day), comment("x2", "root-2", day + 60000), comment("x3", "root-3", day + 120000)]);
  assert.deepEqual(threads.map(entry => entry.topicId).sort(), ["root-1", "root-2", "root-3"]);
  const replies = cluster([comment("y1", "root-1", day), comment("y2", "root-1", day + 60000)]);
  assert.equal(replies.length, 1, "two comments in one thread within the fold window stay one entry");
});

test("a collapsed edit row opens the page's edit history from its first change to its last", async t => {
  const rows = [editRow("a3", "alice", DAY_START + 7 * HOUR), editRow("a1", "alice", DAY_START), editRow("a2", "alice", DAY_START + 3 * HOUR)];
  const { plugin, api } = await createMembers(t).device(READER, { inbox: rows });
  assert.deepEqual(plugin.editSpan(READER, { rows }, api), { path: "Notes/Plan.md", change: { path: "Notes/Plan.md", base: rows[1].change.base, head: rows[0].change.head, editor: "alice", at: rows[0].change.at,
    heads: [rows[1].change.head, rows[2].change.head, rows[0].change.head] } }, "the span names every edit's commit, oldest first, so the history finds them even when merges came between");
  assert.equal(plugin.editSpan(READER, { rows: [{ id: id("x"), kind: "edit" }] }, api), null, "an edit row from before change records has no span and opens the note as before");
});
