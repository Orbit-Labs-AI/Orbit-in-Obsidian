import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describeDocument, describeElement, describeWindow, printsAs } from "../../../orbit-testkit/print.mjs";

export const ORBIT_CORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export class FakeEvent {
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
}

function parseCompound(text) {
  const compound = { tag: "", ids: [], classes: [], attributes: [] };
  const head = /^([a-zA-Z][\w-]*|\*)/.exec(text);
  let rest = text;
  if (head) {
    if (head[1] !== "*") compound.tag = head[1].toUpperCase();
    rest = text.slice(head[0].length);
  }
  const pattern = /#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/y;
  while (rest.length) {
    pattern.lastIndex = 0;
    const match = pattern.exec(rest);
    if (!match) throw new Error(`Unsupported selector in fake DOM: ${text}`);
    if (match[1]) compound.ids.push(match[1]);
    else if (match[2]) compound.classes.push(match[2]);
    else compound.attributes.push({ name: match[3], value: match[4] ?? match[5] ?? match[6] ?? null });
    rest = rest.slice(match[0].length);
  }
  return compound;
}

function matchesCompound(node, part) {
  if (node?.nodeType !== 1) return false;
  if (part === ":focus-within") return node.contains(node.ownerDocument.activeElement);
  const negations = [...part.matchAll(/:not\(([^()]*)\)/g)].map(match => match[1]);
  if (negations.length) {
    const rest = part.replace(/:not\(([^()]*)\)/g, "");
    return (!rest || matchesCompound(node, rest)) && negations.every(inner => !inner.split(",").some(option => matchesCompound(node, option.trim())));
  }
  const compound = parseCompound(part);
  if (compound.tag && node.tagName !== compound.tag) return false;
  if (compound.ids.some(id => node.id !== id)) return false;
  if (compound.classes.some(name => !node.classList.contains(name))) return false;
  return compound.attributes.every(({ name, value }) => (value === null ? node.hasAttribute(name) : node.getAttribute(name) === value));
}

function matchesComplex(node, steps) {
  const last = steps.length - 1;
  if (!matchesCompound(node, steps[last].compound)) return false;
  if (!last) return true;
  const rest = steps.slice(0, last);
  const combinator = steps[last].combinator;
  if (combinator === ">") return matchesComplex(node.parentNode, rest);
  for (let ancestor = node.parentNode; ancestor && ancestor.nodeType === 1; ancestor = ancestor.parentNode) if (matchesComplex(ancestor, rest)) return true;
  return false;
}

function stepsOf(part) {
  const tokens = part.replace(/\s*>\s*/g, " > ").split(/\s+/).filter(Boolean);
  const steps = [];
  let combinator = " ";
  for (const token of tokens) {
    if (token === ">") { combinator = ">"; continue; }
    steps.push({ compound: token, combinator });
    combinator = " ";
  }
  return steps;
}

function matchesSelector(node, selector) {
  if (node?.nodeType !== 1) return false;
  return selector.split(",").map(part => part.trim()).filter(Boolean).some(part => matchesComplex(node, stepsOf(part)));
}

const FOCUSABLE_TAGS = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA"]);

