import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describeDocument, describeElement, describeWindow, printsAs } from "../../../orbit-testkit/print.mjs";

const nodeRequire = createRequire(import.meta.url);
const NATIVE_FOCUS_TAGS = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA"]);
const DEFAULT_WIDTH_PX = 320;
const selectorCache = new Map();

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === "\"" || char === "'") quote = char;
    else if (char === "[" || char === "(") depth += 1;
    else if (char === "]" || char === ")") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

function parseCompound(text) {
  const compound = { tag: null, id: null, classes: [], attributes: [], negations: [], scope: false, focusWithin: false };
  let rest = text;
  const tagMatch = rest.match(/^([a-zA-Z][\w-]*|\*)/);
  if (tagMatch) {
    if (tagMatch[1] !== "*") compound.tag = tagMatch[1].toUpperCase();
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length) {
    let match = rest.match(/^\.([\w-]+)/);
    if (match) {
      compound.classes.push(match[1]);
      rest = rest.slice(match[0].length);
      continue;
    }
    match = rest.match(/^#([\w-]+)/);
    if (match) {
      compound.id = match[1];
      rest = rest.slice(match[0].length);
      continue;
    }
    match = rest.match(/^\[\s*([\w-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))(?:\s+([iIsS]))?)?\s*\]/);
    if (match) {
      compound.attributes.push({ name: match[1].toLowerCase(), value: match[2] ?? match[3] ?? match[4] ?? null, fold: match[5]?.toLowerCase() === "i" });
      rest = rest.slice(match[0].length);
      continue;
    }
    match = rest.match(/^:not\(([^()]*)\)/);
    if (match) {
      compound.negations.push(parseSelector(match[1]));
      rest = rest.slice(match[0].length);
      continue;
    }
    match = rest.match(/^:scope(?![\w-])/);
    if (match) {
      compound.scope = true;
      rest = rest.slice(match[0].length);
      continue;
    }
    match = rest.match(/^:focus-within(?![\w-])/);
    if (match) {
      compound.focusWithin = true;
      rest = rest.slice(match[0].length);
      continue;
    }
    throw new Error(`Unsupported selector part: ${rest}`);
  }
  return compound;
}

function parseComplex(text) {
  const steps = [];
  let combinator = null;
  let buffer = "";
  let depth = 0;
  let quote = "";
  const flush = () => {
    if (!buffer) return;
    steps.push({ combinator, compound: parseCompound(buffer) });
    buffer = "";
    combinator = " ";
  };
  for (const char of text) {
    if (quote) {
      buffer += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === "\"" || char === "'") quote = char;
    if (char === "[" || char === "(") depth += 1;
    if (char === "]" || char === ")") depth -= 1;
    if (depth === 0 && (char === " " || char === ">")) {
      flush();
      if (char === ">") combinator = ">";
      continue;
    }
    buffer += char;
  }
  flush();
  return steps;
}

function parseSelector(selector) {
  const text = String(selector);
  if (!selectorCache.has(text)) selectorCache.set(text, splitTopLevel(text, ",").map(parseComplex));
  return selectorCache.get(text);
}

function holdsFocus(element) {
  const doc = element.ownerDocument;
  const active = doc?.activeElement;
  return Boolean(active && active !== doc.body && element.contains(active));
}

function matchesCompound(element, compound, scope) {
  if (compound.scope && element !== scope) return false;
  if (compound.focusWithin && !holdsFocus(element)) return false;
  if (compound.tag && element.tagName !== compound.tag) return false;
  if (compound.id !== null && element.getAttribute("id") !== compound.id) return false;
  for (const name of compound.classes) if (!element.classList.contains(name)) return false;
  for (const { name, value, fold } of compound.attributes) {
    if (!element.hasAttribute(name)) return false;
    if (value === null) continue;
    const actual = element.getAttribute(name);
    if (fold ? actual.toLowerCase() !== value.toLowerCase() : actual !== value) return false;
  }
  for (const negation of compound.negations) if (matchesSelector(element, negation, scope)) return false;
  return true;
}

function matchesComplex(element, steps, scope) {
  let index = steps.length - 1;
  if (!matchesCompound(element, steps[index].compound, scope)) return false;
  let current = element;
  while (index > 0) {
    const combinator = steps[index].combinator;
    index -= 1;
    const wanted = steps[index].compound;
    if (combinator === ">") {
      current = current.parentNode;
      if (!current || current.nodeType !== 1 || !matchesCompound(current, wanted, scope)) return false;
      continue;
    }
    current = current.parentNode;
    while (current && current.nodeType === 1 && !matchesCompound(current, wanted, scope)) current = current.parentNode;
    if (!current || current.nodeType !== 1) return false;
  }
  return true;
}

