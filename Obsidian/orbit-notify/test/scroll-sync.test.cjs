"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

class DomNode {
  constructor(tag, document) {
    this.tagName = String(tag || "div").toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = document;
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this._attrs = new Map();
    this.events = new Map();
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.tabIndex = 0;
    this.type = "";
    this.title = "";
    this._text = "";
    this._scrollTop = 0;
    this.scrollWrites = 0;
    this.rectTop = 0;
    this.height = 40;
    this.style = { setProperty() {} };
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => {
        this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(" ");
      },
      remove: (...names) => {
        this.className = this.className.split(/\s+/).filter(value => !names.includes(value)).join(" ");
      },
      toggle: (name, enabled) => (enabled ?? !this.classList.contains(name))
        ? this.classList.add(name)
        : this.classList.remove(name),
    };
  }
  get scrollTop() { return this._scrollTop; }
  set scrollTop(value) {
    this.scrollWrites++;
    this._scrollTop = Number(value) || 0;
  }
  get childNodes() { return this.children; }
  get firstElementChild() { return this.children[0] || null; }
  get childElementCount() { return this.children.length; }
  get isConnected() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur === this.ownerDocument.body;
  }
  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  setAttribute(name, value) { this._attrs.set(String(name), String(value)); }
  getAttribute(name) { return this._attrs.has(String(name)) ? this._attrs.get(String(name)) : null; }
  removeAttribute(name) { this._attrs.delete(String(name)); }
  appendChild(node) {
    if (node.remove) node.remove();
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  insertBefore(node, before) {
    if (node.remove) node.remove();
    node.parentNode = this;
    const index = before ? this.children.indexOf(before) : -1;
    if (index === -1) this.children.push(node);
    else this.children.splice(index, 0, node);
    return node;
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    }
    this.parentNode = null;
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = "";
    for (const node of nodes) this.appendChild(node);
  }
  set textContent(value) {
    this.replaceChildren();
    this._text = String(value ?? "");
  }
  get textContent() {
    return this._text + this.children.map(child => child.textContent).join("");
  }
  getBoundingClientRect() {
    if (this.classList.contains("orbit-ui-pane-body")) {
      return { top: this.rectTop, bottom: this.rectTop + (this.height || 300), height: this.height || 300 };
    }
    const body = this.closest(".orbit-ui-pane-body");
    if (body && this.classList.contains("orbit-notify-row")) {
      let y = 0;
      for (const child of body.children) {
        if (child === this) break;
        if (!child.classList.contains("is-leaving")) y += child.height || 80;
      }
      const top = body.rectTop + y - body.scrollTop;
      const height = this.height || 80;
      return { top, bottom: top + height, height };
    }
    return { top: this.rectTop, bottom: this.rectTop + this.height, height: this.height };
  }
  matches(selector) {
    return selector.split(",").some(raw => {
      const trimmed = raw.trim().replace(/^:scope\s*>\s*/, "");
      if (trimmed === "*") return true;
      const match = trimmed.match(/^([a-zA-Z0-9_-]*)(?:\.([^[\s]+))?(?:\[([^\]]+)\])?$/);
      if (!match) return false;
      const [, tag, clsChain] = match;
      const classes = clsChain ? clsChain.split(".").filter(Boolean) : [];
      const attrMatch = trimmed.match(/\[([^\]=]+)(?:=([^\]]+))?\]/);
      if (attrMatch) {
        const attr = attrMatch[1];
        if (attr.startsWith("data-")) {
          const key = attr.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          if (!(key in this.dataset)) return false;
        }
      }
      return (!tag || this.tagName === tag.toUpperCase())
        && classes.every(cls => this.classList.contains(cls));
    });
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.tagName) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    if (selector.startsWith(":scope > ")) {
      const inner = selector.slice(":scope > ".length);
      return this.children.filter(child => child.matches(inner));
    }
    return this.children.flatMap(child => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(name, fn) { this.events.set(name, [...(this.events.get(name) || []), fn]); }
  removeEventListener() {}
}

function createDocument() {
  const doc = {
    activeElement: null,
    hidden: false,
    createElement: tag => new DomNode(tag, doc),
    createTextNode: text => ({ nodeType: 3, textContent: String(text ?? ""), parentNode: null, remove() {} }),
  };
  doc.body = doc.createElement("body");
  doc.defaultView = { setTimeout, clearTimeout, requestAnimationFrame: fn => setImmediate(fn) };
  return doc;
}

