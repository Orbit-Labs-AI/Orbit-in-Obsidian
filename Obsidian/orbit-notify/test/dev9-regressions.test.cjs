"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { NotificationDelivery, initialState } = require("../../orbit-collab-core/notifications");
const { addDays } = require("../../orbit-collab-core/stats");

function createUiEnv() {
  class AttrList extends Array {}
  class Element {
    constructor(tag, doc) {
      this.tagName = String(tag).toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = doc;
      this.children = [];
      this.childNodes = this.children;
      this.dataset = {};
      this._attrs = new Map();
      this.events = new Map();
      this.className = "";
      this.hidden = false;
      this.open = false;
      this.disabled = false;
      this._text = "";
      this._value = "";
      this.scrollTop = 0;
      this.clientWidth = 640;
      this.clientHeight = 420;
      this.scrollHeight = 120;
      this.offsetWidth = 640;
      const styles = new Map();
      this.style = {
        setProperty: (k, v) => { styles.set(k, String(v)); this.style[k] = String(v); },
        getPropertyValue: k => styles.get(k) || "",
        removeProperty: k => { styles.delete(k); delete this.style[k]; },
      };
      this.classList = {
        contains: name => this.className.split(/\s+/).includes(name),
        add: (...names) => {
          this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" ");
        },
        remove: (...names) => {
          this.className = this.className.split(/\s+/).filter(v => !names.includes(v)).join(" ");
        },
        toggle: (name, enabled) => ((enabled ?? !this.classList.contains(name)) ? this.classList.add(name) : this.classList.remove(name)),
      };
    }
    get attributes() {
      const list = new AttrList();
      for (const [name, value] of this._attrs) list.push({ name, value });
      return list;
    }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.children.find(c => !c._isText) || null; }
    get lastChild() { return this.children.at(-1) || null; }
    get lastElementChild() { return [...this.children].reverse().find(c => !c._isText) || null; }
    get childElementCount() { return this.children.filter(c => !c._isText).length; }
    get isConnected() {
      let n = this;
      while (n.parentNode) n = n.parentNode;
      return n === this.ownerDocument.body;
    }
    set textContent(v) {
      this.children = [];
      this.childNodes = this.children;
      this._text = String(v ?? "");
    }
    get textContent() {
      return this._text + this.children.map(c => c.textContent).join("");
    }
    set value(v) { this._value = String(v ?? ""); }
    get value() { return this._value; }
    setAttribute(k, v) { this._attrs.set(String(k), String(v)); }
    getAttribute(k) { return this._attrs.has(String(k)) ? this._attrs.get(String(k)) : null; }
    removeAttribute(k) { this._attrs.delete(String(k)); }
    hasAttribute(k) { return this._attrs.has(String(k)); }
    appendChild(node) {
      if (node._isFragment) {
        for (const child of [...node.children]) this.appendChild(child);
        node.children = [];
        return node;
      }
      if (node.parentNode) node.remove();
      node.parentNode = this;
      this.children.push(node);
      return node;
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n);
    }
    insertBefore(node, ref) {
      if (node.parentNode) node.remove();
      node.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx < 0) this.children.push(node);
      else this.children.splice(idx, 0, node);
      return node;
    }
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this.childNodes = this.children;
      this._text = "";
      for (const n of nodes) this.appendChild(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n);
    }
    contains(target) {
      let n = target;
      while (n) {
        if (n === this) return true;
        n = n.parentNode;
      }
      return false;
    }
    getBoundingClientRect() { return { left: 0, top: 0, right: 640, bottom: 32, width: 640, height: 32 }; }
    focus() { this.ownerDocument.activeElement = this; }
    matchesSimple(sel) {
      let rest = sel.trim();
      if (!rest) return false;
      const attrRe = /\[([^=\]]+)(?:="([^"]*)")?\]/g;
      let m;
      while ((m = attrRe.exec(rest))) {
        const val = m[1].startsWith("data-") ? this.dataset[m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] ?? this.getAttribute(m[1]) : this.getAttribute(m[1]);
        if (m[2] !== undefined ? val !== m[2] : val == null) return false;
      }
      rest = rest.replace(attrRe, "");
      const parts = rest.split(".");
      const tag = parts[0];
      if (tag && tag !== "*" && this.tagName !== tag.toUpperCase()) return false;
      for (let i = 1; i < parts.length; i++) if (parts[i] && !this.classList.contains(parts[i])) return false;
      return true;
    }
    matches(selector, scope = null) {
      return String(selector).split(",").some(raw => {
        let s = raw.trim();
        if (s.startsWith(":scope")) {
          s = s.slice(6).trim();
          if (s.startsWith(">")) {
            if (this.parentNode !== scope) return false;
            return this.matchesSimple(s.slice(1).trim());
          }
        }
        if (s.includes(">")) {
          const parts = s.split(">").map(p => p.trim()).filter(Boolean);
          if (!parts.length || !this.matchesSimple(parts.at(-1))) return false;
          let cur = this.parentNode;
          for (let i = parts.length - 2; i >= 0; i--) {
            if (!cur || !cur.tagName || !cur.matchesSimple(parts[i])) return false;
            cur = cur.parentNode;
          }
          return true;
        }
        const parts = s.split(/\s+/).filter(Boolean);
        if (!parts.length || !this.matchesSimple(parts.at(-1))) return false;
        let cur = this.parentNode;
        for (let i = parts.length - 2; i >= 0; i--) {
          while (cur && cur.tagName && !cur.matchesSimple(parts[i])) cur = cur.parentNode;
          if (!cur || !cur.tagName) return false;
          cur = cur.parentNode;
        }
        return true;
      });
    }
    closest(selector) {
      let node = this;
      while (node && node.tagName) {
        if (node.matches(selector, this)) return node;
        node = node.parentNode;
      }
      return null;
    }
    _qsa(selector, scope, out) {
      for (const c of this.children) {
        if (c._isText) continue;
        if (c.matches(selector, scope)) out.push(c);
        c._qsa(selector, scope, out);
      }
    }
    querySelectorAll(selector, scope = this) {
      const out = [];
      this._qsa(selector, scope, out);
      return out;
    }
    querySelector(selector, scope = this) {
      for (const c of this.children) {
        if (c._isText) continue;
        if (c.matches(selector, scope)) return c;
        const found = c.querySelector(selector, scope);
        if (found) return found;
      }
      return null;
    }
    addEventListener(name, fn) { this.events.set(name, [...(this.events.get(name) || []), fn]); }
    removeEventListener(name, fn) { if (this.events.has(name)) this.events.set(name, this.events.get(name).filter(x => x !== fn)); }
  }
  class TextNode {
    constructor(text, doc) { this._isText = true; this.textContent = String(text); this.ownerDocument = doc; this.parentNode = null; }
    get nodeType() { return 3; }
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
      this.parentNode = null;
    }
  }
  class Fragment {
    constructor(doc) { this._isFragment = true; this.ownerDocument = doc; this.children = []; }
    appendChild(node) { this.children.push(node); return node; }
  }
  const doc = {
    activeElement: null,
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    createElement: tag => new Element(tag, doc),
    createElementNS: (_ns, tag) => new Element(tag, doc),
    createTextNode: text => new TextNode(text, doc),
    createDocumentFragment: () => new Fragment(doc),
    getElementById: () => null,
  };
  doc.body = doc.createElement("body");
  doc.activeElement = doc.body;
  doc.head = doc.createElement("head");
  doc.body.appendChild(doc.head);
  doc.defaultView = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 820,
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    getComputedStyle: el => ({ columnGap: "12px", paddingLeft: "0px", paddingRight: "0px", getPropertyValue: k => el?.style?.getPropertyValue?.(k) || "" }),
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 0),
    cancelAnimationFrame: clearTimeout,
  };
  class Component {
    constructor() { this.children = []; this.cleanups = []; }
    load() {}
    unload() { for (const c of [...this.children]) c.unload(); for (const fn of this.cleanups.splice(0)) fn(); }
    addChild(c) { this.children.push(c); return c; }
    register(fn) { this.cleanups.push(fn); }
    registerEvent() {}
    registerDomEvent() {}
  }
  const host = {
    Component,
    Plugin: class extends Component { constructor(app, manifest) { super(); this.app = app; this.manifest = manifest; } },
    ItemView: class extends Component {
      constructor(leaf) {
        super();
        this.leaf = leaf;
        this.app = leaf?.app;
        this.contentEl = doc.createElement("div");
        doc.body.appendChild(this.contentEl);
      }
    },
    PluginSettingTab: class {},
    Setting: class { setName() { return this; } setDesc() { return this; } setHeading() { return this; } addToggle() { return this; } addDropdown() { return this; } addButton() { return this; } },
    Menu: class { addItem() { return this; } addSeparator() { return this; } showAtMouseEvent() {} showAtPosition() {} },
    Notice: class {},
    TFile: class { constructor(p) { this.path = p; this.extension = "md"; } },
    MarkdownRenderer: { render: async (_app, md, el) => { el.textContent = md; } },
    Keymap: { isModEvent: () => false },
    setIcon(el, icon) { el.dataset.icon = icon; },
    parseYaml: () => ({}),
  };
  return { doc, host };
}

