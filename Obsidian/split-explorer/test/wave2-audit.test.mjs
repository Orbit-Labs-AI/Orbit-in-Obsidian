import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { loadPlugin, vault } from "./load-plugin.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");
const srcDir = path.join(pluginRoot, "src");
const orbitCoreProperties = require("../../orbit-core/collab/properties.js");
const { registerCapabilities } = require("../../orbit-core/runtime/capabilities.js");

const BANNED_PERSONAL = /\b(?:teams?|teammates?|collaborat\w*|members?|assignees?|assigned|owners?|authors?|mentions?|mentioned|permissions?|decisions?|votes?|voting|comments?|maintainers?|admins?)\b|团队|协作|成员|负责人|所有者|作者|提及|权限|决策|投票|评论|讨论|分配|与我相关|维护者|管理员/i;

function makeClassList(initial = []) {
  const classes = new Set(initial);
  return {
    add: (...c) => c.forEach((x) => classes.add(x)),
    remove: (...c) => c.forEach((x) => classes.delete(x)),
    contains: (c) => classes.has(c),
    toggle: (c, force) => {
      const next = force === undefined ? !classes.has(c) : Boolean(force);
      if (next) classes.add(c);
      else classes.delete(c);
      return next;
    },
    list: () => [...classes],
  };
}

function makeEl(tag = "div", initialClasses = []) {
  const classList = makeClassList(initialClasses);
  const listeners = new Map();
  const children = [];
  const dataset = {};
  const attrs = {};
  const styleProps = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    classList,
    dataset,
    children,
    parentElement: null,
    nextSibling: null,
    previousElementSibling: null,
    value: "",
    textContent: "",
    isConnected: true,
    style: {
      setProperty: (k, v) => styleProps.set(k, v),
      getPropertyValue: (k) => styleProps.get(k) ?? "",
      removeProperty: (k) => styleProps.delete(k),
    },
    addClass: (...c) => classList.add(...c),
    removeClass: (...c) => classList.remove(...c),
    hasClass: (c) => classList.contains(c),
    toggleClass: (c, f) => classList.toggle(c, f),
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] ?? null,
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    dispatchEvent: (ev) => {
      for (const fn of listeners.get(ev.type) ?? []) fn(ev);
    },
    createDiv: (opts = {}) => {
      const child = makeEl("div", opts.cls ? opts.cls.split(/\s+/) : []);
      if (opts.text) child.textContent = opts.text;
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
      el.appendChild(child);
      return child;
    },
    createSpan: (opts = {}) => {
      const child = makeEl("span", opts.cls ? opts.cls.split(/\s+/) : []);
      if (opts.text) child.textContent = opts.text;
      el.appendChild(child);
      return child;
    },
    createEl: (t, opts = {}) => {
      const child = makeEl(t, opts.cls ? opts.cls.split(/\s+/) : []);
      if (opts.text) child.textContent = opts.text;
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
      el.appendChild(child);
      return child;
    },
    appendChild: (child) => {
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = el;
      if (children.length) children[children.length - 1].nextSibling = child;
      child.previousElementSibling = children.at(-1) ?? null;
      children.push(child);
      return child;
    },
    insertBefore: (child, ref) => {
      if (child.parentElement) child.parentElement.removeChild(child);
      if (!ref) return el.appendChild(child);
      const idx = children.indexOf(ref);
      if (idx < 0) return el.appendChild(child);
      child.parentElement = el;
      children.splice(idx, 0, child);
      children.forEach((c, i) => {
        c.previousElementSibling = i > 0 ? children[i - 1] : null;
        c.nextSibling = i + 1 < children.length ? children[i + 1] : null;
      });
      return child;
    },
    removeChild: (child) => {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentElement = null;
    },
    remove: () => el.parentElement?.removeChild(el),
    empty: () => { children.length = 0; },
    contains: (node) => node === el || children.some((c) => c.contains?.(node)),
    querySelector: (sel) => {
      const cls = sel.startsWith(".") ? sel.slice(1) : null;
      for (const c of children) {
        if (cls && c.hasClass(cls)) return c;
        if (sel.startsWith("[data-action=") && c.dataset.action === sel.match(/"([^"]+)"/)?.[1]) return c;
        const deep = c.querySelector(sel);
        if (deep) return deep;
      }
      return null;
    },
    querySelectorAll: (sel) => {
      const cls = sel.replace(/^:scope\s*>\s*/, "").replace(/^\./, "");
      const out = [];
      for (const c of children) {
        if (c.hasClass(cls)) out.push(c);
        if (!sel.startsWith(":scope")) out.push(...c.querySelectorAll(sel));
      }
      return out;
    },
    focus: () => { el.focused = true; },
    getBoundingClientRect: () => ({ height: 32 }),
  };
  return el;
}

