"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

const source = fs.readFileSync(path.join(__dirname, "../src/plugin.js"), "utf8");
globalThis.MutationObserver ??= class { observe() {} disconnect() {} };

class Element {
  constructor(options = {}) {
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.handlers = {};
    this.text = options.text || "";
    this.className = options.cls || "";
    this.hidden = false;
    this.style = { setProperty() {} };
    this.ownerDocument = { createElement: () => new Element() };
    this.classList = {
      add: (...ns) => { this.className = [...new Set(`${this.className} ${ns.join(" ")}`.trim().split(/\s+/))].join(" "); },
      remove: (...ns) => { this.className = this.className.split(/\s+/).filter(n => n && !ns.includes(n)).join(" "); },
      contains: n => this.className.split(/\s+/).includes(n),
      toggle: (n, f) => { const on = f === undefined ? !this.classList.contains(n) : Boolean(f); if (on) this.classList.add(n); else this.classList.remove(n); return on; },
    };
  }
  appendChild(node) { this.children.push(node); return node; }
  addClass(...ns) { this.classList.add(...ns); }
  setAttribute(key, value) { this.attributes[key] = value; }
  setText(text) { this.text = text; }
  empty() { this.children = []; this.text = ""; }
  replaceChildren(...nodes) { this.children = [...nodes]; this.text = ""; }
  remove() { this.removed = true; }
  addEventListener(name, handler) { this.handlers[name] = handler; }
  removeEventListener(name) { delete this.handlers[name]; }
  createEl(tag, options) { const el = new Element(options); el.tag = tag; this.children.push(el); return el; }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
}

class Control {
  constructor() { this.inputEl = new Element(); }
  setValue(value) { this.value = value; return this; }
  setPlaceholder() { return this; }
  addOption() { return this; }
  setButtonText(value) { this.text = value; return this; }
  setDisabled(value) { this.disabled = value; return this; }
  setCta() { return this; }
  onChange(handler) { this.change = handler; return this; }
  onClick(handler) { this.click = handler; return this; }
}

