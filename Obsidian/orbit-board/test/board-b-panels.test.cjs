"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { ticks } = require("./helpers/board-b-dom.cjs");

const NOTE = "Projects/Launch.md";

const MINUTE = 60000;

async function voteFixture(t, minutes) {
  const { createClock } = await import("../../orbit-testkit/clock.mjs");
  const clock = createClock({ now: "2026-12-01T08:00:00Z" });
  clock.install(t);
  const f = await createBoardFixture();
  const id = "11111111-1111-4111-8111-111111111111";
  f.state.decisions = [f.makeRecord("decision", id, {
    title: "Ship?", owner: "alice", status: "open", mode: "single", quorum: 1, eligible: ["alice", "bob"],
    closesAt: new Date(Date.now() + minutes * MINUTE).toISOString(), options: [{ id: "a", label: "Yes" }, { id: "b", label: "No" }],
  })];
  f.state.ballots = [f.makeRecord("ballot", id + "--bob", { decisionId: id, owner: "bob", choices: ["a"], withdrawn: false, otherText: "" })];
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Prepare", status: "todo", owner: "alice", decisionId: id })];
  f.bumpRevision();
  f.view.selectTab("decisions", "");
  const modal = new f.taskModalsModule.TaskDetailModal(f.plugin, "t1");
  const summary = new f.decisionsModule.DecisionSummaryModal(f.plugin, id);
  modal.open();
  summary.open();
  t.after(async () => { summary.close(); modal.close(); await f.cleanup(); });
  const row = () => f.view.board.querySelector(".orbit-board-decision");
  const count = () => f.view.tabs.get("decisions").querySelector(".orbit-ui-count")?.textContent || "";
  const phases = () => [
    row().dataset.counting ? "counting" : row().dataset.status,
    Boolean(row().querySelector('[data-action="vote"]')),
    modal.side.querySelectorAll("dd").find(n => n.dataset.field === "decisionId").querySelector(".orbit-ui-chip").textContent,
    summary.chips.querySelector(".orbit-ui-chip").textContent,
    count(),
  ];
  return { ...f, clock, modal, summary, phases, count };
}

test("Redrawing a vote keeps its original deadline and updates the linked task, summary, row and count through counting", async t => {
  const { clock, view, phases } = await voteFixture(t, 10);
  assert.deepEqual(phases(), ["open", true, "Voting", "Voting", "1"]);
  await clock.advance(9 * MINUTE);
  view.setOpt("density", "compact", "decisions");
  view.renderData();
  await clock.advance(MINUTE + 100);
  assert.deepEqual(phases(), ["counting", false, "Counting", "Counting", "1"]);
  await clock.advance(2 * MINUTE);
  assert.deepEqual(phases(), ["closed", false, "Closed", "Closed", ""]);
});

test("A vote that ends in sleep updates every open surface within fifteen waking minutes even after an earlier clock check", async t => {
  const { clock, phases } = await voteFixture(t, 90);
  await clock.advance(16 * MINUTE);
  clock.sleepComputer(8 * 60 * MINUTE);
  await clock.advance(15 * MINUTE);
  assert.deepEqual(phases(), ["closed", false, "Closed", "Closed", ""]);
});

test("A refresh after sleep checks the vote even with unchanged records", async t => {
  const { clock, view, modal, summary, phases } = await voteFixture(t, 10);
  clock.sleepComputer(60 * MINUTE);
  view.renderData(false);
  modal.update();
  summary.update();
  assert.deepEqual(phases(), ["closed", false, "Closed", "Closed", ""]);
});

test("The Decisions count follows the deadline from Tasks and closing every surface clears its vote timer", async t => {
  const { clock, view, modal, summary, count, flushRaf } = await voteFixture(t, 30);
  view.selectTab("tasks", "");
  assert.equal(count(), "1");
  clock.sleepComputer(60 * MINUTE);
  await clock.advance(15 * MINUTE);
  flushRaf();
  await clock.advance(100);
  assert.equal(count(), "");
  const pane = modal.pane;
  modal.close();
  summary.close();
  await view.onClose();
  assert.ok(!view.decisionTimer && !pane.voteTimer && !summary.voteTimer);
});

