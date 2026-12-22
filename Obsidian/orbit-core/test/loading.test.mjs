import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const KIT_STYLES_KEY = Symbol.for("orbit.kitStyles.v1");

const settle = () => new Promise(resolve => setImmediate(resolve));

function fakeClock() {
  let time = 0;
  let serial = 0;
  const timers = new Map();
  const due = () => [...timers.values()].sort((a, b) => a.at - b.at || a.id - b.id)[0];
  return {
    now: () => time,
    setTimer(callback, ms) {
      const id = ++serial;
      timers.set(id, { id, at: time + Math.max(0, Number(ms) || 0), callback });
      return id;
    },
    clearTimer(id) { timers.delete(id); },
    get pending() { return timers.size; },
    async advance(ms) {
      const end = time + ms;
      await settle();
      for (let next = due(); next && next.at <= end; next = due()) {
        time = next.at;
        timers.delete(next.id);
        next.callback();
        await settle();
      }
      time = end;
      await settle();
    },
  };
}

class FakeEvent {
  constructor(type, { bubbles = false, cancelable = false } = {}) {
    Object.assign(this, { type, bubbles, cancelable, defaultPrevented: false, target: null, currentTarget: null, stopped: false, stoppedNow: false });
  }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
  stopImmediatePropagation() { this.stopped = true; this.stoppedNow = true; }
}

