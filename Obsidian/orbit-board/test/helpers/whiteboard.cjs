"use strict";

const { createBoardFixture, fire } = require("./board-test-env.cjs");

const CARD = Object.freeze({ width: 240, height: 96 });
const VIEWPORT = Object.freeze({ width: 1200, height: 800 });

function layOut(f, { width, height } = VIEWPORT) {
  f.dom.css(".orbit-board-wb-viewport", { position: "fixed", top: "0px", left: "0px", width: `${width}px`, height: `${height}px` });
  f.dom.css(".orbit-board-wb-card", { width: `${CARD.width}px`, height: `${CARD.height}px` });
}

function gridTasks(f, count) {
  return Array.from({ length: count }, (_, index) => f.makeRecord("task", `t${index + 1}`, {
    title: `Task ${index + 1}`, status: "todo", owner: "alice", assignee: "alice", createdAt: `2026-11-01T00:00:${String(index % 60).padStart(2, "0")}.000Z`,
  }));
}

async function whiteboard(t, { tasks, layout = [], options = {}, size, seed } = {}) {
  const f = await createBoardFixture(options);
  t.after(() => f.cleanup());
  layOut(f, size);
  f.state.tasks = typeof tasks === "function" ? tasks(f) : tasks || gridTasks(f, 4);
  f.state.boardLayout = layout.map(([id, x, y, at = "2026-11-01T00:00:00.000Z"]) => f.makeRecord("boardLayout", id, { cardId: id, x, y, at }));
  seed?.(f);
  f.bumpRevision();
  f.view.selectTab("tasks", "");
  f.view.setLayout("whiteboard");
  await f.settle();
  return f;
}

function press(f, target, { x = 100, y = 100, pointerId = 7 } = {}) {
  const send = (type, buttons, at = { x, y }) => fire(target.isConnected ? target : f.doc.body, type, { clientX: at.x, clientY: at.y, pointerId, buttons });
  const letGo = type => at => {
    f.dom.pointerDown = false;
    send(type, 0, at);
  };
  f.dom.pointerDown = true;
  send("pointerdown", 1);
  return {
    move: at => send("pointermove", 1, at),
    moveAfterMissedRelease: at => { f.dom.pointerDown = false; send("pointermove", 0, at); },
    release: letGo("pointerup"),
    cancel: letGo("pointercancel"),
  };
}

function watchPaths(f) {
  const writes = new f.win.MutationObserver(() => {});
  writes.observe(f.view.wb.svg, { attributes: true, attributeFilter: ["d"], subtree: true });
  return { count: () => writes.takeRecords().length, stop: () => writes.disconnect() };
}

function visibleRegion(wb, { width, height } = VIEWPORT) {
  return { left: -wb.x / wb.zoom, top: -wb.y / wb.zoom, right: (width - wb.x) / wb.zoom, bottom: (height - wb.y) / wb.zoom };
}

module.exports = { CARD, gridTasks, layOut, press, visibleRegion, watchPaths, whiteboard };