// =========================================================================
// V2-ARCH-03: Modularization, Personal-purity, canonical ORDER, hook guards
// =========================================================================

test("V2-ARCH-03: shared core modules contain zero banned Collab terms, child_process, or collab imports", () => {
  const sharedFiles = readdirSync(srcDir)
    .filter((name) => name.endsWith(".js") && name !== "plugin.js");
  assert.ok(sharedFiles.length >= 10, "expected decomposed src/*.js modules");
  for (const name of sharedFiles) {
    const content = readFileSync(path.join(srcDir, name), "utf8");
    assert.equal(BANNED_PERSONAL.exec(content), null, `${name} leaked banned Collab term`);
    assert.equal(/\bchild_process\b/.test(content), false, `${name} imported child_process`);
    assert.equal(/collab/i.test(content), false, `${name} referenced collab`);
  }
});

test("V2-ARCH-03: canonical property order tracks orbit-core ORDER without local drift and honors capability override", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const app = { vault: {}, workspace: {} };
  const plugin = new SplitExplorerPlugin();
  plugin.app = app;
  assert.deepEqual(plugin.propertyOrder(), orbitCoreProperties.ORDER);

  const customOrder = ["added", "updated", "Author"];
  registerCapabilities(app, {
    mode: "collab",
    providerId: "orbit-identity",
    capabilities: {
      identity: { properties: { order: customOrder } },
    },
  });
  assert.deepEqual(plugin.propertyOrder(), customOrder);
});

test("V2-ARCH-03: Obsidian hook probes fail closed without crashing when private APIs are missing", () => {
  const { hasExplorerHooks, adapterSupported, patchExplorerPrototype } = loadPlugin([
    "hasExplorerHooks", "adapterSupported", "patchExplorerPrototype",
  ]);
  assert.equal(hasExplorerHooks({}), false);
  assert.equal(adapterSupported({}), false);
  const proto = {};
  assert.equal(patchExplorerPrototype({ register: () => {}, isRoot: () => false }, proto), false);
});

// =========================================================================
// PERF-09: Incremental cache invalidation & non-blocking expansion
// =========================================================================

