import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Module, { createRequire } from "node:module";
import { loadPlugin, vault } from "./load-plugin.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");
const coreSrcDir = path.resolve(pluginRoot, "../orbit-core/split-explorer");
const orbitCoreProperties = require("../../orbit-core/collab/properties.js");

const { registerCapabilities } = require("../../orbit-core/runtime/capabilities.js");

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
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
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
  assert.equal(plugin.classifier.sectionOf(note1), "human");
  assert.equal(plugin.classifier.maskOf(alpha) > 0, true);
  assert.equal(plugin.classifier.maskOf(beta), 1);
  const genBefore = plugin.classifier.generation;

  props["Alpha/note1.md"] = { workspace: "agent" };
  plugin.relistSoon = () => {};
  plugin.onMetadataChanged(note1);

  assert.equal(plugin.classifier.kindMasks.has(alpha), false, "Alpha mask must be invalidated");
  assert.equal(plugin.classifier.kindMasks.has(beta), true, "Untouched Beta mask must stay cached");
  assert.equal(plugin.classifier.sectionOf(note1), "agent");
  assert.ok(plugin.classifier.generation > genBefore);

  const genStable = plugin.classifier.generation;
  plugin.onMetadataChanged(note1);
  assert.equal(plugin.classifier.generation, genStable);
});

test("expanding folders yields to other work before the last folder when a time slice runs out", async t => {
  const clock = createClock();
  clock.install(t);
  const { expandAllNonBlocking } = loadPlugin(["expandAllNonBlocking"]);
  const fileItems = {};
  const setCalls = [];
  for (let i = 0; i < 40; i++) {
    fileItems[`Folder${i}`] = {
      file: { children: [] },
      collapsed: true,
      setCollapsed: (val) => {
        clock.spend(2);
        setCalls.push([i, val]);
      },
    };
  }
  let atYield = 0;
  clock.setTimeout(() => { atYield = setCalls.length; }, 0);
  await clock.until(expandAllNonBlocking({ fileItems, tree: { setCollapseAll: () => {} } }, false, () => false));
  assert.ok(atYield > 0 && atYield < setCalls.length, `yielded after ${atYield} folders`);
  assert.equal(setCalls.length, 40);
  assert.ok(setCalls.every(([, val]) => val === false));
});

test("SLICE7-03: a rename that the pull in flight names is an echo; a sync cycle alone never suppresses a local rename", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const listeners = new Map();
  const files = vault(["Specs/", "Specs/doc.md", "NewSpecs/"]);
  const written = [];
  const plugin = new SplitExplorerPlugin();
  plugin.suite.configReady = true;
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
  plugin.settings = plugin.sanitize({ rules: ["/OldSpecs"], history: false });
  plugin.persistSettings = () => written.push(["settings"]);
  plugin.classifier = { forget: () => {}, setRules: () => {}, invalidate: () => {}, isDisplayable: () => true };
  plugin.watchSyncPulls();
  plugin.suite.attachEvents();
  const fire = (name, detail) => { for (const fn of listeners.get(name) ?? []) fn(detail); };

  fire("orbit-sync:pulling", { before: "a1", target: "b2", added: ["Specs/doc.md"], modified: [], deleted: ["OldSpecs/doc.md"] });
  plugin.onRename(files.get("Specs"), "OldSpecs");
  assert.deepEqual(plugin.settings.rules, ["/OldSpecs"]);
  assert.equal(written.length, 0);

  fire("orbit-sync:pulled", { after: "b2", added: ["Specs/doc.md"], modified: [], deleted: ["OldSpecs/doc.md"], changed: ["Specs/doc.md"] });
  fire("orbit-sync:changed", { state: "syncing" });
  fire("orbit-sync:changed", { state: "synced" });
  plugin.settings.rules = ["/Drafts"];
  plugin.onRename(files.get("NewSpecs"), "Drafts");
  assert.deepEqual(plugin.settings.rules, ["/NewSpecs"]);
  assert.deepEqual(written, [["settings"]]);
});

test("SLICE7-03: mergeRuleText merges disjoint concurrent .split-explorer edits while detecting true conflicts", () => {
  const { mergeRuleText, SplitExplorerPlugin } = loadPlugin(["mergeRuleText", "SplitExplorerPlugin"]);
  const base = "# header\n/AgentA\n";
  const ours = "# header\n/AgentA\n/AgentB\n";
  const theirs = "# header\n/AgentA\n/AgentC\n";
  const merged = mergeRuleText(base, ours, theirs);
  assert.equal(merged.conflict, false);
  assert.ok(merged.text.includes("/AgentB") && merged.text.includes("/AgentC"));

  const conflict = mergeRuleText(base, "# header\n!/AgentA\n", "# header\n/Other\n");
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.text, null);

  const plugin = new SplitExplorerPlugin();
  plugin.suite.configReady = true;
  let disk = theirs;
  plugin.app = {
    vault: {
      adapter: {
        exists: async () => true,
        read: async () => disk,
        process: async (_p, change) => { disk = change(disk); },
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
  const parent = { v: 1, id: "e-parent", time: "2026-11-10T10:05:00.000Z", clock: 5, device: "devA", type: "move", section: "agent", items: [], changes: [] };
  const child = { v: 1, id: "e-child", time: "2026-11-10T10:00:00.000Z", clock: 6, refs: ["e-parent"], device: "devB", type: "move", section: "human", items: [], changes: [] };
  const sorted = sortEntries([parent, child]);
  assert.deepEqual(sorted.map((e) => e.id), ["e-child", "e-parent"]);
  assert.deepEqual(entriesNewerThan(sorted, parent).map((e) => e.id), ["e-child"]);
});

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

test("SLICE7-05: a folded Agent pane loses its folded classes and CSS variables once its leaf moves out of its group", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const groupEl = makeEl("div", ["workspace-tabs"]);
  const view = {};
  const split = { children: [] };
  const upperLeaf = { view: {} };
  const upper = { containerEl: makeEl("div", ["workspace-tabs"]), children: [upperLeaf], dimension: 75, parent: split };
  upperLeaf.parent = upper;
  const agentLeaf = { view, parent: { containerEl: groupEl, children: [], dimension: 25, parent: split } };
  agentLeaf.parent.children.push(agentLeaf);
  split.children.push(upper, agentLeaf.parent);
  const leaves = { "file-explorer": [upperLeaf], "split-explorer-agent": [agentLeaf] };
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    loadLocalStorage: () => null,
    saveLocalStorage: () => {},
    workspace: { getLeavesOfType: (type) => leaves[type] ?? [] },
  };
  plugin.settings = plugin.sanitize({ layout: "panes" });
  plugin.splitActive = true;
  plugin.agentFolded = true;
  plugin.agentViews = new WeakSet([view]);
  plugin.applySections();
  assert.ok(groupEl.hasClass("split-explorer-pane-folded"));

  const shared = { containerEl: makeEl("div"), children: [agentLeaf, { view: {} }], dimension: 25, parent: split };
  split.children[1] = shared;
  agentLeaf.parent = shared;
  plugin.applySections();
  assert.equal(groupEl.hasClass("split-explorer-pane-folded"), false);
  assert.equal(groupEl.style.getPropertyValue("--split-explorer-folded-height"), "");
  assert.equal(shared.containerEl.hasClass("split-explorer-pane-folded"), false, "a pane that shares its tab group does not fold");
});

test("DEV9-FIX-01: inline filter button and bar are removed, watchTreeSearch passes predicates/null untouched, and listed() never leaks records under active search filter", () => {
  const { SplitExplorerPlugin, Classifier, watchTreeSearch } = loadPlugin(["SplitExplorerPlugin", "Classifier", "watchTreeSearch"]);
  const v = vault(["Alpha/", "Alpha/Guide.md", "Alpha/Log.md", "Alpha/Audit.md"]);
  const fm = new Map([
    [v.get("Alpha/Log.md"), { tags: ["orbit/log"] }],
    [v.get("Alpha/Audit.md"), { tags: ["orbit/agent"] }],
  ]);

  const container = makeEl("div");
  const listEl = makeEl("div");
  container.appendChild(listEl);

  const receivedArgs = [];
  const treeProto = {
    setSearchFilter(...args) {
      receivedArgs.push(args);
      this.filter = args[0];
      return "ok-result";
    },
  };
  const treeInstance = Object.assign(Object.create(treeProto), { filter: null });
  const view = {
    navFileContainerEl: listEl,
    tree: treeInstance,
    requestSort: () => {},
  };

  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    workspace: { getLeavesOfType: () => [] },
    vault: { getRoot: () => v.root, getAbstractFileByPath: (p) => v.get(p) ?? null, getConfig: () => true },
    metadataCache: { getFileCache: (f) => ({ frontmatter: fm.get(f) ?? null }) },
    viewRegistry: { isExtensionRegistered: () => true },
    saveLocalStorage: () => {},
  };
  plugin.settings = plugin.sanitize({ layout: "panes", switcher: "Alpha" });
  plugin.classifier = new Classifier({
    readProperty: () => null,
    isDisplayable: () => true,
    readTagKind: (f) => {
      const tags = fm.get(f)?.tags ?? [];
      if (tags.includes("orbit/log")) return "record";
      if (tags.includes("orbit/agent")) return "audit";
      return null;
    },
  });
  plugin.splitActive = true;
  let dirtyMarked = 0;
  plugin.markDirty = () => { dirtyMarked += 1; };

  plugin.paintRow(view);
  const row = container.querySelector(".split-explorer-row");
  assert.ok(row, "split row renders");
  assert.equal(row.querySelector('[data-action="filter"]'), null, "inline filter button must be removed");
  assert.equal(row.querySelector(".split-explorer-filter-button"), null, "no filter button class");
  assert.equal(container.querySelector(".split-explorer-filter"), null, "no inline filter bar rendered");

  const toggled = [];
  watchTreeSearch(view, new WeakSet(), (vArg, active) => toggled.push([vArg, active]));
  const predicate = (item) => item?.name?.includes("Guide");
  const ret = view.tree.setSearchFilter(predicate, { extra: 1 });
  assert.equal(ret, "ok-result");
  assert.equal(view.tree.filter, predicate);
  assert.equal(receivedArgs.length, 1);
  assert.equal(receivedArgs[0][0], predicate);
  assert.deepEqual(receivedArgs[0][1], { extra: 1 });
  assert.deepEqual(toggled, [[view, true]]);

  assert.equal(plugin.listed(view, v.get("Alpha/Guide.md"), "human", null), true);
  assert.equal(plugin.listed(view, v.get("Alpha/Log.md"), "human", null), false, "record stays hidden when tree.filter is active");
  assert.equal(plugin.listed(view, v.get("Alpha/Audit.md"), "human", null), false, "audit stays hidden when tree.filter is active");

  view.tree.setSearchFilter(null);
  assert.equal(view.tree.filter, null);
  assert.deepEqual(toggled, [[view, true], [view, false]]);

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
      getPlugin: (id) => (id === "orbit-identity" ? { api: { getActor: () => currentActor } } : null),
    },
  };
  plugin.settings = plugin.sanitize({ layout: "panes", memberRoot: "团队" });
  plugin.scopes = { upper: "团队" };
  plugin.splitActive = true;

  await plugin.showMemberFolders();
  assert.equal(aliceItem.collapsed, true);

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
  const state = { el: listEl, pages, shown: 0, observer: null };
  const hadObserver = "IntersectionObserver" in globalThis;
  const previousObserver = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
  try {
    plugin.suite.reviews.moreReviewRows({}, state, REVIEW_PAGE);
    assert.equal(state.shown, REVIEW_PAGE);
    plugin.reviewListKey({}, { key: "End", preventDefault: () => {} }, state);
  } finally {
    if (hadObserver) globalThis.IntersectionObserver = previousObserver;
    else delete globalThis.IntersectionObserver;
  }
  const rows = listEl.querySelectorAll(".split-explorer-review-row");
  assert.equal(state.shown, pages.length, "End key must load all remaining pages");
  assert.equal(rows.length, pages.length);
  assert.equal(rows.at(-1).hasClass("has-focus"), true);
  assert.equal(rows.filter((row) => row.hasClass("has-focus")).length, 1);
});

