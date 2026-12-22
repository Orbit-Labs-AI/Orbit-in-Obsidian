"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Journal } = require("../../orbit-core/collab/journal");
const { newId } = require("../../orbit-core/runtime/ids");
const ROOT = require("../../orbit-core/collab/core-constants").ROOT_OF();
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

const layout = require("../../orbit-core/collab/store-layout");

function storeVault() {
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const files = new Map(), stats = new Map(), folders = new Set(), calls = { list: 0 };
  let tick = 1;
  const put = (path, text) => { files.set(path, text); stats.set(path, { size: Buffer.byteLength(text, "utf8"), mtime: ++tick }); };
  const adapter = {
    async exists(path) { return files.has(path) || folders.has(path) || [...files.keys()].some(key => key.startsWith(`${path}/`)); },
    async stat(path) { return stats.get(path) || null; },
    async read(path) { if (!files.has(path)) throw Object.assign(new Error(`ENOENT ${path}`), { code: "ENOENT" }); return files.get(path); },
    async write(path, text) { put(path, text); },
    async mkdir(path) { folders.add(path); },
    async remove(path) { files.delete(path); stats.delete(path); },
    async rename(from, to) { const text = files.get(from); files.delete(from); stats.delete(from); put(to, text); },
    async list(path) {
      calls.list++;
      const prefix = `${path}/`, out = [], below = new Set();
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        if (rest.includes("/")) below.add(`${prefix}${rest.split("/")[0]}`); else out.push(key);
      }
      return { files: out, folders: [...below] };
    },
  };
  return { files, put, adapter, calls };
}

const view = journal => JSON.parse(JSON.stringify(["task", "decision", "ballot", "comment", "member"].map(kind => journal.list(kind).sort((a, b) => a.id.localeCompare(b.id)))));
const event = (fields) => ({ schema: 1, id: newId(), parents: [], ...fields });
const text = value => `${JSON.stringify(value, null, 2)}\n`;

async function offlineReplies(t, separate = false) {
  t.after(() => layout.setLayout(1));
  const local = storeVault(), away = storeVault();
  const open = (store, actor) => {
    const journal = new Journal({ adapter: store.adapter, actor: () => actor, storeEvents: true, checkIgnore: async () => false });
    t.after(() => journal.dispose());
    return journal;
  };
  const alice = open(local, "alice"), id = newId(), taskId = newId(), root = newId(), reply = newId(), child = newId();
  const post = parentId => comment("", { decisionId: id, parentId, text: "Discuss" });
  const d = await alice.mutate("decision", id, decision());
  await alice.mutate("task", taskId, task({ decisionId: id }));
  const c = await alice.mutate("comment", root, post(""));
  for (const [path, body] of local.files) away.put(path, body);
  const bob = open(away, "bob");
  await bob.refresh();
  if (separate) await alice.purge("comment", root, { expectedHeads: c.heads });
  await alice.purge("decision", id, { expectedHeads: d.heads });
  const receipts = alice.receiptList(), receipt = kind => receipts.find(r => r.entities[0].kind === kind).id;
  await bob.mutate("ballot", `${id}--bob`, { decisionId: id, choices: ["yes"], otherText: "", withdrawn: false }, { expectedHeads: [] });
  await bob.mutate("comment", reply, post(root));
  await bob.mutate("comment", child, post(reply));
  await bob.mutate("reaction", `${child}--bob`, { commentId: child, value: "like" }, { expectedHeads: [] });
  const late = [...away.files].filter(([path]) => !local.files.has(path));
  for (const [path, body] of late.reverse()) local.put(path, body);
  const paths = late.map(([path]) => path);
  alice.storeChanged(paths);
  await alice.refresh({ paths });
  return { alice, local, late, id, taskId, child, receipt, restart: () => open(local, "alice") };
}

test("deletion hides an offline vote, replies and reactions on pull and restart; restoring brings all of them back", async t => {
  const { alice, local, late, id, taskId, child, receipt, restart } = await offlineReplies(t);
  const counts = journal => ["decision", "ballot", "comment", "reaction"].map(kind => journal.list(kind).length);
  const check = journal => {
    assert.deepEqual(counts(journal), [0, 0, 0, 0]);
    assert.equal(journal.decisionBallots(id).length, 0);
    assert.equal(journal.hidden("reaction", `${child}--bob`)?.receipt, receipt("decision"));
    assert.equal(journal.hiddenRecord("comment", child)?.values.text, "Discuss");
    assert.equal(journal.get("task", taskId)?.values.decisionId, id);
    assert.equal(journal.receiptList()[0].entities.length, 2);
  };
  check(alice);
  await assert.rejects(alice.mutate("comment", child, { text: "edit" }), /deleted/);
  assert.equal((await alice.compact({ now: Date.now() + 30 * 86400000, force: true })).topics, 1);
  for (const [path, body] of late) assert.equal(local.files.get(path), body);
  const fresh = restart();
  await fresh.refresh();
  await fresh.thaw({ hidden: true });
  check(fresh);
  await fresh.restore(receipt("decision"));
  assert.deepEqual(counts(fresh), [1, 1, 3, 1]);
  for (const [path, body] of late) assert.equal(local.files.get(path), body);
});

