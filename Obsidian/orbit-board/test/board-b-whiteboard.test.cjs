"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { realServiceFixture } = require("./helpers/real-service.cjs");
const { dispatch, ticks, validStamp, gridTasks, whiteboard, countingProto, visibleRegion } = require("./helpers/board-b-dom.cjs");

const LOAD_DEADLINE_MS = 15000;
const SAVE_DELAY_MS = 5000;
const RETRY_LIMIT_MS = 300000;
const QUIT_WAIT_MS = 3000;
const at = (offsetMs = 0) => new Date(Date.parse("2026-11-01T00:00:00.000Z") + offsetMs).toISOString();
const place = value => value && { x: value.x, y: value.y };

function linkedTasks(f) {
  return [
    f.makeRecord("task", "t1", { title: "Plan", status: "todo", owner: "alice", assignee: "alice" }),
    f.makeRecord("task", "t2", { title: "Build", status: "todo", owner: "alice", assignee: "alice" }),
    f.makeRecord("task", "t3", { title: "Ship", status: "todo", owner: "alice", assignee: "alice", blockedBy: ["t1"] }),
  ];
}

function layoutRequests(f, { read } = {}) {
  const calls = { get: 0, set: [] };
  const original = f.identityApi.request;
  f.identityApi.request = async request => {
    if (request?.operation === "board.layout.get") {
      calls.get += 1;
      if (read) return read(calls.get, original);
    }
    if (request?.operation === "board.layout.set") {
      for (const node of request.nodes || []) {
        if (!validStamp(node.at) || !Number.isFinite(node.x) || !Number.isFinite(node.y)) throw new Error("Provide nodes as a list of { id, x, y, at }.");
      }
      calls.set.push(request.nodes.map(node => ({ ...node })));
    }
    return original(request);
  };
  return calls;
}

function startDrag(f, id, { x = 100, y = 100, pointerId = 7 } = {}) {
  const wb = f.view.wb, card = wb.cards.get(id);
  f.view.wbMoveDrag({ clientX: x, clientY: y, button: 0, pointerId, target: card }, card, wb.byId.get(id));
  return card;
}

test("A whiteboard card drag ends when a relation edit lands on the dragged card mid-drag", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const wb = f.view.wb, card = startDrag(f, "t2");
  dispatch(f, card, "pointermove", { clientX: 160, clientY: 172, pointerId: 7, buttons: 1 });
  f.flushRaf();
  assert.equal(f.plugin.dragged, "whiteboard");
  const result = await f.view.connectTasks("blocks", "t1", "t2");
  assert.equal(result.ok, true);
  dispatch(f, card, "pointerup", { clientX: 160, clientY: 172, pointerId: 7 });
  assert.equal(f.plugin.dragged, null, "the drag released the Board's redraws");
  assert.ok(validStamp(wb.pending.get("t2")?.at), "the drop waits to be saved with a valid time");
  assert.deepEqual(place(f.view.wbPosition("t2")), place(wb.pending.get("t2")));
  const before = f.view.bodyKey;
  f.bumpRevision(state => { state.tasks[0].values.title = "Plan again"; });
  assert.notEqual(f.view.bodyKey, before, "a later change redraws the body");
});

test("A layout save during a drag sends only settled moves with valid times", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const calls = layoutRequests(f);
  f.view.wbMove("t1", 400, 320);
  const card = startDrag(f, "t2");
  dispatch(f, card, "pointermove", { clientX: 180, clientY: 190, pointerId: 7, buttons: 1 });
  f.flushRaf();
  assert.equal(await f.view.wbSave(), true);
  assert.deepEqual(calls.set.map(nodes => nodes.map(node => node.id)), [["t1"]]);
  dispatch(f, card, "pointerup", { clientX: 180, clientY: 190, pointerId: 7 });
  assert.equal(f.plugin.dragged, null);
});