test("without IntersectionObserver the review list draws every waiting page instead of stopping after the first batch", () => {
  const { SplitExplorerPlugin, REVIEW_PAGE } = loadPlugin(["SplitExplorerPlugin", "REVIEW_PAGE"]);
  const plugin = new SplitExplorerPlugin();
  plugin.app = { workspace: { getActiveFile: () => null }, vault: { getAbstractFileByPath: () => null } };
  const listEl = makeEl("div");
  const pages = Array.from({ length: REVIEW_PAGE + 5 }, (_, i) => ({ path: `Notes/p${i}.md`, state: "pending", round: 1 }));
  const state = { el: listEl, pages, shown: 0, observer: null };
  assert.equal("IntersectionObserver" in globalThis, false);
  plugin.suite.reviews.moreReviewRows({}, state, REVIEW_PAGE);
  assert.equal(state.shown, pages.length);
  assert.equal(listEl.querySelectorAll(".split-explorer-review-row").length, pages.length);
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

let collabPolicyCache = null;
function loadCollabPolicyModules() {
  if (collabPolicyCache) return collabPolicyCache;
  class TAbstractFile {}
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {
    isRoot() { return this.path === "/"; }
  }
  const obsidianStub = {
    Notice: class {},
    TAbstractFile,
    TFile,
    TFolder,
    moment: { locale: () => "en" },
    normalizePath: (p) => p,
    setTooltip: () => {},
  };
  const origLoad = Module._load;
  Module._load = function (request, _parent, _isMain) {
    if (request === "obsidian") return obsidianStub;
    return origLoad.apply(this, arguments);
  };
  try {
    const policy = require("../src/collab/policy.js");
    collabPolicyCache = { policy, TFolder };
    return collabPolicyCache;
  } finally {
    Module._load = origLoad;
  }
}

test("V2-COMP-03: refreshLogin falls back to .git/config GitHub noreply email when orbit-identity is disabled or absent", async () => {
  const { policy: { PolicyController, gitConfigUserEmail } } = loadCollabPolicyModules();

  assert.equal(
    gitConfigUserEmail("[core]\n\tbare = false\n[user]\n\tname = Alice\n\temail = 12345+Alice@users.noreply.github.com\n"),
    "12345+Alice@users.noreply.github.com",
  );
  assert.equal(
    gitConfigUserEmail("[remote \"origin\"]\n\temail = ignored@users.noreply.github.com\n[user]\n\temail = \"bob@users.noreply.github.com\" # work\n"),
    "bob@users.noreply.github.com",
  );

  let gitConfigText = "[user]\n\temail = 98765+Alice-Dev@users.noreply.github.com\n";
  let resolvedLogins = [];
  const plugin = {
    login: null,
    settings: { author: "", memberRoot: "" },
    app: {
      vault: {
        adapter: {
          exists: async (p) => p === ".git/config",
          read: async (p) => (p === ".git/config" ? gitConfigText : ""),
        },
        getRoot: () => ({ children: [] }),
      },
      plugins: { getPlugin: () => null },
    },
  };
  const ctrl = new PolicyController(plugin, {
    onLoginResolved: async (login) => { resolvedLogins.push(login); },
  });
  assert.equal(await ctrl.refreshLogin(), "alice-dev");
  assert.equal(ctrl.login, "alice-dev");
  assert.equal(plugin.login, "alice-dev");
  assert.deepEqual(resolvedLogins, ["alice-dev"]);

  gitConfigText = "[user]\n\temail = bob@users.noreply.github.com\n";
  plugin.app.plugins = {
    enabledPlugins: new Set(["orbit-split-explorer"]),
    getPlugin: (id) => (id === "orbit-identity" ? { api: { getActor: () => "ignored-disabled" } } : null),
  };
  assert.equal(await ctrl.refreshLogin(), "bob");
  assert.equal(ctrl.actorLogin(), "bob");

  gitConfigText = "[user]\n\temail = bob@example.com\n";
  assert.equal(await ctrl.refreshLogin(), null);
  assert.equal(ctrl.login, null);

  gitConfigText = "[user]\n\temail = fallback@users.noreply.github.com\n";
  plugin.app.plugins = {
    enabledPlugins: new Set(["orbit-split-explorer", "orbit-identity"]),
    getPlugin: (id) => (id === "orbit-identity" ? { api: { getActor: () => "Carol" } } : null),
  };
  assert.equal(await ctrl.refreshLogin(), "carol");
});

test("a confirmed solo vault needs no maintainer for its top level; a team vault needs a listed login", async () => {
  const { policy: { PolicyController }, TFolder } = loadCollabPolicyModules();

  const files = new Map();
  const topFolder = Object.assign(new TFolder(), { path: "TopFolder", name: "TopFolder" });
  const plugin = {
    login: "yhyfhgs",
    settings: { author: "", memberRoot: "" },
    app: {
      vault: {
        adapter: {
          exists: async (p) => files.has(p),
          read: async (p) => files.get(p),
        },
        getRoot: () => ({ children: [{ name: "Tools" }] }),
      },
      plugins: {
        getPlugin: (id) => (id === "orbit-identity" ? { api: { getActor: () => "yhyfhgs" } } : null),
      },
    },
  };
  const ctrl = new PolicyController(plugin);
  await ctrl.loadTeamConfig();
  assert.deepEqual(ctrl.maintainers, []);
  assert.equal(ctrl.isMaintainer(), false);
  assert.equal(ctrl.mayChange("delete", topFolder), null);
  assert.equal(ctrl.topText(), "Top-level folders are managed by the maintainers.");
  assert.equal(ctrl.protectedText(), "This place is managed by the maintainers.");

  files.set("Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: [] }));
  await ctrl.loadTeamConfig();
  assert.deepEqual(ctrl.maintainers, []);
  assert.equal(ctrl.isMaintainer(), false);

  files.clear();
  files.set("tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["@Alice", "Bob"] }));
  plugin.app.vault.getRoot = () => ({ children: [{ name: "tools" }] });
  await ctrl.loadTeamConfig();
  assert.deepEqual(ctrl.maintainers, ["alice", "bob"]);
  assert.equal(ctrl.isMaintainer(), false);

  plugin.app.plugins.getPlugin = (id) => (id === "orbit-identity" ? { api: { getActor: () => "Alice", access: { can: () => ({ ok: true }) } } } : null);
  await ctrl.refreshLogin();
  assert.equal(ctrl.isMaintainer(), true);
  assert.equal(ctrl.mayChange("delete", topFolder), null);
});

test("Collab review parity: per-pane review lists, scroll restore, orbit-reviews:changed reload, and show-review command", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const plugin = new SplitExplorerPlugin();
  const tree = vault([
    "RootReview.md",
    "公司/计划.md",
    "产品与研发/设计.md",
    "产品与研发/子目录/测试.md",
  ]);
  const rootFile = Object.assign(tree.get("RootReview.md"), { basename: "RootReview" });
  const upperFile = Object.assign(tree.get("公司/计划.md"), { basename: "计划" });
  const middleFile = Object.assign(tree.get("产品与研发/设计.md"), { basename: "设计" });
  const middleSecond = Object.assign(tree.get("产品与研发/子目录/测试.md"), { basename: "测试" });
  const allFiles = [rootFile, upperFile, middleFile, middleSecond];

  const fmMap = new Map([
    [rootFile, { orbit_reviewers: ["bob"], status: "review", orbit_review: "pending", orbit_review_round: 1 }],
    [upperFile, { orbit_reviewers: ["bob"], status: "review", orbit_review: "changes-requested", orbit_review_round: 2, Author: ["bob"] }],
    [middleFile, { orbit_reviewers: ["bob"], status: "review", orbit_review: "pending", orbit_review_round: 2 }],
    [middleSecond, { orbit_reviewers: ["alice"], status: "review", orbit_review: "pending" }],
  ]);

  let waitingMiddleSecond = false;
  const reviewsApi = {
    get(p) {
      if (p === rootFile.path) return { state: "pending", round: 1, reviewers: ["bob"], authors: ["maint"] };
      if (p === upperFile.path) return { state: "changes-requested", round: 2, reviewers: ["maint"], authors: ["bob"] };
      if (p === middleFile.path) return { state: "pending", round: 2, reviewers: ["bob"], authors: ["maint"] };
      if (p === middleSecond.path) return waitingMiddleSecond
        ? { state: "pending", round: 1, reviewers: ["bob"], authors: ["maint"] }
        : { state: "pending", round: 1, reviewers: ["alice"], authors: ["maint"] };
      return null;
    },
  };

  const listeners = new Map();
  const commands = new Map();
  const makePaneView = (type, scrollTop = 42) => {
    const container = makeEl("div");
    const tree = makeEl("div", ["nav-files-container"]);
    tree.scrollTop = scrollTop;
    container.appendChild(tree);
    let recomputes = 0;
    return {
      getViewType: () => type,
      navFileContainerEl: tree,
      containerEl: container,
      scope: { parent: { handleKey: () => true }, handleKey: () => true },
      tree: { infinityScroll: { compute: () => { recomputes++; }, get recomputes() { return recomputes; } } },
    };
  };
  const upperView = makePaneView("file-explorer", 55);
  const middleView = makePaneView("split-explorer-middle", 88);
  const views = [upperView, middleView];

  plugin.app = {
    vault: {
      getMarkdownFiles: () => allFiles,
      getAbstractFileByPath: (p) => allFiles.find((f) => f.path === p) ?? null,
    },
    metadataCache: { getFileCache: (f) => ({ frontmatter: fmMap.get(f) ?? null }) },
    workspace: {
      on: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
        return { ev, fn };
      },
      trigger: (ev, ...args) => { for (const fn of listeners.get(ev) ?? []) fn(...args); },
      getActiveFile: () => middleFile,
      openLinkText: () => Promise.resolve(),
    },
    plugins: { getPlugin: (id) => (id === "orbit-identity" ? { api: { getActor: () => "bob", reviews: reviewsApi } } : null) },
  };
  plugin.settings = { layout: "panes", newestFirst: true, switcher: "default", language: "en" };
  plugin.classifier = { generation: 1 };
  plugin.login = "bob";
  plugin.splitOff = false;
  plugin.explorerViews = () => views;
  plugin.paneOf = (v) => (v === middleView ? "middle" : "upper");
  plugin.viewSection = () => "human";
  plugin.paneTops = (pane) => new Set(pane === "middle" ? ["产品与研发"] : ["公司", "团队", "知识与指南"]);
  plugin.addCommand = (cmd) => commands.set(cmd.id, cmd);
  plugin.registerEvent = () => {};
  plugin.register = () => {};
  plugin.refresh = () => {};
  plugin.paintRow = () => {};
  plugin.redrawSettings = () => {};

  plugin.suite.registerCommands();
  plugin.suite.attachEvents();
  plugin.loadReviews();

  assert.equal(plugin.reviewable(upperView), true);
  assert.deepEqual(plugin.reviewPages("upper").map((p) => p.file.path), ["公司/计划.md", "RootReview.md"]);
  assert.deepEqual(plugin.reviewPages("middle").map((p) => p.file.path), ["产品与研发/设计.md"]);
  assert.equal(plugin.reviewCount(upperView), 2);
  assert.equal(plugin.reviewCount(middleView), 1);

  plugin.setReview(middleView, true);
  assert.equal(plugin.modes.middle.review, true);
  assert.equal(plugin.reviewLists.has(middleView), true);
  assert.equal(plugin.containerOf(middleView).hasClass("split-explorer-reviewing"), true);
  const chip = plugin.reviewLists.get(middleView).el.querySelector(".split-explorer-review-chip");
  assert.ok(chip);
  assert.equal(chip.getAttribute("data-tone"), "gray");

  waitingMiddleSecond = true;
  plugin.app.workspace.trigger("orbit-reviews:changed");
  assert.equal(plugin.reviewCount(middleView), 2);
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 2);

  plugin.setReview(middleView, false);
  assert.equal(plugin.modes.middle.review, false);
  assert.equal(plugin.reviewLists.has(middleView), false);
  assert.equal(plugin.containerOf(middleView).hasClass("split-explorer-reviewing"), false);
  assert.equal(middleView.navFileContainerEl.scrollTop, 88);
  assert.equal(middleView.tree.infinityScroll.recomputes, 1);

  assert.equal(commands.has("show-review"), true);
  assert.equal(commands.has("show-review-pages"), false);
  plugin.lastPane = "middle";
  assert.equal(commands.get("show-review").checkCallback(false), true);
  assert.equal(plugin.modes.middle.review, true);
  plugin.suite.onUnload();
  assert.equal(plugin.reviewLists.size, 0);
});

test("split-explorer E2E parity: createRefusal strings, owner tooltips inheritance/clearing, and noteReview plugin.markReview hook", async () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const handlers = new Map();
  const tree = vault([
    "Guides/readme.md",
    "产品与研发/示例项目/设计/接口.md",
    "产品与研发/批量.md",
  ]);
  const root = tree.root;
  const guides = tree.get("Guides");
  const parentFolder = tree.get("产品与研发");
  const reviewFile = tree.get("产品与研发/批量.md");

  let rules = {
    "产品与研发/": { owners: ["maint"], editors: ["*"], duty: "示例职责" },
    "产品与研发/示例项目/设计/": { owners: ["bob"], editors: ["*"] },
  };
  let fm = { origin: "agent", status: "review", orbit_reviewers: ["bob"] };
  const access = {
    rules: () => rules,
    effective(targetPath) {
      const clean = String(targetPath).replace(/\/$/, "");
      if (clean === "产品与研发/示例项目") {
        return rules["产品与研发/"]
          ? { owners: ["maint"], duty: "示例职责", sources: { owners: ["产品与研发/"] } }
          : { owners: [], duty: "", sources: { owners: [] } };
      }
      if (clean === "产品与研发/示例项目/设计") {
        return rules["产品与研发/示例项目/设计/"]
          ? { owners: ["maint", "bob"], duty: "示例职责", sources: { owners: ["产品与研发/", "产品与研发/示例项目/设计/"] } }
          : { owners: [], duty: "", sources: { owners: [] } };
      }
      return { owners: [], duty: "", sources: { owners: [] } };
    },
    can(action, targetPath) {
      if (targetPath === "Guides") return { ok: false, enforced: true, reason: "protected", owners: ["maint"] };
      if (targetPath === "产品与研发") return { ok: false, enforced: true, reason: "folder", owners: ["alice", "bob"] };
      return { ok: true };
    },
  };

  let lang = "zh";
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      adapter: { exists: async () => false },
      getRoot: () => root,
      getAbstractFileByPath: (p) => (p === "" ? root : tree.get(p) ?? null),
      getMarkdownFiles: () => [reviewFile],
    },
    metadataCache: { getFileCache: () => ({ frontmatter: fm }) },
    workspace: {
      on: (name, cb) => {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name).push(cb);
        return { name, cb };
      },
      trigger: (name, ...args) => { for (const cb of handlers.get(name) ?? []) cb(...args); },
      getLeavesOfType: () => [],
    },
    plugins: {
      getPlugin: (id) => (id === "orbit-identity"
        ? { api: { getActor: () => "bob", preferences: () => ({ language: lang }), access, reviews: { get: () => ({ state: "pending", waiting: true, round: 1 }) } } }
        : null),
    },
  };
  plugin.settings = plugin.sanitize({ layout: "panes" });
  plugin.applyLanguage();
  plugin.registerEvent = () => {};
  plugin.register = () => {};
  plugin.refresh = () => {};
  plugin.paintRow = () => {};
  plugin.redrawSettings = () => {};
  plugin.suite.configReady = true;
  plugin.suite.policy.maintainers = ["maint"];
  plugin.suite.attachEvents();

  assert.equal(plugin.createRefusal("folder", root, "human", { quiet: true }), "top");
  assert.equal(plugin.createRefusal("file", guides, "agent", { quiet: true }), "protected");
  assert.equal(plugin.createRefusal("file", parentFolder, "human", { quiet: true }), "access:alice,bob");
  assert.match(plugin.refusalText("access:alice,bob"), /alice, bob/);

  const makeRow = (folderPath) => {
    const attrs = new Map();
    return {
      dataset: { path: folderPath },
      attrs,
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k) ?? null,
      removeAttribute: (k) => attrs.delete(k),
    };
  };
  const inheritedRow = makeRow("产品与研发/示例项目");
  const ownRow = makeRow("产品与研发/示例项目/设计");
  plugin.suite.paintRowMeta(inheritedRow);
  plugin.suite.paintRowMeta(ownRow);
  assert.equal(inheritedRow.dataset.orbitOwnersTip, "负责人：@maint（继承自 产品与研发） · 示例职责");
  assert.equal(ownRow.dataset.orbitOwnersTip, "负责人：@bob；@maint（继承自 产品与研发） · 示例职责");

  inheritedRow.setAttribute("aria-label", inheritedRow.dataset.orbitOwnersTip);
  rules = {};
  plugin.app.workspace.trigger("orbit-access:changed");
  plugin.suite.paintRowMeta(inheritedRow);
  assert.equal(inheritedRow.dataset.orbitOwnersTip, "");
  assert.equal(inheritedRow.getAttribute("aria-label"), null);

  plugin.loadReviews();
  let markCalls = 0;
  plugin.markReview = () => { markCalls += 1; };
  plugin.noteReview(reviewFile);
  assert.equal(markCalls, 0);
  fm = { origin: "agent", status: "review", orbit_reviewers: ["bob"], orbit_review: "pending" };
  plugin.noteReview(reviewFile);
  assert.equal(markCalls, 1);

  lang = "en";
  plugin.applyLanguage();
  plugin.suite.onUnload();
});