export function createEnvironment({ width = 1024, height = 768, reducedMotion = false, app = null } = {}) {
  const counters = { listeners: 0, timers: 0, frames: 0, observers: 0, mutationObservers: 0, intervals: 0 };
  const counts = { inserts: 0, removals: 0, textWrites: 0, attributeWrites: 0, focusMoves: 0, layoutReads: 0 };
  const hooks = { onInsert: null };
  const timers = new Map();
  const frames = new Map();
  const observers = new Set();
  let now = 0;
  let serial = 0;
  let doc;

  class FakeNode {
    constructor(tag, nodeType = 1) {
      this.nodeType = nodeType;
      this.tagName = tag.toUpperCase();
      this.localName = tag.toLowerCase();
      this.childNodes = [];
      this.parentNode = null;
      this.ownerDocument = doc;
      this.style = { setProperty(name, value) { this[name] = String(value); }, removeProperty(name) { delete this[name]; }, getPropertyValue(name) { return this[name] || ""; } };
      this.attributeMap = new Map();
      this.listenerMap = new Map();
      this.text = "";
      this.disabled = false;
      this.rect = null;
      this.size = { width: 120, height: 40 };
      this.rendered = true;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(this.tagName)) this.value = "";
      const node = this;
      this.classList = {
        add(...names) { const set = node.classSet(); for (const name of names) set.add(name); node.className = [...set].join(" "); },
        remove(...names) { const set = node.classSet(); for (const name of names) set.delete(name); node.className = [...set].join(" "); },
        toggle(name, force) { const set = node.classSet(); const next = force === undefined ? !set.has(name) : Boolean(force); if (next) set.add(name); else set.delete(name); node.className = [...set].join(" "); return next; },
        contains(name) { return node.classSet().has(name); },
      };
    }
    classSet() { return new Set(this.className.split(/\s+/).filter(Boolean)); }
    get className() { return this.attributeMap.get("class") || ""; }
    set className(value) { this.attributeMap.set("class", String(value ?? "")); }
    get id() { return this.attributeMap.get("id") || ""; }
    set id(value) { this.attributeMap.set("id", String(value ?? "")); }
    get hidden() { return this.attributeMap.has("hidden"); }
    set hidden(value) { if (value) this.attributeMap.set("hidden", ""); else this.attributeMap.delete("hidden"); }
    get tabIndex() {
      if (this.attributeMap.has("tabindex")) return Number(this.attributeMap.get("tabindex"));
      if (FOCUSABLE_TAGS.has(this.tagName) || (this.tagName === "A" && this.attributeMap.has("href"))) return 0;
      return -1;
    }
    set tabIndex(value) { this.attributeMap.set("tabindex", String(value)); }
    get type() { return this.attributeMap.get("type") || ""; }
    set type(value) { this.attributeMap.set("type", String(value)); }
    get children() { return this.childNodes.filter(node => node.nodeType === 1); }
    get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
    get nextSibling() { const siblings = this.parentNode?.childNodes; return siblings ? siblings[siblings.indexOf(this) + 1] || null : null; }
    get previousSibling() { const siblings = this.parentNode?.childNodes; return siblings ? siblings[siblings.indexOf(this) - 1] || null : null; }
    get isConnected() { for (let node = this; node; node = node.parentNode) if (node === doc) return true; return false; }
    get textContent() { return this.nodeType === 3 ? this.text : this.childNodes.map(node => node.textContent).join(""); }
    set textContent(value) {
      if (this.nodeType === 3) { this.text = String(value ?? ""); return; }
      for (const child of [...this.childNodes]) child.parentNode = null;
      this.childNodes = [];
      const text = String(value ?? "");
      if (text) this.appendChild(doc.createTextNode(text));
      counts.textWrites++;
    }
    get offsetWidth() { counts.layoutReads++; return this.isConnected && this.rendered ? this.size.width : 0; }
    get offsetHeight() { counts.layoutReads++; return this.isConnected && this.rendered ? this.size.height : 0; }
    get offsetLeft() { counts.layoutReads++; return this.isConnected && this.rendered ? (this.rect?.left ?? 0) : 0; }
    get clientWidth() { counts.layoutReads++; return this.isConnected && this.rendered ? this.size.width : 0; }
    get clientHeight() { counts.layoutReads++; return this.isConnected && this.rendered ? this.size.height : 0; }
    get scrollWidth() {
      counts.layoutReads++;
      if (!this.isConnected || !this.rendered) return 0;
      if (this.contentWidth !== undefined) return this.contentWidth;
      const shown = this.children.filter(child => child.rendered && !child.hidden && !child.classList.contains("is-folded"));
      const gap = Number.parseFloat(this.style.gap) || 0;
      return shown.reduce((sum, child) => sum + child.size.width, 0) + Math.max(0, shown.length - 1) * gap;
    }
    get childElementCount() { return this.children.length; }
    get dataset() {
      const node = this;
      return new Proxy({}, {
        get(_target, name) { const key = `data-${String(name).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`; return node.attributeMap.has(key) ? node.attributeMap.get(key) : undefined; },
        set(_target, name, value) { node.setAttribute(`data-${String(name).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`, value); return true; },
        deleteProperty(_target, name) { node.removeAttribute(`data-${String(name).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`); return true; },
        has(_target, name) { return node.attributeMap.has(`data-${String(name).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`); },
      });
    }
    cloneNode(deep = false) {
      const copy = this.nodeType === 3 ? doc.createTextNode(this.text) : doc.createElement(this.localName);
      for (const [name, value] of this.attributeMap) copy.attributeMap.set(name, value);
      if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
      return copy;
    }
    replaceChildren(...nodes) {
      for (const child of [...this.childNodes]) this.removeChild(child);
      for (const node of nodes) this.appendChild(typeof node === "string" ? doc.createTextNode(node) : node);
    }
    setAttribute(name, value) { this.attributeMap.set(name, String(value)); counts.attributeWrites++; }
    getAttribute(name) { return this.attributeMap.has(name) ? this.attributeMap.get(name) : null; }
    hasAttribute(name) { return this.attributeMap.has(name); }
    removeAttribute(name) { this.attributeMap.delete(name); }
    insertBefore(child, reference) {
      if (reference === child) reference = this.childNodes[this.childNodes.indexOf(child) + 1] || null;
      if (child.parentNode) child.parentNode.removeChild(child);
      const index = reference ? this.childNodes.indexOf(reference) : -1;
      if (reference && index < 0) throw new Error("reference is not a child");
      child.parentNode = this;
      if (index < 0) this.childNodes.push(child); else this.childNodes.splice(index, 0, child);
      counts.inserts++;
      hooks.onInsert?.(this, child);
      return child;
    }
    appendChild(child) { return this.insertBefore(child, null); }
    append(...nodes) { for (const node of nodes) this.appendChild(typeof node === "string" ? doc.createTextNode(node) : node); }
    prepend(...nodes) { const first = this.childNodes[0] || null; for (const node of nodes) this.insertBefore(typeof node === "string" ? doc.createTextNode(node) : node, first); }
    removeChild(child) {
      const index = this.childNodes.indexOf(child);
      if (index >= 0) this.childNodes.splice(index, 1);
      child.parentNode = null;
      if (doc.activeElement && child.contains(doc.activeElement)) doc.focused = null;
      counts.removals++;
      return child;
    }
    remove() { this.parentNode?.removeChild(this); }
    contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; }
    matches(selector) { return matchesSelector(this, selector); }
    closest(selector) { for (let node = this; node && node.nodeType === 1; node = node.parentNode) if (matchesSelector(node, selector)) return node; return null; }
    querySelectorAll(selector) {
      const found = [];
      const walk = node => { for (const child of node.childNodes) { if (matchesSelector(child, selector)) found.push(child); walk(child); } };
      walk(this);
      return found;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    getBoundingClientRect() {
      counts.layoutReads++;
      const rect = this.rect || { left: 0, top: 0, width: this.size.width, height: this.size.height };
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top };
    }
    getClientRects() { return this.isConnected && this.rendered && !this.hidden && !this.classList.contains("is-folded") ? [this.getBoundingClientRect()] : []; }
    addEventListener(type, listener, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      const key = `${type}:${capture}`;
      if (!this.listenerMap.has(key)) this.listenerMap.set(key, new Set());
      const set = this.listenerMap.get(key);
      if (!set.has(listener)) { set.add(listener); counters.listeners++; }
    }
    removeEventListener(type, listener, options) {
      const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
      if (this.listenerMap.get(`${type}:${capture}`)?.delete(listener)) counters.listeners--;
    }
    invoke(event, capture) {
      const set = this.listenerMap.get(`${event.type}:${capture}`);
      if (!set) return;
      event.currentTarget = this;
      for (const listener of [...set]) { listener.call(this, event); }
    }
    dispatchEvent(event) {
      event.target = this;
      const path = [];
      for (let node = this.parentNode; node; node = node.parentNode) path.unshift(node);
      const top = path[0] === doc ? [win] : [];
      const chain = [...top, ...path];
      for (const node of chain) { if (event.propagationStopped) break; node.invoke(event, true); }
      if (!event.propagationStopped) { this.invoke(event, true); this.invoke(event, false); }
      if (event.bubbles) for (const node of [...chain].reverse()) { if (event.propagationStopped) break; node.invoke(event, false); }
      return !event.defaultPrevented;
    }
    focus() {
      if (!this.isConnected || this.disabled || !(this.hasAttribute("tabindex") || this.tabIndex >= 0)) return;
      const previous = doc.activeElement;
      if (previous === this) return;
      doc.focused = this;
      counts.focusMoves++;
      if (previous && previous !== doc.body && previous.isConnected) {
        previous.dispatchEvent(new FakeEvent("blur", { relatedTarget: this, bubbles: false }));
        previous.dispatchEvent(new FakeEvent("focusout", { relatedTarget: this }));
      }
      this.dispatchEvent(new FakeEvent("focus", { relatedTarget: previous, bubbles: false }));
      this.dispatchEvent(new FakeEvent("focusin", { relatedTarget: previous }));
    }
    blur() {
      if (doc.activeElement !== this) return;
      doc.focused = null;
      this.dispatchEvent(new FakeEvent("blur", { bubbles: false }));
      this.dispatchEvent(new FakeEvent("focusout", {}));
    }
    click() { this.dispatchEvent(new FakeEvent("click")); }
  }
  printsAs(FakeNode, describeElement);

  class FakeDocument extends FakeNode {
    constructor() {
      super("#document", 9);
      this.focused = null;
    }
    get activeElement() { return this.focused && this.focused.isConnected ? this.focused : this.body; }
    createElement(tag) { return new FakeNode(tag); }
    createElementNS(_namespace, tag) { return new FakeNode(tag); }
    createTextNode(text) { const node = new FakeNode("#text", 3); node.text = String(text); return node; }
    getElementById(id) { return this.querySelector(`#${id}`); }
    get defaultView() { return win; }
  }
  printsAs(FakeDocument, describeDocument);

  const win = {
    innerWidth: width,
    innerHeight: height,
    app,
    listenerMap: new Map(),
    addEventListener: FakeNode.prototype.addEventListener,
    removeEventListener: FakeNode.prototype.removeEventListener,
    invoke: FakeNode.prototype.invoke,
    setTimeout(callback, delay = 0) {
      const id = ++serial;
      timers.set(id, { callback, at: now + Math.max(0, Number(delay) || 0) });
      counters.timers++;
      return id;
    },
    clearTimeout(id) { if (timers.delete(id)) counters.timers--; },
    setInterval() { counters.intervals++; return ++serial; },
    clearInterval() { counters.intervals--; },
    requestAnimationFrame(callback) { const id = ++serial; frames.set(id, callback); counters.frames++; return id; },
    cancelAnimationFrame(id) { if (frames.delete(id)) counters.frames--; },
    matchMedia(query) { return { matches: reducedMotion && /prefers-reduced-motion:\s*reduce/.test(query), media: query }; },
    getComputedStyle(node) {
      counts.layoutReads++;
      return { gap: node.style.gap || "", columnGap: node.style.columnGap || node.style.gap || "", getPropertyValue: name => node.style.getPropertyValue(name) };
    },
    ResizeObserver: class {
      constructor(callback) { this.callback = callback; this.targets = new Set(); this.live = true; observers.add(this); counters.observers++; }
      observe(target) { this.targets.add(target); }
      unobserve(target) { this.targets.delete(target); }
      disconnect() { if (this.live) { this.live = false; observers.delete(this); counters.observers--; } this.targets.clear(); }
    },
    MutationObserver: class {
      constructor() { counters.mutationObservers++; }
      observe() {}
      disconnect() {}
    },
  };

  printsAs(win, describeWindow);
  doc = new FakeDocument();
  doc.documentElement = new FakeNode("html");
  doc.head = new FakeNode("head");
  doc.body = new FakeNode("body");
  doc.appendChild(doc.documentElement);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  for (const name of Object.keys(counts)) counts[name] = 0;

  const environment = {
    doc,
    win,
    counters,
    counts,
    get onInsert() { return hooks.onInsert; },
    set onInsert(listener) { hooks.onInsert = listener; },
    element(tag, { parent = doc.body, className = "", text = "", attributes = {} } = {}) {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      if (parent) parent.appendChild(node);
      return node;
    },
    event(target, type, init = {}) {
      const event = new FakeEvent(type, init);
      target.dispatchEvent(event);
      return event;
    },
    press(target) { return environment.event(target, "pointerdown"); },
    key(target, key, init = {}) { return environment.event(target, "keydown", { key, ...init }); },
    tick(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        counters.timers--;
        now = due[1].at;
        due[1].callback();
      }
      now = until;
    },
    flushFrames() {
      const pending = [...frames.entries()];
      frames.clear();
      counters.frames -= pending.length;
      for (const [, callback] of pending) callback(now);
    },
    fireResize() {
      for (const observer of [...observers]) {
        if (!observer.live) continue;
        observer.callback([...observer.targets].map(target => ({ target, contentRect: target.getBoundingClientRect() })), observer);
      }
    },
    liveObservers() { return [...observers]; },
    listenerCount(node) { let total = 0; for (const set of node.listenerMap.values()) total += set.size; return total; },
    connectedListenerCount() {
      let total = environment.listenerCount(win) + environment.listenerCount(doc);
      for (const node of doc.querySelectorAll("*")) total += environment.listenerCount(node);
      return total;
    },
  };
  return environment;
}

