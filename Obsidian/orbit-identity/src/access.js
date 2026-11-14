"use strict";
// Identity's side of folder owners and edit permissions (orbit-collab-core/access.js holds the rules): it loads
// <Tools>/obsidian/access.json and protection.json, serves `api.access` and the access.* requests, shows the bar on notes
// the member may not edit (read-only while the team enforces the rules), the dialog 负责人与权限 with its history, the
// live block ```orbit-access``` and, on a maintainer's device, follows renames of ruled paths. This is the guard in the
// interface; from 0.1.0-dev.6 Orbit Sync applies the same rules when it commits (orbit-sync/src/access-guard.js).
// Nothing is hidden: the rules are not confidentiality.
const { Modal, Notice, TFile, TFolder, setIcon } = require("obsidian");
const access = require("../../orbit-collab-core/access");
const vaultPaths = require("../../orbit-collab-core/vault-paths");
const { documentOwner, documentLogins } = require("../../orbit-collab-core/document-metadata");
const { renderPerson, pickMembers } = require("../../orbit-collab-core/people");
const { GitHistory, gitBinary } = require("../../orbit-collab-core/git-history");
const { parseTrailers } = require("../../orbit-collab-core/editing");
const { openChanges } = require("../../orbit-collab-core/changes");
const { sentinel, nextCount } = require("../../orbit-collab-core/windowed-list");
const { t, registerCatalogs } = require("../../orbit-core/runtime/i18n");
const { getLiveEditorFacet } = require("../../orbit-core/ui/live-editor");
registerCatalogs([{
  "Access rules are still loading. Wait a moment and try again.": "编辑规则仍在加载，请稍候再试。",
  "Protected file: {path}{owners}": "受保护的文件：{path}{owners}",
  "Document permissions restrict this edit{owners}.": "文档权限限制此次编辑{owners}。",
  "Only team administrators can manage access rules{owners}.": "只有团队管理员可以管理编辑规则{owners}。",
  "Access rules restrict {action} on {path}{owners}.": "编辑规则限制对 {path} 执行 {action}{owners}。",
}]);
const kit = require("../../orbit-collab-core/ui-kit");
const { button } = require("./ui");

