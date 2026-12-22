"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Journal } = require("../../orbit-core/collab/journal");
const { newId } = require("../../orbit-core/runtime/ids");
const { loadLocal, createSandbox } = require("./load.cjs");
const notices = [];
const host = { Plugin: class {}, PluginSettingTab: class {}, Modal: class { constructor(app) { this.app = app; } }, ItemView: class {}, MarkdownRenderChild: class {},
  EditorSuggest: class {}, FuzzySuggestModal: class {}, MarkdownView: class {}, TFile: class {}, Notice: class { constructor(message) { notices.push(message); } } };
const obsidianRoot = path.join(__dirname, "../..");
const BoardPlugin = createSandbox(host).require(path.join(obsidianRoot, "orbit-board/src/plugin.js"));
const boardUi = loadLocal(path.join(obsidianRoot, "orbit-board/src/ui.js"), host);
const decisionsSandbox = createSandbox(host);
const Decisions = decisionsSandbox.require(path.join(obsidianRoot, "orbit-decisions/src/plugin.js"));
const decisionModules = Object.assign({}, ...["dialog/shell.js", "modals.js", "blocks.js", "vote-view.js"].map(rel => decisionsSandbox.require(path.join(obsidianRoot, "orbit-decisions/src", rel))));
function fixture() {
  const files = new Map(), dirs = new Set();
  let actor = "alice";
  const adapter = {
    exists: async p => dirs.has(p) || files.has(p), mkdir: async p => { dirs.add(p); },
    list: async () => ({ files: [...files.keys()], folders: [] }), read: async p => files.get(p), write: async (p, value) => { files.set(p, value); },
  };
  const journal = new Journal({ adapter, actor: () => actor });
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
    provider: () => f.api, readyProvider: async () => { await f.api.refresh(); return f.api; }, notify() {},
    assertActor: login => assert.equal(f.api.getActor(), login),
    snapshot: () => ({ tasks: f.api.list("task"), actor: f.api.getActor(), canWrite: true }),
  };
  return { view: new BoardPlugin.OrbitBoardView({}, plugin), plugin };
}

test("board filters combine AND, symbolic Me, archived and conflict exclusion", () => {
  const record = { id: newId(), values: task(), conflicts: {} };
  const state = { filters: boardUi.emptyFilters() };
  state.filters.assignee = "@me"; assert.equal(boardUi.matches(record, state, "alice"), true);
  assert.equal(boardUi.matches(record, state, null), false);
  const other = { id: newId(), values: { ...task(), assignee: "bob", owner: "alice", editors: ["alice"] }, conflicts: {} };
  assert.equal(boardUi.matches(other, state, "alice"), false);
  other.values.status = "in-review"; assert.equal(boardUi.matches(other, state, "alice"), true);
  state.filters.priority = "urgent"; assert.equal(boardUi.matches(record, state, "alice"), false);
  state.filters.priority = "high"; state.filters.query = "DESIGN"; assert.equal(boardUi.matches(record, state, "alice"), true);
  record.values.archived = true; assert.equal(boardUi.matches(record, state, "alice"), false);
  state.filters.status = "archived"; assert.equal(boardUi.matches(record, state, "alice"), true);
  record.conflicts.status = []; assert.equal(boardUi.matches(record, state, "alice"), false);
});
test("board rank gaps and priority ordering are deterministic", () => {
  assert.equal(boardUi.between({ values: { rank: 10 } }, { values: { rank: 20 } }), 15);
  assert.throws(() => boardUi.between({ values: { rank: 10 } }, { values: { rank: 10 } }), /no space/);
  const records = ["low", "urgent", "high"].map((priority, i) => ({ id: String(i), values: { priority, rank: 1 } }));
  assert.deepEqual(records.sort(boardUi.compareTasks("priority")).map(r => r.values.priority), ["urgent", "high", "low"]);
});
test("delayed-refresh reorder cannot reopen a newly completed task", async () => {
  const f = fixture(), id = newId(); const rendered = await f.api.mutate("task", id, task());
  const { view, plugin } = viewWith(f);
  plugin.readyProvider = async () => { await f.api.mutate("task", id, { status: "done" }); return f.api; };
  await assert.rejects(view.move(rendered, "todo", null, { rankOnly: true }), /will not change/);
  assert.equal(f.api.get("task", id).values.status, "done"); assert.equal(f.files.size, 2);
});
test("rank-only action never changes assignment and explicit move never replaces an assignee it did not show", async () => {
  const f = fixture(), id = newId(); const rendered = await f.api.mutate("task", id, task());
  const { view } = viewWith(f); view.state.groupBy = "assignee";
  await assert.rejects(view.move(rendered, "bob", null, { rankOnly: true }), /will not change/);
  await view.move(rendered, "bob", null);
  assert.equal(f.api.get("task", id).values.assignee, "bob");
  await assert.rejects(view.move(rendered, "carol", null), { code: "changed" });
  assert.equal(f.api.get("task", id).values.assignee, "bob");
});
test("decision preset builds immutable definitions with canonical eligibility", () => {
  const modal = new decisionModules.CreateDecisionModal({ app: {} }, {}, "alice");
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
  const source = decisionModules.captureSource(app, editor, context); source.assertCurrent();
  text = "Someone edited this"; assert.throws(source.assertCurrent, /original note/);
  text = "Original"; context.file = { ...file }; assert.throws(source.assertCurrent, /original note/);
});
test("decision application rechecks the outcome at the final legacy task append", async () => {
  const f = fixture(), taskId = newId(), id = newId();
  const linked = await f.api.mutate("task", taskId, task());
  const closed = await f.api.mutate("decision", id, { ...decision(), taskId, status: "closed", outcome: "a" });
  f.api.workspace.audit = async () => newId();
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
