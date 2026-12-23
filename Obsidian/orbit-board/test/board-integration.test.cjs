"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { boardWithDecisions, OTHER_VOTE_ID } = require("./helpers/votes.cjs");

const overlays = doc => doc.querySelectorAll(".orbit-ui-overlay");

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
  await f.kit.unload("orbit-board");
  assert.equal(overlays(f.doc).length, 0);
});

test("Every catalog the Board registers is read on demand: a whiteboard, a loading and a kit text read in Chinese", async t => {
  const f = await createBoardFixture({ language: "zh-CN" });
  t.after(() => f.cleanup());
  const { t: text } = f.moduleOf("orbit-core/runtime/i18n.js");
  const [whiteboard, loading, controls] = ["collab/board-whiteboard", "shared/loading", "shared/controls"].map(name => Object.keys(f.moduleOf(`orbit-core/locales/${name}.js`))[0]);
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

test("a moved Board keeps its tab, member, unfinished search and task details without writing a project or a label", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.state.tasks = chain(f, 2);
  f.bumpRevision();
  const { leaf } = f.view;
  f.view.selectTab("mentions", "alice");
  f.view.search.value = "unfinished query";
  f.view.openDetail("task", "t0");
  f.dom.type("Winter", f.view.detailEl.querySelector(".orbit-picker-combo-input"));
  f.dom.type("sec", f.view.detailEl.querySelector(".orbit-picker-token-input"));
  f.app.workspace.moveLeafToPopout(leaf);
  await f.settle();
  const { view } = leaf;
  assert.ok(view !== f.view && view.contentEl.ownerDocument !== f.doc);
  leaf.setEphemeralState({ focus: true });
  assert.deepEqual([view.mode, view.search.value, view.state.filters.assignee], ["mentions", "unfinished query", "alice"]);
  assert.equal(view.activeDetail?.id, "t0");
  assert.equal(view.detailEl.querySelector(".orbit-picker-combo-input").value, "Winter");
  assert.equal(view.detailEl.querySelector(".orbit-picker-combo").value, "");
  assert.equal(view.detailEl.querySelector(".orbit-picker-token-input").value, "sec");
  const { project, labels } = f.identityApi.get("task", "t0").values;
  assert.deepEqual([project, labels], [undefined, undefined]);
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
    popOut(f.view).click();
    await f.settle();
    assert.equal(f.view.activeDetail?.id, "d1");
  }
  answer = true;
  popOut(f.view).click();
  await f.settle();
  assert.ok(!f.view.activeDetail);
  assert.deepEqual([opened, closed], [[["d1", true, 0], ["d1", true, 0], ["d1", true, 0]], 1]);
});

function replaceText(f, input, text) {
  f.dom.click(input);
  input.select();
  if (text) f.dom.type(text);
  else f.dom.press("Backspace");
}
const LOOKS_FOR_THE_WINDOW_MS = 1100, OFFER_MS = 11000;
const UNSAVED = {
  question: {
    write(f, child, text) { f.dom.click(child.editButton); replaceText(f, child.titleInput, text); },
    read: child => (child.titleInput.hidden ? null : child.titleInput.value),
  },
  context: {
    write(f, child, text) { if (child.contextEditor.hidden) f.dom.click(child.contextButton); replaceText(f, child.rationaleInput.editor.input, text); },
    read: child => (child.contextEditor.hidden ? null : child.rationaleInput.value),
  },
  answer: {
    write(f, child, text) { f.dom.click(child.optionElements.get("other").control); replaceText(f, child.otherInput.editor.input, text); },
    read: child => (child.otherField.hidden ? null : child.otherInput.value),
  },
};
const MOVES = {
  "a move to another window": f => f.app.workspace.moveLeafToPopout(f.view.leaf),
  "a change of language": f => f.view.languageChanged(),
  "Pop out": f => f.dom.click(popOut(f.view)),
};
async function boardWithVote(t) {
  const f = await boardWithDecisions(t), id = await f.propose({ rationale: "Saved background" });
  const undo = () => [...f.doc.querySelectorAll('.orbit-ui-toast:not(.is-leaving) [data-action="toast-action"]')];
  const board = () => f.app.workspace.getLeavesOfType(f.VIEW_TYPE)[0]?.view;
  return Object.assign(f, {
    id, undo, board,
    shown: () => [...f.decisions.renderers],
    open() { board().openDetail("decision", id); return [...f.decisions.renderers][0]; },
    close: () => f.dom.click([...board().detailEl.querySelectorAll("button")].find(button => button.getAttribute("aria-label") === "Close")),
    press: async () => { f.dom.click(undo()[0]); await f.settle(); },
  });
}

for (const [move, run] of Object.entries(MOVES)) for (const [what, field] of Object.entries(UNSAVED)) {
  test(`${move} keeps the unsaved ${what} of a vote open in the Board, and saves nothing`, async t => {
    const f = await boardWithVote(t), before = f.open();
    field.write(f, before, "未保存的内容");
    run(f);
    await f.settle();
    assert.equal(f.shown().length, 1);
    assert.ok(f.shown()[0] !== before);
    assert.equal(field.read(f.shown()[0]), "未保存的内容");
    assert.deepEqual([f.undo().length, f.saves()], [0, 0]);
  });
}

