import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const originalResolve = Module._resolveFilename;
const MOCK_OBSIDIAN = "__orbit_test_obsidian_split_explorer__";
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request === "obsidian") return MOCK_OBSIDIAN;
  return originalResolve.call(this, request, parent, isMain, options);
};

class MockTFile {
  constructor(p) {
    this.path = p;
    this.name = p.split("/").pop();
    this.basename = this.name.replace(/\.md$/i, "");
    this.extension = this.name.includes(".") ? this.name.split(".").pop() : "md";
    this.parent = null;
  }
}

class MockTFolder {
  constructor(p, children = []) {
    this.path = p;
    this.name = p ? p.split("/").pop() : "";
    this.children = children;
    this.parent = null;
    for (const c of children) c.parent = this;
  }
  isRoot() { return this.path === "" || this.path === "/"; }
}

const mockMoment = () => ({ format: () => "2026-11-15" });
mockMoment.locale = () => "en";

require.cache[MOCK_OBSIDIAN] = {
  id: MOCK_OBSIDIAN,
  filename: MOCK_OBSIDIAN,
  loaded: true,
  exports: {
    Plugin: class Plugin {
      constructor(app, manifest) { this.app = app; this.manifest = manifest; }
      register() {}
      registerEvent() {}
      registerDomEvent() {}
      addCommand() {}
      addSettingTab() {}
      registerView() {}
      async loadData() { return {}; }
      async saveData() {}
    },
    PluginSettingTab: class PluginSettingTab {},
    Setting: class Setting {},
    SettingGroup: class SettingGroup {},
    ItemView: class ItemView {},
    Modal: class Modal { constructor(app) { this.app = app; } open() {} close() {} },
    FuzzySuggestModal: class FuzzySuggestModal { constructor(app) { this.app = app; } },
    AbstractInputSuggest: class AbstractInputSuggest {},
    Notice: class Notice { constructor(m) { this.message = m; } hide() {} },
    Menu: class Menu { addItem() { return this; } addSeparator() { return this; } showAtMouseEvent() {} },
    Keymap: { isModEvent: () => false },
    TFile: MockTFile,
    TFolder: MockTFolder,
    FileSystemAdapter: class FileSystemAdapter {},
    setIcon(el, name) { if (el?.dataset) el.dataset.icon = name; },
    setTooltip(el, tip) { if (el?.setAttribute) el.setAttribute("data-tooltip", tip); },
    normalizePath: (p) => String(p).replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, ""),
    debounce: (fn) => { const f = (...a) => fn(...a); f.cancel = () => {}; return f; },
    moment: mockMoment,
  },
};

const SplitExplorerPlugin = require("../plugins/orbit-split-explorer/src/plugin.js");
const { AGENT, HUMAN, BULK_CONCURRENCY, runBounded } = require("../../orbit-core/split-explorer/constants.js");
const { ORDER: PERSONAL_PROPERTY_ORDER } = require("../plugins/orbit-personal/src/properties.js");
const { CORE_PROPERTY_ORDER, Classifier, placeProperty } = require("../../orbit-core/split-explorer/classifier.js");
const { setKindTags, STORE_ROOT, STORE_MARKER, HISTORY_PLACE } = require("../plugins/orbit-split-explorer/src/personal-suite.js");
const { place } = require("../core/store-layout.js");
const { relinkMoved } = require("../../orbit-core/split-explorer/disk-move.js");
const { registerCapabilities } = require("../../orbit-core/runtime/capabilities.js");
const { T, setLanguage } = require("../plugins/orbit-split-explorer/src/personal-strings.js");

