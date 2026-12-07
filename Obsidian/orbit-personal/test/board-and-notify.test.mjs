import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";

import { renderEnv } from "../../orbit-core/test/helpers/render-dom.mjs";

const require = createRequire(import.meta.url);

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
    PluginSettingTab: class PluginSettingTab {},
    Setting: class Setting {},
    Component: class Component {},
    TFile: class TFile {},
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
const { ownModel } = require("../plugins/orbit-notify/src/stats-own.js");
const { plainText, isTableSep, Lists, validRows } = require("../plugins/orbit-notify/src/todos.js");
const { todoSection } = require("../plugins/orbit-notify/src/notify-sections.js");
const { NotifyView } = require("../plugins/orbit-notify/src/view.js");
const { detailPane } = require("../plugins/orbit-board/src/detail-pane.js");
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

    wb.selected = "blocks:t1:t2";
    view.wbEdges();
    assert.equal(wb.edgeNodes.get("blocks:t1:t2").path, originalPath);
    assert.match(originalPath.getAttribute("class"), /is-selected/);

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

    const byDay = new Map(records.map((r) => [r.day, r]));
    const empty = dayMetrics(null);
    for (let idx = 0; idx < keys.length; idx++) {
      const k = keys[idx];
      const windowDays = dayRange(addDays(k, -6), k).map((d) => (d >= keys[0] && byDay.has(d) ? dayMetrics(byDay.get(d)) : empty));
      const expected = scoreOf(windowDays, SCORE).score;
      assert.ok(Math.abs(stats.scores.rolling.total[idx] - expected) < 1e-9, `rolling mismatch at ${k}: ${stats.scores.rolling.total[idx]} vs ${expected}`);
    }

    const desc = Object.getOwnPropertyDescriptor(stats.keywords.days, keys[0]);
    assert.equal(typeof desc?.get, "function");
    const firstDayKeywords = stats.keywords.days[keys[0]];
    assert.equal(firstDayKeywords.total[0][0], "topic0");
    assert.equal(firstDayKeywords.total[0][1], 3);
  });

  it("memoizes Stats.statsData across matching revisions, and a destroyed board leaves no frame, timer or observer (PERF-01, PERF-13)", async () => {
    let reads = 0;
    const fakeCollector = {
      revision: 3,
      start: async () => {},
      settle: async () => {},
      coverage: () => ({ from: "2026-11-01", wordsFrom: "2026-11-01", ready: true }),
      totals: () => ({ notes: 5, words: 1200 }),
      readView: () => {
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
      manifest: { version: "0.0.7" },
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

    const env = renderEnv();
    const container = env.doc.createElement("div");
    env.doc.body.appendChild(container);
    const board = createStatsBoard({ host: container, model: ownModel(), state: { range: 7 }, load: async () => c, saveState: () => {} });
    await board.read();
    await env.drain();
    board.destroy();
    await env.drain();
    assert.deepEqual(env.pending(), { frames: 0, timers: 0, idles: 0, tasks: 0, ports: 0 }, "destroy leaves no frame, timer or task behind");
    assert.equal(env.observers(), 0, "destroy disconnects every observer");

    const turned = await yieldTurn();
    assert.equal(turned, undefined);
  });
});