test("split-explorer folder context menu opens exact bound project via orbit-projects api.projectOf/open", () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);
  const tree = vault([
    "产品与研发/示例项目/设计/接口.md",
  ]);
  const projectFolder = tree.get("产品与研发/示例项目");
  const nestedFolder = tree.get("产品与研发/示例项目/设计");

  const opened = [];
  const projectsApi = {
    version: 1,
    projectOf: (folderPath) => {
      if (String(folderPath).startsWith("产品与研发/示例项目")) {
        return { id: "demo", name: "示例项目", folder: "产品与研发/示例项目" };
      }
      return null;
    },
    open: (opts) => { opened.push(opts); },
  };

  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      adapter: { exists: async () => false },
      getRoot: () => tree.root,
      getAbstractFileByPath: (p) => tree.get(p) ?? null,
    },
    plugins: {
      getPlugin: (id) => (id === "orbit-projects" ? { api: projectsApi } : null),
    },
  };
  plugin.settings = plugin.sanitize({ layout: "panes" });
  plugin.applyLanguage();

  const collectMenu = (target) => {
    const items = [];
    const menu = {
      addItem(fn) {
        let onClick = null;
        let title = "";
        const entry = {
          setSection: () => entry,
          setTitle: (val) => { title = val; return entry; },
          setIcon: () => entry,
          onClick: (cb) => { onClick = cb; return entry; },
        };
        fn(entry);
        items.push({ title, onClick });
        return menu;
      },
    };
    plugin.suite.policy.addSingleItemMenus(menu, target, (x) => x);
    return items;
  };

  const exactItems = collectMenu(projectFolder);
  const projectEntry = exactItems.find((item) => item.title === "打开项目工作区");
  assert.ok(projectEntry, "Exact bound folder menu should include 打开项目工作区");
  projectEntry.onClick();
  assert.deepEqual(opened, [{ project: "demo" }]);

  const nestedItems = collectMenu(nestedFolder);
  assert.equal(nestedItems.some((item) => item.title === "打开项目工作区"), false, "Nested subfolder inside project should not show 打开项目工作区");
});

