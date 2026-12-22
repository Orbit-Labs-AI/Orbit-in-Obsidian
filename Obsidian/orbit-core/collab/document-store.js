"use strict";

const { newId, isUuid } = require("../runtime/ids");
const { validLogin } = require("../runtime/login");
const { getShared, registerShared } = require("../runtime/shared");
const { assertPhysicalPath, ensureParentDirs, statMtimeMs } = require("../storage/vault-paths");
const { documentPolicy } = require("./document-metadata");
const { POLICY_FIELDS, createDocumentRecords } = require("./document-records");
const { PERMISSIONS, PRIORITIES, canEdit } = require("./permissions");
const { monthFolder, monthOf, place, within } = require("./store-layout");

const SLOT = "taskStore", HOST_PLUGIN = "orbit-identity", DOCUMENTS_CHANGED = "orbit-documents:changed";
const GATHER_MS = 50, READ_BATCH = 16, LIST_MAX = 100;
const RETRY_MS = Object.freeze([2000, 10000, 60000]);
const NOT_LOADED = "Document permissions are still loading. Wait a moment and try again.";
const NEVER_READ = "Document permissions could not be read yet, so notes that you are not in charge of stay read-only. Orbit tries again by itself.";
const UNREADABLE = "Document permissions could not be read again. Orbit keeps the last known ones and tries again.";
const NO_ACTOR = "Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.";
const OTHER_ACTOR = "Your Git identity changed. Review it and try again.";
const OWNER_ONLY = "Only the owner can change permissions.";
const NOT_EDITOR = "You do not have permission to edit this item.";
const OWNER_CHANGED = "The owner changed while choosing; review the property again.";
const NOTE_GONE = "This note was moved or deleted meanwhile. Nothing was saved; open it and try again.";
const CHANGED_MEANWHILE = "This note's priority or permission changed meanwhile. Review the current values and save again.";
const NO_LOGINS = Object.freeze([]);