test("dev9: startup and mid-session Identity reload defer localized not-ready errors quietly without spurious notify.failed", async () => {
  const Notify = loadLocal(path.resolve(__dirname, "../src/plugin.js"), { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {} });
  const plugin = new Notify(), warnings = [];
  Object.assign(plugin, {
    active: true,
    cycled: false,
    readySince: Date.now(),
    app: { workspace: { trigger() {} } },
    logger: { warn: (event, data) => warnings.push([event, data?.error]), span: () => ({ end() {} }) },
  });
  try {
    // 1. Initial startup with localized Chinese message ("本机提醒尚未就绪。") defers quietly.
    await plugin.run(() => { throw new Error("本机提醒尚未就绪。"); }, false);
    assert.equal(warnings.length, 0);
    assert.ok(plugin.startTimer);
    clearTimeout(plugin.startTimer); plugin.startTimer = undefined;

    // 2. Mid-session Identity reload (cycled === true, readySince > 5 minutes ago) also defers quietly within START_QUIET_MS.
    plugin.cycled = true;
    plugin.readySince = Date.now() - 300_000;
    plugin.notReadySince = 0;
    await plugin.run(() => { throw new Error("本机提醒尚未就绪。"); }, false);
    assert.equal(warnings.length, 0);
    assert.ok(plugin.startTimer);
    clearTimeout(plugin.startTimer); plugin.startTimer = undefined;

    // 3. Once the quiet window expires (> 90s), the warning is logged.
    plugin.notReadySince = Date.now() - 120_000;
    await plugin.run(() => { throw new Error("本机提醒尚未就绪。"); }, false);
    assert.deepEqual(warnings, [["notify.failed", "本机提醒尚未就绪。"]]);

    // 4. Genuine faults (TypeError) log immediately regardless of readiness window.
    plugin.notReadySince = 0;
    await plugin.run(() => { throw new TypeError("Unexpected fault."); }, false);
    assert.equal(warnings.length, 2);
    assert.deepEqual(warnings[1], ["notify.failed", "Unexpected fault."]);
  } finally {
    clearTimeout(plugin.startTimer);
  }
});

