"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");
const { countingProto, ticks } = require("./helpers/board-b-dom.cjs");

function transfer() {
  const data = new Map();
  return { get types() { return [...data.keys()]; }, setData(key, value) { data.set(key, String(value)); }, getData(key) { return data.get(key) || ""; }, setDragImage() {}, effectAllowed: "move", dropEffect: "" };
}

function sortable(f, onMove) {
  const host = f.doc.createElement("div");
  f.doc.body.appendChild(host);
  const list = f.modalsModule.sortableList(f.plugin, host, { rows: ["a", "b", "c", "d"].map(id => ({ id, title: `Row ${id}` })), onMove, run: (label, action) => action() });
  const rows = list.querySelectorAll(".orbit-ui-list-row");
  rows.forEach((row, index) => {
    row.offsetTop = index * 40;
    row.offsetHeight = 40;
    row._rect = { left: 0, right: 300, top: 100 + index * 40, bottom: 140 + index * 40, width: 300, height: 40 };
  });
  return { list, rows };
}

test("The drop slot of a sorted list follows the pointer after the dialog body scrolls during a drag", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const moves = [];
  const { list, rows } = sortable(f, ids => { moves.push(ids); });
  const dt = transfer();
  rows[0].emit("pointerdown", { target: rows[0].querySelector(".orbit-ui-list-grip") });
  rows[0].emit("dragstart", { dataTransfer: dt });
  list.emit("dragover", { clientY: 150, dataTransfer: dt });
  rows.forEach((row, index) => { row._rect = { ...row._rect, top: index * 40, bottom: 40 + index * 40 }; });
  f.doc.emit("scroll", { target: f.doc.body });
  list.emit("dragover", { clientY: 150, dataTransfer: dt });
  list.emit("drop", { clientY: 150, dataTransfer: dt });
  await ticks();
  assert.deepEqual(moves.at(-1), ["b", "c", "d", "a"], "a pointer below the last row's middle drops at the end");
});

test("Dragging over a sorted list moves the drop line without reading row offsets on each event", async t => {
  const { counts, reset } = countingProto(t);
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const { list, rows } = sortable(f, () => {});
  const dt = transfer();
  rows[0].emit("pointerdown", { target: rows[0].querySelector(".orbit-ui-list-grip") });
  rows[0].emit("dragstart", { dataTransfer: dt });
  list.emit("dragover", { clientY: 150, dataTransfer: dt });
  reset(); f.doc.rectReads = 0;
  for (const y of [160, 170, 180, 200]) list.emit("dragover", { clientY: y, dataTransfer: dt });
  assert.equal(counts.topReads + counts.heightReads + f.doc.rectReads, 0);
  const line = list.querySelector(".orbit-ui-drop-line");
  assert.match(line.style.transform, /translateY\(/);
  rows[0].emit("dragend");
  assert.equal(list.querySelector(".orbit-ui-drop-line"), null);
});