const LEAVES = {
  "closing its details": f => f.close(),
  "opening another vote": f => f.view.openDetail("decision", OTHER_VOTE_ID),
  "closing the Board's tab": f => f.closeBoard(),
};
for (const [what, leave] of Object.entries(LEAVES)) test(`${what} offers the unsaved words of a vote again, in the Board`, async t => {
  const f = await boardWithVote(t);
  UNSAVED.context.write(f, f.open(), "第一次输入的背景");
  await leave(f);
  await f.settle();
  assert.equal(f.undo().length, 1);
  await f.press();
  assert.equal(f.board().activeDetail?.id, f.id);
  assert.deepEqual([f.shown().map(UNSAVED.context.read), f.decisions.modals.size, f.saves()], [["第一次输入的背景"], 0, 0]);
});

test("the vote opened once more keeps its unsaved words, and an older draft of it opens beside them", async t => {
  const f = await boardWithVote(t), { read, write } = UNSAVED.context;
  write(f, f.open(), "第一次输入的背景");
  f.close();
  await f.settle();
  write(f, f.open(), "第二次输入的背景");
  assert.deepEqual([read(f.open()), f.shown().length], ["第二次输入的背景", 1]);
  await f.press();
  assert.deepEqual(f.shown().map(read), ["第二次输入的背景", "第一次输入的背景"]);
  assert.deepEqual([f.view.activeDetail?.id, f.decisions.modals.size, f.undo().length, f.saves()], [f.shown()[0].id, 1, 0, 0]);
});

test("Undo of one vote in the Board does not cost the unsaved words of the vote that is open there", async t => {
  const f = await boardWithVote(t), { read, write } = UNSAVED.context;
  const other = await f.propose({ title: "Which city?" }, OTHER_VOTE_ID);
  const state = () => [f.shown().map(child => [child.id, read(child)]), f.undo().length];
  write(f, f.open(), "第一个投票的背景");
  f.view.openDetail("decision", other);
  await f.settle();
  write(f, f.shown()[0], "第二个投票的背景");
  await f.press();
  assert.deepEqual(state(), [[[f.id, "第一个投票的背景"]], 1]);
  await f.press();
  assert.deepEqual(state(), [[[other, "第二个投票的背景"]], 1]);
});

for (const fails of [true, false]) test(`closing the Board's tab during a save ${fails ? "offers the words again when that save fails" : "offers nothing when the words were saved"}`, async t => {
  const f = await boardWithVote(t), { read, write } = UNSAVED.context;
  const child = f.open(), hold = f.gate.faults.hold("mutate");
  if (fails) f.gate.faults.fail("mutate", { code: "EBUSY" });
  write(f, child, "关闭时正在保存");
  f.dom.click(child.contextSave);
  await hold.reached;
  await f.closeBoard();
  await f.settle();
  assert.equal(f.undo().length, 0, "the save decides");
  hold.release();
  await f.settle();
  assert.deepEqual([f.undo().length, f.identityApi.get("decision", f.id).values.rationale], fails ? [1, "Saved background"] : [0, "关闭时正在保存"]);
  if (!fails) return;
  await f.press();
  assert.deepEqual(f.shown().map(read), ["关闭时正在保存"]);
});

for (const [when, closed] of [["has closed", true], ["closes a moment later", false]]) test(`closing the window of its own that holds the Board offers the unsaved words in the main window when that window ${when}, and an update waits no longer than for this offer`, async t => {
  const f = await boardWithVote(t), { read, write } = UNSAVED.context;
  for (const taken of [true, false]) {
    f.app.workspace.moveLeafToPopout(f.board().leaf);
    await f.settle();
    const { leaf } = f.board(), { win } = leaf.containerEl;
    assert.ok(win !== f.win);
    write(f, f.open(), "未保存的内容");
    if (closed) win.closed = true;
    await leaf.detach();
    await f.clock.advance(LOOKS_FOR_THE_WINDOW_MS);
    assert.deepEqual([win.closed, f.undo().length, f.decisions.hasUnsavedWork()], [true, 1, true]);
    if (taken) {
      await f.press();
      assert.deepEqual(f.shown().map(read), ["未保存的内容"]);
      write(f, f.shown()[0], "Saved background");
      f.board().closeDetail();
      await f.settle();
    } else await f.clock.advance(OFFER_MS);
    assert.deepEqual([f.undo().length, f.decisions.hasUnsavedWork()], [0, false]);
  }
  assert.equal(f.saves(), 0);
});

test("Identity's workspace milestone ends the Board's placeholder rows even when no change event follows it", async t => {
  const f = await createBoardFixture({ snapshot: { revision: 0, tasks: [] } });
  t.after(() => f.cleanup());
  const { startupScheduler } = f.moduleOf("orbit-core/runtime/startup.js"), scheduler = startupScheduler(f.app);
  const { board } = await f.openTab();
  assert.ok(board.querySelector(".orbit-ui-skeleton"), "the Board waits for Identity's first scan");
  scheduler.signal("identity:workspace");
  await f.settle();
  assert.ok(!board.querySelector(".orbit-ui-skeleton"));
  assert.ok(board.querySelector(".orbit-ui-empty"), "an empty workspace says so");
});

test("After a language switch the header shows the diagnostics only when there are errors, and draws the tabs, layout and fit again", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const header = f.view.diagnostics;
  assert.equal(header.hidden, true);
  f.app.plugins.plugins["orbit-identity"].settings.language = "zh-CN";
  f.app.workspace.trigger("orbit-language:changed", "zh-CN");
  assert.ok(f.view.diagnostics !== header, "the header is built again");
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
