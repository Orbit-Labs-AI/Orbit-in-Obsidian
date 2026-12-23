"use strict";

const { Notice, TFile, TFolder, setIcon } = require("obsidian");
const access = require("../../orbit-collab-core/access");
const vaultPaths = require("../../orbit-collab-core/vault-paths");
const { readDocument } = require("../../orbit-core/collab/document-store");
const { parseProtection, protectionInForce, parseEditRules } = require("../../orbit-core/collab/team-rules");
const { readRules, readRuleFile, RuleFile } = require("../../orbit-core/storage/rule-file");
const { t } = require("../../orbit-core/runtime/i18n");
const {
  OrbitModal, refuse, fail, div, span, runBusy, fmtTime,
  memberLabel, button, banner, personTag, listRow, PERMISSION_LABELS,
} = require("./ui");

const peopleMod = () => require("../../orbit-collab-core/people");
const gitHistoryMod = () => require("../../orbit-collab-core/git-history");
const editingMod = () => require("../../orbit-collab-core/editing");
const changesMod = () => require("../../orbit-collab-core/changes");
const windowedMod = () => require("../../orbit-collab-core/windowed-list");
const liveEditorMod = () => require("../../orbit-core/ui/live-editor");
const kitMod = () => require("../../orbit-collab-core/ui-kit");

const RELOAD_MS = 300, READ_AGAIN_MS = Object.freeze([1000, 5000, 30000, 60000]), SESSION_GAP_MS = 30 * 60000, PAGE = 20, MAX_HISTORY_ACCESS = 40, LOG_BUFFER = 64 * 1048576;
const REFUSAL_CODES = Object.freeze({ loading: "NOT_READY", unknown: "NOT_READY", protected: "FORBIDDEN", document: "FORBIDDEN", manage: "FORBIDDEN" });
const failedText = (app, err, action) => require("../../orbit-core/ui/action-error").actionError(err, { app }, "identity.action-failed", action);
const MARK = "ORBIT-COMMIT", REQUEST_TITLE = "申请编辑：", SHA = /^[0-9a-f]{40}$/;
const NOREPLY = /^(?:\d+\+)?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)@users\.noreply\.github\.com$/i;
const STATUS_MAP = Object.freeze({ A: "A", D: "D", R: "R", C: "C", M: "M", T: "M" });
const LOG_BASE = Object.freeze(["log", "--no-merges", "-z", "-M", "--no-color", "--no-show-signature"]);

const fold = s => String(s ?? "").normalize("NFC").toLowerCase();
const stripSlash = s => String(s ?? "").replace(/\/+$/, "");
const norm = s => fold(stripSlash(s));
const within = (p, f) => { const a = norm(f), b = norm(p); return !a || b === a || b.startsWith(`${a}/`); };
const isFolderObj = o => Array.isArray(o?.children) || (typeof TFolder === "function" && o instanceof TFolder) || o?.constructor?.name === "TFolder";
const pulledPaths = d => new Set(["added", "modified", "deleted"].flatMap(f => (Array.isArray(d?.[f]) ? d[f] : [])).filter(p => typeof p === "string" && p));
const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function wholeRules(text) {
  const parsed = parseEditRules(text);
  if (parsed.errors.length) throw new Error("The file holds a rule that this build cannot use.");
  return parsed;
}

function parseFullLog(text) {
  const tokens = text.split("\0"), commits = [];
  let cur = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^\n+/, "");
    if (!tok) continue;
    if (tok === MARK) {
      const [sha, email = "", time = "", parents = "", message = ""] = tokens.slice(i + 1, i + 6);
      i += 5;
      if (!SHA.test(sha || "")) continue;
      cur = {
        sha, email, login: NOREPLY.exec(email)?.[1]?.toLowerCase() || "",
        at: /^\d+$/.test(time) ? Number(time) * 1000 : 0,
        parents: parents.split(" ").filter(p => SHA.test(p)),
        message: String(message).slice(0, 65536), paths: [],
      };
      commits.push(cur);
      continue;
    }
    const m = /^([ACDMRTUXB])\d*$/.exec(tok), two = Boolean(m && "RC".includes(m[1]));
    const first = tokens[++i], second = two ? tokens[++i] : "", status = m ? STATUS_MAP[m[1]] || "" : "";
    if (cur && status && first && (!two || second)) cur.paths.push({ status, path: two ? second : first, oldPath: status === "A" ? "" : first });
  }
  return commits;
}

