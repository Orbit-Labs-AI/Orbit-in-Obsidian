import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Stub `obsidian` cleanly in Node CJS cache.
const originalResolve = Module._resolveFilename;
const MOCK_OBSIDIAN = "__orbit_test_obsidian_board_notify__";
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === "obsidian") return MOCK_OBSIDIAN;
  return originalResolve.call(this, request, parent, isMain, options);
};
require.cache[MOCK_OBSIDIAN] = {
  id: MOCK_OBSIDIAN,
  filename: MOCK_OBSIDIAN,
  loaded: true,
  exports: {
    Plugin: class Plugin { constructor(app, manifest) { this.app = app; this.manifest = manifest; } register() {} registerEvent() {} },
    ItemView: class ItemView {},
    Modal: class Modal {},
    Menu: class Menu { addItem() { return this; } showAtMouseEvent() {} },
    Notice: class Notice {},
    MarkdownRenderer: { render: async () => {} },
    setIcon(el, icon) { if (el?.dataset) el.dataset.icon = icon; },
    setTooltip() {},
  },
};

const {
  errorText,
  between,
  nextRank,
  firstRank,
  compareTasks,
  assertUnchanged,
} = require("../plugins/orbit-board/src/ui.js");
const { tasksPanel } = require("../plugins/orbit-board/src/tasks-panel.js");
const { whiteboardPanel } = require("../plugins/orbit-board/src/whiteboard-panel.js");
const { SCORE, buildStats, dayMetrics, Stats } = require("../plugins/orbit-notify/src/stats-data.js");
const { createStatsBoard } = require("../plugins/orbit-notify/src/stats-view.js");
const { dayRange, addDays, scoreOf } = require("../../orbit-core/stats/stats.js");
const { yieldTurn } = require("../../orbit-core/runtime/schedule.js");