test("Cancelling a second drag of a card keeps its first unsaved move", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const calls = layoutRequests(f);
  f.view.wbMove("t1", 400, 320);
  const first = { ...f.view.wb.pending.get("t1") };
  const card = startDrag(f, "t1");
  dispatch(f, card, "pointermove", { clientX: 260, clientY: 240, pointerId: 7, buttons: 1 });
  f.flushRaf();
  dispatch(f, card, "pointercancel", { pointerId: 7 });
  assert.equal(f.plugin.dragged, null);
  assert.deepEqual(f.view.wb.pending.get("t1"), first);
  assert.equal(await f.view.wbSave(), true);
  assert.deepEqual(calls.set.at(-1).map(node => [node.id, node.x, node.y]), [["t1", 400, 320]]);
});

test("A pointer release that the document missed ends the drag at the next move", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const card = startDrag(f, "t2");
  dispatch(f, card, "pointermove", { clientX: 200, clientY: 200, pointerId: 7, buttons: 1 });
  f.flushRaf();
  dispatch(f, card, "pointermove", { clientX: 210, clientY: 210, pointerId: 7, buttons: 0 });
  assert.equal(f.plugin.dragged, null);
  assert.ok(validStamp(f.view.wb.pending.get("t2")?.at));
});

test("Closing the view during a drag ends the drag", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const card = startDrag(f, "t2");
  dispatch(f, card, "pointermove", { clientX: 200, clientY: 200, pointerId: 7, buttons: 1 });
  f.flushRaf();
  f.view.wbDispose();
  assert.equal(f.plugin.dragged, null);
  assert.equal(f.view.wb.gesture, null);
  assert.equal(f.rafQueue.size, 0);
});

test("Remove relation can be pressed with a pointer", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const wb = f.view.wb, key = wb.edges.find(edge => edge.from === "t1" && edge.to === "t3").key;
  const hit = wb.svg.querySelectorAll(".orbit-board-wb-hit").find(node => node.dataset.edgeKey === key);
  assert.ok(hit, "every drawn relation has a wide hit path");
  dispatch(f, hit, "pointerdown", { button: 0, pointerId: 3 });
  assert.equal(wb.selected, key);
  const badge = wb.viewport.querySelector(".orbit-board-wb-remove");
  assert.ok(badge && !badge.hidden);
  dispatch(f, badge, "pointerdown", { button: 0, pointerId: 3 });
  assert.ok(badge.isConnected && !badge.hidden, "pressing the badge keeps it");
  dispatch(f, badge.querySelector('[data-action="remove-relation"]'), "click", {});
  await ticks();
  assert.deepEqual(f.state.tasks.find(task => task.id === "t3").values.blockedBy || [], []);
});

test("Tidy layout needs two presses on the same button within 4 seconds; a rebuild disarms it", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const calls = layoutRequests(f);
  const tidy = () => f.view.wbBar.querySelector('[data-focus-key="wb-tidy"]');
  tidy().click();
  f.view.selectTab("mentions", "");
  f.view.selectTab("tasks", "");
  tidy().click();
  await ticks();
  assert.equal(calls.set.length, 0, "one press after a rebuild writes nothing");
  tidy().click();
  await ticks();
  assert.equal(calls.set.length, 1, "the second press on the same button tidies");
});

test("A stale layout read never moves a card back from where this device saved it", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks, layout: [["t1", 0, 0, at()]] });
  let release = null;
  const calls = layoutRequests(f, { read: (count, original) => count === 1 ? new Promise(resolve => { release = resolve; }) : original({ operation: "board.layout.get" }) });
  const reading = f.view.wbLoad();
  f.view.wbMove("t1", 400, 320);
  assert.equal(await f.view.wbSave(), true);
  release({ nodes: [{ id: "t1", x: 0, y: 0, at: at() }] });
  await reading;
  await ticks();
  assert.deepEqual(place(f.view.wbPosition("t1")), { x: 400, y: 320 });
  assert.ok(calls.get >= 1);
});

test("A layout read asked for while one is in flight runs after it", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  let release = null;
  const calls = layoutRequests(f, { read: (count, original) => count === 1 ? new Promise(resolve => { release = resolve; }) : original({ operation: "board.layout.get" }) });
  void f.view.wbLoad();
  void f.view.wbLoad();
  release({ nodes: [] });
  await ticks();
  assert.equal(calls.get, 2);
});

