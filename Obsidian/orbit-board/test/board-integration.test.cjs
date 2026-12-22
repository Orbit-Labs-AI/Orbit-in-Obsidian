"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { dialogHost } = require("../../orbit-decisions/test/helpers/dialogs-host.cjs");
const { startupScheduler } = require(path.resolve(__dirname, "../../orbit-core/runtime/startup.js"));

const overlays = doc => {
  const found = [];
  const walk = node => { for (const child of node.children || []) { if (child.classList?.contains("orbit-ui-overlay")) found.push(child); walk(child); } };
  walk(doc.body);
  return found;
};

function chain(f, count) {
  return Array.from({ length: count }, (_, index) => f.makeRecord("task", `t${index}`, {
    title: `Task ${index}`, status: "todo", owner: "alice", assignee: "alice", parentId: index % 4 ? `t${index - 1}` : "",
  }));
}

test("A relation picker prepares the task graph once for all its rows and refuses exactly what the graph refuses", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  f.state.tasks = chain(f, 24);
  f.bumpRevision();
  const graph = f.moduleOf("orbit-collab-core/task-graph.js"), { prepare, refusal } = graph, calls = { prepare: 0, refusal: 0 };
  graph.prepare = records => { calls.prepare += 1; return prepare(records); };
  graph.refusal = (...args) => { calls.refusal += 1; return refusal(...args); };
  t.after(() => { graph.prepare = prepare; graph.refusal = refusal; });
  const snapshot = f.plugin.snapshot(), check = f.modalsModule.relationRefuser(snapshot);
  const pairs = snapshot.tasks.flatMap(from => snapshot.tasks.map(to => [from.id, to.id]));
  const refused = pairs.map(([from, to]) => Boolean(check("parent", from, to)));
  assert.equal(calls.prepare, 1);
  assert.equal(calls.refusal, 0);
  assert.deepEqual(refused, pairs.map(([from, to]) => Boolean(refusal(snapshot.tasks, "parent", from, to))));
  assert.ok(refused.includes(true) && refused.includes(false));
});

test("Unloading the Board closes the popovers it opened", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.openDisplay(f.view.displayButton);
  assert.equal(overlays(f.doc).length, 1);
  f.plugin.onunload();
  assert.equal(overlays(f.doc).length, 0);
});

test("Every catalog the Board registers is read on demand: a whiteboard, a loading and a kit text read in Chinese", async t => {
  const f = await createBoardFixture({ language: "zh-CN" });
  t.after(() => f.cleanup());
  const { t: text } = f.moduleOf("orbit-core/runtime/i18n.js");
  const whiteboard = Object.keys(require("../../orbit-core/locales/collab/board-whiteboard.js"))[0];
  const loading = Object.keys(require("../../orbit-core/locales/shared/loading.js"))[0];
  const controls = Object.keys(require("../../orbit-core/locales/shared/controls.js"))[0];
  for (const key of [whiteboard, loading, controls, "Orbit Board"]) assert.notEqual(text(key), key, key);
});

test("Without a language of Orbit Identity the Board follows Obsidian's interface language", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const { t: text } = f.moduleOf("orbit-core/runtime/i18n.js");
  delete f.app.plugins.plugins["orbit-identity"].settings?.language;
  f.app.vault.getConfig = key => (key === "language" ? "en" : undefined);
  assert.equal(text("Orbit Board"), "Orbit Board");
  f.app.vault.getConfig = key => (key === "language" ? "zh" : undefined);
  f.app.plugins.plugins["orbit-identity"].settings = { ...f.app.plugins.plugins["orbit-identity"].settings, language: "zh-CN" };
  assert.notEqual(text("Orbit Board"), "Orbit Board");
});

