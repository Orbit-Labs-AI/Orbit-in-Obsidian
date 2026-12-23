"use strict";

const { newId } = require("../runtime/ids");
const { validLogin } = require("../runtime/login");
const { getShared, registerShared } = require("../runtime/shared");
const { startupScheduler } = require("../runtime/startup");
const { assertPhysicalPath, ensureParentDirs, statMtimeMs } = require("../storage/vault-paths");
const factsMod = () => require("./document-facts");
const { FIELD_CHECKS, POLICY_FIELDS, createDocumentRecords } = require("./document-records");
const { KeptSettings } = require("./kept-settings");
const { OwnPlaces } = require("./own-places");
const { NOT_LOADED, canEdit } = require("./permissions");
const { monthFolder, monthOf, place, within } = require("./store-layout");

const SLOT = "taskStore", HOST_PLUGIN = "orbit-identity", DOCUMENTS_CHANGED = "orbit-documents:changed";
const GATHER_MS = 50, READ_BATCH = 16;
const NEVER_READ = "Document permissions could not be read yet, so notes that you are not in charge of stay read-only. Orbit tries again by itself.";
const UNREADABLE = "Document permissions could not be read again. Orbit keeps the last known ones and tries again.";
const NO_ACTOR = "Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.";
const OTHER_ACTOR = "Your Git identity changed. Review it and try again.";
const OWNER_ONLY = "Only the owner can change permissions.";
const NOT_EDITOR = "You do not have permission to edit this item.";
const OWNER_CHANGED = "The owner changed while choosing; review the property again.";
const NOTE_GONE = "This note was moved or deleted meanwhile. Nothing was saved; open it and try again.";
const CHANGED_MEANWHILE = "This note's priority or permission changed meanwhile. Review the current values and save again.";
const ONLY_HERE = "This note stays on this device, so it has no priority or permission for the team. Move it to a folder that the team shares first.";
const PLACES_UNKNOWN = "Orbit could not check whether Git shares this note. Nothing was saved; try again in a moment.";
const NO_LOGINS = Object.freeze([]);

