"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { fire } = require("./helpers/board-test-env.cjs");
const { realServiceFixture } = require("./helpers/real-service.cjs");
const { syntheticTasks, tasksFixture, countCalls } = require("./helpers/tasks-fixture.cjs");

const FIRST_PAINT_ROWS = 24;
const TASK_LIST_CACHE_LIMIT = 3;

function rows(f) {
  return [...f.view.board.querySelectorAll(".orbit-board-task-row")];
}

function rowOf(f, id) {
  return rows(f).find(node => node.dataset.taskId === id) || null;
}

function cardOf(f, id) {
  return [...f.view.board.querySelectorAll(".orbit-board-card")].find(node => node.dataset.taskId === id) || null;
}

function laneOf(f, key) {
  return [...f.view.board.querySelectorAll(".orbit-board-lane")].find(node => node.dataset.group === key) || null;
}

function threadStub(f) {
  const calls = { mounts: 0, opens: 0 };
  f.identityApi.comments.renderDiscussion = host => {
    calls.mounts += 1;
    const doc = host.ownerDocument;
    const root = doc.createElement("section");
    root.className = "orbit-discussion";
    host.appendChild(root);
    const toggle = doc.createElement("button");
    toggle.className = "orbit-discussion-toggle";
    root.appendChild(toggle);
    root.orbitDiscussion = { open: () => { calls.opens += 1; } };
    const cleanup = () => { root.remove(); toggle.remove(); };
    cleanup.refresh = () => {};
    cleanup.toggle = toggle;
    return cleanup;
  };
  return calls;
}

function gatedMutate(f) {
  const gates = [], calls = [];
  f.identityApi.mutate = async (kind, id, patch, options = {}) => {
    calls.push({ kind, id, patch, options });
    let gate;
    const wait = new Promise((resolve, reject) => { gate = { resolve, reject }; });
    gates.push(gate);
    await wait;
    const record = f.state.tasks.find(item => item.id === id);
    if (record) { record.values = { ...record.values, ...patch }; record.heads = [`${id}-h${calls.length + 1}`]; }
    return { id };
  };
  return { gates, calls };
}

async function listFixture(tasks) {
  const f = await tasksFixture();
  f.state.tasks = typeof tasks === "function" ? tasks(f) : tasks;
  f.view.selectTab("tasks", "");
  f.view.layout = "list";
  f.bumpRevision();
  return f;
}

test("Task rows draw a discussion toggle with its comment count and mount no thread until the toggle opens it", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  const calls = threadStub(f);
  f.state.tasks = syntheticTasks(f, 40);
  f.state.comments = [
    f.makeRecord("comment", "c1", { taskId: "task-1", text: "First", owner: "bob" }),
    f.makeRecord("comment", "c2", { taskId: "task-1", text: "Second", owner: "alice" }),
    f.makeRecord("comment", "c3", { taskId: "task-2", text: "Gone", owner: "alice", deleted: true }),
  ];
  f.view.selectTab("tasks", "");
  f.bumpRevision();
  await f.clock.frame(12);
  assert.equal(calls.mounts, 0, "no row mounts a thread on its own");
  const toggle = [...rowOf(f, "task-1").querySelectorAll("button")].find(node => node.dataset.action === "open-discussion");
  assert.ok(toggle, "the row shows the discussion toggle");
  assert.equal(toggle.textContent, "2");
  const empty = [...rowOf(f, "task-2").querySelectorAll("button")].find(node => node.dataset.action === "open-discussion");
  assert.equal(empty.textContent, "", "a deleted comment is not counted");
  toggle.click();
  assert.equal(calls.mounts, 1);
  assert.equal(calls.opens, 1, "the thread opens at once");
  f.bumpRevision();
  await f.clock.frame(12);
  assert.equal(calls.mounts, 1, "a refresh keeps the open thread and mounts no other");
  assert.equal(rowOf(f, "task-1").querySelectorAll(".orbit-discussion").length, 1);
});

