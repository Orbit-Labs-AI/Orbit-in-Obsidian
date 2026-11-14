import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Module, { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Stub `obsidian` cleanly in Node CJS cache.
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
  isRoot() { return this.path === ""; }
}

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
    Modal: class Modal { constructor(app) { this.app = app; } open() {} close() {} },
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
    moment: () => ({ format: () => "2026-11-14" }),
  },
};

const SplitExplorerPlugin = require("../plugins/orbit-split-explorer/src/plugin.js");
const { AGENT, HUMAN } = require("../plugins/orbit-split-explorer/src/constants.js");
const { ORDER: PERSONAL_PROPERTY_ORDER } = require("../plugins/orbit-personal/src/properties.js");
const { beforeSectionKeys, placeProperty, setKindTag } = require("../plugins/orbit-split-explorer/src/frontmatter.js");
const { Classifier } = require("../plugins/orbit-split-explorer/src/classifier.js");
const { relinkMoved } = require("../plugins/orbit-split-explorer/src/paths.js");
const { runLimited, vaultOpsMethods } = require("../plugins/orbit-split-explorer/src/vault-ops.js");
const { explorerTreeMethods } = require("../plugins/orbit-split-explorer/src/explorer-tree.js");
const { layoutMethods } = require("../plugins/orbit-split-explorer/src/layout.js");
const { reviewMethods } = require("../plugins/orbit-split-explorer/src/reviews.js");
const { historyStoreMethods } = require("../plugins/orbit-split-explorer/src/history-store.js");
const { registerCapabilities } = require("../../orbit-core/runtime/capabilities.js");
const { T, setLanguage } = require("../plugins/orbit-split-explorer/src/strings.js");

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
      const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (parts.some((p) => matchesSelector(c, p))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    getBoundingClientRect: () => ({ height: 32, width: 200 }),
    scrollIntoView() {},
  };
  return el;
}

