"use strict";

const { createObsidian } = require("../../../orbit-testkit/obsidian.mjs");

const deferred = () => Promise.withResolvers();
const ID = "orbit-identity", DIR = ".obsidian/plugins/" + ID;

function fakeServices(state, { Journal: RealJournal }, { PathMoves: RealPathMoves }) {
  class Journal {
    constructor(config) {
      new RealJournal(config);
      this.config = config; this.records = new Map(); this.revisionValue = 0; state.journal = this;
    }
    async refresh(spec) {
      state.journalRefreshes.push(spec === undefined ? null : spec);
      state.activeRefreshes++;
      state.maxRefreshes = Math.max(state.maxRefreshes, state.activeRefreshes);
      try {
        if (state.journalHook) await state.journalHook(spec);
        if (state.refreshFailure) throw new Error("Journal read failed");
      } finally { state.activeRefreshes--; }
    }
    async mutate(kind, id, patch, opts) {
      if (state.mutationHook) await state.mutationHook();
      if (state.mutationFailure) throw new Error("Journal append failed");
      const record = { kind, id, values: { ...patch }, heads: [], conflicts: {}, history: [] };
      state.writes.push({ kind, id, patch, opts, actor: this.config.actor() });
      this.records.set(`${kind}/${id}`, record);
      this.revisionValue++;
      this.config.onChange();
      return record;
    }
    storeChanged(paths) {
      state.storeChanges.push(Array.isArray(paths) ? [...paths] : null);
      return !Array.isArray(paths) || paths.some(item => !state.heldPaths.has(item));
    }
    warming(keys) { state.warmings.push(keys); return state.warmingBatch || Promise.resolve(true); }
    list(kind) { return [...this.records.values()].filter(record => record.kind === kind); }
    get(kind, id) { return this.records.get(`${kind}/${id}`) || null; }
    errors() { return state.journalErrors; }
    revision() { return this.revisionValue; }
    notices() { return []; }
    capacity() { return { active: 0, limit: 50000, warning: "" }; }
    async dispose() {}
  }
  class WorkspaceService {
    constructor(plugin) {
      this.plugin = plugin; this.roster = []; this.records = new Map(); this.recordsRevision = 0; this.persistenceIssue = "";
      this.scope = { version: 1, rosterSource: "", watchedFolders: [""], excludedFolders: [] }; this.personalPaths = new Set();
      this.published = deferred(); state.workspace = this;
    }
    get size() { return this.records.size; }
    list() { return [...this.records.values()]; }
    get(id) { return this.records.get(id) || null; }
    has(id) { return this.records.has(id); }
    whenPublished() { return this.published.promise; }
    allowedSource(sourcePath) { state.calls.push(`workspace.allowedSource:${sourcePath}`); return false; }
    async loadScope() { state.calls.push("workspace.loadScope"); if (state.scopeFailure) throw new Error(state.scopeFailure); }
    async scan() { state.calls.push("workspace.scan"); }
    async syncDiscussionProjections() { state.calls.push("workspace.projections"); }
    forgetBaseline() { state.calls.push("workspace.forgetBaseline"); }
    schedule() {}
    quarantined() { return []; }
    dispose() {}
  }
  class IdentityExtension {
    constructor(plugin) { this.plugin = plugin; this.ready = false; this.memberFolders = {}; this.failed = new Set(); state.extension = this; }
    registerEditor() { state.calls.push("extension.registerEditor"); }
    async start() {
      state.calls.push("extension.start");
      if (this.plugin.settingsTrusted === false) throw new Error("Repair local exclusion settings and reload Identity before automatic collaboration starts.");
      await this.stage("journal", () => this.plugin.refresh({ identity: !this.plugin.identityAttempted }));
    }
    async resume() {
      state.calls.push("extension.resume");
      if (this.failed.has("journal")) await this.stage("journal", () => { if (this.plugin.journalError) throw new Error(this.plugin.journalError); });
    }
    async stage(name, work) {
      try { await work(); this.failed.delete(name); if (name === "journal") this.ready = true; }
      catch { this.failed.add(name); }
    }
    async join() {}
    foldersStale() { return false; }
    dispose() { if (state.extensionDisposeFailure) throw new Error(state.extensionDisposeFailure); }
    planText(text) { return text; }
    sectionOf() { return "human"; }
  }
  class ReminderService {
    constructor() { this.started = false; state.reminders = this; }
    async start() { state.calls.push("reminders.start"); if (state.remindersGate) await state.remindersGate; this.started = true; }
    list() { if (!this.started) throw Object.assign(new Error("Local reminders are not ready."), { notReady: true }); return []; }
    keepAlive() {}
    dispose() {}
    accountStore() { return state.accountStore || null; }
  }
  class PathMoves extends RealPathMoves {
    constructor(options) { super({ ...options, index: null }); state.moves = this; }
    async start() { state.calls.push("moves.start"); }
  }
  class DocumentLifecycle {
    async start() { state.calls.push("lifecycle.start"); }
    retry() {}
    status(value) { return { state: "unknown", path: value }; }
    history() { return []; }
    deletedPaths() { return []; }
    layoutSwitched() {}
    dispose() {}
  }
  class ReviewService {
    list() { return []; }
  }
  return { Journal, WorkspaceService, IdentityExtension, ReminderService, PathMoves, DocumentLifecycle, ReviewService };
}