export function loadOrbitModule(relPath, { obsidian = {}, build, css = true, cssOverrides = {}, modules = {} } = {}) {
  const cache = new Map();
  const obsidianHost = {
    Scope: class {
      constructor(parent) { this.parent = parent; this.handlers = []; }
      register(modifiers, key, handler) { const entry = { modifiers, key, handler }; this.handlers.push(entry); return entry; }
    },
    setIcon(element, icon) { element.setAttribute?.("data-icon", icon); },
    ...obsidian,
  };
  const load = absolute => {
    if (cache.has(absolute)) return cache.get(absolute).exports;
    if (absolute.endsWith(".css")) {
      const name = path.basename(absolute);
      if (Object.hasOwn(cssOverrides, name)) return cssOverrides[name];
      if (!css) throw new SyntaxError(`Unexpected token in ${name}`);
      return fs.readFileSync(absolute, "utf8");
    }
    const module = { exports: {} };
    cache.set(absolute, module);
    const localRequire = specifier => {
      if (specifier === "obsidian") return obsidianHost;
      if (Object.hasOwn(modules, specifier)) return modules[specifier];
      if (!specifier.startsWith(".")) throw new Error(`Unexpected module in test: ${specifier}`);
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    const source = fs.readFileSync(absolute, "utf8");
    new Function("require", "module", "exports", "__filename", "__dirname", "__ORBIT_SUITE_BUILD__", source)(
      localRequire, module, module.exports, absolute, path.dirname(absolute), build,
    );
    return module.exports;
  };
  return load(path.join(ORBIT_CORE_ROOT, relPath));
}