const refusal = (message, code) => Object.assign(new Error(message), { code });
const missing = error => error?.code === "ENOENT" || error?.code === "ENOTDIR" || /^ENOENT\b/.test(error?.message || "");
const segment = value => String(value || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "local";
const textOf = value => (typeof value === "string" ? value : "");
const loginList = value => Array.isArray(value) && value.length <= LIST_MAX && value.every(validLogin) && new Set(value).size === value.length;
const reference = value => value === "" || isUuid(value);
const CHECKS = Object.freeze({
  permission: value => PERMISSIONS.includes(value), priority: value => PRIORITIES.includes(value),
  editors: loginList, assignees: loginList, decisionId: reference, documentId: reference,
});

function checkedPatch(path, patch) {
  const keys = patch && typeof patch === "object" && !Array.isArray(patch) ? Object.keys(patch) : [];
  if (typeof path !== "string" || !path || !keys.length || keys.some(key => !Object.hasOwn(CHECKS, key) || !CHECKS[key](patch[key]))) {
    throw refusal("Unsupported document field or value.", "INVALID_ARGUMENT");
  }
  return Object.fromEntries(keys.map(key => [key, Array.isArray(patch[key]) ? [...patch[key]] : patch[key]]));
}

function factsOf(frontmatter, known = true) {
  const { values, assignees } = documentPolicy(frontmatter || {});
  return {
    known, owner: values.owner, permission: values.permission, editors: values.editors, priority: values.priority, assignees,
    decisionId: textOf(frontmatter?.orbit_decision), documentId: textOf(frontmatter?.orbit_document_id),
  };
}

function factsAt(app, path, frontmatter = null) {
  if (frontmatter) return factsOf(frontmatter);
  let cache = null;
  try { cache = app.metadataCache?.getFileCache?.(app.vault.getAbstractFileByPath(path)) || null; } catch {}
  return factsOf(cache?.frontmatter, Boolean(cache));
}

function whileLoading({ known: _known, ...facts }) {
  return Object.freeze({ state: "loading", ...facts, permission: "owner", editors: NO_LOGINS, revision: "" });
}

class DocumentStore {
  constructor(app, host) {
    Object.assign(this, {
      app, host, complete: false, trouble: "", root: null, files: new Map(), owed: [], tail: Promise.resolve(), shown: null, rights: "", seq: 0,
      misses: 0, unpaid: 0, retryTimer: null, gatherTimer: null, disposed: false, refs: [], reported: new Set(),
    });
    this.ready = new Promise(resolve => { this.becameReady = resolve; });
    this.records = createDocumentRecords({
      exists: path => Boolean(app.vault.getAbstractFileByPath?.(path)),
      resolveMove: path => (host.movesReady?.() === false ? null : host.resolveMove?.(path) || null),
    });
  }
  get adapter() { return this.app.vault.adapter; }
  get folder() { return typeof this.host.folder === "function" ? this.host.folder() : place("tasksDb"); }
  get actor() { try { const login = this.host.actor?.(); return validLogin(login) ? login : ""; } catch { return ""; } }
  get state() { return this.complete && this.host.adminsKnown?.() !== false ? "ready" : "loading"; }
  isAdmin(login) { try { return this.host.isAdmin?.(login) === true; } catch { return false; } }
  warn(event, data) { try { this.host.logger?.warn?.(event, data); } catch {} }
  stamp() { return { actor: this.actor, device: textOf(this.host.device?.()), eventId: newId(), seq: ++this.seq, now: Date.now() }; }
  run(task) {
    const result = this.tail.then(() => (typeof this.host.exclusive === "function" ? this.host.exclusive(task) : task()));
    this.tail = result.catch(() => {});
    return result;
  }

  start() {
    this.watch();
    void this.refresh();
  }
  watch() {
    const { vault, workspace } = this.app;
    const on = (source, name, handler) => { if (typeof source?.on === "function") this.refs.push([source, source.on(name, handler)]); };
    const stored = path => typeof path === "string" && within(path, this.folder);
    for (const name of ["create", "modify", "delete"]) {
      on(vault, name, file => {
        if (stored(file?.path)) this.gather();
        else if (name !== "modify" && this.complete && this.records.knows(textOf(file?.path))) this.placesChanged();
      });
    }
    on(vault, "rename", (file, old) => {
      if (stored(file?.path) || stored(old)) this.gather();
      else if (typeof file?.path === "string" && typeof old === "string" && !Array.isArray(file.children)) void this.documentMoved(file.path, old).catch(() => {});
    });
    on(workspace, "orbit-sync:pulled", detail => {
      if (["added", "modified", "deleted", "changed"].some(list => Array.isArray(detail?.[list]) && detail[list].some(stored))) this.gather();
    });
    on(workspace, "orbit-moves:changed", () => this.placesChanged());
    on(workspace, "orbit-store:changed", () => { if (this.folder && this.folder !== this.root) void this.reload(); });
    on(workspace, "orbit-identity:changed", () => {
      if (this.rights !== this.rightsNow()) this.shown = null;
      this.announce();
      if (this.owed.length) void this.run(() => this.payOwed());
    });
  }
  gather() {
    if (this.disposed || this.gatherTimer !== null) return;
    this.gatherTimer = setTimeout(() => { this.gatherTimer = null; void this.refresh(); }, GATHER_MS);
    this.gatherTimer?.unref?.();
  }
  rightsNow() { return this.state === "ready" ? this.records.policyWriters().filter(login => this.isAdmin(login)).join() : ""; }
  placesChanged() {
    this.records.replace();
    this.announce();
  }

  refresh() {
    return this.run(async () => {
      if (this.disposed || !this.folder) return;
      try { await this.readAll(); this.readable(); } catch (error) { this.unreadable(error); return; }
      await this.payOwed();
    });
  }
  reload() {
    this.shown = null;
    return this.refresh();
  }
  tell(trouble) {
    if (this.trouble === trouble) return;
    this.trouble = trouble;
    try { this.host.onProblem?.(trouble); } catch {}
  }
  readable() {
    this.tell("");
    this.misses = 0;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (!this.complete) {
      this.complete = true;
      this.becameReady();
    }
    this.announce();
  }
  unreadable(error) {
    this.tell(this.complete ? UNREADABLE : NEVER_READ);
    if (!this.misses) this.warn("documents.read-failed", { state: this.state, error: error?.code || error?.name || "Error" });
    this.retryLater(this.misses++);
  }
  retryLater(failures) {
    if (this.disposed || this.retryTimer !== null) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; void this.refresh(); }, RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
    this.retryTimer?.unref?.();
  }

  async listed(folder) {
    try { return await this.adapter.list(folder); }
    catch (error) { if (missing(error)) return { files: [], folders: [] }; throw error; }
  }
  async readAll() {
    const root = this.root = this.folder, top = await this.listed(root);
    const months = (top.folders || []).filter(folder => monthFolder(folder.slice(folder.lastIndexOf("/") + 1)));
    const inside = await Promise.all(months.map(folder => this.listed(folder)));
    const files = [top, ...inside].flatMap(listing => listing.files || []).filter(file => file.endsWith(".jsonl")), present = new Set(files), news = [];
    for (let at = 0; at < files.length; at += READ_BATCH) {
      news.push(...await Promise.all(files.slice(at, at + READ_BATCH).map(file => this.newsOf(file))));
    }
    for (const file of [...this.files.keys()]) if (!present.has(file)) this.forget(file);
    for (const entry of news) if (entry) this.take(entry);
  }
  forget(file) {
    this.files.delete(file);
    this.records.drop(file);
  }
  async statOf(file) {
    const info = typeof this.adapter.stat === "function" ? await this.adapter.stat(file).catch(() => null) : null;
    return info && Number.isFinite(Number(info.size)) ? { size: Number(info.size), mtime: statMtimeMs(info) } : null;
  }
  async newsOf(file) {
    const info = await this.statOf(file), known = this.files.get(file);
    if (known && info && known.size === info.size && known.mtime === info.mtime) return null;
    try { return { file, info, text: await this.adapter.read(file) }; }
    catch (error) { if (!missing(error)) throw error; return { file, info, text: null }; }
  }
  take({ file, info, text }) {
    if (text === null) { this.forget(file); return; }
    const { damaged, foreign, open } = this.records.setText(file, text);
    this.files.set(file, { size: info?.size, mtime: info?.mtime, open });
    if ((damaged || foreign) && !this.reported.has(file)) {
      this.reported.add(file);
      this.warn("documents.lines-skipped", { path: file, damaged, foreign });
    }
  }

  announce() {
    if (this.state !== "ready") return;
    const before = this.shown, now = this.records.picture();
    this.shown = now;
    this.rights = this.rightsNow();
    const paths = before && [...new Set([...before.keys(), ...now.keys()])].filter(path => before.get(path) !== now.get(path));
    if (!paths || paths.length) this.app.workspace?.trigger?.(DOCUMENTS_CHANGED, { paths });
  }

  async append(line, written = () => {}) {
    const file = `${this.folder}/${monthOf(line.at)}/${segment(line.actor)}--${segment(line.device)}.jsonl`, adapter = this.adapter;
    const known = this.files.get(file), text = `${known?.open ? "\n" : ""}${JSON.stringify(line)}\n`;
    assertPhysicalPath(adapter.getBasePath?.(), file);
    await ensureParentDirs(adapter, file);
    if (typeof adapter.append === "function") await adapter.append(file, text);
    else await adapter.write(file, `${known ? await adapter.read(file) : ""}${text}`);
    this.records.addLine(file, line);
    written();
    const info = await this.statOf(file);
    if (info && info.size === (known?.size || 0) + Buffer.byteLength(text)) this.files.set(file, { ...info, open: false });
    else this.files.delete(file);
  }

  read(path, facts = factsAt(this.app, path)) {
    if (this.state !== "ready" || (facts.known === false && this.records.restricts(path))) return whileLoading(facts);
    return Object.freeze({ state: "ready", owner: facts.owner || "", ...this.records.read(path, facts, login => this.isAdmin(login)) });
  }
  saveDocument(path, patch, { revision, frontmatter } = {}) {
    return this.run(async () => {
      const fields = checkedPatch(path, patch), actor = await this.readyFor(), facts = factsAt(this.app, path, frontmatter), before = this.read(path, facts);
      const rights = POLICY_FIELDS.some(field => Object.hasOwn(fields, field)), inCharge = facts.owner === actor || this.isAdmin(actor);
      if (before.state !== "ready" || (rights && !facts.known)) throw refusal(NOT_LOADED, "NOT_READY");
      if (!this.app.vault.getAbstractFileByPath?.(path)) throw refusal(NOTE_GONE, "CONFLICT");
      if (revision !== undefined && revision !== before.revision) throw refusal(CHANGED_MEANWHILE, "CONFLICT");
      if (rights && !inCharge) throw refusal(OWNER_ONLY, "FORBIDDEN");
      if (!inCharge && !canEdit(before, actor, { admin: false })) throw refusal(NOT_EDITOR, "FORBIDDEN");
      await this.append(this.records.lineFor("update", path, { patch: fields }, { ...this.stamp(), actor }));
      this.announce();
      return this.read(path, facts);
    });
  }
  async readyFor() {
    const actor = this.actor;
    if (this.disposed || !this.folder) throw refusal(NOT_LOADED, "NOT_READY");
    if (!actor) throw refusal(NO_ACTOR, "NOT_READY");
    try { await this.readAll(); } catch (error) { this.unreadable(error); throw refusal(NOT_LOADED, "NOT_READY"); }
    this.readable();
    if (this.actor !== actor) throw refusal(OTHER_ACTOR, "CONFLICT");
    return actor;
  }

  async owe(op, path, details = {}) {
    if (!this.complete) await this.ready;
    const note = () => {
      const line = this.records.lineFor(op, path, details, this.stamp());
      if (line) this.owed.push({ op, path, details, line, told: false });
      if (line) this.showOwed();
      return Boolean(line);
    };
    const noted = note();
    return this.run(async () => (noted || note() ? this.payOwed() : false));
  }
  showOwed() {
    this.records.setLocal(this.owed.map(entry => entry.line));
    this.announce();
  }
  dueLine({ op, path, details, line }, actor) {
    this.records.setLocal([]);
    try { return this.records.lineFor(op, path, { ...details, doc: line.doc }, { ...this.stamp(), actor, eventId: line.eventId }); }
    finally { this.records.setLocal(this.owed.map(entry => entry.line)); }
  }
  async payOwed() {
    while (this.owed.length && !this.disposed) {
      const next = this.owed[0], actor = this.actor || next.line.actor, paid = () => { this.owed.shift(); this.unpaid = 0; this.showOwed(); };
      if (!actor || !this.folder) return false;
      try {
        await this.readAll();
        this.readable();
        const line = this.dueLine(next, actor);
        if (line) await this.append(line, paid);
        else paid();
      } catch (error) {
        if (!next.told) this.warn("documents.write-failed", { op: next.op, error: error?.code || error?.name || "Error" });
        next.told = true;
        this.retryLater(this.unpaid++);
        return false;
      }
    }
    return !this.owed.length;
  }
  documentMoved(path, old) { return this.owe("move", path, { from: old }); }
  documentRemoved(path) { return this.owe("delete", path); }
  documentReturned(path, old = path) { return this.owe("restore", path, { from: old }); }
  ownerChanged(path, from, to, { frontmatter } = {}) {
    return this.run(async () => {
      const actor = await this.readyFor();
      if (actor !== from && !this.isAdmin(actor)) throw refusal(OWNER_ONLY, "FORBIDDEN");
      if (factsAt(this.app, path, frontmatter).owner !== from) throw refusal(OWNER_CHANGED, "CONFLICT");
      const line = this.records.lineFor("owner", path, { from, to }, { ...this.stamp(), actor });
      if (line) await this.append(line);
      this.announce();
      return Boolean(line);
    });
  }

  async dispose() {
    for (const [source, ref] of this.refs.splice(0)) try { source.offref?.(ref); } catch {}
    clearTimeout(this.gatherTimer);
    this.gatherTimer = null;
    await this.run(() => this.payOwed());
    this.disposed = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }
  api() {
    const store = this;
    return Object.freeze({
      version: 1,
      get state() { return store.state; },
      get problem() { return store.trouble; },
      whenReady: () => store.ready,
      read: (path, facts) => store.read(path, facts),
      saveDocument: (path, patch, options) => store.saveDocument(path, patch, options),
      documentMoved: (path, old) => store.documentMoved(path, old),
      documentRemoved: path => store.documentRemoved(path),
      documentReturned: (path, old) => store.documentReturned(path, old),
      removedDocument: path => store.records.removed(path),
      ownerChanged: (path, from, to, options) => store.ownerChanged(path, from, to, options),
      reload: () => store.reload(),
      taskLines: () => store.records.taskLines(),
    });
  }
}

function openTaskStore(app, host = {}) {
  const store = new DocumentStore(app, host), unregister = registerShared(app, SLOT, store.api(), host.owner || store);
  store.start();
  return () => {
    unregister();
    return store.dispose();
  };
}

const taskStoreOf = app => (app && typeof app === "object" ? getShared(app)[SLOT] || null : null);

function readDocument(app, path, frontmatter) {
  const facts = factsAt(app, path, frontmatter), store = taskStoreOf(app);
  if (store) return store.read(path, facts);
  const plugins = app?.plugins, starting = plugins?.enabledPlugins?.has?.(HOST_PLUGIN) === true && !plugins.plugins?.[HOST_PLUGIN]?.api;
  if (starting) return whileLoading(facts);
  const { known: _known, ...page } = facts;
  return Object.freeze({ state: "absent", ...page, revision: "" });
}

module.exports = { DOCUMENTS_CHANGED, openTaskStore, taskStoreOf, readDocument };
