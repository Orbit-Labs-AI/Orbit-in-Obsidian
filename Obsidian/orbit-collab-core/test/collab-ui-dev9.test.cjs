"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { loadLocal } = require("./load.cjs");
const { documentFixture, Component, host, cm } = require("./comment-dom.cjs");
const { createBoardFixture } = require("../../orbit-board/test/helpers/board-test-env.cjs");
const { createMockObsidian, createMockDocument, loadDecisionModule } = require("../../orbit-decisions/test/helpers/mock-env.cjs");

const taskGraph = require("../task-graph");
const relevance = require("../relevance");
const personalTasks = require("../../orbit-core/collab/personal-tasks");
const commentAnchor = require("../../orbit-core/collab/comment-anchor");
const { stackedRanges, formattedSectionMap, lineStarts } = require("../comment-ranges");
const { CommentsService } = require("../comments");
const { lineDiff, wordRanges } = require("../../orbit-core/ui/diff");
const { diffModel } = require("../../orbit-core/collab/changes");
const decisionsTally = require("../../orbit-core/collab/decisions-tally");

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

describe("0.1.0-dev.9 Collab UI bug fixes and cache invalidation", () => {
  it("orbit-board: bounds scroll/dragend listeners on board across renders & reuses cached panels across layout/tab switches", async () => {
    const f = await createBoardFixture({
      actor: "alice",
      snapshot: {
        revision: 1,
        members: [
          { id: "alice", values: { label: "Alice", aliases: ["@alice"] } },
          { id: "bob", values: { label: "Bob", aliases: ["@bob"] } },
        ],
        tasks: [],
        decisions: [],
        comments: [],
        ballots: [],
      },
    });

    try {
      f.state.tasks = [
        f.makeRecord("task", "task-1", { title: "Task 1", status: "todo", priority: "high", owner: "alice", assignee: "alice", assignees: ["alice"] }),
        f.makeRecord("task", "task-2", { title: "Task 2", status: "in-progress", priority: "medium", owner: "alice", assignee: "bob", assignees: ["bob"] }),
        f.makeRecord("task", "mention-1", { title: "Ping @alice on spec", status: "open", owner: "bob", assignee: "alice", assignees: ["alice"] }, {
          nativeKind: "mention",
          source: { path: "Notes/spec.md", line: 3, blockId: "m-1", structure: "paragraph" },
        }),
      ];
      f.state.decisions = [
        f.makeRecord("decision", UUID_1, {
          title: "Storage vote",
          status: "open",
          outcome: "",
          options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
          mode: "single",
          allowOther: false,
          eligible: ["alice", "bob"],
          quorum: 1,
          closesAt: "2099-01-01T00:00:00.000Z",
          owner: "bob",
        }),
      ];
      f.bumpRevision();

      const view = f.view;
      view.selectTab("tasks", "");
      const firstRow = view.board.querySelector('[data-task-id="task-1"]');
      assert.ok(firstRow, "task-1 row rendered in list layout");

      view.layout = "board";
      view.renderData(true);
      const firstCard = view.board.querySelector('[data-task-id="task-1"]');
      assert.ok(firstCard, "task-1 card rendered in board layout");

      // Switch across tabs and back to list & board layouts
      view.selectTab("mentions", "alice");
      const mentionList = view.panelList?.list;
      assert.ok(mentionList, "mentions panel list rendered");

      view.selectTab("decisions", "alice");
      view.selectTab("mentions", "alice");
      assert.equal(view.panelList?.list, mentionList, "mentions panel list reused across tab switch");

      view.selectTab("tasks", "");
      view.layout = "list";
      view.renderData(true);
      assert.equal(view.board.querySelector('[data-task-id="task-1"]'), firstRow, "list row DOM preserved across layout & tab switches");

      view.layout = "board";
      view.renderData(true);
      assert.equal(view.board.querySelector('[data-task-id="task-1"]'), firstCard, "kanban card DOM preserved across layout switches");

      const scrollListeners = view.board.listeners.get("scroll")?.size || 0;
      const dragendListeners = view.board.listeners.get("dragend")?.size || 0;
      assert.ok(scrollListeners <= 1, `expected <= 1 scroll listener on view.board, got ${scrollListeners}`);
      assert.ok(dragendListeners <= 1, `expected <= 1 dragend listener on view.board, got ${dragendListeners}`);

      view.invalidate();
      assert.equal(view.taskLists.size, 0, "invalidate clears cached taskLists");
      assert.equal(view.boardLanesByField.size, 0, "invalidate clears cached boardLanesByField");
      assert.equal(view.panelLists.size, 0, "invalidate clears cached panelLists");
    } finally {
      f.cleanup();
    }
  });

  it("orbit-board: decisionRelated matches non-composite ballot IDs via values.decisionId/owner and ignores withdrawn/conflicted ballots", async () => {
    const f = await createBoardFixture({
      actor: "alice",
      snapshot: {
        revision: 1,
        members: [
          { id: "alice", values: { label: "Alice", aliases: ["@alice"] } },
          { id: "bob", values: { label: "Bob", aliases: ["@bob"] } },
        ],
        tasks: [],
        decisions: [],
        comments: [],
        ballots: [],
      },
    });

    try {
      f.state.decisions = [
        f.makeRecord("decision", UUID_1, {
          title: "Open team RFC",
          status: "closed",
          outcome: "opt-a",
          options: [{ id: "opt-a", label: "Option A" }, { id: "opt-b", label: "Option B" }],
          mode: "single",
          allowOther: false,
          eligible: [],
          quorum: 1,
          closesAt: "2026-10-01T00:00:00.000Z",
          owner: "bob",
        }),
        f.makeRecord("decision", UUID_2, {
          title: "Withdrawn ballot RFC",
          status: "closed",
          outcome: "opt-a",
          options: [{ id: "opt-a", label: "Option A" }, { id: "opt-b", label: "Option B" }],
          mode: "single",
          allowOther: false,
          eligible: [],
          quorum: 1,
          closesAt: "2026-10-01T00:00:00.000Z",
          owner: "bob",
        }),
      ];
      // Non-composite UUID ballot IDs rather than `${decisionId}--${actor}`
      f.state.ballots = [
        f.makeRecord("ballot", "99999999-9999-4999-8999-999999999991", {
          decisionId: UUID_1,
          owner: "alice",
          choices: ["opt-a"],
          otherText: "",
          withdrawn: false,
        }, {
          history: [{ id: "b1", parents: [], at: "2026-09-30T00:00:00.000Z", actor: "alice", patch: { decisionId: UUID_1, choices: ["opt-a"], withdrawn: false } }],
        }),
        f.makeRecord("ballot", "99999999-9999-4999-8999-999999999992", {
          decisionId: UUID_2,
          owner: "alice",
          choices: [],
          otherText: "",
          withdrawn: true,
        }, {
          history: [{ id: "b2", parents: [], at: "2026-09-30T00:00:00.000Z", actor: "alice", patch: { decisionId: UUID_2, choices: [], withdrawn: true } }],
        }),
      ];
      f.bumpRevision();

      f.view.selectTab("decisions", "@me");
      const html = f.view.board.textContent;
      // Closed groups are folded by default; inspect decisionMatches directly via decisionContext.
      const snap = f.plugin.snapshot();
      const ctx = f.view.decisionContext(snap);
      assert.equal(f.view.decisionMatches(f.state.decisions[0], snap, ctx, "@me", ""), true, "active non-composite ballot marks closed decision related to voter");
      assert.equal(f.view.decisionMatches(f.state.decisions[1], snap, ctx, "@me", ""), false, "withdrawn non-composite ballot does not mark closed decision related");
      assert.equal(typeof html, "string");
    } finally {
      f.cleanup();
    }
  });

  it("orbit-board: TaskDetailModal clears copyTimer on close without mutating closed control", async () => {
    const f = await createBoardFixture({
      actor: "alice",
      snapshot: {
        revision: 1,
        members: [{ id: "alice", values: { label: "Alice", aliases: ["@alice"] } }],
        tasks: [],
        decisions: [],
        comments: [],
        ballots: [],
      },
    });
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const scheduled = [];
    const cleared = [];
    globalThis.setTimeout = (fn, delay) => {
      const t = { fn, delay };
      scheduled.push(t);
      return t;
    };
    globalThis.clearTimeout = handle => {
      if (handle) cleared.push(handle);
    };

    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { clipboard: { writeText: async () => {} } },
    });

    try {
      f.identityApi.refresh = async () => {};
      const taskRec = f.makeRecord("task", "task-copy", { title: "Copy link check", status: "todo", owner: "alice", assignee: "alice", assignees: ["alice"], note: "Notes/task.md" });
      f.state.tasks = [taskRec];
      f.bumpRevision();

      await f.plugin.openTask("task-copy");
      const modal = [...f.plugin.modals][0];
      assert.ok(modal, "TaskDetailModal opened");
      const btn = f.doc.createElement("button");
      const lbl = f.doc.createElement("span");
      lbl.className = "orbit-ui-btn-label";
      lbl.textContent = "Copy link";
      btn.appendChild(lbl);
      await modal.copyLink(taskRec, btn);
      assert.equal(lbl.textContent, "Copied");
      assert.ok(modal.copyLinkTimer, "copyLinkTimer scheduled");
      const timerRef = modal.copyLinkTimer;
      modal.close();
      assert.ok(cleared.includes(timerRef), "copyLinkTimer cleared on close()");
    } finally {
      if (origDescriptor) Object.defineProperty(globalThis, "navigator", origDescriptor);
      else delete globalThis.navigator;
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
      f.cleanup();
    }
  });

  it("orbit-decisions: DecisionCardChild re-renders across deadline & grace-period transitions and CreateDecisionModal preserves custom 2-option IDs + editor focus", () => {
    const obsidian = createMockObsidian();
    const core = loadDecisionModule("core.js", obsidian);
    const card = loadDecisionModule("card.js", obsidian);
    const modals = loadDecisionModule("modals.js", obsidian);

    let nowMs = Date.parse("2026-11-14T12:00:00.000Z");
    const closesAt = "2026-11-14T12:01:00.000Z";
    const decision = {
      id: UUID_1,
      kind: "decision",
      heads: ["h1"],
      conflicts: {},
      tiebreak: null,
      archived: null,
      history: [{ id: "h1", parents: [], at: "2026-11-14T11:00:00.000Z", actor: "alice", patch: { status: "open" } }],
      values: {
        title: "Runtime migration",
        options: [{ id: "opt-a", label: "Approve" }, { id: "opt-b", label: "Reject" }],
        mode: "single",
        allowOther: false,
        eligible: ["alice", "bob"],
        quorum: 1,
        closesAt,
        status: "open",
        outcome: "",
        rationale: "",
        taskId: "",
        links: [],
        priority: "none",
        permission: "team",
        owner: "alice",
      },
    };
    const ballot = {
      id: `${UUID_1}--bob`,
      kind: "ballot",
      heads: ["b1"],
      conflicts: {},
      history: [{ id: "b1", parents: [], at: "2026-11-14T11:30:00.000Z", actor: "bob", patch: { decisionId: UUID_1, choices: ["opt-a"], withdrawn: false } }],
      values: { decisionId: UUID_1, choices: ["opt-a"], otherText: "", withdrawn: false, owner: "bob" },
    };

    const origNow = Date.now;
    Date.now = () => nowMs;
    try {
      const api = {
        version: 1,
        workspace: { version: 1 },
        getActor: () => "alice",
        team: () => ({ decisionFormat: 2, tieBreaker: "" }),
        list: kind => (kind === "decision" ? [decision] : kind === "ballot" ? [ballot] : []),
        get: (kind, id) => (kind === "decision" && id === UUID_1 ? decision : kind === "ballot" && id === `${UUID_1}--bob` ? ballot : null),
        mutate: async () => decision,
        refresh: async () => {},
        errors: () => [],
        getMembers: () => [{ login: "alice" }, { login: "bob" }],
      };
      const app = { plugins: { plugins: { "orbit-identity": { api } } }, workspace: { on: () => () => {} } };
      const plugin = { app, modals: new Set(), renderers: new Set(), registerEvent() {}, openDecision() {}, resolve() {} };

      const cardEl = createMockDocument().createElement("div");
      const child = new card.DecisionCardChild(cardEl, plugin, UUID_1, "Notes/rfc.md");
      child.onload();
      const keyBeforeDeadline = child.cardKeyShown;
      assert.equal(child.voteButton.hidden, false, "Vote button visible before deadline");

      // Cross closesAt into 2-minute counting grace window without any head change
      nowMs = Date.parse("2026-11-14T12:01:30.000Z");
      child.update();
      const keyDuringGrace = child.cardKeyShown;
      assert.notEqual(keyDuringGrace, keyBeforeDeadline, "cardKey changes when crossing closesAt into grace window");
      assert.equal(child.voteButton.hidden, true, "Vote button hides on grace transition");

      // Cross VOTE_GRACE_MS into ended state without any head change
      nowMs = Date.parse("2026-11-14T12:04:00.000Z");
      child.update();
      assert.notEqual(child.cardKeyShown, keyDuringGrace, "cardKey changes when grace period expires");
      child.unload();

      // CreateDecisionModal option IDs + editor focus restore on cancel
      let focused = 0;
      const fakeEditor = { focus() { focused++; } };
      const createModal = new modals.CreateDecisionModal(plugin, { editor: fakeEditor, path: "Notes/rfc.md" }, "alice");
      const mockHead = createModal.contentEl.ownerDocument?.head;
      if (mockHead) mockHead.insertBefore ||= child => mockHead.appendChild?.(child);
      createModal.onOpen();
      createModal.titleInput.value = "Custom two options";
      createModal.presetInput = { value: "yesno" };
      createModal.optionsInput.value = "Ship now\nHold for Q1";
      const builtCustom = createModal.definition();
      assert.deepEqual(builtCustom.options.map(o => o.id), ["option-1", "option-2"], "custom 2-option labels receive distinct option-1/option-2 IDs");

      createModal.optionsInput.value = "Yes\nNo";
      const builtDefault = createModal.definition();
      assert.deepEqual(builtDefault.options.map(o => o.id), ["yes", "no"], "untouched Yes/No labels keep yes/no IDs");

      createModal.onClose();
      assert.equal(focused, 1, "closing CreateDecisionModal without saving restores editor focus");

      // Verify tallyDecision and decisionState cache invalidation on ballot edits and withdrawal
      const ballots = [ballot];
      const s1 = decisionsTally.decisionState(decision, ballots, { team: { decisionFormat: 2, tieBreaker: "" }, now: Date.parse("2026-11-14T12:04:00.000Z") });
      assert.equal(s1.outcome, "opt-a");

      const updatedBallots = [{
        ...ballot,
        heads: ["b2"],
        history: [...ballot.history, { id: "b2", parents: ["b1"], at: "2026-11-14T12:00:30.000Z", actor: "bob", patch: { choices: ["opt-b"], withdrawn: false } }],
        values: { ...ballot.values, choices: ["opt-b"] },
      }];
      const s2 = decisionsTally.decisionState(decision, updatedBallots, { team: { decisionFormat: 2, tieBreaker: "" }, now: Date.parse("2026-11-14T12:04:00.000Z") });
      assert.equal(s2.outcome, "opt-b", "decisionState invalidates when ballot head/choice updates");
      assert.equal(typeof core.VOTE_GRACE_MS, "number");
    } finally {
      Date.now = origNow;
    }
  });

  it("orbit-comments: CommentsService clears confirm timers on dispose/clearConfirmation and readingRail clamps out-of-bounds provisional anchors", () => {
    const cleared = [];
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = (fn, ms) => ({ fn, ms });
    globalThis.clearTimeout = t => { if (t) cleared.push(t); };

    try {
      const app = {
        vault: { getAbstractFileByPath: () => null, adapter: { read: async () => "", write: async () => {} } },
        workspace: { on: () => () => {} },
        plugins: { plugins: {} },
      };
      const hostPlugin = {
        app,
        getActor: () => "alice",
        deviceId: () => "dev-1",
        journal: { list: () => [], revision: () => 1 },
        workspaceService: {},
      };
      const service = new CommentsService(hostPlugin);
      service.deviceId = () => "dev-1";
      const root = {
        id: "c1",
        heads: ["h1"],
        conflicts: {},
        values: {
          documentId: "c1",
          parentId: "",
          owner: "alice",
          resolved: false,
          deleted: false,
          anchor: { kind: "range", path: "Notes/doc.md", quote: "original wording", from: 0, to: 16, prefix: "before ", suffix: " after" },
        },
      };
      const docInfo = { source: { path: "Notes/doc.md" } };
      const fuzzyResult = {
        status: "attached",
        exact: false,
        strong: true,
        from: 10,
        to: 25,
        quote: "revised wording",
      };
      service.confirm(root, fuzzyResult, docInfo, "hash-1", new Set(["alice"]), []);
      const entry = service.confirmations.get("c1");
      assert.ok(entry?.timer, "confirm() schedules confirmation timer");
      const timerRef = entry.timer;
      service.dispose();
      assert.ok(cleared.includes(timerRef), "dispose() clears pending confirmation timer");
      assert.equal(service.confirmations.size, 0, "dispose() clears confirmations map");
    } finally {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }

    // readingRail out-of-bounds provisional anchor clamping
    const doc = documentFixture();
    const owner = new Component();
    owner.load();
    const marginMod = loadLocal(path.resolve(__dirname, "../../orbit-comments/src/margin.js"), host, { overrides: cm });
    const scroller = doc.createElement("div");
    scroller.style.removeProperty ||= key => { delete scroller.style[key]; };
    doc.body.appendChild(scroller);
    const shortText = "Short line.";
    const commentsPlugin = {
      app: { plugins: { plugins: {} }, workspace: { on: () => () => {} } },
      settings: { marginAutoFold: true, showResolved: false },
      rails: new Set(),
      sourceSnapshots: new Map([["Notes/short.md", { text: shortText }]]),
      readingSections: new Map(),
      provider: () => null,
      hasBoard: () => false,
      coldThreads: () => 0,
      renderedSections: () => [],
    };
    const markdownView = { file: { path: "Notes/short.md" }, previewMode: { rerender() {} } };
    const rail = marginMod.readingRail(commentsPlugin, markdownView, scroller);
    rail.adapter.provisional("prov-1", { kind: "range", path: "Notes/short.md", from: 9999, to: 10020 }, rail);
    assert.equal(rail.lines.get("prov-1"), 0, "clamps out-of-bounds anchor.from to document length without throwing RangeError");
    rail.destroy();
  });

  it("shared modules: invalidates caches cleanly across mutations in task-graph, relevance, personal-tasks, comment-anchor, diff, and changes", () => {
    // 1. task-graph in-place mutation invalidation
    const tasks = [
      { id: "t1", nativeKind: "task", conflicts: {}, values: { title: "T1", parentId: "", blockedBy: [], related: [] } },
      { id: "t2", nativeKind: "task", conflicts: {}, values: { title: "T2", parentId: "t1", blockedBy: [], related: [] } },
      { id: "t3", nativeKind: "task", conflicts: {}, values: { title: "T3", parentId: "", blockedBy: [], related: [] } },
    ];
    assert.equal(taskGraph.refusal(tasks, "parent", "t2", "t1"), "This would close a cycle of subtasks and prerequisites.");
    assert.equal(taskGraph.edgesOf(tasks).length, 1);

    // Mutate related & parentId in place on the same array reference
    tasks[1].values.parentId = "";
    tasks[2].values.related = ["t1"];
    assert.equal(taskGraph.refusal(tasks, "parent", "t2", "t1"), "");
    assert.equal(taskGraph.edgesOf(tasks).some(e => e.kind === "related"), true, "edgesOf detects in-place related mutation");

    // 2. relevance in-place mutation & returned Set isolation
    const relRecords = [
      { id: "m1", nativeKind: "mention", conflicts: {}, source: { path: "Doc.md" }, values: { mentions: ["alice"] } },
      { id: "task-a", nativeKind: "task", conflicts: {}, values: { status: "todo", owner: "bob", assignees: ["alice"], sourceId: "", mentions: [] } },
    ];
    const conv1 = relevance.convertedMentions(relRecords);
    assert.equal(conv1.has("m1"), false);
    conv1.add("mutated-externally");
    assert.equal(relevance.convertedMentions(relRecords).has("mutated-externally"), false, "caller Set mutation does not corrupt cache");
    relRecords[1].values.sourceId = "m1";
    assert.equal(relevance.convertedMentions(relRecords).has("m1"), true, "convertedMentions detects in-place sourceId update");

    // 3. personal-tasks returned value isolation & updatePersonalTask round-trip
    let pDoc = "---\norbit_kind: personal-tasks\n---\n\n" + personalTasks.emptyRegion("\n");
    pDoc = personalTasks.appendTask(pDoc, {
      version: 1,
      id: UUID_1,
      status: "todo",
      owner: "alice",
      title: "Original title",
      assignees: ["alice"],
      editors: [],
      permission: "team",
      priority: "high",
    }, "Body text.");
    const parsed1 = personalTasks.parsePersonalTasks(pDoc);
    parsed1.tasks[0].data.title = "Mutated by caller";
    parsed1.tasks[0].data.assignees.push("mallory");
    const parsed2 = personalTasks.parsePersonalTasks(pDoc);
    assert.equal(parsed2.tasks[0].data.title, "Original title", "parsePersonalTasks cache is isolated from caller object mutation");
    assert.deepEqual(parsed2.tasks[0].data.assignees, ["alice"], "parsePersonalTasks cache is isolated from caller array mutation");

    // 4. comment-anchor & comment-ranges invalidation on text & anchor edits
    const specText = "# Spec\n\nAlpha target phrase one.\n\nMiddle paragraph.\n\nAlpha target phrase one.\n";
    const phrase = "Alpha target phrase one.";
    const secondOffset = specText.lastIndexOf(phrase);
    const anchor = commentAnchor.captureAnchor("Notes/spec.md", specText, { from: secondOffset, to: secondOffset + phrase.length });
    const resolved1 = commentAnchor.resolveAnchor(anchor, specText);
    assert.equal(resolved1.from, secondOffset, "disambiguates second duplicate quote accurately");

    const editedText = "Inserted preface line.\n\n" + specText;
    const resolved2 = commentAnchor.resolveAnchor(anchor, editedText);
    assert.equal(resolved2.from, secondOffset + "Inserted preface line.\n\n".length, "shifts resolved offset after prefix edit");

    const stacked = stackedRanges([{ id: "th-1", from: resolved2.from, to: resolved2.to, owner: "alice" }], editedText.length);
    assert.equal(stacked.length, 1);
    assert.equal(stacked[0].from, resolved2.from);
    assert.ok(lineStarts(editedText).length >= 8);
    const secRaw = "Paragraph with **bold** and *italic* phrasing inside one section.";
    const secRendered = "Paragraph with bold and italic phrasing inside one section.";
    const secMap = formattedSectionMap(secRaw, { lineStart: 0, lineEnd: 0 }, secRendered);
    assert.ok(secMap, "formattedSectionMap maps formatted paragraph section offsets");

    // 5. diff.js `{ words: false }` followed by `{ words: true }` + changes.js diffModel `(oidA, oidB, props)`
    const beforeDoc = "---\ntitle: V1\n---\nLine one old value\nShared line\n";
    const afterDoc = "---\ntitle: V2\n---\nLine one new value\nShared line\n";
    const plainDiff = lineDiff(beforeDoc, afterDoc, { words: false });
    assert.equal(plainDiff.hunks[0].words, null, "words:false defers word spans");

    const wordDiffRes = lineDiff(beforeDoc, afterDoc, { words: true });
    assert.ok(Array.isArray(wordDiffRes.hunks[0].words), "words:true computes word spans even after cached words:false call");
    assert.ok(wordRanges("old value", "new value").removed.length > 0);

    const mBody = diffModel(wordDiffRes, { oidA: "oid-1", oidB: "oid-2", props: false });
    const mProps = diffModel(wordDiffRes, { oidA: "oid-1", oidB: "oid-2", props: true });
    const bodyChangeRows = mBody.segments.flatMap(s => s.rows || []).filter(r => r.kind === "change");
    const propsChangeRows = mProps.segments.flatMap(s => s.rows || []).filter(r => r.kind === "change");
    assert.ok(propsChangeRows.length > bodyChangeRows.length, "props:true includes frontmatter changes separately from props:false cache");
  });
});