const RELOAD_MS = 300, SESSION_GAP_MS = 30 * 60000, PAGE = 20, MAX_HISTORY_ACCESS = 40;
const MARK = "ORBIT-COMMIT";
// A request's prefix written into shared tasks is fixed Chinese, like the review banner.
const REQUEST_TITLE = "申请编辑：";
const dayOf = ms => { const date = new Date(ms); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const fold = text => String(text ?? "").normalize("NFC").toLowerCase();
const lower = fold;
const stripSlash = text => String(text ?? "").replace(/\/+$/, "");
const within = (path, folder) => {
  const f = fold(stripSlash(folder)), p = fold(stripSlash(path));
  return !f || p === f || p.startsWith(`${f}/`);
};

class AccessHost {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app;
    this.state = { enforce: false, rules: {}, errors: [], protection: null, text: "" };
    this.loaded = false; this.managed = false; this.readyPromise = null;
    this.syncPullingUntil = 0;
    this.blocks = new Set(); this.queue = Promise.resolve(); this.reported = "";
  }
  get file() { return vaultPaths.teamConfigPath(vaultPaths.rootNames(this.app), "access.json"); }
  get protectionFile() { return vaultPaths.teamConfigPath(vaultPaths.rootNames(this.app), "protection.json"); }

  // At layout-ready: the first read, the watchers, the editor guard, the bars and the live block.
  start() {
    const plugin = this.plugin, watched = path => typeof path === "string" && [this.file, this.protectionFile].some(file => lower(file) === lower(path));
    for (const name of ["create", "modify", "delete", "rename"]) plugin.registerEvent(this.app.vault.on(name, (file, old) => {
      if (watched(file?.path) || watched(old)) { clearTimeout(this.reloadTimer); this.reloadTimer = setTimeout(() => void this.load(), RELOAD_MS); }
    }));
    plugin.registerEvent(this.app.vault.on("rename", (file, old) => this.followRename(file, old)));
    plugin.registerEvent(this.app.workspace.on("orbit-sync:changed", info => {
      const state = info?.state ?? this.app.plugins?.plugins?.["orbit-sync"]?.api?.status?.()?.state;
      if (state === "syncing") this.syncPullingUntil = Date.now() + 5000;
      else if (this.lastSyncState === "syncing") this.syncPullingUntil = Date.now() + 2500;
      this.lastSyncState = state || "";
    }));
    // The admins and the actor decide answers too.
    plugin.registerEvent(this.app.workspace.on("orbit-identity:changed", () => {
      const key = JSON.stringify([plugin.getActor(), plugin.admins()]);
      if (key !== this.who) { this.who = key; this.changed(); }
    }));
    for (const name of ["layout-change", "file-open"]) plugin.registerEvent(this.app.workspace.on(name, () => this.queueViews()));
    plugin.registerEvent(this.app.metadataCache.on("changed", file => { if (this.app.workspace.getLeavesOfType("markdown").some(leaf => leaf.view?.file === file)) this.queueViews(); }));
    const guard = this.editorGuard();
    if (guard && typeof plugin.registerEditorExtension === "function") plugin.registerEditorExtension(guard);
    plugin.registerMarkdownCodeBlockProcessor?.("orbit-access", (source, element) => this.renderBlock(source, element));
    this.readyPromise = this.load();
  }
  dispose() {
    clearTimeout(this.reloadTimer); clearTimeout(this.viewTimer); this.disposed = true;
    for (const leaf of this.app.workspace?.getLeavesOfType?.("markdown") || []) this.decorate(leaf.view, null);
  }

  // ---- Rules ----
  async readText(path) {
    const adapter = this.app.vault.adapter;
    try { return await adapter.exists(path) ? await adapter.read(path) : ""; } catch { return ""; }
  }
  async load() {
    const run = (async () => {
      if (this.disposed) return;
      const rootNames = vaultPaths.rootNames(this.app);
      const teamFile = vaultPaths.teamConfigPath(rootNames, "team.json");
      const syncFile = vaultPaths.teamConfigPath(rootNames, "sync.json");
      const [text, protectionText, teamText, syncText] = await Promise.all([
        this.readText(this.file),
        this.readText(this.protectionFile),
        this.readText(teamFile),
        this.readText(syncFile),
      ]);
      let protection = null;
      try { const raw = protectionText ? JSON.parse(protectionText) : null; protection = raw && typeof raw === "object" ? { paths: raw.paths, allow: raw.allow, privateFolder: typeof raw.privateFolder === "string" ? raw.privateFolder : "" } : null; }
      catch { protection = null; }
      const parsed = access.parseAccess(text, { privateFolder: protection?.privateFolder || "" });
      const key = JSON.stringify([parsed.enforce, parsed.rules, protection]);
      // An invalid file or rule is said once per content, never with the rules' text.
      const report = JSON.stringify(parsed.errors);
      if (parsed.errors.length && report !== this.reported) this.plugin.logger?.warn?.("access.invalid", { file: this.file, errors: parsed.errors.length, paths: parsed.errors.slice(0, 5).map(item => item.path), reasons: [...new Set(parsed.errors.map(item => item.reason))] });
      this.reported = parsed.errors.length ? report : "";
      this.plugin.setIssue?.("access", parsed.errors.length ? new Error(t("{count} rule(s) in {path} are invalid and restrict nothing.", { count: parsed.errors.length, path: this.file })) : null);
      const before = this.loadedKey;
      if (key !== before || !this.rulesRevision) this.rulesRevision = (this.rulesRevision || 0) + 1;
      this.state = { enforce: parsed.enforce, rules: parsed.rules, errors: parsed.errors, protection, text };
      this.managed = Boolean(text.trim() || protectionText.trim() || teamText.trim() || syncText.trim() || parsed.enforce || Object.keys(parsed.rules).length);
      this.loaded = true;
      this.loadedKey = key;
      if (key !== before) this.changed();
    })();
    this.readyPromise = run;
    return run;
  }
  changed() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-access:changed");
    this.queueViews();
    for (const block of [...this.blocks]) { if (!block.element.isConnected) this.blocks.delete(block); else this.drawBlock(block); }
  }
  // The note's own policy from its front matter (metadata cache), or null for a folder or a note without one.
  docOf(path) {
    const file = this.app.vault.getAbstractFileByPath?.(path);
    const fm = (typeof TFile === "function" && file instanceof TFile) || file?.extension === "md" ? this.app.metadataCache?.getFileCache?.(file)?.frontmatter : null;
    if (!fm) return null;
    return { owner: documentOwner(fm) || "", permission: fm.orbit_permission || "team", editors: documentLogins(fm.orbit_editors), assignees: documentLogins(fm.orbit_assignees) };
  }
  context() {
    return {
      rules: this.state.rules,
      rulesRevision: this.rulesRevision || 0,
      enforce: this.state.enforce,
      protection: this.state.protection,
      admins: this.plugin.admins?.() || this.plugin.adminLogins?.() || [],
      loading: !this.loaded,
      managed: Boolean(this.managed || this.state.enforce || Object.keys(this.state.rules || {}).length),
    };
  }
  can(action, path, { actor, to, doc } = {}) {
    try {
      const targetDoc = doc !== undefined ? doc : (action === "manage" ? null : this.docOf(path));
      return access.can(this.context(), actor === undefined ? this.plugin.getActor() : actor, action, path, { doc: targetDoc, to: to || null });
    } catch (error) {
      return { ok: false, reason: "unknown", owners: this.plugin.admins?.() || this.plugin.adminLogins?.() || [], enforced: true, error: error.message };
    }
  }
  assert(action, path, options = {}) {
    const verdict = this.can(action, path, options);
    if (!verdict.ok && (verdict.enforced || ["loading", "protected", "manage", "unknown"].includes(verdict.reason))) {
      throw new Error(this.refusalText(verdict, action, path));
    }
    return verdict;
  }
  async ready() {
    if (!this.loaded && !this.readyPromise) this.readyPromise = this.load();
    if (this.readyPromise) await this.readyPromise;
    return this.state;
  }
  refusalText(verdict, action, path) {
    const owners = verdict.owners?.length ? ` (${verdict.owners.map(id => `@${id}`).join(", ")})` : "";
    if (verdict.reason === "loading") return t("Access rules are still loading. Wait a moment and try again.");
    if (verdict.reason === "protected") return t("Protected file: {path}{owners}", { path, owners });
    if (verdict.reason === "document") return t("Document permissions restrict this edit{owners}.", { owners });
    if (verdict.reason === "manage") return t("Only team administrators can manage access rules{owners}.", { owners });
    if (verdict.reason === "unknown") return t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.");
    return t("Access rules restrict {action} on {path}{owners}.", { action, path, owners });
  }
  effective(path) { return access.effective(this.state.rules, path); }
  rules() { return JSON.parse(JSON.stringify(this.state.rules)); }
  enforce() { return this.state.enforce; }

  // Maintainers write the canonical text; every write starts from the file on disk.
  write(change) {
    const run = this.queue.then(async () => {
      await this.ready();
      const actor = this.plugin.getActor();
      if (!access.can(this.context(), actor, "manage", "").ok) throw new Error(t("Only a maintainer can change owners and permissions."));
      const currentText = await this.readText(this.file);
      const current = access.parseAccess(currentText, { privateFolder: this.state.protection?.privateFolder || "" });
      const next = await change({ enforce: current.enforce, rules: { ...current.rules } });
      if (!next) return this.rules();
      const text = access.serializeAccess(next);
      if (text === currentText) return this.rules();
      const folder = this.file.slice(0, this.file.lastIndexOf("/")), adapter = this.app.vault.adapter;
      if (!await adapter.exists(folder)) await adapter.mkdir(folder);
      await adapter.write(this.file, text);
      await this.load();
      return this.rules();
    });
    this.queue = run.catch(() => {});
    return run;
  }
  set(path, rule) {
    const raw = String(path || "").trim().replace(/^\/+/, "");
    const clean = stripSlash(raw);
    const existing = clean ? this.app.vault.getAbstractFileByPath?.(clean) : null;
    const folder = existing
      ? (Array.isArray(existing.children) || (typeof TFolder === "function" && existing instanceof TFolder) || existing.constructor?.name === "TFolder")
      : raw.endsWith("/") ? true : (/\.md$/i.test(clean) ? false : null);
    const invalidFileSlash = existing && folder === false && raw.endsWith("/");
    const normalizedInput = folder === true && clean && !raw.endsWith("/") ? `${clean}/` : raw;
    const key = (folder === null || invalidFileSlash)
      ? ""
      : access.ruleKey(normalizedInput, this.state.protection?.privateFolder || "", { folder });
    const value = access.ruleOf(rule);
    if (!key) return Promise.reject(new Error(t("Choose a vault folder (ending in /) or a note outside hidden, private and store folders.")));
    if (!value) return Promise.reject(new Error(t("A rule takes owners and editors (GitHub logins; editors may be [\"*\"]) and a duty of at most 200 characters.")));
    return this.write(state => {
      for (const existingKey of Object.keys(state.rules)) if (lower(stripSlash(existingKey)) === lower(stripSlash(key))) delete state.rules[existingKey];
      state.rules[key] = value; return state;
    });
  }
  remove(path) {
    const target = lower(stripSlash(String(path || "").trim().replace(/^\/+/, "")));
    return this.write(state => {
      for (const existingKey of Object.keys(state.rules)) {
        if (lower(existingKey) === lower(path) || (target && lower(stripSlash(existingKey)) === target)) delete state.rules[existingKey];
      }
      return state;
    });
  }
  setEnforce(value) {
    if (typeof value !== "boolean") return Promise.reject(new Error(t("enforce takes true or false.")));
    return this.write(state => ({ ...state, enforce: value }));
  }
  // A rename of a ruled path on a maintainer's device rewrites the rule's key (folders as "<path>/").
  followRename(file, old) {
    if (this.disposed || !old || !file?.path || !this.plugin.isAdmin(this.plugin.getActor())) return;
    const syncState = this.app.plugins?.plugins?.["orbit-sync"]?.api?.status?.();
    if (syncState?.state === "syncing" || Date.now() < this.syncPullingUntil) return;
    const folder = Array.isArray(file?.children) || (typeof TFolder === "function" && file instanceof TFolder) || file?.constructor?.name === "TFolder";
    const from = folder ? `${stripSlash(old)}/` : stripSlash(old), to = folder ? `${stripSlash(file.path)}/` : stripSlash(file.path);
    if (!Object.keys(this.state.rules).some(key => access.renamedKey(key, from, to) !== null)) return;
    void this.write(async state => {
      const liveSyncState = this.app.plugins?.plugins?.["orbit-sync"]?.api?.status?.();
      if (liveSyncState?.state === "syncing" || Date.now() < this.syncPullingUntil) return null;
      const adapter = this.app.vault.adapter;
      if (typeof adapter?.exists === "function") {
        const [newExists, oldExists] = await Promise.all([adapter.exists(stripSlash(file.path)), adapter.exists(stripSlash(old))]);
        if (!newExists || oldExists) return null;
      }
      if (!Object.keys(state.rules).some(key => access.renamedKey(key, from, to) !== null)) return null;
      const rules = {};
      for (const [key, rule] of Object.entries(state.rules)) rules[access.renamedKey(key, from, to) ?? key] = rule;
      return { ...state, rules };
    }).catch(error => this.plugin.logger?.warn?.("access.rename-failed", { from, to, error: error.message }));
  }

  // ---- Requests ----
  async request(operation, args) {
    await this.ready();
    if (operation === "access.get") return { file: this.file, enforce: this.state.enforce, rules: this.rules(), errors: this.state.errors.map(item => ({ ...item })) };
    if (operation === "access.check") {
      if (!access.ACTIONS.includes(args.action) || typeof args.path !== "string" || !args.path) throw new Error(t("access.check takes action (edit, create, rename, move, delete or manage), path, and optionally actor and to."));
      return { ...this.can(args.action, args.path, { actor: args.actor, to: args.to }), effective: this.effective(args.path) };
    }
    if (operation === "access.set") return this.set(args.path, args.rule);
    if (operation === "access.remove") return this.remove(args.path);
    throw new Error(t("Unknown Identity request operation."));
  }

  // ---- Notes the member may not edit ----
  // A CodeMirror compartment per editor holds EditorState.readOnly; it follows `can` on every refresh of the views.
  isEmbeddedLiveEditor(view) {
    const facet = getLiveEditorFacet();
    if (facet && view?.state && typeof view.state.facet === "function") {
      try { if (view.state.facet(facet)) return true; } catch { /* Ignore non-CM facet states. */ }
    }
    return Boolean(view?.dom?.closest?.(".orbit-live-editor"));
  }
  editorGuard() {
    let EditorState, Compartment, ViewPlugin, editorInfoField;
    try { ({ EditorState, Compartment } = require("@codemirror/state")); ({ ViewPlugin } = require("@codemirror/view")); ({ editorInfoField } = require("obsidian")); } catch { return null; }
    if (!EditorState?.readOnly || !Compartment || !ViewPlugin || !editorInfoField) return null;
    const host = this, compartment = new Compartment();
    this.views = new Set(); this.compartment = compartment; this.readOnly = EditorState.readOnly;
    const plugin = ViewPlugin.fromClass(class {
      constructor(view) {
        this.view = view;
        this.embedded = host.isEmbeddedLiveEditor(view);
        if (this.embedded) return;
        host.views.add(view);
        this.path = view.state.field(editorInfoField, false)?.file?.path;
        setTimeout(() => host.lockView(view), 0);
      }
      update(update) {
        const view = update.view || this.view;
        this.view = view;
        if (this.embedded || host.isEmbeddedLiveEditor(view)) {
          if (!this.embedded) { this.embedded = true; host.views.delete(view); }
          return;
        }
        const path = update.state.field(editorInfoField, false)?.file?.path;
        if (path !== this.path) { this.path = path; setTimeout(() => host.lockView(view), 0); }
      }
      destroy() { host.views.delete(this.view); }
    });
    return [compartment.of(EditorState.readOnly.of(false)), plugin];
  }
  lockView(view) {
    if (this.disposed || !this.compartment || !view?.state || this.isEmbeddedLiveEditor(view)) return;
    let editorInfoField;
    try { ({ editorInfoField } = require("obsidian")); } catch { return; }
    const path = view.state.field(editorInfoField, false)?.file?.path, verdict = path ? this.can("edit", path) : { ok: true };
    const locked = !verdict.ok && (verdict.enforced || verdict.reason === "loading");
    if (locked === view.state.readOnly) return;
    try { view.dispatch({ effects: this.compartment.reconfigure(this.readOnly.of(locked)) }); } catch { /* A closed editor. */ }
  }
  queueViews() { if (this.disposed) return; clearTimeout(this.viewTimer); this.viewTimer = setTimeout(() => this.refreshViews(), 50); }
  refreshViews() {
    if (this.disposed) return;
    for (const view of this.views || []) this.lockView(view);
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view, path = view?.file?.path;
      this.decorate(view, path ? this.can("edit", path) : null);
    }
  }
  // The bar above the text, the properties panel and the inline title of one view.
  decorate(view, verdict) {
    const root = view?.containerEl;
    if (!root) return;
    const show = verdict && !verdict.ok && verdict.reason !== "unknown", locked = Boolean(show && verdict.enforced);
    let bar = root.querySelector(":scope .orbit-access-bar");
    if (!show) bar?.remove();
    else {
      const members = this.plugin.getMembers(), names = verdict.owners.map(login => `@${members.find(member => member.id === login)?.label || login}`).join("、");
      const revision = JSON.stringify([view.file.path, verdict, names]);
      if (!bar) {
        bar = root.ownerDocument.createElement("div"); bar.className = "orbit-access-bar";
        const content = root.querySelector(":scope .view-content");
        (content || root).prepend(bar);
      }
      if (bar.dataset.revision !== revision) {
        bar.dataset.revision = revision; bar.replaceChildren(); bar.dataset.enforced = String(locked);
        const icon = bar.createSpan({ cls: "orbit-access-bar-icon" }); setIcon(icon, locked ? "lock" : "info");
        bar.createSpan({ cls: "orbit-access-bar-text", text: verdict.owners.length ? t("{owners} in charge · you cannot edit this note", { owners: names }) : t("You cannot edit this note") });
        if (!locked) bar.createSpan({ cls: "orbit-access-bar-note", text: t("A notice only for now") });
        const path = view.file.path;
        // Two quiet kit buttons (hooks: data-action="ask" and "permissions").
        const ask = button(bar, t("Ask to edit"), () => {
          ask.disabled = true; ask.classList.add("is-loading"); ask.setAttribute("aria-busy", "true");
          void this.askToEdit(path, verdict.owners[0]).finally(() => { ask.disabled = false; ask.classList.remove("is-loading"); ask.removeAttribute("aria-busy"); });
        }, { quiet: true, hook: "ask" });
        button(bar, t("Owners and permissions"), () => this.openDialog(path), { quiet: true, hook: "permissions" });
      }
    }
    // The properties panel and the inline title take no input while the note is locked.
    const panel = view.metadataEditor?.containerEl || root.querySelector(":scope .metadata-container");
    if (panel) { if (locked) panel.setAttribute("inert", ""); else panel.removeAttribute("inert"); }
    const title = view.inlineTitleEl || root.querySelector(":scope .inline-title");
    if (title) { if (locked) { title.setAttribute("contenteditable", "false"); title.dataset.orbitLocked = "true"; } else if (title.dataset.orbitLocked) { title.setAttribute("contenteditable", "true"); delete title.dataset.orbitLocked; } }
  }
  // 申请编辑: a Board task for the first owner, linking the note.
  async askToEdit(path, owner) {
    try {
      if (!owner) throw new Error(t("Nobody is in charge here; ask a maintainer."));
      const name = path.split("/").at(-1).replace(/\.md$/i, "");
      await this.plugin.workspaceService.createTask({ title: `${REQUEST_TITLE}${name}`, assignees: [owner], links: [path] });
      new Notice(t("Asked @{login} for edit access.", { login: owner }), 6000);
    } catch (error) { this.plugin.notifyError(error); }
  }

  // ---- History: editing sessions below a path, from Git ----
  // { sessions: [{ login, email, day, start, end, notes: [{ path, added, removed, base, head }], added, removed, access }],
  // more }: newest first, 20 per page; `before` (ms) continues after the last session of the previous page.
  async history(path, { before } = {}) {
    const folder = String(path || "").replace(/\/$/, "");
    const sessions = await this.sessions(folder);
    const older = Number.isFinite(before) ? sessions.filter(session => session.end < before) : sessions;
    return { sessions: older.slice(0, PAGE), more: older.length > PAGE };
  }
  async sessions(folder) {
    const root = this.app.vault.adapter.getBasePath?.();
    if (!root) throw new Error(t("A desktop filesystem vault is required to read Git identity."));
    const git = new GitHistory({ root, gitPath: await gitBinary(this.app), logger: this.plugin.logger });
    try {
      if (!await git.available()) throw new Error(t("The vault is not a Git repository with commits."));
      const head = await git.head(), cached = this.historyCache;
      if (cached?.folder === folder && cached.head === head) return cached.sessions;
      const first = await git.rootOf("HEAD"), file = this.file;
      const specs = folder ? [folder, file] : [];
      const commits = first && first !== head ? await git.log(first, "HEAD", { details: true, paths: specs }) : [];
      const counts = await this.numstat(git, folder);
      const sessions = [], open = new Map(), budget = { checks: 0 };
      for (const commit of commits) {
        const notes = commit.paths.filter(entry => /\.md$/i.test(entry.path) && within(entry.path, folder));
        const changedRules = commit.paths.some(entry => lower(entry.path) === lower(file)) ? await this.ruleChanged(git, commit, folder, budget) : false;
        if (!notes.length && !changedRules) continue;
        const trailers = new Map(parseTrailers(commit.message).map(item => [item.path, item.session]));
        const login = commit.login || commit.email || "", day = dayOf(commit.at);
        // Commits naming an editing session join it; others join the author's group of the last 30 minutes that day.
        const named = notes.map(entry => trailers.get(entry.path)).find(Boolean);
        const key = changedRules ? `access:${commit.sha}` : named ? `s:${named}:${login}:${day}` : `a:${login}:${day}`;
        let session = open.get(key);
        if (session && !named && !changedRules && commit.at - session.end > SESSION_GAP_MS) session = null;
        if (!session) { session = { login, email: commit.login ? "" : commit.email, day, start: commit.at, end: commit.at, notes: [], added: 0, removed: 0, access: changedRules }; sessions.push(session); open.set(key, session); }
        session.end = Math.max(session.end, commit.at);
        for (const entry of notes) {
          const count = counts.get(`${commit.sha}:${entry.path}`) || { added: 0, removed: 0 };
          let note = session.notes.find(item => item.path === entry.path || (entry.oldPath && item.path === entry.oldPath));
          if (!note) { note = { path: entry.path, oldPath: entry.oldPath || "", added: 0, removed: 0, base: entry.status === "A" ? "" : commit.parents?.[0] || "", head: commit.sha }; session.notes.push(note); }
          note.path = entry.path; note.head = commit.sha; note.added += count.added; note.removed += count.removed;
          session.added += count.added; session.removed += count.removed;
        }
      }
      const result = sessions.sort((a, b) => b.end - a.end);
      this.historyCache = { folder, head, sessions: result };
      return result;
    } finally { git.dispose(); }
  }
  // Lines added and removed per commit and note below the folder: Map("<sha>:<path>" → { added, removed }).
  async numstat(git, folder) {
    const counts = new Map();
    const { stdout } = await git.run(["log", "--no-merges", "--numstat", "-z", "-M", "--no-color", "--no-show-signature", `--format=%x00${MARK}%x00%H`, "HEAD", "--",
      ...(folder ? [`:(literal)${folder}`] : [])], { maxBuffer: 64 * 1048576 });
    const tokens = stdout.toString("utf8").split("\0");
    let sha = "";
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i].replace(/^\n+/, "");
      if (token === MARK) { sha = tokens[++i] || ""; continue; }
      const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(token);
      if (!match || !sha) continue;
      let path = match[3];
      if (!path) { path = tokens[i + 2] || ""; i += 2; }
      counts.set(`${sha}:${path}`, { added: match[1] === "-" ? 0 : Number(match[1]), removed: match[2] === "-" ? 0 : Number(match[2]) });
    }
    return counts;
  }
  // Whether a commit of access.json changed what applies at the folder.
  async ruleChanged(git, commit, folder, budget = { checks: 0 }) {
    budget.checks += 1;
    if (budget.checks > MAX_HISTORY_ACCESS) return true;
    const parent = commit.parents?.[0], file = this.file;
    const specs = [`${commit.sha}:${file}`, ...(parent ? [`${parent}:${file}`] : [])];
    let blobs;
    try { blobs = await git.blobs(specs); } catch { return true; }
    const at = sha => JSON.stringify(access.effective(access.parseAccess(blobs.get(`${sha}:${file}`)?.text || "").rules, folder ? `${folder}/` : ""));
    return !parent || at(commit.sha) !== at(parent);
  }

  // ---- Dialog 负责人与权限 ----
  openDialog(path) {
    if (this.plugin.disposed || typeof path !== "string") return;
    new AccessModal(this, path).open();
  }

  // ---- Live block ```orbit-access``` ----
  renderBlock(source, element) {
    const block = { element, under: String(source || "").trim().split(/\r?\n/)[0].trim() };
    this.blocks.add(block); this.drawBlock(block);
  }
  drawBlock(block) {
    const { element, under } = block, members = this.plugin.getMembers();
    element.replaceChildren(); element.classList.add("orbit-access-block");
    const rows = Object.entries(this.state.rules).filter(([key]) => !under || within(key, under)).sort((a, b) => a[0].localeCompare(b[0]));
    if (!rows.length) { element.createDiv({ cls: "orbit-ui-empty", text: t("No owners are set here yet.") }); return; }
    const list = element.createDiv({ cls: "orbit-ui-list" });
    for (const [key, rule] of rows) {
      const row = list.createDiv({ cls: "orbit-ui-list-row orbit-access-rule" }), title = row.createSpan({ cls: "orbit-ui-list-title" });
      const name = title.createEl("a", { cls: "orbit-ui-list-text internal-link", text: key, attr: { href: "#" } });
      name.addEventListener("click", event => { event.preventDefault(); this.openDialog(key); });
      if (rule.duty) title.createSpan({ cls: "orbit-ui-list-meta", text: rule.duty });
      const people = row.createSpan({ cls: "orbit-ui-list-people" });
      for (const login of rule.owners) renderPerson(people, login, { label: members.find(member => member.id === login)?.label, members });
      row.createSpan({ cls: "orbit-ui-list-meta", text: editorsText(rule.editors, members) });
    }
  }
}
function editorsText(editors, members) {
  if (editors === undefined || editors === null) return t("Editors: inherited");
  if (editors.includes("*")) return t("Editors: every member");
  if (!editors.length) return t("Editors: owners only");
  return t("Editors: {people}", { people: editors.map(login => `@${members.find(member => member.id === login)?.label || login}`).join("、") });
}

