"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../core");
const { loadLocal } = require("./load.cjs");
const notices = [];
const host = { Plugin: class {}, PluginSettingTab: class {}, Modal: class { constructor(app) { this.app = app; } }, ItemView: class {}, MarkdownRenderChild: class {},
  EditorSuggest: class {}, FuzzySuggestModal: class {}, MarkdownView: class {}, TFile: class {}, Notice: class { constructor(message) { notices.push(message); } } };
function load(name, expose) {
  return loadLocal(path.join(__dirname, "../..", name, "src/plugin.js"), host, { append: `\nmodule.exports.test = { ${expose} };` });
}
const Board = load("orbit-board", "OrbitBoardView, matches, compareTasks, between, emptyFilters");
const Decisions = load("orbit-decisions", "...require('./dialog/shell'), ...require('./modals'), ...require('./blocks'), ...require('./vote-view')");
function fixture() {
  const files = new Map(), dirs = new Set();
  let actor = "alice";
  const adapter = {
    exists: async p => dirs.has(p) || files.has(p), mkdir: async p => { dirs.add(p); },
    list: async () => ({ files: [...files.keys()], folders: [] }), read: async p => files.get(p), write: async (p, value) => { files.set(p, value); },
  };
  const journal = new core.Journal({ adapter, actor: () => actor });
  const api = { version: 1, workspace: { version: 1 }, getActor: () => actor, refresh: () => journal.refresh(), get: (...args) => journal.get(...args),
    list: (...args) => journal.list(...args), errors: () => journal.errors(), mutate: (...args) => journal.mutate(...args) };
  return { journal, api, files, as: value => { actor = value; }, app: { plugins: { plugins: { "orbit-identity": { api } } } } };
}
function task() { return { title: "Build", description: "Ship", status: "todo", assignee: "alice", priority: "high", labels: ["design"],
  project: "Launch", cycle: "Sprint", due: "", note: "", decisionId: "", blockedBy: [], rank: 100, archived: false }; }
function decision() { return { title: "Choose", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: true,
  eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "" }; }
function viewWith(f) {
  const plugin = {
    readyProvider: async () => { await f.api.refresh(); return f.api; }, notify() {},
    snapshot: () => ({ tasks: f.api.list("task"), actor: f.api.getActor(), canWrite: true }),
  };
  return { view: new Board.test.OrbitBoardView({}, plugin), plugin };
}