test("Opening a long task list builds at most the view's first-paint rows at once and the rest after the frame", async t => {
  const f = await listFixture(fixture => syntheticTasks(fixture, 600));
  t.after(() => f.cleanup());
  assert.ok(rows(f).length > 0, "the first rows show at once");
  assert.ok(rows(f).length <= FIRST_PAINT_ROWS, `${rows(f).length} rows were built at once`);
  await f.clock.frame(12);
  assert.ok(rows(f).length > FIRST_PAINT_ROWS, "the rest of the first page follows");
});

const PAGE_ROWS = 30, ROW_PX = 36, VIEW_PX = 800;

test("A list group of 5,000 tasks draws a next page only once the rows above its end are drawn, so it builds the pages its view needs and no more", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.dom.css(".orbit-board-columns", { height: `${VIEW_PX}px`, overflow: "auto" });
  f.dom.css(".orbit-board-task-row", { height: `${ROW_PX}px` });
  f.state.tasks = Array.from({ length: 5000 }, (_, index) => {
    const record = f.makeRecord("task", `task-${index}`, { title: `Task ${index}`, status: "todo", priority: "none", owner: "alice", assignee: "alice", rank: (index + 1) * 1024 }, { heads: [`h-${index}`] });
    record.assignees = ["alice"];
    return record;
  });
  f.view.selectTab("tasks", "");
  f.view.layout = "list";
  f.bumpRevision();
  await f.clock.frame(40);
  assert.equal(rows(f).length, 2 * PAGE_ROWS, "the first page and the one its end marker asked for while within the margin");
  for (const pages of [3, 4]) {
    f.view.board.scrollTop = f.view.board.scrollHeight;
    await f.clock.frame(40);
    assert.equal(rows(f).length, pages * PAGE_ROWS, "scrolling to the end draws the page that comes into reach");
  }
});

test("A refresh that changes nothing draws no task row again", async t => {
  const f = await listFixture(fixture => syntheticTasks(fixture, 120));
  t.after(() => f.cleanup());
  await f.clock.frame(12);
  const before = rows(f);
  const draws = countCalls(f.view, "drawTaskRow");
  f.bumpRevision();
  await f.clock.frame(12);
  draws.restore();
  assert.equal(draws.calls, 0);
  assert.ok(rows(f).length === before.length && rows(f).every((row, index) => row === before[index]), "every row is kept");
});

test("A row redraws when what it shows changes, such as the title of the task that blocks it", async t => {
  const f = await listFixture(fixture => [
    fixture.makeRecord("task", "b1", { title: "Order parts", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["hb"] }),
    fixture.makeRecord("task", "t1", { title: "Assemble", status: "todo", owner: "alice", assignee: "alice", blockedBy: ["b1"] }, { heads: ["ht"] }),
  ]);
  t.after(() => f.cleanup());
  const label = () => rowOf(f, "t1").querySelector(".is-blocked")?.getAttribute("aria-label") || "";
  assert.match(label(), /Order parts/);
  f.bumpRevision(state => { state.tasks[0].values = { ...state.tasks[0].values, title: "Order spare parts" }; state.tasks[0].heads = ["hb2"]; });
  assert.match(label(), /Order spare parts/);
});

test("While a write is pending the row shows the record the journal projects for it", async t => {
  const f = await listFixture(fixture => [fixture.makeRecord("task", "t1", { title: "Plan", status: "todo", priority: "none", owner: "alice", assignee: "alice" }, { heads: ["h1"] })]);
  t.after(() => f.cleanup());
  const { gates, calls } = gatedMutate(f);
  const original = f.identityApi.mutate;
  f.identityApi.mutate = (kind, id, patch, options = {}) => {
    options.onPending?.({ ...f.state.tasks[0], values: { ...f.state.tasks[0].values, ...patch, priority: "urgent" } });
    return original(kind, id, patch, options);
  };
  const edit = f.view.editTask(f.plugin.snapshot().tasks[0], { priority: "high" }, null, "Change priority");
  assert.equal(rowOf(f, "t1").dataset.priority, "high", "the row answers the click at once");
  await f.settle();
  assert.equal(calls.length, 1);
  f.view.renderData(false);
  assert.equal(rowOf(f, "t1").dataset.priority, "urgent");
  gates[0].resolve();
  assert.equal(await edit, true);
});

