import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const dir = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const host = { setIcon() {}, Notice: class {}, Component: class {}, MarkdownView: class {} };
const { StructureMode } = loadLocal(path.join(dir, "../../orbit-core/comments/structure-mode.js"), host);

function scene({ failFocus = false } = {}) {
  const live = new Set();
  const events = target => {
    target.handlers = new Map();
    target.addEventListener = (type, fn) => { if (!target.handlers.has(type)) target.handlers.set(type, new Set()); target.handlers.get(type).add(fn); live.add(fn); };
    target.removeEventListener = (type, fn) => { target.handlers.get(type)?.delete(fn); live.delete(fn); };
    target.dispatch = (type, event) => { for (const fn of [...(target.handlers.get(type) || [])]) fn(event); };
    return target;
  };
  const make = (tag, doc) => events({ tagName: tag.toUpperCase(), ownerDocument: doc, children: [], parentNode: null, className: "", hidden: false, style: {}, dataset: {}, attrs: {}, textContent: "",
    classList: { names: new Set(), add(...c) { c.forEach(x => this.names.add(x)); }, remove(...c) { c.forEach(x => this.names.delete(x)); }, contains(c) { return this.names.has(c); }, toggle(c, on) { if (on) this.names.add(c); else this.names.delete(c); } },
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(x => x !== this); this.parentNode = null; },
    setAttribute(key, value) { this.attrs[key] = String(value); }, removeAttribute(key) { delete this.attrs[key]; },
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }, closest() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400 }; },
    focus() { if (failFocus && String(this.className).includes("structure-sink")) throw new Error("planted failure"); },
    isConnected: true, offsetWidth: 40, scrollTop: 0, scrollLeft: 0, clientWidth: 600, clientHeight: 400 });
  const records = [];
  const win = events({ getComputedStyle: () => ({ position: "relative", paddingLeft: "0", paddingRight: "0" }), requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: id => clearTimeout(id), setTimeout, clearTimeout,
    app: { orbitDiagnostics: { push: record => records.push(record) } } });
  const doc = events({ defaultView: win, activeElement: null, createElement: tag => make(tag, doc) });
  doc.body = make("body", doc);
  const text = "First paragraph.\n\nSecond paragraph.\n";
  const scroller = make("div", doc), content = make("div", doc), container = make("div", doc), cmDom = make("div", doc);
  scroller.appendChild(content);
  let editorFocused = 0;
  const view = { file: { path: "Notes/a.md" }, containerEl: container, getMode: () => "source",
    editor: { getValue: () => text, getCursor: () => ({ line: 0, ch: 0 }), posToOffset: () => 0, focus: () => { editorFocused++; }, scrollIntoView() {},
      cm: { scrollDOM: scroller, contentDOM: content, dom: cmDom, documentTop: 0, state: { doc: { length: text.length } }, lineBlockAt: () => ({ top: 0, bottom: 20 }), posAtCoords: () => 0 } } };
  const plugin = { app: { workspace: { on: () => ({}), offref() {} } }, sourceSnapshots: new Map(), readingSections: new Map(), toolbar: () => ({ show() {}, hide() {}, schedulePlace() {} }) };
  return { plugin, view, doc, win, scroller, content, container, live, records, focused: () => editorFocused };
}

test("a structure selection that fails while it starts removes its listeners, frame and sink, reports the failure and rethrows it", () => {
  const s = scene({ failFocus: true });
  assert.throws(() => new StructureMode(s.plugin, s.view), /planted failure/);
  assert.equal(s.live.size, 0);
  assert.equal(s.scroller.children.filter(child => child !== s.content).length, 0);
  assert.equal(s.container.children.length, 0);
  assert.equal(s.doc.body.classList.contains("orbit-comments-structure-mode"), false);
  assert.equal(s.scroller.classList.contains("orbit-comments-structure-host"), false);
  assert.equal(s.records.length, 1);
  assert.equal(s.records[0].event, "comments.structure-mode-failed");
  assert.equal(s.records[0].data.phase, "start");
});

test("a failure inside a pointer handler ends the structure selection completely and gives the note its clicks back", () => {
  const s = scene();
  const mode = new StructureMode(s.plugin, s.view);
  assert.equal(mode.alive, true);
  assert.ok(s.live.size > 0);
  s.view.editor.cm.posAtCoords = () => { throw new Error("planted failure"); };
  s.doc.activeElement = s.container.children[0];
  s.scroller.dispatch("pointerdown", { type: "pointerdown", button: 0, target: s.content, clientX: 5, clientY: 5, preventDefault() {}, stopPropagation() {} });
  assert.equal(mode.alive, false);
  assert.equal(s.live.size, 0);
  assert.equal(s.scroller.children.filter(child => child !== s.content).length, 0);
  assert.equal(s.records.at(-1).data.phase, "pointerdown");
  assert.equal(s.focused(), 1);
});