class AccessHost {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, loaded: false, managed: false, readyPromise: null, requestedFile: "",
      pullPaths: null, blocks: new Set(), queue: Promise.resolve(), loading: Promise.resolve(), reported: "", readFailures: 0,
      state: { enforce: false, rules: {}, errors: [], protection: null },
    });
    this.protectionRules = this.ruleFile("protection", parseProtection);
    this.accessRules = this.ruleFile("access", async text => {
      await this.protectionRules.turn;
      return parseEditRules(text, { privateFolder: this.privateFolder || "" });
    });
  }
  get privateFolder() {
    const { last } = this.protectionRules;
    return last ? last.value?.privateFolder || "" : null;
  }
  teamFile(name) { return vaultPaths.teamConfigPath(vaultPaths.rootNames(this.app), name); }
  get file() { return this.teamFile("access.json"); }
  get protectionFile() { return this.teamFile("protection.json"); }
  ruleFile(name, parse) {
    const key = `orbit-identity-${name}`, path = () => this.teamFile(`${name}.json`);
    return new RuleFile({
      parse,
      read: (use, had) => readRuleFile(this.app.vault.adapter, path(), use, { had }),
      keep: text => this.plugin.saveLocalValue?.(key, { text }),
      kept: () => this.plugin.localValue?.(key),
      older: use => this.olderRules(path(), use),
    });
  }

  start() {
    const { plugin, app } = this;
    const on = (src, ev, fn) => plugin.registerEvent(src.on(ev, fn));
    const watched = p => typeof p === "string" && (fold(p) === fold(this.file) || fold(p) === fold(this.protectionFile));
    for (const ev of ["create", "modify", "delete", "rename"]) {
      on(app.vault, ev, (f, old) => { if (watched(f?.path) || watched(old)) { clearTimeout(this.reloadTimer); this.reloadTimer = setTimeout(() => void this.load(), RELOAD_MS); } });
    }
    on(app.vault, "rename", (f, old) => this.followRename(f, old));
    on(app.workspace, "orbit-sync:pulling", d => { this.pullPaths = pulledPaths(d); });
    on(app.workspace, "orbit-sync:pulled", () => { this.pullPaths = null; });
    on(app.workspace, "orbit-sync:changed", info => { if (typeof info?.state === "string" && info.state !== "syncing") this.pullPaths = null; });
    on(app.workspace, "orbit-identity:changed", () => {
      const key = JSON.stringify([plugin.getActor(), plugin.admins()]);
      if (key !== this.who) { this.who = key; this.changed(); }
    });
    for (const ev of ["layout-change", "file-open"]) on(app.workspace, ev, () => this.queueViews());
    on(app.metadataCache, "changed", f => { if (app.workspace.getLeavesOfType("markdown").some(l => l.view?.file === f)) this.queueViews(); });
    const guard = this.editorGuard();
    if (guard && typeof plugin.registerEditorExtension === "function") plugin.registerEditorExtension(guard);
    plugin.registerMarkdownCodeBlockProcessor?.("orbit-access", (src, el) => this.renderBlock(src, el));
    if (!this.readyPromise || this.requestedFile !== this.file) this.readyPromise = this.load();
  }
  dispose() {
    clearTimeout(this.reloadTimer);
    clearTimeout(this.readTimer);
    clearTimeout(this.viewTimer);
    this.disposed = true;
    this.views?.clear();
    for (const leaf of this.app.workspace?.getLeavesOfType?.("markdown") || []) this.decorate(leaf.view, null);
  }
  pulling(p) { return Boolean(this.pullPaths?.size) && [...this.pullPaths].some(i => within(i, p) || within(p, i)); }

  load() {
    const run = this.loading.then(() => this.loadNow());
    this.loading = run.catch(() => {});
    return (this.readyPromise = run);
  }
  async loadNow() {
    if (this.disposed) return;
    this.requestedFile = this.file;
    const [protection, read, shared] = await Promise.all([
      this.protectionRules.load(), this.accessRules.load(), this.app.vault.adapter.exists(this.teamFile("sync.json")).catch(() => false),
    ]);
    if (this.disposed) return;
    const { enforce, rules } = read.value || { enforce: false, rules: {} }, guards = protectionInForce(protection);
    const errors = read.state === "unusable" ? read.error?.errors || [{ path: "", reason: read.text === null ? "unreadable" : "json" }] : read.value?.errors || [];
    const key = JSON.stringify([enforce, rules, guards]), report = errors.length ? JSON.stringify(errors) : "";
    if (report && report !== this.reported) {
      this.plugin.logger?.warn?.("access.invalid", {
        file: this.file, errors: errors.length, paths: errors.slice(0, 5).map(i => i.path), reasons: [...new Set(errors.map(i => i.reason))],
      });
    }
    this.reported = report;
    this.noteFile("access", this.file, read, errors.length ? t("{count} rule(s) in {path} are invalid and restrict nothing.", { count: errors.length, path: this.file }) : "");
    this.noteFile("protection", this.protectionFile, protection);
    const unread = [protection, read].filter(i => i.state === "unusable" && i.text === null), first = !this.loaded, before = this.loadedKey;
    this.readAgain(unread.length > 0);
    if (key !== before || !this.rulesRevision) this.rulesRevision = (this.rulesRevision || 0) + 1;
    this.state = { enforce, rules, errors, protection: guards };
    this.managed = Boolean(read.state !== "missing" || protection.state !== "missing" || shared || enforce || Object.keys(rules).length);
    if (unread.every(i => i.known)) this.loaded = true;
    this.loadedKey = key;
    if (key !== before || (first && this.loaded)) this.changed();
  }
  noteFile(name, path, read, otherwise = "") {
    const text = read.state !== "unusable" ? otherwise
      : read.text === null
        ? read.known
          ? t("{path} could not be read; the rules read last stay in force, and Orbit reads it again.", { path })
          : t("{path} could not be read yet, so notes stay read-only until Orbit knows who may edit them. It tries again by itself.", { path })
        : read.known
          ? t("{path} is damaged or comes from a newer version; the rules read last stay in force until a maintainer repairs it.", { path })
          : t("{path} is damaged or comes from a newer version, and no earlier version can be read. A maintainer needs to repair it.", { path });
    this.plugin.setIssue?.(name, text ? new Error(text) : null);
  }
  readAgain(needed) {
    clearTimeout(this.readTimer);
    if (!needed) { this.readFailures = 0; return; }
    const wait = READ_AGAIN_MS[Math.min(this.readFailures, READ_AGAIN_MS.length - 1)];
    this.readFailures += 1;
    this.readTimer = setTimeout(() => void this.load(), wait);
  }

  changed() {
    if (this.disposed) return;
    this.app.workspace.trigger("orbit-access:changed");
    this.queueViews();
    for (const b of [...this.blocks]) if (!b.element.isConnected) this.blocks.delete(b); else this.drawBlock(b);
  }
  docOf(p) {
    const vault = this.app.vault, name = stripSlash(p), nfc = name.normalize("NFC");
    const file = vault.getAbstractFileByPath?.(name) || (name !== nfc && vault.getAbstractFileByPath?.(nfc))
      || vault.getAbstractFileByPathInsensitive?.(nfc);
    return (typeof TFile === "function" && file instanceof TFile) || file?.extension === "md" ? readDocument(this.app, file.path || name) : null;
  }
  context() {
    return {
      rules: this.state.rules, rulesRevision: this.rulesRevision || 0, enforce: this.state.enforce, protection: this.state.protection,
      admins: this.plugin.admins?.() || [], loading: !this.loaded,
      managed: Boolean(this.managed || this.state.enforce || Object.keys(this.state.rules || {}).length),
    };
  }
  can(action, p, { actor, to, doc } = {}) {
    try {
      const targetDoc = doc !== undefined ? doc : (action === "manage" ? null : this.docOf(p));
      const login = actor === undefined ? this.plugin.getActor() : actor;
      const verdict = access.can(this.context(), login, action, p, { doc: targetDoc, to });
      if (verdict.reason === "document" && targetDoc?.state === "loading") {
        if (targetDoc.waitingForAdmins && !verdict.enforced) return verdict;
        return { ...verdict, reason: "loading", enforced: true };
      }
      if (verdict.reason !== "folder" || to || this.plugin.settingsTrusted === false || !["edit", "create"].includes(action)) return verdict;
      const { boardPageExempt, memberRootOf } = require("../../orbit-core/collab/board-page");
      const team = { memberRoot: memberRootOf(this.plugin.settings), members: this.plugin.getMembers?.() };
      let indexed;
      const exempt = boardPageExempt(p, action, login, team, () => {
        if (doc?.boardKind !== undefined) return doc.boardKind;
        indexed = this.plugin.workspaceService?.indexedBoardPage?.(p);
        return indexed?.kind;
      });
      if (!exempt) return verdict;
      if (indexed && !indexed.current) return { ...verdict, pendingBoardPage: true };
      return { ok: true, reason: "", owners: [], enforced: verdict.enforced };
    } catch (error) {
      return { ok: false, reason: "unknown", owners: this.plugin.admins?.() || [], enforced: true, error: error.message };
    }
  }
  assert(action, p, options = {}) {
    const verdict = this.can(action, p, options);
    const refusal = this.refusalOf(verdict) || (!verdict.ok && verdict.reason === "unknown" ? { reason: "unknown", owners: [] } : null);
    if (refusal) throw refuse(this.refusalText(refusal, action, p), REFUSAL_CODES[refusal.reason] || "FORBIDDEN");
    return verdict;
  }
  refusalOf(verdict) { return access.editRefusal(verdict, { managed: this.context().managed }); }
  editRefusal(p, options = {}) { return this.refusalOf(this.can("edit", p, options)); }
  async ready() { if (!this.loaded && !this.readyPromise) this.readyPromise = this.load(); if (this.readyPromise) await this.readyPromise; return this.state; }
  refusalText(verdict, action, p) {
    const owners = verdict.owners?.length ? ` (${verdict.owners.map(id => `@${id}`).join(", ")})` : "";
    const map = {
      loading: "Access rules are still loading. Wait a moment and try again.",
      protected: "Protected file: {path}{owners}",
      document: "Document permissions restrict this edit{owners}.",
      manage: "Only team administrators can manage access rules{owners}.",
      unknown: "Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.",
    };
    return t(map[verdict.reason] || "Access rules restrict {action} on {path}{owners}.", { action, path: p, owners });
  }
  effective(p) { return access.effective(this.state.rules, p); }
  rules() { return JSON.parse(JSON.stringify(this.state.rules)); }
  enforce() { return this.state.enforce; }

  write(change, stillWanted = null) {
    const run = this.queue.then(async () => {
      await this.ready();
      const path = this.file, { adapter } = this.app.vault, actor = this.plugin.getActor();
      const check = () => {
        if (this.disposed) throw refuse(t("Orbit was turned off or updated before this was saved, so nothing was changed. Try again."), "NOT_READY");
        if (this.plugin.getActor() !== actor) throw refuse(t("Your account changed before this was saved, so nothing was changed. Check the account in Orbit Identity and try again."), "NOT_READY");
        const verdict = access.can(this.context(), actor, "manage", "");
        if (verdict.reason === "loading") throw refuse(this.refusalText(verdict, "manage", ""), "NOT_READY");
        if (this.file !== path || !verdict.ok) throw refuse(t("Only a maintainer can change owners and permissions."), "FORBIDDEN");
      };
      check();
      if (stillWanted && !await stillWanted()) return this.rules();
      const { replaceTeamFile } = require("../../orbit-collab-core/team-file");
      const read = await readRuleFile(adapter, path, wholeRules, { had: Boolean(this.accessRules.last?.value) });
      const isFirst = read.state === "missing" || await this.accessRules.isUnwritten(read.text);
      if (read.state === "unusable" && !isFirst) throw this.notChanged(path, read.text === null);
      if (isFirst) {
        const text = this.changedText(path, { enforce: false, rules: {} }, change);
        if (text === null) return this.rules();
        await replaceTeamFile(adapter, path, null, text, { check });
      } else {
        await replaceTeamFile(adapter, path, read.text, now => {
          let current;
          try { current = wholeRules(now); } catch { throw this.notChanged(path); }
          return this.changedText(path, current, change) ?? now;
        }, { matches: () => true, check });
      }
      await this.load();
      return this.rules();
    });
    this.queue = run.catch(() => {});
    return run;
  }
  changedText(path, { enforce, rules }, change) {
    const next = change({ enforce, rules: { ...rules } });
    if (!next) return null;
    const text = access.serializeAccess(next);
    if (access.parseAccess(text).errors.length) throw refuse(t("No rule was changed: {path} holds at most 200 rules and 64 KiB.", { path }), "INVALID_ARGUMENT");
    return text;
  }
  notChanged(path, unread = false) {
    return refuse(unread
      ? t("No rule was changed: {path} could not be read. Try again in a moment.", { path })
      : t("No rule was changed: {path} is damaged or holds entries that this version does not know. Repair the file first, so that no rule is lost.", { path }), "NOT_READY");
  }
  set(p, rule) {
    const raw = String(p || "").trim().replace(/^\/+/, ""), clean = stripSlash(raw);
    const existing = clean ? this.app.vault.getAbstractFileByPath?.(clean) : null;
    const folder = existing ? isFolderObj(existing) : (raw.endsWith("/") ? true : (/\.md$/i.test(clean) ? false : null));
    const key = folder === null || (existing && folder === false && raw.endsWith("/"))
      ? "" : access.ruleKey(folder && clean && !raw.endsWith("/") ? `${clean}/` : raw, this.state.protection?.privateFolder || "", { folder });
    const value = access.ruleOf(rule);
    if (!key) return Promise.reject(refuse(t("Choose a vault folder (ending in /) or a note outside hidden, private and store folders."), "INVALID_ARGUMENT"));
    if (!value) return Promise.reject(refuse(t("A rule takes owners and editors (GitHub logins; editors may be [\"*\"]) and a duty of at most 200 characters."), "INVALID_ARGUMENT"));
    return this.write(state => {
      for (const k of Object.keys(state.rules)) if (norm(k) === norm(key)) delete state.rules[k];
      state.rules[key] = value;
      return state;
    });
  }
  remove(p) {
    const target = norm(String(p || "").trim().replace(/^\/+/, ""));
    return this.write(state => {
      for (const k of Object.keys(state.rules)) if (fold(k) === fold(p) || (target && norm(k) === target)) delete state.rules[k];
      return state;
    });
  }
  setEnforce(value) {
    if (typeof value !== "boolean") return Promise.reject(refuse(t("enforce takes true or false."), "INVALID_ARGUMENT"));
    return this.write(state => ({ ...state, enforce: value }));
  }
  enforceSwitch(toggle) {
    toggle.setValue(this.enforce()).onChange(value => {
      if (value !== this.enforce()) void this.setEnforce(value).catch(err => { this.plugin.notifyError(err); toggle.setValue(this.enforce()); });
    });
  }
  followRename(file, old) {
    if (this.disposed || !old || !file?.path || !this.plugin.isAdmin(this.plugin.getActor()) || this.pulling(old) || this.pulling(file.path)) return;
    const folder = isFolderObj(file), from = folder ? `${stripSlash(old)}/` : stripSlash(old), to = folder ? `${stripSlash(file.path)}/` : stripSlash(file.path);
    if (!Object.keys(this.state.rules).some(k => access.renamedKey(k, from, to) !== null)) return;
    const moved = async () => {
      const { adapter } = this.app.vault;
      if (typeof adapter?.exists !== "function") return true;
      const [there, left] = await Promise.all([adapter.exists(stripSlash(file.path)), adapter.exists(stripSlash(old))]);
      return there && !left;
    };
    void this.write(state => {
      if (this.pulling(old) || this.pulling(file.path) || !Object.keys(state.rules).some(k => access.renamedKey(k, from, to) !== null)) return null;
      const rules = {};
      for (const [k, r] of Object.entries(state.rules)) rules[access.renamedKey(k, from, to) ?? k] = r;
      return { ...state, rules };
    }, moved).catch(err => {
      this.plugin.logger?.warn?.("access.rename-failed", { from, to, error: err.message });
      if (!this.disposed) this.plugin.notifyError?.(new Error(t("The rule for {from} did not follow the rename to {to}. {error}", { from, to, error: t(err.message) })));
    });
  }
  async request(operation, args) {
    if (operation === "access.check" && (!access.validAccessPath(args.path) || (Object.hasOwn(args, "to") && !access.validAccessPath(args.to)))) {
      throw refuse(t("Use a vault-relative path for path and to, such as Notes/Plan.md, with forward slashes and no empty, . or .. segments."), "INVALID_ARGUMENT");
    }
    await this.ready();
    if (operation === "access.get") return { file: this.file, enforce: this.state.enforce, rules: this.rules(), errors: this.state.errors.map(i => ({ ...i })) };
    if (operation === "access.check") {
      if (!access.ACTIONS.includes(args.action)) {
        throw refuse(t("access.check takes action (edit, create, rename, move, delete or manage), path, and optionally actor and to."), "INVALID_ARGUMENT");
      }
      return { ...this.can(args.action, args.path, { actor: args.actor, to: args.to }), effective: this.effective(args.path) };
    }
    if (operation === "access.set") return this.set(args.path, args.rule);
    if (operation === "access.remove") return this.remove(args.path);
    throw refuse(t("Unknown Identity request operation."), "UNKNOWN_OPERATION");
  }

  isEmbeddedLiveEditor(view) {
    const facet = liveEditorMod().getLiveEditorFacet();
    if (facet && typeof view?.state?.facet === "function") { try { if (view.state.facet(facet)) return true; } catch {} }
    return Boolean(view?.dom?.closest?.(".orbit-live-editor"));
  }
  editorGuard() {
    let EditorState, Compartment, ViewPlugin, editorInfoField;
    try {
      ({ EditorState, Compartment } = require("@codemirror/state"));
      ({ ViewPlugin } = require("@codemirror/view"));
      ({ editorInfoField } = require("obsidian"));
    } catch {
      return null;
    }
    if (!EditorState?.readOnly || !Compartment || !ViewPlugin || !editorInfoField) return null;
    const host = this, compartment = new Compartment();
    Object.assign(this, { views: new Set(), compartment, readOnly: EditorState.readOnly });
    const plugin = ViewPlugin.fromClass(class {
      constructor(view) {
        Object.assign(this, { view, timer: null, embedded: host.isEmbeddedLiveEditor(view) });
        if (this.embedded) return;
        host.views.add(view);
        this.path = view.state.field(editorInfoField, false)?.file?.path;
        this.arm();
      }
      arm() { clearTimeout(this.timer); this.timer = setTimeout(() => { this.timer = null; host.lockView(this.view); }, 0); }
      update(update) {
        this.view = update.view || this.view;
        if (this.embedded || host.isEmbeddedLiveEditor(this.view)) {
          if (!this.embedded) {
            this.embedded = true;
            clearTimeout(this.timer);
            this.timer = null;
            host.views.delete(this.view);
          }
          return;
        }
        const p = update.state.field(editorInfoField, false)?.file?.path;
        if (p !== this.path) { this.path = p; this.arm(); }
      }
      destroy() { clearTimeout(this.timer); this.timer = null; host.views.delete(this.view); }
    });
    return [compartment.of(EditorState.readOnly.of(false)), plugin];
  }
  lockView(view) {
    if (this.disposed || !this.compartment || !view?.state || this.isEmbeddedLiveEditor(view)) return;
    let editorInfoField;
    try { ({ editorInfoField } = require("obsidian")); } catch { return; }
    const p = view.state.field(editorInfoField, false)?.file?.path;
    const locked = this.refusalOf(p ? this.can("edit", p) : { ok: true }) !== null;
    if (locked === view.state.readOnly) return;
    try { view.dispatch({ effects: this.compartment.reconfigure(this.readOnly.of(locked)) }); } catch {}
  }
  queueViews() { if (!this.disposed) { clearTimeout(this.viewTimer); this.viewTimer = setTimeout(() => this.refreshViews(), 50); } }
  refreshViews() {
    if (this.disposed) return;
    for (const view of this.views || []) this.lockView(view);
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) this.decorate(leaf.view, leaf.view?.file?.path ? this.can("edit", leaf.view.file.path) : null);
  }
  decorate(view, verdict) {
    const root = view?.containerEl;
    if (!root) return;
    const show = verdict && !verdict.ok && !["unknown", "loading"].includes(verdict.reason);
    const locked = Boolean(verdict && verdict.reason !== "unknown" && this.refusalOf(verdict));
    let bar = root.querySelector(":scope .orbit-access-bar");
    if (!show) bar?.remove();
    else {
      const members = this.plugin.getMembers();
      const names = verdict.owners.map(l => `@${memberLabel(members, l)}`).join("、");
      const rev = JSON.stringify([view.file.path, verdict, names]);
      if (!bar) {
        bar = root.ownerDocument.createElement("div");
        bar.className = "orbit-access-bar";
        (root.querySelector(":scope .view-content") || root).prepend(bar);
      }
      if (bar.dataset.revision !== rev) {
        bar.dataset.revision = rev;
        bar.replaceChildren();
        bar.dataset.enforced = String(locked);
        setIcon(span(bar, "orbit-access-bar-icon"), locked ? "lock" : "info");
        span(bar, "orbit-access-bar-text", verdict.owners.length ? t("{owners} in charge · you cannot edit this note", { owners: names }) : t("You cannot edit this note"));
        if (!locked) span(bar, "orbit-access-bar-note", t("A notice only for now"));
        const p = view.file.path;
        const ask = button(bar, t("Ask to edit"), () => {
          void runBusy(ask, () => this.askToEdit(p, verdict.owners[0])).catch(error => this.plugin.notifyError(error));
        }, { quiet: true, hook: "ask" });
        button(bar, t("Owners and permissions"), () => this.openDialog(p), { quiet: true, hook: "permissions" });
      }
    }
    const panel = view.metadataEditor?.containerEl || root.querySelector(":scope .metadata-container");
    if (panel) { if (locked) panel.setAttribute("inert", ""); else panel.removeAttribute("inert"); }
    const title = view.inlineTitleEl || root.querySelector(":scope .inline-title");
    if (title) {
      if (locked) { title.setAttribute("contenteditable", "false"); title.dataset.orbitLocked = "true"; }
      else if (title.dataset.orbitLocked) { title.setAttribute("contenteditable", "true"); delete title.dataset.orbitLocked; }
    }
  }
  async askToEdit(p, owner) {
    if (!owner) fail("Nobody is in charge here; ask a maintainer.");
    await this.plugin.workspaceService.createTask({ title: `${REQUEST_TITLE}${p.split("/").at(-1).replace(/\.md$/i, "")}`, assignees: [owner], links: [p] });
    new Notice(t("Asked @{login} for edit access.", { login: owner }), 6000);
  }

  async history(p, { before } = {}) {
    const sessions = await this.sessions(stripSlash(p));
    const older = Number.isFinite(before) ? sessions.filter(s => s.end < before) : sessions;
    return { sessions: older.slice(0, PAGE), more: older.length > PAGE };
  }
  gitLog(git, args, pathArgs) {
    return git.run([...LOG_BASE, ...args, "HEAD", "--", ...pathArgs], { maxBuffer: LOG_BUFFER });
  }
  async openGit() {
    const root = this.app.vault.adapter.getBasePath?.();
    if (!root) fail("A desktop filesystem vault is required to read Git identity.");
    const { GitHistory, gitBinary } = gitHistoryMod();
    return new GitHistory({ root, gitPath: await gitBinary(this.app), logger: this.plugin.logger });
  }
  async olderRules(path, use) {
    const git = await this.openGit();
    try {
      if (!await git.available()) fail("The vault is not a Git repository with commits.");
      const { stdout } = await this.gitLog(git, ["--format=%H", `-n${MAX_HISTORY_ACCESS}`], [`:(literal)${path}`]);
      const specs = stdout.toString("utf8").split(/[\0\n]+/).filter(i => SHA.test(i)).map(sha => `${sha}:${path}`), blobs = await git.blobs(specs);
      for (const spec of specs) {
        const { text = "", missing } = blobs.get(spec), read = await readRules(() => (missing ? null : text), use);
        if (read.state !== "unusable") return read.value;
      }
      return undefined;
    } finally { git.dispose(); }
  }
  async sessions(folder) {
    const git = await this.openGit();
    try {
      if (!await git.available()) fail("The vault is not a Git repository with commits.");
      const head = await git.head();
      if (this.historyCache?.folder === folder && this.historyCache.head === head) return this.historyCache.sessions;
      const file = this.file;
      const [logRes, counts] = await Promise.all([
        this.gitLog(git, ["--topo-order", "--reverse", "--name-status", `--format=%x00${MARK}%x00%H%x00%aE%x00%at%x00%P%x00%B`], folder ? [`:(literal)${folder}`, `:(literal)${file}`] : []),
        this.numstat(git, folder),
      ]);
      const commits = parseFullLog(logRes.stdout.toString("utf8"));
      const ruleCommits = commits.filter(c => c.paths.some(e => fold(e.path) === fold(file)));
      const checked = ruleCommits.slice(0, MAX_HISTORY_ACCESS);
      const blobSpecs = [...new Set(checked.flatMap(c => [`${c.sha}:${file}`, ...(c.parents[0] ? [`${c.parents[0]}:${file}`] : [])]))];
      const blobs = blobSpecs.length ? await git.blobs(blobSpecs).catch(() => null) : null;
      const ruleChanged = new Set(), target = folder ? `${folder}/` : "";
      const effAt = sha => JSON.stringify(access.effective(access.parseAccess(blobs.get(`${sha}:${file}`)?.text || "").rules, target));
      for (const c of ruleCommits) if (!blobs || !checked.includes(c) || !c.parents[0] || effAt(c.sha) !== effAt(c.parents[0])) ruleChanged.add(c.sha);
      const sessions = [], open = new Map();
      for (const c of commits) {
        const notes = c.paths.filter(e => /\.md$/i.test(e.path) && within(e.path, folder));
        const changedRules = ruleChanged.has(c.sha);
        if (!notes.length && !changedRules) continue;
        const trailers = new Map(editingMod().parseTrailers(c.message).map(i => [i.path, i.session]));
        const login = c.login || c.email || "", day = dayOf(c.at), named = notes.map(e => trailers.get(e.path)).find(Boolean);
        const key = changedRules ? `access:${c.sha}` : named ? `s:${named}:${login}:${day}` : `a:${login}:${day}`;
        let session = open.get(key);
        if (session && !named && !changedRules && c.at - session.end > SESSION_GAP_MS) session = null;
        if (!session) {
          session = { login, email: c.login ? "" : c.email, day, start: c.at, end: c.at, notes: [], added: 0, removed: 0, access: changedRules };
          sessions.push(session);
          open.set(key, session);
        }
        session.end = Math.max(session.end, c.at);
        for (const entry of notes) {
          const cnt = counts.get(`${c.sha}:${entry.path}`) || { added: 0, removed: 0 };
          let note = session.notes.find(i => i.path === entry.path || (entry.oldPath && i.path === entry.oldPath));
          if (!note) {
            note = { path: entry.path, oldPath: entry.oldPath || "", added: 0, removed: 0, base: entry.status === "A" ? "" : c.parents[0] || "", head: c.sha };
            session.notes.push(note);
          }
          Object.assign(note, { path: entry.path, head: c.sha, added: note.added + cnt.added, removed: note.removed + cnt.removed });
          session.added += cnt.added;
          session.removed += cnt.removed;
        }
      }
      const result = sessions.sort((a, b) => b.end - a.end);
      this.historyCache = { folder, head, sessions: result };
      return result;
    } finally {
      git.dispose();
    }
  }
  async numstat(git, folder) {
    const counts = new Map();
    const { stdout } = await this.gitLog(git, ["--numstat", `--format=%x00${MARK}%x00%H`], folder ? [`:(literal)${folder}`] : []);
    const tokens = stdout.toString("utf8").split("\0");
    let sha = "";
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i].replace(/^\n+/, "");
      if (tok === MARK) { sha = tokens[++i] || ""; continue; }
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(tok);
      if (!m || !sha) continue;
      const p = m[3] || (i += 2, tokens[i] || "");
      counts.set(`${sha}:${p}`, { added: m[1] === "-" ? 0 : Number(m[1]), removed: m[2] === "-" ? 0 : Number(m[2]) });
    }
    return counts;
  }

  openDialog(p) { if (!this.plugin.disposed && typeof p === "string") new AccessModal(this, p).open(); }
  renderBlock(src, el) {
    const block = { element: el, under: String(src || "").trim().split(/\r?\n/)[0].trim() };
    this.blocks.add(block);
    this.drawBlock(block);
  }
  drawBlock({ element, under }) {
    const members = this.plugin.getMembers();
    element.replaceChildren();
    element.classList.add("orbit-access-block");
    const rows = Object.entries(this.state.rules).filter(([k]) => !under || within(k, under)).sort((a, b) => a[0].localeCompare(b[0]));
    if (!rows.length) { div(element, "orbit-ui-empty", t("No owners are set here yet.")); return; }
    const list = div(element, "orbit-ui-list");
    for (const [k, rule] of rows) {
      const { el: row, body: title } = listRow(list, null, "", "orbit-access-rule");
      title.createEl("a", { cls: "orbit-ui-list-text internal-link", text: k, attr: { href: "#" } }).addEventListener("click", e => { e.preventDefault(); this.openDialog(k); });
      if (rule.duty) span(title, "orbit-ui-list-meta", rule.duty);
      const people = span(row, "orbit-ui-list-people");
      for (const l of rule.owners) peopleMod().renderPerson(people, l, { label: members.find(m => m.id === l)?.label, members });
      const ed = rule.editors == null ? t("Editors: inherited") : rule.editors.includes("*") ? t("Editors: every member")
        : !rule.editors.length ? t("Editors: owners only") : t("Editors: {people}", { people: rule.editors.map(l => `@${memberLabel(members, l)}`).join("、") });
      span(row, "orbit-ui-list-meta", ed);
    }
  }
}

