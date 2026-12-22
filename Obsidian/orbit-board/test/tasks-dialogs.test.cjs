"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { syntheticTasks, countingTasks, settle, tasksFixture } = require("./helpers/tasks-fixture.cjs");

const TASK_COUNT = 3000;
const READS_PER_TASK_LIMIT = 8;

function openDetails(fixture, id) {
  const modal = new fixture.taskModalsModule.TaskDetailModal(fixture.plugin, id);
  modal.open();
  return modal;
}

function labelsInput(modal) {
  const cell = modal.side.querySelectorAll("dd").find(node => node.dataset.field === "labels");
  return cell?.querySelector("input") || null;
}

test("Board's dialogs are announced as modal dialogs named by their title", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.state.tasks = syntheticTasks(f, 2);
  f.bumpRevision();
  const details = openDetails(f, f.plugin.snapshot().tasks[0].id);
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, null, {});
  editor.open();
  for (const modal of [details, editor]) {
    assert.equal(modal.modalEl.getAttribute("role"), "dialog");
    assert.equal(modal.modalEl.getAttribute("aria-modal"), "true");
    assert.equal(modal.modalEl.getAttribute("aria-labelledby"), modal.heading.id);
    modal.close();
  }
});

test("New task's subtask row offers Add only once a title is typed, so Tab from the title reaches Create in at most 14 presses (qa-12)", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, null, {});
  editor.open();
  const line = editor.modalEl.querySelector(".orbit-board-new-child");
  assert.ok(line, "the dialog offers a new subtask row");
  const input = line.querySelector("input"), add = line.querySelector("button");
  assert.equal(add.disabled, true, "Add waits for a title, so the keyboard skips it");
  input.value = "Draft the outline";
  input.emit("input");
  assert.equal(add.disabled, false, "a typed title enables Add");
  input.value = "  ";
  input.emit("input");
  assert.equal(add.disabled, true);
  editor.close();
});

test("Create keeps a new project in the editor until the member confirms the name", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, null, { title: "Launch" });
  editor.open();
  const more = editor.contentEl.querySelector("details.orbit-board-more");
  more.open = true;
  more.emit("toggle");
  const input = editor.fields.project.el.querySelector("input");
  input.value = "Winter campaign";
  input.emit("input");
  input.emit("blur");
  more.open = false;
  const saved = [];
  editor.attempt = () => saved.push(editor.draft().project);
  editor.form.emit("submit");
  assert.deepEqual(saved, []);
  assert.ok(more.open && f.doc.activeElement === input);
  assert.equal(input.value, "Winter campaign");
  input.emit("keydown", { key: "Enter" });
  editor.form.emit("submit");
  assert.deepEqual(saved, ["Winter campaign"]);
  editor.close();
});

test("Opening task details reads each task of the list a bounded number of times, and an update with the same data reads none", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.state.tasks = syntheticTasks(f, TASK_COUNT);
  f.bumpRevision();
  const real = f.plugin.snapshot();
  const { proxy, counter } = countingTasks(real.tasks);
  const snapshot = { ...real, tasks: proxy };
  f.plugin.snapshot = () => snapshot;
  const modal = openDetails(f, "task-1503");
  assert.ok(counter.reads <= READS_PER_TASK_LIMIT * TASK_COUNT, `opening read ${counter.reads} task entries for ${TASK_COUNT} tasks`);
  assert.match(modal.heading.textContent, /Task 1503/);
  counter.reads = 0;
  modal.update();
  modal.update();
  assert.equal(counter.reads, 0, "an update without new data reads no task");
  modal.close();
});

test("A new decision elsewhere leaves the details' property controls and their typed text in place", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Write the brief", status: "todo", owner: "alice", assignee: "alice", labels: ["docs"] }, { heads: ["h1"] })];
  f.bumpRevision();
  const modal = openDetails(f, "t1");
  const input = labelsInput(modal);
  assert.ok(input, "the labels field renders");
  input.value = "half-typed";
  f.bumpRevision(state => { state.decisions.push(f.makeRecord("decision", "d-new", { title: "Unrelated", status: "draft", owner: "bob" })); });
  modal.update();
  assert.equal(labelsInput(modal), input, "the labels field is the same element");
  assert.equal(input.value, "half-typed");
  f.bumpRevision(state => { state.tasks[0].values = { ...state.tasks[0].values, title: "Write the brief today" }; state.tasks[0].heads = ["h2"]; });
  modal.update();
  assert.match(modal.heading.textContent, /Write the brief today/, "a change of the task itself still redraws the dialog");
  modal.close();
});