function makeDomEnv() {
  const createEl = (tag, ns = null) => {
    const children = [];
    const classes = new Set();
    const attrs = new Map();
    const listeners = new Map();
    const styleMap = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      ns,
      nodeType: 1,
      doc,
      parentNode: null,
      children,
      childNodes: children,
      dataset: {},
      textContent: "",
      _innerHTML: "",
      get innerHTML() { return this._innerHTML; },
      set innerHTML(v) { this._innerHTML = v; if (v === "") children.length = 0; },
      hidden: false,
      offsetHeight: 96,
      offsetWidth: 100,
      get isConnected() { return Boolean(this.parentNode); },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      get lastElementChild() { return children.at(-1) || null; },
      get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
      },
      empty() { children.length = 0; },
      replaceChildren(...nodes) {
        children.length = 0;
        for (const n of nodes) {
          if (typeof n === "string") {
            const textNode = createEl("span");
            textNode.textContent = n;
            this.appendChild(textNode);
          } else if (n) {
            this.appendChild(n);
          }
        }
      },
      addClass: (...names) => names.forEach((n) => String(n).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c))),
      removeClass: (...names) => names.forEach((n) => String(n).split(/\s+/).filter(Boolean).forEach((c) => classes.delete(c))),
      toggleClass: (n, on) => (on === undefined ? (classes.has(n) ? (classes.delete(n), false) : (classes.add(n), true)) : (on ? classes.add(n) : classes.delete(n), Boolean(on))),
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        toggle: (n, on) => (on === undefined ? (classes.has(n) ? (classes.delete(n), false) : (classes.add(n), true)) : (on ? classes.add(n) : classes.delete(n), on)),
        contains: (n) => classes.has(n),
      },
      get className() { return [...classes].join(" "); },
      set className(v) {
        classes.clear();
        String(v || "").split(/\s+/).filter(Boolean).forEach((n) => classes.add(n));
      },
      style: {
        setProperty: (k, v) => styleMap.set(k, v),
        removeProperty: (k) => styleMap.delete(k),
        getPropertyValue: (k) => styleMap.get(k) || "",
        set left(v) { styleMap.set("left", v); },
        get left() { return styleMap.get("left") || ""; },
        set top(v) { styleMap.set("top", v); },
        get top() { return styleMap.get("top") || ""; },
        set transform(v) { styleMap.set("transform", v); },
        get transform() { return styleMap.get("transform") || ""; },
      },
      setAttribute: (k, v) => {
        if (k === "class") el.className = v;
        else attrs.set(k, String(v));
      },
      getAttribute: (k) => (k === "class" ? el.className : attrs.get(k) ?? null),
      removeAttribute: (k) => attrs.delete(k),
      appendChild(child) {
        if (child.parentNode && child.parentNode !== this) {
          const i = child.parentNode.children.indexOf(child);
          if (i >= 0) child.parentNode.children.splice(i, 1);
        }
        const existing = children.indexOf(child);
        if (existing >= 0) children.splice(existing, 1);
        child.parentNode = this;
        children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentNode) {
          const i = child.parentNode.children.indexOf(child);
          if (i >= 0) child.parentNode.children.splice(i, 1);
        }
        child.parentNode = this;
        const at = children.indexOf(ref);
        if (at < 0) children.push(child);
        else children.splice(at, 0, child);
        return child;
      },
      prepend(child) {
        return this.insertBefore(child, children[0] || null);
      },
      remove() {
        if (!this.parentNode) return;
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
        this.parentNode = null;
      },
      addEventListener: (evt, fn) => {
        if (!listeners.has(evt)) listeners.set(evt, []);
        listeners.get(evt).push(fn);
      },
      removeEventListener: (evt, fn) => {
        const list = listeners.get(evt);
        if (list) {
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        }
      },
      dispatch(evt, payload = {}) {
        for (const fn of [...(listeners.get(evt) || [])]) fn({ preventDefault() {}, stopPropagation() {}, ...payload });
      },
      querySelector(selector) {
        const clean = selector.replace(/^:scope\s*>\s*/, "");
        const want = clean.replace(/^\./, "");
        const walk = (node) => {
          for (const c of node.children) {
            if (clean.startsWith(".") ? c.classList.contains(want) : c.tagName.toLowerCase() === clean.toLowerCase()) return c;
            const nested = walk(c);
            if (nested) return nested;
          }
          return null;
        };
        return walk(this);
      },
      querySelectorAll() { return []; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }),
      createEl(subTag, opts = {}) {
        const node = createEl(subTag);
        if (typeof opts === "string") node.className = opts;
        else {
          if (opts.cls) node.className = opts.cls;
          if (opts.text !== undefined) node.textContent = String(opts.text);
        }
        this.appendChild(node);
        return node;
      },
    };
    el.ownerDocument = doc;
    return el;
  };
  let rafId = 1;
  const rafQueue = new Map();
  const doc = {
    nodeType: 9,
    createElement: (tag) => createEl(tag),
    createElementNS: (ns, tag) => createEl(tag, ns),
    defaultView: {
      requestAnimationFrame: (cb) => {
        const id = rafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame: (id) => {
        rafQueue.delete(id);
      },
      flushRaf: () => {
        const pending = [...rafQueue.entries()];
        rafQueue.clear();
        for (const [, cb] of pending) cb(16);
      },
    },
  };
  return { doc, createEl, rafQueue };
}