function makeDomNode(tag = "div") {
  const classes = new Set();
  const children = [];
  const attrs = new Map();
  const styleMap = new Map();
  const listeners = new Map();
  const matchesSelector = (node, sel) => {
    const trimmed = sel.trim();
    const classParts = trimmed.split(/(?=[.#[])/);
    for (const part of classParts) {
      if (part.startsWith(".")) {
        if (!node.classList.contains(part.slice(1))) return false;
      } else if (part.startsWith("[data-")) {
        const m = /^\[data-([^=\]]+)=["']?([^"'\]]+)["']?\]$/.exec(part);
        if (m && node.dataset[m[1]] !== m[2]) return false;
      } else if (part && !part.startsWith("#")) {
        if (node.tagName.toLowerCase() !== part.toLowerCase()) return false;
      }
    }
    return true;
  };
  const el = {
    tagName: tag.toUpperCase(),
    parentElement: null,
    parentNode: null,
    children,
    childNodes: children,
    dataset: {},
    textContent: "",
    _innerHTML: "",
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) { this._innerHTML = v; if (v === "") children.length = 0; },
    get firstChild() { return children[0] || null; },
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      toggle: (n, on) => (on === undefined ? (classes.has(n) ? (classes.delete(n), false) : (classes.add(n), true)) : (on ? classes.add(n) : classes.delete(n), Boolean(on))),
      contains: (n) => classes.has(n),
    },
    addClass(...names) { names.forEach((n) => String(n).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c))); },
    removeClass(...names) { names.forEach((n) => String(n).split(/\s+/).filter(Boolean).forEach((c) => classes.delete(c))); },
    hasClass(name) { return classes.has(name); },
    toggleClass(name, on) { return this.classList.toggle(name, on); },
    get className() { return [...classes].join(" "); },
    set className(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    style: {
      setProperty: (k, v) => styleMap.set(k, String(v)),
      removeProperty: (k) => styleMap.delete(k),
      getPropertyValue: (k) => styleMap.get(k) || "",
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    empty() { children.length = 0; },
    createDiv(opts) {
      const node = makeDomNode("div");
      if (typeof opts === "string") node.className = opts;
      else if (opts && typeof opts === "object") {
        if (opts.cls) node.className = opts.cls;
        if (opts.text !== undefined) node.textContent = String(opts.text);
        if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) node.setAttribute(k, v);
      }
      this.appendChild(node);
      return node;
    },
    createSpan(opts) {
      const node = makeDomNode("span");
      if (typeof opts === "string") node.className = opts;
      else if (opts && typeof opts === "object") {
        if (opts.cls) node.className = opts.cls;
        if (opts.text !== undefined) node.textContent = String(opts.text);
        if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) node.setAttribute(k, v);
      }
      this.appendChild(node);
      return node;
    },
    createEl(subTag, opts) {
      const node = makeDomNode(subTag);
      if (typeof opts === "string") node.className = opts;
      else if (opts && typeof opts === "object") {
        if (opts.cls) node.className = opts.cls;
        if (opts.text !== undefined) node.textContent = String(opts.text);
        if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) node.setAttribute(k, v);
      }
      this.appendChild(node);
      return node;
    },
    appendChild(child) {
      if (child.parentElement && child.parentElement !== this) child.parentElement.children = child.parentElement.children.filter((c) => c !== child);
      child.parentElement = this;
      child.parentNode = this;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      child.parentElement = this;
      child.parentNode = this;
      const idx = children.indexOf(ref);
      if (idx < 0) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    remove() {
      if (!this.parentElement) return;
      const list = this.parentElement.children;
      const i = list.indexOf(this);
      if (i >= 0) list.splice(i, 1);
      this.parentElement = null;
      this.parentNode = null;
    },
    addEventListener(evt, fn) {
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt).push(fn);
    },
    dispatch(evt, payload = {}) {
      for (const fn of listeners.get(evt) || []) fn({ preventDefault() {}, stopPropagation() {}, ...payload });
    },
    querySelectorAll(sel) {
      const clean = sel.replace(/^:scope\s*>\s*/, "");
      const directOnly = sel !== clean;
      const parts = clean.split(",").map((s) => s.trim()).filter(Boolean);
      const out = [];
      const walk = (node, depth) => {
        for (const c of node.children) {
          if (parts.some((p) => matchesSelector(c, p))) out.push(c);
          if (!directOnly) walk(c, depth + 1);
        }
      };
      walk(this, 0);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    getBoundingClientRect: () => ({ left: 0, right: 200, height: 32, width: 200 }),
    scrollIntoView() {},
  };
  return el;
}