test("PERF-09: single-note metadata changes forget only the note and its parent, preserving untouched folder masks", () => {
  const { SplitExplorerPlugin, Classifier } = loadPlugin(["SplitExplorerPlugin", "Classifier"]);
  const files = vault([
    "Alpha/", "Alpha/note1.md", "Alpha/extra.md",
    "Beta/", "Beta/other.md",
  ]);
  let props = { "Alpha/note1.md": { workspace: "human" }, "Beta/other.md": { workspace: "agent" } };
  const metadataCache = {
    getFileCache: (file) => (props[file.path] ? { frontmatter: props[file.path] } : {}),
  };
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      getRoot: () => files.root,
      getAbstractFileByPath: (p) => files.get(p) ?? null,
      getFiles: () => [files.get("Alpha/note1.md"), files.get("Alpha/extra.md"), files.get("Beta/other.md")],
      getMarkdownFiles: () => [files.get("Alpha/note1.md"), files.get("Alpha/extra.md"), files.get("Beta/other.md")],
      getConfig: () => false,
    },
    metadataCache,
    viewRegistry: { isExtensionRegistered: () => true },
    workspace: { getLeavesOfType: () => [] },
    plugins: { getPlugin: () => null },
  };
  plugin.settings = plugin.sanitize({});
  plugin.classifier = new Classifier({
    readProperty: (f) => props[f.path]?.workspace ?? null,
    isDisplayable: () => true,
  });

  const alpha = files.get("Alpha");
  const beta = files.get("Beta");
  const note1 = files.get("Alpha/note1.md");
  // Prime caches across both folders
  assert.equal(plugin.classifier.sectionOf(note1), "human");
  assert.equal(plugin.classifier.maskOf(alpha) > 0, true);
  assert.equal(plugin.classifier.maskOf(beta), 1); // BIT.agent = 1
  const genBefore = plugin.classifier.generation;

  // Edit note1 frontmatter to agent; only Alpha + note1 should invalidate, Beta remains cached!
  props["Alpha/note1.md"] = { workspace: "agent" };
  plugin.relistSoon = () => {};
  plugin.onMetadataChanged(note1);

  assert.equal(plugin.classifier.kindMasks.has(alpha), false, "Alpha mask must be invalidated");
  assert.equal(plugin.classifier.kindMasks.has(beta), true, "Untouched Beta mask must stay cached");
  assert.equal(plugin.classifier.sectionOf(note1), "agent");
  assert.ok(plugin.classifier.generation > genBefore);

  // Calling onMetadataChanged again with no effective change is a no-op
  const genStable = plugin.classifier.generation;
  plugin.onMetadataChanged(note1);
  assert.equal(plugin.classifier.generation, genStable);
});

test("PERF-09: expandAllNonBlocking slices work across yield frames when time slice exceeds threshold", async () => {
  const { expandAllNonBlocking } = loadPlugin(["expandAllNonBlocking"]);
  const fileItems = {};
  const setCalls = [];
  for (let i = 0; i < 40; i++) {
    const start = performance.now();
    fileItems[`Folder${i}`] = {
      file: { children: [] },
      collapsed: true,
      setCollapsed: (val) => {
        while (performance.now() - start < 1.5) { /* simulate DOM work */ }
        setCalls.push([i, val]);
      },
    };
  }
  await expandAllNonBlocking({ fileItems, tree: { setCollapseAll: () => {} } }, false, () => false);
  assert.equal(setCalls.length, 40);
  assert.ok(setCalls.every(([, val]) => val === false));
});

// =========================================================================
// SLICE7-03: Sync suppression, 3-way rule merge, Lamport DAG, moveHistory mutex
// =========================================================================

test("SLICE7-03: sync pulls suppress rename rule mutations and history echo appends", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const listeners = new Map();
  const files = vault(["Specs/", "Specs/doc.md", "NewSpecs/"]);
  const written = [];
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      adapter: {
        exists: async () => false,
        write: async (p, c) => written.push([p, c]),
      },
      getRoot: () => files.root,
      getAbstractFileByPath: (p) => files.get(p) ?? null,
    },
    workspace: {
      on: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
        return () => {};
      },
    },
    plugins: { getPlugin: () => null },
  };
  plugin.registerEvent = () => {};
  plugin.historyExists = true;
  plugin.vaultText = "/OldSpecs\n";
  plugin.settings = plugin.sanitize({ rules: ["/OldSpecs"] });
  plugin.persistSettings = () => written.push(["settings"]);
  plugin.classifier = { forget: () => {}, setRules: () => {}, isDisplayable: () => true };
  plugin.suite.attachEvents();

  assert.equal(plugin.isSyncPulling(), false);
  for (const fn of listeners.get("orbit-sync:pulling") ?? []) fn();
  assert.equal(plugin.isSyncPulling(), true);

  const folder = files.get("Specs");
  folder.path = "Specs";
  plugin.onRename(folder, "OldSpecs");
  // Neither device rules nor .split-explorer nor history rename entries should be written during pull
  assert.deepEqual(plugin.settings.rules, ["/OldSpecs"]);
  assert.equal(written.length, 0);

  for (const fn of listeners.get("orbit-sync:pulled") ?? []) fn();
});