test("restoring a decision leaves its separately deleted thread and all late descendants hidden", async t => {
  const { alice, receipt, child } = await offlineReplies(t, true);
  await alice.restore(receipt("decision"));
  assert.equal(alice.list("ballot").length, 1);
  assert.equal(alice.list("comment").length, 0);
  assert.equal(alice.hidden("reaction", `${child}--bob`)?.receipt, receipt("comment"));
  await alice.restore(receipt("comment"));
  assert.equal(alice.list("comment").length, 3);
  assert.equal(alice.list("reaction").length, 1);
});

test("every place the installed build writes reads the same through named paths as through a full listing", async (t) => {
  t.after(() => layout.setLayout(1));
  const store = storeVault();
  const settled = [];
  for (let index = 0; index < 3; index++) {
    const id = newId(), created = event({ entity: "decision", entityId: id, actor: "bob", at: `2026-09-0${index + 1}T10:00:00.000Z`, patch: { owner: "bob", ...decision({ eligible: [] }) } });
    const closed = event({ entity: "decision", entityId: id, actor: "bob", at: `2026-09-0${index + 1}T11:00:00.000Z`, parents: [created.id], patch: { status: "closed", outcome: "yes" } });
    for (const item of [created, closed]) store.put(`Collaboration/log/events/2026-09/${item.id}.json`, text(item));
    settled.push(id);
  }
  const packer = new Journal({ adapter: store.adapter, actor: () => "alice", checkIgnore: async () => false });
  assert.equal((await packer.compact({ now: Date.UTC(2026, 10, 20) })).topics, 3);
  const taskId = newId(), decisionId = newId(), commentId = newId(), hiddenId = newId();
  const taskCreated = event({ entity: "task", entityId: taskId, actor: "alice", at: "2026-10-02T10:00:00.000Z", patch: { owner: "alice", ...task() } });
  const onBehalf = event({ entity: "task", entityId: taskId, actor: "alice", at: "2026-10-03T10:00:00.000Z", parents: [taskCreated.id], patch: { editors: ["bob"] } });
  const open = event({ entity: "decision", entityId: decisionId, actor: "alice", at: "2026-10-04T10:00:00.000Z", patch: { owner: "alice", ...decision() } });
  const ballot = event({ entity: "ballot", entityId: `${decisionId}--bob`, actor: "bob", at: "2026-10-05T10:00:00.000Z", patch: { owner: "bob", decisionId, choices: ["yes"], otherText: "", withdrawn: false } });
  const reply = event({ entity: "comment", entityId: commentId, actor: "bob", at: "2026-10-06T10:00:00.000Z", patch: { owner: "bob", ...comment(taskId) } });
  const hidden = event({ entity: "comment", entityId: hiddenId, actor: "bob", at: "2026-10-07T10:00:00.000Z", patch: { owner: "bob", ...comment(taskId) } });
  const member = event({ entity: "member", entityId: "bob", actor: "bob", at: "2026-10-08T10:00:00.000Z", patch: { owner: "bob", label: "Bob" } });
  const named = [];
  const place = (path, value) => { store.put(path, text(value)); named.push(path); };
  for (const item of [taskCreated, onBehalf, open, ballot, reply, hidden]) place(`Collaboration/log/events/2026-10/${item.id}.json`, item);
  place(`.orbit-collab/events/${member.id}.json`, member);
  place(`Collaboration/log/admin/2026-10/${onBehalf.id}.json`, { schema: 1, event: onBehalf.id, entity: "task", entityId: taskId, admin: "carol", owner: "alice", at: onBehalf.at });
  const receiptId = newId(), archivedId = newId();
  place(`Collaboration/log/purged/${receiptId}.json`, { schema: 1, id: receiptId, actor: "bob", at: "2026-10-09T10:00:00.000Z", entities: [["comment", hiddenId]] });
  place(`Collaboration/log/flags/${archivedId}.json`, { schema: 1, id: archivedId, actor: "alice", at: "2026-10-10T10:00:00.000Z", flag: "archived", entities: [["decision", decisionId]] });
  for (const path of store.files.keys()) if (path.includes("/log/packs/")) named.push(path);
  const options = { adapter: store.adapter, actor: () => "alice", isAdmin: login => login === "carol" };
  const listed = new Journal(options);
  await listed.refresh();
  const empty = storeVault();
  const pathsOnly = new Journal({ ...options, adapter: empty.adapter });
  await pathsOnly.refresh();
  for (const path of named) empty.put(path, store.files.get(path));
  empty.calls.list = 0;
  await pathsOnly.refresh({ paths: named });
  assert.equal(empty.calls.list, 0);
  assert.deepEqual(view(pathsOnly), view(listed));
  assert.equal(listed.get("task", taskId).history.find(item => item.id === onBehalf.id).by, "carol");
  assert.equal(pathsOnly.get("task", taskId).history.find(item => item.id === onBehalf.id).by, "carol");
  assert.equal(pathsOnly.archived("decision", decisionId).flag, archivedId);
  assert.equal(pathsOnly.hidden("comment", hiddenId).receipt, receiptId);
  assert.equal(pathsOnly.get("member", "bob").values.label, "Bob");
  assert.deepEqual(settled.map(id => pathsOnly.isCold("decision", id)), [true, true, true]);
  assert.deepEqual(pathsOnly.coldTopics({ kind: "decision" }), listed.coldTopics({ kind: "decision" }));
});