test("a moved Board keeps its tab, member, unfinished search and task details without writing a project", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.state.tasks = chain(f, 2);
  f.bumpRevision();
  const first = f.view, leaf = first.leaf;
  await first.onClose();
  let move, saved;
  leaf.view = first;
  first.containerEl.onWindowMigrated = fn => { move = fn; return () => { move = null; }; };
  leaf.rebuildView = () => { saved = first.getEphemeralState?.(); };
  await first.onOpen();
  first.selectTab("mentions", "alice");
  first.search.value = "unfinished query";
  first.openDetail("task", "t0");
  const project = first.detailEl.querySelector(".orbit-picker-combo-input");
  assert.ok(project);
  project.value = "Winter";
  project.emit("input");
  project.emit("blur");
  const label = first.detailEl.querySelector(".orbit-picker-token-input");
  label.focus();
  label.value = "sec";
  label.emit("input");
  move?.();
  assert.ok(saved && !move, "the migration takes a single transient snapshot");
  await first.onClose();
  const next = new first.constructor(leaf, f.plugin);
  leaf.view = next;
  await next.onOpen();
  try {
    next.setEphemeralState(saved);
    next.setEphemeralState({ focus: true });
    assert.deepEqual([next.mode, next.search.value, next.state.filters.assignee], ["mentions", "unfinished query", "alice"]);
    assert.equal(next.activeDetail?.id, "t0");
    assert.equal(next.detailEl.querySelector(".orbit-picker-combo-input")?.value, "Winter");
    assert.equal(next.detailEl.querySelector(".orbit-picker-combo")?.value, "");
    assert.equal(next.detailEl.querySelector(".orbit-picker-token-input")?.value, "sec");
  } finally { await next.onClose(); }
});

test("a Board rebuild returns the opaque edit draft to the same embedded decision", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const draft = Object.freeze({}), mounts = [];
  f.app.plugins.plugins["orbit-decisions"] = { api: {
    version: 1,
    mountDecisionDetail(_box, id, options) {
      mounts.push([id, options.editDraft === draft]);
      return { editDraft: () => draft, destroy() {} };
    },
  } };
  f.view.openDetail("decision", "d1");
  const transient = f.view.getEphemeralState();
  f.view.closeDetail();
  f.view.setEphemeralState(transient);
  f.view.languageChanged();
  assert.deepEqual(mounts, [["d1", false], ["d1", true], ["d1", true]]);
});

const popOut = view => [...view.detailEl.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "Pop out");

test("Pop out hands the unsaved vote to its dialog and leaves the details open when no dialog opens", async t => {
  const f = await createBoardFixture({ language: "en" });
  t.after(() => f.cleanup());
  const draft = Object.freeze({}), opened = [];
  let answer = false, closed = 0;
  f.app.plugins.plugins["orbit-decisions"] = { api: {
    version: 1,
    mountDecisionDetail: () => ({ editDraft: () => draft, destroy() { closed += 1; } }),
    openDecision: async (id, options) => { opened.push([id, options.editDraft === draft, closed]); if (answer instanceof Error) throw answer; return answer; },
  } };
  f.view.openDetail("decision", "d1");
  for (const failure of [false, new Error("No dialog")]) {
    answer = failure;
    popOut(f.view).emit("click");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.view.activeDetail?.id, "d1");
  }
  answer = true;
  popOut(f.view).emit("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.view.activeDetail, null);
  assert.deepEqual([opened, closed], [[["d1", true, 0], ["d1", true, 0], ["d1", true, 0]], 1]);
});

const UNSAVED = {
  question: { write(h, child, text) { h.click(child.editButton); h.type(child.titleInput, text); }, read: child => (child.titleInput.hidden ? null : child.titleInput.value) },
  context: { write(h, child, text) { h.click(child.contextButton); h.type(child.rationaleInput.editor.input, text); }, read: child => (child.contextEditor.hidden ? null : child.rationaleInput.value) },
  answer: { write(h, child, text) { h.click(child.optionElements.get("other").control); h.type(child.otherInput.editor.input, text); }, read: child => (child.otherField.hidden ? null : child.otherInput.value) },
};
const MOVES = {
  "a move to another window": view => { const saved = view.getEphemeralState(); view.closeDetail(); view.setEphemeralState(saved); },
  "a change of language": view => view.languageChanged(),
  "Pop out": view => popOut(view).emit("click"),
};
async function boardWithVote(t) {
  const h = await dialogHost(), id = await h.decision({ rationale: "Saved background" }), f = await createBoardFixture({ language: "en" });
  t.after(async () => { await f.cleanup(); for (const modal of [...h.plugin.modals]) modal.close(); });
  let board = f.view;
  f.app.workspace.getLeavesOfType = () => [{ view: board }];
  f.plugin.openBoard = async () => board;
  f.app.plugins.plugins["orbit-decisions"] = { api: {
    version: 1,
    mountDecisionDetail: (_box, key, options) => h.plugin.mountDecisionDetail(h.doc.body.appendChild(h.doc.createElement("div")), key, options),
    openDecision: (key, options) => h.plugin.openDecision(key, options),
  } };
  const settle = async () => { await h.settle(); f.flushRaf(); };
  const undo = () => f.doc.body.querySelectorAll('[data-action="toast-action"]').filter(button => !button.closest(".orbit-ui-toast").classList.contains("is-leaving"));
  return {
    h, id, f, settle, undo,
    shown: () => [...h.plugin.renderers],
    open() { f.view.openDetail("decision", id); return [...h.plugin.renderers][0]; },
    close: () => [...f.view.detailEl.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "Close").emit("click"),
    press: async () => { undo()[0].emit("click"); await settle(); await settle(); },
    showBoard: view => { board = view; },
  };
}