class Setting {
  constructor(parent) { this.settingEl = parent.createDiv(); this.controls = []; parent.settings = [...(parent.settings || []), this]; }
  setName(name) { this.name = name; return this; }
  setDesc() { return this; }
  addControl(callback) { const control = new Control(); this.controls.push(control); callback(control); return this; }
  addText(callback) { return this.addControl(callback); }
  addTextArea(callback) { return this.addControl(callback); }
  addButton(callback) { return this.addControl(callback); }
  addToggle(callback) { return this.addControl(callback); }
  addDropdown(callback) { return this.addControl(callback); }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fixture(options = {}) {
  const state = {
    login: options.login === undefined ? "octocat" : options.login,
    identityReads: 0, notices: [], triggers: [], subscriptions: new Map(), intervals: new Map(),
    journalErrors: [], refreshes: 0, activeRefreshes: 0, maxRefreshes: 0,
    writes: [], created: [], existsCalls: [], settingsWrites: [], modals: [], files: new Map(),
    diskPaths: new Set(), reads: 0,
  };
  const window = new Element();
  window.setInterval = (callback, delay) => { const id = state.intervals.size + 1; state.intervals.set(id, { callback, delay }); return id; };
  window.clearInterval = (id) => state.intervals.delete(id);
  Object.assign(window, { setTimeout, clearTimeout });
  class TFolder { constructor(folderPath) { this.path = folderPath; } }
  state.files.set("Notes", new TFolder("Notes"));
  class HostPlugin {
    constructor() { this.cleanups = []; this.commands = []; }
    async loadData() { if (options.loadError) throw new Error("Cannot read local settings"); return { language: "en", ...options.settings }; }
    async saveData(data) { if (state.saveFailure) throw new Error("Disk full"); state.settingsWrites.push(data); }
    register(cleanup) { this.cleanups.push(cleanup); }
    registerInterval(id) { this.cleanups.push(() => window.clearInterval(id)); }
    registerDomEvent(element, name, handler) { element.addEventListener(name, handler); this.cleanups.push(() => element.removeEventListener(name, handler)); }
    registerEvent(ref) { this.cleanups.push(() => this.app.workspace.offref(ref)); }
    registerEditorSuggest(suggest) { state.editorSuggests = [...(state.editorSuggests || []), suggest]; }
    registerMarkdownPostProcessor(processor) { state.postProcessors = [...(state.postProcessors || []), processor]; }
    registerEditorExtension() {}
    addCommand(command) { this.commands.push(command); }
    addStatusBarItem() { return new Element(); }
    addSettingTab(tab) { this.tab = tab; }
    unload() { this.onunload(); for (const cleanup of this.cleanups) cleanup(); }
  }
  class HostModal {
    constructor(app) { this.app = app; this.contentEl = new Element(); this.modalEl = new Element(); this.titleEl = new Element(); }
    open() { state.modals.push(this); this.onOpen(); }
    close() { this.onClose(); }
  }
  class Journal {
    constructor(config) { this.config = config; state.journal = this; this.records = new Map(); }
    async refresh() {
      state.refreshes++;
      state.activeRefreshes++;
      state.maxRefreshes = Math.max(state.maxRefreshes, state.activeRefreshes);
      try {
        if (state.refreshHook) await state.refreshHook();
        if (state.refreshFailure) throw new Error("Journal read failed");
      } finally { state.activeRefreshes--; }
    }
    list(kind) { return [...this.records.values()].filter((record) => record.kind === kind); }
    get(kind, id) { return this.records.get(`${kind}/${id}`) || null; }
    errors() { return state.journalErrors; }
    async mutate(kind, id, patch, opts) {
      if (state.mutationHook) await state.mutationHook();
      if (state.mutationFailure) throw new Error("Journal append failed");
      const record = { kind, id, values: { ...patch }, heads: [], conflicts: {}, history: [] };
      state.writes.push({ kind, id, patch, opts, actor: this.config.actor() });
      this.records.set(`${kind}/${id}`, record);
      this.config.onChange();
      return record;
    }
  }
  const obsidian = {
    Plugin: HostPlugin, Modal: HostModal, Setting, TFolder, setIcon() {},
    EditorSuggest: class {}, FuzzySuggestModal: class {}, MarkdownView: class {}, TFile: class {},
    PluginSettingTab: class { constructor(app) { this.app = app; this.containerEl = new Element(); } },
    Notice: class { constructor(message) { state.notices.push(message); } },
  };
  const core = {
    Journal,
    async readIdentity(base) {
      assert.equal(base, "/synthetic/vault");
      state.identityReads++;
      if (state.identityFailure) throw new Error("Git identity read failed");
      if (state.identityHook) await state.identityHook();
      return state.login;
    },
    validLogin: (login) => typeof login === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(login) && login.length <= 39,
    safeNotePath: (notePath) => notePath !== "core-denied.md",
  };
  const module = { exports: {} };
  const sandbox = vm.createContext({ window, console, setTimeout, clearTimeout, AbortController });
  const factory = new vm.Script(`(function(require, module, exports) { ${source}\n})`, { filename: "plugin.js" }).runInContext(sandbox);
  const i18n = loadLocal(path.resolve(__dirname, "../../orbit-core/runtime/i18n.js"), obsidian);
  const realVaultPaths = loadLocal(path.resolve(__dirname, "../../orbit-core/storage/vault-paths.js"), obsidian, { core });
  const vaultPathsOverride = { ...realVaultPaths, safeNotePath: core.safeNotePath };
  const overrides = {
    "../../orbit-collab-core/i18n": i18n,
    "../orbit-collab-core/i18n": i18n,
    "./i18n": i18n,
    "../../orbit-core/runtime/i18n": i18n,
    "../runtime/i18n": i18n,
    "../../orbit-core/collab/journal": core,
    "../../orbit-core/storage/vault-paths": vaultPathsOverride,
  };
  factory((name) => {
    if (name === "obsidian") return obsidian;
    if (name === "./core" || name === "../../orbit-core/collab/journal") return core;
    if (overrides[name]) return overrides[name];
    if (name.startsWith("node:")) return require(name);
    if (name.startsWith("../../orbit-collab-core/") || name.startsWith("../../orbit-core/") || /^\.\/[a-z-]+$/.test(name)) {
      return loadLocal(path.resolve(__dirname, "../src", `${name}.js`), obsidian, { core, overrides });
    }
    throw new Error(`Unexpected runtime import: ${name}`);
  }, module, module.exports);
  const plugin = new module.exports();
  plugin.app = {
    plugins: { plugins: { "orbit-identity": plugin } },
    metadataCache: { isUserIgnored: (notePath) => notePath.startsWith("Ignored/"), on: (name, callback) => ({ name, callback }) },
    vault: {
      adapter: {
        getBasePath: () => "/synthetic/vault",
        async exists(notePath) { state.existsCalls.push(notePath); return state.diskPaths.has(notePath); },
      },
      getAbstractFileByPath: (notePath) => state.files.get(notePath) || null,
      async create(notePath, contents) {
        if (state.files.has(notePath) || state.diskPaths.has(notePath)) throw new Error("File already exists");
        if (state.createFailure) throw new Error("Cannot create note");
        const file = { path: notePath };
        state.created.push({ path: notePath, contents });
        state.files.set(notePath, file);
        return file;
      },
      read() { state.reads++; throw new Error("Existing notes must never be read"); },
      on() { throw new Error("Native workspace hooks must wait for layout readiness in this adapter fixture"); },
      modify() { throw new Error("Existing notes must never be modified"); },
    },
    workspace: {
      onLayoutReady(callback) { state.layoutReady = callback; },
      on(name, callback) { const ref = { name, callback }; state.subscriptions.set(ref, true); return ref; },
      offref(ref) { state.subscriptions.delete(ref); },
      trigger(name) { state.triggers.push({ name, actor: plugin.getActor(), api: plugin.api }); },
      getLeavesOfType: () => [],
      getLeaf() { return { async openFile(file) { state.opened = file; } }; },
    },
  };
  return { plugin, state, window, TFolder };
}

async function loaded(options) {
  const setup = fixture(options);
  await setup.plugin.onload();
  await setup.plugin.refresh({ identity: true });
  return setup;
}

test("publishes contract v1 API without writes or polls before layout-ready, and a focus re-reads only the Git identity", async (t) => {
  const { plugin, state, window } = await loaded();
  t.after(() => plugin.unload());
  assert.equal(plugin.api.version, 1);
  assert.equal(plugin.api.getActor(), "octocat");
  assert.equal(state.identityReads, 1);
  assert.equal(state.writes.length, 0);
  assert.equal(state.created.length, 0);
  assert.equal(state.reads, 0);
  assert.equal(state.intervals.size, 0, "no poll runs before the layout");
  assert.deepEqual([...state.subscriptions.keys()].map(ref => ref.name).sort(),
    ["file-menu", "file-open", "layout-change", "orbit-access:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-language:changed", "orbit-workspace:changed"],
    "before the layout Identity listens only for its file menu and the redraws of the mention editor and the identity fields it registered");
  assert.equal(state.editorSuggests?.length, 1, "the mention suggestions need no startup step");
  window.handlers.focus();
  assert.equal(plugin.identityCheck, undefined, "a focus before the layout stage leaves the identity to the layout stage");
  plugin.layoutStarted = true;
  const refreshes = state.refreshes;
  state.login = "new-login";
  window.handlers.focus();
  await plugin.identityCheck;
  assert.equal(plugin.api.getActor(), "new-login");
  assert.equal(state.identityReads, 2);
  assert.equal(state.refreshes, refreshes, "a focus reads the Git identity, never the journal");
  assert.equal(plugin.statusEl.dataset.state, "ready");
});

test("refresh coalesces API/poll callers and focus queues at most one Git follow-up", async (t) => {
  const { plugin, state, window } = await loaded();
  t.after(() => plugin.unload());
  const gate = deferred();
  const started = deferred();
  const before = state.refreshes;
  state.refreshHook = async () => { started.resolve(); await gate.promise; };
  const first = plugin.api.refresh();
  await started.promise;
  const second = plugin.api.refresh();
  assert.equal(first, second);
  plugin.layoutStarted = true;
  window.handlers.focus();
  const focusCheck = plugin.identityCheck;
  window.handlers.focus();
  assert.equal(plugin.identityCheck, focusCheck, "focuses during one check share it");
  assert.equal(state.activeRefreshes, 1);
  gate.resolve();
  await first;
  await focusCheck;
  assert.equal(state.maxRefreshes, 1);
  assert.equal(state.refreshes, before + 1);
  assert.equal(state.identityReads, 2);
});

test("poll refresh waits for an in-flight mutation and its core refresh-before-append", async (t) => {
  const { plugin, state } = await loaded();
  t.after(() => plugin.unload());
  const gate = deferred();
  const started = deferred();
  state.mutationHook = async () => { started.resolve(); await gate.promise; };
  const writing = plugin.api.mutate("member", "octocat", { label: "Octocat" });
  await started.promise;
  const before = state.refreshes;
  const polling = plugin.api.refresh();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(state.refreshes, before, "poll must not enter the journal while a write is pending");
  gate.resolve();
  await Promise.all([writing, polling]);
  assert.equal(state.refreshes, before + 1);
  assert.equal(state.writes.length, 1);
});

test("API diagnostics stay live and invalid records fail closed visibly", async (t) => {
  const { plugin, state } = await loaded();
  t.after(() => plugin.unload());
  const api = plugin.api;
  assert.equal(api.errors().length, 0);
  state.journalErrors = [{ path: ".orbit-collab/events/bad.json", message: "Invalid event" }];
  assert.equal(api.errors().length, 1);
  state.triggers.length = 0;
  await assert.rejects(api.refresh(), /diagnostic/);
  assert.equal(plugin.statusEl.dataset.state, "error");
  assert.ok(state.triggers.some((entry) => entry.name === "orbit-identity:changed"), "failed refreshes notify consumers even without a core onChange");
  await assert.rejects(api.mutate("member", "octocat", { label: "Octocat" }), /diagnostic/);
  assert.equal(state.writes.length, 0);
  state.journalErrors = [];
  await api.refresh();
  assert.equal(api.errors().length, 0);
  assert.equal(plugin.statusEl.dataset.state, "ready");
});

test("a comments service of an older build is refused: it reads the journal before Identity has loaded it and removes position hints", async (t) => {
  const { plugin } = await loaded();
  t.after(() => plugin.unload());
  const olderMethods = ["start", "dispose", "sourceFor", "location", "documents", "refresh", "query", "capture", "revision", "add", "edit", "resolve",
    "reattach", "react", "reactions", "open", "canWrite", "archived", "mutate"];
  const serviceWith = methods => { const service = { version: 1, started: 0 }; for (const name of methods) service[name] = () => {}; service.start = () => { service.started += 1; }; return service; };
  const older = serviceWith(olderMethods);
  assert.throws(() => plugin.api.registerCommentsProvider(() => older), /incompatible/);
  assert.equal(older.started, 0);
  const current = serviceWith([...olderMethods, "sourcesReady"]);
  const unregister = plugin.api.registerCommentsProvider(() => current);
  assert.equal(current.started, 1);
  unregister();
});

test("identity is never inferred from a label or a non-noreply fallback", async (t) => {
  const { plugin, state } = await loaded({ login: null });
  t.after(() => plugin.unload());
  assert.equal(plugin.api.getActor(), null);
  assert.equal(plugin.statusEl.dataset.state, "unavailable");
  await assert.rejects(plugin.api.mutate("member", "octocat", { label: "Octocat" }), /noreply/);
  for (const login of ["Octocat", "not-an-email@example.invalid", undefined]) {
    state.login = login;
    await assert.rejects(plugin.refresh({ identity: true }), /valid lowercase/);
    assert.equal(plugin.api.getActor(), null);
  }
  state.login = "octocat";
  await plugin.refresh({ identity: true });
  state.identityFailure = true;
  await assert.rejects(plugin.refresh({ identity: true }), /Git identity read failed/);
  assert.equal(plugin.api.getActor(), null);
  assert.equal(plugin.statusEl.dataset.state, "error");
  assert.equal(state.writes.length, 0);
});

test("unload removes API, timers, handlers and dialogs, and announces unavailability", async () => {
  const { plugin, state, window } = await loaded();
  const oldApi = plugin.api;
  plugin.openOverview();
  const dialog = state.modals.at(-1);
  assert.equal(plugin.listeners.size, 1);
  plugin.unload();
  assert.equal(plugin.api, undefined);
  assert.equal(oldApi.getActor(), null);
  assert.equal(state.intervals.size, 0);
  assert.equal(state.subscriptions.size, 0);
  assert.equal(window.handlers.focus, undefined);
  assert.equal(plugin.listeners.size, 0);
  assert.equal(dialog.closed, true);
  assert.equal(plugin.statusEl.removed, true);
  assert.equal(state.triggers.at(-1).name, "orbit-identity:changed");
  assert.equal(state.triggers.at(-1).api, undefined);
  await assert.rejects(oldApi.refresh(), /unavailable/);
  await assert.rejects(oldApi.mutate("member", "octocat", { label: "Octocat" }), /unavailable/);
});

test("another plugin asks through the public interface whether Identity takes an archive over; the service starts first, and without Identity the archive is the caller's", async () => {
  const { plugin } = await loaded();
  const calls = [];
  const files = [{ path: "Notes/a.md" }];
  plugin.references = {
    started: false, dispose() {},
    async start() { this.started = true; calls.push("start"); },
    async intercept(action, asked) { calls.push(action + " " + asked[0].path + (this.started ? "" : " too early")); return "cancelled"; },
  };
  const { references } = plugin.api;
  assert.equal(await references.intercept("archive", files), "cancelled");
  assert.deepEqual(calls, ["start", "archive Notes/a.md"]);
  plugin.unload();
  assert.equal(await references.intercept("archive", files), "native");
});

test("an in-flight refresh cannot resurrect identity after unload", async () => {
  const { plugin, state } = await loaded();
  const gate = deferred();
  const started = deferred();
  state.identityHook = async () => { started.resolve(); await gate.promise; };
  const refreshing = plugin.refresh({ identity: true });
  await started.promise;
  plugin.unload();
  const triggerCount = state.triggers.length;
  gate.resolve();
  await assert.rejects(refreshing, /unavailable/);
  assert.equal(plugin.getActor(), null);
  assert.equal(state.triggers.length, triggerCount);
});

test("safe attributed creation is one create with no note reads, rewrites or journal writes", async (t) => {
  const { plugin, state } = await loaded();
  t.after(() => plugin.unload());
  assert.equal(plugin.settings.enableFolderAttribution, false);
  const file = await plugin.createAttributedNote("Notes/New note.md", "octocat");
  assert.equal(file.path, "Notes/New note.md");
  const now = new Date();
  const added = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  assert.equal(state.created[0].contents, `---\nadded: ${added}\nupdated: ${added}\nAuthor:\n  - octocat\nOwner: octocat\nAgent: []\nReviewer:\n  - octocat\nTypes: []\n---\n\n`);
  assert.equal(state.reads, 0);
  assert.equal(state.writes.length, 0);
  await assert.rejects(plugin.createAttributedNote("Notes/New note.md", "octocat"), /already exists/);
  state.diskPaths.add("Not indexed.md");
  await assert.rejects(plugin.createAttributedNote("Not indexed.md", "octocat"), /already exists/);
  await assert.rejects(plugin.createAttributedNote("Missing/Note.md", "octocat"), /folder must already exist/);
  assert.equal(state.created.length, 1);
});

test("rejects unsafe, excluded and non-Markdown paths before any vault lookup", async (t) => {
  const { plugin, state } = await loaded({ settings: { excludedFolders: ["Restricted", "Research/Personal"] } });
  t.after(() => plugin.unload());
  const blocked = [
    "/absolute.md", "../escape.md", "Notes/../escape.md", "./note.md", "C:/note.md", "Notes\\note.md",
    "Notes//note.md", "Notes/ note.md", "Notes /note.md", "note.md ", "Notes/Note.md\n", "Note.txt",
    ".obsidian/note.md", ".git/note.md", "Notes/.hidden/note.md", "Archive/note.md", "Notes/archive/note.md",
    "private/note.md", "私有/note.md", "归档/note.md", "Restricted/note.md", "research/personal/note.md",
    "Ignored/note.md", "core-denied.md",
  ];
  state.existsCalls.length = 0;
  for (const notePath of blocked) {
    await assert.rejects(plugin.createAttributedNote(notePath, "octocat"), undefined, notePath);
  }
  assert.equal(state.existsCalls.length, 0);
  assert.equal(state.created.length, 0);
  assert.equal(state.reads, 0);
  assert.equal(plugin.validateNotePath("Notes/Unicode 你好.md"), "Notes/Unicode 你好.md");
});

test("identity changes, pending creates, and write errors never fall back to another author", async (t) => {
  const { plugin, state } = await loaded();
  t.after(() => plugin.unload());
  state.login = "another-login";
  await assert.rejects(plugin.createAttributedNote("Note.md", "octocat"), /identity changed/);
  assert.equal(state.created.length, 0);
  const gate = deferred();
  state.identityHook = () => gate.promise;
  const first = plugin.createAttributedNote("Note.md", "another-login");
  await assert.rejects(plugin.createAttributedNote("Other.md", "another-login"), /Another attributed note/);
  gate.resolve();
  await first;
  state.identityHook = null;
  state.createFailure = true;
  await assert.rejects(plugin.createAttributedNote("Other.md", "another-login"), /Cannot create/);
  assert.equal(plugin.noteCreationPending, false);
  assert.equal(state.created.length, 1);
});

test("canceling a note dialog during identity refresh does not create a note", async (t) => {
  const { plugin, state } = await loaded();
  t.after(() => plugin.unload());
  const gate = deferred();
  const started = deferred();
  state.identityHook = async () => { started.resolve(); await gate.promise; };
  plugin.openNewNote("Notes");
  const modal = state.modals.at(-1);
  const submitting = modal.submit();
  await started.promise;
  modal.close();
  gate.resolve();
  await submitting;
  assert.equal(state.created.length, 0);
  assert.equal(plugin.noteCreationPending, false);
});

test("folder attribution requires opt-in and an explicit folder-menu click", async (t) => {
  const { plugin, state, TFolder } = await loaded();
  t.after(() => plugin.unload());
  const handler = [...state.subscriptions.keys()].find(ref => ref.name === "file-menu").callback;
  const items = [];
  const menu = { addItem(callback) {
    const item = { setTitle(title) { this.title = title; return this; }, setIcon() { return this; }, onClick(callback) { this.click = callback; return this; } };
    callback(item); items.push(item);
  } };
  handler(menu, new TFolder("Notes"));
  assert.equal(items.length, 0);
  await plugin.savePreferences({ ...plugin.settings, enableFolderAttribution: true });
  handler(menu, new TFolder("Archive"));
  handler(menu, { path: "Notes/Existing.md" });
  assert.equal(items.length, 0);
  handler(menu, new TFolder("Notes"));
  assert.equal(items.length, 1);
  assert.equal(state.created.length, 0);
  items[0].click();
  assert.equal(state.modals.at(-1).path, "Notes/Untitled.md");
  assert.equal(state.created.length, 0);
});

test("member publication changes only the own label and conflicts require explicit resolution", async (t) => {
  const { plugin, state } = await loaded();
  t.after(() => plugin.unload());
  state.journal.records.set("member/octocat", {
    kind: "member", id: "octocat", values: {},
    conflicts: { label: [{ value: "Old label", actor: "octocat", at: "2026-01-01T00:00:00Z" }] },
  });
  plugin.openMemberCard();
  const modal = state.modals.at(-1);
  modal.label = "New public label";
  await modal.submit();
  assert.equal(state.writes.length, 0);
  assert.match(modal.errorEl.text, /explicitly enable resolution/);
  assert.equal(modal.label, "New public label", "refresh must preserve an unsaved draft");
  modal.resolve = true;
  await modal.submit();
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].kind, "member");
  assert.equal(state.writes[0].id, "octocat");
  assert.deepEqual(Object.keys(state.writes[0].patch), ["label", "aliases"]);
  assert.deepEqual([...state.writes[0].patch.aliases], ["Old label"]);
  assert.equal(state.writes[0].patch.label, "New public label");
  assert.equal(state.writes[0].opts.resolve, true);
  assert.equal(modal.closed, true);
  assert.ok(state.triggers.some((entry) => entry.name === "orbit-collab:changed"));
});