test("board filters combine AND, symbolic Me, archived and conflict exclusion", () => {
  const record = { id: core.newId(), values: task(), conflicts: {} };
  const state = { filters: Board.test.emptyFilters() };
  state.filters.assignee = "@me"; assert.equal(Board.test.matches(record, state, "alice"), true);
  assert.equal(Board.test.matches(record, state, null), false);
  // Related to me (relevance.js): owners and editors are no relation while the task is assigned to someone else and
  // does not wait for the owner; an owner is related while it waits in review.
  const other = { id: core.newId(), values: { ...task(), assignee: "bob", owner: "alice", editors: ["alice"] }, conflicts: {} };
  assert.equal(Board.test.matches(other, state, "alice"), false);
  other.values.status = "in-review"; assert.equal(Board.test.matches(other, state, "alice"), true);
  state.filters.priority = "urgent"; assert.equal(Board.test.matches(record, state, "alice"), false);
  state.filters.priority = "high"; state.filters.query = "DESIGN"; assert.equal(Board.test.matches(record, state, "alice"), true);
  record.values.archived = true; assert.equal(Board.test.matches(record, state, "alice"), false);
  // Archived is a status: the status filter's Archived lists the archived tasks that were related.
  state.filters.status = "archived"; assert.equal(Board.test.matches(record, state, "alice"), true);
  record.conflicts.status = []; assert.equal(Board.test.matches(record, state, "alice"), false);
});
test("board rank gaps and priority ordering are deterministic", () => {
  assert.equal(Board.test.between({ values: { rank: 10 } }, { values: { rank: 20 } }), 15);
  assert.throws(() => Board.test.between({ values: { rank: 10 } }, { values: { rank: 10 } }), /no space/);
  const records = ["low", "urgent", "high"].map((priority, i) => ({ id: String(i), values: { priority, rank: 1 } }));
  assert.deepEqual(records.sort(Board.test.compareTasks("priority")).map(r => r.values.priority), ["urgent", "high", "low"]);
});
test("delayed-refresh reorder cannot reopen a newly completed task", async () => {
  const f = fixture(), id = core.newId(); const rendered = await f.api.mutate("task", id, task());
  const { view, plugin } = viewWith(f);
  plugin.readyProvider = async () => { await f.api.mutate("task", id, { status: "done" }); return f.api; };
  await assert.rejects(view.move(id, "todo", null, rendered.heads, true), /changed since/);
  assert.equal(f.api.get("task", id).values.status, "done"); assert.equal(f.files.size, 2);
});
test("rank-only action never changes assignment and explicit move uses revision guard", async () => {
  const f = fixture(), id = core.newId(); const rendered = await f.api.mutate("task", id, task());
  const { view } = viewWith(f); view.state.groupBy = "assignee";
  await assert.rejects(view.move(id, "bob", null, rendered.heads, true), /will not change/);
  await view.move(id, "bob", null, rendered.heads);
  assert.equal(f.api.get("task", id).values.assignee, "bob");
  await assert.rejects(view.move(id, "alice", null, rendered.heads), /changed since/);
});
test("decision preset builds immutable definitions with canonical eligibility", () => {
  const modal = new Decisions.test.CreateDecisionModal({ app: {} }, {}, "alice");
  for (const [name, value] of Object.entries({ optionsInput: "Yes\nNo", presetInput: "yesno", titleInput: "  Ready? ", eligibleInput: "@Alice, bob ALICE", quorumInput: "2", deadlineInput: "", modeInput: "single", taskInput: "" })) modal[name] = { value };
  modal.otherInput = { checked: true }; modal.eligible = ["alice", "bob", "alice"]; modal.draftInput = { checked: false };
  const result = modal.definition(); assert.deepEqual(result.options, [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }]);
  assert.deepEqual(result.eligible, ["alice", "bob"]); assert.equal(result.title, "Ready?");
  modal.optionsInput.value = "Yes"; assert.throws(() => modal.definition(), /2–20/);
});
test("decision insertion remains bound to the original editor and refuses changed text", () => {
  const file = { path: "Notes/Question.md", extension: "md" };
  let text = "Original";
  const editor = { getValue: () => text, getCursor: () => ({ line: 0, ch: 0 }) };
  const context = { file, editor };
  const app = { vault: { getAbstractFileByPath: () => file }, workspace: { getLeavesOfType: () => [{ view: context }] } };
  const source = Decisions.test.captureSource(app, editor, context); source.assertCurrent();
  text = "Someone edited this"; assert.throws(source.assertCurrent, /original note/);
  text = "Original"; context.file = { ...file }; assert.throws(source.assertCurrent, /original note/);
});
function renderer(f, id) {
  const plugin = { app: f.app, active: true };
  const child = new Decisions.test.DecisionRenderChild({}, plugin, id);
  Object.assign(child, { alive: true, canEdit: true, actor: "alice", ownRevision: "missing", refresh() {},
    draft: { choices: new Set(["other"]), otherText: "My alternative", resolve: false } });
  return child;
}
test("decision UI saves a real atomic Other ballot, updates and withdraws it", async () => {
  const f = fixture(), id = core.newId(); await f.api.mutate("decision", id, decision());
  const child = renderer(f, id); await child.saveBallot(false);
  let saved = f.api.get("ballot", `${id}--alice`); assert.equal(saved.values.otherText, "My alternative");
  child.ownRevision = Decisions.test.revision(saved); child.draft.otherText = "Edited alternative"; await child.saveBallot(false);
  saved = f.api.get("ballot", `${id}--alice`); assert.equal(saved.values.otherText, "Edited alternative");
  child.ownRevision = Decisions.test.revision(saved); await child.saveBallot(true);
  assert.equal(f.api.get("ballot", `${id}--alice`).values.withdrawn, true);
});
test("decision UI preserves draft and refuses intervening own-ballot changes", async () => {
  const f = fixture(), id = core.newId(); await f.api.mutate("decision", id, decision()); const child = renderer(f, id);
  await f.api.mutate("ballot", `${id}--alice`, { decisionId: id, choices: ["b"], otherText: "", withdrawn: false });
  await assert.rejects(child.saveBallot(false), /changed during/); assert.equal(child.draft.otherText, "My alternative");
  assert.deepEqual(f.api.get("ballot", `${id}--alice`).values.choices, ["b"]);
});
test("decision UI cannot save after identity switch or renderer unload", async () => {
  const f = fixture(), id = core.newId(); await f.api.mutate("decision", id, decision()); const child = renderer(f, id);
  f.as("bob"); await assert.rejects(child.saveBallot(false), /identity changed/); assert.equal(f.api.list("ballot").length, 0);
  f.as("alice"); child.alive = false; await assert.rejects(child.saveBallot(false), /view closed/); assert.equal(f.api.list("ballot").length, 0);
});
test("decision application rechecks the outcome at the final legacy task append", async () => {
  const f = fixture(), taskId = core.newId(), id = core.newId();
  const linked = await f.api.mutate("task", taskId, task());
  const closed = await f.api.mutate("decision", id, { ...decision(), taskId, status: "closed", outcome: "a" });
  f.api.workspace.audit = async () => core.newId();
  const mutate = f.api.mutate;
  f.api.mutate = async (kind, ...args) => {
    if (kind === "task") await mutate("decision", id, { status: "open" });
    return mutate(kind, ...args);
  };
  const plugin = new Decisions(); plugin.app = f.app; plugin.active = true;
  await assert.rejects(plugin.request({ operation: "decision.apply", id, confirmed: true, expectedHeads: closed.heads, expectedTaskHeads: linked.heads, patch: { status: "done" } }), /Decision changed/);
  assert.equal(f.api.get("task", taskId).values.status, "todo");
});

test("generated plugins can load without external dependencies or shared source at runtime", () => {
  for (const name of ["orbit-identity", "orbit-board", "orbit-decisions"]) {
    const module = { exports: {} };
    const code = fs.readFileSync(path.join(__dirname, "../..", name, "main.js"), "utf8");
    new Function("require", "module", code)(id => id === "obsidian" ? host : require(id), module);
    assert.equal(typeof module.exports.prototype.onload, "function");
  }
});
