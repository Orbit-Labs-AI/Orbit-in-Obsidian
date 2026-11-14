"use strict";

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { bundleCommonJs } from "../../orbit-core/build/bundler.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const commentsRoot = path.resolve(__dirname, "..");
const obsidianRoot = path.resolve(commentsRoot, "..");
const srcDir = path.join(commentsRoot, "src");

const { SelectionToolbar } = require("../../orbit-collab-core/comment-selection");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { documentFixture, Component, host, cm, workspaceFixture } = require("../../orbit-collab-core/test/comment-dom.cjs");

const FACET_KEY = Symbol.for("orbit.liveEditorFacet");
const tick = () => new Promise(resolve => setImmediate(resolve));

function extractLiteralTranslationKeys(source) {
  const keys = new Set();
  const re = /(?:^|[^.$\w])(?:[A-Za-z_$][\w$]*\.)?t\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*(?:,|\))/g;
  for (const match of source.matchAll(re)) {
    const literal = match[1];
    try {
      const value = literal.startsWith("\"")
        ? JSON.parse(literal)
        : Function(`return (${literal});`)();
      if (typeof value === "string" && value.length > 0) keys.add(value);
    } catch { /* Ignore non-literal or malformed capture. */ }
  }
  return keys;
}

test("V2-ARCH-06: editor-extension excludes embedded OrbitLiveEditor views via getLiveEditorFacet and falls back to DOM class", () => {
  const facetCalls = [];
  const cmWithFacet = {
    ...cm,
    "@codemirror/state": {
      ...cm["@codemirror/state"],
      Facet: {
        define(spec) {
          facetCalls.push(spec);
          return { _liveFacet: true };
        },
      },
    },
  };

  delete globalThis[FACET_KEY];
  try {
    const f = documentFixture();
    const owner = new Component();
    owner.load();
    const app = {
      document: f,
      workspace: workspaceFixture(f),
      plugins: { plugins: {} },
    };
    const dispatched = [];
    const noteDom = f.createElement("div");
    const embeddedDom = f.createElement("div");
    f.body.appendChild(noteDom);
    f.body.appendChild(embeddedDom);

    const { createCommentsExtension } = loadLocal(
      path.join(srcDir, "editor-extension.js"),
      host,
      { overrides: cmWithFacet },
    );
    const liveEditorModule = loadLocal(
      path.join(obsidianRoot, "orbit-core/ui/live-editor.js"),
      host,
      { overrides: cmWithFacet },
    );
    const facet = liveEditorModule.getLiveEditorFacet();
    assert.ok(facet && facet._liveFacet === true);
    assert.equal(facetCalls.length, 1);

    const fakeApi = {
      version: 1,
      list: () => [],
      comments: {
        version: 1,
        documents: () => [{ path: "note.md", documentHash: "h1" }],
        location: () => ({ status: "detached" }),
      },
    };
    const plugin = {
      app,
      sourceSnapshots: new Map([["note.md", { file: { path: "note.md" }, text: "hello", hash: "h1" }]]),
      toolbars: new Map(),
      provider: () => fakeApi,
      toolbar(doc) {
        if (!this.toolbars.has(doc)) this.toolbars.set(doc, new SelectionToolbar(doc, owner));
        return this.toolbars.get(doc);
      },
      run: fn => fn(),
    };
    const ext = createCommentsExtension(plugin);

    const embeddedView = {
      dom: embeddedDom,
      hasFocus: false,
      state: {
        doc: { toString: () => "hello" },
        selection: { ranges: [{}], main: { from: 0, to: 0, empty: true } },
        facet: requested => (requested === facet),
      },
      dispatch(tx) { dispatched.push({ view: "embedded", tx }); },
      requestMeasure() {},
    };
    const hostView = {
      dom: noteDom,
      hasFocus: false,
      state: {
        doc: { toString: () => "hello" },
        selection: { ranges: [{}], main: { from: 0, to: 0, empty: true } },
        facet: () => false,
      },
      dispatch(tx) { dispatched.push({ view: "host", tx }); },
      requestMeasure() {},
    };

    const hostLeaf = { view: { file: { path: "note.md" }, contentEl: noteDom.parentNode } };
    app.workspace.getLeavesOfType = () => [hostLeaf];

    const embeddedPlugin = new ext.Type(embeddedView);
    const hostPlugin = new ext.Type(hostView);

    // Without any `.orbit-live-editor` DOM class, facet exclusion alone suppresses all tracking.
    assert.equal(embeddedPlugin.embedded, true);
    assert.equal(embeddedPlugin.context(), null);
    assert.equal(hostPlugin.embedded, false);
    assert.ok(hostPlugin.context());

    plugin.refreshCommentEditors();
    assert.equal(dispatched.some(item => item.view === "embedded"), false);
    assert.equal(dispatched.some(item => item.view === "host"), true);

    embeddedPlugin.destroy();
    hostPlugin.destroy();
    owner.unload();
  } finally {
    delete globalThis[FACET_KEY];
  }

  // Fallback check when `@codemirror/state` has no `Facet.define` (`getLiveEditorFacet()` returns null).
  delete globalThis[FACET_KEY];
  try {
    const f = documentFixture();
    const { createCommentsExtension } = loadLocal(
      path.join(srcDir, "editor-extension.js"),
      host,
      { overrides: cm },
    );
    const app = { document: f, workspace: workspaceFixture(f), plugins: { plugins: {} } };
    const plugin = { app, sourceSnapshots: new Map(), toolbars: new Map(), provider: () => null, run: fn => fn() };
    const ext = createCommentsExtension(plugin);
    const wrapper = f.createElement("div");
    wrapper.classList.add("orbit-live-editor");
    const dom = f.createElement("div");
    wrapper.appendChild(dom);
    f.body.appendChild(wrapper);
    const fallbackView = {
      dom,
      hasFocus: false,
      state: { doc: { toString: () => "" }, selection: { ranges: [{}], main: { from: 0, to: 0, empty: true } } },
      dispatch() {},
      requestMeasure() {},
    };
    const instance = new ext.Type(fallbackView);
    assert.equal(instance.embedded, true);
    assert.equal(instance.context(), null);
    instance.destroy();
  } finally {
    delete globalThis[FACET_KEY];
  }
});