describe("Orbit Board Personal fixes (S4-11, PERF-10, PERF-12)", () => {
  it("computes ranks, task ordering, and preserves conflict-safe optimistic check messages (S4-11)", () => {
    const t1 = { id: "a", values: { rank: 1000, priority: "high", due: "2026-11-20", title: "Alpha", createdAt: "2026-11-10T00:00:00.000Z" } };
    const t2 = { id: "b", values: { rank: 2000, priority: "urgent", due: "2026-11-18", title: "Beta", createdAt: "2026-11-12T00:00:00.000Z" } };
    assert.equal(between(t1, t2), 1500);
    assert.equal(nextRank([t1, t2]), 3024);
    assert.equal(firstRank([t1, t2]), -1024);
    assert.equal([t1, t2].sort(compareTasks("priority"))[0].id, "b");
    assert.throws(
      () => assertUnchanged({ title: "Old", status: "todo" }, { title: "Remote edit", status: "todo" }, ["title", "status"]),
      /Changed elsewhere/,
    );
    const err = new Error("Task \"{title}\" moved.");
    err.values = { title: "Demo" };
    assert.match(errorText(err), /Demo/);
  });

  it("reuses existing lane and card DOM nodes incrementally in renderLanes (PERF-10)", () => {
    const { doc, createEl } = makeDomEnv();
    const boardRoot = createEl("div");
    boardRoot.ownerDocument = doc;
    const makeTask = (id, title, rank) => ({
      record: { id, nativeKind: "task", values: { title, status: "todo", priority: "medium", rank, labels: [], related: [], blockedBy: [], links: [] }, source: { path: "Orbit/Tasks.md" } },
      depth: 0,
      progress: null,
    });
    const host = Object.assign(Object.create(null), tasksPanel, {
      board: boardRoot,
      uid: "u1",
      state: { groupBy: "status" },
      pages: new Map(),
      focusTargets: [],
      plugin: { snapshot: () => snapshot },
      opt: (_k, _tab) => ({ fields: [] }),
      groupDefaults: () => ({}),
      acceptDrops() {},
      dragSource() {},
      taskLock: () => "",
      cardSignature: (item) => `${item.record.id}:${item.record.values.title}`,
      fillCard(card, item, _snap, sig) {
        card.dataset.sig = sig;
        card.dataset.taskId = item.record.id;
        card.orbitItem = item;
        card.textContent = item.record.values.title;
      },
    });
    let snapshot = { canWrite: true };
    const groups1 = [
      { key: "todo", name: "To do", icon: "circle", count: 2, items: [makeTask("t1", "First", 1), makeTask("t2", "Second", 2)] },
      { key: "doing", name: "In progress", icon: "clock", count: 0, items: [] },
    ];
    host.renderLanes(groups1, snapshot);
    const todoEntry = host.laneList.lanes.get("todo");
    const firstLaneEl = todoEntry.el;
    const firstCardEl = todoEntry.cards.get("t1");
    const secondCardEl = todoEntry.cards.get("t2");

    // Re-render with updated count and renamed card t1, unchanged card t2, dropped "doing" lane.
    const groups2 = [
      { key: "todo", name: "To do", icon: "circle", count: 2, items: [makeTask("t1", "First updated", 1), makeTask("t2", "Second", 2)] },
    ];
    host.renderLanes(groups2, snapshot);
    assert.equal(host.laneList.lanes.get("todo").el, firstLaneEl, "must reuse lane section DOM node");
    assert.equal(host.laneList.lanes.get("todo").cards.get("t1"), firstCardEl, "must reuse card DOM node on title update");
    assert.equal(host.laneList.lanes.get("todo").cards.get("t2"), secondCardEl, "must reuse untouched card node");
    assert.equal(firstCardEl.textContent, "First updated");
    assert.equal(secondCardEl.textContent, "Second");
    assert.equal(host.laneList.lanes.has("doing"), false, "disappeared lane must be removed");
  });

  it("patches SVG whiteboard edges incrementally and cleans up frame requests cleanly (PERF-12)", () => {
    const { doc, createEl, rafQueue } = makeDomEnv();
    const viewport = createEl("div");
    const layer = createEl("div");
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    layer.appendChild(svg);
    viewport.appendChild(layer);

    const view = Object.assign(Object.create(null), whiteboardPanel, {
      uid: "wb1",
      plugin: { dragged: null, notify() {} },
      wb: null,
      wbPosition: (id) => (id === "t1" ? { x: 0, y: 0 } : { x: 300, y: 100 }),
      wbApply() { view.wbEdges(); },
      wbZoom() {},
    });
    const wb = view.wbState();
    wb.viewport = viewport;
    wb.layer = layer;
    wb.svg = svg;
    wb.byId = new Map([["t1", {}], ["t2", {}]]);
    wb.cycles = new Set();
    wb.edges = [{ key: "blocks:t1:t2", kind: "blocks", from: "t1", to: "t2" }];

    view.wbEdges();
    const edge1 = wb.edgeNodes.get("blocks:t1:t2");
    assert.ok(edge1?.path);
    const originalPath = edge1.path;

    // Selection toggles class in place without recreating `<path>`.
    wb.selected = "blocks:t1:t2";
    view.wbEdges();
    assert.equal(wb.edgeNodes.get("blocks:t1:t2").path, originalPath);
    assert.match(originalPath.getAttribute("class"), /is-selected/);

    // Wheel coalesces in rAF and wbCleanup cancels scheduled frames cleanly.
    view.wbEvents(viewport);
    viewport.dispatch("wheel", { deltaX: 10, deltaY: 20, ctrlKey: false, metaKey: false });
    assert.equal(rafQueue.size, 1);
    view.wbCleanup();
    assert.equal(rafQueue.size, 0, "wbCleanup must cancel pending animation frames");
  });
});