for (const [move, run] of Object.entries(MOVES)) for (const [what, field] of Object.entries(UNSAVED)) {
  test(`${move} keeps the unsaved ${what} of a vote open in the Board, and saves nothing`, async t => {
    const { h, f, shown, open } = await boardWithVote(t), before = open();
    field.write(h, before, "未保存的内容");
    run(f.view);
    await h.settle();
    assert.equal(shown().length, 1);
    assert.ok(shown()[0] !== before);
    assert.equal(field.read(shown()[0]), "未保存的内容");
    assert.equal(h.device.counts.mutate, 0);
  });
}

const LEAVES = {
  "closing its details": ({ close }) => close(),
  "opening another vote": ({ f }) => f.view.openDetail("decision", "22222222-2222-4222-8222-222222222222"),
  "closing the Board's tab": ({ f }) => f.view.onClose(),
};
for (const [what, leave] of Object.entries(LEAVES)) test(`${what} offers the unsaved words of a vote again, in the Board`, async t => {
  const board = await boardWithVote(t), { h, f, settle, undo, shown, open, press } = board;
  UNSAVED.context.write(h, open(), "第一次输入的背景");
  leave(board);
  await settle();
  assert.equal(undo().length, 1);
  if (what === "closing the Board's tab") await f.view.onOpen();
  await press();
  assert.equal(f.view.activeDetail?.id, board.id);
  assert.deepEqual([shown().map(UNSAVED.context.read), h.plugin.modals.size, h.device.counts.mutate], [["第一次输入的背景"], 0, 0]);
});

test("the vote opened once more keeps its unsaved words, and an older draft of it opens beside them", async t => {
  const { h, f, settle, undo, shown, open, close, press } = await boardWithVote(t), { read, write } = UNSAVED.context;
  write(h, open(), "第一次输入的背景");
  close();
  await settle();
  write(h, open(), "第二次输入的背景");
  assert.deepEqual([open(), shown().length].map(value => (typeof value === "number" ? value : read(value))), ["第二次输入的背景", 1]);
  await press();
  assert.deepEqual(shown().map(read), ["第二次输入的背景", "第一次输入的背景"]);
  assert.deepEqual([f.view.activeDetail?.id, h.plugin.modals.size, undo().length, h.device.counts.mutate], [shown()[0].id, 1, 0, 0]);
});

test("Undo of one vote in the Board does not cost the unsaved words of the vote that is open there", async t => {
  const board = await boardWithVote(t), { h, f, settle, undo, shown, open, press } = board, { read, write } = UNSAVED.context;
  const other = await h.decision({ title: "Which city?" }, "22222222-2222-4222-8222-222222222222");
  const state = () => [shown().map(child => [child.id, read(child)]), undo().length];
  write(h, open(), "第一个投票的背景");
  f.view.openDetail("decision", other);
  await settle();
  write(h, shown()[0], "第二个投票的背景");
  await press();
  assert.deepEqual(state(), [[[board.id, "第一个投票的背景"]], 1]);
  await press();
  assert.deepEqual(state(), [[[other, "第二个投票的背景"]], 1]);
});

test("closing the Board's tab during a save offers the words again only when that save fails", async t => {
  for (const fails of [true, false]) {
    const { h, f, id, settle, undo, shown, open, press } = await boardWithVote(t), { read, write } = UNSAVED.context;
    const child = open(), gate = h.device.holdNextWrite();
    write(h, child, "关闭时正在保存");
    h.click(child.contextSave);
    await settle();
    await f.view.onClose();
    await settle();
    assert.equal(undo().length, 0, "the save decides");
    if (fails) gate.reject(new Error("EBUSY: resource busy or locked, rename")); else gate.resolve();
    await settle();
    await settle();
    assert.deepEqual([undo().length, h.api.get("decision", id).values.rationale], fails ? [1, "Saved background"] : [0, "关闭时正在保存"]);
    if (!fails) continue;
    await f.view.onOpen();
    await press();
    assert.deepEqual(shown().map(read), ["关闭时正在保存"]);
  }
});

