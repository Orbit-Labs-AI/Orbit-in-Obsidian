"use strict";

const path = require("node:path");
const { createSandbox } = require("../../../orbit-collab-core/test/load.cjs");
const { describeApp, describeElement, describeHost, describeView, printsAs } = require("../../../orbit-testkit/print.mjs");

const BOARD_SRC_DIR = path.resolve(__dirname, "../../src");
const COLLAB_CORE_DIR = path.resolve(__dirname, "../../../orbit-collab-core");

function parseTagAttrs(raw) {
  const attrs = [];
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = re.exec(raw))) {
    attrs.push([match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? ""]);
  }
  return attrs;
}

function splitSelectorPart(selector) {
  return selector.trim().split(",").map(s => s.trim()).filter(Boolean);
}

function matchSimple(node, simple) {
  if (!simple) return true;
  if (simple === "*") return true;
  let rest = simple;
  if (/^[a-zA-Z][\w-]*/.test(rest)) {
    const m = rest.match(/^[a-zA-Z][\w-]*/);
    if (node.tagName !== m[0].toUpperCase()) return false;
    rest = rest.slice(m[0].length);
  }
  while (rest.length) {
    if (rest.startsWith(".")) {
      const m = rest.match(/^\.([\w-]+)/);
      if (!m || !node.classList.contains(m[1])) return false;
      rest = rest.slice(m[0].length);
      continue;
    }
    if (rest.startsWith("[")) {
      const end = rest.indexOf("]");
      if (end < 0) return false;
      const inner = rest.slice(1, end).trim();
      rest = rest.slice(end + 1);
      const eq = inner.indexOf("=");
      if (eq < 0) {
        if (!node.hasAttribute(inner)) return false;
      } else {
        const key = inner.slice(0, eq).trim();
        const val = inner.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
        if (node.getAttribute(key) !== val) return false;
      }
      continue;
    }
    if (rest.startsWith(":")) {
      const m = rest.match(/^:[\w-]+(?:\([^)]*\))?/);
      rest = rest.slice(m ? m[0].length : 1);
      continue;
    }
    return false;
  }
  return true;
}

function matchChain(node, selector) {
  const parts = selector.trim().split(/\s+/);
  if (!parts.length) return false;
  if (!matchSimple(node, parts[parts.length - 1])) return false;
  let cursor = node.parentNode;
  for (let i = parts.length - 2; i >= 0; i--) {
    const part = parts[i];
    if (part === ">") {
      i--;
      if (!cursor || !matchSimple(cursor, parts[i])) return false;
      cursor = cursor.parentNode;
      continue;
    }
    while (cursor && !matchSimple(cursor, part)) cursor = cursor.parentNode;
    if (!cursor) return false;
    cursor = cursor.parentNode;
  }
  return true;
}

class Events {
  constructor() {
    this.listeners = new Map();
  }
  addEventListener(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name).add(fn);
  }
  removeEventListener(name, fn) {
    this.listeners.get(name)?.delete(fn);
  }
  emit(name, extra = {}) {
    const event = {
      type: name,
      target: extra.target || this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...extra,
    };
    for (const fn of [...(this.listeners.get(name) || [])]) fn(event);
    return event;
  }
}

