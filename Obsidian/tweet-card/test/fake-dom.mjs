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

  disconnect() {
    this.targets.clear();
    this.disconnected = true;
  }

  deliver(target, isIntersecting) {
    if (this.targets.has(target)) this.callback([{ target, isIntersecting }], this);
  }
}

export function fakeWindow() {
  const win = { IntersectionObserver: FakeObserver };
  const listeners = [];
  const doc = {
    defaultView: win,
    listeners,
    addEventListener(type, listener, options) { listeners.push({ type, listener, options }); },
    removeEventListener(type, listener) {
      const index = listeners.findIndex((entry) => entry.type === type && entry.listener === listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    createElement: (tag) => new FakeElement(tag, doc),
    createElementNS: (_ns, tag) => new FakeElement(tag, doc),
  };
  doc.body = new FakeElement("body", doc);
  doc.body.attached = true;
  doc.querySelectorAll = (selector) => doc.body.querySelectorAll(selector);
  win.document = doc;
  return win;
}

export class FakeElement {
  constructor(tag = "div", ownerDocument = null) {
    this.tagName = String(tag).toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentNode = null;
    this.attached = false;
    this.attributes = new Map();
    this.textParts = [];
    this.classes = new Set();
    this.listeners = [];
    const properties = new Map();
    this.style = {
      setProperty: (name, value) => properties.set(name, value),
      removeProperty: (name) => properties.delete(name),
      getPropertyValue: (name) => properties.get(name) ?? "",
    };
    const classes = this.classes;
    this.classList = {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, on) => ((on ?? !classes.has(name)) ? classes.add(name) : classes.delete(name)),
    };
  }

  get isConnected() { return this.attached || Boolean(this.parentNode?.isConnected); }

  get parentElement() { return this.parentNode; }

  get textContent() { return [...this.textParts, ...this.children.map((child) => child.textContent)].join(""); }

  createEl(tag, options = {}) {
    const child = new FakeElement(tag, this.ownerDocument);
    for (const name of String(options.cls || "").split(/\s+/).filter(Boolean)) child.classes.add(name);
    if (options.text !== undefined && options.text !== null) child.textParts.push(String(options.text));
    for (const [name, value] of Object.entries(options.attr || {})) if (value !== null && value !== undefined) child.attributes.set(name, String(value));
    if (options.href) child.attributes.set("href", options.href);
    this.appendChild(child);
    return child;
  }

  createDiv(options) { return this.createEl("div", options); }

  createSpan(options) { return this.createEl("span", options); }

  appendChild(child) {
    child.parentNode?.removeChild?.(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
  }

  remove() { this.parentNode?.removeChild(this); }

  empty() {
    for (const child of [...this.children]) this.removeChild(child);
    this.textParts = [];
  }

  appendText(text) { this.textParts.push(String(text)); }

  addClass(...names) { names.forEach((name) => this.classes.add(name)); }

  removeClass(...names) { names.forEach((name) => this.classes.delete(name)); }

  setAttr(name, value) { this.attributes.set(name, String(value)); }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }

  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }

  addEventListener(type, listener) { this.listeners.push({ type, listener }); }

  matches(selector) {
    return String(selector).split(",").some((part) => {
      const [tag, ...names] = part.trim().split(".");
      if (tag && tag.toUpperCase() !== this.tagName) return false;
      return (tag || names.length > 0) && names.every((name) => this.classes.has(name));
    });
  }

  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches?.(selector)) return node;
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
}

export function installGlobals(win = fakeWindow()) {
  const saved = { document: globalThis.document, createDiv: globalThis.createDiv, window: globalThis.window, Node: globalThis.Node };
  globalThis.document = win.document;
  globalThis.window = win;
  globalThis.Node = { TEXT_NODE: 3, ELEMENT_NODE: 1 };
  globalThis.createDiv = (options) => {
    const el = new FakeElement("div", win.document);
    for (const name of String(options?.cls || "").split(/\s+/).filter(Boolean)) el.classes.add(name);
    return el;
  };
  return () => Object.assign(globalThis, saved);
}