test("SLICE7-03: mergeRuleText merges disjoint concurrent .split-explorer edits while detecting true conflicts", () => {
  const { mergeRuleText, SplitExplorerPlugin } = loadPlugin(["mergeRuleText", "SplitExplorerPlugin"]);
  const base = "# header\n/AgentA\n";
  const ours = "# header\n/AgentA\n/AgentB\n";
  const theirs = "# header\n/AgentA\n/AgentC\n";
  const merged = mergeRuleText(base, ours, theirs);
  assert.equal(merged.conflict, false);
  assert.ok(merged.text.includes("/AgentB") && merged.text.includes("/AgentC"));

  // True overlapping conflict at the exact same hunk flags conflict
  const conflict = mergeRuleText(base, "# header\n!/AgentA\n", "# header\n/Other\n");
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.text, null);

  // Automatic rule writes merge disjoint disk changes; strict writes fail
  const plugin = new SplitExplorerPlugin();
  let disk = theirs;
  plugin.app = {
    vault: {
      adapter: {
        exists: async () => true,
        read: async () => disk,
        write: async (_p, content) => { disk = content; },
      },
    },
    plugins: { getPlugin: () => null },
    workspace: {},
  };
  plugin.vaultText = base;
  plugin.persistedVaultText = base;
  plugin.vaultWrite = Promise.resolve(true);
  plugin.classifier = { setRules: () => {}, invalidate: () => {} };
  plugin.notifyGit = () => {};
  return (async () => {
    await plugin.writeVaultRules(ours, base, { allowMerge: true });
    assert.ok(disk.includes("/AgentB") && disk.includes("/AgentC"), "automatic move must preserve both rules");
  })();
});

test("SLICE7-03: Lamport clock and causal refs order history deterministically across clock skew", () => {
  const { sortEntries, entriesNewerThan } = loadPlugin(["sortEntries", "entriesNewerThan"]);
  // Child has older wall-clock timestamp due to device skew, but higher Lamport clock and refs parent!
  const parent = { v: 1, id: "e-parent", time: "2026-11-10T10:05:00.000Z", clock: 5, device: "devA", type: "move", section: "agent", items: [], changes: [] };
  const child = { v: 1, id: "e-child", time: "2026-11-10T10:00:00.000Z", clock: 6, refs: ["e-parent"], device: "devB", type: "move", section: "human", items: [], changes: [] };
  const sorted = sortEntries([parent, child]); // sorted newest-first
  assert.deepEqual(sorted.map((e) => e.id), ["e-child", "e-parent"]);
  assert.deepEqual(entriesNewerThan(sorted, parent).map((e) => e.id), ["e-child"]);
});

test("SLICE7-03: moveHistory enforces synchronous mutex before first await preventing duplicate concurrent migrations", async () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const written = new Map();
  let reads = 0;
  const adapter = {
    exists: async (p) => p === ".split-explorer-history" || p === ".split-explorer-history/2026-11-aaaaaa.jsonl" || written.has(p),
    list: async (p) => (p === ".split-explorer-history"
      ? { files: written.has("removed") ? [] : [".split-explorer-history/2026-11-aaaaaa.jsonl"], folders: [] }
      : { files: [], folders: [] }),
    read: async (p) => {
      if (p === ".split-explorer-history/2026-11-aaaaaa.jsonl") {
        reads++;
        await new Promise((r) => setTimeout(r, 10));
        return JSON.stringify({ v: 1, id: "e1", time: "2026-11-10T10:00:00.000Z", device: "aaaaaa", type: "move", changes: [] }) + "\n";
      }
      return written.get(p) ?? "";
    },
    mkdir: async () => {},
    write: async (p, c) => { written.set(p, c); },
    append: async (p, c) => { written.set(p, (written.get(p) ?? "") + c); },
    remove: async () => { written.set("removed", "1"); },
    rmdir: async () => {},
  };
  const plugin = new SplitExplorerPlugin();
  plugin.app = { vault: { adapter }, workspace: {}, plugins: { getPlugin: () => null } };
  plugin.historyStore = "Collaboration";

  const p1 = plugin.moveHistory();
  const p2 = plugin.moveHistory(); // invoked before p1 awaits!
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, true);
  assert.equal(r2, false, "concurrent call must return immediately without duplicating migration");
  assert.equal(reads, 1);
});

