"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { describeDocument, describeElement, printsAs } = require("../../../orbit-testkit/print.mjs");

const DECISIONS_SRC = path.resolve(__dirname, "../../src");

class MockClassList {
  constructor(node) {
    this.node = node;
    this.set = new Set();
  }
  _syncFromString(str) {
    this.set = new Set(String(str || "").split(/\s+/).filter(Boolean));
  }
  add(...names) {
    for (const n of names) if (n) this.set.add(n);
  }
  remove(...names) {
    for (const n of names) this.set.delete(n);
  }
  toggle(name, force) {
    if (force === undefined) {
      if (this.set.has(name)) { this.set.delete(name); return false; }
      this.set.add(name); return true;
    }
    if (force) this.set.add(name);
    else this.set.delete(name);
    return Boolean(force);
  }
  contains(name) { return this.set.has(name); }
  toString() { return [...this.set].join(" "); }
}

class MockNode {
  constructor(tagName, ownerDocument, text = null) {
    this.tagName = String(tagName || "DIV").toUpperCase();
    this.ownerDocument = ownerDocument;
    this.nodeType = tagName === "#text" ? 3 : 1;
    this.children = [];
    this.parentNode = null;
    this._attrs = new Map();
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = new MockClassList(this);
    this._text = text !== null ? String(text) : "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.listeners = new Map();
  }
  get firstChild() { return this.children[0] || null; }
  get childNodes() { return this.children; }
  get className() { return this.classList.toString(); }
  set className(val) { this.classList._syncFromString(val); }
  addClass(cls) { this.classList.add(cls); }
  setText(txt) { this.textContent = txt; }
  get textContent() {
    if (this.nodeType === 3) return this._text;
    if (this.children.length === 0) return this._text;
    return this.children.map(c => c.textContent).join("");
  }
  set textContent(val) {
    this.children = [];
    this._text = String(val ?? "");
  }
  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }
  setAttribute(name, value) {
    const key = String(name);
    const str = String(value ?? "");
    this._attrs.set(key, str);
    if (key.toLowerCase() === "class") this.className = str;
  }
  getAttribute(name) {
    const key = String(name);
    if (this._attrs.has(key)) return this._attrs.get(key);
    const lower = key.toLowerCase();
    for (const [k, v] of this._attrs.entries()) {
      if (k.toLowerCase() === lower) return v;
    }
    return null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  removeAttribute(name) {
    const lower = String(name).toLowerCase();
    for (const k of [...this._attrs.keys()]) {
      if (k.toLowerCase() === lower) this._attrs.delete(k);
    }
  }
  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child, reference) {
    if (!reference) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const index = this.children.indexOf(reference);
    this.children.splice(index < 0 ? this.children.length : index, 0, child);
    return child;
  }
  get nextSibling() {
    const siblings = this.parentNode?.children;
    return siblings ? siblings[siblings.indexOf(this) + 1] || null : null;
  }
  removeChild(child) {
    this.children = this.children.filter(c => c !== child);
    if (child.parentNode === this) child.parentNode = null;
    return child;
  }
  replaceChildren(...next) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = "";
    for (const n of next) {
      if (typeof n === "string") this.appendChild(this.ownerDocument.createTextNode(n));
      else if (n) this.appendChild(n);
    }
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  replaceWith(...items) {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    const idx = parent.children.indexOf(this);
    if (idx < 0) return;
    this.parentNode = null;
    const nodes = items
      .filter(i => i !== "" && i !== null && i !== undefined)
      .map(i => (typeof i === "string" ? this.ownerDocument.createTextNode(i) : i));
    for (const n of nodes) n.parentNode = parent;
    parent.children.splice(idx, 1, ...nodes);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
  click() {
    for (const fn of [...(this.listeners.get("click") || [])]) fn({ target: this, currentTarget: this, preventDefault() {} });
  }
  querySelectorAll(selector) {
    const out = [];
    const want = String(selector || "").trim().toLowerCase();
    const walk = node => {
      for (const c of node.children) {
        if (c.nodeType === 1) {
          if (want === "*" || want === c.tagName.toLowerCase()) out.push(c);
          else if (want.startsWith(".") && c.classList.contains(want.slice(1))) out.push(c);
        }
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  empty() { this.replaceChildren(); }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  scrollIntoView() {}
  focus() {}
}
printsAs(MockNode, describeElement);

function createMockDocument() {
  const doc = {
    head: null,
    createElement: tag => new MockNode(tag, doc),
    createTextNode: text => new MockNode("#text", doc, text),
    getElementById: () => null,
  };
  printsAs(doc, describeDocument);
  doc.head = new MockNode("head", doc);
  return doc;
}

function createMockObsidian(extra = {}) {
  const doc = extra.doc || createMockDocument();
  class Component {
    constructor() { this._children = []; this._cleanups = []; }
    load() {}
    register(cb) { if (typeof cb === "function") this._cleanups.push(cb); }
    registerEvent() {}
    addChild(c) { this._children.push(c); return c; }
    removeChild(c) { this._children = this._children.filter(x => x !== c); return c; }
    unload() {
      for (const cb of this._cleanups.splice(0)) cb();
      for (const c of this._children.splice(0)) c?.unload?.();
    }
  }
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = doc.createElement("div");
      this.contentEl = doc.createElement("div");
      this.titleEl = doc.createElement("div");
    }
    registerEvent() {}
    open() { this.onOpen?.(); }
    close() { this.onClose?.(); }
  }
  class Plugin {
    constructor(app) { this.app = app; this.manifest = { id: "orbit-decisions", version: "0.0.9" }; this._cleanups = []; }
    register(cb) { if (typeof cb === "function") this._cleanups.push(cb); }
    registerEvent() {}
    addCommand() {}
    registerEditorSuggest() {}
    registerMarkdownCodeBlockProcessor() {}
  }
  class EditorSuggest { constructor(app) { this.app = app; } close() {} }
  class MarkdownRenderChild extends Component { constructor(el) { super(); this.containerEl = el; } }
  class MarkdownView {}
  class TFile { constructor(filePath = "") { this.path = filePath; this.extension = filePath.split(".").pop() || ""; this.basename = path.basename(filePath, `.${this.extension}`); } }
  class Notice { constructor(message) { Notice.messages.push(message); } }
  Notice.messages = [];
  class Scope { register() {} }
  const Menu = class { addItem() { return this; } addSeparator() { return this; } };
  return {
    Component,
    Modal,
    Plugin,
    EditorSuggest,
    MarkdownRenderChild,
    MarkdownView,
    TFile,
    Notice,
    Scope,
    Menu,
    Platform: { isMacOS: false },
    setIcon() {},
    setTooltip() {},
    MarkdownRenderer: extra.MarkdownRenderer || {
      async render(app, md, el) {
        const p = el.ownerDocument.createElement("p");
        p.textContent = md;
        el.appendChild(p);
      },
    },
    ...extra,
  };
}

const OBSIDIAN_ROOT = path.resolve(__dirname, "../../..");
const SHARED_SINGLETONS = new Set([
  path.join(OBSIDIAN_ROOT, "orbit-core/runtime/i18n.js"),
  path.join(OBSIDIAN_ROOT, "orbit-core/runtime/diagnostics.js"),
  path.join(OBSIDIAN_ROOT, "orbit-core/runtime/schedule.js"),
  path.join(OBSIDIAN_ROOT, "orbit-core/collab/core.js"),
  path.join(OBSIDIAN_ROOT, "orbit-core/collab/core-constants.js"),
  path.join(OBSIDIAN_ROOT, "orbit-core/collab/decisions-tally.js"),
  path.join(OBSIDIAN_ROOT, "orbit-core/collab/permissions.js"),
]);

function loadDecisionModule(relPath, obsidianHost, overrides = {}, { trace = null } = {}) {
  const cache = new Map();
  const entry = path.resolve(DECISIONS_SRC, relPath);
  function load(filename) {
    filename = path.resolve(filename);
    if (cache.has(filename)) return cache.get(filename).exports;
    const mod = { exports: {} };
    cache.set(filename, mod);
    trace?.add(path.relative(OBSIDIAN_ROOT, filename));
    const localRequire = name => {
      if (name === "obsidian") return obsidianHost;
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (!name.startsWith(".")) return require(name);
      let target = path.resolve(path.dirname(filename), name);
      if (!fs.existsSync(target) && fs.existsSync(`${target}.js`)) target = `${target}.js`;
      if (!fs.existsSync(target) && fs.existsSync(`${target}.cjs`)) target = `${target}.cjs`;
      if (SHARED_SINGLETONS.has(target) || !target.startsWith(OBSIDIAN_ROOT) || !target.endsWith(".js")) {
        return require(target);
      }
      return load(target);
    };
    const code = fs.readFileSync(filename, "utf8");
    new Function("require", "module", "exports", "__filename", "__dirname", code)(
      localRequire, mod, mod.exports, filename, path.dirname(filename)
    );
    return mod.exports;
  }
  return load(entry);
}

function createEditor(rawText) {
  let value = String(rawText ?? "");
  let cursor = { line: 0, ch: 0 };
  let getRangeCalls = 0;
  const lines = () => value.split("\n");
  const offset = pos => {
    const arr = lines();
    let off = 0;
    for (let i = 0; i < pos.line && i < arr.length; i++) off += arr[i].length + 1;
    return off + Math.max(0, pos.ch);
  };
  return {
    getValue: () => value,
    getLine: n => lines()[n],
    lineCount: () => lines().length,
    getRange: (a, b) => {
      getRangeCalls++;
      return value.slice(offset(a), offset(b));
    },
    replaceRange: (insert, a, b) => {
      const start = offset(a);
      const end = b ? offset(b) : start;
      value = value.slice(0, start) + insert + value.slice(end);
    },
    getCursor: which => (which === "to" ? { ...cursor } : { ...cursor }),
    setCursor: pos => { cursor = { ...pos }; },
    offsetToPos: off => {
      const prefix = value.slice(0, off).split("\n");
      return { line: prefix.length - 1, ch: prefix[prefix.length - 1].length };
    },
    focus() {},
    get getRangeCalls() { return getRangeCalls; },
  };
}

module.exports = {
  DECISIONS_SRC,
  MockNode,
  createMockDocument,
  createMockObsidian,
  loadDecisionModule,
  createEditor,
};
