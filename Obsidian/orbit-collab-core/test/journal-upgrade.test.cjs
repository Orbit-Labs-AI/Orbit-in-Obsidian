"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Journal, newId, ROOT } = require("../core");
function fixture(externalTask = () => null) {
  let actor = "alice";
  const files = new Map(), folders = new Set();
  const adapter = {
    async exists(path) { return files.has(path) || folders.has(path); },
    async mkdir(path) { folders.add(path); },
    async list(path) { return { files: [...files.keys()].filter(key => key.startsWith(`${path}/`)), folders: [] }; },
    async read(path) { return files.get(path); }, async write(path, text) { files.set(path, text); },
  };
  return { journal: new Journal({ adapter, actor: () => actor, externalTask }), files, adapter, as(value) { actor = value; } };
}
const task = extra => ({ title: "Review", description: "", status: "todo", assignee: "bob", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false, ...extra });
const decision = extra => ({ title: "Which?", options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], mode: "single", allowOther: false, eligible: ["bob"], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...extra });
const comment = (taskId, extra) => ({ taskId, text: "**Review** $x^2$", deleted: false, ...extra });

test("old journal bytes remain valid while optional fields receive read-time defaults", async () => {
  const f = fixture(), id = newId(), c = newId();
  await f.journal.mutate("task", id, task());
  await f.journal.mutate("comment", c, comment(id));
  await f.journal.mutate("member", "alice", { label: "Alice" });
  const before = [...f.files]; await f.journal.refresh();
  assert.deepEqual([...f.files], before);
  assert.equal(f.journal.get("task", id).values.permission, "team");
  assert.equal(f.journal.get("comment", c).values.parentId, "");
  assert.deepEqual(f.journal.get("member", "alice").values.aliases, []);
  await f.journal.mutate("comment", c, { decisionId: "", parentId: "", text: "Updated" });
  for (const [path, body] of before) assert.equal(f.files.get(path), body);
});

test("task permissions distinguish team, participants and owner and protect permission changes", async () => {
  const f = fixture(), id = newId(); await f.journal.mutate("task", id, task({ permission: "participants" }));
  f.as("bob"); await f.journal.mutate("task", id, { status: "in-progress" });
  await assert.rejects(f.journal.mutate("task", id, { permission: "team" }), /Only the owner/);
  f.as("charlie"); await assert.rejects(f.journal.mutate("task", id, { status: "done" }), /permission/);
  f.as("alice"); await f.journal.mutate("task", id, { permission: "owner" });
  f.as("bob"); await assert.rejects(f.journal.mutate("comment", newId(), comment(id)), /permission/);
  f.as("alice"); await f.journal.mutate("task", id, { permission: "team" });
  f.as("charlie"); await f.journal.mutate("task", id, { status: "done" });
});

test("decision priority and discussion permissions are mutable only by owner, not definitions", async () => {
  const f = fixture(), id = newId(); await f.journal.mutate("decision", id, decision());
  await f.journal.mutate("decision", id, { priority: "urgent", permission: "participants" });
  f.as("bob"); await assert.rejects(f.journal.mutate("decision", id, { priority: "low" }), /own record/);
  await f.journal.mutate("comment", newId(), comment("", { decisionId: id, parentId: "" }));
  f.as("charlie"); await assert.rejects(f.journal.mutate("comment", newId(), comment("", { decisionId: id })), /permission/);
  f.as("alice"); await assert.rejects(f.journal.mutate("decision", id, { title: "Changed question" }), /not switched on/);
});

test("nested replies keep one immutable topic and parent, with owner-only comment edits", async () => {
  const f = fixture(), tid = newId(), did = newId(), parent = newId(), child = newId();
  await f.journal.mutate("task", tid, task()); await f.journal.mutate("decision", did, decision());
  await f.journal.mutate("comment", parent, comment(tid));
  f.as("bob"); await f.journal.mutate("comment", child, comment(tid, { parentId: parent, decisionId: "" }));
  await assert.rejects(f.journal.mutate("comment", newId(), comment("", { decisionId: did, parentId: parent })), /same topic/);
  await assert.rejects(f.journal.mutate("comment", child, { parentId: "" }), /immutable/);
  await assert.rejects(f.journal.mutate("comment", child, { taskId: "", decisionId: did }), /immutable/);
  await assert.rejects(f.journal.mutate("comment", newId(), comment(tid, { decisionId: did })), /exactly one/);
  await assert.rejects(f.journal.mutate("comment", newId(), comment(tid, { parentId: newId() })), /missing/);
  const cycle = newId(); await assert.rejects(f.journal.mutate("comment", cycle, comment(tid, { parentId: cycle })), /cycle/);
  f.as("alice"); await assert.rejects(f.journal.mutate("comment", child, { text: "Not mine" }), /own record/);
  await f.journal.mutate("comment", parent, { deleted: true });
  assert.equal(f.journal.get("comment", child).values.parentId, parent);
});

test("subtask parent cycles and missing parents are rejected without writing an event", async () => {
  const f = fixture(), first = newId(), second = newId();
  await f.journal.mutate("task", first, task()); await f.journal.mutate("task", second, task({ parentId: first }));
  const count = f.files.size;
  await assert.rejects(f.journal.mutate("task", first, { parentId: second }), /cycle/);
  await assert.rejects(f.journal.mutate("task", first, { parentId: newId() }), /missing/);
  assert.equal(f.files.size, count);
});

test("historical aliases retain identity and reject other members' login/alias collisions", async () => {
  const f = fixture(); await f.journal.mutate("member", "alice", { label: "艾丽", aliases: ["Alice"] });
  f.as("bob"); await assert.rejects(f.journal.mutate("member", "bob", { label: "Ａｌｉｃｅ" }), /another member/);
  await f.journal.mutate("member", "bob", { label: "Bobby" });
  f.as("alice"); await assert.rejects(f.journal.mutate("member", "alice", { label: "bob" }), /another member/);
  await f.journal.mutate("member", "alice", { label: "艾丽新名", aliases: ["Alice", "艾丽"] });
  assert.equal(f.journal.get("member", "alice").values.owner, "alice");
});

test("comment permission is rechecked against the live native topic immediately before append", async () => {
  const id = newId(), target = { id, values: { owner: "bob", permission: "team" }, conflicts: {} };
  const f = fixture(key => key === id ? target : null), exists = f.adapter.exists;
  f.adapter.exists = async path => { if (path.startsWith(`${ROOT}/`) && path.endsWith(".json")) target.values.permission = "owner"; return exists(path); };
  await assert.rejects(f.journal.mutate("comment", newId(), comment(id)), /permission/);
  assert.equal(f.files.size, 0);
});