test("PERF-15: changesOf pools GitHistory, caps concurrency at <=2, caches per (path, head), skips caching errors and disposes cleanly", async () => {
  const f = documentFixture();
  const gitInstances = [];
  let currentHead = "a".repeat(40);
  let activeCalls = 0;
  let maxConcurrent = 0;
  const pendingResolvers = [];
  const listCalls = [];
  const shouldFail = new Set();

  class FakeGitHistory {
    constructor(opts) {
      this.opts = opts;
      this.disposed = false;
      this.headCalls = 0;
      this.invalidations = 0;
      gitInstances.push(this);
    }
    async head() {
      this.headCalls++;
      return currentHead;
    }
    invalidateCache() {
      this.invalidations++;
    }
    dispose() {
      this.disposed = true;
    }
  }

  const fakeChangesModule = {
    async listChanges(_app, notePath, options) {
      activeCalls++;
      if (activeCalls > maxConcurrent) maxConcurrent = activeCalls;
      listCalls.push({ path: notePath, git: options?.git || null });
      return await new Promise((resolve, reject) => {
        pendingResolvers.push(() => {
          activeCalls--;
          if (shouldFail.has(notePath)) reject(new Error(`git failure for ${notePath}`));
          else resolve([{ path: notePath, head: currentHead, editor: "bob", base: "b".repeat(40), at: "2026-11-14T00:00:00Z" }]);
        });
      });
    },
    async movedPaths() { return { head: currentHead, paths: null }; },
    async openChanges() {},
    lastSeen() { return 0; },
    markSeen() {},
    registerChangesView() {},
  };

  const Plugin = loadLocal(path.join(srcDir, "plugin.js"), host, {
    overrides: {
      "../../orbit-collab-core/changes": fakeChangesModule,
      "../../orbit-collab-core/git-history": {
        GitHistory: FakeGitHistory,
        gitBinary: async () => "git",
        watchHead: () => () => {},
        useGitLogger() {},
      },
    },
  });

  const plugin = new Plugin();
  plugin.active = true;
  plugin.sourceSnapshots = new Map();
  plugin.toolbars = new Map();
  plugin.drafts = new Map();
  plugin.bubbles = new Map();
  plugin.app = {
    document: f,
    workspace: workspaceFixture(f),
    vault: { adapter: { getBasePath: () => "/tmp/mock-vault" } },
    plugins: { plugins: {} },
  };
  plugin.provider = () => ({ getActor: () => "alice" });
  plugin.syncReadingRails = () => {};

  shouldFail.add("fail.md");
  const paths = ["a.md", "b.md", "fail.md", "c.md", "d.md"];
  for (const p of paths) assert.equal(plugin.changesOf(p), null);

  // Allow microtasks to schedule the initial batch up to the concurrency cap.
  await tick();
  await tick();
  await tick();
  assert.equal(gitInstances.length, 1);
  assert.equal(activeCalls, 2);
  assert.equal(pendingResolvers.length, 2);

  // Drain all queued tasks batch by batch, verifying maxConcurrent <= 2 throughout.
  while (pendingResolvers.length > 0 || (plugin.changesQueue && plugin.changesQueue.length > 0) || activeCalls > 0) {
    while (pendingResolvers.length > 0) pendingResolvers.shift()();
    await tick();
    await tick();
    await tick();
  }

  assert.equal(maxConcurrent, 2);
  assert.equal(listCalls.length, 5);
  for (const call of listCalls) assert.equal(call.git, gitInstances[0]);
  assert.equal(plugin.changesOf("a.md").others.length, 1);
  assert.deepEqual(plugin.changesOf("fail.md").all, []);

  // Re-reading "a.md" after clearing per-note changeCache (same HEAD within TTL) hits (path, head) cache.
  plugin.changeCache.delete("a.md");
  plugin.changesOf("a.md");
  await tick();
  await tick();
  await tick();
  assert.equal(listCalls.length, 5);
  assert.equal(plugin.changesOf("a.md").others.length, 1);

  // Failed "fail.md" was NOT cached in changeHeadCache: retrying triggers listChanges again.
  shouldFail.delete("fail.md");
  plugin.changeCache.delete("fail.md");
  plugin.changesOf("fail.md");
  await tick();
  await tick();
  await tick();
  assert.equal(listCalls.length, 6);
  while (pendingResolvers.length > 0) pendingResolvers.shift()();
  await tick();
  assert.equal(plugin.changesOf("fail.md").others.length, 1);

  // Advancing HEAD misses previous (path, head) cache and refreshes from Git.
  currentHead = "c".repeat(40);
  plugin.changesMoved();
  assert.equal(gitInstances[0].invalidations, 1);
  plugin.changeCache.delete("a.md");
  plugin.changesOf("a.md");
  await tick();
  await tick();
  await tick();
  assert.equal(listCalls.length, 7);
  while (pendingResolvers.length > 0) pendingResolvers.shift()();
  await tick();

  // TTL expiry forces fresh read even when HEAD stays the same.
  const realNow = Date.now;
  let fakeNow = realNow();
  Date.now = () => fakeNow;
  try {
    plugin.setCachedHeadChanges("ttl.md", currentHead, [{ path: "ttl.md", head: currentHead, editor: "bob", base: "b".repeat(40), at: "2026-11-14T00:00:00Z" }]);
    fakeNow += 20000;
    plugin.changesOf("ttl.md");
    await tick();
    await tick();
    await tick();
    assert.equal(listCalls.length, 8);
    while (pendingResolvers.length > 0) pendingResolvers.shift()();
    await tick();
  } finally {
    Date.now = realNow;
  }

  // Cleanup on onunload disposes pooled GitHistory and clears caches/queues.
  plugin.onunload();
  assert.equal(gitInstances[0].disposed, true);
  assert.equal(plugin.changeCache.size, 0);
  assert.equal(plugin.changeHeadCache.size, 0);
  assert.equal(plugin.changesQueue.length, 0);
  assert.equal(plugin.changesInFlight, 0);
});

