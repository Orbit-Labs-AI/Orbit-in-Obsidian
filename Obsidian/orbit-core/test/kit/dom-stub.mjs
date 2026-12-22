import { describeDocument, describeElement, describeWindow, printsAs } from "../../../orbit-testkit/print.mjs";
const PROPERTY_ATTRIBUTES = Object.freeze({ href: "href", className: "class", rel: "rel", target: "target", type: "type" });
const BOOLEAN_ATTRIBUTES = Object.freeze(["open", "disabled"]);

export class FakeEvents {
  constructor() { this._listeners = new Map(); this.listenerRecords = []; }
  addEventListener(type, listener, options) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(listener);
    this.listenerRecords.push({ type, listener, options });
  }
  removeEventListener(type, listener) {
    this._listeners.get(type)?.delete(listener);
    const idx = this.listenerRecords.findIndex(entry => entry.type === type && entry.listener === listener);
    if (idx >= 0) this.listenerRecords.splice(idx, 1);
  }
  emit(type, extra = {}) {
    const event = { type, target: this, preventDefault() {}, stopPropagation() {}, ...extra };
    for (const fn of [...(this._listeners.get(type) || [])]) fn(event);
    return event;
  }
}

export class FakeText {
  constructor(value) { this.nodeType = 3; this.nodeValue = String(value); this.parentNode = null; }
  get textContent() { return this.nodeValue; }
  set textContent(value) { this.nodeValue = String(value); }
  remove() { this.parentNode?.removeChild?.(this); }
}

export class FakeComment {
  constructor(value) { this.nodeType = 8; this.nodeValue = String(value); this.parentNode = null; }
  get textContent() { return ""; }
  remove() { this.parentNode?.removeChild?.(this); }
}

export class FakeObserver {
  static all = [];
  constructor(callback, options) {
    this.callback = callback;
    this.options = options;
    this.targets = new Set();
    this.disconnected = false;
    FakeObserver.all.push(this);
  }
  observe(target) { this.targets.add(target); }
  unobserve(target) { this.targets.delete(target); }
  disconnect() { this.targets.clear(); this.disconnected = true; }
  deliver(target, isIntersecting) {
    if (this.targets.has(target)) this.callback([{ target, isIntersecting }], this);
  }
}