test("member resolution consent is invalidated when new conflict history arrives", async (t) => {
  const { plugin, state } = await loaded();
  t.after(() => plugin.unload());
  const member = { kind: "member", id: "octocat", values: {}, heads: ["first-head"],
    conflicts: { label: [{ value: "Old", actor: "octocat", at: "2026-01-01T00:00:00Z" }] } };
  state.journal.records.set("member/octocat", member);
  plugin.openMemberCard(); const modal = state.modals.at(-1);
  modal.label = "Replacement"; modal.resolve = true;
  state.refreshHook = async () => {
    member.heads = ["new-head"];
    member.conflicts.label.push({ value: "New remote value", actor: "octocat", at: "2026-01-02T00:00:00Z" });
    state.refreshHook = null;
  };
  await modal.submit();
  assert.equal(state.writes.length, 0); assert.equal(modal.resolve, false);
  assert.match(modal.errorEl.text, /changed/); assert.equal(modal.label, "Replacement");
});

test("settings stay local, validate exclusions, and fail visibly without enabling an unsaved option", async (t) => {
  const { plugin, state } = await loaded({ loadError: true });
  t.after(() => plugin.unload());
  assert.match(plugin.settingsError, /Cannot read/);
  assert.equal(plugin.settings.enableFolderAttribution, false);
  assert.equal(state.settingsWrites.length, 0);
  await assert.rejects(plugin.savePreferences({ ...plugin.settings, excludedFolders: ["../outside"] }), /上级路径跳转/);
  state.saveFailure = true;
  await assert.rejects(plugin.savePreferences({ ...plugin.settings, enableFolderAttribution: true }), /Disk full/);
  assert.equal(plugin.settings.enableFolderAttribution, false);
  assert.match(plugin.settingsError, /未保存/);
  state.saveFailure = false;
  await plugin.savePreferences({ ...plugin.settings, enableFolderAttribution: true });
  assert.equal(plugin.settingsError, "");
  assert.equal(state.settingsWrites.length, 1);
  assert.equal(state.writes.length, 0);
  assert.deepEqual(Object.keys(state.settingsWrites[0]).sort(), ["autoAttributeNewNotes", "defaultFolder", "enableFolderAttribution", "excludedFolders", "guidePage", "language", "memberRoot", "remindersEnabled", "textWidthDefault", "textWidthSlider", "textWidthSliderLength", "weeklyFolder"]);
});

