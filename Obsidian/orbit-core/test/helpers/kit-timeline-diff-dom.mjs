import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import loader from "../../../orbit-testkit/loader.cjs";
import { createClock, FRAME_MS } from "../../../orbit-testkit/clock.mjs";
import { createComponentClasses } from "../../../orbit-testkit/obsidian/components.mjs";
import { Scope } from "../../../orbit-testkit/obsidian/dialogs.mjs";
import { describeDocument, describeElement, describeWindow, printsAs } from "../../../orbit-testkit/print.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const coreRoot = path.resolve(here, "../..");

export { FRAME_MS };

const kebab = name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
const camel = name => name.replace(/-([a-z])/g, (match, letter) => letter.toUpperCase());

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0, quote = "", start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) { if (char === quote) quote = ""; continue; }
    if (char === "\"" || char === "'") quote = char;
    else if (char === "(" || char === "[") depth++;
    else if (char === ")" || char === "]") depth--;
    else if (depth === 0 && char === separator) { parts.push(text.slice(start, index)); start = index + 1; }
  }
  parts.push(text.slice(start));
  return parts.map(part => part.trim()).filter(Boolean);
}

function parseCompound(text) {
  const compound = { tag: "", id: "", classes: [], attrs: [], nots: [], pseudos: [] };
  let index = 0;
  const readName = () => {
    const match = /^[\w-]+/.exec(text.slice(index));
    if (!match) return "";
    index += match[0].length;
    return match[0];
  };
  if (text[index] === "*") index++;
  else compound.tag = readName().toLowerCase();
  while (index < text.length) {
    const char = text[index];
    if (char === ".") { index++; compound.classes.push(readName()); continue; }
    if (char === "#") { index++; compound.id = readName(); continue; }
    if (char === "[") {
      const end = text.indexOf("]", index);
      const body = text.slice(index + 1, end);
      index = end + 1;
      const match = /^([\w:-]+)\s*(?:([~^$*|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?$/.exec(body.trim());
      compound.attrs.push({ name: match[1].toLowerCase(), op: match[2] || "", value: match[3] ?? match[4] ?? match[5] ?? "" });
      continue;
    }
    if (char === ":") {
      index++;
      const name = readName();
      if (text[index] === "(") {
        let depth = 1, end = index + 1;
        while (end < text.length && depth) { if (text[end] === "(") depth++; else if (text[end] === ")") depth--; end++; }
        const argument = text.slice(index + 1, end - 1);
        index = end;
        if (name === "not" || name === "is" || name === "where") compound.nots.push({ kind: name, selectors: splitTopLevel(argument, ",").map(parseSelector) });
        else compound.pseudos.push({ name, argument });
      } else compound.pseudos.push({ name, argument: "" });
      continue;
    }
    throw new Error(`Unsupported selector part in ${text}`);
  }
  return compound;
}

function parseSelector(text) {
  const steps = [];
  let combinator = " ", buffer = "", depth = 0, quote = "";
  const flush = () => { if (buffer.trim()) { steps.push({ combinator, compound: parseCompound(buffer.trim()) }); buffer = ""; } };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) { buffer += char; if (char === quote) quote = ""; continue; }
    if (char === "\"" || char === "'") { quote = char; buffer += char; continue; }
    if (char === "(" || char === "[") depth++;
    if (char === ")" || char === "]") depth--;
    if (depth === 0 && (char === ">" || char === "+" || char === "~")) { flush(); combinator = char; continue; }
    if (depth === 0 && /\s/.test(char)) { if (buffer.trim()) { flush(); combinator = " "; } continue; }
    buffer += char;
  }
  flush();
  return steps;
}

function matchesCompound(element, compound, scope) {
  if (element?.nodeType !== 1) return false;
  if (compound.tag && element.localName !== compound.tag) return false;
  if (compound.id && element.id !== compound.id) return false;
  for (const name of compound.classes) if (!element.classList.contains(name)) return false;
  for (const { name, op, value } of compound.attrs) {
    if (!element.hasAttribute(name)) return false;
    const actual = element.getAttribute(name);
    if (op === "=" && actual !== value) return false;
    if (op === "~=" && !actual.split(/\s+/).includes(value)) return false;
    if (op === "^=" && !actual.startsWith(value)) return false;
    if (op === "$=" && !actual.endsWith(value)) return false;
    if (op === "*=" && !actual.includes(value)) return false;
  }
  for (const { kind, selectors } of compound.nots) {
    const any = selectors.some(steps => matchesSteps(element, steps, scope));
    if (kind === "not" ? any : !any) return false;
  }
  for (const { name } of compound.pseudos) {
    if (name === "scope") { if (element !== scope) return false; continue; }
    if (name === "disabled") { if (!element.disabled) return false; continue; }
    if (name === "enabled") { if (element.disabled) return false; continue; }
    if (name === "first-child") { if (element.parentNode?.children[0] !== element) return false; continue; }
    if (name === "last-child") { if (element.parentNode?.children.at(-1) !== element) return false; continue; }
    if (name === "focus") { if (element.ownerDocument.activeElement !== element) return false; continue; }
    if (name === "focus-within") { if (!element.contains(element.ownerDocument.activeElement)) return false; continue; }
    if (name === "focus-visible") { if (element.ownerDocument.activeElement !== element) return false; continue; }
    if (name === "hover" || name === "active") return false;
    if (name === "checked") { if (!element.checked) return false; continue; }
    throw new Error(`Unsupported pseudo-class :${name}`);
  }
  return true;
}

function matchesSteps(element, steps, scope) {
  const walk = (node, stepIndex) => {
    const step = steps[stepIndex];
    if (!matchesCompound(node, step.compound, scope)) return false;
    if (stepIndex === 0) return true;
    const combinator = step.combinator;
    if (combinator === ">") return walk(node.parentElement, stepIndex - 1);
    if (combinator === "+") return walk(node.previousElementSibling, stepIndex - 1);
    if (combinator === "~") {
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) if (walk(sibling, stepIndex - 1)) return true;
      return false;
    }
    for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) if (walk(ancestor, stepIndex - 1)) return true;
    return false;
  };
  return walk(element, steps.length - 1);
}