test("dev9: ReminderView preserves keyed DOM rows across tab switches, markAllRead skips no-op writes, and restoreIds restores snapshot-backed todos", async () => {
  const { doc, host } = createUiEnv();
  const prevDoc = globalThis.document, prevActive = globalThis.activeDocument, prevWin = globalThis.window, prevRO = globalThis.ResizeObserver;
  globalThis.document = doc; globalThis.activeDocument = doc; globalThis.window = doc.defaultView; globalThis.ResizeObserver = doc.defaultView.ResizeObserver;
  try {
    const Notify = loadLocal(
      path.resolve(__dirname, "../src/plugin.js"),
      host,
      { append: "\nmodule.exports.ReminderView = ReminderView;" },
    );
    const now = Date.now();
    const todoId = "1".repeat(64), archivedOnlyId = "3".repeat(64), actId = "2".repeat(64);
    const storeMap = new Map([
      ["ui:tab", "activity"],
      [`r:${actId}`, 1],
      [`a:${archivedOnlyId}`, now - 5000],
      [`s:${archivedOnlyId}`, { id: archivedOnlyId, kind: "task", category: "assignment", targetId: "t-arch", at: now - 10000 }],
    ]);
    const fakeStore = {
      memory: false,
      get: k => storeMap.get(k),
      has: k => storeMap.has(k),
      stamp: () => now,
      entries: prefix => new Map([...storeMap.entries()].filter(([k]) => k.startsWith(prefix)).map(([k, value]) => [k, { value, at: now }])),
      set: (k, v) => { if (v === null) storeMap.delete(k); else storeMap.set(k, v); return true; },
      setMany: obj => { for (const [k, v] of Object.entries(obj)) { if (v === null) storeMap.delete(k); else storeMap.set(k, v); } return true; },
      delete: k => storeMap.delete(k),
      touch: () => false,
    };
    const tasks = new Map([
      ["t-1", { id: "t-1", heads: ["h1"], values: { title: "Task One", status: "todo", assignee: "bob", owner: "alice" } }],
      ["t-arch", { id: "t-arch", heads: ["h2"], values: { title: "Completed Elsewhere", status: "done", assignee: "bob", owner: "alice" } }],
    ]);
    const reminders = [{
      id: todoId, kind: "task", category: "assignment", targetId: "t-1",
      sender: "alice", title: "Task One", reason: "Assigned to you", acknowledged: false,
    }];
    const api = {
      version: 1, getActor: () => "bob", errors: () => [],
      getMembers: () => [{ id: "bob", label: "Bob" }, { id: "alice", label: "Alice" }],
      get: (kind, id) => (kind === "task" ? tasks.get(id) || null : null),
      list: kind => (kind === "task" ? [...tasks.values()] : []),
      workspace: { diagnostics: [], allowedSource: () => true },
    };
    const plugin = new Notify({
      vault: { configDir: ".obsidian", getAbstractFileByPath: () => null },
      workspace: { trigger() {}, getLeavesOfType: () => [] },
      plugins: { plugins: { "orbit-identity": { api } } },
    }, { id: "orbit-notify", version: "0.1.0" });
    plugin.active = true; plugin.epoch = 1; plugin.markRevision = 1;
    plugin.device = { openIn: "reuse", seen: {}, titles: { [archivedOnlyId]: "Completed Elsewhere" }, panes: { activity: { open: {}, shares: {} }, todo: { open: {}, shares: {} } } };
    plugin.saveDevice = patch => { Object.assign(plugin.device, patch); };
    plugin.store = () => fakeStore;
    const state = initialState();
    state.actors.bob = {
      receipts: {}, folds: {}, cursor: { head: "a".repeat(40), at: now },
      inbox: [{ id: actId, group: "page:Notes/A.md:1", kind: "edit", reason: "edited-your-page", sender: "alice", senders: ["alice"], path: "Notes/A.md", summary: "Updated", at: now - 1000, count: 1, read: true }],
      rebaseline: false, feed: 2, recent: [],
    };
    plugin.delivery = new NotificationDelivery({ state, save: async () => {}, notify: () => ({ ok: true }), current: () => true });
    plugin.feed = { status: { state: "ok", at: now }, healthy: () => true, held: () => false };
    plugin.snapshot = async () => ({ actor: "bob", api, rows: reminders, signature: "sig-1" });

    // markAllRead() skips markActivity when all activity rows are already read.
    let markCalls = 0;
    const origMarkActivity = plugin.markActivity.bind(plugin);
    plugin.markActivity = (...args) => { markCalls++; return origMarkActivity(...args); };
    await plugin.markAllRead();
    assert.equal(markCalls, 0);

    // restoreIds() restores a snapshot-backed archived to-do even when live reminders no longer list it.
    const restored = await plugin.restoreIds([archivedOnlyId]);
    assert.equal(restored.updated, 1);
    assert.equal(storeMap.has(`a:${archivedOnlyId}`), false);

    // ReminderView preserves keyed DOM row identity across activity <-> todo switches.
    const view = new Notify.ReminderView({ app: plugin.app }, plugin);
    try {
      view.alive = true;
      storeMap.set("ui:tab", "todo");
      await view.render(true);
      const firstTodoRow = view.contentEl.querySelector(`.orbit-notify-row[data-id="${todoId}"]`);
      assert.equal(Boolean(firstTodoRow), true);
      storeMap.set("ui:tab", "activity");
      await view.render(true);
      storeMap.set("ui:tab", "todo");
      await view.render(true);
      const secondTodoRow = view.contentEl.querySelector(`.orbit-notify-row[data-id="${todoId}"]`);
      assert.equal(firstTodoRow === secondTodoRow, true);
    } finally {
      view.sleep();
    }
  } finally {
    globalThis.document = prevDoc; globalThis.activeDocument = prevActive; globalThis.window = prevWin; globalThis.ResizeObserver = prevRO;
  }
});