async function createIdentityHost(t, options = {}) {
  const state = {
    login: options.login === undefined ? "octocat" : options.login,
    stamp: options.stamp === undefined ? "stamp-1" : options.stamp,
    identityReads: 0, journalRefreshes: [], journalErrors: [], calls: [], activeRefreshes: 0, maxRefreshes: 0,
    writes: [], storeChanges: [], heldPaths: new Set(), warmings: [],
  };
  const journal = {
    async readIdentity(root) {
      state.identityReads++;
      if (state.identityHook) await state.identityHook(root);
      if (state.identityFailure) throw new Error(state.identityFailure);
      return state.login;
    },
  };
  const services = {
    workspace: {}, "identity-extension": {}, reminders: { LATE_CATEGORIES: [] }, "path-moves": {}, "document-lifecycle": {}, review: {},
  };
  const overrides = {
    "../../orbit-core/collab/journal": journal,
    ...Object.fromEntries(Object.entries(services).map(([key, value]) => ["../../orbit-collab-core/" + key, value])),
    "../../orbit-core/node/git-config-stamp": { identityStamp: async () => { state.stampReads = (state.stampReads || 0) + 1; if (state.stampFailure) throw new Error(state.stampFailure); return state.stamp; } },
    "../../orbit-collab-core/git-history": { watchHead: ({ onChange }) => { state.headChanged = onChange; return () => { state.headChanged = null; }; }, useGitLogger() {}, GitHistory: class {}, gitBinary: async () => "git" },
  };
  for (const name of options.realServices || []) delete overrides["../../orbit-collab-core/" + name];
  const host = createObsidian({
    overrides,
    files: {
      [DIR + "/data.json"]: JSON.stringify({ language: "en", ...options.settings }),
      ...Object.fromEntries((options.folders || []).map(folder => [folder + "/", ""])),
      ...options.files,
    },
  });
  const { app, vault, workspace, clock, disk, dom } = host;
  const { source, globalThis: realm } = host.sandbox();
  const win = dom.window;
  const { createStartupScheduler, STARTUP_REGISTRY_KEY } = source("orbit-core/runtime/startup.js");
  const scheduler = app[STARTUP_REGISTRY_KEY] = createStartupScheduler(app);
  const fakes = fakeServices(state, source("orbit-core/collab/journal.js"), source("orbit-collab-core/path-moves.js"));
  journal.Journal = fakes.Journal;
  Object.assign(services.workspace, { WorkspaceService: fakes.WorkspaceService });
  Object.assign(services["identity-extension"], { IdentityExtension: fakes.IdentityExtension });
  Object.assign(services.reminders, { ReminderService: fakes.ReminderService });
  Object.assign(services["path-moves"], { PathMoves: fakes.PathMoves });
  Object.assign(services["document-lifecycle"], { DocumentLifecycle: fakes.DocumentLifecycle });
  Object.assign(services.review, { ReviewService: fakes.ReviewService });
  const Identity = source("orbit-identity/src/plugin.js");
  const manifest = { ...source("orbit-identity/manifest.json"), dir: DIR };
  const storage = win.localStorage;
  for (const [key, value] of Object.entries(options.storage || {})) storage.setItem(key, value);
  if (options.plugins) Object.assign(app.plugins, options.plugins, { plugins: { ...options.plugins.plugins } });
  const make = () => {
    const plugin = new Identity(app, manifest);
    app.plugins.plugins[ID] = plugin;
    const loadData = plugin.loadData.bind(plugin);
    plugin.loadData = async () => { if (state.loadDataGate) await state.loadDataGate; return loadData(); };
    return plugin;
  };
  const plugin = make();
  t.after(async () => {
    app.plugins.plugins[ID]?.unload();
    scheduler.dispose();
    await clock.advance(0);
    await host.dispose();
    await clock.settle();
    clock.assertIdle();
  });
  await vault.load();
  await app.metadataCache.initialize();
  await app.metadataCache.flush();
  const start = disk.log.length;
  const triggers = [];
  const trigger = workspace.trigger.bind(workspace);
  workspace.trigger = (name, ...args) => { triggers.push({ name, args, api: plugin.api }); trigger(name, ...args); };
  const settle = () => clock.advance(0);
  return {
    ...host, win, state, plugin, make, source, realm, triggers, settle,
    async layout() { await workspace.loadLayout(); await settle(); },
    focus: () => win.dispatchEvent(new win.Event("focus")),
    modal: () => [...host.modals].at(-1),
    storage: () => ({ ...storage }),
    count: name => triggers.filter(entry => entry.name === name).length,
    io: () => disk.log.slice(start),
    triggerFile(name, path, old) {
      const file = vault.getAbstractFileByPath(path) || new host.obsidian.TFile(vault, path);
      file.stat ??= { mtime: clock.now(), size: 1 };
      vault.trigger(name, file, old);
    },
  };
}

module.exports = { createIdentityHost, deferred };