test("Dropping below the last visible list row places the task before the next page, not at the end of the group", async t => {
  const f = await listFixture(env => Array.from({ length: 200 }, (_, i) => env.makeRecord("task", "t" + i, {
    title: "Task " + i, status: "todo", owner: "alice", assignee: "alice", rank: (i + 1) * 1024,
  }, { heads: ["h" + i] })));
  t.after(() => f.cleanup());
  f.view.setSort("tasks", "rank");
  await f.clock.frame(12);
  const { gates, calls } = gatedMutate(f);
  const [first] = rows(f), shown = rows(f).length;
  assert.ok(shown < 200, "the group has more pages");
  assert.ok(f.dom.drag(first, first.closest(".orbit-ui-group"), { at: { x: 100, y: 9000 } }));
  await f.settle();
  gates[0].resolve();
  await f.settle();
  const rank = calls[0].patch.rank;
  assert.ok(rank > shown * 1024 && rank < (shown + 1) * 1024, "drop rank: " + rank);
});

test("A dropped card shows in its new column before the write lands, and a refused write puts it back", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.state.tasks = [
    f.makeRecord("task", "t1", { title: "Move me", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["h1"] }),
    f.makeRecord("task", "t2", { title: "Stay", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["h2"] }),
  ];
  f.view.selectTab("tasks", "");
  f.view.layout = "board";
  f.bumpRevision();
  const { gates } = gatedMutate(f);
  assert.ok(f.dom.drag(cardOf(f, "t1"), laneOf(f, "done")));
  await f.settle();
  assert.ok(laneOf(f, "done").contains(cardOf(f, "t1")), "the card shows in Done while the write is pending");
  gates[0].reject(new Error("The task changed since it was displayed. Review its current column and retry the move."));
  await f.settle();
  assert.ok(laneOf(f, "todo").contains(cardOf(f, "t1")), "a refused move puts the card back");
  assert.match(f.view.statusText.textContent, /changed since it was displayed/);
});

const REFUSED_AT_ONCE = {
  "a colleague changed the task while the menu was open": {
    before: (f, id) => f.change("bob", id, { status: "in-progress" }),
    message: /changed since it was displayed/,
    kept: "in-progress",
  },
  "the task's note holds words that are not saved yet": {
    async before(f) {
      const leaf = f.app.workspace.getLeaf("tab");
      await f.clock.until(leaf.openFile(f.app.vault.getFileByPath(f.memberNote("alice"))));
      leaf.view.editor.setValue(leaf.view.editor.getValue() + "\nnot saved yet\n");
    },
    message: /unsaved or newer text/,
    kept: "todo",
  },
};
for (const layout of ["list", "table", "board"]) for (const [reason, { before, message, kept }] of Object.entries(REFUSED_AT_ONCE)) {
  test(`A change refused at once leaves the saved status on screen: ${layout}, ${reason}`, async t => {
    const f = await realServiceFixture();
    t.after(() => f.cleanup());
    const { id } = await f.createTask({ title: "Shared", assignees: ["alice"], status: "todo" });
    f.view.setOpt("layout", layout, "tasks");
    f.view.setOpt("groupBy", "priority", "tasks");
    f.view.renderData(true);
    await f.settle();
    const drawn = () => (layout === "board" ? cardOf : rowOf)(f, id);
    const opened = f.shown(id);
    await before(f, id);
    await f.view.editTask(opened, { status: "done" }, null, "Change status");
    await f.settle();
    assert.match(f.view.statusText.textContent, message);
    assert.equal(f.stored(id).values.status, kept);
    assert.equal(drawn().dataset.status, kept);
    assert.equal(drawn().classList.contains("is-closed"), false);
  });
}