test("dev9: BulletinView deduplicates concurrent unfold(), recovers skipped rows on re-fold, and reuses keyed row nodes across grouping switches", async () => {
  const { doc, host } = createUiEnv();
  const prevDoc = globalThis.document, prevActive = globalThis.activeDocument, prevWin = globalThis.window, prevRO = globalThis.ResizeObserver;
  globalThis.document = doc; globalThis.activeDocument = doc; globalThis.window = doc.defaultView; globalThis.ResizeObserver = doc.defaultView.ResizeObserver;
  try {
    const Notify = loadLocal(
      path.resolve(__dirname, "../src/plugin.js"),
      host,
      { append: "\nmodule.exports.BulletinView = BulletinView; module.exports.bulletinState = bulletinState;" },
    );
    const now = 1763100000000;
    const members = [{ id: "bob", label: "Bob" }, { id: "alice", label: "Alice" }];
    const api = { version: 1, getActor: () => "bob", errors: () => [], getMembers: () => members, workspace: { diagnostics: [], allowedSource: () => true } };
    const plugin = new Notify({
      vault: { configDir: ".obsidian", getAbstractFileByPath: p => ({ path: p, extension: "md" }) },
      workspace: { rootSplit: {}, trigger() {}, getLeavesOfType: () => [] },
      plugins: { plugins: { "orbit-identity": { api } } },
    }, { id: "orbit-notify", version: "0.1.0" });
    plugin.active = true;
    plugin.device = { bulletin: Notify.bulletinState(null) };
    plugin.saveDevice = patch => { Object.assign(plugin.device, patch); };

    const view = new Notify.BulletinView({ app: plugin.app, getRoot: () => plugin.app.workspace.rootSplit }, plugin);
    view.build();
    view.data = {
      head: "a".repeat(40),
      since: now - 86400000,
      more: false,
      actor: "bob",
      roster: members,
      events: [{
        key: "ev-reuse-1",
        type: "created",
        login: "alice",
        path: "产品与研发/设计.md",
        area: "产品与研发",
        folder: "产品与研发",
        sentence: "新增架构说明",
        at: now - 3000,
      }],
    };
    view.render();
    const rowDay = view.body.querySelector(".orbit-notify-feed-row");
    assert.equal(Boolean(rowDay), true);

    view.setState({ grouping: "member" });
    const rowMember = view.body.querySelector(".orbit-notify-feed-row");
    assert.equal(rowDay === rowMember, true);

    // Concurrent unfold() deduplicates in-flight batch and restores skipped rows if group is re-folded mid-await.
    let releaseCheck;
    let checkCalls = 0;
    plugin.bulletinPending = rows => rows;
    plugin.checkBulletinRows = () => {
      checkCalls++;
      return new Promise(resolve => { releaseCheck = resolve; });
    };
    const foldedKey = "folder:产品与研发";
    plugin.saveBulletin({ grouping: "folder", folds: { [foldedKey]: false } });
    view.render();
    const group = view.groups.find(g => g.key === foldedKey);
    assert.equal(group.skipped.length, 1);

    plugin.saveBulletin({ folds: {} });
    const p1 = view.unfold(group);
    const p2 = view.unfold(group);
    assert.ok(group.unfolding);
    assert.equal(checkCalls, 1);

    // Re-fold while checkBulletinRows is still awaiting -> rows must be put back into group.skipped!
    plugin.saveBulletin({ folds: { [foldedKey]: false } });
    releaseCheck();
    await Promise.all([p1, p2]);
    assert.equal(checkCalls, 1);
    assert.equal(group.skipped.length, 1);
    assert.equal(group.unfolding, null);
    await view.onClose();
  } finally {
    globalThis.document = prevDoc; globalThis.activeDocument = prevActive; globalThis.window = prevWin; globalThis.ResizeObserver = prevRO;
  }
});