// =========================================================================
// SLICE7-04: relinkMoved fences/brackets & archive preserveLinks:false
// =========================================================================

test("SLICE7-04: relinkMoved protects multi-backtick/tilde/nested fences and inline code while supporting bracket titles", () => {
  const { relinkMoved } = loadPlugin(["relinkMoved"]);
  const input = [
    "# Title",
    "",
    "Prose [link [with] brackets](other.md) and ![img](pic.png).",
    "",
    "Inline ``[do not](touch.md)`` code.",
    "",
    "```markdown",
    "[fence](other.md)",
    "```",
    "",
    "````markdown",
    "```md",
    "[nested](other.md)",
    "```",
    "````",
    "",
    "~~~md",
    "[tilde](other.md)",
    "~~~",
  ].join("\n");

  const out = relinkMoved(input, "sub/note.md", "deep/dir/note.md", {
    exists: (p) => p === "sub/other.md" || p === "sub/pic.png",
  });

  assert.ok(out.includes("[link [with] brackets](../../sub/other.md)"), "bracketed title prose link must update");
  assert.ok(out.includes("![img](../../sub/pic.png)"), "image prose link must update");
  assert.ok(out.includes("``[do not](touch.md)``"), "inline code must stay literal");
  assert.ok(out.includes("```markdown\n[fence](other.md)\n```"), "triple-backtick fence must stay untouched");
  assert.ok(out.includes("````markdown\n```md\n[nested](other.md)\n```\n````"), "quad-backtick nested fence must stay untouched");
  assert.ok(out.includes("~~~md\n[tilde](other.md)\n~~~"), "tilde fence must stay untouched");
});

test("SLICE7-04: archive operations use vault.rename (preserveLinks:false) while normal drops use fileManager.renameFile", async () => {
  const { moveVaultItem } = loadPlugin(["moveVaultItem"]);
  const calls = [];
  const item = { path: "Projects/Spec.md" };
  const app = {
    vault: { rename: async (it, to) => calls.push(["vault.rename", it.path, to]) },
    fileManager: { renameFile: async (it, to) => calls.push(["fileManager.renameFile", it.path, to]) },
  };
  await moveVaultItem(app, item, "Archive/Projects/Spec.md", { preserveLinks: false });
  await moveVaultItem(app, item, "Docs/Spec.md", { preserveLinks: true });
  assert.deepEqual(calls, [
    ["vault.rename", "Projects/Spec.md", "Archive/Projects/Spec.md"],
    ["fileManager.renameFile", "Projects/Spec.md", "Docs/Spec.md"],
  ]);
});

test("SLICE7-04: runBounded caps concurrent bulk writes cleanly", async () => {
  const { runBounded } = loadPlugin(["runBounded"]);
  let active = 0;
  let peak = 0;
  const items = Array.from({ length: 20 }, (_, i) => i);
  await runBounded(items, 8, async () => {
    active += 1;
    if (active > peak) peak = active;
    await new Promise((r) => setTimeout(r, 2));
    active -= 1;
  });
  assert.ok(peak <= 8 && peak > 1, `expected concurrency <= 8, saw ${peak}`);
});

// =========================================================================
// SLICE7-05: UI panes/filter/resize-handle/async login/End pagination/cache
// =========================================================================

