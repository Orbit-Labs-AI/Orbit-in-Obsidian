import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const coreRoot = path.resolve(here, "..");
const nodeRequire = createRequire(import.meta.url);
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const catalog = nodeRequire(path.join(coreRoot, "locales/shared/structures.js"));
const stylesheet = fs.readFileSync(path.join(coreRoot, "styles/structures.css"), "utf8");

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let buffer = "";
  for (const character of text) {
    if (quote) {
      buffer += character;
      if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") quote = character;
    else if (character === "(" || character === "[") depth++;
    else if (character === ")" || character === "]") depth--;
    if (character === separator && depth === 0) {
      parts.push(buffer.trim());
      buffer = "";
      continue;
    }
    buffer += character;
  }
  if (buffer.trim()) parts.push(buffer.trim());
  return parts;
}

function parseCompound(text) {
  const compound = { tag: "", ids: [], classes: [], attributes: [], negations: [], pseudos: [] };
  let index = 0;
  const readName = () => {
    const match = /^[A-Za-z0-9_-]+/.exec(text.slice(index));
    index += match ? match[0].length : 0;
    return match ? match[0] : "";
  };
  if (text[0] === "*") index = 1;
  else compound.tag = readName().toLowerCase();
  while (index < text.length) {
    const character = text[index];
    if (character === "#") {
      index++;
      compound.ids.push(readName());
    } else if (character === ".") {
      index++;
      compound.classes.push(readName());
    } else if (character === "[") {
      const close = text.indexOf("]", index);
      const body = text.slice(index + 1, close);
      index = close + 1;
      const match = /^([A-Za-z0-9_:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?$/.exec(body.trim());
      compound.attributes.push({ name: match[1].toLowerCase(), value: match[2] ?? match[3] ?? match[4] ?? null });
    } else if (character === ":") {
      index++;
      const name = readName();
      if (text[index] === "(") {
        let depth = 0;
        const start = index + 1;
        for (; index < text.length; index++) {
          if (text[index] === "(") depth++;
          else if (text[index] === ")" && --depth === 0) break;
        }
        const argument = text.slice(start, index);
        index++;
        if (name === "not") compound.negations.push(parseSelectorList(argument));
        else compound.pseudos.push(name);
      } else compound.pseudos.push(name);
    } else index++;
  }
  return compound;
}

function parseComplex(text) {
  const parts = [];
  let buffer = "";
  let depth = 0;
  let quote = "";
  let combinator = null;
  for (const character of text.trim()) {
    if (quote) {
      buffer += character;
      if (character === quote) quote = "";
      continue;
    }
    if (character === "\"" || character === "'") quote = character;
    if (character === "(" || character === "[") depth++;
    if (character === ")" || character === "]") depth--;
    if (depth === 0 && (character === " " || character === ">")) {
      if (buffer) {
        parts.push({ compound: parseCompound(buffer), combinator });
        buffer = "";
        combinator = " ";
      }
      if (character === ">") combinator = ">";
      continue;
    }
    buffer += character;
  }
  if (buffer) parts.push({ compound: parseCompound(buffer), combinator });
  return parts;
}

function parseSelectorList(text) {
  return splitTopLevel(text, ",").map(parseComplex);
}

function matchesCompound(element, compound, scope) {
  if (element?.nodeType !== 1) return false;
  if (compound.tag && element.localName !== compound.tag) return false;
  if (compound.ids.some(id => element.id !== id)) return false;
  if (compound.classes.some(name => !element.classList.contains(name))) return false;
  for (const attribute of compound.attributes) {
    const value = element.getAttribute(attribute.name);
    if (value === null) return false;
    if (attribute.value !== null && value !== attribute.value) return false;
  }
  for (const pseudo of compound.pseudos) {
    if (pseudo === "scope" && element !== scope) return false;
    if (pseudo === "disabled" && !element.disabled) return false;
    if (pseudo === "checked" && !element.checked) return false;
  }
  return !compound.negations.some(list => list.some(parts => matchesParts(element, parts, parts.length - 1, scope)));
}

function matchesParts(element, parts, index, scope) {
  if (!matchesCompound(element, parts[index].compound, scope)) return false;
  if (index === 0) return true;
  if (parts[index].combinator === ">") return matchesParts(element.parentNode, parts, index - 1, scope);
  for (let ancestor = element.parentNode; ancestor?.nodeType === 1; ancestor = ancestor.parentNode) {
    if (matchesParts(ancestor, parts, index - 1, scope)) return true;
  }
  return false;
}

function matchesSelector(element, selector, scope) {
  return parseSelectorList(selector).some(parts => matchesParts(element, parts, parts.length - 1, scope));
}

class FakeEvent {
  constructor(type, init = {}) {
    Object.assign(this, { bubbles: true, cancelable: true, detail: 0, button: 0, pointerType: "mouse", ...init });
    this.type = type;
    this.defaultPrevented = false;
    this.propagationStopped = false;
    this.immediateStopped = false;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
  stopImmediatePropagation() {
    this.propagationStopped = true;
    this.immediateStopped = true;
  }
}

class FakeTarget {
  constructor(dom) {
    this.dom = dom;
    this.listeners = new Map();
  }
  addEventListener(type, handler, options) {
    if (typeof handler !== "function") return;
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) || [];
    if (list.some(entry => entry.handler === handler && entry.capture === capture)) return;
    list.push({ handler, capture });
    this.listeners.set(type, list);
    this.dom.targets.add(this);
  }
  removeEventListener(type, handler, options) {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) || [];
    const kept = list.filter(entry => !(entry.handler === handler && entry.capture === capture));
    if (kept.length) this.listeners.set(type, kept);
    else this.listeners.delete(type);
  }
  listenerCount() {
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    return total;
  }
  invoke(event, capture) {
    event.currentTarget = this;
    for (const entry of [...(this.listeners.get(event.type) || [])]) {
      if (entry.capture !== capture) continue;
      entry.handler.call(this, event);
      if (event.immediateStopped) break;
    }
  }
  dispatchEvent(event) {
    event.target = this;
    const route = [];
    for (let node = this; node; node = node.parentNode) route.push(node);
    if (route.at(-1) === this.dom.doc) route.push(this.dom.win);
    for (let index = route.length - 1; index >= 0 && !event.propagationStopped; index--) route[index].invoke(event, true);
    for (let index = 0; index < route.length && !event.propagationStopped; index++) {
      if (index > 0 && !event.bubbles) break;
      route[index].invoke(event, false);
    }
    return !event.defaultPrevented;
  }
}

class FakeNode extends FakeTarget {
  constructor(dom) {
    super(dom);
    this.parentNode = null;
    this.childNodes = [];
  }
  get ownerDocument() {
    return this.dom.doc;
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }
  get children() {
    return this.childNodes.filter(node => node.nodeType === 1);
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get lastChild() {
    return this.childNodes.at(-1) || null;
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get previousSibling() {
    const siblings = this.parentNode?.childNodes || [];
    const index = siblings.indexOf(this);
    return index > 0 ? siblings[index - 1] : null;
  }
  get nextElementSibling() {
    for (let node = this.nextSibling; node; node = node.nextSibling) if (node.nodeType === 1) return node;
    return null;
  }
  get isConnected() {
    for (let node = this; node; node = node.parentNode) if (node === this.dom.doc) return true;
    return false;
  }
  getRootNode() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node;
  }
  detach() {
    if (!this.parentNode) return;
    const siblings = this.parentNode.childNodes;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentNode = null;
  }
  adopt(node) {
    if (typeof node === "string") return this.dom.doc.createTextNode(node);
    return node;
  }
  appendChild(node) {
    const child = this.adopt(node);
    child.detach();
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(node, reference) {
    if (!reference) return this.appendChild(node);
    const child = this.adopt(node);
    if (child === reference) return child;
    child.detach();
    const index = this.childNodes.indexOf(reference);
    if (index < 0) throw new Error("The reference node is not a child of this node.");
    child.parentNode = this;
    this.childNodes.splice(index, 0, child);
    return child;
  }
  removeChild(node) {
    node.detach();
    return node;
  }
  remove() {
    this.detach();
  }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) child.detach();
    for (const node of nodes) this.appendChild(node);
  }
  replaceWith(...nodes) {
    const parent = this.parentNode;
    if (!parent) return;
    const anchor = this.nextSibling;
    this.detach();
    for (const node of nodes) parent.insertBefore(node, anchor);
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }
  prepend(...nodes) {
    const anchor = this.firstChild;
    for (const node of nodes) this.insertBefore(node, anchor);
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  get textContent() {
    return this.childNodes.map(node => node.textContent).join("");
  }
  set textContent(value) {
    this.replaceChildren();
    const text = String(value ?? "");
    if (text) this.appendChild(this.dom.doc.createTextNode(text));
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => {
      for (const child of node.children) {
        if (matchesSelector(child, selector, this)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

class FakeText extends FakeNode {
  constructor(dom, text) {
    super(dom);
    this.nodeType = 3;
    this.data = String(text);
  }
  get textContent() {
    return this.data;
  }
  set textContent(value) {
    this.data = String(value ?? "");
  }
  get nodeValue() {
    return this.data;
  }
  cloneNode() {
    return new FakeText(this.dom, this.data);
  }
}

const BOOLEAN_ATTRIBUTES = ["hidden", "disabled", "required", "inert"];
const REFLECTED_ATTRIBUTES = { id: "id", className: "class", type: "type", title: "title", htmlFor: "for" };
const FOCUSABLE_TAGS = new Set(["button", "input", "select", "textarea", "summary", "a"]);

class FakeElement extends FakeNode {
  constructor(dom, tag, namespace = "") {
    super(dom);
    this.nodeType = 1;
    this.localName = String(tag).toLowerCase();
    this.tagName = namespace === SVG_NAMESPACE ? this.localName : this.localName.toUpperCase();
    this.namespaceURI = namespace;
    this.attributeMap = new Map();
    this.box = { top: 0, left: 0, width: 0, height: 0 };
    this.checked = false;
    this.value = "";
    this.direction = "ltr";
    const element = this;
    const styleValues = new Map();
    this.style = {
      setProperty(name, value) {
        styleValues.set(name, String(value));
      },
      getPropertyValue(name) {
        return styleValues.get(name) || "";
      },
      removeProperty(name) {
        styleValues.delete(name);
      },
    };
    this.dataset = new Proxy({}, {
      get: (target, key) => (typeof key === "string" ? element.getAttribute(`data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`) ?? undefined : undefined),
      set: (target, key, value) => {
        element.setAttribute(`data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`, value);
        return true;
      },
      deleteProperty: (target, key) => {
        element.removeAttribute(`data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`);
        return true;
      },
      has: (target, key) => element.hasAttribute(`data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`),
    });
    this.classList = {
      list: () => (element.getAttribute("class") || "").split(/\s+/).filter(Boolean),
      write(names) {
        element.setAttribute("class", names.join(" "));
      },
      contains(name) {
        return this.list().includes(name);
      },
      add(...names) {
        const current = this.list();
        for (const name of names) if (!current.includes(name)) current.push(name);
        this.write(current);
      },
      remove(...names) {
        this.write(this.list().filter(name => !names.includes(name)));
      },
      toggle(name, force) {
        const on = force === undefined ? !this.contains(name) : Boolean(force);
        if (on) this.add(name);
        else this.remove(name);
        return on;
      },
    };
  }
  get attributes() {
    const list = [...this.attributeMap].map(([name, value]) => ({ name, value }));
    return Object.assign(list, { size: list.length });
  }
  setAttribute(name, value) {
    this.attributeMap.set(String(name).toLowerCase(), String(value));
  }
  getAttribute(name) {
    return this.attributeMap.get(String(name).toLowerCase()) ?? null;
  }
  hasAttribute(name) {
    return this.attributeMap.has(String(name).toLowerCase());
  }
  removeAttribute(name) {
    this.attributeMap.delete(String(name).toLowerCase());
  }
  get tabIndex() {
    const value = this.getAttribute("tabindex");
    if (value !== null) return Number(value);
    return FOCUSABLE_TAGS.has(this.localName) ? 0 : -1;
  }
  set tabIndex(value) {
    this.setAttribute("tabindex", String(Number(value)));
  }
  get open() {
    return this.hasAttribute("open");
  }
  set open(value) {
    if (Boolean(value) === this.open) return;
    if (value) this.setAttribute("open", "");
    else this.removeAttribute("open");
    this.dom.queueToggle(this);
  }
  matches(selector) {
    return matchesSelector(this, selector, this);
  }
  closest(selector) {
    for (let node = this; node?.nodeType === 1; node = node.parentNode) if (matchesSelector(node, selector, node)) return node;
    return null;
  }
  focus() {
    this.dom.doc.activeElement = this;
  }
  blur() {
    if (this.dom.doc.activeElement === this) this.dom.doc.activeElement = this.dom.doc.body;
  }
  click() {
    if (this.localName === "input" && this.type === "checkbox" && !this.disabled) this.checked = !this.checked;
    const allowed = this.dispatchEvent(new FakeEvent("click", { detail: 0 }));
    if (allowed && this.localName === "summary" && this.parentNode?.localName === "details") this.parentNode.open = !this.parentNode.open;
    if (this.localName === "input" && this.type === "checkbox") this.dispatchEvent(new FakeEvent("change"));
  }
  cloneNode(deep = false) {
    const copy = new FakeElement(this.dom, this.localName, this.namespaceURI);
    for (const [name, value] of this.attributeMap) copy.attributeMap.set(name, value);
    if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    return copy;
  }
  setPointerCapture(pointerId) {
    this.dom.captures.set(pointerId, this);
  }
  releasePointerCapture(pointerId) {
    if (this.dom.captures.get(pointerId) !== this) return;
    this.dom.captures.delete(pointerId);
    this.dispatchEvent(new FakeEvent("lostpointercapture", { pointerId, bubbles: false }));
  }
  hasPointerCapture(pointerId) {
    return this.dom.captures.get(pointerId) === this;
  }
  getBoundingClientRect() {
    this.dom.read("getBoundingClientRect");
    const { top, left, width, height } = this.box;
    return { top, left, width, height, right: left + width, bottom: top + height, x: left, y: top };
  }
  getClientRects() {
    this.dom.read("getClientRects");
    return this.isConnected ? [this.getBoundingClientRect()] : [];
  }
}

for (const name of BOOLEAN_ATTRIBUTES) {
  Object.defineProperty(FakeElement.prototype, name, {
    get() {
      return this.hasAttribute(name);
    },
    set(value) {
      if (value) this.setAttribute(name, "");
      else this.removeAttribute(name);
    },
  });
}
for (const [property, attribute] of Object.entries(REFLECTED_ATTRIBUTES)) {
  Object.defineProperty(FakeElement.prototype, property, {
    get() {
      return this.getAttribute(attribute) ?? "";
    },
    set(value) {
      this.setAttribute(attribute, String(value ?? ""));
    },
  });
}
for (const [property, measure] of Object.entries({
  offsetTop: box => box.top, offsetLeft: box => box.left, offsetWidth: box => box.width, offsetHeight: box => box.height,
  clientWidth: box => box.width, clientHeight: box => box.height, scrollWidth: box => box.width, scrollHeight: box => box.height,
  scrollTop: () => 0,
})) {
  Object.defineProperty(FakeElement.prototype, property, {
    get() {
      this.dom.read(property);
      return measure(this.box);
    },
  });
}

function createDom() {
  const dom = {
    reads: 0, readLog: [], targets: new Set(), captures: new Map(), observers: new Set(), timers: new Map(), frames: new Map(),
    serial: 0, pendingToggles: new Set(),
    read(kind) {
      dom.reads += 1;
      dom.readLog.push(kind);
    },
    resetReads() {
      dom.reads = 0;
      dom.readLog = [];
    },
    queueToggle(element) {
      if (dom.pendingToggles.has(element)) return;
      dom.pendingToggles.add(element);
      queueMicrotask(() => {
        dom.pendingToggles.delete(element);
        element.dispatchEvent(new FakeEvent("toggle", { bubbles: false }));
      });
    },
    listenerCount() {
      let total = 0;
      for (const target of dom.targets) total += target.listenerCount();
      return total;
    },
    globalListenerCount() {
      return dom.doc.listenerCount() + dom.win.listenerCount();
    },
    observationCount() {
      let total = 0;
      for (const observer of dom.observers) total += observer.targets.size;
      return total;
    },
    liveObservers() {
      return [...dom.observers].filter(observer => observer.targets.size > 0);
    },
    place(element, box) {
      Object.assign(element.box, box);
    },
    entry(target) {
      const { width, height } = target.isConnected ? target.box : { width: 0, height: 0 };
      return { target, contentRect: { width, height }, borderBoxSize: [{ inlineSize: width, blockSize: height }] };
    },
    resize(target, box) {
      Object.assign(target.box, box);
      for (const observer of [...dom.observers]) if (observer.targets.has(target)) observer.callback([dom.entry(target)], observer);
    },
    deliver() {
      for (const observer of [...dom.observers]) {
        const fresh = [...observer.fresh];
        observer.fresh.clear();
        if (fresh.length) observer.callback(fresh.map(target => dom.entry(target)), observer);
      }
    },
  };
  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      this.fresh = new Set();
      dom.observers.add(this);
    }
    observe(target) {
      if (this.targets.has(target)) return;
      this.targets.add(target);
      this.fresh.add(target);
    }
    unobserve(target) {
      this.targets.delete(target);
      this.fresh.delete(target);
    }
    disconnect() {
      this.targets.clear();
      this.fresh.clear();
    }
  }
  const win = new FakeTarget(dom);
  Object.assign(win, {
    innerWidth: 1200, innerHeight: 800, closed: false, app: null, ResizeObserver: FakeResizeObserver,
    setTimeout(handler) {
      const id = ++dom.serial;
      dom.timers.set(id, handler);
      return id;
    },
    clearTimeout(id) {
      dom.timers.delete(id);
    },
    requestAnimationFrame(handler) {
      const id = ++dom.serial;
      dom.frames.set(id, handler);
      return id;
    },
    cancelAnimationFrame(id) {
      dom.frames.delete(id);
    },
    getComputedStyle(element) {
      dom.read("getComputedStyle");
      return { direction: element.direction, getPropertyValue: name => element.style.getPropertyValue(name) };
    },
  });
  const doc = new FakeNode(dom);
  Object.assign(doc, {
    nodeType: 9, defaultView: win, activeElement: null, selection: { isCollapsed: true, anchorNode: null },
    createElement: tag => new FakeElement(dom, tag),
    createElementNS: (namespace, tag) => new FakeElement(dom, tag, namespace),
    createTextNode: text => new FakeText(dom, text),
    getSelection: () => doc.selection,
    getElementById(id) {
      return doc.querySelectorAll("*").find(node => node.id === id) || null;
    },
  });
  Object.defineProperty(doc, "ownerDocument", { value: null });
  dom.doc = doc;
  dom.win = win;
  win.document = doc;
  doc.documentElement = doc.appendChild(doc.createElement("html"));
  doc.head = doc.documentElement.appendChild(doc.createElement("head"));
  doc.body = doc.documentElement.appendChild(doc.createElement("body"));
  doc.activeElement = doc.body;
  return dom;
}

function createHost(state) {
  const append = (parent, tag, className) => {
    const node = state.dom.doc.createElement(tag);
    node.className = className;
    parent.appendChild(node);
    return node;
  };
  class Component {
    constructor() {
      this.children = new Set();
      this.loaded = false;
      state.components.push(this);
    }
    load() {
      this.loaded = true;
      for (const child of this.children) child.load?.();
    }
    unload() {
      for (const child of [...this.children]) this.removeChild(child);
      this.loaded = false;
      this.unloaded = true;
    }
    addChild(child) {
      this.children.add(child);
      if (this.loaded) child.load?.();
      return child;
    }
    removeChild(child) {
      if (this.children.delete(child)) child.unload?.();
      return child;
    }
    register() {}
  }
  class Scope {
    constructor(parent) {
      this.parent = parent;
      this.handlers = [];
    }
    register(modifiers, key, handler) {
      const entry = { modifiers: [...(modifiers || [])].sort().join("+"), key, handler };
      this.handlers.push(entry);
      return entry;
    }
    unregister(entry) {
      this.handlers = this.handlers.filter(item => item !== entry);
    }
    press(modifiers, key, event = {}) {
      const wanted = [...modifiers].sort().join("+");
      for (const entry of [...this.handlers].reverse()) {
        if (entry.key === key && entry.modifiers === wanted && entry.handler(event) === false) return false;
      }
      return true;
    }
  }
  class Modal {
    constructor(app) {
      this.app = app;
      this.scope = new Scope(null);
      this.containerEl = state.dom.doc.createElement("div");
      this.containerEl.className = "modal-container";
      this.modalEl = append(this.containerEl, "div", "modal");
      this.headerEl = append(this.modalEl, "div", "modal-header");
      this.titleEl = append(this.headerEl, "div", "modal-title");
      this.contentEl = append(this.modalEl, "div", "modal-content");
      this.isOpen = false;
    }
    open() {
      state.dom.doc.body.appendChild(this.containerEl);
      this.isOpen = true;
      this.onOpen();
    }
    close() {
      if (!this.isOpen) return;
      this.isOpen = false;
      this.onClose();
      this.containerEl.remove();
    }
    onOpen() {}
    onClose() {}
  }
  class MenuItem {
    setTitle(title) {
      this.title = title;
      return this;
    }
    setIcon(icon) {
      this.icon = icon;
      return this;
    }
    setDisabled(disabled) {
      this.disabled = disabled;
      return this;
    }
    onClick(handler) {
      this.handler = handler;
      return this;
    }
  }
  class Menu {
    constructor() {
      this.items = [];
      state.menus.push(this);
    }
    addItem(build) {
      const item = new MenuItem();
      build(item);
      this.items.push(item);
      return this;
    }
    addSeparator() {
      this.items.push("separator");
      return this;
    }
    showAtMouseEvent(event) {
      this.shown = { event };
    }
    showAtPosition(position) {
      this.shown = { position };
    }
  }
  const MarkdownRenderer = {
    async render(app, markdown, element, sourcePath, component) {
      state.renders.push({ markdown, sourcePath, component });
      const gate = state.renderGates.get(markdown);
      if (gate) await gate;
      const paragraph = state.dom.doc.createElement("p");
      paragraph.textContent = markdown;
      element.appendChild(paragraph);
      if (markdown.includes("[[unsafe]]")) {
        element.appendChild(state.dom.doc.createElement("script")).textContent = "alert(1)";
        const link = element.appendChild(state.dom.doc.createElement("a"));
        link.setAttribute("href", "javascript:alert(1)");
        link.setAttribute("onclick", "alert(1)");
        link.textContent = "link";
      }
    },
  };
  function setIcon(element, name) {
    const svg = element.ownerDocument.createElementNS(SVG_NAMESPACE, "svg");
    svg.setAttribute("data-icon", name);
    element.replaceChildren(svg);
  }
  return { Component, Scope, Modal, Menu, MarkdownRenderer, setIcon, Platform: { isMobile: false, isMacOS: true } };
}

const STUBS = {
  "ui/loading.js": state => ({
    statusLine(parent) {
      const el = parent.ownerDocument.createElement("div");
      el.className = "orbit-ui-status-line";
      el.setAttribute("role", "status");
      el.hidden = true;
      parent.appendChild(el);
      return {
        el,
        set(text, { tone = "" } = {}) {
          el.textContent = text;
          el.dataset.tone = tone;
          el.hidden = !text;
        },
        clear() {
          el.textContent = "";
          el.hidden = true;
        },
      };
    },
    async runBusy(control, task) {
      state.busyRuns.push(control);
      control.disabled = true;
      try {
        return await task();
      } finally {
        control.disabled = false;
      }
    },
  }),
};

function loadKit() {
  const state = { dom: null, components: [], menus: [], renders: [], renderGates: new Map(), busyRuns: [] };
  const host = createHost(state);
  const cache = new Map();
  const load = file => {
    const absolute = path.resolve(file);
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    if (absolute.endsWith(".css")) {
      module.exports = fs.readFileSync(absolute, "utf8");
      return module.exports;
    }
    const code = fs.readFileSync(absolute, "utf8");
    const localRequire = specifier => {
      if (specifier === "obsidian") return host;
      if (!specifier.startsWith(".")) return nodeRequire(specifier);
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      const key = path.relative(coreRoot, target).split(path.sep).join("/");
      if (!fs.existsSync(target) && STUBS[key]) {
        if (!cache.has(target)) cache.set(target, { exports: STUBS[key](state) });
        return cache.get(target).exports;
      }
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", code)(localRequire, module, module.exports, absolute, path.dirname(absolute));
    return module.exports;
  };
  const structures = load(path.join(coreRoot, "ui/structures.js"));
  const i18n = load(path.join(coreRoot, "runtime/i18n.js"));
  const kitStyles = load(path.join(coreRoot, "ui/kit-styles.js"));
  return { state, host, structures, i18n, kitStyles };
}

function setup() {
  const kit = loadKit();
  const dom = createDom();
  kit.state.dom = dom;
  kit.i18n.configureI18n({ language: "zh-CN" });
  return { ...kit, dom, doc: dom.doc, win: dom.win, s: kit.structures };
}

const fire = (target, type, init = {}) => {
  const event = new FakeEvent(type, init);
  target.dispatchEvent(event);
  return event;
};
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
};
const kitLayers = doc => doc.head.children.map(node => node.getAttribute("data-orbit-kit")).filter(Boolean);

const LEGACY_PSEUDO_ELEMENTS = new Set(["before", "after", "first-line", "first-letter"]);
const nameAt = (text, index) => (/^-?[A-Za-z0-9_-]+/.exec(text.slice(index)) || [""])[0];

function closingParenthesis(text, index) {
  let depth = 0;
  for (let position = index; position < text.length; position++) {
    if (text[position] === "(") depth++;
    else if (text[position] === ")" && --depth === 0) return position;
  }
  return text.length;
}

function compareSpecificity(left, right) {
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] - right[index];
  return 0;
}

function specificity(selector) {
  const score = [0, 0, 0];
  const text = selector.trim();
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    if (character === "#" || character === ".") {
      index += 1 + nameAt(text, index + 1).length;
      score[character === "#" ? 0 : 1]++;
    } else if (character === "[") {
      index = text.indexOf("]", index) + 1;
      score[1]++;
    } else if (character === ":" && text[index + 1] === ":") {
      index += 2 + nameAt(text, index + 2).length;
      score[2]++;
    } else if (character === ":") {
      const name = nameAt(text, index + 1);
      index += 1 + name.length;
      if (text[index] === "(") {
        const end = closingParenthesis(text, index);
        const inner = text.slice(index + 1, end);
        index = end + 1;
        if (["is", "not", "has"].includes(name)) {
          const best = splitTopLevel(inner, ",").map(specificity).sort(compareSpecificity).at(-1) || [0, 0, 0];
          for (let part = 0; part < 3; part++) score[part] += best[part];
        } else if (name !== "where") score[1]++;
      } else score[LEGACY_PSEUDO_ELEMENTS.has(name) ? 2 : 1]++;
    } else if (/[A-Za-z]/.test(character)) {
      index += nameAt(text, index).length;
      score[2]++;
    } else index++;
  }
  return score;
}

function subjectOf(selector) {
  const parts = [];
  let depth = 0;
  let buffer = "";
  for (const character of selector.trim()) {
    if (character === "(" || character === "[") depth++;
    if (character === ")" || character === "]") depth--;
    if (depth === 0 && /[\s>+~]/.test(character)) {
      if (buffer) parts.push(buffer);
      buffer = "";
      continue;
    }
    buffer += character;
  }
  if (buffer) parts.push(buffer);
  const last = parts.at(-1) || "";
  let topLevel = "";
  depth = 0;
  for (const character of last) {
    if (character === "(" || character === "[") depth++;
    if (depth === 0) topLevel += character;
    if (character === ")" || character === "]") depth--;
  }
  return {
    classes: new Set([...topLevel.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(match => match[1])),
    conditions: new Set([...last.matchAll(/(\[[^\]]+\]|:(?!:)[a-z-]+(?:\([^)]*\))?)/g)].map(match => match[1])),
    tag: (/^[a-z]+/.exec(topLevel) || [""])[0],
    pseudo: (/::?(before|after)$/.exec(last) || ["", ""])[1],
  };
}

function stylesheetRules(text) {
  const rules = [];
  const walk = (source, media) => {
    let index = 0;
    while (index < source.length) {
      const open = source.indexOf("{", index);
      if (open < 0) break;
      const prelude = source.slice(index, open).trim();
      let depth = 1;
      let close = open + 1;
      for (; close < source.length && depth; close++) {
        if (source[close] === "{") depth++;
        else if (source[close] === "}") depth--;
      }
      const body = source.slice(open + 1, close - 1);
      if (prelude.startsWith("@media")) walk(body, prelude);
      else rules.push({ prelude, body, media });
      index = close;
    }
  };
  walk(text, "");
  return rules;
}

describe("orbit-core/ui/structures: the kit's larger building blocks", () => {
  it("each helper asks for the structures layer of its own document, and a list also asks for the lists layer", () => {
    const first = setup();
    const firstLayers = ["tokens", "base", "loading", "overlay", "controls"];
    first.s.card(first.doc.body, { title: "One" });
    assert.deepEqual(kitLayers(first.doc), [...firstLayers, "structures"]);
    first.s.list(first.doc.body, { rows: [] });
    assert.deepEqual(kitLayers(first.doc), [...firstLayers, "structures", "lists"]);
    const popout = createDom();
    first.state.dom = popout;
    first.s.meta(popout.doc.body, ["Two"]);
    assert.deepEqual(kitLayers(popout.doc), [...firstLayers, "structures"]);
    assert.ok(popout.doc.head.children.find(node => node.getAttribute("data-orbit-kit") === "structures").textContent.includes(".orbit-ui-split"));
  });

  it("builders read no layout while they draw", async () => {
    const env = setup();
    const app = { loadLocalStorage: () => null, saveLocalStorage() {} };
    env.dom.resetReads();
    const body = env.doc.body;
    env.s.card(body, { title: "Card", meta: ["a", "b"], actions: [{ icon: "pencil", label: "Edit" }], body: "text", onOpen() {} });
    env.s.dialog(app, { title: "Dialog", hero: "Lead", cancel: true, primary: { label: "Save", run() {} } }).open();
    env.s.props(body, [{ label: "State", value: "Open", action: { icon: "copy", label: "Copy", onClick() {} } }]);
    env.s.field(env.s.formGrid(body, { columns: 2 }), { label: "Name", help: "Help" });
    env.s.disclosure(body, { title: "More", open: true, build: slot => slot.append("built") });
    env.s.meta(body, ["one", "two"]);
    const rendered = env.s.markdown(body, "Some *text*", { clamp: { lines: 4 } });
    env.s.list(body, { rows: [{ id: "a", title: "A" }, { id: "b", title: "B" }], onMove() {}, onRemove() {} });
    env.s.panes(body, { panes: [{ id: "a", title: "A" }, { id: "b", title: "B" }] });
    env.s.splitView(body, { list: "List", detail: "Detail", app, persistKey: "x" });
    await rendered.ready;
    assert.equal(env.dom.reads, 0, env.dom.readLog.join(", "));
  });

  describe("card", () => {
    it("a card is named by its title and draws its lead, meta line, actions and body", () => {
      const env = setup();
      const lead = env.doc.createElement("span");
      let edited = 0;
      const made = env.s.card(env.doc.body, { title: "Weekly sync", level: 4, lead, meta: ["alice", "2h ago"], actions: [{ icon: "pencil", label: "Edit", action: "edit", onClick: () => edited++ }], body: "Notes" });
      assert.equal(made.el.localName, "article");
      assert.equal(made.el.getAttribute("aria-labelledby"), made.title.id);
      assert.equal(made.title.getAttribute("role"), "heading");
      assert.equal(made.title.getAttribute("aria-level"), "4");
      assert.equal(made.title.textContent, "Weekly sync");
      assert.equal(made.lead.firstChild, lead);
      assert.equal(made.meta.el.textContent, "alice2h ago");
      const edit = made.actions.querySelector("[data-action='edit']");
      assert.equal(edit.getAttribute("aria-label"), "Edit");
      edit.click();
      assert.equal(edited, 1);
      assert.equal(made.body.textContent, "Notes");
    });

    it("a card with onOpen opens on click and Enter, but not from its own controls or from a text selection", () => {
      const env = setup();
      const opened = [];
      const made = env.s.card(env.doc.body, { title: "Task", actions: [{ icon: "x", label: "Close" }], body: true, onOpen: event => opened.push(event.type) });
      assert.ok(made.el.classList.contains("is-action"));
      assert.equal(made.el.tabIndex, 0);
      fire(made.body, "click");
      made.actions.querySelector("button").click();
      fire(made.el, "keydown", { key: "Enter" });
      env.doc.selection = { isCollapsed: false, anchorNode: made.title.firstChild };
      fire(made.title, "click");
      assert.deepEqual(opened, ["click", "keydown"]);
      made.dispose();
      env.doc.selection = { isCollapsed: true, anchorNode: null };
      fire(made.body, "click");
      assert.equal(opened.length, 2);
    });

    it("set() switches title, unread, highlight, muted, compact and tone in place, and ignores tones outside the palette", () => {
      const env = setup();
      const made = env.s.card(env.doc.body, { title: "A", tone: "green", compact: true });
      assert.equal(made.el.dataset.tone, "green");
      assert.ok(made.el.classList.contains("is-toned") && made.el.classList.contains("mod-compact"));
      const node = made.el;
      made.set({ title: "B", unread: true, highlight: true, muted: true, compact: false, tone: "neon" });
      assert.equal(made.el, node);
      assert.equal(made.title.textContent, "B");
      for (const name of ["is-unread", "is-highlight", "is-muted"]) assert.ok(node.classList.contains(name), name);
      assert.ok(!node.classList.contains("mod-compact"));
      assert.equal(node.dataset.tone, undefined);
      assert.ok(!node.classList.contains("is-toned"));
      made.set({ meta: ["x"] });
      assert.equal(made.meta.el.textContent, "x");
    });
  });

  describe("dialog", () => {
    it("a dialog owns one Obsidian modal: its size, its plugin class, a hero heading that names it, a body, a status line and a footer", () => {
      const env = setup();
      const opened = [];
      const made = env.s.dialog({}, { title: "Save a shared view", hero: "Saves the filters.", size: "narrow", className: "orbit-board-dialog", cancel: true, primary: { label: "Save", run() {} }, onOpen: handle => opened.push(handle) });
      made.open();
      const modal = made.modal.modalEl;
      assert.deepEqual(opened, [made]);
      for (const name of ["orbit-ui-modal", "mod-narrow", "orbit-board-dialog"]) assert.ok(modal.classList.contains(name), name);
      assert.ok(!modal.classList.contains("mod-wide"));
      assert.equal(modal.getAttribute("aria-labelledby"), made.title.id);
      assert.equal(made.title.localName, "h2");
      assert.equal(made.title.textContent, "Save a shared view");
      assert.equal(modal.getAttribute("role"), "dialog");
      assert.equal(modal.getAttribute("aria-modal"), "true");
      assert.ok(made.modal.titleEl.hidden);
      assert.equal(made.hero.querySelector(".orbit-ui-dialog-lead").textContent, "Saves the filters.");
      const order = made.modal.contentEl.children;
      assert.deepEqual([order.indexOf(made.hero), order.indexOf(made.body), order.indexOf(made.status.el), order.indexOf(made.footer.el)], [0, 1, 2, 3]);
      assert.ok(made.status.el.classList.contains("orbit-ui-dialog-status"));
      assert.equal(made.footer.end.querySelector("[data-action='cancel']").textContent, catalog.Cancel);
      assert.equal(made.primary.dataset.action, "primary");
      assert.equal(made.footer.end.lastChild, made.primary);
      const section = made.section("Options");
      assert.equal(section.parentNode, made.body);
      assert.equal(section.querySelector(".orbit-ui-modal-section-title").textContent, "Options");
      made.setTitle("Renamed");
      assert.equal(made.title.textContent, "Renamed");
    });

    it("the hero keeps the dialog's heading first: an empty lead adds nothing, and a node or a builder adds after it", () => {
      const env = setup();
      const empty = env.s.dialog({}, { title: "Bind", hero: "" }).open();
      assert.deepEqual(empty.hero.children.map(node => node.localName), ["h2"]);
      assert.equal(empty.title.textContent, "Bind");
      const extra = env.doc.createElement("div");
      const withNode = env.s.dialog({}, { title: "Profile", hero: extra }).open();
      assert.deepEqual(withNode.hero.children, [withNode.title, extra]);
      const built = env.s.dialog({}, { title: "Built", hero: slot => slot.append("lead") }).open();
      assert.equal(built.hero.firstChild, built.title);
      assert.equal(built.hero.textContent, "Builtlead");
    });

    it("the default and wide sizes switch the size classes, and a dialog without footer or status has neither", () => {
      const env = setup();
      const plain = env.s.dialog({}, { title: "Plain", footer: false, status: false }).open();
      assert.ok(!plain.modal.modalEl.classList.contains("mod-narrow") && !plain.modal.modalEl.classList.contains("mod-wide"));
      assert.equal(plain.footer, null);
      assert.equal(plain.status, null);
      const wide = env.s.dialog({}, { title: "Wide", size: "wide" }).open();
      assert.ok(wide.modal.modalEl.classList.contains("mod-wide"));
    });

    it("Mod+Enter presses the primary action, except during an IME composition or while a composer holds the focus", async () => {
      const env = setup();
      let runs = 0;
      const made = env.s.dialog({}, { title: "T", primary: { label: "Go", run: () => { runs++; return false; } } }).open();
      assert.equal(made.modal.scope.press(["Mod"], "Enter", { isComposing: true }), true);
      await settle();
      assert.equal(runs, 0);
      const composer = env.doc.createElement("div");
      composer.className = "orbit-ui-composer";
      const area = composer.appendChild(env.doc.createElement("textarea"));
      made.body.appendChild(composer);
      area.focus();
      assert.equal(made.modal.scope.press(["Mod"], "Enter", {}), true);
      await settle();
      assert.equal(runs, 0);
      env.doc.body.focus();
      assert.equal(made.modal.scope.press(["Mod"], "Enter", {}), false);
      await settle();
      assert.equal(runs, 1);
      assert.ok(made.modal.isOpen);
    });

    it("the primary action runs busy, refuses a second press while it runs, reports a failure in the status line and closes on success", async () => {
      const env = setup();
      let release;
      let calls = 0;
      let fail = true;
      const made = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => { calls++; return fail ? Promise.reject(new Error("Disk full")) : new Promise(resolve => { release = resolve; }); } } }).open();
      made.primary.click();
      await settle();
      assert.equal(calls, 1);
      assert.ok(made.status.el.textContent.includes("Disk full"));
      assert.ok(made.modal.isOpen);
      fail = false;
      made.primary.click();
      made.primary.click();
      await settle();
      assert.equal(calls, 2);
      assert.equal(made.status.el.textContent, "");
      release(true);
      await settle();
      assert.equal(made.modal.isOpen, false);
      const signals = [];
      const timed = env.s.dialog({}, { title: "T", primary: { label: "Go", deadlineMs: 5000, run: (handle, { signal }) => { signals.push([handle === timed, typeof signal?.aborted]); return false; } } }).open();
      timed.primary.click();
      await settle();
      assert.deepEqual(signals, [[true, "boolean"]]);
      assert.equal(env.dom.timers.size, 0);
    });

    it("a dialog's primary action closes on success unless its run returns false", async () => {
      const env = setup();
      const outcomes = [undefined, true, 0, "", null, { saved: true }];
      for (const outcome of outcomes) {
        const made = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => outcome } }).open();
        made.primary.click();
        await settle();
        assert.equal(made.modal.isOpen, false, `run returned ${String(outcome)}`);
      }
      const kept = env.s.dialog({}, { title: "T", primary: { label: "Next", run: () => Promise.resolve(false) } }).open();
      kept.primary.click();
      await settle();
      assert.equal(kept.modal.isOpen, true);
      const ignored = env.s.dialog({}, { title: "T", primary: { label: "Save", close: false, run: () => "saved" } }).open();
      ignored.primary.click();
      await settle();
      assert.equal(ignored.modal.isOpen, false, "the rule has no second switch");
      const failing = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => { throw new Error("No room"); } } }).open();
      failing.primary.click();
      await settle();
      assert.equal(failing.modal.isOpen, true);
      assert.ok(failing.status.el.textContent.includes("No room"));
    });

    it("closing a dialog it owns calls onClose, releases the Mod+Enter handler and empties the content", () => {
      const env = setup();
      const closed = [];
      const made = env.s.dialog({}, { title: "T", primary: { label: "Go", run() {} }, onClose: handle => closed.push(handle) }).open();
      assert.equal(made.modal.scope.handlers.length, 1);
      made.close();
      assert.deepEqual(closed, [made]);
      assert.equal(made.modal.scope.handlers.length, 0);
      assert.equal(made.modal.contentEl.childNodes.length, 0);
      made.open();
      assert.equal(made.modal.scope.handlers.length, 1);
      assert.equal(made.modal.contentEl.querySelectorAll(".orbit-ui-modal-hero").length, 1);
    });

    it("focus moves to the element the caller names once the dialog is open, not to the first control", async () => {
      const env = setup();
      const made = env.s.dialog({}, { title: "T", cancel: true, primary: { label: "Go", run() {} }, focus: handle => handle.primary }).open();
      assert.notEqual(env.doc.activeElement, made.primary);
      await settle();
      assert.equal(env.doc.activeElement, made.primary);
    });

    it("a dialog mounted on a modal the caller owns builds the same shell at once and dispose() releases its key handler", () => {
      const env = setup();
      const modal = new env.host.Modal({});
      modal.open();
      const made = env.s.dialog(modal, { title: "Mounted", size: "wide" });
      assert.equal(made.modal, modal);
      assert.ok(modal.modalEl.classList.contains("mod-wide"));
      assert.equal(made.title.textContent, "Mounted");
      assert.equal(modal.scope.handlers.length, 1);
      made.dispose();
      assert.equal(modal.scope.handlers.length, 0);
    });
  });

  describe("props, field and formGrid", () => {
    it("props draws one label column of text, node and built values with an optional action, and set() redraws only what changed", () => {
      const env = setup();
      let copied = 0;
      const branch = env.doc.createElement("code");
      branch.textContent = "feature";
      let builds = 0;
      const rows = [
        { key: "state", label: "State", value: "Open" },
        { key: "branch", label: "Branch", value: branch, action: { icon: "copy", label: "Copy branch", action: "copy-branch", onClick: () => copied++ } },
        { key: "people", label: "People", value: cell => { builds++; cell.append("bob"); }, sig: "bob" },
      ];
      const made = env.s.props(env.doc.body, rows);
      assert.equal(made.el.localName, "dl");
      assert.deepEqual(made.el.children.map(node => node.localName), ["dt", "dd", "dt", "dd", "dt", "dd"]);
      assert.equal(made.row("state").detail.querySelector(".orbit-ui-prop-text").textContent, "Open");
      assert.equal(made.row("branch").detail.firstChild, branch);
      const copy = made.row("branch").detail.querySelector("[data-action='copy-branch']");
      assert.equal(copy.getAttribute("aria-label"), "Copy branch");
      copy.click();
      assert.equal(copied, 1);
      const before = rows.map(row => made.row(row.key).detail);
      made.set(rows);
      assert.deepEqual(rows.map(row => made.row(row.key).detail), before);
      assert.equal(builds, 1);
      made.set([{ key: "people", label: "People", value: cell => { builds++; cell.append("ann"); }, sig: "ann" }, { key: "state", label: "State", value: "Closed", hidden: true }]);
      assert.equal(builds, 2);
      assert.equal(made.row("branch"), null);
      assert.deepEqual(made.el.children.map(node => node.dataset.key), ["people", "people", "state", "state"]);
      assert.ok(made.row("state").term.hidden && made.row("state").detail.hidden);
      assert.equal(made.row("state").detail.textContent, "Closed");
    });

    it("a field labels its single form control with a real label, describes it with its help and gives the control its data-field hook", () => {
      const env = setup();
      const made = env.s.field(env.doc.body, { label: "Name", help: "Shown to the team", field: "name", required: true, wide: true });
      assert.equal(made.control.localName, "input");
      assert.equal(made.label.localName, "label");
      assert.equal(made.label.htmlFor, made.control.id);
      assert.equal(made.control.getAttribute("aria-describedby"), made.help.id);
      assert.equal(made.control.dataset.field, "name");
      assert.equal(made.el.dataset.field, undefined);
      assert.ok(made.control.required);
      assert.ok(made.el.classList.contains("is-wide"));
      assert.equal(made.el.firstChild, made.label);
      assert.equal(made.control.type, "text");
      const select = env.s.field(env.doc.body, { label: "Status", control: "select" });
      assert.ok(select.control.classList.contains("dropdown"));
    });

    it("a field around a composite control is a group named by its label", () => {
      const env = setup();
      const made = env.s.field(env.doc.body, { label: "Folder", field: "folder", control: slot => {
        const box = slot.appendChild(env.doc.createElement("div"));
        box.appendChild(env.doc.createElement("input"));
        return box;
      } });
      assert.equal(made.label.localName, "span");
      assert.equal(made.el.getAttribute("role"), "group");
      assert.equal(made.el.getAttribute("aria-labelledby"), made.label.id);
      assert.equal(made.el.dataset.field, "folder");
    });

    it("setError marks the control invalid and shows the message in place of the help, and clearing it brings the help back", () => {
      const env = setup();
      const made = env.s.field(env.doc.body, { label: "Path", help: "Ends in .md" });
      made.setError("Not a Markdown file");
      assert.equal(made.help.textContent, "Not a Markdown file");
      assert.ok(made.help.classList.contains("is-error"));
      assert.equal(made.control.getAttribute("aria-invalid"), "true");
      made.setError("");
      assert.equal(made.help.textContent, "Ends in .md");
      assert.ok(!made.help.classList.contains("is-error"));
      assert.equal(made.control.getAttribute("aria-invalid"), null);
      made.setHelp("");
      assert.ok(made.help.hidden);
    });

    it("formGrid lays fields out in a fixed column count when asked", () => {
      const env = setup();
      const auto = env.s.formGrid(env.doc.body);
      assert.ok(auto.classList.contains("orbit-ui-form-grid") && !auto.classList.contains("mod-columns"));
      const fixed = env.s.formGrid(env.doc.body, { columns: 2 });
      assert.ok(fixed.classList.contains("mod-columns"));
      assert.equal(fixed.style.getPropertyValue("--orbit-ui-form-columns"), "2");
    });
  });

  describe("disclosure", () => {
    it("a disclosure is the kit's details section and builds its body on the first open only", async () => {
      const env = setup();
      let builds = 0;
      const made = env.s.disclosure(env.doc.body, { title: "Files", note: "+3 −1", build: body => { builds++; body.append("rows"); } });
      assert.equal(made.el.localName, "details");
      assert.ok(made.el.classList.contains("orbit-ui-section"));
      assert.equal(made.summary.localName, "summary");
      assert.ok(made.summary.classList.contains("orbit-ui-section-header"));
      assert.equal(made.summary.querySelector(":scope > .orbit-ui-section-title").textContent, "Files");
      assert.equal(made.note.textContent, "+3 −1");
      assert.equal(builds, 0);
      made.summary.click();
      assert.equal(builds, 1);
      assert.equal(made.body.textContent, "rows");
      await settle();
      made.summary.click();
      made.summary.click();
      await settle();
      assert.equal(builds, 1);
      made.setNote("");
      assert.ok(made.note.hidden);
    });

    it("only a reveal the member asked for animates the body; the initial state and setOpen() switch at once", async () => {
      const env = setup();
      const made = env.s.disclosure(env.doc.body, { title: "More", open: true });
      await settle();
      assert.ok(!made.el.classList.contains("is-unfolding"));
      made.summary.click();
      await settle();
      assert.ok(!made.el.open && !made.el.classList.contains("is-unfolding"));
      made.summary.click();
      assert.ok(made.el.classList.contains("is-unfolding"));
      made.setOpen(false);
      made.setOpen(true);
      await settle();
      assert.ok(made.el.open && !made.el.classList.contains("is-unfolding"));
    });

    it("onToggle reports the member's toggles, never setOpen() or the initial state", async () => {
      const env = setup();
      const reported = [];
      const made = env.s.disclosure(env.doc.body, { title: "More", open: true, onToggle: open => reported.push(open) });
      await settle();
      assert.deepEqual(reported, []);
      made.setOpen(false);
      await settle();
      assert.deepEqual(reported, []);
      made.summary.click();
      await settle();
      assert.deepEqual(reported, [true]);
      made.setOpen(false);
      made.summary.click();
      await settle();
      assert.deepEqual(reported, [true, true]);
      made.dispose();
      made.summary.click();
      await settle();
      assert.deepEqual(reported, [true, true]);
    });
  });

  describe("meta", () => {
    it("meta puts a separator after an item only when a non-plain item follows; boxes keep it in their margin and hidden items are passed over", () => {
      const env = setup();
      const avatar = env.doc.createElement("span");
      avatar.className = "avatar";
      const chip = env.doc.createElement("span");
      chip.className = "orbit-ui-chip";
      const made = env.s.meta(env.doc.body, [{ node: avatar, box: true }, "alice commented", chip, "Nov 13", { text: "hidden", hidden: true }, "+4 −1"]);
      const items = made.el.children;
      const marks = items.map(node => [node.classList.contains("has-sep"), node.classList.contains("is-box")]);
      assert.deepEqual(marks, [[true, true], [false, false], [true, true], [true, false], [false, false], [false, false]]);
      assert.ok(items[4].hidden);
      made.update([{ text: "first", plain: true }, { text: "second", plain: true }]);
      assert.deepEqual(made.el.children.map(node => node.className), ["orbit-ui-meta-plain", "orbit-ui-meta-plain"]);
    });

    it("meta knows no class of a suite: a box that needs no separator comes from the caller as { node, box: true }", () => {
      const env = setup();
      const person = () => {
        const node = env.doc.createElement("span");
        node.className = "orbit-person";
        return node;
      };
      const asText = env.s.meta(env.doc.body, ["opened", person(), "today"]);
      assert.deepEqual(asText.el.children.map(node => [node.classList.contains("has-sep"), node.classList.contains("is-box")]), [[true, false], [true, false], [false, false]]);
      const asBox = env.s.meta(env.doc.body, ["opened", { node: person(), box: true }, "today"]);
      assert.deepEqual(asBox.el.children.map(node => [node.classList.contains("has-sep"), node.classList.contains("is-box")]), [[false, false], [true, true], [false, false]]);
    });

    it("update() keeps the text items it drew in place, moves the caller's nodes and removes what is gone", () => {
      const env = setup();
      const chip = env.doc.createElement("span");
      chip.className = "orbit-ui-chip";
      const made = env.s.meta(env.doc.body, ["one", "two", chip]);
      const [one, two] = made.el.children;
      made.update(["one", chip, "three"]);
      const after = made.el.children;
      assert.equal(after[0], one);
      assert.equal(after[1], chip);
      assert.equal(after[2].textContent, "three");
      assert.equal(two.isConnected, false);
      assert.ok(after[0].classList.contains("has-sep") === false);
      assert.ok(after[1].classList.contains("has-sep") && after[1].classList.contains("is-box"));
      made.update([]);
      assert.equal(made.el.childNodes.length, 0);
    });
  });

  describe("markdown and clamp", () => {
    it("markdown renders through the safe path: raw HTML reaches the renderer escaped and unsafe nodes are removed", async () => {
      const env = setup();
      const owner = new env.host.Component();
      owner.load();
      const made = env.s.markdown(env.doc.body, "Hello <img src=x onerror=alert(1)> [[unsafe]]", { owner, sourcePath: "Notes/A.md" });
      await made.ready;
      const render = env.state.renders.at(-1);
      assert.ok(!render.markdown.includes("<img"));
      assert.ok(render.markdown.includes("&lt;img"));
      assert.equal(render.sourcePath, "Notes/A.md");
      assert.equal(made.content.querySelectorAll("script").length, 0);
      assert.equal(made.content.querySelector("a")?.getAttribute("onclick") ?? null, null);
      assert.equal(made.content.querySelector("a")?.getAttribute("href") ?? null, null);
      assert.ok(made.content.classList.contains("orbit-ui-markdown"));
    });

    it("a render that a newer text superseded never overwrites it, and dispose() unloads the component it made", async () => {
      const env = setup();
      let openGate;
      env.state.renderGates.set("old *text*", new Promise(resolve => { openGate = resolve; }));
      const made = env.s.markdown(env.doc.body, "old *text*");
      const newer = made.update("new *text*");
      await newer;
      openGate();
      await settle();
      assert.equal(made.content.textContent, "new *text*");
      assert.ok(env.state.components.some(component => component.loaded));
      made.dispose();
      assert.ok(env.state.components.every(component => !component.loaded));
    });

    it("clamp shows More only when the content is taller than its cap, measured from resize observations without layout reads", () => {
      const env = setup();
      const content = env.doc.body.appendChild(env.doc.createElement("div"));
      const made = env.s.clamp(content, { lines: 6 });
      assert.equal(made.el.parentNode, env.doc.body);
      assert.equal(made.content.parentNode, made.box);
      assert.ok(made.box.classList.contains("mod-lines"));
      assert.equal(made.box.style.getPropertyValue("--orbit-ui-clamp-lines"), "6");
      assert.ok(made.more.hidden);
      env.dom.resetReads();
      const ruler = made.box.querySelector(".orbit-ui-clamp-ruler");
      env.dom.place(ruler, { height: 150 });
      env.dom.place(content, { height: 400 });
      env.dom.deliver();
      assert.equal(made.more.hidden, false);
      assert.equal(made.more.textContent, catalog["Show more"]);
      assert.equal(made.more.getAttribute("aria-expanded"), "false");
      assert.equal(made.more.getAttribute("aria-controls"), made.box.id);
      assert.ok(!made.box.classList.contains("is-fit"));
      env.dom.resize(content, { height: 152 });
      assert.ok(made.more.hidden);
      assert.ok(made.box.classList.contains("is-fit"));
      assert.equal(env.dom.reads, 0);
      made.dispose();
    });

    it("More toggles the expansion, reports it, and keeps its label and aria-expanded in step", () => {
      const env = setup();
      const reported = [];
      const content = env.doc.body.appendChild(env.doc.createElement("div"));
      const made = env.s.clamp(content, { onToggle: open => reported.push(open) });
      env.dom.place(made.box.querySelector(".orbit-ui-clamp-ruler"), { height: 100 });
      env.dom.place(content, { height: 300 });
      env.dom.deliver();
      made.more.click();
      assert.deepEqual(reported, [true]);
      assert.ok(made.box.classList.contains("is-expanded"));
      assert.equal(made.more.textContent, catalog["Show less"]);
      assert.equal(made.more.getAttribute("aria-expanded"), "true");
      made.set(false);
      assert.deepEqual(reported, [true]);
      assert.ok(!made.box.classList.contains("is-expanded"));
      made.dispose();
    });

    it("clamps share one ResizeObserver per window, and leave none when disposed or when their content leaves the document", () => {
      const env = setup();
      const first = env.s.clamp(env.doc.body.appendChild(env.doc.createElement("div")));
      const second = env.s.clamp(env.doc.body.appendChild(env.doc.createElement("div")));
      assert.equal(env.dom.liveObservers().length, 1);
      assert.equal(env.dom.observationCount(), 4);
      first.dispose();
      assert.equal(env.dom.observationCount(), 2);
      second.el.remove();
      env.dom.deliver();
      assert.equal(env.dom.observationCount(), 0);
      assert.equal(env.dom.liveObservers().length, 0);
      env.doc.body.appendChild(second.el);
      second.measure();
      assert.equal(env.dom.observationCount(), 2);
      second.dispose();
      assert.equal(env.dom.observationCount(), 0);
    });

    it("markdown with a clamp measures again after each render", async () => {
      const env = setup();
      const made = env.s.markdown(env.doc.body, "short", { clamp: { lines: 3 } });
      await made.ready;
      assert.ok(made.clamp);
      assert.equal(made.el, made.clamp.el);
      const observer = env.dom.liveObservers()[0];
      observer.fresh.clear();
      await made.update("longer text");
      assert.equal(observer.fresh.size, 2);
      made.dispose();
      assert.equal(env.dom.observationCount(), 0);
    });
  });

  describe("list", () => {
    const sampleRows = handlers => [
      { id: "a", title: "Doc A", meta: "Notes", icon: "file-text", hint: "Notes/Doc A", onOpen: handlers.open, chip: { text: "Deleted", tone: "gray" } },
      { id: "b", title: "Doc B", check: { checked: false, label: "Done", onChange: handlers.check }, trail: slot => slot.append("@bob") },
      { id: "c", title: "Doc C", sortable: false, removable: false },
    ];

    it("a list draws rows with grip, check or icon, title, meta, chip, trail and remove, with stable data-id and data-action hooks", () => {
      const env = setup();
      const opened = [];
      const checks = [];
      const made = env.s.list(env.doc.body, { rows: sampleRows({ open: id => opened.push(id), check: value => checks.push(value) }), onMove() {}, onRemove() {}, empty: "Nothing" });
      assert.equal(made.list.getAttribute("role"), "list");
      const rows = made.list.querySelectorAll(".orbit-ui-list-row");
      assert.deepEqual(rows.map(row => row.dataset.id), ["a", "b", "c"]);
      assert.ok(rows.every(row => row.getAttribute("role") === "listitem"));
      const grip = rows[0].querySelector("[data-action='drag']");
      assert.equal(grip.title, catalog["Drag to reorder"]);
      assert.ok(rows[2].querySelector(".orbit-ui-list-grip").classList.contains("is-placeholder"));
      assert.equal(rows[0].querySelector(".orbit-ui-list-chip").textContent, "Deleted");
      assert.equal(rows[0].querySelector(".orbit-ui-list-meta").textContent, "Notes");
      assert.equal(rows[1].querySelector(".orbit-ui-list-trail").textContent, "@bob");
      assert.equal(rows[0].querySelector("[data-action='more']").getAttribute("aria-label"), catalog["More actions"]);
      assert.equal(rows[0].querySelector("[data-action='remove']").getAttribute("aria-label"), "移除 Doc A");
      assert.equal(rows[2].querySelector("[data-action='remove']"), null);
      assert.equal(rows[2].querySelector("[data-action='more']"), null);
      rows[0].querySelector("[data-action='open']").click();
      assert.deepEqual(opened, ["a"]);
      rows[1].querySelector("[data-action='check']").click();
      assert.deepEqual(checks, [true]);
      assert.ok(made.el.querySelector(".orbit-ui-list-empty").hidden);
      made.set([]);
      assert.equal(made.el.querySelector(".orbit-ui-list-empty").hidden, false);
      made.dispose();
    });

    it("set() keeps unchanged rows, rebuilds a changed row in place and keeps the focus on the same control", () => {
      const env = setup();
      const handlers = { open() {}, check() {} };
      const made = env.s.list(env.doc.body, { rows: sampleRows(handlers), onMove() {}, onRemove() {} });
      const [a, b, c] = made.list.querySelectorAll(".orbit-ui-list-row");
      a.querySelector("[data-action='open']").focus();
      const next = sampleRows(handlers);
      next[0] = { ...next[0], title: "Doc A2" };
      made.set([next[2], next[0], next[1]]);
      const after = made.list.querySelectorAll(".orbit-ui-list-row");
      assert.deepEqual(after.map(row => row.dataset.id), ["c", "a", "b"]);
      assert.equal(after[0], c);
      assert.equal(after[2], b);
      assert.notEqual(after[1], a);
      assert.equal(env.doc.activeElement, after[1].querySelector("[data-action='open']"));
      made.dispose();
    });

    it("a pointer drag reads layout only at its start, moves one drop line and the lifted row by transform, and calls onMove with the new order", async () => {
      const env = setup();
      const moves = [];
      const made = env.s.list(env.doc.body, { rows: ["a", "b", "c", "d"].map(id => ({ id, title: id })), onMove: (order, id) => moves.push([order, id]) });
      const rows = made.list.querySelectorAll(".orbit-ui-list-row");
      env.dom.place(made.list, { top: 100, height: 144 });
      rows.forEach((row, index) => env.dom.place(row, { top: 100 + 36 * index, height: 36 }));
      const idleListeners = env.dom.listenerCount();
      const grip = rows[0].querySelector("[data-action='drag']");
      env.dom.resetReads();
      fire(grip, "pointerdown", { pointerId: 7, clientY: 118, button: 0 });
      assert.equal(env.dom.reads, 4);
      assert.ok(grip.hasPointerCapture(7));
      assert.ok(rows[0].classList.contains("is-lifted"));
      env.dom.resetReads();
      for (const clientY of [150, 175, 200]) fire(grip, "pointermove", { pointerId: 7, clientY });
      assert.equal(env.dom.reads, 0);
      assert.equal(rows[0].style.transform, "translateY(82px)");
      const line = made.dropLine.el;
      assert.equal(line.hidden, false);
      assert.equal(line.style.transform, "translateY(107px)");
      fire(grip, "pointerup", { pointerId: 7, clientY: 200 });
      assert.deepEqual(moves, [[["b", "c", "a", "d"], "a"]]);
      assert.equal(env.dom.listenerCount(), idleListeners);
      assert.equal(grip.hasPointerCapture(7), false);
      assert.ok(line.hidden);
      assert.equal(rows[0].style.transform, "");
      assert.ok(!rows[0].classList.contains("is-lifted"));
      await settle();
      assert.equal(made.el.querySelector(".orbit-ui-sr").textContent, "已移到第 3 位，共 4 个");
      made.dispose();
    });

    it("a drag that ends where it began, or is cancelled by Escape or pointercancel, moves nothing and leaves no listener", () => {
      const env = setup();
      const moves = [];
      const made = env.s.list(env.doc.body, { rows: ["a", "b", "c"].map(id => ({ id, title: id })), onMove: order => moves.push(order) });
      const rows = made.list.querySelectorAll(".orbit-ui-list-row");
      env.dom.place(made.list, { top: 0, height: 108 });
      rows.forEach((row, index) => env.dom.place(row, { top: 36 * index, height: 36 }));
      const idleListeners = env.dom.listenerCount();
      const grip = rows[1].querySelector("[data-action='drag']");
      fire(grip, "pointerdown", { pointerId: 1, clientY: 50 });
      fire(grip, "pointermove", { pointerId: 1, clientY: 60 });
      assert.ok(made.dropLine.el === null || made.dropLine.el.hidden);
      fire(grip, "pointerup", { pointerId: 1, clientY: 60 });
      fire(grip, "pointerdown", { pointerId: 2, clientY: 50 });
      fire(grip, "pointermove", { pointerId: 2, clientY: 100 });
      fire(env.doc, "keydown", { key: "Escape" });
      fire(grip, "pointerup", { pointerId: 2, clientY: 100 });
      fire(grip, "pointerdown", { pointerId: 3, clientY: 50 });
      fire(grip, "pointermove", { pointerId: 3, clientY: 100 });
      fire(grip, "pointercancel", { pointerId: 3 });
      assert.deepEqual(moves, []);
      assert.equal(env.dom.listenerCount(), idleListeners);
      assert.equal(env.dom.captures.size, 0);
      made.dispose();
    });

    it("a drag follows a scrolling container with one layout read per scroll, never per move", () => {
      const env = setup();
      const moves = [];
      const made = env.s.list(env.doc.body, { rows: ["a", "b", "c"].map(id => ({ id, title: id })), onMove: order => moves.push(order) });
      const rows = made.list.querySelectorAll(".orbit-ui-list-row");
      env.dom.place(made.list, { top: 100, height: 108 });
      rows.forEach((row, index) => env.dom.place(row, { top: 100 + 36 * index, height: 36 }));
      const grip = rows[0].querySelector("[data-action='drag']");
      fire(grip, "pointerdown", { pointerId: 4, clientY: 110 });
      env.dom.place(made.list, { top: 40 });
      env.dom.resetReads();
      fire(env.doc, "scroll", { bubbles: false });
      assert.equal(env.dom.reads, 1);
      fire(grip, "pointermove", { pointerId: 4, clientY: 110 });
      assert.equal(env.dom.reads, 1);
      assert.equal(rows[0].style.transform, "translateY(60px)");
      fire(grip, "pointerup", { pointerId: 4, clientY: 110 });
      assert.deepEqual(moves, [["b", "a", "c"]]);
      made.dispose();
    });

    it("inside Obsidian a drag holds a keymap scope, so Escape cancels the drag before a dialog sees it, and the scope goes with the drag", () => {
      const env = setup();
      const stack = [];
      env.win.app = { scope: new env.host.Scope(null), keymap: { pushScope: scope => stack.push(scope), popScope: scope => stack.splice(stack.indexOf(scope), 1) } };
      const moves = [];
      const made = env.s.list(env.doc.body, { rows: ["a", "b"].map(id => ({ id, title: id })), onMove: order => moves.push(order) });
      const grip = made.list.querySelector("[data-action='drag']");
      fire(grip, "pointerdown", { pointerId: 1, clientY: 0 });
      assert.equal(stack.length, 1);
      assert.equal(stack[0].press([], "Escape"), false);
      assert.equal(stack.length, 0);
      assert.ok(!made.list.classList.contains("is-sorting"));
      fire(grip, "pointerdown", { pointerId: 2, clientY: 0 });
      fire(grip, "pointerup", { pointerId: 2, clientY: 0 });
      assert.equal(stack.length, 0);
      const split = env.s.splitView(env.doc.body, { list: "L", detail: "D" });
      env.dom.resize(split.el, { width: 1000 });
      fire(split.divider, "pointerdown", { pointerId: 3, clientX: 320 });
      fire(split.divider, "pointermove", { pointerId: 3, clientX: 400 });
      assert.equal(stack.length, 1);
      stack[0].press([], "Escape");
      assert.equal(split.width, 320);
      const sections = env.s.panes(env.doc.body, { panes: [{ id: "a" }, { id: "b" }] });
      env.dom.place(sections.pane("a").el, { height: 200 });
      env.dom.place(sections.pane("b").el, { height: 200 });
      fire(sections.el.querySelector("[data-action='divider']"), "pointerdown", { pointerId: 4, clientY: 0 });
      assert.equal(stack.length, 1);
      sections.dispose();
      assert.equal(stack.length, 0);
      assert.deepEqual(moves, []);
      made.dispose();
      split.dispose();
    });

    it("dispose() during a drag releases every listener, the pointer and the drop line", () => {
      const env = setup();
      const made = env.s.list(env.doc.body, { rows: ["a", "b"].map(id => ({ id, title: id })), onMove() {} });
      const grip = made.list.querySelector("[data-action='drag']");
      fire(grip, "pointerdown", { pointerId: 9, clientY: 0 });
      fire(grip, "pointermove", { pointerId: 9, clientY: 80 });
      made.dispose();
      assert.equal(env.dom.listenerCount(), 0);
      assert.equal(env.dom.captures.size, 0);
      assert.equal(made.list.querySelector(".orbit-ui-drop-line"), null);
    });

    it("Alt+ArrowUp and Alt+ArrowDown move the focused row and announce its new position once the move succeeded", async () => {
      const env = setup();
      const moves = [];
      const made = env.s.list(env.doc.body, { rows: ["a", "b", "c"].map(id => ({ id, title: id, onOpen() {} })), onMove: (order, id) => moves.push([order, id]) });
      const title = made.list.querySelector("[data-id='b'] [data-action='open']");
      const down = fire(title, "keydown", { key: "ArrowDown", altKey: true });
      assert.ok(down.defaultPrevented);
      fire(title, "keydown", { key: "ArrowUp", altKey: true });
      fire(made.list.querySelector("[data-id='a'] [data-action='open']"), "keydown", { key: "ArrowUp", altKey: true });
      fire(title, "keydown", { key: "ArrowDown" });
      assert.deepEqual(moves, [[["a", "c", "b"], "b"], [["b", "a", "c"], "b"]]);
      await settle();
      assert.equal(made.el.querySelector(".orbit-ui-sr").textContent, "已移到第 1 位，共 3 个");
      made.dispose();
      const failing = env.s.list(env.doc.body, { rows: ["a", "b"].map(id => ({ id, title: id, onOpen() {} })), onMove: () => Promise.reject(new Error("Conflict")) });
      fire(failing.list.querySelector("[data-id='a'] [data-action='open']"), "keydown", { key: "ArrowDown", altKey: true });
      await settle();
      assert.equal(failing.el.querySelector(".orbit-ui-sr").textContent, "");
      assert.equal(failing.el.querySelector(".orbit-ui-list-error").textContent, `${catalog["Change order"]}：Conflict`);
      failing.dispose();
    });

    it("the row menu offers Move up, Move down and Remove, disabled at the ends, and opens under its button from the keyboard", async () => {
      const env = setup();
      const removed = [];
      const moves = [];
      const made = env.s.list(env.doc.body, { rows: ["a", "b"].map(id => ({ id, title: id })), onMove: order => moves.push(order), onRemove: id => removed.push(id) });
      const more = made.list.querySelector("[data-id='a'] [data-action='more']");
      env.dom.place(more, { top: 10, left: 30, height: 24, width: 24 });
      more.click();
      const menu = env.state.menus.at(-1);
      assert.deepEqual(menu.items.map(item => (item === "separator" ? item : [item.title, Boolean(item.disabled)])), [[catalog["Move up"], true], [catalog["Move down"], false], "separator", [catalog.Remove, false]]);
      assert.deepEqual(menu.shown.position, { x: 30, y: 38 });
      menu.items[1].handler();
      await settle();
      menu.items[3].handler();
      await settle();
      assert.deepEqual(moves, [["b", "a"]]);
      assert.deepEqual(removed, ["a"]);
      assert.equal(env.dom.timers.size, 0);
      assert.equal(more.getAttribute("aria-disabled"), null);
      made.dispose();
    });

    it("a failed action is reported in the list's own status line, and a caller's run() receives every action instead", async () => {
      const env = setup();
      const made = env.s.list(env.doc.body, { rows: [{ id: "a", title: "A" }], onRemove: () => { throw new Error("Locked"); } });
      made.list.querySelector("[data-action='remove']").click();
      await settle();
      const error = made.el.querySelector(".orbit-ui-list-error");
      assert.equal(error.hidden, false);
      assert.equal(error.textContent, `${catalog.Remove}：Locked`);
      assert.equal(env.dom.timers.size, 0);
      made.dispose();
      const runs = [];
      const routed = env.s.list(env.doc.body, { rows: [{ id: "a", title: "A" }], removeLabel: "Unlink", onRemove() {}, run: (label, action, control) => runs.push([label, typeof action, control?.dataset.action]) });
      routed.list.querySelector("[data-action='remove']").click();
      assert.deepEqual(runs, [["Unlink", "function", "remove"]]);
      routed.dispose();
    });

    it("dropLine is created on first use, placed by transform, hidden, and removed by dispose()", () => {
      const env = setup();
      const host = env.doc.body.appendChild(env.doc.createElement("div"));
      const line = env.s.dropLine(host);
      assert.equal(line.el, null);
      line.place(41.6);
      assert.equal(line.el.parentNode, host);
      assert.equal(line.el.style.transform, "translateY(42px)");
      assert.equal(line.el.getAttribute("aria-hidden"), "true");
      line.hide();
      assert.ok(line.el.hidden);
      line.dispose();
      assert.equal(host.childNodes.length, 0);
    });
  });

  describe("panes", () => {
    const threePanes = env => env.s.panes(env.doc.body, { panes: [{ id: "a", title: "Tasks", count: 3 }, { id: "b", title: "Mentions", tone: "accent" }, { id: "c", title: "Read", open: false }] });

    it("panes draw each header as a button with aria-expanded and aria-controls, and a folded or empty pane keeps only its header", () => {
      const env = setup();
      const toggled = [];
      const made = env.s.panes(env.doc.body, { panes: [{ id: "a", title: "Tasks", count: 3, actions: slot => slot.append("new") }, { id: "b", title: "Mentions", tone: "accent" }, { id: "c", title: "Read", open: false }], onToggle: (id, open) => toggled.push([id, open]) });
      const a = made.pane("a");
      assert.equal(a.header.localName, "button");
      assert.equal(a.header.dataset.action, "pane");
      assert.equal(a.header.getAttribute("aria-expanded"), "true");
      assert.equal(a.header.getAttribute("aria-controls"), a.body.id);
      assert.equal(a.count.textContent, "3");
      assert.equal(a.actions.textContent, "new");
      assert.equal(a.actions.parentNode, a.header.parentNode);
      assert.ok(made.pane("b").title.classList.contains("orbit-ui-chip"));
      assert.equal(made.pane("c").header.getAttribute("aria-expanded"), "false");
      assert.ok(made.pane("c").el.classList.contains("is-folded"));
      assert.equal(made.el.querySelectorAll("[data-action='divider']").length, 2);
      made.pane("c").header.click();
      assert.deepEqual(toggled, [["c", true]]);
      assert.equal(made.pane("c").el.style.flexGrow, "1");
      made.setEmpty("a", true);
      assert.equal(a.header.getAttribute("aria-disabled"), "true");
      assert.equal(a.header.tabIndex, -1);
      a.header.click();
      assert.deepEqual(toggled, [["c", true]]);
      made.setCount("a", 0);
      assert.equal(a.count.textContent, "0");
      made.dispose();
    });

    it("a divider resizes the open panes on both sides with two layout reads at its start and none per move, and reports the shares at the end", () => {
      const env = setup();
      const shares = [];
      const made = env.s.panes(env.doc.body, { panes: [{ id: "a" }, { id: "b" }], onResize: value => shares.push(value) });
      env.dom.place(made.pane("a").el, { height: 200 });
      env.dom.place(made.pane("b").el, { height: 200 });
      const line = made.el.querySelector("[data-action='divider']");
      const idle = env.dom.listenerCount();
      env.dom.resetReads();
      fire(line, "pointerdown", { pointerId: 3, clientY: 300 });
      assert.equal(env.dom.reads, 2);
      env.dom.resetReads();
      fire(line, "pointermove", { pointerId: 3, clientY: 320 });
      fire(line, "pointermove", { pointerId: 3, clientY: 350 });
      assert.equal(env.dom.reads, 0);
      assert.equal(made.pane("a").el.style.flexGrow, "1.25");
      assert.equal(made.pane("b").el.style.flexGrow, "0.75");
      assert.equal(line.getAttribute("aria-valuenow"), "63");
      fire(line, "pointermove", { pointerId: 3, clientY: 2000 });
      assert.equal(made.pane("a").share, (2 * (400 - 104)) / 400);
      fire(line, "pointerup", { pointerId: 3, clientY: 2000 });
      assert.deepEqual(shares, [{ a: 1.48, b: 2 - 1.48 }]);
      assert.equal(env.dom.listenerCount(), idle);
      made.dispose();
    });

    it("Escape or pointercancel puts the shares back and leaves no listener", () => {
      const env = setup();
      const shares = [];
      const made = env.s.panes(env.doc.body, { panes: [{ id: "a" }, { id: "b" }], onResize: value => shares.push(value) });
      env.dom.place(made.pane("a").el, { height: 200 });
      env.dom.place(made.pane("b").el, { height: 200 });
      const line = made.el.querySelector("[data-action='divider']");
      const idle = env.dom.listenerCount();
      for (const cancel of [() => fire(env.doc, "keydown", { key: "Escape" }), () => fire(line, "pointercancel", { pointerId: 1 })]) {
        fire(line, "pointerdown", { pointerId: 1, clientY: 0 });
        fire(line, "pointermove", { pointerId: 1, clientY: 60 });
        cancel();
        assert.equal(made.pane("a").el.style.flexGrow, "1");
        assert.equal(env.dom.listenerCount(), idle);
        assert.ok(!made.el.classList.contains("is-resizing"));
      }
      assert.deepEqual(shares, []);
      made.dispose();
    });

    it("arrow keys step a divider by PANE_STEP_PX and a double click shares the height equally", () => {
      const env = setup();
      const shares = [];
      const made = env.s.panes(env.doc.body, { panes: [{ id: "a" }, { id: "b", share: 3 }], onResize: value => shares.push(value) });
      env.dom.place(made.pane("a").el, { height: 100 });
      env.dom.place(made.pane("b").el, { height: 300 });
      const line = made.el.querySelector("[data-action='divider']");
      fire(line, "keydown", { key: "ArrowDown" });
      assert.equal(shares.length, 1);
      assert.equal(shares[0].a, (4 * (100 + env.s.PANE_STEP_PX)) / 400);
      fire(line, "dblclick");
      assert.deepEqual(shares[1], { a: 2, b: 2 });
      made.dispose();
    });

    it("a divider without an open pane on one side is inert and leaves the tab order", () => {
      const env = setup();
      const made = threePanes(env);
      const [first, second] = made.el.querySelectorAll("[data-action='divider']");
      assert.ok(second.classList.contains("is-inert"));
      assert.equal(second.tabIndex, -1);
      assert.equal(second.getAttribute("aria-hidden"), "true");
      assert.equal(first.tabIndex, 0);
      made.setOpen("a", false);
      assert.ok(first.classList.contains("is-inert"));
      made.setOpen("c", true);
      assert.ok(!second.classList.contains("is-inert"));
      assert.equal(second.getAttribute("aria-label"), catalog["Drag to resize the sections"]);
      made.dispose();
    });

    it("dispose() removes every listener the panes added, also in the middle of a drag", () => {
      const env = setup();
      const made = threePanes(env);
      const line = made.el.querySelector("[data-action='divider']");
      env.dom.place(made.pane("a").el, { height: 200 });
      env.dom.place(made.pane("b").el, { height: 200 });
      fire(line, "pointerdown", { pointerId: 5, clientY: 0 });
      made.dispose();
      assert.equal(env.dom.listenerCount(), 0);
      assert.equal(env.dom.captures.size, 0);
    });
  });

  describe("splitView", () => {
    it("splitView shows both panes from the breakpoint up and one pane below it, and reports each change of mode", () => {
      const env = setup();
      const modes = [];
      const made = env.s.splitView(env.doc.body, { list: "List", detail: "Detail", breakpoint: 720, onMode: mode => modes.push(mode) });
      assert.equal(made.list.textContent, "List");
      assert.equal(made.detail.textContent, "Detail");
      env.dom.resize(made.el, { width: 1000 });
      assert.equal(made.mode, "split");
      assert.equal(made.el.style.getPropertyValue("--orbit-ui-split-width"), "320px");
      assert.equal(made.divider.getAttribute("aria-valuenow"), "32");
      env.dom.resize(made.el, { width: 600 });
      assert.equal(made.mode, "list");
      assert.ok(!made.el.classList.contains("is-switching"));
      assert.equal(made.show("detail"), "detail");
      assert.ok(made.el.classList.contains("is-switching"));
      assert.equal(made.el.dataset.mode, "detail");
      env.dom.resize(made.el, { width: 900 });
      assert.deepEqual(modes, ["split", "list", "detail", "split"]);
      assert.equal(made.divider.getAttribute("aria-label"), catalog["Drag to resize"]);
      made.dispose();
    });

    it("the divider resizes the list pane without layout reads per move, keeps both minimums and saves the width on this device", () => {
      const env = setup();
      const saved = new Map();
      const app = { loadLocalStorage: key => saved.get(key) ?? null, saveLocalStorage: (key, value) => saved.set(key, value) };
      const widths = [];
      const made = env.s.splitView(env.doc.body, { list: "L", detail: "D", app, persistKey: "projects", onResize: width => widths.push(width) });
      env.dom.resize(made.el, { width: 1000 });
      const idle = env.dom.listenerCount();
      env.dom.resetReads();
      fire(made.divider, "pointerdown", { pointerId: 2, clientX: 320 });
      const startReads = env.dom.reads;
      fire(made.divider, "pointermove", { pointerId: 2, clientX: 400 });
      assert.equal(made.el.style.getPropertyValue("--orbit-ui-split-width"), "400px");
      fire(made.divider, "pointermove", { pointerId: 2, clientX: 5000 });
      fire(made.divider, "pointermove", { pointerId: 2, clientX: -5000 });
      assert.equal(made.width, env.s.SPLIT_LIST_MIN_WIDTH_PX);
      fire(made.divider, "pointermove", { pointerId: 2, clientX: 5000 });
      assert.equal(env.dom.reads, startReads);
      assert.ok(startReads <= 1);
      fire(made.divider, "pointerup", { pointerId: 2, clientX: 5000 });
      assert.equal(made.width, 1000 - env.s.SPLIT_DETAIL_MIN_WIDTH_PX);
      assert.deepEqual(widths, [680]);
      assert.equal(saved.get("orbit-ui-split:projects"), 680);
      assert.equal(env.dom.listenerCount(), idle);
      made.dispose();
      const again = env.s.splitView(env.doc.body, { app, persistKey: "projects" });
      assert.equal(again.width, 680);
      again.dispose();
    });

    it("Escape cancels a width drag, arrow keys and Home step the width, and dispose() leaves no observer or listener", () => {
      const env = setup();
      const made = env.s.splitView(env.doc.body, { list: "L", detail: "D" });
      env.dom.resize(made.el, { width: 1000 });
      fire(made.divider, "pointerdown", { pointerId: 1, clientX: 320 });
      fire(made.divider, "pointermove", { pointerId: 1, clientX: 500 });
      fire(env.doc, "keydown", { key: "Escape" });
      assert.equal(made.width, 320);
      fire(made.divider, "keydown", { key: "ArrowRight" });
      assert.equal(made.width, 320 + env.s.SPLIT_STEP_PX);
      fire(made.divider, "keydown", { key: "Home" });
      assert.equal(made.width, env.s.SPLIT_LIST_MIN_WIDTH_PX);
      fire(made.divider, "dblclick");
      assert.equal(made.width, env.s.SPLIT_LIST_WIDTH_PX);
      made.dispose();
      assert.equal(env.dom.observationCount(), 0);
      assert.equal(env.dom.listenerCount(), 0);
    });
  });

  describe("strings and the stylesheet", () => {
    it("the module's strings come from its own catalog in Simplified Chinese", () => {
      const env = setup();
      const made = env.s.list(env.doc.body, { rows: ["a", "b"].map(id => ({ id, title: id })), onMove() {}, onRemove() {} });
      const shown = [made.list.querySelector("[data-action='drag']").title, made.list.querySelector("[data-action='more']").getAttribute("aria-label")];
      assert.deepEqual(shown, [catalog["Drag to reorder"], catalog["More actions"]]);
      for (const [key, value] of Object.entries(catalog)) {
        assert.equal(typeof value, "string", key);
        assert.notEqual(value, key, `${key} is translated`);
        assert.ok(/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/.test(value), `${key} is written in Chinese`);
        assert.deepEqual(value.match(/\{[a-z]+\}/gi) || [], key.match(/\{[a-z]+\}/gi) || [], `${key} keeps its placeholders`);
      }
      assert.equal(env.i18n.hasTranslation("Moved to position {index} of {count}"), true);
      made.dispose();
    });

    it("the structures layer has no comment and no :has(), and moves only allowed properties for token durations", () => {
      assert.ok(!stylesheet.includes("/*"));
      assert.ok(!stylesheet.includes(":has("));
      const allowed = new Set(["transform", "opacity", "color", "background-color", "border-color", "box-shadow", "outline-color", "fill", "stroke"]);
      for (const rule of stylesheetRules(stylesheet)) {
        for (const declaration of rule.body.split(";").map(part => part.trim()).filter(Boolean)) {
          const [property, ...rest] = declaration.split(":");
          const value = rest.join(":").trim();
          if (property.trim() === "transition" && value !== "none") {
            for (const part of value.split(",")) {
              const [name, duration] = part.trim().split(/\s+/);
              assert.ok(allowed.has(name), `${rule.prelude}: ${name}`);
              assert.match(duration, /^var\(--orbit-ui-(feedback|fast)\)$/, rule.prelude);
            }
          }
          if (property.trim() === "animation" && value !== "none") assert.match(value, /^orbit-ui-[a-z-]+ var\(--orbit-ui-fast\) /, rule.prelude);
        }
      }
      for (const [, body] of stylesheet.matchAll(/@keyframes [a-z-]+ \{([^@]*?\}) \}/g)) {
        for (const property of body.matchAll(/([a-z-]+):/g)) assert.ok(["opacity", "transform"].includes(property[1]), property[1]);
      }
    });

    it("every animation and transition of the layer has a reduced-motion override", () => {
      const rules = stylesheetRules(stylesheet);
      const reduced = rules.filter(rule => rule.media.includes("prefers-reduced-motion: reduce"));
      const covered = new Set(reduced.flatMap(rule => rule.prelude.split(/,\s*(?![^(]*\))/).map(selector => selector.trim().replace(/\s+/g, " "))));
      for (const rule of rules.filter(item => !item.media && /(^|;)\s*(transition|animation):/.test(item.body))) {
        for (const selector of rule.prelude.split(/,\s*(?![^(]*\))/).map(item => item.trim().replace(/\s+/g, " "))) {
          assert.ok(covered.has(selector), `reduced motion covers ${selector}`);
        }
      }
    });

    it("every focusable part the layer styles shows a focus ring drawn with the focus tokens", () => {
      const rules = stylesheetRules(stylesheet);
      const focusRules = rules.filter(rule => rule.prelude.includes(":focus-visible"));
      for (const selector of [".orbit-ui-card.is-action", "button.orbit-ui-pane-header", ".orbit-ui-pane-divider", ".orbit-ui-split-divider"]) {
        const rule = focusRules.find(item => item.prelude.includes(selector));
        assert.ok(rule, selector);
        assert.match(rule.body, /var\(--orbit-ui-focus-(color|ring|ring-inset)\)/, selector);
      }
      for (const rule of focusRules) {
        if (/outline:\s*none/.test(rule.body)) assert.match(rule.body, /box-shadow:\s*var\(--orbit-ui-focus-ring/, rule.prelude);
      }
    });

    it("a rule of the layer that overrides a base or lists rule on the same element out-specifies it, and never ties with one", () => {
      const env = setup();
      const declared = body => body.split(";").map(part => part.split(":")[0].trim()).filter(Boolean);
      const clash = (left, right) => left === right || left.startsWith(`${right}-`) || right.startsWith(`${left}-`);
      const others = ["base", "lists"].flatMap(layer => stylesheetRules(env.kitStyles.kitLayerText(layer).replace(/\/\*[\s\S]*?\*\//g, "")).filter(rule => !rule.media));
      assert.ok(others.length > 100);
      let compared = 0;
      for (const rule of stylesheetRules(stylesheet).filter(item => !item.media && !item.prelude.startsWith("@"))) {
        for (const selector of splitTopLevel(rule.prelude, ",")) {
          const mine = subjectOf(selector);
          for (const other of others) {
            for (const otherSelector of splitTopLevel(other.prelude, ",")) {
              const theirs = subjectOf(otherSelector);
              if (!theirs.classes.size || ![...theirs.classes].every(name => mine.classes.has(name)) || theirs.pseudo !== mine.pseudo) continue;
              if (theirs.tag && mine.tag && theirs.tag !== mine.tag) continue;
              if (!declared(rule.body).some(property => declared(other.body).some(otherProperty => clash(property, otherProperty)))) continue;
              compared++;
              const order = compareSpecificity(specificity(selector), specificity(otherSelector));
              assert.notEqual(order, 0, `${selector} ties with ${otherSelector}`);
              const narrower = [...theirs.conditions].some(condition => !mine.conditions.has(condition));
              if (!narrower) assert.ok(order > 0, `${selector} out-specifies ${otherSelector}`);
            }
          }
        }
      }
      assert.ok(compared > 10, `compared ${compared} overrides`);
    });

    it("every class of the layer that sets display is in the final [hidden] rule", () => {
      const rules = stylesheetRules(stylesheet);
      const hiddenRule = rules.filter(rule => !rule.media).at(-1);
      assert.match(hiddenRule.prelude, /\[hidden\]$/);
      for (const rule of rules) {
        const single = /^\.([a-z-]+)$/.exec(rule.prelude);
        if (single && /(^|;)\s*display:\s*(?!none)/.test(rule.body)) assert.ok(hiddenRule.prelude.includes(`.${single[1]}`), single[1]);
      }
    });
  });

});