test("PERF-03: orbit-comments uses runtime/i18n only, normalizes locales and covers every key in its compiled bundle", async () => {
  const srcFiles = fs.readdirSync(srcDir).filter(file => file.endsWith(".js")).sort();
  assert.ok(srcFiles.length >= 5);

  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(srcDir, file), "utf8");
    assert.equal(text.includes("orbit-collab-core/i18n"), false, `${file} must not import legacy orbit-collab-core/i18n`);
  }

  const runtimeI18n = loadLocal(path.join(obsidianRoot, "orbit-core/runtime/i18n.js"), host);
  const loadedFiles = [];
  const loadWithRuntime = (file, overrides = {}) => {
    const resolved = path.resolve(file);
    loadedFiles.push(path.relative(obsidianRoot, resolved));
    return loadLocal(resolved, host, {
      overrides: {
        ...cm,
        "../../orbit-core/runtime/i18n": runtimeI18n,
        ...overrides,
      },
    });
  };
  const Plugin = loadWithRuntime(path.join(srcDir, "plugin.js"));

  // Verify regional language normalization ("en-US" -> "en", "zh-TW" -> "zh-CN") via plugin onload config.
  const f = documentFixture();
  const workspace = workspaceFixture(f);
  workspace.onLayoutReady = () => {};
  workspace.getActiveViewOfType = () => null;
  const instance = new Plugin();
  let configuredLang = "en-US";
  instance.app = {
    document: f,
    workspace,
    vault: { getConfig: () => configuredLang, adapter: {} },
    plugins: { plugins: {} },
  };
  instance.addCommand = () => {};
  instance.registerEditorExtension = () => {};
  instance.registerMarkdownPostProcessor = () => {};
  instance.addSettingTab = () => {};
  await instance.onload();

  configuredLang = "en-US";
  assert.equal(runtimeI18n.language(), "en");
  assert.equal(runtimeI18n.t("Save comment"), "Save comment");

  configuredLang = "zh-TW";
  assert.equal(runtimeI18n.language(), "zh-CN");
  assert.equal(runtimeI18n.t("Save comment"), "保存评论");

  instance.onunload();

  // Bundle with real bundler and verify dependency boundaries + complete key coverage.
  const bundled = await bundleCommonJs({
    entryFile: path.join(srcDir, "plugin.js"),
    sourceRoot: obsidianRoot,
    validateSyntax: true,
  });

  // Excluded monolith locales must NEVER be imported anywhere in orbit-comments/src/.
  for (const file of srcFiles) {
    const text = fs.readFileSync(path.join(srcDir, file), "utf8");
    for (const forbidden of [
      "orbit-collab-core/i18n",
      "locales/collab/identity",
      "locales/collab/decisions",
      "locales/collab/board\"",
      "locales/collab/board'",
      "locales/collab/store",
    ]) {
      assert.equal(text.includes(forbidden), false, `${file} must not import ${forbidden}`);
    }
  }
  assert.ok(bundled.modules.includes("orbit-core/runtime/i18n.js"));
  // Before wt/w3-core merges, only orbit-collab-core/{comment-panel,comment-selection,discussion}.js pull legacy ./i18n;
  // post-merge, zero modules pull it.
  const preMergeLegacyImporters = new Set([
    "orbit-collab-core/comment-panel.js",
    "orbit-collab-core/comment-selection.js",
    "orbit-collab-core/discussion.js",
  ]);
  for (const modKey of bundled.modules) {
    if (modKey.startsWith("orbit-core/locales/") || modKey.startsWith("orbit-collab-core/locales/") || modKey === "orbit-collab-core/i18n.js") continue;
    const modSource = fs.readFileSync(path.join(obsidianRoot, modKey), "utf8");
    const pullsLegacyI18n = /require\(["'](?:\.\.?\/)+orbit-collab-core\/i18n["']\)|require\(["']\.\/i18n["']\)/.test(modSource);
    if (pullsLegacyI18n) {
      assert.ok(preMergeLegacyImporters.has(modKey), `Unexpected legacy i18n importer: ${modKey}`);
    }
  }

  // Explicitly ensure runtimeI18n only holds COMMENT_CATALOGS (never legacyCatalogs) and still translates every key.
  runtimeI18n.resetCatalogs([]);
  const freshPluginModule = loadWithRuntime(path.join(srcDir, "plugin.js"));
  assert.equal(typeof freshPluginModule, "function");

  const allKeys = new Set();
  for (const modKey of bundled.modules) {
    if (modKey.startsWith("orbit-core/locales/") || modKey.startsWith("orbit-collab-core/locales/")) continue;
    const modSource = fs.readFileSync(path.join(obsidianRoot, modKey), "utf8");
    for (const key of extractLiteralTranslationKeys(modSource)) allKeys.add(key);
  }
  // Include dynamic table and wrapper keys referenced in orbit-comments/src/*.js (`CHANGED`, `POST_ERRORS`, `PASSAGE_STATES`, `SETTINGS`, `iconButton`/`relabel`).
  const extraDynamicKeys = [
    "Source or identity changed. Capture the passage again.",
    "Team settings · managed by {maintainers}",
    "Where Orbit Sync shares the team settings, the maintainers' values apply to every member and arrive here on their own; otherwise these settings stay on this device.",
    "Identity or view changed. Recapture the passage; your text is kept.",
    "Enter a comment first.",
    "The commented text was deleted.",
    "This passage appears more than once in the document.",
    "The commented text was changed or removed.",
    "1 reply",
    "{count} replies",
    "Like",
    "Dislike",
    "Select the new passage in the document, then click “Use as the new range”.",
    "Cancel",
    "Change range",
    "Not saved. Your draft is kept; review identity, source and thread revisions before retrying.",
    "All",
    "Unresolved",
    "The action failed. Refresh and try again.",
    "Comments need attention. Refresh Identity and review diagnostics.",
    "Whole document",
    "Collapse thread",
    "Comment on the selection or the whole document",
    "Show all comments on the Board",
    "Enable Orbit Board to see all comments.",
    "Show changes by other members",
  ];
  for (const key of extraDynamicKeys) allKeys.add(key);

  const missing = [...allKeys].filter(key => !runtimeI18n.hasTranslation(key));
  assert.deepEqual(missing, [], `Missing translations in orbit-comments bundle: ${missing.join(" | ")}`);
});