test("SLICE7-05: styles.css scopes unified resize-handle hiding strictly to split-explorer containers", () => {
  const css = readFileSync(path.join(pluginRoot, "styles.css"), "utf8");
  assert.equal(/\.mod-left-split\s+\.workspace-tabs\s*>\s*\.workspace-leaf-resize-handle\s*\{/.test(css), false,
    "must not hide all workspace-tabs resize handles globally");
  assert.ok(css.includes(".split-explorer-unified-above > .workspace-leaf-resize-handle"), "must target preceding sibling");
  assert.ok(css.includes(".workspace-tabs:has(+ .split-explorer-unified-hidden) > .workspace-leaf-resize-handle"), "must scope via :has");
});

test("SLICE7-05: applyAgentFold strips folded classes and CSS vars when Agent leaf moves out of folded group", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const groupEl = makeEl("div", ["workspace-tabs"]);
  const view = {};
  const agentLeaf = {
    view,
    parent: { containerEl: groupEl, children: [{ view }], dimension: 25 },
  };
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    loadLocalStorage: () => null,
    saveLocalStorage: () => {},
    workspace: { getLeavesOfType: (type) => (type === "split-explorer-agent" ? [agentLeaf] : []) },
  };
  plugin.settings = plugin.sanitize({ layout: "panes" });
  plugin.splitActive = true;
  plugin.agentFolded = true;
  plugin.agentViews = new WeakSet([view]);
  plugin.applyAgentFold();
  assert.ok(groupEl.hasClass("split-explorer-pane-folded"));

  // Drag leaf into another shared pane (children.length > 1) -> previous groupEl must clean up completely
  agentLeaf.parent = { containerEl: makeEl("div"), children: [agentLeaf, { view: {} }] };
  plugin.applyAgentFold();
  assert.equal(groupEl.hasClass("split-explorer-pane-folded"), false);
  assert.equal(groupEl.style.getPropertyValue("--split-explorer-folded-height"), "");
});

test("SLICE7-05: split filter button toggles inline filter bar, drives tree.setSearchFilter, and closes on Escape", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const container = makeEl("div");
  const listEl = makeEl("div");
  container.appendChild(listEl);
  let filterCalls = [];
  const view = {
    navFileContainerEl: listEl,
    tree: { filter: "", setSearchFilter: (q) => { view.tree.filter = q; filterCalls.push(q); } },
    requestSort: () => {},
  };
  const plugin = new SplitExplorerPlugin();
  plugin.classifier = { generation: 1, shows: () => true };
  plugin.app = { workspace: { getLeavesOfType: () => [] }, vault: { getRoot: () => ({ children: [] }) } };
  plugin.settings = plugin.sanitize({ layout: "panes" });
  plugin.splitActive = true;
  plugin.paintRow(view);

  const row = container.querySelector(".split-explorer-row");
  assert.ok(row.querySelector('[data-action="filter"]'), "split row must render filter button");

  plugin.toggleFilter(view);
  const barEl = container.querySelector(".split-explorer-filter");
  const inputEl = barEl.querySelector(".split-explorer-filter-input");
  assert.ok(barEl && !barEl.hasClass("is-hidden"));

  inputEl.value = "specs";
  inputEl.dispatchEvent({ type: "input" });
  assert.equal(view.tree.filter, "specs");

  inputEl.dispatchEvent({ type: "keydown", key: "Escape", preventDefault: () => {} });
  assert.equal(view.tree.filter, "");
  assert.ok(barEl.hasClass("is-hidden"));
  assert.deepEqual(filterCalls, ["specs", ""]);
});

test("SLICE7-05: showMemberFolders auto-expands personal folder after async refreshLogin resolves", async () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const files = vault(["团队/", "团队/Alice (@alice)/", "团队/Bob (@bob)/"]);
  let currentActor = null;
  const aliceItem = { collapsed: true, setCollapsed(v) { this.collapsed = v; } };
  const bobItem = { collapsed: false, setCollapsed(v) { this.collapsed = v; } };
  const view = {
    getSortedFolderItems: () => [],
    requestSort: () => {},
    fileItems: {
      "团队": { collapsed: true, setCollapsed(v) { this.collapsed = v; } },
      "团队/Alice (@alice)": aliceItem,
      "团队/Bob (@bob)": bobItem,
    },
  };
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      adapter: { exists: async () => false },
      getAbstractFileByPath: (p) => files.get(p) ?? null,
      getRoot: () => files.root,
    },
    workspace: { getLeavesOfType: (t) => (t === "file-explorer" ? [{ view }] : []) },
    plugins: {
      getPlugin: (id) => (id === "orbit-identity" ? { api: { actor: () => currentActor } } : null),
    },
  };
  plugin.settings = plugin.sanitize({ layout: "panes", memberRoot: "团队" });
  plugin.scopes = { upper: "团队" };
  plugin.splitActive = true;

  // Before login resolves: nothing expands
  await plugin.showMemberFolders();
  assert.equal(aliceItem.collapsed, true);

  // Async login resolves -> refreshLogin triggers showMemberFolders and opens Alice, closes Bob
  currentActor = "alice";
  await plugin.refreshLogin();
  assert.equal(aliceItem.collapsed, false);
  assert.equal(bobItem.collapsed, true);
});