class Component {
  constructor() { this.children = []; this.cleanups = []; }
  load() {}
  unload() { for (const child of [...this.children]) child.unload(); for (const fn of this.cleanups) fn(); this.cleanups = []; }
  addChild(child) { this.children.push(child); child.load(); return child; }
  removeChild(child) { child.unload(); this.children = this.children.filter(x => x !== child); }
  register(fn) { this.cleanups.push(fn); }
  registerEvent(ref) { this.cleanups.push(() => { if (typeof ref === "function") ref(); }); }
}

function makeHost() {
  return {
    Component,
    MarkdownRenderer: { render: async (_app, text, el) => { el.textContent = text; } },
    ItemView: class extends Component {
      constructor(leaf) { super(); this.leaf = leaf; }
      registerDomEvent() {}
    },
    Plugin: class extends Component {},
    PluginSettingTab: class {},
    Setting: class {},
    Notice: class {},
    TFile: class {},
    Menu: class {},
    Keymap: {},
    parseYaml: () => ({}),
    setIcon() {},
    getLanguage: () => "en",
  };
}

function makePane(doc, paneId, rowIds, { rectTop = 100, rowHeight = 80 } = {}) {
  const pane = doc.createElement("div");
  pane.classList.add("orbit-ui-pane");
  pane.dataset.pane = paneId;
  const body = doc.createElement("div");
  body.classList.add("orbit-ui-pane-body");
  body.rectTop = rectTop;
  body.height = 300;
  for (const id of rowIds) {
    const row = doc.createElement("div");
    row.classList.add("orbit-notify-row");
    row.dataset.id = id;
    row.height = rowHeight;
    body.appendChild(row);
  }
  pane.appendChild(body);
  return { pane, body };
}

test("ReminderView.places and restore preserve scrolled pane offset without snapping to zero", () => {
  const { ReminderView } = loadLocal(path.resolve(__dirname, "../src/view.js"), makeHost());
  const doc = createDocument();
  const list = doc.createElement("div");
  const { pane, body } = makePane(doc, "unread", ["r0", "r1", "r2", "r3", "r4", "r5", "r6"]);
  list.appendChild(pane);
  doc.body.appendChild(list);

  const view = new ReminderView({ view: {} }, { app: { workspace: {} } });

  // Case (a): scrolled to 340px (partially past row r4: r4 at y=320 => top=80, body edge=100, offset=-20).
  // When rows do not move, restore must keep scrollTop=340 with zero extra scrollTop writes.
  body.scrollTop = 340;
  body.scrollWrites = 0;
  const places = view.places(list);
  assert.equal(places.get("unread").id, "r4");
  assert.equal(places.get("unread").offset, -20);
  view.restore(list, places);
  assert.equal(body.scrollTop, 340);
  assert.equal(body.scrollWrites, 0);

  // Case (b): prepending a 100px row above r4 advances scrollTop by 100px so r4 stays at offset=-20.
  const prepended = doc.createElement("div");
  prepended.classList.add("orbit-notify-row");
  prepended.dataset.id = "r-new";
  prepended.height = 100;
  body.insertBefore(prepended, body.children[0]);
  view.restore(list, places);
  assert.equal(body.scrollTop, 440);
  assert.equal(body.scrollWrites, 1);
  const r4 = body.querySelectorAll(".orbit-notify-row").find(n => n.dataset.id === "r4");
  assert.equal(r4.getBoundingClientRect().top - body.getBoundingClientRect().top, -20);

  // Case (c): if anchored row disappears, restore falls back to place.top.
  r4.remove();
  body.scrollTop = 0;
  view.restore(list, places);
  assert.equal(body.scrollTop, 340);

  // Case (d): clamp negative computed targets to >= 0.
  const onlyRow = body.querySelectorAll(".orbit-notify-row")[0];
  body.scrollTop = 10;
  onlyRow.height = 80;
  const clampPlaces = new Map([["unread", { top: 10, id: onlyRow.dataset.id, offset: 50 }]]);
  view.restore(list, clampPlaces);
  assert.equal(body.scrollTop, 0);
});