export class FakeFragment {
  constructor() { this.nodeType = 11; this.childNodes = []; this.parentNode = null; }
  appendChild(node) {
    if (node.nodeType === 11) {
      for (const child of [...node.childNodes]) this.appendChild(child);
      node.childNodes = [];
      return node;
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  get textContent() { return this.childNodes.map(node => node.textContent).join(""); }
}
printsAs(FakeFragment, describeElement);

export class FakeElement extends FakeEvents {
  constructor(tag = "div", ownerDocument = null) {
    super();
    this.nodeType = 1;
    this.localName = String(tag).toLowerCase();
    this.tagName = this.localName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.childNodes = [];
    this.parentNode = null;
    this.attached = false;
    this.attributes = new Map();
    this.classes = new Set();
    this.dataset = {};
    this.checked = false;
    this.rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    this.listenerRecords = [];
    const properties = new Map();
    this.style = {
      values: {},
      setProperty: (name, value) => { properties.set(name, value); this.style.values[name] = value; },
      removeProperty: name => { properties.delete(name); delete this.style.values[name]; },
      getPropertyValue: name => properties.get(name) ?? "",
    };
    const syncClassAttr = () => {
      const value = [...this.classes].join(" ");
      if (value) this.attributes.set("class", value);
      else this.attributes.delete("class");
    };
    this.classList = {
      add: (...names) => { names.filter(Boolean).forEach(name => this.classes.add(name)); syncClassAttr(); },
      remove: (...names) => { names.forEach(name => this.classes.delete(name)); syncClassAttr(); },
      contains: name => this.classes.has(name),
      toggle: (name, on) => {
        const enable = on ?? !this.classes.has(name);
        if (enable) this.classes.add(name);
        else this.classes.delete(name);
        syncClassAttr();
        return enable;
      },
    };
    for (const [property, attribute] of Object.entries(PROPERTY_ATTRIBUTES)) {
      if (property === "className") continue;
      Object.defineProperty(this, property, {
        configurable: true,
        get: () => this.attributes.get(attribute) ?? "",
        set: value => { this.attributes.set(attribute, String(value)); },
      });
    }
    for (const attribute of BOOLEAN_ATTRIBUTES) {
      Object.defineProperty(this, attribute, {
        configurable: true,
        get: () => this.attributes.has(attribute),
        set: value => { if (value) this.attributes.set(attribute, ""); else this.attributes.delete(attribute); },
      });
    }
  }
  get className() { return this.attributes.get("class") ?? ""; }
  set className(value) {
    this.classes.clear();
    const clean = String(value || "").trim();
    for (const part of clean.split(/\s+/).filter(Boolean)) this.classes.add(part);
    if (clean) this.attributes.set("class", clean);
    else this.attributes.delete("class");
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get isConnected() { return this.attached || this === this.ownerDocument?.body || Boolean(this.parentNode?.isConnected); }
  get textContent() { return this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value) {
    for (const child of [...this.childNodes]) child.parentNode = null;
    this.childNodes = [];
    const text = String(value ?? "");
    if (text.length) this.appendChild(new FakeText(text));
  }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  appendChild(node) {
    if (node.nodeType === 11) {
      for (const child of [...node.childNodes]) this.appendChild(child);
      node.childNodes = [];
      return node;
    }
    node.parentNode?.removeChild?.(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    node.parentNode = null;
    return node;
  }
  remove() { this.parentNode?.removeChild?.(this); }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) child.parentNode = null;
    this.childNodes = [];
    for (const node of nodes) this.appendChild(typeof node === "string" ? new FakeText(node) : node);
  }
  empty() { this.replaceChildren(); }
  appendText(text) { this.appendChild(new FakeText(text)); }
  createEl(tag, options = {}) {
    const child = new FakeElement(tag, this.ownerDocument);
    if (options.cls) child.className = Array.isArray(options.cls) ? options.cls.join(" ") : options.cls;
    if (options.text !== undefined && options.text !== null) child.appendText(options.text);
    for (const [name, value] of Object.entries(options.attr || {})) if (value !== null && value !== undefined) child.setAttribute(name, value);
    if (options.href) child.setAttribute("href", options.href);
    this.appendChild(child);
    return child;
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  addClass(...names) { this.classList.add(...names); }
  removeClass(...names) { this.classList.remove(...names); }
  setAttr(name, value) { this.setAttribute(name, value); }
  setAttribute(name, value) {
    const str = String(value);
    if (name === "class") { this.className = str; return; }
    this.attributes.set(name, str);
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) {
    if (name === "class") this.classes.clear();
    this.attributes.delete(name);
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return this.rect; }
  matches(selector) {
    return String(selector).split(",").some(raw => {
      const part = raw.trim();
      if (!part) return false;
      if (part === "*") return true;
      const [tag, ...names] = part.split(".");
      if (tag && tag.toUpperCase() !== this.tagName) return false;
      return (tag || names.length > 0) && names.every(name => this.classes.has(name));
    });
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches?.(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
printsAs(FakeElement, describeElement);
printsAs(FakeText, describeElement);
printsAs(FakeComment, describeElement);

export class FakeDocument extends FakeEvents {
  constructor({ parse = null } = {}) {
    super();
    this.listenerRecords = [];
    this.defaultView = parse ? { DOMParser: class { parseFromString(source) { return parse(source); } } } : {};
    this.body = new FakeElement("body", this);
    this.body.attached = true;
    this.activeElement = this.body;
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createElementNS(_ns, tag) { return new FakeElement(tag, this); }
  createTextNode(value) { return new FakeText(value); }
  createDocumentFragment() { return new FakeFragment(); }
  querySelectorAll(selector) { return this.body.querySelectorAll(selector); }
  querySelector(selector) { return this.body.querySelector(selector); }
}
printsAs(FakeDocument, describeDocument);

export function createFakeWindow(options = {}) {
  const win = new FakeEvents();
  win.IntersectionObserver = FakeObserver;
  win.innerWidth = 1000;
  win.innerHeight = 700;
  win.requestAnimationFrame = fn => setTimeout(fn, 0);
  win.cancelAnimationFrame = clearTimeout;
  const doc = new FakeDocument(options);
  doc.defaultView = Object.assign(win, doc.defaultView);
  win.document = doc;
  return printsAs(win, describeWindow);
}

export function installDomGlobals(win = createFakeWindow()) {
  const saved = { document: globalThis.document, createDiv: globalThis.createDiv, window: globalThis.window, Node: globalThis.Node };
  globalThis.document = win.document;
  globalThis.window = win;
  globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1, COMMENT_NODE: 8, DOCUMENT_FRAGMENT_NODE: 11 };
  globalThis.createDiv = options => {
    const el = new FakeElement("div", win.document);
    if (options?.cls) el.className = Array.isArray(options.cls) ? options.cls.join(" ") : options.cls;
    return el;
  };
  return () => Object.assign(globalThis, saved);
}

function inertNode(doc, item) {
  if (typeof item === "string") return new FakeText(item);
  if (item && typeof item.comment === "string") return new FakeComment(item.comment);
  const element = new FakeElement(item.tag, doc);
  for (const [name, value] of Object.entries(item.attrs || {})) element.attributes.set(name, value);
  for (const child of item.children || []) element.appendChild(inertNode(doc, child));
  return element;
}

export function replayParser(fixtures) {
  const bySource = new Map(Object.values(fixtures).map(fixture => [fixture.html, fixture.body]));
  return source => {
    if (!bySource.has(source)) throw new Error("No recorded parse tree for this source.");
    const inert = new FakeDocument();
    const body = new FakeElement("body", inert);
    for (const item of bySource.get(source)) body.appendChild(inertNode(inert, item));
    return { body };
  };
}

export function elementsOf(node) {
  const out = [];
  const walk = current => {
    for (const child of current.childNodes || []) {
      if (child.nodeType === 1) out.push(child);
      walk(child);
    }
  };
  walk(node);
  return out;
}

export function textsOf(node) {
  const out = [];
  const walk = current => {
    for (const child of current.childNodes || []) {
      if (child.nodeType === 3) out.push(child.nodeValue);
      walk(child);
    }
  };
  walk(node);
  return out;
}

export function depthOf(node) {
  let deepest = 0;
  const walk = (current, depth) => {
    for (const child of current.childNodes || []) {
      if (child.nodeType === 1) {
        deepest = Math.max(deepest, depth + 1);
        walk(child, depth + 1);
      }
    }
  };
  walk(node, 0);
  return deepest;
}
