"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Journal, newId, loginFromEmail, validLogin, safeNotePath, parseDecisionBlock, tallyDecision, ROOT } = require("../core");

class MemoryAdapter {
  constructor(files = new Map()) { this.files = new Map(files); this.dirs = new Set(this.files.size ? [".orbit-collab", ROOT] : []); }
  async exists(p) { return this.files.has(p) || this.dirs.has(p); }
  async list(p) { return { files: [...this.files.keys()].filter(f => f.startsWith(p + "/")), folders: [] }; }
  async mkdir(p) { this.dirs.add(p); }
  async read(p) { if (!this.files.has(p)) throw new Error("Missing file"); return this.files.get(p); }
  async write(p, text) { this.files.set(p, text); }
  async stat(p) { return { size: Buffer.byteLength(await this.read(p)) }; }
}
function setup(files) {
  let actor = "alice";
  const adapter = new MemoryAdapter(files);
  const journal = new Journal({ adapter, actor: () => actor });
  return { adapter, journal, as: value => { actor = value; } };
}
function task(extra = {}) { return { title: "Ship feature", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1024, archived: false, ...extra }; }
function decision(extra = {}) { return { title: "Which plan?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: true, eligible: [], quorum: 2, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...extra }; }
function ballot(id, extra = {}) { return { decisionId: id, choices: ["a"], otherText: "", withdrawn: false, ...extra }; }
async function merge(target, ...sources) {
  for (const source of sources) for (const [key, value] of source.adapter.files) target.adapter.files.set(key, value);
  target.adapter.dirs.add(ROOT); target.adapter.dirs.add(".orbit-collab");
  await target.journal.refresh();
}
function eventFor(adapter, predicate) { return [...adapter.files].map(([p, body]) => [p, JSON.parse(body)]).find(([, value]) => predicate(value)); }

test("noreply identity is canonical and does not use display names or arbitrary mail", () => {
  assert.equal(loginFromEmail("123+Alice@users.noreply.github.com\n"), "alice");
  assert.equal(loginFromEmail("alice@users.noreply.github.com"), "alice");
  for (const value of ["alice@example.com", "Alice <alice@users.noreply.github.com>", "-a@users.noreply.github.com", "a--b@users.noreply.github.com", "", null]) assert.equal(loginFromEmail(value), null);
  assert.equal(validLogin("alice-bob"), true); assert.equal(validLogin("Alice"), false);
});
test("path and block validation rejects traversal, hidden/private/archive and extra fields", () => {
  assert.equal(safeNotePath("项目/Idea.md"), true);
  for (const p of ["../Idea.md", "/Idea.md", "C:/Idea.md", "private/foo.md", "Archive/foo.md", "私有/foo.md", ".secret/foo.md", "A/../B.md", "a\\b.md", "note.md#x", "a//b.md", " a.md"]) assert.equal(safeNotePath(p), false, p);
  const id = newId(); assert.deepEqual(parseDecisionBlock(JSON.stringify({ id })), { id });
  for (const block of [JSON.stringify({ id, title: "untrusted" }), "{}", '{"id":"../../a"}', "<script>", "x".repeat(1025)]) assert.throws(() => parseDecisionBlock(block));
});
test("empty refresh is read-only and creates no directories", async () => {
  const { adapter, journal } = setup(); await journal.refresh(); assert.equal(adapter.dirs.size, 0); assert.deepEqual(journal.list("task"), []);
});
test("task lifecycle writes immutable events and defensive snapshots", async () => {
  const { journal, adapter } = setup(); const id = newId();
  const first = await journal.mutate("task", id, task()); const initial = [...adapter.files];
  await journal.mutate("task", id, { status: "done" });
  assert.equal(journal.get("task", id).values.status, "done"); assert.equal(adapter.files.size, 2);
  assert.equal(adapter.files.get(initial[0][0]), initial[0][1]);
  assert.throws(() => { first.values.title = "tampered"; }, TypeError); assert.equal(journal.get("task", id).values.title, "Ship feature");
  assert.equal(journal.get("task", id), journal.list("task")[0]);
});
test("serialized writes preserve both independent changes", async () => {
  const { journal } = setup(); const id = newId(); await journal.mutate("task", id, task());
  await Promise.all([journal.mutate("task", id, { priority: "high" }), journal.mutate("task", id, { assignee: "bob" })]);
  assert.equal(journal.get("task", id).values.priority, "high"); assert.equal(journal.get("task", id).values.assignee, "bob"); assert.equal(journal.get("task", id).history.length, 3);
});
test("expected heads reject stale operations without overwriting", async () => {
  const { journal, adapter } = setup(); const id = newId(); const first = await journal.mutate("task", id, task());
  await journal.mutate("task", id, { title: "New title" });
  await assert.rejects(journal.mutate("task", id, { title: "Stale title" }, { expectedHeads: first.heads }), /changed during/);
  assert.equal(adapter.files.size, 2);
});
test("offline independent fields merge regardless of event timestamps and file order", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("task", id, task());
  const b = setup(a.adapter.files); b.as("bob");
  await a.journal.mutate("task", id, { priority: "urgent" }); await b.journal.mutate("task", id, { assignee: "bob" });
  await merge(a, b); const record = a.journal.get("task", id);
  assert.equal(record.values.priority, "urgent"); assert.equal(record.values.assignee, "bob"); assert.deepEqual(record.conflicts, {}); assert.equal(record.heads.length, 2);
});
test("conflicting same-field edits are explicit and resolve retains all history", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("task", id, task()); const b = setup(a.adapter.files); b.as("bob");
  await a.journal.mutate("task", id, { status: "done" }); await b.journal.mutate("task", id, { status: "in-review" });
  await merge(a, b); assert.equal(a.journal.get("task", id).conflicts.status.length, 2);
  await assert.rejects(a.journal.mutate("task", id, { status: "done" }), /explicitly resolve/);
  await assert.rejects(a.journal.mutate("task", id, { priority: "high" }, { resolve: true }), /explicitly resolve/);
  const result = await a.journal.mutate("task", id, { status: "in-review" }, { resolve: true });
  assert.equal(result.values.status, "in-review"); assert.deepEqual(result.conflicts, {}); assert.equal(result.history.length, 4);
});
test("identical concurrent values converge without artificial conflicts", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("task", id, task()); const b = setup(a.adapter.files);
  await a.journal.mutate("task", id, { status: "done" }); await b.journal.mutate("task", id, { status: "done" }); await merge(a, b);
  assert.deepEqual(a.journal.get("task", id).conflicts, {});
});
test("ballots are unique per actor and Other is editable only by its author", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision());
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["other"], otherText: "My alternative" }));
  a.as("bob"); await assert.rejects(a.journal.mutate("ballot", `${id}--alice`, { otherText: "Overwrite" }), /own record/);
  await a.journal.mutate("ballot", `${id}--bob`, ballot(id));
  let tally = tallyDecision(a.journal.get("decision", id), a.journal.list("ballot"));
  assert.equal(tally.voters, 2); assert.equal(tally.counts.other, 1); assert.equal(tally.quorumMet, true);
  a.as("alice"); await a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["other"], otherText: "Revised alternative" }));
  tally = tallyDecision(a.journal.get("decision", id), a.journal.list("ballot"));
  assert.equal(tally.voters, 2); assert.equal(tally.ballots[0].otherText, "Revised alternative");
});
test("ballot validation enforces eligibility, choices, Other, and withdrawal", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision({ eligible: ["alice"] }));
  for (const change of [{ choices: [] }, { choices: ["a", "b"] }, { choices: ["other"], otherText: "  " }, { choices: ["no-such"] }, { otherText: "orphan text" }]) await assert.rejects(a.journal.mutate("ballot", `${id}--alice`, ballot(id, change)));
  a.as("bob"); await assert.rejects(a.journal.mutate("ballot", `${id}--bob`, ballot(id)), /not eligible/);
  a.as("alice"); await a.journal.mutate("ballot", `${id}--alice`, ballot(id));
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: [], otherText: "", withdrawn: true }));
  const tally = tallyDecision(a.journal.get("decision", id), a.journal.list("ballot"));
  assert.equal(tally.voters, 0); assert.equal(tally.excluded, 1);
});
test("multiple choice counts selections but quorum counts people", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision({ mode: "multiple" }));
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["a", "b", "other"], otherText: "A third route" }));
  const tally = tallyDecision(a.journal.get("decision", id), a.journal.list("ballot"));
  assert.deepEqual(tally.counts, { a: 1, b: 1, other: 1 }); assert.equal(tally.voters, 1); assert.equal(tally.quorumMet, false);
});
test("same actor offline ballot conflicts are excluded then resolved", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision());
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id)); const b = setup(a.adapter.files);
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["b"] }));
  await b.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["other"], otherText: "Alternative" }));
  await merge(a, b); let tally = tallyDecision(a.journal.get("decision", id), a.journal.list("ballot"));
  assert.equal(tally.voters, 0); assert.equal(tally.excluded, 1);
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["b"] }), { resolve: true });
  tally = tallyDecision(a.journal.get("decision", id), a.journal.list("ballot")); assert.equal(tally.counts.b, 1);
});
test("deadline stops writes; close/outcome restricted to owner; definitions immutable", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision());
  a.as("bob"); await assert.rejects(a.journal.mutate("decision", id, { status: "closed" }), /own record/);
  a.as("alice"); await assert.rejects(a.journal.mutate("decision", id, { title: "New question" }), /not switched on/);
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id));
  await a.journal.mutate("decision", id, { status: "closed", outcome: "b", rationale: "Owner decision, not automatic majority" });
  await assert.rejects(a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["b"] })), /closed/);
  assert.equal(tallyDecision(a.journal.get("decision", id), a.journal.list("ballot")).counts.a, 1);
  await a.journal.mutate("decision", id, { status: "open" });
  const expired = newId(); await a.journal.mutate("decision", expired, decision({ closesAt: "2000-01-01T00:00:00.000Z" }));
  await assert.rejects(a.journal.mutate("ballot", `${expired}--alice`, ballot(expired)), /deadline/);
});
test("comments, member cards and shared views are owner-scoped", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("task", id, task());
  const comment = newId(); await a.journal.mutate("comment", comment, { taskId: id, text: "Discuss", deleted: false });
  await a.journal.mutate("member", "alice", { label: "alice" });
  const view = newId(); await a.journal.mutate("view", view, { name: "My tasks", filters: { assignee: "@me" }, groupBy: "status", sortBy: "rank" });
  a.as("bob"); for (const [kind, key, patch] of [["comment", comment, { text: "overwrite" }], ["member", "alice", { label: "bob" }], ["view", view, { name: "overwrite" }]]) await assert.rejects(a.journal.mutate(kind, key, patch), /own record/);
  await a.journal.mutate("task", id, { assignee: "bob" });
});
test("task links require known targets, reject self and dependency cycles", async () => {
  const a = setup(); const first = newId(), second = newId();
  await assert.rejects(a.journal.mutate("task", first, task({ blockedBy: [first] })), /itself/);
  await assert.rejects(a.journal.mutate("task", first, task({ blockedBy: [second] })), /missing/);
  await a.journal.mutate("task", first, task()); await a.journal.mutate("task", second, task({ blockedBy: [first] }));
  await assert.rejects(a.journal.mutate("task", first, { blockedBy: [second] }), /cycle/);
});
test("unknown fields/prototype keys, invalid shapes and anonymous writes fail closed", async () => {
  const a = setup(); const id = newId();
  for (const patch of [task({ status: "arbitrary" }), task({ rank: Infinity }), task({ due: "2026-02-31" }), task({ extra: true }), task({ owner: "bob" }), JSON.parse('{"__proto__":{}}')]) await assert.rejects(a.journal.mutate("task", id, patch));
  a.as(null); await assert.rejects(a.journal.mutate("task", id, task()), /identity/); assert.equal(a.adapter.files.size, 0);
});
test("a corrupt or Git conflict event file is held and listed, every other record stays writable, and its original is preserved", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("task", id, task());
  const bad = `${ROOT}/${newId()}.json`; a.adapter.files.set(bad, '<<<<<<< HEAD\n{}\n=======\n');
  await a.journal.refresh(); assert.deepEqual(a.journal.errors(), []);
  assert.deepEqual(a.journal.held().files.map(entry => [entry.path, entry.kind]), [[bad, "invalid"]]);
  assert.equal(a.journal.get("task", id).values.title, "Ship feature");
  await a.journal.mutate("task", id, { status: "done" }); assert.equal(a.journal.get("task", id).values.status, "done");
  assert.equal(a.adapter.files.get(bad), '<<<<<<< HEAD\n{}\n=======\n');
  a.adapter.files.delete(bad); await a.journal.refresh(); assert.deepEqual(a.journal.held().files, []);
});
test("missing parents and changed owners cannot become valid history: the record is held and refuses writes, the store stays readable", async () => {
  for (const mutate of [event => { event.parents = [newId()]; }, event => { event.patch.owner = "bob"; }]) {
    const a = setup(); const id = newId(), other = newId(); await a.journal.mutate("task", id, task()); await a.journal.mutate("task", other, task());
    const [p, event] = eventFor(a.adapter, value => value.entityId === id); mutate(event); a.adapter.files.set(p, JSON.stringify(event));
    await a.journal.refresh(); assert.deepEqual(a.journal.errors(), []);
    assert.equal(a.journal.get("task", id), null); assert.equal(a.journal.heldRecord("task", id).hold, "projection");
    await assert.rejects(a.journal.mutate("task", id, { status: "done" }), /cannot be changed on this device/);
    await a.journal.mutate("task", other, { status: "done" }); assert.equal(a.journal.get("task", other).values.status, "done");
  }
});