test("A linked decision that cannot be loaded shows the failure with Retry in the task editor instead of loading forever", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  let thaws = 0;
  f.identityApi.isCold = (kind, id) => kind === "decision" && id === "d-cold";
  f.identityApi.thaw = async () => { thaws += 1; throw new Error("The pack is not synchronized yet."); };
  const task = f.makeRecord("task", "t1", { title: "Ship it", status: "todo", owner: "alice", assignee: "alice", decisionId: "d-cold" }, { heads: ["h1"] });
  f.state.tasks = [task];
  f.bumpRevision();
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.plugin.snapshot().tasks[0]);
  editor.open();
  const more = editor.contentEl.querySelector("details.orbit-board-more");
  more.open = true;
  more.emit("toggle");
  assert.match(editor.decisionBox.textContent, /Loading decision/);
  await settle(f);
  assert.doesNotMatch(editor.decisionBox.textContent, /Loading decision/);
  assert.match(editor.decisionBox.textContent, /Could not load this decision/);
  const retry = editor.decisionBox.querySelectorAll("button").find(button => button.dataset.focusKey === "editor-decision-retry");
  assert.ok(retry, "Retry is offered");
  retry.click();
  await settle(f);
  assert.equal(thaws, 2, "Retry loads the decision again");
  editor.close();
});

test("A new task's Save follows the note of the chosen assignee at once, without waiting for a refresh", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.identityApi.access = { can: (action, path) => String(path).includes("(@bob)") ? { ok: false, reason: "folder", owners: ["bob"], enforced: true } : { ok: true } };
  f.bumpRevision();
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, null, {});
  editor.open();
  assert.equal(editor.save.disabled, false, "the member's own note takes the task");
  editor.setField("assignee", "bob");
  assert.equal(editor.save.disabled, true, "a note the member may not edit disables Save");
  assert.notEqual(editor.live.hidden, true, "the dialog says why");
  editor.setField("assignee", "alice");
  assert.equal(editor.save.disabled, false);
  editor.close();
});

test("Copy link in task details writes through the clipboard of the dialog's own window", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const writes = [];
  f.win.navigator = { clipboard: { writeText: async text => { writes.push(text); } } };
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Copy me", status: "todo", owner: "alice", assignee: "alice", note: "Notes/copy.md" }, { heads: ["h1"] })];
  f.bumpRevision();
  const modal = openDetails(f, "t1");
  const button = modal.footerStart.querySelectorAll("button").find(node => node.textContent.includes("Copy link"));
  await modal.copyLink(f.plugin.snapshot().tasks[0], button);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /Notes\/copy/);
  modal.close();
});

test("Copy link of a to-do in a quote copies the ID that Obsidian knows the quote by, not a link to the whole note", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const writes = [];
  f.win.navigator = { clipboard: { writeText: async text => { writes.push(text); } } };
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Pack", status: "todo", owner: "alice", note: "Notes/copy.md" }, { heads: ["h1"], nativeKind: "todo", source: { path: "Notes/copy.md", text: "> - [ ] Pack", line: 1, blockId: "", linkId: "numbers" } })];
  f.bumpRevision();
  const modal = openDetails(f, "t1");
  await modal.copyLink(f.plugin.snapshot().tasks[0], null);
  modal.close();
  assert.equal(writes.length, 1);
  assert.match(writes[0], /Notes\/copy(?:\.md)?#\^numbers/);
});

test("Converting one mention twice opens one dialog, and its details keep Create personal task off while that dialog is open", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const mention = f.makeRecord("task", "m1", { title: "Please review the plan", status: "todo", owner: "bob" }, { heads: ["hm"], nativeKind: "mention", source: { path: "Notes/plan.md", text: "@alice Please review the plan", line: 3 } });
  mention.assignees = ["alice"];
  f.state.tasks = [mention];
  f.bumpRevision();
  const { openConvertTask, TaskDetailModal } = f.taskModalsModule;
  const shown = f.plugin.snapshot().tasks[0];
  const first = openConvertTask(f.plugin, shown);
  const second = openConvertTask(f.plugin, shown);
  assert.equal(second, first, "the second request joins the open dialog");
  const editors = () => [...f.plugin.modals].filter(modal => modal.candidate);
  assert.equal(editors().length, 1);
  const details = new TaskDetailModal(f.plugin, "m1");
  details.open();
  const promote = () => details.footerEnd.querySelectorAll("button").find(node => node.textContent.includes("Create personal task"));
  assert.equal(promote().disabled, true);
  editors()[0].close();
  assert.equal(await first, null);
  details.update();
  assert.equal(promote().disabled, false);
  details.close();
});