const refusal = (message, code) => Object.assign(new Error(message), { code });
const missing = error => error?.code === "ENOENT" || error?.code === "ENOTDIR" || /^ENOENT\b/.test(error?.message || "");
const segment = value => String(value || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "local";
const textOf = value => (typeof value === "string" ? value : "");

function assertPolicyRevision(expected, doc) {
  if (expected !== undefined && expected !== doc.revision) throw refusal(CHANGED_MEANWHILE, "CONFLICT");
}

function keepAssigned(fields, { editors, assignees, waiting }, isLimited) {
  const isEditor = login => (fields.editors || editors).includes(login);
  if (isLimited || fields.waiting) fields.assignees ||= [...assignees, ...waiting.filter(isEditor)];
  if (fields.assignees) fields.waiting ??= waiting.filter(login => !isEditor(login) && !fields.assignees.includes(login));
}

function checkedPatch(path, patch) {
  const keys = patch && typeof patch === "object" && !Array.isArray(patch) ? Object.keys(patch) : [];
  if (typeof path !== "string" || !path || !keys.length || keys.some(key => !Object.hasOwn(FIELD_CHECKS, key) || !FIELD_CHECKS[key](patch[key]))) {
    throw refusal("Unsupported document field or value.", "INVALID_ARGUMENT");
  }
  return Object.fromEntries(keys.map(key => [key, Array.isArray(patch[key]) ? [...patch[key]] : patch[key]]));
}

function whileLoading({ known: _known, damaged: _damaged, ...facts }) {
  return Object.freeze({ state: "loading", ...facts, permission: "owner", editors: NO_LOGINS, revision: "" });
}

class DocumentStore {
  constructor(app, host) {
    const { storeRetry } = require("../storage/store-retry");
    Object.assign(this, {
      app, host, places: host.places || new OwnPlaces(), kept: new KeptSettings(app), complete: false, trouble: "", root: null, files: new Map(), renames: [], owed: [], telling: false, tail: Promise.resolve(), shown: null, rights: null, seq: 0,
      readRetry: storeRetry(() => this.refresh()), paymentRetry: storeRetry(() => this.refresh()),
      gatherTimer: null, closing: false, disposed: false, lifetime: new AbortController(), refs: [], reported: new Set(),
    });
    this.ready = new Promise(resolve => { this.becameReady = resolve; });
    this.records = createDocumentRecords({
      exists: path => Boolean(app.vault.getAbstractFileByPath?.(path)),
      moves: { trail: (path, seen) => this.moves?.trail(path, seen) || [path], leftFrom: path => this.moves?.leftFrom(path) || null, livesOn: (path, seen) => this.moves?.livesOn(path, seen) === true },
      wroteAsAdmin: line => this.wroteAsAdmin(line),
    });
  }
  get pages() { return (this._pages ||= factsMod().pageFacts(this.app, path => this.app.workspace?.trigger?.(DOCUMENTS_CHANGED, { paths: [path] }))); }
  get moves() { return this.host.moves?.() || null; }
  get adapter() { return this.app.vault.adapter; }
  get folder() { return typeof this.host.folder === "function" ? this.host.folder() : place("tasksDb"); }
  get actor() { try { const login = this.host.actor?.(); return validLogin(login) ? login : ""; } catch { return ""; } }
  get state() { return this.complete && this.host.adminsKnown?.() !== false ? "ready" : "loading"; }
  isAdmin(login) { try { return this.host.isAdmin?.(login) === true; } catch { return false; } }
  wroteAsAdmin({ actor, sign }) { return typeof this.host.wroteAsAdmin === "function" ? this.host.wroteAsAdmin(actor, sign) : this.isAdmin(actor); }
  warn(event, data) { try { this.host.logger?.warn?.(event, data); } catch {} }
  stamp(actor) { return { actor, device: textOf(this.host.device?.()), eventId: newId(), seq: ++this.seq, now: Date.now() }; }
  run(task) {
    const result = this.tail.then(() => (typeof this.host.exclusive === "function" ? this.host.exclusive(task) : task()));
    this.tail = result.catch(() => {});
    return result;
  }

  start() {
    void startupScheduler(this.app).when("layout", { signal: this.lifetime.signal }).then(() => { if (!this.lifetime.signal.aborted) this.watch(); });
    void this.refresh();
  }
  watch() {
    const { vault, workspace } = this.app;
    const on = (source, name, handler) => { if (typeof source?.on === "function") this.refs.push([source, source.on(name, handler)]); };
    const stored = path => typeof path === "string" && within(path, this.folder);
    on(this.app.metadataCache, "changed", this.pages.observe);
    for (const name of ["create", "modify", "delete"]) {
      on(vault, name, file => {
        if (name === "modify") this.pages.invalidate(file?.path);
        else this.pages.forget(file?.path);
        if (stored(file?.path)) this.gather();
        else if (name !== "modify" && this.complete && this.records.knows(textOf(file?.path))) this.placesChanged();
      });
    }
    on(vault, "rename", (file, old) => {
      this.pages.forget(old);
      this.pages.forget(file?.path);
      if (stored(file?.path) || stored(old)) this.gather();
      else if (typeof file?.path === "string" && typeof old === "string" && !Array.isArray(file.children)) this.renamed(file.path, old);
    });
    on(workspace, "orbit-sync:pulled", detail => {
      if (["added", "modified", "deleted", "changed"].some(list => Array.isArray(detail?.[list]) && detail[list].some(stored))) this.gather();
    });
    on(workspace, "orbit-moves:changed", () => this.placesChanged());
    on(workspace, "orbit-store:changed", () => { if (this.folder && this.folder !== this.root) void this.reload(); });
    const judgeAgain = () => {
      if (this.rights !== this.rightsNow()) this.shown = this.rights = null;
      this.announce();
    };
    on(workspace, "orbit-sync:team-settings", judgeAgain);
    on(workspace, "orbit-identity:changed", () => {
      judgeAgain();
      if (this.owed.length) void this.run(() => this.payOwed());
    });
    this.placesChanged();
    this.gather();
  }
  gather() {
    if (this.disposed || this.gatherTimer !== null) return;
    this.gatherTimer = setTimeout(() => { this.gatherTimer = null; void this.refresh(); }, GATHER_MS);
    this.gatherTimer?.unref?.();
  }
  rightsNow() { return this.state === "ready" ? this.records.adminLines() : null; }
  placesChanged() {
    this.records.replace();
    this.laterThisTurn();
  }
  renamed(path, old) {
    this.renames.push({ op: "move", path, actor: this.actor, details: { from: old } });
    this.laterThisTurn();
  }
  laterThisTurn() {
    if (this.telling) return;
    this.telling = true;
    queueMicrotask(() => { this.telling = false; if (!this.disposed) { this.noteRenames(); this.announce(); } });
  }
  noteRenames() {
    const renames = this.renames.splice(0);
    if (renames.length) void this.owe(renames.map(rename => ({ ...rename, details: { ...rename.details, page: this.pageAt(rename.path) } }))).catch(() => {});
  }
  pageAt(path) {
    const facts = factsMod().factsAt(this.app, path, null, this.pages);
    return facts.known ? facts : null;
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
    this.readRetry.reset();
    if (!this.complete) {
      this.complete = true;
      this.becameReady();
    }
    this.announce();
  }
  unreadable(error) {
    this.tell(this.complete ? UNREADABLE : NEVER_READ);
    if (!this.disposed && this.readRetry.schedule()) this.warn("documents.read-failed", { state: this.state, error: error?.code || error?.name || "Error" });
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
    const { damaged, foreign } = this.records.setText(file, text);
    this.files.set(file, info);
    if ((damaged || foreign) && !this.reported.has(file)) {
      this.reported.add(file);
      this.warn("documents.lines-skipped", { path: file, damaged, foreign });
    }
  }

  get canRead() { return this.state === "ready" || (this.complete && this.host.adminsUnavailable?.() === true); }
  announce() {
    if (!this.canRead) return;
    const before = this.shown, now = this.records.picture();
    this.shown = now;
    if (!before) for (const path of now.keys()) factsMod().factsAt(this.app, path, null, this.pages);
    this.rights = this.rightsNow();
    const paths = before && [...new Set([...before.keys(), ...now.keys()])].filter(path => before.get(path) !== now.get(path));
    if (!paths || paths.length) this.app.workspace?.trigger?.(DOCUMENTS_CHANGED, { paths });
  }

  async append(lines, written = () => {}) {
    const names = lines.flatMap(({ op, path, from, ahead }) => [path, op === "owner" ? "" : from, ahead?.to]);
    await this.learnPlaces(names);
    if (names.some(name => this.places.has(name))) throw refusal(ONLY_HERE, "FORBIDDEN");
    const [{ at, actor, device }] = lines, file = `${this.folder}/${monthOf(at)}/${segment(actor)}--${segment(device)}.jsonl`, adapter = this.adapter;
    const known = this.files.get(file), text = `\n${lines.map(line => JSON.stringify(line)).join("\n")}\n`;
    assertPhysicalPath(adapter.getBasePath?.(), file);
    await ensureParentDirs(adapter, file);
    await adapter.append(file, text);
    this.records.addLines(file, lines);
    written();
    const info = await this.statOf(file);
    if (info && info.size === (known?.size || 0) + Buffer.byteLength(text)) this.files.set(file, info);
    else this.files.delete(file);
  }

  read(path, facts = factsMod().factsAt(this.app, path, null, this.pages)) {
    if (this.renames.length && this.complete) this.noteRenames();
    if (!this.canRead) return whileLoading(facts);
    const pending = this.state !== "ready";
    if ((pending || (facts.known === false && !facts.damaged)) && this.records.restricts(path)) return whileLoading(pending ? { ...facts, waitingForAdmins: true } : facts);
    const rights = this.records.read(path, facts);
    if (facts.damaged && !facts.owner && this.records.restricts(path, facts)) rights.permission = "owner";
    return Object.freeze({ state: "ready", owner: facts.owner || "", ...rights });
  }
  async runInformed(task) {
    await this.moves?.current();
    return this.run(task);
  }
  saveDocument(path, patch, { revision, frontmatter } = {}) {
    const actor = this.actor;
    return this.runInformed(async () => {
      const fields = checkedPatch(path, patch);
      await this.readyFor(actor);
      const facts = factsMod().factsAt(this.app, path, frontmatter, this.pages), before = this.read(path, facts);
      const rights = POLICY_FIELDS.some(field => Object.hasOwn(fields, field)), inCharge = facts.owner === actor || this.isAdmin(actor);
      if (before.state !== "ready" || (rights && !facts.known)) throw refusal(NOT_LOADED, "NOT_READY");
      if (!this.app.vault.getAbstractFileByPath?.(path)) throw refusal(NOTE_GONE, "CONFLICT");
      assertPolicyRevision(revision, before);
      if (rights && !inCharge) throw refusal(OWNER_ONLY, "FORBIDDEN");
      if (!inCharge && !canEdit(before, actor, { admin: false })) throw refusal(NOT_EDITOR, "FORBIDDEN");
      if (await this.staysHere(path)) throw refusal(ONLY_HERE, "FORBIDDEN");
      const isLimited = rights && (fields.permission || before.permission) === "participants";
      if (isLimited && facts.owner !== actor) fields.editors ||= [...before.editors];
      keepAssigned(fields, before, isLimited);
      await this.append(this.records.linesFor("update", path, { patch: fields, page: facts }, this.stamp(actor)));
      this.announce();
      return this.read(path, facts);
    });
  }
  async learnPlaces(paths) {
    try { await this.places.learn(paths); } catch (error) { throw Object.assign(refusal(PLACES_UNKNOWN, "NOT_READY"), { cause: error }); }
  }
  async staysHere(path) {
    await this.learnPlaces([path]);
    return this.places.has(path);
  }
  async readyFor(actor) {
    if (this.disposed || !this.folder) throw refusal(NOT_LOADED, "NOT_READY");
    if (!actor) throw refusal(NO_ACTOR, "NOT_READY");
    try { await this.readAll(); } catch (error) { this.unreadable(error); throw refusal(NOT_LOADED, "NOT_READY"); }
    this.readable();
    if (this.actor !== actor) throw refusal(OTHER_ACTOR, "CONFLICT");
    if (this.state !== "ready") throw refusal(NOT_LOADED, "NOT_READY");
  }

  async owe(changes) {
    const author = this.actor;
    if (!this.complete) await this.ready;
    const note = () => {
      const before = this.owed.length, places = new Set();
      for (const { op, path, details, actor = author } of this.closing ? [] : changes) {
        if (places.has(details.from)) this.showOwed();
        places.add(path);
        this.owed.push(...this.owedFor(op, path, details, actor));
      }
      if (this.owed.length > before) this.showOwed();
      return this.owed.length > before;
    };
    const noted = note();
    return this.runInformed(async () => (noted || note() || this.owed.length ? this.payOwed() : false));
  }
  owedFor(op, path, details, actor) {
    const docs = op === "move" ? this.kept.take(details.from) : [], known = docs.length ? docs.map(doc => ({ doc, page: details.page })) : [details];
    if (op === "delete" && this.places.has(path)) this.kept.take(path);
    return known.flatMap(facts => this.records.linesFor(op, path, facts, this.stamp(actor)).map(line => ({ op, path, details: facts, line, told: false })))
      .flatMap(entry => this.forTeam(entry));
  }
  forTeam(entry) {
    const { op, path, details: { from = "", ...details } } = entry, { from: _from, gone: _gone, ahead: _ahead, ...line } = entry.line, isFromOwn = this.places.has(from);
    if (!this.places.has(path)) return isFromOwn ? [{ ...entry, details, line: { ...entry.line, from: "" } }] : [entry];
    if (op !== "delete") this.kept.put(path, line.doc);
    return from && !isFromOwn ? [{ ...entry, op: "delete", path: from, details, line: { ...line, op: "delete", path: from, patch: {} } }] : [];
  }
  async settlePlaces() {
    await this.learnPlaces(this.owed.flatMap(({ path, details }) => [path, details.from]));
    const owed = this.owed.flatMap(entry => this.forTeam(entry));
    if (owed.length === this.owed.length && owed.every((entry, at) => entry === this.owed[at])) return;
    this.owed = owed;
    this.showOwed();
  }
  showOwed() {
    this.records.setLocal(this.owed.map(entry => entry.line));
    this.announce();
  }
  payableTogether() {
    const author = entry => entry.line.actor || this.actor, records = new Set(), [first] = this.owed;
    const end = this.owed.findIndex(entry => author(entry) !== author(first) || records.size === records.add(entry.line.doc).size);
    return { actor: author(first), entries: end < 0 ? [...this.owed] : this.owed.slice(0, end) };
  }
  dueLines(entries, actor) {
    this.records.setLocal([]);
    try { return entries.flatMap(({ op, path, details, line }) => this.records.linesFor(op, path, { ...details, doc: line.doc, seen: line.after }, { ...this.stamp(actor), eventId: line.eventId })); }
    finally { this.records.setLocal(this.owed.map(entry => entry.line)); }
  }
  async payOwed() {
    while (this.owed.length && !this.disposed) {
      try { await this.settlePlaces(); } catch (error) { return this.unpaid(this.owed, error); }
      if (!this.owed.length) break;
      const { actor, entries } = this.payableTogether(), paid = () => { this.owed = this.owed.filter(entry => !entries.includes(entry)); this.paymentRetry.reset(); this.showOwed(); };
      if (!actor || !this.folder) return false;
      try {
        await this.readAll();
        this.readable();
        const due = this.dueLines(entries, actor);
        if (due.length) await this.append(due, paid);
        else paid();
      } catch (error) { return this.unpaid(entries, error); }
    }
    return !this.owed.length;
  }
  unpaid(entries, error) {
    if (!entries[0].told) this.warn("documents.write-failed", { op: entries[0].op, count: entries.length, error: error?.code || error?.name || "Error" });
    for (const entry of entries) entry.told = true;
    if (!this.disposed) this.paymentRetry.schedule();
    return false;
  }
  documentMoved(path, old) { return this.owe([{ op: "move", path, details: { from: old, page: this.pageAt(path) } }]); }
  documentRemoved(path, doc = "") { return this.owe([{ op: "delete", path, details: { doc } }]); }
  documentReturned(path, old = path, doc = "") { return this.owe([{ op: "restore", path, details: { from: old, doc } }]); }
  ownerChanged(path, from, to, { frontmatter } = {}) {
    const actor = this.actor;
    return this.runInformed(async () => {
      await this.readyFor(actor);
      if (actor !== from && !this.isAdmin(actor)) throw refusal(OWNER_ONLY, "FORBIDDEN");
      const facts = factsMod().factsAt(this.app, path, frontmatter, this.pages);
      if (!facts.known || facts.owner !== from) throw refusal(OWNER_CHANGED, "CONFLICT");
      if (await this.staysHere(path)) return false;
      const lines = this.records.linesFor("owner", path, { from, to, page: facts }, this.stamp(actor));
      if (lines.length) await this.append(lines);
      this.announce();
      return lines.length > 0;
    });
  }

  async dispose() {
    this.noteRenames();
    this.closing = true;
    this.lifetime.abort();
    this._pages?.dispose();
    this.becameReady();
    for (const [source, ref] of this.refs.splice(0)) try { source.offref?.(ref); } catch {}
    clearTimeout(this.gatherTimer);
    this.gatherTimer = null;
    await this.run(() => this.payOwed());
    this.disposed = true;
    this.readRetry.reset();
    this.paymentRetry.reset();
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
      documentRemoved: (path, doc) => store.documentRemoved(path, doc),
      documentReturned: (path, old, doc) => store.documentReturned(path, old, doc),
      removedDocument: path => store.records.removed(path),
      recordsAt: path => store.records.recordsAt(path),
      isOwed: doc => store.owed.some(entry => entry.line.doc === doc),
      documentIdTaken: (id, path) => store.records.idTaken(id, path),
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
  const store = taskStoreOf(app);
  if (store) return store.read(path, frontmatter ? factsMod().factsOf(frontmatter) : undefined);
  const facts = factsMod().factsAt(app, path, frontmatter);
  const plugins = app?.plugins, starting = plugins?.enabledPlugins?.has?.(HOST_PLUGIN) === true && !plugins.plugins?.[HOST_PLUGIN]?.api;
  if (starting) return whileLoading(facts);
  const { known: _known, ...page } = facts;
  return Object.freeze({ state: "absent", ...page, revision: "" });
}

module.exports = { DOCUMENTS_CHANGED, openTaskStore, taskStoreOf, readDocument, assertPolicyRevision };
