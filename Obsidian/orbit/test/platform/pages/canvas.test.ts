import assert from "node:assert/strict";
import { test } from "node:test";
import { canvasTurn, watchCanvases } from "../../../src/platform/pages/canvas.ts";

const path = "Workshop.canvas";
const card = (id: string, text = id) => ({ id, type: "text", text });
const scene = (...nodes: ReturnType<typeof card>[]) => ({ nodes, edges: [] });
const value = (s: string) => JSON.parse(s) as ReturnType<typeof scene>;
function board() {
  const base = scene(card("a"), card("b"));
  const now = scene(...base.nodes, card("mine"));
  const remote = scene(...base.nodes, card("theirs"));
  const history = { data: [base, now], current: 1 };
  let events = 0;
  const node = {
    isEditing: false, text: "a",
    child: { requestSave: { run() { node.text = "a, mine"; now.nodes[0]!.text = node.text; } },
      editor: { getValue: () => "a, mine", cm: { composing: false } } },
  };
  const canvas = { data: now, nodes: new Map([["a", node]]), isDragging: false, history, updateHistoryUI() { events++; } };
  const view = {
    canvas, file: { path }, dirty: true, data: JSON.stringify(base), lastSavedData: JSON.stringify(base),
    getViewData: () => JSON.stringify(canvas.data),
    setViewData(next: string) { canvas.data = value(next); history.data.push(canvas.data); history.current++; },
    requestSave() { this.dirty = true; },
  };
  const workspace = { getLeavesOfType: () => [{ view }], on: () => ({}), offref() {} };
  return { view, node, canvas, base, now, remote, history, workspace, events: () => events };
}

test("a card still in its editor joins the incoming nodes, and undo and redo only change the local drawing", { tags: ["sync.open-canvas-merge"] }, () => {
  const b = board();
  b.node.isEditing = true;
  const next = canvasTurn(b.workspace, path, JSON.stringify(b.base));
  assert.equal(value(next.live).nodes[0]?.text, "a, mine");
  const joined = scene(...value(next.live).nodes, card("theirs"));
  next.show(JSON.stringify(joined));
  assert.deepEqual(b.canvas.data, joined);
  assert.equal(b.history.current, 1);
  assert.equal(b.history.data.length, 2);
  assert.deepEqual(b.history.data[0]?.nodes.map(n => n.id), ["a", "b", "theirs"]);
  assert.deepEqual(b.history.data[1], joined);
  assert.equal(b.node.isEditing, true);
  assert.equal(b.events(), 1);
});

test("a colleague's change of the same card stays in every undo step and a deleted card stays out", { tags: ["sync.open-canvas-merge"] }, () => {
  const b = board();
  b.now.nodes[0]!.text = "my revision";
  const turn = canvasTurn(b.workspace, path, JSON.stringify(b.base));
  turn.show(JSON.stringify(scene(card("a", "my revision with new words"), card("mine"))));
  for (const step of b.history.data) {
    assert.equal(step.nodes[0]?.text, "my revision with new words");
    assert.ok(!step.nodes.some(n => n.id === "b"));
  }
});

test("a drag, composition, unsupported editor or changed snapshot cannot be replaced", { tags: ["sync.open-canvas-merge"] }, () => {
  const b = board();
  const turn = () => canvasTurn(b.workspace, path, JSON.stringify(b.base));
  b.canvas.isDragging = true;
  assert.throws(turn, { code: "busy" });
  b.canvas.isDragging = false;
  b.node.isEditing = b.node.child.editor.cm.composing = true;
  assert.throws(turn, { code: "busy" });
  b.node.isEditing = b.node.child.editor.cm.composing = false;
  const planned = turn();
  b.now.nodes.push(card("late"));
  assert.equal(planned.ready(), false);
  assert.throws(() => planned.show(JSON.stringify(b.remote)), { code: "busy" });
  assert.ok(b.canvas.data.nodes.some(n => n.id === "late"));
  Reflect.deleteProperty(b.canvas, "history");
  assert.throws(turn, { code: "busy" });
});

test("an incoming canvas carries late words through native reload and uninstall restores the view", { tags: ["sync.open-canvas-merge"] }, () => {
  const b = board(), old = b.view.setViewData;
  const stop = watchCanvases(b.workspace);
  b.node.isEditing = true;
  const outside = JSON.stringify(b.remote);
  b.view.lastSavedData = outside;
  b.view.setViewData(outside);
  assert.equal(b.canvas.data.nodes.find(n => n.id === "a")?.text, "a, mine");
  assert.deepEqual(b.canvas.data.nodes.map(n => n.id), ["a", "b", "mine", "theirs"]);
  stop();
  assert.ok(b.view.setViewData === old);
});
