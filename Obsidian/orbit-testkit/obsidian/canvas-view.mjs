import { describeView, printsAs } from "../print.mjs";
import { createEditor } from "./editor.mjs";
import { changedLines } from "./views.mjs";

export const CANVAS = "canvas";
export const HISTORY_DELAY = 250;
export const HISTORY_STEPS = 100;
const CARD_SIZE = { width: 250, height: 60 };

const isFlat = value => typeof value !== "object";

function rowsOf(value) {
  if (isFlat(value) || value === null || Object.values(value).every(isFlat)) return [JSON.stringify(value)];
  const isList = Array.isArray(value);
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  const rows = entries.flatMap(([key, item], index) => {
    const own = rowsOf(item);
    if (!isList) own[0] = JSON.stringify(key) + ":" + own[0];
    if (index < entries.length - 1) own[own.length - 1] += ",";
    return own.map(row => "\t" + row);
  });
  return [isList ? "[" : "{", ...rows, isList ? "]" : "}"];
}

export const canvasText = value => rowsOf(value).join("\n");

class CanvasHistory {
  data = [];
  current = 0;
  canUndo() { return this.current > 0; }
  undo() { return this.canUndo() ? this.data[--this.current] : null; }
  canRedo() { return this.current < this.data.length - 1; }
  redo() { return this.canRedo() ? this.data[++this.current] : null; }
  push(step) {
    if (this.canRedo()) this.data.length = this.current + 1;
    this.data.push(step);
    if (this.data.length >= HISTORY_STEPS) this.data.shift();
    this.current = this.data.length - 1;
  }
  clear() { Object.assign(this, { data: [], current: 0 }); }
}

class CanvasNode {
  x = 0;
  y = 0;
  width = 100;
  height = 100;
  color = "";
  text = "";
  unknownData = {};
  child = null;
  isEditing = false;
  constructor(canvas, id, type) { Object.assign(this, { canvas, id, type }); }
  getData() {
    const { unknownData, id, x, y, width, height, color, type, text } = this;
    return { ...unknownData, id, x, y, width, height, ...(color ? { color } : {}), ...(type === "text" ? { type, text } : {}) };
  }
  setData({ x, y, width, height, color, ...unknownData }) {
    for (const [name, value] of Object.entries({ x, y, width, height })) if (!Number.isNaN(Math.round(value))) this[name] = Math.round(value);
    Object.assign(this, { color: color || "", unknownData });
    if (typeof unknownData.text === "string") this.setText(unknownData.text);
  }
  setText(text) {
    if (this.text === text) return;
    this.text = text;
    this.child?.set(text);
  }
  moveTo({ x, y }) { Object.assign(this, { x: Math.round(x), y: Math.round(y) }); }
  startEditing() {
    this.isEditing = true;
    if (this.child) return this.child.editor;
    const editor = createEditor({ text: this.text, onChange: text => { this.text = text; this.canvas.requestSave(); } });
    this.child = { editor, set: text => editor.cm.dispatch({ changes: changedLines(editor.cm.state.doc, text), userEvent: "set" }) };
    return editor;
  }
  blur() { Object.assign(this, { isEditing: false, child: null }); }
}