function makeRichEl(tag = "div", initialClasses = []) {
  const classList = makeClassList(initialClasses);
  const listeners = new Map();
  const children = [];
  const dataset = {};
  const attrs = {};
  const styleProps = new Map();
  const matchesSimple = (node, sel) => {
    const s = sel.trim();
    if (!s) return false;
    if (s.startsWith(".")) return node.hasClass(s.slice(1));
    if (s.startsWith("[data-action=")) return node.dataset.action === s.match(/"([^"]+)"/)?.[1];
    if (s === "[contenteditable]") return node.getAttribute("contenteditable") !== null;
    return node.tagName.toLowerCase() === s.toLowerCase();
  };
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
    scrollWidth: 0,
    clientWidth: 0,
    scrollLeft: 0,
    offsetLeft: 0,
    offsetWidth: 0,
    rect: null,
    scrollIntoViewCalls: [],
    scrollByCalls: [],
    style: {
      setProperty: (k, v) => styleProps.set(k, v),
      getPropertyValue: (k) => styleProps.get(k) ?? "",
      removeProperty: (k) => styleProps.delete(k),
    },
    addClass: (...c) => classList.add(...c),
    removeClass: (...c) => classList.remove(...c),
    hasClass: (c) => classList.contains(c),
    toggleClass: (c, f) => classList.toggle(c, f),
    setText: (txt) => { el.textContent = txt; },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => attrs[k] ?? null,
    addEventListener: (ev, fn, opts) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
      listeners.get(ev).push({ fn, capture, passive: Boolean(opts?.passive) });
    },
    dispatchEvent: (ev) => el.dispatchDOMEvent(ev),
    dispatchDOMEvent: (raw) => {
      const ev = {
        ...raw,
        target: raw.target ?? el,
        defaultPrevented: Boolean(raw.defaultPrevented),
        propagationStopped: false,
        preventDefault: raw.preventDefault ?? (() => { ev.defaultPrevented = true; }),
        stopPropagation: raw.stopPropagation ?? (() => { ev.propagationStopped = true; }),
      };
      const chain = [];
      let cur = el;
      while (cur) { chain.unshift(cur); cur = cur.parentElement; }
      for (const node of chain) {
        if (ev.propagationStopped) break;
        for (const entry of node._listeners?.get(ev.type) ?? []) {
          if (entry.capture) entry.fn(ev);
        }
      }
      for (let i = chain.length - 1; i >= 0; i -= 1) {
        if (ev.propagationStopped) break;
        for (const entry of chain[i]._listeners?.get(ev.type) ?? []) {
          if (!entry.capture) entry.fn(ev);
        }
      }
      return !ev.defaultPrevented;
    },
    _listeners: listeners,
    createDiv: (opts = {}) => {
      const child = makeRichEl("div", opts.cls ? opts.cls.split(/\s+/) : []);
      if (opts.text) child.textContent = opts.text;
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
      el.appendChild(child);
      return child;
    },
    createSpan: (opts = {}) => {
      const child = makeRichEl("span", opts.cls ? opts.cls.split(/\s+/) : []);
      if (opts.text) child.textContent = opts.text;
      el.appendChild(child);
      return child;
    },
    createEl: (t, opts = {}) => {
      const child = makeRichEl(t, opts.cls ? opts.cls.split(/\s+/) : []);
      if (opts.text) child.textContent = opts.text;
      if (opts.attr) for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, v);
      el.appendChild(child);
      return child;
    },
    appendChild: (child) => {
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = el;
      child.previousElementSibling = children.at(-1) ?? null;
      if (children.length) children[children.length - 1].nextSibling = child;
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
    closest: (sel) => {
      const parts = sel.split(",");
      let cur = el;
      while (cur) {
        if (parts.some((p) => matchesSimple(cur, p))) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector: (sel) => {
      const direct = sel.startsWith(":scope");
      const clean = sel.replace(/^:scope\s*>\s*/, "");
      for (const c of children) {
        if (matchesSimple(c, clean)) return c;
        if (!direct) {
          const deep = c.querySelector(sel);
          if (deep) return deep;
        }
      }
      return null;
    },
    querySelectorAll: (sel) => {
      const direct = sel.startsWith(":scope");
      const clean = sel.replace(/^:scope\s*>\s*/, "");
      const out = [];
      for (const c of children) {
        if (matchesSimple(c, clean)) out.push(c);
        if (!direct) out.push(...c.querySelectorAll(sel));
      }
      return out;
    },
    scrollBy: (opts = {}) => {
      el.scrollByCalls.push(opts);
      const max = Math.max(0, el.scrollWidth - el.clientWidth);
      el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + (opts.left ?? 0)));
    },
    scrollIntoView: (opts = {}) => { el.scrollIntoViewCalls.push(opts); },
    focus: () => { el.focused = true; },
    getBoundingClientRect: () => {
      if (el.rect) return { ...el.rect };
      const left = el.offsetLeft - (el.parentElement?.scrollLeft ?? 0);
      const width = el.offsetWidth || el.clientWidth;
      return { left, right: left + width, width, top: 0, bottom: 32, height: 32 };
    },
  };
  return el;
}

let liveCoreCache = null;
function loadLiveCoreModules() {
  if (liveCoreCache) return liveCoreCache;
  class TAbstractFile {}
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {
    isRoot() { return this.path === "/"; }
  }
  const menuCfg = { withSubmenu: true, shownMenus: [] };
  class MockMenu {
    constructor() { this.entries = []; }
    addSeparator() { this.entries.push({ separator: true }); }
    addItem(fn) {
      const entry = {
        separator: false,
        title: null,
        icon: null,
        section: null,
        checked: null,
        onClickFn: null,
        splitExplorerOwn: false,
        submenu: null,
        setTitle(v) { entry.title = v; return entry; },
        setIcon(v) { entry.icon = v; return entry; },
        setSection(v) { entry.section = v; return entry; },
        setChecked(v) { entry.checked = v; return entry; },
        onClick(cb) { entry.onClickFn = cb; return entry; },
      };
      if (menuCfg.withSubmenu) {
        entry.setSubmenu = () => {
          entry.submenu = new MockMenu();
          return entry.submenu;
        };
      }
      this.entries.push(entry);
      fn(entry);
      return this;
    }
    showAtMouseEvent(event) {
      menuCfg.shownMenus.push({ menu: this, event });
    }
  }
  const obsidianStub = {
    AbstractInputSuggest: class {},
    FileSystemAdapter: class {},
    FuzzySuggestModal: class {},
    ItemView: class {},
    Menu: MockMenu,
    Modal: class {},
    Notice: class {},
    Plugin: class {
      constructor(app, manifest) { this.app = app; this.manifest = manifest; }
      register() {}
      registerEvent() {}
      registerDomEvent(el, ev, fn, opts) { el.addEventListener?.(ev, fn, opts); }
      addCommand() {}
      addSettingTab() {}
      async loadData() { return {}; }
      async saveData() {}
    },
    PluginSettingTab: class {},
    Setting: class {},
    SettingGroup: class {},
    TAbstractFile,
    TFile,
    TFolder,
    debounce: (fn) => fn,
    moment: { locale: () => "en" },
    normalizePath: (p) => p,
    setIcon: (el, name) => {
      if (el?.dataset) el.dataset.icon = name;
      if (typeof el?.createEl === "function" && !el.querySelector?.(".svg-stub")) {
        el.createEl("svg", { cls: "svg-stub" });
      }
    },
    setTooltip: (el, tip) => { if (el?.dataset) el.dataset.tooltip = tip; },
  };
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === "obsidian") return obsidianStub;
    return origLoad.apply(this, arguments);
  };
  try {
    const corePrefix = coreSrcDir + path.sep;
    for (const id of Object.keys(require.cache)) {
      if (id.startsWith(corePrefix)) delete require.cache[id];
    }
    const { SplitExplorerCorePlugin } = require("../../orbit-core/split-explorer/explorer-core.js");
    const stringsCore = require("../../orbit-core/split-explorer/strings-core.js");
    const constants = require("../../orbit-core/split-explorer/constants.js");
    liveCoreCache = {
      SplitExplorerCorePlugin,
      ...stringsCore,
      ...constants,
      TFile,
      TFolder,
      menuCfg,
      MockMenu,
      makeVault: (paths) => {
        const root = Object.assign(new TFolder(), { path: "/", name: "", children: [], parent: null });
        const items = new Map([["/", root]]);
        const add = (p, isFolder) => {
          if (items.has(p)) return items.get(p);
          const slash = p.lastIndexOf("/");
          const parent = slash < 0 ? root : add(p.slice(0, slash), true);
          const name = p.slice(slash + 1);
          const item = isFolder
            ? Object.assign(new TFolder(), { path: p, name, children: [], parent })
            : Object.assign(new TFile(), { path: p, name, parent, extension: name.includes(".") ? name.split(".").pop() : "" });
          parent.children.push(item);
          items.set(p, item);
          return item;
        };
        for (const p of paths) add(p.replace(/\/$/, ""), p.endsWith("/"));
        return { root, get: (p) => items.get(p) };
      },
    };
    return liveCoreCache;
  } finally {
    Module._load = origLoad;
  }
}

