"use strict";
const { describeElement, describeView, printsAs } = require("../../orbit-testkit/print.mjs");
class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(name, fn) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(fn); }
  removeEventListener(name, fn) { this.listeners.get(name)?.delete(fn); }
  emit(name, extra = {}) { const event = { target: this, preventDefault() {}, stopPropagation() {}, ...extra }; for (const fn of [...(this.listeners.get(name) || [])]) fn(event); }
}
class Element extends Events {
  constructor(tag, doc) {
    super(); this.tagName = tag.toUpperCase(); this.ownerDocument = doc; this.children = []; this.attributeValues = new Map(); this.dataset = {}; this.className = ""; this._text = "";
    this.style = { values: {}, setProperty(key, value) { this.values[key] = value; } }; this.rect = { left: 80, right: 320, top: 150, bottom: 180 };
    this.classList = { contains: c => this.className.split(" ").includes(c), add: (...classes) => { this.className = [...new Set([...this.className.split(" "), ...classes])].filter(Boolean).join(" "); }, remove: c => { this.className = this.className.split(" ").filter(x => x !== c).join(" "); }, toggle: (c, on) => on ? this.classList.add(c) : this.classList.remove(c) };
  }
  appendChild(child) { child.remove(); this.children.push(child); child.parentNode = this; return child; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(x => x !== this); this.parentNode = null; }
  replaceChildren(...children) { for (const child of [...this.children]) child.remove(); this._text = ""; for (const child of children) this.appendChild(child); }
  set textContent(text) { this.replaceChildren(); this._text = String(text); }
  get textContent() { return this._text + this.children.map(x => x.textContent).join(""); }
  get isConnected() { return this === this.ownerDocument.body || Boolean(this.parentNode?.isConnected); }
  contains(node) { return node === this || this.children.some(c => c.contains(node)); }
  get attributes() { return [...this.attributeValues].map(([name, value]) => ({ name, value })); }
  setAttribute(key, value) { this.attributeValues.set(key, String(value)); }
  getAttribute(key) { return this.attributeValues.has(key) ? this.attributeValues.get(key) : null; }
  hasAttribute(key) { return this.attributeValues.has(key); }
  removeAttribute(key) { this.attributeValues.delete(key); }
  getBoundingClientRect() { return this.rect; }
  focus() { this.ownerDocument.activeElement = this; }
  matches(selector) { return selector === "*" || (selector.startsWith(".") ? this.classList.contains(selector.slice(1)) : this.tagName === selector.toUpperCase()); }
  closest(selector) { for (let n = this; n; n = n.parentNode) if (selector.split(",").some(s => n.matches(s.trim()))) return n; return null; }
  querySelectorAll(selector) { return this.children.flatMap(c => [...(selector.split(",").some(s => c.matches(s.trim())) ? [c] : []), ...c.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
printsAs(Element, describeElement);
function documentFixture() {
  const doc = new Events(), win = new Events(); doc.defaultView = win; win.innerWidth = 1000; win.innerHeight = 700;
  win.requestAnimationFrame = fn => setTimeout(fn, 0); win.cancelAnimationFrame = clearTimeout;
  doc.createElement = tag => new Element(tag, doc); doc.body = doc.createElement("body"); doc.activeElement = doc.body;
  return doc;
}
class Component {
  constructor() { this.children = new Set(); this.cleanups = []; }
  load() { this.loaded = true; this.onload?.(); for (const child of this.children) if (!child.loaded) child.load(); }
  unload() { for (const child of [...this.children]) this.removeChild(child); for (const off of this.cleanups.splice(0)) off(); this.loaded = false; this.onunload?.(); }
  addChild(child) { this.children.add(child); if (this.loaded) child.load(); return child; }
  removeChild(child) { child.unload(); this.children.delete(child); }
  register(fn) { this.cleanups.push(fn); }
  registerEvent(ref) { this.register(() => ref.off()); }
}
const host = {
  Component, Plugin: class extends Component {}, MarkdownView: class {},
  ItemView: printsAs(class extends Component { constructor(leaf) { super(); this.app = leaf.app; this.contentEl = leaf.app.document.createElement("div"); leaf.app.document.body.appendChild(this.contentEl); } }, describeView),
  Modal: class {}, MarkdownRenderChild: class extends Component { constructor(container) { super(); this.containerEl = container; } },
  Notice: class {}, setIcon(el, icon) { el.dataset.icon = icon; },
  MarkdownRenderer: { async render(_app, text, el) { el.textContent = text; } },
};
const cm = {
  "@codemirror/view": { ViewPlugin: { fromClass(Type, spec) { return { Type, spec }; } }, Decoration: { none: [], set: list => list, mark(spec) { return { range: (from, to) => ({ from, to, ...spec }) }; } } },
  "@codemirror/state": { StateEffect: { define() { const token = {}; return { of: value => ({ value, is: type => type === token || type.token === token }), token }; } } },
};
function workspaceFixture(doc) {
  const events = new Events();
  return { containerEl: doc.body, getLeavesOfType: () => [], on(name, fn) { events.addEventListener(name, fn); return { off: () => events.removeEventListener(name, fn) }; }, offref: ref => ref.off(), trigger: name => events.emit(name), events };
}
module.exports = { documentFixture, Element, Component, host, cm, workspaceFixture };
