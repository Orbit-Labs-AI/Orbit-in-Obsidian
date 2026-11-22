"use strict";

const { createBoardFixture, createDomFixture } = require("./board-test-env.cjs");

function dispatch(f, node, type, extra = {}) {
  let stopped = false;
  const event = { ...extra, target: extra.target || node, stopPropagation() { stopped = true; } };
  const path = [];
  for (let cursor = node; cursor; cursor = cursor.parentNode) path.push(cursor);
  if (!node.isConnected) {
    f.doc.emit(type, { ...event, target: f.doc });
    return;
  }
  for (const target of path) {
    target.emit(type, event);
    if (stopped) return;
  }
  f.doc.emit(type, event);
}

const ticks = async (count = 6) => { for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve)); };

const validStamp = value => typeof value === "string" && Number.isFinite(Date.parse(value));

function gridTasks(f, count, columns = 10) {
  return Array.from({ length: count }, (_, index) => f.makeRecord("task", `t${index + 1}`, {
    title: `Task ${index + 1}`, status: "todo", owner: "alice", assignee: "alice", createdAt: `2026-11-01T00:00:${String(index % 60).padStart(2, "0")}.000Z`,
  }));
}

async function whiteboard(t, { tasks, layout = [], rect = { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 }, options = {}, seed } = {}) {
  const f = await createBoardFixture(options);
  t.after(() => f.cleanup());
  f.identityApi.refresh ||= async () => {};
  f.state.tasks = typeof tasks === "function" ? tasks(f) : tasks || gridTasks(f, 4);
  f.state.boardLayout = layout.map(([id, x, y, at = "2026-11-01T00:00:00.000Z"]) => f.makeRecord("boardLayout", id, { cardId: id, x, y, at }));
  seed?.(f);
  f.view.state.filters.assignee = "";
  f.bumpRevision();
  f.view.selectTab("tasks", "");
  f.view.layout = "whiteboard";
  f.view.renderData();
  await ticks();
  f.view.wb.viewport._rect = rect;
  f.view.wbApply();
  return f;
}

function countingProto(t) {
  const proto = Object.getPrototypeOf(createDomFixture().doc.createElement("div"));
  const counts = { heightReads: 0, widthReads: 0, topReads: 0, dWrites: 0 };
  const defaults = { offsetHeight: 96, offsetWidth: 240, offsetTop: 0 };
  const saved = {
    offsetHeight: Object.getOwnPropertyDescriptor(proto, "offsetHeight"),
    offsetWidth: Object.getOwnPropertyDescriptor(proto, "offsetWidth"),
    offsetTop: Object.getOwnPropertyDescriptor(proto, "offsetTop"),
    setAttribute: proto.setAttribute,
  };
  for (const [name, key] of [["offsetHeight", "heightReads"], ["offsetWidth", "widthReads"], ["offsetTop", "topReads"]]) {
    Object.defineProperty(proto, name, {
      configurable: true,
      get() { counts[key] += 1; return this[`_${name}`] ?? defaults[name]; },
      set(value) { this[`_${name}`] = value; },
    });
  }
  proto.setAttribute = function setAttribute(key, value) {
    if (key === "d") counts.dWrites += 1;
    return saved.setAttribute.call(this, key, value);
  };
  const restore = () => {
    for (const name of ["offsetHeight", "offsetWidth", "offsetTop"]) {
      if (saved[name]) Object.defineProperty(proto, name, saved[name]);
      else delete proto[name];
    }
    proto.setAttribute = saved.setAttribute;
  };
  t.after(restore);
  const reset = () => { for (const key of Object.keys(counts)) counts[key] = 0; };
  return { counts, reset };
}

function visibleRegion(wb) {
  const rect = wb.viewport._rect;
  return { left: -wb.x / wb.zoom, top: -wb.y / wb.zoom, right: (rect.width - wb.x) / wb.zoom, bottom: (rect.height - wb.y) / wb.zoom };
}

module.exports = { dispatch, ticks, validStamp, gridTasks, whiteboard, countingProto, visibleRegion };