test("guarded missing native task updates never turn into creates", async (t) => {
  const { plugin, state } = await loaded(); t.after(() => plugin.unload());
  const id = "0be1c180-e617-4bbc-ae89-a89372c03e0f";
  await assert.rejects(plugin.api.mutate("task", id, { title: "Do not recreate" }, { expectedHeads: ["old-document-hash"] }), /disappeared/);
  await assert.rejects(plugin.api.request({ operation: "task.update", id, patch: { title: "Do not recreate" }, expectedHeads: [] }), /no longer exists/);
  assert.equal(state.created.length, 0); assert.equal(state.writes.length, 0);
});

test("public identity refresh forwards the explicit Git refresh option", async (t) => {
  const { plugin, state } = await loaded(); t.after(() => plugin.unload());
  state.login = "bob"; await plugin.api.refresh({ identity: true }); assert.equal(plugin.api.getActor(), "bob");
  state.login = null; await plugin.api.refresh({ identity: true }); assert.equal(plugin.api.getActor(), null);
});

test("merged roster distinguishes registry suggestions from actual self-join records", async (t) => {
  const { plugin, state } = await loaded(); t.after(() => plugin.unload());
  plugin.workspaceService.roster = [{ id: "octocat", label: "Octocat", source: "roster" }, { id: "bob", label: "Bob", source: "roster" }];
  state.journal.records.set("member/octocat", { kind: "member", id: "octocat", values: { label: "My label" }, conflicts: {} });
  const members = plugin.api.getMembers();
  assert.equal(members.find(m => m.id === "octocat").joined, true);
  assert.equal(members.find(m => m.id === "bob").joined, false);
  assert.equal(state.writes.length, 0);
});