test("ReminderView.renderList skips redundant outer list.scrollTop writes within 0.5px tolerance", () => {
  const { ReminderView } = loadLocal(path.resolve(__dirname, "../src/view.js"), makeHost());
  const doc = createDocument();
  const list = doc.createElement("div");
  doc.body.appendChild(list);

  const openPanes = new Map();
  const plugin = {
    app: { workspace: { on: () => () => {} } },
    paneOpen: (_tab, id, isLast) => openPanes.get(id) ?? !isLast,
    paneShare: () => 1,
    listFolded: () => false,
    setFolded: () => {},
    provider: () => ({}),
  };
  const view = new ReminderView({ view: {} }, plugin);
  view.app = plugin.app;
  view.contentEl = doc.createElement("div");
  doc.body.appendChild(view.contentEl);

  const mkRow = id => ({
    id,
    kind: "mention",
    category: "comment",
    reason: "mention",
    title: `Row ${id}`,
    read: false,
    archived: false,
    time: 1000,
    actors: ["alice"],
    targetId: id,
  });
  const data = {
    tab: "activity",
    api: { get: () => null, list: () => [] },
    actor: "bob",
    activity: [mkRow("a1"), mkRow("a2")],
  };

  view.reconcile = (pane, rows) => {
    for (const rowData of rows) {
      if (!pane.drawn.has(rowData.id)) {
        const row = doc.createElement("div");
        row.classList.add("orbit-notify-row");
        row.dataset.id = rowData.id;
        row.height = 80;
        pane.body.appendChild(row);
        pane.drawn.set(rowData.id, { row, data: rowData, menus: new Map() });
      }
    }
  };
  view.arrive = () => {};
  view.times = () => {};
  view.tick = () => {};
  view.sweep = () => {};

  const shell = { list };
  view.renderList(shell, data);

  const mentionsBody = view.panes.get("mentions")?.body;
  assert.ok(mentionsBody);
  mentionsBody.scrollTop = 90;
  mentionsBody.scrollWrites = 0;

  list.scrollTop = 180;
  list.scrollWrites = 0;
  view.renderList(shell, data);
  assert.equal(list.scrollTop, 180);
  assert.equal(list.scrollWrites, 0);
  assert.equal(mentionsBody.scrollTop, 90);
  assert.equal(mentionsBody.scrollWrites, 0);

  // Within <= 0.5px tolerance during render skips write; > 0.5px drift restores captured scrollTop.
  const baseReconcile = view.reconcile;
  view.reconcile = (pane, rows) => {
    baseReconcile(pane, rows);
    if (pane.id === "mentions") list._scrollTop = 179.7;
  };
  list.scrollTop = 180;
  list.scrollWrites = 0;
  view.renderList(shell, data);
  assert.equal(list.scrollWrites, 0);

  view.reconcile = (pane, rows) => {
    baseReconcile(pane, rows);
    if (pane.id === "mentions") list._scrollTop = 120;
  };
  list.scrollTop = 180;
  list.scrollWrites = 0;
  view.renderList(shell, data);
  assert.equal(list.scrollTop, 180);
  assert.equal(list.scrollWrites, 1);
});

test("ReminderView.onOpen does not subscribe directly to orbit-sync:changed", async () => {
  const { ReminderView } = loadLocal(path.resolve(__dirname, "../src/view.js"), makeHost());
  const doc = createDocument();
  const listeners = new Map();
  const workspace = {
    on: (name, fn) => {
      listeners.set(name, [...(listeners.get(name) || []), fn]);
      return () => {};
    },
  };
  const plugin = { app: { workspace } };
  const view = new ReminderView({ view: {} }, plugin);
  view.app = plugin.app;
  view.contentEl = doc.createElement("div");
  doc.body.appendChild(view.contentEl);
  let queueCalls = 0;
  view.queue = () => { queueCalls++; };
  view.render = async () => {};

  await view.onOpen();
  assert.equal(listeners.has("orbit-sync:changed"), false);
  for (const fn of listeners.get("orbit-sync:changed") || []) fn();
  assert.equal(queueCalls, 0);

  assert.equal(listeners.has("orbit-notify:changed"), true);
  for (const fn of listeners.get("orbit-notify:changed") || []) fn();
  assert.equal(queueCalls, 1);
});