test("A layout read that never answers ends at the deadline and later reads run", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = layoutRequests(f, { read: () => new Promise(() => {}) });
  void f.view.wbLoad();
  assert.equal(calls.get, 1);
  t.mock.timers.tick(LOAD_DEADLINE_MS);
  await ticks();
  void f.view.wbLoad();
  assert.equal(calls.get, 2);
});

test("An Identity without the board operations is recognized in the Chinese interface", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks, options: { language: "zh-CN" } });
  f.identityApi.request = async () => { throw new Error("未知的 Identity 请求操作。"); };
  await f.view.wbLoad();
  await ticks();
  assert.equal(f.view.wb.unsupported, true);
  assert.equal(f.view.wb.notice.hidden, false);
});

test("The whiteboard paints the last known team layout before the read answers", async t => {
  const { viewSnapshot } = require(path.resolve(__dirname, "../../orbit-core/storage/view-snapshot.js"));
  const f = await whiteboard(t, {
    tasks: linkedTasks,
    seed: fixture => {
      const store = viewSnapshot(fixture.app, { plugin: "orbit-board", view: "whiteboard-layout", version: 1 });
      store.write([["t2", 640, 480, at(5000)]]);
      store.flush();
      fixture.identityApi.request = async () => new Promise(() => {});
    },
  });
  assert.deepEqual(place(f.view.wbPosition("t2")), { x: 640, y: 480 });
  assert.equal(f.view.wb.cards.get("t2").style.transform, "translate(640px, 480px)");
});

test("Only cards near the visible area are mounted, also while the background is dragged", async t => {
  const columns = 20;
  const f = await whiteboard(t, {
    tasks: fixture => gridTasks(fixture, 200),
    layout: Array.from({ length: 200 }, (_, index) => [`t${index + 1}`, (index % columns) * 280, Math.floor(index / columns) * 130]),
  });
  const wb = f.view.wb, viewport = wb.viewport;
  dispatch(f, viewport, "pointerdown", { button: 0, pointerId: 2, clientX: 600, clientY: 400 });
  const expectations = () => {
    const region = visibleRegion(wb), margin = 240 / wb.zoom;
    for (const task of wb.nodes) {
      const at = f.view.wbPosition(task.id);
      const visible = at.x + 240 >= region.left && at.x <= region.right && at.y + 96 >= region.top && at.y <= region.bottom;
      const far = at.x + 240 < region.left - 2 * margin || at.x > region.right + 2 * margin || at.y + 96 < region.top - 2 * margin || at.y > region.bottom + 2 * margin;
      if (visible) assert.ok(wb.cards.has(task.id), `${task.id} is visible and mounted`);
      if (far) assert.ok(!wb.cards.has(task.id), `${task.id} is far away and not mounted`);
    }
  };
  for (const [x, y] of [[300, 100], [0, -200], [0, -500]]) {
    dispatch(f, viewport, "pointermove", { pointerId: 2, clientX: x, clientY: y, buttons: 1 });
    f.flushRaf();
    expectations();
  }
  dispatch(f, viewport, "pointerup", { pointerId: 2, clientX: 0, clientY: -500 });
  assert.equal(f.plugin.dragged, null);
  f.flushRaf();
  expectations();
});

test("A wheel pan frame moves the plane by its transform without layout reads or path rewrites", async t => {
  const { counts, reset } = countingProto(t);
  const f = await whiteboard(t, { tasks: fixture => gridTasks(fixture, 60).map((task, index) => (index > 0 && index % 3 === 0 ? { ...task, values: { ...task.values, blockedBy: [`t${index}`] } } : task)) });
  const wb = f.view.wb;
  f.flushRaf();
  const before = wb.layer.style.transform;
  reset(); f.doc.rectReads = 0;
  for (let i = 0; i < 5; i += 1) dispatch(f, wb.viewport, "wheel", { deltaX: 10, deltaY: 12 });
  f.flushRaf();
  assert.notEqual(wb.layer.style.transform, before);
  assert.equal(counts.heightReads, 0, "no card height is read");
  assert.equal(f.doc.rectReads, 0, "a pan needs no viewport read");
  assert.equal(counts.dWrites, 0, "no relation path is rewritten");
});

