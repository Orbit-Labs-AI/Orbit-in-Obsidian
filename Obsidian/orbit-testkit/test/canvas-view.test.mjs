import assert from "node:assert/strict";
import { test } from "node:test";
import { WATCH_DELAY_MS } from "../disk.mjs";
import { createObsidian } from "../obsidian.mjs";
import { canvasText, HISTORY_DELAY } from "../obsidian/canvas-view.mjs";
import { SAVE_DELAY } from "../obsidian/views.mjs";

const PATH = "Board.canvas";
const card = (id, more = {}) => ({ id, type: "text", text: "text of " + id, x: 0, y: 0, width: 250, height: 60, ...more });
const board = (nodes, edges = []) => canvasText({ nodes, edges });
const START = board([card("a"), card("b")], [{ id: "ab", fromNode: "a", fromSide: "right", toNode: "b", toSide: "left" }]);

async function open(t, text = START) {
  const host = createObsidian({ canvas: true, files: { [PATH]: text } });
  t.after(() => host.dispose());
  const { app, clock, disk, vault } = await host.start();
  const leaf = app.workspace.getLeaf("tab");
  await leaf.openFile(vault.getFileByPath(PATH));
  const { view } = leaf;
  return { ...host, app, clock, disk, vault, leaf, view, canvas: view.canvas, outside: async next => { disk.outside.write(PATH, next); await clock.advance(WATCH_DELAY_MS + 10); } };
}

test("a canvas file opens in a canvas view, which writes its rows as Obsidian does and saves two seconds after the first change", async t => {
  const { canvas, clock, disk, view } = await open(t);
  assert.equal(view.getViewType(), "canvas");
  assert.equal(view.getViewData(), START);
  canvas.createTextNode({ id: "c", pos: { x: 10.4, y: 20 } });
  assert.equal(view.dirty, true);
  await clock.advance(SAVE_DELAY - 1);
  assert.equal(disk.text(PATH), START);
  await clock.advance(1);
  const [, , made] = JSON.parse(disk.text(PATH)).nodes;
  assert.deepEqual(made, { id: "c", type: "text", text: "", x: 10, y: 20, width: 250, height: 60 });
});

test("a change from outside takes the place of what is not saved yet, because the view does not call itself plain text", async t => {
  const { canvas, clock, disk, notices, outside, view } = await open(t);
  canvas.createTextNode({ id: "mine", pos: { x: 0, y: 0 } });
  const theirs = board([card("a"), card("b"), card("theirs")]);
  await outside(theirs);
  assert.equal(view.getViewData(), theirs);
  await clock.advance(SAVE_DELAY);
  assert.deepEqual([disk.text(PATH), notices.length], [theirs, 0]);
});

test("the canvas has a history of whole states: a step 250 ms after a change and one for every text that is set from outside", async t => {
  const { canvas, clock, outside } = await open(t);
  const shown = () => [...canvas.nodes.keys()].join("");
  canvas.createTextNode({ id: "c", pos: { x: 0, y: 0 } });
  await clock.advance(HISTORY_DELAY);
  await clock.advance(SAVE_DELAY);
  await outside(board([card("a"), card("b"), card("c"), card("d")]));
  assert.equal(shown(), "abcd");
  const seen = [];
  for (const step of ["undo", "undo", "undo", "redo", "redo"]) { canvas[step](); seen.push(shown()); }
  assert.deepEqual(seen, ["abc", "ab", "ab", "abc", "abcd"]);
});

test("a move or an arrow reaches the text of the view only when the pointer lets go", async t => {
  const { canvas, view } = await open(t);
  const [a, b] = canvas.nodes.values();
  const drag = canvas.dragNode(a);
  drag.move({ x: 30, y: 40 });
  assert.deepEqual([canvas.isDragging, a.x, view.getViewData()], [true, 30, START]);
  drag.drop();
  assert.equal(canvas.isDragging, false);
  assert.deepEqual(JSON.parse(view.getViewData()).nodes.map(({ id, x, y }) => [id, x, y]), [["b", 0, 0], ["a", 30, 40]]);
  const arrow = canvas.drawEdge("ba", b);
  assert.equal(JSON.parse(view.getViewData()).edges.length, 1);
  arrow.drop(a);
  assert.deepEqual(JSON.parse(view.getViewData()).edges.map(({ id }) => id), ["ab", "ba"]);
});

test("every letter typed in a card is in the text of the view at once, and a new text from outside goes into the open card around the cursor", async t => {
  const { canvas, outside, view } = await open(t);
  const editor = canvas.nodes.get("a").startEditing();
  editor.setCursor({ line: 0, ch: 4 });
  await outside(board([card("a", { text: "text of a, longer" }), card("b")]));
  assert.deepEqual([editor.getValue(), editor.getCursor()], ["text of a, longer", { line: 0, ch: 4 }]);
  editor.replaceSelection("ual", "input.type");
  assert.equal(JSON.parse(view.getViewData()).nodes[0].text, "textual of a, longer");
});

test("an empty file is an empty canvas, and a file that is no JSON does not open", async t => {
  const empty = await open(t, "");
  assert.equal(empty.view.getViewData(), "{}");
  const broken = await open(t, "{ no canvas");
  assert.equal(broken.view.file, null);
  assert.deepEqual(broken.messages, ["Failed to load Board.canvas"]);
  assert.equal(broken.disk.text(PATH), "{ no canvas");
});
