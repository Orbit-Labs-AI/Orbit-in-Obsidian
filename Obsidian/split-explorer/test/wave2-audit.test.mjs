import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Module, { createRequire } from "node:module";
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

test("DEV8-FIX-02: CollabSuite.moveHistory removes empty HISTORY_DIR safely across Obsidian 1.15 adapter variants", async () => {
  const { SplitExplorerPlugin } = loadPlugin(["SplitExplorerPlugin"]);

  // 1) Fallback adapter.rmdir(path, false): must receive explicit boolean `false` so strict Obsidian 1.15 never throws ERR_INVALID_ARG_TYPE.
  const rmdirCalls = [];
  const storage1 = new Map();
  const plugin1 = new SplitExplorerPlugin();
  plugin1.historyStore = "Collaboration";
  plugin1.app = {
    loadLocalStorage: (k) => storage1.get(k) ?? null,
    saveLocalStorage: (k, v) => { storage1.set(k, v); },
    plugins: { getPlugin: () => null },
    workspace: {},
    vault: {
      adapter: {
        exists: async (p) => p === ".split-explorer-history",
        list: async () => ({ files: [], folders: [] }),
        rmdir: async (p, recursive) => {
          if (typeof recursive !== "boolean") {
            const err = new TypeError(`The "options.recursive" property must be of type boolean. Received ${typeof recursive}`);
            err.code = "ERR_INVALID_ARG_TYPE";
            throw err;
          }
          rmdirCalls.push([p, recursive]);
        },
      },
    },
  };
  await plugin1.suite.markMoved();
  assert.deepEqual(rmdirCalls, [[".split-explorer-history", false]]);
  assert.equal(storage1.get("split-explorer-history-moved"), "0.0.9+2026.11.11-dev.5", "HISTORY_MOVED_KEY set after clean 2-arg rmdir");

  // 2) Obsidian adapter.fsPromises.rmdir + adapter.reconcileInternalFile path, and graceful ENOENT tolerance.
  for (const throwEnoent of [false, true]) {
    const fsRmdirs = [];
    const reconciled = [];
    const storage2 = new Map();
    const plugin2 = new SplitExplorerPlugin();
    plugin2.historyStore = "Collaboration";
    plugin2.app = {
      loadLocalStorage: (k) => storage2.get(k) ?? null,
      saveLocalStorage: (k, v) => { storage2.set(k, v); },
      plugins: { getPlugin: () => null },
      workspace: {},
      vault: {
        adapter: {
          exists: async (p) => p === ".split-explorer-history",
          list: async () => ({ files: [], folders: [] }),
          getFullPath: (p) => `/vault/${p}`,
          queue: async (fn) => fn(),
          fsPromises: {
            rmdir: async (full) => {
              fsRmdirs.push(full);
              if (throwEnoent) {
                const err = new Error("missing");
                err.code = "ENOENT";
                throw err;
              }
            },
          },
          reconcileInternalFile: async (p) => { reconciled.push(p); },
          rmdir: async () => { throw new Error("fallback adapter.rmdir should not run when fsPromises.rmdir is available"); },
        },
      },
    };
    await plugin2.suite.markMoved();
    assert.deepEqual(fsRmdirs, ["/vault/.split-explorer-history"]);
    assert.deepEqual(reconciled, throwEnoent ? [] : [".split-explorer-history"]);
    assert.equal(storage2.get("split-explorer-history-moved"), "0.0.9+2026.11.11-dev.5", `HISTORY_MOVED_KEY set (throwEnoent=${throwEnoent})`);
  }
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
  Module._load = function (request, parent, isMain) {
    if (request === "obsidian") return obsidianStub;
    return origLoad.apply(this, arguments);
  };
  try {
    const constants = require("../src/collab/constants.js");
    const policy = require("../src/collab/policy.js");
    require("../src/collab/strings.js");
    collabPolicyCache = { constants, policy, TFolder };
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

  // Case 1: orbit-identity absent -> resolves login from .git/config noreply email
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

  // Case 2: orbit-identity exists in registry, disabled via enabledPlugins -> still falls back to .git/config
  gitConfigText = "[user]\n\temail = bob@users.noreply.github.com\n";
  plugin.app.plugins = {
    enabledPlugins: new Set(["orbit-split-explorer"]),
    getPlugin: (id) => (id === "orbit-identity" ? { api: { actor: () => "ignored-disabled" } } : null),
  };
  assert.equal(await ctrl.refreshLogin(), "bob");
  assert.equal(ctrl.actorLogin(), "bob");

  // Case 3: non-noreply email in .git/config yields null without leaking stale login
  gitConfigText = "[user]\n\temail = bob@example.com\n";
  assert.equal(await ctrl.refreshLogin(), null);
  assert.equal(ctrl.login, null);

  // Case 4: enabled orbit-identity takes precedence over .git/config
  gitConfigText = "[user]\n\temail = fallback@users.noreply.github.com\n";
  plugin.app.plugins = {
    enabledPlugins: new Set(["orbit-split-explorer", "orbit-identity"]),
    getPlugin: (id) => (id === "orbit-identity" ? { api: { actor: () => "Carol" } } : null),
  };
  assert.equal(await ctrl.refreshLogin(), "carol");
});

test("V3-07: DEFAULT_MAINTAINERS is empty and unconfigured vaults never treat yhyfhgs or arbitrary logins as maintainers", async () => {
  const { constants: { DEFAULT_MAINTAINERS }, policy: { PolicyController }, TFolder } = loadCollabPolicyModules();
  assert.deepEqual(DEFAULT_MAINTAINERS, []);

  // Without sync.json or teamSettings, signed-in yhyfhgs is NOT a hardcoded maintainer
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
        getPlugin: (id) => (id === "orbit-identity" ? { api: { actor: () => "yhyfhgs" } } : null),
      },
    },
  };
  const ctrl = new PolicyController(plugin);
  await ctrl.loadTeamConfig();
  assert.deepEqual(ctrl.maintainers, []);
  assert.equal(ctrl.isMaintainer(), false);
  assert.deepEqual(ctrl.mayChange("delete", topFolder), { kind: "top" });
  assert.equal(ctrl.topText(), "Top-level folders are managed by the maintainers.");
  assert.equal(ctrl.protectedText(), "This place is managed by the maintainers.");

  // Explicit empty maintainers in Tools/obsidian/sync.json keeps unprivileged behavior
  files.set("Tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: [] }));
  await ctrl.loadTeamConfig();
  assert.deepEqual(ctrl.maintainers, []);
  assert.equal(ctrl.isMaintainer(), false);

  // Configured maintainers in tools/obsidian/sync.json (lowercase fallback) grants privilege only to listed users
  files.clear();
  files.set("tools/obsidian/sync.json", JSON.stringify({ schema: 1, maintainers: ["@Alice", "Bob"] }));
  plugin.app.vault.getRoot = () => ({ children: [{ name: "tools" }] });
  await ctrl.loadTeamConfig();
  assert.deepEqual(ctrl.maintainers, ["alice", "bob"]);
  assert.equal(ctrl.isMaintainer(), false);

  plugin.app.plugins.getPlugin = (id) => (id === "orbit-identity" ? { api: { actor: () => "Alice" } } : null);
  await ctrl.refreshLogin();
  assert.equal(ctrl.isMaintainer(), true);
  assert.equal(ctrl.mayChange("delete", topFolder), null);
});