describe("Orbit Split Explorer modularization & properties (V2-ARCH-03)", () => {
  it("aligns property ordering with Orbit Personal (no Collab agent key) and writes tags cleanly", () => {
    const beforeOrigin = beforeSectionKeys(PERSONAL_PROPERTY_ORDER, "origin");
    assert.deepEqual([...beforeOrigin], ["added", "updated", "created"]);
    assert.equal(PERSONAL_PROPERTY_ORDER.includes("agent"), false);

    const fm = { updated: "2026-11-14", status: "active", tags: ["work"] };
    placeProperty(fm, "origin", "agent", beforeOrigin);
    assert.deepEqual(Object.keys(fm), ["updated", "origin", "status", "tags"]);
    const fmTagsFirst = { tags: ["work"], updated: "2026-11-14", status: "active" };
    placeProperty(fmTagsFirst, "origin", "agent", beforeOrigin);
    assert.deepEqual(Object.keys(fmTagsFirst), ["tags", "updated", "origin", "status"]);

    setKindTag(fm, "record", true, "origin", PERSONAL_PROPERTY_ORDER);
    assert.ok(fm.tags.includes("orbit/log"));
    setKindTag(fm, "record", false, "origin", PERSONAL_PROPERTY_ORDER);
    assert.equal(fm.tags.includes("orbit/log"), false);
  });

  it("consumes Orbit Personal capabilities via orbit-core and tolerates Diagnostics SINK_VERSION >= 1", async () => {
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

    const plugin = new SplitExplorerPlugin(app, { id: "orbit-split-explorer", version: "0.0.4" });
    plugin.app = app;
    plugin.diagnostics = app.orbitDiagnostics?.version >= 1 ? app.orbitDiagnostics : null;
    assert.ok(plugin.diagnostics);

    await plugin.reviewStep({ path: "Agent/Plan.md" }, "approved");
    assert.equal(readyCount, 1);
    assert.deepEqual(stepped, { path: "Agent/Plan.md", to: "approved" });

    assert.equal(setLanguage("zh-cn"), true);
    assert.equal(setLanguage("zh-CN"), false);
    assert.equal(T.actionFilter, "筛选文件");
    assert.equal(setLanguage("en"), true);
    assert.equal(T.actionFilter, "Filter files");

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
    const host = Object.assign(Object.create(null), vaultOpsMethods, {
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
    const out = await runLimited(jobs);
    assert.equal(peak, 8);
    assert.equal(out.length, 24);
    assert.equal(out[23], 46);
  });
});

describe("Orbit Split Explorer incremental cache & UI polish (PERF-09, SLICE7-05)", () => {
  it("forgets changed files locally and reuses paneFolders cache when top-level Human visibility is unchanged", () => {
    const humanFolder = new MockTFolder("Notes");
    const agentFolder = new MockTFolder("AgentLogs");
    const noteA = new MockTFile("Notes/A.md");
    const noteB = new MockTFile("AgentLogs/B.md");
    humanFolder.children.push(noteA); noteA.parent = humanFolder;
    agentFolder.children.push(noteB); noteB.parent = agentFolder;
    const root = new MockTFolder("", [humanFolder, agentFolder]);

    const frontmatters = new Map([[noteA, { origin: "human" }], [noteB, { origin: "agent" }]]);
    const classifier = new Classifier({
      rules: [],
      property: "origin",
      readProperty: (f) => frontmatters.get(f)?.origin,
      readTagKind: () => null,
      isDisplayable: () => true,
      pendingTimeout: 5000,
    });

    const host = Object.assign(Object.create(null), vaultOpsMethods, explorerTreeMethods, {
      classifier,
      settings: { switcher: "", property: "origin" },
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

    // Single file metadata change only forgets that file and its parent; paneFolders reuses cached array reference.
    frontmatters.set(noteB, { origin: "human" });
    host.setPending(noteB, HUMAN, HUMAN, "human");
    assert.ok(classifier.generation > gen0);
    // Still cached because agentFolder visibility changed (now shows HUMAN!), so paneFolders recomputes:
    const secondUpper = host.paneFolders("upper");
    assert.deepEqual(secondUpper.map((x) => x.folder.path), ["AgentLogs", "Notes"]);

    // Now bump generation without changing top-level Human visibility: paneFolders reuses array reference!
    const nestedFile = new MockTFile("Notes/Sub.md");
    nestedFile.parent = humanFolder;
    frontmatters.set(nestedFile, { origin: "human" });
    classifier.forget(nestedFile, [humanFolder]);
    const thirdUpper = host.paneFolders("upper");
    assert.equal(thirdUpper, secondUpper, "paneFolders must reuse cached array when topKey is unchanged");

    // Verify flushRelist runs per-item forget rather than invalidating unrelated folder masks.
    const spy = [];
    const origForget = classifier.forget.bind(classifier);
    classifier.forget = (item, parents) => { spy.push([item.path, parents.map((p) => p?.path)]); return origForget(item, parents); };
    host.relisting.add(noteA);
    host.flushRelist();
    assert.deepEqual(spy, [["Notes/A.md", ["Notes"]]]);
  });

  it("cleans stale pane-group / fold markers, supports review End pagination, and updates history incrementally", async () => {
    const prevDocument = globalThis.document;
    globalThis.document = {
      createElement: (tag) => makeDomNode(tag),
      body: makeDomNode("body"),
    };
    try {
      // 1. Fold & pane-group cleanup + filter button sync
      const groupEl = makeDomNode("div");
    const containerEl = makeDomNode("div");
    const view = {
      containerEl,
      headerDom: { navHeaderEl: makeDomNode("div") },
      tree: { filter: "" },
    };
    const leaf = {
      view,
      parent: { children: [null], containerEl: groupEl, dimension: 22 },
    };
    leaf.parent.children[0] = leaf;

    const layoutHost = Object.assign(Object.create(null), layoutMethods, {
      app: { loadLocalStorage: () => "22", saveLocalStorage() {} },
      settings: { mode: "panes", switcher: "" },
      isPanes: () => true,
      splitOff: false,
      splitActive: true,
      agentFolded: true,
      rows: new Map(),
      foldGuards: new Map(),
      markedPaneGroups: new Set(),
      foldedGroups: new Set(),
      paneLeaves: () => (groupAttached ? [leaf] : []),
      agentLeaves: () => (groupAttached ? [leaf] : []),
      paneFolders: () => [],
      paneOf: () => "agent",
      modeOf: () => ({ review: false, audit: false, history: false }),
      containerOf: (v) => v.containerEl,
      reviewable: () => false,
      reviewCount: () => 0,
      scopeFolder: () => null,
      dropTarget() {},
      guardFold() {},
      unguardFold() {},
    });

    let groupAttached = true;
    layoutHost.markPaneGroups();
    layoutHost.paintRow(view);
    layoutHost.applyAgentFold();
    assert.ok(groupEl.hasClass("split-explorer-pane-group"));
    assert.ok(groupEl.hasClass("split-explorer-pane-folded"));
    assert.ok(groupEl.style.getPropertyValue("--split-explorer-folded-height"));

    const filterBtn = layoutHost.rows.get(view).querySelector(".split-explorer-filter-button");
    assert.ok(filterBtn);
    view.tree.filter = "budget";
    layoutHost.syncSearchButton(view);
    assert.equal(filterBtn.hasClass("is-active"), true);
    assert.equal(filterBtn.getAttribute("aria-pressed"), "true");

    // Detach group / exit fold: stale markers & CSS property & dataset must all be stripped.
    groupAttached = false;
    layoutHost.markPaneGroups();
    layoutHost.applyAgentFold();
    assert.equal(groupEl.hasClass("split-explorer-pane-group"), false);
    assert.equal(groupEl.hasClass("split-explorer-pane-folded"), false);
    assert.equal(groupEl.style.getPropertyValue("--split-explorer-folded-height"), "");
    assert.equal(groupEl.dataset.foldMeasured, undefined);

    // 2. Review list End key pagination when no row currently has focus (at < 0)
    const listEl = makeDomNode("div");
    const reviewState = { pages: Array.from({ length: 10 }, (_, i) => ({ path: `Notes/P${i}.md` })), shown: 0, el: listEl };
    const reviewHost = Object.assign(Object.create(null), reviewMethods, {
      reviewLists: new Map([[view, reviewState]]),
      moreReviewRows(_v, st) {
        const nextEnd = Math.min(st.pages.length, st.shown + 4);
        for (let i = st.shown; i < nextEnd; i++) {
          const r = makeDomNode("div");
          r.className = "split-explorer-review-row";
          r.dataset.path = st.pages[i].path;
          st.el.appendChild(r);
        }
        st.shown = nextEnd;
      },
    });
    reviewHost.moreReviewRows(view, reviewState);
    assert.equal(reviewState.shown, 4);
    assert.equal(reviewHost.reviewListKey(view, { key: "End" }), true);
    assert.equal(reviewState.shown, 10);
    const allRows = listEl.querySelectorAll(".split-explorer-review-row");
    assert.equal(allRows.length, 10);
    assert.equal(allRows[9].hasClass("has-focus"), true);

    // 3. History record updates historyCache incrementally + ignores matching self-write onHistoryRaw
    const disk = new Map();
    let changedCalls = 0;
    let redrawCalls = 0;
    const histHost = Object.assign(Object.create(null), historyStoreMethods, {
      settings: { history: true },
      deviceId: "a1b2c3d4",
      sequence: 1,
      historyTime: 0,
      historyStore: "Orbit",
      historyFolder: null,
      historyWrite: Promise.resolve(),
      historyCache: [],
      historyReadFailed: false,
      historyChanged: () => { changedCalls++; },
      redrawHistory: () => { redrawCalls++; },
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
    await histHost.onHistoryRaw(writtenPath);
    assert.equal(changedCalls, 0, "matching self-write size must not trigger reload");

    disk.set(writtenPath, `${disk.get(writtenPath)}\n{"external":true}\n`);
    await histHost.onHistoryRaw(writtenPath);
    assert.equal(changedCalls, 1, "external append changing byte size must trigger historyChanged");

    // 4. Macrotask noteCarry cleanup
    const carryHost = Object.assign(Object.create(null), vaultOpsMethods, {});
    carryHost.noteCarry("OldDir", "NewDir");
    assert.equal(carryHost.carriedRename({ path: "NewDir/sub.md" }, "OldDir/sub.md"), true);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(carryHost.carriedRename({ path: "NewDir/sub.md" }, "OldDir/sub.md"), false);
    } finally {
      globalThis.document = prevDocument;
    }
  });
});