describe("Orbit Notify Personal fixes (PERF-01, PERF-13)", () => {
  it("computes rolling 7-day scores identically to scoreOf and lazily evaluates keyword days (PERF-13)", () => {
    const to = "2026-11-14";
    const keys = dayRange(addDays(to, -34), to);
    const records = keys.map((day, i) => ({
      day,
      local: { changes: 3 },
      outside: { changes: i % 3 === 0 ? 1 : 0 },
      terms: [[`topic${i}`, 3, 1, "note1 note2 note3"]],
      pages: { "note.md": [(i % 5) * 400 + 200, 20, i % 3 === 0 ? 150 : 0, 0, i % 3 === 0 ? 12 : 4] },
      hours: new Array(24).fill(0).map((_, h) => (h === 10 ? 2 : 0)),
    }));

    const stats = buildStats({
      records,
      range: { days: 35, to },
      now: Date.parse(`${to}T12:00:00.000Z`),
      known: { from: keys[0], wordsFrom: keys[0], ready: true },
    });

    // Verify exact sliding-window parity against reference scoreOf per day.
    const byDay = new Map(records.map((r) => [r.day, r]));
    const empty = dayMetrics(null);
    for (let idx = 0; idx < keys.length; idx++) {
      const k = keys[idx];
      const windowDays = dayRange(addDays(k, -6), k).map((d) => (d >= keys[0] && byDay.has(d) ? dayMetrics(byDay.get(d)) : empty));
      const expected = scoreOf(windowDays, SCORE).score;
      assert.ok(Math.abs(stats.scores.rolling.total[idx] - expected) < 1e-9, `rolling mismatch at ${k}: ${stats.scores.rolling.total[idx]} vs ${expected}`);
    }

    // Verify keywords.days uses lazy property getters.
    const desc = Object.getOwnPropertyDescriptor(stats.keywords.days, keys[0]);
    assert.equal(typeof desc?.get, "function");
    const firstDayKeywords = stats.keywords.days[keys[0]];
    assert.equal(firstDayKeywords.total[0][0], "topic0");
    assert.equal(firstDayKeywords.total[0][1], 3);
  });

  it("memoizes Stats.statsData across matching revisions and cancels resize rAF on destroy (PERF-01, PERF-13)", async () => {
    let reads = 0;
    const fakeCollector = {
      revision: 3,
      start: async () => {},
      settle: async () => {},
      coverage: () => ({ from: "2026-11-01", wordsFrom: "2026-11-01", ready: true }),
      totals: () => ({ notes: 5, words: 1200 }),
      read: () => {
        reads++;
        return [{ day: "2026-11-14", local: { changes: 1 }, pages: { "note.md": [100, 0, 0, 0, 4] }, terms: [["alpha", 3, 1, "note1"]] }];
      },
    };
    const fakeWorkspace = { revision: 7 };
    const host = Object.assign(Object.create(Stats.prototype), {
      startedLog: async () => ({ opened: async () => {} }),
      changeStats: fakeCollector,
      provider: () => ({ workspace: fakeWorkspace, list: () => [], reviews: { list: () => [] } }),
      current: () => true,
      manifest: { version: "0.0.4" },
      epoch: 1,
    });

    const a = await host.statsData({ days: 7 });
    const b = await host.statsData({ days: 7 });
    assert.equal(a, b, "unchanged collector & workspace revisions should hit memo cache");
    assert.equal(reads, 1);

    fakeCollector.revision = 4;
    const c = await host.statsData({ days: 7 });
    assert.notEqual(c, a);
    assert.equal(reads, 2);

    // Also test stats-view destroy cancelling resize rAF and yieldTurn asynchronous resolution.
    const { doc, createEl, rafQueue } = makeDomEnv();
    const container = createEl("div");
    let observerCallback = null;
    const disconnected = [];
    doc.defaultView.ResizeObserver = class MockResizeObserver {
      constructor(cb) { observerCallback = cb; }
      observe() {}
      disconnect() { disconnected.push(true); }
    };
    const board = createStatsBoard({
      host: container,
      load: async () => c,
      saveState: () => {},
    });
    await board.read();
    observerCallback?.();
    assert.equal(rafQueue.size, 1);
    board.destroy();
    assert.equal(rafQueue.size, 0, "destroy must cancel pending resize rAF");
    assert.equal(disconnected.length, 2);

    const turned = await yieldTurn();
    assert.equal(turned, undefined);
  });
});