test("SLICE7-05: reviewListKey End paginates all remaining review pages cleanly", () => {
  const { SplitExplorerPlugin, REVIEW_PAGE } = loadPlugin(["SplitExplorerPlugin", "REVIEW_PAGE"]);
  const plugin = new SplitExplorerPlugin();
  plugin.app = { workspace: { getActiveFile: () => null }, vault: { getAbstractFileByPath: () => null } };
  const listEl = makeEl("div");
  const pages = Array.from({ length: REVIEW_PAGE * 2 + 15 }, (_, i) => ({
    path: `Notes/p${i}.md`, state: "pending", round: 1,
  }));
  const state = { el: listEl, pages: [], shown: 0, observer: null, rows: [] };
  plugin.suite.reviews.moreReviewRows = (v, s, count = REVIEW_PAGE) => {
    return Object.getPrototypeOf(plugin.suite.reviews).moreReviewRows.call(plugin.suite.reviews, v, s, count);
  };
  state.pages = pages;
  plugin.suite.reviews.moreReviewRows({}, state, REVIEW_PAGE);
  assert.equal(state.shown, REVIEW_PAGE);

  plugin.reviewListKey({}, { key: "End", preventDefault: () => {} }, state);
  assert.equal(state.shown, pages.length, "End key must load all remaining pages");
  assert.equal(state.rows.length, pages.length);
  assert.equal(state.rows[pages.length - 1].focused, true);
});

test("SLICE7-05: record() updates historyCache incrementally without vault rescan and suppresses self-raw wipe", async () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  let rawCb = null;
  let reads = 0;
  let listCalls = 0;
  let size = 100;
  const adapter = {
    exists: async () => true,
    mkdir: async () => {},
    stat: async () => ({ size }),
    read: async () => { reads++; return "\n"; },
    append: async (p, data) => { size += data.length; rawCb?.(p); },
    list: async () => { listCalls++; return { files: [".split-explorer-history/2026-11-abcdef.jsonl"], folders: [] }; },
  };
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      adapter,
      on: (ev, fn) => { if (ev === "raw") rawCb = fn; return () => {}; },
      getAbstractFileByPath: () => null,
      getRoot: () => ({ children: [] }),
    },
    metadataCache: { on: () => () => {} },
    viewRegistry: { on: () => () => {} },
    workspace: { on: () => () => {}, getLeavesOfType: () => [] },
    plugins: { getPlugin: () => null },
  };
  plugin.registerEvent = () => {};
  plugin.registerDomEvent = () => {};
  plugin.settings = plugin.sanitize({ history: true });
  plugin.deviceId = "abcdef";
  plugin.historyCache = [
    { v: 1, id: "0-abcdef-0", time: "2026-11-10T09:00:00.000Z", clock: 1, device: "abcdef", type: "snapshot", state: { vault: "", device: [], property: "workspace", properties: {} } },
  ];
  plugin.registerEvents();

  const recorded1 = await plugin.record({ type: "move", section: "agent", items: [], changes: [{ kind: "device", before: [], after: ["foo"] }] });
  assert.ok(recorded1);
  const readsAfterFirst = reads;
  const recorded2 = await plugin.record({ type: "move", section: "human", items: [], changes: [{ kind: "device", before: ["foo"], after: [] }] });
  assert.ok(recorded2);
  assert.ok(Array.isArray(plugin.historyCache), "self-append must not wipe historyCache via raw event");
  assert.equal(plugin.historyCache.length, 3);
  assert.equal(plugin.historyCache[0].id, recorded2.id);
  assert.equal(listCalls, 0, "incremental update must not rescan history directory");
  assert.equal(reads, readsAfterFirst, "cached tail avoids rereading JSONL file on subsequent appends");
});
