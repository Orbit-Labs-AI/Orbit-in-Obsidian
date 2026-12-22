"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture, fire } = require("./helpers/board-test-env.cjs");

const ROW_PX = 40, LEFT = 100;

async function sortable(t, onMove = () => {}) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const body = f.view.contentEl.appendChild(f.doc.createElement("div"));
  body.className = "scrolling-body";
  f.dom.css(".scrolling-body", { overflow: "auto" });
  f.dom.css(".orbit-ui-list-row", { height: `${ROW_PX}px` });
  f.dom.place(body, { left: 0, top: 100, width: 300, height: 100 });
  const list = f.modalsModule.sortableList(f.plugin, body, { rows: ["a", "b", "c", "d"].map(id => ({ id, title: `Row ${id}` })), onMove, run: (label, action) => action() });
  const dataTransfer = new f.dom.DataTransfer(), [row] = list.querySelectorAll(".orbit-ui-list-row");
  const at = (type, y) => fire(f.doc.elementFromPoint(LEFT, y), type, { clientX: LEFT, clientY: y, dataTransfer });
  return {
    f, body, list,
    grab() { fire(row.querySelector(".orbit-ui-list-grip"), "pointerdown"); fire(row, "dragstart", { dataTransfer }); },
    over: y => at("dragover", y),
    drop: y => at("drop", y),
    letGo: () => fire(row, "dragend", { dataTransfer }),
  };
}

test("The drop slot of a sorted list follows the pointer after the dialog body scrolls during a drag", async t => {
  const moves = [];
  const { f, body, grab, over, drop } = await sortable(t, ids => { moves.push(ids); });
  grab();
  over(190);
  body.scrollTop = 60;
  await f.clock.frame(2);
  assert.equal(body.scrollTop, 60);
  over(190);
  drop(190);
  await f.settle();
  assert.deepEqual(moves.at(-1), ["b", "c", "d", "a"], "a pointer below the last row's middle drops at the end");
});

test("Dragging over a sorted list moves the drop line without reading row offsets on each event", async t => {
  const { f, list, grab, over, letGo } = await sortable(t);
  grab();
  over(170);
  const line = () => list.querySelector(".orbit-ui-drop-line"), { layoutReads } = f.dom.counts;
  for (const y of [175, 180, 190, 195]) over(y);
  assert.equal(f.dom.counts.layoutReads, layoutReads);
  assert.match(line().style.transform, /translateY\(/);
  letGo();
  assert.equal(line(), null);
});