class Canvas {
  data = {};
  nodes = new Map();
  edges = new Map();
  history = new CanvasHistory();
  isDragging = false;
  constructor(view, debounce) {
    this.view = view;
    this.requestPushHistory = debounce(step => this.pushHistory(step), HISTORY_DELAY, true);
  }
  getData() { return { ...this.data, nodes: [...this.nodes.values()].map(node => node.getData()), edges: [...this.edges.values()].map(edge => ({ ...edge })) }; }
  setData(data) {
    if (!data || !Object.keys(data).length) return;
    this.importData(data, true);
    this.data = data;
    this.pushHistory(data);
  }
  importData({ nodes, edges }, isWhole) {
    if (!Array.isArray(nodes)) return;
    const shown = new Set();
    for (const data of nodes) {
      const node = this.nodes.get(data.id) ?? new CanvasNode(this, data.id, data.type);
      this.raise(node);
      node.setData(data);
      shown.add(node);
    }
    if (isWhole) for (const node of [...this.nodes.values()]) if (!shown.has(node)) this.removeNode(node);
    if (!Array.isArray(edges)) return;
    const drawn = new Set(edges.filter(({ fromNode, toNode }) => this.nodes.has(fromNode) && this.nodes.has(toNode)).map(edge => edge.id));
    if (isWhole) for (const id of [...this.edges.keys()]) if (!drawn.has(id)) this.edges.delete(id);
    for (const edge of edges) {
      if (!drawn.has(edge.id)) { this.edges.delete(edge.id); continue; }
      edge.fromSide ||= "right";
      edge.toSide ||= "left";
      this.edges.set(edge.id, { ...edge });
    }
  }
  clear() {
    this.nodes.clear();
    this.edges.clear();
    this.history.clear();
    this.data = {};
    this.requestPushHistory.cancel();
  }
  raise(node) {
    this.nodes.delete(node.id);
    this.nodes.set(node.id, node);
  }
  removeNode(node) {
    for (const [id, { fromNode, toNode }] of [...this.edges]) if ([fromNode, toNode].includes(node.id)) this.edges.delete(id);
    this.nodes.delete(node.id);
    node.blur();
  }
  requestSave(isStep = true) {
    this.data = this.getData();
    if (isStep) this.requestPushHistory(this.data);
    this.view.requestSave();
  }
  undo() { if (this.history.canUndo()) this.applyHistory(this.history.undo()); }
  redo() { if (this.history.canRedo()) this.applyHistory(this.history.redo()); }
  applyHistory(step) {
    this.importData(step, true);
    this.data = step;
    this.view.requestSave();
    this.updateHistoryUI();
  }
  pushHistory(step) {
    this.history.push(step);
    this.updateHistoryUI();
  }
  updateHistoryUI() { Object.assign(this, { undoEnabled: this.history.canUndo(), redoEnabled: this.history.canRedo() }); }
  createTextNode({ id, pos, size = CARD_SIZE, text = "" }) {
    const node = new CanvasNode(this, id, "text");
    node.setData({ id, type: "text", text, ...pos, ...size });
    this.raise(node);
    this.requestSave();
    return node;
  }
  deleteNode(node) {
    this.removeNode(node);
    this.requestSave();
  }
  dragNode(node) {
    const start = { x: node.x, y: node.y };
    const over = () => { this.isDragging = false; };
    this.isDragging = true;
    this.raise(node);
    return {
      move: ({ x, y }) => node.moveTo({ x: start.x + x, y: start.y + y }),
      drop: () => { over(); this.requestSave(); },
      cancel: () => { node.moveTo(start); over(); },
    };
  }
  drawEdge(id, from) {
    const edge = { id, fromNode: from.id, fromSide: "right", toNode: "", toSide: "left" };
    const over = () => { this.isDragging = false; };
    this.isDragging = true;
    this.edges.set(id, edge);
    return {
      drop: to => { edge.toNode = to.id; this.requestSave(); over(); },
      cancel: () => { this.edges.delete(id); over(); },
    };
  }
}

export function createCanvasView({ TextFileView }, { debounce }) {
  class CanvasView extends TextFileView {
    isPlaintext = false;
    canvas = new Canvas(this, debounce);
    getViewType() { return CANVAS; }
    getViewData() { return canvasText(this.canvas.data); }
    setViewData(text, clear) {
      if (clear) this.clear();
      if (text) this.canvas.setData(JSON.parse(text));
    }
    clear() { this.canvas.clear(); }
    async onClose() {
      for (const node of this.canvas.nodes.values()) if (node.isEditing) node.blur();
      await super.onClose();
      this.canvas.clear();
    }
  }
  printsAs(Canvas, canvas => "canvas with " + canvas.nodes.size + " cards");
  printsAs(CanvasNode, node => "card " + node.id);
  return printsAs(CanvasView, describeView);
}
