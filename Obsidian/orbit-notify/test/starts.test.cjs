"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { createMembers, identityApi, FIXTURE_NOW_MS } = require("./helpers/notify.cjs");

const HOUR = 3600000;

async function deviceOf(t, login, now = FIXTURE_NOW_MS) {
  const members = createMembers(t, { now });
  const api = { ...identityApi({ actor: login }), moves: { version: 1, history: () => [] } };
  const member = await members.device(login, { api });
  const { digest } = member.source("orbit-collab-core/markdown.js");
  return { ...member, subjectOf: (...parts) => digest(JSON.stringify(parts)) };
}

test("a page that asks for a second review is open and unread, although the mark of its archived first review reached the device after the request; a mark made in the second round hides it", async t => {
  const login = "yhyfhgs", { plugin, store, api, subjectOf } = await deviceOf(t, login, Date.parse("2026-12-03T20:00:00.000Z"));
  const id = subjectOf(login, "page", "Human/Plan.md", 2), first = Date.parse("2026-12-01T19:42:07.854Z"), second = Date.parse("2026-12-03T07:00:00.000Z");
  const row = { id, kind: "page", targetId: "Human/Plan.md", sourcePath: "Human/Plan.md", category: "page-review", round: 2, since: "2026-12-03T06:44:25.779Z", title: "Plan", reason: "Agent page waits for your review" };
  store.set("a:" + id, first, Date.parse("2026-12-03T06:45:34.055Z"));
  const listed = plugin.todoList([row], api, login, Date.parse("2026-12-03T20:00:00.000Z"));
  assert.deepEqual([listed.open.map(item => item.id), listed.archived.map(item => item.id)], [[id], []]);
  assert.equal(plugin.todoRead(id, login), false);
  assert.equal(store.get("a:" + id), first, "the old mark stays in the store");
  store.set("a:" + id, second);
  assert.equal(plugin.archivedAt(row, store, { api, actor: login }), second);
});

test("a task to-do that started again: archive, subject archive and read marks made before its start do not apply; archiving or reading it again holds, even on a device whose clock runs behind the start", async t => {
  const { plugin, store, api, subjectOf } = await deviceOf(t, "bob"), start = FIXTURE_NOW_MS + 60000;
  const row = { id: "b".repeat(64), kind: "task", targetId: "t-1", category: "assignment", title: "Plan", reason: "Assigned to you", since: new Date(start).toISOString() };
  const subject = subjectOf("task", "t-1", "assignment");
  store.set("a:" + row.id, start - HOUR, start - HOUR);
  store.set("as:" + subject, start - HOUR, start - HOUR);
  store.set("t:" + row.id, 1, start - HOUR);
  const listed = plugin.todoList([row], api, "bob", FIXTURE_NOW_MS);
  assert.deepEqual([listed.open.map(item => item.id), listed.archived.length], [[row.id], 0]);
  assert.equal(plugin.todoRead(row.id, "bob"), false);
  plugin.markTodos([row.id], true, { actor: "bob" });
  assert.equal(plugin.todoRead(row.id, "bob"), true);
  plugin.archiveTodos([row.id], [row], "bob");
  assert.equal(plugin.archivedAt(row, store), start);
  assert.equal(store.get("as:" + subject), start);
});

test("a decision to-do whose vote started again is open although its subject was archived in the earlier vote; without a start every mark applies as before", async t => {
  const { plugin, store, subjectOf } = await deviceOf(t, "alice"), start = FIXTURE_NOW_MS - 2 * HOUR, earlier = start - 7 * 24 * HOUR;
  const row = { id: "c".repeat(64), kind: "decision", targetId: "d-1", category: "vote", title: "Vote", reason: "Waiting for your vote", since: new Date(start).toISOString() };
  store.set("as:" + subjectOf("decision", "d-1", "vote"), earlier, earlier);
  assert.equal(plugin.archivedAt(row, store), undefined);
  const { since, ...plain } = row;
  assert.equal(since, row.since);
  assert.equal(plugin.archivedAt(plain, store), earlier);
  store.set("t:" + row.id, 1, start - HOUR);
  plugin.noteSince([row]);
  assert.equal(plugin.todoRead(row.id, "alice"), false);
  plugin.noteSince([plain]);
  assert.equal(plugin.todoRead(row.id, "alice"), true);
});
