import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

export const settingsPath = ".obsidian/plugins/orbit-diagrams/data.json";

export async function createDiagrams(t, {
  files, plugins, globals, pele, mermaid, loadMermaid, markdownRenderer, trustMermaid = true, apiVersion = "1.14.5",
} = {}) {
  const host = createObsidian({
    files, globals,
    obsidian: {
      moment: { locale: () => "en" },
      requireApiVersion: version => version.localeCompare(apiVersion, "en", { numeric: true }) <= 0,
      MarkdownRenderer: markdownRenderer,
      loadMermaid: loadMermaid ?? (async () => mermaid ?? {
        detectType: () => "flowchart-v2",
        initialize() {},
        registerExternalDiagrams() {},
        async render(id) { return { svg: `<svg id="${id}"></svg>`, diagramType: "flowchart-v2" }; },
      }),
    },
  });
  const { app, clock, dom, workspace } = host;
  const { window: win, document: doc } = dom;
  const { source } = host.sandbox();
  const manifest = source("diagrams/manifest.json");
  const unload = () => host.unload(manifest.id);
  t.after(async () => {
    try {
      await unload();
      assert.deepEqual(dom.observers().map(entry => entry.kind), [], "unload stops all diagram observers");
    } finally {
      await host.dispose();
      clock.assertIdle();
      clock.dispose();
    }
  });
  app.saveLocalStorage("mermaid-vault-trust", trustMermaid);
  Object.assign(app.plugins.plugins, plugins);
  if (pele) win.pele = pele;
  if (files) await host.vault.load();
  const DiagramsPlugin = source("diagrams/src/plugin.js");
  return {
    ...host, source, doc, win, DiagramsPlugin, unload,
    load: () => host.load({ ...manifest, Plugin: DiagramsPlugin }),
    async layout() {
      await workspace.loadLayout();
      await clock.advance(0);
    },
  };
}

export async function startDiagrams(t, options) {
  const env = await createDiagrams(t, options);
  const plugin = await env.load();
  return { ...env, plugin };
}

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describeApp, describeDocument, describeElement, printsAs } from "../../orbit-testkit/print.mjs";

const require = createRequire(import.meta.url);
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

const entry = fileURLToPath(new URL("../src/plugin.js", import.meta.url));

const MODULES = [
  "mermaid-config",
  "heatmap",
  "full-view",
  "folder-map",
];

