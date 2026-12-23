import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const collabDir = path.resolve(here, "..");
const { loadLocal } = require("./load.cjs");
const i18n = require("../../orbit-core/runtime/i18n");
const { STARTUP_REGISTRY_KEY } = require("../../orbit-core/runtime/startup");

const obsidian = {
  MarkdownView: class {},
  Modal: class { constructor(app) { this.app = app; } open() {} close() {} },
  EditorSuggest: class { constructor(app) { this.app = app; } close() {} },
  FuzzySuggestModal: class {},
  Notice: class {},
  setIcon() {},
  parseYaml: () => ({}),
};
const overrides = { "../orbit-core/runtime/i18n": i18n, "./i18n": i18n };
const { IdentityExtension } = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian, { overrides });

const settle = async (rounds = 6) => { for (let round = 0; round < rounds; round += 1) await new Promise(resolve => setImmediate(resolve)); };
const deferred = () => { let resolve, reject; const promise = new Promise((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; };

function harness() {
  const listeners = new Map();
  const files = new Map();
  const calls = { refresh: 0, loadScope: 0, workspaceStart: 0, scan: 0, schedule: 0, mutate: 0, syncFolders: 0, suggest: 0, postProcessor: 0 };
  const signals = [], resets = [], issues = {};
  const app = {
    vault: {
      configDir: ".obsidian",
      adapter: {
        getBasePath: () => "/tmp/synthetic-vault",
        exists: async p => files.has(p),
        read: async p => { if (!files.has(p)) throw new Error(`ENOENT: ${p}`); return files.get(p); },
        write: async (p, text) => { files.set(p, text); },
      },
      create: async p => ({ path: p }),
      getAbstractFileByPath: () => null,
      getMarkdownFiles: () => [],
      on: (name, callback) => ({ name, callback }),
      offref() {},
    },
    workspace: {
      on(name, callback) { listeners.set(name, [...(listeners.get(name) || []), callback]); return { name, callback }; },
      trigger(name, ...args) { for (const callback of listeners.get(name) || []) callback(...args); },
      getLeavesOfType: () => [],
      containerEl: null,
    },
    metadataCache: { on: () => ({}) },
    plugins: { plugins: {}, enabledPlugins: new Set() },
  };
  app[STARTUP_REGISTRY_KEY] = Object.freeze({
    schedule: async task => task({ signal: null, missed: [] }),
    signal: name => { signals.push(name); },
    reset: name => { resets.push(name); },
    when: async () => true,
    reached: name => signals.includes(name),
  });
  const workspace = {
    scope: { excludedFolders: [] },
    personalPaths: new Set(),
    documents: new Map(),
    scopeError: "",
    async loadScope() { calls.loadScope += 1; },
    async start() { calls.workspaceStart += 1; },
    async scan() { calls.scan += 1; },
    schedule() { calls.schedule += 1; },
    schedulePacking() {},
    assertWrite() {},
    dispose() {},
  };
  const plugin = {
    app,
    settings: { autoAttributeNewNotes: true },
    settingsTrusted: true,
    identityAttempted: true,
    journalError: "",
    identityError: "",
    journal: { get: () => null, errors: () => [] },
    workspaceService: workspace,
    getActor: () => "alice",
    getMembers: () => [],
    validateNotePath: p => p,
    async refresh() { calls.refresh += 1; },
    async mutate() { calls.mutate += 1; },
    changed() {},
    setIssue(key, error) {
      const message = error ? error.message : "";
      if ((issues[key] || "") === message) return;
      if (message) issues[key] = message; else delete issues[key];
      app.workspace.trigger("orbit-identity:changed");
    },
    notifyError() {},
    registerEvent() {},
    registerEditorSuggest() { calls.suggest += 1; },
    registerMarkdownPostProcessor() { calls.postProcessor += 1; },
    registerEditorExtension() {},
  };
  return { app, plugin, workspace, files, calls, signals, resets, issues };
}

function extensionOf(h) {
  const extension = new IdentityExtension(h.plugin);
  extension.syncFolders = async () => { h.calls.syncFolders += 1; };
  return extension;
}

describe("Identity's start", () => {
  const previousObserver = globalThis.MutationObserver;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  process.on("exit", () => { globalThis.MutationObserver = previousObserver; });

  it("keeps the workspace, the mention editor and attribution's capture running when the first journal load fails", { timeout: 5000 }, async () => {
    const h = harness();
    h.plugin.refresh = async () => {
      h.calls.refresh += 1;
      h.plugin.journalError = "The collaboration journal has 1 diagnostic(s).";
      throw new Error(h.plugin.journalError);
    };
    const extension = extensionOf(h);
    await extension.start();
    assert.equal(h.calls.workspaceStart, 1);
    assert.equal(h.calls.suggest, 1);
    assert.equal(h.calls.postProcessor, 1);
    assert.equal(h.app.vault.create, extension.attribution.wrappedCreate);
    assert.equal(extension.ready, false);
    assert.deepEqual(h.signals, ["identity:workspace"]);
    extension.dispose();
  });

  it("completes the journal stage, the member join and attribution once a later refresh is healthy", { timeout: 5000 }, async () => {
    const h = harness();
    h.plugin.refresh = async () => { h.plugin.journalError = "A journal file is half written."; throw new Error(h.plugin.journalError); };
    const extension = extensionOf(h);
    await extension.start();
    assert.equal(h.calls.mutate, 0);
    h.plugin.journalError = "";
    h.app.workspace.trigger("orbit-identity:changed");
    await settle();
    assert.equal(extension.ready, true);
    assert.equal(h.calls.mutate, 1);
    assert.equal(h.calls.syncFolders, 1);
    assert.ok(h.signals.includes("identity:journal"));
    extension.dispose();
  });

  it("starts although an earlier build left a corrupt creation baseline", { timeout: 5000 }, async () => {
    const h = harness();
    h.files.set(".obsidian/plugins/orbit-identity/creation-baseline.json", "{ \"schema\": 1, \"paths\": [");
    const extension = extensionOf(h);
    await extension.start();
    assert.equal(extension.ready, true);
    assert.equal(h.calls.workspaceStart, 1);
    assert.equal(h.files.get(".obsidian/plugins/orbit-identity/creation-baseline.json"), "{ \"schema\": 1, \"paths\": [");
    extension.dispose();
  });

  it("starts the workspace after the journal's first load, never after the member join", { timeout: 5000 }, async () => {
    const h = harness();
    const journal = deferred(), joined = deferred();
    h.plugin.refresh = () => { h.calls.refresh += 1; return journal.promise; };
    h.plugin.mutate = () => { h.calls.mutate += 1; return joined.promise; };
    const extension = extensionOf(h);
    const started = extension.start();
    await settle();
    assert.equal(h.calls.workspaceStart, 0);
    journal.resolve();
    await settle();
    const workspaceStartedBeforeJoin = h.calls.workspaceStart;
    joined.resolve();
    await started;
    assert.equal(workspaceStartedBeforeJoin, 1);
    assert.equal(h.calls.mutate, 1);
    extension.dispose();
  });

  it("publishes the workspace's restored index before the journal's first load, and starts its scan only after that load", { timeout: 5000 }, async () => {
    const h = harness();
    const journal = deferred();
    let restores = 0;
    h.workspace.restore = async () => { restores += 1; return true; };
    h.plugin.refresh = () => { h.calls.refresh += 1; return journal.promise; };
    const extension = extensionOf(h);
    const started = extension.start();
    await settle();
    assert.equal(restores, 1);
    assert.ok(h.signals.includes("identity:workspace"), "the restored index is the workspace stage's first publication");
    assert.equal(h.calls.workspaceStart, 0, "the scan waits for the roster that the journal's first load brings");
    journal.resolve();
    await started;
    assert.equal(h.calls.workspaceStart, 1);
    extension.dispose();
  });

  it("signals identity:workspace before the journal's first load only when the workspace restored an index", { timeout: 5000 }, async () => {
    const h = harness();
    const journal = deferred();
    h.workspace.restore = async () => false;
    h.plugin.refresh = () => { h.calls.refresh += 1; return journal.promise; };
    const extension = extensionOf(h);
    const started = extension.start();
    await settle();
    assert.equal(h.signals.includes("identity:workspace"), false);
    journal.resolve();
    await started;
    assert.ok(h.signals.includes("identity:workspace"));
    extension.dispose();
  });

  it("scans at once when the workspace's own start fails before its first scan", { timeout: 5000 }, async () => {
    const h = harness();
    h.workspace.start = async () => { h.calls.workspaceStart += 1; throw new Error("Resolve journal diagnostics before writing."); };
    const extension = extensionOf(h);
    await extension.start();
    assert.equal(h.calls.scan, 1);
    assert.ok(h.signals.includes("identity:workspace"));
    assert.equal(h.issues["workspace-start"], undefined);
    extension.dispose();
  });

  it("reports a workspace that cannot scan and scans again when Identity's state changes", { timeout: 5000 }, async () => {
    const h = harness();
    let scanFails = true;
    h.workspace.start = async () => { h.calls.workspaceStart += 1; throw new Error("Shared scope is being validated; wait before scanning or writing."); };
    h.workspace.scan = async () => { h.calls.scan += 1; if (scanFails) throw new Error("Watched scope changed during scanning. Refresh before continuing."); };
    const extension = extensionOf(h);
    await extension.start();
    assert.match(h.issues["workspace-start"], /Watched scope changed/);
    assert.equal(h.signals.includes("identity:workspace"), false);
    scanFails = false;
    h.app.workspace.trigger("orbit-workspace:changed");
    await settle();
    assert.equal(h.issues["workspace-start"], undefined);
    assert.ok(h.signals.includes("identity:workspace"));
    extension.dispose();
  });

  it("tries a failed member join again when Identity's state changes, and clears its issue", { timeout: 5000 }, async () => {
    const h = harness();
    let joinFails = true;
    h.plugin.mutate = async () => { h.calls.mutate += 1; if (joinFails) throw new Error("The journal could not write the member card."); };
    const extension = extensionOf(h);
    await extension.start();
    await settle();
    assert.equal(h.calls.workspaceStart, 1);
    assert.equal(h.calls.mutate, 1);
    assert.match(h.issues["member-join"], /member card/);
    joinFails = false;
    h.app.workspace.trigger("orbit-identity:changed");
    await settle();
    assert.equal(h.issues["member-join"], undefined);
    assert.equal(h.calls.mutate, 2);
    extension.dispose();
  });

  it("scans again when the member join registers a task note that the first scan did not index", { timeout: 5000 }, async () => {
    const h = harness();
    const joined = deferred();
    const extension = extensionOf(h);
    extension.syncFolders = async () => {
      h.calls.syncFolders += 1;
      await joined.promise;
      h.workspace.personalPaths.add("Members/Alice (@alice)/任务与待办.md");
    };
    await extension.start();
    assert.equal(h.calls.schedule, 0);
    joined.resolve();
    await settle();
    assert.equal(h.calls.schedule, 1);
    extension.dispose();
  });

  it("does not scan again after a join whose task note the workspace already indexed", { timeout: 5000 }, async () => {
    const h = harness();
    h.workspace.personalPaths.add("Members/Alice (@alice)/任务与待办.md");
    h.workspace.documents.set("Members/Alice (@alice)/任务与待办.md", {});
    const extension = extensionOf(h);
    await extension.start();
    await settle();
    assert.equal(h.calls.schedule, 0);
    extension.dispose();
  });

  it("registers the mention editor and wraps Vault.create once, however often start runs", { timeout: 5000 }, async () => {
    const h = harness();
    const extension = extensionOf(h);
    const original = h.app.vault.create;
    await extension.start();
    await extension.start();
    assert.equal(h.calls.suggest, 1);
    assert.equal(h.calls.postProcessor, 1);
    assert.equal(h.calls.workspaceStart, 1);
    extension.dispose();
    assert.equal(h.app.vault.create, original);
  });

  it("joins one member card at a time when Identity asks while the start still joins", { timeout: 5000 }, async () => {
    const h = harness();
    const records = new Map();
    h.plugin.journal.get = (kind, id) => records.get(`${kind}/${id}`) || null;
    const write = deferred();
    h.plugin.mutate = async (kind, id) => { h.calls.mutate += 1; await write.promise; records.set(`${kind}/${id}`, { id }); };
    const extension = extensionOf(h);
    const started = extension.start();
    await settle();
    const second = extension.join();
    write.resolve();
    await started;
    await second;
    await settle();
    assert.equal(h.calls.mutate, 1);
    extension.dispose();
  });

  it("resets the milestones it signalled when Identity unloads", { timeout: 5000 }, async () => {
    const h = harness();
    const extension = extensionOf(h);
    await extension.start();
    await settle();
    assert.deepEqual([...h.signals].sort(), ["identity:journal", "identity:workspace"]);
    extension.dispose();
    assert.deepEqual([...h.resets].sort(), ["identity:journal", "identity:workspace"]);
  });

  it("a note's inherited workspace and Split View's load state follow its API or the previous build", t => {
    const h = harness(), extension = extensionOf(h), file = { path: "Notes/a.md" };
    t.after(() => extension.dispose());
    h.app.vault.getAbstractFileByPath = p => p === file.path ? file : null;
    h.app.plugins.enabledPlugins.add("orbit-split-explorer");
    const split = { _loaded: true, settings: { property: "workspace" }, classifier: { inheritedSection: () => "agent" } };
    h.app.plugins.plugins["orbit-split-explorer"] = split;
    assert.equal(extension.locationOf(file.path), "agent");
    split.settings.property = "other";
    assert.equal(extension.locationOf(file.path), null);
    split.api = { isLoaded: () => false, sectionOf: () => "agent", inheritedWorkspace: f => f === file ? "human" : null };
    assert.equal(extension.sectionOf(file.path), null);
    split.api.isLoaded = () => true;
    split._loaded = false;
    assert.equal(extension.sectionOf(file.path), "agent");
    assert.equal(extension.locationOf(file.path), "human");
    split.settings.property = "workspace";
    split.api.inheritedWorkspace = () => null;
    assert.equal(extension.locationOf(file.path), null, "no inherited workspace is conclusive");
  });

  it("reports an Orbit Split View that stays enabled but unloaded, and clears the report once it loads", { timeout: 5000 }, async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-22T08:00:00.000Z") });
    try {
      const h = harness();
      const split = { _loaded: false, api: { sectionOf: () => "human" } };
      h.app.plugins.enabledPlugins.add("orbit-split-explorer");
      h.app.plugins.plugins["orbit-split-explorer"] = split;
      const extension = extensionOf(h);
      await extension.start();
      assert.equal(extension.sectionOf("Notes/a.md"), null);
      assert.equal(h.issues["split-view"], undefined);
      mock.timers.tick(30000);
      assert.equal(extension.sectionOf("Notes/a.md"), null);
      assert.match(h.issues["split-view"], /Orbit Split View did not load/);
      split._loaded = true;
      assert.equal(extension.sectionOf("Notes/a.md"), "human");
      assert.equal(h.issues["split-view"], undefined);
      extension.dispose();
    } finally { mock.timers.reset(); }
  });

  it("reads the Git identity again at the first journal load only when Identity's own startup has not tried it", { timeout: 5000 }, async () => {
    for (const attempted of [true, false]) {
      const h = harness(), options = [];
      h.plugin.identityAttempted = attempted;
      h.plugin.refresh = async value => { options.push(value); };
      const extension = extensionOf(h);
      await extension.start();
      assert.deepEqual(options, [{ identity: !attempted }]);
      extension.dispose();
    }
  });

  it("refuses to start while the local exclusion settings are untrusted", { timeout: 5000 }, async () => {
    const h = harness();
    h.plugin.settingsTrusted = false;
    const extension = extensionOf(h);
    await assert.rejects(extension.start(), /Repair local exclusion settings/);
    assert.equal(h.calls.workspaceStart, 0);
    assert.equal(h.calls.suggest, 0);
  });
});