test("Identity unload drains reports that arrive during a write even while another plugin stays attached", async t => {
  const { createIdentityHost, deferred } = require("./helpers/identity-host.cjs");
  const host = await createIdentityHost();
  await host.plugin.onload();
  t.after(() => { if (!host.plugin.disposed) host.plugin.unload(); });
  const sink = host.plugin.logger.sink, started = deferred(), release = deferred(), events = [];
  sink.attach("orbit-sync");
  t.after(() => sink.detach("orbit-sync"));
  sink.configure({ host: host.plugin, write: async (month, text, rows) => {
    started.resolve();
    await release.promise;
    events.push(...rows.map(r => r.event));
  } });
  sink.push({ level: "warn", event: "before.unload" });
  const running = sink.flush();
  await started.promise;
  host.plugin.unload();
  sink.push({ level: "error", event: "during.unload" });
  release.resolve();
  await running;
  await host.settle();
  assert.ok(events.includes("during.unload"));
  assert.equal(sink.stats().pending, 0);
  assert.equal(sink.configured(), false);
});

test("an update keeps sharing errors when the previous Identity finishes its last write late", async t => {
  const { createIdentityHost, deferred } = require("./helpers/identity-host.cjs");
  const host = await createIdentityHost({ files: { "Collaboration/store.json": "{\"schema\":1}\n" } });
  const sink = host.resolveModule("../../orbit-collab-core/diagnostics").sinkOf(host.app);
  const previous = {}, started = deferred(), release = deferred();
  sink.orbitOwner = previous;
  sink.configure({ write: () => { started.resolve(); return release.promise; } });
  sink.push({ level: "warn", event: "before.update" });
  const leaving = sink.flush().finally(() => {
    if (sink.orbitOwner === previous) { sink.orbitOwner = null; sink.configure({}); }
  });
  t.after(() => { release.resolve(); host.plugin.unload(); });
  await started.promise;
  await host.plugin.onload();
  await host.layout();
  for (let step = 0; step < 10 && !host.plugin.diagnosticsKey; step++) await host.clock.advance(1000);
  assert.ok(host.plugin.diagnosticsKey);
  release.resolve();
  await leaving;
  assert.equal(sink.configured(), true);
  host.plugin.logger.warn("after.update");
  await sink.flush();
  assert.ok([...host.vault.files].some(([path, text]) => path.endsWith(".jsonl") && text.includes("after.update")));
});

