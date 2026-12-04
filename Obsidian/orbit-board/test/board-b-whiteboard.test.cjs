"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { dispatch, ticks, validStamp, gridTasks, whiteboard, countingProto, visibleRegion } = require("./helpers/board-b-dom.cjs");

const LOAD_DEADLINE_MS = 15000;
const SAVE_DELAY_MS = 5000;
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