async function postsFixture(t) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const task = f.makeRecord("task", "t1", { title: "Write the plan", status: "todo", owner: "alice", assignee: "alice", note: NOTE });
  f.state.tasks = [task];
  const comment = { id: "c1", heads: ["hc1"], conflicts: {}, values: { owner: "bob", text: "Looks good", taskId: "t1" }, history: [{ at: "2026-11-20T10:00:00.000Z", actor: "bob" }] };
  let failing = false;
  f.identityApi.comments.topics = () => {
    if (failing) throw new Error("The comment index could not be read.");
    return [{ topicKind: "task", kind: "task", id: "t1", title: "Write the plan", path: NOTE, record: task, comments: [comment], roots: [{ id: "c1", owner: "bob", resolved: false }], resolved: false }];
  };
  f.failTopics = value => { failing = value; };
  f.view.state.filters.assignee = "";
  f.bumpRevision();
  return f;
}

test("The Discussions tab shows one error state, never a stack, when listing topics keeps failing", async t => {
  const f = await postsFixture(t);
  f.view.selectTab("posts", "");
  assert.equal(f.view.board.querySelectorAll(".orbit-ui-group").length, 1);
  f.failTopics(true);
  for (let i = 0; i < 3; i += 1) f.bumpRevision();
  assert.equal(f.view.board.querySelectorAll(".orbit-ui-group").length, 0, "no stale group stays");
  assert.equal(f.view.board.querySelectorAll(".orbit-ui-empty").length, 1);
  assert.match(f.view.board.textContent, /could not be read/);
});

test("Revealing a discussion opens its folded group for this visit only and keeps the member's saved fold", async t => {
  const f = await postsFixture(t);
  const key = `posts:doc:${NOTE}`;
  f.view.selectTab("posts", "");
  f.view.setFolded(key, true, "posts");
  f.bumpRevision();
  const stored = () => f.localStore.get("orbit-board-view:alice")?.tabs?.posts?.folded?.[key];
  assert.equal(stored(), true);
  f.view.focusPost = { kind: "task", id: "t1" };
  f.bumpRevision();
  assert.equal(f.view.isFolded(key, "posts", true), false, "the group opens for the visit");
  assert.equal(stored(), true, "the saved fold is unchanged");
  f.view.setFolded(key, true, "posts");
  f.bumpRevision();
  assert.equal(f.view.isFolded(key, "posts", true), true, "folding it again sticks while the reveal is pending");
  f.view.selectTab("tasks", "");
  f.view.selectTab("posts", "");
  assert.equal(f.view.isFolded(key, "posts", true), true);
});

test("Opening a review in a group the member folded opens the group for the visit and focuses the row", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const page = "Agents/Weekly report.md";
  f.identityApi.reviews = {
    version: 1,
    list: () => [{ path: page, title: "Weekly report", state: "approved", round: 1, updated: Date.now() - 3600000, next: ["pending"], reviewers: ["alice"], authors: ["bob"], requester: "bob" }],
    get: () => null,
  };
  f.view.setFolded("reviews:approved", true, "reviews");
  await f.plugin.openReviews(page).catch(() => null);
  f.view.focusReview = page;
  f.view.selectTab("reviews", "");
  f.flushRaf();
  const row = f.view.board.querySelector(".orbit-board-review");
  assert.ok(row, "the row is drawn");
  assert.equal(f.doc.activeElement, row);
  assert.equal(f.localStore.get("orbit-board-view:alice")?.tabs?.reviews?.folded?.["reviews:approved"], true, "the saved fold is unchanged");
});

test("A header redraw keeps the filter chips in place, so keyboard focus on them survives", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.setFilter("priority", ["high"], "tasks");
  f.view.setFilter("labels", ["infra"], "tasks");
  f.view.renderData();
  const box = f.view.filterChips;
  assert.equal(box.querySelectorAll("[data-field]").length, 2);
  let moves = 0;
  const append = box.appendChild.bind(box), insert = box.insertBefore.bind(box);
  box.appendChild = node => { moves += 1; return append(node); };
  box.insertBefore = (node, ref) => { moves += 1; return insert(node, ref); };
  for (let i = 0; i < 3; i += 1) f.bumpRevision();
  assert.equal(moves, 0);
});

test("Two Board views share this device's choices: a choice made in one is not undone by the other", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const [, factory] = [...f.plugin._views.entries()][0];
  const second = factory({ app: f.app });
  await second.onOpen();
  t.after(() => second.onClose());
  f.view.setLayout("board");
  second.setOpt("density", "compact", "tasks");
  const stored = f.localStore.get("orbit-board-view:alice")?.tabs?.tasks;
  assert.equal(stored.layout, "board");
  assert.equal(stored.density, "compact");
  assert.equal(second.opt("layout", "tasks"), "board");
});