test("V2-ARCH-08 (#92.2): writePerf writes perf locally to .git/orbit-sync/diagnostics while warn/error go to place(diagnostics)", async (t) => {
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-identity-perf-"));
  t.after(() => fs.rmSync(tmpVault, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmpVault, ".git"));

  const obsidian = { Notice: class {}, Modal: class {}, EditorSuggest: class {}, setIcon() {} };
  const i18n = loadLocal(path.resolve(__dirname, "../../orbit-core/runtime/i18n.js"), obsidian);
  const storeLayout = loadLocal(path.resolve(__dirname, "../../orbit-collab-core/store-layout.js"), obsidian);
  storeLayout.setStoreRoot("Collaboration");
  storeLayout.setLayout(2);

  const diagnostics = loadLocal(path.resolve(__dirname, "../../orbit-core/runtime/diagnostics.js"), obsidian);
  const overrides = {
    "../../orbit-core/runtime/i18n": i18n,
    "../../orbit-core/runtime/diagnostics": diagnostics,
    "../../orbit-collab-core/store-layout": storeLayout,
    "../../orbit-collab-core/i18n": i18n,
  };
  const { configureDiagnosticsSink } = loadLocal(path.resolve(__dirname, "../src/store-ops.js"), obsidian, { overrides });

  const trackedFiles = new Map();
  const app = {
    vault: {
      adapter: {
        getBasePath: () => tmpVault,
        exists: async p => trackedFiles.has(p),
        read: async p => trackedFiles.get(p) ?? "",
        write: async (p, content) => { trackedFiles.set(p, content); },
        append: async (p, content) => { trackedFiles.set(p, (trackedFiles.get(p) ?? "") + content); },
        mkdir: async () => {},
      },
    },
  };
  const plugin = {
    app,
    disposed: false,
    storeMoving: false,
    layoutStarted: true,
    layoutConfirmed: true,
    getActor: () => "octocat",
    isAdmin: () => false,
    deviceId: () => "11111111-1111-4111-8111-111111111111",
    ensureFolders: async () => {},
    logger: diagnostics.createLogger(app, { plugin: "orbit-identity", build: "0.0.9+test" }),
  };

  configureDiagnosticsSink(plugin);
  const logger = diagnostics.createLogger(app, { plugin: "orbit-identity", build: "0.0.9+test" });
  logger.perf("startup.phase", 42, { phase: "boot" });
  logger.perf("startup.slow", 300, { phase: "boot" });
  logger.warn("diag.warning", { detail: "check" });
  logger.error("diag.error", new Error("failed"));
  await diagnostics.sinkOf(app).flush();

  const sharedEntries = [...trackedFiles.entries()];
  assert.ok(sharedEntries.length > 0, "warn/error must flush to place('diagnostics')");
  for (const [trackedPath, raw] of sharedEntries) {
    assert.ok(trackedPath.startsWith("Collaboration/log/diagnostics/"));
    assert.match(raw, /diag\.warning/);
    assert.match(raw, /diag\.error/);
    assert.doesNotMatch(raw, /startup\.phase/);
    assert.doesNotMatch(raw, /startup\.slow/);
    assert.doesNotMatch(raw, /perf\.summary/);
  }

  const localDir = path.join(tmpVault, ".git", "orbit-sync", "diagnostics");
  const localFiles = fs.readdirSync(localDir);
  assert.ok(localFiles.some(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)));
  const todayFile = path.join(localDir, localFiles.find(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)));
  const localLines = fs.readFileSync(todayFile, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.ok(localLines.some(entry => entry.level === "perf" && entry.event === "startup.slow"));
  assert.ok(localLines.some(entry => entry.level === "perf" && entry.event === "perf.summary" && entry.data?.["startup.phase"]?.n === 1));
  assert.equal(localLines.some(entry => entry.level === "warn" || entry.level === "error"), false);

  const escapeTarget = path.join(tmpVault, "escape.jsonl");
  fs.writeFileSync(escapeTarget, "sentinel\n", "utf8");
  fs.unlinkSync(todayFile);
  fs.symlinkSync(escapeTarget, todayFile);
  logger.perf("startup.phase.blocked", 99);
  await diagnostics.sinkOf(app).flush();
  assert.equal(fs.readFileSync(escapeTarget, "utf8"), "sentinel\n");

  await logger.dispose();
  await plugin.logger.dispose();
  diagnostics.sinkOf(app).configure({});
});

test("delegated comment operations pass unknownFields without rejecting legacy expectedHeads and MemberCardModal exposes renderAliases", () => {
  const { unknownFields } = require("../src/operations");
  assert.deepEqual(
    unknownFields("comment.add", {
      operation: "comment.add",
      topicKind: "document",
      text: "hello",
      anchor: { path: "note.md" },
      expectedSourceHash: "abc",
      expectedHeads: [],
    }),
    [],
  );
  const dialogs = loadLocal(path.join(__dirname, "../src/dialogs.js"), {
    Modal: class {}, AbstractInputSuggest: class {}, EditorSuggest: class {}, TFolder: class {}, setIcon() {}, parseYaml: () => ({}),
  });
  assert.equal(typeof dialogs.MemberCardModal.prototype.renderAliases, "function");
});