test("History shows a loading state while it reads, and a read that never ends turns into an error with Retry", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  let reads = 0;
  f.identityApi.workspace.history = () => { reads += 1; return new Promise(() => {}); };
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Slow history", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["h1"] })];
  f.bumpRevision();
  const modal = openDetails(f, "t1");
  modal.history.open = true;
  modal.history.emit("toggle");
  assert.ok(modal.activityEl.querySelector(".orbit-ui-skeleton"), "a loading state shows at once");
  t.mock.timers.tick(f.taskModalsModule.ACTIVITY_DEADLINE_MS);
  await settle(f);
  assert.equal(modal.activityEl.querySelector(".orbit-ui-skeleton"), null);
  assert.match(modal.activityEl.textContent, /took too long/);
  const retry = modal.activityEl.querySelectorAll("button").find(node => node.dataset.action === "retry-history");
  assert.ok(retry);
  retry.click();
  assert.equal(reads, 2);
  assert.ok(modal.activityEl.querySelector(".orbit-ui-skeleton"));
  t.mock.timers.tick(f.taskModalsModule.ACTIVITY_DEADLINE_MS);
  await settle(f);
  modal.close();
});

test("History reads only when it opens, and of two overlapping reads only the newest draws", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const reads = [];
  f.identityApi.workspace.history = () => new Promise(resolve => reads.push(resolve));
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Watch history", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["h1"] })];
  f.bumpRevision();
  const modal = openDetails(f, "t1");
  assert.equal(reads.length, 0, "a closed History reads nothing");
  modal.history.open = true;
  modal.history.emit("toggle");
  assert.equal(reads.length, 1);
  f.bumpRevision(state => { state.tasks[0].values = { ...state.tasks[0].values, title: "Watch history again" }; state.tasks[0].heads = ["h2"]; });
  modal.update();
  assert.equal(reads.length, 2, "a changed task reads its open History again");
  reads[1]([]);
  await settle(f);
  assert.match(modal.activityEl.textContent, /Created the task/);
  reads[0]([{ id: "a1", action: "task-update-completed", at: "2026-11-11T00:00:00.000Z", actor: "alice" }]);
  await settle(f);
  assert.doesNotMatch(modal.activityEl.textContent, /Updated the task/, "the older read draws nothing");
  modal.close();
});

test("Conflicting fields open the History section with a conflict count", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Disputed", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["h1"], conflicts: { title: [{ actor: "bob", value: "Other title" }, { actor: "alice", value: "Disputed" }] } })];
  f.bumpRevision();
  const modal = openDetails(f, "t1");
  assert.equal(modal.history.open, true);
  assert.match(modal.historyBadge.textContent, /1 conflicts/);
  modal.close();
});

test("After an inline property save redraws its control, keyboard focus returns to the new control", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Due soon", status: "todo", owner: "alice", assignee: "alice", due: "2026-12-01" }, { heads: ["h1"] })];
  f.bumpRevision();
  const modal = openDetails(f, "t1");
  modal.pendingFocus = "prop-due";
  f.bumpRevision(state => { state.tasks[0].values = { ...state.tasks[0].values, due: "2026-12-02" }; state.tasks[0].heads = ["h2"]; });
  modal.update();
  assert.equal(f.doc.activeElement?.dataset?.focusKey, "prop-due");
  modal.close();
});

test("A packed linked decision shows its title in the task editor once it has loaded", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  let finish;
  f.identityApi.isCold = (kind, id) => kind === "decision" && id === "d-cold" && !f.state.decisions.length;
  f.identityApi.thaw = () => new Promise(resolve => { finish = resolve; });
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Ship it", status: "todo", owner: "alice", assignee: "alice", decisionId: "d-cold" }, { heads: ["h1"] })];
  f.bumpRevision();
  const editor = new f.taskModalsModule.TaskEditorModal(f.plugin, f.plugin.snapshot().tasks[0]);
  editor.open();
  const more = editor.contentEl.querySelector("details.orbit-board-more");
  more.open = true;
  more.emit("toggle");
  assert.match(editor.decisionBox.textContent, /Loading decision/);
  f.bumpRevision(state => { state.decisions.push(f.makeRecord("decision", "d-cold", { title: "Ship on Friday", status: "closed", owner: "bob" })); });
  finish();
  await settle(f);
  assert.match(editor.decisionBox.textContent, /Ship on Friday/);
  editor.close();
});