for (const [when, closed] of [["has closed", true], ["closes a moment later", false]]) test(`closing the window of its own that holds the Board offers the unsaved words in the main window when that window ${when}, and an update waits no longer than for this offer`, async t => {
  const { h, f, settle, undo, shown, open } = await boardWithVote(t), { read, write } = UNSAVED.context, popout = f.doc.defaultView, { document } = globalThis;
  t.mock.timers.enable({ apis: ["setInterval"] });
  globalThis.document = h.doc;
  t.after(() => { if (document === undefined) delete globalThis.document; else globalThis.document = document; });
  const inMain = () => { h.env.flushFrames(); return h.doc.querySelectorAll(".orbit-ui-toast:not(.is-leaving) [data-action=\"toast-action\"]"); };
  for (const taken of [true, false]) {
    write(h, open(), "未保存的内容");
    const closing = f.view.onClose();
    popout.closed = closed;
    await closing;
    await settle();
    popout.closed = true;
    t.mock.timers.tick(1000);
    await settle();
    assert.deepEqual([inMain().length, h.plugin.hasUnsavedWork()], [1, true]);
    popout.closed = false;
    await f.view.onOpen();
    if (taken) {
      h.click(inMain()[0]);
      await settle();
      await settle();
      assert.deepEqual(shown().map(read), ["未保存的内容"]);
      write(h, shown()[0], "");
      f.view.closeDetail();
    } else h.env.tick(11000);
    assert.deepEqual([inMain().length, h.plugin.hasUnsavedWork()], [0, false]);
  }
  assert.equal(h.device.counts.mutate, 0);
});

test("a Board that moves to another window takes the unsaved words along and leaves no Undo behind", async t => {
  const { h, f, settle, undo, shown, open, showBoard } = await boardWithVote(t);
  UNSAVED.context.write(h, open(), "未保存的内容");
  const saved = f.view.getEphemeralState();
  await f.view.onClose();
  await settle();
  const next = new f.view.constructor(f.view.leaf, f.plugin);
  t.after(() => next.onClose());
  showBoard(next);
  await next.onOpen();
  next.setEphemeralState(saved);
  await settle();
  assert.deepEqual([shown().map(UNSAVED.context.read), undo().length], [["未保存的内容"], 0]);
});

test("Identity's workspace milestone ends the Board's placeholder rows even when no change event follows it", async t => {
  const f = await createBoardFixture({ snapshot: { revision: 0, tasks: [] } });
  t.after(() => f.cleanup());
  const scheduler = startupScheduler(f.app);
  await f.view.onClose();
  await f.view.onOpen();
  assert.ok(f.view.board.querySelector(".orbit-ui-skeleton"), "the Board waits for Identity's first scan");
  scheduler.signal("identity:workspace");
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.view.board.querySelector(".orbit-ui-skeleton"), null);
  assert.ok(f.view.board.querySelector(".orbit-ui-empty"), "an empty workspace says so");
});

test("After a language switch the header shows the diagnostics only when there are errors, and draws the tabs, layout and fit again", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.app.workspace.getLeavesOfType = () => [{ view: f.view }];
  const header = f.view.diagnostics;
  assert.equal(header.hidden, true);
  f.app.plugins.plugins["orbit-identity"].settings.language = "zh-CN";
  f.app.workspace.trigger("orbit-language:changed", "zh-CN");
  assert.notEqual(f.view.diagnostics, header, "the header is built again");
  assert.equal(f.view.diagnostics.hidden, true, "no empty Diagnostics disclosure after the header is rebuilt");
  assert.equal(f.view.tabs.get("tasks").getAttribute("aria-checked"), "true");
});

test("A comment that arrives on a task updates the comment count on its row", async t => {
  const f = await createBoardFixture({ snapshot: { tasks: [] } });
  t.after(() => f.cleanup());
  let journal = 1;
  f.identityApi.journalRevision = () => `j${journal}`;
  f.state.tasks = [f.makeRecord("task", "t1", { title: "Discuss", status: "todo", owner: "alice", assignee: "alice" })];
  f.bumpRevision();
  journal += 1;
  f.app.workspace.trigger("orbit-collab:changed", { keys: ["ballot/b1"], places: ["events"] });
  f.view.renderData(false);
  const count = () => f.view.board.querySelector('[data-action="open-discussion"]')?.getAttribute("aria-label") || "";
  const before = count();
  f.state.comments.push(f.makeRecord("comment", "c1", { taskId: "t1", text: "First", owner: "bob" }));
  journal += 1;
  f.app.workspace.trigger("orbit-collab:changed", { keys: ["comment/c1"], places: ["events"] });
  f.view.renderData(false);
  assert.notEqual(count(), before, "the row shows the new comment count");
});