function createFakeElement(tag, ownerDocument) {
  const attrs = new Map();
  const classes = new Set();
  const styleMap = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tag || "div").toLowerCase(),
    nodeType: 1,
    ownerDocument,
    parentElement: null,
    children: [],
    childNodes: [],
    clientWidth: 640,
    clientHeight: 400,
    scrollTop: 0,
    textContent: "",
    viewBox: { baseVal: { x: 0, y: 0, width: 400, height: 300 } },
    style: {
      setProperty(k, v) { styleMap.set(k, String(v)); },
      getPropertyValue(k) { return styleMap.get(k) || ""; },
      removeProperty(k) { styleMap.delete(k); },
      get width() { return styleMap.get("width") || ""; },
      set width(v) { styleMap.set("width", String(v)); },
      get color() { return styleMap.get("color") || ""; },
      set color(v) { styleMap.set("color", String(v)); },
      get fontFamily() { return styleMap.get("font-family") || ""; },
      set fontFamily(v) { styleMap.set("font-family", String(v)); },
      get cssText() { return styleMap.get("cssText") || ""; },
      set cssText(v) { styleMap.set("cssText", String(v)); },
      get visibility() { return styleMap.get("visibility") || ""; },
      set visibility(v) { styleMap.set("visibility", String(v)); },
      get position() { return styleMap.get("position") || ""; },
      set position(v) { styleMap.set("position", String(v)); },
      get display() { return styleMap.get("display") || ""; },
      set display(v) { styleMap.set("display", String(v)); },
      get maxWidth() { return styleMap.get("max-width") || ""; },
      set maxWidth(v) { styleMap.set("max-width", String(v)); },
      get height() { return styleMap.get("height") || ""; },
      set height(v) { styleMap.set("height", String(v)); },
      get marginInline() { return styleMap.get("margin-inline") || ""; },
      set marginInline(v) { styleMap.set("margin-inline", String(v)); },
      get transform() { return styleMap.get("transform") || ""; },
      set transform(v) { styleMap.set("transform", String(v)); },
    },
    classList: {
      add(...names) { for (const n of names) for (const part of String(n).split(/\s+/).filter(Boolean)) classes.add(part); },
      remove(...names) { for (const n of names) for (const part of String(n).split(/\s+/).filter(Boolean)) classes.delete(part); },
      toggle(name, force) {
        if (force === undefined) force = !classes.has(name);
        if (force) classes.add(name);
        else classes.delete(name);
      },
      contains(name) { return classes.has(name); },
    },
    get className() { return [...classes].join(" "); },
    set className(val) {
      classes.clear();
      el.classList.add(val);
    },
    get id() { return attrs.get("id") || ""; },
    set id(val) { attrs.set("id", String(val)); },
    get attributes() {
      return [...attrs.entries()].map(([name, value]) => ({ name, value }));
    },
    setAttribute(name, value) {
      if (name === "class") el.className = value;
      else attrs.set(name, String(value));
    },
    getAttribute(name) {
      if (name === "class") return el.className;
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      if (name === "style") styleMap.clear();
      else attrs.delete(name);
    },
    get isConnected() {
      let cur = el;
      while (cur) {
        if (cur === ownerDocument.body) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    get firstElementChild() { return el.children[0] || null; },
    contains(node) {
      for (let cur = node; cur; cur = cur.parentElement) if (cur === el) return true;
      return false;
    },
    appendChild(child) {
      if (child.nodeType === 11) {
        for (const moved of [...child.children]) el.appendChild(moved);
        return child;
      }
      if (child.parentElement) child.remove();
      child.parentElement = el;
      el.children.push(child);
      el.childNodes.push(child);
      ownerDocument.__notifyMutation?.(el, [child], []);
      return child;
    },
    replaceChildren(...nodes) {
      const removed = [...el.children];
      for (const old of removed) old.parentElement = null;
      el.children = [];
      el.childNodes = [];
      for (const node of nodes) el.appendChild(node);
      ownerDocument.__notifyMutation?.(el, nodes, removed);
    },
    replaceWith(next) {
      const parent = el.parentElement;
      if (!parent) return;
      const idx = parent.children.indexOf(el);
      if (idx < 0) return;
      el.parentElement = null;
      next.parentElement = parent;
      parent.children[idx] = next;
      parent.childNodes[idx] = next;
    },
    remove() {
      const parent = el.parentElement;
      if (!parent) return;
      parent.children = parent.children.filter((c) => c !== el);
      parent.childNodes = parent.childNodes.filter((c) => c !== el);
      el.parentElement = null;
      ownerDocument.__notifyMutation?.(parent, [], [el]);
    },
    empty() {
      el.replaceChildren();
    },
    addClass(...names) { el.classList.add(...names); },
    removeClass(...names) { el.classList.remove(...names); },
    toggleClass(name, force) { el.classList.toggle(name, force); },
    createDiv(opts) { return el.createEl("div", opts); },
    createSpan(opts) { return el.createEl("span", opts); },
    createEl(childTag, opts = {}) {
      const child = ownerDocument.createElement(childTag);
      if (opts.cls) child.classList.add(opts.cls);
      if (opts.text !== undefined) child.textContent = opts.text;
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
      el.appendChild(child);
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) || []) fn(evt);
    },
    closest(selector) {
      const selectors = String(selector).split(",").map((s) => s.trim()).filter(Boolean);
      let cur = el;
      while (cur) {
        if (selectors.some((sel) => matchesDescendantSelector(cur, null, sel))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    matches(selector) {
      return String(selector).split(",").map((s) => s.trim()).some((sel) => matchesDescendantSelector(el, null, sel));
    },
    querySelectorAll(selector) {
      const out = [];
      const selectors = String(selector).split(",").map((s) => s.trim()).filter(Boolean);
      const walk = (node) => {
        for (const child of node.children) {
          if (selectors.some((sel) => matchesDescendantSelector(child, el, sel))) out.push(child);
          walk(child);
        }
      };
      walk(el);
      return out;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] || null;
    },
    getElementsByClassName(cls) {
      return el.querySelectorAll(`.${cls}`);
    },
    getBoundingClientRect() {
      return { width: el.clientWidth, height: el.clientHeight, top: 10, bottom: 10 + el.clientHeight, left: 0, right: el.clientWidth };
    },
    getBBox() {
      return { x: 0, y: 0, width: el.clientWidth || 300, height: el.clientHeight || 200 };
    },
    getClientRects() { return [{ width: el.clientWidth, height: el.clientHeight }]; },
    getContext() { return null; },
    cloneNode(deep) {
      const copy = createFakeElement(el.tagName, ownerDocument);
      for (const a of el.attributes) copy.setAttribute(a.name, a.value);
      copy.className = el.className;
      copy.textContent = el.textContent;
      if (deep) for (const c of el.children) copy.appendChild(c.cloneNode(true));
      return copy;
    },
    instanceOf() { return false; },
  };
  printsAs(el, describeElement);
  return el;
}