test("dev9: createStatsBoard resets focused day when clicking active range and preserves out-of-range setDay across auto-widening", async () => {
  const { doc, host } = createUiEnv();
  const prevDoc = globalThis.document, prevActive = globalThis.activeDocument, prevWin = globalThis.window, prevRO = globalThis.ResizeObserver;
  globalThis.document = doc; globalThis.activeDocument = doc; globalThis.window = doc.defaultView; globalThis.ResizeObserver = doc.defaultView.ResizeObserver;
  try {
    const notifySrc = path.resolve(__dirname, "../src");
    const { buildStats } = loadLocal(path.join(notifySrc, "stats-build.js"), host);
    const { teamModel } = loadLocal(path.join(notifySrc, "stats-team.js"), host);
    const { createStatsBoard } = loadLocal(path.join(notifySrc, "stats-view.js"), host);

    const today = "2026-11-14";
    const in7Day = addDays(today, -2);
    const outOf7Day = addDays(today, -15);
    const roster = [{ id: "alice", label: "Alice", hue: 30 }];
    const records = {
      [outOf7Day]: { day: outOf7Day, key: "1:a", commits: 1, series: { alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "A.md": [120, 0, 8, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] } } },
      [in7Day]: { day: in7Day, key: "2:b", commits: 1, series: { alice: { commits: 1, files: 0, hours: [1, ...new Array(23).fill(0)], pages: { "A.md": [100, 0, 8, 0, 0, 0, 0, 0, 8] }, terms: [], mentions: [] } } },
    };

    const model = teamModel();
    const boardHost = doc.createElement("div");
    doc.body.appendChild(boardHost);
    const board = createStatsBoard({
      host: boardHost,
      model,
      load: async ({ days }) => buildStats({ records, facts: [], roster, range: { days, to: today } }),
      state: { range: 7, scope: null, layout: model.layout, choices: {}, hidden: [], version: model.version },
      saveState: () => {},
    });
    try {
      await board.read();

      // 1. Clicking an already-active range resets focused day.
      board.setDay(in7Day);
      assert.equal(board.day, in7Day);
      board.setRange(7);
      assert.equal(board.day, null);

      // 2. Focusing a day outside the current 7-day range widens to 30d AND keeps that day focused after async read().
      board.setDay(outOf7Day);
      assert.equal(board.range, 30);
      await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(board.day, outOf7Day);
    } finally {
      board.destroy();
    }
  } finally {
    globalThis.document = prevDoc; globalThis.activeDocument = prevActive; globalThis.window = prevWin; globalThis.ResizeObserver = prevRO;
  }
});
