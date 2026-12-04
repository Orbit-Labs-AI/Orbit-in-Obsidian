"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { emptyRegion, appendTask, BEGIN, END } = require("../../orbit-core/collab/personal-tasks");
const { migratePersonalTasks, readDbRecords } = require("../src/task-db");

const ORBIT_SHARED = Symbol.for("orbit.shared.v1");
const TASK_ID_1 = "11111111-1111-4111-8111-111111111111";
const TASK_ID_2 = "22222222-2222-4222-8222-222222222222";
const TASK_FILE_A = "团队/成员与分工/Alice (@alice)/任务与待办.md";
const TASK_FILE_B = "团队/成员与分工/Bob (@bob)/任务与待办.md";

function makeTaskData(id, title, extra = {}) {
  return {
    version: 1, id, title, status: "todo", owner: "alice", assignees: ["alice"], editors: [],
    permission: "team", priority: "medium",
    createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z",
    ...extra,
  };
}

function buildPersonalDoc(tasks, { prefix = "", suffix = "" } = {}) {
  let doc = `${prefix}${emptyRegion("\n")}${suffix}`;
  for (const t of tasks) doc = appendTask(doc, t, t.body || "");
  return doc;
}

function mockVault(filesMap, adapter = {}) {
  const files = new Map(filesMap);
  const modified = [];
  const fileObjs = [...files.keys()].map(p => ({ path: p }));
  return {
    files, modified,
    vault: {
      adapter,
      getMarkdownFiles: () => fileObjs,
      read: async f => files.get(f.path),
      modify: async (f, text) => { modified.push({ path: f.path, text }); files.set(f.path, text); },
    },
  };
}

test("#143: migratePersonalTasks batches via store.upsertMany and falls back cleanly to store.upsert", async () => {
  const doc = buildPersonalDoc([makeTaskData(TASK_ID_1, "First task"), makeTaskData(TASK_ID_2, "Second task")]);
  const calls = [];
  const storeMany = {
    list: () => [],
    upsertMany: async (records, opts) => { calls.push({ count: records.length, ids: records.map(r => r.id), opts }); },
  };
  const { vault } = mockVault([[TASK_FILE_A, doc]]);
  const app = { vault, [ORBIT_SHARED]: { unifiedStore: storeMany } };
  const res = await migratePersonalTasks(app, { getActor: () => "alice" }, { dryRun: false });
  assert.equal(res.newTasks, 2);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].ids, [TASK_ID_2, TASK_ID_1]);
  assert.equal(calls[0].opts.op, "migrate");

  const upsertCalls = [];
  const storeSingle = {
    list: () => [],
    upsert: async (rec, opts) => { upsertCalls.push({ id: rec.id, silent: opts.silent }); },
  };
  const app2 = { vault, [ORBIT_SHARED]: { unifiedStore: storeSingle } };
  await migratePersonalTasks(app2, { getActor: () => "alice" }, { dryRun: false });
  assert.deepEqual(upsertCalls, [
    { id: TASK_ID_2, silent: true },
    { id: TASK_ID_1, silent: false },
  ]);
});

test("BN-P0-1: migratePersonalTasks writes DB before rewriting Markdown and refuses when DB write fails or writer is missing", async () => {
  const doc = buildPersonalDoc([makeTaskData(TASK_ID_1, "Critical task")]);

  const vFail = mockVault([[TASK_FILE_A, doc]]);
  const failingStore = {
    list: () => [],
    upsertMany: async () => { throw new Error("disk full"); },
  };
  await assert.rejects(
    () => migratePersonalTasks({ vault: vFail.vault, [ORBIT_SHARED]: { unifiedStore: failingStore } }, { getActor: () => "alice" }, { dryRun: false, rewriteSources: true }),
    /disk full/,
  );
  assert.equal(vFail.modified.length, 0, "Markdown must stay untouched when DB write fails");
  assert.equal(vFail.files.get(TASK_FILE_A), doc);

  const vNoWriter = mockVault([[TASK_FILE_A, doc]], {});
  await assert.rejects(
    () => migratePersonalTasks({ vault: vNoWriter.vault }, { getActor: () => "alice" }, { dryRun: false, rewriteSources: true }),
    /task database writer unavailable/,
  );
  assert.equal(vNoWriter.modified.length, 0, "Markdown must stay untouched when no DB writer exists");

  const order = [];
  const vOk = mockVault([[TASK_FILE_A, doc]]);
  const origModify = vOk.vault.modify;
  vOk.vault.modify = async (f, text) => { order.push("modify"); return origModify(f, text); };
  const okStore = {
    list: () => [],
    upsertMany: async () => { order.push("db"); },
  };
  await migratePersonalTasks({ vault: vOk.vault, [ORBIT_SHARED]: { unifiedStore: okStore } }, { getActor: () => "alice" }, { dryRun: false, rewriteSources: true });
  assert.deepEqual(order, ["db", "modify"], "DB write must complete before Markdown rewrite");
});