const LEFT_BEFORE_THE_REFUSAL = {
  "archived from its menu": { act: f => f.view.runTask("Archive", () => f.view.archiveTask(f.plugin.snapshot().tasks[0], true)) },
  "the whiteboard opened before the refusal": {
    act: f => { const edit = f.view.editTask(f.plugin.snapshot().tasks[0], { status: "done" }, null, "Change status"); f.view.setLayout("whiteboard"); return edit; },
    back: (f, layout) => f.view.setLayout(layout),
  },
};
for (const layout of ["list", "table", "board"]) for (const [way, { act, back }] of Object.entries(LEFT_BEFORE_THE_REFUSAL)) {
  test(`A task whose change is refused at once looks as before: ${layout}, ${way}`, async t => {
    const f = await listFixture(fixture => [fixture.makeRecord("task", "t1", { title: "Plan", status: "todo", priority: "none", owner: "alice", assignee: "alice" }, { heads: ["h1"] })]);
    t.after(() => f.cleanup());
    f.view.setLayout(layout);
    f.view.setGroup("priority");
    await f.settle();
    const drawn = () => (layout === "board" ? cardOf : rowOf)(f, "t1");
    const look = () => [drawn().className, drawn().dataset.status, drawn().dataset.sig, drawn().textContent];
    const before = look();
    let refused = 0;
    f.identityApi.mutate = async () => { refused += 1; throw new Error("The note is read-only."); };
    await act(f);
    await f.settle();
    back?.(f, layout);
    await f.settle();
    assert.equal(refused, 1);
    assert.deepEqual(look(), before);
  });
}

test("Arrow keys move between rows without reading layout", async t => {
  const f = await listFixture(fixture => syntheticTasks(fixture, 12));
  t.after(() => f.cleanup());
  const [first, second] = rows(f);
  first.focus();
  const { layoutReads } = f.dom.counts;
  f.dom.press("ArrowDown");
  assert.ok(f.doc.activeElement === second);
  assert.equal(f.dom.counts.layoutReads, layoutReads);
});

test("A drag whose row left the page ends at the next pointer press, so the Board draws again", async t => {
  const f = await listFixture(fixture => syntheticTasks(fixture, 6));
  t.after(() => f.cleanup());
  const row = rows(f)[0];
  fire(row, "dragstart", { dataTransfer: new f.dom.DataTransfer() });
  assert.ok(f.plugin.dragged);
  row.remove();
  fire(f.doc.body, "pointerdown");
  assert.equal(f.plugin.dragged, null);
});

test("Switching layouts and groupings keeps only a few task lists cached", async t => {
  const f = await listFixture(fixture => syntheticTasks(fixture, 30));
  t.after(() => f.cleanup());
  for (const [layout, groupBy] of [["list", "status"], ["list", "priority"], ["list", "assignee"], ["table", "status"], ["list", "project"], ["list", "none"]]) {
    f.view.layout = layout;
    f.view.setOpt("groupBy", groupBy, "tasks");
    f.view.renderData();
  }
  assert.ok(f.view.taskLists.size <= TASK_LIST_CACHE_LIMIT, `${f.view.taskLists.size} lists are cached`);
  assert.ok(rows(f).length > 0, "the current list still shows its rows");
});

test("Before Identity's first workspace scan the task list shows a loading state instead of saying that no task matches", async t => {
  const f = await tasksFixture({ snapshot: { revision: 0, tasks: [] } });
  t.after(() => f.cleanup());
  f.view.renderData(true);
  assert.ok(f.view.board.querySelector(".orbit-ui-skeleton"), "a skeleton shows while the workspace loads");
  assert.ok(!f.view.board.querySelector(".orbit-ui-empty"));
  f.bumpRevision();
  assert.ok(!f.view.board.querySelector(".orbit-ui-skeleton"));
  assert.ok(f.view.board.querySelector(".orbit-ui-empty"), "an empty workspace says so once it has loaded");
});

test("A row whose task took a new revision without a visible change drags with that new revision", async t => {
  const f = await listFixture(fixture => [fixture.makeRecord("task", "t1", { title: "Keep", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["h1"] })]);
  t.after(() => f.cleanup());
  const before = rowOf(f, "t1");
  f.bumpRevision(state => { state.tasks[0].heads = ["h2"]; });
  const row = rowOf(f, "t1");
  assert.ok(row === before, "the row is kept");
  fire(row, "dragstart", { dataTransfer: new f.dom.DataTransfer() });
  assert.deepEqual(f.plugin.dragShown.heads, ["h2"]);
  fire(row, "dragend");
});

