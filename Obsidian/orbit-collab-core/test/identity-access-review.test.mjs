import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const coreCollabDir = path.join(repoRoot, "Obsidian/orbit-core/collab");
const collabDir = path.join(repoRoot, "Obsidian/orbit-collab-core");
const identitySrcDir = path.join(repoRoot, "Obsidian/orbit-identity/src");

const { loadLocal } = require("./load.cjs");
const access = require(path.join(coreCollabDir, "access.js"));
const reviewState = require(path.join(coreCollabDir, "review-state.js"));
const props = require(path.join(coreCollabDir, "properties.js"));
const { splitFrontmatter } = require(path.join(coreCollabDir, "markdown.js"));
const core = require(path.join(coreCollabDir, "core.js"));
const coreStoreLayout = require(path.join(coreCollabDir, "store-layout.js"));
const i18n = require(path.join(collabDir, "i18n.js"));
const { validateTeam, validateDevice, TEAM_DEFAULTS, DECISION_FORMAT, validLogin, safeNotePath, newId } = core;

class TFile {
  constructor(p, stat = { mtime: 1000, size: 100 }) {
    this.path = p;
    this.name = p.split("/").at(-1);
    this.extension = this.name.includes(".") ? this.name.split(".").at(-1) : "";
    this.stat = stat;
  }
}

class TFolder {
  constructor(p, children = []) {
    this.path = p;
    this.name = p.split("/").at(-1);
    this.children = children;
  }
}

function makeElement(tag = "div", opts = {}) {
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    className: opts.cls || "",
    classList: {
      add(...cls) { el.className = [...new Set(`${el.className} ${cls.join(" ")}`.trim().split(/\s+/).filter(Boolean))].join(" "); },
      remove(...cls) { const drop = new Set(cls); el.className = el.className.split(/\s+/).filter(c => c && !drop.has(c)).join(" "); },
      contains(c) { return el.className.split(/\s+/).includes(c); },
      toggle(c, force) {
        const has = el.classList.contains(c);
        const next = force === undefined ? !has : Boolean(force);
        if (next) el.classList.add(c);
        else el.classList.remove(c);
        return next;
      },
    },
    dataset: {},
    attributes: { ...(opts.attr || {}) },
    textContent: opts.text || "",
    disabled: false,
    hidden: false,
    value: "",
    children,
    style: { setProperty() {} },
    ownerDocument: {
      createElement: (t) => makeElement(t),
      createTextNode: (txt) => ({ nodeType: 3, textContent: txt }),
    },
    empty() { children.length = 0; el.textContent = ""; },
    replaceChildren(...nodes) { children.length = 0; children.push(...nodes); },
    appendChild(node) { children.push(node); return node; },
    createEl(t, o = {}) { const c = makeElement(t, o); children.push(c); return c; },
    createDiv(o) { return el.createEl("div", o); },
    createSpan(o) { return el.createEl("span", o); },
    setText(t) { el.textContent = t; },
    setAttribute(k, v) { el.attributes[k] = String(v); },
    getAttribute(k) { return Object.hasOwn(el.attributes, k) ? el.attributes[k] : null; },
    addClass(c) { el.classList.add(c); },
    remove() { el.removed = true; },
    focus() {},
    addEventListener(name, fn) { listeners.set(name, [...(listeners.get(name) || []), fn]); },
    removeEventListener(name, fn) { listeners.set(name, (listeners.get(name) || []).filter(f => f !== fn)); },
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
  return el;
}