test("A wheel zoom frame reads the viewport once for all the events it applies", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  const wb = f.view.wb, zoom = wb.zoom;
  f.flushRaf();
  f.doc.rectReads = 0;
  for (let i = 0; i < 4; i += 1) dispatch(f, wb.viewport, "wheel", { deltaY: -60, ctrlKey: true, clientX: 300, clientY: 200 });
  assert.equal(wb.zoom, zoom, "events wait for the frame");
  f.flushRaf();
  assert.ok(wb.zoom > zoom);
  assert.equal(f.doc.rectReads, 1);
});

test("Moving one card rewrites only the paths of its own relations", async t => {
  const { counts, reset } = countingProto(t);
  const f = await whiteboard(t, { tasks: linkedTasks });
  const card = startDrag(f, "t2");
  reset();
  dispatch(f, card, "pointermove", { clientX: 160, clientY: 190, pointerId: 7, buttons: 1 });
  f.flushRaf();
  assert.equal(counts.dWrites, 0, "t2 has no relation, so no path changes");
  dispatch(f, card, "pointerup", { clientX: 160, clientY: 190, pointerId: 7 });
  const first = startDrag(f, "t1");
  reset();
  dispatch(f, first, "pointermove", { clientX: 160, clientY: 190, pointerId: 7, buttons: 1 });
  f.flushRaf();
  assert.equal(counts.dWrites, 2, "t1's one relation: its path and its hit path");
  dispatch(f, first, "pointerup", { clientX: 160, clientY: 190, pointerId: 7 });
});

test("A card's due date turns overdue on the first render after its day passes", async t => {
  const today = new Date();
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const f = await whiteboard(t, { tasks: fixture => [fixture.makeRecord("task", "t1", { title: "Due", status: "todo", owner: "alice", assignee: "alice", due: day })] });
  const due = () => f.view.wb.cards.get("t1").querySelector(".orbit-board-due");
  assert.equal(due().dataset.tone, "gray");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 36 * 3600000 });
  f.bumpRevision();
  assert.equal(due().dataset.tone, "red");
});

test("Automatic places are never written; moves save 5 seconds after the last move and when the view closes", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = layoutRequests(f);
  f.view.wbApply();
  f.view.wbFit();
  assert.equal(calls.set.length, 0);
  f.view.wbMove("t1", 96, 96);
  t.mock.timers.tick(SAVE_DELAY_MS - 1);
  f.view.wbMove("t1", 104, 96);
  t.mock.timers.tick(SAVE_DELAY_MS - 1);
  assert.equal(calls.set.length, 0);
  t.mock.timers.tick(1);
  await ticks();
  assert.deepEqual(calls.set.map(nodes => nodes.map(node => [node.id, node.x])), [[["t1", 104]]]);
  f.view.wbMove("t2", 400, 96);
  await f.view.onClose();
  await ticks();
  assert.deepEqual(calls.set.at(-1).map(node => node.id), ["t2"]);
});

async function sharedWhiteboard(t, titles = ["Card"]) {
  const f = await realServiceFixture();
  t.after(() => f.cleanup());
  const ids = [];
  for (const title of titles) ids.push((await f.createTask({ title, assignees: ["alice"] })).id);
  f.identityApi.request = req => req.operation === "board.layout.get" ? f.service.boardLayout() : f.service.setBoardLayout(req);
  f.view.setLayout("whiteboard");
  await f.settle();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse(at()) });
  const peer = f.service.boards.boardFolder() + "/bob--22222222-2222-4222-8222-222222222222.jsonl";
  const pull = nodes => {
    f.memory.put(peer, nodes.map(n => JSON.stringify(n) + "\n").join(""));
    f.service.boards.boardFileChanged(peer);
  };
  return { ...f, ids, pull };
}