test("Convert to task shows a busy state at once and starts one promotion however often it is pressed", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.state.tasks = [f.makeRecord("task", "m1", { title: "@alice please draft the brief", status: "todo", owner: "bob", assignee: "alice" }, { nativeKind: "mention", source: { path: NOTE, line: 3, text: "@alice please draft the brief", structure: "paragraph" } })];
  f.view.state.filters.assignee = "";
  f.bumpRevision();
  let release = null, calls = 0;
  f.plugin.promote = () => { calls += 1; return new Promise(resolve => { release = resolve; }); };
  f.view.selectTab("mentions", "");
  const group = f.view.board.querySelector(".orbit-ui-group-toggle");
  if (group && group.getAttribute("aria-expanded") !== "true") group.click();
  const convert = f.view.board.querySelector('[data-focus-key="m1-promote"]');
  assert.ok(convert, "the Convert button is drawn");
  convert.click();
  convert.click();
  assert.equal(calls, 1);
  assert.equal(convert.getAttribute("aria-disabled"), "true");
  release();
  await ticks();
  assert.notEqual(convert.getAttribute("aria-disabled"), "true");
});

test("Mentions rows check each row's write access once per render", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.state.tasks = ["m1", "m2", "m3"].map((id, index) => f.makeRecord("task", id, { title: `@alice item ${index}`, status: "todo", owner: "bob", assignee: "alice" }, { nativeKind: "mention", source: { path: NOTE, line: index + 1, text: `@alice item ${index}`, structure: "paragraph" } }));
  let checks = 0;
  f.identityApi.access = { can: () => { checks += 1; return { ok: true }; } };
  f.view.state.filters.assignee = "";
  f.view.setFolded(`mentions:${NOTE}`, false, "mentions");
  f.view.selectTab("mentions", "");
  checks = 0;
  f.bumpRevision(state => { state.tasks = state.tasks.map(task => ({ ...task, heads: [`${task.heads[0]}+`] })); });
  assert.ok(f.view.board.querySelectorAll(".orbit-board-mention").length === 3);
  assert.ok(checks <= 3 + 2, `${checks} access checks for 3 rows`);
});

test("A discussion row's signature does not carry the text of every comment in its thread", async t => {
  const f = await postsFixture(t);
  const long = "x".repeat(4000);
  const comments = Array.from({ length: 10 }, (_, index) => ({ id: `c${index}`, heads: [`h${index}`], conflicts: {}, values: { owner: "bob", text: `${long}${index}`, taskId: "t1" }, history: [{ at: `2026-11-20T10:00:0${index}.000Z`, actor: "bob" }] }));
  const task = f.state.tasks[0];
  f.identityApi.comments.topics = () => [{ topicKind: "task", kind: "task", id: "t1", title: "Write the plan", path: NOTE, record: task, comments, roots: [], resolved: false }];
  f.view.setFolded(`posts:doc:${NOTE}`, false, "posts");
  f.view.selectTab("posts", "");
  const row = f.view.board.querySelector(".orbit-board-post");
  assert.ok(row);
  assert.ok(row.dataset.sig.length < 2 * long.length, `signature of ${row.dataset.sig.length} characters`);
});

test("A decision row's signature leaves out what the row does not show", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.state.decisions = [f.makeRecord("decision", "d1", { title: "Pick a vendor", status: "open", owner: "alice", mode: "single", options: [{ id: "a", label: "A" }], rationale: "r".repeat(8000) })];
  f.bumpRevision();
  f.view.selectTab("decisions", "");
  const row = f.view.board.querySelector(".orbit-board-decision");
  assert.ok(row);
  assert.ok(row.dataset.sig.length < 2000, `signature of ${row.dataset.sig.length} characters`);
});

test("Reviews draw a group's icon only when the group is first drawn", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const updated = Date.now() - 60000;
  f.identityApi.reviews = { version: 1, list: () => [{ path: "Agents/A.md", title: "A", state: "pending", round: 1, updated, next: [], reviewers: ["alice"], authors: ["bob"], requester: "bob" }], get: () => null };
  f.view.selectTab("reviews", "@involved");
  assert.ok(f.view.board.querySelector(".orbit-board-review"));
  let created = 0;
  const create = f.doc.createElement;
  f.doc.createElement = tag => { created += 1; return create(tag); };
  t.after(() => { f.doc.createElement = create; });
  f.view.renderReviews(f.plugin.snapshot());
  assert.equal(created, 0);
});

test("A due date reads month and day in the current year and the full date otherwise", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const year = new Date().getFullYear();
  const { dueLabel } = f.uiModule;
  const local = dueLabel(`${year}-03-05`), other = dueLabel(`${year - 1}-03-05`);
  assert.doesNotMatch(local, new RegExp(String(year)));
  assert.match(other, new RegExp(String(year - 1)));
  assert.equal(dueLabel("soon"), "soon");
});
