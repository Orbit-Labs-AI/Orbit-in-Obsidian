"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const loader = require("../../orbit-collab-core/test/load.cjs");

const HOST = { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, Modal: class {}, TFile: class {}, Setting: class {} };
const src = name => path.resolve(__dirname, "../src", name);
const core = name => path.resolve(__dirname, "../../orbit-collab-core", name);
const HOUR = 3600000;

function stampedStore() {
  const entries = new Map();
  const store = {
    memory: false, own: new Map(), get: key => entries.get(key)?.value, stamp: key => entries.get(key)?.at ?? 0, touch: () => false,
    entries: prefix => new Map([...entries].filter(([key]) => key.startsWith(prefix))),
    set: (key, value, at) => store.setMany({ [key]: value }, at),
    setMany: (values, at) => { for (const [key, value] of Object.entries(values)) { if (value === null) entries.delete(key); else entries.set(key, { value, at: Number.isFinite(at) ? at : Date.now() }); } return true; },
  };
  return store;
}

function device(login) {
  const sandbox = loader.createSandbox(HOST), Notify = sandbox.require(src("plugin.js"));
  const api = { version: 1, getActor: () => login, getMembers: () => [], get: () => null, list: () => [], moves: { version: 1, history: () => [] } };
  const plugin = new Notify(), store = stampedStore();
  Object.assign(plugin, { active: true, epoch: 0, markRevision: 0, device: { seen: {}, titles: {} }, saveDevice() {}, changed() { plugin.markRevision++; }, refresh: async () => {}, account: { login },
    app: { vault: { getAbstractFileByPath: () => null }, plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} } }, provider: () => api, current: () => true, store: () => store, allowed: () => true });
  const { digest } = sandbox.require(core("markdown.js"));
  return { plugin, api, store, digest, login };
}

test("QA's round-2 review of page #p7io0i: the archive mark carried over from round 1 holds round 1's end, older than the round's request, so the to-do is open and unread; a mark made in round 2 hides it", () => {
  const member = device("yhyfhgs"), id = member.digest(JSON.stringify(["yhyfhgs", "page", "Human/Plan.md", 2]));
  const row = { id, kind: "page", targetId: "Human/Plan.md", sourcePath: "Human/Plan.md", category: "page-review", round: 2, since: "2026-12-03T06:44:25.779Z", title: "Plan", reason: "Agent page waits for your review" };
  member.store.set(`a:${id}`, Date.parse("2026-12-01T19:42:07.854Z"), Date.parse("2026-12-03T06:45:34.055Z"));
  const listed = member.plugin.todoList([row], member.api, "yhyfhgs", Date.parse("2026-12-03T20:00:00.000Z"));
  assert.deepEqual([listed.open.map(item => item.id), listed.archived.map(item => item.id)], [[id], []]);
  assert.equal(member.plugin.todoRead(id, "yhyfhgs"), false);
  assert.equal(member.store.get(`a:${id}`), Date.parse("2026-12-01T19:42:07.854Z"), "the old mark stays in the store");
  member.store.set(`a:${id}`, Date.parse("2026-12-03T07:00:00.000Z"));
  assert.equal(member.plugin.archivedAt(row, member.store, { api: member.api, actor: "yhyfhgs" }), Date.parse("2026-12-03T07:00:00.000Z"));
});

test("a task to-do that started again: archive, subject archive and read marks made before its start do not apply; archiving or reading it again holds, even on a device whose clock runs behind the start", () => {
  const member = device("bob"), now = Date.now(), start = now + 60000;
  const row = { id: "b".repeat(64), kind: "task", targetId: "t-1", category: "assignment", title: "Plan", reason: "Assigned to you", since: new Date(start).toISOString() };
  const subject = member.digest(JSON.stringify(["task", "t-1", "assignment"]));
  member.store.set(`a:${row.id}`, start - HOUR, start - HOUR);
  member.store.set(`as:${subject}`, start - HOUR, start - HOUR);
  member.store.set(`t:${row.id}`, 1, start - HOUR);
  const listed = member.plugin.todoList([row], member.api, "bob", now);
  assert.deepEqual([listed.open.map(item => item.id), listed.archived.length], [[row.id], 0]);
  assert.equal(member.plugin.todoRead(row.id, "bob"), false);
  member.plugin.markTodos([row.id], true, { actor: "bob" });
  assert.equal(member.plugin.todoRead(row.id, "bob"), true);
  member.plugin.archiveTodos([row.id], [row], "bob");
  assert.equal(member.plugin.archivedAt(row, member.store), start);
  assert.equal(member.store.get(`as:${subject}`), start);
});

test("a decision to-do whose vote started again is open although its subject was archived in the earlier vote; without a start every mark applies as before", () => {
  const member = device("alice"), start = Date.parse("2026-12-02T10:00:00.000Z");
  const row = { id: "c".repeat(64), kind: "decision", targetId: "d-1", category: "vote", title: "Vote", reason: "Waiting for your vote", since: new Date(start).toISOString() };
  const subject = member.digest(JSON.stringify(["decision", "d-1", "vote"]));
  member.store.set(`as:${subject}`, start - 7 * 24 * HOUR, start - 7 * 24 * HOUR);
  assert.equal(member.plugin.archivedAt(row, member.store), undefined);
  const { since, ...plain } = row;
  assert.equal(since, row.since);
  assert.equal(member.plugin.archivedAt(plain, member.store), start - 7 * 24 * HOUR);
  member.store.set(`t:${row.id}`, 1, start - HOUR);
  member.plugin.noteSince([plain]);
  assert.equal(member.plugin.todoRead(row.id, "alice"), true);
});

test("an archived to-do of a page that moved stays archived while Orbit does not know yet where the page is, and goes when the page is gone", () => {
  const member = device("alice"), { plugin, api, store } = member, now = Date.now(), files = new Set(["Plan.md"]);
  const row = { id: "d".repeat(64), kind: "page", targetId: "Plan.md", sourcePath: "Plan.md", category: "page-review", title: "Plan", reason: "Waits for your review" };
  plugin.app.vault.getAbstractFileByPath = path => (files.has(path) ? { path } : null);
  plugin.todoList([row], api, "alice", now);
  store.set(`a:${row.id}`, now, now);
  files.clear();
  files.add("Work/Plan.md");
  let isRead = false;
  Object.assign(api.moves, { ready: () => isRead, resolve: path => (files.has(path) ? path : isRead && files.has("Work/Plan.md") ? "Work/Plan.md" : null) });
  const listed = at => { plugin.markRevision++; return plugin.todoList([], api, "alice", now + at).archived.map(item => item.targetId); };
  const marks = () => [`s:${row.id}`, `a:${row.id}`].map(key => store.get(key) !== undefined);
  listed(1);
  assert.deepEqual(marks(), [true, true]);
  isRead = true;
  assert.deepEqual([listed(2), marks()], [["Work/Plan.md"], [true, true]]);
  files.clear();
  assert.deepEqual([listed(3), marks()], [[], [false, false]]);
});