function selectorMatches(element, selector, scope) {
  return splitTopLevel(selector, ",").some(part => matchesSteps(element, parseSelector(part), scope));
}

export function makeDom({ width = 800, dark = false, elementCostMs = 0 } = {}) {
  const stats = {
    created: new Map(),
    htmlWrites: 0,
    layoutReads: 0,
    documentListeners: new Set(),
    windowListeners: new Set(),
    observers: new Set(),
  };
  const clock = createClock({ now: 0 });
  let doc = null, win = null;

  class FakeEvent {
    constructor(type, init = {}) {
      Object.assign(this, init);
      this.type = type;
      this.bubbles = init.bubbles !== false;
      this.defaultPrevented = false;
      this.propagationStopped = false;
      this.target = null;
      this.currentTarget = null;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this.propagationStopped = true; }
    stopImmediatePropagation() { this.propagationStopped = true; }
    composedPath() { return this.path || []; }
  }

  class EventTargetBase {
    constructor() { this._listeners = new Map(); }
    addEventListener(type, listener, options) {
      if (!listener) return;
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const once = typeof options === "object" && Boolean(options?.once);
      const list = this._listeners.get(type) || [];
      if (list.some(entry => entry.listener === listener && entry.capture === capture)) return;
      const entry = { listener, capture, once };
      list.push(entry);
      this._listeners.set(type, list);
      this._track(entry, type, true);
      const signal = typeof options === "object" ? options?.signal : null;
      signal?.addEventListener?.("abort", () => this.removeEventListener(type, listener, { capture }), { once: true });
    }
    removeEventListener(type, listener, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const list = this._listeners.get(type) || [];
      const index = list.findIndex(entry => entry.listener === listener && entry.capture === capture);
      if (index < 0) return;
      const [entry] = list.splice(index, 1);
      this._track(entry, type, false);
    }
    _track() {}
    _invoke(event, phase) {
      for (const entry of [...(this._listeners.get(event.type) || [])]) {
        if (phase === "capture" && !entry.capture) continue;
        if (phase === "bubble" && entry.capture) continue;
        if (entry.once) this.removeEventListener(event.type, entry.listener, { capture: entry.capture });
        event.currentTarget = this;
        if (typeof entry.listener === "function") entry.listener.call(this, event);
        else entry.listener?.handleEvent?.(event);
      }
    }
    dispatchEvent(event) {
      event.target = this;
      const chain = [];
      for (let node = this; node; node = node.parentNode || (node.nodeType === 9 ? node.defaultView : null)) {
        chain.push(node);
        if (node === win) break;
      }
      event.path = chain;
      for (const node of [...chain].reverse()) { if (event.propagationStopped) break; if (node !== this) node._invoke(event, "capture"); }
      if (!event.propagationStopped) this._invoke(event, "capture");
      if (!event.propagationStopped) this._invoke(event, "bubble");
      if (event.bubbles) for (const node of chain.slice(1)) { if (event.propagationStopped) break; node._invoke(event, "bubble"); }
      return !event.defaultPrevented;
    }
  }

  class FakeNode extends EventTargetBase {
    constructor(nodeType) {
      super();
      this.nodeType = nodeType;
      this.ownerDocument = doc;
      this.parentNode = null;
      this.childNodes = [];
    }
    get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
    get nextSibling() { const siblings = this.parentNode?.childNodes; return siblings ? siblings[siblings.indexOf(this) + 1] || null : null; }
    get previousSibling() { const siblings = this.parentNode?.childNodes; return siblings ? siblings[siblings.indexOf(this) - 1] || null : null; }
    get isConnected() { for (let node = this; node; node = node.parentNode) if (node === doc) return true; return false; }
    getRootNode() { let node = this; while (node.parentNode) node = node.parentNode; return node; }
    contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; }
    remove() { this.parentNode?.removeChild(this); }
    get textContent() { return this.childNodes.map(child => child.textContent).join(""); }
    set textContent(value) { this.replaceChildren(...(String(value ?? "") ? [doc.createTextNode(String(value ?? ""))] : [])); }
    _adopt(child) {
      if (child.nodeType === 11) return [...child.childNodes].map(node => { child.removeChild(node); return node; });
      if (child.contains(this)) throw new Error("HierarchyRequestError");
      child.parentNode?.removeChild(child);
      return [child];
    }
    appendChild(child) { return this.insertBefore(child, null); }
    insertBefore(child, reference) {
      if (reference && reference.parentNode !== this) throw new Error("NotFoundError: the reference node is not a child");
      if (reference === child) return child;
      const nodes = this._adopt(child);
      for (const node of nodes) {
        const at = reference ? this.childNodes.indexOf(reference) : this.childNodes.length;
        this.childNodes.splice(at, 0, node);
        node.parentNode = this;
      }
      return child;
    }
    removeChild(child) {
      const index = this.childNodes.indexOf(child);
      if (index < 0) throw new Error("NotFoundError: not a child");
      this.childNodes.splice(index, 1);
      child.parentNode = null;
      if (doc.activeElement && child.contains(doc.activeElement)) doc.activeElement = doc.body;
      return child;
    }
    append(...nodes) { for (const item of nodes) this.appendChild(typeof item === "string" ? doc.createTextNode(item) : item); }
    prepend(...nodes) { const first = this.firstChild; for (const item of nodes) this.insertBefore(typeof item === "string" ? doc.createTextNode(item) : item, first); }
    replaceChildren(...nodes) {
      const incoming = nodes.map(item => (typeof item === "string" ? doc.createTextNode(item) : item));
      for (const child of [...this.childNodes]) if (!incoming.includes(child)) this.removeChild(child);
      for (const item of incoming) this.appendChild(item);
    }
    get children() { return this.childNodes.filter(node => node.nodeType === 1); }
    get childElementCount() { return this.children.length; }
    get firstElementChild() { return this.children[0] || null; }
    get lastElementChild() { return this.children.at(-1) || null; }
    querySelectorAll(selector) {
      const found = [];
      const walk = node => { for (const child of node.children) { if (selectorMatches(child, selector, this)) found.push(child); walk(child); } };
      walk(this);
      return found;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    get innerHTML() { stats.htmlWrites++; throw new Error("innerHTML is not allowed"); }
    set innerHTML(value) { stats.htmlWrites++; throw new Error("innerHTML is not allowed"); }
    get outerHTML() { stats.htmlWrites++; throw new Error("outerHTML is not allowed"); }
    set outerHTML(value) { stats.htmlWrites++; throw new Error("outerHTML is not allowed"); }
    insertAdjacentHTML() { stats.htmlWrites++; throw new Error("insertAdjacentHTML is not allowed"); }
  }
  printsAs(FakeNode, describeElement);

  class FakeText extends FakeNode {
    constructor(data) { super(3); this.data = String(data); }
    get nodeValue() { return this.data; }
    set nodeValue(value) { this.data = String(value); }
    get textContent() { return this.data; }
    set textContent(value) { this.data = String(value ?? ""); }
    get length() { return this.data.length; }
    cloneNode() { return new FakeText(this.data); }
  }

  class FakeFragment extends FakeNode {
    constructor() { super(11); }
  }

  class FakeStyle {
    constructor() { this._values = new Map(); }
    setProperty(name, value) { this._values.set(name, String(value)); }
    getPropertyValue(name) { return this._values.get(name) || ""; }
    removeProperty(name) { const value = this.getPropertyValue(name); this._values.delete(name); return value; }
    get cssText() { return [...this._values].map(([name, value]) => `${name}: ${value}`).join("; "); }
  }

  class FakeElement extends FakeNode {
    constructor(tag, namespace = "") {
      super(1);
      this.localName = tag.toLowerCase();
      this.tagName = namespace ? tag : tag.toUpperCase();
      this.namespaceURI = namespace || "http://www.w3.org/1999/xhtml";
      this._attributes = new Map();
      this.style = new FakeStyle();
      this.checked = false;
      this.value = "";
      this.scrollTop = 0;
      this.scrollLeft = 0;
      const element = this;
      this.dataset = new Proxy({}, {
        get: (target, key) => (typeof key === "string" ? element.getAttribute(`data-${kebab(key)}`) ?? undefined : undefined),
        set: (target, key, value) => { element.setAttribute(`data-${kebab(String(key))}`, String(value)); return true; },
        deleteProperty: (target, key) => { element.removeAttribute(`data-${kebab(String(key))}`); return true; },
        has: (target, key) => element.hasAttribute(`data-${kebab(String(key))}`),
        ownKeys: () => [...element._attributes.keys()].filter(name => name.startsWith("data-")).map(name => camel(name.slice(5))),
        getOwnPropertyDescriptor: (target, key) => (element.hasAttribute(`data-${kebab(String(key))}`) ? { enumerable: true, configurable: true, value: element.getAttribute(`data-${kebab(String(key))}`) } : undefined),
      });
      this.classList = {
        _names: () => (element.getAttribute("class") || "").split(/\s+/).filter(Boolean),
        _write(names) { element.setAttribute("class", [...new Set(names)].join(" ")); },
        add(...names) { this._write([...this._names(), ...names]); },
        remove(...names) { this._write(this._names().filter(name => !names.includes(name))); },
        contains(name) { return this._names().includes(name); },
        toggle(name, force) {
          const on = force === undefined ? !this.contains(name) : Boolean(force);
          if (on) this.add(name); else this.remove(name);
          return on;
        },
        get length() { return this._names().length; },
        [Symbol.iterator]() { return this._names()[Symbol.iterator](); },
      };
    }
    _track() {}
    get attributes() { return [...this._attributes].map(([name, value]) => ({ name, value })); }
    getAttribute(name) { return this._attributes.has(name.toLowerCase()) ? this._attributes.get(name.toLowerCase()) : null; }
    setAttribute(name, value) { this._attributes.set(name.toLowerCase(), String(value)); }
    removeAttribute(name) { this._attributes.delete(name.toLowerCase()); }
    hasAttribute(name) { return this._attributes.has(name.toLowerCase()); }
    toggleAttribute(name, force) { const on = force === undefined ? !this.hasAttribute(name) : Boolean(force); if (on) this.setAttribute(name, ""); else this.removeAttribute(name); return on; }
    get className() { return this.getAttribute("class") || ""; }
    set className(value) { this.setAttribute("class", String(value ?? "")); }
    get id() { return this.getAttribute("id") || ""; }
    set id(value) { this.setAttribute("id", String(value)); }
    get hidden() { return this.hasAttribute("hidden"); }
    set hidden(value) { this.toggleAttribute("hidden", Boolean(value)); }
    get disabled() { return this.hasAttribute("disabled"); }
    set disabled(value) { this.toggleAttribute("disabled", Boolean(value)); }
    get inert() { return this.hasAttribute("inert"); }
    set inert(value) { this.toggleAttribute("inert", Boolean(value)); }
    get type() { return this.getAttribute("type") || ""; }
    set type(value) { this.setAttribute("type", value); }
    get title() { return this.getAttribute("title") || ""; }
    set title(value) { this.setAttribute("title", value); }
    get placeholder() { return this.getAttribute("placeholder") || ""; }
    set placeholder(value) { this.setAttribute("placeholder", value); }
    get tabIndex() { const value = this.getAttribute("tabindex"); if (value !== null) return Number(value); return ["button", "input", "textarea", "select", "a"].includes(this.localName) ? 0 : -1; }
    set tabIndex(value) { this.setAttribute("tabindex", String(value)); }
    get previousElementSibling() { const siblings = this.parentNode?.children || []; return siblings[siblings.indexOf(this) - 1] || null; }
    get nextElementSibling() { const siblings = this.parentNode?.children || []; return siblings[siblings.indexOf(this) + 1] || null; }
    get doc() { return doc; }
    get win() { return win; }
    matches(selector) { return selectorMatches(this, selector, this); }
    closest(selector) { for (let node = this; node?.nodeType === 1; node = node.parentNode) if (node.matches(selector)) return node; return null; }
    cloneNode(deep = false) {
      const copy = doc.createElementNS(this.namespaceURI, this.localName);
      for (const [name, value] of this._attributes) copy._attributes.set(name, value);
      if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
      return copy;
    }
    focus() {
      if (doc.activeElement === this) return;
      const previous = doc.activeElement;
      doc.activeElement = this;
      previous?.dispatchEvent?.(new FakeEvent("focusout", { relatedTarget: this }));
      this.dispatchEvent(new FakeEvent("focusin", { relatedTarget: previous }));
    }
    blur() { if (doc.activeElement === this) { doc.activeElement = doc.body; this.dispatchEvent(new FakeEvent("focusout", { relatedTarget: null })); } }
    click() { if (this.disabled) return; this.dispatchEvent(new FakeEvent("click", { button: 0 })); }
    scrollIntoView() {}
    getBoundingClientRect() { stats.layoutReads++; return { left: 0, top: 0, right: width, bottom: 24, width, height: 24, x: 0, y: 0 }; }
    getClientRects() { stats.layoutReads++; return this.isConnected && !this.hidden ? [this.getBoundingClientRect()] : []; }
    get offsetWidth() { stats.layoutReads++; return this.isConnected ? width : 0; }
    get offsetHeight() { stats.layoutReads++; return this.isConnected ? 24 : 0; }
    get offsetLeft() { stats.layoutReads++; return 0; }
    get offsetTop() { stats.layoutReads++; return 0; }
    get clientWidth() { stats.layoutReads++; return this.isConnected ? width : 0; }
    get clientHeight() { stats.layoutReads++; return this.isConnected ? 24 : 0; }
    get scrollWidth() { stats.layoutReads++; return this.isConnected ? width : 0; }
    get scrollHeight() { stats.layoutReads++; return this.isConnected ? 24 : 0; }
  }

  class Observer {
    constructor(callback, options) { this.callback = callback; this.options = options; this.targets = new Set(); }
    observe(target) { this.targets.add(target); stats.observers.add(this); }
    unobserve(target) { this.targets.delete(target); if (!this.targets.size) stats.observers.delete(this); }
    disconnect() { this.targets.clear(); stats.observers.delete(this); }
    takeRecords() { return []; }
  }
  class FakeResizeObserver extends Observer {
    fire(entries) { this.callback(entries, this); }
  }
  class FakeIntersectionObserver extends Observer {}
  class FakeMutationObserver extends Observer {}

  win = new (class extends EventTargetBase {
    _track(entry, type, added) { if (added) stats.windowListeners.add(entry); else stats.windowListeners.delete(entry); }
  })();
  Object.assign(win, {
    innerWidth: width,
    innerHeight: 768,
    devicePixelRatio: 1,
    closed: false,
    ...clock.globals(),
    scheduler: undefined,
    getComputedStyle: element => {
      stats.layoutReads++;
      return { getPropertyValue: name => element?.style?.getPropertyValue?.(name) || "", columnGap: "0px", gap: "0px", backgroundColor: "rgba(0, 0, 0, 0)" };
    },
    matchMedia: query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    getSelection: () => ({ isCollapsed: true, rangeCount: 0, anchorNode: null }),
    ResizeObserver: FakeResizeObserver,
    IntersectionObserver: FakeIntersectionObserver,
    MutationObserver: FakeMutationObserver,
    AbortController,
    Event: FakeEvent,
    KeyboardEvent: FakeEvent,
    MouseEvent: FakeEvent,
    FocusEvent: FakeEvent,
  });

  doc = new (class extends FakeNode {
    constructor() { super(9); this.ownerDocument = null; this.activeElement = null; this.hidden = false; this.visibilityState = "visible"; }
    _track(entry, type, added) { if (added) stats.documentListeners.add(entry); else stats.documentListeners.delete(entry); }
  })();
  Object.assign(doc, {
    defaultView: win,
    createElement(tag) {
      const name = String(tag).toLowerCase();
      stats.created.set(name, (stats.created.get(name) || 0) + 1);
      clock.spend(elementCostMs);
      return new FakeElement(name);
    },
    createElementNS(namespace, tag) {
      stats.created.set(String(tag).toLowerCase(), (stats.created.get(String(tag).toLowerCase()) || 0) + 1);
      clock.spend(elementCostMs);
      return new FakeElement(tag, namespace);
    },
    createTextNode: data => new FakeText(data),
    createDocumentFragment: () => new FakeFragment(),
    createComment: () => new FakeText(""),
    getElementById(id) { return doc.documentElement.querySelector(`#${id}`) || (doc.documentElement.id === id ? doc.documentElement : null); },
    getSelection: () => win.getSelection(),
    hasFocus: () => true,
  });
  printsAs(doc, describeDocument);
  printsAs(win, describeWindow);
  win.document = doc;
  doc.documentElement = doc.createElement("html");
  doc.appendChild(doc.documentElement);
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  if (dark) doc.body.classList.add("theme-dark");
  doc.activeElement = doc.body;

  const clockApi = {
    get now() { return clock.now(); },
    tick: clock.spend,
    async frame(count = 1) {
      let ran = 0;
      for (let index = 0; index < count; index++) {
        await clock.settle();
        clock.spend(FRAME_MS);
        ran += clock.frameSync();
        clock.advanceSync(0);
        await clock.settle();
      }
      return ran;
    },
    advance: clock.advance,
    drain: clock.drain,
    pending() {
      const pending = clock.pending();
      const frames = pending.filter(entry => entry.kind === "frame").length;
      const idles = pending.filter(entry => entry.kind === "idle").length;
      return { frames, timers: pending.length - frames - idles, idles };
    },
  };

  const leftovers = () => {
    const { frames, timers, idles } = clockApi.pending();
    return {
      documentListeners: stats.documentListeners.size,
      windowListeners: stats.windowListeners.size,
      observers: stats.observers.size,
      frames, timers: timers + idles,
    };
  };

  const resizeObservers = () => [...stats.observers].filter(observer => observer instanceof FakeResizeObserver);
  const resize = (target, width) => {
    for (const observer of resizeObservers()) if (observer.targets.has(target)) observer.fire([{ target, contentRect: { width, height: 24 } }]);
  };
  return { doc, win, stats, clock: clockApi, leftovers, resize, resizeObservers, Event: FakeEvent };
}