test("A refused move never replaces a position that arrived since the drag, even when my clock is ahead", async t => {
  const f = await sharedWhiteboard(t), [id] = f.ids;
  f.identity.storeMoving = true;
  f.view.wbMove(id, 104, 96);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await f.settle();
  assert.equal(f.view.wb.pending.size, 1);
  f.pull([{ id, x: 488, y: 88, at: at(-60000) }]);
  await f.view.wbLoad();
  f.identity.storeMoving = false;
  t.mock.timers.tick(2 * SAVE_DELAY_MS);
  await f.settle();
  assert.equal((await f.service.boardLayout()).nodes[0].x, 488);
  assert.equal(f.view.wbPosition(id).x, 488);
  assert.equal(f.view.wb.pending.size, 0);
  assert.ok(!f.plugin.unsavedLayouts.has(f.view));
  assert.match(f.view.statusText.textContent, /team's positions/);
  f.view.wbMove(id, 208, 96);
  await f.view.wbSave();
  assert.equal((await f.service.boardLayout()).nodes[0].x, 208, "a fresh drag starts at the team's position");
});

test("Retrying Tidy saves only cards still where I saw them, including a tie between clocks", async t => {
  const f = await sharedWhiteboard(t, ["One", "Two", "Three"]);
  const before = f.ids.map((id, i) => ({ id, x: 800 + i, y: 440, at: at(-5000) }));
  f.pull(before);
  await f.view.wbLoad();
  f.identity.storeMoving = true;
  const tidy = f.view.wbBar.querySelector('[data-focus-key="wb-tidy"]');
  tidy.click();
  tidy.click();
  await f.settle();
  assert.equal(f.view.wb.pending.size, 3);
  const [a, b, c] = before, mine = place(f.view.wbPosition(c.id));
  f.pull([{ ...a, x: 1000, at: at(1000) }, { ...b, x: 1300 }, c]);
  f.identity.storeMoving = false;
  t.mock.timers.tick(2 * SAVE_DELAY_MS);
  await f.settle();
  const team = new Map((await f.service.boardLayout()).nodes.map(n => [n.id, n]));
  assert.deepEqual(f.ids.map(id => team.get(id).x), [1000, 1300, mine.x]);
  assert.deepEqual(f.ids.map(id => f.view.wbPosition(id).x), [1000, 1300, mine.x]);
  assert.equal(f.view.wb.pending.size, 0);
});

test("A position that arrives during a drag is not the starting point of that drag", async t => {
  const f = await sharedWhiteboard(t), [id] = f.ids;
  const card = startDrag(f, id);
  dispatch(f, card, "pointermove", { clientX: 210, clientY: 160, pointerId: 7, buttons: 1 });
  f.pull([{ id, x: 480, y: 96, at: at(1000) }]);
  await f.view.wbLoad();
  dispatch(f, card, "pointerup", { clientX: 210, clientY: 160, pointerId: 7 });
  await f.view.wbSave();
  assert.equal((await f.service.boardLayout()).nodes[0].x, 480);
  assert.equal(f.view.wbPosition(id).x, 480);
});

test("A second move while the first is saving follows the position this Board just saved", async t => {
  const f = await sharedWhiteboard(t), [id] = f.ids;
  let release;
  f.service.boards.boardQueue = new Promise(resolve => { release = resolve; });
  f.view.wbMove(id, 104, 96);
  const first = f.view.wbSave();
  f.view.wbMove(id, 200, 96);
  const second = f.view.wbSave();
  release();
  await Promise.all([first, second]);
  assert.equal((await f.service.boardLayout()).nodes[0].x, 200);
  assert.equal(f.view.wbPosition(id).x, 200);
  assert.equal(f.view.wb.pending.size, 0);
});

test("An account still loading does not tell the member to switch accounts", async t => {
  const f = await whiteboard(t);
  f.view.wbMove("t1", 104, 96);
  const getActor = f.identityApi.getActor;
  f.identityApi.getActor = () => "";
  await f.view.wbSave();
  assert.match(f.view.statusText.textContent, /not saved yet/);
  assert.doesNotMatch(f.view.statusText.textContent, /Switch back/);
  f.identityApi.getActor = getActor;
  await f.view.wbSave();
  assert.equal(f.view.wb.pending.size, 0);
});

test("A closed Board never retries Alice's move as Bob", async t => {
  const f = await sharedWhiteboard(t), [id] = f.ids;
  f.view.wbMove(id, 104, 96);
  f.identity.storeMoving = true;
  await f.view.onClose();
  await f.settle();
  assert.equal(f.view.wb.pending.size, 1);
  f.identity.storeMoving = false;
  await f.as("bob", async () => {
    f.app.workspace.trigger("orbit-identity:changed");
    t.mock.timers.tick(2 * SAVE_DELAY_MS);
    await f.settle();
  });
  const paths = [...f.memory.texts.keys()].filter(p => p.includes("/boards/"));
  assert.ok(!paths.some(p => p.includes("/bob--")), "Bob never moved a card");
  t.mock.timers.tick(4 * SAVE_DELAY_MS);
  await f.settle();
  assert.ok([...f.memory.texts.keys()].some(p => p.includes("/boards/default/alice--")));
  assert.ok(!f.plugin.unsavedLayouts.has(f.view));
});

test("Closing with Identity absent announces the refused move once, even after another refusal", async t => {
  const f = await whiteboard(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  f.view.wbMove("t1", 104, 96);
  const identity = f.app.plugins.plugins["orbit-identity"];
  delete f.app.plugins.plugins["orbit-identity"];
  await f.view.onClose();
  await ticks();
  t.mock.timers.tick(2 * SAVE_DELAY_MS);
  await ticks();
  f.app.plugins.plugins["orbit-identity"] = identity;
  const notices = f.host.Notice.messages.filter(text => /not saved yet|还没有保存/.test(text));
  assert.equal(notices.length, 1);
});

test("Tidying an empty whiteboard does not retain the closed view or register a quit wait", async t => {
  const f = await whiteboard(t, { tasks: [] });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tidy = f.view.wbBar.querySelectorAll("button").find(b => b.dataset.action === "wb-tidy");
  tidy.click();
  tidy.click();
  await f.view.onClose();
  await ticks();
  const waits = [];
  f.app.workspace.trigger("quit", { addPromise: p => waits.push(p) });
  assert.equal(waits.length, 0);
  assert.ok(!f.plugin.unsavedLayouts.has(f.view));
});

test("An old provider's late refusal does not report newer saved positions as unsaved", async t => {
  const f = await whiteboard(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const original = f.identityApi.request;
  let rejectWrite;
  f.identityApi.request = req => req.operation === "board.layout.set"
    ? new Promise((_, reject) => { rejectWrite = reject; }) : original(req);
  f.view.wbMove("t1", 104, 96);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await ticks();
  assert.equal(typeof rejectWrite, "function");
  f.app.plugins.plugins["orbit-identity"] = { ...f.app.plugins.plugins["orbit-identity"], api: { ...f.identityApi, request: original } };
  f.app.workspace.trigger("orbit-identity:changed");
  f.view.wbMove("t1", 200, 96);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await ticks();
  assert.equal(f.state.boardLayout.find(r => r.id === "t1").values.x, 200);
  rejectWrite(new Error("Orbit Identity is unavailable."));
  await ticks();
  assert.equal(f.view.wb.pending.size, 0);
  t.mock.timers.tick(2 * SAVE_DELAY_MS);
  await ticks();
  assert.equal(f.view.statusText.textContent, "");
});

test("Two members moving the same card before a save keep separate positions until each can write", async t => {
  const f = await whiteboard(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const saves = [], request = f.identityApi.request;
  f.identityApi.request = req => {
    if (req.operation === "board.layout.set") saves.push([f.state.actor, req.nodes[0].x]);
    return request(req);
  };
  const switchTo = actor => {
    f.state.actor = actor;
    f.app.workspace.trigger("orbit-identity:changed");
    f.view.setLayout("whiteboard");
    f.view.renderData(true);
    assert.equal(f.view.wb.snapshot.actor, actor);
  };
  f.view.wbMove("t1", 104, 96);
  switchTo("bob");
  assert.notEqual(f.view.wbPosition("t1").x, 104);
  f.view.wbMove("t1", 200, 96);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await ticks();
  assert.deepEqual(saves, [["bob", 200]]);
  switchTo("alice");
  assert.equal(f.view.wbPosition("t1").x, 104);
  t.mock.timers.tick(2 * SAVE_DELAY_MS);
  await ticks();
  assert.deepEqual(saves, [["bob", 200], ["alice", 104]]);
  assert.ok(!f.plugin.unsavedLayouts.has(f.view));
});

function refusedSaves(f) {
  const calls = layoutRequests(f), original = f.identityApi.request;
  const store = { calls, attempts: 0, refuse: true };
  f.identityApi.request = async request => {
    if (request?.operation !== "board.layout.set") return original(request);
    store.attempts += 1;
    if (store.refuse) throw new Error("The store is being read.");
    return original(request);
  };
  return store;
}

for (const [left, leave] of [
  ["for the list", f => f.view.setLayout("list")],
  ["for another tab", f => f.view.selectTab("mentions", "")],
  ["because the shared data loads again", f => {
    f.plugin.isLoading = () => true;
    f.view.renderData(true);
    delete f.plugin.isLoading;
  }],
]) {
  test(`Moves save 5 seconds after the last move when the whiteboard was left ${left} meanwhile`, async t => {
    const f = await whiteboard(t, { tasks: linkedTasks });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const calls = layoutRequests(f);
    f.view.wbMove("t1", 104, 96);
    t.mock.timers.tick(SAVE_DELAY_MS - 1);
    leave(f);
    assert.ok(!f.view.wb.viewport.isConnected, "the whiteboard is no longer drawn");
    t.mock.timers.tick(1);
    await ticks();
    assert.deepEqual(calls.set.map(nodes => nodes.map(node => [node.id, node.x])), [[["t1", 104]]]);
    assert.equal(f.view.wb.pending.size, 0);
  });
}

test("A refused save of the positions says so, is tried again after growing pauses of at most 5 minutes, and the message leaves once it is saved", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = refusedSaves(f);
  f.view.wbMove("t1", 104, 96);
  const pauses = [];
  for (let pause = SAVE_DELAY_MS; pauses.length < 8; pause = Math.min(pause * 2, RETRY_LIMIT_MS)) {
    t.mock.timers.tick(pause - 1);
    await ticks();
    assert.equal(store.attempts, pauses.length, `nothing is written before ${pause} ms`);
    t.mock.timers.tick(1);
    await ticks();
    assert.equal(store.attempts, pauses.push(pause), `one attempt after ${pause} ms`);
    assert.match(f.view.statusText.textContent, /not saved yet.*The store is being read\./);
  }
  assert.equal(pauses.at(-1), RETRY_LIMIT_MS);
  store.refuse = false;
  t.mock.timers.tick(RETRY_LIMIT_MS);
  await ticks();
  assert.deepEqual(store.calls.set.map(nodes => nodes.map(node => node.id)), [["t1"]]);
  assert.equal(f.view.statusText.textContent, "");
  t.mock.timers.tick(10 * RETRY_LIMIT_MS);
  await ticks();
  assert.equal(store.calls.set.length, 1, "nothing is written twice");
});

test("Moves wait for Orbit Identity while it reloads and are saved afterwards", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = layoutRequests(f), identity = f.app.plugins.plugins["orbit-identity"];
  f.view.wbMove("t1", 104, 96);
  delete f.app.plugins.plugins["orbit-identity"];
  t.mock.timers.tick(SAVE_DELAY_MS);
  await ticks();
  f.app.plugins.plugins["orbit-identity"] = identity;
  t.mock.timers.tick(2 * SAVE_DELAY_MS);
  await ticks();
  assert.deepEqual(calls.set.map(nodes => nodes.map(node => node.id)), [["t1"]]);
});

test("Moves made while Orbit Identity could not store positions are saved once it can", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = layoutRequests(f), supported = f.identityApi.request;
  f.identityApi.request = async () => { throw new Error("Unknown Identity request operation."); };
  f.view.wbMove("t1", 104, 96);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await ticks();
  assert.equal(f.view.wb.notice.hidden, false, "the header says that the layout is not saved");
  f.identityApi.request = supported;
  await f.view.wbLoad();
  assert.equal(f.view.wb.notice.hidden, true);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await ticks();
  assert.deepEqual(calls.set.map(nodes => nodes.map(node => node.id)), [["t1"]]);
});

test("Moves refused while the Board closes are announced once and saved later without the Board", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = refusedSaves(f);
  f.view.wbMove("t1", 104, 96);
  await f.view.onClose();
  await ticks();
  assert.equal(store.attempts, 1, "closing saves at once");
  assert.equal(f.host.Notice.messages.filter(text => /not saved yet.*The store is being read\./.test(text)).length, 1);
  t.mock.timers.tick(2 * SAVE_DELAY_MS);
  await ticks();
  assert.equal(store.attempts, 2);
  store.refuse = false;
  t.mock.timers.tick(4 * SAVE_DELAY_MS);
  await ticks();
  assert.deepEqual(store.calls.set.map(nodes => nodes.map(node => node.id)), [["t1"]]);
  assert.equal(f.host.Notice.messages.length, 1);
});