function matchesSelector(element, groups, scope = element) {
  return groups.some(steps => matchesComplex(element, steps, scope));
}

function dataAttributeName(property) {
  return `data-${String(property).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
}

function dataPropertyName(attribute) {
  return attribute.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function parsePx(value) {
  const match = /^(-?\d+(?:\.\d+)?)px$/.exec(String(value ?? "").trim());
  return match ? Number(match[1]) : null;
}

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = init.cancelable !== false;
    this.defaultPrevented = false;
    this.target = null;
    this.currentTarget = null;
    this.relatedTarget = init.relatedTarget ?? null;
    this.key = init.key;
    this.altKey = Boolean(init.altKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.shiftKey = Boolean(init.shiftKey);
    this.isComposing = Boolean(init.isComposing);
    this.propagationStopped = false;
    this.immediateStopped = false;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
  stopImmediatePropagation() {
    this.propagationStopped = true;
    this.immediateStopped = true;
  }
}

class FakeEventTarget {
  constructor(env) {
    this.env = env;
    this.registered = new Map();
    env.targets.add(this);
  }
  addEventListener(type, listener, options) {
    if (typeof listener !== "function" && typeof listener?.handleEvent !== "function") return;
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const once = typeof options === "object" && options !== null && Boolean(options.once);
    const list = this.registered.get(type) || [];
    if (list.some(entry => entry.listener === listener && entry.capture === capture)) return;
    list.push({ listener, capture, once });
    this.registered.set(type, list);
  }
  removeEventListener(type, listener, options) {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const list = this.registered.get(type);
    if (!list) return;
    const index = list.findIndex(entry => entry.listener === listener && entry.capture === capture);
    if (index >= 0) list.splice(index, 1);
    if (!list.length) this.registered.delete(type);
  }
  listenerCount() {
    let count = 0;
    for (const list of this.registered.values()) count += list.length;
    return count;
  }
  invoke(event, phase) {
    const list = this.registered.get(event.type);
    if (!list) return;
    for (const entry of [...list]) {
      if (event.immediateStopped) return;
      if (phase === "capture" && !entry.capture) continue;
      if (phase === "bubble" && entry.capture) continue;
      if (entry.once) this.removeEventListener(event.type, entry.listener, { capture: entry.capture });
      event.currentTarget = this;
      try {
        if (typeof entry.listener === "function") entry.listener.call(this, event);
        else entry.listener.handleEvent(event);
      } catch (error) {
        this.env.errors.push(error);
      }
    }
  }
  propagationParent() {
    return null;
  }
  dispatchEvent(event) {
    event.target = this;
    const ancestors = [];
    for (let node = this.propagationParent(); node; node = node.propagationParent()) ancestors.push(node);
    for (const node of [...ancestors].reverse()) {
      if (event.propagationStopped) break;
      node.invoke(event, "capture");
    }
    if (!event.propagationStopped) {
      this.invoke(event, "capture");
      this.invoke(event, "bubble");
    }
    if (event.bubbles) {
      for (const node of ancestors) {
        if (event.propagationStopped) break;
        node.invoke(event, "bubble");
      }
    }
    return !event.defaultPrevented;
  }
}

class FakeText {
  constructor(env, doc, text) {
    this.env = env;
    this.nodeType = 3;
    this.ownerDocument = doc;
    this.parentNode = null;
    this.data = String(text);
  }
  get textContent() {
    return this.data;
  }
  set textContent(value) {
    this.data = String(value ?? "");
    this.env.touch();
  }
  get nextSibling() {
    return siblingOf(this, 1);
  }
  get previousSibling() {
    return siblingOf(this, -1);
  }
  get isConnected() {
    return rootOf(this) === this.ownerDocument;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  contains(node) {
    return node === this;
  }
  propagationParent() {
    return this.parentNode;
  }
}

function siblingOf(node, step) {
  const parent = node.parentNode;
  if (!parent) return null;
  const index = parent.childNodes.indexOf(node);
  return parent.childNodes[index + step] || null;
}

function elementSiblingOf(node, step) {
  let current = siblingOf(node, step);
  while (current && current.nodeType !== 1) current = siblingOf(current, step);
  return current;
}

function rootOf(node) {
  let current = node;
  while (current.parentNode) current = current.parentNode;
  return current;
}

function makeStyle(env) {
  const values = new Map();
  const target = {
    setProperty(name, value) {
      values.set(name, String(value));
      env.touch();
    },
    getPropertyValue(name) {
      return values.get(name) ?? "";
    },
    removeProperty(name) {
      values.delete(name);
      env.touch();
    },
  };
  return new Proxy(target, {
    get(object, property) {
      if (property in object) return object[property];
      return values.get(String(property)) ?? "";
    },
    set(object, property, value) {
      values.set(String(property), String(value ?? ""));
      env.touch();
      return true;
    },
  });
}

class FakeElement extends FakeEventTarget {
  constructor(env, doc, tagName, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(env);
    this.nodeType = 1;
    this.ownerDocument = doc;
    this.tagName = String(tagName).toUpperCase();
    this.localName = String(tagName).toLowerCase();
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this.parentNode = null;
    this.childNodes = [];
    this.attributeMap = new Map();
    this.style = makeStyle(env);
    this.layoutHeight = null;
    this.viewportHeight = null;
    this.layoutWidth = null;
    this.scrollOffset = 0;
    this.unfocusable = false;
    const element = this;
    this.dataset = new Proxy({}, {
      get(_, property) {
        if (typeof property !== "string") return undefined;
        const value = element.getAttribute(dataAttributeName(property));
        return value === null ? undefined : value;
      },
      set(_, property, value) {
        element.setAttribute(dataAttributeName(property), value);
        return true;
      },
      deleteProperty(_, property) {
        element.removeAttribute(dataAttributeName(property));
        return true;
      },
      has(_, property) {
        return element.hasAttribute(dataAttributeName(property));
      },
      ownKeys() {
        return [...element.attributeMap.keys()].filter(name => name.startsWith("data-")).map(dataPropertyName);
      },
      getOwnPropertyDescriptor(_, property) {
        const value = element.getAttribute(dataAttributeName(property));
        return value === null ? undefined : { value, enumerable: true, configurable: true, writable: true };
      },
    });
    this.classList = {
      contains: name => element.className.split(/\s+/).includes(name),
      add: (...names) => {
        const set = new Set(element.className.split(/\s+/).filter(Boolean));
        for (const name of names) set.add(name);
        element.className = [...set].join(" ");
      },
      remove: (...names) => {
        const set = new Set(element.className.split(/\s+/).filter(Boolean));
        for (const name of names) set.delete(name);
        element.className = [...set].join(" ");
      },
      toggle: (name, force) => {
        const on = force === undefined ? !element.classList.contains(name) : Boolean(force);
        if (on) element.classList.add(name);
        else element.classList.remove(name);
        return on;
      },
    };
    if (env.options.moveBefore) this.moveBefore = (node, reference) => env.moveBefore(this, node, reference);
  }
  get id() {
    return this.getAttribute("id") ?? "";
  }
  set id(value) {
    this.setAttribute("id", value);
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value) {
    this.setAttribute("class", value);
  }
  get hidden() {
    return this.hasAttribute("hidden");
  }
  set hidden(value) {
    if (value) this.setAttribute("hidden", "");
    else this.removeAttribute("hidden");
  }
  get inert() {
    return this.hasAttribute("inert");
  }
  set inert(value) {
    if (value) this.setAttribute("inert", "");
    else this.removeAttribute("inert");
  }
  get disabled() {
    return this.hasAttribute("disabled");
  }
  set disabled(value) {
    if (value) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
  }
  get tabIndex() {
    const value = this.getAttribute("tabindex");
    if (value !== null && /^-?\d+$/.test(value)) return Number(value);
    return NATIVE_FOCUS_TAGS.has(this.tagName) || (this.tagName === "A" && this.hasAttribute("href")) ? 0 : -1;
  }
  set tabIndex(value) {
    this.setAttribute("tabindex", String(Math.trunc(Number(value) || 0)));
  }
  get children() {
    return this.childNodes.filter(node => node.nodeType === 1);
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] || null;
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get lastElementChild() {
    const children = this.children;
    return children[children.length - 1] || null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get nextSibling() {
    return siblingOf(this, 1);
  }
  get previousSibling() {
    return siblingOf(this, -1);
  }
  get nextElementSibling() {
    return elementSiblingOf(this, 1);
  }
  get previousElementSibling() {
    return elementSiblingOf(this, -1);
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get isConnected() {
    return rootOf(this) === this.ownerDocument;
  }
  get textContent() {
    return this.childNodes.map(node => node.textContent).join("");
  }
  set textContent(value) {
    this.replaceChildren();
    const text = String(value ?? "");
    if (text) this.appendChild(this.ownerDocument.createTextNode(text));
  }
  getAttribute(name) {
    const value = this.attributeMap.get(String(name).toLowerCase());
    return value === undefined ? null : value;
  }
  setAttribute(name, value) {
    const attributeName = String(name).toLowerCase();
    this.attributeMap.set(attributeName, String(value));
    this.env.touch();
    this.env.recordAttribute?.(this, attributeName);
  }
  removeAttribute(name) {
    const attributeName = String(name).toLowerCase();
    if (!this.attributeMap.delete(attributeName)) return;
    this.env.touch();
    this.env.recordAttribute?.(this, attributeName);
  }
  hasAttribute(name) {
    return this.attributeMap.has(String(name).toLowerCase());
  }
  toggleAttribute(name, force) {
    const on = force === undefined ? !this.hasAttribute(name) : Boolean(force);
    if (on) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return on;
  }
  getRootNode() {
    return rootOf(this);
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  matches(selector) {
    return matchesSelector(this, parseSelector(selector));
  }
  closest(selector) {
    const groups = parseSelector(selector);
    for (let current = this; current && current.nodeType === 1; current = current.parentNode) {
      if (matchesSelector(current, groups, this)) return current;
    }
    return null;
  }
  querySelectorAll(selector) {
    const groups = parseSelector(selector);
    const found = [];
    const walk = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (matchesSelector(child, groups, this)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  appendChild(node) {
    return this.insertBefore(node, null);
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(typeof node === "string" ? this.ownerDocument.createTextNode(node) : node);
  }
  insertBefore(node, reference) {
    return this.env.insert(this, node, reference ?? null);
  }
  removeChild(node) {
    if (node.parentNode !== this) throw new Error("NotFoundError: the node is not a child of this element");
    this.env.detach(node, false);
    return node;
  }
  replaceChild(fresh, old) {
    if (old.parentNode !== this) throw new Error("NotFoundError: the node is not a child of this element");
    this.insertBefore(fresh, old);
    this.removeChild(old);
    return old;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) this.env.detach(child, false);
    this.append(...nodes);
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  propagationParent() {
    return this.parentNode;
  }
  focus(options) {
    this.env.focusElement(this, options);
  }
  blur() {
    if (this.ownerDocument.activeElement === this) this.env.blurElement(this, null);
  }
  heightPx() {
    if (this.hidden) return 0;
    const styled = parsePx(this.style.height);
    if (styled !== null) return styled;
    if (this.layoutHeight !== null) return this.layoutHeight;
    return this.contentHeightPx();
  }
  contentHeightPx() {
    let total = 0;
    for (const child of this.childNodes) if (child.nodeType === 1) total += child.heightPx();
    return total;
  }
  viewportPx() {
    return this.viewportHeight ?? this.heightPx();
  }
  topPx() {
    const parent = this.parentNode;
    if (!parent || parent.nodeType !== 1) return 0;
    let top = parent.topPx() - parent.scrollOffset;
    for (const sibling of parent.childNodes) {
      if (sibling === this) break;
      if (sibling.nodeType === 1) top += sibling.heightPx();
    }
    return top;
  }
  maxScrollPx() {
    return Math.max(0, this.contentHeightPx() - this.viewportPx());
  }
  getBoundingClientRect() {
    this.env.readLayout();
    const top = this.topPx();
    const height = this.heightPx();
    const width = this.layoutWidth ?? DEFAULT_WIDTH_PX;
    return { top, bottom: top + height, left: 0, right: width, width, height, x: 0, y: top };
  }
  getClientRects() {
    this.env.readLayout();
    return this.isConnected && !this.hidden ? [this.getBoundingClientRectQuiet()] : [];
  }
  getBoundingClientRectQuiet() {
    const top = this.topPx();
    const height = this.heightPx();
    const width = this.layoutWidth ?? DEFAULT_WIDTH_PX;
    return { top, bottom: top + height, left: 0, right: width, width, height, x: 0, y: top };
  }
  get offsetHeight() {
    this.env.readLayout();
    return this.heightPx();
  }
  get offsetWidth() {
    this.env.readLayout();
    return this.layoutWidth ?? DEFAULT_WIDTH_PX;
  }
  get offsetTop() {
    this.env.readLayout();
    return this.topPx() - (this.parentNode?.nodeType === 1 ? this.parentNode.topPx() : 0);
  }
  get offsetLeft() {
    this.env.readLayout();
    return 0;
  }
  get clientHeight() {
    this.env.readLayout();
    return this.viewportPx();
  }
  get clientWidth() {
    this.env.readLayout();
    return this.layoutWidth ?? DEFAULT_WIDTH_PX;
  }
  get clientTop() {
    this.env.readLayout();
    return 0;
  }
  get clientLeft() {
    this.env.readLayout();
    return 0;
  }
  get scrollHeight() {
    this.env.readLayout();
    return Math.max(this.contentHeightPx(), this.viewportPx());
  }
  get scrollWidth() {
    this.env.readLayout();
    return this.layoutWidth ?? DEFAULT_WIDTH_PX;
  }
  get scrollLeft() {
    this.env.readLayout();
    return 0;
  }
  get scrollTop() {
    this.env.readLayout();
    return this.scrollOffset;
  }
  set scrollTop(value) {
    this.env.readLayout();
    this.env.scrollElement(this, Number(value) || 0);
  }
}
printsAs(FakeElement, describeElement);
printsAs(FakeText, describeElement);

class FakeDocument extends FakeEventTarget {
  constructor(env) {
    super(env);
    this.nodeType = 9;
    this.parentNode = null;
    this.childNodes = [];
    this.defaultView = null;
    this.activeElement = null;
    this.hidden = false;
  }
  get visibilityState() {
    return this.hidden ? "hidden" : "visible";
  }
  createElement(tag) {
    this.env.counts.created += 1;
    return new FakeElement(this.env, this, tag);
  }
  createElementNS(namespaceURI, tag) {
    this.env.counts.created += 1;
    return new FakeElement(this.env, this, tag, namespaceURI);
  }
  createTextNode(text) {
    this.env.counts.createdText += 1;
    return new FakeText(this.env, this, text);
  }
  createDocumentFragment() {
    const fragment = new FakeElement(this.env, this, "#document-fragment");
    fragment.nodeType = 11;
    fragment.nodeName = "#document-fragment";
    return fragment;
  }
  getElementById(id) {
    return this.documentElement.querySelector(`#${id}`);
  }
  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }
  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }
  contains(node) {
    return node === this || this.documentElement.contains(node);
  }
  getRootNode() {
    return this;
  }
  propagationParent() {
    return this.defaultView;
  }
}
printsAs(FakeDocument, describeDocument);