describe("Orbit Split Explorer modularization & properties (V2-ARCH-03)", () => {
  it("aligns property ordering with Orbit in Obsidian Personal (no Collab agent key) and writes tags cleanly", () => {
    assert.deepEqual(PERSONAL_PROPERTY_ORDER.filter(key => /^(?:author|owner|agent|reviewer|types)$/i.test(key)), []);
    assert.notDeepEqual([...CORE_PROPERTY_ORDER], [...PERSONAL_PROPERTY_ORDER]);
    const plugin = new SplitExplorerPlugin({ workspace: { onLayoutReady() {}, getLeavesOfType: () => [], trigger() {} }, vault: { getRoot: () => new MockTFolder("") }, metadataCache: { getFileCache: () => null } }, { id: "orbit-split-explorer", version: "0.0.6" });
    assert.deepEqual([...plugin.propertyOrder()], [...PERSONAL_PROPERTY_ORDER]);

    const fm = { updated: "2026-11-14", status: "active", tags: ["work"] };
    placeProperty(fm, "origin", "agent", PERSONAL_PROPERTY_ORDER);
    assert.deepEqual(Object.keys(fm), ["updated", "origin", "status", "tags"]);
    const fmTagsFirst = { tags: ["work"], updated: "2026-11-14", status: "active" };
    placeProperty(fmTagsFirst, "origin", "agent", PERSONAL_PROPERTY_ORDER);
    assert.deepEqual(Object.keys(fmTagsFirst), ["tags", "updated", "origin", "status"]);

    setKindTags(fm, "record", true, PERSONAL_PROPERTY_ORDER);
    assert.ok(fm.tags.includes("orbit/log"));
    assert.equal(Object.keys(fm).some(key => key.toLowerCase() === "types"), false);
    setKindTags(fm, "record", false, PERSONAL_PROPERTY_ORDER);
    assert.equal(fm.tags.includes("orbit/log"), false);
    assert.deepEqual(fm.tags, ["work"]);
  });

  it("consumes Orbit in Obsidian Personal capabilities via orbit-core and tolerates Diagnostics SINK_VERSION >= 1", async () => {
    let stepped = null;
    let readyCount = 0;
    const app = {
      orbitDiagnostics: { version: 2, detach() {}, report() {} },
      workspace: { onLayoutReady() {}, getLeavesOfType: () => [], trigger() {} },
      vault: { getRoot: () => new MockTFolder("") },
      metadataCache: { getFileCache: () => null },
    };
    const reviewsCap = { version: 1, transition: async (path, to) => { stepped = { path, to }; } };
    const storeCap = { ready: async () => { readyCount++; } };
    const dispose = registerCapabilities(app, { providerId: "orbit-personal", mode: "personal", version: 1, capabilities: { reviews: reviewsCap, store: storeCap } });

    const plugin = new SplitExplorerPlugin(app, { id: "orbit-split-explorer", version: "0.0.6" });
    assert.ok(plugin.diagnostics);
    assert.deepEqual([...plugin.propertyOrder()], [...PERSONAL_PROPERTY_ORDER]);

    await plugin.reviewStep({ path: "Agent/Plan.md" }, "approved");
    assert.equal(readyCount, 1);
    assert.deepEqual(stepped, { path: "Agent/Plan.md", to: "approved" });

    assert.equal(typeof setLanguage("zh-cn"), "object");
    assert.equal(T.actionNew, "新建笔记（右键：新建文件夹）");
    assert.equal(T.reviewCommand, "显示待我审阅的页面");
    assert.equal(typeof setLanguage("en"), "object");
    assert.equal(T.actionNew, "New note (right-click: new folder)");

    dispose();
  });
});