test("BN-P1-1: readDbRecords orders JSONL events by (at, rev), supports top-level delete, dedupes cross-file IDs, and never wipes shard on read error", async () => {
  const shards = new Map([
    ["Collaboration/tasks-db/2026-12/z-older.jsonl", `${JSON.stringify({ op: "upsert", at: "2026-12-01T10:00:00.000Z", rev: 1, record: { id: TASK_ID_1, title: "Old title" } })}\n${JSON.stringify({ op: "upsert", at: "2026-12-01T10:00:00.000Z", rev: 1, record: { id: TASK_ID_2, title: "To be deleted" } })}\n`],
    ["Collaboration/tasks-db/2026-12/a-newer.jsonl", `${JSON.stringify({ op: "upsert", at: "2026-12-02T10:00:00.000Z", rev: 2, record: { id: TASK_ID_1, title: "Newer title" } })}\n${JSON.stringify({ op: "delete", id: TASK_ID_2, at: "2026-12-02T11:00:00.000Z", rev: 2 })}\n`],
  ]);
  const listAdapter = {
    list: async p => (p.endsWith("2026-12") ? { folders: [], files: [...shards.keys()] } : { folders: ["Collaboration/tasks-db/2026-12"], files: [] }),
    read: async p => shards.get(p),
  };
  const { records } = await readDbRecords({ vault: { adapter: listAdapter } }, {});
  assert.equal(records.length, 1);
  assert.equal(records[0].id, TASK_ID_1);
  assert.equal(records[0].title, "Newer title");

  const dupA = buildPersonalDoc([makeTaskData(TASK_ID_1, "Dup A")]);
  const dupB = buildPersonalDoc([makeTaskData(TASK_ID_1, "Dup B")]);
  const migratedIds = [];
  const dedupStore = { list: () => [], upsertMany: async list => { migratedIds.push(...list.map(r => r.id)); } };
  const vDup = mockVault([[TASK_FILE_A, dupA], [TASK_FILE_B, dupB]]);
  const resDup = await migratePersonalTasks({ vault: vDup.vault, [ORBIT_SHARED]: { unifiedStore: dedupStore } }, { getActor: () => "alice" }, { dryRun: false });
  assert.equal(resDup.newTasks, 1);
  assert.equal(resDup.existingTasks, 1);
  assert.deepEqual(migratedIds, [TASK_ID_1]);

  let wroteShard = false;
  const brokenAdapter = {
    exists: async () => true,
    mkdir: async () => {},
    read: async () => { throw new Error("EIO read failure"); },
    write: async () => { wroteShard = true; },
  };
  const vReadErr = mockVault([[TASK_FILE_A, dupA]], brokenAdapter);
  await assert.rejects(
    () => migratePersonalTasks({ vault: vReadErr.vault }, { getActor: () => "alice" }, { dryRun: false, rewriteSources: true }),
    /EIO read failure/,
  );
  assert.equal(wroteShard, false, "Existing shard must never be overwritten when read fails");
  assert.equal(vReadErr.modified.length, 0);
});

test("BN-P1-2: rewriteSources preserves fenced fake markers and handwritten prose outside the real managed region", async () => {
  const prefix = `# Personal notes\n\n\`\`\`markdown\n${BEGIN}\nfake example\n${END}\n\`\`\`\n\nKeep this handwritten paragraph.\n\n`;
  const suffix = "\n\nTrailing handwritten note.\n";
  const doc = buildPersonalDoc([makeTaskData(TASK_ID_1, "Migrated task")], { prefix, suffix });
  const v = mockVault([[TASK_FILE_A, doc]]);
  const store = { list: () => [], upsertMany: async () => {} };
  await migratePersonalTasks({ vault: v.vault, [ORBIT_SHARED]: { unifiedStore: store } }, { getActor: () => "alice" }, { dryRun: false, rewriteSources: true });
  assert.equal(v.modified.length, 1);
  const rewritten = v.files.get(TASK_FILE_A);
  assert.ok(rewritten.startsWith(prefix), "Handwritten prefix including fenced fake markers must remain intact");
  assert.ok(rewritten.includes("Trailing handwritten note."), "Handwritten suffix must remain intact");
  assert.ok(rewritten.includes("任务已迁移至结构化看板数据库"));
});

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