describe("Phase 2 Personal Board & Notify regressions", () => {
  it("parses table separators linearly without catastrophic backtracking (BUG-279)", () => {
    assert.equal(isTableSep("| --- | :--- | ---: |"), true);
    assert.equal(isTableSep("| -- | --- |"), false);
    const t0 = performance.now();
    const out = plainText(`${"-".repeat(40000)}!`, 40);
    assert.ok(performance.now() - t0 < 250);
    assert.ok(out.length <= 40);
  });

  it("updates waiting review count when reviews change while workspace revision is unchanged (BUG-285)", async () => {
    let rev = 1;
    let list = [{ waiting: true }];
    const fakeCollector = {
      revision: 1,
      start: async () => {},
      settle: async () => {},
      coverage: () => ({ from: "2026-11-01", wordsFrom: "2026-11-01", ready: true }),
      totals: () => ({ notes: 1, words: 100 }),
      readView: () => [],
    };
    const host = Object.assign(Object.create(Stats.prototype), {
      startedLog: async () => ({ opened: async () => {} }),
      changeStats: fakeCollector,
      provider: () => ({ workspace: { revision: 5 }, list: () => [], reviews: { revision: () => rev, list: () => list } }),
      current: () => true,
      manifest: { version: "0.0.9" },
      epoch: 1,
    });
    const first = await host.statsData({ days: 7 });
    assert.equal(first.project.reviews.waiting, 1);
    rev = 2;
    list = [{ waiting: true }, { waiting: true }];
    const second = await host.statsData({ days: 7 });
    assert.equal(second.project.reviews.waiting, 2);
  });

  it("allows Archive and Private folders in Personal Notify while rejecting hidden/unsafe paths (BUG-291)", () => {
    const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
    const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
      app: { metadataCache: { isUserIgnored: p => p.startsWith("Ignored/") } },
    });
    assert.equal(plugin.allowed("Archive/Old.md"), true);
    assert.equal(plugin.allowed("Private/Diary.md"), true);
    assert.equal(plugin.allowed("私有/笔记.md"), true);
    assert.equal(plugin.allowed("Ignored/Secret.md"), false);
    assert.equal(plugin.allowed(".obsidian/config.md"), false);
    assert.equal(plugin.allowed("../outside.md"), false);
  });

  it("supports OC-38 ProvidedRows with 200-item cap, zero people keys, and provided section routing", () => {
    const store = { get: () => undefined, has: () => false, stamp: () => 0, touch() {}, set() {}, setMany() {} };
    const host = Object.assign(Object.create(Lists.prototype), { store: () => store, changed() {} });
    const items = [
      { id: "bad", section: "todo", title: "Bad", sender: "alice" },
      ...Array.from({ length: 205 }, (_, i) => ({ id: `p-${i}`, section: "todo", title: `Item ${i}`, reason: "Check" })),
    ];
    const off = host.provide("custom-plugin", { list: () => items });
    const rows = host.providedRows("todo");
    assert.equal(rows.length, 200);
    assert.equal(todoSection(rows[0]), "provided");
    assert.equal(rows.some(r => r.rawId === "bad"), false);
    off();
    assert.equal(host.providedRows("todo").length, 0);
  });

  it("routes openTask through OrbitRouter and falls back to workspace.openSource when Board is disabled (OC-39)", async () => {
    const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
    const routed = [];
    const openedSource = [];
    const app = {
      [Symbol.for("orbit.shared.v1")]: {
        router: { open: async (route, payload) => { routed.push([route, payload.id]); return true; } },
      },
      plugins: { plugins: {} },
    };
    const notify = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
      app,
      provider: () => ({ get: () => ({ id: "t-1" }), workspace: { openSource: async id => { openedSource.push(id); return true; } } }),
    });
    assert.equal(await notify.openTask("t-1"), true);
    assert.deepEqual(routed, [["board.openTask", "t-1"]]);
    app[Symbol.for("orbit.shared.v1")] = {};
    assert.equal(await notify.openTask("t-1"), true);
    assert.deepEqual(openedSource, ["t-1"]);
  });

  it("refreshes Board Reviews when status: review is removed and clears review timers on close (BUG-284, BUG-299)", async () => {
    const OrbitBoardPlugin = require("../plugins/orbit-board/src/plugin.js");
    let changedCalls = 0;
    const board = Object.assign(Object.create(OrbitBoardPlugin.prototype), {
      active: true,
      app: {},
      reviewSignatures: new Map(),
      changed(src) { if (src === "reviews") changedCalls++; },
    });
    board.seedReviewSignatures([{ path: "Notes/Spec.md", state: "pending", reviewed: "" }]);
    board.reviewPageChanged("Notes/Spec.md", { status: "draft" });
    await new Promise(r => setTimeout(r, 150));
    assert.equal(changedCalls, 1);
    let fired = false;
    const view = Object.assign(Object.create(null), detailPane);
    view.trackReviewTimer(() => { fired = true; }, 30);
    view.cleanupReviews();
    await new Promise(r => setTimeout(r, 50));
    assert.equal(fired, false);
  });

  it("renders complete page review titles on the todo tab without loading comments", async () => {
    let commentCalls = 0;
    const env = renderEnv();
    const root = env.element("div", { parent: env.doc.body });
    const title = "__Review__" + "LongName".repeat(18);
    const page = { id: "page-1", kind: "page", targetId: "Notes/" + title + ".md", title };
    const plugin = {
      tab: () => "todo",
      ensureStore: async () => {},
      snapshot: async () => ({ rows: [] }),
      commentList: async () => { commentCalls++; return []; },
      todoList: () => ({ open: [page], archived: [] }),
      noticeList: () => [],
      snoozedUntil: () => 0,
      todoRead: () => false,
      failures: () => 0,
      paneOpen: () => true,
      updateCount() {},
      delivery: { config: { enabled: false } },
    };
    const view = Object.assign(Object.create(NotifyView.prototype), {
      app: { vault: { getAbstractFileByPath: () => null } },
      contentEl: root,
      plugin,
      alive: true,
      gen: 0,
      shell: null,
      viewError: "",
      panes: new Map(),
    });
    await view.render();
    assert.equal(commentCalls, 0);
    const card = root.querySelector('.on-row[data-kind="page"]');
    assert.equal(card.querySelector(".on-title").textContent, title);
    assert.equal(card.getAttribute("aria-label"), title);
  });

  it("accepts due choice rows in validRows and deduplicates choiceRows by targetId (P0-2)", () => {
    const hash = n => `${n}`.repeat(64);
    const taskRow = { id: hash("a"), kind: "task", targetId: "t-1", title: "Task" };
    const pageRow = { id: hash("b"), kind: "page", targetId: "Notes/Spec.md", title: "Spec" };
    const choiceRow = { id: hash("c"), kind: "choice", targetId: "choice-1", title: "Pick DB", due: "2026-12-05" };
    const ackChoiceRow = { id: hash("d"), kind: "choice", targetId: "choice-ack", title: "Done choice", due: "2026-12-05", acknowledged: true };

    const validated = validRows([taskRow, pageRow, choiceRow, ackChoiceRow]);
    assert.equal(validated.length, 4);
    assert.throws(() => validRows([{ id: hash("e"), kind: "unknown", targetId: "x" }]));

    const store = { get: () => undefined, has: () => false, stamp: () => 0, touch() {}, set() {}, setMany() {} };
    const host = Object.assign(Object.create(Lists.prototype), {
      store: () => store,
      changed() {},
      provider: () => ({
        choices: {
          revisitDue: () => [
            { id: "choice-1", title: "Pick DB", revisitAt: "2026-12-05", updatedAt: "2026-12-01T00:00:00.000Z" },
            { id: "choice-ack", title: "Done choice", revisitAt: "2026-12-05", updatedAt: "2026-12-01T00:00:00.000Z" },
            { id: "choice-2", title: "Extra choice", revisitAt: "2026-12-06", updatedAt: "2026-12-02T00:00:00.000Z" },
          ],
        },
      }),
    });

    const list = host.todoList([choiceRow, ackChoiceRow]);
    const choiceTargets = list.open.filter(r => r.kind === "choice").map(r => r.targetId);
    assert.deepEqual(choiceTargets, ["choice-1", "choice-2"]);
  });

  it("supports standalone ProvidedRows refresh/openTarget/markAll and persisted local device markVisit without orbit-personal (P1-10)", async () => {
    const OrbitNotifyPlugin = require("../plugins/orbit-notify/src/plugin.js");
    const ls = new Map();
    const opened = [];
    const countEl = { hidden: true, textContent: "" };
    const app = {
      plugins: { plugins: {} },
      workspace: { trigger() {}, on: () => ({}), getLeavesOfType: () => [] },
      vault: { on: () => ({}) },
      loadLocalStorage: k => ls.get(k),
      saveLocalStorage: (k, v) => { ls.set(k, v); },
    };
    const plugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
      app,
      active: true,
      unloading: false,
      lastError: "",
      device: { openIn: "reuse", panes: {}, visitAt: 0 },
      epoch: 0,
      listedPages: new Set(),
      providers: new Map(),
      countEl,
      announce: () => {},
      schedule() {},
      delivery: { refresh: async () => {}, notices: () => [] },
      openInbox: async () => "inbox",
    });

    const off = plugin.provide("orbit-projects", {
      list: () => [
        { id: "pr-1", section: "todo", title: "Review PR #1", reason: "Checks passed", open: async () => { opened.push("pr-1"); return "opened-pr-1"; } },
        { id: "pr-2", section: "todo", title: "Review PR #2", reason: "Needs look" },
      ],
    });

    try {
      await plugin.refresh();
      assert.deepEqual(plugin.lastCount, { open: 2, unread: 2 });
      assert.equal(countEl.hidden, false);

      const provided = plugin.providedRows("todo");
      assert.equal(provided.length, 2);
      const res = await plugin.openTarget(provided[0].id);
      assert.equal(res, "opened-pr-1");
      assert.deepEqual(opened, ["pr-1"]);
      assert.equal(plugin.todoRead(provided[0].id), true);
      assert.equal(plugin.todoRead(provided[1].id), false);

      await plugin.markAll("todo");
      assert.equal(plugin.todoRead(provided[1].id), true);

      await plugin.refresh();
      assert.deepEqual(plugin.lastCount, { open: 2, unread: 0 });

      const visitTs = Date.now() - 1000;
      await plugin.markVisit(visitTs);
      assert.equal(plugin.store().get("visit:at"), visitTs);
      assert.match(String(ls.get("orbit-notify-device-id") || ""), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      off();
      await plugin.stateStore?.store?.dispose?.();
    }

    const memPlugin = Object.assign(Object.create(OrbitNotifyPlugin.prototype), {
      app: { plugins: { plugins: {} }, workspace: { trigger() {} } },
      active: true,
      unloading: false,
      device: { openIn: "reuse", panes: {}, visitAt: 0 },
      providers: new Map(),
      announce: () => {},
    });
    const memTs = Date.now() - 500;
    await memPlugin.markVisit(memTs);
    assert.equal(memPlugin.store().memory, true);
    assert.equal(memPlugin.store().get("visit:at"), memTs);
    assert.equal(memPlugin.device.visitAt, memTs);
  });
});
