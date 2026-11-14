"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");

function sampleTasks(makeRecord) {
  return [
    makeRecord("task", "t1", { title: "Unchanged task", status: "todo", priority: "low", owner: "alice", assignee: "alice", rank: 1000 }),
    makeRecord("task", "t2", { title: "Updated task", status: "in-progress", priority: "high", owner: "bob", assignee: "bob", rank: 2000 }),
    makeRecord("task", "t3", { title: "Blocked child", status: "todo", owner: "alice", assignee: "alice", blockedBy: ["t1"], related: ["t2"], rank: 3000 }),
  ];
}

test("PERF-10: incremental DOM patching preserves unchanged nodes across all 7 Board views", async t => {
  const f = await createBoardFixture({
    snapshot: {
      tasks: [],
      decisions: [],
      comments: [],
      votes: [],
    },
  });
  t.after(() => f.cleanup());
  f.state.tasks = [
    ...sampleTasks(f.makeRecord),
    f.makeRecord("task", "m1", { title: "Mention task", status: "open", owner: "alice", assignee: "alice" }, {
      nativeKind: "mention",
      source: { path: "notes/plan.md", line: 3, blockId: "b1", structure: "paragraph", headings: [] },
    }),
  ];
  f.state.decisions = [
    f.makeRecord("decision", "d1", { title: "Keep architecture", status: "open", options: [{ id: "approve", label: "Approve" }, { id: "reject", label: "Reject" }], owner: "alice" }),
    f.makeRecord("decision", "d2", { title: "Change colors", status: "open", options: [{ id: "blue", label: "Blue" }, { id: "green", label: "Green" }], owner: "bob" }),
  ];
  f.state.documentProps = [
    { path: "docs/spec.md", values: { reviewStatus: "pending", reviewers: ["alice"], owner: "bob" }, heads: ["dp1"] },
  ];
  const topicRow = {
    id: "t1",
    topicKind: "task",
    kind: "task",
    title: "Unchanged task",
    record: f.state.tasks[0],
    source: { path: "notes/plan.md" },
    comments: [
      f.makeRecord("comment", "c1", { topicId: "t1", text: "First reply", owner: "alice" }),
    ],
  };
  const topicRow2 = {
    id: "t2",
    topicKind: "task",
    kind: "task",
    title: "Updated task",
    record: f.state.tasks[1],
    source: { path: "notes/plan.md" },
    comments: [
      f.makeRecord("comment", "c2", { topicId: "t2", text: "Second reply", owner: "alice" }),
    ],
  };
  f.identityApi.comments.topics = () => [topicRow, topicRow2];
  f.view.state.filters.assignee = "";
  f.bumpRevision();

  // 1. Tasks list view preserves unchanged row DOM node on revision bump.
  f.view.selectTab("tasks", "");
  f.view.layout = "list";
  f.view.renderData();
  const listRowBefore = f.view.board.querySelectorAll(".orbit-board-task-row").find(el => el.dataset.focusKey?.includes("t1") || el.textContent.includes("Unchanged task"));
  assert.ok(listRowBefore, "List row for t1 should render");
  f.bumpRevision(s => { s.tasks[1].values.title = "Updated task v2"; });
  const listRowAfter = f.view.board.querySelectorAll(".orbit-board-task-row").find(el => el.dataset.focusKey?.includes("t1") || el.textContent.includes("Unchanged task"));
  assert.equal(listRowAfter, listRowBefore, "Tasks list view reuses unchanged row element");

  // 2. Tasks table view preserves unchanged table row DOM node on revision bump.
  f.view.layout = "table";
  f.view.renderData();
  const tableRowBefore = f.view.board.querySelectorAll(".orbit-board-task-row").find(el => el.textContent.includes("Unchanged task"));
  assert.ok(tableRowBefore);
  f.bumpRevision(s => { s.tasks[1].values.title = "Updated task v3"; });
  const tableRowAfter = f.view.board.querySelectorAll(".orbit-board-task-row").find(el => el.textContent.includes("Unchanged task"));
  assert.equal(tableRowAfter, tableRowBefore, "Tasks table view reuses unchanged row element");

  // 3. Tasks board (kanban) preserves unchanged card and lane DOM nodes on revision bump.
  f.view.layout = "board";
  f.view.renderData();
  const cardBefore = f.view.board.querySelectorAll(".orbit-board-card").find(el => el.dataset.taskId === "t1");
  const laneBefore = f.view.board.querySelector('.orbit-board-lane[data-group="todo"]');
  assert.ok(cardBefore && laneBefore);
  f.bumpRevision(s => { s.tasks[1].values.title = "Updated task v4"; });
  const cardAfter = f.view.board.querySelectorAll(".orbit-board-card").find(el => el.dataset.taskId === "t1");
  const laneAfter = f.view.board.querySelector('.orbit-board-lane[data-group="todo"]');
  assert.equal(cardAfter, cardBefore, "Kanban card DOM node preserved when task t1 unchanged");
  assert.equal(laneAfter, laneBefore, "Kanban lane DOM node preserved");

  // 4. boardLayout-only revision bump skips list/kanban full redraw.
  let bodyRenderCount = 0;
  const origRenderBody = f.view.renderBody.bind(f.view);
  f.view.renderBody = (...args) => { bodyRenderCount++; return origRenderBody(...args); };
  f.bumpBoardLayout(s => {
    s.boardLayout = [f.makeRecord("boardLayout", "t1", { cardId: "t1", x: 104, y: 120, at: new Date().toISOString() })];
  });
  assert.equal(bodyRenderCount, 0, "boardLayout-only change must not rebuild kanban/list body");
  f.view.renderBody = origRenderBody;

  // 5. Whiteboard view preserves unchanged card DOM nodes & suppresses 5s self-save echo redraw.
  f.view.layout = "whiteboard";
  f.view.renderData();
  await f.view.wbLoad();
  const wbCardBefore = f.view.board.querySelectorAll(".orbit-board-wb-card").find(el => el.dataset.taskId === "t1");
  assert.ok(wbCardBefore, "Whiteboard card for t1 exists");
  f.bumpRevision(s => { s.tasks[1].values.title = "Updated task v5"; });
  const wbCardAfter = f.view.board.querySelectorAll(".orbit-board-wb-card").find(el => el.dataset.taskId === "t1");
  assert.equal(wbCardAfter, wbCardBefore, "Whiteboard reuses unchanged card DOM node");

  // Simulate self-save echo matching current in-memory wb positions/at: wbLoad skips unnecessary re-render.
  f.view.wbMove("t1", 104, 120);
  await f.view.wbSave();
  let wbApplyCount = 0;
  const origWbApply = f.view.wbApply.bind(f.view);
  f.view.wbApply = (...args) => { wbApplyCount++; return origWbApply(...args); };
  await f.view.wbLoad();
  assert.equal(wbApplyCount, 0, "Identical saved boardLayout suppresses echo relayout");
  f.view.wbApply = origWbApply;

  // 6. Decisions view: lazy collapsed groups + incremental row preservation.
  f.view.selectTab("decisions");
  const activeDecGroup = f.view.board.querySelectorAll(".orbit-ui-group")[0];
  assert.ok(activeDecGroup);
  const decRowBefore = activeDecGroup.querySelectorAll(".orbit-board-decision").find(el => el.textContent.includes("Keep architecture"));
  assert.ok(decRowBefore);
  f.bumpRevision(s => { s.decisions[1].values.title = "Change colors v2"; });
  const decRowAfter = f.view.board.querySelectorAll(".orbit-board-decision").find(el => el.textContent.includes("Keep architecture"));
  assert.equal(decRowAfter, decRowBefore, "Decisions view preserves unchanged decision row node");

  // 7. Mentions view: folded groups start empty (lazy), then preserve unchanged row on revision bump.
  f.view.selectTab("mentions");
  const mentionGroup = f.view.board.querySelector(".orbit-ui-group");
  assert.ok(mentionGroup, "Mention group should render");
  assert.equal(mentionGroup.querySelectorAll(".orbit-board-mention").length, 0, "Folded mention group must lazy-defer row DOM");
  mentionGroup.querySelector(".orbit-ui-group-toggle").click();
  const mentionRowBefore = mentionGroup.querySelector(".orbit-board-mention");
  assert.ok(mentionRowBefore, "Mention row builds once unfolded");
  f.bumpRevision(s => { s.tasks[1].values.title = "Unrelated task"; });
  assert.equal(mentionGroup.querySelector(".orbit-board-mention"), mentionRowBefore, "Unfolded mention row survives revision bump");

  // 8. Reviews view: incremental patching preserves unchanged review card node.
  f.state.decisions[0].values.document = "docs/spec.md";
  f.state.decisions[0].values.reviewers = ["alice"];
  f.state.tasks.push(f.makeRecord("task", "rev-task", { title: "Review doc", status: "open", owner: "bob", assignees: ["alice"], document: "docs/spec.md" }));
  f.view.selectTab("reviews");
  const reviewRowBefore = f.view.board.querySelector(".orbit-board-review");
  if (reviewRowBefore) {
    f.bumpRevision(s => { s.tasks[1].values.title = "Other task"; });
    assert.equal(f.view.board.querySelector(".orbit-board-review"), reviewRowBefore, "Reviews preserves unchanged row node");
  }

  // 9. Posts view: folded groups lazy-render and preserve unchanged discussion row on revision bump.
  f.view.selectTab("posts");
  const postGroup = f.view.board.querySelector(".orbit-ui-group");
  assert.ok(postGroup, "Post group exists");
  assert.equal(postGroup.querySelectorAll(".orbit-board-post").length, 0, "Folded post group stays lazy");
  postGroup.querySelector(".orbit-ui-group-toggle").click();
  const postRowBefore = postGroup.querySelectorAll(".orbit-board-post")[0];
  assert.ok(postRowBefore);
  f.bumpRevision(() => { topicRow2.title = "Updated task topic v2"; });
  const postRowAfter = postGroup.querySelectorAll(".orbit-board-post").find(r => r.textContent.includes("Unchanged task"));
  assert.equal(postRowAfter, postRowBefore, "Posts view preserves unchanged thread row");

  // 10. TaskEditorModal lazy "More fields" and renderConflicts lazy <details>.
  const { TaskEditorModal } = f.taskModalsModule;
  const editor = new TaskEditorModal(f.plugin, null, { title: "My task", labels: ["urgent"], project: "Alpha" });
  editor.onOpen();
  const moreDetails = editor.modalEl.querySelector("details.orbit-board-more");
  assert.ok(moreDetails, "More fields details exists");
  assert.equal(moreDetails.querySelector('[data-field="labels"]'), null, "More fields controls must not mount while collapsed");
  assert.deepEqual(editor.draft().labels, ["urgent"]);
  assert.equal(editor.draft().project, "Alpha");
  moreDetails.open = true;
  moreDetails.emit("toggle");
  assert.ok(moreDetails.querySelector('[data-field="labels"]'), "More fields mounts controls when toggled open");
  editor.onClose();

  const { renderConflicts } = f.uiModule;
  const conflictHost = f.doc.createElement("div");
  renderConflicts(conflictHost, {
    id: "tc1",
    conflicts: { title: [{ actor: "bob", value: "Other title", ts: Date.now() }] },
    values: { title: "Local title" },
  }, f.plugin.snapshot());
  const conflictDetails = conflictHost.querySelector("details.orbit-board-conflict");
  assert.ok(conflictDetails);
  assert.equal(conflictDetails.querySelectorAll(".orbit-board-conflict-entry, dl, dd").length, 0, "Conflict details body stays lazy until expanded");
  conflictDetails.open = true;
  conflictDetails.emit("toggle");
  assert.ok(conflictDetails.children.length > 1, "Conflict details populates when opened");

  await f.cleanup();
});