test("An inline to-do is not draggable, and its priority and due date refuse edits in place and say why", async t => {
  const f = await listFixture(fixture => [fixture.makeRecord("task", "i1", { title: "Call the printer", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["hi"], source: { path: "Notes/day.md", line: 4, managed: false } })]);
  t.after(() => f.cleanup());
  const row = rowOf(f, "i1");
  assert.equal(row.draggable, false);
  const control = id => [...row.querySelectorAll("button")].find(node => node.dataset.focusKey === `i1-${id}`);
  for (const id of ["priority", "due"]) {
    assert.equal(control(id).getAttribute("aria-disabled"), "true", id);
    assert.match(control(id).getAttribute("aria-label"), /Inline tasks keep their original Markdown/, id);
  }
  for (const id of ["status", "assignees"]) assert.equal(control(id).getAttribute("aria-disabled"), null, id);
});

test("A refused edit stays visible: the cell's control says why it is refused", async t => {
  const f = await tasksFixture();
  t.after(() => f.cleanup());
  f.identityApi.access = { can: () => ({ ok: false, reason: "folder", owners: ["bob"], enforced: true }) };
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Bob's", status: "todo", owner: "alice", assignee: "alice" }, { heads: ["h1"], source: { path: "团队/Bob (@bob)/任务与待办.md", managed: true, personal: true, line: 2 } })];
  f.view.selectTab("tasks", "");
  f.bumpRevision();
  const status = [...rowOf(f, "t1").querySelectorAll("button")].find(node => node.dataset.focusKey === "t1-status");
  assert.equal(status.getAttribute("aria-disabled"), "true");
  assert.match(status.getAttribute("aria-label"), /Bob|bob/);
});

test("A shared card handed to another assignee leaves only its source lane, even when nested on drop", async t => {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  const task = await f.createTask({ title: "Shared", assignees: ["alice", "bob", "carol"] });
  f.view.setOpt("groupBy", "assignee", "tasks");
  f.view.layout = "board";
  f.view.renderData(true);
  const sort = f.view.sortFor("tasks");
  assert.ok(f.dom.drag(laneOf(f, "alice").querySelector(".orbit-board-card"), laneOf(f, "bob")));
  await f.settle();
  assert.deepEqual([...f.stored(task.id).assignees], ["bob", "carol"]);
  assert.equal(f.view.sortFor("tasks"), sort);
  const parent = await f.createTask({ title: "Parent", assignees: ["bob"] });
  await f.view.nestTask(f.shown(task.id), parent.id, "bob", "carol");
  assert.deepEqual([...f.stored(task.id).assignees], ["bob"]);
  assert.equal(f.stored(task.id).values.parentId, parent.id);
});

test("Fixed Related to me groups explain why Alt+Down is unavailable without starting a drag or changing sort", async t => {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  const tasks = [await f.createTask({ title: "First", assignees: ["alice"] }), await f.createTask({ title: "Second", assignees: ["alice"] })];
  const counts = { actor: "alice", todo: { tasks: 2 }, activity: {}, keys: { tasks: tasks.map(r => "task:" + r.id) } };
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => counts } };
  f.view.selectTab("tasks", "@me");
  f.view.renderData(true);
  const row = rows(f)[0], sort = f.view.sortFor("tasks");
  row.focus();
  f.dom.press("ArrowDown", { alt: true });
  await f.settle();
  assert.equal(f.view.sortFor("tasks"), sort);
  assert.match(f.view.statusText.textContent, /fixed groups/);
  assert.equal(row.draggable, false);
  fire(row, "dragstart", { dataTransfer: new f.dom.DataTransfer() });
  assert.ok(!f.plugin.dragged);
  f.view.layout = "table";
  f.view.renderData(true);
  assert.ok(rows(f)[0].draggable);
});