class AccessModal extends Modal {
  constructor(host, path) { super(host.app); this.host = host; this.plugin = host.plugin; this.path = path; this.tab = "rules"; this.ends = []; }
  get folder() { return Array.isArray(this.app.vault.getAbstractFileByPath(this.path.replace(/\/$/, ""))?.children) || this.path.endsWith("/"); }
  get key() { const bare = this.path.replace(/\/$/, ""); return this.folder ? `${bare}/` : bare; }
  onOpen() {
    this.plugin.dialogs?.add(this);
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog", "orbit-access-dialog");
    this.titleEl.setText(t("Owners and permissions"));
    this.ref = this.app.workspace.on("orbit-access:changed", () => { if (this.tab === "rules") this.render(); });
    this.render();
  }
  onClose() { this.app.workspace.offref(this.ref); for (const end of this.ends.splice(0)) end.disconnect(); this.contentEl.empty(); this.plugin.dialogs?.delete(this); this.closed = true; }
  render() {
    for (const end of this.ends.splice(0)) end.disconnect();
    this.contentEl.empty();
    this.contentEl.createDiv({ cls: "orbit-ui-path", text: this.key });
    // The two pages are the kit's segmented control (arrows move between them); data-tab names each one. A switch
    // redraws the dialog, so the chosen tab takes the focus back.
    const tabs = kit.segmented(this.contentEl, { label: t("Owners and permissions"), value: this.tab,
      options: [{ id: "rules", label: t("Owners and permissions") }, { id: "history", label: t("Edit history") }],
      onChange: id => {
        const refocus = tabs.el.contains(tabs.el.ownerDocument.activeElement);
        this.tab = id; this.render();
        if (refocus) this.contentEl.querySelector(`[data-tab="${id}"]`)?.focus();
      } });
    tabs.el.dataset.group = "tab";
    for (const item of tabs.el.querySelectorAll("button[data-id]")) item.dataset.tab = item.dataset.id;
    if (this.tab === "rules") this.renderRules(); else void this.renderHistory();
  }
  renderRules() {
    const host = this.host, members = this.plugin.getMembers(), found = host.effective(this.key), own = host.state.rules[Object.keys(host.state.rules).find(key => lower(key) === lower(this.key))] || null;
    const label = login => members.find(member => member.id === login)?.label || login;
    const section = this.contentEl.createDiv({ cls: "orbit-ui-modal-section" });
    const line = (name, value, source, field) => {
      const row = section.createDiv({ cls: "orbit-access-line", attr: { "data-field": field } });
      row.createSpan({ cls: "orbit-ui-field-label", text: name });
      const body = row.createSpan({ cls: "orbit-access-value" });
      if (Array.isArray(value)) { if (!value.length) body.createSpan({ text: t("Nobody") }); for (const login of value) { const tag = body.createSpan({ cls: "orbit-identity-person" }); renderPerson(tag, login, { label: label(login), members }); tag.createSpan({ text: label(login) }); } }
      else body.createSpan({ text: value });
      if (source) row.createSpan({ cls: "orbit-ui-meta", text: t("from {path}", { path: source }) });
    };
    line(t("Owners"), found.owners, found.sources.owners.filter(key => lower(key) !== lower(this.key)).join("、"), "owners");
    line(t("Editors"), found.editors === null ? t("Every member") : found.editors.includes("*") ? t("Every member") : found.editors.length ? found.editors : t("Owners only"), found.sources.editors && lower(found.sources.editors) !== lower(this.key) ? found.sources.editors : "", "editors");
    line(t("Duty"), found.duty || "—", found.sources.duty && lower(found.sources.duty) !== lower(this.key) ? found.sources.duty : "", "duty");
    // One notice. While the team does not enforce the rules they are only shown, and it says what would hold for this
    // member here once the team does; while the team does, what holds.
    const verdict = host.can("edit", this.folder ? `${this.key}x.md` : this.key);
    section.createDiv({ cls: "orbit-ui-meta orbit-access-verdict", attr: { "data-field": "verdict" }, text: host.state.enforce
      ? t(verdict.ok ? "The team enforces these rules: you may edit here." : "The team enforces these rules: you cannot edit here.")
      : t(verdict.ok ? "These rules are only shown for now; once the team enforces them, you may still edit here." : "These rules are only shown for now; once the team enforces them, you cannot edit here.") });
    // A note's own policy: the existing people controls edit it.
    if (!this.folder) {
      const doc = host.docOf(this.key);
      if (doc) {
        const policy = this.contentEl.createDiv({ cls: "orbit-ui-modal-section" });
        policy.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("This note's own policy") });
        policy.createDiv({ cls: "orbit-ui-meta", text: t("Owner: {owner} · Permission: {permission}", { owner: doc.owner ? `@${label(doc.owner)}` : "—", permission: doc.permission }) });
        const file = this.app.vault.getAbstractFileByPath(this.key);
        if (file) button(policy, t("Set priority and permission"), () => { this.close(); this.plugin.openDocumentPolicy(file); }, { hook: "policy" });
      }
    }
    if (host.can("manage", this.key).ok) this.renderEditor(own, members, label);
    this.contentEl.createDiv({ cls: "orbit-ui-field-help orbit-access-honest", text: t("This is a collaboration guard, not confidentiality: every member's device holds the whole vault. Keep confidential material in the private folder.") });
    // The rule editor's sticky footer comes last, so it never covers the note above it.
    const footer = this.contentEl.querySelector(":scope > .orbit-ui-modal-footer");
    if (footer) this.contentEl.appendChild(footer);
  }
  renderEditor(own, members, label) {
    const box = this.contentEl.createDiv({ cls: "orbit-ui-modal-section" });
    box.createEl("h3", { cls: "orbit-ui-modal-section-title", text: own ? t("Rule for this place") : t("Add a rule for this place") });
    const draft = { owners: [...(own?.owners || [])], editors: own?.editors ? [...own.editors] : undefined, duty: own?.duty || "" };
    const people = (parent, list) => { parent.empty(); if (!list.length) parent.createSpan({ cls: "orbit-ui-meta", text: t("Nobody") }); for (const login of list) { const tag = parent.createSpan({ cls: "orbit-identity-person" }); renderPerson(tag, login, { label: label(login), members }); tag.createSpan({ text: label(login) }); } };
    const ownersRow = box.createDiv({ cls: "orbit-access-line", attr: { "data-field": "rule-owners" } }); ownersRow.createSpan({ cls: "orbit-ui-field-label", text: t("Owners") });
    const ownersEl = ownersRow.createSpan({ cls: "orbit-access-value" }); people(ownersEl, draft.owners);
    // With its icon, as Choose members in a document's dialog: a quiet label alone beside 无 read as plain text.
    button(ownersRow, t("Choose"), () => pickMembers(this.app, draft.owners, selected => { draft.owners = [...selected]; people(ownersEl, draft.owners); }), { quiet: true, small: true, icon: "user-plus", hook: "choose-owners" });
    const editorsRow = box.createDiv({ cls: "orbit-access-line", attr: { "data-field": "rule-editors" } }); editorsRow.createSpan({ cls: "orbit-ui-field-label", text: t("Editors") });
    const editorsEl = box.createDiv({ cls: "orbit-access-value" });
    const mode = () => draft.editors === undefined ? "inherit" : draft.editors.includes("*") ? "all" : draft.editors.length ? "people" : "owners";
    const showPeople = () => { editorsEl.empty(); if (mode() === "people") people(editorsEl, draft.editors); };
    // Who may edit: the kit's segmented control. Chosen people opens the member picker; the choice moves there only
    // once members are chosen.
    const modes = kit.segmented(editorsRow, { label: t("Editors"), value: mode(),
      options: [{ id: "inherit", label: t("Inherited") }, { id: "all", label: t("Every member") }, { id: "owners", label: t("Owners only") }, { id: "people", label: t("Chosen people") }],
      onChange: id => {
        if (id === "inherit") draft.editors = undefined; else if (id === "all") draft.editors = ["*"]; else if (id === "owners") draft.editors = [];
        else { pickMembers(this.app, (draft.editors || []).filter(login => login !== "*"), selected => { draft.editors = [...selected]; modes.set(mode()); showPeople(); }); modes.set(mode()); return; }
        showPeople();
      } });
    showPeople();
    const dutyRow = box.createDiv({ cls: "orbit-access-line", attr: { "data-field": "rule-duty" } }); dutyRow.createSpan({ cls: "orbit-ui-field-label", text: t("Duty") });
    const duty = dutyRow.createEl("input", { cls: "orbit-access-duty", attr: { type: "text", maxlength: "200", placeholder: t("What the owners are responsible for here") } });
    duty.value = draft.duty; duty.addEventListener("input", () => { draft.duty = duty.value; });
    const error = box.createDiv({ cls: "orbit-identity-inline-error", attr: { role: "alert" } });
    const footer = this.contentEl.createDiv({ cls: "orbit-ui-modal-footer" });
    const act = async work => { error.setText(""); try { await work(); } catch (failure) { error.setText(t(failure.message)); } };
    if (own) button(footer, t("Remove rule"), () => void act(() => this.host.remove(this.key)), { quiet: true, danger: true, hook: "remove-rule" });
    footer.createDiv({ cls: "orbit-ui-spacer" });
    button(footer, t("Save rule"), () => void act(() => this.host.set(this.key, { owners: draft.owners, ...(draft.editors ? { editors: draft.editors } : {}), ...(draft.duty.trim() ? { duty: draft.duty.trim() } : {}) })), { primary: true, hook: "save-rule" });
  }
  async renderHistory() {
    const body = this.contentEl.createDiv({ cls: "orbit-ui-modal-section" });
    body.createDiv({ cls: "orbit-ui-empty", text: t("Reading the history…") });
    let page;
    try { page = await this.host.history(this.key); } catch (error) { if (this.closed) return; body.empty(); body.createDiv({ cls: "orbit-ui-banner", attr: { "data-tone": "error" }, text: t(error.message) }); return; }
    if (this.closed || this.tab !== "history") return;
    body.empty();
    if (!page.sessions.length) { body.createDiv({ cls: "orbit-ui-empty", text: t("No changes here yet.") }); return; }
    const members = this.plugin.getMembers(), label = login => members.find(member => member.id === login)?.label || login;
    const list = body.createDiv({ cls: "orbit-ui-list orbit-access-history" }), sessions = [...page.sessions];
    let drawn = 0, more = page.more;
    const draw = session => {
      const row = list.createDiv({ cls: "orbit-ui-list-row orbit-access-session" }), title = row.createSpan({ cls: "orbit-ui-list-title" });
      const when = new Date(session.end).toLocaleString(this.plugin.settings?.language === "en" ? "en" : "zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
      title.createSpan({ cls: "orbit-ui-list-text", text: session.access ? t("{who} · {when} · permission change", { who: `@${label(session.login)}`, when })
        : t("{who} · {when} · {count} note(s) · +{added} −{removed}", { who: `@${label(session.login)}`, when, count: session.notes.length, added: session.added, removed: session.removed }) });
      for (const note of session.notes) {
        const item = title.createSpan({ cls: "orbit-ui-list-meta orbit-access-note" });
        item.createSpan({ text: `${note.path.split("/").at(-1).replace(/\.md$/i, "")} +${note.added} −${note.removed} ` });
        const look = item.createEl("a", { text: t("View changes"), attr: { href: "#" } });
        // The changes open in a tab (0.1.0-dev.6), which a dialog would cover: the dialog closes first.
        look.addEventListener("click", event => { event.preventDefault(); this.close(); void openChanges(this.app, note.path, { change: { path: note.path, base: note.base, head: note.head, editor: session.login, at: new Date(session.end).toISOString() } }).catch(error => this.plugin.notifyError(error)); });
      }
    };
    const end = sentinel(list, { root: this.modalEl, label: () => t("Show more"), more: async () => {
      if (drawn >= sessions.length && more) { const next = await this.host.history(this.key, { before: sessions.at(-1).end }); sessions.push(...next.sessions); more = next.more; }
      const count = nextCount(drawn, sessions.length, PAGE); for (; drawn < count; drawn++) draw(sessions[drawn]);
      end.update(sessions.length - drawn + (more ? 1 : 0));
    } });
    this.ends.push(end);
    for (; drawn < sessions.length; drawn++) draw(sessions[drawn]);
    end.update(more ? 1 : 0);
  }
}

module.exports = { AccessHost, AccessModal };