async function withTempGitRepo(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-notify-sync-"));
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Alice");
  git("config", "user.email", "alice@example.com");
  fs.writeFileSync(path.join(dir, "Note.md"), "# Note\n", "utf8");
  git("add", "Note.md");
  git("commit", "-q", "-m", "Init");
  try {
    await fn({ dir, git });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("OrbitNotifyPlugin.onSyncChanged ignores routine sync cycles and fires only on HEAD move, held items, or actionable state changes", async () => {
  await withTempGitRepo(async ({ dir, git }) => {
    const OrbitNotifyPlugin = loadLocal(path.resolve(__dirname, "../src/plugin.js"), makeHost());
    const { readGitHeadSignature } = loadLocal(path.resolve(__dirname, "../src/common.js"), makeHost());

    const plugin = new OrbitNotifyPlugin();
    plugin.active = true;
    plugin.epoch = 0;
    plugin.pollDelay = 120000;
    plugin.feed = { hasHeld: () => false };
    plugin.provider = () => ({ getActor: () => "alice" });
    plugin.app = { vault: { adapter: { getBasePath: () => dir } } };
    plugin.lastKnownHeadSig = await readGitHeadSignature(dir);

    const scheduleCalls = [];
    let invalidated = 0;
    plugin.invalidateReleases = () => { invalidated++; };
    plugin.schedule = opts => scheduleCalls.push(opts);

    // Case (a): fresh plugin receiving routine cycle states (even with advancing info.at) does not bump epoch or schedule.
    for (const info of [
      { state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 1000 },
      { state: "syncing", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 1000 },
      { state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 2000 },
      { state: "idle", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 3000 },
      { state: "waiting", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 4000 },
      { state: "", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 5000 },
    ]) {
      await plugin.onSyncChanged(info);
    }
    assert.equal(plugin.epoch, 0);
    assert.equal(scheduleCalls.length, 0);
    assert.equal(invalidated, 0);

    // Case (b): advancing HEAD schedules feed+releases refresh once, then routine ticks remain silent.
    fs.writeFileSync(path.join(dir, "Pulled.md"), "# Pulled\n", "utf8");
    git("add", "Pulled.md");
    git("commit", "-q", "-m", "Pulled");
    await plugin.onSyncChanged({ state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 6000 });
    assert.equal(plugin.epoch, 1);
    assert.equal(invalidated, 1);
    assert.equal(plugin.pollDelay, 60000);
    assert.deepEqual(scheduleCalls, [{ feed: true, releases: true }]);

    await plugin.onSyncChanged({ state: "syncing", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 6000 });
    await plugin.onSyncChanged({ state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 7000 });
    assert.equal(plugin.epoch, 1);
    assert.equal(scheduleCalls.length, 1);

    // Case (c): actionable alerts and return to normal trigger feed:false schedules cleanly.
    await plugin.onSyncChanged({ state: "error", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 8000 });
    assert.equal(plugin.epoch, 2);
    assert.deepEqual(scheduleCalls.at(-1), { feed: false, releases: false });

    await plugin.onSyncChanged({ state: "paused", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 8100 });
    await plugin.onSyncChanged({ state: "auth", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 8200 });
    await plugin.onSyncChanged({ state: "synced", conflicts: 1, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 8300 });
    assert.equal(plugin.epoch, 5);

    await plugin.onSyncChanged({ state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 8400 });
    assert.equal(plugin.epoch, 6);
    assert.deepEqual(scheduleCalls.at(-1), { feed: false, releases: false });

    // Routine cycle after recovery stays quiet.
    await plugin.onSyncChanged({ state: "syncing", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 8500 });
    await plugin.onSyncChanged({ state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 8600 });
    assert.equal(plugin.epoch, 6);

    // Case (d): null info and recovery from null both trigger alert updates.
    await plugin.onSyncChanged(null);
    assert.equal(plugin.epoch, 7);
    assert.deepEqual(scheduleCalls.at(-1), { feed: false, releases: false });

    await plugin.onSyncChanged({ state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 9000 });
    assert.equal(plugin.epoch, 8);
    assert.deepEqual(scheduleCalls.at(-1), { feed: false, releases: false });

    // Case (e): held items still schedule feed refresh without bumping releases unless HEAD moved.
    plugin.feed = { hasHeld: () => true };
    await plugin.onSyncChanged({ state: "synced", conflicts: 0, heldDeletes: { count: 0 }, heldAccess: [], waitingMerge: [], at: 9500 });
    assert.equal(plugin.epoch, 9);
    assert.deepEqual(scheduleCalls.at(-1), { feed: true, releases: false });

    clearTimeout(plugin.pollTimer);
    clearTimeout(plugin.timer);
  });
});