test("Live strings-core keeps EN/ZH parity and Personal purity for switcher nav and pane menus", () => {
  const { STRINGS } = loadLiveCoreModules();
  const keys = [
    "switcherPrev",
    "switcherNext",
    "switcherPrevFolders",
    "switcherHiddenFolders",
    "showAllPane",
    "paneOptions",
  ];
  for (const key of keys) {
    assert.ok(STRINGS.en[key], `missing en string: ${key}`);
    assert.ok(STRINGS.zh[key], `missing zh string: ${key}`);
    assert.equal(typeof STRINGS.en[key], typeof STRINGS.zh[key], `type mismatch for ${key}`);
  }
  assert.match(STRINGS.en.switcherPrevFolders(["Alpha", "Beta"]), /Alpha.*Beta/);
  assert.match(STRINGS.zh.switcherPrevFolders(["甲", "乙"]), /甲.*乙/);
  assert.match(STRINGS.en.switcherHiddenFolders(["Gamma", "Delta"]), /Gamma.*Delta/);
  assert.match(STRINGS.zh.switcherHiddenFolders(["丙", "丁"]), /丙.*丁/);
});

test("paintRow omits more-horizontal button, handles horizontal switcher overflow/wheel/nav, and disconnects observers cleanly", () => {
  const { SplitExplorerCorePlugin, makeVault } = loadLiveCoreModules();
  const folderList = ["Alpha/", "Beta/", "Gamma/", "Delta/", "Epsilon/"];
  const v = makeVault(folderList);
  const observers = [];
  const origObserver = globalThis.ResizeObserver;
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  globalThis.window = { clearTimeout };
  globalThis.document = {};
  globalThis.ResizeObserver = class {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(target) { this.targets.push(target); }
    disconnect() { this.disconnected = true; }
  };

  try {
    const upperContainer = makeRichEl("div");
    const upperList = upperContainer.createDiv({ cls: "nav-files-container" });
    const upperView = {
      navFileContainerEl: upperList,
      containerEl: upperContainer,
      tree: { filter: "" },
      getSortedFolderItems: () => [],
      requestSort: () => {},
      onFileOpen: () => {},
    };
    const agentContainer = makeRichEl("div");
    const agentList = agentContainer.createDiv({ cls: "nav-files-container" });
    const agentView = {
      navFileContainerEl: agentList,
      containerEl: agentContainer,
      tree: { filter: "" },
      getSortedFolderItems: () => [],
      requestSort: () => {},
    };

    const plugin = new SplitExplorerCorePlugin(
      {
        vault: { getRoot: () => v.root, getAbstractFileByPath: (p) => v.get(p) ?? null },
        workspace: { getLeavesOfType: () => [{ view: upperView }, { view: agentView }], getActiveFile: () => null },
        saveLocalStorage: () => {},
      },
      { id: "split-explorer" },
    );
    plugin.classifier = { generation: 1, invalidate: () => {}, shows: () => true, visible: () => true, sectionOf: () => "human" };
    plugin.settings = plugin.sanitize({
      layout: "panes",
      switcher: "Alpha\nBeta\nGamma\nDelta\nEpsilon",
    });
    plugin.splitActive = true;
    plugin.agentViews = new WeakSet([agentView]);

    plugin.paintRow(upperView);
    plugin.paintRow(agentView);

    const upperRow = upperContainer.querySelector(".split-explorer-row");
    const agentRow = agentContainer.querySelector(".split-explorer-row");
    assert.ok(upperRow && agentRow, "both panes must render split-explorer-row");

    const actions = upperRow.querySelector(".split-explorer-actions");
    assert.equal(actions.querySelector('[data-action="more"]'), null, "more-horizontal button must be removed");
    assert.equal(
      actions.querySelectorAll(".split-explorer-action").some((b) => b.dataset.icon === "more-horizontal"),
      false,
      "no action button should render more-horizontal icon",
    );
    assert.ok(actions.querySelector('[data-action="new"]'), "new button remains");
    assert.equal(actions.querySelector('[data-action="filter"]'), null, "filter button must be removed");

    const wrap = upperRow.querySelector(".split-explorer-switcher-wrap");
    const switcher = wrap.querySelector(".split-explorer-switcher");
    assert.equal(switcher.getAttribute("role"), "toolbar");
    const navs = wrap.querySelectorAll(".split-explorer-switcher-nav");
    const prevBtn = navs.find((el) => el.hasClass("is-prev"));
    const nextBtn = navs.find((el) => el.hasClass("is-next"));
    assert.ok(prevBtn && nextBtn, "human pane switcher must include prev and next nav buttons");
    assert.ok(prevBtn.hasClass("is-hidden") && nextBtn.hasClass("is-hidden"), "nav buttons hidden when no overflow");
    assert.equal(agentRow.querySelectorAll(".split-explorer-switcher-nav").length, 0, "agent pane must omit nav buttons");
    assert.ok(agentRow.querySelector(".split-explorer-pane-mark"), "agent pane retains fold toggle mark");

    const switches = switcher.querySelectorAll(".split-explorer-switch");
    assert.equal(switches.length, 5);
    switches.forEach((sw, i) => {
      sw.offsetLeft = i * 32;
      sw.offsetWidth = 28;
    });
    switcher.clientWidth = 60;
    switcher.scrollWidth = 160;
    switcher.scrollLeft = 0;

    plugin.syncSwitcherOverflow(upperView);
    assert.equal(switcher.hasClass("has-overflow-left"), false);
    assert.equal(switcher.hasClass("has-overflow-right"), true);
    assert.equal(prevBtn.hasClass("is-hidden"), true);
    assert.equal(nextBtn.hasClass("is-hidden"), false);
    assert.equal(nextBtn.getAttribute("aria-hidden"), "false");
    assert.equal(nextBtn.dataset.count, "+3");
    assert.equal(nextBtn.dataset.tooltip, "More folders: Gamma, Delta, Epsilon");

    const wheelPrevented = !switcher.dispatchEvent({ type: "wheel", deltaY: 33, deltaX: 0 });
    assert.equal(wheelPrevented, true, "vertical wheel on overflowing switcher must preventDefault");
    assert.equal(switcher.scrollLeft, 33, "vertical wheel scrolls switcher horizontally");
    assert.equal(switcher.hasClass("has-overflow-left"), true);
    assert.equal(switcher.hasClass("has-overflow-right"), true);
    assert.equal(prevBtn.hasClass("is-hidden"), false);
    assert.equal(prevBtn.dataset.tooltip, "Previous folders: Alpha");
    assert.equal(nextBtn.dataset.count, "+2");
    assert.equal(nextBtn.dataset.tooltip, "More folders: Delta, Epsilon");

    nextBtn.dispatchEvent({ type: "click" });
    assert.deepEqual(switcher.scrollByCalls.at(-1), { left: 84, behavior: "smooth" });
    assert.equal(switcher.scrollLeft, 100);
    assert.equal(nextBtn.hasClass("is-hidden"), true);
    assert.equal(nextBtn.dataset.count, "");

    prevBtn.dispatchEvent({ type: "keydown", key: "Enter" });
    assert.deepEqual(switcher.scrollByCalls.at(-1), { left: -84, behavior: "smooth" });
    assert.equal(switcher.scrollLeft, 16);

    const prevCalls = switches.map((s) => s.scrollIntoViewCalls.length);
    assert.deepEqual(prevCalls, [1, 0, 0, 0, 0], "initial active scope scrolls into view once");
    plugin.paintRow(upperView);
    assert.deepEqual(switches.map((s) => s.scrollIntoViewCalls.length), [1, 0, 0, 0, 0], "unchanged scope must not repeat scrollIntoView");
    plugin.scopes.upper = "Epsilon";
    plugin.paintRow(upperView);
    assert.equal(switches[4].scrollIntoViewCalls.length, 1, "scope change scrolls newly active switch into view");
    assert.deepEqual(switches[4].scrollIntoViewCalls[0], { block: "nearest", inline: "nearest" });

    assert.equal(observers.length, 2, "each rendered row attaches a ResizeObserver");
    plugin.unwatchRowResize(upperView);
    assert.equal(observers[0].disconnected, true, "unwatchRowResize disconnects observer");
    plugin.paintRow(upperView);
    assert.equal(observers.length, 3, "paintRow re-attaches ResizeObserver even when row.dataset.key did not change");
    plugin.removeRow(upperView);
    assert.equal(observers[2].disconnected, true, "removeRow disconnects upper pane ResizeObserver");
    assert.equal(observers[1].disconnected, false, "other pane ResizeObserver stays active");
    plugin.paintRow(upperView);
    assert.equal(observers.length, 4);
    plugin.onunload();
    assert.equal(observers[1].disconnected, true, "onunload disconnects agent ResizeObserver");
    assert.equal(observers[3].disconnected, true, "onunload disconnects rebuilt upper ResizeObserver");
  } finally {
    globalThis.ResizeObserver = origObserver;
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
});

test("watchDrops routes pane contextmenu to moreMenu while addMenuItems provides Pane options submenu and fallback", () => {
  const { SplitExplorerCorePlugin, setLanguage, menuCfg, MockMenu, makeVault } = loadLiveCoreModules();
  const v = makeVault(["Alpha/", "Alpha/note.md", "Beta/"]);
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  globalThis.window = { clearTimeout };
  globalThis.document = {};

  try {
    setLanguage("en");
    const upperContainer = makeRichEl("div");
    const upperList = upperContainer.createDiv({ cls: "nav-files-container" });
    const treeItem = upperList.createDiv({ cls: "tree-item" });
    const folderTitle = treeItem.createDiv({ cls: "tree-item-self nav-folder-title" });
    folderTitle.dataset.path = "Alpha";
    const reviewList = upperContainer.createDiv({ cls: "split-explorer-review-list" });
    const reviewRow = reviewList.createDiv({ cls: "tree-item-self split-explorer-review-row" });

    let sortChangedTo = null;
    let autoRevealed = 0;
    const createdCalls = [];
    const upperView = {
      navFileContainerEl: upperList,
      containerEl: upperContainer,
      tree: { filter: "", setCollapseAll: () => {} },
      sortOrder: "alphabetical",
      autoRevealFile: false,
      setSortOrder: (order) => { sortChangedTo = order; },
      onToggleAutoReveal: () => { autoRevealed += 1; },
      onCreateNewNoteClick: () => createdCalls.push("note"),
      onCreateNewFolderClick: () => createdCalls.push("folder"),
      getSortedFolderItems: () => [],
      requestSort: () => {},
      onFileOpen: () => {},
    };
    const otherView = {
      navFileContainerEl: makeRichEl("div"),
      getSortedFolderItems: () => [],
      requestSort: () => {},
    };

    const plugin = new SplitExplorerCorePlugin(
      {
        vault: { getRoot: () => v.root, getAbstractFileByPath: (p) => v.get(p) ?? null },
        workspace: {
          getLeavesOfType: () => [{ view: upperView }, { view: otherView }],
          activeLeaf: { view: otherView },
          getActiveFile: () => null,
        },
        saveLocalStorage: () => {},
      },
      { id: "split-explorer" },
    );
    plugin.classifier = {
      generation: 1,
      shows: () => true,
      visible: () => true,
      sectionOf: () => "human",
      revealSection: () => "human",
      kindOf: () => null,
      masksOf: () => ({}),
    };
    plugin.settings = plugin.sanitize({
      layout: "panes",
      switcher: "Alpha\nBeta",
    });
    plugin.splitActive = true;

    plugin.paintRow(upperView);
    plugin.watchDrops(upperView);

    const upperRow = upperContainer.querySelector(".split-explorer-row");
    const newBtn = upperRow.querySelector('[data-action="new"]');
    const filterInput = upperRow.createEl("input");

    menuCfg.shownMenus.length = 0;
    upperRow.dispatchEvent({ type: "contextmenu" });
    assert.equal(menuCfg.shownMenus.length, 1, "right-clicking pane row must show moreMenu");
    const rowMenuTitles = menuCfg.shownMenus[0].menu.entries.filter((e) => !e.separator).map((e) => e.title);
    assert.ok(rowMenuTitles.includes("New note"));
    assert.ok(rowMenuTitles.includes("New folder"));
    assert.ok(rowMenuTitles.includes("Show all in this pane"));
    assert.ok(rowMenuTitles.includes("Alpha"));
    assert.ok(rowMenuTitles.includes("Beta"));
    assert.ok(rowMenuTitles.includes("Collapse all"));
    assert.ok(rowMenuTitles.includes("Expand all"));
    assert.ok(rowMenuTitles.includes("Auto-reveal current file"));
    const sortAlpha = menuCfg.shownMenus[0].menu.entries.find((e) => e.title === "File name (Z to A)");
    assert.ok(sortAlpha, "moreMenu must include sort orders");
    sortAlpha.onClickFn();
    assert.equal(sortChangedTo, "alphabeticalReverse");
    menuCfg.shownMenus[0].menu.entries.find((e) => e.title === "Auto-reveal current file").onClickFn();
    assert.equal(autoRevealed, 1);

    menuCfg.shownMenus.length = 0;
    newBtn.dispatchEvent({ type: "contextmenu" });
    assert.equal(menuCfg.shownMenus.length, 1);
    assert.deepEqual(
      menuCfg.shownMenus[0].menu.entries.map((e) => e.title),
      ["New note", "New folder"],
    );

    menuCfg.shownMenus.length = 0;
    const navNextBtn = upperRow.querySelectorAll(".split-explorer-switcher-nav").find((el) => el.hasClass("is-next"));
    upperList.dispatchEvent({ type: "contextmenu" });
    reviewList.dispatchEvent({ type: "contextmenu" });
    navNextBtn.dispatchEvent({ type: "contextmenu" });
    assert.equal(menuCfg.shownMenus.length, 3, "empty pane areas and nav buttons must open moreMenu");

    menuCfg.shownMenus.length = 0;
    folderTitle.dispatchEvent({ type: "contextmenu" });
    reviewRow.dispatchEvent({ type: "contextmenu" });
    filterInput.dispatchEvent({ type: "contextmenu" });
    upperRow.dispatchEvent({ type: "contextmenu", defaultPrevented: true });
    assert.equal(menuCfg.shownMenus.length, 0, "tree rows, review rows, inputs, and defaultPrevented events must not open moreMenu");

    folderTitle.dispatchEvent({ type: "contextmenu" });
    assert.equal(plugin.contextView, upperView);
    menuCfg.withSubmenu = true;
    const fileMenu = new MockMenu();
    plugin.addMenuItems(fileMenu, [v.get("Alpha/note.md")], "file-explorer-context-menu");
    const paneOpt = fileMenu.entries.find((e) => e.title === "Pane options");
    assert.ok(paneOpt && paneOpt.submenu, "file-explorer-context-menu must add Pane options submenu");
    assert.equal(paneOpt.icon, "sliders-horizontal");
    assert.equal(paneOpt.section, "pane-view");
    assert.equal(paneOpt.splitExplorerOwn, true);
    const subTitles = paneOpt.submenu.entries.filter((e) => !e.separator).map((e) => e.title);
    assert.equal(subTitles.includes("New note"), false, "Pane options submenu omits New note/folder");
    assert.ok(subTitles.includes("Show all in this pane"));
    assert.ok(subTitles.includes("Alpha") && subTitles.includes("Beta"));
    const showAllItem = paneOpt.submenu.entries.find((e) => e.title === "Show all in this pane");
    showAllItem.onClickFn();
    assert.equal(plugin.scopes.upper, "", "Pane options Show all targets contextView (upperView), not activeLeaf");

    menuCfg.withSubmenu = false;
    const fallbackMenu = new MockMenu();
    plugin.addMenuItems(fallbackMenu, [v.get("Alpha/note.md")], "file-explorer-context-menu");
    const paneViewItems = fallbackMenu.entries.filter((e) => e.section === "pane-view");
    assert.ok(paneViewItems.some((e) => e.title === "Show all in this pane") && paneViewItems.every((e) => e.splitExplorerOwn),
      "fallback must inline pane-view entries marked splitExplorerOwn");

    const tabMenu = new MockMenu();
    plugin.addMenuItems(tabMenu, [v.get("Alpha/note.md")], "tab-header");
    assert.equal(tabMenu.entries.some((e) => e.title === "Pane options" || e.section === "pane-view"), false);

    plugin.onunload();
    assert.equal(plugin.contextView, null, "onunload clears pending contextView");
  } finally {
    menuCfg.withSubmenu = true;
    setLanguage("en");
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
});

test("DEV9-FIX-02: switcher folder right-click triggers file-menu (with orbit-projects/identity items, leaf arg, no moreMenu) and guardMenu preserves onHideCallback", () => {
  const { SplitExplorerCorePlugin, setLanguage, menuCfg, makeVault } = loadLiveCoreModules();
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"], { locale: "en" });
  const v = makeVault(["Alpha/", "Alpha/note.md", "Beta/"]);
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  globalThis.window = { clearTimeout };
  globalThis.document = {};

  try {
    setLanguage("en");
    const upperContainer = makeRichEl("div");
    const upperList = upperContainer.createDiv({ cls: "nav-files-container" });
    const upperLeaf = {};
    const upperView = {
      navFileContainerEl: upperList,
      containerEl: upperContainer,
      leaf: upperLeaf,
      tree: { filter: null, setCollapseAll: () => {} },
      sortOrder: "alphabetical",
      setSortOrder: () => {},
      getSortedFolderItems: () => [],
      requestSort: () => {},
      onFileOpen: () => {},
    };
    upperLeaf.view = upperView;

    const triggeredFileMenus = [];
    const plugin = new SplitExplorerCorePlugin(
      {
        vault: { getRoot: () => v.root, getAbstractFileByPath: (p) => v.get(p) ?? null },
        workspace: {
          getLeavesOfType: () => [upperLeaf],
          activeLeaf: null,
          getActiveFile: () => null,
          trigger: (ev, menu, item, source, leaf) => {
            if (ev === "file-menu") {
              triggeredFileMenus.push({ item, source, leaf });
              plugin.addMenuItems(menu, [item], source, leaf);
              menu.addItem((entry) => entry.setTitle("Bind repository to folder…"));
            }
          },
        },
        saveLocalStorage: () => {},
      },
      { id: "split-explorer" },
    );
    plugin.classifier = {
      generation: 1,
      shows: () => true,
      visible: () => true,
      sectionOf: () => "human",
      revealSection: () => "human",
      kindOf: () => null,
      masksOf: () => ({}),
    };
    plugin.settings = plugin.sanitize({ layout: "panes", switcher: "Alpha\nBeta" });
    plugin.splitActive = true;

    plugin.paintRow(upperView);
    plugin.watchDrops(upperView);

    const alphaSwitch = upperContainer.querySelectorAll(".split-explorer-switch").find((el) => el.dataset.scope === "Alpha");
    assert.ok(alphaSwitch, "Alpha switcher button exists");

    menuCfg.shownMenus.length = 0;
    alphaSwitch.dispatchEvent({ type: "contextmenu" });
    assert.equal(triggeredFileMenus.length, 1, "right-clicking switcher button must emit workspace file-menu");
    assert.equal(triggeredFileMenus[0].item, v.get("Alpha"));
    assert.equal(triggeredFileMenus[0].source, "file-explorer-context-menu");
    assert.equal(triggeredFileMenus[0].leaf, upperLeaf, "file-menu receives 4th leaf argument");
    assert.equal(menuCfg.shownMenus.length, 1, "must show folder context menu and NOT duplicate moreMenu");
    const titles = menuCfg.shownMenus[0].menu.entries.filter((e) => !e.separator).map((e) => e.title);
    assert.ok(titles.includes("Bind repository to folder…"), "external file-menu listeners (e.g. orbit-projects) populate switcher menu");
    assert.ok(titles.includes("Pane options"), "Pane options submenu included");
    assert.equal(titles.includes("Show all in this pane"), false, "did not show top-level moreMenu");

    const collabVault = vault(["Alpha/"]);
    const collabPlugin = new SplitExplorerPlugin();
    let hideCalled = 0;
    collabPlugin.app = {
      vault: { getRoot: () => collabVault.root, getAbstractFileByPath: (p) => collabVault.get(p) ?? null },
      plugins: {
        plugins: {
          "orbit-identity": {
            api: {
              getActor: () => "bob",
              access: {
                can: (action) => (action === "delete" ? { ok: false, enforced: true, reason: "protected" } : { ok: true }),
              },
            },
          },
          "orbit-projects": {
            api: {
              projectOf: (p) => (p === "Alpha/" || p === "Alpha" ? { project: "alpha-repo", folder: "Alpha/" } : null),
              open: () => {},
            },
          },
        },
      },
    };
    collabPlugin.settings = collabPlugin.sanitize({ language: "en" });
    const obsidianItem = (section, icon, title) => ({
      section,
      disabled: false,
      titleEl: { textContent: title },
      iconEl: { querySelector: (selector) => (selector === "svg" ? { classList: ["svg-icon", icon] } : null) },
      setDisabled(v) { this.disabled = Boolean(v); },
    });
    const deleteMenuItem = obsidianItem("danger", "lucide-trash-2", "Delete");
    const guardedMenu = {
      items: [deleteMenuItem, obsidianItem("danger", "lucide-edit-3", "Rename...")],
      onHideCallback: () => { hideCalled += 1; },
      addItem(fn) {
        const entry = {
          title: "",
          splitExplorerOwn: false,
          setSection: () => entry,
          setTitle: (val) => { entry.title = val; return entry; },
          setIcon: () => entry,
          onClick: () => entry,
        };
        fn(entry);
        this.items.push({ titleEl: { textContent: entry.title }, splitExplorerOwn: entry.splitExplorerOwn, setDisabled() {} });
        return this;
      },
    };
    collabPlugin.suite.policy.addSingleItemMenus(guardedMenu, collabVault.get("Alpha"), (x) => { x.splitExplorerOwn = true; return x; });
    collabPlugin.suite.policy.guardMenu(guardedMenu, [collabVault.get("Alpha")]);
    assert.equal(hideCalled, 0, "guardMenu must NOT fire menu.onHideCallback while menu is opening");
    assert.equal(deleteMenuItem.disabled, true, "Delete item disabled when delete is refused");
    assert.ok(guardedMenu.items.some((i) => i.titleEl.textContent.includes("project workspace") || i.titleEl.textContent.includes("项目工作区")),
      "orbit-projects fallback via app.plugins.plugins + trailing-slash normalization adds project workspace item");
  } finally {
    menuCfg.withSubmenu = true;
    setLanguage("en");
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
});

test("DEV9-FIX-03: orbit-reviews:changed with single-file path and orbit-collab:changed update reviewCount and open review list immediately", async () => {
  const { SplitExplorerPlugin, Classifier } = loadPlugin(["SplitExplorerPlugin", "Classifier"]);
  const v = vault(["产品与研发/设计.md", "产品与研发/AgentSpec.md"]);
  const designFile = v.get("产品与研发/设计.md");
  const agentFile = v.get("产品与研发/AgentSpec.md");
  const fmMap = new Map([
    [designFile, { origin: "agent", status: "review", orbit_reviewers: ["bob"] }],
    [agentFile, { workspace: "agent", origin: "agent", status: "review", orbit_reviewers: ["bob"] }],
  ]);

  let designWaiting = true;
  const listeners = new Map();
  const reviewsApi = {
    get: (path) => {
      if (path === "产品与研发/设计.md" && designWaiting) {
        return { state: "pending", round: 1, reviewers: ["bob"], authors: ["alice"], verdicts: {} };
      }
      if (path === "产品与研发/AgentSpec.md") {
        return { state: "pending", round: 1, reviewers: ["bob"], authors: ["alice"], verdicts: {} };
      }
      return null;
    },
  };

  const container = makeEl("div");
  const listEl = makeEl("div");
  container.appendChild(listEl);
  const middleView = {
    getViewType: () => "split-explorer-middle",
    navFileContainerEl: listEl,
    tree: { infinityScroll: { compute: () => {} } },
  };

  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      getRoot: () => v.root,
      getMarkdownFiles: () => [designFile, agentFile],
      getAbstractFileByPath: (p) => v.get(p) ?? null,
    },
    metadataCache: { getFileCache: (f) => ({ frontmatter: fmMap.get(f) ?? null }) },
    workspace: {
      on: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
        return { ev, fn };
      },
      trigger: (ev, ...args) => { for (const fn of listeners.get(ev) ?? []) fn(...args); },
      getActiveFile: () => designFile,
      openLinkText: () => Promise.resolve(),
    },
    plugins: { getPlugin: (id) => (id === "orbit-identity" ? { api: { getActor: () => "bob", reviews: reviewsApi } } : null) },
  };
  plugin.settings = plugin.sanitize({ layout: "panes", newestFirst: true, switcher: "公司\n\n产品与研发", language: "en" });
  plugin.classifier = new Classifier({
    readProperty: (f) => fmMap.get(f)?.workspace ?? null,
    isDisplayable: () => true,
  });
  plugin.login = "bob";
  plugin.splitOff = false;
  plugin.explorerViews = () => [middleView];
  plugin.paneOf = () => "middle";
  plugin.viewSection = () => "human";
  plugin.paneTops = (pane) => new Set(pane === "middle" ? ["产品与研发"] : ["公司"]);
  plugin.registerEvent = () => {};
  plugin.register = () => {};
  plugin.refresh = () => {};
  plugin.paintRow = () => {};
  plugin.redrawSettings = () => {};

  plugin.suite.attachEvents();
  plugin.loadReviews();

  assert.deepEqual(plugin.reviewPages("middle").map((p) => p.file.path).sort(), ["产品与研发/AgentSpec.md", "产品与研发/设计.md"]);
  assert.equal(plugin.reviewCount(middleView), 2);

  plugin.setReview(middleView, true);
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 2);

  designWaiting = false;
  plugin.app.workspace.trigger("orbit-reviews:changed", "产品与研发/设计.md");
  assert.equal(plugin.reviewCount(middleView), 1, "single-file orbit-reviews:changed immediately updates reviewCount");
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 1, "open review list refreshes immediately");

  designWaiting = true;
  plugin.app.workspace.trigger("orbit-collab:changed");
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(plugin.reviewCount(middleView), 2, "orbit-collab:changed re-syncs tracked reviewNotes");
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 2);

  plugin.suite.onUnload();
});