function makeObsidian(extra = {}) {
  class Modal {
    constructor(app) {
      this.app = app;
      this.contentEl = makeElement("div");
      this.modalEl = makeElement("div");
      this.titleEl = makeElement("div");
    }
    open() { this.onOpen?.(); }
    close() { this.onClose?.(); }
  }
  class Plugin {
    constructor() { this.cleanups = []; this.commands = []; }
    registerInterval(id) { this.cleanups.push(() => clearInterval(id)); }
    registerDomEvent(el, name, fn) { el?.addEventListener?.(name, fn); this.cleanups.push(() => el?.removeEventListener?.(name, fn)); }
    registerEvent() {}
    addCommand(cmd) { this.commands.push(cmd); }
    addStatusBarItem() { return makeElement("div"); }
    addSettingTab() {}
    registerMarkdownCodeBlockProcessor() {}
    registerEditorExtension() {}
    unload() { this.onunload?.(); for (const cleanup of this.cleanups) cleanup(); }
  }
  class Setting {
    constructor(parent) { this.parent = parent; }
    setName() { return this; }
    setDesc() { return this; }
    addText(cb) { cb({ setValue() { return this; }, setPlaceholder() { return this; }, onChange() { return this; }, inputEl: makeElement("input") }); return this; }
    addTextArea(cb) { cb({ setValue() { return this; }, setPlaceholder() { return this; }, onChange() { return this; }, inputEl: makeElement("textarea") }); return this; }
    addButton(cb) { cb({ setButtonText() { return this; }, setDisabled() { return this; }, setCta() { return this; }, onClick() { return this; } }); return this; }
    addToggle(cb) { cb({ setValue() { return this; }, onChange() { return this; } }); return this; }
    addDropdown(cb) { cb({ addOption() { return this; }, setValue() { return this; }, onChange() { return this; } }); return this; }
  }
  const notices = [];
  return {
    TFile,
    TFolder,
    Modal,
    Plugin,
    Setting,
    MarkdownView: class {},
    PluginSettingTab: class { constructor(app) { this.app = app; this.containerEl = makeElement("div"); } },
    EditorSuggest: class {},
    FuzzySuggestModal: class {},
    Notice: class { constructor(message) { notices.push(message); } },
    setIcon() {},
    parseYaml(text) {
      const out = {};
      for (const line of String(text || "").split(/\r?\n/)) {
        const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
        if (!m) continue;
        const val = m[2].trim();
        if (val.startsWith("[") && !val.endsWith("]")) throw new SyntaxError("Unclosed bracket");
        if (val === "[]") out[m[1]] = [];
        else if (val === "true" || val === "false") out[m[1]] = val === "true";
        else if (/^-?\d+$/.test(val)) out[m[1]] = Number(val);
        else if (val.startsWith("[") && val.endsWith("]")) out[m[1]] = val.slice(1, -1).split(",").map(s => s.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
        else out[m[1]] = val.replace(/^['"]|['"]$/g, "");
      }
      return out;
    },
    stringifyYaml(obj) {
      return Object.entries(obj || {}).map(([k, v]) => Array.isArray(v) ? `${k}: [${v.join(", ")}]` : `${k}: ${v}`).join("\n") + "\n";
    },
    notices,
    ...extra,
  };
}

function makeMemoryApp(initialFiles = {}, { basePath = "/tmp/synthetic-vault" } = {}) {
  const files = new Map();
  const fileObjs = new Map();
  const dirs = new Set([""]);
  const triggers = [];
  const listeners = new Map();
  const frontmatters = new Map();
  const sectionsCache = new Map();
  const leaves = [];

  const ensureDirs = p => {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
  };

  for (const [p, content] of Object.entries(initialFiles)) {
    ensureDirs(p);
    files.set(p, String(content));
    fileObjs.set(p, new TFile(p, { mtime: 2000, size: String(content).length }));
    const read = props.parse(String(content));
    if (!read.refused) frontmatters.set(p, read.frontmatter);
  }

  const getAbstractFileByPath = p => {
    if (files.has(p)) {
      if (!fileObjs.has(p)) fileObjs.set(p, new TFile(p, { mtime: 2000, size: files.get(p).length }));
      return fileObjs.get(p);
    }
    if (dirs.has(p)) {
      const children = [];
      const prefix = p ? `${p}/` : "";
      for (const fp of files.keys()) {
        if (fp.startsWith(prefix) && !fp.slice(prefix.length).includes("/")) children.push(getAbstractFileByPath(fp));
      }
      for (const dp of dirs) {
        if (dp && dp.startsWith(prefix) && !dp.slice(prefix.length).includes("/")) children.push(new TFolder(dp));
      }
      return new TFolder(p, children);
    }
    return null;
  };

  return {
    files,
    dirs,
    triggers,
    frontmatters,
    sectionsCache,
    leaves,
    plugins: { plugins: {} },
    vault: {
      configDir: ".obsidian",
      adapter: {
        getBasePath: () => basePath,
        async exists(p) { return files.has(p) || dirs.has(p); },
        async read(p) { if (!files.has(p)) throw new Error(`ENOENT: ${p}`); return files.get(p); },
        async write(p, data) { ensureDirs(p); files.set(p, String(data)); },
        async mkdir(p) {
          const parts = String(p || "").split("/").filter(Boolean);
          for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
        },
        async remove(p) { files.delete(p); },
        async rmdir(p) { dirs.delete(p); },
        async stat(p) {
          if (files.has(p)) return { type: "file", size: files.get(p).length, mtime: 2000 };
          if (dirs.has(p)) return { type: "folder", size: 0, mtime: 2000 };
          return null;
        },
        async list(folder) {
          const prefix = folder ? `${folder}/` : "";
          const outFiles = [...files.keys()].filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"));
          const outFolders = [...dirs].filter(d => d && d.startsWith(prefix) && !d.slice(prefix.length).includes("/"));
          return { files: outFiles, folders: outFolders };
        },
      },
      getRoot() {
        const top = new Set();
        for (const p of [...files.keys(), ...dirs]) {
          const head = p.split("/")[0];
          if (head) top.add(head);
        }
        return new TFolder("", [...top].map(name => getAbstractFileByPath(name) || new TFolder(name)));
      },
      getAbstractFileByPath,
      getMarkdownFiles() {
        return [...files.keys()].filter(p => p.endsWith(".md")).map(p => getAbstractFileByPath(p));
      },
      async read(file) { const p = typeof file === "string" ? file : file.path; return files.get(p); },
      async cachedRead(file) { const p = typeof file === "string" ? file : file.path; return files.get(p); },
      async create(p, data) {
        if (files.has(p)) throw new Error(`File already exists: ${p}`);
        ensureDirs(p);
        files.set(p, String(data));
        const read = props.parse(String(data));
        if (!read.refused) frontmatters.set(p, read.frontmatter);
        return getAbstractFileByPath(p);
      },
      async process(file, fn) {
        const p = typeof file === "string" ? file : file.path;
        const next = fn(files.get(p) ?? "");
        files.set(p, next);
        const read = props.parse(next);
        if (!read.refused) frontmatters.set(p, read.frontmatter);
        return next;
      },
      async delete(file) { files.delete(typeof file === "string" ? file : file.path); },
      on() { return {}; },
      offref() {},
    },
    metadataCache: {
      isUserIgnored: () => false,
      on() { return {}; },
      offref() {},
      getFileCache(file) {
        const p = typeof file === "string" ? file : file?.path;
        if (!p || !files.has(p)) return null;
        return {
          frontmatter: frontmatters.get(p) || {},
          sections: sectionsCache.get(p),
        };
      },
    },
    workspace: {
      containerEl: makeElement("div"),
      getLeavesOfType: (type) => type === "markdown" ? leaves : [],
      getActiveViewOfType: () => null,
      on(name, cb) {
        listeners.set(name, [...(listeners.get(name) || []), cb]);
        return { name, cb };
      },
      offref() {},
      trigger(name, ...args) {
        triggers.push([name, ...args]);
        for (const cb of listeners.get(name) || []) cb(...args);
      },
      onLayoutReady(cb) { cb(); },
    },
  };
}

function makeOverrides() {
  return {
    "../../orbit-core/runtime/i18n": i18n,
    "../runtime/i18n": i18n,
    "../../orbit-collab-core/i18n": i18n,
    "../orbit-collab-core/i18n": i18n,
    "./i18n": i18n,
  };
}

function loadIdentityPlugin(app, obsidian, opts = {}) {
  const source = fs.readFileSync(path.join(identitySrcDir, "plugin.js"), "utf8");
  const mod = { exports: {} };
  const localStorageMap = new Map(opts.localStorage || []);
  const lsApi = {
    getItem: (k) => localStorageMap.get(k) ?? null,
    setItem: (k, v) => { localStorageMap.set(k, String(v)); },
    removeItem: (k) => { localStorageMap.delete(k); },
  };
  if (app && !app.appId) app.appId = "test-vault";
  if (app && opts.localStorageApi !== false) {
    app.loadLocalStorage = (name) => {
      const raw = lsApi.getItem(`${app.appId}-${name}`);
      return raw === null ? null : JSON.parse(raw);
    };
    app.saveLocalStorage = (name, value) => { lsApi.setItem(`${app.appId}-${name}`, JSON.stringify(value)); };
  }
  const sandbox = vm.createContext({
    console,
    Buffer,
    process,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    AbortController,
    AbortSignal,
    localStorage: lsApi,
    window: {
      localStorage: lsApi,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    },
    globalThis,
  });
  sandbox.window.crypto = globalThis.crypto;
  sandbox.crypto = globalThis.crypto;
  const overrides = makeOverrides();
  const fakeCore = {
    Journal: opts.Journal || class {
      constructor() { this.records = new Map(); }
      async refresh() {}
      async dispose() {}
      list() { return []; }
      get() { return null; }
      errors() { return []; }
      receipts() { return []; }
      async announceDevice() {}
    },
    readIdentity: async () => opts.actor ?? "alice",
    validLogin,
    safeNotePath,
    newId,
    validateTeam,
    validateDevice,
    TEAM_DEFAULTS,
    DECISION_FORMAT,
    ...(opts.coreOverrides || {}),
  };
  overrides["../../orbit-core/collab/journal"] = fakeCore;
  const factory = new vm.Script(`(function(require, module, exports) { ${source}\n})`, { filename: "plugin.js" }).runInContext(sandbox);
  factory((name) => {
    if (name === "obsidian") return obsidian;
    if (name === "./core" || name === "../../orbit-core/collab/journal") return fakeCore;
    if (overrides[name]) return overrides[name];
    if (name.startsWith("node:")) return require(name);
    if (name.startsWith("../../orbit-collab-core/") || name.startsWith("../../orbit-core/") || /^\.\/[a-z-]+$/.test(name)) {
      return loadLocal(path.resolve(identitySrcDir, `${name}.js`), obsidian, { core: fakeCore, overrides });
    }
    return require(name);
  }, mod, mod.exports);

  const plugin = new mod.exports();
  plugin.app = app;
  plugin.manifest = { id: "orbit-identity", version: "0.1.0-dev.7" };
  plugin.loadData = async () => ({ language: "en", ...(opts.settings || {}) });
  plugin.saveData = async (d) => { opts.savedSettings?.push(d); };
  app.plugins.plugins["orbit-identity"] = plugin;
  return { plugin, localStorageMap, PluginClass: mod.exports };
}

test("V2-COMP-06, V3-05, V3-24: access.js fail-closed startup, move target isolation, trailing slash & NFC/case normalization", () => {
  // V2-COMP-06: loading state must fail closed even with enforce: false
  const loadingVerdict = access.can({ loading: true, rules: {}, enforce: false, protection: {}, admins: ["alice"] }, "alice", "edit", "Notes/doc.md");
  assert.deepEqual(loadingVerdict, { ok: false, reason: "loading", owners: ["alice"], enforced: true });

  // V2-COMP-06: unknown actor in managed vault must fail closed
  const unknownManaged = access.can({ loading: false, managed: true, rules: {}, enforce: false, protection: {}, admins: ["alice"] }, "", "edit", "Notes/doc.md");
  assert.deepEqual(unknownManaged, { ok: false, reason: "unknown", owners: ["alice"], enforced: true });

  // V3-05: source document owner must NOT inherit privilege into restricted target folder
  const moveCtx = {
    loading: false,
    enforce: true,
    admins: ["bob"],
    protection: {},
    rules: { "Restricted/": { owners: ["bob"], editors: ["bob"] } },
  };
  const ownerDoc = { owner: "alice", permission: "owner", editors: ["alice"], assignees: [] };
  const deniedMove = access.can(moveCtx, "alice", "move", "Notes/mine.md", { doc: ownerDoc, to: "Restricted/target.md" });
  assert.equal(deniedMove.ok, false);
  assert.equal(deniedMove.reason, "folder");
  assert.equal(deniedMove.enforced, true);

  const allowedMove = access.can(moveCtx, "bob", "move", "Open/shared.md", { doc: { owner: "bob", permission: "owner", editors: ["bob"], assignees: [] }, to: "Restricted/ok.md" });
  assert.equal(allowedMove.ok, true);

  // V3-24: ruleKey trailing slash, prefix safety, and NFC/case folding
  assert.equal(access.ruleKey("Notes", "", { folder: true }), "Notes/");
  assert.equal(access.ruleKey("Notes/", "", { folder: false }), "Notes");
  assert.equal(access.covers("orbit-access/", "orbit-access-other/doc.md"), false);
  assert.equal(access.covers("orbit-access/", "orbit-access/doc.md"), true);

  const nfdRule = "团队/Cafe\u0301/";
  const nfcTarget = "团队/CAF\u00e9/Note.md";
  const nfcCtx = { loading: false, enforce: true, admins: ["bob"], protection: {}, rules: { [nfdRule]: { owners: ["bob"], editors: ["bob"] } } };
  assert.equal(access.covers(nfdRule, nfcTarget), true);
  assert.equal(access.can(nfcCtx, "alice", "edit", nfcTarget).ok, false);
  assert.equal(access.renamedKey(nfdRule, "团队/Caf\u00e9/", "团队/Archive/"), "团队/Archive/");

  // Unicode case folding (.toLowerCase()) applies to non-ASCII folder rules too
  const unicodeCtx = { loading: false, enforce: true, admins: ["bob"], protection: {}, rules: { "DOKÜ/": { owners: ["bob"], editors: ["bob"] } } };
  assert.equal(access.covers("DOKÜ/", "dokü/note.md"), true);
  assert.equal(access.can(unicodeCtx, "alice", "edit", "dokü/note.md").ok, false);

  const memberFolders = loadLocal(path.join(collabDir, "member-folders.js"), makeObsidian(), { overrides: makeOverrides() });
  assert.equal(memberFolders.folderPaths("alice", "Alice", { memberRoot: "团队" }).memberFolder, "团队/Alice (@alice)");
  assert.equal(access.covers("团队/Cafe\u0301/", "团队/Caf\u00e9/sub/a.md"), true);
});

test("V3-24: member-folders under() normalizes NFC/NFKC and trailing slashes without prefix collision", () => {
  const obsidian = makeObsidian();
  const modPath = path.join(collabDir, "member-folders.js");
  const mf = loadLocal(modPath, obsidian, { overrides: makeOverrides() });
  const app = makeMemoryApp({
    "团队/Caf\u00e9/doc.md": "",
    "团队/Cafe\u0301-extra/doc.md": "",
  });
  const svc = new mf.MemberFolders({
    app,
    assertActive() {},
    validateNotePath: p => p,
    getActor: () => "alice",
    getMembers: () => [{ id: "alice", label: "Alice" }],
    memberLayout: () => ({ mode: "flat", root: "团队" }),
    settings: { excludedFolders: ["团队/Cafe\u0301/"] },
    workspaceService: { scope: { excludedFolders: [] }, assertWrite() {} },
    logger: null,
  });
  assert.throws(() => svc.checkFile("alice", "团队/Caf\u00e9/doc.md"), /excluded|排除/);
  assert.doesNotThrow(() => svc.checkFile("alice", "团队/Cafe\u0301-extra/doc.md"));
  assert.equal(mf.folderPaths("alice", "Alice", { memberRoot: "团队" }).memberFolder, "团队/Alice (@alice)");
});

test("V3-13, V3-14, V3-15, V3-29: unified review permissions, empty-FM banner, fresh disk read, pre-validated ballot, owner!=actor close", async () => {
  // V3-13: withBanner handles empty YAML frontmatter without corrupting closing delimiter
  const emptyFm = "---\n---\n\nFirst body paragraph";
  const bannered = reviewState.withBanner(emptyFm, `${reviewState.MARKER} · agent-banner`);
  const parsedBannered = splitFrontmatter(bannered, makeObsidian().parseYaml);
  assert.deepEqual(parsedBannered.properties, {});
  assert.ok(bannered.startsWith("---\n---\n\n"));
  assert.ok(bannered.includes(`${reviewState.MARKER} · agent-banner`));

  // V3-13: reviewRequester explicit proposer tag removes 60s heuristic blind spot
  const info = { state: "changes-requested", reviewers: ["alice", "bob"], decisionId: "dec-tag", round: 1, authors: [] };
  const dec = { values: { owner: "alice", rationale: "审阅 [[Notes/p|p]] · @alice" }, history: [{ at: "2026-11-14T10:00:00Z" }] };
  const ballot = { history: [{ at: "2026-11-14T10:00:00.500Z" }] };
  assert.equal(reviewState.reviewRequester(info, dec, ballot), "alice");
  assert.equal(reviewState.canStepReview(info, "revised", "alice", { requester: "alice" }), true);
  assert.equal(reviewState.canStepReview(info, "revised", "bob", { requester: "alice" }), false);
  assert.equal(reviewState.canStepReview({ ...info, state: "pending" }, "approved", "bob"), true);

  // V3-13 / V3-15: approved -> pending & Author:[] changes-requested -> revised with canEditPage
  assert.equal(reviewState.canStepReview({ state: "approved", reviewers: ["bob"], authors: ["carol"] }, "pending", "carol"), true);
  assert.equal(reviewState.canStepReview({ state: "approved", reviewers: ["bob"], authors: [] }, "pending", "dave", { requester: "dave" }), true);
  assert.equal(reviewState.canStepReview({ state: "approved", reviewers: ["bob"], authors: [] }, "pending", "eve", { canEditPage: true }), true);
  assert.equal(reviewState.canStepReview({ state: "approved", reviewers: ["bob"], authors: ["carol"] }, "pending", "eve"), false);
  assert.equal(reviewState.canStepReview({ state: "changes-requested", reviewers: ["bob"], authors: [] }, "revised", "eve", { canEditPage: true }), true);
  assert.equal(reviewState.canStepReview({ state: "changes-requested", reviewers: ["bob"], authors: [] }, "revised", "eve", { canEditPage: false }), false);

  // Setup ReviewService with stale metadataCache vs fresh disk + simulated journal
  const obsidian = makeObsidian();
  const overrides = makeOverrides();
  const { ReviewService } = loadLocal(path.join(collabDir, "review.js"), obsidian, { overrides });

  const revDecId = "11111111-1111-4111-8111-111111111111";
  const mutations = [];
  const decisions = new Map([
    [revDecId, { id: revDecId, kind: "decision", heads: ["h1"], values: { owner: "alice", status: "open", outcome: "", eligible: ["bob"], rationale: "审阅 [[Agent/p|p]] · @alice" }, conflicts: {} }],
  ]);
  const ballots = new Map();
  let currentActor = "bob";
  let currentAdmin = true;
  let allowAccess = true;
  let accessLoading = false;

  const app = makeMemoryApp({
    "Agent/p.md": `---\norigin: agent\nstatus: approved\norbit_review: approved\norbit_review_decision: ${revDecId}\norbit_reviewers: [bob]\norbit_review_round: 2\n---\n\nBody\n`,
    "Agent/bad.md": "---\norigin: agent\nstatus: review\nAuthor: [] # comment disallowed\norbit_review: pending\norbit_reviewers: [bob]\n---\n\nBody\n",
  });
  // Intentionally set STALE metadataCache for Agent/p.md (looks pending without decisionId)
  app.frontmatters.set("Agent/p.md", { origin: "agent", orbit_review: "pending", orbit_reviewers: ["bob"] });

  const plugin = {
    app,
    extension: { sectionOf: () => "agent", locationOf: () => "agent" },
    validateNotePath: (p) => p,
    getActor: () => currentActor,
    isAdmin: (id) => currentAdmin && id === "bob",
    access: {
      async ready() {},
      can: () => accessLoading
        ? { ok: false, reason: "loading", owners: ["bob"], enforced: true }
        : allowAccess
          ? { ok: true, reason: "", owners: [], enforced: true }
          : { ok: false, reason: "folder", owners: ["bob"], enforced: true },
    },
    api: {
      isAdmin: (id) => currentAdmin && id === "bob",
      get: (kind, id) => kind === "decision" ? decisions.get(id) || null : ballots.get(id) || null,
      async mutate(kind, id, patch, opts) {
        mutations.push({ kind, id, patch, actor: currentActor });
        if (kind === "decision") {
          const prev = decisions.get(id);
          const next = { id, kind, heads: [`h${mutations.length + 1}`], values: { owner: currentActor, ...(prev?.values || {}), ...patch }, conflicts: {} };
          decisions.set(id, next);
          return next;
        }
        const rec = { id, kind, heads: ["b1"], values: { ...patch } };
        ballots.set(id, rec);
        return rec;
      },
    },
  };
  const service = new ReviewService(plugin);

  // V2-COMP-06: describe() fails closed while access is loading
  accessLoading = true;
  const blockedDesc = service.describe(app.vault.getAbstractFileByPath("Agent/p.md"), { origin: "agent", orbit_review: "pending", orbit_reviewers: ["bob"] });
  assert.equal(blockedDesc.canReview, false);
  assert.equal(blockedDesc.canRequest, false);
  assert.deepEqual(blockedDesc.next, []);
  accessLoading = false;

  // V3-14: request() reads fresh disk YAML (not lagging metadataCache), reuses revDecId, and reopens approved review to round 3
  currentActor = "alice";
  const reqRes = await service.request("Agent/p.md");
  assert.equal(reqRes.decisionId, revDecId);
  assert.equal(reqRes.state, "pending");
  assert.equal(reqRes.round, 3);
  assert.equal(decisions.size, 1);

  // V3-15: YAML pre-validation rejects malformed YAML BEFORE writing any ballot or decision event
  currentActor = "bob";
  const beforeCount = mutations.length;
  await assert.rejects(() => service.transition("Agent/bad.md", "approved"), /properties.*left as they are|属性.*保持原样/);
  assert.equal(mutations.length, beforeCount);

  // V3-15: reviewer bob approves even though decision.values.owner === "alice"; closes revDecId & returns fresh approved state
  const approved = await service.transition("Agent/p.md", "approved", { expected: "pending" });
  assert.equal(approved.state, "approved");
  assert.equal(approved.round, 3);
  assert.equal(approved.waiting, false);
  assert.equal(decisions.get(revDecId).values.status, "closed");
  assert.equal(decisions.get(revDecId).values.outcome, "approve");

  // V3-29: ReviewService.rewrite aborts when an open editor has unsaved text differing from disk
  app.leaves.push({ view: { file: { path: "Agent/p.md" }, editor: { getValue: () => "unsaved dirty text" } } });
  let processCalled = false;
  const origProcess = app.vault.process;
  app.vault.process = async (...a) => { processCalled = true; return origProcess(...a); };
  await assert.rejects(
    () => service.rewrite(app.vault.getAbstractFileByPath("Agent/p.md"), () => ({ patch: { status: "review" } })),
    /unsaved or newer text|未保存或更新的文字/,
  );
  assert.equal(processCalled, false);
});

test("V2-COMP-06, V3-06, V3-24: AccessHost loading gate, assert(), move isolation, folder normalization & pull-rename guard", async () => {
  const obsidian = makeObsidian();
  const overrides = makeOverrides();
  const { AccessHost } = loadLocal(path.join(identitySrcDir, "access.js"), obsidian, { overrides });

  const app = makeMemoryApp({
    "Tools/obsidian/access.json": JSON.stringify({
      schema: 1,
      enforce: true,
      rules: {
        "Restricted/": { owners: ["bob"], editors: ["bob"] },
        "团队/Cafe\u0301/": { owners: ["bob"], editors: ["bob"] },
      },
    }),
    "Restricted/a.md": "---\norbit_owner: alice\norbit_permission: owner\n---\n",
    "Notes/mine.md": "---\norbit_owner: alice\norbit_permission: owner\n---\n",
    "团队/Caf\u00e9/doc.md": "",
  });
  app.dirs.add("OpenFolder");

  let actor = "alice";
  const host = new AccessHost({
    app,
    getActor: () => actor,
    isAdmin: (id) => id === "bob",
    admins: () => ["bob"],
    adminLogins: () => ["bob"],
    registerEvent() {},
    registerMarkdownCodeBlockProcessor() {},
    registerEditorExtension() {},
    journal: { mutate: async () => ({}) },
    logger: null,
  });

  // Before ready()/load(), AccessHost MUST fail closed as loading
  const preLoad = host.can("edit", "Notes/mine.md");
  assert.equal(preLoad.ok, false);
  assert.equal(preLoad.reason, "loading");
  assert.equal(preLoad.enforced, true);
  assert.throws(() => host.assert("create", "Notes/new.md"), /loading|仍在加载/);

  await host.ready();
  assert.equal(host.loaded, true);

  // V3-05 via AccessHost.can("move")
  const denyMove = host.can("move", "Notes/mine.md", { to: "Restricted/dst.md" });
  assert.equal(denyMove.ok, false);
  assert.equal(denyMove.reason, "folder");

  // V3-24 NFC + case folding in AccessHost
  assert.equal(host.can("edit", "团队/CAF\u00e9/doc.md").ok, false);

  // V3-24 folder normalization on AccessHost.set() & folder/file boundary checks
  actor = "bob";
  await host.set("OpenFolder", { owners: ["bob"], editors: ["*"] });
  assert.ok(Object.hasOwn(host.rules(), "OpenFolder/"));
  await assert.rejects(() => host.set("NonExistentFolder", { owners: ["bob"], editors: ["*"] }), /以 \/ 结尾|ending in \//i);
  await host.set("NonExistentFolder/", { owners: ["bob"], editors: ["*"] });
  assert.ok(Object.hasOwn(host.rules(), "NonExistentFolder/"));
  await assert.rejects(() => host.set("Notes/mine.md/", { owners: ["bob"], editors: ["*"] }), /folder|file|note|文件夹|笔记/i);

  // V2-COMP-06: AccessHost.assert still fails closed on reason === "unknown" even when enforce: false
  await host.setEnforce(false);
  actor = "";
  const unknownVerdict = host.can("edit", "Notes/mine.md");
  assert.equal(unknownVerdict.ok, false);
  assert.equal(unknownVerdict.reason, "unknown");
  assert.throws(() => host.assert("edit", "Notes/mine.md"));
  actor = "bob";
  await host.setEnforce(true);

  // V3-24 syncPullingUntil suppresses echo rule rewrite during sync pull window
  let rewrites = 0;
  host.write = async () => { rewrites++; };
  host.syncPullingUntil = Date.now() + 5000;
  await host.followRename(new TFile("Notes/moved.md"), "Notes/mine.md");
  assert.equal(rewrites, 0);
});

test("V3-06: request-router and Identity dialogs enforce AccessHost", async () => {
  const obsidian = makeObsidian();
  const overrides = makeOverrides();
  const { dispatchRequest } = loadLocal(path.join(identitySrcDir, "request-router.js"), obsidian, { overrides });

  let denied = true;
  let mutationCount = 0;
  const fakePlugin = {
    app: makeMemoryApp({ "Notes/doc.md": "---\n---\n" }),
    assertActive() {},
    api: { get: (kind, id) => kind === "task" ? { id, source: { path: "Notes/doc.md" } } : null },
    access: {
      async ready() {},
      assert(action, targetPath) {
        if (denied) throw new Error(`Access denied: ${action} ${targetPath}`);
      },
      can: () => denied ? { ok: false, reason: "folder", owners: ["bob"], enforced: true } : { ok: true, enforced: true },
    },
    getActor: () => "alice",
    workspaceService: {
      assertWrite() {},
      async createDocument() { mutationCount++; return { path: "Notes/x.md" }; },
      async updateDocument() { mutationCount++; return {}; },
      async createTask() { mutationCount++; return {}; },
      async toggleTask() { mutationCount++; return {}; },
      async promote() { mutationCount++; return {}; },
      async linkMention() { mutationCount++; return {}; },
    },
    async currentRefresh() {},
  };

  for (const [op, args] of [
    ["document.create", { path: "Notes/x.md", content: "hi" }],
    ["document.update", { path: "Notes/doc.md", expectedHash: "abc", patch: {} }],
    ["task.create", { values: { path: "Notes/doc.md", title: "Do thing" } }],
    ["task.update", { id: "t1", expectedHeads: ["h1"], patch: {} }],
    ["task.toggle", { id: "t1", expectedHeads: ["h1"] }],
    ["task.accept", { id: "t1", values: {} }],
    ["task.link", { id: "t1", taskId: "t2", expectedHeads: ["h1"] }],
    ["task.unlink", { id: "t1", taskId: "t2", expectedHeads: ["h1"] }],
  ]) {
    await assert.rejects(() => dispatchRequest(fakePlugin, { operation: op, ...args }, {}), /Access denied/);
  }
  assert.equal(mutationCount, 0);

  // Dialog enforcement: DocumentPolicyModal and NewNoteModal block writes on access denial
  const elText = (node) => [node?.textContent || "", ...(node?.children || []).map(elText)].join(" ").trim();
  const { DocumentPolicyModal, NewNoteModal } = loadLocal(path.join(identitySrcDir, "dialogs.js"), obsidian, {
    core: { validLogin, safeNotePath },
    overrides,
  });
  const dialogPlugin = {
    app: makeMemoryApp({ "Notes/doc.md": "---\norbit_owner: alice\n---\n" }),
    dialogs: new Set(),
    assertActive() {},
    subscribe: () => () => {},
    getActor: () => "alice",
    getMembers: () => [{ id: "alice", label: "Alice" }],
    isAdmin: () => false,
    validateNotePath: (p) => p,
    access: {
      async ready() {},
      can: () => ({ ok: false, reason: "folder", owners: ["bob"], enforced: true }),
      refusalText: () => "Blocked by folder rule",
      assert() { throw new Error("Blocked by folder rule"); },
    },
    api: { updateDocument: async () => { mutationCount++; } },
    async request() { mutationCount++; },
    async createAttributedNote() { mutationCount++; return null; },
    notifyError() {},
  };
  const policyModal = new DocumentPolicyModal(dialogPlugin, dialogPlugin.app.vault.getAbstractFileByPath("Notes/doc.md"));
  policyModal.open();
  await new Promise(r => setTimeout(r, 15));
  assert.match(elText(policyModal.notices), /Blocked by folder rule/);
  assert.equal(policyModal.saveButton.disabled, true);
  assert.equal(policyModal.priorityButtons.every(btn => btn.disabled), true);
  policyModal.draft.priority = "high";
  await policyModal.submit();
  assert.equal(mutationCount, 0);
  assert.equal(policyModal.errorEl.textContent, "Blocked by folder rule");

  const newNoteModal = new NewNoteModal(dialogPlugin, "Notes");
  newNoteModal.open();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(newNoteModal.problem, "Blocked by folder rule");
  assert.equal(newNoteModal.createButton.disabled, true);
  await newNoteModal.submit();
  assert.equal(mutationCount, 0);
  assert.equal(newNoteModal.errorEl.textContent, "Blocked by folder rule");
});

test("V2-ARCH-02, V2-COMP-03, PERF-02, S4-08: plugin capabilities, sync takeover, tieBreaker admins, Agent note attribution, parallel startup, restore filtering", async () => {
  const obsidian = makeObsidian();
  const app = makeMemoryApp({
    "Agent/collaboration/team.json": JSON.stringify({ schema: 1, tieBreaker: "carol", decisionFormat: 1 }),
    "Collaboration/team/team.json": JSON.stringify({ schema: 1, tieBreaker: "carol", decisionFormat: 1 }),
    "产品与研发/Agent 调研/out.md": "",
    "Collaboration/decisions/rev-1.md": "",
    "Notes/live-inline.md": "---\n---\n\n```orbit-decision\n{\"title\":\"Inline\",\"id\":\"dec-inline\"}\n```\n",
    "Collaboration/decisions/.keep": "",
  });
  app.dirs.add("产品与研发/Agent 调研");
  app.dirs.add("Notes");
  app.dirs.add("Collaboration/decisions");

  const restoredRecords = [
    { kind: "decision", id: "dec-review", values: { owner: "alice", rationale: "审阅 [[Agent/p|p]]" } },
    { kind: "decision", id: "dec-doc", values: { owner: "alice", documentId: "doc-1", rationale: "Linked doc" } },
    { kind: "decision", id: "dec-inline", values: { owner: "alice", rationale: "Inline block" } },
    { kind: "decision", id: "dec-callout", values: { owner: "alice", rationale: "Callout block" } },
    { kind: "decision", id: "dec-list", values: { owner: "alice", rationale: "List block" } },
    { kind: "decision", id: "dec-orphan", values: { owner: "alice", rationale: "Standalone decision" } },
  ];
  const createdDocs = [];
  let extensionResolved = false;

  const { plugin, localStorageMap } = loadIdentityPlugin(app, obsidian, {
    actor: "alice",
    Journal: class {
      constructor() {
        this.records = new Map(restoredRecords.map(r => [`decision/${r.id}`, r]));
      }
      async refresh() {}
      async dispose() {}
      list() { return []; }
      get(k, id) { return this.records.get(`${k}/${id}`) || null; }
      errors() { return []; }
      receipts() { return []; }
      async restore() { return restoredRecords.map(r => `decision/${r.id}`); }
      async announceDevice() {}
    },
  });

  // V2-ARCH-02: Zero bases-view registration remains anywhere in orbit-identity/src
  const identitySources = fs.readdirSync(identitySrcDir).filter(f => f.endsWith(".js")).map(f => fs.readFileSync(path.join(identitySrcDir, f), "utf8")).join("\n");
  assert.equal(identitySources.includes("bases-view"), false);

  // V2-COMP-03: deviceId returns valid UUID and persists via app storage
  const id = plugin.deviceId();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(localStorageMap.get("test-vault-orbit-identity-device"), JSON.stringify(id));
  // And retains an in-session UUID even when localStorage / saveLocalStorage are unavailable
  const { plugin: noStoragePlugin } = loadIdentityPlugin(makeMemoryApp(), obsidian, { actor: "alice", localStorageApi: false });
  noStoragePlugin.app.saveLocalStorage = () => { throw new Error("quota"); };
  const sId = noStoragePlugin.deviceId();
  assert.match(sId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(noStoragePlugin.deviceId(), sId);

  // V2-COMP-03: readSyncFileAdmins falls back to team.json tieBreaker when sync.json absent
  const { readSyncFileAdmins } = loadLocal(path.join(identitySrcDir, "team-admin.js"), obsidian, {
    core: { validLogin, validateTeam, validateDevice, TEAM_DEFAULTS, DECISION_FORMAT },
    overrides: makeOverrides(),
  });
  plugin.teamState = { settings: { ...TEAM_DEFAULTS }, stat: null, problem: "" };
  plugin.setIssue = () => {};
  plugin.teamChanged = () => {};
  plugin.localValue = () => null;
  plugin.saveLocalValue = () => {};
  await plugin.readTeam();
  assert.deepEqual(await readSyncFileAdmins(plugin), ["carol"]);

  // V2-ARCH-02: sync-takeover restores Obsidian Git settings cleanly without loading orbit-sync
  const { restoreObsidianGit } = loadLocal(path.join(identitySrcDir, "sync-takeover.js"), obsidian, { overrides: makeOverrides() });
  const takeoverApp = makeMemoryApp({
    ".obsidian/plugins/orbit-sync/device.json": JSON.stringify({
      obsidianGit: { autoSaveInterval: 5, autoPullInterval: 10 },
      letObsidianGit: false,
    }),
    ".obsidian/plugins/obsidian-git/data.json": JSON.stringify({ autoSaveInterval: 0, autoPullInterval: 0 }),
  });
  const restoredGit = await restoreObsidianGit(takeoverApp);
  assert.equal(restoredGit, true);
  assert.equal(JSON.parse(takeoverApp.files.get(".obsidian/plugins/obsidian-git/data.json")).autoSaveInterval, 5);
  assert.equal(JSON.parse(takeoverApp.files.get(".obsidian/plugins/orbit-sync/device.json")).letObsidianGit, true);

  // V2-ARCH-02 + PERF-02: onload registers app.orbit collab capabilities and starts AccessHost concurrently
  const loadedPlugin = await (async () => {
    const app2 = makeMemoryApp({
      "Notes/stub.md": "",
      "Notes/high-owner.md": "---\norbit_priority: high\norbit_permission: owner\n---\n",
      "Memory/.keep": "",
      "产品与研发/Agent 调研/.keep": "",
      "Agent/collaboration/decisions/.keep": "",
      "Notes/live-inline.md": "---\n---\n\n```orbit-decision\n{\"title\":\"Inline\",\"id\":\"dec-inline\"}\n```\n",
      "Notes/live-callout.md": "---\n---\n\n> [!note]\n> ```orbit-decision\n> {\"title\":\"Callout\",\"id\":\"dec-callout\"}\n> ```\n",
      "Notes/live-list.md": "---\n---\n\n- item\n    ```orbit-decision\n    {\"title\":\"List\",\"id\":\"dec-list\"}\n    ```\n",
    });
    app2.sectionsCache.set("Notes/live-callout.md", [{ type: "callout" }]);
    app2.sectionsCache.set("Notes/live-list.md", [{ type: "list" }]);
    app2.dirs.add("Memory");
    app2.dirs.add("产品与研发/Agent 调研");
    app2.dirs.add("Notes");
    app2.dirs.add("Agent/collaboration/decisions");
    app2.plugins.enabledPlugins = new Set(["orbit-split-explorer"]);
    app2.plugins.plugins["orbit-split-explorer"] = {
      _loaded: true,
      api: { sectionOf: p => p.includes("Agent") ? "agent" : "human" },
    };
    const { plugin: p2 } = loadIdentityPlugin(app2, obsidian, {
      actor: "alice",
      Journal: class {
        constructor() { this.records = new Map(restoredRecords.map(r => [`decision/${r.id}`, r])); }
        async refresh() {}
        async dispose() {}
        list() { return []; }
        get(k, id) { return this.records.get(`${k}/${id}`) || null; }
        errors() { return []; }
        receipts() { return []; }
        async restore() { return restoredRecords.map(r => `decision/${r.id}`); }
        async announceDevice() {}
      },
    });
    try {
      await p2.onload();
      assert.equal(app2.orbit.mode, "collab");
      assert.ok(app2.orbit.capabilities.identity);
      assert.ok(app2.orbit.capabilities.access);
      assert.ok(app2.orbit.capabilities.reviews);

      await p2.access.ready();
      assert.equal(p2.access.loaded, true);

      // V2-COMP-03: Agent folder attribution stays omitted on createAttributedNote (both top-level Agent folder & split-explorer agent section)
      const createdTopAgentFile = await p2.createAttributedNote("Memory/agent-note.md", "alice");
      const topAgentFm = props.parse(app2.files.get(createdTopAgentFile.path)).frontmatter;
      assert.equal(Object.hasOwn(topAgentFm, "Author"), false);
      assert.equal(Object.hasOwn(topAgentFm, "orbit_owner"), false);
      const createdAgentFile = await p2.createAttributedNote("产品与研发/Agent 调研/report.md", "alice");
      const agentText = app2.files.get(createdAgentFile.path);
      const agentFm = props.parse(agentText).frontmatter;
      assert.equal(Object.hasOwn(agentFm, "Author"), false);
      assert.equal(Object.hasOwn(agentFm, "orbit_owner"), false);

      // Human folder gets Author & orbit_owner
      const createdHumanFile = await p2.createAttributedNote("Notes/human-note.md", "alice");
      const humanFm = props.parse(app2.files.get(createdHumanFile.path)).frontmatter;
      assert.deepEqual(humanFm.Author, ["alice"]);
      assert.equal(humanFm.orbit_owner, "alice");

      // S4-08: restore() skips review decisions, documentId decisions, and inline embedded decisions, restoring only standalone orphan
      const origWs = p2.workspaceService;
      p2.workspaceService = {
        async createDocument(docPath, contents) { createdDocs.push({ docPath, contents }); return new TFile(docPath); },
        async syncTaskComments() {},
        dispose() { origWs?.dispose?.(); },
      };
      await p2.restore("rcpt-1");
      assert.deepEqual(createdDocs.map(d => d.docPath), ["Agent/collaboration/decisions/dec-orphan.md"]);

      p2.badgeEl = makeElement("button");
      app2.workspace.getActiveFile = () => app2.vault.getAbstractFileByPath("Notes/high-owner.md");
      p2.renderDocumentBadge();
      assert.equal(p2.badgeEl.hidden, false);
      assert.equal(p2.badgeEl.dataset.priority, "high");
    } finally {
      p2.onunload();
    }
    // V2-ARCH-02: onunload unregisters collab capabilities cleanly back to standalone mode
    assert.equal(app2.orbit.mode, "standalone");
    assert.equal(app2.orbit.has("identity"), false);
    assert.equal(app2.orbit.has("access"), false);
    assert.equal(app2.orbit.has("reviews"), false);
    extensionResolved = true;
    return p2;
  })();
  assert.ok(loadedPlugin);
  assert.equal(extensionResolved, true);
});

test("PERF-15 / V3-12 / V2-ARCH-08: maintenance version comparison unblocks 0.1.0-dev.4, cleans deleted doc logs, enforces timeout", async () => {
  const obsidian = makeObsidian();
  const baseOverrides = makeOverrides();
  const storeLayout = loadLocal(path.join(collabDir, "store-layout.js"), obsidian, { overrides: baseOverrides });
  storeLayout.setLayout(2);
  const overrides = {
    ...baseOverrides,
    "../../orbit-collab-core/store-layout": storeLayout,
    "./store-layout": storeLayout,
  };
  const maintenance = loadLocal(path.join(identitySrcDir, "maintenance.js"), obsidian, { overrides });
  const { DocumentLifecycle, recordId, recordText } = loadLocal(path.join(collabDir, "document-lifecycle.js"), obsidian, { overrides });

  // Version comparison: dev.4+ builds >= 0.0.9+2026.11.06-dev.1 and 0.1.0-dev.10 > 0.1.0-dev.4 < 0.1.0
  assert.ok(maintenance.compareBuild("0.1.0-dev.4+2026.11.10-dev.1", "0.0.9+2026.11.06-dev.1") > 0);
  assert.ok(maintenance.compareBuild("0.0.9+2026.11.06-dev.4", "0.0.9+2026.11.06-dev.1") > 0);
  assert.ok(maintenance.compareBuild("0.1.0-dev.4", "0.1.0-dev.10") < 0);
  assert.ok(maintenance.compareBuild("0.1.0-dev.10", "0.1.0") < 0);
  assert.ok(maintenance.compareBuild("0.0.9+2026.10.29", "0.0.9+2026.11.06-dev.1") < 0);

  // V2-ARCH-08: DocumentLifecycle.listDeletedRecordPaths identifies unreferenced deleted doc log records
  const now = Date.now();
  const oldAt = new Date(now - 200 * 86400000).toISOString();
  const month = oldAt.slice(0, 7);
  const sha = "a".repeat(40);
  const docId = recordId(sha, "deleted", "Notes/old.md");
  const recordPath = `Collaboration/log/documents/${month}/${docId}.json`;
  const app = makeMemoryApp({
    [recordPath]: recordText({
      schema: 1,
      id: docId,
      documentId: "",
      path: "Notes/old.md",
      to: "",
      event: "deleted",
      at: oldAt,
      by: "alice",
      commit: sha,
    }),
    "Collaboration/state/index/old-snap.json": "{}",
  });
  const lifecycle = new DocumentLifecycle({ app });
  await lifecycle.loadRecords();
  assert.deepEqual(lifecycle.listDeletedRecordPaths(), [recordPath]);

  const plugin = {
    app,
    getActor: () => "alice",
    isAdmin: () => true,
    deviceId: () => "22222222-2222-4222-8222-222222222222",
    devices: new Map([
      ["d1", { record: { login: "bob", device: "dev-bob", build: "0.1.0-dev.4", at: new Date(now - 86400000).toISOString() } }],
    ]),
    lifecycle,
    workspaceService: { assertWrite() {} },
    journal: { errors: () => [], async resetCache() {} },
    reminderService: null,
    logger: null,
    async refresh() {},
    async writeCatalog() {},
  };

  const st = await maintenance.status(plugin);
  // 0.1.0-dev.4 did NOT trigger "wait" for dead-index
  assert.equal(st.shared.some(i => i.action === "wait" && i.what === "dead-index"), false);
  assert.ok(st.shared.some(i => i.action === "delete" && i.what === "dead-index" && i.path.endsWith("old-snap.json")));
  assert.ok(st.shared.some(i => i.action === "delete" && i.what === "dead-deleted-record" && i.path === recordPath));

  let syncPaused = false;
  app.plugins.plugins["orbit-sync"] = {
    api: {
      status: () => ({ paused: syncPaused }),
      async pause() { syncPaused = true; return { paused: true }; },
      async resume() { syncPaused = false; },
    },
  };

  // dryRun: false removes dead-deleted-record and old-snap.json cleanly while pausing/resuming Orbit Sync
  const cleaned = await maintenance.clean(plugin, { dryRun: false, shared: true });
  assert.equal(cleaned.failed.length, 0);
  assert.equal(syncPaused, false);
  assert.equal(app.files.has(recordPath), false);
  assert.equal(app.files.has("Collaboration/state/index/old-snap.json"), false);

  await assert.rejects(
    () => maintenance.withTimeout(new Promise(() => {}), 20, "Clean op"),
    /Clean op timed out after 20 ms/,
  );
});

test("V3-29, V2-COMP-03, PERF-14: identity-extension defers on sectionOf=null, protects Agent folders, warms git cache non-blocking, preserves initial-FM undo", async (t) => {
  const prevObserver = globalThis.MutationObserver;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  t.after(() => { globalThis.MutationObserver = prevObserver; });
  let lsFilesCalls = 0;
  const fakeChildProcess = {
    execFile(cmd, args, opts, cb) {
      lsFilesCalls++;
      setTimeout(() => cb(null, Buffer.from("Notes/tracked.md\0", "utf8")), 10);
    },
  };

  let listener = null;
  const EditorView = { updateListener: { of: fn => { listener = fn; return {}; } } };
  const editorInfoField = Symbol("editorInfoField");
  const Transaction = { addToHistory: { of: v => ({ addToHistory: v }) } };

  const obsidian = makeObsidian({ editorInfoField });
  const overrides = {
    ...makeOverrides(),
    "@codemirror/view": { EditorView, Decoration: { none: {}, mark: () => ({}), widget: () => ({}) }, ViewPlugin: { fromClass: () => ({}) }, WidgetType: class {} },
    "@codemirror/state": { Transaction, RangeSetBuilder: class {} },
    "node:child_process": fakeChildProcess,
  };

  const { IdentityExtension, untracked } = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian, { overrides });

  // PERF-14: warmOnly untracked returns null immediately without blocking on git ls-files
  const warm = await untracked("/tmp/synthetic-git-repo", "Notes/new.md", { warmOnly: true });
  assert.equal(warm, null);
  assert.equal(lsFilesCalls, 1);

  const app = makeMemoryApp({
    "CustomAgent/pending.md": "# Title\n\nBody\n",
  });
  app.plugins.enabledPlugins = new Set(["orbit-split-explorer"]);
  let currentSection = null;
  app.plugins.plugins["orbit-split-explorer"] = {
    _loaded: false,
    api: { sectionOf: () => currentSection },
  };
  const plugin = {
    app,
    settings: { autoAuthor: true, autoAttributeNewNotes: true },
    api: { getMembers: () => [{ id: "alice", label: "Alice" }] },
    getMembers: () => [{ id: "alice", label: "Alice" }],
    getActor: () => "alice",
    identityAttempted: true,
    validateNotePath: p => p,
    access: { async ready() {}, can: () => ({ ok: true, enforced: true }), assert() {} },
    workspaceService: {
      scope: { excludedFolders: [] },
      allowedSource: () => true,
      assertWrite() {},
      async loadScope() {},
      async start() {},
      async audit() { return { async finish() {} }; },
      dispose() {},
    },
    async refresh() {},
    registerEvent() {},
    registerEditorSuggest() {},
    registerMarkdownPostProcessor() {},
    registerEditorExtension() {},
    notifyError() {},
  };

  const ext = new IdentityExtension(plugin);
  ext.join = async () => {};
  ext.saveBaseline = async () => {};
  await ext.start();
  assert.equal(typeof listener, "function");

  // V3-29: initial frontmatter insertion at offset 0 (end === 0) must NOT end typing undo episode
  const noteFile = app.vault.getAbstractFileByPath("CustomAgent/pending.md");
  ext.episodes.set(noteFile.path, { before: "", timer: null, ended: false });
  let externalCalls = 0;
  ext.externalChange = () => { externalCalls++; };
  const initialFmText = "---\nadded: 2026-11-14\nupdated: 2026-11-14\n---\n";
  const bodyOnlyDoc = { lines: 1, line: () => ({ text: "Body", to: 4 }), toString: () => "Body\n" };
  listener({
    docChanged: true,
    view: { hasFocus: true },
    state: { field: () => ({ file: noteFile }) },
    transactions: [{
      docChanged: true,
      isUserEvent: () => false,
      startState: { doc: bodyOnlyDoc },
      state: { doc: { sliceString: (a, b) => initialFmText.slice(a, b) } },
      changes: { iterChangedRanges: fn => fn(0, 0, 0, initialFmText.length) },
    }],
  });
  assert.equal(externalCalls, 0);

  // Also test empty frontmatter insertion (---\n---\n) preserves episode
  listener({
    docChanged: true,
    view: { hasFocus: true },
    state: { field: () => ({ file: noteFile }) },
    transactions: [{
      docChanged: true,
      isUserEvent: () => false,
      startState: { doc: bodyOnlyDoc },
      state: { doc: { sliceString: () => "---\n---\n" } },
      changes: { iterChangedRanges: fn => fn(0, 0, 0, 8) },
    }],
  });
  assert.equal(externalCalls, 0);

  // V3-29 & V2-COMP-03: sectionOf === null (split-explorer still loading) defers attribute() without writing Author/orbit_owner; once "agent", only dates are added
  let scheduledRetry = false;
  ext.schedule = () => { scheduledRetry = true; };
  ext.localCreates.set(noteFile.path, { actor: "alice", file: noteFile });
  await ext.attribute(noteFile);
  assert.equal(scheduledRetry, true);
  assert.equal(app.files.get(noteFile.path), "# Title\n\nBody\n");

  app.plugins.plugins["orbit-split-explorer"]._loaded = true;
  currentSection = "agent";
  await ext.attribute(noteFile);
  const fmAfter = props.parse(app.files.get(noteFile.path)).frontmatter;
  assert.equal(Object.hasOwn(fmAfter, "Author"), false);
  assert.equal(Object.hasOwn(fmAfter, "orbit_owner"), false);
  assert.ok(fmAfter.added);

  // V3-06: IdentityExtension.decorate() passes doc to access.can and keeps Author editable unless enforced or loading/protected/unknown
  const permFile = new TFile("Notes/perm-doc.md");
  app.files.set(permFile.path, "---\norbit_owner: alice\norbit_permission: team\nAuthor: [alice]\n---\n");
  app.frontmatters.set(permFile.path, { orbit_owner: "alice", orbit_permission: "team", Author: ["alice"] });
  currentSection = "human";
  const header = makeElement("div", { cls: "view-header-title-container" });
  header.querySelector = (sel) => sel === ":scope > .orbit-author-control"
    ? (header.children.find(c => c.classList?.contains?.("orbit-author-control")) || null)
    : null;
  const viewRoot = makeElement("div");
  viewRoot.querySelector = (sel) => sel === ".view-header-title-container" ? header : null;
  viewRoot.querySelectorAll = () => [];
  const leafView = Object.assign(new obsidian.MarkdownView(), { file: permFile, containerEl: viewRoot });
  app.leaves.push({ view: leafView });

  let canCalls = [];
  let mockedVerdict = { ok: false, reason: "folder", enforced: false };
  plugin.access = {
    async ready() {},
    can(action, targetPath, opts) {
      canCalls.push({ action, targetPath, opts });
      return mockedVerdict;
    },
    assert() {},
  };
  const hasRemoveBtn = () => {
    const badge = header.children.find(c => c.classList?.contains?.("orbit-author-control"));
    return Boolean(badge?.children?.some(chip => chip.children?.some(ch => ch.classList?.contains?.("orbit-author-remove"))));
  };

  ext.decorate();
  assert.equal(canCalls.at(-1)?.opts?.doc?.owner, "alice");
  assert.equal(canCalls.at(-1)?.opts?.doc?.permission, "team");
  assert.equal(hasRemoveBtn(), true, "enforce:false folder verdict must keep Author editable");

  mockedVerdict = { ok: false, reason: "folder", enforced: true };
  ext.decorate();
  assert.equal(hasRemoveBtn(), false, "enforced:true verdict must lock Author control");

  mockedVerdict = { ok: false, reason: "unknown", enforced: false };
  ext.decorate();
  assert.equal(hasRemoveBtn(), false, "reason:unknown must fail closed even when enforce:false");

  mockedVerdict = { ok: false, reason: "folder", enforced: false };
  app.frontmatters.set(permFile.path, { orbit_owner: "bob", orbit_permission: "owner", Author: ["bob"] });
  ext.decorate();
  assert.equal(hasRemoveBtn(), false, "doc owner policy restricts non-owner even when access verdict allows");

  ext.dispose();
});

test("V3-15 (#73): ReviewService closes & reopens review decisions across non-admin actors on real Journal", async () => {
  const obsidian = makeObsidian();
  const overrides = makeOverrides();
  const { ReviewService } = loadLocal(path.join(collabDir, "review.js"), obsidian, { overrides });

  const app = makeMemoryApp({
    "Agent/spec-a.md": "---\norigin: agent\nAuthor: [alice]\norbit_review: pending\norbit_reviewers: [bob]\norbit_review_round: 1\n---\n\nSpec A body\n",
    "Agent/spec-b.md": "---\norigin: agent\nAuthor: [alice]\nstatus: review\norbit_review: pending\norbit_reviewers: [bob]\norbit_review_round: 1\n---\n\nSpec B body\n",
  });
  app.vault.adapter.rename = async (from, to) => {
    const raw = app.files.get(from);
    if (raw === undefined) throw new Error(`ENOENT: ${from}`);
    app.files.delete(from);
    app.files.set(to, raw);
  };

  coreStoreLayout.setStoreRoot("Collaboration");
  coreStoreLayout.setLayout(2);

  let currentActor = "alice";
  const journal = new core.Journal({
    adapter: app.vault.adapter,
    actor: () => currentActor,
    isAdmin: () => false,
    team: () => ({ schema: 1, tieBreaker: "", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-10-01T00:00:00.000Z" }),
    checkIgnore: async () => false,
  });
  await journal.load();

  const plugin = {
    app,
    extension: { sectionOf: () => "agent", locationOf: () => "agent" },
    validateNotePath: p => p,
    getActor: () => currentActor,
    isAdmin: () => false,
    access: { async ready() {}, can: () => ({ ok: true, reason: "", owners: [], enforced: true }) },
    api: journal,
  };
  const service = new ReviewService(plugin);

  // Case 1: non-admin author alice creates review decision via request(), then non-admin reviewer bob approves & closes it on real Journal
  const reqA = await service.request("Agent/spec-a.md");
  assert.ok(reqA.decisionId);
  const decA0 = journal.get("decision", reqA.decisionId);
  assert.equal(decA0.values.owner, "alice");
  assert.equal(decA0.values.status, "open");

  currentActor = "bob";
  const approvedA = await service.transition("Agent/spec-a.md", "approved", { expected: "pending" });
  assert.equal(approvedA.state, "approved");
  const decA1 = journal.get("decision", reqA.decisionId);
  assert.equal(decA1.values.status, "closed");
  assert.equal(decA1.values.outcome, "approve");
  assert.equal([...app.files.keys()].some(p => p.includes("/admin/")), false);

  // Case 2: non-admin reviewer bob starts & approves spec-b (so bob owns the closed decision), then non-admin author alice reopens Round 2 via request()
  const approvedB = await service.transition("Agent/spec-b.md", "approved", { expected: "pending" });
  assert.ok(approvedB.decisionId);
  const decB0 = journal.get("decision", approvedB.decisionId);
  assert.equal(decB0.values.owner, "bob");
  assert.equal(decB0.values.status, "closed");

  currentActor = "alice";
  const round2 = await service.request("Agent/spec-b.md");
  assert.equal(round2.decisionId, approvedB.decisionId);
  assert.equal(round2.state, "pending");
  assert.equal(round2.round, 2);
  const decB1 = journal.get("decision", approvedB.decisionId);
  assert.equal(decB1.values.owner, "bob");
  assert.equal(decB1.values.status, "open");
  assert.equal(decB1.values.outcome, "");
  assert.equal([...app.files.keys()].some(p => p.includes("/admin/")), false);

  // Case 3: bob re-approves round 2, then restricts decision to owner; alice's Round-3 reopen rejects from real Journal and does not half-update the note
  currentActor = "bob";
  await service.transition("Agent/spec-b.md", "approved", { expected: "pending" });
  await journal.mutate("decision", approvedB.decisionId, { permission: "owner" }, { expectedHeads: journal.get("decision", approvedB.decisionId).heads });
  currentActor = "alice";
  await assert.rejects(() => service.request("Agent/spec-b.md"), /edit only your own/i);
  assert.equal(props.parse(app.files.get("Agent/spec-b.md")).frontmatter.orbit_review, "approved");

  await journal.dispose();
});

test("V2-ARCH-06 & PERF-04 (#90.3, #93.5): getLiveEditorFacet skips embedded OrbitLiveEditor views; liveMentionExtension remaps without full doc.toString()", async (t) => {
  const obsidian = makeObsidian({
    editorLivePreviewField: { id: "live-preview" },
    editorInfoField: { id: "editor-info" },
  });
  const facetToken = { id: "orbit-live-editor-facet" };
  let capturedMentionClass = null;
  let capturedAccessClass = null;
  let decorationMapCalls = 0;

  const cmState = {
    Facet: {
      define() {
        return { of: (v) => ({ token: facetToken, value: v }) };
      },
    },
    Compartment: class {
      of(ext) { return { compartment: this, ext }; }
      reconfigure(ext) { return { compartment: this, ext }; }
    },
    EditorState: {
      readOnly: { of: (value) => ({ readOnly: value }) },
    },
    StateEffect: {
      define() {
        const effectType = {
          of: (value) => ({
            is: (target) => target === effectType,
            value,
          }),
        };
        return effectType;
      },
    },
  };
  const cmView = {
    EditorView: class {},
    ViewPlugin: {
      fromClass(cls) {
        // Capture both liveMentionExtension and AccessHost.editorGuard plugins in load order.
        if (cls.prototype && Object.hasOwn(cls.prototype, "scheduleRescan")) capturedMentionClass = cls;
        else capturedAccessClass = cls;
        return { cls };
      },
    },
    Decoration: {
      none: { empty: true, map() { decorationMapCalls++; return this; } },
      set(marks) {
        return {
          marks,
          map(changes) {
            decorationMapCalls++;
            return {
              marks: marks.map((m) => ({
                ...m,
                from: changes.mapPos(m.from, 1),
                to: changes.mapPos(m.to, -1),
              })),
              map(nextChanges) {
                decorationMapCalls++;
                return this;
              },
            };
          },
        };
      },
      mark(spec) { return { range: (from, to) => ({ kind: "mark", from, to, ...spec }) }; },
      replace(spec) { return { range: (from, to) => ({ kind: "replace", from, to, ...spec }) }; },
    },
    WidgetType: class {},
  };
  const cmLang = {
    syntaxTree: () => ({ resolveInner: () => null }),
  };

  const i18nOverrides = makeOverrides();
  const liveEditorMod = loadLocal(path.join(repoRoot, "Obsidian/orbit-core/ui/live-editor.js"), obsidian, {
    overrides: { "@codemirror/state": cmState },
  });
  const liveFacet = liveEditorMod.getLiveEditorFacet();
  assert.ok(liveFacet, "getLiveEditorFacet returns the CM6 Facet when Facet.define is available");

  const extOverrides = {
    ...i18nOverrides,
    "@codemirror/state": cmState,
    "@codemirror/view": cmView,
    "@codemirror/language": cmLang,
    "../orbit-core/ui/live-editor": liveEditorMod,
    "../../orbit-core/ui/live-editor": liveEditorMod,
  };
  const { IdentityExtension, liveMentionExtension } = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian, {
    core,
    overrides: extOverrides,
  });
  const { AccessHost } = loadLocal(path.join(identitySrcDir, "access.js"), obsidian, {
    core,
    overrides: extOverrides,
  });

  // Build line-addressed doc whose full doc.toString() throws to prove PERF-04 never reads whole document.
  const lines = [
    "```js",
    "// @bob ignored start",
    "@bob inside visible fence",
    "```",
    "Plain paragraph outside fence mentioning @alice",
    ...Array.from({ length: 15 }, (_, idx) => `Trailing line ${idx}`),
    "@bob offscreen below viewport",
  ];
  const makeDoc = (srcLines) => {
    const lineMeta = [];
    let offset = 0;
    for (let i = 0; i < srcLines.length; i++) {
      const text = srcLines[i];
      const from = offset;
      const to = from + text.length;
      lineMeta.push({ number: i + 1, from, to, length: text.length, text });
      offset = to + 1;
    }
    const totalLength = offset - 1;
    const joined = srcLines.join("\n");
    return {
      length: totalLength,
      lines: lineMeta.length,
      toString() { throw new Error("doc.toString() must not run on build or docChanged"); },
      sliceString(from, to) { return joined.slice(from, to); },
      line(n) { return lineMeta[n - 1]; },
      lineAt(pos) {
        for (const meta of lineMeta) if (pos <= meta.to) return meta;
        return lineMeta[lineMeta.length - 1];
      },
    };
  };

  const doc1 = makeDoc(lines);
  // Visible range starts INSIDE the fenced code block (line 3) through line 5!
  const visibleRanges = [{ from: doc1.line(3).from, to: doc1.line(5).to }];

  const extPlugin = {
    disposed: false,
    mentionViews: new Set(),
    allowed: () => true,
    plugin: {
      getMembers: () => [
        { id: "alice", label: "Alice", aliases: [] },
        { id: "bob", label: "Bob", aliases: [] },
      ],
    },
  };
  const liveField = obsidian.editorLivePreviewField;
  const infoField = obsidian.editorInfoField;
  const mentionExt = liveMentionExtension(extPlugin);
  assert.ok(capturedMentionClass);

  // 1. Embedded OrbitLiveEditor view via facet must never register or decorate mentions.
  const embeddedMentionView = {
    state: {
      doc: doc1,
      readOnly: false,
      selection: { ranges: [] },
      facet: (f) => f === liveFacet,
      field: (f) => f === infoField ? { file: { path: "Notes/page.md" } } : false,
    },
    visibleRanges,
  };
  const embeddedMentionInstance = new capturedMentionClass(embeddedMentionView);
  assert.equal(extPlugin.mentionViews.size, 0);
  assert.equal(embeddedMentionInstance.decorations.empty, true);
  embeddedMentionInstance.destroy();

  // 2. AccessHost.editorGuard + lockView must never track or lock embedded OrbitLiveEditor views.
  const accessApp = makeMemoryApp({
    "Tools/obsidian/access.json": JSON.stringify({ schema: 1, enforce: true, rules: { "Restricted/": { owners: ["bob"], editors: ["bob"] } } }),
  });
  const accessHost = new AccessHost({ app: accessApp, getActor: () => "alice", admins: () => ["bob"], notifyError() {}, logger: { warn() {} } });
  t.after(() => accessHost.dispose());
  await accessHost.load();
  const guardExts = accessHost.editorGuard();
  assert.ok(Array.isArray(guardExts) && capturedAccessClass);

  let embeddedDispatches = 0;
  const embeddedAccessView = {
    state: {
      readOnly: false,
      facet: (f) => f === liveFacet,
      field: (f) => f === infoField ? { file: { path: "Restricted/locked.md" } } : false,
    },
    dispatch() { embeddedDispatches++; },
  };
  const embeddedAccessInstance = new capturedAccessClass(embeddedAccessView);
  assert.equal(accessHost.views.size, 0);
  accessHost.lockView(embeddedAccessView);
  assert.equal(embeddedDispatches, 0);
  embeddedAccessInstance.destroy();

  // Normal Markdown view IS tracked and locked when path is restricted.
  let normalDispatches = 0;
  const normalAccessView = {
    state: {
      readOnly: false,
      facet: () => false,
      field: (f) => f === infoField ? { file: { path: "Restricted/locked.md" } } : false,
    },
    dispatch() { normalDispatches++; },
  };
  const normalAccessInstance = new capturedAccessClass(normalAccessView);
  assert.equal(accessHost.views.size, 1);
  accessHost.lockView(normalAccessView);
  assert.equal(normalDispatches, 1);
  normalAccessInstance.destroy();

  // 3. Normal view liveMentionExtension scans expanded visibleRanges (fence-aware, no doc.toString) & remaps on docChanged.
  const dispatchedEffects = [];
  const normalMentionView = {
    state: {
      doc: doc1,
      selection: { ranges: [{ from: 0, to: 0 }] },
      facet: () => false,
      field: (f) => f === infoField ? { file: { path: "Notes/page.md" } } : f === liveField ? true : false,
    },
    visibleRanges,
    dispatch(tr) { dispatchedEffects.push(tr); },
  };
  const normalMentionInstance = new capturedMentionClass(normalMentionView);
  t.after(() => normalMentionInstance.destroy());
  assert.equal(extPlugin.mentionViews.size, 1);
  const initialMarks = normalMentionInstance.decorations.marks;
  // Line 3 "@bob inside visible fence" MUST be skipped because expanded range included line 1 opening ```js fence.
  assert.equal(initialMarks.some(m => (m.widget?.login || m.attributes?.["data-orbit-login"]) === "bob"), false);
  // Line 5 "@alice" MUST be matched, while offscreen line 21 "@bob" was not even scanned.
  assert.equal(initialMarks.filter(m => (m.widget?.login || m.attributes?.["data-orbit-login"]) === "alice").length, 1);

  const spansBeforeEdit = normalMentionInstance.spans;
  assert.ok(Array.isArray(spansBeforeEdit) && spansBeforeEdit.length > 0);
  const doc2 = makeDoc([" ", ...lines]);
  normalMentionView.state = {
    ...normalMentionView.state,
    doc: doc2,
  };
  normalMentionInstance.update({
    view: normalMentionView,
    docChanged: true,
    selectionSet: true,
    viewportChanged: false,
    changes: { mapPos: (p) => p + 1 },
    startState: { field: () => true },
    state: normalMentionView.state,
    transactions: [],
  });
  assert.equal(decorationMapCalls, 1, "docChanged remaps decorations via decorations.map(update.changes)");
  assert.ok(Array.isArray(normalMentionInstance.spans) && normalMentionInstance.spans.length > 0, "this.spans must not be cleared synchronously to null");
  assert.equal(normalMentionInstance.spans[0].from, spansBeforeEdit[0].from + 1);
});

test("V3-06 (#92.1): api.mutate('task', ...) enforces access.json before creating or updating task notes", async (t) => {
  const obsidian = makeObsidian();
  const app = makeMemoryApp({
    "Tools/obsidian/access.json": JSON.stringify({
      schema: 1,
      enforce: true,
      rules: {
        "Restricted/": { owners: ["bob"], editors: ["bob"] },
        "团队/成员与分工/bob (@bob)/": { owners: ["bob"], editors: ["bob"] },
      },
    }),
    "Restricted/secret.md": "---\n---\nSecret note\n",
    "Restricted/tasks.md": "---\n---\n- [ ] Task\n",
    "Notes/open-tasks.md": "---\n---\n- [ ] Open Task\n",
  });
  app.dirs.add("Restricted");
  app.dirs.add("Notes");

  app.plugins.enabledPlugins = new Set();
  const { plugin } = loadIdentityPlugin(app, obsidian, { actor: "alice" });
  await plugin.onload();
  t.after(() => plugin.unload());
  await plugin.refresh({ identity: true });
  await plugin.access.load();
  await plugin.access.ready();

  const workspaceCalls = [];
  const origWs = plugin.workspaceService;
  const taskMap = new Map([
    ["restricted-task", { id: "restricted-task", source: { path: "Restricted/tasks.md" }, values: { title: "Secret", note: "" }, heads: ["h1"] }],
    ["open-task", { id: "open-task", source: { path: "Notes/open-tasks.md" }, values: { title: "Open", note: "" }, heads: ["h2"] }],
  ]);
  plugin.workspaceService = {
    get: (id) => taskMap.get(id) || null,
    async updateTask(id, patch) { workspaceCalls.push(["update", id, patch]); return { id, ...patch }; },
    async createTask(patch, id) { workspaceCalls.push(["create", id, patch]); return { id, ...patch }; },
    dispose() { origWs?.dispose?.(); },
  };

  await assert.rejects(
    plugin.api.mutate("task", "11111111-1111-4111-8111-111111111111", { title: "Link secret", note: "Restricted/secret.md" }),
    /Access rules restrict|权限/i,
  );
  await assert.rejects(
    plugin.api.mutate("task", "restricted-task", { status: "done" }),
    /Access rules restrict|权限/i,
  );
  await assert.rejects(
    plugin.api.mutate("task", "22222222-2222-4222-8222-222222222222", { title: "Subtask", parentId: "restricted-task" }),
    /Access rules restrict|权限/i,
  );
  assert.equal(workspaceCalls.length, 0);

  const updated = await plugin.api.mutate("task", "open-task", { status: "done" });
  assert.equal(updated.status, "done");
  assert.equal(workspaceCalls.length, 1);
});

test("V3-29 (#93.11): createAttributedNote waits for Split Explorer readiness and never injects Author/orbit_owner into custom agent folders", async (t) => {
  const obsidian = makeObsidian();
  const app = makeMemoryApp({});
  app.dirs.add("AgentsCustom");
  app.dirs.add("Notes");

  const splitPlugin = {
    _loaded: false,
    api: { sectionOf: (p) => (p.startsWith("AgentsCustom/") ? "agent" : "human") },
  };
  app.plugins.enabledPlugins = new Set(["orbit-split-explorer"]);
  app.plugins.plugins["orbit-split-explorer"] = splitPlugin;

  const { plugin } = loadIdentityPlugin(app, obsidian, { actor: "alice" });
  await plugin.onload();
  t.after(() => plugin.unload());
  await plugin.refresh({ identity: true });
  await plugin.access.load();
  await plugin.access.ready();

  // Case A: Split Explorer finishes loading shortly after as "agent" -> omits Author & orbit_owner.
  const timerA = setTimeout(() => {
    splitPlugin._loaded = true;
    app.workspace.trigger("orbit-split-explorer:changed");
  }, 20);
  t.after(() => clearTimeout(timerA));
  await plugin.createAttributedNote("AgentsCustom/agent-report.md", "alice");
  const fmAgent = props.parse(app.files.get("AgentsCustom/agent-report.md")).frontmatter;
  assert.equal(Object.hasOwn(fmAgent, "Author"), false);
  assert.equal(Object.hasOwn(fmAgent, "orbit_owner"), false);
  assert.ok(fmAgent.added);

  // Case B: Split Explorer finishes loading as "human" -> injects Author & orbit_owner.
  splitPlugin._loaded = false;
  const timerB = setTimeout(() => {
    splitPlugin._loaded = true;
    app.workspace.trigger("orbit-split-explorer:loaded");
  }, 20);
  t.after(() => clearTimeout(timerB));
  await plugin.createAttributedNote("Notes/human-report.md", "alice");
  const fmHuman = props.parse(app.files.get("Notes/human-report.md")).frontmatter;
  assert.deepEqual(fmHuman.Author, ["alice"]);
  assert.equal(fmHuman.orbit_owner, "alice");

  // Case C: Split Explorer remains unready past timeout -> fail-safe omits Author & orbit_owner.
  splitPlugin._loaded = false;
  plugin.splitExplorerReadyTimeoutMs = 45;
  await plugin.createAttributedNote("AgentsCustom/still-loading.md", "alice");
  const fmTimeout = props.parse(app.files.get("AgentsCustom/still-loading.md")).frontmatter;
  assert.equal(Object.hasOwn(fmTimeout, "Author"), false);
  assert.equal(Object.hasOwn(fmTimeout, "orbit_owner"), false);
});

test("PERF-14 regression: withCreationProperties injects frontmatter synchronously on cold cache via ls-files --error-unmatch", async (t) => {
  const prevObserver = globalThis.MutationObserver;
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  t.after(() => { globalThis.MutationObserver = prevObserver; });
  const execCalls = [];
  const basePath = "/tmp/synthetic-cold-create-repo";
  const fakeChildProcess = {
    execFile(cmd, args, opts, cb) {
      execCalls.push(args);
      if (args.includes("--error-unmatch")) {
        const target = args.at(-1);
        if (target === "Notes/tracked.md") cb(null, Buffer.from("Notes/tracked.md\n", "utf8"));
        else cb(Object.assign(new Error("untracked"), { code: 1 }), Buffer.alloc(0));
        return;
      }
      setTimeout(() => cb(null, Buffer.from("Notes/tracked.md\0", "utf8")), 30);
    },
  };
  const EditorView = { updateListener: { of: () => ({}) } };
  const editorInfoField = Symbol("editorInfoField");
  const Transaction = { addToHistory: { of: v => ({ addToHistory: v }) } };
  const obsidian = makeObsidian({ editorInfoField });
  const overrides = {
    ...makeOverrides(),
    "@codemirror/view": { EditorView, Decoration: { none: {}, mark: () => ({}), widget: () => ({}) }, ViewPlugin: { fromClass: () => ({}) }, WidgetType: class {} },
    "@codemirror/state": { Transaction, RangeSetBuilder: class {} },
    "node:child_process": fakeChildProcess,
  };

  const { IdentityExtension, untracked } = loadLocal(path.join(collabDir, "identity-extension.js"), obsidian, { overrides });
  // Keep warmOnly non-blocking when cache is cold.
  assert.equal(await untracked(basePath, "Notes/fresh-card.md", { warmOnly: true }), null);

  const app = makeMemoryApp({}, { basePath });
  app.dirs.add("Notes");
  app.plugins.enabledPlugins = new Set(["orbit-split-explorer"]);
  app.plugins.plugins["orbit-split-explorer"] = {
    _loaded: true,
    api: { sectionOf: () => "human" },
  };
  const plugin = {
    app,
    settings: { autoAuthor: true, autoAttributeNewNotes: true },
    api: { getMembers: () => [{ id: "alice", label: "Alice" }] },
    getMembers: () => [{ id: "alice", label: "Alice" }],
    getActor: () => "alice",
    identityAttempted: true,
    validateNotePath: p => p,
    access: { async ready() {}, can: () => ({ ok: true, enforced: true }), assert() {} },
    workspaceService: {
      scope: { excludedFolders: [] },
      personalPaths: new Set(),
      allowedSource: () => true,
      assertWrite() {},
      async loadScope() {},
      async start() {},
      async audit() { return { async finish() {} }; },
      dispose() {},
    },
    async refresh() {},
    registerEvent() {},
    registerEditorSuggest() {},
    registerMarkdownPostProcessor() {},
    registerEditorExtension() {},
    notifyError() {},
  };
  const ext = new IdentityExtension(plugin);
  ext.join = async () => {};
  ext.saveBaseline = async () => {};
  await ext.start();
  t.after(() => ext.dispose());

  // Cold cache must still attribute untracked creates immediately on Vault.create.
  const created = await app.vault.create("Notes/fresh-card.md", "# Card\n\n插入点：\n");
  assert.ok(execCalls.some(args => args.includes("--error-unmatch") && args.at(-1) === "Notes/fresh-card.md"));
  const fmNew = props.parse(await app.vault.read(created)).frontmatter;
  assert.deepEqual(fmNew.Author, ["alice"]);
  assert.equal(fmNew.orbit_owner, "alice");
  assert.ok(fmNew.added);

  // Tracked paths checked via --error-unmatch must remain unmodified.
  const untouched = await ext.withCreationProperties("Notes/tracked.md", "正文\n", { actor: "alice" });
  assert.equal(untouched, "正文\n");
});

test("PERF-03: orbit-identity owned modules avoid barrel core and orbit-collab-core/i18n while covering all t() keys", () => {
  const ownedFiles = [
    ...fs.readdirSync(identitySrcDir).filter(f => f.endsWith(".js")).map(f => path.join(identitySrcDir, f)),
    path.join(collabDir, "identity-extension.js"),
    path.join(collabDir, "review.js"),
  ];
  for (const file of ownedFiles) {
    const src = fs.readFileSync(file, "utf8");
    assert.equal(/require\(\s*["'](?:\.\/core|(?:\.\.\/)*orbit-collab-core\/i18n|\.\/i18n)["']\s*\)/.test(src), false, `Forbidden barrel/legacy i18n import in ${file}`);
    if (file !== path.join(identitySrcDir, "plugin.js")) {
      assert.equal(/orbit-core\/collab\/journal/.test(src), false, `Unexpected journal import outside plugin.js: ${file}`);
    }
  }
  const pluginSrc = fs.readFileSync(path.join(identitySrcDir, "plugin.js"), "utf8");
  assert.match(pluginSrc, /^const BUILD = "\d{4}\.\d{2}\.\d{2}(?:-dev\.\d+)?";$/m);
  assert.match(pluginSrc, /registerCatalogs\(\[/);
});

test("ReviewService.request refuses uneditable approved page with reviewers-only message", async () => {
  const obsidian = makeObsidian();
  const overrides = makeOverrides();
  const { ReviewService } = loadLocal(path.join(collabDir, "review.js"), obsidian, { overrides });

  const closedDoc = [
    "---",
    "origin: agent",
    "orbit_owner: maint",
    "orbit_permission: participants",
    "orbit_editors: [maint]",
    "orbit_reviewers: [maint]",
    "orbit_review: approved",
    "---",
    "",
    "> [!danger] Agent 撰写 · 已通过",
    "",
    "Body",
  ].join("\n");

  const app = makeMemoryApp({ "知识与指南/不可编辑.md": closedDoc });
  let mutated = false;
  const plugin = {
    app,
    extension: { sectionOf: () => "human", locationOf: () => "human" },
    validateNotePath: p => p,
    getActor: () => "bob",
    isAdmin: () => false,
    access: { async ready() {}, can: () => ({ ok: true, enforced: true }) },
    api: {
      isAdmin: () => false,
      get: () => null,
      async mutate() { mutated = true; return {}; },
    },
  };
  const service = new ReviewService(plugin);

  await assert.rejects(
    () => service.request("知识与指南/不可编辑.md"),
    /Only the page's reviewers|审阅人/,
  );
  assert.equal(mutated, false);
  assert.equal(await app.vault.read(app.vault.getAbstractFileByPath("知识与指南/不可编辑.md")), closedDoc);
});