test("constants imported by every split-explorer module are bound cleanly", () => {
  const constants = Object.keys(require(path.join(srcDir, "constants.js")));
  for (const name of readdirSync(srcDir)) {
    if (!name.endsWith(".js") || name === "constants.js") continue;
    const text = readFileSync(path.join(srcDir, name), "utf8");
    const importPos = Math.max(text.indexOf("require('./constants')"), text.indexOf('require("./constants")'));
    if (importPos < 0) continue;
    const header = text.slice(0, importPos);
    for (const key of constants) {
      const pattern = new RegExp(`\\b${key}\\b`);
      if (pattern.test(text)) {
        assert.equal(pattern.test(header), true, `${name} references ${key} without importing it from ./constants`);
      }
    }
  }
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
    plugins: { getPlugin: (id) => (id === "orbit-identity" ? { api: { actor: () => "bob", reviews: reviewsApi } } : null) },
  };
  plugin.settings = { layout: "panes", newestFirst: true, switcher: "default", language: "en" };
  plugin.classifier = { generation: 1 };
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

  // Opening and closing review list updates modes, DOM container classes, chips, and restores tree scroll.
  plugin.setReview(middleView, true);
  assert.equal(plugin.modes.middle.review, true);
  assert.equal(plugin.reviewLists.has(middleView), true);
  assert.equal(plugin.containerOf(middleView).hasClass("split-explorer-reviewing"), true);
  const chip = plugin.reviewLists.get(middleView).el.querySelector(".split-explorer-review-chip");
  assert.ok(chip);
  assert.equal(chip.getAttribute("data-tone"), "gray");

  // Full orbit-reviews:changed event (no path) triggers full reload and refreshes visible open list.
  waitingMiddleSecond = true;
  plugin.app.workspace.trigger("orbit-reviews:changed");
  assert.equal(plugin.reviewCount(middleView), 2);
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 2);

  // Closing restores tree scroll and triggers infinityScroll.compute().
  plugin.setReview(middleView, false);
  assert.equal(plugin.modes.middle.review, false);
  assert.equal(plugin.reviewLists.has(middleView), false);
  assert.equal(plugin.containerOf(middleView).hasClass("split-explorer-reviewing"), false);
  assert.equal(middleView.navFileContainerEl.scrollTop, 88);
  assert.equal(middleView.tree.infinityScroll.recomputes, 1);

  // Command `show-review` uses checkCallback cleanly.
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
        ? { api: { actor: () => "bob", language: () => lang, access, reviews: { get: () => ({ state: "pending", waiting: true, round: 1 }) } } }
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
  plugin.suite.policy.maintainers = ["maint"];
  plugin.suite.policy.protection = { paths: ["Guides/"], allow: [], topLevel: true };
  plugin.suite.attachEvents();

  // 1. createRefusal returns string codes rather than objects.
  assert.equal(plugin.createRefusal("folder", root, "human", { quiet: true }), "top");
  assert.equal(plugin.createRefusal("file", guides, "agent", { quiet: true }), "protected");
  assert.equal(plugin.createRefusal("file", parentFolder, "human", { quiet: true }), "access:alice,bob");
  assert.match(plugin.refusalText("access:alice,bob"), /alice, bob/);

  // 2. Owner tooltips show handles, inherited source, duty, and clear stale tooltip/aria-label on removal.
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

  // 3. noteReview routes through plugin.markReview so runtime hooks/tests observe review metadata updates.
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