test("DEV9-FIX-04: moveRefusal resolves real Archive and folder destination paths, and dropOnFolderIcon handles Archive cleanly", () => {
  const { SplitExplorerPlugin, Classifier } = loadPlugin(["SplitExplorerPlugin", "Classifier"]);
  const v = vault(["Archive/", "产品与研发/", "产品与研发/Doc.md", "团队/"]);
  const doc = v.get("产品与研发/Doc.md");

  const canCalls = [];
  const plugin = new SplitExplorerPlugin();
  plugin.suite.configReady = true;
  plugin.app = {
    vault: {
      getRoot: () => v.root,
      getAbstractFileByPath: (p) => v.get(p) ?? null,
    },
    plugins: {
      getPlugin: (id) => (id === "orbit-identity"
        ? {
            api: {
              getActor: () => "bob",
              access: {
                can: (action, from, opts) => {
                  canCalls.push({ action, from, to: opts?.to });
                  return { ok: true };
                },
              },
            },
          }
        : null),
    },
  };
  plugin.settings = plugin.sanitize({ archive: "Archive", language: "en" });
  plugin.classifier = new Classifier({
    readProperty: () => null,
    isDisplayable: () => true,
  });
  plugin.classifier.setRules(["/Archive/"]);

  plugin.suite.policy.moveRefusal([doc], "", true, { quiet: true });
  assert.equal(canCalls.at(-1).to, "Archive/产品与研发/Doc.md");

  plugin.suite.policy.moveRefusal([doc], "团队", false, { quiet: true });
  assert.equal(canCalls.at(-1).to, "团队/Doc.md");

  plugin.splitActive = true;
  let droppedCall = null;
  plugin.dropItems = (items, targetPath, opts) => {
    droppedCall = { items, targetPath, opts };
  };
  const archiveLabel = plugin.dropOnFolderIcon([doc], "Archive", false);
  assert.match(String(archiveLabel), /Archive|归档/, "dropOnFolderIcon onto Archive returns Archive menu label");
  assert.ok(droppedCall, "dropOnFolderIcon invokes dropItems when over=false");
  assert.equal(droppedCall.targetPath, "Archive");
  assert.equal(droppedCall.opts.archive, true);
  assert.equal(droppedCall.opts.section, "agent");
});