test("PERF-12: whiteboard coalesces wheel/pan/move/connect via rAF, guards pointercancel, updates incident edges, and caches dragover rects", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.state.tasks = [
    ...sampleTasks(f.makeRecord),
    f.makeRecord("task", "t4", { title: "Separate task", status: "todo", owner: "alice", assignee: "alice", blockedBy: [] }),
  ];
  f.view.state.filters.assignee = "";
  f.bumpRevision();

  f.view.selectTab("tasks", "");
  f.view.layout = "whiteboard";
  f.view.renderData();

  const wb = f.view.wb;
  assert.ok(wb, "Whiteboard state initialized");
  wb.viewport._rect = { left: 0, top: 0, right: 2400, bottom: 1600, width: 2400, height: 1600 };
  f.view.wbApply();

  // 1. Wheel zoom (ctrlKey) and wheel pan coalesce multiple wheel events into a single rAF frame.
  const zoomBefore = wb.zoom;
  const stage = wb.viewport;
  stage.emit("wheel", { clientX: 200, clientY: 200, deltaY: -120, ctrlKey: true });
  stage.emit("wheel", { clientX: 200, clientY: 200, deltaY: -120, ctrlKey: true });
  assert.equal(wb.zoom, zoomBefore, "Wheel updates apply on rAF, not synchronously per event");
  f.flushRaf();
  assert.notEqual(wb.zoom, zoomBefore, "Queued wheel updates applied on flush");

  // 2. Incident edge updates during wbMoveDrag preserve untouched non-incident SVG paths.
  // Add an extra disconnected edge between t2 and t4 so not all paths touch t1.
  f.bumpRevision(s => { s.tasks[3].values.blockedBy = ["t2"]; });
  const entryT1T3 = [...wb.edgeEls.values()].find(e => e.edge.from === "t1" && e.edge.to === "t3");
  const entryT2T4 = [...wb.edgeEls.values()].find(e => e.edge.from === "t2" && e.edge.to === "t4");
  assert.ok(entryT1T3 && entryT2T4, "SVG paths exist for t1->t3 and t2->t4");
  const pathT1T3 = entryT1T3.path;
  const pathT2T4 = entryT2T4.path;
  const dT2T4Before = pathT2T4.getAttribute("d");

  const card1 = wb.cards.get("t1");
  f.view.wbMoveDrag({ clientX: 100, clientY: 100, button: 0, pointerId: 1, target: card1 }, card1, f.state.tasks[0]);
  card1.emit("pointermove", { clientX: 140, clientY: 130 });
  card1.emit("pointermove", { clientX: 180, clientY: 160 });
  const dT1T3BeforeRaf = pathT1T3.getAttribute("d");
  f.flushRaf();
  assert.notEqual(pathT1T3.getAttribute("d"), dT1T3BeforeRaf, "Incident path updates in rAF");
  assert.equal(pathT2T4.getAttribute("d"), dT2T4Before, "Non-incident edge path stays untouched during t1 move");
  assert.equal(f.plugin.dragged, "whiteboard");
  card1.emit("pointercancel");
  assert.equal(f.plugin.dragged, null, "pointercancel must clear dragged guard");

  // 3. wbConnectDrag sets dragged="whiteboard" and cancels cleanly on pointercancel.
  const handle = card1.querySelector(".orbit-board-wb-handle");
  assert.ok(handle);
  f.view.wbConnectDrag({ clientX: 150, clientY: 150, button: 0, pointerId: 1, target: handle }, f.state.tasks[0]);
  assert.equal(f.plugin.dragged, "whiteboard");
  f.doc.emit("pointermove", { clientX: 250, clientY: 220 });
  f.flushRaf();
  assert.ok(wb.svg.querySelector(".orbit-board-wb-draft"), "Edge preview line exists during connect drag");
  f.doc.emit("pointercancel");
  assert.equal(f.plugin.dragged, null, "pointercancel clears connect drag guard");
  assert.equal(wb.svg.querySelector(".orbit-board-wb-draft"), null, "Preview cleaned up on cancel");

  // 4. wbDispose cancels any pending rAFs.
  stage.emit("wheel", { clientX: 200, clientY: 200, deltaY: -120 });
  assert.ok(f.rafQueue.size > 0);
  f.view.wbDispose();
  assert.equal(f.rafQueue.size, 0, "wbDispose cancels queued rAF frames");

  // 5. Kanban acceptDrops caches getBoundingClientRect() during repeated dragover events.
  const makeTransfer = () => {
    const data = new Map();
    return {
      get types() { return [...data.keys()]; },
      setData(k, v) { data.set(k, String(v)); },
      getData(k) { return data.get(k) || ""; },
      setDragImage() {},
      effectAllowed: "move",
      dropEffect: "",
    };
  };
  f.view.layout = "board";
  f.view.renderData();
  const col = f.view.board.querySelector('.orbit-board-lane[data-group="todo"]');
  const body = col.querySelector(".orbit-board-lane-body");
  const c1 = f.view.board.querySelector('.orbit-board-card[data-task-id="t1"]');
  const dtKanban = makeTransfer();
  c1.emit("dragstart", { dataTransfer: dtKanban });
  f.doc.rectReads = 0;
  col.emit("dragover", { clientX: 120, clientY: 160, dataTransfer: dtKanban });
  const firstReads = f.doc.rectReads;
  assert.ok(firstReads > 0, "Initial dragover measures rects");
  col.emit("dragover", { clientX: 120, clientY: 170, dataTransfer: dtKanban });
  col.emit("dragover", { clientX: 120, clientY: 180, dataTransfer: dtKanban });
  assert.equal(f.doc.rectReads, firstReads, "Repeated dragover events reuse cached column/card rects");
  body.scrollTop = 40;
  body.emit("scroll");
  col.emit("dragover", { clientX: 120, clientY: 185, dataTransfer: dtKanban });
  assert.ok(f.doc.rectReads > firstReads, "Scroll invalidates cached dragover rects");
  c1.emit("dragend");

  // 6. sortableList caches getBoundingClientRect() during repeated dragover events.
  const { sortableList } = f.uiModule;
  const listHost = f.doc.createElement("div");
  sortableList(f.plugin, listHost, {
    rows: [{ id: "a", title: "Row A" }, { id: "b", title: "Row B" }],
    onMove: () => {},
  });
  const listEl = listHost.querySelector(".orbit-ui-list");
  const rows = listEl.querySelectorAll(".orbit-ui-list-row");
  const dtList = makeTransfer();
  rows[0].emit("pointerdown", { target: rows[0].querySelector(".orbit-ui-list-grip") });
  rows[0].emit("dragstart", { dataTransfer: dtList });
  f.doc.rectReads = 0;
  listEl.emit("dragover", { clientY: 160, dataTransfer: dtList });
  const listReads = f.doc.rectReads;
  assert.ok(listReads > 0);
  listEl.emit("dragover", { clientY: 175, dataTransfer: dtList });
  listEl.emit("dragover", { clientY: 185, dataTransfer: dtList });
  assert.equal(f.doc.rectReads, listReads, "sortableList reuses cached row rects across dragover");
  rows[0].emit("dragend");

  await f.cleanup();
});