class AccessModal extends OrbitModal {
  constructor(host, p) { super(host.plugin); Object.assign(this, { host, path: p, tab: "rules", drafts: {} }); }
  get folder() { return Array.isArray(this.app.vault.getAbstractFileByPath(stripSlash(this.path))?.children) || this.path.endsWith("/"); }
  get key() { const bare = stripSlash(this.path); return this.folder ? `${bare}/` : bare; }
  onOpen() {
    super.onOpen();
    this.frame(t("Owners and permissions"), { cls: "orbit-access-dialog" });
    this.refs.push(this.app.workspace.on("orbit-access:changed", () => { if (this.tab === "rules") this.render(); }));
    this.render();
  }
  render() {
    this.clear();
    div(this.contentEl, "orbit-ui-path", this.key);
    const tabs = kitMod().segmented(this.contentEl, {
      label: t("Owners and permissions"), value: this.tab,
      options: [{ id: "rules", label: t("Owners and permissions") }, { id: "history", label: t("Edit history") }],
      onChange: id => {
        const refocus = tabs.el.contains(tabs.el.ownerDocument.activeElement);
        this.tab = id;
        this.render();
        if (refocus) this.contentEl.querySelector(`[data-tab="${id}"]`)?.focus();
      },
    });
    tabs.el.dataset.group = "tab";
    for (const item of tabs.el.querySelectorAll("button[data-id]")) item.dataset.tab = item.dataset.id;
    this.ends.push({ disconnect: () => tabs.destroy?.() });
    if (this.tab === "rules") this.renderRules();
    else void this.renderHistory();
  }
  drawPeople(parent, list, members) {
    parent.empty();
    if (!list.length) span(parent, "orbit-ui-meta", t("Nobody"));
    else for (const l of list) personTag(parent, l, members, { nameCls: "" });
  }
  renderRules() {
    const { host } = this, members = this.plugin.getMembers(), found = host.effective(this.key);
    const own = host.state.rules[Object.keys(host.state.rules).find(k => fold(k) === fold(this.key))] || null;
    const sec = this.section();
    const line = (name, val, src, field) => {
      const row = div(sec, "orbit-access-line", undefined, { "data-field": field });
      span(row, "orbit-ui-field-label", name);
      const body = span(row, "orbit-access-value");
      if (Array.isArray(val)) this.drawPeople(body, val, members);
      else span(body, "", val);
      if (src) span(row, "orbit-ui-meta", t("from {path}", { path: src }));
    };
    line(t("Owners"), found.owners, found.sources.owners.filter(k => fold(k) !== fold(this.key)).join("、"), "owners");
    const editorsVal = found.editors === null || found.editors.includes("*") ? t("Every member") : found.editors.length ? found.editors : t("Owners only");
    line(t("Editors"), editorsVal, found.sources.editors && fold(found.sources.editors) !== fold(this.key) ? found.sources.editors : "", "editors");
    line(t("Duty"), found.duty || "—", found.sources.duty && fold(found.sources.duty) !== fold(this.key) ? found.sources.duty : "", "duty");
    const verdict = host.can("edit", this.folder ? `${this.key}x.md` : this.key);
    div(sec, "orbit-ui-meta orbit-access-verdict", host.state.enforce
      ? t(verdict.ok ? "The team enforces these rules: you may edit here." : "The team enforces these rules: you cannot edit here.")
      : t(verdict.ok ? "These rules are only shown for now; once the team enforces them, you may still edit here." : "These rules are only shown for now; once the team enforces them, you cannot edit here."),
      { "data-field": "verdict" });
    if (!this.folder) {
      const doc = host.docOf(this.key);
      if (doc) {
        const pol = this.section(t("This note's own policy"));
        div(pol, "orbit-ui-meta", t("Owner: {owner} · Permission: {permission}", {
          owner: doc.owner ? `@${memberLabel(members, doc.owner)}` : "—",
          permission: t(PERMISSION_LABELS[doc.permission] || PERMISSION_LABELS.team),
        }));
        const file = this.app.vault.getAbstractFileByPath(this.key);
        if (file) button(pol, t("Set priority and permission"), () => { this.close(); this.plugin.openDocumentPolicy(file); }, { hook: "policy" });
      }
    }
    if (host.can("manage", this.key).ok) this.renderEditor(own, members);
    div(this.contentEl, "orbit-ui-field-help orbit-access-honest", t("This is a collaboration guard, not confidentiality: every member's device holds the whole vault. Keep confidential material in the private folder."));
    const footer = this.contentEl.querySelector(":scope > .orbit-ui-modal-footer");
    if (footer) this.contentEl.appendChild(footer);
  }
  draftOf(own) {
    const saved = { owners: own?.owners || [], editors: own?.editors || undefined, duty: own?.duty || "" };
    const kept = this.drafts[this.plugin.getActor()] ||= { base: saved, draft: { ...saved } }, { base, draft } = kept;
    const meaning = value => JSON.stringify(Array.isArray(value) ? [...value].sort() : typeof value === "string" ? value.trim() : value);
    for (const field of Object.keys(saved)) if ([base, saved].some(rule => meaning(rule[field]) === meaning(draft[field]))) draft[field] = saved[field];
    kept.base = saved;
    return draft;
  }
  renderEditor(own, members) {
    const box = this.section(own ? t("Rule for this place") : t("Add a rule for this place")), draft = this.draftOf(own), people = this.people = {};
    const mkRow = (field, text) => {
      const r = div(box, "orbit-access-line", undefined, { "data-field": field });
      span(r, "orbit-ui-field-label", text);
      return r;
    };
    const ownersRow = mkRow("rule-owners", t("Owners")), ownersEl = span(ownersRow, "orbit-access-value");
    people.showOwners = () => this.drawPeople(ownersEl, draft.owners, members);
    people.showOwners();
    button(ownersRow, t("Choose"), () => peopleMod().pickMembers(this.app, draft.owners, sel => {
      draft.owners = [...sel];
      this.people.showOwners();
    }), { quiet: true, small: true, icon: "user-plus", hook: "choose-owners" });
    const editorsRow = mkRow("rule-editors", t("Editors")), editorsEl = div(editorsRow, "orbit-access-value");
    const mode = () => (draft.editors === undefined ? "inherit" : draft.editors.includes("*") ? "all" : draft.editors.length ? "people" : "owners");
    const showPeople = () => { editorsEl.empty(); if (mode() === "people") this.drawPeople(editorsEl, draft.editors, members); };
    const modes = kitMod().segmented(editorsRow, {
      label: t("Editors"), value: mode(),
      options: [{ id: "inherit", label: t("Inherited") }, { id: "all", label: t("Every member") }, { id: "owners", label: t("Owners only") }, { id: "people", label: t("Chosen people") }],
      onChange: id => {
        if (id === "inherit") draft.editors = undefined;
        else if (id === "all") draft.editors = ["*"];
        else if (id === "owners") draft.editors = [];
        else {
          peopleMod().pickMembers(this.app, (draft.editors || []).filter(l => l !== "*"), sel => {
            draft.editors = [...sel];
            this.people.showEditors();
          });
          modes.set(mode());
          return;
        }
        showPeople();
      },
    });
    this.ends.push({ disconnect: () => modes.destroy?.() });
    people.showEditors = () => { modes.set(mode()); showPeople(); };
    showPeople();
    const duty = mkRow("rule-duty", t("Duty")).createEl("input", { cls: "orbit-access-duty", attr: { type: "text", maxlength: "200", placeholder: t("What the owners are responsible for here") } });
    duty.value = draft.duty;
    duty.addEventListener("input", () => { draft.duty = duty.value; });
    const error = div(box, "orbit-identity-inline-error", undefined, { role: "alert" });
    const footer = this.footer();
    const act = async work => { error.setText(""); try { await work(); } catch (err) { error.setText(failedText(this.app, err, "folder-rule")); } };
    if (own) button(footer, t("Remove rule"), () => void act(() => this.host.remove(this.key)), { quiet: true, danger: true, hook: "remove-rule" });
    div(footer, "orbit-ui-spacer");
    button(footer, t("Save rule"), () => void act(() => this.host.set(this.key, {
      owners: draft.owners, ...(draft.editors ? { editors: draft.editors } : {}), ...(draft.duty.trim() ? { duty: draft.duty.trim() } : {}),
    })), { primary: true, hook: "save-rule" });
  }
  async renderHistory() {
    const gen = this.historyGeneration = (this.historyGeneration || 0) + 1;
    const current = () => !this.closed && this.tab === "history" && gen === this.historyGeneration;
    const body = this.section();
    this.empty(body, t("Reading the history…"));
    let page;
    try { page = await this.host.history(this.key); }
    catch (error) { if (current()) { body.empty(); banner(body, "error", failedText(this.app, error, "folder-history")); } return; }
    if (!current()) return;
    body.empty();
    if (!page.sessions.length) { this.empty(body, t("No changes here yet.")); return; }
    const members = this.plugin.getMembers();
    const list = div(body, "orbit-ui-list orbit-access-history");
    const sessions = [...page.sessions];
    let drawn = 0, more = page.more;
    const draw = s => {
      const when = fmtTime(s.end, this.plugin.settings?.language, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
      const { body: title } = listRow(list, s.access
        ? t("{who} · {when} · permission change", { who: `@${memberLabel(members, s.login)}`, when })
        : t("{who} · {when} · {count} note(s) · +{added} −{removed}", { who: `@${memberLabel(members, s.login)}`, when, count: s.notes.length, added: s.added, removed: s.removed }),
        "", "orbit-access-session");
      for (const n of s.notes) {
        const item = span(title, "orbit-ui-list-meta orbit-access-note");
        span(item, "", `${n.path.split("/").at(-1).replace(/\.md$/i, "")} +${n.added} −${n.removed} `);
        item.createEl("a", { text: t("View changes"), attr: { href: "#" } }).addEventListener("click", e => {
          e.preventDefault();
          this.close();
          void changesMod().openChanges(this.app, n.path, {
            change: { path: n.path, base: n.base, head: n.head, editor: s.login, at: new Date(s.end).toISOString() },
          }).catch(err => this.plugin.notifyError(err));
        });
      }
    };
    const { sentinel, nextCount } = windowedMod();
    const end = sentinel(list, {
      root: this.modalEl, label: () => t("Show more"),
      more: async () => {
        if (drawn >= sessions.length && more) {
          const next = await this.host.history(this.key, { before: sessions.at(-1).end });
          sessions.push(...next.sessions);
          more = next.more;
        }
        const count = nextCount(drawn, sessions.length, PAGE);
        for (; drawn < count; drawn++) draw(sessions[drawn]);
        end.update(sessions.length - drawn + (more ? 1 : 0));
      },
    });
    this.ends.push(end);
    for (; drawn < sessions.length; drawn++) draw(sessions[drawn]);
    end.update(more ? 1 : 0);
  }
}

module.exports = { AccessHost };
