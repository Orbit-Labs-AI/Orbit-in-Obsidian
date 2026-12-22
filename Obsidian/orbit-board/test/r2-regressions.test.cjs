"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");

const ORBIT_SHARED = Symbol.for("orbit.shared.v1");

test("BN-P1-3 & BN-P1-6: Board openDetail rolls back on mount error, scopes closeSelf per instance, and router merges 2nd-arg options", async t => {
  const f = await createBoardFixture({
    snapshot: {
      tasks: [
        { id: "t1", kind: "task", heads: ["h1"], conflicts: {}, values: { title: "Task One", status: "todo", owner: "alice", assignee: "alice" } },
      ],
      decisions: [
        { id: "d1", kind: "decision", heads: ["dh1"], conflicts: {}, values: { title: "Dec One", status: "open", owner: "alice", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] } },
      ],
    },
  });
  t.after(() => f.cleanup());

  let staleClose = null;
  let mountCalls = 0;
  f.app.plugins.plugins["orbit-decisions"] = {
    api: {
      version: 1,
      openDecision: () => true,
      mountDecisionDetail: (_box, id, opts) => {
        mountCalls += 1;
        if (mountCalls === 1) throw new Error("mount exploded");
        staleClose = opts.close;
        return { destroy() {} };
      },
    },
  };

  assert.throws(() => f.view.openDetail("decision", "d1"), /mount exploded/);
  assert.equal(f.view.activeDetail, null, "Failed openDetail must clear activeDetail");
  assert.equal(f.view.splitEl, null, "Failed openDetail must remove splitEl");
  assert.equal(f.view.detailEl, null, "Failed openDetail must clear detailEl");
  assert.equal(f.view.board.parentNode, f.view.contentEl, "Failed openDetail must restore board to contentEl");

  assert.equal(f.view.openDetail("decision", "d1"), true);
  assert.equal(typeof staleClose, "function");
  assert.equal(f.view.openDetail("task", "t1"), true);
  const currentEntry = f.view.activeDetail;
  staleClose();
  assert.equal(f.view.activeDetail, currentEntry, "Stale closeSelf from previous pane must not close the newly opened detail pane");
  f.view.closeDetail();

  const seenCalls = [];
  const origOpenDecision = f.plugin.openDecision.bind(f.plugin);
  f.plugin.openDecision = async (id, opts) => { seenCalls.push({ id, opts }); return true; };
  const router = f.app[ORBIT_SHARED].router;
  await router.open("board.openDecision", { id: "d1" }, { ballot: true, discussion: true, commentId: "c9" });
  f.plugin.openDecision = origOpenDecision;
  assert.equal(seenCalls.length, 1);
  assert.equal(seenCalls[0].id, "d1");
  assert.equal(seenCalls[0].opts.inBoard, true);
  assert.equal(seenCalls[0].opts.ballot, true);
  assert.equal(seenCalls[0].opts.discussion, true);
  assert.equal(seenCalls[0].opts.commentId, "c9");
});

test("RC-3: OrbitBoardView.openSaveView opens SaveViewModal and built styles preserve dialog, narrow-pane, and notice-hover rules", async t => {
  const fs = require("node:fs");
  const path = require("node:path");
  const f = await createBoardFixture({
    snapshot: {
      tasks: [
        { id: "t1", kind: "task", heads: ["h1"], conflicts: {}, values: { title: "Task One", status: "todo", owner: "alice", assignee: "alice" } },
      ],
    },
  });
  t.after(() => f.cleanup());

  assert.equal(typeof f.view.openSaveView, "function");
  f.view.setOpt("filters", { status: ["todo", "in-progress"], due: ["overdue"] }, "tasks");
  let openedModal = null;
  const origOpen = f.modalsModule.SaveViewModal.prototype.open;
  f.modalsModule.SaveViewModal.prototype.open = function captureOpen() { openedModal = this; return origOpen.call(this); };
  try {
    f.view.openSaveView();
  } finally {
    f.modalsModule.SaveViewModal.prototype.open = origOpen;
  }
  assert.ok(openedModal, "openSaveView must open SaveViewModal");
  assert.equal(openedModal.view.unshared.length, 2, "multi-value status and due filters should be reported as unshared");
  openedModal.close();

  const css = fs.readFileSync(path.resolve(__dirname, "../styles.css"), "utf8");
  assert.match(css, /scroll-padding-block:\s*16px 84px/, "dialog scroll-padding-block must allow scrolling bottom fields into view");
  assert.match(css, /@container orbit-board \(max-width:\s*480px\)/, "narrow-pane container rule must be present");
  assert.match(css, /min-width:\s*min\(5em,\s*100%\)/, "narrow-pane title min-width floor must prevent 1-char vertical collapse");
  assert.match(css, /\.orbit-board-notice[\s\S]*?>\s*\.orbit-ui-cell\.mod-detail\.is-meta\s*\{[^}]*margin-top:\s*0/, "notice meta row must stay flush under title");
  assert.match(css, /\.orbit-board-hover-actions\s*\{[^}]*background-image:\s*linear-gradient/, "hover actions must keep gradient fade over notice chips");
  assert.match(css, /\.orbit-board-editor-relations\s*>\s*\.orbit-ui-field\s*>\s*button\.orbit-ui-btn\s*\{[^}]*align-self:\s*flex-start/, "Relations picker buttons must left-align in New task dialog");
  assert.match(css, /\.orbit-board-wb-hit\s*\{[^}]*vector-effect:\s*non-scaling-stroke/, "whiteboard edge hit path must keep non-scaling-stroke at low zoom");
  assert.match(css, /\.orbit-board-audience\s*\{[^}]*gap:\s*2px/, "message board audience toggles must keep compact 2px gap");
});