function matchesSimpleSelector(el, sel) {
  const parts = sel.split(/(?=[.#[])/);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith(".")) {
      if (!el.classList.contains(part.slice(1))) return false;
    } else if (part.startsWith("[")) {
      const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part);
      if (!m) return false;
      const val = el.getAttribute(m[1]);
      if (val === null) return false;
      if (m[2] !== undefined && val !== m[2]) return false;
    } else if (part !== "*") {
      if (el.tagName !== part.toLowerCase()) return false;
    }
  }
  return true;
}

function matchesDescendantSelector(el, root, sel) {
  if (sel.startsWith(":scope >")) {
    const sub = sel.slice(":scope >".length).trim();
    return el.parentElement === root && matchesSimpleSelector(el, sub);
  }
  const tokens = sel.trim().split(/\s+/);
  if (!matchesSimpleSelector(el, tokens[tokens.length - 1])) return false;
  if (tokens.length === 1) return true;
  let cur = el.parentElement;
  for (let i = tokens.length - 2; i >= 0; i--) {
    while (cur && !matchesSimpleSelector(cur, tokens[i])) cur = cur.parentElement;
    if (!cur) return false;
    cur = cur.parentElement;
  }
  return true;
}

export function createDomHarness() {
  const observerRecords = [];
  const activeObservers = new Set();

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
    }
    observe(target, options) {
      const rec = { observer: this, target, options: { ...options } };
      this.targets.push(rec);
      this.disconnected = false;
      observerRecords.push(rec);
      activeObservers.add(this);
    }
    disconnect() {
      this.disconnected = true;
      activeObservers.delete(this);
    }
  }

  class FakeResizeObserver {
    constructor(callback) { this.callback = callback; this.observed = new Set(); }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.observed.clear(); }
  }

  class FakeIntersectionObserver {
    constructor(callback) { this.callback = callback; this.observed = new Set(); }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.observed.clear(); }
  }

  const doc = {
    body: null,
    defaultView: null,
    createElement(tag) { return createFakeElement(tag, doc); },
    createElementNS(_ns, tag) { return createFakeElement(tag, doc); },
    createDocumentFragment() {
      const fragment = createFakeElement("#fragment", doc);
      fragment.nodeType = 11;
      return fragment;
    },
    getElementById(id) {
      return doc.body.querySelectorAll(`[id="${id}"]`)[0] || null;
    },
    __notifyMutation(target, addedNodes, removedNodes) {
      const record = { type: "childList", target, addedNodes, removedNodes };
      for (const obs of [...activeObservers]) {
        if (obs.disconnected) continue;
        for (const reg of obs.targets) {
          if (reg.target === target || (reg.options.subtree && isAncestor(reg.target, target))) {
            obs.callback([record]);
            break;
          }
        }
      }
    },
  };
  printsAs(doc, describeDocument);

  function isAncestor(parent, node) {
    let cur = node;
    while (cur) {
      if (cur === parent) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  const win = {
    doc,
    innerHeight: 900,
    MutationObserver: FakeMutationObserver,
    ResizeObserver: FakeResizeObserver,
    IntersectionObserver: FakeIntersectionObserver,
    requestAnimationFrame(fn) { return setTimeout(fn, 0); },
    cancelAnimationFrame(id) { clearTimeout(id); },
    setTimeout,
    clearTimeout,
    getComputedStyle() {
      return { color: "rgb(34, 34, 34)", fontFamily: "sans-serif", paddingLeft: "10px", paddingRight: "10px" };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  win.win = win;
  doc.defaultView = win;
  doc.body = createFakeElement("body", doc);

  return { doc, win, observerRecords, activeObservers, FakeMutationObserver };
}

export function createFolderTree(spec, name = "", parent = null) {
  const folder = {
    name: name || "Vault",
    path: parent ? (parent.isRoot?.() ? name : `${parent.path}/${name}`) : "",
    parent,
    isRoot: () => parent === null,
    children: [],
  };
  for (const [k, v] of Object.entries(spec || {})) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      folder.children.push(createFolderTree(v, k, folder));
    } else {
      folder.children.push({ name: k, path: folder.path ? `${folder.path}/${k}` : k, parent: folder, extension: "md" });
    }
  }
  return folder;
}

function findNode(root, targetPath) {
  if (!targetPath) return root;
  let cur = root;
  for (const part of String(targetPath).split("/").filter(Boolean)) {
    cur = (cur.children || []).find((c) => c.name === part);
    if (!cur) return null;
  }
  return cur;
}

export function createFakeApp({ treeSpec = {}, files = {}, plugins = {}, mermaid = null, trustMermaid = true } = {}) {
  const root = createFolderTree(treeSpec);
  const events = new Map();
  const leaves = [];
  const markdownRenderCalls = [];

  const app = {
    orbitDiagnostics: null,
    loadLocalStorage(k) { return k === "mermaid-vault-trust" ? trustMermaid : null; },
    vault: {
      getName: () => root.name,
      getRoot: () => root,
      getAbstractFileByPath(path) {
        if (path in files) return { path, extension: path.split(".").pop(), name: path.split("/").pop() };
        return findNode(root, path);
      },
      async cachedRead(file) {
        return files[file.path] ?? "";
      },
      on(name, cb) {
        const key = `vault:${name}`;
        if (!events.has(key)) events.set(key, new Set());
        events.get(key).add(cb);
        return { key, cb };
      },
    },
    workspace: {
      _layoutReadyCbs: [],
      on(name, cb) {
        if (!events.has(name)) events.set(name, new Set());
        events.get(name).add(cb);
        return { name, cb };
      },
      offref(ref) {
        events.get(ref?.name || ref?.key)?.delete(ref.cb);
      },
      trigger(name, ...args) {
        for (const cb of events.get(name) || []) cb(...args);
      },
      onLayoutReady(cb) {
        app.workspace._layoutReadyCbs.push(cb);
      },
      flushLayoutReady() {
        while (app.workspace._layoutReadyCbs.length) app.workspace._layoutReadyCbs.shift()();
      },
      iterateAllLeaves(cb) {
        for (const leaf of leaves) cb(leaf);
      },
      _leaves: leaves,
    },
    plugins: { plugins },
    mermaid,
    markdownRenderCalls,
  };
  printsAs(app, describeApp);
  return app;
}

function versionAtLeast(have, want) {
  const a = String(have).split(".").map(Number);
  const b = String(want).split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return true;
}

export function loadDiagrams(names = [], {
  locale = "en",
  dom = createDomHarness(),
  mermaid = null,
  markdownRenderer = null,
  apiVersion = null,
  overrides: extraOverrides = {},
  host: extraHost = {},
} = {}) {
  const prevGlobal = {
    document: globalThis.document,
    window: globalThis.window,
    MutationObserver: globalThis.MutationObserver,
    getComputedStyle: globalThis.getComputedStyle,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    CSS: globalThis.CSS,
    DOMParser: globalThis.DOMParser,
  };

  globalThis.document = dom.doc;
  globalThis.window = dom.win;
  globalThis.MutationObserver = dom.FakeMutationObserver;
  globalThis.getComputedStyle = dom.win.getComputedStyle;
  globalThis.requestAnimationFrame = dom.win.requestAnimationFrame;
  globalThis.cancelAnimationFrame = dom.win.cancelAnimationFrame;
  globalThis.CSS = globalThis.CSS || { escape: (s) => String(s) };

  const postProcessors = [];
  const blockProcessors = new Map();
  const counters = { mermaidLoads: 0 };

  class FakePlugin {
    constructor(app, manifest) {
      this.app = app;
      this.manifest = manifest || { id: "orbit-diagrams", version: "0.0.2" };
      this._cleanups = [];
      this._saved = null;
    }
    async loadData() { return this._saved; }
    async saveData(d) { this._saved = d; }
    register(fn) { this._cleanups.push(fn); }
    registerEvent(ref) { this._cleanups.push(() => this.app?.workspace?.offref?.(ref)); }
    registerDomEvent() {}
    addCommand() {}
    addSettingTab(tab) { this._settingTab = tab; }
    registerMarkdownCodeBlockProcessor(lang, fn) { blockProcessors.set(lang, fn); }
    registerMarkdownPostProcessor(fn) { postProcessors.push(fn); }
  }

  class FakeSetting {
    constructor(containerEl) {
      this.settingEl = containerEl.createDiv({ cls: "setting-item" });
      this.nameEl = this.settingEl.createDiv({ cls: "setting-item-name" });
      this.descEl = this.settingEl.createDiv({ cls: "setting-item-description" });
      this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
      this.disabled = false;
    }
    setName(n) { this.nameEl.textContent = n; return this; }
    setDesc(d) { this.descEl.textContent = d; return this; }
    setHeading() { return this; }
    setDisabled(v) { this.disabled = v; return this; }
    addToggle(cb) {
      const row = this.settingEl;
      cb({ setValue() { return this; }, onChange(fn) { row.toggle = fn; return this; } });
      return this;
    }
    addSlider(cb) { cb({ setLimits() { return this; }, setValue() { return this; }, setDynamicTooltip() { return this; }, onChange() { return this; } }); return this; }
    addDropdown(cb) { cb({ addOptions() { return this; }, setValue() { return this; }, setDisabled() { return this; }, onChange() { return this; } }); return this; }
    addButton(cb) { const b = this.controlEl.createEl("button"); cb({ buttonEl: b, setButtonText() { return this; }, onClick() { return this; } }); return this; }
  }

  const host = {
    Plugin: FakePlugin,
    PluginSettingTab: class {
      constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = dom.doc.createElement("div"); }
    },
    Setting: FakeSetting,
    Modal: class {
      constructor(app) { this.app = app; this.modalEl = dom.doc.createElement("div"); this.contentEl = dom.doc.createElement("div"); this.scope = { register() {} }; }
      open() { this.onOpen?.(); }
      close() { this.onClose?.(); }
    },
    Component: class {
      load() {}
      unload() {}
    },
    MarkdownRenderChild: class {
      constructor(containerEl) { this.containerEl = containerEl; }
      load() { this.onload?.(); }
      unload() { this.onunload?.(); }
    },
    MarkdownRenderer: markdownRenderer || {
      async render(app, md, container) {
        app?.markdownRenderCalls?.push({ md, container });
      },
    },
    debounce: (fn) => { const wrapped = (...a) => fn(...a); wrapped.cancel = () => {}; return wrapped; },
    loadMermaid: async () => {
      counters.mermaidLoads++;
      return mermaid || {
        detectType: () => "flowchart-v2",
        initialize() {},
        registerExternalDiagrams() {},
        async render(id) { return { svg: `<svg id="${id}" width="300" height="150"></svg>`, diagramType: "flowchart-v2" }; },
      };
    },
    ...(apiVersion ? { requireApiVersion: (version) => versionAtLeast(apiVersion, version) } : {}),
    setIcon() {},
    setTooltip() {},
    moment: { locale: () => locale },
    ...extraHost,
  };

  const append = `\nconst __pluginExport = module.exports;\nmodule.exports.__internals = Object.assign({ DiagramsPlugin: __pluginExport, DiagramsSettingTab: __pluginExport.DiagramsSettingTab, DiagramHandle: __pluginExport.DiagramHandle, diagnose: __pluginExport.C.diagnose }, ${MODULES.map((m) => `require("./${m}")`).join(", ")});`;
  const mod = loadLocal(entry, host, { overrides: extraOverrides, append });
  const internals = mod.__internals;

  const picked = {
    postProcessors,
    blockProcessors,
    counters,
    restoreGlobals() {
      for (const [k, v] of Object.entries(prevGlobal)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
    },
  };
  for (const name of names) {
    if (!(name in internals)) throw new Error(`No module of diagrams/src exports ${name}`);
    picked[name] = internals[name];
  }
  return picked;
}