const dataName = key => `data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
const dataKey = name => name.slice(5).replace(/-([a-z])/g, (match, letter) => letter.toUpperCase());

function matchesCompound(node, compound) {
  const parts = compound.match(/^[a-zA-Z][\w-]*|\.[\w-]+|#[\w-]+|\[[^\]]+\]/g) || [];
  if (!parts.length || parts.join("") !== compound) return false;
  return parts.every(part => {
    if (part.startsWith(".")) return node.classList.contains(part.slice(1));
    if (part.startsWith("#")) return node.id === part.slice(1);
    if (part.startsWith("[")) {
      const match = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(part);
      if (!match) return false;
      return match[2] === undefined ? node.hasAttribute(match[1]) : node.getAttribute(match[1]) === match[2];
    }
    return node.tagName.toLowerCase() === part.toLowerCase();
  });
}

class FakeElement {
  constructor(doc, tag, namespace) {
    this.ownerDocument = doc;
    this.namespaceURI = namespace;
    this.tagName = namespace === SVG_NS ? tag : tag.toUpperCase();
    this.nodeType = 1;
    this.parentNode = null;
    this.children = [];
    this.attributeMap = new Map();
    this.listeners = [];
    this.ownText = "";
    this.disabled = false;
    this.attributeWrites = [];
    const element = this;
    this.style = {
      values: new Map(),
      setProperty(name, value) { this.values.set(name, String(value)); },
      getPropertyValue(name) { return this.values.get(name) ?? ""; },
      removeProperty(name) { const old = this.values.get(name) ?? ""; this.values.delete(name); return old; },
    };
    this.classList = {
      add: (...names) => element.setClasses(names, true),
      remove: (...names) => element.setClasses(names, false),
      toggle: (name, force) => {
        const next = force === undefined ? !element.classList.contains(name) : Boolean(force);
        element.setClasses([name], next);
        return next;
      },
      contains: name => element.classNames().includes(name),
    };
    this.dataset = new Proxy({}, {
      get: (target, key) => (typeof key === "string" && element.hasAttribute(dataName(key)) ? element.getAttribute(dataName(key)) : undefined),
      set: (target, key, value) => { element.setAttribute(dataName(key), String(value)); return true; },
      deleteProperty: (target, key) => { element.removeAttribute(dataName(key)); return true; },
      has: (target, key) => element.hasAttribute(dataName(key)),
      ownKeys: () => [...element.attributeMap.keys()].filter(name => name.startsWith("data-")).map(dataKey),
      getOwnPropertyDescriptor: (target, key) => (element.hasAttribute(dataName(key)) ? { value: element.getAttribute(dataName(key)), enumerable: true, configurable: true } : undefined),
    });
  }
  classNames() { return (this.attributeMap.get("class") || "").split(/\s+/).filter(Boolean); }
  setClasses(names, on) {
    const set = new Set(this.classNames());
    for (const name of names) { if (on) set.add(name); else set.delete(name); }
    this.attributeMap.set("class", [...set].join(" "));
  }
  get className() { return this.attributeMap.get("class") || ""; }
  set className(value) { this.attributeMap.set("class", String(value)); }
  get id() { return this.attributeMap.get("id") || ""; }
  set id(value) { this.attributeMap.set("id", String(value)); }
  get hidden() { return this.attributeMap.has("hidden"); }
  set hidden(value) { if (value) this.attributeMap.set("hidden", ""); else this.attributeMap.delete("hidden"); }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] || null; }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children.at(-1) || null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    return this.parentNode.children[this.parentNode.children.indexOf(this) + 1] || null;
  }
  get isConnected() {
    for (let node = this; node; node = node.parentNode) if (node === this.ownerDocument.documentElement) return true;
    return false;
  }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(""); }
  set textContent(value) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.ownText = value === null || value === undefined ? "" : String(value);
  }
  appendChild(child) { return this.insertBefore(child, null); }
  insertBefore(child, reference) {
    if (reference && reference.parentNode !== this) throw new Error("The reference node is not a child of this node.");
    if (child === reference) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index < 0) throw new Error("The node is not a child of this node.");
    this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  remove() { this.parentNode?.removeChild(this); }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.ownText = "";
    for (const node of nodes) this.appendChild(node);
  }
  contains(node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  setAttribute(name, value) { this.attributeWrites.push([String(name), String(value)]); this.attributeMap.set(String(name), String(value)); }
  getAttribute(name) { return this.attributeMap.has(name) ? this.attributeMap.get(name) : null; }
  hasAttribute(name) { return this.attributeMap.has(name); }
  removeAttribute(name) { this.attributeMap.delete(name); }
  addEventListener(type, listener, options) {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    if (this.listeners.some(entry => entry.type === type && entry.listener === listener && entry.capture === capture)) return;
    this.listeners.push({ type, listener, capture });
  }
  removeEventListener(type, listener, options) {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    this.listeners = this.listeners.filter(entry => !(entry.type === type && entry.listener === listener && entry.capture === capture));
  }
  invoke(event, capture) {
    event.currentTarget = this;
    for (const entry of this.listeners.filter(item => item.type === event.type && item.capture === capture)) {
      entry.listener.call(this, event);
      if (event.stoppedNow) return;
    }
  }
  dispatchEvent(event) {
    event.target = this;
    const route = [];
    for (let node = this.parentNode; node; node = node.parentNode) route.push(node);
    for (const node of [...route].reverse()) { node.invoke(event, true); if (event.stopped) return !event.defaultPrevented; }
    this.invoke(event, true);
    if (!event.stoppedNow) this.invoke(event, false);
    if (event.stopped || !event.bubbles) return !event.defaultPrevented;
    for (const node of route) { node.invoke(event, false); if (event.stopped) break; }
    return !event.defaultPrevented;
  }
  click() { return this.dispatchEvent(new FakeEvent("click", { bubbles: true, cancelable: true })); }
  focus() { this.ownerDocument.activeElement = this; }
  matches(selector) { return selector.split(",").some(part => matchesCompound(this, part.trim())); }
  querySelectorAll(selector) {
    const found = [];
    const walk = node => { for (const child of node.children) { if (child.matches(selector)) found.push(child); walk(child); } };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    for (let node = this; node && node.nodeType === 1; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
}

function createDocument(clock) {
  const view = {
    setTimeout: (callback, ms) => clock.setTimer(callback, ms),
    clearTimeout: id => clock.clearTimer(id),
    listeners: [],
    addEventListener(type, listener) { this.listeners.push({ type, listener }); },
    removeEventListener(type, listener) { this.listeners = this.listeners.filter(entry => entry.type !== type || entry.listener !== listener); },
  };
  const doc = {
    nodeType: 9,
    defaultView: view,
    activeElement: null,
    listeners: [],
    createElement: tag => new FakeElement(doc, tag, HTML_NS),
    createElementNS: (namespace, tag) => new FakeElement(doc, tag, namespace),
    getElementById(id) {
      const walk = node => { for (const child of node.children) { if (child.id === id) return child; const found = walk(child); if (found) return found; } return null; };
      return walk(doc.documentElement);
    },
    addEventListener(type, listener) { this.listeners.push({ type, listener }); },
    removeEventListener(type, listener) { this.listeners = this.listeners.filter(entry => entry.type !== type || entry.listener !== listener); },
  };
  view.document = doc;
  doc.documentElement = doc.createElement("html");
  doc.head = doc.documentElement.appendChild(doc.createElement("head"));
  doc.body = doc.documentElement.appendChild(doc.createElement("body"));
  return doc;
}

function moduleLoader() {
  const cache = new Map();
  const obsidian = {
    setIcon(element, icon) {
      const svg = element.ownerDocument.createElementNS(SVG_NS, "svg");
      svg.setAttribute("data-icon", icon);
      element.replaceChildren(svg);
    },
    Scope: class { register() {} },
    Platform: { isMobile: false },
  };
  const load = absolute => {
    if (absolute.endsWith(".css")) return fs.readFileSync(absolute, "utf8");
    if (cache.has(absolute)) return cache.get(absolute).exports;
    const module = { exports: {} };
    cache.set(absolute, module);
    const localRequire = specifier => {
      if (specifier === "obsidian") return obsidian;
      if (!specifier.startsWith(".")) throw new Error(`Unexpected module in test: ${specifier}`);
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    new Function("require", "module", "exports", "__filename", "__dirname", fs.readFileSync(absolute, "utf8"))(
      localRequire, module, module.exports, absolute, path.dirname(absolute),
    );
    return module.exports;
  };
  return relPath => load(path.join(ROOT, relPath));
}

function environment() {
  const clock = fakeClock();
  const doc = createDocument(clock);
  const orbit = moduleLoader();
  orbit("runtime/i18n.js").registerCatalogs([{ "Git is busy.": "Git 正忙。", "Still offline.": "仍然离线。" }]);
  return { clock, doc, orbit, loading: orbit("ui/loading.js"), kit: orbit("ui/ui-kit.js"), loadState: orbit("ui/load-state.js") };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function controlledRun() {
  const calls = [];
  const run = context => {
    const step = deferred();
    calls.push({ ...step, context });
    return step.promise;
  };
  return { run, calls };
}

const findAll = (root, test) => {
  const found = [];
  const walk = node => { for (const child of node.children) { if (test(child)) found.push(child); walk(child); } };
  walk(root);
  return found;
};
const byClass = (root, name) => findAll(root, node => node.classList.contains(name));
const oneByClass = (root, name) => byClass(root, name)[0] || null;
const countListeners = root => findAll(root, () => true).reduce((total, node) => total + node.listeners.length, root.listeners.length);

function surfaceHarness(env, options = {}) {
  const host = env.doc.body.appendChild(env.doc.createElement("section"));
  const drawn = [];
  const view = env.loading.loadSurface(host, {
    label: "Statistics",
    skeleton: options.skeleton,
    renderEmpty: options.renderEmpty,
    renderError: options.renderError,
    retry: () => state.retry(),
    render: options.render ?? ((target, value) => {
      drawn.push(value);
      target.textContent = Array.isArray(value) ? value.join(",") : String(value);
    }),
  });
  const state = env.loadState.createLoadState({
    now: env.clock.now,
    setTimer: env.clock.setTimer,
    clearTimer: env.clock.clearTimer,
    onChange: view.update,
    isEmpty: options.isEmpty,
    deadlineMs: options.deadlineMs,
    value: options.value,
  });
  view.update(state.snapshot);
  const content = oneByClass(host, "orbit-ui-load-content");
  return { host, view, state, drawn, content };
}

function layerRules() {
  const css = fs.readFileSync(path.join(ROOT, "styles/loading.css"), "utf8");
  const rules = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = new Map();
    for (const part of match[2].split(";")) {
      const colon = part.indexOf(":");
      if (colon > 0) declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
    for (const selector of match[1].split(/,(?![^(]*\))/)) rules.push({ selector: selector.trim().replace(/\s+/g, " "), declarations });
  }
  return rules;
}

const subjectOf = selector => selector.split(/\s*[>+~]\s*|\s+(?![^(]*\))/).filter(Boolean).at(-1);

const progressOf = host => oneByClass(host, "orbit-ui-progress-line");
const skeletonOf = host => oneByClass(host, "orbit-ui-skeleton");
const statusOf = host => oneByClass(host, "orbit-ui-status-line");
const errorOf = host => oneByClass(host, "orbit-ui-load-error");
const retryOf = root => findAll(root, node => node.getAttribute("data-action") === "retry")[0] || null;

afterEach(() => {
  delete globalThis[KIT_STYLES_KEY];
});

describe("loading: the visual side of a load (contract section 5)", () => {
  it("a pressed control answers at once and shows its spinner and aria-busy only after the busy delay", async () => {
    const { clock, doc, loading, kit } = environment();
    const button = kit.button(doc.body, { label: "Save", icon: "save" });
    const icon = button.firstElementChild;
    const step = deferred();
    let runs = 0;
    const running = loading.runBusy(button, () => { runs++; return step.promise; });
    assert.ok(button.classList.contains("is-pressed"));
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(button.getAttribute("aria-busy"), null);
    assert.equal(byClass(button, "orbit-ui-spinner").length, 0);
    assert.equal(loading.runBusy(button, () => { runs++; }), running);
    await clock.advance(loading.BUSY_DELAY_MS - 1);
    assert.equal(byClass(button, "orbit-ui-spinner").length, 0);
    assert.equal(button.getAttribute("aria-busy"), null);
    await clock.advance(1);
    const spinners = byClass(button, "orbit-ui-spinner");
    assert.equal(spinners.length, 1);
    assert.equal(button.children.indexOf(spinners[0]), button.children.indexOf(icon) - 1, "the spinner takes the icon's slot");
    assert.ok(button.classList.contains("is-busy"));
    assert.equal(button.getAttribute("aria-busy"), "true");
    step.resolve("saved");
    assert.equal(await running, "saved");
    assert.equal(runs, 1);
    assert.equal(byClass(button, "orbit-ui-spinner").length, 0);
    assert.ok(!button.classList.contains("is-pressed") && !button.classList.contains("is-busy"));
    assert.equal(button.getAttribute("aria-busy"), null);
    assert.equal(button.getAttribute("aria-disabled"), null);
    assert.equal(clock.pending, 0);
  });

  it("a busy control that cannot hold content, a select, an input or a text area, takes aria-busy without a spinner inside it", async () => {
    const { clock, doc, loading } = environment();
    const steps = ["select", "input", "textarea"].map(tag => {
      const control = doc.body.appendChild(doc.createElement(tag));
      const step = deferred();
      return { control, step, running: loading.runBusy(control, () => step.promise) };
    });
    await clock.advance(loading.BUSY_DELAY_MS);
    for (const { control } of steps) {
      assert.equal(control.children.length, 0, control.tagName);
      assert.equal(control.getAttribute("aria-busy"), "true", control.tagName);
      assert.ok(control.classList.contains("is-busy") && !control.classList.contains("is-busy-centred"), control.tagName);
    }
    for (const { step, running } of steps) {
      step.resolve();
      await running;
    }
    for (const { control } of steps) assert.ok(control.getAttribute("aria-busy") === null && !control.classList.contains("is-busy"), control.tagName);
    assert.equal(clock.pending, 0);
  });

  it("a busy button never changes its width: the spinner takes the icon slot, and a button with a label only shows it centred over its transparent label", async () => {
    const { clock, doc, loading, kit } = environment();
    const withIcon = kit.button(doc.body, { label: "Save", icon: "save" });
    const labelOnly = kit.button(doc.body, { label: "Save" });
    const withTrail = kit.button(doc.body, { label: "More", trailingIcon: "chevron-down" });
    const iconOnly = kit.iconButton(doc.body, { icon: "refresh-cw", label: "Refresh" });
    const steps = [withIcon, labelOnly, withTrail, iconOnly].map(button => {
      const step = deferred();
      return { button, step, running: loading.runBusy(button, () => step.promise) };
    });
    await clock.advance(loading.BUSY_DELAY_MS);
    for (const button of [withIcon, iconOnly]) {
      const spinner = button.children.find(node => node.classList.contains("orbit-ui-spinner"));
      assert.equal(spinner.nextSibling.tagName.toLowerCase(), "svg", "the spinner stands where the icon stood");
      assert.equal(button.classList.contains("is-busy-centred"), false);
    }
    for (const button of [labelOnly, withTrail]) {
      assert.ok(button.classList.contains("is-busy") && button.classList.contains("is-busy-centred"));
      assert.ok(button.lastElementChild.classList.contains("orbit-ui-spinner"));
      assert.ok(button.querySelector(".orbit-ui-btn-label"), "the label stays in place under the spinner");
    }
    const rules = layerRules();
    const declared = (selectorPart, property) => rules.filter(rule => rule.selector.includes(selectorPart) && rule.declarations.has(property)).map(rule => rule.declarations.get(property));
    assert.deepEqual(declared(".is-busy > .orbit-ui-spinner + svg", "display"), ["none"]);
    assert.deepEqual(declared(".is-busy-centred > .orbit-ui-spinner", "position"), ["absolute"]);
    assert.deepEqual(declared(".is-busy-centred > .orbit-ui-spinner", "margin"), ["auto"]);
    assert.deepEqual(declared(".is-busy-centred > :not(.orbit-ui-spinner)", "opacity"), ["0"]);
    assert.ok(declared(".is-busy-centred", "-webkit-text-fill-color").every(value => value === "transparent"));
    const sizes = new Set(["width", "height", "padding", "padding-inline", "margin", "margin-inline", "gap", "min-width", "border-width"]);
    for (const rule of rules.filter(rule => /\.is-(?:busy|pressed)/.test(subjectOf(rule.selector)))) {
      for (const property of rule.declarations.keys()) assert.equal(sizes.has(property), false, `${rule.selector} sets ${property} on the busy control`);
    }
    for (const { step, running } of steps) {
      step.resolve();
      await running;
    }
    for (const button of [withIcon, labelOnly, withTrail, iconOnly]) {
      assert.equal(button.classList.contains("is-busy-centred"), false);
      assert.equal(byClass(button, "orbit-ui-spinner").length, 0);
    }
  });

  it("content on screen is never dimmed: no rule of the loading layer lowers the opacity of a surface, its content or a pressed or busy control, or filters them", () => {
    const watched = /\.orbit-ui-load-(?:surface|content|empty)|\.is-(?:busy|pressed)|\[aria-busy|\[data-load-phase/;
    const checked = layerRules().filter(rule => watched.test(subjectOf(rule.selector)));
    assert.ok(checked.length >= 4);
    for (const rule of checked) {
      const opacity = rule.declarations.get("opacity");
      assert.ok(opacity === undefined || Number(opacity) === 1, `${rule.selector} dims with opacity ${opacity}`);
      assert.equal(rule.declarations.has("filter"), false, `${rule.selector} filters`);
    }
  });

  it("no flash: a task that ends before the busy delay never shows a spinner or aria-busy", async () => {
    const { clock, doc, loading, kit } = environment();
    const button = kit.iconButton(doc.body, { icon: "refresh-cw", label: "Refresh" });
    const step = deferred();
    const running = loading.runBusy(button, () => step.promise);
    await clock.advance(50);
    step.resolve();
    await running;
    await clock.advance(loading.BUSY_DELAY_MS * 2);
    assert.equal(byClass(button, "orbit-ui-spinner").length, 0);
    assert.ok(!button.attributeWrites.some(([name]) => name === "aria-busy"));
    assert.equal(clock.pending, 0);
  });

  it("re-entry is refused: activation of a busy control reaches no other listener", async () => {
    const { clock, doc, loading, kit } = environment();
    let clicks = 0;
    const button = kit.button(doc.body, { label: "Post", onClick: () => { clicks++; } });
    const before = button.listeners.length;
    const step = deferred();
    const running = loading.runBusy(button, () => step.promise);
    const event = new FakeEvent("click", { bubbles: true, cancelable: true });
    button.dispatchEvent(event);
    assert.equal(clicks, 0);
    assert.equal(event.defaultPrevented, true);
    step.resolve();
    await running;
    button.click();
    assert.equal(clicks, 1);
    assert.equal(button.listeners.length, before);
    assert.equal(clock.pending, 0);
  });

  it("a control is always restored in finally, also when its task fails, and earlier aria values come back", async () => {
    const { clock, doc, loading, kit } = environment();
    const button = kit.button(doc.body, { label: "Send", icon: "send" });
    button.setAttribute("aria-disabled", "false");
    button.setAttribute("aria-busy", "false");
    const running = loading.runBusy(button, () => Promise.reject(new Error("offline")));
    await assert.rejects(running, /offline/);
    assert.equal(button.getAttribute("aria-disabled"), "false");
    assert.equal(button.getAttribute("aria-busy"), "false");
    assert.ok(!button.classList.contains("is-pressed"));
    const thrown = loading.runBusy(button, () => { throw new Error("sync"); });
    await assert.rejects(thrown, /sync/);
    assert.ok(!button.classList.contains("is-pressed"));
    assert.equal(clock.pending, 0);
    assert.throws(() => loading.runBusy(button, "not a task"), TypeError);
  });

  it("R4: a control detached during its task is restored when the task ends", async () => {
    const { clock, doc, loading, kit } = environment();
    const parent = doc.body.appendChild(doc.createElement("div"));
    const button = kit.button(parent, { label: "View changes", icon: "git-compare" });
    const step = deferred();
    const running = loading.runBusy(button, () => step.promise);
    await clock.advance(loading.BUSY_DELAY_MS);
    assert.equal(byClass(button, "orbit-ui-spinner").length, 1);
    button.remove();
    step.resolve();
    await running;
    parent.appendChild(button);
    assert.ok(!button.classList.contains("is-pressed") && !button.classList.contains("is-busy"));
    assert.equal(button.getAttribute("aria-busy"), null);
    assert.equal(button.getAttribute("aria-disabled"), null);
    assert.equal(button.disabled, false);
    assert.equal(byClass(button, "orbit-ui-spinner").length, 0);
    assert.equal(button.listeners.filter(entry => entry.capture).length, 0);
  });

  it("a write that outlasts the deadline is not given up: onSlow runs once, the control stays busy, the signal stays open and the promise settles with the write", async () => {
    const { clock, doc, loading, kit } = environment();
    const button = kit.button(doc.body, { label: "Save" });
    for (const [answer, settle] of [["written", (resolve, reject) => resolve("written")], ["refused", (resolve, reject) => reject(new Error("refused"))]]) {
      let signal = null, finish = null, slow = 0, outcome = "pending";
      const running = loading.runBusy(button, context => { signal = context.signal; return new Promise((resolve, reject) => { finish = () => settle(resolve, reject); }); }, { deadlineMs: 2000, onSlow: () => { slow += 1; } });
      void running.then(value => { outcome = value; }, error => { outcome = error.message; });
      await clock.advance(1999);
      assert.equal(slow, 0);
      await clock.advance(60000);
      assert.deepEqual([slow, outcome, signal.aborted, button.getAttribute("aria-disabled")], [1, "pending", false, "true"]);
      finish();
      await clock.advance(0);
      assert.deepEqual([outcome, button.getAttribute("aria-disabled")], [answer, null]);
    }
    assert.equal(clock.pending, 0);
  });

  it("a task that never settles ends at the deadline: the control is restored, the promise rejects with ORBIT_LOAD_TIMEOUT and the task's signal aborts", async () => {
    const { clock, doc, loading, kit, loadState } = environment();
    const button = kit.button(doc.body, { label: "Publish" });
    let signal = null;
    const running = loading.runBusy(button, context => { signal = context.signal; return new Promise(() => {}); }, { deadlineMs: 2000 });
    const outcome = running.then(() => "resolved", error => error);
    await clock.advance(1999);
    assert.ok(button.classList.contains("is-busy"));
    await clock.advance(1);
    const error = await outcome;
    assert.equal(error.code, loadState.LOAD_TIMEOUT_CODE);
    assert.equal(signal.aborted, true);
    assert.ok(!button.classList.contains("is-pressed") && !button.classList.contains("is-busy"));
    assert.equal(byClass(button, "orbit-ui-spinner").length, 0);
    assert.equal(clock.pending, 0);
  });

  it("runBusy without a control still ends its task at the deadline", async () => {
    const { loading, loadState } = environment();
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const running = loading.runBusy(null, () => new Promise(() => {}), { deadlineMs: 500 });
      const outcome = running.then(() => "resolved", error => error.code);
      mock.timers.tick(500);
      assert.equal(await outcome, loadState.LOAD_TIMEOUT_CODE);
      assert.equal(await loading.runBusy(undefined, () => 7), 7);
    } finally {
      mock.timers.reset();
    }
  });

  it("a region with content keeps it, not dimmed, and shows the progress line only after the progress delay", async () => {
    const env = environment();
    const { clock, loading } = env;
    const { host, state, content } = surfaceHarness(env);
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].resolve(["a", "b"]);
    await settle();
    assert.equal(content.hidden, false);
    assert.equal(content.textContent, "a,b");
    const writesBefore = content.attributeWrites.length;
    void state.request(run);
    assert.equal(state.snapshot.phase, "refreshing");
    assert.equal(content.hidden, false);
    assert.equal(content.textContent, "a,b");
    assert.equal(content.attributeWrites.length, writesBefore);
    assert.equal(content.className, "orbit-ui-load-content");
    assert.equal(skeletonOf(host), null);
    assert.equal(host.getAttribute("aria-busy"), null);
    const line = progressOf(host);
    assert.equal(line.hidden, true);
    assert.equal(host.children[0], line);
    await clock.advance(loading.PROGRESS_DELAY_MS - 1);
    assert.equal(line.hidden, true);
    await clock.advance(1);
    assert.equal(line.hidden, false);
    assert.equal(line.getAttribute("role"), "progressbar");
    assert.equal(line.getAttribute("aria-label"), "Statistics");
    assert.equal(statusOf(host).textContent, "");
    await clock.advance(loading.SLOW_NOTICE_MS - loading.PROGRESS_DELAY_MS);
    assert.equal(statusOf(host).textContent, "正在更新…");
    calls[1].resolve(["a", "b", "c"]);
    await settle();
    assert.equal(progressOf(host), null);
    assert.equal(statusOf(host).textContent, "");
    assert.equal(content.textContent, "a,b,c");
    assert.equal(env.clock.pending, 0);
  });

  it("no flash: a refresh that ends within the progress delay shows no indicator", async () => {
    const env = environment();
    const { host, state } = surfaceHarness(env, { value: ["stored"] });
    const step = deferred();
    void state.request(() => step.promise);
    const line = progressOf(host);
    await env.clock.advance(100);
    step.resolve(["fresh"]);
    await settle();
    assert.equal(line.hidden, true);
    assert.equal(line.isConnected, false);
    assert.equal(progressOf(host), null);
    await env.clock.advance(5000);
    assert.equal(statusOf(host).textContent, "");
    assert.equal(env.clock.pending, 0);
  });

  it("an empty region shows its skeleton from the first frame, says Loading after a second, and the content replaces it", async () => {
    const env = environment();
    const { host, state, content } = surfaceHarness(env, { skeleton: { shape: "rows", count: 4 } });
    const { run, calls } = controlledRun();
    void state.request(run);
    const shape = skeletonOf(host);
    assert.ok(shape, "the skeleton is drawn in the same call that starts the load");
    assert.equal(shape.getAttribute("aria-hidden"), "true");
    assert.equal(byClass(shape, "orbit-ui-skeleton-row").length, 4);
    assert.equal(host.getAttribute("aria-busy"), "true");
    assert.equal(content.hidden, true);
    assert.equal(progressOf(host), null);
    await env.clock.advance(env.loading.SLOW_NOTICE_MS - 1);
    assert.equal(statusOf(host).textContent, "");
    await env.clock.advance(1);
    assert.equal(statusOf(host).textContent, "正在加载…");
    calls[0].resolve(["row"]);
    await settle();
    assert.equal(skeletonOf(host), null);
    assert.equal(host.getAttribute("aria-busy"), null);
    assert.equal(content.hidden, false);
    assert.equal(statusOf(host).textContent, "");
    assert.equal(host.getAttribute("data-load-phase"), "ready");
  });

  it("R2: a load that never settles ends in an error state with Retry at the deadline, and Retry loads again", async () => {
    const env = environment();
    const { host, state } = surfaceHarness(env);
    let runs = 0;
    void state.request(() => { runs++; return new Promise(() => {}); });
    await env.clock.advance(env.loadState.LOAD_DEADLINE_MS - 1);
    assert.ok(skeletonOf(host));
    await env.clock.advance(1);
    assert.equal(state.busy, false);
    assert.equal(skeletonOf(host), null);
    const box = errorOf(host);
    assert.ok(box);
    assert.ok(!box.classList.contains("mod-inline"));
    assert.equal(box.getAttribute("role"), "alert");
    assert.ok(box.textContent.includes("加载用时过长。"));
    const retry = retryOf(box);
    assert.equal(retry.textContent, "重试");
    retry.click();
    assert.equal(runs, 2);
    assert.equal(errorOf(host), null);
    assert.ok(skeletonOf(host));
  });

  it("a failed refresh keeps the content and shows the error beside it with Retry", async () => {
    const env = environment();
    const { host, state, content } = surfaceHarness(env, { value: ["kept"] });
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].reject(new Error("Git 正忙。"));
    await settle();
    assert.equal(content.hidden, false);
    assert.equal(content.textContent, "kept");
    const box = errorOf(host);
    assert.ok(box.classList.contains("mod-inline"));
    assert.ok(host.children.indexOf(box) < host.children.indexOf(content), "the error line sits above the content it keeps");
    assert.ok(box.textContent.includes("Git 正忙。"));
    retryOf(box).click();
    assert.equal(calls.length, 2);
    assert.equal(errorOf(host), null);
    assert.equal(content.textContent, "kept");
  });

  it("a quiet request is silent: no progress line, no status text, the content updates in place, and a failure goes to diagnostics only", async () => {
    const env = environment();
    const pushed = [];
    const reported = [];
    env.doc.defaultView.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
    env.doc.defaultView.reportError = error => reported.push(error);
    const { host, state, content, drawn } = surfaceHarness(env, { value: ["kept"] });
    const { run, calls } = controlledRun();
    const writesBefore = content.attributeWrites.length;
    void state.request(run, { quiet: true, coalesce: true });
    calls[0].context.progress({ done: 1, total: 4, partial: ["kept", "part"] });
    await env.clock.advance(env.loading.SLOW_NOTICE_MS * 2);
    assert.equal(progressOf(host), null);
    assert.equal(statusOf(host).textContent, "");
    assert.equal(host.getAttribute("aria-busy"), null);
    calls[0].resolve(["kept", "new"]);
    await settle();
    assert.equal(oneByClass(host, "orbit-ui-load-content"), content);
    assert.equal(content.textContent, "kept,new");
    assert.equal(content.attributeWrites.length, writesBefore);
    assert.equal(byClass(host, "orbit-ui-reveal").length, 0);
    assert.deepEqual(drawn.at(-1), ["kept", "new"]);
    void state.request(run, { quiet: true, coalesce: true });
    calls[1].reject(new Error("offline"));
    await settle();
    assert.equal(state.snapshot.phase, "error");
    assert.equal(errorOf(host), null);
    assert.equal(statusOf(host).textContent, "");
    assert.equal(content.textContent, "kept,new");
    assert.equal(progressOf(host), null);
    assert.deepEqual(pushed.map(record => [record.level, record.event, record.data.label, record.data.error.message]), [["error", env.loading.LOAD_QUIET_FAILED_EVENT, "Statistics", "offline"]]);
    assert.deepEqual(reported, []);
    state.retry();
    calls[2].reject(new Error("still offline"));
    await settle();
    assert.equal(pushed.length, 2);
    delete env.doc.defaultView.app;
    void state.request(run, { quiet: true });
    calls[3].reject(new Error("no sink"));
    await settle();
    assert.deepEqual(reported.map(error => error.message), ["no sink"]);
    assert.equal(errorOf(host), null);
  });

  it("a system error is never shown: the surface says that it could not load, a failed retry of a save that it was not saved, and diagnostics get the messages", async () => {
    const env = environment(), pushed = [];
    env.doc.defaultView.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
    const { host, state } = surfaceHarness(env, { label: "Statistics" });
    const { run, calls } = controlledRun();
    const system = code => Object.assign(new Error(`${code}: failed, open '/Users/a/Vault/x.json'`), { code, errno: -1, syscall: "open" });
    void state.request(run);
    calls[0].reject(system("ENOENT"));
    await settle();
    assert.ok(errorOf(host).textContent.includes("无法加载。"));
    assert.equal(errorOf(host).textContent.includes("ENOENT"), false);
    const item = env.kit.el(env.doc.body, "div");
    env.loading.markFailed(item, { message: "未保存。", retry: () => Promise.reject(system("EACCES")) });
    retryOf(item).click();
    await settle();
    assert.equal(item.querySelector(".orbit-ui-mark-failed-text").textContent, "未保存。");
    assert.deepEqual(pushed.map(record => [record.level, record.event, record.data.error.code]), [["error", "load.failed", "ENOENT"], ["error", "save.failed", "EACCES"]]);
  });

  it("load and save failures do not expose paths embedded in untyped messages", async () => {
    const env = environment(), records = [];
    env.doc.defaultView.app = { orbitDiagnostics: { push: record => records.push(record) } };
    const { host, state } = surfaceHarness(env);
    const message = "Read failed in /home/reader/客户/draft.md";
    await state.request(async () => { throw new Error(message); });
    const item = env.kit.el(env.doc.body, "div");
    env.loading.markFailed(item, { retry: async () => { throw new Error(message); } });
    retryOf(item).click();
    await settle();
    assert.doesNotMatch(errorOf(host).textContent + item.textContent, /客户/);
    assert.deepEqual(records.map(record => [record.event, record.data.error.message]), [["load.failed", message], ["save.failed", message]]);
  });

  it("a quiet first load is silent too: its skeleton holds the place, and its failure leaves no error state", async () => {
    const env = environment();
    const pushed = [];
    env.doc.defaultView.app = { orbitDiagnostics: { push: record => pushed.push(record) } };
    const { host, state } = surfaceHarness(env);
    const { run, calls } = controlledRun();
    void state.request(run, { quiet: true });
    await env.clock.advance(env.loading.SLOW_NOTICE_MS);
    assert.ok(skeletonOf(host));
    assert.equal(progressOf(host), null);
    assert.equal(statusOf(host).textContent, "");
    calls[0].reject(new Error("offline"));
    await settle();
    assert.equal(skeletonOf(host), null);
    assert.equal(errorOf(host), null);
    assert.equal(pushed.length, 1);
    assert.equal(env.clock.pending, 0);
  });

  it("streaming: the first chunk replaces skeleton rows, the rest keeps its skeleton, and one progress line shows the share without restarting", async () => {
    const env = environment();
    const { host, state, content } = surfaceHarness(env);
    const { run, calls } = controlledRun();
    void state.request(run);
    const { progress } = calls[0].context;
    progress({ partial: ["day 1"], done: 1, total: 4 });
    assert.equal(content.hidden, false);
    assert.equal(content.textContent, "day 1");
    const shape = skeletonOf(host);
    assert.ok(shape);
    assert.ok(host.children.indexOf(shape) > host.children.indexOf(content));
    const line = progressOf(host);
    assert.equal(line.style.getPropertyValue("--orbit-ui-progress"), "0.25");
    assert.equal(line.getAttribute("aria-valuenow"), "25");
    assert.ok(!line.classList.contains("is-indeterminate"));
    await env.clock.advance(env.loading.PROGRESS_DELAY_MS);
    progress({ partial: ["day 1", "day 2"], done: 2, total: 4 });
    assert.equal(progressOf(host), line);
    assert.equal(line.hidden, false);
    assert.equal(line.getAttribute("aria-valuenow"), "50");
    assert.equal(content.textContent, "day 1,day 2");
    calls[0].resolve(["day 1", "day 2", "day 3", "day 4"]);
    await settle();
    assert.equal(skeletonOf(host), null);
    assert.equal(progressOf(host), null);
  });

  it("coalesced refreshes keep one progress line on screen across the joined runs; it is never restarted", async () => {
    const env = environment();
    const { host, state } = surfaceHarness(env, { value: ["stored"] });
    const { run, calls } = controlledRun();
    void state.request(run, { coalesce: true });
    await env.clock.advance(env.loading.PROGRESS_DELAY_MS);
    const line = progressOf(host);
    assert.equal(line.hidden, false);
    void state.request(run, { coalesce: true });
    calls[0].resolve(["first"]);
    await settle();
    assert.equal(calls.length, 2);
    assert.equal(progressOf(host), line);
    assert.equal(line.hidden, false);
    calls[1].resolve(["second"]);
    await settle();
    assert.equal(progressOf(host), null);
    assert.equal(oneByClass(host, "orbit-ui-load-content").textContent, "second");
  });

  it("a stream that times out keeps its partial content with an error line", async () => {
    const env = environment();
    const { host, state, content } = surfaceHarness(env, { deadlineMs: 3000 });
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].context.progress({ partial: ["first chunk"], done: 1, total: 3 });
    await env.clock.advance(3000);
    assert.equal(content.textContent, "first chunk");
    assert.equal(content.hidden, false);
    assert.equal(skeletonOf(host), null);
    assert.ok(errorOf(host).classList.contains("mod-inline"));
    assert.ok(errorOf(host).textContent.includes("加载用时过长。"));
  });

  it("nothing covers content that is on screen: a refresh adds no skeleton, spinner or overlay", async () => {
    const env = environment();
    const { host, state, content } = surfaceHarness(env, { value: ["on screen"] });
    void state.request(() => new Promise(() => {}));
    await env.clock.advance(env.loading.SLOW_NOTICE_MS + 10);
    assert.equal(skeletonOf(host), null);
    assert.equal(byClass(host, "orbit-ui-spinner").length, 0);
    assert.equal(content.hidden, false);
    const kinds = host.children.map(node => node.className.split(" ")[0]);
    assert.deepEqual(kinds, ["orbit-ui-progress-line", "orbit-ui-load-content", "orbit-ui-status-line"]);
  });

  it("R3: a render that throws leaves no busy state; the state turns into an error and the surface shows it with Retry", async () => {
    const env = environment();
    let calls = 0;
    const { host, state, content } = surfaceHarness(env, {
      render: (target, value) => {
        calls++;
        if (value === "bad") throw new Error("Could not draw the chart.");
        target.textContent = value;
      },
    });
    await state.request(() => "bad");
    assert.equal(state.busy, false);
    assert.equal(state.snapshot.phase, "error");
    assert.equal(state.snapshot.error.message, "Could not draw the chart.");
    assert.equal(content.hidden, true);
    const box = errorOf(host);
    assert.ok(!box.classList.contains("mod-inline"));
    assert.ok(retryOf(box));
    assert.equal(calls, 1);
    await state.request(() => "good");
    assert.equal(content.hidden, false);
    assert.equal(content.textContent, "good");
    assert.equal(errorOf(host), null);
  });

  it("a loader that changes and returns the same object is drawn again once its request settles, and not on every progress step", async () => {
    const env = environment();
    const rows = ["a"];
    const { state, drawn } = surfaceHarness(env, { render: (target, value) => { drawn.push([...value]); target.textContent = value.join(","); } });
    await state.request(() => rows);
    const { run, calls } = controlledRun();
    void state.request(run);
    calls[0].context.progress({ done: 1, total: 2 });
    calls[0].context.progress({ done: 2, total: 2 });
    rows.push("b");
    calls[0].resolve(rows);
    await settle();
    assert.deepEqual(drawn, [["a"], ["a", "b"]]);
  });

  it("an empty result draws the empty state, and a refresh keeps it on screen with a progress line instead of a skeleton", async () => {
    const env = environment();
    const { host, state, content } = surfaceHarness(env, { isEmpty: value => value.length === 0 });
    await state.request(() => []);
    const empty = oneByClass(host, "orbit-ui-load-empty");
    assert.ok(empty);
    assert.ok(empty.textContent.includes("暂无内容。"));
    assert.equal(content.hidden, true);
    const step = deferred();
    void state.request(() => step.promise);
    assert.equal(skeletonOf(host), null);
    assert.equal(oneByClass(host, "orbit-ui-load-empty"), empty);
    await env.clock.advance(env.loading.PROGRESS_DELAY_MS);
    assert.equal(progressOf(host).hidden, false);
    step.resolve(["now there is one"]);
    await settle();
    assert.equal(oneByClass(host, "orbit-ui-load-empty"), null);
    assert.equal(content.hidden, false);
  });

  it("a request that does not keep its value replaces the content by the skeleton", async () => {
    const env = environment();
    const { host, state, content } = surfaceHarness(env, { value: ["7 days"] });
    void state.request(() => new Promise(() => {}), { keepValue: false });
    assert.equal(content.hidden, true);
    assert.ok(skeletonOf(host));
    assert.equal(progressOf(host), null);
  });

  it("a custom skeleton, empty state and error renderer receive their hosts and the retry action", async () => {
    const env = environment();
    const seen = [];
    const { host, state } = surfaceHarness(env, {
      isEmpty: value => value === "none",
      skeleton: target => { seen.push("skeleton"); target.textContent = "custom skeleton"; },
      renderEmpty: target => { seen.push("empty"); target.textContent = "custom empty"; },
      renderError: (target, error, context) => { seen.push(["error", error.message, context.kept, typeof context.retry]); target.textContent = "custom error"; },
    });
    const step = deferred();
    void state.request(() => step.promise);
    assert.equal(oneByClass(host, "orbit-ui-load-skeleton").textContent, "custom skeleton");
    step.reject(new Error("broken"));
    await settle();
    assert.equal(errorOf(host).textContent, "custom error");
    await state.request(() => "none");
    assert.equal(oneByClass(host, "orbit-ui-load-empty").textContent, "custom empty");
    assert.deepEqual(seen, ["skeleton", ["error", "broken", false, "function"], "skeleton", "empty"]);
  });

  it("destroy leaves no timer, listener or indicator behind and ignores later updates", async () => {
    const env = environment();
    const { host, state, view, content } = surfaceHarness(env, { value: ["kept"] });
    void state.request(() => new Promise(() => {}));
    await env.clock.advance(env.loading.PROGRESS_DELAY_MS);
    assert.ok(progressOf(host));
    state.destroy();
    view.destroy();
    assert.equal(env.clock.pending, 0);
    assert.equal(progressOf(host), null);
    assert.equal(statusOf(host), null);
    assert.equal(skeletonOf(host), null);
    assert.equal(countListeners(host), 0);
    view.update({ phase: "loading", value: null, error: null, progress: null, requestId: 9, quiet: false, at: 0 });
    assert.equal(skeletonOf(host), null);
    assert.equal(content.textContent, "kept");
    assert.equal(env.clock.pending, 0);
  });

  it("skeleton draws each shape as one aria-hidden pulse root with a bounded count, and rows follow the list's grid", () => {
    const { doc, loading } = environment();
    for (const shape of loading.SKELETON_SHAPES) {
      const drawn = loading.skeleton(doc.body, { shape, count: 2, avatar: true });
      assert.equal(drawn.el.className, `orbit-ui-skeleton mod-${shape}`);
      assert.equal(drawn.el.getAttribute("aria-hidden"), "true");
      assert.equal(byClass(drawn.el, "orbit-ui-skeleton").length, 0, "one pulse root, no nested pulses");
      assert.ok(byClass(drawn.el, "orbit-ui-skeleton-bar").length > 0);
      drawn.remove();
      assert.equal(drawn.el.isConnected, false);
    }
    const rows = loading.skeleton(doc.body, { count: 3, cols: "minmax(0, 1fr) repeat(2, 80px) [end] auto", avatar: true });
    assert.equal(rows.el.style.getPropertyValue("--orbit-ui-cols"), "minmax(0, 1fr) repeat(2, 80px) [end] auto");
    const first = byClass(rows.el, "orbit-ui-skeleton-row")[0];
    assert.equal(byClass(first, "orbit-ui-skeleton-avatar").length, 1);
    assert.equal(byClass(first, "orbit-ui-skeleton-bar").length, 3, "four tracks: the avatar and three bars");
    const numbered = loading.skeleton(doc.body, { cols: 3 });
    assert.equal(byClass(byClass(numbered.el, "orbit-ui-skeleton-row")[0], "orbit-ui-skeleton-bar").length, 3);
    const counted = loading.skeleton(doc.body, { cols: "2" });
    assert.equal(counted.el.style.getPropertyValue("--orbit-ui-cols"), "minmax(0, 1fr) minmax(0, 72px)");
    assert.equal(numbered.el.style.getPropertyValue("--orbit-ui-cols"), "minmax(0, 1fr) minmax(0, 72px) minmax(0, 72px)");
    const inherited = loading.skeleton(doc.body, {});
    assert.equal(inherited.el.style.getPropertyValue("--orbit-ui-cols"), "", "without cols the rows inherit the list's grid");
    assert.equal(byClass(inherited.el, "orbit-ui-skeleton-row").length, 3);
    const many = loading.skeleton(doc.body, { count: 10000, shape: "unknown" });
    assert.equal(many.el.className, "orbit-ui-skeleton mod-rows");
    assert.equal(byClass(many.el, "orbit-ui-skeleton-row").length, loading.SKELETON_MAX_ITEMS);
    assert.equal(byClass(loading.skeleton(doc.body, { count: 0 }).el, "orbit-ui-skeleton-row").length, 1);
  });

  it("progressLine sits on its edge, is named, waits for the progress delay, switches between indeterminate and a share, and done() leaves nothing", async () => {
    const { clock, doc, loading } = environment();
    const host = doc.body.appendChild(doc.createElement("div"));
    host.appendChild(doc.createElement("p"));
    const top = loading.progressLine(host);
    const bottom = loading.progressLine(host, { edge: "bottom", label: "Sync" });
    assert.equal(host.firstChild, top.el);
    assert.equal(host.lastElementChild, bottom.el);
    assert.equal(top.el.getAttribute("data-edge"), "top");
    assert.equal(bottom.el.getAttribute("data-edge"), "bottom");
    assert.equal(top.el.getAttribute("aria-label"), "正在加载…");
    assert.equal(bottom.el.getAttribute("aria-label"), "Sync");
    assert.ok(top.el.classList.contains("is-indeterminate"));
    assert.equal(top.el.hidden, true);
    await clock.advance(loading.PROGRESS_DELAY_MS);
    assert.equal(top.el.hidden, false);
    top.set(0.5);
    top.set(7);
    assert.equal(top.el.style.getPropertyValue("--orbit-ui-progress"), "1");
    assert.equal(top.el.getAttribute("aria-valuenow"), "100");
    top.set(null);
    assert.ok(top.el.classList.contains("is-indeterminate"));
    assert.equal(top.el.getAttribute("aria-valuenow"), null);
    top.done();
    top.done();
    bottom.done();
    top.set(0.3);
    assert.equal(top.el.isConnected, false);
    assert.equal(bottom.el.isConnected, false);
    assert.equal(clock.pending, 0);
  });

  it("reveal staggers at most max nodes and removes its marks after the animation, or at once on cancel", async () => {
    const { clock, doc, loading } = environment();
    const nodes = Array.from({ length: 10 }, () => doc.body.appendChild(doc.createElement("div")));
    loading.reveal(nodes);
    const marked = nodes.filter(node => node.classList.contains("orbit-ui-reveal"));
    assert.equal(marked.length, loading.REVEAL_MAX_NODES);
    assert.deepEqual(marked.map(node => node.style.getPropertyValue("--orbit-ui-reveal-delay")), marked.map((node, index) => `${index * loading.REVEAL_STAGGER_MS}ms`));
    assert.ok(!nodes[9].classList.contains("orbit-ui-reveal"));
    await clock.advance((loading.REVEAL_MAX_NODES - 1) * loading.REVEAL_STAGGER_MS + loading.REVEAL_DURATION_MS);
    assert.ok(nodes[0].classList.contains("orbit-ui-reveal"), "marks stay until the last reveal has ended");
    await clock.advance(100);
    assert.equal(nodes.filter(node => node.classList.contains("orbit-ui-reveal")).length, 0);
    assert.equal(nodes[3].style.getPropertyValue("--orbit-ui-reveal-delay"), "");
    const handle = loading.reveal(nodes.slice(0, 2), { stagger: 30, max: 1 });
    assert.ok(nodes[0].classList.contains("orbit-ui-reveal") && !nodes[1].classList.contains("orbit-ui-reveal"));
    handle.cancel();
    assert.ok(!nodes[0].classList.contains("orbit-ui-reveal"));
    assert.equal(clock.pending, 0);
    loading.reveal([]).cancel();
    loading.reveal(nodes[4]).cancel();
  });

  it("statusLine is a polite status region; clearAfterMs clears it, and clear() ends its timer", async () => {
    const { clock, doc, loading } = environment();
    const status = loading.statusLine(doc.body);
    assert.equal(status.el.getAttribute("role"), "status");
    assert.equal(status.el.getAttribute("aria-live"), "polite");
    status.set("Saved", { tone: "success", clearAfterMs: 2000 });
    assert.equal(status.el.textContent, "Saved");
    assert.equal(status.el.getAttribute("data-tone"), "success");
    await clock.advance(1999);
    assert.equal(status.el.textContent, "Saved");
    await clock.advance(1);
    assert.equal(status.el.textContent, "");
    status.set("Could not save", { tone: "loud", clearAfterMs: 500 });
    assert.equal(status.el.getAttribute("data-tone"), "info");
    status.set("Replaced");
    await clock.advance(1000);
    assert.equal(status.el.textContent, "Replaced", "a newer text cancels the older clear");
    status.set("Gone soon", { clearAfterMs: 300 });
    status.clear();
    assert.equal(status.el.textContent, "");
    assert.equal(clock.pending, 0);
  });

  it("markPending mutes an optimistic item and names its state for screen readers; clearMark restores it", () => {
    const { doc, loading } = environment();
    const item = doc.body.appendChild(doc.createElement("li"));
    item.appendChild(doc.createElement("p")).textContent = "A comment";
    loading.markPending(item);
    assert.ok(item.classList.contains("orbit-ui-optimistic") && item.classList.contains("is-pending"));
    const note = oneByClass(item, "orbit-ui-mark-pending");
    assert.ok(note.classList.contains("orbit-ui-sr"));
    assert.equal(note.textContent, "正在保存…");
    loading.markPending(item);
    assert.equal(byClass(item, "orbit-ui-mark-pending").length, 1);
    loading.clearMark(item);
    assert.ok(!item.classList.contains("orbit-ui-optimistic") && !item.classList.contains("is-pending"));
    assert.equal(item.children.length, 1);
    assert.equal(item.textContent, "A comment");
  });

  it("markFailed shows the message with an inline Retry that runs through runBusy, and a failed retry keeps the item failed", async () => {
    const { clock, doc, loading } = environment();
    const item = doc.body.appendChild(doc.createElement("li"));
    loading.markPending(item);
    const attempts = [];
    const retry = () => { const step = deferred(); attempts.push(step); return step.promise; };
    loading.markFailed(item, { retry, message: "Could not be sent." });
    assert.ok(item.classList.contains("is-failed") && !item.classList.contains("is-pending"));
    assert.equal(byClass(item, "orbit-ui-mark-pending").length, 0);
    const mark = oneByClass(item, "orbit-ui-mark-failed");
    assert.equal(mark.getAttribute("role"), "alert");
    assert.ok(mark.textContent.startsWith("Could not be sent."));
    const button = retryOf(mark);
    button.click();
    assert.equal(attempts.length, 1);
    assert.ok(button.classList.contains("is-pressed"));
    button.click();
    assert.equal(attempts.length, 1, "a second press while the retry runs is refused");
    attempts[0].reject(new Error("仍然离线。"));
    await settle();
    assert.equal(byClass(item, "orbit-ui-mark-failed").length, 1);
    assert.ok(oneByClass(item, "orbit-ui-mark-failed").textContent.startsWith("仍然离线。"));
    loading.markFailed(item);
    assert.ok(oneByClass(item, "orbit-ui-mark-failed").textContent.startsWith("未保存。"));
    assert.equal(retryOf(item), null);
    loading.clearMark(item);
    assert.equal(item.children.length, 0);
    await clock.advance(loading.BUSY_DELAY_MS * 2);
    assert.equal(clock.pending, 0);
  });

  it("every helper asks for the loading layer of its own document, so a pop-out window gets its own sheet", () => {
    const { doc, loading, clock } = environment();
    const popout = createDocument(clock);
    assert.equal(globalThis.document, undefined);
    assert.equal(globalThis.window, undefined);
    const layers = target => target.head.children.filter(node => node.tagName === "STYLE").map(node => node.getAttribute("data-orbit-kit")).filter(Boolean);
    const firstLayers = ["tokens", "base", "loading", "overlay", "controls"];
    loading.skeleton(popout.body);
    assert.deepEqual(layers(popout), firstLayers);
    assert.deepEqual(layers(doc), []);
    loading.statusLine(doc.body);
    loading.progressLine(doc.body).done();
    loading.markPending(doc.body.appendChild(doc.createElement("div")));
    assert.deepEqual(layers(doc), firstLayers);
    const sheet = doc.head.children.find(node => node.getAttribute("data-orbit-kit") === "loading");
    assert.equal(sheet.textContent, fs.readFileSync(path.join(ROOT, "styles/loading.css"), "utf8"));
  });

  it("the kit's own words come from the shared Chinese catalog under English keys", () => {
    const { orbit } = environment();
    orbit("ui/loading.js");
    const { t } = orbit("runtime/i18n.js");
    const catalog = orbit("locales/shared/loading.js");
    for (const key of ["Retry", "Loading…", "Updating…", "Loading took too long.", "Could not load.", "Nothing to show.", "Saving…", "Not saved."]) {
      assert.ok(Object.hasOwn(catalog, key), key);
      assert.equal(t(key), catalog[key]);
      assert.match(catalog[key], /[一-鿿]/);
    }
  });
});