describe("Orbit Split Explorer relinkMoved, archiving & bounded concurrency (SLICE7-04)", () => {
  it("preserves nested CommonMark fences, multi-backtick code spans, math, comments, balanced links, CRLF & task docs", () => {
    const from = "Docs/Old/Guide.md";
    const to = "Guide.md";
    const target = "Docs/Sub/Spec (v1).md";
    const existed = new Set([target, "Docs/Sub/Other.md"]);
    const exists = (p) => existed.has(p);

    const input = [
      "---",
      "origin: human",
      "---",
      "See [Spec](../Sub/Spec%20(v1).md#sec-1) and [nested [tag]](../Sub/Other.md)!",
      "",
      "Inline code ``[ignore](../Sub/Other.md)`` and single `[ignore2](../Sub/Other.md)` stay.",
      "",
      "````markdown",
      "Outer 4-backtick block containing a closing 3-backtick fence:",
      "```markdown",
      "Inside nested fence [untouched](../Sub/Other.md)",
      "```",
      "Still inside outer 4-backtick fence: [[Other]] [untouched2](../Sub/Other.md)",
      "````",
      "",
      "After fence: [Rewritten](../Sub/Other.md) & [Angle](<../Sub/Spec (v1).md>)",
      "",
      "$$",
      "[math](../Sub/Other.md)",
      "$$",
      "<!-- html comment [skip](../Sub/Other.md) -->",
    ].join("\r\n");

    const out = relinkMoved(input, from, to, { exists });
    assert.ok(out.includes("\r\n"), "CRLF endings should be preserved");
    assert.ok(out.includes("[Spec](<Docs/Sub/Spec (v1).md#sec-1>)"));
    assert.ok(out.includes("[nested [tag]](Docs/Sub/Other.md)"));
    assert.ok(out.includes("``[ignore](../Sub/Other.md)``"));
    assert.ok(out.includes("`[ignore2](../Sub/Other.md)`"));
    assert.ok(out.includes("Inside nested fence [untouched](../Sub/Other.md)"));
    assert.ok(out.includes("Still inside outer 4-backtick fence: [[Other]] [untouched2](../Sub/Other.md)"));
    assert.ok(out.includes("[Rewritten](Docs/Sub/Other.md)"));
    assert.ok(out.includes("[Angle](<Docs/Sub/Spec (v1).md>)"));
    assert.ok(out.includes("[math](../Sub/Other.md)"));
    assert.ok(out.includes("<!-- html comment [skip](../Sub/Other.md) -->"));

    const taskDoc = ["---", "orbit_kind: tasks", "---", "See [Spec](../Sub/Other.md)"].join("\n");
    assert.equal(relinkMoved(taskDoc, from, to, { exists }), taskDoc);
  });

  it("uses vault.rename when archiving so active notes keep non-archive links, and caps bulk concurrency at 8", async () => {
    const calls = [];
    const file = new MockTFile("Projects/Alpha.md");
    const archiveFolder = new MockTFolder("Archive");
    const rootFolder = new MockTFolder("", [archiveFolder]);
    const host = Object.assign(Object.create(SplitExplorerPlugin.prototype), {
      app: {
        vault: {
          adapter: { exists: async () => false },
          rename: async (item, to) => { calls.push(["vault.rename", item.path, to]); item.path = to; },
        },
        fileManager: {
          renameFile: async (item, to) => { calls.push(["fileManager.renameFile", item.path, to]); item.path = to; },
        },
      },
      archivePath: () => "Archive",
      vaultItem: (p) => (p === file.path ? file : p === "Archive" ? archiveFolder : p === "Projects" ? rootFolder : null),
      kindAt: (p) => (p === file.path ? "file" : (p === "Archive" || p === "Projects") ? "folder" : null),
    });

    await host.moveOnDisk({ from: "Projects/Alpha.md", to: "Archive/Alpha.md", folder: false });
    assert.deepEqual(calls, [["vault.rename", "Projects/Alpha.md", "Archive/Alpha.md"]]);

    calls.length = 0;
    await host.moveOnDisk({ from: "Archive/Alpha.md", to: "Projects/Alpha.md", folder: false });
    assert.deepEqual(calls, [["fileManager.renameFile", "Archive/Alpha.md", "Projects/Alpha.md"]]);

    let active = 0;
    let peak = 0;
    const jobs = Array.from({ length: 24 }, (_, idx) => async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 4));
      active--;
      return idx * 2;
    });
    const out = await runBounded(jobs, BULK_CONCURRENCY, (fn) => fn());
    assert.equal(peak, 8);
    assert.equal(out.length, 24);
    assert.equal(out[23], 46);
  });
});