class FakeWindowTarget extends FakeEventTarget {
  propagationParent() {
    return null;
  }
}
printsAs(FakeWindowTarget, describeWindow);

export function renderEnv(options = {}) {
  const settings = {
    hidden: false,
    frames: true,
    idle: true,
    channel: true,
    yieldApi: false,
    moveBefore: false,
    blurOnRemove: false,
    observers: true,
    ...options,
  };
  const counts = {
    created: 0, createdText: 0, inserted: 0, moved: 0, removed: 0,
    layoutReads: 0, layoutReadsOutsideFrame: 0, forcedLayouts: 0, thrash: 0, focusCalls: 0,
  };
  const state = { now: 0, serial: 0, dirty: false, inFrame: false, wroteInFrame: false };
  const frameQueue = new Map();
  const timers = new Map();
  const idleQueue = new Map();
  const taskQueue = [];
  const ports = new Set();
  const liveObservers = new Set();
  const scrollQueue = new Set();
  const resizeQueue = new Map();
  const env = { options: settings, counts, errors: [], targets: new Set() };

  env.touch = () => {
    state.dirty = true;
    if (state.inFrame) state.wroteInFrame = true;
  };
  env.readLayout = () => {
    counts.layoutReads += 1;
    if (!state.inFrame) counts.layoutReadsOutsideFrame += 1;
    if (state.inFrame && state.wroteInFrame) counts.thrash += 1;
    if (state.dirty) {
      counts.forcedLayouts += 1;
      state.dirty = false;
    }
  };

  const record = (target, change) => {
    for (const observer of liveObservers) {
      if (observer.kind === "mutation") observer.notice(target, change);
    }
  };
  env.recordAttribute = (target, attributeName) => {
    for (const observer of liveObservers) {
      if (observer.kind === "mutation") observer.noticeAttribute(target, attributeName);
    }
  };

  const loseFocus = node => {
    const doc = node.ownerDocument;
    const active = doc?.activeElement;
    if (!active || active === doc.body || !(active === node || node.contains(active))) return;
    if (settings.blurOnRemove) env.blurElement(active, null);
    else doc.activeElement = doc.body;
  };

  env.detach = (node, moving) => {
    const parent = node.parentNode;
    if (!parent) return;
    loseFocus(node);
    const index = parent.childNodes.indexOf(node);
    parent.childNodes.splice(index, 1);
    node.parentNode = null;
    if (!moving) counts.removed += 1;
    env.touch();
    record(parent, { removedNodes: [node] });
  };

  env.insert = (parent, node, reference) => {
    if (reference && reference.parentNode !== parent) throw new Error("NotFoundError: the reference is not a child");
    if (node === reference) return node;
    if (node.nodeType === 11) {
      const children = node.childNodes.splice(0);
      for (const child of children) {
        child.parentNode = null;
        env.insert(parent, child, reference);
      }
      return node;
    }
    if (node.nodeType === 1 && node.contains(parent)) throw new Error("HierarchyRequestError: the node contains the parent");
    if (node.parentNode) {
      counts.moved += 1;
      env.detach(node, true);
    } else counts.inserted += 1;
    const index = reference ? parent.childNodes.indexOf(reference) : parent.childNodes.length;
    parent.childNodes.splice(index, 0, node);
    node.parentNode = parent;
    env.touch();
    record(parent, { addedNodes: [node] });
    return node;
  };

  env.moveBefore = (parent, node, reference) => {
    if (!parent.isConnected || !node.isConnected || node.ownerDocument !== parent.ownerDocument) {
      throw new Error("HierarchyRequestError: moveBefore needs connected nodes of one document");
    }
    if (reference && reference.parentNode !== parent) throw new Error("NotFoundError: the reference is not a child");
    if (node === reference) return;
    counts.moved += 1;
    const old = node.parentNode;
    old.childNodes.splice(old.childNodes.indexOf(node), 1);
    node.parentNode = null;
    record(old, { removedNodes: [node] });
    const index = reference ? parent.childNodes.indexOf(reference) : parent.childNodes.length;
    parent.childNodes.splice(index, 0, node);
    node.parentNode = parent;
    env.touch();
    record(parent, { addedNodes: [node] });
  };

  const focusable = element => {
    if (element.unfocusable || !element.isConnected || element.disabled) return false;
    for (let node = element; node && node.nodeType === 1; node = node.parentNode) {
      if (node.hidden || node.inert) return false;
    }
    return element.hasAttribute("tabindex") || NATIVE_FOCUS_TAGS.has(element.tagName) || (element.tagName === "A" && element.hasAttribute("href"));
  };

  env.blurElement = (element, next) => {
    const doc = element.ownerDocument;
    doc.activeElement = doc.body;
    element.dispatchEvent(new FakeEvent("focusout", { bubbles: true, relatedTarget: next }));
    element.dispatchEvent(new FakeEvent("blur", { relatedTarget: next }));
  };

  env.focusElement = element => {
    counts.focusCalls += 1;
    if (!focusable(element)) return;
    const doc = element.ownerDocument;
    const previous = doc.activeElement;
    if (previous === element) return;
    if (previous && previous !== doc.body && previous.isConnected) env.blurElement(previous, element);
    doc.activeElement = element;
    const related = previous && previous !== doc.body ? previous : null;
    element.dispatchEvent(new FakeEvent("focusin", { bubbles: true, relatedTarget: related }));
    element.dispatchEvent(new FakeEvent("focus", { relatedTarget: related }));
  };

  env.scrollElement = (element, value) => {
    const next = Math.max(0, Math.min(value, element.maxScrollPx()));
    if (next === element.scrollOffset) return;
    element.scrollOffset = next;
    env.touch();
    scrollQueue.add(element);
  };

  const win = new FakeWindowTarget(env);
  const doc = new FakeDocument(env);
  doc.defaultView = win;
  doc.hidden = Boolean(settings.hidden);
  win.document = doc;
  doc.documentElement = new FakeElement(env, doc, "html");
  doc.documentElement.parentNode = doc;
  doc.childNodes = [doc.documentElement];
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.activeElement = doc.body;
  counts.created = 0;
  counts.inserted = 0;

  win.performance = { now: () => state.now };
  win.setTimeout = (fn, ms = 0) => {
    state.serial += 1;
    timers.set(state.serial, { fn, at: state.now + Math.max(0, Number(ms) || 0), serial: state.serial });
    return state.serial;
  };
  win.clearTimeout = id => {
    timers.delete(id);
  };
  if (settings.frames) {
    win.requestAnimationFrame = fn => {
      state.serial += 1;
      frameQueue.set(state.serial, fn);
      return state.serial;
    };
    win.cancelAnimationFrame = id => {
      frameQueue.delete(id);
    };
  }
  if (settings.idle) {
    win.requestIdleCallback = (fn, { timeout } = {}) => {
      state.serial += 1;
      const id = state.serial;
      const entry = { fn, timer: null };
      if (Number.isFinite(timeout)) {
        entry.timer = win.setTimeout(() => {
          if (!idleQueue.has(id)) return;
          idleQueue.delete(id);
          fn({ didTimeout: true, timeRemaining: () => 0 });
        }, timeout);
      }
      idleQueue.set(id, entry);
      return id;
    };
    win.cancelIdleCallback = id => {
      const entry = idleQueue.get(id);
      if (!entry) return;
      if (entry.timer !== null) win.clearTimeout(entry.timer);
      idleQueue.delete(id);
    };
  }
  if (settings.channel) {
    win.MessageChannel = class {
      constructor() {
        const first = { onmessage: null, closed: false, peer: null };
        const second = { onmessage: null, closed: false, peer: null };
        for (const [port, peer] of [[first, second], [second, first]]) {
          port.peer = peer;
          port.postMessage = data => {
            if (port.closed) return;
            taskQueue.push(() => {
              if (!peer.closed && typeof peer.onmessage === "function") peer.onmessage({ data });
            });
          };
          port.close = () => {
            port.closed = true;
          };
          ports.add(port);
        }
        this.port1 = first;
        this.port2 = second;
      }
    };
  }
  if (settings.yieldApi) {
    win.scheduler = { yield: () => new Promise(resolve => taskQueue.push(resolve)) };
  }
  win.getComputedStyle = element => {
    env.readLayout();
    return { display: element.hidden ? "none" : "block", getPropertyValue: () => "" };
  };
  win.reportError = error => {
    env.errors.push(error);
  };
  win.CSS = { escape: value => String(value).replace(/["\\]/g, "\\$&") };

  if (settings.observers) {
    win.ResizeObserver = class {
      constructor(callback) {
        this.kind = "resize";
        this.callback = callback;
        this.watched = new Set();
      }
      observe(target) {
        this.watched.add(target);
        liveObservers.add(this);
        if (!resizeQueue.has(this)) resizeQueue.set(this, new Set());
        resizeQueue.get(this).add(target);
      }
      unobserve(target) {
        this.watched.delete(target);
        resizeQueue.get(this)?.delete(target);
        if (!this.watched.size) liveObservers.delete(this);
      }
      disconnect() {
        this.watched.clear();
        resizeQueue.delete(this);
        liveObservers.delete(this);
      }
    };
    win.IntersectionObserver = class {
      constructor(callback, init = {}) {
        this.kind = "intersection";
        this.callback = callback;
        this.init = init;
        this.watched = new Set();
      }
      observe(target) {
        this.watched.add(target);
        liveObservers.add(this);
        taskQueue.push(() => {
          if (!this.watched.has(target)) return;
          this.callback([{ target, isIntersecting: target.intersecting === true }], this);
        });
      }
      unobserve(target) {
        this.watched.delete(target);
        if (!this.watched.size) liveObservers.delete(this);
      }
      disconnect() {
        this.watched.clear();
        liveObservers.delete(this);
      }
    };
    win.MutationObserver = class {
      constructor(callback) {
        this.kind = "mutation";
        this.callback = callback;
        this.watched = [];
        this.records = [];
        this.scheduled = false;
      }
      observe(target, init = {}) {
        const attributeFilter = Array.isArray(init.attributeFilter) ? init.attributeFilter.map(name => String(name).toLowerCase()) : null;
        this.watched.push({ target, subtree: Boolean(init.subtree), childList: Boolean(init.childList), attributes: Boolean(init.attributes || attributeFilter), attributeFilter });
        liveObservers.add(this);
      }
      noticeAttribute(target, attributeName) {
        const seen = this.watched.some(entry => entry.attributes
          && (!entry.attributeFilter || entry.attributeFilter.includes(attributeName))
          && (entry.target === target || (entry.subtree && entry.target.contains(target))));
        if (!seen) return;
        this.deliver({ type: "attributes", target, attributeName, addedNodes: [], removedNodes: [] });
      }
      notice(target, change) {
        const seen = this.watched.some(entry => entry.childList && (entry.target === target || (entry.subtree && entry.target.contains(target))));
        if (!seen) return;
        this.deliver({ type: "childList", target, addedNodes: change.addedNodes || [], removedNodes: change.removedNodes || [] });
      }
      deliver(mutation) {
        this.records.push(mutation);
        if (this.scheduled) return;
        this.scheduled = true;
        queueMicrotask(() => {
          this.scheduled = false;
          if (!liveObservers.has(this) || !this.records.length) return;
          const delivered = this.records.splice(0);
          try {
            this.callback(delivered, this);
          } catch (error) {
            env.errors.push(error);
          }
        });
      }
      takeRecords() {
        return this.records.splice(0);
      }
      disconnect() {
        this.watched = [];
        this.records = [];
        liveObservers.delete(this);
      }
    };
  }

  const runTimersUntil = target => {
    for (;;) {
      let next = null;
      for (const [id, timer] of timers) {
        if (timer.at <= target && (!next || timer.at < next.timer.at || (timer.at === next.timer.at && timer.serial < next.timer.serial))) next = { id, timer };
      }
      if (!next) break;
      timers.delete(next.id);
      state.now = Math.max(state.now, next.timer.at);
      next.timer.fn();
    }
    state.now = Math.max(state.now, target);
  };

  Object.assign(env, {
    win,
    doc,
    get now() {
      return state.now;
    },
    spend(ms) {
      state.now += ms;
    },
    advance(ms) {
      runTimersUntil(state.now + ms);
    },
    frame() {
      for (const element of [...scrollQueue]) {
        scrollQueue.delete(element);
        element.dispatchEvent(new FakeEvent("scroll"));
      }
      const callbacks = [...frameQueue.values()];
      frameQueue.clear();
      state.inFrame = true;
      state.wroteInFrame = false;
      try {
        for (const callback of callbacks) {
          try {
            callback(state.now);
          } catch (error) {
            env.errors.push(error);
          }
        }
      } finally {
        state.inFrame = false;
        state.wroteInFrame = false;
      }
      for (const [observer, targets] of [...resizeQueue]) {
        resizeQueue.delete(observer);
        if (!liveObservers.has(observer) || !targets.size) continue;
        const entries = [...targets].map(target => ({ target, contentRect: target.getBoundingClientRectQuiet() }));
        try {
          observer.callback(entries, observer);
        } catch (error) {
          env.errors.push(error);
        }
      }
      state.dirty = false;
      return callbacks.length;
    },
    task() {
      const next = taskQueue.shift();
      if (!next) return false;
      next();
      return true;
    },
    tasks() {
      const batch = taskQueue.splice(0);
      for (const next of batch) next();
      return batch.length;
    },
    idle({ timeRemaining = 50 } = {}) {
      const deadlineAt = state.now + timeRemaining;
      const batch = [...idleQueue.entries()];
      for (const [id, entry] of batch) {
        idleQueue.delete(id);
        if (entry.timer !== null) win.clearTimeout(entry.timer);
        entry.fn({ didTimeout: false, timeRemaining: () => Math.max(0, deadlineAt - state.now) });
      }
      return batch.length;
    },
    settle() {
      return new Promise(resolve => setImmediate(resolve));
    },
    async drain({ maxSteps = 100000 } = {}) {
      for (let step = 0; step < maxSteps; step += 1) {
        await env.settle();
        if (taskQueue.length) {
          env.task();
          continue;
        }
        if (frameQueue.size || scrollQueue.size || resizeQueue.size) {
          env.frame();
          continue;
        }
        if (idleQueue.size) {
          env.idle();
          continue;
        }
        if (timers.size) {
          let at = Infinity;
          for (const timer of timers.values()) at = Math.min(at, timer.at);
          runTimersUntil(at);
          continue;
        }
        return step;
      }
      throw new Error("The fake event loop did not settle");
    },
    pending() {
      let openPorts = 0;
      for (const port of ports) if (!port.closed && typeof port.onmessage === "function") openPorts += 1;
      return { frames: frameQueue.size, timers: timers.size, idles: idleQueue.size, tasks: taskQueue.length, ports: openPorts };
    },
    listeners({ connected = false } = {}) {
      let total = 0;
      for (const target of env.targets) {
        if (connected && target !== win && target !== doc && !target.isConnected) continue;
        total += target.listenerCount();
      }
      return total;
    },
    observers() {
      return liveObservers.size;
    },
    setHidden(hidden) {
      doc.hidden = Boolean(hidden);
      doc.dispatchEvent(new FakeEvent("visibilitychange"));
    },
    scroll(element, top) {
      env.scrollElement(element, top);
    },
    resize(element, heightPx) {
      element.viewportHeight = heightPx;
      for (const observer of liveObservers) {
        if (observer.kind !== "resize" || !observer.watched.has(element)) continue;
        if (!resizeQueue.has(observer)) resizeQueue.set(observer, new Set());
        resizeQueue.get(observer).add(element);
      }
    },
    intersect(element, isIntersecting = true) {
      element.intersecting = isIntersecting;
      for (const observer of [...liveObservers]) {
        if (observer.kind !== "intersection" || !observer.watched.has(element)) continue;
        taskQueue.push(() => observer.callback([{ target: element, isIntersecting }], observer));
      }
    },
    key(target, key, init = {}) {
      const event = new FakeEvent("keydown", { bubbles: true, key, ...init });
      target.dispatchEvent(event);
      return event;
    },
    event(type, init = {}) {
      return new FakeEvent(type, init);
    },
    resetCounts() {
      for (const name of Object.keys(counts)) counts[name] = 0;
    },
    element(tag, { className = "", parent = null, height = null, attributes = {} } = {}) {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      if (height !== null) element.layoutHeight = height;
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      if (parent) parent.appendChild(element);
      return element;
    },
  });
  return env;
}

export function loadIsolated(file) {
  const cache = new Map();
  const load = target => {
    const absolute = path.resolve(target);
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    const source = fs.readFileSync(absolute, "utf8");
    const localRequire = specifier => {
      if (!specifier.startsWith(".")) return nodeRequire(specifier);
      let resolved = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(resolved)) resolved += ".js";
      return load(resolved);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", source)(localRequire, module, module.exports, absolute, path.dirname(absolute));
    return module.exports;
  };
  return load(file);
}