test("Quitting Obsidian saves the moves of the last 5 seconds, and is not held up without any", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = layoutRequests(f), waits = [], quit = () => f.app.workspace.trigger("quit", { addPromise: wait => waits.push(wait) });
  quit();
  assert.equal(waits.length, 0, "Obsidian closes at once");
  f.view.wbMove("t1", 104, 96);
  quit();
  assert.equal(waits.length, 1);
  await waits[0];
  assert.deepEqual(calls.set.map(nodes => nodes.map(node => node.id)), [["t1"]]);
  quit();
  assert.equal(waits.length, 1, "saved moves hold nothing up");
});

test("A save that does not end holds up quitting Obsidian for 3 seconds at most", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  f.identityApi.request = () => new Promise(() => {});
  f.view.wbMove("t1", 104, 96);
  let closed = false;
  f.app.workspace.trigger("quit", { addPromise: wait => { void wait.then(() => { closed = true; }); } });
  t.mock.timers.tick(QUIT_WAIT_MS - 1);
  await ticks();
  assert.equal(closed, false);
  t.mock.timers.tick(1);
  await ticks();
  assert.equal(closed, true);
});

test("Turning Orbit Board off saves waiting moves once and leaves no retry behind", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = refusedSaves(f);
  f.view.wbMove("t1", 104, 96);
  f.plugin.onunload();
  await ticks();
  assert.equal(store.attempts, 1);
  t.mock.timers.tick(10 * RETRY_LIMIT_MS);
  await ticks();
  assert.equal(store.attempts, 1);
});

