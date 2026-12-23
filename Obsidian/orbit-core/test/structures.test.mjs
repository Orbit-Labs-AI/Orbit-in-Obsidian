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
const { memberError } = nodeRequire(path.join(coreRoot, "runtime/error-text.js"));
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
  Object.assign(dom, {
    now: 0, due: new Map(),
    advance(ms) {
      dom.now += ms;
      for (const [id, handler] of [...dom.timers]) if (dom.due.get(id) <= dom.now && dom.timers.delete(id)) handler();
    },
  });
  const win = new FakeTarget(dom);
  Object.assign(win, {
    innerWidth: 1200, innerHeight: 800, closed: false, app: null, ResizeObserver: FakeResizeObserver,
    setTimeout(handler, delay = 0) {
      const id = ++dom.serial;
      dom.timers.set(id, handler);
      dom.due.set(id, dom.now + (Number(delay) || 0));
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
  function setIcon(element, name) {
    const svg = element.ownerDocument.createElementNS(SVG_NAMESPACE, "svg");
    svg.setAttribute("data-icon", name);
    element.replaceChildren(svg);
  }
  return { Component, Scope, Modal, setIcon, Platform: { isMobile: false, isMacOS: true } };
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
  const state = { dom: null, components: [], busyRuns: [], notices: [] };
  const host = Object.assign(createHost(state), { Notice: class { constructor(text) { state.notices.push(text); } } });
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
  return { ...kit, dom, doc: dom.doc, win: dom.win, s: kit.structures, notices: () => kit.state.notices };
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
  it("each helper asks for the structures layer of its own document", () => {
    const first = setup();
    const firstLayers = ["tokens", "base", "loading", "overlay", "controls"];
    first.s.props(first.doc.body, [{ label: "One", value: "1" }]);
    assert.deepEqual(kitLayers(first.doc), [...firstLayers, "structures"]);
    const popout = createDom();
    first.state.dom = popout;
    first.s.meta(popout.doc.body, ["Two"]);
    assert.deepEqual(kitLayers(popout.doc), [...firstLayers, "structures"]);
    assert.ok(popout.doc.head.children.find(node => node.getAttribute("data-orbit-kit") === "structures").textContent.includes(".orbit-ui-dialog-title"));
  });

  it("builders read no layout while they draw", () => {
    const env = setup();
    const app = { loadLocalStorage: () => null, saveLocalStorage() {} };
    env.dom.resetReads();
    const body = env.doc.body;
    env.s.dialog(app, { title: "Dialog", hero: "Lead", cancel: true, primary: { label: "Save", run() {} } }).open();
    env.s.props(body, [{ label: "State", value: "Open", action: { icon: "copy", label: "Copy", onClick() {} } }]);
    env.s.disclosure(body, { title: "More", open: true, build: slot => slot.append("built") });
    env.s.meta(body, ["one", "two"]);
    assert.equal(env.dom.reads, 0, env.dom.readLog.join(", "));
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
      const made = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => { calls++; return fail ? Promise.reject(memberError("磁盘已满，没有保存。")) : new Promise(resolve => { release = resolve; }); } } }).open();
      made.primary.click();
      await settle();
      assert.equal(calls, 1);
      assert.equal(made.status.el.textContent, "磁盘已满，没有保存。");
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

    it("a failed primary action never shows a system message: the member reads a plain sentence with its code, and diagnostics get the message", async () => {
      const env = setup(), records = [];
      env.win.app = { orbitDiagnostics: { push: record => records.push(record) } };
      const message = "EACCES: permission denied, open '/Users/a/Vault/projects.json'";
      const failure = Object.assign(new Error(message), { errno: -13, syscall: "open", code: "EACCES" });
      const made = env.s.dialog({}, { title: "T", primary: { label: "Save", action: "save", run: () => Promise.reject(failure) } }).open();
      made.primary.click();
      await settle();
      assert.equal(made.status.el.textContent, "没有完成（EACCES）。详细信息已记入 Orbit 诊断。");
      assert.equal(made.status.el.dataset.tone, "error");
      assert.deepEqual(records.map(record => [record.level, record.event, record.data.action, record.data.error.message]), [["error", "dialog.action-failed", "save", message]]);
      const plain = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => { throw new TypeError("x is not a function"); } } }).open();
      plain.primary.click();
      await settle();
      assert.equal(plain.status.el.textContent, "没有完成。详细信息已记入 Orbit 诊断。");
      assert.equal(records.length, 2);
    });

    it("a wrapped system error goes to diagnostics, never into the translated dialog text", async () => {
      for (const language of ["en", "zh-CN"]) {
        const env = setup(), records = [];
        env.i18n.configureI18n({ language });
        env.win.app = { orbitDiagnostics: { push: record => records.push(record) } };
        const raw = "EACCES: permission denied, open '/home/reader/客户/plan.md'";
        const wrapped = new Error("Publishing failed: " + raw, { cause: new Error(raw) });
        const made = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => { throw wrapped; } } }).open();
        made.primary.click();
        await settle();
        assert.doesNotMatch(made.status.el.textContent, /客户|EACCES|permission denied/);
        assert.match(made.status.el.textContent, language === "en" ? /diagnostics/ : /诊断/);
        assert.deepEqual(records.map(record => record.data.error.message), [raw]);
        made.close();
      }
    });

    it("a primary action that takes long is still working, not failed: the dialog says so, takes no second press and closes when it is done", async () => {
      const env = setup();
      let calls = 0, finish = null;
      const made = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => { calls += 1; return new Promise(resolve => { finish = resolve; }); } } }).open();
      made.primary.click();
      env.dom.advance(15000);
      await settle();
      assert.equal(made.status.el.textContent, "仍在处理，完成后这个窗口会自动关闭。");
      assert.equal(made.status.el.dataset.tone, "info");
      made.primary.click();
      await settle();
      assert.equal(calls, 1);
      finish(true);
      await settle();
      assert.equal(made.modal.isOpen, false);
      const kept = env.s.dialog({}, { title: "T", primary: { label: "Next", run: () => new Promise(resolve => { finish = resolve; }) } }).open();
      kept.primary.click();
      env.dom.advance(15000);
      finish(false);
      await settle();
      assert.deepEqual([kept.modal.isOpen, kept.status.el.textContent], [true, ""], "a dialog that stays open does not go on saying that it works");
    });

    it("a write that fails after its dialog was closed, or in a dialog without a status line, still tells the member in a notice", async () => {
      const env = setup();
      let refuse = null;
      const closed = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => new Promise((resolve, reject) => { refuse = reject; }) } }).open();
      closed.primary.click();
      closed.close();
      refuse(memberError("没有保存：文件正在同步。"));
      await settle();
      const bare = env.s.dialog({}, { title: "T", status: false, primary: { label: "Save", run: () => Promise.reject(memberError("没有绑定。")) } }).open();
      bare.primary.click();
      await settle();
      assert.deepEqual(env.notices(), ["没有保存：文件正在同步。", "没有绑定。"]);
      assert.equal(bare.modal.isOpen, true);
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
      const failing = env.s.dialog({}, { title: "T", primary: { label: "Save", run: () => { throw memberError("空间不足。"); } } }).open();
      failing.primary.click();
      await settle();
      assert.equal(failing.modal.isOpen, true);
      assert.ok(failing.status.el.textContent.includes("空间不足。"));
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

  describe("props", () => {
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

  describe("strings and the stylesheet", () => {
    it("the module's strings come from its own catalog in Simplified Chinese", () => {
      const env = setup();
      assert.equal(env.i18n.t("Cancel"), catalog.Cancel);
      for (const [key, value] of Object.entries(catalog)) {
        assert.equal(typeof value, "string", key);
        assert.notEqual(value, key, `${key} is translated`);
        assert.ok(/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/.test(value), `${key} is written in Chinese`);
        assert.deepEqual(value.match(/\{[a-z]+\}/gi) || [], key.match(/\{[a-z]+\}/gi) || [], `${key} keeps its placeholders`);
      }
      assert.ok(env.i18n.hasTranslation("Still working. This window closes when it is done."));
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

    it("the structures layer overrides no property of the base or lists layer on the same element", () => {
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
      assert.equal(compared, 0, "the remaining builders need no overrides");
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