describe("Orbit Split Explorer incremental cache & unified pane chrome (PERF-09, SLICE7-05)", () => {
  it("forgets changed files locally, classifies Orbit/ as AGENT, and reuses paneFolders cache when unchanged", () => {
    const prevWindow = globalThis.window;
    globalThis.window = globalThis.window ?? { setTimeout, clearTimeout };
    try {
      const humanFolder = new MockTFolder("Notes");
      const agentFolder = new MockTFolder("AgentLogs");
      const orbitStoreFolder = new MockTFolder("Orbit");
      const noteA = new MockTFile("Notes/A.md");
      const noteB = new MockTFile("AgentLogs/B.md");
      humanFolder.children.push(noteA); noteA.parent = humanFolder;
      agentFolder.children.push(noteB); noteB.parent = agentFolder;
      const root = new MockTFolder("", [humanFolder, agentFolder, orbitStoreFolder]);

      const frontmatters = new Map([[noteA, { origin: "human" }], [noteB, { origin: "agent" }]]);
      const classifier = new Classifier({
        readProperty: (f) => frontmatters.get(f)?.origin,
        readTagKind: () => null,
        isDisplayable: () => true,
        isStoreRoot: (p) => p === "Orbit",
      });
      assert.equal(classifier.sectionOf(orbitStoreFolder), AGENT, "Orbit/ store root must classify as AGENT");

      const host = Object.assign(Object.create(SplitExplorerPlugin.prototype), {
        classifier,
        settings: { layout: "panes", switcher: "", property: "origin" },
        app: { vault: { getRoot: () => root } },
        relisting: new Set(),
        paneCache: null,
        unloading: false,
        relist() {},
        noteReview() {},
      });

      const firstUpper = host.paneFolders("upper");
      assert.deepEqual(firstUpper.map((x) => x.folder.path), ["Notes"]);
      const gen0 = classifier.generation;

      frontmatters.set(noteB, { origin: "human" });
      host.setPending(noteB, HUMAN, HUMAN, "human");
      assert.ok(classifier.generation > gen0);
      const secondUpper = host.paneFolders("upper");
      assert.deepEqual(secondUpper.map((x) => x.folder.path), ["AgentLogs", "Notes"]);
      host.clearPending(noteB);

      const spy = [];
      const origForgetMany = classifier.forgetMany.bind(classifier);
      classifier.forgetMany = (items) => { spy.push(items.map((i) => i.path)); return origForgetMany(items); };
      host.relisting.add(noteA);
      host.flushRelist();
      assert.deepEqual(spy, [["Notes/A.md"]]);
    } finally {
      globalThis.window = prevWindow;
    }
  });

  it("renders unified pane chrome with zero redundant ... or filter buttons, End review pagination, and incremental history", async () => {
    const prevDocument = globalThis.document;
    const prevWindow = globalThis.window;
    globalThis.document = {
      createElement: (tag) => makeDomNode(tag),
      body: makeDomNode("body"),
    };
    globalThis.window = globalThis.window ?? { setTimeout, clearTimeout };
    try {
      const groupEl = makeDomNode("div");
      const containerEl = makeDomNode("div");
      const navHeaderEl = makeDomNode("div");
      containerEl.appendChild(navHeaderEl);
      const view = {
        containerEl,
        headerDom: { navHeaderEl },
        tree: { filter: "" },
      };
      const leaf = {
        view,
        parent: { children: [null], containerEl: groupEl, dimension: 22 },
      };
      leaf.parent.children[0] = leaf;

      let groupAttached = true;
      const split = { children: [], containerEl: makeDomNode("div") };
      const upperGroup = { children: [], containerEl: makeDomNode("div"), dimension: 78, parent: split };
      const upperLeaf = { view: {}, parent: upperGroup };
      upperGroup.children.push(upperLeaf);
      leaf.parent.parent = split;
      split.children.push(upperGroup, leaf.parent);
      const sectionLeaves = { "file-explorer": [upperLeaf], "split-explorer-agent": [leaf] };
      const app = {
        loadLocalStorage: () => "22",
        saveLocalStorage() {},
        workspace: { onLayoutReady() {}, getLeavesOfType: (type) => (groupAttached ? sectionLeaves[type] ?? [] : []), trigger() {}, getActiveFile: () => null },
        vault: { getRoot: () => new MockTFolder("") },
        metadataCache: { getFileCache: () => null },
      };
      const layoutHost = new SplitExplorerPlugin(app, { id: "orbit-split-explorer", version: "0.0.6" });
      Object.assign(layoutHost, {
        classifier: { generation: 0, shows: () => true },
        settings: { layout: "panes", switcher: "" },
        splitOff: false,
        splitActive: true,
        agentFolded: true,
        paneLeaves: () => (groupAttached ? [leaf] : []),
        agentLeaves: () => (groupAttached ? [leaf] : []),
        paneFolders: () => [{ folder: new MockTFolder("Projects"), icon: "folder" }],
        paneOf: () => "upper",
        modeOf: () => ({ review: false, audit: false, history: false }),
        containerOf: (v) => v.containerEl,
        scopeFolder: () => null,
        dropTarget() {},
        guardFold() {},
        unguardFold() {},
      });

      layoutHost.markPaneGroups();
      layoutHost.paintRow(view);
      layoutHost.applySections();
      assert.ok(groupEl.hasClass("split-explorer-pane-group"));
      assert.ok(groupEl.hasClass("split-explorer-pane-folded"));
      assert.ok(groupEl.style.getPropertyValue("--split-explorer-folded-height"));

      const rowEl = layoutHost.rows.get(view);
      assert.ok(rowEl, "paintRow must attach switcher row");
      assert.equal(rowEl.querySelectorAll(".split-explorer-filter-button").length, 0, "redundant filter button must not render");
      assert.equal(rowEl.querySelectorAll('[data-icon="search"]').length, 0, "search icon button must not render");
      assert.equal(rowEl.querySelectorAll('[data-icon="more-horizontal"]').length, 0, "redundant ... button must not render");
      assert.equal(rowEl.querySelectorAll('[data-action="new"]').length, 1, "new note/folder button must render");

      groupAttached = false;
      layoutHost.markPaneGroups();
      layoutHost.applySections();
      assert.equal(groupEl.hasClass("split-explorer-pane-group"), false);
      assert.equal(groupEl.hasClass("split-explorer-pane-folded"), false);
      assert.equal(groupEl.style.getPropertyValue("--split-explorer-folded-height"), "");
      assert.equal(groupEl.dataset.splitSection, undefined);

      const listEl = makeDomNode("div");
      const reviewState = { pages: Array.from({ length: 10 }, (_, i) => ({ file: new MockTFile(`Notes/P${i}.md`), state: "waiting" })), steps: false, shown: 0, el: listEl };
      layoutHost.reviewLists.set(view, reviewState);
      layoutHost.moreReviewRows(view, reviewState);
      assert.equal(reviewState.shown, 10);
      assert.equal(layoutHost.reviewListKey(view, { key: "End" }), true);
      const allRows = listEl.querySelectorAll(".split-explorer-review-row");
      assert.equal(allRows.length, 10);
      assert.equal(allRows[9].hasClass("has-focus"), true);

      const disk = new Map();
      let changedCalls = 0;
      let redrawCalls = 0;
      const histHost = Object.assign(Object.create(SplitExplorerPlugin.prototype), {
        settings: { history: true },
        deviceId: "a1b2c3d4",
        sequence: 1,
        historyTime: 0,
        historyClock: 0,
        historyHeads: [],
        historyStore: "Orbit",
        historyFolder: null,
        historyWrite: Promise.resolve(),
        historyCache: [],
        historyReadFailed: false,
        suite: layoutHost.suite,
        watchWindow() {},
        notifyGit() {},
        historyChanged: () => { changedCalls++; },
        notifyHistoryViews: () => { redrawCalls++; },
        app: {
          vault: {
            adapter: {
              exists: async (p) => disk.has(p),
              mkdir: async (p) => { disk.set(p, ""); },
              stat: async (p) => (disk.has(p) ? { size: Buffer.byteLength(disk.get(p), "utf8") } : null),
              read: async (p) => disk.get(p) || "",
              write: async (p, v) => { disk.set(p, v); },
              append: async (p, v) => { disk.set(p, (disk.get(p) || "") + v); },
            },
          },
        },
      });

      const entry = await histHost.record({ type: "move", items: [{ path: "A.md", to: "Agent/A.md", kind: "note", from: "human" }] });
      assert.ok(entry);
      assert.equal(histHost.historyCache.length, 1);
      assert.equal(histHost.historyCache[0].id, entry.id);
      assert.equal(redrawCalls, 1);

      const writtenPath = [...disk.keys()].find((k) => k.endsWith(".jsonl"));
      assert.ok(writtenPath.startsWith("Orbit/data/explorer/"), `expected Personal history path under Orbit/data/explorer/, got ${writtenPath}`);
      await histHost.onHistoryRaw(writtenPath);
      assert.equal(changedCalls, 0, "matching self-write size must not trigger reload");

      disk.set(writtenPath, `${disk.get(writtenPath)}\n{"external":true}\n`);
      await histHost.onHistoryRaw(writtenPath);
      assert.equal(changedCalls, 1, "external append changing byte size must trigger historyChanged");

      let recorded = 0;
      const carryHost = Object.assign(Object.create(SplitExplorerPlugin.prototype), {
        carried: [],
        carryTimer: null,
        pulls: [],
        ownMoves: new Set(),
        targets: {},
        settings: { rules: [], hidden: [] },
        vaultText: null,
        unseen: () => true,
        mayWriteRules: () => true,
        classifier: { forget() {}, sectionOf: () => "human", refreshRules() {} },
        parentFolder: () => null,
        saveScopes() {},
        relistSoon() {},
        record: () => { recorded++; },
      });
      carryHost.onRename(new MockTFolder("NewDir"), "OldDir");
      assert.equal(carryHost.carried.length, 1);
      recorded = 0;
      carryHost.onRename(new MockTFile("NewDir/sub.md"), "OldDir/sub.md");
      assert.equal(recorded, 0, "carried child rename returns early without recording external move");
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(carryHost.carried.length, 0, "carried rename window clears after tick");
    } finally {
      globalThis.document = prevDocument;
      globalThis.window = prevWindow;
    }
  });
});