test("a newer build's event that is the only trace of its task is listed as newer and holds nothing (REV-2b), and the store stays readable and writable", async () => {
  const a = setup(); const id = newId(), other = newId(); await a.journal.mutate("task", id, task()); await a.journal.mutate("task", other, task());
  const [p, event] = eventFor(a.adapter, value => value.entityId === id); event.schema = 99; a.adapter.files.set(p, JSON.stringify(event));
  await a.journal.refresh(); assert.deepEqual(a.journal.errors(), []);
  assert.equal(a.journal.get("task", id), null);
  assert.equal(a.journal.heldRecord("task", id), null);
  assert.deepEqual(a.journal.held().files.map(entry => [entry.path, entry.kind]), [[p, "newer"]]);
  await a.journal.mutate("task", other, { status: "done" }); assert.equal(a.journal.get("task", other).values.status, "done");
});
test("tampered foreign-owner ballot events are rejected on replay", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision()); await a.journal.mutate("ballot", `${id}--alice`, ballot(id));
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["b"] }));
  const [p, event] = eventFor(a.adapter, event => event.entity === "ballot" && event.parents.length);
  event.actor = "bob"; a.adapter.files.set(p, JSON.stringify(event)); await a.journal.refresh();
  assert.equal(a.journal.get("ballot", `${id}--alice`), null); assert.match(a.journal.heldRecord("ballot", `${id}--alice`).reason, /owner/);
  assert.ok(a.journal.get("decision", id));
});
test("fresh replicas reconstruct identical data with no local settings", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("task", id, task()); await a.journal.mutate("task", id, { assignee: "bob" });
  const b = setup(new Map([...a.adapter.files].reverse())); b.as("bob"); await b.journal.refresh();
  assert.deepEqual(b.journal.get("task", id), a.journal.get("task", id));
  assert.equal([...a.adapter.files].every(([p, v]) => p.startsWith(ROOT) && !v.includes("noreply") && !v.includes("/Users/")), true);
});
test("concurrent initial ballots and member cards merge without journal-wide failure", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision());
  const b = setup(a.adapter.files);
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id));
  await b.journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["b"] }));
  await a.journal.mutate("member", "alice", { label: "Alice" });
  await b.journal.mutate("member", "alice", { label: "alice" });
  await merge(a, b);
  assert.deepEqual(a.journal.errors(), []);
  assert.equal(a.journal.get("ballot", `${id}--alice`).conflicts.choices.length, 2);
  assert.equal(a.journal.get("member", "alice").conflicts.label.length, 2);
  await a.journal.mutate("member", "alice", { label: "alice" }, { resolve: true });
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id), { resolve: true });
  assert.equal(tallyDecision(a.journal.get("decision", id), a.journal.list("ballot")).voters, 1);
});
test("identical concurrent initial ballots converge", async () => {
  const a = setup(); const id = newId(); await a.journal.mutate("decision", id, decision()); const b = setup(a.adapter.files);
  await a.journal.mutate("ballot", `${id}--alice`, ballot(id)); await b.journal.mutate("ballot", `${id}--alice`, ballot(id));
  await merge(a, b); assert.deepEqual(a.journal.get("ballot", `${id}--alice`).conflicts, {});
  assert.equal(tallyDecision(a.journal.get("decision", id), a.journal.list("ballot")).voters, 1);
});
test("at journal capacity reads work and the next append writes nothing", async () => {
  const limit = 100, a = setup(); a.adapter.dirs.add(ROOT); a.journal = new Journal({ adapter: a.adapter, actor: () => "alice", limits: { activeEvents: limit } });
  for (let i = 0; i < limit; i++) {
    const id = newId(), actor = `user${i}`;
    a.adapter.files.set(`${ROOT}/${id}.json`, JSON.stringify({ schema: 1, id, entity: "member", entityId: actor,
      actor, at: "2026-01-01T00:00:00.000Z", parents: [], patch: { owner: actor, label: actor } }));
  }
  a.adapter.files.set(`${ROOT}/.DS_Store`, "ignored");
  await a.journal.refresh(); assert.equal(a.journal.list("member").length, limit);
  await assert.rejects(a.journal.mutate("member", "alice", { label: "alice" }), /50,000 active entries/);
  assert.equal(a.adapter.files.size, limit + 1); await a.journal.refresh(); assert.deepEqual(a.journal.errors(), []);
});