class FakeElement extends Events {
  constructor(tag, doc, ns = "") {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.namespaceURI = ns;
    this.ownerDocument = doc;
    this.children = [];
    this.childNodes = this.children;
    this.parentNode = null;
    this._text = "";
    this.className = "";
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.open = false;
    this.hidden = false;
    this.tabIndex = 0;
    this.offsetParent = String(tag).toLowerCase() === "body" ? null : (doc?.body || null);
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.clientWidth = 800;
    this.clientHeight = 600;
    this.scrollWidth = 800;
    this.scrollHeight = 600;
    this.offsetWidth = 240;
    this.offsetHeight = 96;
    this._rect = { left: 80, right: 320, top: 150, bottom: 246, width: 240, height: 96 };
    this._html = "";
    this.dataset = new Proxy({}, {
      set: (target, prop, value) => {
        target[prop] = String(value);
        const attr = "data-" + String(prop).replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`);
        this.attributes[attr] = String(value);
        return true;
      },
      deleteProperty: (target, prop) => {
        delete target[prop];
        const attr = "data-" + String(prop).replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`);
        delete this.attributes[attr];
        return true;
      },
    });
    const attrs = {};
    Object.defineProperty(attrs, Symbol.iterator, {
      enumerable: false,
      value: () => Object.entries(attrs).map(([name, value]) => ({ name, value })).values(),
    });
    Object.defineProperty(attrs, "length", {
      enumerable: false,
      get: () => Object.keys(attrs).length,
    });
    this.attributes = attrs;
    this.style = {
      values: {},
      cssText: "",
      setProperty: (key, value) => { this.style.values[key] = String(value); },
      getPropertyValue: key => this.style.values[key] || "",
      removeProperty: key => { delete this.style.values[key]; },
    };
    this.classList = {
      contains: cls => this.className.split(/\s+/).includes(cls),
      add: (...classes) => {
        this.className = [...new Set([...this.className.split(/\s+/), ...classes.flat()])].filter(Boolean).join(" ");
      },
      remove: (...classes) => {
        const drop = new Set(classes.flat());
        this.className = this.className.split(/\s+/).filter(c => c && !drop.has(c)).join(" ");
      },
      toggle: (cls, force) => {
        const on = force === undefined ? !this.classList.contains(cls) : Boolean(force);
        if (on) this.classList.add(cls);
        else this.classList.remove(cls);
        return on;
      },
      replace: (oldCls, newCls) => {
        if (!this.classList.contains(oldCls)) return false;
        this.classList.remove(oldCls);
        if (newCls) this.classList.add(newCls);
        return true;
      },
    };
  }

  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx > 0 ? this.parentNode.children[idx - 1] : null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 && idx < this.parentNode.children.length - 1 ? this.parentNode.children[idx + 1] : null;
  }
  get options() { return this.children.filter(c => c.tagName === "OPTION"); }
  get isConnected() { return this === this.ownerDocument.body || Boolean(this.parentNode?.isConnected); }

  appendChild(child) {
    if (!child) return child;
    child.remove?.();
    this.children.push(child);
    child.parentNode = this;
    return child;
  }
  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    child.remove?.();
    const idx = this.children.indexOf(ref);
    if (idx < 0) return this.appendChild(child);
    this.children.splice(idx, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.remove();
    this._text = "";
    for (const n of nodes) this.appendChild(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n);
  }
  append(...nodes) {
    for (const n of nodes) this.appendChild(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n);
  }
  prepend(...nodes) {
    const ref = this.firstChild;
    for (const n of nodes) this.insertBefore(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n, ref);
  }
  before(...nodes) {
    if (!this.parentNode) return;
    for (const n of nodes) this.parentNode.insertBefore(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n, this);
  }
  after(...nodes) {
    if (!this.parentNode) return;
    const ref = this.nextSibling;
    for (const n of nodes) this.parentNode.insertBefore(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n, ref);
  }
  replaceWith(...nodes) {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    for (const n of nodes) parent.insertBefore(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n, this);
    this.remove();
  }
  contains(node) {
    return node === this || this.children.some(child => child.contains?.(node));
  }
  set textContent(value) {
    this.replaceChildren();
    this._text = value === null || value === undefined ? "" : String(value);
  }
  get textContent() {
    return this._text + this.children.map(child => child.textContent).join("");
  }
  set innerHTML(html) {
    this.replaceChildren();
    this._html = String(html || "");
    if (!this._html.trim()) return;
    const stack = [this];
    const tokenRe = /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
    let match;
    while ((match = tokenRe.exec(this._html))) {
      if (match[4] !== undefined) {
        const parent = stack[stack.length - 1];
        parent._text += match[4];
        continue;
      }
      const closing = match[1] === "/";
      const tag = match[2].toLowerCase();
      const attrRaw = match[3] || "";
      if (closing) {
        while (stack.length > 1 && stack[stack.length - 1].tagName !== tag.toUpperCase()) stack.pop();
        if (stack.length > 1) stack.pop();
        continue;
      }
      const selfClose = attrRaw.endsWith("/") || ["img", "br", "hr", "input", "source"].includes(tag);
      const child = this.ownerDocument.createElement(tag);
      for (const [k, v] of parseTagAttrs(attrRaw.replace(/\/$/, ""))) {
        child.setAttribute(k, v);
      }
      stack[stack.length - 1].appendChild(child);
      if (!selfClose) stack.push(child);
    }
  }
  get innerHTML() {
    if (!this.children.length) return this._text;
    return this.children.map(c => c.outerHTML).join("");
  }
  get outerHTML() {
    if (this.nodeType === 3) return this._text;
    const tag = this.tagName.toLowerCase();
    const attrs = [...this.attributes].map(({ name, value }) => `${name}="${String(value).replace(/"/g, "&quot;")}"`).join(" ");
    const open = attrs ? `<${tag} ${attrs}>` : `<${tag}>`;
    return `${open}${this.innerHTML}</${tag}>`;
  }
  setAttribute(key, value) {
    const val = String(value);
    this.attributes[key] = val;
    if (key === "class") this.className = val;
    else if (key === "style") this.style.cssText = val;
    else if (key === "open") this.open = true;
    else if (key === "disabled") this.disabled = true;
    else if (key === "hidden") this.hidden = true;
    else if (key.startsWith("data-")) {
      const prop = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[prop] = val;
    }
    const safeProp = !["style", "classList", "dataset", "attributes", "children", "childNodes", "parentNode", "ownerDocument", "listeners", "className"].includes(key);
    if (safeProp && !key.startsWith("data-")) this[key] = val;
  }
  getAttribute(key) {
    if (key === "class" && !Object.hasOwn(this.attributes, "class")) return this.className || null;
    if (key === "style" && !Object.hasOwn(this.attributes, "style")) return this.style.cssText || null;
    return Object.hasOwn(this.attributes, key) ? this.attributes[key] : null;
  }
  hasAttribute(key) {
    return Object.hasOwn(this.attributes, key);
  }
  removeAttribute(key) {
    delete this.attributes[key];
    if (key === "style") this.style.cssText = "";
    else if (key === "open") this.open = false;
    else if (key === "disabled") this.disabled = false;
    else if (key === "hidden") this.hidden = false;
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }
  getBoundingClientRect() {
    this.ownerDocument.rectReads++;
    return typeof this._rect === "function" ? this._rect() : this._rect;
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  click() { this.emit("click"); }
  matches(selector) {
    return splitSelectorPart(selector).some(part => matchChain(this, part));
  }
  closest(selector) {
    for (let cursor = this; cursor; cursor = cursor.parentNode) {
      if (cursor.matches?.(selector)) return cursor;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = node => {
      for (const child of node.children || []) {
        if (child.nodeType === 1) {
          if (child.matches(selector)) out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}
printsAs(FakeElement, describeElement);

function createDomFixture() {
  const doc = new Events();
  const win = new Events();
  doc.defaultView = win;
  doc.rectReads = 0;
  win.innerWidth = 1280;
  win.innerHeight = 800;
  win.getComputedStyle = () => ({
    gap: "6px",
    columnGap: "6px",
    rowGap: "6px",
    paddingLeft: "0px",
    paddingRight: "0px",
    getPropertyValue: () => "",
  });
  let rafId = 1;
  const rafQueue = new Map();
  win.requestAnimationFrame = fn => {
    const id = rafId++;
    rafQueue.set(id, fn);
    return id;
  };
  win.cancelAnimationFrame = id => {
    rafQueue.delete(id);
  };
  const flushRaf = (limit = 16) => {
    let count = 0;
    while (rafQueue.size && count < limit) {
      count++;
      const batch = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, fn] of batch) fn(Date.now());
    }
  };
  doc.createElement = tag => new FakeElement(tag, doc);
  doc.createElementNS = (ns, tag) => new FakeElement(tag, doc, ns);
  doc.createTextNode = text => ({ nodeType: 3, textContent: String(text), remove() {}, parentNode: null, ownerDocument: doc });
  doc.elementFromPoint = () => null;
  doc.body = doc.createElement("body");
  doc.activeElement = doc.body;
  return { doc, win, rafQueue, flushRaf };
}

class Component {
  constructor() { this.children = new Set(); this.cleanups = []; this.events = []; }
  load() { this.loaded = true; this.onload?.(); for (const c of this.children) if (!c.loaded) c.load(); }
  unload() { for (const c of [...this.children]) this.removeChild(c); for (const fn of this.cleanups.splice(0)) fn(); this.loaded = false; this.onunload?.(); }
  addChild(child) { this.children.add(child); if (this.loaded) child.load(); return child; }
  removeChild(child) { child.unload(); this.children.delete(child); }
  register(fn) { this.cleanups.push(fn); }
  registerEvent(ref) { this.register(() => ref?.off?.()); }
  registerDomEvent(el, name, fn) {
    el.addEventListener(name, fn);
    this.register(() => el.removeEventListener(name, fn));
  }
}

function createHost({ renderHook } = {}) {
  class Notice {
    constructor(message, duration) {
      this.message = message;
      this.duration = duration;
      Notice.messages.push(message);
    }
  }
  Notice.messages = [];

  class Menu {
    constructor() {
      this.items = [];
      Menu.last = this;
    }
    addItem(fn) {
      const item = {
        title: "",
        icon: "",
        disabled: false,
        checked: false,
        clickHandler: null,
        setTitle(value) { this.title = value; return this; },
        setIcon(value) { this.icon = value; return this; },
        setDisabled(value) { this.disabled = Boolean(value); return this; },
        setChecked(value) { this.checked = Boolean(value); return this; },
        onClick(cb) { this.clickHandler = cb; return this; },
        click() { if (!this.disabled) return this.clickHandler?.(); },
      };
      fn(item);
      this.items.push(item);
      return this;
    }
    addSeparator() { this.items.push({ separator: true }); return this; }
    showAtMouseEvent() {}
    showAtPosition() {}
  }
  Menu.last = null;

  class TFile {
    constructor(filePath, mtime = 0) {
      this.path = filePath;
      this.basename = path.basename(filePath, path.extname(filePath));
      this.extension = path.extname(filePath).slice(1);
      this.stat = { mtime };
    }
  }

  class Plugin extends Component {
    constructor(app, manifest = {}) {
      super();
      this.app = app;
      this.manifest = manifest;
      this._commands = [];
      this._views = new Map();
      this._protocols = new Map();
      this._saved = null;
    }
    async loadData() { return this._saved; }
    async saveData(data) { this._saved = JSON.parse(JSON.stringify(data)); }
    registerView(type, factory) { this._views.set(type, factory); }
    registerObsidianProtocolHandler(action, fn) { this._protocols.set(action, fn); }
    addCommand(cmd) { this._commands.push(cmd); return cmd; }
    addRibbonIcon(icon, title, cb) { return { icon, title, cb, attributes: {}, setAttribute(key, value) { this.attributes[key] = String(value); } }; }
  }

  class ItemView extends Component {
    constructor(leaf) {
      super();
      this.leaf = leaf;
      this.app = leaf.app;
      this.containerEl = leaf.app.document.createElement("div");
      this.contentEl = leaf.app.document.createElement("div");
      this.containerEl.appendChild(this.contentEl);
      leaf.app.document.body.appendChild(this.containerEl);
    }
  }
  printsAs(ItemView, describeView);

  class Modal extends Component {
    constructor(app) {
      super();
      this.app = app;
      this.modalEl = app.document.createElement("div");
      this.titleEl = app.document.createElement("div");
      this.contentEl = app.document.createElement("div");
      this.modalEl.appendChild(this.titleEl);
      this.modalEl.appendChild(this.contentEl);
      this.scope = { register() {} };
    }
    open() { this.app.document.body.appendChild(this.modalEl); this.onOpen?.(); }
    close() { this.onClose?.(); this.modalEl.remove(); }
  }

  class MarkdownRenderChild extends Component {
    constructor(containerEl) {
      super();
      this.containerEl = containerEl;
    }
  }

  return {
    Component,
    Plugin,
    ItemView,
    Modal,
    MarkdownRenderChild,
    Notice,
    Menu,
    TFile,
    Platform: { isMacOS: true },
    Keymap: { isModEvent: () => false },
    setIcon(el, icon) { el.dataset.icon = icon; },
    MarkdownRenderer: {
      async render(app, text, el, sourcePath) {
        if (renderHook) return renderHook(app, text, el, sourcePath);
        if (/<[a-z!/]/i.test(text)) el.innerHTML = text;
        else el.textContent = text;
      },
    },
  };
}

function loadBoard(host) {
  const sandbox = createSandbox(host);
  const board = name => sandbox.require(path.join(BOARD_SRC_DIR, name));
  const core = sandbox.require(path.join(COLLAB_CORE_DIR, "core.js"));
  const pluginModule = board("plugin.js");
  return {
    core,
    pluginModule,
    moduleOf: rel => sandbox.require(path.resolve(BOARD_SRC_DIR, "../..", rel)),
    uiModule: board("ui.js"),
    decisionsModule: { ...board("decision-state.js"), ...board("decision-summary.js") },
    rowsModule: board("rows.js"),
    whiteboardModule: board("whiteboard-panel.js"),
    taskModalsModule: { ...board("task-editor.js"), ...board("task-detail.js") },
    modalsModule: board("modals.js"),
    activityModule: board("task-detail.js"),
  };
}

async function createBoardFixture({
  withIdentity = true,
  withDecisions = true,
  withComments = true,
  actor = "alice",
  canWrite = true,
  language = "en",
  snapshot: initialSnapshot = {},
  initialData = null,
  renderHook = null,
  isAdmin = () => false,
  refresh = null,
} = {}) {
  const { doc, win, rafQueue, flushRaf } = createDomFixture();
  const host = createHost({ renderHook });
  const workspaceEvents = new Events();
  const files = new Map();
  let revision = initialSnapshot.revision ?? 1;
  const calls = { refresh: 0, list: {}, get: 0 };

  const state = {
    actor,
    members: initialSnapshot.members || [
      { id: "alice", values: { label: "Alice" } },
      { id: "bob", values: { label: "Bob" } },
    ],
    tasks: initialSnapshot.tasks || [],
    decisions: initialSnapshot.decisions || [],
    comments: initialSnapshot.comments || [],
    ballots: initialSnapshot.ballots || initialSnapshot.votes || [],
    boardLayout: initialSnapshot.boardLayout || [],
    scope: initialSnapshot.scope || { include: [], exclude: [] },
    available: initialSnapshot.available ?? true,
    canWrite: initialSnapshot.canWrite ?? canWrite,
    teamPrefs: initialSnapshot.teamPrefs || null,
    team: initialSnapshot.team || null,
    conflicts: initialSnapshot.conflicts || [],
    stale: initialSnapshot.stale || [],
    archived: initialSnapshot.archived || [],
  };

  const makeRecord = (kind, id, values = {}, extra = {}) => ({
    id,
    kind,
    heads: extra.heads || [`h-${id}`],
    conflicts: extra.conflicts || {},
    archived: extra.archived || null,
    history: extra.history || [{ id: "e1", at: extra.at || "2026-11-10T00:00:00.000Z", actor: extra.actor || values.owner || actor, parents: [], patch: {}, ops: [] }],
    source: extra.source || null,
    ...(extra.nativeKind ? { nativeKind: extra.nativeKind } : {}),
    values,
  });

  const buildSnapshot = () => ({
    available: state.available,
    canWrite: state.canWrite,
    actor: state.actor,
    revision,
    members: state.members,
    tasks: state.tasks,
    decisions: state.decisions,
    comments: state.comments,
    ballots: state.ballots,
    boardLayout: state.boardLayout,
    scope: state.scope,
    teamPrefs: state.teamPrefs,
    conflicts: state.conflicts,
    stale: state.stale,
    archived: state.archived,
    staleFiles: [],
    quarantined: [],
    readOnlyReasons: state.canWrite ? [] : ["Read-only in test"],
    warnings: [],
    diagnostics: { counts: { records: state.tasks.length + state.decisions.length, comments: state.comments.length } },
  });

  const getRecord = (kind, id) => {
    const list = kind === "task" ? state.tasks
      : kind === "decision" ? state.decisions
      : kind === "comment" ? state.comments
      : kind === "ballot" || kind === "vote" ? state.ballots
      : kind === "boardLayout" ? state.boardLayout
      : [];
    return list.find(r => r.id === id) || null;
  };

  const workspace = {
    version: 1,
    get revision() { return revision; },
    has: id => state.tasks.some(record => record.id === id),
    getAll: kind => kind === "task" ? state.tasks
      : kind === "decision" ? state.decisions
      : kind === "comment" ? state.comments
      : kind === "ballot" || kind === "vote" ? state.ballots
      : kind === "boardLayout" ? state.boardLayout
      : [],
    get: (kind, id) => getRecord(kind, id),
    snapshot: () => buildSnapshot(),
    changedBy: (since) => (revision > since ? ["tasks", "decisions", "comments", "ballots", "boardLayout"] : []),
    createTask: async (values, opts) => {
      const id = `task-${state.tasks.length + 1}`;
      const rec = makeRecord("task", id, { owner: state.actor, status: "open", priority: "none", ...values });
      state.tasks.push(rec);
      revision++;
      return { id, record: rec, opts };
    },
    updateTask: async (id, patch) => {
      const rec = getRecord("task", id);
      if (rec) rec.values = { ...rec.values, ...patch };
      revision++;
      return rec;
    },
    archive: async () => { revision++; },
    unarchive: async () => { revision++; },
    setLayout: async (cardId, pos) => {
      const existing = state.boardLayout.find(item => item.id === cardId);
      if (existing) existing.values = { ...existing.values, ...pos };
      else state.boardLayout.push(makeRecord("boardLayout", cardId, { cardId, ...pos }));
      revision++;
      return { ok: true };
    },
    history: async () => [],
    listCold: async () => [],
    updateScope: async scope => { state.scope = scope; revision++; },
    scanScope: async () => ({ added: 0 }),
  };

  const identityApi = {
    version: 1,
    actor: () => state.actor,
    getActor: () => state.actor,
    getMembers: () => state.members.map(m => ({ id: m.id, label: m.values?.label || m.id, aliases: m.values?.aliases || [] })),
    errors: () => state.canWrite ? [] : ["Read-only in test"],
    list: kind => { calls.list[kind] = (calls.list[kind] || 0) + 1; return workspace.getAll(kind); },
    refresh: (...args) => { calls.refresh += 1; return refresh ? refresh(...args) : Promise.resolve(); },
    team: () => state.team || { decisionFormat: 2, members: state.members.map(m => m.id) },
    journalRevision: () => revision,
    isAdmin: login => isAdmin(login),
    subscribe: fn => { workspaceEvents.addEventListener("identity:sub", fn); return () => workspaceEvents.removeEventListener("identity:sub", fn); },
    ready: async () => ({ workspace }),
    snapshot: () => buildSnapshot(),
    get: (kind, id) => { calls.get += 1; return getRecord(kind, id); },
    setLayout: workspace.setLayout,
    archive: workspace.archive,
    unarchive: workspace.unarchive,
    mutate: async (kind, id, patch) => kind === "task" ? workspace.updateTask(id, patch) : null,
    resolveConflict: async () => { revision++; },
    request: async ({ operation, nodes } = {}) => {
      if (operation === "board.layout.get") {
        return {
          nodes: (state.boardLayout || []).map(item => ({
            id: item.id || item.values?.cardId || item.cardId,
            x: item.values?.x ?? item.x,
            y: item.values?.y ?? item.y,
            at: item.values?.at ?? item.at ?? "",
          })),
        };
      }
      if (operation === "board.layout.set") {
        for (const node of nodes || []) {
          const idx = state.boardLayout.findIndex(item => (item.id || item.values?.cardId || item.cardId) === node.id);
          const rec = makeRecord("boardLayout", node.id, { cardId: node.id, x: node.x, y: node.y, at: node.at });
          if (idx >= 0) state.boardLayout[idx] = rec;
          else state.boardLayout.push(rec);
        }
        revision++;
        return { ok: true };
      }
      throw new Error(`Unknown Identity request operation: ${operation}`);
    },
    workspace,
    comments: withComments ? {
      version: 1,
      topics: () => [],
      forTarget: () => [],
      topicFor: () => null,
      renderDiscussion: () => {
        const cleanup = () => {};
        cleanup.refresh = () => {};
        return cleanup;
      },
    } : null,
  };

  const decisionCalls = [];
  const decisionsApi = {
    version: 1,
    openDecision: async (id, opts) => { decisionCalls.push({ id, opts }); },
    locate: async () => null,
  };

  const plugins = {};
  if (withIdentity) plugins["orbit-identity"] = { settings: { language, memberRoot: "团队" }, api: identityApi };
  if (withDecisions) plugins["orbit-decisions"] = { api: decisionsApi };
  if (withComments) plugins["orbit-comments"] = { api: identityApi.comments };

  const localStore = new Map();
  const app = {
    document: doc,
    window: win,
    workspace: {
      activeLeaf: null,
      containerEl: doc.body,
      on(name, fn) { workspaceEvents.addEventListener(name, fn); return { off: () => workspaceEvents.removeEventListener(name, fn) }; },
      offref(ref) { ref?.off?.(); },
      trigger(name, ...args) { for (const fn of [...(workspaceEvents.listeners.get(name) || [])]) fn(...args); },
      getLeavesOfType: () => [],
      getLeaf: () => ({ openFile: async () => {} }),
      getActiveFile: () => null,
      detachLeavesOfType: () => {},
    },
    vault: {
      getName: () => "OrbitTestVault",
      getAbstractFileByPath: p => files.get(p) || null,
      getMarkdownFiles: () => [...files.values()].filter(f => f instanceof host.TFile && f.extension === "md"),
      read: async () => "",
      adapter: { exists: async () => false },
    },
    metadataCache: {
      getFileCache: () => null,
      on: () => ({ off() {} }),
    },
    plugins: { plugins, enabledPlugins: new Set(Object.keys(plugins)) },
    loadLocalStorage: key => localStore.get(key) ?? null,
    saveLocalStorage: (key, val) => { localStore.set(key, val); },
  };
  printsAs(app, describeApp);

  const loaded = loadBoard(host);
  const OrbitBoardPlugin = loaded.pluginModule;
  const plugin = new OrbitBoardPlugin(app, { id: "orbit-board", version: "0.0.9" });
  if (initialData) plugin._saved = initialData;
  await plugin.onload();
  app.plugins.plugins["orbit-board"] = plugin;

  const [VIEW_TYPE, viewFactory] = [...plugin._views.entries()][0];
  const view = viewFactory({ app });
  await view.onOpen();

  const bumpRevision = fn => {
    fn?.(state, makeRecord);
    revision++;
    workspaceEvents.emit("orbit-identity:changed");
    view.renderData(false);
  };

  const bumpBoardLayout = fn => {
    fn?.(state, makeRecord);
    workspaceEvents.emit("orbit-board-layout:changed");
    view.renderData(false);
  };

  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await view.onClose();
    plugin.onunload();
  };

  return printsAs({
    ...loaded,
    host,
    app,
    doc,
    win,
    rafQueue,
    flushRaf,
    plugin,
    view,
    VIEW_TYPE,
    state,
    files,
    workspace,
    identityApi,
    calls,
    decisionCalls,
    localStore,
    makeRecord,
    bumpRevision,
    bumpBoardLayout,
    cleanup,
  }, describeHost);
}

module.exports = {
  createDomFixture,
  createHost,
  loadBoard,
  createBoardFixture,
};