test("Whiteboard cards draw the kit's chips and take the hooks the e2e harness uses", async t => {
  const f = await whiteboard(t, { tasks: linkedTasks });
  for (const name of ["wbMove", "wbSave", "wbFit", "wbPosition", "connectTasks", "renderWhiteboard"]) assert.equal(typeof f.view[name], "function", name);
  const card = f.view.wb.cards.get("t1");
  const chip = card.querySelector(".orbit-ui-chip");
  assert.ok(chip.querySelector(".orbit-ui-chip-label"), "a status chip is the kit's chip");
  for (const action of ["wb-zoom-out", "wb-zoom-in", "wb-fit", "wb-tidy"]) assert.ok(f.view.wbBar.querySelector(`[data-action="${action}"]`), action);
});

test("wbFit keeps the top-left cards inside the viewport when a tall board clamps at minimum zoom", async t => {
  const f = await whiteboard(t, { tasks: fixture => gridTasks(fixture, 145) });
  const wb = f.view.wb;
  wb.viewport.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 });
  f.view.wbFit();
  assert.equal(wb.zoom, 0.25, "tall 145-card board should clamp at MIN_Z");
  let minX = Infinity, minY = Infinity;
  for (const node of wb.nodes) {
    const pos = f.view.wbPosition(node.id);
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
  }
  assert.ok(wb.x + minX * wb.zoom >= 24 - 0.01, "leftmost card must stay inside viewport left padding");
  assert.ok(wb.y + minY * wb.zoom >= 24 - 0.01, "topmost card must not clip above viewport top edge");
});