test("DEV9-FIX-05: updateSplit disconnects detached pane ResizeObservers and prunes stale rows", () => {
  const { SplitExplorerCorePlugin, makeVault } = loadLiveCoreModules();
  const v = makeVault(["Alpha/", "Alpha/note.md"]);
  const origObserver = globalThis.ResizeObserver;
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor() {
      this.disconnected = false;
      observers.push(this);
    }
    observe() {}
    disconnect() { this.disconnected = true; }
  };
  globalThis.window = { clearTimeout };
  globalThis.document = {};

  try {
    const c1 = makeRichEl("div");
    const l1 = c1.createDiv({ cls: "nav-files-container" });
    const c2 = makeRichEl("div");
    const l2 = c2.createDiv({ cls: "nav-files-container" });
    const upperView = { navFileContainerEl: l1, containerEl: c1, getSortedFolderItems: () => [], sort: () => {}, requestSort: () => {}, onFileOpen: () => {} };
    const detachedView = { navFileContainerEl: l2, containerEl: c2, getSortedFolderItems: () => [], sort: () => {}, requestSort: () => {}, onFileOpen: () => {} };

    let activeLeaves = [{ view: upperView }, { view: detachedView }];
    const plugin = new SplitExplorerCorePlugin(
      {
        vault: { getRoot: () => v.root, getAbstractFileByPath: (p) => v.get(p) ?? null },
        workspace: {
          getLeavesOfType: (type) => (type === "file-explorer" ? activeLeaves : type === "split-explorer-agent" ? [{ view: {} }] : []),
          getActiveFile: () => null,
        },
        saveLocalStorage: () => {},
      },
      { id: "split-explorer" },
    );
    plugin.classifier = { generation: 1, invalidate: () => {}, shows: () => true, visible: () => true, sectionOf: () => "human" };
    plugin.settings = plugin.sanitize({ layout: "panes", switcher: "Alpha" });
    plugin.splitActive = true;
    plugin.repairPanes = () => {};

    plugin.paintRow(upperView);
    plugin.paintRow(detachedView);
    assert.equal(observers.length, 2);
    assert.equal(plugin.rowObservers.has(detachedView), true);
    assert.equal(plugin.rows.has(detachedView), true);

    activeLeaves = [{ view: upperView }];
    plugin.updateSplit();
    assert.equal(observers[1].disconnected, true, "detached view ResizeObserver disconnected on updateSplit");
    assert.equal(plugin.rowObservers.has(detachedView), false, "detached view removed from rowObservers");
    assert.equal(plugin.rows.has(detachedView), false, "detached view removed from rows");
    assert.equal(observers[0].disconnected, false, "live upperView ResizeObserver stays connected");
    plugin.onunload();
  } finally {
    globalThis.ResizeObserver = origObserver;
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
});

