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
const coreSrcDir = path.resolve(pluginRoot, "../orbit-core/split-explorer");
const orbitCoreProperties = require("../../orbit-core/collab/properties.js");
const KIT_STYLES = path.resolve(pluginRoot, "../orbit-core/ui/kit-styles.js");

function loadKitStyles() {
  const module = { exports: {} };
  const requireText = specifier => readFileSync(path.resolve(path.dirname(KIT_STYLES), specifier), "utf8");
  new Function("require", "module", "exports", readFileSync(KIT_STYLES, "utf8"))(requireText, module, module.exports);
  return module.exports;
}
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
  const sharedFiles = readdirSync(coreSrcDir)
    .filter((name) => name.endsWith(".js"));
  assert.ok(sharedFiles.length >= 10, "expected decomposed orbit-core/split-explorer/*.js modules");
  for (const name of sharedFiles) {
    const content = readFileSync(path.join(coreSrcDir, name), "utf8");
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

test("SLICE7-05: the kit's explorer layer scopes unified resize-handle hiding strictly to split-explorer containers", () => {
  const css = loadKitStyles().kitLayerText("explorer");
  for (const sheet of [css, readFileSync(path.join(pluginRoot, "styles.css"), "utf8")]) {
    assert.equal(/\.mod-left-split\s+\.workspace-tabs\s*>\s*\.workspace-leaf-resize-handle\s*\{/.test(sheet), false,
      "must not hide all workspace-tabs resize handles globally");
  }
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
  assert.equal(typeof plugin.toggleFilter, "undefined", "toggleFilter method removed");

  // watchTreeSearch preserves Obsidian 1.15 predicate function and null arguments without string assumptions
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

  // Active tree.filter predicate must NOT cause listed() to leak hidden record or audit files
  assert.equal(plugin.listed(view, v.get("Alpha/Guide.md"), "human", null), true);
  assert.equal(plugin.listed(view, v.get("Alpha/Log.md"), "human", null), false, "record stays hidden when tree.filter is active");
  assert.equal(plugin.listed(view, v.get("Alpha/Audit.md"), "human", null), false, "audit stays hidden when tree.filter is active");

  view.tree.setSearchFilter(null);
  assert.equal(view.tree.filter, null);
  assert.deepEqual(toggled, [[view, true], [view, false]]);

  // styles.css has no .split-explorer-filter rules and enforces overflow:hidden on narrow row/switcher-wrap
  const css = loadKitStyles().kitLayerText("explorer");
  for (const sheet of [css, readFileSync(path.join(pluginRoot, "styles.css"), "utf8")]) {
    assert.equal(sheet.includes(".split-explorer-filter"), false, "the stylesheets must omit removed .split-explorer-filter rules");
  }
  assert.match(css, /\.split-explorer-row\s*\{[^}]*overflow:\s*hidden;/s);
  assert.match(css, /\.split-explorer-row\s+\.split-explorer-switcher-wrap\s*\{[^}]*overflow:\s*hidden;/s);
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
  const constants = Object.keys(require(path.join(coreSrcDir, "constants.js")));
  for (const name of readdirSync(coreSrcDir)) {
    if (!name.endsWith(".js") || name === "constants.js") continue;
    const text = readFileSync(path.join(coreSrcDir, name), "utf8");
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

// =========================================================================
// Pane switcher overflow navigation, icon non-shrinkage, & context menus
// =========================================================================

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
    "actionMore",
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

test("the kit's explorer layer locks pane icon sizing, horizontal switcher scrolling, edge masks, and nav chrome; styles.css keeps only Split View's own rules", () => {
  const ownCss = readFileSync(path.join(pluginRoot, "styles.css"), "utf8");
  const coreCss = loadKitStyles().kitLayerText("explorer");
  assert.equal(ownCss.includes("orbit-core-styles"), false, "styles.css carries no generated core block");
  assert.equal(ownCss.includes(".split-explorer-row"), false, "the explorer's pane rules live in the kit's explorer layer");

  for (const css of [ownCss, coreCss]) {
    assert.equal(/\.split-explorer-switcher[\s\S]*scroll-behavior\s*:\s*smooth/.test(css), false,
      "switcher container must not enable smooth scrolling during drag/wheel interactions");
  }
  assert.ok(coreCss.includes(".split-explorer-row .split-explorer-switcher-wrap"), "must style switcher wrapper");
  assert.ok(coreCss.includes("overflow-x: auto;"), "switcher must scroll horizontally");
  assert.ok(coreCss.includes("has-overflow-left") && coreCss.includes("has-overflow-right"), "must render edge overflow masks");
  assert.ok(/\.split-explorer-row \.clickable-icon\s*\{[^}]*flex:\s*0 0 auto;[^}]*width:\s*26px;[^}]*min-width:\s*26px;/s.test(coreCss),
    "top-row icons must stay 26px without flex shrinking");
  assert.ok(/\.split-explorer-row \.clickable-icon svg\s*\{[^}]*width:\s*var\(--icon-size, 16px\);[^}]*height:\s*var\(--icon-size, 16px\);/s.test(coreCss),
    "SVG inside clickable icons must lock width and height");
  assert.ok(/\.split-explorer-row \.split-explorer-review-button\s*\{[^}]*width:\s*auto;\s*min-width:\s*26px;/s.test(coreCss),
    "badged review button must allow auto width above min-width");
  assert.ok(coreCss.includes(".split-explorer-row .split-explorer-switcher-nav.is-next[data-count]:not([data-count=\"\"])::after"),
    "right overflow button must display +N count badge");
  assert.ok(coreCss.includes(".split-explorer-switch > * {\n  pointer-events: none;\n}"),
    "preserve child pointer-events rule on folder switches");
  assert.ok(ownCss.includes(".split-explorer-team"), "Collab-only team badge rules stay in Split View's own stylesheet");
});

test("paintRow omits more-horizontal button, handles horizontal switcher overflow/wheel/nav, and disconnects observers cleanly", () => {
  const { SplitExplorerCorePlugin, AGENT, makeVault } = loadLiveCoreModules();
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

    // 1. No '...' (more-horizontal) action button remains in actions bar
    const actions = upperRow.querySelector(".split-explorer-actions");
    assert.equal(actions.querySelector('[data-action="more"]'), null, "more-horizontal button must be removed");
    assert.equal(
      actions.querySelectorAll(".split-explorer-action").some((b) => b.dataset.icon === "more-horizontal"),
      false,
      "no action button should render more-horizontal icon",
    );
    assert.ok(actions.querySelector('[data-action="new"]'), "new button remains");
    assert.equal(actions.querySelector('[data-action="filter"]'), null, "filter button must be removed");

    // 2. Wrap, nav buttons, agent pane nav omission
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

    // 3. Narrow overflow geometry + wheel + smooth step click/keydown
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

    // 4. Active switch scrollIntoView triggers only when scope changes
    const prevCalls = switches.map((s) => s.scrollIntoViewCalls.length);
    assert.deepEqual(prevCalls, [1, 0, 0, 0, 0], "initial active scope scrolls into view once");
    plugin.paintRow(upperView);
    assert.deepEqual(switches.map((s) => s.scrollIntoViewCalls.length), [1, 0, 0, 0, 0], "unchanged scope must not repeat scrollIntoView");
    plugin.scopes.upper = "Epsilon";
    plugin.paintRow(upperView);
    assert.equal(switches[4].scrollIntoViewCalls.length, 1, "scope change scrolls newly active switch into view");
    assert.deepEqual(switches[4].scrollIntoViewCalls[0], { block: "nearest", inline: "nearest" });

    // 5. ResizeObserver cleanup via removeRow, unwatchRowResize + same-key paintRow re-observe, and onunload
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

    // 1. Right-click on row opens pane moreMenu with expected entries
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

    // 2. Right-click on [data-action="new"] invokes newMenu (New note/folder only), NOT moreMenu
    menuCfg.shownMenus.length = 0;
    newBtn.dispatchEvent({ type: "contextmenu" });
    assert.equal(menuCfg.shownMenus.length, 1);
    assert.deepEqual(
      menuCfg.shownMenus[0].menu.entries.map((e) => e.title),
      ["New note", "New folder"],
    );

    // 3. Right-click on empty nav container, nav scroll buttons, or empty review list opens moreMenu; tree/review rows/inputs do NOT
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

    // 4. Capture listener sets contextView = upperView for addMenuItems even when activeLeaf is otherView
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

    // 5. Fallback flat 'pane-view' section items when setSubmenu is unavailable
    menuCfg.withSubmenu = false;
    const fallbackMenu = new MockMenu();
    plugin.addMenuItems(fallbackMenu, [v.get("Alpha/note.md")], "file-explorer-context-menu");
    const paneViewItems = fallbackMenu.entries.filter((e) => e.section === "pane-view");
    assert.ok(paneViewItems.some((e) => e.title === "Show all in this pane") && paneViewItems.every((e) => e.splitExplorerOwn),
      "fallback must inline pane-view entries marked splitExplorerOwn");

    // 6. Non-explorer menu sources must not get Pane options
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
  const { SplitExplorerCorePlugin, setLanguage, menuCfg, MockMenu, makeVault } = loadLiveCoreModules();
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

    // Verify guardMenu disables Delete item WITHOUT invoking menu.onHideCallback prematurely during menu construction
    const collabVault = vault(["Alpha/"]);
    const collabPlugin = new SplitExplorerPlugin();
    let hideCalled = 0;
    collabPlugin.app = {
      vault: { getRoot: () => collabVault.root, getAbstractFileByPath: (p) => collabVault.get(p) ?? null },
      plugins: {
        plugins: {
          "orbit-identity": {
            api: {
              actor: () => "bob",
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
    const deleteMenuItem = {
      disabled: false,
      titleEl: { textContent: "Delete folder" },
      setDisabled(v) { this.disabled = Boolean(v); },
    };
    const guardedMenu = {
      items: [deleteMenuItem, { titleEl: { textContent: "Rename" }, setDisabled() {} }],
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
    plugins: { getPlugin: (id) => (id === "orbit-identity" ? { api: { actor: () => "bob", reviews: reviewsApi } } : null) },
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

  // Agent-section note must NOT appear in Human pane reviewPages
  assert.deepEqual(plugin.reviewPages("middle").map((p) => p.file.path), ["产品与研发/设计.md"]);
  assert.equal(plugin.reviewCount(middleView), 1);

  plugin.setReview(middleView, true);
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 1);

  // Single-file orbit-reviews:changed payload (as emitted by orbit-identity) updates synchronously
  designWaiting = false;
  plugin.app.workspace.trigger("orbit-reviews:changed", "产品与研发/设计.md");
  assert.equal(plugin.reviewCount(middleView), 0, "single-file orbit-reviews:changed immediately updates reviewCount");
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 0, "open review list refreshes immediately");

  // orbit-collab:changed re-checks tracked reviewNotes when journal state changes
  designWaiting = true;
  plugin.app.workspace.trigger("orbit-collab:changed");
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(plugin.reviewCount(middleView), 1, "orbit-collab:changed re-syncs tracked reviewNotes");
  assert.equal(plugin.reviewLists.get(middleView).pages.length, 1);

  plugin.suite.onUnload();
});

test("DEV9-FIX-04: moveRefusal resolves real Archive and folder destination paths, and dropOnFolderIcon handles Archive cleanly", () => {
  const { SplitExplorerPlugin, Classifier } = loadPlugin(["SplitExplorerPlugin", "Classifier"]);
  const v = vault(["Archive/", "产品与研发/", "产品与研发/Doc.md", "团队/"]);
  const doc = v.get("产品与研发/Doc.md");

  const canCalls = [];
  const plugin = new SplitExplorerPlugin();
  plugin.app = {
    vault: {
      getRoot: () => v.root,
      getAbstractFileByPath: (p) => v.get(p) ?? null,
    },
    plugins: {
      getPlugin: (id) => (id === "orbit-identity"
        ? {
            api: {
              actor: () => "bob",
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

  // 1. moveRefusal with boolean archive=true checks Archive/<item.path>, not "true/<item.path>"
  plugin.suite.policy.moveRefusal([doc], "", true, { quiet: true });
  assert.equal(canCalls.at(-1).to, "Archive/产品与研发/Doc.md");

  // 2. moveRefusal with string folder target checks "<folder>/<item.name>", not root "<item.name>"
  plugin.suite.policy.moveRefusal([doc], "团队", false, { quiet: true });
  assert.equal(canCalls.at(-1).to, "团队/Doc.md");

  // 3. dropOnFolderIcon onto Archive marks archive:true, section:"agent", and uses Archive label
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
          getLeavesOfType: (type) => (type === "file-explorer" ? activeLeaves : []),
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

    // Detach second leaf and run updateSplit()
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
  // 1. Initial call computes newestFirst order (2026-06-15 before 2026-01-01; Log.md hidden as record)
  const first = upperView.getSortedFolderItems(alpha).map((i) => i.file.name);
  assert.deepEqual(first, ["2026-06-15 Entry.md", "2026-01-01 Entry.md"]);
  const callsAfterFirst = protoCalls;

  // Steady-state repeat hits viewFolderCaches without calling underlying prototype again
  const second = upperView.getSortedFolderItems(alpha).map((i) => i.file.name);
  assert.deepEqual(second, first);
  assert.equal(protoCalls, callsAfterFirst, "unchanged folder hits memoized getSortedFolderItems cache");

  // 2. Rename file to newer date -> sortVersion bump + describeFast refresh re-orders immediately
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

  // 3. Mode toggle & revealIn expose Log.md and markKind sets/clears split-explorer-record accurately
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

  // 4. Tag removal turns Log.md into normal visible file and clears split-explorer-record class
  fm.set(v.get("Alpha/Log.md"), {});
  plugin.classifier.forget(v.get("Alpha/Log.md"), [alpha]);
  assert.equal(upperView.getSortedFolderItems(alpha).some((i) => i.file.name === "Log.md"), true);
  assert.equal(fileItems["Alpha/Log.md"].el.hasClass("split-explorer-record"), false, "markKind clears split-explorer-record after tag removal");

  // 5. Frontmatter workspace: agent moves file from Human pane to Agent pane
  fm.set(v.get("Alpha/Log.md"), { workspace: "agent" });
  plugin.classifier.forget(v.get("Alpha/Log.md"), [alpha]);
  assert.equal(upperView.getSortedFolderItems(alpha).some((i) => i.file.name === "Log.md"), false);
  assert.deepEqual(agentView.getSortedFolderItems(alpha).map((i) => i.file.name), ["Log.md"]);

  // 6. Scope change invalidates root listing cleanly
  assert.deepEqual(upperView.getSortedFolderItems(v.root).map((i) => i.file.path), ["Alpha", "Beta"]);
  plugin.scopes.upper = "Beta";
  assert.deepEqual(upperView.getSortedFolderItems(v.root).map((i) => i.file.path), ["Beta/Guide.md"]);
});