describe("Orbit Split Explorer MED-3 review alignment & Personal folder/lifecycle menus", () => {
  it("uses core/store-layout, filters archived reviews in API and fallback paths, handles boolean ready(), and relabels show-review live", async () => {
    assert.equal(STORE_ROOT, place("root"));
    assert.equal(STORE_MARKER, place("marker"));
    assert.equal(HISTORY_PLACE, place("explorer").slice(place("root").length + 1));

    const activePending = new MockTFile("Projects/Active.md");
    const activeRevised = new MockTFile("Projects/Revised.md");
    const approvedNote = new MockTFile("Projects/Done.md");
    const archivedNote = new MockTFile("Archive/Old.md");
    const ignoredNote = new MockTFile("Projects/Ignored.md");
    const customArchived = new MockTFile("VaultArchive/Hidden.md");
    const allFiles = [activePending, activeRevised, approvedNote, archivedNote, ignoredNote, customArchived];
    const byPath = new Map(allFiles.map(f => [f.path, f]));
    const fmMap = new Map([
      [activePending, { status: "review", orbit_review: "pending" }],
      [activeRevised, { status: "review", orbit_review: "revised" }],
      [approvedNote, { status: "active", orbit_review: "approved" }],
      [archivedNote, { status: "review", orbit_review: "pending" }],
      [ignoredNote, { status: "review", orbit_review: "pending" }],
      [customArchived, { status: "review", orbit_review: "pending" }],
    ]);

    let storeReady = true;
    let settleCalls = 0;
    let transitions = [];
    let rev = 1;
    let lang = "zh-CN";
    const wsListeners = new Map();
    const localizedCmds = [];

    const app = {
      plugins: {
        plugins: {
          "orbit-personal": {
            settings: { get language() { return lang; } },
            api: {
              ready: () => storeReady,
              settle: async () => { settleCalls++; storeReady = true; },
              reviews: {
                version: 1,
                revision: () => rev,
                list: () => [
                  { path: activePending.path, state: "pending", waiting: true },
                  { path: activeRevised.path, state: "revised", waiting: true },
                  { path: approvedNote.path, state: "approved", waiting: false },
                  { path: archivedNote.path, state: "pending", waiting: true },
                  { path: ignoredNote.path, state: "pending", waiting: true },
                  { path: customArchived.path, state: "pending", waiting: true },
                ],
                transition: async (p, to) => { transitions.push([p, to]); },
              },
            },
          },
        },
      },
      vault: {
        getRoot: () => new MockTFolder(""),
        getMarkdownFiles: () => allFiles,
        getAbstractFileByPath: p => byPath.get(p) || null,
        on: () => ({}),
      },
      metadataCache: {
        getFileCache: f => ({ frontmatter: fmMap.get(f) }),
        isUserIgnored: p => p === ignoredNote.path,
      },
      workspace: {
        on: (n, fn) => { (wsListeners.get(n) ?? wsListeners.set(n, []).get(n)).push(fn); return { n, fn }; },
        trigger: (n, ...args) => { for (const fn of wsListeners.get(n) || []) fn(...args); },
        onLayoutReady() {},
        getLeavesOfType: () => [],
      },
    };

    const plugin = new SplitExplorerPlugin(app, { id: "orbit-split-explorer", version: "0.0.9" });
    Object.assign(plugin, {
      settings: { layout: "panes", switcher: "", newestFirst: false, language: "auto" },
      classifier: { generation: 0 },
      paneTops: () => new Set(["Projects", "Archive", "VaultArchive"]),
      archivePath: () => "VaultArchive",
      explorerViews: () => [],
      paneLeaves: () => [],
      paintTopSwitch() {},
      redrawSettings() {},
      refresh() {},
      registerEvent() {},
    });

    const apiPages = plugin.suite.reviewPages("upper").map(x => `${x.file.path}:${x.state}`);
    assert.deepEqual(apiPages, ["Projects/Active.md:pending", "Projects/Revised.md:revised"]);

    storeReady = false;
    const fallbackPages = plugin.suite.reviewPages("upper").map(x => `${x.file.path}:${x.state}`);
    assert.deepEqual(fallbackPages, ["Projects/Active.md:pending", "Projects/Revised.md:revised"]);

    await plugin.reviewStep(activePending, "approved");
    assert.equal(settleCalls, 1);
    assert.deepEqual(transitions, [["Projects/Active.md", "approved"]]);

    await plugin.reviewStep(activeRevised, "changes-requested");
    assert.equal(settleCalls, 1);
    assert.deepEqual(transitions[1], ["Projects/Revised.md", "changes-requested"]);

    plugin.addCommand = cmd => { localizedCmds.push(cmd); return cmd; };
    setLanguage("zh-CN");
    plugin.suite.registerCommands();
    plugin.suite.attachEvents();
    assert.equal(localizedCmds.length, 1);
    assert.equal(localizedCmds[0].id, "show-review");
    assert.equal(localizedCmds[0].name, "显示待我审阅的页面");

    lang = "en";
    app.workspace.trigger("orbit-language:changed");
    assert.equal(localizedCmds[0].name, "Show the pages waiting for my review");

    lang = "zh-CN";
    app.workspace.trigger("orbit-language:changed");
    assert.equal(localizedCmds[0].name, "显示待我审阅的页面");

    let painted = 0;
    const view = {};
    plugin.explorerViews = () => [view];
    plugin.rows.set(view, {});
    plugin.paintRow = () => { painted++; };
    app.workspace.trigger("orbit-reviews:changed");
    app.workspace.trigger("orbit-personal:changed");
    assert.equal(painted, 2);
  });

  it("adds orbit-projects bind/edit/open menus on folders and orbit-personal safe-archive menu on single and multi-select", async () => {
    const bindCalls = [];
    const openCalls = [];
    const lifecycleCalls = [];
    const bound = { id: "proj-1", folder: "Projects/App", repo: "orbit/app" };

    const app = {
      plugins: {
        plugins: {
          "orbit-projects": {
            api: {
              projectOf: p => (p === "Projects/App" ? bound : null),
              openBindModal: arg => bindCalls.push(arg),
              open: arg => openCalls.push(arg),
            },
          },
          "orbit-personal": {
            api: {
              lifecycle: {
                apply: async req => { lifecycleCalls.push(req); return { ok: true }; },
              },
            },
          },
        },
      },
      vault: { getRoot: () => new MockTFolder("") },
      metadataCache: { getFileCache: () => null, isUserIgnored: () => false },
      workspace: { onLayoutReady() {}, getLeavesOfType: () => [], trigger() {} },
    };

    const plugin = new SplitExplorerPlugin(app, { id: "orbit-split-explorer", version: "0.0.9" });
    plugin.archivePath = () => "";
    setLanguage("en");

    const collectMenu = () => {
      const items = [];
      const menu = {
        addItem(fn) {
          const item = {
            setSection(s) { this.section = s; return this; },
            setTitle(t) { this.title = t; return this; },
            setIcon(ic) { this.icon = ic; return this; },
            onClick(cb) { this.cb = cb; return this; },
          };
          fn(item);
          items.push(item);
        },
      };
      return { menu, items };
    };

    const unboundDir = new MockTFolder("Projects/Fresh");
    const m1 = collectMenu();
    plugin.suite.addSingleItemMenus(m1.menu, unboundDir);
    assert.deepEqual(m1.items.map(i => i.title), ["Bind GitHub repository…", "Archive safely…"]);
    m1.items[0].cb();
    assert.deepEqual(bindCalls, [{ folder: "Projects/Fresh" }]);

    const boundDir = new MockTFolder("Projects/App");
    const m2 = collectMenu();
    plugin.suite.addSingleItemMenus(m2.menu, boundDir);
    assert.deepEqual(m2.items.map(i => i.title), ["Edit repository binding…", "Open project workspace", "Archive safely…"]);
    m2.items[0].cb();
    m2.items[1].cb();
    await m2.items[2].cb();
    assert.deepEqual(bindCalls[1], { folder: "Projects/App", existing: bound });
    assert.deepEqual(openCalls, [{ project: "proj-1", repo: "orbit/app" }]);
    assert.deepEqual(lifecycleCalls, [{ action: "archive", paths: ["Projects/App"] }]);

    const storeDir = new MockTFolder(STORE_ROOT);
    const m3 = collectMenu();
    plugin.suite.addSingleItemMenus(m3.menu, storeDir);
    assert.equal(m3.items.length, 0);

    const m4 = collectMenu();
    plugin.suite.addLifecycleMenu(m4.menu, [
      new MockTFile("Notes/One.md"),
      new MockTFile("Orbit/store.json"),
      new MockTFile("Archive/Old.md"),
      new MockTFile("Notes/Two.md"),
    ]);
    assert.deepEqual(m4.items.map(i => i.title), ["Archive safely…"]);
    await m4.items[0].cb();
    assert.deepEqual(lifecycleCalls[1], { action: "archive", paths: ["Notes/One.md", "Notes/Two.md"] });
  });
});