test("DEV9-PERF-01: Classifier, dateKey/newestFirst, getSortedFolderItems, and markKind caches invalidate accurately on rename, tag/frontmatter change, mode toggle, revealIn, and scope change", () => {
  const { SplitExplorerPlugin, Classifier, patchExplorerPrototype } = loadPlugin([
    "SplitExplorerPlugin",
    "Classifier",
    "patchExplorerPrototype",
  ]);
  const v = vault([
    "Alpha/",
    "Alpha/2026-01-01 Entry.md",
    "Alpha/2026-06-15 Entry.md",
    "Alpha/Log.md",
    "Beta/",
    "Beta/Guide.md",
  ]);
  for (const p of ["Alpha/2026-01-01 Entry.md", "Alpha/2026-06-15 Entry.md", "Alpha/Log.md", "Beta/Guide.md"]) {
    const f = v.get(p);
    f.basename = f.name.replace(/\.md$/, "");
  }
  const fm = new Map([[v.get("Alpha/Log.md"), { tags: ["orbit/log"] }]]);

  const makeViewItem = (file) => ({
    file,
    el: makeEl("div"),
  });
  const fileItems = {};
  for (const p of ["Alpha", "Alpha/2026-01-01 Entry.md", "Alpha/2026-06-15 Entry.md", "Alpha/Log.md", "Beta", "Beta/Guide.md"]) {
    fileItems[p] = makeViewItem(v.get(p));
  }

  let protoCalls = 0;
  class FakeExplorerView {
    constructor() {
      this.sortOrder = "alphabetical";
      this.navFileContainerEl = makeEl("div");
      this.tree = { filter: null };
      this.fileItems = fileItems;
    }
    getSortedFolderItems(folder) {
      protoCalls += 1;
      return folder.children.map((c) => this.fileItems[c.path]).filter(Boolean);
    }
    onFileOpen() {}
    revealActiveFile() {}
    revealInFolder() {}
    afterCreate() {}
    sort() {}
    requestSort() {}
  }

  const upperView = new FakeExplorerView();
  const agentView = new FakeExplorerView();
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: { getRoot: () => v.root, getAbstractFileByPath: (p) => v.get(p) ?? null, getConfig: () => true },
    metadataCache: { getFileCache: (f) => ({ frontmatter: fm.get(f) ?? null }) },
    workspace: { getLeavesOfType: () => [{ view: upperView }, { view: agentView }], getActiveFile: () => null },
    viewRegistry: { isExtensionRegistered: () => true },
    saveLocalStorage: () => {},
  };
  plugin.settings = plugin.sanitize({ layout: "panes", newestFirst: true, switcher: "Alpha\nBeta" });
  plugin.classifier = new Classifier({
    readProperty: (f) => fm.get(f)?.workspace ?? null,
    isDisplayable: () => true,
    readTagKind: (f) => {
      const tags = fm.get(f)?.tags ?? [];
      if (tags.includes("orbit/log")) return "record";
      if (tags.includes("orbit/agent")) return "audit";
      return null;
    },
  });
  plugin.splitActive = true;
  plugin.scopes = { upper: "" };
  plugin.register = () => {};
  plugin.agentViews.add(agentView);
  patchExplorerPrototype(plugin, FakeExplorerView.prototype);

  const alpha = v.get("Alpha");
  const first = upperView.getSortedFolderItems(alpha).map((i) => i.file.name);
  assert.deepEqual(first, ["2026-06-15 Entry.md", "2026-01-01 Entry.md"]);
  const callsAfterFirst = protoCalls;

  const second = upperView.getSortedFolderItems(alpha).map((i) => i.file.name);
  assert.deepEqual(second, first);
  assert.equal(protoCalls, callsAfterFirst, "unchanged folder hits memoized getSortedFolderItems cache");

  const janEntry = v.get("Alpha/2026-01-01 Entry.md");
  janEntry.path = "Alpha/2026-12-25 Entry.md";
  janEntry.name = "2026-12-25 Entry.md";
  janEntry.basename = "2026-12-25 Entry";
  fileItems[janEntry.path] = fileItems["Alpha/2026-01-01 Entry.md"];
  plugin.sortVersion += 1;
  plugin.classifier.forget(janEntry, [alpha]);
  assert.deepEqual(
    upperView.getSortedFolderItems(alpha).map((i) => i.file.name),
    ["2026-12-25 Entry.md", "2026-06-15 Entry.md"],
    "rename invalidates caches and newestFirst places 2026-12-25 first",
  );

  plugin.setMode(upperView, "record", true);
  assert.deepEqual(
    upperView.getSortedFolderItems(alpha).map((i) => i.file.name),
    ["2026-12-25 Entry.md", "2026-06-15 Entry.md", "Log.md"],
  );
  assert.equal(fileItems["Alpha/Log.md"].el.hasClass("split-explorer-record"), true);

  plugin.setMode(upperView, "record", false);
  assert.equal(upperView.getSortedFolderItems(alpha).some((i) => i.file.name === "Log.md"), false);

  plugin.revealIn(alpha, "record", true);
  assert.equal(upperView.getSortedFolderItems(alpha).some((i) => i.file.name === "Log.md"), true, "revealIn invalidates folder cache");
  plugin.revealIn(alpha, "record", false);

  fm.set(v.get("Alpha/Log.md"), {});
  plugin.classifier.forget(v.get("Alpha/Log.md"), [alpha]);
  assert.equal(upperView.getSortedFolderItems(alpha).some((i) => i.file.name === "Log.md"), true);
  assert.equal(fileItems["Alpha/Log.md"].el.hasClass("split-explorer-record"), false, "markKind clears split-explorer-record after tag removal");

  fm.set(v.get("Alpha/Log.md"), { workspace: "agent" });
  plugin.classifier.forget(v.get("Alpha/Log.md"), [alpha]);
  assert.equal(upperView.getSortedFolderItems(alpha).some((i) => i.file.name === "Log.md"), false);
  assert.deepEqual(agentView.getSortedFolderItems(alpha).map((i) => i.file.name), ["Log.md"]);

  assert.deepEqual(upperView.getSortedFolderItems(v.root).map((i) => i.file.path), ["Alpha", "Beta"]);
  plugin.scopes.upper = "Beta";
  assert.deepEqual(upperView.getSortedFolderItems(v.root).map((i) => i.file.path), ["Beta/Guide.md"]);
});