export function makeObsidian({ mac = true } = {}) {
  const rendered = [];
  const { Component } = createComponentClasses(createClock());
  return {
    rendered,
    module: {
      Platform: { isMacOS: mac, isMobile: false, isDesktop: true },
      Component,
      Scope,
      Notice: class { constructor(message) { this.message = message; } hide() {} },
      setIcon(element, name) {
        element.replaceChildren();
        const svg = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("data-icon", String(name));
        svg.classList.add("svg-icon");
        element.appendChild(svg);
      },
      setTooltip() {},
      MarkdownRenderer: {
        async render(app, markdown, container) {
          rendered.push(markdown);
          const paragraph = container.ownerDocument.createElement("p");
          paragraph.textContent = markdown;
          container.appendChild(paragraph);
        },
      },
    },
  };
}

export function loadCore(relativePath, { obsidian = makeObsidian().module, globals = {} } = {}) {
  return loader.createSandbox(obsidian, { globals }).require(path.join(coreRoot, relativePath));
}

export function exists(relativePath) {
  return fs.existsSync(path.join(coreRoot, relativePath));
}

export function elementsIn(root) {
  const found = [];
  const walk = node => { for (const child of node.childNodes) { if (child.nodeType === 1) { found.push(child); walk(child); } } };
  walk(root);
  return found;
}

export function textOf(node) {
  return node ? node.textContent : "";
}