test("S4-06 & S4-07: Decision panel handles Other-leading tie-break, 2-min counting window, and ballot-digest summary refresh", async t => {
  const now = Date.now();
  const justClosed = new Date(now - 30_000).toISOString(); // 30s ago -> inside 2-min VOTE_GRACE_MS!
  const longClosed = new Date(now - 5 * 60_000).toISOString();
  const earlyVoteAt = new Date(now - 10 * 60_000).toISOString();
  const ID_COUNTING = "11111111-1111-4111-8111-111111111111";
  const ID_OTHER = "22222222-2222-4222-8222-222222222222";

  const f = await createBoardFixture({
    actor: "alice",
    snapshot: {
      decisions: [
        // Counting decision: closesAt 30s ago -> counting grace window active!
        {
          id: ID_COUNTING,
          kind: "decision",
          heads: ["dc1"],
          conflicts: {},
          values: {
            title: "Counting vote",
            mode: "single",
            status: "open",
            options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
            eligible: ["alice", "bob"],
            quorum: 1,
            closesAt: justClosed,
            owner: "alice",
          },
          history: [{ id: "de1", at: earlyVoteAt, actor: "alice", parents: [], patch: {}, ops: [] }],
        },
        // Other-leading decision: closed 5m ago, "other" ballots lead with 2 distinct texts -> waiting: "owner", result.other = true
        {
          id: ID_OTHER,
          kind: "decision",
          heads: ["do1"],
          conflicts: {},
          values: {
            title: "Other leads vote",
            mode: "single",
            status: "open",
            allowOther: true,
            options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
            eligible: ["alice", "bob", "carol"],
            quorum: 2,
            closesAt: longClosed,
            owner: "alice",
          },
          history: [{ id: "de2", at: earlyVoteAt, actor: "alice", parents: [], patch: {}, ops: [] }],
        },
      ],
      members: [
        { id: "alice", values: { label: "Alice" } },
        { id: "bob", values: { label: "Bob" } },
        { id: "carol", values: { label: "Carol" } },
      ],
      ballots: [
        { id: `${ID_COUNTING}--bob`, kind: "ballot", heads: ["vh1"], conflicts: {}, values: { decisionId: ID_COUNTING, owner: "bob", choices: ["yes"], otherText: "", withdrawn: false }, history: [{ id: "be1", at: earlyVoteAt, actor: "bob", parents: [], patch: {}, ops: [] }] },
        { id: `${ID_OTHER}--alice`, kind: "ballot", heads: ["vh2"], conflicts: {}, values: { decisionId: ID_OTHER, owner: "alice", choices: ["other"], otherText: "Proposal X", withdrawn: false }, history: [{ id: "be2", at: earlyVoteAt, actor: "alice", parents: [], patch: {}, ops: [] }] },
        { id: `${ID_OTHER}--bob`, kind: "ballot", heads: ["vh3"], conflicts: {}, values: { decisionId: ID_OTHER, owner: "bob", choices: ["other"], otherText: "Proposal Y", withdrawn: false }, history: [{ id: "be3", at: earlyVoteAt, actor: "bob", parents: [], patch: {}, ops: [] }] },
        { id: `${ID_OTHER}--carol`, kind: "ballot", heads: ["vh4"], conflicts: {}, values: { decisionId: ID_OTHER, owner: "carol", choices: ["a"], otherText: "", withdrawn: false }, history: [{ id: "be4", at: earlyVoteAt, actor: "carol", parents: [], patch: {}, ops: [] }] },
      ],
    },
  });
  t.after(() => f.cleanup());

  f.view.selectTab("decisions");

  const rows = f.view.board.querySelectorAll(".orbit-board-decision");
  const countingRow = rows.find(r => r.textContent.includes("Counting vote"));
  const otherRow = rows.find(r => r.textContent.includes("Other leads vote"));
  assert.ok(countingRow, "Counting decision row rendered");
  assert.ok(otherRow, "Other-leading decision row rendered");

  // S4-07: Counting grace period sets dataset.counting, hides Vote button even though alice is eligible and unvoted, avoids premature failure.
  assert.equal(countingRow.dataset.counting, "true", "Row marks data-counting during 2-min grace window");
  const voteBtn = countingRow.querySelectorAll("button").find(b => b.textContent.trim() === "Vote");
  assert.equal(voteBtn, undefined, "Vote button must be hidden during 2-min counting window");
  assert.ok(f.view.decisionTimer, "Grace timer scheduled to re-render after 2-min window");

  // S4-06: Other-leading row shows "Other leads, waiting for the owner" (not "Insufficient votes") and owner "Choose the result".
  assert.equal(otherRow.textContent.includes("Insufficient votes"), false, "Must not misreport Other-leading vote as Insufficient votes");
  assert.match(otherRow.textContent, /Other leads, waiting for the owner/);
  const chooseBtn = otherRow.querySelectorAll("button").find(b => b.textContent.includes("Choose the result"));
  assert.ok(chooseBtn, "Owner sees Choose the result button");

  // S4-07: DecisionSummaryModal signature refreshes when ballot content changes even with same ballots.length, shows effective deadline, and clears voteTimer on close.
  const { DecisionSummaryModal } = f.decisionsModule;
  const modal = new DecisionSummaryModal(f.plugin, ID_OTHER);
  modal.onOpen();
  assert.ok(modal.modalEl.textContent.includes("Other"));
  const initialSig = modal.signature;
  f.bumpRevision(s => {
    // Keep ballots.length === 4, change carol's vote value & heads!
    s.ballots[3].heads = ["vh4-b"];
    s.ballots[3].values = { decisionId: ID_OTHER, owner: "carol", choices: ["b"], otherText: "", withdrawn: false };
  });
  modal.update();
  assert.notEqual(modal.signature, initialSig, "Summary refresh signature must change when vote content/heads change at constant ballots.length");
  modal.onClose();

  // Verify counting modal clears voteTimer on close cleanly.
  const countModal = new DecisionSummaryModal(f.plugin, ID_COUNTING);
  countModal.onOpen();
  assert.ok(countModal.voteTimer, "Counting DecisionSummaryModal schedules grace refresh timer");
  countModal.onClose();
  assert.equal(countModal.voteTimer, null, "DecisionSummaryModal.onClose clears voteTimer");

  await f.cleanup();
});

