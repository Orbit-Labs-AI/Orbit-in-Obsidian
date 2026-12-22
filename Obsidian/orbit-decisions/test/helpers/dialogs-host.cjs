"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const OBSIDIAN_ROOT = path.resolve(__dirname, "../../..");
const KIT_DOM = path.join(OBSIDIAN_ROOT, "orbit-core/test/helpers/kit-dom.mjs");
const { Journal } = require(path.join(OBSIDIAN_ROOT, "orbit-core/collab/journal.js"));
const { describeApp, describeHost, printsAs } = require("../../../orbit-testkit/print.mjs");

const DECISION_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_DECISION_ID = "22222222-2222-4222-8222-222222222222";
const THIRD_DECISION_ID = "33333333-3333-4333-8333-333333333333";

function completeNodes(env) {
  const doc = env.doc, proto = Object.getPrototypeOf(doc.body);
  const define = (name, value) => { if (!(name in proto)) proto[name] = value; };
  const asNode = node => (typeof node === "string" ? doc.createTextNode(node) : node);
  define("replaceChildren", function replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    for (const node of nodes) this.appendChild(asNode(node));
  });
  define("replaceWith", function replaceWith(...nodes) {
    const parent = this.parentNode;
    if (!parent) return;
    const next = this.nextSibling;
    parent.removeChild(this);
    for (const node of nodes) parent.insertBefore(asNode(node), next);
  });
  define("prepend", function prepend(...nodes) {
    const first = this.firstChild;
    for (const node of nodes) this.insertBefore(asNode(node), first);
  });
  define("before", function before(...nodes) { for (const node of nodes) this.parentNode?.insertBefore(asNode(node), this); });
  define("toggleAttribute", function toggleAttribute(name, force) {
    const on = force === undefined ? !this.hasAttribute(name) : Boolean(force);
    if (on) this.setAttribute(name, ""); else this.removeAttribute(name);
    return on;
  });
  const datasets = new WeakMap();
  const attributeOf = key => `data-${String(key).replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
  const keyOf = name => name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  if ("dataset" in proto) return;
  Object.defineProperty(proto, "dataset", {
    configurable: true,
    get() {
      if (datasets.has(this)) return datasets.get(this);
      const node = this;
      const dataset = new Proxy({}, {
        get: (_, key) => (typeof key === "string" && node.hasAttribute(attributeOf(key)) ? node.getAttribute(attributeOf(key)) : undefined),
        set: (_, key, value) => { node.setAttribute(attributeOf(key), String(value)); return true; },
        deleteProperty: (_, key) => { node.removeAttribute(attributeOf(key)); return true; },
        has: (_, key) => node.hasAttribute(attributeOf(key)),
        ownKeys: () => [...node.attributeMap.keys()].filter(name => name.startsWith("data-")).map(keyOf),
        getOwnPropertyDescriptor: (_, key) => (node.hasAttribute(attributeOf(key)) ? { enumerable: true, configurable: true, writable: true, value: node.getAttribute(attributeOf(key)) } : undefined),
      });
      datasets.set(this, dataset);
      return dataset;
    },
  });
}

function memoryStore() {
  const files = new Map(), folders = new Set();
  return {
    files,
    adapter: {
      exists: async file => folders.has(file) || files.has(file) || [...files.keys()].some(name => name.startsWith(`${file}/`)),
      mkdir: async folder => { folders.add(folder); },
      list: async folder => {
        const prefix = folder ? `${folder.replace(/\/+$/, "")}/` : "";
        const inside = name => name.startsWith(prefix) && name.length > prefix.length;
        const children = new Set([...files.keys(), ...folders].filter(inside).map(name => prefix + name.slice(prefix.length).split("/")[0]));
        return { files: [...children].filter(name => files.has(name)), folders: [...children].filter(name => !files.has(name)) };
      },
      read: async file => files.get(file),
      write: async (file, value) => { files.set(file, value); },
      remove: async file => { files.delete(file); },
    },
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function identity(store, { actor = "alice", members = ["alice", "bob", "carol"], format = 2, tieBreaker = "", admins = [] } = {}) {
  let current = actor;
  const settings = Object.freeze({ decisionFormat: format, tieBreaker });
  const journal = new Journal({ adapter: store.adapter, actor: () => current, team: () => settings, isAdmin: login => admins.includes(login) });
  const counts = { refresh: 0, mutate: 0, persons: 0, lists: 0 };
  const gates = [];
  const api = {
    version: 1,
    workspace: { version: 1 },
    getActor: () => current,
    refresh: async () => { counts.refresh += 1; await journal.refresh(); },
    list: kind => { counts.lists += 1; return journal.list(kind); },
    get: (kind, id) => journal.get(kind, id),
    mutate: async (kind, id, patch, options) => {
      counts.mutate += 1;
      const gate = gates.shift();
      if (gate) await gate.promise;
      return journal.mutate(kind, id, patch, options);
    },
    errors: () => journal.errors(),
    journalRevision: () => String(journal.revision()),
    team: () => ({ ...settings }),
    isAdmin: (login = current) => admins.includes(login),
    getMembers: () => members.map(id => ({ id, label: id })),
    renderPerson: (parent, login) => {
      counts.persons += 1;
      const node = parent.ownerDocument.createElement("span");
      node.className = "orbit-person";
      node.dataset.login = login;
      node.textContent = login.slice(0, 2);
      parent.appendChild(node);
      return node;
    },
    archive: (kind, id, options) => journal.archive(kind, id, options),
    unarchive: (kind, id) => journal.unarchive(kind, id),
    purge: (kind, id, options) => journal.purge(kind, id, options),
    restore: receipt => journal.restore(receipt),
    hidden: (kind, id) => journal.hidden(kind, id),
    tiebreak: (id, choice, opts) => journal.tiebreak(id, choice, opts),
    held: (kind, id) => (kind === undefined ? journal.held() : journal.heldRecord(kind, id)),
  };
  return {
    api, journal, counts, store,
    as(login) { current = login; },
    holdNextWrite() { const gate = deferred(); gates.push(gate); return gate; },
  };
}

function decisionValues(overrides = {}) {
  return {
    title: "Which approach?", options: [{ id: "a", label: "First approach" }, { id: "b", label: "Second approach" }], mode: "single", allowOther: true,
    eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team", ...overrides,
  };
}

function workspace() {
  const listeners = new Map();
  return {
    listeners,
    on(name, callback) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(callback);
      return { name, callback, space: this };
    },
    offref(ref) { listeners.get(ref?.name)?.delete(ref.callback); },
    trigger(name, ...args) { for (const callback of [...(listeners.get(name) || [])]) callback(...args); },
    count(name) { return listeners.get(name)?.size || 0; },
  };
}

function obsidianHost(env, counts) {
  const scopes = [];
  class Component {
    constructor() { this.children = []; this.cleanups = []; this.events = []; this.loaded = false; }
    load() { if (this.loaded) return; this.loaded = true; this.onload?.(); for (const child of this.children) child.load(); }
    unload() {
      for (const child of this.children.splice(0)) child.unload();
      for (const cleanup of this.cleanups.splice(0)) cleanup();
      this.loaded = false;
      this.onunload?.();
    }
    register(cleanup) { this.cleanups.push(cleanup); }
    registerEvent(ref) { this.events.push(ref); this.cleanups.push(() => ref?.space?.offref(ref)); }
    addChild(child) { this.children.push(child); if (this.loaded) child.load(); return child; }
    removeChild(child) { this.children = this.children.filter(item => item !== child); child.unload(); return child; }
  }
  class MarkdownRenderChild extends Component { constructor(containerEl) { super(); this.containerEl = containerEl; } }
  class Modal {
    constructor(app) {
      this.app = app;
      this.containerEl = env.doc.createElement("div");
      this.containerEl.className = "modal-container";
      this.modalEl = env.doc.createElement("div");
      this.modalEl.className = "modal";
      this.titleEl = env.doc.createElement("div");
      this.contentEl = env.doc.createElement("div");
      this.modalEl.appendChild(this.titleEl);
      this.modalEl.appendChild(this.contentEl);
      this.containerEl.appendChild(this.modalEl);
      this.scope = new Scope();
    }
    open() { env.doc.body.appendChild(this.containerEl); this.onOpen?.(); }
    close() { this.onClose?.(); this.containerEl.remove(); }
  }
  class Scope {
    constructor(parent = null) { this.parent = parent; this.keys = []; }
    register(modifiers, key, handler) { const entry = { modifiers, key, handler }; this.keys.push(entry); return entry; }
  }
  class Notice { constructor(message) { counts.notices.push(message); } hide() {} }
  class Menu { addItem() { return this; } addSeparator() { return this; } showAtMouseEvent() {} showAtPosition() {} }
  return {
    scopes,
    Component, MarkdownRenderChild, Modal, Scope, Notice, Menu,
    Plugin: class extends Component { constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; } addCommand() {} registerEditorSuggest() {} registerMarkdownCodeBlockProcessor() {} },
    EditorSuggest: class { constructor(app) { this.app = app; } close() {} },
    MarkdownView: class {},
    TFile: class {},
    Platform: { isMacOS: false },
    setIcon(element, icon) { element.setAttribute?.("data-icon", icon); },
    setTooltip() {},
    MarkdownRenderer: {
      async render(_app, markdown, element) {
        counts.renders += 1;
        const paragraph = element.ownerDocument.createElement("p");
        paragraph.textContent = markdown;
        element.appendChild(paragraph);
      },
    },
  };
}

function moduleLoader(obsidian, overrides) {
  const cache = new Map();
  const load = absolute => {
    if (Object.hasOwn(overrides, absolute)) return overrides[absolute];
    if (cache.has(absolute)) return cache.get(absolute).exports;
    if (absolute.endsWith(".css")) return "";
    const module = { exports: {} };
    cache.set(absolute, module);
    const localRequire = specifier => {
      if (specifier === "obsidian") return obsidian;
      if (!specifier.startsWith(".")) return require(specifier);
      let target = path.resolve(path.dirname(absolute), specifier);
      if (!path.extname(target)) target += ".js";
      return load(target);
    };
    const source = fs.readFileSync(absolute, "utf8");
    new Function("require", "module", "exports", "__filename", "__dirname", "__ORBIT_SUITE_BUILD__", source)(
      localRequire, module, module.exports, absolute, path.dirname(absolute), "0.0.0+test",
    );
    return module.exports;
  };
  return rel => load(path.join(OBSIDIAN_ROOT, rel));
}

async function dialogHost({ overrides = {}, actor = "alice", format = 2, members, device: given = null } = {}) {
  const { createEnvironment, FakeEvent } = await import(pathToFileURL(KIT_DOM).href);
  const env = createEnvironment();
  completeNodes(env);
  env.doc.getSelection = () => null;
  const counts = { renders: 0, notices: [], editors: 0 };
  const obsidian = obsidianHost(env, counts);
  const absoluteOverrides = {};
  for (const [rel, value] of Object.entries(overrides)) absoluteOverrides[path.join(OBSIDIAN_ROOT, rel)] = typeof value === "function" ? value(counts) : value;
  const load = moduleLoader(obsidian, absoluteOverrides);
  load("orbit-core/runtime/i18n.js").configureI18n({ language: "en" });
  const device = given || identity(memoryStore(), { actor, format, members }), store = device.store;
  const space = workspace();
  const keymap = { stack: [], pushScope(scope) { this.stack.push(scope); }, popScope(scope) { this.stack = this.stack.filter(item => item !== scope); } };
  const app = {
    workspace: space,
    keymap,
    scope: new obsidian.Scope(),
    vault: { getAbstractFileByPath: () => null, getMarkdownFiles: () => [], cachedRead: async () => "" },
    metadataCache: { on: () => null, getFileCache: () => null },
    plugins: { plugins: { "orbit-identity": { api: device.api, settings: { language: "en" } } } },
  };
  printsAs(app, describeApp);
  env.win.app = app;
  const Plugin = load("orbit-decisions/src/plugin.js");
  const plugin = Object.create(Plugin.prototype);
  Object.assign(plugin, { app, active: true, renderers: new Set(), modals: new Set(), locate: async () => null, warmErrors: new Map(), warmDecision: () => null, copy: async () => true });
  const settle = async (rounds = 6) => { for (let round = 0; round < rounds; round++) await new Promise(resolve => setImmediate(resolve)); };
  const host = {
    env, doc: env.doc, win: env.win, FakeEvent, obsidian, counts, load, store, device, api: device.api, app, plugin, settle,
    another(options = {}) { return identity(store, { actor, format, members, ...options }); },
    async decision(values = {}, id = DECISION_ID) { await device.journal.mutate("decision", id, decisionValues(values)); return id; },
    async ballot(id, choices, { as = actor, otherText = "" } = {}) {
      const writer = as === actor ? device : identity(store, { actor: as, format, members });
      if (writer !== device) await writer.journal.refresh();
      await writer.journal.mutate("ballot", `${id}--${as}`, { decisionId: id, choices, otherText, withdrawn: false });
      if (writer !== device) await device.journal.refresh();
    },
    openDialog(id = DECISION_ID, options = {}) {
      const { DecisionModal } = load("orbit-decisions/src/dialog/shell.js");
      const modal = new DecisionModal(plugin, id, options);
      modal.open();
      return modal;
    },
    press(target) { const event = new FakeEvent("pointerdown"); target.dispatchEvent(event); return event; },
    click(target) { const event = new FakeEvent("click"); target.dispatchEvent(event); return event; },
    key(target, key, init = {}) { const event = new FakeEvent("keydown", { key, ...init }); target.dispatchEvent(event); return event; },
    type(target, value) { target.value = value; target.dispatchEvent(new FakeEvent("input")); },
    find(root, selector) { return root.querySelector(selector); },
    findAll(root, selector) { return root.querySelectorAll(selector); },
    withDocument(run) {
      const previous = globalThis.activeDocument;
      globalThis.activeDocument = env.doc;
      try { return run(); } finally { if (previous === undefined) delete globalThis.activeDocument; else globalThis.activeDocument = previous; }
    },
  };
  printsAs(host, describeHost);
  return host;
}

module.exports = { dialogHost, deferred, decisionValues, identity, memoryStore, DECISION_ID, OTHER_DECISION_ID, THIRD_DECISION_ID };