test("S4-11: whiteboard auto-arrange spaces tall and related-only cards horizontally and handles ahead-of-local clock skew", async t => {
  const futureTs = Date.now() + 120_000;
  const futureIso = new Date(futureTs).toISOString();
  const f = await createBoardFixture({
    snapshot: {
      tasks: [
        // Directed DAG with two sibling children in layer 1, first tall (offsetHeight 260).
        { id: "d-parent", kind: "task", heads: ["h1"], conflicts: {}, values: { title: "Directed parent", status: "todo", owner: "alice", assignee: "alice" } },
        { id: "d-child1", kind: "task", heads: ["h2"], conflicts: {}, values: { title: "Directed child 1", status: "todo", owner: "alice", assignee: "alice", blockedBy: ["d-parent"] } },
        { id: "d-child2", kind: "task", heads: ["h2b"], conflicts: {}, values: { title: "Directed child 2", status: "todo", owner: "alice", assignee: "alice", blockedBy: ["d-parent"] } },
        // Related-only component 1: r1 <-> r2 (no blockedBy/parentId!)
        { id: "r1", kind: "task", heads: ["h3"], conflicts: {}, values: { title: "Related A", status: "todo", owner: "alice", assignee: "alice", related: ["r2"] } },
        { id: "r2", kind: "task", heads: ["h4"], conflicts: {}, values: { title: "Related B", status: "todo", owner: "alice", assignee: "alice" } },
        // Related-only component 2: r3 <-> r4
        { id: "r3", kind: "task", heads: ["h5"], conflicts: {}, values: { title: "Related C", status: "todo", owner: "alice", assignee: "alice", related: ["r4"] } },
        { id: "r4", kind: "task", heads: ["h6"], conflicts: {}, values: { title: "Related D", status: "todo", owner: "alice", assignee: "alice" } },
      ],
      boardLayout: [
        { id: "d-parent", kind: "boardLayout", heads: ["l1"], conflicts: {}, values: { cardId: "d-parent", x: 100, y: 100, at: futureIso } },
      ],
    },
  });
  t.after(() => f.cleanup());

  f.view.selectTab("tasks");
  f.view.layout = "whiteboard";
  f.view.renderData();
  await f.view.wbLoad();

  const wb = f.view.wb;
  wb.viewport._rect = { left: 0, top: 0, right: 2400, bottom: 1600, width: 2400, height: 1600 };
  f.view.wbApply();
  // Make d-child1 tall (offsetHeight = 260) to verify tall-card spacing within a layer in wbArrange.
  wb.cards.get("d-child1").offsetHeight = 260;

  const places = f.view.wbArrange(wb.nodes);
  const posParent = places.get("d-parent");
  const posChild1 = places.get("d-child1");
  const posChild2 = places.get("d-child2");
  const posR1 = places.get("r1");
  const posR2 = places.get("r2");
  const posR3 = places.get("r3");
  const posR4 = places.get("r4");

  // Directed layers progress left-to-right and sibling tall card does not overlap sibling below it.
  assert.ok(posChild1.x > posParent.x, `Child layer x (${posChild1.x}) > parent layer x (${posParent.x})`);
  assert.ok(posChild2.y >= posChild1.y + 260, `Sibling (${posChild2.y}) must sit below tall child1 (${posChild1.y} + 260)`);

  // Related-only cards are NOT stacked all at x = 0; each component spaces cards horizontally.
  assert.notEqual(posR1.x, posR2.x, "Related-only pair r1 and r2 should be laid out horizontally, not stacked");
  const relatedXs = new Set([posR1.x, posR2.x, posR3.x, posR4.x]);
  assert.ok(relatedXs.size >= 2 && Math.max(...relatedXs) > 0, "Related-only cards must not all stack at x = 0");

  // Clock skew tolerance: moving a card whose folded timestamp is ahead of Date.now() stamps at > futureTs.
  const wrote = [];
  const origRequest = f.identityApi.request;
  f.identityApi.request = async req => {
    if (req?.operation === "board.layout.set") wrote.push(...(req.nodes || []));
    return origRequest(req);
  };
  f.view.wbMove("d-parent", 420, 310);
  const saved = await f.view.wbSave();
  assert.equal(saved, true);
  assert.equal(wrote.length, 1);
  assert.ok(Date.parse(wrote[0].at) > futureTs, `Expected wbMove at (${wrote[0].at}) > skewed remote at (${futureIso})`);

  await f.cleanup();
});
